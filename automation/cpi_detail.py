
"""Build a compact Chart Genie catalog of national CPI-U item indexes."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from collections import defaultdict
import csv
import gzip
from hashlib import sha256
from io import BytesIO, StringIO
import json
import os
import re
from urllib.request import Request, urlopen
from zipfile import ZipFile

from openpyxl import load_workbook

from financial_fiscal import ROOT, fetch

BLS = "https://downloadt.bls.gov/pub/time.series/cu/"
WEIGHTS = "https://blsmon1.bls.gov/cpi/tables/relative-importance/"
EXCLUSION_START = 2011
EXCLUSION_RATES = {"year": (12, 1), "monthly": (1, 1), "annualized": (1, 12),
                   "three": (3, 4), "six": (6, 2)}
OFFICIAL_EXCLUSIONS = {
    "SA0L1": "Food", "SA0LE": "Energy", "SA0L1E": "Food and energy",
    "SA0L2": "Shelter", "SA0L5": "Medical care",
    "SA0L12": "Food and shelter", "SA0L12E": "Food, shelter, and energy",
    "SA0L12E4": "Food, shelter, energy, and used cars and trucks",
}
PARTS = {
    "1.AllItems": "All items",
    "2.Summaries": "Special aggregates",
    "11.USFoodBeverage": "Food and beverages",
    "12.USHousing": "Housing",
    "13.USApparel": "Apparel",
    "14.USTransportation": "Transportation",
    "15.USMedical": "Medical care",
    "16.USRecreation": "Recreation",
    "17.USEducationAndCommunication": "Education and communication",
    "18.USOtherGoodsAndServices": "Other goods and services",
    "20.USCommoditiesServicesSpecial": "Commodities and services",
}


def rows(raw):
    reader = csv.DictReader(StringIO(raw.decode("utf-8-sig")), delimiter="\t")
    for record in reader:
        yield {key.strip(): (value or "").strip() for key, value in record.items() if key is not None}


def weight_key(name):
    return re.sub(r"[^a-z0-9]", "", name.casefold())


def weight_table(rows, year):
    weights, ambiguous = {}, set()
    for name, value in rows:
        if not isinstance(name, str) or not isinstance(value, (int, float)):
            continue
        key = weight_key(name)
        if key in weights and weights[key] != value:
            ambiguous.add(key)
        weights[key] = value
    if weights.get("allitems") != 100 or len(weights) < 100:
        raise ValueError(f"Unexpected format for {year} BLS CPI-U weights")
    return {key: value for key, value in weights.items() if key not in ambiguous}


def december_weights(year):
    workbook = load_workbook(BytesIO(fetch(f"{WEIGHTS}{year}.xlsx")), read_only=True, data_only=True)
    try:
        return weight_table(workbook.worksheets[0].iter_rows(min_col=2, max_col=3, values_only=True), year)
    finally:
        workbook.close()


def historical_weights(years):
    with ZipFile(BytesIO(fetch(f"{WEIGHTS}ri-archive-2010-2019.zip"))) as archive:
        for year in years:
            text = archive.read(f"2010-2019_RI_archive/{year}.txt").decode("cp1252")
            entries = re.findall(r"^ *(\S.*?)(?:\.{2,}| {2,})[ \t]+(\d*\.\d+)[ \t]+(?:\d*\.\d+|[-–])", text, re.M)
            yield year, weight_table(((label, float(value)) for label, value in entries), year)


def expenditure_paths(items):
    """Read the main CPI expenditure tree from BLS display order and indentation."""
    paths, stack = {}, []
    for item in sorted(items, key=lambda row: int(row["sort_sequence"])):
        code = item["item_code"]
        if code in {"SA0", "AA0"}:
            continue
        if code == "SA0L5":  # First cross-cutting aggregate after the main tree.
            break
        depth = int(item["display_level"])
        stack = stack[:depth] + [code]
        paths[code] = [stack]
    # Display indentation places a few published groups next to overlapping indexes.
    for path, in paths.values():
        if "SAF116" in path:
            path.remove("SAF1")  # Alcoholic beverages is outside Food.
        if "SEFF" in path or "SEFF02" in path:
            path.remove("SAF11211")  # Poultry is outside Meats.
            if "SEFF02" in path:
                path.insert(path.index("SEFF02"), "SEFF")
        if "SEEE" in path:
            path.insert(path.index("SEEE"), "SAE21")
    # Energy covers fuel oil and other fuels, energy services, and motor fuel.
    paths["SA0E"] = [paths[code][0] for code in ("SEHE", "SEHF", "SETB")]
    paths["SACE"] = [paths[code][0] for code in ("SEHE", "SETB")]
    return paths


def rate_paths(dates, prices):
    return {f"exclusion_{rate}": [
        round(100 * ((prices[day] / prices[dates[i-lag]]) ** annualize - 1), 6)
        if i >= lag and day in prices and dates[i-lag] in prices else None
        for i, day in enumerate(dates)
    ] for rate, (lag, annualize) in EXCLUSION_RATES.items()}


def remaining_index(dates, total, item, weights):
    """Price-update each December weight and link remaining-basket relatives at December."""
    index = {}
    for year, weight in sorted(weights.items()):
        anchor = f"{year}-12"
        if anchor not in total or anchor not in item:
            continue
        if anchor not in index:
            index.clear()
        link = index.get(anchor, 100.)
        index[anchor] = link
        for day in dates:
            if day[:4] != str(year+1) or day not in total or day not in item:
                continue
            relative = (total[day]/total[anchor] - weight * item[day]/item[anchor]) / (1-weight)
            if relative > 0:
                index[day] = link * relative
    return index


def add_exclusions(series, dates, points, latest, paths):
    weights = dict(historical_weights(range(EXCLUSION_START, 2020)))
    by_year = range(2020, int(latest[:4]))
    with ThreadPoolExecutor(max_workers=6) as pool:
        weights.update(zip(by_year, pool.map(december_weights, by_year)))
    total = points["CUUR0000SA0"]
    for row in series:
        code = row["code"][8:]
        history = points.get("CUUR0000"+code, {})
        if code == "SA0":
            row["rates"]["exclusion_nsa"] = [total.get(day) for day in dates]
        if code in OFFICIAL_EXCLUSIONS:
            row["exclusion_category"] = OFFICIAL_EXCLUSIONS[code]
            row["exclusion_official"] = True
            row["rates"].update(rate_paths(dates, history))
            continue
        key = weight_key(row["price_category"])
        available = {year: table[key]/100 for year, table in weights.items()
                     if 0 < table.get(key, 0) < 100}
        if int(latest[:4])-1 not in available or len(history)<13:
            continue
        result = rate_paths(dates, remaining_index(dates, total, history, available))
        if not any(value is not None for value in result["exclusion_year"]):
            continue
        row["exclusion_category"] = row["price_category"]
        row["rates"].update(result)
        if code in paths:
            row["exclusion_paths"] = paths[code]
            row["exclusion_weights"] = available
            row["rates"]["exclusion_nsa"] = [history.get(day) for day in dates]
    new_vehicles = next(row["rates"] for row in series if row["id"]=="cpi_detail_seta01")
    if (new_vehicles.get("exclusion_monthly", [None])[-1] is None
            or not any(value is not None for value in new_vehicles.get("exclusion_year", [])[-3:])):
        raise ValueError("CPI excluding new vehicles is missing through the latest CPI release")


def latest_api_points(codes, expected):
    """Supplement stale bulk archives with the official release-month indexes."""
    year, month = expected.split("-")
    key = os.environ.get("BLS_API_KEY")
    size = 50 if key else 25
    cache_path = ROOT/"automation"/"cpi-detail-release-cache.json"
    cached = json.loads(cache_path.read_bytes()) if cache_path.exists() else {}
    prices = cached.get("prices", {}) if cached.get("month") == expected else {}
    ordered = sorted(codes - prices.keys())
    for start in range(0, len(ordered), size):
        batch = ordered[start:start+size]
        payload = dict(seriesid=batch, startyear=year, endyear=year)
        if key:
            payload["registrationkey"] = key
        request = Request("https://api.bls.gov/publicAPI/v2/timeseries/data/",
                          data=json.dumps(payload).encode(), headers={"Content-Type": "application/json"})
        with urlopen(request, timeout=30) as response:
            result = json.load(response)
        series = result.get("Results", {}).get("series", [])
        if result.get("status") != "REQUEST_SUCCEEDED" or {item["seriesID"] for item in series} != set(batch):
            raise ValueError(f"BLS CPI detail API batch {start//size+1}: {result.get('status')} "
                             f"({len(series)} of {len(batch)} series); {result.get('message', [])}")
        for item in series:
            for row in item["data"]:
                if row["year"] == year and row["period"] == "M"+month and re.fullmatch(r"\d+(?:\.\d+)?", row["value"]):
                    prices[item["seriesID"]] = float(row["value"])
        cache_path.parent.mkdir(parents=True, exist_ok=True)
        pending = cache_path.with_suffix(".tmp")
        pending.write_text(json.dumps(dict(month=expected, prices=prices), sort_keys=True)+"\n",encoding="utf-8")
        pending.replace(cache_path)
    return {code: prices[code] for code in codes & prices.keys()}


def build(expected=""):
    items = list(rows(fetch(BLS + "cu.item")))
    names = {row["item_code"]: row["item_name"] for row in items}
    meta = {row["series_id"]: row for row in rows(fetch(BLS + "cu.series"))
            if re.fullmatch(r"CU[SU]R0000[A-Z0-9]+", row["series_id"])}
    points = defaultdict(dict)
    labels = {}
    with ThreadPoolExecutor(max_workers=5) as pool:
        data_files = pool.map(fetch, [BLS + "cu.data." + part for part in PARTS])
        for group, raw in zip(PARTS.values(), data_files):
            for row in rows(raw):
                code, period = row["series_id"], row["period"]
                if code not in meta or not re.fullmatch(r"M(?:0[1-9]|1[0-2])", period):
                    continue
                value = row["value"]
                if not re.fullmatch(r"\d+(?:\.\d+)?", value):
                    continue
                points[code][row["year"] + "-" + period[1:]] = float(value)
                labels.setdefault(code, group)
    latest = max(points["CUSR0000SA0"])
    by_item = defaultdict(list)
    for code, values in points.items():
        if len(values) >= 2:
            by_item[meta[code]["item_code"]].append(code)
    chosen = [max(codes, key=lambda code: (max(points[code]), code[2]=="S")) for codes in by_item.values()]
    if expected > latest:
        active = {code for code in chosen if latest in points[code]}
        codes = active | {"CUUR0000"+code[8:] for code in active if latest in points.get("CUUR0000"+code[8:], {})}
        for code, value in latest_api_points(codes, expected).items():
            points[code][expected] = value
        if expected not in points["CUSR0000SA0"] or expected not in points["CUUR0000SA0"]:
            raise ValueError(f"BLS has not published the national CPI indexes for {expected}")
        latest = expected
        chosen = [max(codes, key=lambda code: (max(points[code]), code[2]=="S")) for codes in by_item.values()]
    if len(chosen) < 250 or not any(code.endswith("SETB01") for code in chosen):
        raise ValueError("Incomplete national CPI index catalog")
    start = min(min(points[code]) for code in chosen)
    start_y, start_m = map(int, start.split("-"))
    end_y, end_m = map(int, latest.split("-"))
    dates = [f"{n//12:04d}-{n%12+1:02d}" for n in range(start_y*12+start_m-1, end_y*12+end_m)]
    data = []
    groups = defaultdict(list)
    for code in sorted(chosen, key=lambda key: (labels[key],names.get(meta[key]["item_code"],key))):
        info = meta[code]
        label = names.get(info["item_code"],info["series_title"].split(" in U.S. city average")[0])
        group=labels[code]
        id="cpi_detail_"+info["item_code"].lower()
        adjustment="Seasonally adjusted" if code[2]=="S" else "Not seasonally adjusted"
        unit="Index ("+(info["base_period"].replace("=100"," = 100") or "BLS reference period")+")"
        data.append(dict(id=id,name=label+" (CPI)",provider_name=info["series_title"],price_category=label,
                         group=group,family=group,source="BLS CPI-U",code=code,
                         source_url="https://data.bls.gov/timeseries/"+code,unit="index_level",horizon=unit,
                         level_unit=unit,measure_type="cpi_detail",frequency="Monthly",chart_only=True,
                         seasonal_adjustment="SA" if code[2]=="S" else "NSA",
                         definition=f"U.S. city average, CPI-U. {adjustment}. {unit}.",
                         through=max(points[code]),rates={"reported":[points[code].get(day) for day in dates]}))
        groups[group].append(id)
    add_exclusions(data, dates, points, latest, expenditure_paths(items))
    return dict(dates=dates,latest_month=latest,series=data,
                groups=[[group,ids,group] for group,ids in groups.items()])


def main(expected=""):
    snapshot=build(expected)
    data=(json.dumps(snapshot,ensure_ascii=False,separators=(",",":"),allow_nan=False)+"\n").encode()
    manifest=ROOT/"cpi-detail-manifest.json"
    latest=snapshot["latest_month"]
    if manifest.exists() and json.loads(manifest.read_text(encoding="utf-8"))["through"]>latest:
        raise ValueError("National CPI files are older than the published catalog")
    (ROOT/"cpi-detail-data.json.gz").write_bytes(gzip.compress(data,mtime=0))
    manifest.write_text(json.dumps(dict(version=sha256(data).hexdigest()[:16],through=latest))+"\n",encoding="utf-8")
    print(f"CPI detail: {len(snapshot['series'])} item indexes through {latest}")


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--expected", default="")
    main(parser.parse_args().expected)
