"""Snapshot comparable market medians at the latest 5 p.m. New York close.

Only the published forecast periods are inputs. Never write to dial details,
model state, histories or explanatory data. A market may be missing even
when a nowcast exists. Never carry an old price forward to a new close.
"""
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta
from http.client import HTTPException
import json
import math
from pathlib import Path
import re
import time
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

import cleveland_nowcasts
import kalshi_nowcasts
import polymarket_nowcasts

EAST = ZoneInfo("America/New_York")
SITE = "https://econheatmap.org/"
OUT = Path(__file__).resolve().parents[1] / "assets/nowcast-markets.json"
KEYS = ("headline/now", "core/now", "cpi/now", "core_cpi/now",
        "employment-barometer", "unemployment-barometer", "activity-barometer")
PROVIDERS = {"kalshi": kalshi_nowcasts.estimate, "polymarket": polymarket_nowcasts.estimate}
LINKS = {"kalshi": "https://kalshi.com/markets/", "polymarket": "https://polymarket.com/event/"}
HOSTS = {"econheatmap.org", "www.clevelandfed.org", "external-api-read.kalshi.com", "api.elections.kalshi.com",
         "gamma-api.polymarket.com", "data-api.polymarket.com"}
ERRORS = (OSError, HTTPException, KeyError, TypeError, ValueError, IndexError, AttributeError,
          ArithmeticError, RuntimeError)


def close(now):
    now = now.astimezone(EAST)
    end = now.replace(hour=17, minute=0, second=0, microsecond=0)
    return end if now >= end else end - timedelta(days=1)


def read(url):
    parsed = urlsplit(url)
    if parsed.scheme != "https" or parsed.netloc not in HOSTS:
        raise ValueError("Unknown source")
    request = Request(url, headers={"User-Agent": "EconHeatmap/1.0 (+https://econheatmap.org/)",
                                    "Accept": "application/json, text/plain"})
    for attempt in range(3):
        try:
            with urlopen(request, timeout=12) as response:
                limit = 16_000_000 if parsed.netloc == "www.clevelandfed.org" else 8_000_000
                raw = response.read(limit + 1)
                if len(raw) > limit:
                    raise ValueError("Oversize response")
                return raw
        except (OSError, HTTPException) as exc:
            if attempt == 2 or (isinstance(exc, HTTPError) and exc.code < 500 and exc.code not in (408, 429)):
                raise
            time.sleep(2 ** attempt)


def get(url):
    return json.loads(read(url))


def periods():
    def marker():
        raw = read(SITE + "release-revision.txt?v=" + str(time.time_ns())).decode().strip()
        if not re.fullmatch(r"\d+-\d+ [a-f0-9]{40}", raw):
            raise ValueError("Invalid dashboard revision")
        return raw
    first = marker()
    dials = get(SITE + "assets/dial-details.json?v=" + first.split()[0])
    if marker() != first:
        raise ValueError("Dashboard changed during target lookup. Retry against one release.")
    targets = {}
    for key in KEYS:
        record = dials.get(key)
        if not record or record.get("value") is None:
            continue
        pattern = r"\d{4}Q[1-4]" if key == "activity-barometer" else r"\d{4}-(0[1-9]|1[0-2])"
        if not re.fullmatch(pattern, record["period"]) or not math.isfinite(record["value"]):
            raise ValueError("Unexpected target for " + key)
        targets[key] = record["period"]
    if not targets:
        raise ValueError("No published nowcast periods")
    return targets


def valid(provider, key, value, link):
    if not (isinstance(value, str) and isinstance(link, str) and link.startswith(LINKS[provider])
            and re.fullmatch(r"[a-zA-Z0-9/_-]+", link[len(LINKS[provider]):])):
        return False
    unit = "k" if key == "employment-barometer" else "%"
    number = r"[−-]?\d{1,5}(?:\.\d{1,2})?"
    return bool(re.fullmatch(r"[<>≤≥]?" + number + "(?:–" + number + ")?" + unit, value))


def collect(targets, end, prior, sources=None, fetch=get, download=read, fed_asof=None):
    sources = PROVIDERS if sources is None else sources
    stamp = end.isoformat()
    fed_asof = fed_asof or end
    prior_rows = prior.get("rows", {}) if prior.get("schema") == 1 else {}
    old = prior_rows if prior.get("asOf") == stamp else {}
    rows, failed = {}, []
    # Retain verified values only for the identical cutoff and target. Retry
    # missing venues independently without disturbing the other comparison.
    with ThreadPoolExecutor(max_workers=3) as pool:
        futures = {}
        fed = pool.submit(cleveland_nowcasts.estimates, targets, fed_asof, download)
        for key, period in targets.items():
            previous = old.get(key, {})
            row = rows[key] = {"period": period}
            for provider, estimate in sources.items():
                quote = previous.get(provider) or {}
                if (previous.get("period") == period and
                        valid(provider, key, quote.get("value"), quote.get("url"))):
                    row[provider] = {"value": quote["value"], "url": quote["url"]}
                else:
                    futures[key, provider] = pool.submit(estimate, key, period, end, fetch)
        try:
            for key, result in fed.result().items():
                rows[key]["cleveland"] = result
        except ERRORS as exc:
            failed.append(("inflation", "cleveland"))
            print(f"::warning::Cleveland Fed observation unavailable ({type(exc).__name__})")
            # Only on source failure, preserve a recent observation with its
            # original date. A published blank or actual above clears it.
            for key, row in rows.items():
                previous = prior_rows.get(key, {})
                item = previous.get("cleveland") or {}
                try:
                    lag = (fed_asof.astimezone(EAST).date() - date.fromisoformat(item["date"])).days
                except (KeyError, TypeError, ValueError):
                    continue
                if (key in cleveland_nowcasts.SERIES and row["period"] == previous.get("period")
                        and 0 <= lag <= 7 and item.get("url") == cleveland_nowcasts.URL
                        and re.fullmatch(r"-?\d{1,2}\.\d{2}%", str(item.get("value")))):
                    row["cleveland"] = item
        for (key, provider), future in futures.items():
            try:
                result = future.result()
                if result is None:
                    print(f"No comparable close for {key} on {provider}")
                    continue
                value, link = result
                if not valid(provider, key, value, link):
                    raise ValueError("Unexpected display or source URL")
                rows[key][provider] = {"value": value, "url": link}
            except ERRORS as exc:
                failed.append((key, provider))
                print(f"::warning::No verified {provider} quote for {key} ({type(exc).__name__})")
    return {"schema": 1, "asOf": stamp, "rows": {k: v for k, v in rows.items() if len(v) > 1}}, failed


def main():
    now = datetime.now(EAST)
    end = close(now)
    # Let the completed hourly candles reach the history API. Keep the
    # valuation instant fixed even when the job starts late.
    if (now - end).total_seconds() < 90:
        time.sleep(90 - (now - end).total_seconds())
    prior = json.loads(OUT.read_bytes()) if OUT.exists() else {}
    if prior.get("asOf") and datetime.fromisoformat(prior["asOf"]) > end:
        raise ValueError("Refusing to replace a newer close")
    targets = periods()
    snapshot, failed = collect(targets, end, prior, fed_asof=now)
    rows = snapshot["rows"]
    if not rows and failed:
        raise RuntimeError("No verified closes. Preserved the last dated file.")
    print("Cleveland Fed matched", sum("cleveland" in row for row in rows.values()), "inflation targets")
    for source in PROVIDERS:
        n = sum(source in row for row in rows.values())
        print(f"{source} matched {n} of {len(targets)} targets at {end.isoformat()}")
        if n == 0:
            print(f"::warning::No {source} estimates available at this close")
    if failed:
        print("Missing quotes are retried on the next scheduled check.")
    if snapshot != prior:
        temp = OUT.with_suffix(".json.tmp")
        temp.write_text(json.dumps(snapshot, indent=2, sort_keys=True, ensure_ascii=False,
                                   allow_nan=False) + "\n", encoding="utf-8")
        temp.replace(OUT)


if __name__ == "__main__":
    main()
