"""Refresh the FOMC Table 1 medians used by Chart Genie's Okun calculator."""
from datetime import date, datetime
import json
import math
from pathlib import Path
import re
from urllib.request import Request, urlopen

from lxml import html

BASE = "https://www.federalreserve.gov/monetarypolicy/"
SOURCE = Path(__file__).with_name("okun-sep.json")


def download(url):
    request = Request(url, headers={"User-Agent": "econheatmap.org (public economic data)"})
    with urlopen(request, timeout=20) as response:
        return response.read()


def latest_release(calendar):
    releases = []
    for href in html.fromstring(calendar).xpath("//a/@href"):
        match = re.fullmatch(r"(?:https://www\.federalreserve\.gov)?/monetarypolicy/fomcprojtabl(\d{8})\.htm", href)
        if match:
            releases.append(datetime.strptime(match[1], "%Y%m%d").date())
    if not releases:
        raise ValueError("No SEP projection tables on the Fed calendar")
    return max(releases)


def parse_medians(content, release):
    doc = html.fromstring(content)
    if f"{release:%B} {release.day}, {release.year}" not in doc.xpath("string(//title)"):
        raise ValueError("Unexpected SEP release date")
    rows = doc.xpath("(//table)[1]//tr")
    cells = [[cell for cell in tr.xpath("./th|./td")] for tr in rows]
    labels = [[" ".join(cell.text_content().split()) for cell in row] for row in cells]
    if len(labels)<5 or labels[0][0]!="Variable" or not labels[0][1].startswith("Median"):
        raise ValueError("Unexpected SEP Table 1 header")
    width = int(cells[0][1].get("colspan", "0"))
    years = [release.year + i for i in range(width-1)]
    if width not in (4,5) or labels[1][:width] != [*map(str, years), "Longer run"]:
        raise ValueError("Unexpected years in SEP Table 1")
    def medians(label, low, high):
        row, = [r for r in labels if r and r[0]==label]
        values = [float(v.replace("−", "-")) for v in row[1:1+width]]
        if len(values)!=width or not all(math.isfinite(v) and low<v<high for v in values):
            raise ValueError(f"Invalid median {label}")
        return values

    growth = medians("Change in real GDP", -100, 100)
    unemployment = medians("Unemployment rate", 0, 100)
    return {"date": release.isoformat(), "years": years, "growth": growth[:-1],
            "unemployment": unemployment[:-1], "longG": growth[-1], "longU": unemployment[-1]}


def refresh(path=SOURCE, fetch=download):
    release = latest_release(fetch(BASE+"fomccalendars.htm"))
    if path.exists() and release <= date.fromisoformat(json.loads(path.read_bytes())["date"]):
        print("Latest published SEP already saved.")
        return
    medians = parse_medians(fetch(BASE+f"fomcprojtabl{release:%Y%m%d}.htm"), release)
    path.write_text(json.dumps(medians, indent=2, allow_nan=False)+"\n", encoding="utf-8", newline="\n")
    print(f"Updated SEP medians for {release}.")


if __name__ == "__main__":
    refresh()
