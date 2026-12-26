import { config } from '../src/config.js';
import { classBadge, esc, fmtDate, fmtWhen, layout, statusCell } from '../src/views.js';

function demoNav() {
  return `<div class="nav-in">
    <a class="brand" href="/" data-link>${config.appName}<span class="dot">.</span></a>
    <nav class="links" aria-label="Main">
      <a href="/" data-link class="on" aria-current="page">Results</a>
      <span class="badge premium">Demo</span>
      <a class="btn small primary" href="${esc(config.appUrl)}/register" data-external>Open full app</a>
    </nav>
  </div>`;
}

function demoBanner() {
  return `<div class="demo-banner">
    <span class="badge premium">Demo</span>
    <span>Read-only preview of the full version. No login needed. The full version adds accounts, a paywall, search, CSV export, refresh and Airtable / Zapier sync.</span>
    <a href="${esc(config.appUrl)}/" data-external>Open the full version →</a>
  </div>`;
}

function demoPage({ title, body, page }) {
  return layout({ title, body, mode: 'demo', page, nav: demoNav() });
}

function pageBody(leads, meta) {
  return `<div class="pagehead">
  <div>
    <h1>Lead results</h1>
    <p class="muted">USPTO intent-to-use trademark filings in clothing (IC 025) from the last ${config.uspto.days} days, with the applicant's email.</p>
  </div>
</div>
<div class="stats">
  <div class="stat"><b>${leads.length}</b><span>Leads in demo</span></div>
  <div class="stat"><b>${leads.filter((lead) => lead.email).length}</b><span>Leads with email</span></div>
  <div class="stat"><b>7 days</b><span>Filing date window</span></div>
  <div class="stat"><b class="stat-date">${esc(fmtWhen(meta.lastScrapeAt || leads[0]?.scrapedAt))}</b><span>Data updated</span></div>
</div>
<div class="pagehead">
  <p class="muted" style="margin:0"><span data-result-count data-total="${leads.length} lead${leads.length === 1 ? '' : 's'}">${leads.length} lead${leads.length === 1 ? '' : 's'}</span> · every lead unlocked in this demo</p>
  <div class="row">
    <input id="lead-search" class="search" type="search" placeholder="Search leads…" aria-label="Search leads">
    <button class="btn" type="button" data-action="demo-note">Send to Airtable</button>
    <button class="btn" type="button" data-action="demo-note">Send to Zapier</button>
  </div>
</div>
${
  leads.length
    ? `<div class="tablewrap">
  <table>
    <thead><tr><th>Mark</th><th class="hide-sm">Owner</th><th>Filed</th><th>Email</th><th class="hide-sm">Category</th><th class="hide-sm">Status</th></tr></thead>
    <tbody>${leads.map((lead) => demoRow(lead)).join('')}</tbody>
  </table>
</div>
<p class="muted small" data-search-empty hidden style="margin-top:10px">No leads match your search.</p>`
    : `<div class="card"><p><strong>No demo leads yet.</strong></p><p class="muted">Run <code>npm run scrape</code> in the full project to fill the results.</p></div>`
}`;
}

function demoRow(lead) {
  const mark = lead.mark ? esc(lead.mark) : '<span class="muted">Design-only mark</span>';
  const search = [lead.mark, lead.owner, lead.email, lead.serial, lead.filingDate, lead.category, lead.status]
    .map((v) => String(v || ''))
    .join(' ')
    .toLowerCase();
  return `<tr data-lead-row data-search="${esc(search)}">
    <td><a class="rowlink" href="/leads/${esc(lead.serial)}" data-link><strong>${mark}</strong></a><span class="sub">SN ${esc(lead.serial)}</span></td>
    <td class="hide-sm">${esc(lead.owner || '—')}</td>
    <td class="nowrap">${fmtDate(lead.filingDate)}</td>
    <td><a href="mailto:${esc(lead.email)}">${esc(lead.email)}</a></td>
    <td class="hide-sm">${classBadge(lead)}</td>
    <td class="hide-sm">${statusCell(lead)}</td>
  </tr>`;
}

export function demoHome({ leads, meta }) {
  const body = `${demoBanner()}${pageBody(leads, meta)}`;
  return demoPage({ title: 'Lead results demo', body, page: 'demo' });
}

export function demoDetail({ lead }) {
  const emails = Array.isArray(lead.emails) && lead.emails.length ? lead.emails : [lead.email].filter(Boolean);
  const loc = lead.location || {};
  const place = [loc.city, loc.state, loc.country].filter(Boolean).join(', ');
  const mark = lead.mark ? esc(lead.mark) : 'Design-only mark';

  const body = `${demoBanner()}
<p><a href="/" data-link class="back">← All results</a></p>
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
    <a class="email" href="mailto:${esc(lead.email)}">${esc(lead.email)}</a>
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
  <button class="btn" type="button" data-action="demo-note">Send to Airtable</button>
  <button class="btn" type="button" data-action="demo-note">Send to Zapier</button>
  <a class="btn primary" href="${esc(config.appUrl)}/register" data-external>Get the full version →</a>
</div>
<p class="muted small" style="margin-top:8px">The full version sends leads to Airtable and Zapier automatically.</p>`;

  return demoPage({ title: lead.mark || `Lead ${lead.serial}`, body, page: 'demo-lead' });
}

export function demo404() {
  const body = `${demoBanner()}
<section class="center">
  <p class="code">404</p>
  <h1>This page does not exist.</h1>
  <p class="muted">The lead may not be in the demo data.</p>
  <div class="row center"><a class="btn primary" href="/" data-link>Back to results</a></div>
</section>`;
  return demoPage({ title: 'Page not found', body, page: '404' });
}
