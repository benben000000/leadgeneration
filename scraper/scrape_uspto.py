#!/usr/bin/env python3
"""USPTO trademark lead scraper for Leadscout.

Pipeline
  1. Search the USPTO Trademark Search backend with field tags (the same
     backend behind "Field tag and search builder" on tmsearch.uspto.gov):
         FD:[start TO end] AND (CB:1B OR OB:1B) AND LD:true
     All classes (all companies) are included by default. Pass --class 025
     to narrow the search to specific international classes.
  2. For each new serial number, read the TSDR record and keep the lead only
     when the filed basis is Intent To Use, 1(b), and an email exists.
  3. Write leads to JSON and print PROGRESS lines so the web app can show
     live loading state.

All HTTP requests go through Scrapling's HTTP Fetcher (browser TLS
fingerprint, fast, no browser needed).
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import random
import re
import sys
import time

from scrapling.fetchers import Fetcher

CONFIG_URL = "https://tmsearch.uspto.gov/configuration.json"
FALLBACK_SEARCH_BASE = "https://tmsearch.uspto.gov/prod-stage-v1-0-0/"
FALLBACK_DETAILS_URL = "https://tmsearch.uspto.gov/tsdr-api-v1-0-0/tsdr-api?serialNumber=%s"
TSDR_STATUS_URL = "https://tsdr.uspto.gov/statusview/sn%s"
USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0 Safari/537.36"
)
HEADERS = {"Accept": "application/json, text/plain, */*", "User-Agent": USER_AGENT}
EMAIL_RE = re.compile(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}")
SOURCE_FIELDS = [
    "id",
    "wordmark",
    "filedDate",
    "ownerName",
    "internationalClass",
    "currentBasis",
    "originalBasis",
    "statusDescription",
    "statusCode",
    "alive",
    "attorney",
]
CATEGORY_BY_CLASS = {
    "001": "Chemicals",
    "002": "Paints & Coatings",
    "003": "Cosmetics & Cleaning",
    "004": "Lubricants & Fuels",
    "005": "Pharmaceuticals",
    "006": "Metal Products",
    "007": "Machinery",
    "008": "Hand Tools",
    "009": "Electronics & Software",
    "010": "Medical Devices",
    "011": "Lighting & Appliances",
    "012": "Vehicles",
    "013": "Firearms",
    "014": "Jewelry",
    "015": "Musical Instruments",
    "016": "Paper & Printing",
    "017": "Rubber & Plastics",
    "018": "Bags & Leather",
    "019": "Building Materials",
    "020": "Furniture",
    "021": "Household Utensils",
    "022": "Ropes & Textiles",
    "023": "Yarns & Threads",
    "024": "Fabrics",
    "025": "Clothing",
    "026": "Lace & Buttons",
    "027": "Floor Coverings",
    "028": "Toys & Sports",
    "029": "Meat & Processed Foods",
    "030": "Staple Foods",
    "031": "Agricultural Products",
    "032": "Beer & Non-Alcoholic Drinks",
    "033": "Wines & Spirits",
    "034": "Tobacco",
    "035": "Advertising & Business",
    "036": "Insurance & Finance",
    "037": "Construction & Repair",
    "038": "Telecommunications",
    "039": "Transportation & Travel",
    "040": "Material Treatment",
    "041": "Education & Entertainment",
    "042": "Computer & Software Services",
    "043": "Food Services & Hotels",
    "044": "Medical & Beauty Services",
    "045": "Legal & Security Services",
}


class RateLimited(RuntimeError):
    """USPTO asked us to slow down or stop."""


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


def request_with_retry(method: str, url: str, *, tries: int = 4, **kwargs):
    """HTTP request with cool-down on 403/429 and retry on network errors."""
    cooldown = 25
    last_error = ""
    for attempt in range(1, tries + 1):
        try:
            if method == "POST":
                res = Fetcher.post(url, headers=HEADERS, **kwargs)
            else:
                res = Fetcher.get(url, headers=HEADERS, **kwargs)
        except Exception as exc:  # network error
            last_error = str(exc)
            if attempt == tries:
                raise RuntimeError(f"Network error: {last_error}") from exc
            log(f"Network error ({last_error}); retry in 8s")
            time.sleep(8)
            continue

        if res.status in (403, 429):
            if attempt == tries:
                raise RateLimited(
                    f"USPTO rate limited this run (HTTP {res.status}). "
                    "Wait a few minutes or raise SCRAPE_DELAY."
                )
            log(f"HTTP {res.status} from USPTO; cooling down {cooldown}s")
            time.sleep(cooldown)
            cooldown = min(cooldown * 2, 150)
            continue

        if res.status >= 500:
            last_error = f"HTTP {res.status}"
            if attempt == tries:
                raise RuntimeError(f"USPTO server error ({last_error})")
            log(f"{last_error} from USPTO; retry in 8s")
            time.sleep(8)
            continue

        return res

    raise RuntimeError(f"Request failed: {last_error}")


def discover_endpoints() -> tuple[str, str]:
    """Read the current service URLs from USPTO configuration (with fallback)."""
    try:
        res = request_with_retry("GET", CONFIG_URL, tries=2)
        if res.status == 200:
            cfg = json.loads(res.body)
            base = str(cfg.get("serviceUrlSearchElastic") or FALLBACK_SEARCH_BASE)
            if not base.endswith("/"):
                base += "/"
            details = str(cfg.get("detailsUrl") or FALLBACK_DETAILS_URL)
            if "%s" not in details and "{serialNumber}" not in details:
                details = FALLBACK_DETAILS_URL
            return base, details
    except Exception as exc:  # noqa: BLE001 - fall back to known URLs
        log(f"Could not read USPTO configuration ({exc}); using fallback URLs")
    return FALLBACK_SEARCH_BASE, FALLBACK_DETAILS_URL


def build_query(classes: list[str], start: str, end: str) -> str:
    date_clause = f"FD:[{start} TO {end}]"
    if classes:
        class_clause = " OR ".join(f"IC:{c.zfill(3)}" for c in classes)
        return f"({class_clause}) AND {date_clause} AND (CB:1B OR OB:1B) AND LD:true"
    return f"{date_clause} AND (CB:1B OR OB:1B) AND LD:true"


def search_page(search_url: str, query: str, offset: int, size: int):
    body = {
        "query": {"query_string": {"query": query}},
        "size": size,
        "from": offset,
        "track_total_hits": True,
        "_source": SOURCE_FIELDS,
        "sort": [{"id": "desc"}],
    }
    res = request_with_retry("POST", search_url, json=body)
    if res.status != 200:
        raise RuntimeError(f"USPTO search returned HTTP {res.status}")
    data = json.loads(res.body)
    hits_block = data.get("hits") or {}
    return hits_block.get("hits") or [], int(hits_block.get("totalValue") or 0)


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


def as_text(value) -> str:
    if value is None:
        return ""
    if isinstance(value, (list, tuple)):
        return ", ".join(as_text(v) for v in value if v is not None)
    if isinstance(value, dict):
        return ", ".join(as_text(v) for v in value.values() if v is not None)
    return str(value).strip()


def location_from(ip_info: dict | None) -> dict:
    address = (ip_info or {}).get("contactAddress") or {}
    mails = address.get("mailingAddresses") or []
    first = mails[0] if mails else {}
    return {
        "city": as_text(first.get("cityName")),
        "state": as_text(first.get("geographicRegionName")),
        "country": as_text(first.get("countryName")),
    }


def parse_detail(data: dict, serial: str, target_classes: list[str], category_override: str):
    """Return (lead, reason). lead is None when the record is skipped."""
    meta = data.get("metadata") or {}

    filed = ((meta.get("tmFilingBasis") or {}).get("filed")) or []
    if not isinstance(filed, list):
        filed = [filed]
    basis_list = [as_text(b) for b in filed if as_text(b)]
    is_itu = any(re.sub(r"\s+", "", b).lower() in ("1(b)", "1b") for b in basis_list)
    if not is_itu:
        return None, "not_itu"

    correspondent = ((meta.get("correspondent") or {}).get("ipInfo") or {})
    contact = correspondent.get("contactAddress") or {}
    raw_email = as_text(contact.get("electronicAddresses"))
    emails = list(dict.fromkeys(EMAIL_RE.findall(raw_email)))
    if not emails:
        return None, "no_email"

    owners = meta.get("owners") or []
    first_ip = (owners[0] or {}).get("ipInfo") or {} if owners else {}

    class_numbers: list[str] = []
    goods_parts: list[str] = []
    for row in meta.get("classes") or []:
        number = re.sub(r"\D", "", as_text(row.get("classNumber")))
        if number:
            class_numbers.append(number.zfill(3))
        goods = as_text(row.get("goodsAndServices"))
        if goods:
            goods_parts.append(goods)

    if target_classes and class_numbers and not any(c in target_classes for c in class_numbers):
        return None, "class"

    present_targets = [c for c in class_numbers if c in target_classes] or class_numbers
    categories: list[str] = []
    for number in present_targets:
        label = category_override or CATEGORY_BY_CLASS.get(number, f"IC {number}")
        if label not in categories:
            categories.append(label)

    mark = as_text(meta.get("wordmark"))
    filing_date = as_text(meta.get("filingDate"))[:10]
    tsdr_url = TSDR_STATUS_URL % serial

    lead = {
        "serial": str(meta.get("serialNumber") or serial),
        "source": "USPTO",
        "mark": mark,
        "owner": as_text(first_ip.get("name")),
        "ownerEntity": as_text(first_ip.get("legalEntityStatementTx")),
        "email": emails[0],
        "emails": emails,
        "phone": "",
        "phones": [],
        "filingDate": filing_date,
        "basis": "1(b)",
        "filedBasis": basis_list,
        "itu": True,
        "classes": class_numbers,
        "category": ", ".join(categories) if categories else "Other",
        "categories": categories or ["Other"],
        "goodsServices": " | ".join(goods_parts)[:4000],
        "status": as_text(meta.get("caseStatus")),
        "statusDate": as_text(meta.get("statusDate"))[:10],
        "attorney": as_text(meta.get("attorney")),
        "location": location_from(first_ip),
        "website": "",
        "sourceUrl": tsdr_url,
        "tsdrUrl": tsdr_url,
        "scrapedAt": now_iso(),
    }
    return lead, "ok"


def fetch_lead(details_url: str, serial: str, target_classes: list[str], category_override: str):
    url = details_url % serial
    try:
        res = request_with_retry("GET", url)
    except RateLimited:
        raise
    except RuntimeError as exc:
        return None, f"error:{exc}"
    if res.status == 404:
        return None, "not_found"
    if res.status != 200:
        return None, f"http_{res.status}"
    try:
        data = json.loads(res.body)
    except Exception:  # noqa: BLE001 - bad payload
        return None, "bad_json"
    return parse_detail(data, serial, target_classes, category_override)


def main() -> int:
    parser = argparse.ArgumentParser(description="Scrape USPTO intent-to-use trademark leads.")
    parser.add_argument("--days", type=int, default=7, help="Filing date window in days (default 7)")
    parser.add_argument("--start", default="", help="Window start YYYY-MM-DD (overrides --days)")
    parser.add_argument("--end", default="", help="Window end YYYY-MM-DD (default today)")
    parser.add_argument("--class", dest="classes", default="", help="International classes, comma separated (default: all classes)")
    parser.add_argument("--category", default="", help="Override category label for all hits")
    parser.add_argument("--limit", type=int, default=0, help="Max new leads to fetch (0 = all)")
    parser.add_argument("--delay", type=float, default=2.5, help="Seconds between TSDR detail requests")
    parser.add_argument("--known", default="", help="JSON file with existing leads to skip")
    parser.add_argument("--out", default="data/scrape-result.json")
    parser.add_argument("--max-pages", type=int, default=0)
    parser.add_argument("--page-size", type=int, default=100)
    args = parser.parse_args()

    today = dt.date.today()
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
    if start > end:
        emit("ERROR", {"message": "Start date is after end date."})
        return 2

    classes = [c.strip().zfill(3) for c in args.classes.split(",") if c.strip()]

    known = load_known(args.known)
    seen: set[str] = set()
    leads: list[dict] = []
    counts = {"scanned": 0, "skippedKnown": 0, "noEmail": 0, "notItu": 0, "skipped": 0}
    consecutive_errors = 0

    search_base, details_url = discover_endpoints()
    search_url = search_base + "tmsearch"
    query = build_query(classes, start.isoformat(), end.isoformat())

    meta = {
        "generatedAt": now_iso(),
        "status": "running",
        "query": query,
        "searchStart": start.isoformat(),
        "searchEnd": end.isoformat(),
        "days": (end - start).days + 1,
        "classes": classes,
        "totalMatches": None,
        "added": 0,
        **counts,
    }
    write_out(args.out, {"meta": meta, "leads": leads})
    emit("LOG", {"message": f"Searching USPTO: {query}"})

    size = max(1, min(args.page_size, 500))
    offset = 0
    page_no = 0
    total = None
    stop = False
    exit_code = 0

    try:
        while not stop:
            if args.max_pages and page_no >= args.max_pages:
                break
            if total is not None and (offset >= total or offset >= 9900):
                break

            try:
                hits, total_value = search_page(search_url, query, offset, size)
            except RateLimited as exc:
                meta["status"] = "error"
                meta["error"] = str(exc)
                emit("ERROR", {"message": str(exc)})
                exit_code = 2
                break
            except RuntimeError as exc:
                meta["status"] = "error"
                meta["error"] = str(exc)
                emit("ERROR", {"message": str(exc)})
                exit_code = 1
                break

            if total is None:
                total = total_value
                meta["totalMatches"] = total
                emit(
                    "PROGRESS",
                    {
                        "phase": "search",
                        "scanned": 0,
                        "total": total,
                        "added": 0,
                        "message": f"Found {total} matching filings. Reading TSDR records…",
                    },
                )

            if not hits:
                break
            page_no += 1

            for hit in hits:
                src = hit.get("source") or hit
                serial = str(src.get("id") or hit.get("id") or "").strip()
                if not serial:
                    continue
                if serial in known or serial in seen:
                    counts["skippedKnown"] += 1
                    continue
                seen.add(serial)

                if args.limit and len(leads) >= args.limit:
                    stop = True
                    break

                counts["scanned"] += 1
                time.sleep(max(args.delay, 0) + random.uniform(0, 0.4))

                try:
                    lead, reason = fetch_lead(details_url, serial, classes, args.category)
                except RateLimited as exc:
                    meta["status"] = "error"
                    meta["error"] = str(exc)
                    emit("ERROR", {"message": str(exc)})
                    exit_code = 2
                    stop = True
                    break

                if lead is None:
                    if reason == "no_email":
                        counts["noEmail"] += 1
                    elif reason == "not_itu":
                        counts["notItu"] += 1
                    else:
                        counts["skipped"] += 1
                        pct = (counts["scanned"] / max(len(leads), 1))
                        log(f"Skipped {serial}: {reason}")
                        if reason.startswith("error:") or reason.startswith("http_"):
                            consecutive_errors += 1
                        if consecutive_errors >= 3:
                            message = f"Stopped after repeated request errors (last: {reason})."
                            meta["status"] = "error"
                            meta["error"] = message
                            emit("ERROR", {"message": message})
                            exit_code = 1
                            stop = True
                            break
                        continue
                    consecutive_errors = 0
                    meta.update(counts)
                    meta["added"] = len(leads)
                    write_out(args.out, {"meta": meta, "leads": leads})
                    continue

                consecutive_errors = 0
                leads.append(lead)
                known.add(serial)
                counts["scanned"] = counts["scanned"]
                meta.update(counts)
                meta["added"] = len(leads)
                meta["generatedAt"] = now_iso()
                write_out(args.out, {"meta": meta, "leads": leads})
                progress = {
                    "phase": "detail",
                    "serial": serial,
                    "scanned": counts["scanned"],
                    "total": total or 0,
                    "added": len(leads),
                    "skippedKnown": counts["skippedKnown"],
                    "noEmail": counts["noEmail"],
                    "message": f"Reading TSDR records: {len(leads)} lead(s) with email from {total or '?'} filings…",
                }
                emit("PROGRESS", progress)

            offset += len(hits)
            if not stop:
                time.sleep(0.8 + random.uniform(0, 0.4))

    except KeyboardInterrupt:
        meta["status"] = "error"
        meta["error"] = "Interrupted."
        emit("ERROR", {"message": "Interrupted."})
        exit_code = 130

    if exit_code == 0:
        meta["status"] = "done"
    meta["finishedAt"] = now_iso()
    meta.update(counts)
    meta["added"] = len(leads)
    write_out(args.out, {"meta": meta, "leads": leads})

    summary = {
        "status": meta["status"],
        "added": len(leads),
        "totalMatches": meta.get("totalMatches"),
        "scanned": counts["scanned"],
        "skippedKnown": counts["skippedKnown"],
        "noEmail": counts["noEmail"],
        "notItu": counts["notItu"],
        "skipped": counts["skipped"],
        "query": query,
        "error": meta.get("error"),
    }
    emit("DONE" if exit_code == 0 else "ERROR", summary if exit_code == 0 else {"message": meta.get("error") or "Scrape failed", "summary": summary})
    return exit_code


if __name__ == "__main__":
    sys.exit(main())
