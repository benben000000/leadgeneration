import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { mergeLeads, updateMeta } from './store.js';
import { autoSync } from './sync.js';

function emptyState() {
  return {
    running: false,
    phase: 'idle',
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
  };
}

let state = emptyState();

export function getScrapeState() {
  return { ...state };
}

function cleanStderr(text) {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !/^\d{4}-\d{2}-\d{2} .*INFO:/.test(line) && !line.startsWith('INFO:'))
    .filter((line) => !line.startsWith('[202'));
  return lines.slice(-2).join(' ').slice(0, 300);
}

/**
 * Run scraper/scrape_uspto.py. Scraped leads are merged into the store and,
 * when push is true, sent to connected Airtable / Zapier MCP servers.
 */
export function runScrape(options = {}) {
  if (state.running) {
    return { started: false, state: getScrapeState(), done: Promise.resolve(getScrapeState()) };
  }

  const days = Math.min(Math.max(Number(options.days) || config.uspto.days, 1), 31);
  const delay = options.delay != null ? Number(options.delay) : config.uspto.delay;
  const limit = options.limit != null ? Number(options.limit) : 0;
  const push = options.push !== false;

  const outFile = path.join(config.dataDir, 'scrape-result.json');
  const knownFile = path.join(config.dataDir, 'leads.json');
  const args = [
    config.scraper,
    '--days',
    String(days),
    '--class',
    config.uspto.classes.join(','),
    '--delay',
    String(delay),
    '--known',
    knownFile,
    '--out',
    outFile,
  ];
  if (limit > 0) args.push('--limit', String(limit));

  state = {
    ...emptyState(),
    running: true,
    phase: 'starting',
    startedAt: new Date().toISOString(),
    message: 'Starting the USPTO scraper…',
  };

  let resolveDone;
  const done = new Promise((resolve) => {
    resolveDone = resolve;
  });

  if (!fs.existsSync(config.pythonBin)) {
    state = {
      ...state,
      running: false,
      phase: 'error',
      error: `Python environment not found at ${config.pythonBin}. Run the setup steps in README.md.`,
      message: 'Python environment missing.',
      finishedAt: new Date().toISOString(),
    };
    resolveDone(getScrapeState());
    return { started: false, state: getScrapeState(), done };
  }

  let child;
  try {
    child = spawn(config.pythonBin, args, {
      cwd: config.root,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1' },
      windowsHide: true,
    });
  } catch (err) {
    state = {
      ...state,
      running: false,
      phase: 'error',
      error: `Could not start the scraper: ${err.message}`,
      message: `Could not start the scraper: ${err.message}`,
      finishedAt: new Date().toISOString(),
    };
    resolveDone(getScrapeState());
    return { started: false, state: getScrapeState(), done };
  }

  let stderrTail = '';
  let doneSummary = null;
  let finishStarted = false;
  let buffer = '';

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
      if (Number.isFinite(data.scanned)) state.scanned = data.scanned;
      if (Number.isFinite(data.total)) state.total = data.total;
      if (Number.isFinite(data.added)) state.added = data.added;
      if (Number.isFinite(data.skippedKnown)) state.skippedKnown = data.skippedKnown;
      if (Number.isFinite(data.noEmail)) state.noEmail = data.noEmail;
      if (data.message) state.message = data.message;
      if (data.serial) state.lastSerial = data.serial;
    } else if (kind === 'LOG' && data?.message) {
      state.message = data.message;
    } else if (kind === 'ERROR') {
      const message = (data && (data.message || data.error)) || raw || 'Scraper error';
      state.error = message;
      state.message = message;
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

  const finish = async (code, spawnError) => {
    if (finishStarted) return;
    finishStarted = true;
    if (buffer.trim()) handleLine(buffer.trim());

    let merged = { added: 0, updated: 0 };
    let scrapedSerials = [];
    let scrapedCount = 0;
    try {
      if (fs.existsSync(outFile)) {
        const result = JSON.parse(fs.readFileSync(outFile, 'utf8'));
        const leads = Array.isArray(result.leads) ? result.leads : [];
        scrapedCount = leads.length;
        scrapedSerials = leads.map((lead) => String(lead.serial));
        if (leads.length) merged = mergeLeads(leads);
        updateMeta({ lastScrapeAt: new Date().toISOString(), lastScrape: result.meta || null });
      }
    } catch (err) {
      state.error = state.error || `Could not read scraper output: ${err.message}`;
    }

    state.running = false;
    state.finishedAt = new Date().toISOString();
    state.scraped = scrapedCount;
    state.added = merged.added;

    if (spawnError) {
      state.phase = 'error';
      state.error = spawnError;
      state.message = spawnError;
    } else if (code !== 0) {
      state.phase = 'error';
      state.error =
        state.error || doneSummary?.error || cleanStderr(stderrTail) || `Scraper exited with code ${code}.`;
      state.message = state.error;
    } else {
      state.phase = 'done';
      state.error = null;
      const skipped = state.skippedKnown || 0;
      state.message = `Done. ${merged.added} new lead${merged.added === 1 ? '' : 's'} added${skipped ? ` (${skipped} already saved)` : ''}.`;
      if (push && scrapedSerials.length) {
        try {
          state.push = await autoSync(scrapedSerials);
        } catch (err) {
          state.push = { error: err.message };
        }
      }
      if (state.push) {
        const parts = [];
        if (state.push.airtable?.pushed) parts.push(`Airtable +${state.push.airtable.pushed}`);
        if (state.push.zapier?.pushed) parts.push(`Zapier +${state.push.zapier.pushed}`);
        if (state.push.airtable?.error) parts.push(`Airtable: ${state.push.airtable.error}`);
        if (state.push.zapier?.error) parts.push(`Zapier: ${state.push.zapier.error}`);
        if (parts.length) state.message += ` ${parts.join(' · ')}`;
      }
    }

    resolveDone(getScrapeState());
  };

  child.on('error', (err) => finish(1, `Could not start the scraper: ${err.message}`));
  child.on('close', (code) => finish(code ?? 1));

  return { started: true, state: getScrapeState(), done };
}
