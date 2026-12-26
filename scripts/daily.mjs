#!/usr/bin/env node
/**
 * Daily scrape once. With --if-due it runs only at the end-of-day US time
 * window (SCRAPE_AT / SCRAPE_TZ) and only if that US date has not run yet.
 * Use it from Windows Task Scheduler / cron; the web app has the same
 * scheduler built in while it is running.
 *
 *   npm run daily -- --if-due
 *   npm run daily
 */
import { config } from '../src/config.js';
import { isDue, triggerScheduledRun } from '../src/scheduler.js';
import { runScrape } from '../src/scraper.js';

const argv = process.argv.slice(2);
const ifDue = argv.includes('--if-due');
const stamp = () => new Date().toISOString();

function watch(run) {
  let last = '';
  const timer = setInterval(() => {
    const msg = run.state.message || '';
    if (msg && msg !== last) {
      last = msg;
      console.log(`[${stamp()}] [${run.state.phase}] ${msg}`);
    }
  }, 5000);
  return run.done.finally(() => clearInterval(timer));
}

if (ifDue) {
  const due = isDue();
  if (!due.due) {
    console.log(`[${stamp()}] not due: ${due.reason}`);
    process.exit(0);
  }
  const run = triggerScheduledRun();
  if (!run) {
    console.log(`[${stamp()}] ${due.reason} A scrape is already running. Skipped; will retry on the next tick.`);
    process.exit(0);
  }
  console.log(`[${stamp()}] ${due.reason} Starting daily run.`);
  const state = await watch(run);
  console.log(`[${stamp()}] finished (${state.phase}): ${state.message}`);
  if (state.phase !== 'done') process.exitCode = 1;
} else {
  const run = runScrape({ days: config.uspto.days, push: !argv.includes('--no-push') });
  if (!run.started) {
    console.log(`[${stamp()}] not started: ${run.state.message || 'another scrape is already running.'}`);
    process.exit(1);
  }
  console.log(`[${stamp()}] starting daily run (manual).`);
  const state = await watch(run);
  console.log(`[${stamp()}] finished (${state.phase}): ${state.message}`);
  if (state.phase !== 'done') process.exitCode = 1;
}
