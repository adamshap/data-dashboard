"""Official CPI and PPI reference months and Eastern release times."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
import html
import re
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

from release_calendar import Release

EASTERN = ZoneInfo("America/New_York")
SOURCES = {"Consumer Price Index": "cpi", "Producer Price Index": "ppi",
           "U.S. Import and Export Price Indexes":"imports"}
HOSTS = ("https://blsmon1.bls.gov", "https://www.bls.gov")


def parse_schedule(page):
    releases = {}
    for row in re.findall(r"<tr\b[^>]*>(.*?)</tr>", page, re.I | re.S):
        cells = [html.unescape(re.sub(r"<[^>]+>", "", value)).strip()
                 for value in re.findall(r"<td\b[^>]*>(.*?)</td>", row, re.I | re.S)]
        if len(cells) != 3:
            continue
        name, sep, period = cells[2].partition(" for ")
        if not sep or name not in SOURCES:
            continue
        month = datetime.strptime(period, "%B %Y").strftime("%Y-%m")
        at = datetime.strptime(f"{cells[0]} {cells[1]}", "%A, %B %d, %Y %I:%M %p")
        releases.setdefault(SOURCES[name], []).append(Release(at.replace(tzinfo=EASTERN), month))
    return releases


def fetch_month(month):
    path = f"/schedule/{month:%Y}/{month:%m}_sched_list.htm"
    for host in HOSTS:
        try:
            with urlopen(Request(host + path, headers={"User-Agent": "Mozilla/5.0"}), timeout=10) as response:
                result = parse_schedule(response.read().decode("utf-8-sig"))
            if result:
                return result
        except (OSError, ValueError):
            continue
    raise ValueError(f"BLS price schedule unavailable for {month:%Y-%m}")


def expected_prices(now, fetch=fetch_month, include_imports=False):
    this_month = now.astimezone(EASTERN).date().replace(day=1)
    previous_month = (this_month - timedelta(days=1)).replace(day=1)
    with ThreadPoolExecutor(max_workers=2) as pool:
        older, current = pool.map(fetch, (previous_month, this_month))
    result = {}
    for code in ('cpi','ppi','imports') if include_imports else ('cpi','ppi'):
        scheduled = older.get(code, []) + current.get(code, [])
        if not scheduled:
            raise ValueError(f"BLS schedule has no {code.upper()} release")
        due = [event for event in scheduled if event.at + timedelta(minutes=1) <= now]
        result[code] = max((event.month for event in due), default="")
    return result
