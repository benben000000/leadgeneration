#!/usr/bin/env node
/**
 * Remove duplicate leads that share the same email address. Keeps the lead
 * with the most contact details (phone, website, contacts), else the newest.
 *
 *   node scripts/dedupe.mjs          # clean the store now
 *   node scripts/dedupe.mjs --dry    # only report what would be removed
 */
import { dedupeLeadsByEmail, loadLeads } from '../src/store.js';

const before = loadLeads().length;
if (process.argv.includes('--dry')) {
  // Dry run: compute without saving.
  const seen = new Map();
  const rank = (lead) => {
    let score = 0;
    if (lead.phone || (lead.phones || []).length) score += 2;
    if (lead.website) score += 2;
    if ((lead.contacts || []).length) score += 2;
    if (lead.source !== 'REGISTRY') score += 1;
    if (lead.industry) score += 1;
    return score;
  };
  let removed = 0;
  for (const lead of loadLeads()) {
    const email = String(lead.email || '').trim().toLowerCase();
    if (!email) continue;
    const current = seen.get(email);
    if (!current) seen.set(email, lead);
    else {
      removed += 1;
      if (rank(lead) > rank(current)) seen.set(email, lead);
    }
  }
  console.log(`Would remove ${removed} duplicate-email lead(s) from ${before}.`);
  process.exit(0);
}

const { leads, removed } = dedupeLeadsByEmail();
console.log(`Removed ${removed} duplicate-email lead(s). Store now has ${leads.length} lead(s) (was ${before}).`);
