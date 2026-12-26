import { config } from './config.js';
import { loadLeads, markPushed } from './store.js';
import {
  integrationStatus,
  isZapierActionMode,
  listZapierTools,
  pushLeadToZapier,
  pushLeadsToAirtable,
} from './mcp.js';

export async function syncToAirtable({ serial } = {}) {
  const status = integrationStatus().airtable;
  if (!status.configured || !status.ready) throw new Error(status.detail);

  const all = loadLeads();
  const targets = serial
    ? all.filter((lead) => String(lead.serial) === String(serial))
    : all.filter((lead) => lead.email && !(lead.pushed && lead.pushed.airtable));

  if (!targets.length) {
    return {
      target: 'airtable',
      pushed: 0,
      message: serial
        ? 'That lead was not found.'
        : 'Nothing new to send. All leads are already in Airtable.',
    };
  }

  const result = await pushLeadsToAirtable(targets);
  markPushed(targets.map((lead) => lead.serial), 'airtable');
  return {
    target: 'airtable',
    pushed: result.pushed,
    message: `${result.pushed} lead${result.pushed === 1 ? '' : 's'} sent to Airtable.`,
  };
}

export async function syncToZapier({ serial } = {}) {
  const status = integrationStatus().zapier;
  if (!status.ready) throw new Error(status.detail);

  const all = loadLeads();
  const targets = serial
    ? all.filter((lead) => String(lead.serial) === String(serial))
    : all.filter((lead) => lead.email && !(lead.pushed && lead.pushed.zapier));

  if (!targets.length) {
    return {
      target: 'zapier',
      pushed: 0,
      failed: 0,
      message: serial
        ? 'That lead was not found.'
        : 'Nothing new to send. Every lead was already sent to Zapier.',
    };
  }

  const tools = isZapierActionMode() ? null : await listZapierTools();
  const sent = [];
  const errors = [];
  for (const lead of targets) {
    try {
      await pushLeadToZapier(lead, tools);
      sent.push(String(lead.serial));
    } catch (err) {
      errors.push(`${lead.serial}: ${err.message}`);
      if (sent.length === 0 && errors.length >= 3) break;
    }
  }
  if (sent.length) markPushed(sent, 'zapier');
  if (!sent.length) throw new Error(`Zapier MCP: ${errors[0] || 'no leads were sent.'}`);
  return {
    target: 'zapier',
    pushed: sent.length,
    failed: errors.length,
    message: `${sent.length} lead${sent.length === 1 ? '' : 's'} sent to Zapier${errors.length ? ` (${errors.length} failed)` : ''}.`,
  };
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
      const fresh = leads.filter((lead) => !(lead.pushed && lead.pushed.airtable));
      if (fresh.length) {
        const result = await pushLeadsToAirtable(fresh);
        markPushed(fresh.map((lead) => lead.serial), 'airtable');
        results.airtable = { pushed: result.pushed };
      }
    } catch (err) {
      results.airtable = { error: err.message };
    }
  }

  if (status.zapier.ready) {
    try {
      const fresh = leads.filter((lead) => !(lead.pushed && lead.pushed.zapier));
      const tools = isZapierActionMode() ? null : await listZapierTools();
      const sent = [];
      const errors = [];
      for (const lead of fresh) {
        try {
          await pushLeadToZapier(lead, tools);
          sent.push(String(lead.serial));
        } catch (err) {
          errors.push(err.message);
          if (sent.length === 0) break;
        }
      }
      if (sent.length) markPushed(sent, 'zapier');
      results.zapier = errors.length && !sent.length ? { error: errors[0] } : { pushed: sent.length, failed: errors.length };
    } catch (err) {
      results.zapier = { error: err.message };
    }
  }

  return results;
}

export function zapierInstructions() {
  return `Zapier MCP URL: ${config.zapier.mcpUrl}`;
}
