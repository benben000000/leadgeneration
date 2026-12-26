# Leadscout — daily business lead generation

Fresh B2B leads from public filings, combined in one list with industry filters:

- **Business registrations** — new state and city business registrations / licenses / permits from free open-data portals (Colorado, New York, Oregon, Connecticut, Pennsylvania, Texas, Chicago). No login and no API key.
- **Trademarks** — intent-to-use (1(b)) trademark applications filed in the last 7 days, **all classes** (all companies), with the contact email. Phone numbers are not published in the public record, so these leads have none.
- **Product filings** — recent product certification filings, **today in US Eastern time** (or the latest day with data when today is empty), with the applicant's contact email, phone numbers, contacts, device details and website.

**Source names are secret.** The app, demo, CSV and MCP exports never name the data sources: pages show generic wording ("new filings"), reference numbers only (`Ref …`), and no source links. The source names live only in the scrapers and in `data/leads.json`.

**One lead per email.** When two leads share an email address, only one is kept (the one with the most contact details, else the newest).

Leads are stored once, shown together, and sent to **Airtable** and **Zapier** through their MCP servers. Everything is free: Node.js, Python, Scrapling, the Airtable MCP (free plan) and the Zapier MCP (free plan).

## What is inside

| Part | Where | URL |
| --- | --- | --- |
| Full app (login, paywall, pricing) | `src/app.js` | `http://127.0.0.1:3000` |
| Demo copy (no login, results only) | `demo/server.js` | `http://127.0.0.1:3001` |
| USPTO scraper (Scrapling) | `scraper/scrape_uspto.py` | CLI / API |
| Product filing scraper (Scrapling) | `scraper/scrape_fcc.py` | CLI / API |
| Business registry scraper (open-data portals) | `scraper/scrape_registry.py` | CLI / API |
| Email dedupe | `scripts/dedupe.mjs` | CLI |
| Runner + daily scheduler | `src/scraper.js`, `src/scheduler.js` | CLI / in-app |
| MCP clients (Airtable, Zapier) | `src/mcp.js` | - |

## Quick start

```bash
npm install
python -m venv .venv
.venv/Scripts/python -m pip install -r scraper/requirements.txt     # Windows
# .venv/bin/python -m pip install -r scraper/requirements.txt       # macOS / Linux

cp .env.example .env
npm run scrape          # one combined run: registrations + trademarks + products
npm start               # http://127.0.0.1:3000 (also starts the daily scheduler)
npm run demo            # http://127.0.0.1:3001
```

Create an account at `/register`. Every account starts on **Free** (10 leads unlocked). Premium unlocks everything; the Upgrade button is a local test mode (no card is charged).

## Scrapers

### USPTO (`scraper/scrape_uspto.py`)

1. Reads `https://tmsearch.uspto.gov/configuration.json` for the current search URL.
2. Sends the field-tag query used by **Field tag and search builder** on tmsearch.uspto.gov:

   ```
   FD:[YYYY-MM-DD TO YYYY-MM-DD] AND (CB:1B OR OB:1B) AND LD:true
   ```

   `FD:` is the filing date range (7 days by default), `(CB:1B OR OB:1B)` is intent to use, `LD:true` is live. **No class filter** — all companies/classes are included. Add `USPTO_CLASSES=025,018` in `.env` (or `--class 025`) only if you want to narrow it.
3. For every new serial number, reads the TSDR record and keeps leads whose filed basis is 1(b) **and** that have a contact email.
4. Category comes from the Nice class (Clothing, Electronics & Software, Cosmetics & Cleaning, … all 45 classes are mapped).

Options: `--days 7`, `--start`, `--end`, `--class`, `--limit N` (0 = all), `--delay 2.5`, `--known`, `--out`, `--max-pages`.

### FCC ID (`scraper/scrape_fcc.py`)

1. Reads the "Recent FCC ID Applications" table on `https://fccid.io/`.
2. Keeps the rows for **today in `America/New_York`**; when today has no filings (weekend/holiday), it uses the latest day with data.
3. Reads each FCC ID page and takes the **Responsible Party** and **Non-Technical Contact** (email, phone, name, org), plus the device description, model, equipment class, frequency range, application purpose, related domains and website. Test-lab / TCB emails are kept only in the contacts list, not as the lead email.
4. Leads without an applicant-side email are skipped. Category is `Electronics`.

Options: `--days 1`, `--start`, `--end`, `--tz America/New_York`, `--limit N` (0 = all), `--delay 2`, `--known`, `--out`.

### Business registries (`scraper/scrape_registry.py`)

Reads the free Socrata SODA APIs of public business registries. **No login and no API key are needed.** If a portal ever asks for a login (HTTP 401/403), that source is skipped with a message and the run continues.

| Portal | What it gives | Contact |
| --- | --- | --- |
| Colorado business entities | name, entity type, address, status | — |
| New York daily business filings (formations only) | name, entity type, filing type, address | — |
| Oregon active businesses | name, entity type, address | — |
| Connecticut business registry | name, entity type, address, status, **email** | email (all new records) |
| Pennsylvania registered businesses (45-day window, the portal lags) | name, entity type, address | — |
| Texas sales tax permits | name, address, NAICS | — |
| Texas license applications | trade name, owner, address, **phone** | phone when given |
| Chicago business licenses | DBA, legal name, address, license type | — |

Each lead gets: `serial` (`REG-<ST>-<hash>`), name/owner, entity type, address, filing date, industry (from NAICS / license text / name keywords) and email or phone when the portal publishes one. Records are de-duplicated by serial and by email within the run and against `data/leads.json`.

Options: `--days 7`, `--delay 0.2`, `--limit N` (0 = all), `--known`, `--out`, `--sources co,ct`. Turn it off with `REGISTRY_ENABLED=0`.

Not included: OpenCorporates (needs a paid API key), Apify actors (need an Apify account/token), Google Maps scraping (needs a browser session/login) and crt.sh (no date filter, no contact data).

### Combined run

```bash
npm run scrape                      # registrations + trademarks + products, no limit, push to MCPs
npm run scrape -- --only registry   # business registrations only
npm run scrape -- --only fcc        # product filings only
npm run scrape -- --only uspto      # trademarks only
npm run scrape -- --limit 20 --no-push
```

`src/scraper.js` runs the three sources in order. Leads are merged into `data/leads.json` **while the run is going** (each source writes `data/scrape-result-<source>.json`), so a long USPTO run keeps its leads even if it is stopped. At the end it writes `data/scrape-result.json`, updates `data/meta.json`, and pushes new leads to Airtable / Zapier.

A `data/scrape.lock` file prevents two runs at the same time (app and CLI).

## Daily schedule (end of the day, US time)

- The web app (`npm start`) starts a scheduler. Every day at **`SCRAPE_AT` in `SCRAPE_TZ`** (default `23:15 America/New_York`) it runs the combined scrapers once, pushes new leads, and sends them to Airtable / Zapier.
- **Catch-up:** if the computer was off at 11:15 PM US Eastern, the run for that US day is still owed. When the app or the daily task starts later (the same night after 23:15, or the next US day before 23:15), it runs right away instead of waiting for the next 11:15 PM. A catch-up run counts for the missed US date, so that evening's regular 23:15 run still happens. A fresh install also runs once right away.
- The US date each run belongs to is saved in `data/meta.json` (`lastScheduledDate`), so it runs once per US day.
- Account page shows the schedule, the next run time, or that a catch-up run starts now.
- CLI / OS scheduler: `npm run daily -- --if-due` runs only when due (same rules, safe to call every hour). `scripts/daily_task.cmd` wraps it for Windows Task Scheduler; `npm run daily` (no flag) runs once now.
- Turn it off with `SCHEDULE_ENABLED=0`.

Note: the in-app scheduler runs while the app process runs. For runs even when the app is closed, use the OS scheduler: the Windows task **Leadscout Daily Scrape** (registered with `schtasks /Create /TN "Leadscout Daily Scrape" /SC HOURLY /MO 1 /TR "\"<project>\scripts\daily_task.cmd\"" /F`, runs while you are logged in) calls `scripts\daily_task.cmd` every hour; it runs the scraper only when the end-of-day US window is due and not yet run, and logs to `data/daily.log`. On macOS/Linux use cron: `0 * * * * cd /path/to/project && npm run daily -- --if-due`. The app and the task share `data/meta.json` (`lastScheduledDate`) and the `data/scrape.lock` file, so they never run twice.

USPTO rate-limits heavy use. `SCRAPE_DELAY=2.5` is the safe default; the scraper cools down and retries on HTTP 403/429.

## Pages and URLs

Clean paths only, no `.html` files:

`/` landing · `/login` · `/register` · `/home` · `/leads` · `/leads/:serial` (any lead reference) · `/pricing` · `/account` · `/export.csv` (Premium) · `/logout` is a POST to `/logout`

`/leads` shows the combined list in **batches of 10 rows**: `Load more` asks the server for the next 10, so the page stays fast even with tens of thousands of leads. Only contactable leads are saved: a lead with **no email and no phone** is dropped by the registry scraper and by `mergeLeads`, and `loadLeads` / `saveLeads` filter it too, so it never shows in the list, CSV, MCP or Airtable / Zapier sync. The rule lives in `src/contact.js` (Node) and `has_contact()` in `scraper/scrape_registry.py`. Filters: **contact** (`With email or phone` — the default — `With email`, `With phone`), **industry** (`All industries`, Technology & Software, Food & Beverage, …), **category** (trademark classes), **view** (all / one row per company / one row per email) and search (Premium). They work together; every change reloads the first batch from `GET /leads/rows` (the demo uses `GET /rows`). Free accounts unlock the newest `FREE_LEAD_LIMIT` (default 10) leads; locked leads never send the email, owner, industry or real category in the HTML, and filters for Free accounts only look at the unlocked leads. Search is Premium-only.

Unknown paths return the 404 page. Internal links are fetched and slid in; a thin loading bar runs on top while a page loads.

## Grouping companies and emails

One owner often files many USPTO marks or FCC IDs at once. Leadscout flags and groups these leads so the list shows unique companies clearly:

- **List flags:** a lead whose owner matches other leads gets a `Same company ×N` badge (owner name matched without case, punctuation or endings like LLC, Inc, Ltd, Co, GmbH). A lead whose email is on several filings gets a `Same email ×N` badge; shared agent emails show up here too.
- **View select on `/leads` and the demo:** `All leads` (default), `One row per company` (only the newest filing of each company; the count then shows companies) and `One row per email`. It works together with the category filter and search.
- **Lead page:** a `Same company: N filings` card lists the other filings of the same company with links.
- **CSV:** a `Company Filings` column gives the number of leads of the same company.
- Grouping uses only the rows a user can see: for Free accounts that is the unlocked leads, so locked rows show no flag.
- **Email duplicates:** `mergeLeads` skips a lead whose email is already used by another lead, and `node scripts/dedupe.mjs` cleans the store once (keeps the lead with the most contact details, else the newest). `--dry` only reports. The email view and `Same email` badge stay in place for any older data.

## Accounts, sessions, paywall

- Passwords are hashed with scrypt (`node:crypto`). Sessions live in server memory only; the cookie is a session cookie (`HttpOnly`, `SameSite=Lax`, no expiry).
- `POST /logout` deletes the server session and clears the cookie; the client replaces the history entry, and cached pages reload on Back.
- Pricing: Free $0 (10 leads) and Premium $`PREMIUM_PRICE`/month (default $29). `POST /api/upgrade` and `POST /api/downgrade` switch the plan in test mode.

## Airtable MCP

- Server: `https://mcp.airtable.com/mcp` (free on all plans).
- Auth: Personal Access Token with scopes `data.records:read`, `data.records:write`, `schema.bases:read`, `schema.bases:write`, `workspacesAndBases:read`; the token needs your workspace under **Access** (for `create_base`).
- Setup: put `AIRTABLE_PAT` in `.env`, run `npm run airtable:setup` (creates/finds the **Lead Generation** base and **Leads** table, adds missing columns, saves `AIRTABLE_BASE_ID` / `AIRTABLE_TABLE_ID`), check with `npm run mcp:check -- airtable`, restart the app.
- `Leads` columns: Source, Serial, Mark, Owner, Email, Phone, Website, Filing Date, Filed ITU, Basis, Class, Category, Status, Goods & Services, TSDR Link.
- The MCP write tool wants field IDs (`fld…`); the app reads the table schema and maps column names to IDs on every push.
- Free Airtable plan limits: **1,000 API calls per month** per workspace (every MCP call counts), 5 requests/second, 10 records per create call. A push of 1,000 leads is 100 calls (about 2.5 minutes). At about 890 new USPTO leads a day the free monthly quota does not last a full month; when Airtable refuses calls, the sync stops and the unsent leads stay queued until the quota resets (or the plan is upgraded).

## Zapier MCP

- Server: `https://mcp.zapier.com/api/v1/connect`, token from <https://mcp.zapier.com> (client **Other**). Destination: **Zapier Tables** (`Leadscout Leads`), no extra login.
- The app calls `execute_zapier_write_action {selected_api, action, tool_name, params}` once per lead (`ZAPIER_APP=TableCLIAPI`, `ZAPIER_ACTION=create_record`, `ZAPIER_TOOL_NAME=zapier_tables_create_record`). `ZAPIER_TOOL_ARGS` is a JSON template with placeholders `{{source}}` `{{serial}}` `{{mark}}` `{{owner}}` `{{email}}` `{{phone}}` `{{phones}}` `{{website}}` `{{filingDate}}` `{{itu}}` `{{basis}}` `{{classes}}` `{{category}}` `{{status}}` `{{goodsServices}}` `{{tsdrUrl}}` `{{summary}}`.
- Table columns: Serial, Mark, Owner, Email, Filing Date, Filed ITU, Basis, Class, Category, Status, Goods & Services, TSDR Link, Source, Phone, Website.
- To use another Zapier app: enable its actions on the Zapier MCP server and set `ZAPIER_APP`/`ZAPIER_ACTION`/`ZAPIER_TOOL_NAME`/`ZAPIER_TOOL_ARGS`. Leave `ZAPIER_APP`/`ZAPIER_ACTION` empty to call one tool by `ZAPIER_TOOL_NAME` directly.
- Plan limits: tool calls to Zapier Tables use **0 tasks** (free By Zapier app; also 0 during Zapier's free period for MCP calls). There is no published limit per session or per server, but the Zapier MCP server enforces **250 calls per day** on the free/trial plan (measured: "reached today's limit of 250 calls through Zapier MCP… calls reset at midnight UTC"). One call takes about 2–4 seconds (Zapier Tables MCP has no list input: one record per call). So `ZAPIER_SYNC_LIMIT=250` uses one day's calls; leads beyond that wait and are sent after the midnight UTC reset.

## Sync pacing, batching and caps

The Airtable and Zapier MCP servers work for large pushes, but they are slow per call (Airtable 10 records per call, Zapier one record per call). `src/sync.js` and `src/mcp.js` therefore:

- keep **one MCP session per sync run** instead of reconnecting for every call (this saves about 1.3 s per call);
- push **Airtable in batches of 10 records** (its limit) with a short pause between calls (`AIRTABLE_SYNC_PAUSE_MS`, default 350 ms = under 5 requests/second);
- push **Zapier one record per call** with a pause (`ZAPIER_SYNC_PAUSE_MS`, default 400 ms);
- **retry** network errors, timeouts, HTTP 429 and 5xx with backoff (`SYNC_RETRIES`, default 3; a 429 waits 30 s as Airtable asks); errors such as an account or task limit stop the run at once;
- **cap each run**: `AIRTABLE_SYNC_LIMIT` (default 1000 leads = 100 calls, about 2.5 min) and `ZAPIER_SYNC_LIMIT` (default 250 leads = one day of Zapier MCP calls, about 10–15 min). Set 0 for no cap;
- **mark each successful batch as pushed** in `data/leads.json` (`pushed.airtable`, `pushed.zapier`). A run that stops partway keeps what was sent, and the next run (press *Sync* on Home, the next daily run, or `POST /api/sync/airtable` / `/api/sync/zapier`) resumes with the leads that are still unpushed. The sync reply shows how many were sent, failed and are still waiting.

Resume is by lead serial: a run that stopped mid-way never sends the same lead twice, and pushing the same lead manually again is still possible from the lead page.

`.mcp.json` lists both servers for MCP-capable editors.

## API

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/me` | Session user and scrape state |
| GET | `/api/scrape/status` | Live scrape progress (both sources) |
| POST | `/api/refresh` | Premium: start the combined scrape now |
| POST | `/api/sync/airtable` | Premium: push unpushed leads (or one `serial`); capped, returns `pushed`, `failed`, `remaining`, `message` |
| POST | `/api/sync/zapier` | Premium: send unpushed leads (or one `serial`); capped, returns `pushed`, `failed`, `remaining`, `message` |
| POST | `/api/upgrade`, `/api/downgrade` | Switch plan (test mode) |

## Data

`data/` is not committed: `users.json`, `leads.json`, `meta.json`, `scrape-result.json`, `scrape-result-uspto.json`, `scrape-result-fcc.json`, `scrape.lock`. `demo/seed-leads.json` is a snapshot the demo falls back to when `data/leads.json` is empty.

Lead fields: `serial`, `source` (`USPTO` / `FCC` / `REGISTRY`, internal only — never shown), `mark`, `owner`, `email`, `emails`, `phone`, `phones`, `filingDate`, `category`, `categories`, `industry`, `address`, `website`, `sourceUrl`; trademark leads add `classes`, `basis`, `itu`, `goodsServices`, `status`, `attorney`, `location`; product leads add `model`, `equipmentClass`, `frequency`, `applicationPurpose`, `relatedDomains`, `contacts`; registry leads add `ownerEntity`, `basis` (filing type), `naics`, `location`. Industry is also computed on load (`src/industry.js`) for leads saved before the field existed.

## Going to production

- Set `COOKIE_SECURE=1` and serve over HTTPS.
- Sessions are in memory (single process).
- Connect a real payment provider if you want paid upgrades; the plan fields and paywall checks are already in place.
