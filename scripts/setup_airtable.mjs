#!/usr/bin/env node
/**
 * Create the "Lead Generation" base and "Leads" table in Airtable through the
 * Airtable MCP server, then save AIRTABLE_BASE_ID / AIRTABLE_TABLE_ID to .env.
 *
 *   npm run airtable:setup              # use first workspace (or the existing base)
 *   npm run airtable:setup -- --workspace wspXXXX
 *
 * Requires AIRTABLE_PAT in .env with scopes:
 *   data.records:read, data.records:write, schema.bases:read, schema.bases:write,
 *   workspacesAndBases:read
 * and the workspace (or all workspaces) added under the token's Access list.
 */
import { config, upsertEnv } from '../src/config.js';
import {
  addField,
  createBase,
  createTable,
  deepFind,
  extractTables,
  listBases,
  listTables,
  listWorkspaces,
} from '../src/mcp.js';

const BASE_NAME = 'Lead Generation';
const TABLE_NAME = config.airtable.tableName || 'Leads';

const FIELDS = [
  { name: 'Source', type: 'singleLineText' },
  { name: 'Serial', type: 'singleLineText' },
  { name: 'Mark', type: 'singleLineText' },
  { name: 'Owner', type: 'singleLineText' },
  { name: 'Email', type: 'email' },
  { name: 'Phone', type: 'phoneNumber' },
  { name: 'Website', type: 'url' },
  { name: 'Filing Date', type: 'date', options: { dateFormat: { name: 'iso', format: 'YYYY-MM-DD' } } },
  { name: 'Filed ITU', type: 'checkbox', options: { icon: 'check', color: 'greenBright' } },
  { name: 'Basis', type: 'singleLineText' },
  { name: 'Class', type: 'singleLineText' },
  { name: 'Category', type: 'singleLineText' },
  { name: 'Status', type: 'singleLineText' },
  { name: 'Goods & Services', type: 'multilineText' },
  { name: 'TSDR Link', type: 'url' },
];

const argv = process.argv.slice(2);
function arg(name) {
  const index = argv.indexOf(`--${name}`);
  return index === -1 ? '' : argv[index + 1] || '';
}

function findId(node, prefix) {
  const re = new RegExp(`^${prefix}[A-Za-z0-9]{10,}$`);
  return deepFind(node, (value) => {
    if (typeof value === 'string' && re.test(value)) return value;
    return undefined;
  });
}

function findNamedId(node, prefix, name) {
  // Look for an object with {id: "app..."/"tbl...", name: "..."} in any shape.
  const re = new RegExp(`^${prefix}[A-Za-z0-9]{10,}$`);
  return deepFind(node, (value) => {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const id = value.id || value.baseId || value.tableId;
      if (typeof id === 'string' && re.test(id) && String(value.name || value.displayName || '').toLowerCase() === name.toLowerCase()) {
        return id;
      }
    }
    return undefined;
  });
}

function collectObjectsWithId(node, prefix, out = [], depth = 0) {
  if (!node || depth > 12) return out;
  const re = new RegExp(`^${prefix}[A-Za-z0-9]{10,}$`);
  if (Array.isArray(node)) {
    node.forEach((item) => collectObjectsWithId(item, prefix, out, depth + 1));
    return out;
  }
  if (typeof node !== 'object') return out;
  if (typeof node.id === 'string' && re.test(node.id)) {
    out.push(node);
    return out;
  }
  Object.values(node).forEach((item) => collectObjectsWithId(item, prefix, out, depth + 1));
  return out;
}

function fail(message) {
  console.error(`\nERROR: ${message}`);
  process.exit(1);
}

if (!config.airtable.pat) {
  fail(
    'AIRTABLE_PAT is not set. Open this page, create a token, and paste it into .env:\n' +
      'https://airtable.com/create/tokens/new?scopes=data.records:read,data.records:write,schema.bases:read,schema.bases:write,workspacesAndBases:read&name=Leadscout',
  );
}

console.log('Airtable MCP setup');
console.log(`  server: ${config.airtable.mcpUrl}`);

/* 1. Workspace */
let workspaceId = arg('workspace');
if (!workspaceId) {
  try {
    const workspaces = await listWorkspaces();
    const list = collectObjectsWithId(workspaces, 'wsp');
    if (list.length) {
      workspaceId = list[0].id;
      console.log(`  workspace: ${list.map((w) => `${w.name || '?'} (${w.id})`).join(', ')}`);
    }
  } catch (err) {
    console.error(`\nERROR: Could not list Airtable workspaces: ${err.message}`);
    console.error('Open https://airtable.com/create/tokens, edit your Leadscout token, add the');
    console.error('workspacesAndBases:read scope and your workspace under Access, then run this again.');
    process.exit(1);
  }
}
if (!workspaceId) fail('No Airtable workspace found for this token. Give the token access to at least one workspace.');

/* 2. Existing base? */
const basesRaw = await listBases();
const bases = collectObjectsWithId(basesRaw, 'app');
let baseId = bases.find((b) => String(b.name || '').toLowerCase() === BASE_NAME.toLowerCase())?.id || '';

/* 3. Create base if needed */
if (!baseId) {
  console.log(`  creating base "${BASE_NAME}" in ${workspaceId}…`);
  const created = await createBase({
    workspaceId,
    name: BASE_NAME,
    tables: [{ name: TABLE_NAME, fields: FIELDS }],
  });
  baseId = findId(created, 'app');
  if (!baseId) {
    console.log('  create_base response:', JSON.stringify(created).slice(0, 600));
    fail('Could not read the new base id from the MCP response.');
  }
  const tableId = findId(created, 'tbl') || '';
  console.log(`  base created: ${baseId}${tableId ? `  table: ${tableId}` : ''}`);
  upsertEnv(config.envFile, { AIRTABLE_BASE_ID: baseId, ...(tableId ? { AIRTABLE_TABLE_ID: tableId } : {}) });
  console.log('\nSaved AIRTABLE_BASE_ID to .env. Restart the app to connect.');
  process.exit(0);
}

console.log(`  base found: ${BASE_NAME} (${baseId})`);

/* 4. Existing table? */
let schema = await listTables(baseId);
let tables = extractTables(schema);
let table = tables.find((t) => t.id === TABLE_NAME || String(t.name || '').toLowerCase() === TABLE_NAME.toLowerCase());

if (!table) {
  console.log(`  creating table "${TABLE_NAME}"…`);
  const created = await createTable({ baseId, name: TABLE_NAME, fields: FIELDS });
  const newTableId = findId(created, 'tbl');
  if (!newTableId) {
    console.log('  create_table response:', JSON.stringify(created).slice(0, 600));
    fail('Could not read the new table id from the MCP response.');
  }
  table = { id: newTableId, name: TABLE_NAME };
  schema = await listTables(baseId);
  tables = extractTables(schema);
}

/* 5. Add missing columns (e.g. table already existed with other fields) */
const existing = tables.find((t) => t.id === table.id);
if (existing && Array.isArray(existing.fields)) {
  const have = new Set(existing.fields.map((f) => String(f.name || '').toLowerCase()));
  const missing = FIELDS.filter((f) => !have.has(f.name.toLowerCase()));
  for (const field of missing) {
    console.log(`  adding column ${field.name} (${field.type})…`);
    await addField({ baseId, tableId: table.id, name: field.name, type: field.type });
  }
}

upsertEnv(config.envFile, {
  AIRTABLE_BASE_ID: baseId,
  AIRTABLE_TABLE_ID: table.id,
});
console.log(`  table: ${table.name || TABLE_NAME} (${table.id})`);
console.log('\nSaved AIRTABLE_BASE_ID and AIRTABLE_TABLE_ID to .env. Restart the app to connect.');
process.exit(0);
