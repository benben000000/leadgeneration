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

/**
 * The latest daily run slot that has already passed: today's date once the
 * scheduled time (23:15 US Eastern) is reached, else yesterday's date (the
 * slot that was missed if the computer was off). `date` is the US date the
 * run belongs to; `catchUp` is true when that slot is in the past (yesterday).
 */
export function latestSlot(now = new Date()) {
  const { timeZone, atMinutes } = config.schedule;
  const { date, minutes } = zonedNow(now, timeZone);
  if (minutes >= atMinutes) return { date, catchUp: false };
  const [year, month, day] = date.split('-').map(Number);
  const prev = new Date(Date.UTC(year, month - 1, day - 1));
  const prevDate = `${prev.getUTCFullYear()}-${String(prev.getUTCMonth() + 1).padStart(2, '0')}-${String(prev.getUTCDate()).padStart(2, '0')}`;
  return { date: prevDate, catchUp: true };
}

/**
 * True when a daily run is due: the latest slot (today after 23:15 US Eastern,
 * or the previous US day's 23:15 slot when the computer was off then) has not
 * run yet. This makes the app and the daily task catch up right away on start.
 */
export function isDue(now = new Date()) {
  if (!config.schedule.enabled) return { due: false, reason: 'Schedule is off (SCHEDULE_ENABLED=0).' };
  const { timeZone } = config.schedule;
  const slot = latestSlot(now);
  const meta = loadMeta();
  if (meta.lastScheduledDate === slot.date) {
    return { due: false, reason: `Already ran for ${slot.date} (${timeZone}).`, date: slot.date };
  }
  if (slot.catchUp) {
    return {
      due: true,
      reason: `Catch-up: the ${slot.date} run (${scheduleLabel()} ${timeZone}) was missed.`,
      date: slot.date,
      catchUp: true,
    };
  }
  return { due: true, reason: `Daily run for ${slot.date}.`, date: slot.date, catchUp: false };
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
  const due = isDue(now);
  return {
    enabled: config.schedule.enabled,
    at: config.schedule.at,
    label: scheduleLabel(),
    timeZone: config.schedule.timeZone,
    lastScheduledDate: loadMeta().lastScheduledDate || '',
    nextRunAt: next ? next.toISOString() : '',
    pending: due.due ? { date: due.date, catchUp: !!due.catchUp, reason: due.reason } : null,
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
