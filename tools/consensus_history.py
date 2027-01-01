"""Timestamp US survey readings at receipt, independently of dashboard builds."""
import argparse
import calendar
from datetime import datetime, timedelta, timezone
import json
import math
from pathlib import Path
import re
import subprocess
import time
from urllib.parse import urlencode
from urllib.request import Request, urlopen

SOURCE = "TradingView economic calendar"
TICKERS = {"USNFP", "USUR", "USIRMM", "USCIRMM", "USPCEPIMC", "USCPCEPIMM", "USGDPQQ"}
START = datetime(2027, 1, 1, tzinfo=timezone.utc)
FILENAME = "consensus.json"


def parse(text):
    value = datetime.fromisoformat(text.replace("Z", "+00:00"))
    if value.tzinfo is None:
        raise ValueError("Timestamp needs an offset")
    return value.astimezone(timezone.utc)


def utc(value):
    return value.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def numeric(value):
    return type(value) in (float, int) and math.isfinite(value)


def read(path):
    doc = json.loads(Path(path).read_bytes())
    if doc["source"] != SOURCE or not isinstance(doc["observations"], list):
        raise ValueError("Invalid consensus archive")
    seen = {}
    for item in doc["observations"]:
        ticker, period = item["ticker"], item["period"]
        pattern = r"\d{4}Q[1-4]" if ticker == "USGDPQQ" else r"\d{4}-(0[1-9]|1[0-2])"
        stamp, cutoff = parse(item["observed"]), parse(item["release"])
        key = ticker, period, cutoff
        if (ticker not in TICKERS or not re.fullmatch(pattern, period)
                or not numeric(item["value"]) or not START <= stamp < cutoff
                or (key in seen and stamp <= seen[key])):
            raise ValueError(f"Invalid survey reading for {ticker} {period}")
        seen[key] = stamp
    return doc


def latest(history, ticker, period, cutoff):
    return next((r for r in reversed(history) if r["ticker"] == ticker
                 and r["period"] == period and parse(r["release"]) == cutoff
                 and parse(r["observed"]) < cutoff), None)


def reference(row, ticker):
    end = parse(row["referenceDate"])
    if ticker == "USGDPQQ":
        label = f"Q{(end.month-1)//3+1} {end.year}"
        period = f"{end.year}Q{(end.month-1)//3+1}"
    else:
        label = f"{calendar.month_abbr[end.month]} {end.year}"
        period = end.strftime("%Y-%m")
    if row["period"].replace(".", "").replace("Sept ", "Sep ") != label:
        raise ValueError(f"Calendar period mismatch for {ticker}")
    return period


def collect(doc, rows, observed):
    events = {}
    for row in rows:
        ticker = (row.get("ticker") or "").removeprefix("ECONOMICS:")
        if ticker not in TICKERS or row.get("country") != "US":
            continue
        cutoff = parse(row["date"])
        if observed >= cutoff:
            continue
        period = reference(row, ticker)
        key = ticker, period, cutoff
        if key in events:
            raise ValueError(f"Ambiguous survey for {key}")
        events[key] = row
    history = doc["observations"]
    for (ticker, period, cutoff), row in events.items():
        # Never infer consensus from a realized value, a model or a later calendar.
        if row.get("actual") is not None or row.get("actualRaw") is not None:
            continue
        value = row.get("forecast")
        prior = latest(history, ticker, period, cutoff)
        if not numeric(value):
            if cutoff - observed < timedelta(hours=1) and prior is None:
                print(f"::warning::No survey posted yet for {ticker} {period}")
            continue
        if ticker == "USNFP" and row.get("scale") != "K":
            raise ValueError("Expected payrolls in thousands")
        if prior:
            last = parse(prior["observed"])
            if observed <= last:
                continue
            # Retain every change. Reconfirm unchanged quotes near publication.
            if prior["value"] == value and (cutoff - observed > timedelta(minutes=30)
                    or (observed - last < timedelta(minutes=5) and cutoff - observed > timedelta(seconds=60))):
                continue
        history.append(dict(ticker=ticker, period=period, release=utc(cutoff),
                            observed=utc(observed), value=value))
    return sorted({key[2] for key in events})


def download():
    now = datetime.now(timezone.utc)
    args = urlencode({"from": now.strftime("%Y-%m-%dT00:00:00.000Z"),
                      "to": (now + timedelta(days=45)).strftime("%Y-%m-%dT00:00:00.000Z"),
                      "countries": "US"})
    req = Request("https://economic-calendar.tradingview.com/events?" + args,
                  headers={"Origin": "https://www.tradingview.com", "Cache-Control": "no-cache"})
    with urlopen(req, timeout=12) as response:
        rows = json.load(response)["result"]
    if not rows:
        raise ValueError("Empty US economic calendar")
    return rows, datetime.now(timezone.utc)


def run(folder, watch=False, push=False):
    path = folder / FILENAME
    doc = read(path)
    end = datetime.now(timezone.utc) + timedelta(minutes=22)
    while True:
        size = len(doc["observations"])
        for attempt in range(3):
            try:
                rows, observed = download()
                break
            except (OSError, ValueError, KeyError):
                if attempt == 2:
                    raise
                time.sleep(5)
        events = collect(doc, rows, observed)
        if not events:
            raise ValueError("No upcoming tracked US releases found")
        changes = len(doc["observations"]) - size
        print(f"{utc(observed)} added {changes} survey readings", flush=True)
        if changes:
            path.write_text(json.dumps(doc, indent=2, allow_nan=False) + "\n", encoding="utf8")
            read(path)
            if push:
                def git(*args):
                    subprocess.run(["git", *args], cwd=folder, check=True)
                git("add", "--", FILENAME)
                git("commit", "-m", "Record pre-release consensus " + utc(observed), "--", FILENAME)
                git("push", "origin", "HEAD:refs/heads/consensus-history")
        seconds = (events[0] - datetime.now(timezone.utc)).total_seconds()
        if not watch or events[0] > end or seconds <= 12:
            return
        time.sleep(min(60, max(1, seconds - 10)))


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("folder", type=Path)
    cli.add_argument("--watch", action="store_true")
    cli.add_argument("--push", action="store_true")
    args = cli.parse_args()
    run(args.folder, args.watch, args.push)
