
"""Build a compact Chart Genie catalog of national CPI-U item indexes."""
from concurrent.futures import ThreadPoolExecutor
from collections import defaultdict
import csv
import gzip
from hashlib import sha256
from io import StringIO
import json
import re

from financial_fiscal import ROOT, fetch

BLS = "https://downloadt.bls.gov/pub/time.series/cu/"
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


def build():
    names = {row["item_code"]: row["item_name"] for row in rows(fetch(BLS + "cu.item"))}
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
    return dict(dates=dates,latest_month=latest,series=data,
                groups=[[group,ids,group] for group,ids in groups.items()])


def main():
    snapshot=build()
    data=(json.dumps(snapshot,ensure_ascii=False,separators=(",",":"),allow_nan=False)+"\n").encode()
    manifest=ROOT/"cpi-detail-manifest.json"
    latest=snapshot["latest_month"]
    if manifest.exists() and json.loads(manifest.read_text(encoding="utf-8"))["through"]>latest:
        raise ValueError("National CPI files are older than the published catalog")
    (ROOT/"cpi-detail-data.json.gz").write_bytes(gzip.compress(data,mtime=0))
    manifest.write_text(json.dumps(dict(version=sha256(data).hexdigest()[:16],through=latest))+"\n",encoding="utf-8")
    print(f"CPI detail: {len(snapshot['series'])} item indexes through {latest}")


if __name__=="__main__":
    main()
