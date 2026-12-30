"""Preserve the cells from BEA's dated GDP release tables for the public packets.

No forecasts or dashboard time series enter these snapshots. Even historical
quarters must come from the workbook published with that particular estimate.
"""
from datetime import datetime, time
from email.utils import parsedate_to_datetime
from http.client import HTTPException
from io import BytesIO
from itertools import islice
import json
from math import isfinite
from pathlib import Path
import re
from time import sleep
from urllib.error import HTTPError
from urllib.request import urlopen
from xml.etree import ElementTree
from zipfile import BadZipFile
from zoneinfo import ZoneInfo

PACKETS = Path(__file__).with_name("gdp-packets")
EASTERN = ZoneInfo("America/New_York")
ARCHIVE = "https://apps.bea.gov/HistData/Files/Releases/GDP_and_PI"
INDEX = ("https://apps.bea.gov/histdatacore/core/data/Fea_DisplayChildrenC/"
         "?HistMainId=7&getFiles=false&getDirs=true")
FEED = "https://apps.bea.gov/rss/rss.xml"
CALENDAR = "https://www.bea.gov/news/schedule/ics/online-calendar-subscription.ics"
STAGES = ("Advance", "Second", "Third")
# NIPA table and BEA series identifiers. Table 1.1.2 includes the sign of imports.
TABLES = {
    "T10101-Q": "A191RL A191RP DPCERL A008RL A011RL A020RL A021RL A822RL",
    "T10102-Q": "DPCERY A008RY A011RY A014RY A019RY A822RY",
    "T10401-Q": "PB000003 A190RL",
    "T10607-Q": "DPCERV A712RV",
    "T10701-Q": "A261RL",
    "T20307-Q": "DPCCRV",
}
CODES = " ".join(TABLES.values()).split()
FIRST = "2026Q2"


def download(url):
    # Retry only the failed read. Missing historical files should immediately
    # fall through to the dated live workbook during the publication window.
    for attempt in range(2):
        try:
            with urlopen(url, timeout=35 if url.endswith(".xlsx") else 18) as response:
                raw = response.read()
            if url == CALENDAR:
                check_calendar(raw)
            return raw
        except (HTTPException, OSError, ValueError) as exc:
            if isinstance(exc, HTTPError):
                exc.close()
                if exc.code not in (408, 500, 502, 503, 504):
                    raise
            if attempt:
                raise
            sleep(2)


def check_calendar(raw):
    if not raw.rstrip().endswith(b"END:VCALENDAR"):
        raise ValueError("Incomplete BEA schedule")


def archive_dates(raw):
    result = {}
    for item in json.loads(raw)["FileArray"]:
        if not isinstance(item, str):
            continue
        hit = re.search(r"/GDP_and_PI/(\d{4})/(Q[1-4])/(Advance|Second|Third)_([A-Za-z]+-\d{1,2}-\d{4})$",
                        item.replace("\\", "/"))
        if hit:
            year, quarter, name, stamp = hit.groups()
            result[year + quarter, STAGES.index(name) + 1] = datetime.strptime(stamp, "%B-%d-%Y").date()
    return result


def release_calendar(raw):
    check_calendar(raw)
    events = {}
    text = re.sub(r"\r?\n[ \t]", "", raw.decode("utf8"))
    for block in text.split("BEGIN:VEVENT")[1:]:
        title = re.search(r"^SUMMARY:(?:GDP|Gross Domestic Product)\b(.+)", block, re.M)
        if not title or "STATUS:CANCELLED" in block:
            continue
        name = re.search(r"\b(Advance|Second|Third) Estimate\b", title[1])
        quarter = re.search(r"([1-4])(?:st|nd|rd|th) Quarter(?: and Year)? (\d{4})", title[1])
        stamp = re.search(r"^DTSTART[^:]*:(\d{8}T\d{6}Z)", block, re.M)
        if name and quarter and stamp:
            key = (quarter[2] + "Q" + quarter[1], STAGES.index(name[1]) + 1)
            events[key] = datetime.strptime(stamp[1], "%Y%m%dT%H%M%S%z").astimezone(EASTERN)
    if not events:
        raise ValueError("Cannot identify GDP dates in BEA calendar")
    return events


def announcement(raw):
    """Use the release itself while the historical directory is catching up."""
    item = ElementTree.fromstring(raw).find(".//item[@name='GDP']")
    if item is None:
        raise ValueError("Missing GDP announcement")
    info = item.findtext("data/main/current/infoDate", "").strip()
    quarter, year = info.split()
    if not re.fullmatch(r"\d{4}Q[1-4]", year + quarter):
        raise ValueError(f"Unknown GDP quarter {info}")
    vintage = item.findtext("vintage", "").strip().lower()
    stage = next((i for i, names in enumerate((("advance", "adv", "1st", "first"),
                  ("second", "2nd"), ("third", "3rd")), 1) if vintage in names), None)
    if not stage:
        raise ValueError(f"Check nonstandard GDP estimate {vintage}")
    published = item.findtext("pubDate")
    if not published:
        raise ValueError("Missing GDP announcement date")
    stamp = parsedate_to_datetime(published)
    growth = float(item.findtext("data/main/current/percentChange", ""))
    if stamp.tzinfo is None or not isfinite(growth):
        raise ValueError("Invalid GDP announcement date or value")
    return (year + quarter, stage), stamp.astimezone(EASTERN), growth


def folder(period, stage, day):
    return f"{ARCHIVE}/{period[:4]}/{period[4:]}/{STAGES[stage-1]}_{day:%B-%d-%Y}"


def cells(content, period, day, section):
    import openpyxl

    book = openpyxl.load_workbook(BytesIO(content), data_only=True, read_only=True)
    try:
        values = {}
        for name, codes in TABLES.items():
            if name[1] != str(section):
                continue
            rows = iter(book[name].values)
            header = list(islice(rows, 8))
            stamps = [(i, j) for i, row in enumerate(header) for j, v in enumerate(row)
                      if isinstance(v, str) and v.startswith("Data published ")]
            if len(header) != 8 or stamps != [(4, 0)]:
                raise ValueError(f"Missing, shifted or duplicate publication header in {name}")
            stamp = datetime.strptime(header[4][0], "Data published %B %d, %Y").date()
            if stamp != day:
                raise ValueError(f"{name} published {stamp}, expected {day}")
            labels = header[-1]
            end = labels.index(period) + 1
            start = labels.index("1990Q1")
            if any(re.fullmatch(r"\d{4}Q[1-4]", str(v)) for v in labels[end:]):
                raise ValueError(f"{name} extends past {period}")
            if list(labels[start:end]) != quarters(period):
                raise ValueError(f"Nonconsecutive quarters in {name}")
            for row in rows:
                key = row[2]
                if key in codes.split():
                    values[key] = [v if type(v) in (int, float) else None for v in row[start:end]]
        return values
    finally:
        book.close()


def quarters(period):
    count = (int(period[:4]) - 1990) * 4 + int(period[-1])
    return [f"{1990 + i//4}Q{i%4+1}" for i in range(count)]


def validate(packet):
    period, stage, rows = packet["period"], packet["stage"], packet["values"]
    if not re.fullmatch(r"\d{4}Q[1-4]", period) or period < FIRST or stage not in (1, 2, 3):
        raise ValueError("Invalid GDP packet")
    size = len(quarters(period))
    released = datetime.fromisoformat(packet["released"])
    if released.year * 4 + (released.month-1)//3 <= int(period[:4]) * 4 + int(period[-1]) - 1:
        raise ValueError(f"GDP publication date is before the end of {period}")
    for key in CODES:
        seq = rows[key]
        # BEA publishes GDI with the second estimate, except Q4 (third).
        pending_gdi = stage == 1 or (period.endswith("Q4") and stage == 2)
        required = seq[:-1] if pending_gdi and key == "A261RL" and seq[-1:] == [None] else seq
        if len(seq) != size or any(type(v) not in (int, float) or not isfinite(v) for v in required):
            raise ValueError(f"Incomplete GDP series {key} in {period}")
    for i, growth in enumerate(rows["A191RL"]):
        total = sum(rows[k][i] for k in TABLES["T10102-Q"].split())
        if abs(total - growth) > 0.081:  # six rounded hundredths and one rounded tenth
            raise ValueError(f"GDP contributions don't reconcile for {quarters(period)[i]}")


def snapshot(period, stage, day, live=False):
    values = {}
    for section in (1, 2):
        name = f"Section{section}all_xls.xlsx"
        base = "https://apps.bea.gov/national/Release/XLS/Survey" if live else folder(period, stage, day)
        values.update(cells(download(f"{base}/{name}"), period, day, section))
    packet = dict(period=period, stage=stage, released=day.isoformat(), values=values)
    validate(packet)
    return packet


def refresh(root=PACKETS, now=None):
    now = now or datetime.now(EASTERN)
    # Check the official calendar independently. An unchanged growth rate or
    # two stale feeds must not be mistaken for a successful release.
    try:
        dates = {key: datetime.combine(day, time(8, 30), EASTERN)
                 for key, day in archive_dates(download(INDEX)).items()}
    except (OSError, HTTPException, ValueError, KeyError, TypeError):
        dates = {}
    try:
        announced, stamp, expected = announcement(download(FEED))
    except (OSError, HTTPException, TypeError, ValueError, LookupError, OverflowError, ElementTree.ParseError):
        announced = None
    try:
        planned = release_calendar(download(CALENDAR))
    except (OSError, HTTPException, ValueError):
        if not dates and not announced:
            raise
        print("::warning::BEA calendar unavailable. Checking dated releases directly.")
        planned = {}
    for key, when in planned.items():
        if key not in dates or dates[key].date() == when.date():
            dates[key] = when
    if announced:
        dates[announced] = stamp
    due = {key: when for key, when in dates.items() if key[0] >= FIRST and when <= now}
    if not due:
        raise ValueError("No dated GDP releases found")

    def key(identity):
        return root / f"{identity[0]}-{identity[1]}.json"

    root.mkdir(exist_ok=True)
    pending = {}
    for identity, when in sorted(due.items()):
        period, stage = identity
        stamp = when.date()
        if key(identity).exists():
            saved = json.loads(key(identity).read_bytes())
            if saved["released"] != stamp.isoformat():
                raise ValueError(f"Check GDP release date for {identity}")
            continue
        try:
            item = snapshot(period, stage, stamp)
        except (OSError, HTTPException, ValueError, KeyError, BadZipFile):
            if identity != max(due):
                raise
            # Today's workbook must match the actual release date and quarter
            # even if BEA didn't revise the headline growth rate.
            item = snapshot(period, stage, stamp, live=True)
        if identity == announced and item["values"]["A191RL"][-1] != expected:
            raise ValueError("GDP announcement and NIPA headline disagree")
        item["released_at"] = when.isoformat()
        pending[identity] = item
    for period, stage in pending:
        if stage > 1 and not (key((period, stage-1)).exists() or (period, stage-1) in pending):
            raise ValueError(f"Missing prior GDP estimate for {period}, cannot calculate revisions")
    for identity, packet in pending.items():
        with key(identity).open("x", encoding="utf8", newline="\n") as out:
            json.dump(packet, out, allow_nan=False, separators=(",", ":"))
            out.write("\n")
        print("Captured GDP release", identity, packet["released"])


if __name__ == "__main__":
    refresh()
