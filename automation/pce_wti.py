"""Daily EIA Cushing WTI spot prices distributed by FRED."""
from collections import defaultdict
import csv
from datetime import date
from io import StringIO
import math
from pathlib import Path
from statistics import mean
from urllib.request import urlopen

SERIES = "DCOILWTICO"
URL = f"https://fred.stlouisfed.org/graph/fredgraph.csv?id={SERIES}&cosd=2006-01-01"
PATH = Path(__file__).with_name("pce-wti-daily.csv")


def parse_prices(raw):
    prices = defaultdict(list)
    rows = csv.DictReader(StringIO(raw))
    if rows.fieldnames != ["observation_date", SERIES]:
        raise ValueError("Unexpected FRED WTI columns")
    last = ""
    for row in rows:
        day, value = row["observation_date"], row[SERIES]
        date.fromisoformat(day)
        if day <= last:
            raise ValueError("WTI dates must be unique and increasing")
        last = day
        if value not in ("", "."):
            price = float(value)
            if not math.isfinite(price):
                raise ValueError("Invalid WTI price")
            prices[day[:7]].append((day, price))
    if len(prices) < 200:
        raise ValueError("Incomplete daily WTI history")
    return prices


def load_prices():
    return parse_prices(PATH.read_text(encoding="utf-8"))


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


def save_prices(prices):
    # Store only reported trading-day prices. Weekends and holidays have no observations.
    normalized = ["observation_date,"+SERIES]
    normalized.extend(f"{day},{value:g}" for rows in prices.values() for day, value in rows)
    content = ("\n".join(normalized)+"\n").encode("utf-8")
    if not PATH.exists() or PATH.read_bytes() != content:
        temp = PATH.with_suffix(".tmp")
        temp.write_bytes(content)
        temp.replace(PATH)
    print("Daily WTI through", prices[max(prices)][-1][0])


if __name__ == "__main__":
    save_prices(fetch_prices())
