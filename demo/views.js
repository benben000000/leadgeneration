import { config } from '../src/config.js';
import { leadCategories, leadPhones, leadSource } from '../src/leads.js';
import {
  classBadge,
  esc,
  fmtDate,
  fmtWhen,
  groupBadges,
  groupView,
  layout,
  leadCompanyCard,
  leadDetailContent,
  leadIdLabel,
  statusCell,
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

function categorySelect(leads) {
  const counts = new Map();
  for (const lead of leads) {
    for (const label of leadCategories(lead)) counts.set(label, (counts.get(label) || 0) + 1);
  }
  const options = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([label, count]) => `<option value="${esc(label)}">${esc(label)} (${count})</option>`)
    .join('');
  return `<select id="lead-category" class="catfilter" aria-label="Filter by category">
      <option value="">All categories</option>${options}
    </select>`;
}

function pageBody(leads, meta) {
  const withPhone = leads.filter((lead) => leadPhones(lead).length).length;
  const uspto = leads.filter((lead) => leadSource(lead) === 'USPTO').length;
  const view = groupView(leads);
  const totalText = `${leads.length} lead${leads.length === 1 ? '' : 's'} · ${view.companyCount} compan${view.companyCount === 1 ? 'y' : 'ies'}`;
  return `<div class="pagehead">
  <div>
    <h1>Lead results</h1>
    <p class="muted">USPTO trademark filings and FCC ID applications, combined. Every lead has the contact email; phone numbers and extra details when public.</p>
  </div>
</div>
<div class="stats">
  <div class="stat"><b>${leads.length}</b><span>Leads in demo (${uspto} USPTO · ${leads.length - uspto} FCC)</span></div>
  <div class="stat"><b>${view.companyCount}</b><span>Unique companies</span></div>
  <div class="stat"><b>${withPhone}</b><span>Leads with phone</span></div>
  <div class="stat"><b class="stat-date">${esc(fmtWhen(meta.lastScrapeAt || leads[0]?.scrapedAt))}</b><span>Data updated</span></div>
</div>
<div class="pagehead">
  <p class="muted" style="margin:0"><span data-result-count data-total="${esc(totalText)}">${esc(totalText)}</span> · every lead unlocked in this demo</p>
  <div class="row">
    ${leads.length ? viewSelect() : ''}
    ${leads.length ? categorySelect(leads) : ''}
    <input id="lead-search" class="search" type="search" placeholder="Search leads…" aria-label="Search leads">
    <button class="btn" type="button" data-action="demo-note">Send to Airtable</button>
    <button class="btn" type="button" data-action="demo-note">Send to Zapier</button>
  </div>
</div>
${
  leads.length
    ? `<div class="tablewrap">
  <table>
    <thead><tr><th>Lead</th><th class="hide-sm">Owner / Applicant</th><th>Filed</th><th>Email</th><th class="hide-sm">Category</th><th class="hide-sm">Status</th></tr></thead>
    <tbody>${leads.map((lead) => demoRow(lead, view)).join('')}</tbody>
  </table>
</div>
<p class="muted small" data-search-empty hidden style="margin-top:10px">No leads match your filters.</p>`
    : `<div class="card"><p><strong>No demo leads yet.</strong></p><p class="muted">Run <code>npm run scrape</code> in the full project to fill the results.</p></div>`
}`;
}

function demoRow(lead, view) {
  const isFcc = leadSource(lead) === 'FCC';
  const mark = lead.mark ? esc(lead.mark) : `<span class="muted">${isFcc ? 'FCC ID filing' : 'Design-only mark'}</span>`;
  const search = [
    lead.mark,
    lead.owner,
    lead.email,
    lead.serial,
    lead.filingDate,
    lead.category,
    lead.status,
    lead.source,
    lead.website,
    ...leadPhones(lead),
  ]
    .map((v) => String(v || ''))
    .join(' ')
    .toLowerCase();
  const serial = String(lead.serial);
  const company = view.companyOf(lead);
  const firstCompany = view.firstCompany.has(serial) ? '1' : '0';
  const firstEmail = view.firstEmail.has(serial) ? '1' : '0';
  const flags = groupBadges(lead, view);
  return `<tr data-lead-row data-categories="${esc(leadCategories(lead).join('|'))}" data-search="${esc(search)}" data-company="${esc(company?.key || '')}" data-company-first="${firstCompany}" data-email-first="${firstEmail}">
    <td><a class="rowlink" href="/leads/${esc(lead.serial)}" data-link><strong>${mark}</strong></a><span class="sub">${esc(leadIdLabel(lead))}</span>${flags ? `<span class="sub flags">${flags}</span>` : ''}</td>
    <td class="hide-sm">${esc(lead.owner || '—')}${lead.phone ? `<span class="sub">${esc(lead.phone)}</span>` : ''}</td>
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
