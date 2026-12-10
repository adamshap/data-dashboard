"""Collect dated US first prints from the economic calendar's Actual column."""
from datetime import datetime, timezone
import html
import json
import math
from pathlib import Path
import re

import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

ARCHIVE = Path(__file__).with_name("pce-first-releases.json")
BASE = "https://www.mql5.com/en/economic-calendar/united-states/"
SERIES = {"headline":"pce-price-index-mm", "core":"core-pce-price-index-mm",
          "cpi":"consumer-price-index-mm",
          "core_cpi":"consumer-price-index-ex-food-energy-mm", "ppi":"producer-price-index-mm",
          "ppi_ex_food_energy":"producer-price-index-ex-food-energy-mm"}


def extract(page):
    result = {}
    for block in page.split('<div class="event-table-history__item">')[1:]:
        stamp = re.search(r'event-table-history__date" data-date="(\d+)"', block)
        reference = re.search(r'event-table-history__period">([A-Za-z]{3} \d{4})<', block)
        actual = re.search(r'<div class="event-table-history__actual[^"]*">\s*<span[^>]*>\s*([+−-]?[\d.]+)%', html.unescape(block))
        if not (stamp and reference and actual):
            continue
        month = datetime.strptime(reference[1], "%b %Y").strftime("%Y-%m")
        day = datetime.fromtimestamp(int(stamp[1])/1000,timezone.utc).date().isoformat()
        value = float(actual[1].replace("−","-"))
        if not math.isfinite(value) or day[:7] <= month:
            raise ValueError(f"Invalid release for {month}")
        if month not in result or day < result[month][0]:
            result[month] = [day,value]
    return result


def main():
    previous = json.loads(ARCHIVE.read_bytes()) if ARCHIVE.exists() else {}
    updated = {}
    with requests.Session() as session:
        session.mount("https://",HTTPAdapter(max_retries=Retry(total=3,backoff_factor=1,status_forcelist=[429,502,503,504])))
        for key, slug in SERIES.items():
            url = BASE+slug
            observations = dict(previous.get(key,{}).get("observations",{}))
            for page in range(1,21):
                response = session.get(url if page==1 else url+"/history",
                                       params={} if page==1 else {"page":page},timeout=30)
                response.raise_for_status()
                found = extract(response.text)
                if not found:
                    raise ValueError(f"No published readings for {slug}, page {page}")
                new = {m:r for m,r in found.items() if m not in observations and m >= ("2014-01" if key.startswith("ppi") else "2007-01")}
                observations.update(new)
                if not new or (key in previous and min(found) <= max(previous[key]["observations"])):
                    break
            if len(observations)<100:
                raise ValueError(f"Insufficient release history for {key}")
            updated[key] = {"source":url,"observations":observations}
            print(key,len(observations), max(observations), flush=True)
    temp = ARCHIVE.with_suffix(".tmp")
    temp.write_text(json.dumps(updated,separators=(",",":"),sort_keys=True)+"\n", encoding="utf-8")
    temp.replace(ARCHIVE)


if __name__ == "__main__":
    main()
