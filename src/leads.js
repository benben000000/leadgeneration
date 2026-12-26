import { config } from './config.js';
import { loadLeads } from './store.js';

export function allLeads() {
  return loadLeads();
}

export function isPremium(user) {
  return user?.plan === 'premium';
}

/** Free accounts unlock the first FREE_LEAD_LIMIT leads (newest filings first). */
export function isUnlocked(user, index) {
  return isPremium(user) || index < config.freeLeadLimit;
}

export function leadEmails(lead) {
  const list = Array.isArray(lead.emails) && lead.emails.length ? lead.emails : [lead.email].filter(Boolean);
  return [...new Set(list)];
}

function csvCell(value) {
  let text = value == null ? '' : String(value);
  // Stop spreadsheet formula injection from scraped text.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  if (/[",\r\n]/.test(text)) text = `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function leadsToCsv(leads) {
  const columns = [
    ['Serial', (l) => l.serial],
    ['Mark', (l) => l.mark || ''],
    ['Owner', (l) => l.owner || ''],
    ['Email', (l) => l.email || ''],
    ['Filing Date', (l) => l.filingDate || ''],
    ['Filed ITU', (l) => (l.itu ? 'YES' : 'NO')],
    ['Basis', (l) => l.basis || ''],
    ['Class', (l) => (l.classes || []).join(', ')],
    ['Category', (l) => l.category || ''],
    ['Status', (l) => l.status || ''],
    ['Goods & Services', (l) => l.goodsServices || ''],
    ['TSDR Link', (l) => l.tsdrUrl || ''],
  ];
  const lines = [columns.map(([name]) => csvCell(name)).join(',')];
  for (const lead of leads) {
    if (!lead.email) continue;
    lines.push(columns.map(([, get]) => csvCell(get(lead))).join(','));
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}
