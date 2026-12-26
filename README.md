# Leadscout — USPTO trademark lead generation

Fresh B2B leads from public USPTO trademark filings. The scraper finds **clothing (IC 025) intent-to-use (1(b)) applications filed in the last 7 days**, reads each TSDR record, keeps only filings with a contact email, and stores the lead. Leads are sent to **Airtable** and **Zapier** through their MCP servers.

The project is free to run: Node.js, Python, Scrapling, the Airtable MCP (free plan) and the Zapier MCP (free plan) need no paid services.

## What is inside

| Part | Where | URL |
| --- | --- | --- |
| Full app (login, paywall, pricing) | `src/app.js` | `http://127.0.0.1:3000` |
| Demo copy (no login, results only) | `demo/server.js` | `http://127.0.0.1:3001` |
| Scraper (Scrapling) | `scraper/scrape_uspto.py` | CLI / API |
| MCP clients (Airtable, Zapier) | `src/mcp.js` | - |

## Quick start

```bash
# 1. Node dependencies
npm install

# 2. Python + Scrapling
python -m venv .venv
.venv/Scripts/python -m pip install "scrapling[fetchers]"     # Windows
# .venv/bin/python -m pip install "scrapling[fetchers]"       # macOS / Linux

# 3. Environment
cp .env.example .env

# 4. Scrape the last 7 days of USPTO filings (about 2.5s per new lead)
npm run scrape -- --limit 25

# 5. Start the full app and the demo (two terminals)
npm start        # http://127.0.0.1:3000
npm run demo     # http://127.0.0.1:3001
```

Create an account at `/register`. Every account starts on **Free** (10 leads unlocked). Premium unlocks everything; the Upgrade button is a local test mode (no card is charged).

## Pages and URLs

Clean paths only, no `.html` files:

`/` landing · `/login` · `/register` · `/home` · `/leads` · `/leads/:serial` · `/pricing` · `/account` · `/export.csv` (Premium) · `/logout` is a POST to `/logout`

Unknown paths return the 404 page. The client intercepts internal links, fetches the next page, and slides it in. A thin loading bar runs on top while a page loads.

## Accounts, sessions, paywall

- Passwords are hashed with scrypt (`node:crypto`).
- Sessions are kept in server memory only. The cookie is a browser session cookie (`HttpOnly`, `SameSite=Lax`, no expiry).
- `POST /logout` deletes the session on the server and clears the cookie. The client replaces the history entry, and cached pages reload on Back, so Back after logout cannot show a signed-in page.
- Free plan: the newest `FREE_LEAD_LIMIT` (default 10) leads are unlocked. Locked leads never send the email or owner in the HTML.
- Pressing a locked lead, search, Export CSV, Refresh, Send to Airtable or Send to Zapier on a Free account opens the paywall modal.
- Pricing: Free $0 (10 leads) and Premium $`PREMIUM_PRICE`/month (default $29). `POST /api/upgrade` and `POST /api/downgrade` switch the plan in test mode.

## Scraper

`scraper/scrape_uspto.py` uses Scrapling's HTTP `Fetcher` (browser TLS impersonation).

1. Reads `https://tmsearch.uspto.gov/configuration.json` for the current search URL.
2. Sends the field-tag query used by **Field tag and search builder**:

   ```
   (IC:025) AND FD:[YYYY-MM-DD TO YYYY-MM-DD] AND (CB:1B OR OB:1B) AND LD:true
   ```

   `FD:` is the filing date range (7-day gap by default), `IC:025` is clothing, `1B` is intent to use, `LD:true` is live.
3. For every new serial number, reads the TSDR record (`tsdr-api`, the data behind `https://tsdr.uspto.gov/statusview/sn{serial}`) and keeps only records where the **filed basis is 1(b)** and a **correspondence email** exists.
4. Writes `data/scrape-result.json` as it goes, so a stopped run keeps its leads.

Options: `--days 7`, `--start`, `--end`, `--class 025,018`, `--limit N`, `--delay 2.5`, `--known data/leads.json`, `--out`, `--max-pages`.

USPTO rate-limits heavy use. Keep `SCRAPE_DELAY` at 2.5s or more. The scraper cools down and retries on HTTP 403/429.

### Run it every day

Schedule one command per day (for example Windows Task Scheduler, cron, or a GitHub Action runner):

```bash
npm run scrape
```

New leads are merged into `data/leads.json` (deduplicated by serial) and pushed to any connected Airtable / Zapier MCP. Use `--no-push` to skip pushing.

## Airtable MCP

- Server: `https://mcp.airtable.com/mcp` (free on all plans, including Free)
- Auth for this app: Personal Access Token with scopes `data.records:read`, `data.records:write`, `schema.bases:read`, `schema.bases:write`

Setup:

1. Create a token: <https://airtable.com/create/tokens/new?scopes=data.records:read,data.records:write,schema.bases:read,schema.bases:write&name=Leadscout>
2. Put it in `.env` as `AIRTABLE_PAT=...`
3. Run `npm run airtable:setup` — it creates the **Lead Generation** base with a **Leads** table and saves `AIRTABLE_BASE_ID` / `AIRTABLE_TABLE_ID` to `.env`.
4. Check: `npm run mcp:check -- airtable`
5. Restart the app.

`Leads` table columns: Serial, Mark, Owner, Email, Filing Date, Filed ITU, Basis, Class, Category, Status, Goods & Services, TSDR Link.

## Zapier MCP

- Server: `https://mcp.zapier.com/api/v1/connect` (Zapier Free plan includes MCP; tool calls are free for a limited time)
- Auth for this app: connection token

Setup:

1. Open <https://mcp.zapier.com>, create a server, choose **Other** as the AI client.
2. Add the action tool(s) you want, for example **Google Sheets → Create Spreadsheet Row** or **Webhooks by Zapier → POST**.
3. Generate the connection token and put it in `.env` as `ZAPIER_MCP_TOKEN=...`.
4. Run `npm run mcp:check -- zapier` to list tool names.
5. Set `ZAPIER_TOOL_NAME=...` in `.env`. Args are mapped from the tool schema automatically (email, mark, owner, filing date, basis, class, status, TSDR link, …). For an exact shape, set `ZAPIER_TOOL_ARGS`, e.g. `{"email":"{{email}}","name":"{{mark}}","note":"{{summary}}"}`.
6. Restart the app.

`.mcp.json` also lists both servers for MCP-capable editors and agents.

## API

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/me` | Session user and scrape state |
| GET | `/api/scrape/status` | Live scrape progress |
| POST | `/api/refresh` | Premium: start a scrape now |
| POST | `/api/sync/airtable` | Premium: push new leads (or one `serial`) |
| POST | `/api/sync/zapier` | Premium: send new leads (or one `serial`) |
| POST | `/api/upgrade`, `/api/downgrade` | Switch plan (test mode) |

## Data

`data/` is not committed: `users.json`, `leads.json`, `meta.json`, `scrape-result.json`. `demo/seed-leads.json` is a snapshot the demo falls back to when `data/leads.json` is empty.

## Going to production

- Set `COOKIE_SECURE=1` and serve over HTTPS.
- Sessions are in memory (single process). For several server instances, move sessions to a shared store.
- Connect a real payment provider if you want paid upgrades; the plan fields and paywall checks are already in place.
