import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadEnvFile(file) {
  if (!fs.existsSync(file)) return;
  const text = fs.readFileSync(file, 'utf8');
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    // Non-empty values in .env win over ambient shell variables (e.g. a tool
    // that injects PORT). Empty placeholders never hide real env variables.
    if (value !== '' || !(key in process.env)) process.env[key] = value;
  }
}

/** Update or append KEY=VALUE pairs in an env file. */
export function upsertEnv(file, updates) {
  const lines = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split(/\r?\n/) : [];
  const pending = { ...updates };
  const out = lines.map((line) => {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line);
    if (match && match[1] in pending) {
      const key = match[1];
      const value = pending[key];
      delete pending[key];
      return `${key}=${value}`;
    }
    return line;
  });
  for (const [key, value] of Object.entries(pending)) out.push(`${key}=${value}`);
  fs.writeFileSync(file, out.join('\n').replace(/\n+$/, '') + '\n');
}

function envNumber(value, fallback) {
  if (value === undefined || value === '') return fallback;
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function parseClock(value, fallback = '23:15') {
  const text = String(value || '').trim();
  const match = /^(\d{1,2}):(\d{2})$/.exec(text) || /^(\d{1,2}):(\d{2})$/.exec(fallback);
  const hours = Math.min(23, Math.max(0, Number(match[1])));
  const minutes = Math.min(59, Math.max(0, Number(match[2])));
  return hours * 60 + minutes;
}

loadEnvFile(path.join(ROOT, '.env'));

const env = process.env;
const isWin = process.platform === 'win32';
const port = Number(env.PORT || 3000);
const demoPort = Number(env.DEMO_PORT || 3001);
const scrapeAt = env.SCRAPE_AT || '23:15';

export const config = {
  root: ROOT,
  host: env.HOST || '127.0.0.1',
  port,
  demoPort,
  appUrl: env.APP_URL || `http://127.0.0.1:${port}`,
  demoUrl: env.DEMO_URL || `http://127.0.0.1:${demoPort}`,
  appName: 'Leadscout',
  freeLeadLimit: Math.max(1, Number(env.FREE_LEAD_LIMIT || 10)),
  premiumPrice: Number(env.PREMIUM_PRICE || 29),
  cookieSecure: env.COOKIE_SECURE === '1',
  dataDir: path.join(ROOT, 'data'),
  envFile: path.join(ROOT, '.env'),
  pythonBin: env.PYTHON_BIN || path.join(ROOT, '.venv', isWin ? 'Scripts/python.exe' : 'bin/python'),
  scraper: path.join(ROOT, 'scraper', 'scrape_uspto.py'),
  uspto: {
    // Empty = all classes (all companies). Set e.g. 025,018 to narrow the search.
    classes: (env.USPTO_CLASSES || '')
      .split(',')
      .map((c) => c.trim())
      .filter(Boolean),
    days: Number(env.USPTO_DAYS || 7),
    delay: Number(env.SCRAPE_DELAY || 2.5),
    // Max new leads per refresh run (0 = all).
    limit: Number(env.SCRAPE_LIMIT || 0),
  },
  registry: {
    // Public business registries (state / city open-data portals).
    enabled: env.REGISTRY_ENABLED !== '0',
    days: Math.max(1, Number(env.REGISTRY_DAYS || 7)),
    delay: Number(env.REGISTRY_DELAY || 0.2),
    limit: Number(env.REGISTRY_LIMIT || 0),
  },
  fcc: {
    enabled: env.FCC_ENABLED !== '0',
    // Days back from today in US Eastern time (1 = today only, latest day if empty).
    days: Math.max(1, Number(env.FCC_DAYS || 1)),
    delay: Number(env.FCC_DELAY || 2),
    limit: Number(env.FCC_LIMIT || 0),
    timeZone: env.FCC_TZ || 'America/New_York',
  },
  schedule: {
    enabled: env.SCHEDULE_ENABLED !== '0',
    at: scrapeAt,
    atMinutes: parseClock(scrapeAt),
    timeZone: env.SCRAPE_TZ || 'America/New_York',
  },
  airtable: {
    mcpUrl: env.AIRTABLE_MCP_URL || 'https://mcp.airtable.com/mcp',
    pat: env.AIRTABLE_PAT || '',
    baseId: env.AIRTABLE_BASE_ID || '',
    tableId: env.AIRTABLE_TABLE_ID || '',
    tableName: env.AIRTABLE_TABLE || 'Leads',
  },
  zapier: {
    mcpUrl: env.ZAPIER_MCP_URL || 'https://mcp.zapier.com/api/v1/connect',
    token: env.ZAPIER_MCP_TOKEN || '',
    // Generic Zapier MCP mode: leads go through execute_zapier_write_action.
    app: env.ZAPIER_APP || '',
    action: env.ZAPIER_ACTION || '',
    toolName: env.ZAPIER_TOOL_NAME || '',
    argsTemplate: env.ZAPIER_TOOL_ARGS || '',
  },
  sync: {
    // Cap = max leads pushed to a target per sync run (0 = no cap). The rest
    // stays unpushed and the next sync resumes where this one stopped.
    airtable: {
      limit: Math.max(0, envNumber(env.AIRTABLE_SYNC_LIMIT, 1000)),
      batchSize: 10, // Airtable accepts at most 10 records per create call
      pauseMs: Math.max(0, envNumber(env.AIRTABLE_SYNC_PAUSE_MS, 350)), // stays under 5 requests/second
      retries: Math.max(0, envNumber(env.SYNC_RETRIES, 3)),
    },
    zapier: {
      limit: Math.max(0, envNumber(env.ZAPIER_SYNC_LIMIT, 250)),
      pauseMs: Math.max(0, envNumber(env.ZAPIER_SYNC_PAUSE_MS, 400)),
      retries: Math.max(0, envNumber(env.SYNC_RETRIES, 3)),
      maxConsecutiveFailures: 3,
      markEvery: 10,
    },
  },
};
