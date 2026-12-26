import { config } from './config.js';
import { getScrapeState, runScrape } from './scraper.js';
import { loadMeta, updateMeta } from './store.js';

/** Wall-clock date and minutes for a time zone (no external dependencies). */
export function zonedNow(date = new Date(), timeZone = config.schedule.timeZone) {
  const format = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = Object.fromEntries(format.formatToParts(date).map((p) => [p.type, p.value]));
  const hour = Number(parts.hour) % 24;
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    minutes: hour * 60 + Number(parts.minute),
  };
}

/** "11:15 PM" style label for the scheduled daily run. */
export function scheduleLabel(atMinutes = config.schedule.atMinutes) {
  const h24 = Math.floor(atMinutes / 60);
  const minutes = String(atMinutes % 60).padStart(2, '0');
  const suffix = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${minutes} ${suffix}`;
}

/** True when the daily end-of-day run is due and has not run for this US date yet. */
export function isDue(now = new Date()) {
  if (!config.schedule.enabled) return { due: false, reason: 'Schedule is off (SCHEDULE_ENABLED=0).' };
  const { date, minutes } = zonedNow(now, config.schedule.timeZone);
  const meta = loadMeta();
  if (meta.lastScheduledDate === date) {
    return { due: false, reason: `Already ran for ${date} (${config.schedule.timeZone}).`, date };
  }
  if (minutes < config.schedule.atMinutes) {
    return {
      due: false,
      reason: `Before ${scheduleLabel()} ${config.schedule.timeZone}.`,
      date,
    };
  }
  return { due: true, reason: `Daily run for ${date}.`, date };
}

/** Next run time (UTC Date) after now, skipping a date that already ran. */
export function nextRunAt(now = new Date()) {
  if (!config.schedule.enabled) return null;
  const { timeZone, atMinutes } = config.schedule;
  const meta = loadMeta();
  const offsetMs = (() => {
    const z = zonedNow(now, timeZone);
    const [year, month, day] = z.date.split('-').map(Number);
    const localAsUtc = Date.UTC(year, month - 1, day) + z.minutes * 60000;
    return localAsUtc - now.getTime();
  })();
  const [year, month, day] = zonedNow(now, timeZone).date.split('-').map(Number);
  for (let step = 0; step < 4; step += 1) {
    const candidate = new Date(Date.UTC(year, month - 1, day + step) + atMinutes * 60000 - offsetMs);
    if (candidate.getTime() <= now.getTime()) continue;
    if (zonedNow(candidate, timeZone).date === meta.lastScheduledDate) continue;
    return candidate;
  }
  return null;
}

export function schedulerInfo(now = new Date()) {
  const next = nextRunAt(now);
  return {
    enabled: config.schedule.enabled,
    at: config.schedule.at,
    label: scheduleLabel(),
    timeZone: config.schedule.timeZone,
    lastScheduledDate: loadMeta().lastScheduledDate || '',
    nextRunAt: next ? next.toISOString() : '',
  };
}

/**
 * Claim today's scheduled run (shared by the app and the CLI).
 * Returns { started, state } or null when nothing is due.
 */
export function triggerScheduledRun(now = new Date()) {
  const due = isDue(now);
  if (!due.due) return null;
  if (getScrapeState().running) return null;
  const result = runScrape({ days: config.uspto.days, push: true, scheduled: true });
  if (!result.started) return null;
  updateMeta({ lastScheduledDate: due.date });
  return result;
}

/** Start the in-process daily scheduler (used by the web app). */
export function startScheduler() {
  if (!config.schedule.enabled) {
    console.log('Daily scheduler: off (SCHEDULE_ENABLED=0)');
    return;
  }
  console.log(
    `Daily scheduler: every day at ${scheduleLabel()} ${config.schedule.timeZone} (both USPTO and FCC ID)`,
  );
  const tick = () => {
    try {
      triggerScheduledRun();
    } catch (err) {
      console.error('[schedule]', err.message);
    }
  };
  setInterval(tick, 30_000).unref?.();
  setTimeout(tick, 10_000).unref?.();
}
