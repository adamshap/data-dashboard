"""Publish attributed stock index closes in the main Chart Genie series catalog."""
from datetime import date
import gzip
import hashlib
import json
import math
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
FEEDS = [("SP500", "S&P 500", "sp500/price", "close"),
         ("NASDAQCOM", "Nasdaq Composite", "nasdaq/composite", "value")]


def update():
    import requests
    series = []
    for code, name, path, key in FEEDS:
        url = f"https://historyofmarket.com/api/{path}.json"
        response = requests.get(url, timeout=60)
        response.raise_for_status()
        body = response.json()
        points = [[row["date"], row[key]] for row in body["series"]]
        series.append((code, name, body["_attribution"], url, body["_terms"], points))
    body = json.loads((ROOT/"assets/russell-2000-year-end.json").read_bytes())
    series.append(("RUT", "Russell 2000", body["credit"], body["source"], body["license"],
                   [[f"{year}-12-31", level] for year, level in body["series"]]))
    for code, _, _, _, _, points in series:
        days = [date.fromisoformat(day) for day, _ in points]
        if len(days) < 20 or days != sorted(set(days)) or any(not math.isfinite(v) or v <= 0 for _, v in points):
            raise ValueError(f"Invalid closing history for {code}")
    raw = json.dumps(series, separators=(",", ":")).encode()
    (ROOT/"stock-closes.json.gz").write_bytes(gzip.compress(raw, mtime=0))


def stage_stocks(output):
    raw = gzip.decompress((ROOT/"stock-closes.json.gz").read_bytes())
    series = json.loads(raw)
    first = min(points[0][0] for *_, points in series)
    last = max(points[-1][0] for *_, points in series)
    dates = [f"{y}-{m:02}" for y in range(int(first[:4]), int(last[:4])+1) for m in range(1,13)
             if first[:7] <= f"{y}-{m:02}" <= last[:7]]
    rows = []
    for code, name, source, url, license_url, points in series:
        closes = {day[:7]: value for day, value in points}
        annual = code == "RUT"
        description = ("Year-end closes." if annual else "Daily closing levels. Mixed-frequency charts use the last available close each month.")
        if code == "SP500":
            description += " History before the 1957 launch uses the predecessor index."
        rows.append(dict(id=code, name=name, family="Stock indexes", group="Stock indexes", chart_only=True,
                         frequency="Annual" if annual else "Daily", measure_type="published_finance",
                         unit="index_level", horizon="Index points", through=points[-1][0][:7],
                         source=source, source_url=url, source_license=license_url, definition=description,
                         stock_closes=points, rates={"reported":[closes.get(d) for d in dates]}))
    snapshot=dict(dates=dates,series=rows,latest_month=dates[-1],
                  groups=[["Stock indexes",[s["id"] for s in rows],"Stock indexes"]])
    (output/"stock-data.json").write_text(json.dumps(snapshot,separators=(",",":")),encoding="utf8")
    (output/"stock-manifest.json").write_text(json.dumps({"version":hashlib.sha256(raw).hexdigest()[:16]}))


if __name__ == "__main__":
    update()
