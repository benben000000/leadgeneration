import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

// Cache-busting version for /assets (changes when app.js or app.css changes).
const assetVersion = (() => {
  try {
    const files = ['app.js', 'app.css'].map((name) => fs.statSync(path.join(config.root, 'public', name)).mtimeMs);
    return Math.round(Math.max(...files)).toString(36);
  } catch {
    return '1';
  }
})();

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

export function classBadge(lead) {
  return `<span class="badge">${esc(lead.category || 'Other')}</span>`;
}

export function statusCell(lead) {
  const full = lead.status || '—';
  return `<span title="${esc(full)}">${esc(shortText(full))}</span>`;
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
      <p>Free accounts include ${config.freeLeadLimit} leads. Premium unlocks every lead, search, CSV export, on-demand refresh, and Airtable / Zapier sync.</p>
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
  <span>${config.appName} · USPTO trademark leads · Intent to use, IC 025, last ${config.uspto.days} days</span>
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
  <p class="kicker">USPTO trademark leads</p>
  <h1>Fresh trademark leads, every day.</h1>
  <p class="lede">We read new USPTO trademark filings every day. You get intent-to-use filings in clothing (IC 025) from the last ${config.uspto.days} days, with the applicant's email.</p>
  <div class="row">
    <a class="btn primary" href="/register" data-link>Create free account</a>
    <a class="btn" href="/login" data-link>Log in</a>
    <a class="btn ghost" href="${esc(config.demoUrl)}/" data-external>View the demo →</a>
  </div>
  <ul class="points">
    <li>Filed intent to use (1(b)) only</li>
    <li>Filing date in the last ${config.uspto.days} days</li>
    <li>Clothing brands: IC 025</li>
    <li>Free plan: ${config.freeLeadLimit} leads</li>
  </ul>
</section>`;
  return layout({ title: 'Fresh USPTO trademark leads', body, user, active: '', page: 'landing' });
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

function recentLeadsTable(leads, user) {
  if (!leads.length) return '';
  return `<div class="tablewrap">
    <table>
      <thead><tr><th>Mark</th><th class="hide-sm">Owner</th><th>Filed</th><th>Email</th></tr></thead>
      <tbody>${leads
        .map((lead, index) => {
          const mark = esc(lead.mark || 'Design-only mark');
          return `<tr>
            <td><a class="rowlink" href="/leads/${esc(lead.serial)}" data-link><strong>${mark}</strong></a><span class="sub">SN ${esc(lead.serial)}</span></td>
            <td class="hide-sm">${esc(lead.owner || '—')}</td>
            <td class="nowrap">${fmtDate(lead.filingDate)}</td>
            <td><a href="mailto:${esc(lead.email)}">${esc(lead.email)}</a></td>
          </tr>`;
        })
        .join('')}</tbody>
    </table>
  </div>`;
}

export function homePage({ user, leads, meta, integrations, scrape }) {
  const premium = user.plan === 'premium';
  const limit = config.freeLeadLimit;
  const unlocked = premium ? leads.length : Math.min(limit, leads.length);
  const withEmail = leads.filter((lead) => lead.email).length;
  const firstName = String(user.name || '').trim().split(/\s+/)[0] || 'there';
  const showBox = premium && Boolean(scrape?.running || scrape?.message);
  const pct = scrape?.total ? Math.min(100, Math.round((scrape.scanned / scrape.total) * 100)) : scrape?.running ? 8 : 100;
  const latest = leads.slice(0, 3);

  const body = `<div class="pagehead">
  <div>
    <h1>Welcome back, ${esc(firstName)}.</h1>
    <p class="muted">Intent-to-use clothing trademark filings from the last ${config.uspto.days} days, with contact emails.</p>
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
    <span>See every lead with email and filing details.</span>
  </a>
  <button class="card action" type="button" data-action="refresh" data-premium>
    <strong>Refresh leads</strong>
    <span>Pull new USPTO filings from the last ${config.uspto.days} days.</span>
  </button>
  <a class="card action" href="/export.csv" data-action="export" data-premium>
    <strong>Export CSV</strong>
    <span>Download all leads for your CRM or sheet.</span>
  </a>
  <button class="card action" type="button" data-action="sync-airtable" data-premium>
    <strong>Send to Airtable</strong>
    <span>${esc(integrations.airtable.detail)}</span>
  </button>
  <button class="card action" type="button" data-action="sync-zapier" data-premium>
    <strong>Send to Zapier</strong>
    <span>${esc(integrations.zapier.detail)}</span>
  </button>
</div>

<div class="progress-box${scrape?.running ? ' running' : scrape?.phase === 'error' ? ' failed' : ''}" data-refresh-box${showBox ? '' : ' hidden'}>
  <div class="bar"><span data-refresh-fill style="width:${pct}%"></span></div>
  <p data-refresh-text>${esc(scrape?.message || '')}</p>
</div>

<h2>Latest leads</h2>
${
  latest.length
    ? recentLeadsTable(latest, user)
    : `<div class="card"><p><strong>No leads yet.</strong></p><p class="muted">Press <em>Refresh leads</em> on a Premium account, or run <code>npm run scrape</code> to pull the last ${config.uspto.days} days from USPTO.</p></div>`
}
<p style="margin-top:14px"><a href="/leads" data-link>See all ${leads.length} lead${leads.length === 1 ? '' : 's'} →</a></p>`;

  return layout({ title: 'Home', body, user, active: 'home', page: 'home' });
}

function leadRow(lead, index, user, demo) {
  const unlocked = demo || user?.plan === 'premium' || index < config.freeLeadLimit;
  const mark = lead.mark ? esc(lead.mark) : '<span class="muted">Design-only mark</span>';
  const searchText = [lead.mark, lead.serial, lead.filingDate, lead.category].map((v) => String(v || '')).join(' ').toLowerCase();

  if (!unlocked) {
    // Locked rows never include the email or owner in the HTML.
    return `<tr data-lead-row data-search="${esc(searchText)}">
      <td><a class="rowlink" href="/leads/${esc(lead.serial)}" data-paywall><strong>${mark}</strong></a><span class="sub">SN ${esc(lead.serial)}</span></td>
      <td class="hide-sm blurred" aria-hidden="true">Applicant name</td>
      <td class="nowrap">${fmtDate(lead.filingDate)}</td>
      <td class="blurred" aria-hidden="true">email@hidden</td>
      <td class="hide-sm blurred" aria-hidden="true">Category</td>
      <td class="hide-sm right"><a class="btn small" href="/leads/${esc(lead.serial)}" data-paywall>Unlock</a></td>
    </tr>`;
  }

  const fullSearch = [lead.mark, lead.owner, lead.email, lead.serial, lead.filingDate, lead.category, lead.status]
    .map((v) => String(v || ''))
    .join(' ')
    .toLowerCase();

  return `<tr data-lead-row data-search="${esc(fullSearch)}">
    <td><a class="rowlink" href="/leads/${esc(lead.serial)}" data-link><strong>${mark}</strong></a><span class="sub">SN ${esc(lead.serial)}</span></td>
    <td class="hide-sm">${esc(lead.owner || '—')}</td>
    <td class="nowrap">${fmtDate(lead.filingDate)}</td>
    <td><a href="mailto:${esc(lead.email)}">${esc(lead.email)}</a></td>
    <td class="hide-sm">${classBadge(lead)}</td>
    <td class="hide-sm">${statusCell(lead)}</td>
  </tr>`;
}

export function leadsPage({ user, leads, meta }) {
  const premium = user.plan === 'premium';
  const limit = config.freeLeadLimit;
  const lockedCount = premium ? 0 : Math.max(0, leads.length - limit);

  const body = `<div class="pagehead">
  <div>
    <h1>Leads</h1>
    <p class="muted"><span data-result-count data-total="${leads.length} lead${leads.length === 1 ? '' : 's'}">${leads.length} lead${leads.length === 1 ? '' : 's'}</span> · intent to use · last ${config.uspto.days} days · updated ${esc(fmtWhen(meta.lastScrapeAt))}</p>
  </div>
  <div class="row">
    <input id="lead-search" class="search" type="search" placeholder="${premium ? 'Search leads…' : 'Search leads (Premium)'}" aria-label="Search leads"${premium ? '' : ' readonly data-premium-input'}>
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
    ? `<div class="tablewrap">
  <table>
    <thead><tr><th>Mark</th><th class="hide-sm">Owner</th><th>Filed</th><th>Email</th><th class="hide-sm">Category</th><th class="hide-sm">Status</th></tr></thead>
    <tbody>${leads.map((lead, index) => leadRow(lead, index, user, false)).join('')}</tbody>
  </table>
</div>
<p class="muted small" data-search-empty hidden style="margin-top:10px">No leads match your search.</p>`
    : `<div class="card"><p><strong>No leads yet.</strong></p><p class="muted">Run <code>npm run scrape</code> or press <em>Refresh leads</em> on Home to pull the last ${config.uspto.days} days from USPTO.</p></div>`
}`;

  return layout({ title: 'Leads', body, user, active: 'leads', page: 'leads' });
}

export function leadDetailPage({ user, lead, index }) {
  if (user.plan !== 'premium' && index >= config.freeLeadLimit) {
    const body = `<p><a href="/leads" data-link class="back">← All leads</a></p>
<div class="pagehead">
  <div>
    <h1>Premium lead</h1>
    <p class="muted">Serial ${esc(lead.serial)} · filed ${fmtDate(lead.filingDate)}</p>
  </div>
  <span class="badge premium">Locked</span>
</div>
<div class="card">
  <h2>This lead is locked</h2>
  <p class="muted">Free accounts unlock the newest ${config.freeLeadLimit} leads. Premium shows the contact email, owner, goods and services, and every other lead.</p>
  <div class="row">
    <a class="btn primary" href="/pricing" data-link>See Premium plans</a>
    <a class="btn" href="/leads" data-link>Back to leads</a>
  </div>
</div>`;
    return layout({ title: 'Premium lead', body, user, active: 'leads', page: 'lead', autoPaywall: true });
  }

  const emails = Array.isArray(lead.emails) && lead.emails.length ? lead.emails : [lead.email].filter(Boolean);
  const loc = lead.location || {};
  const place = [loc.city, loc.state, loc.country].filter(Boolean).join(', ');
  const mark = lead.mark ? esc(lead.mark) : 'Design-only mark';
  const pushed = lead.pushed || {};
  const pushNote = `Airtable: ${pushed.airtable ? 'sent' : 'not sent'} · Zapier: ${pushed.zapier ? 'sent' : 'not sent'}`;

  const body = `<p><a href="/leads" data-link class="back">← All leads</a></p>
<div class="pagehead">
  <div>
    <h1>${mark}</h1>
    <p class="muted">Serial ${esc(lead.serial)} · filed ${fmtDate(lead.filingDate)}</p>
  </div>
  <span class="badge itu">Intent to use · 1(b)</span>
</div>

<div class="card emailbox">
  <div>
    <div class="small muted">Contact email</div>
    <a class="email" href="mailto:${esc(lead.email)}?subject=${encodeURIComponent(`Your ${lead.mark || 'USPTO'} trademark application ${lead.serial}`)}">${esc(lead.email)}</a>
  </div>
  <button class="btn small" type="button" data-action="copy" data-copy="${esc(lead.email)}">Copy email</button>
</div>
${emails.length > 1 ? `<p class="muted small" style="margin-top:8px">Other emails on file: ${emails.slice(1).map(esc).join(', ')}</p>` : ''}

<dl class="facts">
  <div><dt>Applicant / owner</dt><dd>${esc(lead.owner || '—')}</dd></div>
  <div><dt>Entity</dt><dd>${esc(lead.ownerEntity || '—')}</dd></div>
  <div><dt>Filing date</dt><dd>${fmtDate(lead.filingDate)}</dd></div>
  <div><dt>Filed intent to use</dt><dd>${lead.itu ? 'Yes' : 'No'}${lead.basis ? ` — ${esc(lead.basis)}` : ''}</dd></div>
  <div><dt>International class</dt><dd>IC ${esc((lead.classes || []).join(', ') || '—')}</dd></div>
  <div><dt>Category</dt><dd>${esc(lead.category || '—')}</dd></div>
  <div><dt>Status</dt><dd>${esc(lead.status || '—')}</dd></div>
  <div><dt>Status date</dt><dd>${fmtDate(lead.statusDate)}</dd></div>
  <div><dt>Attorney</dt><dd>${esc(lead.attorney || '—')}</dd></div>
  <div><dt>Location</dt><dd>${esc(place || '—')}</dd></div>
  <div><dt>Source</dt><dd><a href="${esc(lead.tsdrUrl)}" target="_blank" rel="noopener" data-external>TSDR record ↗</a></dd></div>
  <div><dt>Scraped</dt><dd>${esc(fmtWhen(lead.scrapedAt))}</dd></div>
</dl>

<div class="card" style="margin-top:14px">
  <h2>Goods and services</h2>
  <p style="margin:0">${esc(lead.goodsServices || '—')}</p>
</div>

<div class="row" style="margin-top:16px">
  <button class="btn" type="button" data-action="sync-airtable" data-serial="${esc(lead.serial)}" data-premium>Send to Airtable</button>
  <button class="btn" type="button" data-action="sync-zapier" data-serial="${esc(lead.serial)}" data-premium>Send to Zapier</button>
</div>
<p class="muted small" style="margin-top:8px">${esc(pushNote)}</p>`;

  return layout({ title: lead.mark || `Lead ${lead.serial}`, body, user, active: 'leads', page: 'lead' });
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
      <li>${config.freeLeadLimit} leads with contact email</li>
      <li>Free plan unlocks the newest ${config.freeLeadLimit} leads</li>
      <li>Lead details and TSDR record link</li>
      <li>Intent-to-use clothing filings (IC 025)</li>
      <li>Daily USPTO refresh by the operator</li>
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
      <li>CSV export</li>
      <li>Airtable and Zapier sync (MCP)</li>
      <li>On-demand refresh from USPTO</li>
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

export function accountPage({ user, leads, integrations, meta }) {
  const premium = user.plan === 'premium';
  const limit = config.freeLeadLimit;
  const unlocked = premium ? leads.length : Math.min(limit, leads.length);
  const planAction = premium
    ? `<button class="btn" type="button" data-action="downgrade">Switch to Free</button>`
    : `<a class="btn primary" href="/pricing" data-link>Upgrade to Premium</a>`;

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
