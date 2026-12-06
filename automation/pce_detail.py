"""BEA Table 2.4 detail and the inputs for Chart Genie's PCE exclusions."""
import argparse
from collections import defaultdict
from math import isfinite
from datetime import datetime
from hashlib import sha256
from io import BytesIO
from pathlib import Path
import gzip
import json
import re

ROOT = Path(__file__).resolve().parents[1]

BOOK = "https://apps.bea.gov/national/Release/XLS/Underlying/Section2All_xls.xlsx"
SOURCE = "https://www.bea.gov/itable/national-gdp-and-personal-income"
MEASURES = {
    "price": ("04", "Prices", "Index (2017 = 100)"),
    "nominal": ("05", "Nominal spending", "Billions of current dollars, SAAR"),
    "real": ("06", "Real spending", "Billions of chained 2017 dollars, SAAR"),
}
RATES = {"monthly": (1, 1), "annualized": (1, 12), "three": (3, 4), "six": (6, 2), "year": (12, 1)}
PLAIN = {
    1: ("total pce", "personal consumption expenditures"),
    374: ("core", "core pce", "excluding food and energy"),
}
GENERAL = {
    "DHLCRG": ("health", "medical"),
    "DIFSRG": ("finance", "financial services", "finance and insurance"),
    "DFXARG": ("food", "groceries", "grocery", "food at home"),
    "DDURRG": ("durables",),
    "DNDGRG": ("nondurables",),
    "DGASRG": ("gasoline", "gas", "motor fuel"),
    "DNPVRG": ("used vehicles", "used cars"),
    "DHSGRG": ("housing", "shelter"),
    "DTENRG": ("rent", "tenant rent"),
    "DOWNRG": ("imputed rent", "owners equivalent rent"),
    "DNRGRG": ("energy", "energy prices"),
    "DTRSRG": ("transportation", "transport"),
    "DFSARG": ("restaurants", "food services and accommodation"),
}
GROUP_BY_CODE = {"DDURRG": "Durable goods", "DNDGRG": "Nondurable goods", "DSERRG": "Services",
                 "DHUTRG": "Housing and utilities", "DHLCRG": "Health care", "DTRSRG": "Transportation services",
                 "DRCARG": "Recreation services", "DFSARG": "Food services and accommodations",
                 "DIFSRG": "Financial services and insurance", "DOTSRG": "Other services",
                 "DNPIRG": "Nonprofit institutions"}


def read_table(sheet, quarterly=False):
    rows = list(sheet.iter_rows(values_only=True))
    published = datetime.strptime(rows[4][0].split("Data published ", 1)[1], "%B %d, %Y").date().isoformat()
    columns = [(i, val) for i, val in enumerate(rows[7]) if isinstance(val, str) and
               re.fullmatch(r"\d{4}Q[1-4]" if quarterly else r"\d{4}M(?:0[1-9]|1[0-2])", val)]
    dates = [f"{val[:4]}-{int(val[-1])*3:02d}" if quarterly else val.replace("M", "-") for _, val in columns]
    if not dates or len(dates) != len(set(dates)):
        raise ValueError(f"Invalid BEA dates in {sheet.title}")
    catalog = {}
    parents = []
    for row in rows[8:]:
        line, label, code = row[:3]
        if not str(line).isdigit() or not isinstance(label, str):
            continue
        line = int(line)
        indent = len(label) - len(label.lstrip())
        label = re.sub(r"\s*(?:\(\d+\)|\\\d+\\)\s*$", "", label.strip())
        label = re.sub(r"\s*\((?:[\d,\s]+and\s+)?part of \d+\)$", "", label, flags=re.I)
        if line <= 368:
            while parents and parents[-1][0] >= indent:
                parents.pop()
            ancestors = [item[1] for item in parents]
            parents.append((indent, line))
        else:
            ancestors = []
        values = {day: row[i] for (i, _), day in zip(columns, dates)
                  if isinstance(row[i], (int, float)) and isfinite(row[i])}
        catalog[line] = dict(label=label, code=code, ancestors=ancestors, values=values)
    return catalog, dates, published


def aliases(label, kind):
    label = label.strip()
    if kind == "price":
        return [f"{label} prices", f"{label} inflation", f"{label} PCE inflation", f"PCE prices for {label}",
                f"{label} price index", f"PCE price index for {label}"]
    if kind == "real":
        return [f"real {label} spending", f"real spending on {label}", f"real {label}", f"real PCE for {label}",
                f"inflation-adjusted spending on {label}"]
    return [f"nominal {label} spending", f"nominal spending on {label}", f"nominal {label}",
            f"{label} spending", f"spending on {label}", f"PCE spending on {label}"]


def rate_values(values, horizons=RATES):
    result = {}
    for rate, (lag, exponent) in horizons.items():
        result[rate] = [
            round(((value / values[i-lag]) ** exponent - 1) * 100, 7)
            if i >= lag and value is not None and value > 0 and values[i-lag] is not None
            and values[i-lag] > 0 and all(v is not None and v > 0 for v in values[i-lag:i])
            else None for i, value in enumerate(values)]
    return result


def label_row(label, kind):
    if kind == "price":
        return label + " prices (PCE)"
    return label + " spending (" + ("real PCE)" if kind == "real" else "nominal PCE)")


def build(raw):
    from openpyxl import load_workbook

    book = load_workbook(BytesIO(raw), read_only=True, data_only=True)
    tables = {}
    try:
        for kind, (suffix, _, _) in MEASURES.items():
            tables[(kind, "monthly")] = read_table(book["U204" + suffix + "-M"])
            tables[(kind, "quarterly")] = read_table(book["U204" + suffix + "-Q"], True)
    finally:
        book.close()
    price, dates, published = tables[("price", "monthly")]
    if len({entry[2] for entry in tables.values()}) != 1:
        raise ValueError("The BEA detail tables have inconsistent release dates")
    group_keys = {line: GROUP_BY_CODE[row["code"]] for line, row in price.items() if row["code"] in GROUP_BY_CODE and line < 369}
    groups = defaultdict(list)
    public = []
    for kind, (suffix, title, unit) in MEASURES.items():
        rows, _, _ = tables[(kind, "monthly")]
        quarters, _, _ = tables[(kind, "quarterly")]
        for line, row in rows.items():
            quarter_row = quarters.get(line, {})
            monthly_values, quarterly_values = row["values"], quarter_row.get("values", {})
            if not monthly_values and not quarterly_values:
                continue
            baselabel = row["label"]
            names = [baselabel, *PLAIN.get(line, ()), *GENERAL.get(price.get(line, {}).get("code"), ())]
            id = f"pce_detail_{kind}_{line}"
            ancestors = price.get(line, {}).get("ancestors", [])
            group = next((group_keys[key] for key in reversed([*ancestors, line]) if key in group_keys),
                         "Other aggregates" if line >= 369 else "Main aggregates")
            if kind != "price":
                monthly_values = {date: value / 1000 for date, value in monthly_values.items()}
                quarterly_values = {date: value / 1000 for date, value in quarterly_values.items()}
            quarterly_native = not monthly_values
            values = monthly_values or quarterly_values
            levels = [values.get(date) for date in dates]
            signed = kind != "price" and any(v <= 0 for v in values.values())
            published_basis = "BEA NIPA Table 2.4." + suffix[-1] + "U."
            item = dict(id=id, name=label_row(baselabel, kind), provider_name=baselabel,
                        source="BEA · Detailed PCE", source_url=SOURCE, code=row["code"], group=f"{title} · {group}",
                        family=title, frequency="Quarterly" if quarterly_native else "Monthly",
                        measure_type="pce_detail", detail_kind=kind, detail_line=line, detail_label=baselabel,
                        detail_ancestors=ancestors, chart_only=True,
                        price_basis="Nominal" if kind=="nominal" else "Real" if kind=="real" else "Price index",
                        unit="usd_billions" if signed else "percent", horizon=unit if signed else None,
                        level_unit=unit, through=max(values), source_release_date=published,
                        aliases=list(dict.fromkeys(alias for name in names for alias in aliases(name,kind))),
                        definition=f"{published_basis} {unit}. BEA published observations.", levels=levels)
            if quarterly_values and not quarterly_native:
                item["quarterly"] = dict(levels=[quarterly_values.get(day) for day in dates],
                                         through=max(quarterly_values), aggregation="BEA published quarterly levels")
            groups[item["group"]].append(id)
            public.append(item)
    if len(public)<1100 or not {"pce_detail_price_374","pce_detail_nominal_374","pce_detail_real_115"} <= {s["id"] for s in public}:
        raise ValueError("Incomplete PCE detail catalog")
    return dict(dates=dates,bea_through=dates[-1],latest_month=dates[-1],bea_release_date=published,series=public,
                groups=[[name,ids,name.split(" · ")[0]] for name,ids in groups.items()])


def add_rates(snapshot):
    """Expand published levels during deployment to keep Git snapshots small."""
    quarterly_rates = {"three": (1, 4), "six": (2, 2), "year": (4, 1)}
    quarter_indices = [i for i, day in enumerate(snapshot["dates"]) if int(day[-2:]) % 3 == 0]

    def quarterly(levels, signed):
        if signed:
            return {"reported": levels}
        rates = rate_values([levels[i] for i in quarter_indices], quarterly_rates)
        mapped = {rate: dict(zip(quarter_indices, values)) for rate, values in rates.items()}
        return {rate: [values.get(i) for i in range(len(levels))] for rate, values in mapped.items()}

    for item in snapshot["series"]:
        levels = item["levels"]
        signed = item["unit"] == "usd_billions"
        if item["frequency"] == "Quarterly":
            item["rates"] = quarterly(levels, signed)
        else:
            item["rates"] = {"reported": levels} if signed else rate_values(levels)
        if "quarterly" in item:
            q = item["quarterly"]
            q["rates"] = quarterly(q["levels"], signed)
    return snapshot


def main():
    from financial_fiscal import fetch

    p = argparse.ArgumentParser()
    p.add_argument("--workbook", type=Path)
    args = p.parse_args()
    snapshot = build(args.workbook.read_bytes() if args.workbook else fetch(BOOK))
    raw = (json.dumps(snapshot, ensure_ascii=False, separators=(",", ":"), allow_nan=False) + "\n").encode()
    version = sha256(raw).hexdigest()[:16]
    manifest = dict(version=version, bea_through=snapshot["bea_through"])
    previous = ROOT / "pce-detail-manifest.json"
    if previous.exists() and snapshot["bea_through"] < json.loads(previous.read_text(encoding="utf-8"))["bea_through"]:
        raise ValueError("BEA detail workbook is older than the published snapshot")
    for filename, content in [("pce-detail-data.json.gz", gzip.compress(raw, mtime=0)),
                              ("pce-detail-manifest.json", (json.dumps(manifest,separators=(",", ":"))+"\n").encode())]:
        path = ROOT / filename
        if not path.exists() or path.read_bytes() != content:
            temp = path.with_suffix(".tmp")
            temp.write_bytes(content)
            temp.replace(path)
    print(f"PCE detail: {len(snapshot['series'])} published series through {snapshot['bea_through']}")


if __name__ == "__main__":
    main()
