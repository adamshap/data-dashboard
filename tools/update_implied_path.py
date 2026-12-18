"""Build Chart Genie annual expected bill rates from NY Fed ACM risk-neutral yields."""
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
EFFR = "https://markets.newyorkfed.org/api/rates/unsecured/effr/last/30.json"
OUT = Path(__file__).resolve().parents[1]/"assets/implied-path.json"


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
        if len(sys.argv) > 1:
            return Path(sys.argv[1 if url == ACM else 2]).read_bytes()
        with urlopen(url, timeout=40) as response:
            return response.read()

    data = build(read)
    if OUT.exists() and data["daily"][-1][0] < json.loads(OUT.read_bytes())["daily"][-1][0]:
        raise ValueError("ACM vintage moved backwards")
    OUT.write_text(json.dumps(data, separators=(",", ":")), encoding="utf8")
