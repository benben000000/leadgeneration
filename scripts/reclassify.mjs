// Re-run the industry classifier on every saved lead and write the result back.
// Use after a classifier change so old "Other" leads move to their real industry.
// Stop the app first (it keeps leads in memory and writes them on a timer).
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../src/config.js';
import { loadLeads, saveLeads, sortLeads } from '../src/store.js';
import { leadIndustry } from '../src/industry.js';

// Count from the saved file first: loadLeads() already applies the new classifier.
let storedOther = 0;
let moved = 0;
try {
  const raw = JSON.parse(fs.readFileSync(path.join(config.dataDir, 'leads.json'), 'utf8')).leads || [];
  for (const lead of raw) {
    if ((lead.industry || 'Other') === 'Other') {
      storedOther += 1;
      if (leadIndustry({ ...lead, industry: '' }) !== 'Other') moved += 1;
    }
  }
} catch {
  // no saved file yet
}

const leads = loadLeads();
const after = {};
for (const lead of leads) {
  lead.industry = leadIndustry({ ...lead, industry: '' });
  after[lead.industry] = (after[lead.industry] || 0) + 1;
}
saveLeads(sortLeads(leads));
const registry = leads.filter((l) => l.source === 'REGISTRY').length;
const other = leads.filter((l) => leadIndustry(l) === 'Other').length;
console.log(`Leads: ${leads.length} (registry ${registry})`);
console.log(`Stored as Other before: ${storedOther}; moved to a real industry: ${moved}`);
console.log(`Other now: ${other} (${((100 * other) / leads.length).toFixed(1)}% of all leads)`);
console.log('After:', Object.entries(after).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}: ${v}`).join(' | '));
