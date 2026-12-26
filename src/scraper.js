import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { publicText } from './leads.js';
import { loadLeads, mergeLeads, updateMeta } from './store.js';
import { autoSync } from './sync.js';

// Progress and error texts are shown in the app, so they must not name sources.
const cleanText = (value) => publicText(value);

const LOCK_FILE = path.join(config.dataDir, 'scrape.lock');
const LOCK_STALE_MS = 6 * 60 * 60 * 1000; // a crashed run must not block forever
const SYNC_EVERY_MS = 8000;

function emptySourceState() {
  return { phase: 'idle', added: 0, scanned: 0, total: 0, skippedKnown: 0, noEmail: 0, error: null };
}

function emptyState() {
  return {
    running: false,
    phase: 'idle',
    source: '',
    scanned: 0,
    total: 0,
    added: 0,
    skippedKnown: 0,
    noEmail: 0,
    message: '',
    error: null,
    lastSerial: '',
    startedAt: null,
    finishedAt: null,
    push: null,
    sources: { uspto: emptySourceState(), fcc: emptySourceState(), registry: emptySourceState() },
  };
}

let state = emptyState();

export function getScrapeState() {
  return {
    ...state,
    sources: {
      uspto: { ...state.sources.uspto },
      fcc: { ...state.sources.fcc },
      registry: { ...state.sources.registry },
    },
  };
}

/* ------------------------------ run lock ------------------------------- */

function lockIsHeld() {
  try {
    const stat = fs.statSync(LOCK_FILE);
    const stale = Date.now() - stat.mtimeMs > LOCK_STALE_MS;
    let holder = null;
    try {
      holder = JSON.parse(fs.readFileSync(LOCK_FILE, 'utf8'));
    } catch {
      /* lock is being written; treat as held unless stale */
    }
    let dead = false;
    if (holder && Number.isInteger(holder.pid) && holder.pid > 0) {
      try {
        process.kill(holder.pid, 0);
      } catch (err) {
        dead = err.code === 'ESRCH';
      }
    }
    if (stale || dead) {
      // Stale lock, or the process that held it is gone (app closed mid-run).
      fs.unlinkSync(LOCK_FILE);
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function acquireLock() {
  if (lockIsHeld()) return false;
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.writeFileSync(LOCK_FILE, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
  return true;
}

function touchLock() {
  try {
    const now = new Date();
    fs.utimesSync(LOCK_FILE, now, now);
  } catch {
    /* ignore */
  }
}

function releaseLock() {
  try {
    fs.unlinkSync(LOCK_FILE);
  } catch {
    /* ignore */
  }
}

function cleanStderr(text) {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !/^\d{4}-\d{2}-\d{2} .*INFO:/.test(line) && !line.startsWith('INFO:'))
    .filter((line) => !line.startsWith('[202'));
  return lines.slice(-2).join(' ').slice(0, 300);
}

/* --------------------------- source definitions ------------------------ */

function sourceDef(key, options) {
  const knownFile = path.join(config.dataDir, 'leads.json');
  if (key === 'uspto') {
    const args = [
      config.scraper,
      '--days', String(options.days),
      '--delay', String(options.delay),
      '--known', knownFile,
      '--out', path.join(config.dataDir, 'scrape-result-uspto.json'),
    ];
    if (config.uspto.classes.length) args.push('--class', config.uspto.classes.join(','));
    if (options.limit > 0) args.push('--limit', String(options.limit));
    return {
      key,
      label: 'Trademarks',
      title: 'Trademark filings',
      script: config.scraper,
      args,
      outFile: path.join(config.dataDir, 'scrape-result-uspto.json'),
    };
  }
  if (key === 'registry') {
    const script = path.join(config.root, 'scraper', 'scrape_registry.py');
    const args = [
      script,
      '--days', String(options.regDays),
      '--delay', String(options.regDelay),
      '--known', knownFile,
      '--out', path.join(config.dataDir, 'scrape-result-registry.json'),
    ];
    if (options.regLimit > 0) args.push('--limit', String(options.regLimit));
    return {
      key,
      label: 'Registrations',
      title: 'Business registrations',
      script,
      args,
      outFile: path.join(config.dataDir, 'scrape-result-registry.json'),
    };
  }
  const args = [
    path.join(config.root, 'scraper', 'scrape_fcc.py'),
    '--days', String(config.fcc.days),
    '--delay', String(options.fccDelay),
    '--tz', config.fcc.timeZone,
    '--known', knownFile,
    '--out', path.join(config.dataDir, 'scrape-result-fcc.json'),
  ];
  if (options.fccLimit > 0) args.push('--limit', String(options.fccLimit));
  return {
    key,
    label: 'Products',
    title: 'Product filings',
    script: path.join(config.root, 'scraper', 'scrape_fcc.py'),
    args,
    outFile: path.join(config.dataDir, 'scrape-result-fcc.json'),
  };
}

function readResult(file) {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    return { meta: data.meta || null, leads: Array.isArray(data.leads) ? data.leads : [] };
  } catch {
    return { meta: null, leads: [] };
  }
}

/**
 * Run the daily scrape: USPTO (all classes, intent-to-use, with email) then
 * FCC ID (fccid.io, latest US day, with contact email + phone). Leads from
 * both sources are merged into the store as they arrive and pushed to the
 * connected Airtable / Zapier MCP servers at the end.
 */
export function runScrape(options = {}) {
  if (state.running) {
    return { started: false, state: getScrapeState(), done: Promise.resolve(getScrapeState()) };
  }
  if (!acquireLock()) {
    const busy = { ...getScrapeState(), message: 'Another scrape is already running.' };
    return { started: false, state: busy, done: Promise.resolve(busy) };
  }
  if (!fs.existsSync(config.pythonBin)) {
    releaseLock();
    state = {
      ...emptyState(),
      phase: 'error',
      error: `Python environment not found at ${config.pythonBin}. Run the setup steps in README.md.`,
      message: 'Python environment missing.',
      finishedAt: new Date().toISOString(),
    };
    return { started: false, state: getScrapeState(), done: Promise.resolve(getScrapeState()) };
  }

  const usptoDays = Math.min(Math.max(Number(options.days) || config.uspto.days, 1), 31);
  const usptoDelay = options.delay != null ? Number(options.delay) : config.uspto.delay;
  const limit = options.limit != null ? Math.max(0, Number(options.limit) || 0) : config.uspto.limit || 0;
  const fccDelay = options.fccDelay != null ? Number(options.fccDelay) : config.fcc.delay;
  const fccLimit = options.fccLimit != null ? Math.max(0, Number(options.fccLimit) || 0) : config.fcc.limit || 0;
  const regDays = Math.min(Math.max(Number(options.regDays) || config.registry.days, 1), 60);
  const regDelay = options.regDelay != null ? Number(options.regDelay) : config.registry.delay;
  const regLimit = options.regLimit != null ? Math.max(0, Number(options.regLimit) || 0) : config.registry.limit || 0;
  const push = options.push !== false;
  const requested =
    Array.isArray(options.sources) && options.sources.length ? options.sources : ['registry', 'uspto', 'fcc'];

  state = {
    ...emptyState(),
    running: true,
    phase: 'starting',
    startedAt: new Date().toISOString(),
    message: 'Starting the daily scrape…',
  };

  const ctx = {
    days: usptoDays,
    delay: usptoDelay,
    limit,
    fccDelay,
    fccLimit,
    regDays,
    regDelay,
    regLimit,
    push,
  };

  let resolveDone;
  const done = new Promise((resolve) => {
    resolveDone = resolve;
  });

  const mergedSerials = new Set();
  const scrapedSerials = [];
  const results = {};
  const errors = [];
  const timers = [];
  let current = null;
  let lastSyncAt = 0;

  const syncCurrent = () => {
    if (!current) return;
    const { leads } = readResult(current.outFile);
    const fresh = leads.filter((lead) => lead && lead.serial && !current.merged.has(String(lead.serial)));
    if (!fresh.length) return;
    const merged = mergeLeads(fresh);
    for (const lead of fresh) {
      const serial = String(lead.serial);
      current.merged.add(serial);
      if (!mergedSerials.has(serial)) {
        mergedSerials.add(serial);
        scrapedSerials.push(serial);
      }
    }
    current.added += merged.added;
    lastSyncAt = Date.now();
    state.sources = { ...state.sources, [current.key]: { ...state.sources[current.key], added: current.added } };
  };

  const runChild = (def) =>
    new Promise((resolve) => {
      let child;
      try {
        child = spawn(config.pythonBin, def.args, {
          cwd: config.root,
          env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1' },
          windowsHide: true,
        });
      } catch (err) {
        resolve({ code: 1, error: `Could not start the scraper: ${err.message}` });
        return;
      }

      let stderrTail = '';
      let buffer = '';
      let childError = null;
      let doneSummary = null;
      let sawOutput = false;

      const handleLine = (line) => {
        const space = line.indexOf(' ');
        const kind = space === -1 ? line : line.slice(0, space);
        const raw = space === -1 ? '' : line.slice(space + 1);
        let data = null;
        try {
          data = raw ? JSON.parse(raw) : null;
        } catch {
          data = null;
        }
        if (kind === 'PROGRESS' && data) {
          state.phase = data.phase || state.phase;
          state.source = def.label;
          if (Number.isFinite(data.scanned)) state.scanned = data.scanned;
          if (Number.isFinite(data.total)) state.total = data.total;
          if (data.message) state.message = cleanText(data.message);
          if (data.serial) state.lastSerial = data.serial;
          const src = state.sources[def.key] || emptySourceState();
          src.phase = data.phase || src.phase;
          if (Number.isFinite(data.scanned)) src.scanned = data.scanned;
          if (Number.isFinite(data.total)) src.total = data.total;
          if (Number.isFinite(data.skippedKnown)) src.skippedKnown = data.skippedKnown;
          if (Number.isFinite(data.noEmail)) src.noEmail = data.noEmail;
          state.sources = { ...state.sources, [def.key]: src };
          sawOutput = true;
          if (Date.now() - lastSyncAt >= SYNC_EVERY_MS) syncCurrent();
        } else if (kind === 'LOG' && data?.message) {
          state.source = def.label;
          state.message = cleanText(data.message);
        } else if (kind === 'ERROR') {
          childError = cleanText((data && (data.message || data.error)) || raw || 'Scraper error');
          state.error = childError;
        } else if (kind === 'DONE' && data) {
          doneSummary = data;
        }
      };

      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk) => {
        buffer += chunk;
        let index;
        while ((index = buffer.indexOf('\n')) !== -1) {
          const line = buffer.slice(0, index).trim();
          buffer = buffer.slice(index + 1);
          if (line) handleLine(line);
        }
      });

      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (chunk) => {
        stderrTail = (stderrTail + chunk).slice(-1600);
      });

      let settled = false;
      const settle = (code, spawnError) => {
        if (settled) return;
        settled = true;
        if (buffer.trim()) handleLine(buffer.trim());
        syncCurrent();
        let error = spawnError || childError || null;
        if (!error && code !== 0) {
          error = cleanText(cleanStderr(stderrTail)) || `Scraper exited with code ${code}.`;
        }
        const src = state.sources[def.key] || emptySourceState();
        src.phase = error ? 'error' : 'done';
        src.error = error;
        const imports = readResult(def.outFile).meta || {};
        if (Number.isFinite(imports.skippedKnown)) src.skippedKnown = Math.max(src.skippedKnown, imports.skippedKnown);
        if (Number.isFinite(imports.noEmail)) src.noEmail = Math.max(src.noEmail, imports.noEmail);
        state.sources = { ...state.sources, [def.key]: src };
        results[def.key] = readResult(def.outFile).meta;
        if (error) errors.push(`${def.label}: ${error}`);
        void sawOutput;
        void doneSummary;
        resolve({ code, error });
      };

      child.on('error', (err) => settle(1, `Could not start the scraper: ${err.message}`));
      child.on('close', (code) => settle(code ?? 1));
    });

  const finish = async () => {
    for (const timer of timers) clearInterval(timer);
    syncCurrent();
    current = null;

    const allLeads = [];
    for (const key of Object.keys(results)) {
      const read = readResult(path.join(config.dataDir, `scrape-result-${key}.json`));
      allLeads.push(...read.leads);
    }
    const combinedMeta = {
      generatedAt: new Date().toISOString(),
      status: errors.length ? 'error' : 'done',
      days: usptoDays,
      classes: config.uspto.classes,
      fccTargetDate: results.fcc?.targetDate || null,
      fccFallbackToLatest: Boolean(results.fcc?.fallbackToLatest),
      totalMatches:
        (results.uspto?.totalMatches || 0) +
        (results.fcc?.totalMatches || 0) +
        (results.registry?.totalMatches || 0),
      sources: results,
      error: errors.length ? errors.join(' | ') : null,
    };
    try {
      fs.writeFileSync(
        path.join(config.dataDir, 'scrape-result.json'),
        JSON.stringify({ meta: combinedMeta, leads: allLeads }, null, 2),
      );
    } catch (err) {
      errors.push(`Could not write scrape-result.json: ${err.message}`);
    }

    const newSerials = allLeads.map((lead) => String(lead.serial));
    // Push every lead that has an email and is not in the target yet (autoSync filters).
    const pushSerials = loadLeads()
      .filter((lead) => lead.email)
      .map((lead) => String(lead.serial));
    const newCount = scrapedSerials.length;
    const totalAdded = Object.values(state.sources).reduce((sum, s) => sum + (s.added || 0), 0);
    state.added = totalAdded;
    state.scraped = newCount;
    state.skippedKnown = Object.values(state.sources).reduce((sum, s) => sum + (s.skippedKnown || 0), 0);

    try {
      updateMeta({ lastScrapeAt: new Date().toISOString(), lastScrape: combinedMeta });
    } catch {
      /* ignore meta write errors */
    }

    state.running = false;
    state.finishedAt = new Date().toISOString();

    if (errors.length) {
      state.phase = 'error';
      state.error = errors.join(' | ');
      state.message = state.error;
    } else {
      state.phase = 'done';
      state.error = null;
      const parts = [
        `trademarks ${state.sources.uspto.added || 0}`,
        `products ${state.sources.fcc.added || 0}`,
        `registrations ${state.sources.registry.added || 0}`,
      ];
      state.message = `Done. ${totalAdded} new lead${totalAdded === 1 ? '' : 's'} (${parts.join(', ')})${
        state.skippedKnown ? ` · ${state.skippedKnown} already saved` : ''
      }.`;
    }

    if (push && pushSerials.length) {
      try {
        state.push = await autoSync(pushSerials);
      } catch (err) {
        state.push = { error: err.message };
      }
      const pushed = [];
      if (state.push?.airtable?.pushed) pushed.push(`Airtable +${state.push.airtable.pushed}`);
      if (state.push?.zapier?.pushed) pushed.push(`Zapier +${state.push.zapier.pushed}`);
      if (state.push?.airtable?.error) pushed.push(`Airtable: ${state.push.airtable.error}`);
      if (state.push?.zapier?.error) pushed.push(`Zapier: ${state.push.zapier.error}`);
      if (pushed.length) state.message += ` ${pushed.join(' · ')}`;
    }

    releaseLock();
    resolveDone(getScrapeState());
  };

  (async () => {
    try {
      for (const key of requested) {
        if (key === 'fcc' && !config.fcc.enabled) continue;
        if (key === 'registry' && !config.registry.enabled) continue;
        if (key !== 'uspto' && key !== 'fcc' && key !== 'registry') continue;
        const def = sourceDef(key, ctx);
        current = { ...def, merged: new Set(), added: 0 };
        state.source = def.label;
        state.phase = 'starting';
        state.scanned = 0;
        state.total = 0;
        state.error = null;
        state.message =
          key === 'uspto'
            ? 'Starting the trademark filing scan…'
            : key === 'fcc'
              ? 'Starting the product filing scan…'
              : 'Starting the business registration scan…';
        // Start fresh output files so a previous run cannot leak in.
        try {
          fs.unlinkSync(def.outFile);
        } catch {
          /* no old file */
        }
        const keepAlive = setInterval(touchLock, 60_000);
        const syncTimer = setInterval(syncCurrent, SYNC_EVERY_MS);
        timers.push(keepAlive, syncTimer);
        await runChild(def);
        clearInterval(keepAlive);
        clearInterval(syncTimer);
        timers.splice(timers.indexOf(keepAlive), 1);
        timers.splice(timers.indexOf(syncTimer), 1);
        lastSyncAt = 0;
      }
    } catch (err) {
      errors.push(`Unexpected error: ${err.message}`);
    } finally {
      try {
        await finish();
      } catch (err) {
        state.running = false;
        state.phase = 'error';
        state.error = `Scrape finalization failed: ${err.message}`;
        state.message = state.error;
        state.finishedAt = new Date().toISOString();
        releaseLock();
        resolveDone(getScrapeState());
      }
    }
  })();

  return { started: true, state, done };
}
