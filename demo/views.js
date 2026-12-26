import { config } from '../src/config.js';
import { leadPhones } from '../src/leads.js';
import { INDUSTRIES, leadIndustry } from '../src/industry.js';
import {
  categorySelect,
  contactSelect,
  esc,
  fmtWhen,
  groupView,
  industrySelect,
  layout,
  leadCompanyCard,
  leadDetailContent,
  leadsList,
  parseLeadQuery,
  renderLeadRows,
  viewSelect,
} from '../src/views.js';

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

function pageBody(leads, meta, query) {
  const q = parseLeadQuery(query);
  const withPhone = leads.filter((lead) => leadPhones(lead).length).length;
  const view = groupView(leads);
  const first = renderLeadRows({ leads, demo: true, query: q, offset: 0 });
  const industryCount = new Set(leads.map(leadIndustry)).size;
  return `<div class="pagehead">
  <div>
    <h1>Lead results</h1>
    <p class="muted">New business registrations, trademark filings and product filings, combined. Contact emails and phone numbers when public.</p>
  </div>
</div>
<div class="stats">
  <div class="stat"><b>${leads.length}</b><span>Leads in demo</span></div>
  <div class="stat"><b>${view.companyCount}</b><span>Unique companies</span></div>
  <div class="stat"><b>${industryCount}</b><span>Industries</span></div>
  <div class="stat"><b>${withPhone}</b><span>Leads with phone</span></div>
  <div class="stat"><b class="stat-date">${esc(fmtWhen(meta.lastScrapeAt || leads[0]?.scrapedAt))}</b><span>Data updated</span></div>
</div>
<div class="pagehead">
  <p class="muted" style="margin:0"><span data-result-count>${esc(first.countText)}</span> · every lead unlocked in this demo</p>
  <div class="row">
    ${leads.length ? contactSelect(q.contact) : ''}
    ${leads.length ? viewSelect(q.view) : ''}
    ${leads.length ? industrySelect(leads, q.ind) : ''}
    ${leads.length ? categorySelect(leads, q.cat) : ''}
    <input id="lead-search" class="search" type="search" value="${esc(q.q)}" placeholder="Search leads…" aria-label="Search leads">
    <button class="btn" type="button" data-action="demo-note">Send to Airtable</button>
    <button class="btn" type="button" data-action="demo-note">Send to Zapier</button>
  </div>
</div>
${
  leads.length
    ? leadsList({ leads, query: q, rowsUrl: '/rows', demo: true })
    : `<div class="card"><p><strong>No demo leads yet.</strong></p><p class="muted">Run <code>npm run scrape</code> in the full project to fill the results.</p></div>`
}`;
  void INDUSTRIES;
}

export function demoHome({ leads, meta, query = {} }) {
  const body = `${demoBanner()}${pageBody(leads, meta, query)}`;
  return demoPage({ title: 'Lead results demo', body, page: 'demo' });
}

export function demoDetail({ lead, all = [] }) {
  const detail = leadDetailContent(lead);
  const body = `${demoBanner()}
<p><a href="/" data-link class="back">← All results</a></p>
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
  <button class="btn" type="button" data-action="demo-note">Send to Airtable</button>
  <button class="btn" type="button" data-action="demo-note">Send to Zapier</button>
  <a class="btn primary" href="${esc(config.appUrl)}/register" data-external>Get the full version →</a>
</div>
<p class="muted small" style="margin-top:8px">The full version sends leads to Airtable and Zapier automatically.</p>`;

  return demoPage({ title: lead.mark || lead.owner || `Lead ${lead.serial}`, body, page: 'demo-lead' });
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
