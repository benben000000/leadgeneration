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

/** All category labels of a lead (USPTO class categories or FCC categories). */
export function leadCategories(lead) {
  if (Array.isArray(lead?.categories) && lead.categories.length) return lead.categories.filter(Boolean);
  return String(lead?.category || '')
    .split(/,\s*/)
    .map((label) => label.trim())
    .filter(Boolean);
}

export function categoryText(lead) {
  return leadCategories(lead).join(', ');
}

export function leadEmails(lead) {
  const list = Array.isArray(lead.emails) && lead.emails.length ? lead.emails : [lead.email].filter(Boolean);
  return [...new Set(list)];
}

export function leadPhones(lead) {
  const list = Array.isArray(lead.phones) && lead.phones.length ? lead.phones : [lead.phone].filter(Boolean);
  return [...new Set(list)];
}

export function leadSource(lead) {
  return lead?.source === 'FCC' ? 'FCC' : 'USPTO';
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
    ['Source', (l) => leadSource(l)],
    ['Serial', (l) => l.serial],
    ['Mark / Product', (l) => l.mark || ''],
    ['Owner', (l) => l.owner || ''],
    ['Email', (l) => l.email || ''],
    ['Phone', (l) => leadPhones(l).join(', ')],
    ['Website', (l) => l.website || ''],
    ['Filing Date', (l) => l.filingDate || ''],
    ['Filed ITU', (l) => (leadSource(l) === 'FCC' ? 'N/A' : l.itu ? 'YES' : 'NO')],
    ['Basis', (l) => l.basis || ''],
    ['Class', (l) => (l.classes || []).join(', ') || l.equipmentClass || ''],
    ['Category', (l) => categoryText(l)],
    ['Status', (l) => l.status || ''],
    ['Goods & Services', (l) => l.goodsServices || ''],
    ['Source Link', (l) => l.sourceUrl || l.tsdrUrl || ''],
  ];
  const lines = [columns.map(([name]) => csvCell(name)).join(',')];
  for (const lead of leads) {
    if (!lead.email) continue;
    lines.push(columns.map(([, get]) => csvCell(get(lead))).join(','));
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}
