"""Annual New York Fed ACM forwards and Treasury bills adjusted with SF Fed premiums."""
import csv
import json
import math
import sys
from datetime import date, datetime, timezone
from pathlib import Path
from tempfile import NamedTemporaryFile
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


def _unique_column(headers, name, source):
    if headers.count(name) > 1:
        raise ValueError(f"Duplicate {source} column: {name}")
    return headers.index(name)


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
        columns = [_unique_column(header, prefix + term, "SF Fed") for term in ("03MO", "06MO")]
        values = {}
        for row in rows:
            day = row[0].date().isoformat()
            rates = tuple(row[i] for i in columns)
            if (day in values or not all(type(r) in (int, float) and math.isfinite(r)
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
    reader = csv.DictReader(raw.decode("utf-8-sig").splitlines())
    fields = reader.fieldnames or []
    # DictReader silently uses the final occurrence of a repeated column.
    required = ["Date", *(f"{weeks} WEEKS {kind}" for weeks in (13, 26)
                          for kind in ("COUPON EQUIVALENT", "BANK DISCOUNT"))]
    for name in required:
        if name not in fields:
            raise ValueError(f"Missing Treasury bill column: {name}")
        if fields.count(name) > 1:
            raise ValueError(f"Duplicate Treasury bill column: {name}")
    for row in reader:
        if any(row[name] is None for name in required):
            raise ValueError(f"Truncated Treasury bill row {reader.line_num}")
        stamp = row["Date"].strip()
        day = datetime.strptime(stamp, "%m/%d/%Y" if len(stamp.split("/")[-1]) == 4 else "%m/%d/%y")
        values = [row[f"{term} WEEKS COUPON EQUIVALENT"].strip() for term in (13, 26)]
        if not any(values) and not any(row[f"{term} WEEKS BANK DISCOUNT"].strip() for term in (13, 26)):
            continue  # No quotation on some holidays in the archive.
        if not all(values) or day.date().isoformat() in quotes:
            raise ValueError(f"Missing or duplicate Treasury bill quotes on {stamp}")
        rates = tuple(float(value) / 100 for value in values)
        if not all(math.isfinite(r) and abs(r) < 1 for r in rates):
            raise ValueError(f"Invalid Treasury bill quotes on {stamp}")
        # Independently check the investment yield against the bank-discount
        # quote. Allow for rounding and the actual days to maturity.
        for weeks, rate in zip((13, 26), rates):
            discount = float(row[f"{weeks} WEEKS BANK DISCOUNT"]) / 100
            check = discount * 365 / (360 - discount * weeks * 7)
            if not math.isclose(rate, check, abs_tol=0.0005):
                raise ValueError(f"Inconsistent {weeks}-week Treasury bill on {stamp}")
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
    indices = [_unique_column(headers, f"ACMRNY{n:02}", "ACM yield") for n in range(1, 11)]
    result = []
    for i in range(1, sheet.nrows):
        row = sheet.row_values(i)
        day = datetime.strptime(row[0], "%d-%b-%Y").date().isoformat()
        forward = verified_forwards(row[j] for j in indices)
        if not all(math.isfinite(v) for v in forward) or result and day <= result[-1][0]:
            raise ValueError(day)
        result.append([day, *forward])
    return result


def adjusted_bills(read):
    premia = bill_premiums(read(SF_MODEL))
    quotes = treasury_bills(read(BILL_ARCHIVE))
    for year in range(2025, int(max(premia)[:4]) + 1):
        annual = treasury_bills(read(BILL_YEAR.format(year=year)))
        if any(not day.startswith(f"{year}-") for day in annual):
            raise ValueError(f"Wrong Treasury bill vintage for {year}")
        if quotes.keys() & annual.keys():
            raise ValueError(f"Duplicate Treasury bill quotes across sources for {year}")
        quotes.update(annual)
    return bill_rows(premia, quotes)


def align_path(daily, monthly, bills, observations):
    # The NY and SF Fed models, bills and overnight rate can arrive on different
    # schedules. Never attach a newer (or older) funds marker to the latest path.
    today = datetime.now(timezone.utc).date().isoformat()

    def check_date(stamp, source):
        if not isinstance(stamp, str) or stamp > today or date.fromisoformat(stamp).isoformat() != stamp:
            raise ValueError(f"Invalid {source} date: {stamp}")

    # The reverse search and the chart both require strictly increasing dates.
    for name, series, width in (("daily", daily, 10), ("monthly", monthly, 2), ("bills", bills, 2)):
        previous = None
        for stamp, *rates in series:
            check_date(stamp, name)
            if previous is not None and stamp <= previous:
                raise ValueError(f"Duplicate or reversed {name} date on {stamp}")
            if len(rates) != width or not all(type(r) in (int, float) and math.isfinite(r) for r in rates):
                raise ValueError(f"Invalid {name} rates on {stamp}")
            previous = stamp
    funds = {}
    for row in observations:
        if row["type"] != "EFFR":
            continue
        day, rate = row.get("effectiveDate"), row["percentRate"]
        check_date(day, "EFFR")
        if day in funds or type(rate) not in (int, float) or not math.isfinite(rate):
            raise ValueError(f"Invalid effective funds rate on {day}")
        funds[day] = rate
    common = funds.keys() & {row[0] for row in daily}
    for i in range(len(bills) - 1, -1, -1):
        day = bills[i][0]
        if day in common:
            return dict(daily=daily, monthly=monthly, effr=[day, funds[day]], bills=bills[:i+1])
    raise ValueError("No common date for adjusted bills, ACM and effective fed funds")


def build(read, stored_bills=None):
    book = xlrd.open_workbook(file_contents=read(ACM))
    daily = rows(book.sheet_by_name("ACM Daily"))
    monthly = [r[:3] for r in rows(book.sheet_by_name("ACM Monthly"))]
    last = daily[-1]
    if monthly[-1][0][:7] < last[0][:7]:
        monthly.append(last[:3])
    if monthly[0][0][:4] != "1961":
        raise ValueError("Incomplete NY Fed series")
    bills = adjusted_bills(read) if stored_bills is None else stored_bills
    return align_path(daily, monthly, bills, json.loads(read(EFFR))["refRates"])


def refresh(read, target=OUT, offline=False):
    prior = json.loads(target.read_bytes()) if target.exists() else {}
    candidate = build(read, prior["bills"] if offline else None)
    for key, width in (("daily", 10), ("monthly", 7), ("bills", 10)):
        known = {r[0][:width] for r in prior.get(key, [])}
        if not known.issubset(r[0][:width] for r in candidate[key]):
            raise ValueError(f"Missing previously published {key} observations")
    if prior.get("effr") and candidate["effr"][0] < prior["effr"][0]:
        raise ValueError("Effective funds vintage moved backwards")
    # The workflow can still commit other public series after this step fails.
    # Only replace the path once all inputs and the full serialized file are valid.
    payload = json.dumps(candidate, separators=(",", ":"), allow_nan=False).encode()
    with NamedTemporaryFile(dir=target.parent, delete=False) as handle:
        temp = Path(handle.name)
        handle.write(payload)
    try:
        temp.replace(target)
    finally:
        temp.unlink(missing_ok=True)
    print(f"Latest complete Treasury path {candidate['effr'][0]}, ACM through {candidate['daily'][-1][0]}")


if __name__ == "__main__":
    offline = len(sys.argv) == 3
    if not offline and sys.argv[1:] not in ([], ["--bills"]):
        raise SystemExit("Usage: update_implied_path.py [ACM.xls EFFR.json]")

    @retry_read
    def read(url):
        if offline:
            return Path(sys.argv[1 if url == ACM else 2]).read_bytes()
        with urlopen(url, timeout=40) as response:
            return response.read()

    refresh(read, offline=offline)
