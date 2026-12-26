import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../src/config.js';
import { loadLeads, sortLeads } from '../src/store.js';
import { leadHasContact } from '../src/contact.js';
import { parseLeadQuery, renderLeadRows } from '../src/views.js';
import * as views from './views.js';

const app = express();
app.disable('x-powered-by');

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Cache-Control', 'no-store');
  next();
});

app.use('/assets', express.static(path.join(config.root, 'public'), { index: false, maxAge: '1h' }));

function demoLeads() {
  let leads = loadLeads();
  if (!leads.length) {
    try {
      const seed = JSON.parse(fs.readFileSync(path.join(config.root, 'demo', 'seed-leads.json'), 'utf8'));
      leads = Array.isArray(seed.leads) ? seed.leads.filter(leadHasContact) : [];
    } catch {
      leads = [];
    }
  }
  return sortLeads(leads);
}

function demoMeta() {
  try {
    return JSON.parse(fs.readFileSync(path.join(config.dataDir, 'meta.json'), 'utf8'));
  } catch {
    return {};
  }
}

app.get('/', (req, res) => {
  res.send(views.demoHome({ leads: demoLeads(), meta: demoMeta(), query: req.query }));
});

// Next batch of rows for "Load more" and the filters (same JSON shape as the app).
app.get('/rows', (req, res) => {
  const result = renderLeadRows({
    leads: demoLeads(),
    demo: true,
    query: parseLeadQuery(req.query),
    offset: req.query.offset,
    after: req.query.after,
  });
  res.json({ ok: true, ...result });
});

app.get('/leads/:serial', (req, res, next) => {
  const all = demoLeads();
  const lead = all.find((item) => String(item.serial) === String(req.params.serial));
  if (!lead) return next();
  return res.send(views.demoDetail({ lead, all }));
});

app.use((req, res) => {
  res.status(404).send(views.demo404());
});

app.use((err, req, res, next) => {
  console.error('[demo error]', err);
  if (res.headersSent) return next(err);
  return res.status(500).send(views.demo404());
});

app.listen(config.demoPort, config.host, () => {
  console.log(`Leadscout demo: http://${config.host}:${config.demoPort}`);
  console.log(`Full app:       ${config.appUrl}/`);
});
