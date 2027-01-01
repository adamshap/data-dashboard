"""Confirm late series directly against current provider observations."""
import csv
from datetime import date
from io import StringIO
import json
import math
import re
import subprocess
from urllib.request import Request, urlopen


# Each code uses its provider's own units. Weekly state reports exclude
# unconfirmed placeholders, and quarterly dates in the app are quarter ends.
_FRED = {
    "fdhbfin": ("FDHBFIN", "Quarterly"),
    "jhgdpbrindx": ("JHGDPBRINDX", "Quarterly"),
    "qusham770a": ("QUSHAM770A", "Quarterly"),
    "truckd11": ("TRUCKD11", "Monthly"),
    "claims_initial_ms": ("MSICLAIMS", "Weekly"),
    "claims_continued_ms": ("MSCCLAIMS", "Weekly"),
}


def _read(url):
    # Only fixed, public URLs are used. Never consume or log a private API key.
    try:
        return subprocess.run(
            ["curl", "-q", "-fsS", "--max-time", "15", "--proto", "=https",
             "-H", "Cache-Control: no-cache", url],
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=True, timeout=18).stdout
    except (OSError, subprocess.SubprocessError):
        with urlopen(Request(url, headers={"Cache-Control": "no-cache"}), timeout=12) as reply:
            return reply.read()


def _fred_latest(code, frequency):
    raw = _read("https://fred.stlouisfed.org/graph/fredgraph.csv?id=" + code)
    table = csv.reader(StringIO(raw.decode("utf-8-sig")))
    if next(table) not in (["observation_date", code], ["DATE", code]):
        raise ValueError("Wrong FRED series")
    last = None
    for record in table:
        if not record:
            continue
        day, value = record
        stamp = date.fromisoformat(day)
        if last and day <= last[0]:
            raise ValueError("Invalid observation order")
        if value not in ("", "."):
            last = day, float(value)
    day, value = last
    stamp = date.fromisoformat(day)
    if frequency == "Weekly":
        if stamp.weekday() != 5:
            raise ValueError("Invalid claims week")
        return day, value
    if stamp.day != 1 or (frequency == "Quarterly" and stamp.month not in (1, 4, 7, 10)):
        raise ValueError("Invalid period")
    return (stamp.replace(month=stamp.month + 2) if frequency == "Quarterly" else stamp).strftime("%Y-%m"), value


def confirmed(row, payload):
    """Age still triggers an investigation. Only a matching fresh observation resolves it."""
    key = row.get("id")
    if key not in _FRED or not payload or payload.get("id") != key:
        return False
    code, frequency = _FRED[key]
    if row.get("code") != code or row.get("frequency") != frequency:
        return False
    try:
        value = next(v for v in reversed(payload["rates"]["reported"]["values"]) if v is not None)
        day = row["through"]
        if frequency == "Weekly":
            day, reported = payload["stock_closes"][-1]
            if day[:7] != row["through"] or value != reported or value <= 0:
                return False
        if not math.isfinite(value) or _fred_latest(code, frequency) != (day, value):
            return False
    except (OSError, subprocess.SubprocessError, ValueError, KeyError, TypeError, IndexError, StopIteration):
        return False
    print(f"{code}: source checked, latest published observation matches {day}")
    return True


def school_cpi_confirmed(row, dates):
    """School meals have gaps in the monthly CPI. Require the exact BLS series and level."""
    code = "CUSR0000SSFV031A"
    if row.get("id") != "cpi_detail_ssfv031a" or row.get("code") != code:
        return False
    try:
        response = json.loads(_read("https://api.bls.gov/publicAPI/v2/timeseries/data/" + code))
        if response["status"] != "REQUEST_SUCCEEDED" or response.get("message"):
            return False
        series, = response["Results"]["series"]
        if series["seriesID"] != code:
            return False
        records = [v for v in series["data"] if v["period"] != "M13"]
        latest = records[0]
        if (latest.get("latest") != "true" or not re.fullmatch(r"M(0[1-9]|1[0-2])", latest["period"])
                or any((v["year"], v["period"]) >= (latest["year"], latest["period"]) for v in records[1:])):
            return False
        period = latest["year"] + "-" + latest["period"][1:]
        values = row["rates"]["reported"]
        i = max(i for i, v in enumerate(values) if v is not None)
        if period != row["through"] or dates[i] != period or float(latest["value"]) != values[i]:
            return False
    except (OSError, subprocess.SubprocessError, ValueError, KeyError, TypeError, IndexError):
        return False
    print(f"{code}: BLS checked, latest published observation matches {period}")
    return True
