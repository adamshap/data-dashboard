"""Select GDP forecast quarters from the latest confirmed BEA observation."""

from datetime import date
from math import isfinite


def quarter_ahead(quarter, offset):
    year, number = map(int, quarter.split("Q"))
    year, remainder = divmod(4*year+number-1+offset,4)
    return f"{year}Q{remainder+1}"


def gdp_targets(snapshot, as_of):
    gdp = next(row for row in snapshot["series"] if row["id"] == "real_gdp")
    month = gdp["through"]
    year, number = map(int,month.split("-"))
    release = snapshot["source_releases"].get(gdp["source"],{})
    reference = f"{year} Q{number//3}"
    # The GDP workbook can publish the advance estimate before its GDI lines
    # advance, so prefer the dated real GDP observation to group metadata.
    stamp = gdp.get("source_release_date") if gdp.get("source_period") == reference else None
    if not stamp and release.get("period") == reference:
        stamp = release.get("date")
    value = gdp["levels"][snapshot["dates"].index(month)]
    if (gdp["frequency"] != "Quarterly" or number not in (3,6,9,12)
            or not stamp
            or not date.fromisoformat(month+"-01") <= date.fromisoformat(stamp) <= as_of
            or value is None or not isfinite(value)):
        raise ValueError("Waiting for a verified BEA GDP release")
    last = reference.replace(" ","")
    return tuple(quarter_ahead(last, offset) for offset in (1,2,5))
