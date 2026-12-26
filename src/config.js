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

loadEnvFile(path.join(ROOT, '.env'));

const env = process.env;
const isWin = process.platform === 'win32';
const port = Number(env.PORT || 3000);
const demoPort = Number(env.DEMO_PORT || 3001);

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
    classes: (env.USPTO_CLASSES || '025')
      .split(',')
      .map((c) => c.trim())
      .filter(Boolean),
    days: Number(env.USPTO_DAYS || 7),
    delay: Number(env.SCRAPE_DELAY || 2.5),
    // Max new leads per refresh run (0 = all). Useful to keep USPTO traffic gentle.
    limit: Number(env.SCRAPE_LIMIT || 0),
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
};
