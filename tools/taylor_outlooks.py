"""Discover published FOMC projections and read Table 1 medians."""
from datetime import datetime
import math
import re
from urllib.parse import urljoin, urlsplit

from lxml import html


FED_CALENDAR = "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm"


def _number(value, name, low, high):
    if value is None or isinstance(value, bool):
        raise ValueError(f"Missing or invalid {name}")
    v = float(str(value).strip().replace("−", "-"))
    if not math.isfinite(v) or not low <= v <= high:
        raise ValueError(f"Invalid {name}: {value!r}")
    return v


def _sep_link(content):
    links = {}
    for href in html.fromstring(content).xpath("//a/@href"):
        url = urlsplit(urljoin(FED_CALENDAR, href.strip()))
        if url.scheme != "https" or url.netloc != "www.federalreserve.gov":
            continue
        match = re.fullmatch(r"/monetarypolicy/fomcprojtabl(\d{8})\.htm", url.path)
        if match:
            day = datetime.strptime(match[1], "%Y%m%d").date()
            links[day] = url._replace(query="", fragment="").geturl()
    if not links:
        raise ValueError("No published SEP tables on FOMC calendar")
    day = max(links)
    return day, links[day]


def _sep_table(content, day):
    doc = html.fromstring(content)
    title = " ".join(doc.xpath("string(//title)").split())
    if not re.search(rf"\b{day:%B} 0?{day.day}, {day.year}\b", title):
        raise ValueError(f"SEP title does not match {day}")
    tables = doc.xpath("//table[.//tr[1]/*[1][normalize-space(.)='Variable']]")
    rows = [] if not tables else [tr.xpath("./th|./td") for tr in tables[0].xpath(".//tr")]
    labels = [[" ".join(c.text_content().split()) for c in row] for row in rows]
    if len(rows) < 6 or len(rows[0]) < 2 or not labels[0][1].startswith("Median"):
        raise ValueError("Unexpected SEP median table")
    width = int(rows[0][1].get("colspan", "0"))
    years = [str(day.year + i) for i in range(width - 1)]
    if width not in (4, 5) or labels[1][:width] != years + ["Longer run"]:
        raise ValueError("Unexpected SEP median years")

    def values(name, lo, hi, long_run=True):
        # Core PCE has a superscript footnote and no longer-run observation.
        rows = [row for row in labels if row and re.fullmatch(re.escape(name) + r"\s*\d*", row[0])]
        n = width if long_run else width - 1
        if len(rows) != 1 or len(rows[0]) < n + 1:
            raise ValueError(f"Missing or duplicate SEP {name}")
        return [_number(v, name, lo, hi) for v in rows[0][1:1+n]]

    medians = {
        "core": values("Core PCE inflation", -30, 50, False),
        "headline": values("PCE inflation", -30, 50),
        "u": values("Unemployment rate", 0, 40),
        "dot": values("Federal funds rate", -10, 50),
    }
    return {
        "date": day.isoformat(),
        "years": {yr: {k: v[i] for k, v in medians.items()} for i, yr in enumerate(years)},
        "longU": medians["u"][-1],
        "longRate": medians["dot"][-1],
        "target": _number(medians["headline"][-1], "long-run PCE inflation", 0, 10),
    }


def sep(fetch):
    """Latest published Table 1 medians, keyed by projection year."""
    day, url = _sep_link(fetch(FED_CALENDAR))
    return _sep_table(fetch(url), day)
