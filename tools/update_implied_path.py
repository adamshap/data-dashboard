"""Annual New York Fed ACM forwards and Treasury bills adjusted with SF Fed premiums."""
import csv
import json
import math
import sys
from datetime import datetime
from pathlib import Path
from urllib.request import urlopen

import xlrd

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "automation"))
from source_download import retry_read

ACM = "https://www.newyorkfed.org/medialibrary/media/research/data_indicators/ACMTermPremium.xls"
SF_MODEL = "https://www.frbsf.org/wp-content/uploads/FRBSF_Term_Model_Data.xlsx"
BILL_ARCHIVE = "https://home.treasury.gov/system/files/276/bill-rates-2002-2024.csv"
BILL_YEAR = ("https://home.treasury.gov/resource-center/data-chart-center/interest-rates/"
             "daily-treasury-rates.csv/{year}/all?type=daily_treasury_bill_rates"
             "&field_tdr_date_value={year}&page&_format=csv")
EFFR = "https://markets.newyorkfed.org/api/rates/unsecured/effr/last/30.json"
OUT = Path(__file__).resolve().parents[1]/"assets/implied-path.json"


def bill_premiums(raw):
    """Read SF Fed premiums only. Their fitted yield curve excludes Treasury bills."""
    from io import BytesIO
    from openpyxl import load_workbook
    book = load_workbook(BytesIO(raw), read_only=True, data_only=True)
    def series(sheet, prefix):
        ws = book[sheet]
        # The source workbook reports A1:A1 as its dimensions.
        ws.reset_dimensions()
        rows = iter(ws.values)
        header = next(rows)
        columns = [header.index(prefix + term) for term in ("03MO", "06MO")]
        values = {}
        for row in rows:
            day = row[0].date().isoformat()
            rates = tuple(row[i] for i in columns)
            if (day in values or not all(isinstance(r, (int, float)) and math.isfinite(r)
                                         and abs(r) < 1 for r in rates)):
                raise ValueError(f"Invalid SF Fed data for {day}")
            values[day] = rates
        return values
    try:
        yields = series("Observed Treasury Yields", "OBSYLD")
        premia = series("Observed Term Premium", "OTERMP")
        expected = series("Observed Average Expected Rate", "OAVGEXP")
    finally:
        book.close()
    if not expected or min(expected) != "1998-01-02" or set(expected) != set(premia):
        raise ValueError("Incomplete SF Fed history")
    for day in expected:
        # Compare before rounding, allowing for the precision of the source sheets.
        if day not in yields or day not in premia or any(
                abs(y - p - r) > 1e-8 for y, p, r in zip(yields[day], premia[day], expected[day])):
            raise ValueError(f"SF Fed yields and premiums disagree on {day}")
    return premia


def treasury_bills(raw):
    quotes = {}
    for row in csv.DictReader(raw.decode("utf-8-sig").splitlines()):
        stamp = row["Date"].strip()
        day = datetime.strptime(stamp, "%m/%d/%Y" if len(stamp.split("/")[-1]) == 4 else "%m/%d/%y")
        values = [row[f"{term} WEEKS COUPON EQUIVALENT"].strip() for term in (13, 26)]
        if not all(values):
            continue  # No quotation on some holidays in the archive.
        rates = tuple(float(value) / 100 for value in values)
        if not all(math.isfinite(r) and abs(r) < 1 for r in rates):
            raise ValueError(f"Invalid Treasury bill quotes on {stamp}")
        quotes[day.date().isoformat()] = rates
    if not quotes:
        raise ValueError("No Treasury bill quotes")
    return quotes


def bill_rows(premia, quotes):
    """Express each bill's simple annual investment yield as a continuous rate.

    Apply the same-maturity SF premium as a proxy. Both inputs are decimals.
    The chart uses percent and fixed quarter- and half-year horizons.
    """
    result = []
    for day in sorted(premia.keys() & quotes.keys()):
        adjusted = [round(100 * (math.log1p(y * t) / t - p), 7)
                    for y, p, t in zip(quotes[day], premia[day], (0.25, 0.5))]
        result.append([day, *adjusted])
    if not result or result[0][0] != "2002-01-02":
        raise ValueError("Incomplete adjusted Treasury bill history")
    return result


def annual_forwards(yields):
    cumulative = [0] + [n*float(y) for n, y in enumerate(yields, 1)]
    return [b-a for a, b in zip(cumulative, cumulative[1:])]


def verified_forwards(values):
    rates = tuple(map(float, values))
    if len(rates) != 10 or not all(map(math.isfinite, rates)):
        raise ValueError("Incomplete ACM yield curve")
    result = annual_forwards(rates)
    # Each n-year yield must equal the mean of the first n annual forwards.
    def consistent(row):
        return len(row) == len(rates) and all(
            math.isclose(math.fsum(row[:n]) / n, y, rel_tol=1e-12, abs_tol=1e-12)
            for n, y in enumerate(rates, 1))
    if consistent(result):
        return result
    # Equivalent first-difference formula, solely from the same source vintage.
    rebuilt = [rates[0]] + [y + i * (y - rates[i-1]) for i, y in enumerate(rates) if i]
    if not consistent(rebuilt):
        raise ValueError("Inconsistent ACM forwards")
    return rebuilt


def rows(sheet):
    headers = sheet.row_values(0)
    indices = [headers.index(f"ACMRNY{n:02}") for n in range(1, 11)]
    result = []
    for i in range(1, sheet.nrows):
        row = sheet.row_values(i)
        day = datetime.strptime(row[0], "%d-%b-%Y").date().isoformat()
        forward = verified_forwards(row[j] for j in indices)
        if not all(math.isfinite(v) for v in forward) or result and day <= result[-1][0]:
            raise ValueError(day)
        result.append([day, *forward])
    return result


def build(read):
    book = xlrd.open_workbook(file_contents=read(ACM))
    daily = rows(book.sheet_by_name("ACM Daily"))
    monthly = [r[:3] for r in rows(book.sheet_by_name("ACM Monthly"))]
    last = daily[-1]
    if monthly[-1][0][:7] < last[0][:7]:
        monthly.append(last[:3])
    effr = max((r["effectiveDate"], r["percentRate"]) for r in json.loads(read(EFFR))["refRates"]
               if r["type"] == "EFFR" and r["effectiveDate"] <= last[0])
    if monthly[0][0][:4] != "1961" or not math.isfinite(effr[1]):
        raise ValueError("Incomplete NY Fed series")
    return dict(daily=daily, monthly=monthly, effr=effr)


if __name__ == "__main__":
    @retry_read
    def read(url):
        if len(sys.argv) > 1 and sys.argv[1] != "--bills":
            return Path(sys.argv[1 if url == ACM else 2]).read_bytes()
        with urlopen(url, timeout=40) as response:
            return response.read()

    prior = json.loads(OUT.read_bytes()) if OUT.exists() else {}
    if sys.argv[1:2] == ["--bills"]:
        premia = bill_premiums(read(SF_MODEL))
        quotes = treasury_bills(read(BILL_ARCHIVE))
        for year in range(2025, int(max(premia)[:4]) + 1):
            quotes.update(treasury_bills(read(BILL_YEAR.format(year=year))))
        bills = bill_rows(premia, quotes)
        if not prior.get("daily") or (prior.get("bills") and
                not {r[0] for r in prior["bills"]}.issubset(r[0] for r in bills)):
            raise ValueError("Missing path or incomplete adjusted Treasury bill history")
        data = dict(prior, bills=bills)
    else:
        data = build(read)
        if prior and data["daily"][-1][0] < prior["daily"][-1][0]:
            raise ValueError("ACM vintage moved backwards")
        if "bills" in prior:
            data["bills"] = prior["bills"]
    OUT.write_text(json.dumps(data, separators=(",", ":")), encoding="utf8")
