#!/usr/bin/env python3
"""Business-registration lead scraper for Leadscout.

Reads free, no-login open-data portals (Socrata SODA APIs) of state and city
business registries and keeps the newest registrations / licenses / permits.
No API key and no login are needed. If a portal ever asks for a login
(HTTP 401/403), that source is skipped with a clear message and the run
continues with the other sources.

    python scraper/scrape_registry.py --days 7 --out data/scrape-result-registry.json

Output: JSON file with {"meta", "leads"} plus PROGRESS / LOG / DONE lines on
stdout for the web app.
"""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

try:  # Windows Python has no time zone database unless "tzdata" is installed.
    from zoneinfo import ZoneInfo
except Exception:  # noqa: BLE001
    ZoneInfo = None

USER_AGENT = "Leadscout/1.0 (public open-data client)"
EMAIL_RE = re.compile(r"^[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}$")
DATE_RE = re.compile(r"^(\d{4}-\d{2}-\d{2})")
PAGE_SIZE = 1000
MAX_PER_SOURCE = 60000

INDUSTRIES = [
    "Technology & Software",
    "Electronics & Equipment",
    "Apparel & Fashion",
    "Health & Beauty",
    "Food & Beverage",
    "Retail & E-commerce",
    "Home & Garden",
    "Construction & Real Estate",
    "Professional Services",
    "Finance & Insurance",
    "Education & Media",
    "Manufacturing & Industrial",
    "Transport & Logistics",
    "Sports & Entertainment",
    "Other",
]

NAICS_INDUSTRY = {
    "11": "Food & Beverage",
    "23": "Construction & Real Estate",
    "31": "Manufacturing & Industrial",
    "32": "Manufacturing & Industrial",
    "33": "Manufacturing & Industrial",
    "42": "Retail & E-commerce",
    "44": "Retail & E-commerce",
    "45": "Retail & E-commerce",
    "48": "Transport & Logistics",
    "49": "Transport & Logistics",
    "51": "Education & Media",
    "52": "Finance & Insurance",
    "53": "Construction & Real Estate",
    "54": "Professional Services",
    "55": "Professional Services",
    "56": "Professional Services",
    "61": "Education & Media",
    "62": "Health & Beauty",
    "71": "Sports & Entertainment",
    "72": "Food & Beverage",
    "81": "Professional Services",
}

KEYWORDS = [
    (r"\b(software|saas|technolog|tech\b|apps?\b|digital|cyber|cloud|web|computer|electronics?|data|it solutions?|analytics|robotics)\b", "Technology & Software"),
    (r"\b(cloth|apparel|fashion|boutique|wear|tailor|shoes?|jewel|accessor|textile|fabric)\b", "Apparel & Fashion"),
    (r"\b(restaurant|cafe|café|coffee|pizza|baker|bakery|foods?|grill|kitchen|catering|bar\b|brew|tavern|deli|juice|ice cream|donut|taco|burger|diner|lounge|pub\b|winery|brewery|distiller|candy|chocolate|bistro|cantina|food truck|grocer)\b", "Food & Beverage"),
    (r"\b(salon|spas?\b|barber|nails?|beauty|cosmetic|skincare|massage|wellness|clinic|medical|dental|dentist|health|pharmacy|therapy|therapist|care\b|caregiver|nursing)\b", "Health & Beauty"),
    (r"\b(construction|builder|builders|contracting|contractor|remodel|roofing|plumbing|electric(al|ian)?\b|hvac|landscap|paint(ing)?\b|flooring|concrete|masonry|excavat|handyman|realty|real estate|properties|property|homes?\b|development)\b", "Construction & Real Estate"),
    (r"\b(truck|trucking|transport|logistics|freight|shipping|delivery|courier|taxi|limo|travel|tours?\b|airline|automotive|auto repair|car wash|towing|moving)\b", "Transport & Logistics"),
    (r"\b(insurance|financial|finance|capital|invest|holdings?\b|bank|credit|mortgage|accounting|bookkeeping|payroll)\b", "Finance & Insurance"),
    (r"\b(school|academy|tutor|education|training|learning|media|studio|production|film|music|publish|photograph|creative|entertainment|marketing|advertis)\b", "Education & Media"),
    (r"\b(sport|athletic|fitness|gym|yoga|recreation|games?\b|toys?\b|golf|dance)\b", "Sports & Entertainment"),
    (r"\b(manufactur|industr|machine|metal|steel|plastic|chemical|packaging|print|mills?\b|foundry|works\b|fabricat)\b", "Manufacturing & Industrial"),
    (r"\b(garden|nursery|lawn|pest|cleaning|janitorial|home improvement|interior|decor|furniture|kitchen & bath|appliances?)\b", "Home & Garden"),
    (r"\b(retail|shop|store|outlet|trading|sales|merchandise|ecommerce|e-commerce|goods|wholesale|market)\b", "Retail & E-commerce"),
    (r"\b(law|legal|attorney|lawyer|consult|marketing|advertis|agency|staffing|recruit|management|services|solutions|security|consulting)\b", "Professional Services"),
]
KEYWORD_RES = [(re.compile(pattern), industry) for pattern, industry in KEYWORDS]

# Public open-data sources. All are free and need no login.
# date: field with the registration / license / permit date
# fields: list = first non-empty value wins
SOURCES = [
    {
        "id": "co",
        "code": "CO",
        "label": "Colorado business registry",
        "domain": "data.colorado.gov",
        "dataset": "4ykn-tg5h",
        "date": "entityformdate",
        "name": ["entityname"],
        "entity": "entitytype",
        "address": ["principaladdress1", "principaladdress2"],
        "city": "principalcity",
        "state": "principalstate",
        "zip": "principalzipcode",
        "status": "entitystatus",
        "record_id": ["entityid"],
    },
    {
        "id": "ny",
        "code": "NY",
        "label": "New York business filings",
        "domain": "data.ny.gov",
        "dataset": "k4vb-judh",
        "date": "filing_date",
        "where": "filing_type in('ARTICLES OF ORGANIZATION','CERTIFICATE OF INCORPORATION','APPLICATION OF AUTHORITY')",
        "name": ["corp_name"],
        "entity": "entity_type",
        "basis": "filing_type",
        "address": ["sop_addr1", "sop_addr2"],
        "city": "sop_city",
        "state": "sop_state",
        "zip": "sop_zip5",
        "record_id": ["dos_id", "film_num"],
    },
    {
        "id": "or",
        "code": "OR",
        "label": "Oregon business registry",
        "domain": "data.oregon.gov",
        "dataset": "tckn-sxa6",
        "date": "registry_date",
        "name": ["business_name"],
        "entity": "entity_type",
        "address": ["address", "address_continued"],
        "city": "city",
        "state": "state",
        "zip": "zip",
        "record_id": ["registry_number"],
    },
    {
        "id": "ct",
        "code": "CT",
        "label": "Connecticut business registry",
        "domain": "data.ct.gov",
        "dataset": "n7gp-d28j",
        "date": "date_registration",
        "where": "business_email_address is not null",
        "name": ["name"],
        "entity": "business_type",
        "email": "business_email_address",
        "address": ["billingstreet"],
        "city": "billingcity",
        "state": "billingstate",
        "zip": "billingpostalcode",
        "status": "status",
        "record_id": ["accountnumber", "id"],
    },
    {
        "id": "pa",
        "code": "PA",
        "label": "Pennsylvania business registry",
        "domain": "data.pa.gov",
        "dataset": "xvd7-5r2c",
        "date": "creationdate",
        "days": 45,  # this portal publishes a few weeks later than the others
        "name": ["business_name", "business_name_source_"],
        "entity": "typeofbusinessregistration",
        "address": ["address_line1", "address_line2"],
        "city": "city",
        "state": "state",
        "zip": "zip",
        "record_id": ["filing_number"],
    },
    {
        "id": "tx",
        "code": "TX",
        "label": "Texas sales tax permits",
        "domain": "data.texas.gov",
        "dataset": "3kx8-uryv",
        "date": "permit_date",
        "name": ["loc_name", "tp_name"],
        "entity": "org_type",
        "naics": "naics",
        "address": ["address_text"],
        "city": "loc_city",
        "state": "loc_state",
        "zip": "loc_zip",
        "record_id": ["tp_number", "loc_number"],
    },
    {
        "id": "tabc",
        "code": "TX",
        "label": "Texas license applications",
        "domain": "data.texas.gov",
        "dataset": "mxm5-tdpj",
        "date": "submission_date",
        "name": ["trade_name", "owner"],
        "owner": "owner",
        "phone": "phone",
        "basis": "license_type",
        "address": ["address", "address_2"],
        "city": "city",
        "state": "state",
        "zip": "zip",
        "status": "applicationstatus",
        "record_id": ["application_id"],
    },
    {
        "id": "chi",
        "code": "IL",
        "label": "Chicago business licenses",
        "domain": "data.cityofchicago.org",
        "dataset": "r5kz-chrr",
        "date": "license_start_date",
        "name": ["doing_business_as_name", "legal_name"],
        "owner": "legal_name",
        "basis": "license_description",
        "details": "license_description",
        "address": ["address"],
        "city": "city",
        "state": "state",
        "zip": "zip_code",
        "status": "license_status",
        "record_id": ["license_id", "id"],
    },
]


def emit(kind: str, payload=None) -> None:
    if payload is None:
        print(kind, flush=True)
    else:
        print(f"{kind} {json.dumps(payload, ensure_ascii=False)}", flush=True)


def log(message: str) -> None:
    print(message, file=sys.stderr, flush=True)


def now_iso() -> str:
    return dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")


def write_out(path: str, payload: dict) -> None:
    directory = os.path.dirname(os.path.abspath(path))
    os.makedirs(directory, exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(payload, fh, indent=2, ensure_ascii=False)
    os.replace(tmp, path)


class LoginRequired(RuntimeError):
    """The portal asks for a login (HTTP 401/403)."""


class SourceError(RuntimeError):
    pass


def http_json(url: str, tries: int = 4):
    last = ""
    for attempt in range(1, tries + 1):
        req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=45) as res:
                return json.loads(res.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            if exc.code in (401, 403):
                raise LoginRequired(f"HTTP {exc.code}") from exc
            if exc.code == 404:
                raise SourceError("dataset not found (HTTP 404)") from exc
            last = f"HTTP {exc.code}"
            if exc.code == 429 or exc.code >= 500:
                if attempt == tries:
                    break
                time.sleep(min(5 * attempt, 20))
                continue
            break
        except Exception as exc:  # noqa: BLE001 - network error
            last = str(exc)
            if attempt == tries:
                break
            time.sleep(4)
    raise SourceError(last or "request failed")


def sodaurl(source: dict, params: dict) -> str:
    query = urllib.parse.urlencode(params)
    return f"https://{source['domain']}/resource/{source['dataset']}.json?{query}"


def pick(row: dict, key) -> str:
    if not key:
        return ""
    keys = key if isinstance(key, list) else [key]
    for item in keys:
        value = row.get(item)
        if isinstance(value, str):
            value = value.strip()
        if value not in (None, ""):
            return str(value).strip()
    return ""


def clean_text(value: str, limit: int = 240) -> str:
    text = re.sub(r"\s+", " ", str(value or "")).strip()
    return text[:limit]


def clean_email(value: str) -> str:
    email = str(value or "").strip().lower()
    return email if EMAIL_RE.match(email) else ""


def clean_phone(value: str) -> str:
    raw = str(value or "").strip()
    digits = re.sub(r"\D", "", raw)
    if len(digits) < 10 or len(digits) > 15:
        return ""
    if len(set(digits)) <= 1:  # 0000000000 / 9999999999 placeholders
        return ""
    return raw


def classify_industry(naics: str, text: str) -> str:
    digits = re.sub(r"\D", "", str(naics or ""))
    if len(digits) >= 2 and digits[:2] in NAICS_INDUSTRY:
        return NAICS_INDUSTRY[digits[:2]]
    lowered = (text or "").lower()
    for pattern, industry in KEYWORD_RES:
        if pattern.search(lowered):
            return industry
    return "Other"


def build_lead(source: dict, row: dict) -> dict | None:
    name = clean_text(pick(row, source.get("name")))
    if not name:
        return None
    date_raw = pick(row, source.get("date"))
    match = DATE_RE.match(date_raw)
    if not match:
        return None
    filing_date = match.group(1)
    address = clean_text(" ".join(part for part in [pick(row, source.get("address"))] if part))
    city = clean_text(pick(row, source.get("city")))
    state = clean_text(pick(row, source.get("state"))) or source["code"]
    zip_code = clean_text(pick(row, source.get("zip")))
    email = clean_email(pick(row, source.get("email")))
    phone = clean_phone(pick(row, source.get("phone")))
    entity = clean_text(pick(row, source.get("entity")))
    basis = clean_text(pick(row, source.get("basis")))
    details = clean_text(pick(row, source.get("details")))
    naics = pick(row, source.get("naics"))
    owner = clean_text(pick(row, source.get("owner"))) or name
    status = clean_text(pick(row, source.get("status")))
    record_id = pick(row, source.get("record_id"))

    seed = "|".join([name.lower(), filing_date, address.lower(), city.lower()])
    digest = hashlib.sha1(seed.encode("utf-8")).hexdigest()[:8].upper()
    serial = f"REG-{source['code']}-{digest}"

    industry = classify_industry(naics, " ".join([name, details, basis]))
    return {
        "serial": serial,
        "source": "REGISTRY",
        "recordId": record_id,
        "mark": name,
        "owner": owner,
        "ownerEntity": entity,
        "email": email,
        "emails": [email] if email else [],
        "phone": phone,
        "phones": [phone] if phone else [],
        "website": "",
        "filingDate": filing_date,
        "basis": basis,
        "filedBasis": [],
        "itu": False,
        "classes": [],
        "category": "",
        "categories": [],
        "industry": industry,
        "naics": clean_text(naics, 12),
        "goodsServices": details,
        "status": status,
        "statusDate": filing_date,
        "attorney": "",
        "address": address,
        "location": {"city": city, "state": state, "zip": zip_code, "country": "US"},
        "sourceUrl": f"https://{source['domain']}/d/{source['dataset']}",
        "tsdrUrl": "",
        "scrapedAt": now_iso(),
    }


def load_known(path: str) -> tuple[set, set]:
    serials: set[str] = set()
    emails: set[str] = set()
    if not path or not os.path.exists(path):
        return serials, emails
    try:
        with open(path, encoding="utf-8") as fh:
            data = json.load(fh)
    except Exception:  # noqa: BLE001 - a broken file means "nothing known"
        return serials, emails
    rows = data.get("leads", data) if isinstance(data, dict) else data
    if not isinstance(rows, list):
        return serials, emails
    for row in rows:
        if not isinstance(row, dict):
            continue
        if row.get("serial"):
            serials.add(str(row["serial"]))
        email = clean_email(row.get("email", ""))
        if email:
            emails.add(email)
    return serials, emails


def source_where(source: dict, since: str, until: str) -> str:
    clauses = [f"{source['date']} >= '{since}T00:00:00'", f"{source['date']} < '{until}T00:00:00'"]
    if source.get("where"):
        clauses.append(f"({source['where']})")
    return " AND ".join(clauses)


def main() -> int:
    parser = argparse.ArgumentParser(description="Scrape new business registrations from public open-data portals.")
    parser.add_argument("--days", type=int, default=7, help="Days back from today (default 7)")
    parser.add_argument("--delay", type=float, default=0.2, help="Seconds between requests")
    parser.add_argument("--limit", type=int, default=0, help="Max new leads to collect (0 = all)")
    parser.add_argument("--known", default="", help="leads.json with saved leads to skip")
    parser.add_argument("--out", default="data/scrape-result-registry.json")
    parser.add_argument("--sources", default="", help="Comma list of source ids (default: all)")
    parser.add_argument("--tz", default="America/New_York", help="Time zone for 'today' (default America/New_York)")
    args = parser.parse_args()

    try:
        today = dt.datetime.now(ZoneInfo(args.tz)).date() if ZoneInfo is not None else dt.datetime.now(dt.timezone.utc).date()
    except Exception:  # noqa: BLE001 - missing tz database
        today = dt.datetime.now(dt.timezone.utc).date()
    days = max(1, args.days)
    known_serials, known_emails = load_known(args.known)
    wanted = {part.strip() for part in args.sources.split(",") if part.strip()}
    sources = [source for source in SOURCES if not wanted or source["id"] in wanted]

    counts = {"scanned": 0, "skippedKnown": 0, "duplicateEmail": 0, "noName": 0, "errors": 0}
    leads: list[dict] = []
    seen_serials: set[str] = set()
    seen_emails: set[str] = set()
    per_source: dict[str, dict] = {}
    errors: list[str] = []

    meta = {
        "source": "registry",
        "generatedAt": now_iso(),
        "status": "running",
        "days": days,
        "since": (today - dt.timedelta(days=days - 1)).isoformat(),
        "until": (today + dt.timedelta(days=1)).isoformat(),
        "totalMatches": 0,
        "added": 0,
        "sources": per_source,
        "error": None,
        **counts,
    }
    write_out(args.out, {"meta": meta, "leads": leads})
    emit("LOG", {"message": "Reading new business registrations from public open-data portals…"})

    # First pass: how many records match in each portal (for the progress bar).
    planned: list[tuple[dict, int, str, str]] = []
    for source in sources:
        since_date = today - dt.timedelta(days=max(int(source.get("days", days)), 1) - 1)
        since = since_date.isoformat()
        until = (today + dt.timedelta(days=1)).isoformat()
        where = source_where(source, since, until)
        per_source[source["id"]] = {"label": source["label"], "total": 0, "added": 0, "skipped": 0, "error": None}
        try:
            rows = http_json(sodaurl(source, {"$select": "count(*)", "$where": where}))
            total = int(rows[0]["count"]) if rows and "count" in rows[0] else 0
            per_source[source["id"]]["total"] = total
            planned.append((source, total, since, until))
        except LoginRequired:
            message = f"{source['label']} needs a login; skipped."
            per_source[source["id"]]["error"] = "login required"
            errors.append(message)
            emit("LOG", {"message": message})
        except SourceError as exc:
            per_source[source["id"]]["error"] = str(exc)
            log(f"{source['id']} count failed: {exc}")
        time.sleep(max(args.delay, 0))

    total_all = sum(total for _, total, _, _ in planned)
    meta["totalMatches"] = total_all
    write_out(args.out, {"meta": meta, "leads": leads})
    emit(
        "PROGRESS",
        {
            "phase": "search",
            "scanned": 0,
            "total": total_all,
            "added": 0,
            "skippedKnown": 0,
            "message": f"Found {total_all} new registration record(s). Reading details…",
        },
    )

    exit_code = 0
    for source, total, since, until in planned:
        where = source_where(source, since, until)
        offset = 0
        fetched = 0
        while offset < total and offset < MAX_PER_SOURCE:
            if args.limit and len(leads) >= args.limit:
                break
            params = {
                "$where": where,
                "$order": f"{source['date']} DESC",
                "$limit": str(PAGE_SIZE),
                "$offset": str(offset),
            }
            try:
                rows = http_json(sodaurl(source, params))
            except LoginRequired:
                message = f"{source['label']} needs a login; skipped."
                per_source[source["id"]]["error"] = "login required"
                errors.append(message)
                emit("LOG", {"message": message})
                break
            except SourceError as exc:
                message = f"{source['label']}: {exc}"
                per_source[source["id"]]["error"] = str(exc)
                counts["errors"] += 1
                errors.append(message)
                log(message)
                break
            if not isinstance(rows, list) or not rows:
                break
            for row in rows:
                counts["scanned"] += 1
                if args.limit and len(leads) >= args.limit:
                    break
                lead = build_lead(source, row)
                if lead is None:
                    counts["noName"] += 1
                    per_source[source["id"]]["skipped"] += 1
                    continue
                serial = lead["serial"]
                if serial in known_serials or serial in seen_serials:
                    counts["skippedKnown"] += 1
                    per_source[source["id"]]["skipped"] += 1
                    continue
                email = lead["email"]
                if email and (email in known_emails or email in seen_emails):
                    counts["duplicateEmail"] += 1
                    counts["skippedKnown"] += 1
                    per_source[source["id"]]["skipped"] += 1
                    continue
                known_serials.add(serial)
                seen_serials.add(serial)
                if email:
                    seen_emails.add(email)
                leads.append(lead)
                per_source[source["id"]]["added"] += 1
            offset += len(rows)
            fetched += len(rows)
            meta.update(counts)
            meta["added"] = len(leads)
            meta["generatedAt"] = now_iso()
            write_out(args.out, {"meta": meta, "leads": leads})
            last = leads[-1]["serial"] if leads else ""
            emit(
                "PROGRESS",
                {
                    "phase": "scanning",
                    "serial": last,
                    "scanned": counts["scanned"],
                    "total": total_all,
                    "added": len(leads),
                    "skippedKnown": counts["skippedKnown"],
                    "message": f"Reading registrations: {len(leads)} new lead(s) from {counts['scanned']} record(s)…",
                },
            )
            if len(rows) < PAGE_SIZE or args.limit and len(leads) >= args.limit:
                break
            time.sleep(max(args.delay, 0))
        if args.limit and len(leads) >= args.limit:
            break
        time.sleep(max(args.delay, 0))

    meta["status"] = "error" if errors and not leads and not any(
        per_source[s["id"]]["total"] for s in sources
    ) else "done"
    if errors and meta["status"] == "done":
        meta["warning"] = " | ".join(errors)
    meta["error"] = None if meta["status"] == "done" else " | ".join(errors) or "No source could be read."
    meta.update(counts)
    meta["added"] = len(leads)
    meta["finishedAt"] = now_iso()
    meta["generatedAt"] = now_iso()
    write_out(args.out, {"meta": meta, "leads": leads})

    summary = {
        "source": "registry",
        "status": meta["status"],
        "added": len(leads),
        "totalMatches": total_all,
        "sources": {key: {"added": value["added"], "total": value["total"]} for key, value in per_source.items()},
        **counts,
        "error": meta.get("error"),
    }
    if meta["status"] == "done":
        emit("DONE", summary)
        return 0
    emit("ERROR", {"message": meta.get("error") or "Registry scrape failed", "summary": summary})
    return 1


if __name__ == "__main__":
    sys.exit(main())
