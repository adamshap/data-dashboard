"""Daily Refinitiv spot closes for the inflation heat map, with EIA historical backfill."""
from collections import defaultdict
from datetime import date, datetime, timedelta
import json
import math
from pathlib import Path
import re
from statistics import mean
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo


PATH = Path(__file__).with_name("heatmap-oil.json")
DAILY_URL = "https://www.eia.gov/todayinenergy/prices.php"
SOURCES = {
    "commodity_wti": ("WTI", "https://www.eia.gov/dnav/pet/hist/rwtcd.htm"),
    "commodity_brent": ("Brent", "https://www.eia.gov/dnav/pet/hist/rbrted.htm"),
}


def parse_table(html, name):
    """EIA labels each row with Monday's date. A blank weekday still occupies a cell."""
    if not re.search(r"<title>[^<]*" + name + r" Spot Price FOB", html, re.I):
        raise ValueError("Unexpected EIA table for " + name)
    stamp = re.search(r">\s*Release Date:\s*(\d+/\d+/\d{4})\s*<", html)
    if not stamp:
        raise ValueError("Missing EIA publication date")
    released = datetime.strptime(stamp[1], "%m/%d/%Y").date()
    prices = {}
    previous = None
    for row in html.split("</tr>"):
        week = re.search(r"class=['\"]B6['\"]>.*?(\d{4} [A-Za-z]{3}- *\d{1,2}) to ", row)
        if not week:
            continue
        monday = datetime.strptime(week[1].replace("- ", "-"), "%Y %b-%d").date()
        if monday < date(2015, 11, 30):
            continue
        cells = re.findall(r"class=['\"]B3['\"]>([^<]*)</td>", row)
        if len(cells) != 5 or monday.weekday() or (previous and monday != previous + timedelta(days=7)):
            raise ValueError(f"Invalid EIA week at {monday}")
        previous = monday
        for offset, text in enumerate(cells):
            day = monday + timedelta(days=offset)
            if day < date(2015, 12, 1) or text.strip() in ("", "-", "--", "NA", "W"):
                continue
            value = float(text)
            if not math.isfinite(value) or day > released:
                raise ValueError(f"Invalid EIA observation at {day}")
            prices[day.isoformat()] = value
    if not prices:
        raise ValueError("Missing EIA daily prices")
    return released.isoformat(), prices


def summarize(released, prices):
    monthly = defaultdict(list)
    for day, price in prices.items():
        monthly[day[:7]].append(price)
    latest = max(prices)
    return dict(released=released, as_of=latest, price=prices[latest],
                monthly={month: round(mean(values), 10) for month, values in sorted(monthly.items())})


def refresh_due(records, now):
    """Use the first scheduled run in the publication window, retry if delayed."""
    eastern = now.astimezone(ZoneInfo("America/New_York"))
    return (eastern.weekday() < 5 and (eastern.hour, eastern.minute) >= (7, 30)
            and any(records.get(key, {}).get("released", "") < eastern.date().isoformat()
                    for key in SOURCES))


def parse_daily(html, today):
    """Refinitiv spot quotes in Today in Energy. The heading dates the release, not the trade."""
    stamp = re.search(r'<span class="date">\s*([^<]+?)\s*</span>\s*<h1>Daily Prices</h1>', html)
    table = re.search(r"Wholesale Spot Petroleum Prices,\s*(\d+/\d+/\d+) Close(.*?)</table>", html, re.S)
    if not stamp or not table or "$/barrel" not in table[2]:
        raise ValueError("Missing daily wholesale crude oil table")
    released = datetime.strptime(stamp[1], "%B %d, %Y").date()
    close = datetime.strptime(table[1], "%m/%d/%y").date()
    if not close < released <= today or close.weekday() >= 5:
        raise ValueError("Invalid daily oil publication or close date")
    quotes = {}
    for key, (name, _) in SOURCES.items():
        matches = re.findall(r"<td\b[^>]*>\s*" + name + r"\s*</td>\s*<td\b[^>]*>\s*([^<]+?)\s*</td>", table[2])
        if len(matches) != 1:
            raise ValueError("Missing or ambiguous daily quote for " + name)
        if matches[0] == "NA":
            continue
        if not re.fullmatch(r"-?\d+\.\d{2}", matches[0]):
            raise ValueError("Invalid daily spot price for " + name)
        quotes[key] = float(matches[0])
    if not quotes:
        raise ValueError("Daily oil quotes unavailable")
    return released.isoformat(), close.isoformat(), quotes


def download(url):
    with urlopen(Request(url, headers={"User-Agent": "EconHeatmap/1.0"}), timeout=30) as response:
        return response.read().decode("latin1")


def combine(old, archive, daily, key):
    """Backfill missed days from the weekly archive and count each close exactly once."""
    published, close, quotes = daily
    released, prices = archive
    through = max(prices, default="")
    prices = dict(prices)
    # At a month boundary the archive can still be missing the end of last month.
    prices.update((d, p) for d, p in old.get("recent", {}).items() if d > through)
    daily_available = key in quotes and published >= old.get("released", "")
    if daily_available and close > through:
        prices[close] = quotes[key]
    latest = max(prices)
    if latest < old.get("as_of", ""):
        raise ValueError("Older oil snapshot for " + key)
    if latest == old.get("as_of") and prices[latest] == old["price"]:
        released = old["released"]
    elif latest == close and daily_available and prices[latest] == quotes[key]:
        released = published
    if released < old.get("released", "") or released < latest:
        raise ValueError("Invalid oil release date for " + key)
    record = summarize(released, prices)
    if not through:
        record["monthly"] = {**old["monthly"], **record["monthly"]}
    if len(record["monthly"]) < 60 or not old.get("monthly", {}).keys() <= record["monthly"].keys():
        raise ValueError("Incomplete oil history for " + key)
    start = (date.fromisoformat(latest).replace(day=1) - timedelta(days=1)).replace(day=1).isoformat()
    record["recent"] = {d: prices[d] for d in sorted(prices) if d >= start}
    return record


def refresh():
    saved = json.loads(PATH.read_bytes()) if PATH.exists() else {}
    today = datetime.now(ZoneInfo("America/New_York")).date()
    daily = parse_daily(download(DAILY_URL), today)
    updated, archives = {}, {}
    for key, (name, url) in SOURCES.items():
        old = saved.get(key, {})
        try:
            archive = parse_table(download(url), name)
            if archive[0] > today.isoformat():
                raise ValueError("Future archive date")
        except (OSError, ValueError) as error:
            if not old.get("recent"):
                raise
            print(f"::warning::Using saved {name} history until the archive recovers: {error}")
            archive = (old["released"], {})
        if archive[1]:
            archives[key] = archive[1]
        record = combine(old, archive, daily, key)
        updated[key] = record
        print(name, "through", record["as_of"], "released", record["released"])
    from pce_wti import backfill_prices
    for key, prices in archives.items():
        backfill_prices(key, prices)
    if saved != updated:
        temp = PATH.with_suffix(".tmp")
        temp.write_bytes((json.dumps(updated, indent=2) + "\n").encode("utf-8"))
        temp.replace(PATH)


if __name__ == "__main__":
    refresh()
