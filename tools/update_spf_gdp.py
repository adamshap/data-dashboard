"""Refresh the Philadelphia Fed's annual-average real GDP forecasts."""
import json
import math
from pathlib import Path
import re
from urllib.parse import urlsplit

from lxml import html
import requests

BASE = "https://www.philadelphiafed.org/surveys-and-data/real-time-data-research/"
INDEX = BASE + "survey-of-professional-forecasters"
OUTPUT = Path(__file__).resolve().parents[1] / "assets" / "spf-gdp.json"


def download(url):
    response = requests.get(url, timeout=25)
    response.raise_for_status()
    return response.content


def latest(page):
    found = set()
    for link in html.fromstring(page).xpath("//a/@href"):
        match = re.search(r"/spf-q([1-4])-(20\d\d)/?$", urlsplit(link).path)
        if match:
            found.add((int(match[2]), int(match[1])))
    if not found:
        raise ValueError("Missing Philadelphia Fed SPF release links")
    return max(found)


def parse(page, year, quarter):
    doc = html.fromstring(page)
    ordinal = ("First", "Second", "Third", "Fourth")[quarter-1]
    if f"{ordinal} Quarter {year} Survey of Professional Forecasters" not in doc.xpath("string(//title)"):
        raise ValueError("Unexpected SPF release date")
    for table in doc.xpath("//table"):
        rows = [[" ".join(cell.text_content().split()) for cell in row.xpath("./th|./td")]
                for row in table.xpath(".//tr")]
        if len(rows) < 3 or rows[0][:2] != ["", "Real GDP (%)"] or rows[1][:2] != ["Previous", "New"]:
            continue
        for i, row in enumerate(rows):
            if not row or not row[0].startswith("Annual data") or "annual-average levels" not in row[0]:
                continue
            annual = rows[i+1:]
            if len(annual) != 4 or any(len(r) < 3 or r[0] != str(year+j) for j, r in enumerate(annual)):
                raise ValueError("Incomplete annual SPF horizon")
            growth = [float(r[2].replace("−", "-")) for r in annual]
            if not all(math.isfinite(v) and -100 < v < 100 for v in growth):
                raise ValueError("Invalid annual SPF growth rate")
            return {"year": year, "quarter": quarter, "growth": growth}
    raise ValueError("Missing annual-average real GDP forecasts")


def refresh(path=OUTPUT, fetch=download):
    year, quarter = latest(fetch(INDEX))
    if path.exists():
        old = json.loads(path.read_bytes())
        if (year, quarter) < (old["year"], old["quarter"]):
            raise ValueError("SPF release would move backward")
    # Recheck the latest issue for corrections. Only replace a complete release.
    data = parse(fetch(BASE + f"spf-q{quarter}-{year}"), year, quarter)
    temp = path.with_suffix(".json.tmp")
    temp.write_text(json.dumps(data, allow_nan=False) + "\n", encoding="utf-8", newline="\n")
    temp.replace(path)
    print(f"Verified Philadelphia Fed SPF real GDP growth for {year} Q{quarter}.")


if __name__ == "__main__":
    refresh()
