"""Build the public AI-sensitive import breakdown from BEA's IDS0182 archives."""

import argparse
import json
import math
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile

import openpyxl
import requests


ROOT = Path(__file__).resolve().parents[1]
ASSET = ROOT / "assets" / "ai-imports.json"
SOURCE = "https://www.bea.gov/international/detailed-trade-data"
ARCHIVES = ("https://apps.bea.gov/international/zip/IDS0182-Hist.zip",
            "https://apps.bea.gov/international/zip/IDS0182.zip")
SHEET = "Census-based, SA"
MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split()
CODES = {
    "computers": ("M21300",),
    "accessories": ("M21301",),
    "chips": ("M21320",),
    "telecom": ("M21400",),
    "metals": ("M14200", "M14220", "M14240", "M14250", "M14260", "M14290"),
    "goods": ("MGOODS",),
}
REQUIRED = set().union(*CODES.values())


def download(url):
    response = requests.get(url, timeout=(5, 30))
    response.raise_for_status()
    return response.content


def valid_amount(value):
    return type(value) in (int, float) and math.isfinite(value) and value >= 0


def read_imports(archive):
    """Read complete monthly rows in millions. BEA pads codes and future months with spaces."""
    with ZipFile(BytesIO(archive)) as files:
        names = [n for n in files.namelist() if n.lower().endswith(".xlsx")
                 and "imports" in n.lower()]
        if len(names) != 1:
            raise ValueError("Expected one BEA imports workbook")
        book = openpyxl.load_workbook(BytesIO(files.read(names[0])), read_only=True, data_only=True)

    months = {}
    try:
        rows = book[SHEET].iter_rows(values_only=True)
        if next(rows)[0] != "Monthly Imports of Goods, Census-based, SA, in Millions of Dollars":
            raise ValueError("Unexpected BEA basis, adjustment or units")
        if list(next(rows)[:14]) != ["Enduse Code", "Year", *MONTHS]:
            raise ValueError("Unexpected BEA month columns")
        for row in rows:
            code = str(row[0]).strip()
            if code not in REQUIRED:
                continue
            for month, value in enumerate(row[2:14], 1):
                if value is None or (isinstance(value, str) and not value.strip()):
                    continue
                date = f"{row[1]:04d}-{month:02d}"
                values = months.setdefault(date, {})
                if code in values or not valid_amount(value):
                    raise ValueError(f"Invalid or duplicate {code} for {date}")
                values[code] = value
    finally:
        book.close()
    if not months:
        raise ValueError("No BEA imports found")
    for date, values in months.items():
        if missing := REQUIRED.difference(values):
            raise ValueError(f"Missing {sorted(missing)} for {date}")
    return months


def build(historical, current):
    history = read_imports(historical)
    recent = read_imports(current)
    if max(recent) < max(history):
        raise ValueError("Current BEA workbook predates the historical workbook")
    # Current replaces whole months in the overlapping year, including revisions.
    history.update(recent)
    dates = sorted(history)
    result = {"dates": dates}
    for name, codes in CODES.items():
        # BEA reports to the nearest thousand dollars, or six decimals in billions.
        result[name] = [round(math.fsum(history[d][c] for c in codes) / 1000, 6) for d in dates]
    result["sourceUrl"] = SOURCE
    return result


def verify(asset, financial):
    """Require the exact published months and totals, including historical revisions."""
    series, = (s for s in financial["series"] if s["id"] == "ai_sensitive_imports")
    reported = series["rates"]["reported"]
    totals = {d: v for d, v in zip(financial["dates"], reported, strict=True) if v is not None}
    dates = asset["dates"]
    if (not dates or dates != list(totals) or dates[-1] != series["through"]
            or series["unit"] != "usd_billions" or asset["sourceUrl"] != SOURCE):
        raise ValueError("Import detail does not match financial-data.json coverage or units")
    if any(len(asset[key]) != len(dates) for key in CODES):
        raise ValueError("Misaligned import detail")
    for i, date in enumerate(dates):
        if i:
            year, month = map(int, dates[i - 1].split("-"))
            if date != f"{year + month // 12:04d}-{month % 12 + 1:02d}":
                raise ValueError(f"Gap in import history before {date}")
        values = {key: asset[key][i] for key in CODES}
        if not all(valid_amount(v) for v in values.values()):
            raise ValueError(f"Invalid import detail for {date}")
        goods = values.pop("goods")
        total = round(math.fsum(values.values()), 6)
        if not 0 < total < goods or total != totals[date]:
            raise ValueError(f"Import components do not reconcile for {date}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--archives", type=Path, nargs=2, metavar=("HISTORICAL", "CURRENT"),
                      help="Use local copies of the two BEA ZIPs")
    mode.add_argument("--check", action="store_true", help="Verify the saved asset offline")
    args = parser.parse_args()
    financial = json.loads((ROOT / "financial-data.json").read_bytes())
    if args.check:
        asset = json.loads(ASSET.read_bytes())
    elif args.archives:
        asset = build(*(path.read_bytes() for path in args.archives))
    else:
        asset = build(*(download(url) for url in ARCHIVES))
    verify(asset, financial)
    dates = asset["dates"]
    if not args.check:
        content = json.dumps(asset, separators=(",", ":"), allow_nan=False) + "\n"
        previous = ASSET.read_text(encoding="utf-8") if ASSET.exists() else ""
        if previous and json.loads(previous)["dates"][-1] > dates[-1]:
            raise ValueError("Refusing to roll back the latest import month")
        if content != previous:
            ASSET.write_text(content, encoding="utf-8", newline="\n")
    print(f"Verified {len(dates)} monthly AI-sensitive import totals through {dates[-1]}")


if __name__ == "__main__":
    main()
