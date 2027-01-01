"""Build quarterly AI-sensitive investment for Chart Genie from BEA current dollars."""

import json
import math
from datetime import datetime
from io import BytesIO
from pathlib import Path

import openpyxl
import requests

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "assets" / "ai-spending.json"
URL = "https://apps.bea.gov/national/Release/XLS/Survey/Section5All_xls.xlsx"


def inputs(snapshot):
    """The activity update already collects BEA's data center and business totals."""
    series = {s["id"]: s for s in snapshot["series"]}
    centers, business = series["nominal_data_centers"], series["nominal_business"]
    for item, code in [(centers, "LA001282"), (business, "A008RC")]:
        if (item["code"] != code or item["level_unit"] != "Millions of current dollars, SAAR"
                or item["frequency"] != "Quarterly" or item["through"] != centers["through"]
                or item["source_release_date"] != centers["source_release_date"]):
            raise ValueError("Expected a single quarterly BEA release in current dollars")
    dates = [date for date in snapshot["dates"] if "2020-03" <= date <= centers["through"]
             and date[-2:] in ("03", "06", "09", "12")]
    if not dates or dates[-1] != centers["through"]:
        raise ValueError("Missing data center history")
    result = {"released": centers["source_release_date"], "dates": dates}
    for key, item in [("centers", centers), ("business", business)]:
        values = dict(zip(snapshot["dates"], item["levels"], strict=True))
        result[key] = [values[date] for date in dates]
    return result


def verify(asset):
    dates = asset["dates"]
    for i, date in enumerate(dates):
        if date != f"{2020+i//4}-{3*(i%4+1):02d}":
            raise ValueError("Gap in BEA investment history")
    for key in ("equipment", "software", "centers", "business"):
        if len(dates) < 5 or len(asset[key]) != len(dates) or not all(
                type(v) in (float, int) and math.isfinite(v) and v > 0 for v in asset[key]):
            raise ValueError(f"Incomplete BEA investment series {key}")
    for i, date in enumerate(dates):
        if sum(asset[k][i] for k in ("equipment", "software", "centers")) >= asset["business"][i]:
            raise ValueError(f"Invalid business investment share for {date}")


def build(source, workbook):
    book = openpyxl.load_workbook(BytesIO(workbook), read_only=True, data_only=True)
    try:
        rows = list(book["T50305-Q"].values)
    finally:
        book.close()
    if not str(rows[0][0]).startswith("Table 5.3.5.") or "Millions of dollars" not in rows[1][0] or \
            "seasonally adjusted at annual rates" not in rows[1][0].lower():
        raise ValueError("Unexpected investment units or table")
    published = datetime.strptime(rows[4][0], "Data published %B %d, %Y").date().isoformat()
    if published != source["released"]:
        raise ValueError("Waiting for matching BEA investment releases")
    codes = {row[2]: row for row in rows[8:] if row[2]}
    quarters = [d[:4]+"Q"+str(int(d[-2:])//3) for d in source["dates"]]
    columns = [rows[7].index(q) for q in quarters]
    result = {**source, "equipment": [], "software": []}
    for i, col in enumerate(columns):
        equipment, software = codes["Y034RC"][col], codes["B985RC"][col]
        # BEA rounds each figure independently to the nearest million.
        if (codes["A008RC"][col] != source["business"][i]
                or abs(equipment + software - codes["A679RC"][col]) > 1):
            raise ValueError(f"Investment totals do not reconcile for {quarters[i]}")
        result["equipment"].append(equipment)
        result["software"].append(software)
    verify(result)
    return {**result, **{k: [v / 1000 for v in result[k]] for k in ("equipment","software","centers","business")}}


def refresh(source, path=OUTPUT):
    saved = json.loads(path.read_bytes()) if path.exists() else None
    if saved:
        verify(saved)
        if saved["released"] > source["released"] or saved["dates"][-1] > source["dates"][-1]:
            raise ValueError("Refusing to roll back the investment release")
        if (saved["released"] == source["released"] and saved["dates"] == source["dates"] and
                all(saved[k] == [v / 1000 for v in source[k]] for k in ("centers", "business"))):
            return
    response = requests.get(URL, timeout=(5, 30))
    response.raise_for_status()
    result = build(source, response.content)
    path.write_text(json.dumps(result, separators=(",", ":"), allow_nan=False)+"\n", encoding="utf-8")


if __name__ == "__main__":
    refresh(inputs(json.loads((ROOT / "spending-data.json").read_bytes())))
