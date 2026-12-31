"""Discover published FOMC projections and read Table 1 medians."""
from datetime import datetime
import math
import re
from urllib.parse import urljoin, urlsplit

from lxml import html


FED_CALENDAR = "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm"


def _number(value, name, low, high):
    if value is None or isinstance(value, bool) or "_" in str(value):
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
        matches = [cells for cells, row in zip(rows, labels)
                   if row and re.fullmatch(re.escape(name) + r"\s*\d*", row[0])]
        n = width if long_run else width - 1
        if len(matches) != 1 or len(matches[0]) < n + 1:
            raise ValueError(f"Missing or duplicate SEP {name}")
        cells = matches[0][1:1+n]
        if any(cell.get("colspan", "1") != "1" for cell in cells):
            raise ValueError(f"Unexpected merged SEP {name} median")
        # A numeric footnote must not become another decimal digit.
        for cell in cells:
            for note in cell.xpath(".//sup"):
                if note.text_content().strip().isdigit():
                    note.drop_tree()
        return [_number(cell.text_content(), name, lo, hi) for cell in cells]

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


def meetings(fetch):
    """Read scheduled policy announcements, excluding non-voting strategy sessions."""
    doc = html.fromstring(fetch(FED_CALENDAR))
    dates = set()
    years = set()
    strategy = set()
    extra = set()
    for panel in doc.xpath("//div[contains(@class,'panel-default')]"):
        title = " ".join(panel.xpath("string(.//h4)").split())
        year_match = re.fullmatch(r"(\d{4}) FOMC Meetings", title)
        if not year_match or int(year_match[1]) < 2026:
            continue
        year = int(year_match[1])
        block = set()
        for month in panel.xpath(".//*[contains(@class,'fomc-meeting__month')]"):
            row = month.getparent()
            months = month.text_content().split("/")
            raw = row.xpath("string(.//*[contains(@class,'fomc-meeting__date')])").strip()
            if re.search(r"unscheduled|conference call|notation vote|cancell?ed", row.text_content(), re.I):
                continue
            days = re.fullmatch(r"(\d{1,2})(?:\s*[-–—]\s*(\d{1,2}))?[^\d\-–—]*", raw)
            if not days:
                raise ValueError(f"Invalid FOMC meeting date: {raw}")
            m = datetime.strptime(months[-1].strip()[:3], "%b").month
            end = datetime(year, m, int(days[2] or days[1])).date()
            if days[2]:
                first = months[0].strip()
                start = datetime(year, datetime.strptime(first[:3], "%b").month, int(days[1])).date()
                if start >= end:
                    raise ValueError(f"Invalid FOMC meeting range: {raw}")
            end = end.isoformat()
            if re.search(r"strategy meeting|strategy discussion|no policy decision", row.text_content(), re.I):
                strategy.add(end)
            else:
                block.add(end)
        if not 4 <= len(block) <= 12:
            raise ValueError(f"Incomplete {year} FOMC calendar")
        years.add(year)
        dates.update(block)
    # The Fed usually gives the first date of the next year in a footnote.
    for m, day, y in re.findall(r"meeting is scheduled for ([A-Za-z]+) \d+\s*[-–]\s*(\d+), (\d{4})",
                                " ".join(doc.text_content().split()), re.I):
        extra.add(datetime.strptime(f"{m} {day} {y}", "%B %d %Y").date().isoformat())
    if not years:
        raise ValueError("FOMC calendar not found")
    dates.update(day for day in extra if int(day[:4]) > max(years))
    return dict(date=max(dates), completeThrough=max(years), decisions=sorted(dates - strategy),
                strategy=sorted(strategy))
