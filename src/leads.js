import { config } from './config.js';
import { leadIndustry } from './industry.js';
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

/**
 * A lead is kept only when we can contact it: it needs an email or a phone.
 * Leads with no contact are not saved, listed, exported or synced.
 */
export function leadHasContact(lead) {
  return leadEmails(lead).length > 0 || leadPhones(lead).length > 0;
}

export function leadSource(lead) {
  if (lead?.source === 'FCC') return 'FCC';
  if (lead?.source === 'REGISTRY') return 'REGISTRY';
  return 'USPTO';
}

/**
 * Text that is safe to show or export: links and source names are removed so
 * the public pages never name where a filing was found.
 */
export function publicText(value) {
  return String(value ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&[a-z]+;|&#\d+;/gi, ' ')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/www\.\S+/gi, ' ')
    .replace(/\bfccid\.io\b/gi, ' ')
    .replace(/\buspto\.gov\b/gi, ' ')
    .replace(/\btsdr\b/gi, ' ')
    .replace(/\bUSPTO\b/g, ' ')
    .replace(/\bFCC\s+ID\b/gi, ' ')
    .replace(/\bFCC\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const LEGAL_FORMS = /\b(llc|inc|incorp|incorporated|corp|corporation|co|company|ltd|limited|llp|lp|plc|gmbh|ag|srl|sl|sa|pvt|private|pte)\b/g;

/**
 * Normalized company key: the owner name without case, accents, punctuation
 * or legal endings (LLC, Inc, Ltd, Co, GmbH…). "Acme, LLC" and "ACME Inc."
 * get the same key. Falls back to the email, then to the serial.
 */
export function companyKey(lead) {
  const name = String(lead?.owner || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  const key = name
    .replace(LEGAL_FORMS, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^and\s+|\s+and$/g, '')
    .trim();
  return key || String(lead?.email || '').trim().toLowerCase() || String(lead?.serial || '');
}

/** Normalized email key of a lead (falls back to the serial when empty). */
export function emailKey(lead) {
  return String(lead?.email || '').trim().toLowerCase() || `serial:${lead?.serial || ''}`;
}

/**
 * Group leads that share a company (default: companyKey) or an email.
 * Returns Map(serial -> { key, label, count }): label is the most used owner
 * name in the group, count is the number of leads in the group.
 */
export function groupLeads(leads, keyFn = companyKey, labelFn = (lead) => String(lead.owner || '').trim()) {
  const groups = new Map();
  for (const lead of leads) {
    const key = keyFn(lead);
    if (!groups.has(key)) groups.set(key, { key, serials: [], labels: new Map() });
    const group = groups.get(key);
    group.serials.push(String(lead.serial));
    const label = labelFn(lead);
    if (label) group.labels.set(label, (group.labels.get(label) || 0) + 1);
  }
  const info = new Map();
  for (const group of groups.values()) {
    const label =
      [...group.labels.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] || '';
    const count = group.serials.length;
    for (const serial of group.serials) info.set(serial, { key: group.key, label, count });
  }
  return info;
}

/** Other leads from the same company as `lead`, in the order given (newest first). */
export function companyLeads(leads, lead) {
  const key = companyKey(lead);
  return leads.filter((item) => String(item.serial) !== String(lead.serial) && companyKey(item) === key);
}

function csvCell(value) {
  let text = value == null ? '' : String(value);
  // Stop spreadsheet formula injection from scraped text.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  if (/[",\r\n]/.test(text)) text = `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function leadsToCsv(leads) {
  const companyGroups = groupLeads(leads);
  const place = (l) => [l.address, l.location?.city, l.location?.state, l.location?.zip].filter(Boolean).join(', ');
  const columns = [
    ['Serial', (l) => l.serial],
    ['Name / Mark', (l) => l.mark || ''],
    ['Owner', (l) => l.owner || ''],
    ['Company Filings', (l) => String(companyGroups.get(String(l.serial))?.count || 1)],
    ['Industry', (l) => leadIndustry(l)],
    ['Category', (l) => categoryText(l)],
    ['Email', (l) => l.email || ''],
    ['Phone', (l) => leadPhones(l).join(', ')],
    ['Website', (l) => l.website || ''],
    ['Address', (l) => place(l)],
    ['Filing Date', (l) => l.filingDate || ''],
    ['Filed ITU', (l) => (leadSource(l) === 'USPTO' ? (l.itu ? 'YES' : 'NO') : 'N/A')],
    ['Basis', (l) => publicText(l.basis || '')],
    ['Class', (l) => (l.classes || []).join(', ') || l.equipmentClass || ''],
    ['Status', (l) => publicText(l.status || '')],
    ['Details', (l) => publicText(l.goodsServices || '')],
  ];
  const lines = [columns.map(([name]) => csvCell(name)).join(',')];
  for (const lead of leads) {
    lines.push(columns.map(([, get]) => csvCell(get(lead))).join(','));
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}
