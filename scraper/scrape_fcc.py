#!/usr/bin/env python3
"""FCC ID lead scraper for Leadscout (fccid.io).

Pipeline
  1. Read the "Recent FCC ID Applications" table on https://fccid.io/.
  2. Keep the rows for the target day: today in US Eastern time by default.
     When today has no filings (weekend or holiday), use the latest day with data.
  3. Read each FCC ID page and take the applicant's contact email and phone
     (Responsible Party / Non-Technical Contact) plus device details.
  4. Write leads to JSON and print PROGRESS lines so the web app can show
     live loading state.

All HTTP requests go through Scrapling's HTTP Fetcher.
"""
from __future__ import annotations

import argparse
import datetime as dt
import html as html_lib
import json
import os
import random
import re
import sys
import time

try:  # Windows Python has no time zone database unless "tzdata" is installed.
    from zoneinfo import ZoneInfo
except Exception:  # noqa: BLE001
    ZoneInfo = None

from scrapling.fetchers import Fetcher

BASE_URL = "https://fccid.io/"
USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0 Safari/537.36"
)
HEADERS = {"Accept": "text/html,application/xhtml+xml", "User-Agent": USER_AGENT}
EMAIL_RE = re.compile(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}")
PHONE_RE = re.compile(r"(?:\+?\(?\d[\d\s().\-]{5,}\d)")
TAG_RE = re.compile(r"<[^>]+>")
FLAG_RE = re.compile(r"[\U0001F1E6-\U0001F1FF]")
EMPTY_WORDS = {"", "none", "n/a", "na", "does not apply", "not applicable"}


class RateLimited(RuntimeError):
    """fccid.io asked us to slow down."""


def emit(kind: str, payload=None) -> None:
    if payload is None:
        print(kind, flush=True)
    else:
        print(f"{kind} {json.dumps(payload, ensure_ascii=False)}", flush=True)


def log(message: str) -> None:
    print(message, file=sys.stderr, flush=True)


def now_iso() -> str:
    return dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")


def _nth_sunday(year: int, month: int, n: int) -> dt.date:
    first = dt.date(year, month, 1)
    offset = (6 - first.weekday()) % 7  # weekday: Monday=0 … Sunday=6
    return first + dt.timedelta(days=offset + 7 * (n - 1))


def eastern_now(now_utc: dt.datetime | None = None) -> dt.datetime:
    """US Eastern time without a tz database (DST: 2nd Sunday Mar – 1st Sunday Nov)."""
    now_utc = now_utc or dt.datetime.now(dt.timezone.utc)
    year = now_utc.year
    start = dt.datetime.combine(_nth_sunday(year, 3, 2), dt.time(7, 0), tzinfo=dt.timezone.utc)
    end = dt.datetime.combine(_nth_sunday(year, 11, 1), dt.time(6, 0), tzinfo=dt.timezone.utc)
    offset = -4 if start <= now_utc < end else -5
    return now_utc.astimezone(dt.timezone(dt.timedelta(hours=offset)))


def local_today(tz_name: str) -> dt.date:
    if ZoneInfo is not None:
        try:
            return dt.datetime.now(ZoneInfo(tz_name)).date()
        except Exception:  # noqa: BLE001 - missing tz database entry
            pass
    if tz_name in ("America/New_York", "US/Eastern", "EST5EDT"):
        return eastern_now().date()
    if tz_name in ("UTC", "Etc/UTC", "GMT"):
        return dt.datetime.now(dt.timezone.utc).date()
    raise ValueError(f"Unknown time zone: {tz_name}")


def write_out(path: str, payload: dict) -> None:
    directory = os.path.dirname(os.path.abspath(path))
    os.makedirs(directory, exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(payload, fh, indent=2, ensure_ascii=False)
    os.replace(tmp, path)


def request_with_retry(url: str, *, tries: int = 4):
    """HTTP GET with cool-down on 403/429 and retry on network errors."""
    cooldown = 20
    last_error = ""
    for attempt in range(1, tries + 1):
        try:
            res = Fetcher.get(url, headers=HEADERS)
        except Exception as exc:  # network error
            last_error = str(exc)
            if attempt == tries:
                raise RuntimeError(f"Network error: {last_error}") from exc
            log(f"Network error ({last_error}); retry in 6s")
            time.sleep(6)
            continue

        if res.status in (403, 429):
            if attempt == tries:
                raise RateLimited(
                    f"fccid.io rate limited this run (HTTP {res.status}). "
                    "Wait a few minutes or raise FCC_DELAY."
                )
            log(f"HTTP {res.status} from fccid.io; cooling down {cooldown}s")
            time.sleep(cooldown)
            cooldown = min(cooldown * 2, 120)
            continue

        if res.status >= 500:
            last_error = f"HTTP {res.status}"
            if attempt == tries:
                raise RuntimeError(f"fccid.io server error ({last_error})")
            log(f"{last_error} from fccid.io; retry in 6s")
            time.sleep(6)
            continue

        return res

    raise RuntimeError(f"Request failed: {last_error}")


def clean(value: str) -> str:
    text = TAG_RE.sub(" ", value or "")
    text = html_lib.unescape(text)
    text = FLAG_RE.sub("", text)
    text = text.replace("\xa0", " ")
    return re.sub(r"\s+", " ", text).strip()


def text_of(fragment: str) -> str:
    return clean(fragment)


def parse_listing(page: str) -> list[dict]:
    """Rows of the 'Recent FCC ID Applications' table: fccId, product, company, date."""
    table = re.search(r'<table[^>]*id="New-FCCID".*?</table>', page, re.S)
    if not table:
        return []
    rows: list[dict] = []
    current_date = ""
    for match in re.finditer(r"<tr([^>]*)>(.*?)</tr>", table.group(0), re.S):
        attrs, inner = match.group(1), match.group(2)
        id_match = re.search(r'id="([^"]+)"', attrs)
        if not id_match:
            value = text_of(inner)
            if re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
                current_date = value
            continue
        fcc_id = html_lib.unescape(id_match.group(1)).strip()
        body = re.sub(r"<b>.*?</b>", "", inner, count=1, flags=re.S)
        body = re.sub(r"^\s*:?\s*", "", body)
        parts = re.split(r"<br\s*/?>", body, maxsplit=1, flags=re.I)
        product = text_of(parts[0]).strip(" :;,-\u2013") if parts else ""
        company = text_of(parts[1]) if len(parts) > 1 else ""
        if fcc_id:
            rows.append({"fccId": fcc_id, "product": product, "company": company, "date": current_date})
    return rows


def pairs_from(page: str) -> list[tuple[str, str]]:
    pairs = []
    for th, td in re.findall(r"<th[^>]*>(.*?)</th>\s*<td[^>]*>(.*?)</td>", page, re.S):
        key = clean(th)
        value = clean(td)
        if key and value:
            pairs.append((key, value))
    return pairs


def pick(pairs: list[tuple[str, str]], *keys: str, tester=None) -> str:
    for key, value in pairs:
        if key in keys and value and (tester is None or tester(value)):
            return value
    return ""


def norm_phone(raw: str) -> str:
    raw = raw.strip().strip(",;")
    digits = re.sub(r"\D", "", raw)
    if len(digits) < 7 or len(digits) > 15:
        return ""
    return raw


def parse_contact(raw: str) -> dict | None:
    text = (raw or "").strip()
    if not text or text.lower() in EMPTY_WORDS:
        return None
    emails = EMAIL_RE.findall(text)
    # Remove emails first: numeric QQ emails (e.g. 80280862@qq.com) are not phones.
    stripped = EMAIL_RE.sub(" ", text)
    phones = []
    for candidate in PHONE_RE.findall(stripped):
        phone = norm_phone(candidate)
        if phone and phone not in phones:
            phones.append(phone)
    for phone in phones:
        stripped = stripped.replace(phone, " ")
    parts = [re.sub(r"\s+", " ", part).strip(" ,;") for part in stripped.split(",")]
    parts = [part for part in parts if part]
    name = parts[0] if parts else ""
    org = ", ".join(parts[1:]) if len(parts) > 1 else ""
    return {
        "name": name,
        "org": org,
        "email": emails[0] if emails else "",
        "phone": phones[0] if phones else "",
    }


def domain_of(email: str) -> str:
    return email.rsplit("@", 1)[-1].lower() if "@" in email else ""


def parse_detail(page: str, row: dict, today_label: str):
    """Return (lead, reason). lead is None when the record is skipped."""
    pairs = pairs_from(page)
    applicant = pick(pairs, "Applicant Business") or row.get("company", "")

    responsible = parse_contact(pick(pairs, "Responsible Party"))
    technical = parse_contact(pick(pairs, "Non-Technical Contact"))
    test_firm = parse_contact(pick(pairs, "Test Firm"))
    tcb_email = (EMAIL_RE.findall(pick(pairs, "TCB Email")) or [""])[0]

    related_raw = pick(pairs, "Related Domains")
    related_domains = []
    for item in re.split(r"[\s,]+", related_raw):
        item = item.strip().strip(".").lower()
        if item and "." in item and item not in related_domains:
            related_domains.append(item)

    # Responsible Party first (usually the applicant's own contact), then the
    # Non-Technical Contact on the filing.
    ordered = [c for c in (responsible, technical) if c and c.get("email")]
    emails: list[str] = []
    for contact in ordered:
        if contact["email"] and contact["email"].lower() not in [e.lower() for e in emails]:
            emails.append(contact["email"])
    if not emails:
        return None, "no_email"

    phones: list[str] = []
    for contact in (responsible, technical):
        if contact and contact.get("phone"):
            phone = contact["phone"]
            if phone not in phones:
                phones.append(phone)

    contacts: list[dict] = []

    def add_contact(role: str, parsed: dict | None, email: str = ""):
        if not parsed and not email:
            return
        entry = {"role": role, "name": "", "org": "", "email": "", "phone": ""}
        if parsed:
            entry.update({k: parsed.get(k, "") for k in ("name", "org", "email", "phone")})
        if email and not entry["email"]:
            entry["email"] = email
        if any(entry[k] for k in ("name", "org", "email", "phone")):
            contacts.append(entry)

    add_contact("Responsible Party", responsible)
    add_contact("Non-Technical Contact", technical)
    add_contact("Test firm", test_firm)
    add_contact("Telecom Certification Body", None, tcb_email)

    fcc_id = row["fccId"]
    filing_date = pick(pairs, "Final Action Date", tester=lambda v: bool(re.match(r"^\d{4}-\d{2}-\d{2}", v)))
    filing_date = filing_date[:10] if filing_date else (row.get("date") or today_label)
    equipment_class = pick(pairs, "Equipment Class", tester=lambda v: " - " in v) or pick(pairs, "Equipment Class")
    description = pick(pairs, "Device Description") or row.get("product", "")
    model = pick(pairs, "Model")
    purpose = pick(pairs, "Application Purpose")
    frequency = pick(pairs, "Frequency Range")
    mark = description or model or fcc_id

    lead = {
        "serial": fcc_id,
        "source": "FCC",
        "mark": mark,
        "product": row.get("product") or description,
        "owner": applicant,
        "ownerEntity": "",
        "email": emails[0],
        "emails": emails,
        "phone": phones[0] if phones else "",
        "phones": phones,
        "filingDate": filing_date,
        "basis": "",
        "filedBasis": [],
        "itu": False,
        "classes": [],
        "category": "Electronics",
        "categories": ["Electronics"],
        "equipmentClass": equipment_class,
        "frequency": frequency,
        "model": model,
        "applicationPurpose": purpose,
        "relatedDomains": related_domains,
        "website": f"https://{related_domains[0]}" if related_domains else "",
        "contacts": contacts,
        "goodsServices": "",
        "status": purpose or "FCC ID application",
        "statusDate": filing_date,
        "attorney": "",
        "location": {},
        "fccId": fcc_id,
        "sourceUrl": f"{BASE_URL}{fcc_id}",
        "tsdrUrl": "",
        "scrapedAt": now_iso(),
    }
    return lead, "ok"


def fetch_lead(row: dict, today_label: str):
    url = f"{BASE_URL}{row['fccId']}"
    try:
        res = request_with_retry(url)
    except RateLimited:
        raise
    except RuntimeError as exc:
        return None, f"error:{exc}"
    if res.status == 404:
        return None, "not_found"
    if res.status != 200:
        return None, f"http_{res.status}"
    return parse_detail(str(res.body or ""), row, today_label)


def load_known(path: str) -> set[str]:
    if not path or not os.path.exists(path):
        return set()
    try:
        with open(path, encoding="utf-8") as fh:
            data = json.load(fh)
    except Exception:  # noqa: BLE001 - a broken file means "nothing known"
        return set()
    rows = data.get("leads", data) if isinstance(data, dict) else data
    if not isinstance(rows, list):
        return set()
    return {str(row.get("serial")) for row in rows if isinstance(row, dict) and row.get("serial")}


def main() -> int:
    parser = argparse.ArgumentParser(description="Scrape recent FCC ID application leads from fccid.io.")
    parser.add_argument("--days", type=int, default=1, help="Days back from today (default 1 = today)")
    parser.add_argument("--start", default="", help="Window start YYYY-MM-DD (overrides --days)")
    parser.add_argument("--end", default="", help="Window end YYYY-MM-DD (default today in US Eastern time)")
    parser.add_argument("--tz", default="America/New_York", help="Time zone for 'today' (default America/New_York)")
    parser.add_argument("--limit", type=int, default=0, help="Max new leads to fetch (0 = all)")
    parser.add_argument("--delay", type=float, default=2.0, help="Seconds between fccid.io page requests")
    parser.add_argument("--known", default="", help="JSON file with existing leads to skip")
    parser.add_argument("--out", default="data/scrape-result-fcc.json")
    args = parser.parse_args()

    try:
        today = local_today(args.tz)
    except ValueError as exc:
        emit("ERROR", {"message": str(exc)})
        return 2
    try:
        end = dt.date.fromisoformat(args.end) if args.end else today
        start = (
            dt.date.fromisoformat(args.start)
            if args.start
            else end - dt.timedelta(days=max(args.days, 1) - 1)
        )
    except ValueError as exc:
        emit("ERROR", {"message": f"Invalid date: {exc}"})
        return 2

    known = load_known(args.known)
    counts = {"scanned": 0, "skippedKnown": 0, "noEmail": 0, "skipped": 0}
    leads: list[dict] = []
    meta = {
        "source": "fcc",
        "generatedAt": now_iso(),
        "status": "running",
        "timeZone": args.tz,
        "today": today.isoformat(),
        "searchStart": start.isoformat(),
        "searchEnd": end.isoformat(),
        "days": (end - start).days + 1,
        "targetDate": end.isoformat(),
        "fallbackToLatest": False,
        "totalMatches": 0,
        "added": 0,
        **counts,
    }
    write_out(args.out, {"meta": meta, "leads": leads})
    emit("LOG", {"message": "Reading recent FCC ID filings from fccid.io…"})

    try:
        home = request_with_retry(BASE_URL)
    except RateLimited as exc:
        meta.update(status="error", error=str(exc), finishedAt=now_iso())
        write_out(args.out, {"meta": meta, "leads": leads})
        emit("ERROR", {"message": str(exc)})
        return 2
    except RuntimeError as exc:
        meta.update(status="error", error=str(exc), finishedAt=now_iso())
        write_out(args.out, {"meta": meta, "leads": leads})
        emit("ERROR", {"message": str(exc)})
        return 1
    if home.status != 200:
        message = f"fccid.io returned HTTP {home.status}."
        meta.update(status="error", error=message, finishedAt=now_iso())
        write_out(args.out, {"meta": meta, "leads": leads})
        emit("ERROR", {"message": message})
        return 1

    rows = parse_listing(str(home.body or ""))

    def in_window(row: dict) -> bool:
        try:
            day = dt.date.fromisoformat(row["date"])
        except Exception:  # noqa: BLE001 - row without a date
            return False
        return start <= day <= end

    targets = [row for row in rows if in_window(row)]
    if not targets and rows:
        dates = sorted({row["date"] for row in rows if row["date"]}, reverse=True)
        if dates:
            latest = dates[0]
            targets = [row for row in rows if row["date"] == latest]
            meta["fallbackToLatest"] = True
            meta["targetDate"] = latest
            emit(
                "LOG",
                {
                    "message": f"No FCC ID filings dated {end.isoformat()} (US time). Using the latest day with data: {latest}.",
                },
            )

    total = len(targets)
    meta["totalMatches"] = total
    write_out(args.out, {"meta": meta, "leads": leads})
    emit(
        "PROGRESS",
        {
            "source": "FCC",
            "phase": "search",
            "scanned": 0,
            "total": total,
            "added": 0,
            "message": f"Found {total} FCC ID application(s) for {meta['targetDate']}. Reading contacts…",
        },
    )

    exit_code = 0
    consecutive_errors = 0
    for row in targets:
        fcc_id = row["fccId"]
        if fcc_id in known:
            counts["skippedKnown"] += 1
            continue
        if args.limit and len(leads) >= args.limit:
            break
        counts["scanned"] += 1
        time.sleep(max(args.delay, 0) + random.uniform(0, 0.4))

        try:
            lead, reason = fetch_lead(row, meta["targetDate"])
        except RateLimited as exc:
            meta.update(status="error", error=str(exc))
            emit("ERROR", {"message": str(exc)})
            exit_code = 2
            break

        if lead is None:
            if reason == "no_email":
                counts["noEmail"] += 1
            else:
                counts["skipped"] += 1
                log(f"Skipped {fcc_id}: {reason}")
                if reason.startswith("error:") or reason.startswith("http_"):
                    consecutive_errors += 1
                else:
                    consecutive_errors = 0
            if consecutive_errors >= 3:
                message = f"Stopped after repeated request errors (last: {reason})."
                meta.update(status="error", error=message)
                emit("ERROR", {"message": message})
                exit_code = 1
                break
            meta.update(counts)
            write_out(args.out, {"meta": meta, "leads": leads})
            continue

        consecutive_errors = 0
        leads.append(lead)
        known.add(fcc_id)
        meta.update(counts)
        meta["added"] = len(leads)
        meta["generatedAt"] = now_iso()
        write_out(args.out, {"meta": meta, "leads": leads})
        emit(
            "PROGRESS",
            {
                "source": "FCC",
                "phase": "detail",
                "serial": fcc_id,
                "scanned": counts["scanned"],
                "total": total,
                "added": len(leads),
                "skippedKnown": counts["skippedKnown"],
                "noEmail": counts["noEmail"],
                "message": f"Reading FCC ID contacts: {len(leads)} lead(s) with email from {total} filing(s)…",
            },
        )

    if exit_code == 0:
        meta["status"] = "done"
    meta["finishedAt"] = now_iso()
    meta.update(counts)
    meta["added"] = len(leads)
    write_out(args.out, {"meta": meta, "leads": leads})

    summary = {
        "source": "fcc",
        "status": meta["status"],
        "added": len(leads),
        "totalMatches": total,
        "targetDate": meta["targetDate"],
        "fallbackToLatest": meta["fallbackToLatest"],
        **counts,
        "error": meta.get("error"),
    }
    if exit_code == 0:
        emit("DONE", summary)
    else:
        emit("ERROR", {"message": meta.get("error") or "Scrape failed", "summary": summary})
    return exit_code


if __name__ == "__main__":
    sys.exit(main())
