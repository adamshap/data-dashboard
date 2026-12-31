"""Optional US real neutral rates in annual percent. Each reader accepts fetch(url) -> bytes.

Dates identify observation quarters (first day), except the as-of date for the
Cleveland scalar. DSGE is a path of short-run forecasts, dated by the first
forecast-only quarter, excluding the point shared with the historical series.
"""
import csv
import io
import math
import re
from datetime import date, datetime
from urllib.parse import urljoin, urlsplit

from lxml import html
from openpyxl import load_workbook


NY = "https://www.newyorkfed.org"
NY_PAGE = NY + "/research/policy/rstar"
NY_DATA = NY + "/medialibrary/media/research/economists/williams/data/"
LM_PAGE = "https://www.richmondfed.org/research/national_economy/natural_rate_interest"
LM_XLSX = "https://www.richmondfed.org/-/media/RichmondFedOrg/research/economists/bios/data/lubik_matthes_natural_rate_interest.xlsx"
CLE_PAGE = "https://www.clevelandfed.org/our-research/indicators-and-data/simple-monetary-policy-rules"
CLE_XLSX = "https://www.clevelandfed.org/-/media/files/webcharts/policyrules/policy_rules_spreadsheet.xlsx"
DSGE_CSV = NY + "/medialibrary/research/interactives/data/dsge/Percent_NaturalRate.csv"
DSGE_BOOK = NY + "/medialibrary/research/interactives/dsge/downloads/DSGE_data"


def _value(x):
    if isinstance(x, bool) or x is None or not math.isfinite(float(x)):
        raise ValueError(f"Invalid neutral rate {x!r}")
    return float(x)


def _quarter(d):
    return date(d.year, 1 + 3 * ((d.month - 1) // 3), 1)


def _label(d):
    return f"{d.year}-Q{1 + (d.month - 1) // 3}"


def _rows(blob, sheet):
    book = load_workbook(io.BytesIO(blob), read_only=True, data_only=True)
    try:
        return list(book[sheet].values)
    finally:
        book.close()


def _download(fetch, page, fallback, parser, *, embedded=None):
    # Pick up changing Sitecore hashes and file paths from the provider page.
    # Only follow same-site HTTPS links to the expected file. The stable
    # unversioned download also works when the landing page is unavailable.
    filename = urlsplit(fallback).path.rsplit("/", 1)[-1].lower()
    links = []
    try:
        document = html.fromstring(fetch(page))
        if embedded:
            result = embedded(document)
            if result is not None:
                return result
        for href in document.xpath("//a/@href"):
            url = urljoin(page, href)
            p = urlsplit(url)
            if (p.scheme == "https" and p.netloc == urlsplit(page).netloc
                    and p.path.rsplit("/", 1)[-1].lower() == filename):
                links.append(url)
    except Exception:
        pass  # The named source file below is an independent fallback.
    for url in dict.fromkeys(links + [fallback]):
        try:
            return parser(fetch(url))
        except Exception:
            if url == fallback:
                raise


def _last(rows, column):
    def dated_rows():
        for row in rows:
            day = row[0]
            if isinstance(day, datetime):
                day = day.date()
            elif isinstance(day, str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}", day.strip()):
                day = date.fromisoformat(day.strip())
            if isinstance(day, date):
                yield _quarter(day), row
            elif (isinstance(day, str) and row[column] not in (None, "")
                  and re.fullmatch(r"\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}", day.strip())):
                raise ValueError(f"Ambiguous neutral rate date {day!r}")

    observations = list(dated_rows())
    day = max(d for d, _ in observations)
    values = {_value(row[column]) for d, row in observations if d == day}
    if len(values) != 1:
        raise ValueError(f"Conflicting neutral rates for {day}")
    return {"date": day.isoformat(), "value": values.pop()}


def _ny(blob, hlw):
    rows = _rows(blob, "HLW Estimates" if hlw else "data")
    headers = [i for i, row in enumerate(rows) if row[0] == "Date"]
    if len(headers) != 1 or not headers[0] or rows[headers[0]].count("Date") != 1:
        raise ValueError("Expected one New York Fed date header")
    header = headers[0]
    group, label = ("Natural Rate (r*)", "US") if hlw else ("One-Sided Estimates", "rstar")
    if rows[header - 1].count(group) != 1:
        raise ValueError(f"Expected one New York Fed group for {group}")
    col = rows[header - 1].index(group)
    if rows[header][col] != label:
        raise ValueError(f"Unexpected New York Fed column for {group}")
    result = _last(rows[header + 1:], col)
    advertised = re.search(r"Final data point:\s*(\d{4})Q([1-4])",
                           " ".join(str(r[0]) for r in rows[:header]), re.I)
    if advertised and _label(date.fromisoformat(result["date"])) != "-Q".join(advertised.groups()):
        raise ValueError("New York Fed workbook ends before or after its stated vintage")
    return result


def lw(fetch):
    return _download(fetch, NY_PAGE, NY_DATA + "Laubach_Williams_current_estimates.xlsx",
                     lambda b: _ny(b, False))


def hlw(fetch):
    return _download(fetch, NY_PAGE, NY_DATA + "Holston_Laubach_Williams_current_estimates.xlsx",
                     lambda b: _ny(b, True))


def _lm_chart(document):
    # The Richmond page publishes a complete CSV inside the chart markup.
    for block in document.xpath("//pre"):
        lines = block.text_content().strip().splitlines()
        if not lines or lines[0] != "dates,lower16,median,upper84":
            continue
        rows = []
        for day, low, median, high in csv.reader(lines[1:]):
            if not _value(low) <= _value(median) <= _value(high):
                raise ValueError("Invalid Richmond Fed median or interval")
            rows.append((date.fromisoformat(day.strip()), median))
        return _last(rows, 1)
    return None


def _lm_book(body):
    rows = _rows(body, "LM_RealRate")
    if rows[0][0] != "Date" or rows[0].count("Date") != 1:
        raise ValueError("Unexpected Richmond Fed date column")
    if rows[0].count("Median") != 1:
        raise ValueError("Expected one Richmond Fed Median column")
    return _last(rows[1:], rows[0].index("Median"))


def lm(fetch):
    return _download(fetch, LM_PAGE, LM_XLSX, _lm_book, embedded=_lm_chart)


def _zaman(body):
    rows = _rows(body, "Parameters")
    value = next(r[1] for r in rows if "zaman" in str(r[0]).lower()
                 and "smoothed mean" in str(r[0]).lower())
    text = " ".join(str(r[0]) for r in rows)
    stamps = re.findall(r"available as of\s+([A-Za-z]+ \d{1,2}, \d{4})", text, re.I)
    if not stamps:
        raise ValueError("Missing as-of date for Cleveland Fed parameters")
    dates = {datetime.strptime(stamp, "%B %d, %Y").date() for stamp in stamps}
    if len(dates) != 1:
        raise ValueError("Conflicting as-of dates for Cleveland Fed parameters")
    return {"date": dates.pop().isoformat(), "value": _value(value)}


def zaman(fetch):
    return _download(fetch, CLE_PAGE, CLE_XLSX, _zaman)


def _path(rows):
    points = {}
    for row in rows:
        day = row["dates"]
        if day is None or row["mean_history"] not in (None, ""):
            continue
        if row["mean_forecast"] in (None, ""):
            continue
        q = _quarter(day if isinstance(day, date) else date.fromisoformat(day))
        if q in points:
            raise ValueError(f"Duplicate DSGE forecast for {q}")
        points[q] = _value(row["mean_forecast"])
    if not points:
        raise ValueError("Missing DSGE forecast")
    ordered = sorted(points)
    for a, b in zip(ordered, ordered[1:]):
        if (b.year - a.year) * 12 + b.month - a.month != 3:
            raise ValueError(f"Missing DSGE quarter after {a}")
    return {"date": ordered[0].isoformat(),
            "quarters": {_label(d): points[d] for d in ordered}}


def dsge(fetch):
    try:
        return _path(csv.DictReader(fetch(DSGE_CSV).decode("utf-8-sig").splitlines()))
    except Exception:
        # The same forecast is also published in the download workbook.
        rows = _rows(fetch(DSGE_BOOK), "Real Natural Rate (Percent)")
        i = next(i for i, r in enumerate(rows) if r[0] == "dates")
        return _path(dict(zip(rows[i], row)) for row in rows[i + 1:])


SOURCES = {"lw": lw, "hlw": hlw, "lm": lm, "zaman": zaman, "dsge": dsge}
