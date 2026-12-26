// Remove saved leads that have no email and no phone (nothing to contact).
// Stop the app first (it keeps leads in memory and writes them on a timer).
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../src/config.js';
import { loadLeads, saveLeads } from '../src/store.js';
import { leadHasContact } from '../src/leads.js';

let stored = 0;
try {
  const raw = JSON.parse(fs.readFileSync(path.join(config.dataDir, 'leads.json'), 'utf8')).leads || [];
  stored = raw.length;
} catch {
  // no saved file yet
}
const kept = loadLeads().filter(leadHasContact);
saveLeads(kept);
console.log(`Leads in saved file before: ${stored}`);
console.log(`Removed (no email, no phone): ${Math.max(0, stored - kept.length)}`);
console.log(`Leads saved now: ${kept.length}`);
