"""Trigger a normal source refresh when companion releases outrun the heat map."""
from http.client import HTTPException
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


def should_refresh(data, read=published):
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
        if all(value == month for value in months) and all(complete(series[key], i) for key in ids):
            continue
        try:
            available = release_month(read(repo))
        except (OSError, HTTPException, KeyError, ValueError, TypeError) as exc:
            print(f"::warning::{repo} unavailable ({type(exc).__name__}), retry next check")
            continue
        print(f"{repo}: heat map {months}, published {available}, BEA {month}")
        if available == month:
            refresh = True
    return refresh


if __name__ == "__main__":
    import os
    if should_refresh(json.loads(Path("data.json").read_bytes())):
        with open(os.environ["GITHUB_OUTPUT"], "a") as output:
            print("refresh=true", file=output)
