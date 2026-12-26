import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { leadIndustry } from './industry.js';
import { leadHasContact } from './contact.js';

const dataDir = config.dataDir;
const usersFile = path.join(dataDir, 'users.json');
const leadsFile = path.join(dataDir, 'leads.json');
const metaFile = path.join(dataDir, 'meta.json');

function ensureDir() {
  fs.mkdirSync(dataDir, { recursive: true });
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  ensureDir();
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
  fs.renameSync(tmp, file);
}

/* ------------------------------- users -------------------------------- */

export function loadUsers() {
  const data = readJson(usersFile, { users: [] });
  return Array.isArray(data.users) ? data.users : [];
}

export function saveUsers(users) {
  writeJson(usersFile, { users });
}

export function findUserByEmail(email) {
  const needle = String(email || '').trim().toLowerCase();
  return loadUsers().find((u) => u.email === needle) || null;
}

export function findUserById(id) {
  return loadUsers().find((u) => u.id === id) || null;
}

export function insertUser(user) {
  const users = loadUsers();
  users.push(user);
  saveUsers(users);
  return user;
}

export function updateUser(id, patch) {
  const users = loadUsers();
  const index = users.findIndex((u) => u.id === id);
  if (index === -1) return null;
  users[index] = { ...users[index], ...patch };
  saveUsers(users);
  return users[index];
}

/* ------------------------------- leads -------------------------------- */

/** Fill the fields that older leads (saved before FCC leads existed) may lack. */
export function normalizeLead(lead) {
  const source = lead.source || 'USPTO';
  let categories = Array.isArray(lead.categories) ? lead.categories.filter(Boolean) : [];
  if (!categories.length) {
    categories = String(lead.category || '')
      .split(/,\s*/)
      .map((label) => label.trim())
      .filter(Boolean);
  }
  const emails = Array.isArray(lead.emails) && lead.emails.length ? lead.emails : [lead.email].filter(Boolean);
  const phones = Array.isArray(lead.phones) ? lead.phones : lead.phone ? [lead.phone] : [];
  const normalized = {
    ...lead,
    source,
    categories,
    category: lead.category || categories.join(', '),
    industry: lead.industry || '',
    address: lead.address || '',
    emails,
    phones,
    phone: lead.phone || phones[0] || '',
    sourceUrl: lead.sourceUrl || lead.tsdrUrl || '',
  };
  normalized.industry = leadIndustry(normalized);
  return normalized;
}

function emailOf(lead) {
  return String(lead?.email || '').trim().toLowerCase();
}

export function sortLeads(leads) {
  return [...leads].sort((a, b) => {
    const byDate = String(b.filingDate || '').localeCompare(String(a.filingDate || ''));
    if (byDate !== 0) return byDate;
    return String(b.serial || '').localeCompare(String(a.serial || ''));
  });
}

export function loadLeads() {
  const data = readJson(leadsFile, { leads: [] });
  // Leads with no email and no phone cannot be contacted, so they are dropped.
  return Array.isArray(data.leads) ? data.leads.map(normalizeLead).filter(leadHasContact) : [];
}

export function saveLeads(leads) {
  writeJson(leadsFile, { leads: sortLeads(leads.filter(leadHasContact)) });
}

/**
 * Merge scraped leads into the store. Keeps push flags. A lead is skipped when
 * it has no email and no phone (nothing to contact), when its serial is already
 * saved, or when another lead (different serial) already uses the same email:
 * one lead per email address.
 */
export function mergeLeads(incoming) {
  const existingLeads = loadLeads();
  const bySerial = new Map(existingLeads.map((lead) => [String(lead.serial), lead]));
  const emailOwner = new Map();
  for (const lead of existingLeads) {
    const email = emailOf(lead);
    if (email && !emailOwner.has(email)) emailOwner.set(email, String(lead.serial));
  }
  let added = 0;
  let updated = 0;
  let skippedEmail = 0;
  let skippedNoContact = 0;
  for (const raw of incoming) {
    if (!raw || !raw.serial) continue;
    const lead = normalizeLead(raw);
    if (!leadHasContact(lead)) {
      skippedNoContact += 1;
      continue;
    }
    const key = String(lead.serial);
    const existing = bySerial.get(key);
    if (!existing) {
      const email = emailOf(lead);
      const owner = email ? emailOwner.get(email) : null;
      if (owner && owner !== key) {
        skippedEmail += 1;
        continue;
      }
      bySerial.set(key, { ...lead, pushed: lead.pushed || { airtable: false, zapier: false } });
      if (email) emailOwner.set(email, key);
      added += 1;
    } else {
      bySerial.set(key, {
        ...existing,
        ...lead,
        pushed: existing.pushed || { airtable: false, zapier: false },
      });
      updated += 1;
    }
  }
  const leads = sortLeads([...bySerial.values()]);
  saveLeads(leads);
  return { leads, added, updated, skippedEmail, skippedNoContact };
}

function contactScore(lead) {
  let score = 0;
  if (lead.phone || (lead.phones || []).length) score += 2;
  if (lead.website) score += 2;
  if ((lead.contacts || []).length) score += 2;
  if (lead.source !== 'REGISTRY') score += 1;
  if (lead.industry) score += 1;
  return score;
}

/** Keep one lead per email address: the one with the most contact details, else the newest. */
export function dedupeLeadsByEmail() {
  const leads = sortLeads(loadLeads());
  const best = new Map();
  const kept = [];
  for (const lead of leads) {
    const email = emailOf(lead);
    if (!email) {
      kept.push(lead);
      continue;
    }
    const current = best.get(email);
    if (!current) {
      best.set(email, lead);
    } else if (contactScore(lead) > contactScore(current)) {
      best.set(email, lead);
    }
  }
  const all = [...best.values(), ...kept];
  const sorted = sortLeads(all);
  const removed = leads.length - sorted.length;
  if (removed > 0) saveLeads(sorted);
  return { leads: sorted, removed };
}

export function markPushed(serials, target) {
  const wanted = new Set(serials.map(String));
  const leads = loadLeads();
  const now = new Date().toISOString();
  for (const lead of leads) {
    if (!wanted.has(String(lead.serial))) continue;
    lead.pushed = { airtable: false, zapier: false, ...(lead.pushed || {}), [target]: true, [target + 'At']: now };
  }
  saveLeads(leads);
  return leads;
}

/* -------------------------------- meta -------------------------------- */

export function loadMeta() {
  return readJson(metaFile, {});
}

export function saveMeta(meta) {
  writeJson(metaFile, meta);
}

export function updateMeta(patch) {
  const meta = { ...loadMeta(), ...patch };
  saveMeta(meta);
  return meta;
}

export function leadsFileExists() {
  return fs.existsSync(leadsFile);
}
