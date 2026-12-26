#!/usr/bin/env node
/**
 * Check the Airtable and Zapier MCP connections and list their tools.
 *
 *   npm run mcp:check              # both services
 *   npm run mcp:check -- airtable  # one service
 */
import { config } from '../src/config.js';
import {
  integrationStatus,
  listAirtableTools,
  listZapierTools,
} from '../src/mcp.js';

const which = process.argv[2] || 'all';
let failed = false;

function describeTool(tool) {
  const props = Object.keys(tool.inputSchema?.properties || {});
  const required = tool.inputSchema?.required || [];
  const shown = props
    .slice(0, 8)
    .map((p) => (required.includes(p) ? `${p}*` : p))
    .join(', ');
  return `  - ${tool.name}${shown ? ` (${shown}${props.length > 8 ? ', …' : ''})` : ''}`;
}

async function checkAirtable() {
  const status = integrationStatus().airtable;
  console.log(`\nAirtable MCP (${config.airtable.mcpUrl})`);
  console.log(`  ${status.detail}`);
  if (!config.airtable.pat) {
    console.log('  Setup: open https://airtable.com/create/tokens/new?scopes=data.records:read,data.records:write,schema.bases:read,schema.bases:write,workspacesAndBases:read&name=Leadscout');
    console.log('  Add your workspace under Access, then put AIRTABLE_PAT in .env and run: npm run airtable:setup');
    console.log('  Then put AIRTABLE_PAT in .env and run: npm run airtable:setup');
    return;
  }
  try {
    const tools = await listAirtableTools();
    console.log(`  Connected. ${tools.length} tools available.`);
    const wanted = ['list_workspaces', 'list_bases', 'create_base', 'list_tables_for_base', 'create_table', 'create_field', 'create_records_for_table'];
    for (const tool of tools.filter((t) => wanted.includes(t.name))) console.log(describeTool(tool));
  } catch (err) {
    failed = true;
    console.log(`  ERROR: ${err.message}`);
  }
}

async function checkZapier() {
  const status = integrationStatus().zapier;
  console.log(`\nZapier MCP (${config.zapier.mcpUrl})`);
  console.log(`  ${status.detail}`);
  if (!config.zapier.token) {
    console.log('  Setup: open https://mcp.zapier.com, create a server with app "Other", add your action tools,');
    console.log('  generate the connection token, put it in ZAPIER_MCP_TOKEN, then set ZAPIER_TOOL_NAME.');
    return;
  }
  try {
    const tools = await listZapierTools();
    if (config.zapier.app && config.zapier.action) {
      console.log(`  Connected. ${tools.length} tools on this server.`);
      console.log(`  Send mode: execute_zapier_write_action → ${config.zapier.app} / ${config.zapier.action}${config.zapier.toolName ? ` (${config.zapier.toolName})` : ''}`);
      console.log(`  ZAPIER_TOOL_ARGS: ${config.zapier.argsTemplate ? 'set' : 'MISSING'}`);
      return;
    }
    console.log(`  Connected. ${tools.length} tool(s) on this server:`);
    if (!tools.length) console.log('  (none — add action tools to your Zapier MCP server at https://mcp.zapier.com)');
    for (const tool of tools) {
      console.log(describeTool(tool));
      const props = tool.inputSchema?.properties || {};
      if (Object.keys(props).length) {
        console.log(`      args: ${Object.keys(props).join(', ')}`);
      }
    }
    if (!config.zapier.toolName && tools.length === 1) {
      console.log(`  Tip: set ZAPIER_TOOL_NAME=${tools[0].name} in .env`);
    }
  } catch (err) {
    failed = true;
    console.log(`  ERROR: ${err.message}`);
  }
}

if (which === 'all' || which === 'airtable') await checkAirtable();
if (which === 'all' || which === 'zapier') await checkZapier();
console.log('');
if (failed) process.exitCode = 1;
