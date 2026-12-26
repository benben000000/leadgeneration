#!/usr/bin/env node
/**
 * Daily scraper runner.
 *
 *   npm run scrape                       # last 7 days, class 025, ITU only, push to MCPs
 *   npm run scrape -- --days 7 --limit 25 --delay 3 --no-push
 *
 * Schedule this once a day (cron, Task Scheduler, GitHub Action, ...).
 */
import { config } from '../src/config.js';
import { runScrape } from '../src/scraper.js';
import { allLeads } from '../src/leads.js';
import { integrationStatus } from '../src/mcp.js';

const argv = process.argv.slice(2);
function flag(name, fallback = null) {
  const index = argv.indexOf(`--${name}`);
  if (index === -1) return fallback;
  const next = argv[index + 1];
  return next && !next.startsWith('--') ? next : true;
}

const days = Number(flag('days', config.uspto.days));
const limit = Number(flag('limit', 0));
const delay = Number(flag('delay', config.uspto.delay));
const push = !argv.includes('--no-push');

console.log('USPTO lead scrape');
console.log(`  window:   last ${days} day(s)`);
console.log(`  classes:  ${config.uspto.classes.join(', ')}`);
console.log(`  filter:   intent to use (1(b)) only, with email`);
console.log(`  delay:    ${delay}s between TSDR requests`);
console.log('');

const run = runScrape({ days, limit, delay, push });
let lastMessage = '';

const timer = setInterval(() => {
  const state = run.state;
  const msg = state.message || '';
  if (msg && msg !== lastMessage) {
    lastMessage = msg;
    console.log(`[${state.phase}] ${msg}`);
  }
}, 800);

const finalState = await run.done;
clearInterval(timer);

console.log('');
console.log(`Scrape finished: ${finalState.phase}`);
console.log(`  message: ${finalState.message || '(none)'}`);
console.log(`  added:   ${finalState.added}   scraped: ${finalState.scraped}   skipped (known): ${finalState.skippedKnown}`);
if (finalState.push) console.log(`  pushed:  ${JSON.stringify(finalState.push)}`);

const status = integrationStatus();
console.log('');
console.log(`Leads in store: ${allLeads().length}`);
console.log(`Airtable MCP: ${status.airtable.detail}`);
console.log(`Zapier MCP:   ${status.zapier.detail}`);

if (finalState.phase !== 'done') process.exitCode = 1;
