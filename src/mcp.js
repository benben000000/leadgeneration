import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { config } from './config.js';

/* --------------------------- MCP client core --------------------------- */

function serviceConfig(service) {
  if (service === 'airtable') {
    return {
      name: 'Airtable',
      url: config.airtable.mcpUrl,
      token: config.airtable.pat,
      tokenEnv: 'AIRTABLE_PAT',
    };
  }
  if (service === 'zapier') {
    return {
      name: 'Zapier',
      url: config.zapier.mcpUrl,
      token: config.zapier.token,
      tokenEnv: 'ZAPIER_MCP_TOKEN',
    };
  }
  throw new Error(`Unknown MCP service: ${service}`);
}

async function withMcp(service, fn) {
  const conf = serviceConfig(service);
  if (!conf.token) {
    throw new Error(`${conf.name} MCP is not connected. Add ${conf.tokenEnv} to .env and restart.`);
  }
  const client = new Client({ name: 'leadscout', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(conf.url), {
    requestInit: { headers: { Authorization: `Bearer ${conf.token}` } },
  });
  try {
    await client.connect(transport);
    return await fn(client);
  } finally {
    try {
      await client.close();
    } catch {
      /* ignore close errors */
    }
  }
}

function toolText(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content
    .filter((item) => item && item.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text)
    .join('\n');
}

export function parseMcpJson(result) {
  const text = toolText(result);
  // Some servers (e.g. Airtable list_bases) return data only as structuredContent.
  if (!text && result && result.structuredContent !== undefined) return result.structuredContent;
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

export function deepFind(value, tester, depth = 0) {
  if (value == null || depth > 10) return undefined;
  const hit = tester(value);
  if (hit !== undefined) return hit;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = deepFind(item, tester, depth + 1);
      if (found !== undefined) return found;
    }
  } else if (typeof value === 'object') {
    for (const item of Object.values(value)) {
      const found = deepFind(item, tester, depth + 1);
      if (found !== undefined) return found;
    }
  }
  return undefined;
}

/* ------------------------------- Airtable ------------------------------ */

async function callAirtable(name, args) {
  return withMcp('airtable', async (client) => {
    const result = await client.callTool({ name, arguments: args });
    if (result?.isError) throw new Error(toolText(result) || `${name} failed`);
    return result;
  });
}

export async function listAirtableTools() {
  return withMcp('airtable', async (client) => (await client.listTools()).tools || []);
}

export async function listWorkspaces() {
  return parseMcpJson(await callAirtable('list_workspaces', {}));
}

export async function listBases() {
  return parseMcpJson(await callAirtable('list_bases', {}));
}

export async function listTables(baseId) {
  return parseMcpJson(await callAirtable('list_tables_for_base', { baseId }));
}

export async function createBase(args) {
  return parseMcpJson(await callAirtable('create_base', args));
}

export async function createTable(args) {
  return parseMcpJson(await callAirtable('create_table', args));
}

export async function addField({ baseId, tableId, name, type }) {
  try {
    return parseMcpJson(await callAirtable('create_field', { baseId, tableId, field: { name, type } }));
  } catch {
    return parseMcpJson(await callAirtable('create_field', { baseId, tableId, name, type }));
  }
}

export function extractTables(data) {
  const found = [];
  const visit = (node, depth) => {
    if (!node || depth > 10) return;
    if (Array.isArray(node)) {
      node.forEach((item) => visit(item, depth + 1));
      return;
    }
    if (typeof node !== 'object') return;
    if (Array.isArray(node.tables)) {
      node.tables.forEach((t) => found.push(t));
      return;
    }
    if (Array.isArray(node.fields) && typeof node.id === 'string' && node.id.startsWith('tbl')) {
      found.push(node);
      return;
    }
    Object.values(node).forEach((item) => visit(item, depth + 1));
  };
  visit(data, 0);
  const byId = new Map();
  for (const table of found) {
    if (table && table.id) byId.set(table.id, table);
  }
  return [...byId.values()];
}

/** Fields written to Airtable (keys match the table created by setup_airtable.mjs). */
export function airtableFields(lead) {
  return {
    Source: lead.source || 'USPTO',
    Serial: String(lead.serial || ''),
    Mark: lead.mark || 'Design-only mark',
    Owner: lead.owner || '',
    Email: lead.email || '',
    Phone: lead.phone || (lead.phones || [])[0] || '',
    Website: lead.website || '',
    'Filing Date': lead.filingDate || '',
    'Filed ITU': Boolean(lead.itu),
    Basis: lead.basis || '',
    Class: (lead.classes || []).join(', ') || lead.equipmentClass || '',
    Category: lead.category || '',
    Status: lead.status || '',
    'Goods & Services': (lead.goodsServices || '').slice(0, 9000),
    'TSDR Link': lead.sourceUrl || lead.tsdrUrl || '',
  };
}

async function resolveTable() {
  const baseId = config.airtable.baseId;
  if (!baseId) {
    throw new Error('AIRTABLE_BASE_ID is missing. Run: npm run airtable:setup');
  }
  // The MCP write tool wants field IDs (fld…), so always read the table schema.
  const schema = await listTables(baseId);
  const tables = extractTables(schema);
  let table;
  if (config.airtable.tableId) {
    table = tables.find((t) => t.id === config.airtable.tableId) || { id: config.airtable.tableId };
  } else {
    const wanted = config.airtable.tableName;
    table = tables.find((t) => t.id === wanted || t.name === wanted);
    if (!table) {
      const names = tables.map((t) => t.name || t.id).join(', ') || 'none';
      throw new Error(`Table "${wanted}" was not found in the base (found: ${names}). Run: npm run airtable:setup`);
    }
  }
  const fieldIds = Array.isArray(table.fields)
    ? new Map(table.fields.map((f) => [f.name, f.id]))
    : null;
  return { baseId, tableId: table.id, fieldIds };
}

function buildRecord(lead, fieldIds) {
  const fields = {};
  for (const [name, value] of Object.entries(airtableFields(lead))) {
    if (value === '' || value == null) continue;
    if (fieldIds) {
      const id = fieldIds.get(name);
      if (!id) continue; // column not present in the table
      fields[id] = value;
    } else {
      fields[name] = value;
    }
  }
  return { fields };
}

export async function pushLeadsToAirtable(leads) {
  if (!config.airtable.pat) {
    throw new Error('Airtable MCP is not connected. Add AIRTABLE_PAT to .env and restart.');
  }
  const { baseId, tableId, fieldIds } = await resolveTable();
  let pushed = 0;
  for (let i = 0; i < leads.length; i += 10) {
    const chunk = leads.slice(i, i + 10);
    const records = chunk.map((lead) => buildRecord(lead, fieldIds));
    await callAirtable('create_records_for_table', { baseId, tableId, records });
    pushed += chunk.length;
  }
  return { pushed, baseId, tableId };
}

/* -------------------------------- Zapier ------------------------------- */

export async function listZapierTools() {
  return withMcp('zapier', async (client) => (await client.listTools()).tools || []);
}

async function callZapierTool(name, args) {
  return withMcp('zapier', async (client) => {
    const result = await client.callTool({ name, arguments: args });
    if (result?.isError) throw new Error(toolText(result) || `${name} failed`);
    return result;
  });
}

export function leadSummary(lead) {
  const source = lead.source === 'FCC' ? 'FCC' : 'USPTO';
  const lines = [
    `Source: ${source}`,
    `Mark: ${lead.mark || 'Design-only mark'}`,
    `Serial: ${lead.serial}`,
    `Owner: ${lead.owner || ''}`,
    `Email: ${lead.email || ''}`,
    `Phone: ${lead.phone || (lead.phones || []).join(', ') || ''}`,
    `Filing date: ${lead.filingDate || ''}`,
  ];
  if (source === 'FCC') {
    if (lead.model) lines.push(`Model: ${lead.model}`);
    if (lead.equipmentClass) lines.push(`Equipment class: ${lead.equipmentClass}`);
    if (lead.website) lines.push(`Website: ${lead.website}`);
  } else {
    lines.push(`Filed ITU: ${lead.itu ? 'YES' : 'NO'} (${lead.basis || ''})`);
  }
  lines.push(`Category: ${lead.category || ''}`);
  lines.push(`Class: ${(lead.classes || []).join(', ') || lead.equipmentClass || ''}`);
  lines.push(`Status: ${lead.status || ''}`);
  lines.push(`Link: ${lead.sourceUrl || lead.tsdrUrl || ''}`);
  return lines.join('\n');
}

export function leadFields(lead) {
  return {
    source: lead.source === 'FCC' ? 'FCC' : 'USPTO',
    serial: lead.serial || '',
    mark: lead.mark || 'Design-only mark',
    wordmark: lead.mark || '',
    owner: lead.owner || '',
    applicant: lead.owner || '',
    company: lead.owner || '',
    email: lead.email || '',
    emails: (lead.emails && lead.emails.length ? lead.emails : [lead.email]).filter(Boolean).join(', '),
    filingDate: lead.filingDate || '',
    filing_date: lead.filingDate || '',
    filedDate: lead.filingDate || '',
    phone: lead.phone || (lead.phones || [])[0] || '',
    phones: (lead.phones || []).join(', '),
    website: lead.website || '',
    basis: lead.basis || '',
    itu: lead.itu ? 'YES' : lead.source === 'FCC' ? 'N/A' : 'NO',
    category: lead.category || '',
    classes: (lead.classes || []).join(', ') || lead.equipmentClass || '',
    equipmentClass: lead.equipmentClass || '',
    model: lead.model || '',
    status: lead.status || '',
    statusDate: lead.statusDate || '',
    goodsServices: lead.goodsServices || '',
    tsdrUrl: lead.sourceUrl || lead.tsdrUrl || '',
    sourceUrl: lead.sourceUrl || lead.tsdrUrl || '',
    url: lead.sourceUrl || lead.tsdrUrl || '',
    summary: leadSummary(lead),
    payload: lead,
  };
}

function fillTemplate(node, fields) {
  if (typeof node === 'string') {
    const exact = /^\{\{\s*([\w.]+)\s*\}\}$/.exec(node.trim());
    if (exact) return fields[exact[1]] ?? '';
    return node.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, key) => String(fields[key] ?? ''));
  }
  if (Array.isArray(node)) return node.map((item) => fillTemplate(item, fields));
  if (node && typeof node === 'object') {
    const out = {};
    for (const [key, value] of Object.entries(node)) out[key] = fillTemplate(value, fields);
    return out;
  }
  return node;
}

function heuristicArgs(tool, lead) {
  const props = tool?.inputSchema?.properties || {};
  const required = new Set(tool?.inputSchema?.required || []);
  const keys = Object.keys(props);
  if (!keys.length) return {};
  const fields = leadFields(lead);
  const args = {};
  for (const key of keys) {
    const k = key.toLowerCase().replace(/[^a-z0-9]/g, '');
    const prop = props[key] || {};
    let value;
    if (
      ['data', 'payload', 'body', 'json', 'record', 'row'].includes(k) &&
      (prop.type === 'object' || prop.type === 'string' || prop.type === undefined)
    ) {
      value = prop.type === 'string' ? JSON.stringify(lead) : lead;
    } else if (k.includes('email')) {
      value = k.includes('subject') ? `${lead.mark || 'Trademark'} application ${lead.serial} — intent to use` : fields.email;
    } else if (k.includes('firstname') || k === 'fname') {
      const parts = String(lead.owner || '').split(/\s+/);
      value = parts[0] || '';
    } else if (k.includes('lastname') || k === 'lname') {
      const parts = String(lead.owner || '').split(/\s+/);
      value = parts.slice(1).join(' ');
    } else if (k.includes('serial')) {
      value = lead.serial;
    } else if (k.includes('mark') || k.includes('trademark') || k.includes('wordmark')) {
      value = lead.mark || 'Design-only mark';
    } else if (k.includes('owner') || k.includes('applicant') || k.includes('company') || k.includes('organization') || k.includes('account')) {
      value = lead.owner || '';
    } else if (k.includes('filing') || k.includes('filed') || k === 'date') {
      value = lead.filingDate || '';
    } else if (k.includes('basis') || k === 'itu' || k.includes('fileditu')) {
      value = lead.itu ? 'YES' : 'NO';
    } else if (k.includes('class')) {
      value = (lead.classes || []).join(', ');
    } else if (k.includes('category') || k.includes('industry')) {
      value = lead.category || '';
    } else if (k.includes('status')) {
      value = lead.status || '';
    } else if (k.includes('goods') || k.includes('description') || k.includes('notes') || k.includes('note') || k.includes('body') || k.includes('content') || k.includes('message') || k.includes('comment') || k.includes('summary')) {
      value = fields.summary;
    } else if (k.includes('tsdr') || k.includes('url') || k.includes('link') || k.includes('website')) {
      value = lead.tsdrUrl || '';
    } else if (k.includes('name') || k.includes('title') || k.includes('subject')) {
      value = `${lead.mark || 'Trademark'} (SN ${lead.serial})`;
    } else if (k.includes('phone')) {
      value = '';
    } else if (required.has(key)) {
      value = fields.summary;
    } else {
      continue;
    }
    if ((value === '' || value == null) && !required.has(key)) continue;
    args[key] = value;
  }
  return args;
}

/** True when leads go through Zapier's generic execute_zapier_write_action tool. */
export function isZapierActionMode() {
  return Boolean(config.zapier.app && config.zapier.action);
}

function zapierTemplateArgs(lead) {
  if (!config.zapier.argsTemplate) return null;
  let template;
  try {
    template = JSON.parse(config.zapier.argsTemplate);
  } catch (err) {
    throw new Error(`ZAPIER_TOOL_ARGS is not valid JSON: ${err.message}`);
  }
  return fillTemplate(template, leadFields(lead));
}

export async function pushLeadToZapier(lead, tools = null) {
  if (!config.zapier.token) {
    throw new Error('Zapier MCP is not connected. Add ZAPIER_MCP_TOKEN to .env and restart.');
  }
  const templateArgs = zapierTemplateArgs(lead);

  if (isZapierActionMode()) {
    if (!templateArgs) {
      throw new Error('ZAPIER_TOOL_ARGS (JSON template) is required when ZAPIER_APP and ZAPIER_ACTION are set.');
    }
    const result = await callZapierTool('execute_zapier_write_action', {
      selected_api: config.zapier.app,
      action: config.zapier.action,
      ...(config.zapier.toolName ? { tool_name: config.zapier.toolName } : {}),
      params: templateArgs,
    });
    return {
      tool: config.zapier.toolName || `${config.zapier.app}:${config.zapier.action}`,
      args: templateArgs,
      result: parseMcpJson(result),
    };
  }

  const available = tools || (await listZapierTools());
  let tool;
  if (config.zapier.toolName) {
    tool = available.find((t) => t.name === config.zapier.toolName);
    if (!tool) {
      throw new Error(
        `Zapier tool "${config.zapier.toolName}" was not found. Available: ${available.map((t) => t.name).join(', ') || 'none'}`,
      );
    }
  } else if (available.length === 1) {
    tool = available[0];
  } else {
    throw new Error(
      `Set ZAPIER_TOOL_NAME in .env. Available Zapier tools: ${available.map((t) => t.name).join(', ') || 'none'}`,
    );
  }
  const args = templateArgs || heuristicArgs(tool, lead);
  const result = await callZapierTool(tool.name, args);
  return { tool: tool.name, args, result: parseMcpJson(result) };
}

/* ------------------------------- status -------------------------------- */

export function integrationStatus() {
  const a = config.airtable;
  const z = config.zapier;
  return {
    airtable: {
      configured: Boolean(a.pat),
      ready: Boolean(a.pat && a.baseId),
      detail: !a.pat
        ? 'Not connected. Add AIRTABLE_PAT to .env.'
        : !a.baseId
          ? 'Token saved. Run: npm run airtable:setup'
          : `Connected to base ${a.baseId}.`,
    },
    zapier: (() => {
      const actionMode = Boolean(z.app && z.action);
      let detail;
      if (!z.token) detail = 'Not connected. Add ZAPIER_MCP_TOKEN to .env.';
      else if (actionMode && !z.argsTemplate) detail = `Set ZAPIER_TOOL_ARGS (JSON template) in .env for ${z.app} → ${z.action}.`;
      else if (actionMode) detail = `Connected — ${z.app} → ${z.action}.`;
      else if (!z.toolName) detail = 'Token saved. Pick a tool (npm run mcp:check) and set ZAPIER_TOOL_NAME.';
      else detail = `Connected — tool: ${z.toolName}.`;
      return {
        configured: Boolean(z.token),
        ready: Boolean(z.token && (actionMode ? z.argsTemplate : z.toolName)),
        detail,
      };
    })(),
  };
}
