"""Publish the mean Q4/Q4 real GDP path from the latest NY Fed DSGE release."""
from calendar import month_name
import json
from pathlib import Path
import re
from urllib.parse import urlsplit

from lxml import html
import requests

BASE = "https://libertystreeteconomics.newyorkfed.org"
INDEX = BASE + "/dsge/"
OUTPUT = Path(__file__).resolve().parents[1] / "assets" / "dsge-gdp.json"


def download(url):
    response = requests.get(url, timeout=25)
    response.raise_for_status()
    return response.content


def latest(page):
    releases = set()
    for link in html.fromstring(page).xpath("//a/@href"):
        path = urlsplit(link).path
        match = re.fullmatch(r"/(20\d\d)/(0[1-9]|1[012])/the-new-york-fed-dsge-model-forecast-[a-z]+-\1/", path)
        if match:
            releases.add((int(match[1]), int(match[2]), path))
    if not releases:
        raise ValueError("No dated NY Fed DSGE links")
    return max(releases)


def parse(page, year, month, path):
    doc = html.fromstring(page)
    heading = " ".join(doc.xpath("string(//h1)").split())
    if "DSGE Model Forecast" not in heading or f"{month_name[month]} {year}" not in heading:
        raise ValueError("Unexpected DSGE forecast date")
    for table in doc.xpath("//table"):
        rows = [[" ".join(cell.text_content().split()) for cell in row.xpath("./th|./td")]
                for row in table.xpath(".//tr")]
        if len(rows) < 3 or rows[0][:1] != ["Forecast Period"]:
            continue
        if rows[0][1:] != [str(year+i) for i in range(4)] or rows[1][:1] != ["Date of Forecast"]:
            raise ValueError("Unexpected DSGE forecast horizon")
        gdp, = [r for r in rows if r and r[0].replace(" ", "") == "GDPgrowth(Q4/Q4)"]
        if len(gdp) != 9 or len(rows[1]) != 9:
            raise ValueError("Incomplete DSGE comparison")
        # Each year has two columns, one per forecast vintage. Only the
        # number outside the interval in the current release is the mean.
        label = f"{month_name[month][:3]} {year%100:02d}"
        growth = []
        for i in range(1, 9, 2):
            column, = [j for j in (i, i+1) if rows[1][j].replace(".", "") == label]
            match = re.fullmatch(r"([+-]?\d+(?:\.\d+)?)\s*(?:\([^()]+\))?", gdp[column].replace("−", "-"))
            if not match or not -100 < float(match[1]) < 100:
                raise ValueError("Invalid DSGE mean GDP growth")
            growth.append(float(match[1]))
        return {"year": year, "month": month, "growth": growth, "path": path}
    raise ValueError("Missing DSGE forecast comparison")


def refresh(path=OUTPUT, fetch=download):
    year, month, article = latest(fetch(INDEX))
    if path.exists():
        old = json.loads(path.read_bytes())
        if (year, month) < (old["year"], old["month"]):
            raise ValueError("DSGE release would move backward")
    data = parse(fetch(BASE + article), year, month, article)
    temp = path.with_suffix(".json.tmp")
    temp.write_text(json.dumps(data, allow_nan=False) + "\n", encoding="utf-8", newline="\n")
    temp.replace(path)
    print(f"Verified NY Fed DSGE real GDP forecast for {year}-{month:02d}.")


if __name__ == "__main__":
    refresh()
