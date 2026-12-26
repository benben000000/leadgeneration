#!/usr/bin/env node
/**
 * Daily scraper runner: USPTO trademarks (all classes, intent-to-use, email)
 * + FCC ID applications (fccid.io, today in US time / latest day).
 *
 *   npm run scrape
 *   npm run scrape -- --only fcc
 *   npm run scrape -- --only uspto --days 2 --limit 20 --delay 3 --no-push
 */
import { config } from '../src/config.js';
import { allLeads } from '../src/leads.js';
import { integrationStatus } from '../src/mcp.js';
import { runScrape } from '../src/scraper.js';

const argv = process.argv.slice(2);
function flag(name, fallback = null) {
  const index = argv.indexOf(`--${name}`);
  if (index === -1) return fallback;
  const next = argv[index + 1];
  return next && !next.startsWith('--') ? next : true;
}

const only = String(flag('only', '') || '').toLowerCase();
const sources = ['uspto', 'fcc', 'registry'].includes(only) ? [only] : ['registry', 'uspto', 'fcc'];
const days = Number(flag('days', config.uspto.days));
const limit = Number(flag('limit', 0));
const delay = Number(flag('delay', config.uspto.delay));
const fccDelay = Number(flag('fcc-delay', config.fcc.delay));
const push = !argv.includes('--no-push');

console.log('Leadscout daily scrape');
const NAMES = { uspto: 'trademarks', fcc: 'products', registry: 'registrations' };
console.log(`  sources:  ${sources.map((s) => NAMES[s] || s).join(' + ')}`);
console.log(
  `  USPTO:    last ${days} day(s), ${config.uspto.classes.length ? `classes ${config.uspto.classes.join(', ')}` : 'all classes'}, intent to use only, with email, delay ${delay}s`,
);
console.log(
  `  FCC:      ${config.fcc.days === 1 ? 'today' : `last ${config.fcc.days} days`} in ${config.fcc.timeZone} (latest day when empty), delay ${fccDelay}s`,
);
console.log(`  Registry: last ${config.registry.days} day(s), open-data portals, delay ${config.registry.delay}s`);
console.log('');

const run = runScrape({ days, limit, delay, fccDelay, push, sources });
if (!run.started) {
  console.log(`Not started: ${run.state.message || 'another scrape is already running.'}`);
  process.exit(1);
}

let lastMessage = '';
const timer = setInterval(() => {
  const msg = run.state.message || '';
  if (msg && msg !== lastMessage) {
    lastMessage = msg;
    console.log(`[${run.state.phase}] ${msg}`);
  }
}, 800);

const finalState = await run.done;
clearInterval(timer);

console.log('');
console.log(`Scrape finished: ${finalState.phase}`);
console.log(`  message: ${finalState.message || '(none)'}`);
console.log(
  `  new leads: ${finalState.added}   scraped: ${finalState.scraped}   already saved: ${finalState.skippedKnown}`,
);
console.log(`  USPTO: ${JSON.stringify(finalState.sources.uspto)}`);
console.log(`  FCC:   ${JSON.stringify(finalState.sources.fcc)}`);
console.log(`  Reg:   ${JSON.stringify(finalState.sources.registry)}`);
if (finalState.push) console.log(`  pushed:  ${JSON.stringify(finalState.push)}`);

const status = integrationStatus();
console.log('');
console.log(`Leads in store: ${allLeads().length}`);
console.log(`Airtable MCP: ${status.airtable.detail}`);
console.log(`Zapier MCP:   ${status.zapier.detail}`);

if (finalState.phase !== 'done') process.exitCode = 1;
