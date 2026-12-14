"""Update the inflation heat map from the EIA's daily crude oil spot price tables."""
from collections import defaultdict
from datetime import date, datetime, timedelta
import json
import math
from pathlib import Path
import re
from statistics import mean
from urllib.request import Request, urlopen


PATH = Path(__file__).with_name("heatmap-oil.json")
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


def refresh():
    saved = json.loads(PATH.read_bytes()) if PATH.exists() else {}
    updated = {}
    for key, (name, url) in SOURCES.items():
        with urlopen(Request(url, headers={"User-Agent": "EconHeatmap/1.0"}), timeout=30) as response:
            released, prices = parse_table(response.read().decode("latin1"), name)
        record = summarize(released, prices)
        old = saved.get(key, {})
        if record["released"] < old.get("released", "") or record["as_of"] < old.get("as_of", ""):
            raise ValueError("Older EIA snapshot for " + name)
        if len(record["monthly"]) < 60 or not old.get("monthly", {}).keys() <= record["monthly"].keys():
            raise ValueError("Incomplete EIA history for " + name)
        updated[key] = record
        print(name, "through", record["as_of"], "released", released)
    if saved != updated:
        temp = PATH.with_suffix(".tmp")
        temp.write_bytes((json.dumps(updated, indent=2) + "\n").encode("utf-8"))
        temp.replace(PATH)


if __name__ == "__main__":
    refresh()
