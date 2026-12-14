"""Daily EIA spot histories since 2006, seeded from FRED and extended from EIA."""
from collections import defaultdict
import csv
from datetime import date
from io import StringIO
import math
import json
from pathlib import Path
from statistics import mean
from urllib.request import urlopen

SERIES = "DCOILWTICO"
URL = f"https://fred.stlouisfed.org/graph/fredgraph.csv?id={SERIES}&cosd=2006-01-01"
PATH = Path(__file__).with_name("pce-wti-daily.csv")


BRENT = "DCOILBRENTEU"
BRENT_PATH = PATH.with_name("pce-brent-daily.csv")
OILS = {"commodity_wti": (SERIES, PATH), "commodity_brent": (BRENT, BRENT_PATH)}


def parse_prices(raw, series=SERIES):
    prices = defaultdict(list)
    rows = csv.DictReader(StringIO(raw))
    if rows.fieldnames != ["observation_date", series]:
        raise ValueError(f"Unexpected FRED {series} columns")
    last = ""
    for row in rows:
        day, value = row["observation_date"], row[series]
        date.fromisoformat(day)
        if day <= last:
            raise ValueError(f"{series} dates must be unique and increasing")
        last = day
        if value not in ("", "."):
            price = float(value)
            if not math.isfinite(price):
                raise ValueError(f"Invalid {series} price")
            prices[day[:7]].append((day, price))
    if len(prices) < 200:
        raise ValueError(f"Incomplete daily {series} history")
    return prices


def load_prices(key="commodity_wti"):
    series, path = OILS[key]
    return parse_prices(path.read_text(encoding="utf-8"), series)


def market_prices(as_of):
    """Overlay the published daily closes without counting a trading day twice."""
    from heatmap_oil import PATH as OIL_PATH
    snapshot = json.loads(OIL_PATH.read_bytes())
    markets = {}
    for key in OILS:
        prices = load_prices(key)
        record = snapshot[key]
        if record["released"] <= as_of:
            for month in {day[:7] for day in record["recent"]}:
                days = dict(prices.get(month, ()))
                days.update((d, p) for d, p in record["recent"].items() if d[:7] == month)
                prices[month] = sorted(days.items())
        markets[key] = prices
    return markets


def backfill_prices(key, archive):
    """Retain pre-2015 FRED history. Only append/revise confirmed trading days."""
    prices = load_prices(key)
    by_month = defaultdict(dict)
    for day, price in archive.items():
        by_month[day[:7]][day] = price
    for month, new in by_month.items():
        prices[month] = sorted((dict(prices.get(month, ())) | new).items())
    save_prices(prices, key)


def oil_signal(prices, period, cutoff, trading_days=None):
    year, month = map(int, period.split("-"))
    prior_month = f"{year if month > 1 else year-1}-{month-1 if month > 1 else 12:02}"
    prior = [value for day, value in prices.get(prior_month, ()) if day <= cutoff]
    current = [(day, value) for day, value in prices.get(period, ()) if day <= cutoff][:trading_days]
    if not prior or not current:
        return None
    prior_mean = mean(prior)
    if prior_mean <= 0:
        return None
    return (100*(mean(value for _, value in current)/prior_mean-1), len(current), current[-1][0])


def fetch_prices():
    with urlopen(URL, timeout=30) as response:
        raw = response.read().decode("utf-8")
    prices = parse_prices(raw)
    if PATH.exists():
        previous = load_prices()
        if prices[max(prices)][-1][0] < previous[max(previous)][-1][0]:
            raise ValueError("FRED returned an older WTI snapshot")
    return prices


def save_prices(prices, key="commodity_wti"):
    series, path = OILS[key]
    # Store only reported trading-day prices. Weekends and holidays have no observations.
    normalized = ["observation_date,"+series]
    normalized.extend(f"{day},{value:g}" for month in sorted(prices) for day, value in prices[month])
    content = ("\n".join(normalized)+"\n").encode("utf-8")
    if not path.exists() or path.read_bytes() != content:
        temp = path.with_suffix(".tmp")
        temp.write_bytes(content)
        temp.replace(path)
    print(series, "through", prices[max(prices)][-1][0])


if __name__ == "__main__":
    save_prices(fetch_prices())
