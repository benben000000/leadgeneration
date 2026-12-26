import { config } from './config.js';
import { loadLeads, markPushed } from './store.js';
import { integrationStatus, pushLeadsToAirtable, pushLeadsToZapier } from './mcp.js';

/**
 * Large pushes are paced and capped per run:
 *  - Airtable: batches of 10 records per call (its limit), a short pause
 *    between calls, retries on 429/5xx, and at most AIRTABLE_SYNC_LIMIT leads
 *    per run (default 1000 = 100 calls).
 *  - Zapier: one record per call (the MCP tool has no list input), one MCP
 *    session for the whole run, a pause between calls, retries, and at most
 *    ZAPIER_SYNC_LIMIT leads per run (default 300).
 * Leads are marked as pushed after each successful batch, so a run that stops
 * partway (rate limit, account limit, network) keeps its progress and the next
 * run resumes with the leads that are still unpushed.
 */

function pendingLeads(leads, target) {
  return leads.filter((lead) => lead.email && !(lead.pushed && lead.pushed[target]));
}

function plural(count, one, many) {
  return `${count} ${count === 1 ? one : many}`;
}

function resultMessage(name, res, limitEnv) {
  const parts = [];
  if (res.pushed) parts.push(`${plural(res.pushed, 'lead', 'leads')} sent to ${name}`);
  if (res.failed) parts.push(`${plural(res.failed, 'lead', 'leads')} failed`);
  if (res.error) parts.push(`stopped: ${res.error}`);
  if (res.remaining > 0) {
    parts.push(
      `${plural(res.remaining, 'lead', 'leads')} still waiting for the next sync${
        limitEnv && limitEnv > 0 ? ` (cap ${limitEnv} per run — raise ${name === 'Airtable' ? 'AIRTABLE_SYNC_LIMIT' : 'ZAPIER_SYNC_LIMIT'} to send more)` : ''
      }`,
    );
  }
  return `${parts.join('. ')}.`;
}

async function pushAirtableLeads(targets) {
  const limit = config.sync.airtable.limit;
  const batch = limit > 0 ? targets.slice(0, limit) : targets;
  let pushed = 0;
  let error = null;
  try {
    const result = await pushLeadsToAirtable(batch, {
      onPushed: (serials) => markPushed(serials, 'airtable'),
    });
    pushed = result.pushed;
  } catch (err) {
    if (Number.isInteger(err.pushed)) pushed = err.pushed;
    if (Array.isArray(err.pushedSerials) && err.pushedSerials.length) {
      markPushed(err.pushedSerials, 'airtable');
    }
    error = err.message;
  }
  return { pushed, failed: error ? batch.length - pushed : 0, remaining: targets.length - pushed, error, limit };
}

async function pushZapierLeads(targets) {
  const limit = config.sync.zapier.limit;
  const batch = limit > 0 ? targets.slice(0, limit) : targets;
  let pushed = 0;
  let failed = 0;
  let error = null;
  try {
    const result = await pushLeadsToZapier(batch, {
      onPushed: (serials) => markPushed(serials, 'zapier'),
    });
    pushed = result.pushed;
    failed = result.failed;
    if (result.pushedSerials.length) markPushed(result.pushedSerials, 'zapier');
    error = result.stopped || null;
  } catch (err) {
    error = err.message;
  }
  return { pushed, failed, remaining: targets.length - pushed, error, limit };
}

export async function syncToAirtable({ serial } = {}) {
  const status = integrationStatus().airtable;
  if (!status.configured || !status.ready) throw new Error(status.detail);

  const all = loadLeads();
  const targets = serial
    ? all.filter((lead) => String(lead.serial) === String(serial))
    : pendingLeads(all, 'airtable');

  if (!targets.length) {
    return {
      target: 'airtable',
      pushed: 0,
      failed: 0,
      remaining: 0,
      message: serial
        ? 'That lead was not found.'
        : 'Nothing new to send. All leads are already in Airtable.',
    };
  }

  const res = await pushAirtableLeads(targets);
  if (!res.pushed && res.error) throw new Error(`Airtable MCP: ${res.error}`);
  return { target: 'airtable', ...res, message: resultMessage('Airtable', res, res.limit) };
}

export async function syncToZapier({ serial } = {}) {
  const status = integrationStatus().zapier;
  if (!status.ready) throw new Error(status.detail);

  const all = loadLeads();
  const targets = serial
    ? all.filter((lead) => String(lead.serial) === String(serial))
    : pendingLeads(all, 'zapier');

  if (!targets.length) {
    return {
      target: 'zapier',
      pushed: 0,
      failed: 0,
      remaining: 0,
      message: serial
        ? 'That lead was not found.'
        : 'Nothing new to send. Every lead was already sent to Zapier.',
    };
  }

  const res = await pushZapierLeads(targets);
  if (!res.pushed && res.error) throw new Error(`Zapier MCP: ${res.error}`);
  return { target: 'zapier', ...res, message: resultMessage('Zapier', res, res.limit) };
}

/** Push freshly scraped leads to every connected integration. Never throws. */
export async function autoSync(serials) {
  const results = {};
  const wanted = new Set(serials.map(String));
  const leads = loadLeads().filter((lead) => wanted.has(String(lead.serial)) && lead.email);
  if (!leads.length) return results;

  const status = integrationStatus();

  if (status.airtable.ready) {
    try {
      const fresh = pendingLeads(leads, 'airtable');
      if (fresh.length) {
        const res = await pushAirtableLeads(fresh);
        results.airtable = res.error
          ? { pushed: res.pushed, remaining: res.remaining, error: res.error }
          : { pushed: res.pushed, remaining: res.remaining };
      }
    } catch (err) {
      results.airtable = { error: err.message };
    }
  }

  if (status.zapier.ready) {
    try {
      const fresh = pendingLeads(leads, 'zapier');
      if (fresh.length) {
        const res = await pushZapierLeads(fresh);
        results.zapier = res.error
          ? { pushed: res.pushed, failed: res.failed, remaining: res.remaining, error: res.error }
          : { pushed: res.pushed, failed: res.failed, remaining: res.remaining };
      }
    } catch (err) {
      results.zapier = { error: err.message };
    }
  }

  return results;
}

export function zapierInstructions() {
  return `Zapier MCP URL: ${config.zapier.mcpUrl}`;
}
