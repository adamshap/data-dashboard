"""Trigger a normal source refresh when companion releases outrun the heat map."""
import csv
from http.client import HTTPException
from io import StringIO
import json
import math
import re
import time
from pathlib import Path
from urllib.request import urlopen

GROUPS = {
    "ismi-webapp": ["ismi", "ismi_core_pce"],
    "supply-demand-webapp": [
        f"{component}_{scope}_pce" for scope in ("headline", "core")
        for component in ("supply", "demand", "ambiguous")
    ],
}


def release_month(value):
    if not isinstance(value, str) or not re.fullmatch(r"[0-9]{4}-(0[1-9]|1[0-2])", value):
        raise ValueError("Invalid month")
    return value


def published(repo):
    base = f"https://adamshap.github.io/{repo}/"
    with urlopen(base + f"data-manifest.json?v={time.time_ns()}", timeout=12) as response:
        version = json.load(response)["version"]
    if not re.fullmatch("[a-f0-9]{64}", version):
        raise ValueError("Invalid release version")
    with urlopen(base + f"data/{version}/data-update.json", timeout=12) as response:
        return release_month(json.load(response)["data_through"])


def complete(row, i):
    fields = ("reported",) if row["id"] in GROUPS["ismi-webapp"] else ("monthly", "year")
    rates = row.get("rates")
    if not isinstance(rates, dict):
        return False
    for field in fields:
        values = rates.get(field)
        if not isinstance(values, list) or i >= len(values):
            return False
        value = values[i]
        if type(value) not in (int, float) or not math.isfinite(value):
            return False
    return True


def revised(data, repo, rows):
    """Compare two years of published readings, including zeros and backfills."""
    ismi = repo == "ismi-webapp"
    if ismi:
        fields = [("ismi", "reported", "ismi_headline_ar1_k3"), ("ismi_core_pce", "reported", "ismi_core_ar1_k3")]
    else:
        fields = [(f"{part}_{scope}_pce", rate, f"{kind}_{index}_{suffix}")
                  for part, kind in (("supply", "sup"), ("demand", "dem"), ("ambiguous", "amb"))
                  for scope, index in (("headline", "hdln"), ("core", "core"))
                  for rate, suffix in (("monthly", "mom"), ("year", "yoy"))]
    series = {s["id"]: s for s in data["series"]}
    dates = {month: pos for pos, month in enumerate(data["dates"])}
    changed = False
    last = ""
    for row in rows[-24:]:
        month = row["date"].strip()
        if not ismi:
            year, number = month.split("m")
            month = f"{year}-{number.zfill(2)}"
        if release_month(month) <= last:
            raise ValueError("Unordered companion data")
        last = month
        if month not in dates:
            continue
        for key, rate, column in fields:
            current = series[key]["rates"][rate][dates[month]]
            value = float(row[column])
            if not math.isfinite(value):
                raise ValueError("Invalid companion value")
            if current is None or abs(current - value) > 1e-6:
                changed = True
    return last == data["bea_through"] and changed


def check_revisions(data, repo):
    filename = "ism_data.csv" if repo == "ismi-webapp" else "supply_demand_ambiguous.csv"
    url = f"https://adamshap.github.io/{repo}/{filename}?refresh={time.time_ns()}"
    with urlopen(url, timeout=12) as response:
        rows = csv.DictReader(StringIO(response.read().decode("utf-8-sig")))
        return revised(data, repo, list(rows))


def should_refresh(data, read=published, *, revisions=None):
    try:
        month = release_month(data["bea_through"])
        i = data["dates"].index(month)
    except (KeyError, ValueError):
        print("::warning::Missing or invalid local BEA month, requesting refresh")
        return True
    series = {s["id"]: s for s in data["series"]}
    refresh = False
    for repo, ids in GROUPS.items():
        months = [series.get(key, {}).get("through") for key in ids]
        try:
            if all(value == month for value in months) and all(complete(series[key], i) for key in ids):
                if revisions and revisions(data, repo):
                    print(f"{repo}: revised readings through {month}, requesting refresh")
                    refresh = True
                continue
            available = release_month(read(repo))
        except (OSError, HTTPException, KeyError, ValueError, TypeError, IndexError, AttributeError, csv.Error) as exc:
            print(f"::warning::{repo} unavailable ({type(exc).__name__}), retry next check")
            continue
        print(f"{repo}: heat map {months}, published {available}, BEA {month}")
        if available == month:
            refresh = True
    return refresh


if __name__ == "__main__":
    import os
    revisions = check_revisions if os.environ.get("CHECK_REVISIONS") == "true" else None
    if should_refresh(json.loads(Path("data.json").read_bytes()), revisions=revisions):
        with open(os.environ["GITHUB_OUTPUT"], "a") as output:
            print("refresh=true", file=output)
