"""Attach only release-specific public readings to the release pages."""
import calendar
import consensus_history as surveys
from datetime import datetime, timezone
import json
import math
import re
from urllib.parse import urlencode
from urllib.request import Request, urlopen
from http.client import HTTPException

# Consensus is the TradingView US economic calendar forecast for the exact event.
# Keys are reference period, publication date and calendar series. Values are
# (reported actual, calendar forecast, archived EconHeatmap reading).
# PCE uses the last published dials before release (publish run 51274349578).
# Jobs uses employment-barometer.json at b2ddfd5002 (publish run 47294979009).
ARCHIVE = {
    ("2026-11", "2026-12-23", "USPCEPIMC"): (0.1, 0.1, -0.051245),
    ("2026-11", "2026-12-23", "USCPCEPIMM"): (0.2, 0.2, 0.207636),
    ("2026-11", "2026-12-10", "USIRMM"): (-0.1, -0.1, None),
    ("2026-11", "2026-12-10", "USCIRMM"): (0.2, 0.2, None),
    ("2026-11", "2026-12-04", "USNFP"): (-6, 90, 114.591661),
    ("2026-11", "2026-12-04", "USUR"): (4, 4.1, None),
    ("2026Q3", "2026-10-29", "USGDPQQ"): (3.4, 3.2, None),
    ("2026Q3", "2026-11-25", "USGDPQQ"): (4.3, 3.5, None),
    ("2026Q3", "2026-12-23", "USGDPQQ"): (4.3, 4.3, None),
}
FIELDS = {
    "pce": [("USPCEPIMC", "headline/now"), ("USCPCEPIMM", "core/now")],
    "cpi": [("USIRMM", "cpi/now"), ("USCIRMM", "core_cpi/now")],
    "jobs": [("USNFP", "employment-barometer"), ("USUR", "unemployment-barometer")],
    "gdp": [("USGDPQQ", "activity-barometer")],
}


def number(x):
    return x if type(x) in (float, int) and math.isfinite(x) else None


def instant(x):
    if not isinstance(x, str):
        raise ValueError("Invalid timestamp")
    stamp = datetime.fromisoformat(x.replace("Z", "+00:00"))
    if stamp.tzinfo is None:
        raise ValueError("Missing timezone")
    return stamp


def published(dial, period, release, unit):
    if dial.get("period") != period or dial.get("unit") != unit:
        return None
    values = []
    for stamp, value in dial.get("updates", []):
        when = instant(stamp)
        if when < release and number(value) is not None:
            values.append((when, value))
    return max(values, key=lambda pair: pair[0])[1] if values else None


def event(rows, ticker, period, release):
    if "Q" in period:
        label = "Q" + period[-1] + " " + period[:4]
    else:
        label = calendar.month_abbr[int(period[-2:])] + " " + period[:4]
    matches = [row for row in rows if row.get("country") == "US"
               and row.get("ticker") == "ECONOMICS:" + ticker
               and (row.get("period") or "").replace(".", "") == label
               and instant(row["date"]) == release]
    if len(matches) != 1:
        return None, None
    return number(matches[0].get("actual")), number(matches[0].get("forecast"))


def fetch(url):
    req = Request(url, headers={"Origin": "https://www.tradingview.com"} if
                  url.startswith("https://economic-calendar.") else {})
    with urlopen(req, timeout=8) as response:
        return response.read().decode("utf8")


def calendar_rows(date):
    month = date[:7]
    y, m = map(int, month.split("-"))
    query = urlencode({"from": month + "-01T00:00:00.000Z",
                       "to": f"{y + m//12}-{m%12+1:02}-01T00:00:00.000Z",
                       "countries": "US"})
    return json.loads(fetch("https://economic-calendar.tradingview.com/events?" + query))["result"]


def comparison_rows(html):
    packet = re.search(r'<script[^>]*id="release-data"[^>]*>(.*?)</script>', html, re.S)
    if not packet:
        return []
    rows = []
    for tab, group in json.loads(packet[1]).items():
        for report in group if tab == "gdp" else [group]:
            for row in report.get("comparison", []):
                rows.append((report["period"], report["released"], row))
    return rows


def previous(rows=None):
    # Publication passes the rows captured with the verified deployment marker.
    if rows is None:
        rows = comparison_rows(fetch("https://econheatmap.org/release-day.html"))
    return {(period, date, row["ticker"]): row for period, date, row in rows}


def frozen(archive, ticker, period, release):
    points = archive["history"].get(ticker, {}).get(period, [])
    for stamp, value, revision in reversed(points):
        if instant(stamp) < release:
            return number(value)
    return None


def attach(reports, timestamps, prices, eastern, archive=None, observations=()):
    cache, dials, calendars = None, None, {}
    for tab, fields in FIELDS.items():
        for packet in reports[tab] if tab == "gdp" else [reports[tab]]:
            date = packet.get("released")
            if not date:
                continue
            release = (instant(packet["released_at"]) if packet.get("released_at")
                       else datetime.fromisoformat(date + "T08:30:00").replace(tzinfo=eastern)
                       if tab == "gdp" else instant(timestamps[tab]))
            if release > datetime.now(timezone.utc):
                continue
            period = packet["period"]
            results = []
            for ticker, key in fields:
                identity = period, date, ticker
                provisional = False
                captured = None
                tracked = release >= surveys.START
                actual, consensus, forecast = ARCHIVE.get(identity, (None, None, None))
                if identity not in ARCHIVE:
                    if cache is None:
                        cache = previous(archive.get("previous") if archive is not None else None)
                    cached = cache.get(identity, {})
                    # Keep legacy frozen readings without a recorded time. Once known,
                    # a corrected event time invalidates the entire comparison.
                    if cached.get("cutoff") and instant(cached["cutoff"]) != release:
                        cached = {}
                    actual, consensus, forecast = (number(cached.get(k)) for k in ("actual", "consensus", "forecast"))
                    if tracked:
                        # A historical calendar quote has no proof of when it was seen.
                        # Prefer a timestamped pre-release capture, even on later builds.
                        snapshot = surveys.latest(observations, ticker, period, release)
                        captured = cached.get("consensusAt")
                        if not captured or instant(captured) >= release or consensus is None:
                            captured, consensus = None, None
                        if snapshot and (not captured or instant(snapshot["observed"]) > instant(captured)):
                            captured, consensus = snapshot["observed"], snapshot["value"]
                        if consensus is None:
                            print(f"::warning::No pre-release consensus for {ticker} {period}")
                    eligible = tab != "gdp" or packet["stage"] == 1
                    if not eligible:
                        forecast = None
                    if archive is not None and eligible and forecast is None:
                        forecast = frozen(archive, ticker, period, release)
                        if forecast is None:
                            print(f"::warning::No pre-release publication for {ticker} {period}")
                    elif archive is None and not cached and eligible:
                        if dials is None:
                            dials = json.loads(fetch("https://econheatmap.org/assets/dial-details.json"))
                        forecast = published(dials.get(key, {}), period, release,
                                             "k" if ticker == "USNFP" else "pp")
                    if tab == "jobs":
                        provisional = cached.get("provisional", False)
                        if actual is None:
                            field = "payems_change" if ticker == "USNFP" else "unrate"
                            actual = number(packet["series"][field]["reported"][-1])
                            provisional = actual is not None
                    if actual is None or (not tracked and consensus is None) or provisional:
                        if date[:7] not in calendars:
                            try:
                                calendars[date[:7]] = calendar_rows(date)
                            except (OSError, HTTPException, ValueError, KeyError):
                                print("Calendar unavailable for", date)
                                calendars[date[:7]] = []
                        a, c = event(calendars[date[:7]], ticker, period, release)
                        if a is not None and (actual is None or provisional):
                            actual, provisional = a, False
                        if not tracked and consensus is None:
                            consensus = c
                if tab in ("pce", "cpi"):
                    observation = prices[key.split("/")[0]]["observations"].get(period)
                    if observation and observation[0] == date:
                        actual = number(observation[1])
                elif tab == "gdp":
                    actual = packet["series"]["A191RL"]["q"][-1]
                row = dict(ticker=ticker, actual=actual, consensus=consensus, forecast=forecast,
                           cutoff=release.isoformat())
                if captured:
                    row["consensusAt"] = captured
                if provisional:
                    row["provisional"] = True
                results.append(row)
            packet["comparison"] = results
