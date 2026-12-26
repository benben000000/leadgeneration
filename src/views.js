import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { INDUSTRIES, leadIndustry } from './industry.js';
import {
  categoryText,
  companyKey,
  companyLeads,
  emailKey,
  groupLeads,
  leadCategories,
  leadPhones,
  leadSource,
  publicText,
} from './leads.js';

// Cache-busting version for /assets (changes when app.js or app.css changes).
const assetVersion = (() => {
  try {
    const files = ['app.js', 'app.css'].map((name) => fs.statSync(path.join(config.root, 'public', name)).mtimeMs);
    return Math.round(Math.max(...files)).toString(36);
  } catch {
    return '1';
  }
})();

// Rows sent to the browser per batch; "Load more" asks the server for the next batch.
export const BATCH_SIZE = 10;

/* ------------------------------- helpers ------------------------------- */

export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[c]);
}

export function fmtDate(value) {
  if (!value) return '—';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value));
  if (!match) return esc(String(value));
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

export function fmtWhen(value) {
  if (!value) return 'Not yet';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return esc(String(value));
  return `${date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}, ${date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`;
}

function shortText(value, max = 48) {
  const text = String(value || '');
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function leadTitle(lead) {
  return lead.mark || lead.owner || 'Untitled filing';
}

export function classBadge(lead) {
  const cats = leadCategories(lead);
  if (!cats.length) return industryBadge(lead);
  const label = cats.length > 1 ? `${cats[0]} +${cats.length - 1}` : cats[0];
  return `<span class="badge" title="${esc(cats.join(', '))}">${esc(label)}</span>`;
}

export function industryBadge(lead) {
  return `<span class="badge ind">${esc(leadIndustry(lead))}</span>`;
}

export function statusCell(lead) {
  const full = publicText(lead.status || '') || '—';
  return `<span title="${esc(full)}">${esc(shortText(full))}</span>`;
}

/** Public reference of a lead. Never names where the record comes from. */
export function leadIdLabel(lead) {
  return `Ref ${lead.serial}`;
}

export function sourceBadge(lead) {
  return industryBadge(lead);
}

function categoryOptions(leads) {
  const counts = new Map();
  for (const lead of leads) {
    for (const label of leadCategories(lead)) counts.set(label, (counts.get(label) || 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

export function categorySelect(leads, selected = '') {
  const options = categoryOptions(leads)
    .map(
      ([label, count]) =>
        `<option value="${esc(label)}"${label === selected ? ' selected' : ''}>${esc(label)} (${count})</option>`,
    )
    .join('');
  return `<select id="lead-category" class="catfilter" aria-label="Filter by category">
      <option value="">All categories</option>${options}
    </select>`;
}

function industryOptions(leads) {
  const counts = new Map();
  for (const lead of leads) {
    const label = leadIndustry(lead);
    counts.set(label, (counts.get(label) || 0) + 1);
  }
  return INDUSTRIES.filter((label) => counts.has(label))
    .map((label) => [label, counts.get(label)])
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

export function industrySelect(leads, selected = '') {
  const options = industryOptions(leads)
    .map(
      ([label, count]) =>
        `<option value="${esc(label)}"${label === selected ? ' selected' : ''}>${esc(label)} (${count})</option>`,
    )
    .join('');
  return `<select id="lead-industry" class="catfilter" aria-label="Filter by industry">
      <option value="">All industries</option>${options}
    </select>`;
}

function telHref(phone) {
  return esc(String(phone || '').replace(/[^\d+]/g, ''));
}

/* --------------------------- company grouping --------------------------- */

function firstSerialSet(leads, keyFn) {
  const seen = new Set();
  const first = new Set();
  for (const lead of leads) {
    const key = keyFn(lead);
    if (seen.has(key)) continue;
    seen.add(key);
    first.add(String(lead.serial));
  }
  return first;
}

/** Group info for a visible list of leads (company by owner name, and email). */
export function groupView(leads) {
  const companies = groupLeads(leads);
  const emails = groupLeads(leads, emailKey, (lead) => String(lead.email || '').trim().toLowerCase());
  return {
    companyOf: (lead) => companies.get(String(lead.serial)) || null,
    emailOf: (lead) => emails.get(String(lead.serial)) || null,
    firstCompany: firstSerialSet(leads, companyKey),
    firstEmail: firstSerialSet(leads, emailKey),
    companyCount: new Set(leads.map(companyKey)).size,
  };
}

export function groupBadges(lead, view) {
  if (!view) return '';
  const parts = [];
  const company = view.companyOf(lead);
  if (company && company.count > 1) {
    const title = `Same company: ${company.count} filings match the owner name${company.label ? ` (${company.label})` : ''}`;
    parts.push(`<span class="badge grp" title="${esc(title)}">Same company ×${company.count}</span>`);
  }
  const email = view.emailOf(lead);
  if (email && email.count > 1) {
    const title = `Same email: ${email.count} filings use this email address`;
    parts.push(`<span class="badge grp email" title="${esc(title)}">Same email ×${email.count}</span>`);
  }
  return parts.join(' ');
}

/** Default view hides leads with no contact: "With email or phone". */
export function contactSelect(selected = 'any') {
  const opt = (value, label) => `<option value="${value}"${value === selected ? ' selected' : ''}>${label}</option>`;
  return `<select id="lead-contact" class="catfilter" aria-label="Filter by contact">
      ${opt('any', 'With email or phone')}
      ${opt('email', 'With email')}
      ${opt('phone', 'With phone')}
      ${opt('all', 'All leads (incl. no contact)')}
    </select>`;
}

function hasEmail(lead) {
  if (String(lead?.email || '').trim()) return true;
  return Array.isArray(lead?.emails) && lead.emails.some((email) => String(email || '').trim());
}

function hasPhone(lead) {
  return leadPhones(lead).length > 0;
}

function contactMatch(lead, contact) {
  if (contact === 'email') return hasEmail(lead);
  if (contact === 'phone') return hasPhone(lead);
  if (contact === 'any') return hasEmail(lead) || hasPhone(lead);
  return true;
}

export function viewSelect(selected = '') {
  const opt = (value, label) => `<option value="${value}"${value === selected ? ' selected' : ''}>${label}</option>`;
  return `<select id="lead-view" class="catfilter" aria-label="Group rows">
      ${opt('', 'All leads')}
      ${opt('company', 'One row per company')}
      ${opt('email', 'One row per email')}
    </select>`;
}

/** "Same company" card for a lead detail page. Uses only mark, serial and date of the other filings. */
export function leadCompanyCard(lead, all = []) {
  const others = companyLeads(all, lead);
  if (!others.length) return '';
  const shown = others.slice(0, 12);
  const more = others.length - shown.length;
  const rows = shown
    .map(
      (item) => `<tr>
        <td><a class="rowlink" href="/leads/${esc(item.serial)}" data-link><strong>${esc(leadTitle(item))}</strong></a><span class="sub">${esc(leadIdLabel(item))}</span></td>
        <td class="nowrap">${fmtDate(item.filingDate)}</td>
        <td class="hide-sm">${esc(leadIndustry(item))}</td>
      </tr>`,
    )
    .join('');
  return `<div class="card" style="margin-top:14px">
  <h2>Same company: ${others.length + 1} filings</h2>
  <p class="muted small">Matched by owner name, ignoring case, punctuation and endings like LLC, Inc or Ltd.</p>
  <div class="tablewrap">
    <table>
      <thead><tr><th>Other filing from this company</th><th>Filed</th><th class="hide-sm">Industry</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
  </div>
  ${more > 0 ? `<p class="muted small" style="margin-top:8px">…and ${more} more. Open <a href="/leads" data-link>Leads</a> and choose “One row per company” to see every company once.</p>` : ''}
</div>`;
}

const AUTH_ERRORS = {
  invalid: 'Email or password is not correct.',
  missing: 'Fill in every field.',
  email: 'Enter a valid email address.',
  short: 'Password must be at least 6 characters.',
  long: 'Password is too long.',
  exists: 'An account with this email already exists. Log in instead.',
};

export function authError(code) {
  return AUTH_ERRORS[String(code || '')] || '';
}

const FAVICON =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='7' fill='%23111'/%3E%3Ctext x='16' y='22' font-family='Arial' font-size='18' font-weight='700' text-anchor='middle' fill='%23fff'%3EL%3C/text%3E%3C/svg%3E";

/* ------------------------------- layout -------------------------------- */

function appNav(user, active) {
  if (!user) {
    return `<div class="nav-in">
      <a class="brand" href="/" data-link>${config.appName}<span class="dot">.</span></a>
      <nav class="links" aria-label="Main">
        <a href="/pricing" data-link class="${active === 'pricing' ? 'on' : ''}">Pricing</a>
        <a href="/login" data-link class="${active === 'login' ? 'on' : ''}">Log in</a>
        <a href="/register" data-link class="btn small primary">Start free</a>
      </nav>
    </div>`;
  }
  const premium = user.plan === 'premium';
  const link = (href, label, key) =>
    `<a href="${href}" data-link class="${active === key ? 'on' : ''}"${active === key ? ' aria-current="page"' : ''}>${label}</a>`;
  return `<div class="nav-in">
    <a class="brand" href="/home" data-link>${config.appName}<span class="dot">.</span></a>
    <nav class="links" aria-label="Main">
      ${link('/home', 'Home', 'home')}
      ${link('/leads', 'Leads', 'leads')}
      ${link('/pricing', 'Pricing', 'pricing')}
      ${link('/account', 'Account', 'account')}
      <span class="badge ${premium ? 'premium' : ''}">${premium ? 'Premium' : 'Free'}</span>
      <button type="button" class="linklike" data-action="logout">Log out</button>
    </nav>
  </div>`;
}

function paywallModal() {
  return `<div class="modal-backdrop" id="paywall" hidden>
    <div class="modal" role="dialog" aria-modal="true" aria-labelledby="paywall-title">
      <span class="pill premium">Premium</span>
      <h2 id="paywall-title">You reached the Free limit</h2>
      <p>Free accounts include ${config.freeLeadLimit} leads. Premium unlocks every lead, filters, CSV export, on-demand refresh, and Airtable / Zapier sync.</p>
      <div class="row">
        <a class="btn primary" href="/pricing" data-link>See Premium plans</a>
        <button class="btn" type="button" data-close-modal>Not now</button>
      </div>
    </div>
  </div>`;
}

export function layout({
  title,
  body,
  user = null,
  active = '',
  page = '',
  mode = 'app',
  autoPaywall = false,
  nav = null,
}) {
  const isApp = mode === 'app';
  const plan = isApp ? user?.plan || 'guest' : 'premium';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · ${config.appName}</title>
<link rel="icon" href="${FAVICON}">
<link rel="stylesheet" href="/assets/app.css?v=${assetVersion}">
<script src="/assets/app.js?v=${assetVersion}" defer></script>
</head>
<body data-mode="${esc(mode)}" data-plan="${esc(plan)}" data-page="${esc(page)}"${autoPaywall ? ' data-auto-paywall="1"' : ''}>
<div id="progress" aria-hidden="true"></div>
<header class="nav" id="site-nav">${nav !== null ? nav : appNav(user, active)}</header>
<main id="app" tabindex="-1">
${body}
</main>
<footer class="foot">
  <span>${config.appName} · new business leads · updated daily</span>
  <span><a href="/pricing" data-link>Pricing</a>${isApp ? ` · <a href="${esc(config.demoUrl)}/" data-external>Demo</a>` : ''}</span>
</footer>
${isApp ? paywallModal() : ''}
<div id="toast" role="status" aria-live="polite"></div>
</body>
</html>`;
}

/* ------------------------------- pages --------------------------------- */

export function landingPage({ user = null }) {
  const body = `<section class="hero">
  <p class="kicker">New business leads, every day</p>
  <h1>Fresh business leads, every day.</h1>
  <p class="lede">We collect new business filings from public registries, trademark filings and product filings every day. You get the company, contact email, phone numbers and industry — all in one list with industry filters.</p>
  <div class="row">
    <a class="btn primary" href="/register" data-link>Create free account</a>
    <a class="btn" href="/login" data-link>Log in</a>
    <a class="btn ghost" href="${esc(config.demoUrl)}/" data-external>View the demo →</a>
  </div>
  <ul class="points">
    <li>New state and city business registrations, all industries</li>
    <li>Trademark filings, all classes</li>
    <li>Product filings with contact email and phone</li>
    <li>One combined list with industry and category filters</li>
    <li>Runs every day at the end of the day, US time</li>
    <li>Free plan: ${config.freeLeadLimit} leads</li>
  </ul>
</section>`;
  return layout({ title: 'Fresh business leads', body, user, active: '', page: 'landing' });
}

export function loginPage({ user = null, next = '', error = '', email = '' }) {
  const body = `<section class="auth">
  <h1>Log in</h1>
  <p class="muted">Use your email and password.</p>
  <p class="alert error" data-form-error${error ? '' : ' hidden'}>${esc(error)}</p>
  <form method="post" action="/login" data-ajax data-next="${esc(next || '/home')}" data-busy-text="Logging in…" class="stack">
    <input type="hidden" name="next" value="${esc(next)}">
    <label>Email
      <input type="email" name="email" required autocomplete="email" value="${esc(email)}" autofocus>
    </label>
    <label>Password
      <input type="password" name="password" required autocomplete="current-password" minlength="6">
    </label>
    <button class="btn primary" type="submit">Log in</button>
  </form>
  <p class="muted small" style="margin-top:16px">No account? <a href="/register" data-link>Create a free account</a>. Or <a href="${esc(config.demoUrl)}/" data-external>open the demo</a> — no login needed.</p>
</section>`;
  return layout({ title: 'Log in', body, user, active: 'login', page: 'login' });
}

export function registerPage({ user = null, error = '', name = '', email = '' }) {
  const body = `<section class="auth">
  <h1>Create your free account</h1>
  <p class="muted">Every account starts on the Free plan with ${config.freeLeadLimit} leads. No card needed.</p>
  <p class="alert error" data-form-error${error ? '' : ' hidden'}>${esc(error)}</p>
  <form method="post" action="/register" data-ajax data-next="/home" data-busy-text="Creating account…" class="stack">
    <label>Name
      <input type="text" name="name" autocomplete="name" maxlength="80" value="${esc(name)}" autofocus>
    </label>
    <label>Email
      <input type="email" name="email" required autocomplete="email" value="${esc(email)}">
    </label>
    <label>Password
      <input type="password" name="password" required autocomplete="new-password" minlength="6" placeholder="At least 6 characters">
    </label>
    <button class="btn primary" type="submit">Create free account</button>
  </form>
  <p class="muted small" style="margin-top:16px">Already have an account? <a href="/login" data-link>Log in</a>.</p>
</section>`;
  return layout({ title: 'Create account', body, user, active: 'register', page: 'register' });
}

function emailCell(lead) {
  if (lead.email) return `<a href="mailto:${esc(lead.email)}">${esc(lead.email)}</a>`;
  return '<span class="muted">—</span>';
}

function recentLeadsTable(leads) {
  if (!leads.length) return '';
  return `<div class="tablewrap">
    <table>
      <thead><tr><th>Lead</th><th class="hide-sm">Owner</th><th>Filed</th><th>Email</th></tr></thead>
      <tbody>${leads
        .map(
          (lead) => `<tr>
            <td><a class="rowlink" href="/leads/${esc(lead.serial)}" data-link><strong>${esc(leadTitle(lead))}</strong></a><span class="sub">${esc(leadIdLabel(lead))}</span></td>
            <td class="hide-sm">${esc(lead.owner || '—')}</td>
            <td class="nowrap">${fmtDate(lead.filingDate)}</td>
            <td>${emailCell(lead)}</td>
          </tr>`,
        )
        .join('')}</tbody>
    </table>
  </div>`;
}

export function homePage({ user, leads, meta, integrations, scrape }) {
  const premium = user.plan === 'premium';
  const limit = config.freeLeadLimit;
  const unlocked = premium ? leads.length : Math.min(limit, leads.length);
  const withEmail = leads.filter((lead) => lead.email).length;
  const withPhone = leads.filter((lead) => leadPhones(lead).length).length;
  const firstName = String(user.name || '').trim().split(/\s+/)[0] || 'there';
  const showBox = premium && Boolean(scrape?.running || scrape?.message);
  const pct = scrape?.total ? Math.min(100, Math.round((scrape.scanned / scrape.total) * 100)) : scrape?.running ? 8 : 100;
  const latest = leads.slice(0, 3);
  const waitingAirtable = leads.filter((lead) => lead.email && !(lead.pushed && lead.pushed.airtable)).length;
  const waitingZapier = leads.filter((lead) => lead.email && !(lead.pushed && lead.pushed.zapier)).length;
  const capText = (value) => (value > 0 ? `sends up to ${value} per run` : 'no cap per run');
  const syncNote = (waiting, cap) => (waiting ? ` — ${waiting} waiting, ${capText(cap)}.` : '');

  const body = `<div class="pagehead">
  <div>
    <h1>Welcome back, ${esc(firstName)}.</h1>
    <p class="muted">New business filings, trademark filings and product filings, with contact emails${withPhone ? ' and phone numbers' : ''}.</p>
  </div>
  <span class="badge ${premium ? 'premium' : ''}">${premium ? 'Premium plan' : 'Free plan'}</span>
</div>

<div class="stats">
  <div class="stat"><b>${leads.length}</b><span>Total leads</span></div>
  <div class="stat"><b>${withEmail}</b><span>Leads with email</span></div>
  <div class="stat"><b>${premium ? '∞' : `${unlocked}/${limit}`}</b><span>${premium ? 'All leads unlocked' : 'Free leads unlocked'}</span></div>
  <div class="stat"><b class="stat-date">${esc(fmtWhen(meta.lastScrapeAt))}</b><span>Last updated</span></div>
</div>

<div class="actions">
  <a class="card action" href="/leads" data-link>
    <strong>Browse leads</strong>
    <span>See every lead with email, phone and filing details.</span>
  </a>
  <button class="card action" type="button" data-action="refresh" data-premium>
    <strong>Refresh leads</strong>
    <span>Pull new filings now.</span>
  </button>
  <a class="card action" href="/export.csv" data-action="export" data-premium>
    <strong>Export CSV</strong>
    <span>Download all leads for your CRM or sheet.</span>
  </a>
  <button class="card action" type="button" data-action="sync-airtable" data-premium>
    <strong>Send to Airtable</strong>
    <span>${esc(integrations.airtable.detail)}${syncNote(waitingAirtable, config.sync.airtable.limit)}</span>
  </button>
  <button class="card action" type="button" data-action="sync-zapier" data-premium>
    <strong>Send to Zapier</strong>
    <span>${esc(integrations.zapier.detail)}${syncNote(waitingZapier, config.sync.zapier.limit)}</span>
  </button>
</div>

<div class="progress-box${scrape?.running ? ' running' : scrape?.phase === 'error' ? ' failed' : ''}" data-refresh-box${showBox ? '' : ' hidden'}>
  <div class="bar"><span data-refresh-fill style="width:${pct}%"></span></div>
  <p data-refresh-text>${esc(scrape?.message || '')}</p>
</div>

<h2>Latest leads</h2>
${
  latest.length
    ? recentLeadsTable(latest)
    : `<div class="card"><p><strong>No leads yet.</strong></p><p class="muted">Press <em>Refresh leads</em> on a Premium account, or run <code>npm run scrape</code> to pull new filings.</p></div>`
}
<p style="margin-top:14px"><a href="/leads" data-link>See all ${leads.length} lead${leads.length === 1 ? '' : 's'} →</a></p>`;

  return layout({ title: 'Home', body, user, active: 'home', page: 'home' });
}

/* -------------------------- list, filters, pages ------------------------ */

export function parseLeadQuery(query = {}) {
  const one = (value) => (Array.isArray(value) ? value[0] : value);
  return {
    q: String(one(query.q) || '').trim(),
    cat: String(one(query.cat) || ''),
    ind: String(one(query.ind) || ''),
    view: String(one(query.view) || ''),
    contact: ['any', 'email', 'phone', 'all'].includes(String(one(query.contact) || '')) ? String(one(query.contact)) : 'any',
  };
}

function leadSearchText(lead) {
  return [
    lead.mark,
    lead.owner,
    lead.email,
    lead.serial,
    lead.filingDate,
    lead.category,
    lead.industry,
    publicText(lead.status || ''),
    lead.address,
    lead.location?.city,
    lead.location?.state,
    lead.website,
    ...leadPhones(lead),
  ]
    .map((value) => String(value || ''))
    .join(' ')
    .toLowerCase();
}

/**
 * Choose the rows to show for the current filters, in list order.
 * Free accounts filter only over their unlocked leads, so locked data never
 * leaks through counts or options.
 */
export function selectLeadRows({ leads, user = null, demo = false, query = {} }) {
  const premium = demo || user?.plan === 'premium';
  const limit = config.freeLeadLimit;
  const { q, cat, ind, view: mode } = query;
  const contact = query.contact || 'any';
  const term = q.toLowerCase();
  const unlocked = premium ? leads : leads.slice(0, limit);
  const view = groupView(unlocked);
  const firstSet = mode === 'company' ? view.firstCompany : mode === 'email' ? view.firstEmail : null;
  const contactActive = contact === 'email' || contact === 'phone';
  const filterActive = Boolean(term || cat || ind || mode || contactActive);

  const rows = [];
  unlocked.forEach((lead, index) => {
    if (!contactMatch(lead, contact)) return;
    if (term && !leadSearchText(lead).includes(term)) return;
    if (cat && !leadCategories(lead).includes(cat)) return;
    if (ind && leadIndustry(lead) !== ind) return;
    if (firstSet && !firstSet.has(String(lead.serial))) return;
    rows.push({ lead, index });
  });
  if (!premium && !filterActive) {
    // Locked rows hide contact details, but the default view still skips leads with no contact.
    for (let index = limit; index < leads.length; index += 1) {
      if (contactMatch(leads[index], contact)) rows.push({ lead: leads[index], index });
    }
  }

  const companyWord = `${view.companyCount} compan${view.companyCount === 1 ? 'y' : 'ies'}`;
  const totalText = premium ? `${leads.length} lead${leads.length === 1 ? '' : 's'} · ${companyWord}` : `${leads.length} lead${leads.length === 1 ? '' : 's'}`;
  let countText;
  if (mode === 'company') countText = `${rows.length} compan${rows.length === 1 ? 'y' : 'ies'}`;
  else if (mode === 'email') countText = `${rows.length} email${rows.length === 1 ? '' : 's'}`;
  else if (filterActive) countText = `${rows.length} matching lead${rows.length === 1 ? '' : 's'}`;
  else if (contact !== 'all') countText = `${rows.length} lead${rows.length === 1 ? '' : 's'} with contact`;
  else countText = totalText;

  return { rows, view, countText, totalText, premium };
}

function leadRow(lead, index, user, demo, view = null) {
  const unlocked = demo || user?.plan === 'premium' || index < config.freeLeadLimit;
  const mark = lead.mark
    ? esc(lead.mark)
    : lead.owner
      ? esc(lead.owner)
      : '<span class="muted">Untitled filing</span>';
  const idLine = leadIdLabel(lead);

  if (!unlocked) {
    // Locked rows never include the email, owner, industry, category or grouping in the HTML.
    return `<tr data-lead-row data-categories="" data-industry="" data-search="" data-company-first="0" data-email-first="0">
      <td><a class="rowlink" href="/leads/${esc(lead.serial)}" data-paywall><strong>${mark}</strong></a><span class="sub">${esc(idLine)}</span></td>
      <td class="hide-sm blurred" aria-hidden="true">Applicant name</td>
      <td class="nowrap">${fmtDate(lead.filingDate)}</td>
      <td class="blurred" aria-hidden="true">email@hidden</td>
      <td class="hide-sm blurred" aria-hidden="true">Industry</td>
      <td class="hide-sm right"><a class="btn small" href="/leads/${esc(lead.serial)}" data-paywall>Unlock</a></td>
    </tr>`;
  }

  const categories = leadCategories(lead);
  const serial = String(lead.serial);
  const company = view?.companyOf(lead) || null;
  const firstCompany = view && !view.firstCompany.has(serial) ? '0' : '1';
  const firstEmail = view && !view.firstEmail.has(serial) ? '0' : '1';
  const flags = groupBadges(lead, view);

  return `<tr data-lead-row data-categories="${esc(categories.join('|'))}" data-industry="${esc(leadIndustry(lead))}" data-search="${esc(leadSearchText(lead))}" data-company="${esc(company?.key || '')}" data-company-first="${firstCompany}" data-email-first="${firstEmail}">
    <td><a class="rowlink" href="/leads/${esc(lead.serial)}" data-link><strong>${mark}</strong></a><span class="sub">${esc(idLine)}</span>${flags ? `<span class="sub flags">${flags}</span>` : ''}</td>
    <td class="hide-sm">${esc(lead.owner || '—')}${lead.phone ? `<span class="sub">${esc(lead.phone)}</span>` : ''}</td>
    <td class="nowrap">${fmtDate(lead.filingDate)}</td>
    <td>${emailCell(lead)}</td>
    <td class="hide-sm">${industryBadge(lead)}${categories.length ? `<span class="sub">${esc(categoryText(lead))}</span>` : ''}</td>
    <td class="hide-sm">${statusCell(lead)}</td>
  </tr>`;
}

/**
 * HTML for one batch of rows (used by the page and by the "Load more" endpoint).
 * `after` is the serial of the last row already shown: new leads saved while
 * the user reads do not shift the list, so the next batch never repeats a row.
 * `offset` is only a fallback when that row is gone.
 */
export function renderLeadRows({ user = null, leads, query = {}, offset = 0, after = '', demo = false }) {
  const selected = selectLeadRows({ leads, user, demo, query });
  let start = Math.max(0, Number(offset) || 0);
  const cursor = String(after || '');
  if (cursor) {
    const index = selected.rows.findIndex(({ lead }) => String(lead.serial) === cursor);
    if (index !== -1) start = index + 1;
  }
  const batch = selected.rows.slice(start, start + BATCH_SIZE);
  const html = batch.map(({ lead, index }) => leadRow(lead, index, user, demo, selected.view)).join('');
  const shown = start + batch.length;
  const hasMore = shown < selected.rows.length;
  return {
    html,
    shown,
    total: selected.rows.length,
    nextOffset: hasMore ? shown : null,
    nextCursor: hasMore && batch.length ? String(batch[batch.length - 1].lead.serial) : null,
    countText: selected.countText,
    totalText: selected.totalText,
  };
}

export function leadsList({ user = null, leads, query = {}, rowsUrl, demo = false }) {
  const selectedOptions = demo || user?.plan === 'premium' ? leads : leads.slice(0, config.freeLeadLimit);
  const filterActive = Boolean(query.q || query.cat || query.ind || query.view);
  const first = renderLeadRows({ user, leads, query, offset: 0, demo });
  const emptyShown = first.total === 0 && leads.length > 0 && (demo || Boolean(user?.plan === 'premium') || filterActive);
  return `<div data-leads-list data-rows-url="${esc(rowsUrl)}" data-next-offset="${first.nextOffset == null ? '' : first.nextOffset}" data-next-cursor="${esc(first.nextCursor || '')}">
<p class="muted small" data-search-empty${emptyShown ? '' : ' hidden'} style="margin-top:10px">No leads match your filters.</p>
<div class="tablewrap">
  <table>
    <thead><tr><th>Lead</th><th class="hide-sm">Owner / Applicant</th><th>Filed</th><th>Email</th><th class="hide-sm">Industry</th><th class="hide-sm">Status</th></tr></thead>
    <tbody data-leads-body>${first.html}</tbody>
  </table>
</div>
<div class="loadmore">
  <button class="btn" type="button" data-load-more${first.nextOffset == null ? ' hidden' : ''}>Load more</button>
  <span class="muted small" data-load-info>${first.total ? `Showing ${first.shown} of ${first.total}` : ''}</span>
</div>
</div>`;
  void selectedOptions;
}

export function leadsPage({ user, leads, meta, query = {} }) {
  const premium = user.plan === 'premium';
  const limit = config.freeLeadLimit;
  const lockedCount = premium ? 0 : Math.max(0, leads.length - limit);
  const q = parseLeadQuery(query);
  const optionLeads = premium ? leads : leads.slice(0, limit);
  const first = renderLeadRows({ user, leads, query: q, offset: 0 });
  const totalText = first.totalText;

  const body = `<div class="pagehead">
  <div>
    <h1>Leads</h1>
    <p class="muted"><span data-result-count>${esc(first.countText)}</span> · new filings · updated ${esc(fmtWhen(meta.lastScrapeAt))}</p>
  </div>
  <div class="row">
    ${leads.length ? contactSelect(q.contact) : ''}
    ${leads.length ? viewSelect(q.view) : ''}
    ${leads.length ? industrySelect(optionLeads, q.ind) : ''}
    ${leads.length ? categorySelect(optionLeads, q.cat) : ''}
    <input id="lead-search" class="search" type="search" value="${esc(q.q)}" placeholder="${premium ? 'Search leads…' : 'Search leads (Premium)'}" aria-label="Search leads"${premium ? '' : ' readonly data-premium-input'}>
    <a class="btn" href="/export.csv" data-action="export" data-premium>Export CSV</a>
  </div>
</div>
${
  lockedCount
    ? `<p class="notice">Free plan: the newest ${limit} leads are unlocked. <strong>${lockedCount} more lead${lockedCount === 1 ? ' is' : 's are'} locked.</strong> <a href="/pricing" data-link>Upgrade to Premium</a> to see all ${leads.length}.</p>`
    : ''
}
${
  leads.length
    ? leadsList({ user, leads, query: q, rowsUrl: '/leads/rows' })
    : `<div class="card"><p><strong>No leads yet.</strong></p><p class="muted">Run <code>npm run scrape</code> or press <em>Refresh leads</em> on Home to pull new filings.</p></div>`
}`;

  return layout({ title: 'Leads', body, user, active: 'leads', page: 'leads' });
}

/** Shared detail content for the app and the demo. */
export function leadDetailContent(lead) {
  const src = leadSource(lead);
  const isFcc = src === 'FCC';
  const isRegistry = src === 'REGISTRY';
  const emails = Array.isArray(lead.emails) && lead.emails.length ? lead.emails : [lead.email].filter(Boolean);
  const otherEmails = emails.filter((email) => email !== lead.email);
  const phones = leadPhones(lead);
  const loc = lead.location || {};
  const place = [loc.city, loc.state, loc.country].filter(Boolean).join(', ');
  const mark = lead.mark ? esc(lead.mark) : lead.owner ? esc(lead.owner) : 'Untitled filing';
  const contacts = Array.isArray(lead.contacts) ? lead.contacts : [];
  const applicantContacts = contacts.filter((c) => c.role === 'Responsible Party' || c.role === 'Non-Technical Contact');
  const contactName = (applicantContacts.find((c) => c.name) || {}).name || '';
  const subject = `About filing ${lead.serial}`;

  const facts = [];
  const add = (label, value) => {
    if (value) facts.push(`<div><dt>${label}</dt><dd>${value}</dd></div>`);
  };

  add('Applicant / owner', esc(lead.owner || '—'));
  if (isRegistry) {
    if (lead.ownerEntity) add('Entity type', esc(lead.ownerEntity));
    add('Filing date', fmtDate(lead.filingDate));
    if (lead.address) add('Address', esc(lead.address));
    if (place) add('Location', esc(place));
    add('Industry', esc(leadIndustry(lead)));
    if (categoryText(lead)) add('Category', esc(categoryText(lead)));
    if (lead.basis) add('Filing type', esc(publicText(lead.basis)));
    add('Status', esc(publicText(lead.status || '') || '—'));
    add('Collected', esc(fmtWhen(lead.scrapedAt)));
  } else if (isFcc) {
    if (contactName) add('Contact person', esc(contactName));
    add('Filing date', fmtDate(lead.filingDate));
    if (lead.model) add('Model', esc(lead.model));
    if (lead.equipmentClass) add('Equipment class', esc(lead.equipmentClass));
    if (lead.frequency) add('Frequency range', esc(lead.frequency));
    if (lead.applicationPurpose) add('Filing purpose', esc(lead.applicationPurpose));
    if (lead.relatedDomains && lead.relatedDomains.length) add('Related domains', esc(lead.relatedDomains.join(', ')));
    add('Category', esc(categoryText(lead) || '—'));
    add('Industry', esc(leadIndustry(lead)));
    add('Status', esc(publicText(lead.status || '') || '—'));
    add('Collected', esc(fmtWhen(lead.scrapedAt)));
  } else {
    add('Entity', esc(lead.ownerEntity || '—'));
    add('Filing date', fmtDate(lead.filingDate));
    add('Filed intent to use', `${lead.itu ? 'Yes' : 'No'}${lead.basis ? ` — ${esc(publicText(lead.basis))}` : ''}`);
    add('International class', `IC ${esc((lead.classes || []).join(', ') || '—')}`);
    add('Category', esc(categoryText(lead) || '—'));
    add('Industry', esc(leadIndustry(lead)));
    add('Status', esc(publicText(lead.status || '') || '—'));
    add('Status date', fmtDate(lead.statusDate));
    add('Attorney', esc(lead.attorney || '—'));
    add('Location', esc(place || '—'));
    add('Collected', esc(fmtWhen(lead.scrapedAt)));
  }
  if (phones.length) {
    add('Phone', phones.map((phone) => `<a href="tel:${telHref(phone)}">${esc(phone)}</a>`).join(' · '));
  }
  if (lead.website) {
    add(
      'Website',
      `<a href="${esc(lead.website)}" target="_blank" rel="noopener" data-external>${esc(String(lead.website).replace(/^https?:\/\//, ''))} ↗</a>`,
    );
  }

  const contactRows = contacts.filter((c) => c && (c.name || c.email || c.phone || c.org));
  const contactsHtml = contactRows.length
    ? `<div class="card" style="margin-top:14px">
  <h2>Contacts on the filing</h2>
  <div class="tablewrap">
    <table>
      <thead><tr><th>Role</th><th>Name / Org</th><th>Email</th><th>Phone</th></tr></thead>
      <tbody>${contactRows
        .map(
          (c) => `<tr>
        <td>${esc(c.role || '')}</td>
        <td>${esc([c.name, c.org].filter(Boolean).join(' · ') || '—')}</td>
        <td>${c.email ? `<a href="mailto:${esc(c.email)}">${esc(c.email)}</a>` : '—'}</td>
        <td class="nowrap">${c.phone ? `<a href="tel:${telHref(c.phone)}">${esc(c.phone)}</a>` : '—'}</td>
      </tr>`,
        )
        .join('')}</tbody>
    </table>
  </div>
</div>`
    : '';

  const goodsText = publicText(lead.goodsServices || '');
  const goodsHtml = goodsText
    ? `<div class="card" style="margin-top:14px">
  <h2>${isRegistry ? 'Filing details' : isFcc ? 'Device description' : 'Goods and services'}</h2>
  <p style="margin:0">${esc(goodsText)}</p>
</div>`
    : '';

  const emailHtml = lead.email
    ? `<div class="card emailbox">
  <div>
    <div class="small muted">Contact email</div>
    <a class="email" href="mailto:${esc(lead.email)}?subject=${encodeURIComponent(subject)}">${esc(lead.email)}</a>
  </div>
  <button class="btn small" type="button" data-action="copy" data-copy="${esc(lead.email)}">Copy email</button>
</div>`
    : `<div class="card"><div class="small muted">Contact email</div><p class="muted" style="margin:4px 0 0">No email in this record.</p></div>`;

  const html = `${emailHtml}
${otherEmails.length ? `<p class="muted small" style="margin-top:8px">Other emails on file: ${otherEmails.map(esc).join(', ')}</p>` : ''}
<dl class="facts">${facts.join('')}</dl>
${contactsHtml}
${goodsHtml}`;

  return {
    mark,
    idLine: `${esc(leadIdLabel(lead))} · filed ${fmtDate(lead.filingDate)}`,
    badge: sourceBadge(lead),
    html,
  };
}

export function leadDetailPage({ user, lead, index, all = [] }) {
  if (user.plan !== 'premium' && index >= config.freeLeadLimit) {
    const body = `<p><a href="/leads" data-link class="back">← All leads</a></p>
<div class="pagehead">
  <div>
    <h1>Premium lead</h1>
    <p class="muted">${esc(leadIdLabel(lead))} · filed ${fmtDate(lead.filingDate)}</p>
  </div>
  <span class="badge premium">Locked</span>
</div>
<div class="card">
  <h2>This lead is locked</h2>
  <p class="muted">Free accounts unlock the newest ${config.freeLeadLimit} leads. Premium shows the contact email, owner, phone numbers, and every other lead.</p>
  <div class="row">
    <a class="btn primary" href="/pricing" data-link>See Premium plans</a>
    <a class="btn" href="/leads" data-link>Back to leads</a>
  </div>
</div>`;
    return layout({ title: 'Premium lead', body, user, active: 'leads', page: 'lead', autoPaywall: true });
  }

  const detail = leadDetailContent(lead);
  const pushed = lead.pushed || {};
  const pushNote = `Airtable: ${pushed.airtable ? 'sent' : 'not sent'} · Zapier: ${pushed.zapier ? 'sent' : 'not sent'}`;

  const body = `<p><a href="/leads" data-link class="back">← All leads</a></p>
<div class="pagehead">
  <div>
    <h1>${detail.mark}</h1>
    <p class="muted">${detail.idLine}</p>
  </div>
  ${detail.badge}
</div>

${detail.html}
${leadCompanyCard(lead, all)}

<div class="row" style="margin-top:16px">
  <button class="btn" type="button" data-action="sync-airtable" data-serial="${esc(lead.serial)}" data-premium>Send to Airtable</button>
  <button class="btn" type="button" data-action="sync-zapier" data-serial="${esc(lead.serial)}" data-premium>Send to Zapier</button>
</div>
<p class="muted small" style="margin-top:8px">${esc(pushNote)}</p>`;

  return layout({ title: lead.mark || lead.owner || `Lead ${lead.serial}`, body, user, active: 'leads', page: 'lead' });
}

export function pricingPage({ user = null, paywall = false }) {
  const plan = user?.plan || null;
  const price = config.premiumPrice;
  const freeAction = !user
    ? `<a class="btn" href="/register" data-link>Start free</a>`
    : plan === 'free'
      ? `<span class="btn disabled" aria-disabled="true">Current plan</span>`
      : `<button class="btn" type="button" data-action="downgrade">Switch to Free</button>`;
  const premiumAction = !user
    ? `<a class="btn primary" href="/register" data-link>Create free account</a>`
    : plan === 'premium'
      ? `<span class="btn primary disabled" aria-disabled="true">Current plan</span>`
      : `<button class="btn primary" type="button" data-action="upgrade">Upgrade to Premium</button>`;

  const body = `<div class="pagehead">
  <div>
    <h1>Simple pricing</h1>
    <p class="muted">Start free. Upgrade when the leads start working for you.</p>
  </div>
</div>
<div class="plans">
  <div class="card plan">
    <span class="pill">Freemium</span>
    <h2>Free</h2>
    <p class="price">$0<span>/month</span></p>
    <ul>
      <li>${config.freeLeadLimit} leads with contact details</li>
      <li>Free plan unlocks the newest ${config.freeLeadLimit} leads</li>
      <li>Business registrations, trademark and product leads in one list</li>
      <li>Industry and category filters, lead details</li>
      <li>Daily automatic refresh (end of day, US time)</li>
    </ul>
    ${freeAction}
  </div>
  <div class="card plan featured">
    <span class="pill premium">Premium</span>
    <h2>Premium</h2>
    <p class="price">$${escmoney(price)}<span>/month</span></p>
    <ul>
      <li>Unlimited leads</li>
      <li>Search every lead</li>
      <li>Phone numbers and full contact lists</li>
      <li>CSV export</li>
      <li>Airtable and Zapier sync (MCP)</li>
      <li>On-demand refresh (all sources)</li>
    </ul>
    ${premiumAction}
  </div>
</div>
<p class="muted small">Test mode: no card is charged. Pressing Upgrade switches this account to Premium so you can try the full flow. Switch back to Free at any time.</p>`;

  return layout({ title: 'Pricing', body, user, active: 'pricing', page: 'pricing', autoPaywall: Boolean(paywall) });
}

function escmoney(value) {
  return Number.isInteger(Number(value)) ? String(Number(value)) : Number(value).toFixed(2);
}

export function accountPage({ user, leads, integrations, meta, schedule = null }) {
  const premium = user.plan === 'premium';
  const limit = config.freeLeadLimit;
  const unlocked = premium ? leads.length : Math.min(limit, leads.length);
  const planAction = premium
    ? `<button class="btn" type="button" data-action="downgrade">Switch to Free</button>`
    : `<a class="btn primary" href="/pricing" data-link>Upgrade to Premium</a>`;
  const scheduleText = schedule?.enabled
    ? `Daily at ${esc(schedule.label)} ${esc(schedule.timeZone)}${
        schedule.pending
          ? ` — ${schedule.pending.catchUp ? 'catch-up run' : 'daily run'} starting now`
          : schedule.nextRunAt
            ? ` — next ${esc(fmtWhen(schedule.nextRunAt))}`
            : ''
      }`
    : 'Off';

  const body = `<div class="pagehead">
  <div>
    <h1>Account</h1>
    <p class="muted">Your plan, usage and integrations.</p>
  </div>
  <span class="badge ${premium ? 'premium' : ''}">${premium ? 'Premium plan' : 'Free plan'}</span>
</div>
<dl class="facts">
  <div><dt>Name</dt><dd>${esc(user.name || '—')}</dd></div>
  <div><dt>Email</dt><dd>${esc(user.email)}</dd></div>
  <div><dt>Plan</dt><dd>${premium ? 'Premium' : 'Free'}</dd></div>
  <div><dt>Member since</dt><dd>${esc(fmtWhen(user.createdAt))}</dd></div>
  <div><dt>Usage</dt><dd>${premium ? `${leads.length} leads — unlimited` : `${unlocked} of ${limit} free leads unlocked`}</dd></div>
  <div><dt>Last data update</dt><dd>${esc(fmtWhen(meta.lastScrapeAt))}</dd></div>
  <div><dt>Daily refresh</dt><dd>${scheduleText}</dd></div>
  <div><dt>Airtable MCP</dt><dd>${esc(integrations.airtable.detail)}</dd></div>
  <div><dt>Zapier MCP</dt><dd>${esc(integrations.zapier.detail)}</dd></div>
</dl>
<div class="row" style="margin-top:16px">
  ${planAction}
  <button class="btn" type="button" data-action="logout">Log out</button>
</div>`;

  return layout({ title: 'Account', body, user, active: 'account', page: 'account' });
}

export function notFoundPage({ user = null }) {
  const body = `<section class="center">
  <p class="code">404</p>
  <h1>This page does not exist.</h1>
  <p class="muted">The link may be old, or the page moved.</p>
  <div class="row center">
    <a class="btn primary" href="${user ? '/home' : '/'}" data-link>Go home</a>
    <a class="btn" href="/leads" data-link>Browse leads</a>
  </div>
</section>`;
  return layout({ title: 'Page not found', body, user, active: '', page: '404' });
}

export function errorPage({ user = null }) {
  const body = `<section class="center">
  <p class="code">Error</p>
  <h1>Something went wrong.</h1>
  <p class="muted">The server could not finish this request. Try again in a moment.</p>
  <div class="row center">
    <a class="btn primary" href="${user ? '/home' : '/'}" data-link>Go home</a>
  </div>
</section>`;
  return layout({ title: 'Server error', body, user, active: '', page: 'error' });
}
