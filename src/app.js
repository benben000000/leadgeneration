import express from 'express';
import path from 'node:path';
import { config } from './config.js';
import * as store from './store.js';
import {
  attachUser,
  createSession,
  destroySession,
  publicUser,
  registerUser,
  requireAuth,
  safeNext,
  setPlan,
  verifyPassword,
  wantsJson,
} from './auth.js';
import { allLeads, leadsToCsv } from './leads.js';
import { integrationStatus } from './mcp.js';
import { syncToAirtable, syncToZapier } from './sync.js';
import { getScrapeState, runScrape } from './scraper.js';
import { schedulerInfo, startScheduler } from './scheduler.js';
import * as views from './views.js';

const app = express();
app.disable('x-powered-by');

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
});

app.use('/assets', express.static(path.join(config.root, 'public'), { index: false, maxAge: '1h' }));
app.use(express.urlencoded({ extended: false, limit: '100kb' }));
app.use(express.json({ limit: '100kb' }));

// Block cross-origin state changes (SameSite=Lax is the first line of defense).
app.use((req, res, next) => {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
  const origin = req.get('origin');
  if (!origin) return next();
  try {
    if (new URL(origin).host === req.get('host')) return next();
  } catch {
    /* fall through */
  }
  return res.status(403).json({ ok: false, error: 'Cross-origin request blocked.' });
});

app.use(attachUser);

/* ------------------------------- pages --------------------------------- */

app.get('/', (req, res) => {
  if (req.user) return res.redirect('/home');
  return res.send(views.landingPage({ user: null }));
});

app.get('/login', (req, res) => {
  if (req.user) return res.redirect('/home');
  return res.send(
    views.loginPage({
      user: null,
      next: safeNext(req.query.next),
      error: views.authError(req.query.error),
      email: '',
    }),
  );
});

app.get('/register', (req, res) => {
  if (req.user) return res.redirect('/home');
  return res.send(views.registerPage({ user: null, error: views.authError(req.query.error) }));
});

app.post('/login', (req, res) => {
  const { email, password, next } = req.body || {};
  const user = store.findUserByEmail(email);
  if (!user || !verifyPassword(password, user.password)) {
    if (wantsJson(req)) return res.status(401).json({ ok: false, error: 'Email or password is not correct.' });
    const query = new URLSearchParams({ error: 'invalid' });
    const target = safeNext(next);
    if (target) query.set('next', target);
    return res.redirect(303, `/login?${query.toString()}`);
  }
  createSession(res, user.id);
  const target = safeNext(next) || '/home';
  if (wantsJson(req)) return res.json({ ok: true, next: target, user: publicUser(user) });
  return res.redirect(303, target);
});

app.post('/register', (req, res) => {
  const { name, email, password } = req.body || {};
  const result = registerUser({ name, email, password });
  if (result.error) {
    if (wantsJson(req)) return res.status(400).json({ ok: false, error: result.error });
    return res.redirect(303, `/register?error=${encodeURIComponent(result.code || 'missing')}`);
  }
  createSession(res, result.user.id);
  if (wantsJson(req)) return res.json({ ok: true, next: '/home', user: publicUser(result.user) });
  return res.redirect(303, '/home');
});

app.post('/logout', (req, res) => {
  destroySession(req, res);
  if (wantsJson(req)) return res.json({ ok: true, next: '/login' });
  return res.redirect(303, '/login');
});

app.get('/home', requireAuth, (req, res) => {
  return res.send(
    views.homePage({
      user: req.user,
      leads: allLeads(),
      meta: store.loadMeta(),
      integrations: integrationStatus(),
      scrape: getScrapeState(),
    }),
  );
});

app.get('/leads', requireAuth, (req, res) => {
  return res.send(
    views.leadsPage({ user: req.user, leads: allLeads(), meta: store.loadMeta(), query: req.query }),
  );
});

// Next batch of rows for the leads list (filters + "Load more").
app.get('/leads/rows', requireAuth, (req, res) => {
  const result = views.renderLeadRows({
    user: req.user,
    leads: allLeads(),
    query: views.parseLeadQuery(req.query),
    offset: req.query.offset,
    after: req.query.after,
  });
  return res.json({ ok: true, ...result });
});

app.get('/leads/:serial', requireAuth, (req, res, next) => {
  const leads = allLeads();
  const serial = String(req.params.serial);
  const index = leads.findIndex((lead) => String(lead.serial) === serial);
  if (index === -1) return next();
  return res.send(views.leadDetailPage({ user: req.user, lead: leads[index], index, all: leads }));
});

app.get('/pricing', (req, res) => {
  return res.send(views.pricingPage({ user: req.user, paywall: req.query.paywall === '1' }));
});

app.get('/account', requireAuth, (req, res) => {
  return res.send(
    views.accountPage({
      user: req.user,
      leads: allLeads(),
      integrations: integrationStatus(),
      meta: store.loadMeta(),
      schedule: schedulerInfo(),
    }),
  );
});

app.get('/export.csv', requireAuth, (req, res) => {
  if (req.user.plan !== 'premium') {
    if (wantsJson(req)) return res.status(402).json({ ok: false, error: 'paywall' });
    return res.redirect(303, '/pricing?paywall=1');
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="leadscout-leads.csv"');
  return res.send(leadsToCsv(allLeads()));
});

/* -------------------------------- API ---------------------------------- */

app.get('/api/me', requireAuth, (req, res) => {
  return res.json({ ok: true, user: publicUser(req.user), scrape: getScrapeState() });
});

app.get('/api/scrape/status', requireAuth, (req, res) => {
  return res.json({ ok: true, scrape: getScrapeState() });
});

app.post('/api/refresh', requireAuth, (req, res) => {
  if (req.user.plan !== 'premium') return res.status(402).json({ ok: false, error: 'paywall' });
  const body = req.body || {};
  const limit = Number(body.limit ?? config.uspto.limit) || 0;
  const result = runScrape({ days: body.days || config.uspto.days, limit, push: true });
  return res.status(result.started ? 202 : 409).json({ ok: true, started: result.started, scrape: result.state });
});

app.post('/api/sync/airtable', requireAuth, async (req, res) => {
  if (req.user.plan !== 'premium') return res.status(402).json({ ok: false, error: 'paywall' });
  try {
    const result = await syncToAirtable({ serial: req.body?.serial });
    return res.json({ ok: true, ...result });
  } catch (err) {
    return res.status(502).json({ ok: false, error: err.message });
  }
});

app.post('/api/sync/zapier', requireAuth, async (req, res) => {
  if (req.user.plan !== 'premium') return res.status(402).json({ ok: false, error: 'paywall' });
  try {
    const result = await syncToZapier({ serial: req.body?.serial });
    return res.json({ ok: true, ...result });
  } catch (err) {
    return res.status(502).json({ ok: false, error: err.message });
  }
});

app.post('/api/upgrade', requireAuth, (req, res) => {
  const user = setPlan(req.user.id, 'premium');
  return res.json({ ok: true, plan: user.plan, user: publicUser(user) });
});

app.post('/api/downgrade', requireAuth, (req, res) => {
  const user = setPlan(req.user.id, 'free');
  return res.json({ ok: true, plan: user.plan, user: publicUser(user) });
});

app.post('/api/logout', (req, res) => {
  destroySession(req, res);
  return res.json({ ok: true, next: '/login' });
});

/* --------------------------- 404 and errors ---------------------------- */

app.use((req, res) => {
  if (req.path.startsWith('/api/')) return res.status(404).json({ ok: false, error: 'Not found.' });
  return res.status(404).send(views.notFoundPage({ user: req.user || null }));
});

app.use((err, req, res, next) => {
  console.error('[error]', err);
  if (res.headersSent) return next(err);
  if (req.path.startsWith('/api/')) {
    return res.status(500).json({ ok: false, error: 'Something went wrong on the server.' });
  }
  return res.status(500).send(views.errorPage({ user: req.user || null }));
});

app.listen(config.port, config.host, () => {
  console.log(`Leadscout app:  http://${config.host}:${config.port}`);
  console.log(`Leadscout demo: ${config.demoUrl}/ (start with: npm run demo)`);
  startScheduler();
});
