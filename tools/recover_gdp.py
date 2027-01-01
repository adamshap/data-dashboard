"""Recheck the scheduled GDP release and the actual packets served by Pages."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from http.client import HTTPException
import json
from math import isclose
import re
import subprocess
import time
from urllib.request import urlopen

from gdp_release import CALENDAR, FIRST, download, release_calendar
from stage_release_days import ROOT, gdp_packets

UPDATE = "update-gdp.yml"
PUBLISH = "publish.yml"
SPENDING = "update-spending.yml"
GROWTH = {
    "real_gdp": "A191RL", "real_gdi": "A261RL", "real_business": "A008RL",
    "real_residential": "A011RL", "real_exports": "A020RL", "real_imports": "A021RL",
    "real_government": "A822RL", "real_private_final": "PB000003",
    "real_final_sales": "A190RL", "real_pce": "DPCERL",
}
CONTRIBUTIONS = {
    "gdp_contrib_consumption": ("DPCERY",), "gdp_contrib_government": ("A822RY",),
    "gdp_contrib_net_exports": ("A019RY",),
    "gdp_contrib_investment": ("A008RY", "A011RY", "A014RY"),
}


def missing_release(events, packets, now):
    due = [(p, stage) for (p, stage), stamp in events.items()
           if p >= FIRST and stamp + timedelta(minutes=20) <= now]
    available = {(row["period"], row["stage"]) for row in packets}
    # Staging a new quarter immediately retires all packets from the previous one.
    return bool(due and (not available or max(available) < max(due)))


def on_pages():
    url = f"https://econheatmap.org/release-day.html?check={time.time_ns()}"
    with urlopen(url, timeout=20) as response:
        match = re.search(rb'<script[^>]*id="release-data"[^>]*>(.*?)</script>', response.read(), re.S)
    if not match:
        raise ValueError("Could not read the published release packets")
    reports = json.loads(match[1])
    if not isinstance(reports, dict):
        raise ValueError("Invalid release reports")
    return reports.get("gdp", [])


def spending_snapshot():
    return json.loads((ROOT / "spending-data.json").read_bytes())


def spending_on_pages():
    """Read the same catalog and packed histories as the spending dashboard."""
    def asset(path):
        if not re.fullmatch(r"assets/data/[0-9a-f]{24}\.json", path):
            raise ValueError("Unexpected spending asset path")
        return json.loads(download("https://econheatmap.org/" + path))

    manifest = json.loads(download(f"https://econheatmap.org/spending-manifest.json?check={time.time_ns()}"))
    data = asset(manifest["browser_data"])

    def hydrate(row):
        history = asset(row["history_url"])
        if history["id"] != row["id"]:
            raise ValueError("Mismatched spending history")
        rate = "three" if row["id"] in GROWTH else "reported"
        if row["id"] == "real_pce":
            row, history = row["quarterly"], history["quarterly"]
        packed = history["rates"][rate]
        row["rates"][rate] = [None] * packed["start"] + packed["values"]

    with ThreadPoolExecutor(max_workers=5) as pool:
        list(pool.map(hydrate, (row for row in data["series"]
                               if row["id"] in GROWTH or row["id"] in CONTRIBUTIONS)))
    return data


def spending_issue(packet, data):
    period, released = packet["period"], packet["released"]
    month = f"{period[:4]}-{3 * int(period[-1]):02d}"
    if month not in data["dates"]:
        return f"missing quarter ending {month}"
    index = data["dates"].index(month)
    rows = {row["id"]: row for row in data["series"]}
    values = {code: series["q"][-1] for code, series in packet["series"].items()}
    for key in (*GROWTH, *CONTRIBUTIONS):
        if key in GROWTH:
            expected = values[GROWTH[key]]
            if expected is None:  # GDI usually starts with the second estimate.
                continue
            rate, tolerance = "three", .050001
        else:
            codes = CONTRIBUTIONS[key]
            expected = sum(values[code] for code in codes)
            # Total investment and its three components round independently.
            rate, tolerance = "reported", .020001 if len(codes) > 1 else .000001
        row = rows.get(key, {})
        # The PCE row's own release date and rates describe monthly spending.
        source = rows.get("real_gdp", {}) if key == "real_pce" else row
        vintage = source.get("source_release_date") or ""
        if vintage > released:
            continue  # Spending can get a newer estimate before packet capture.
        if vintage < released:
            return f"{key} missing release of {released}"
        if key == "real_pce":
            row = row.get("quarterly") or {}
        if (row.get("through") or "") > month:
            continue
        series = row.get("rates", {}).get(rate, [])
        actual = series[index] if index < len(series) else None
        if (row.get("through") != month or actual is None
                or not isclose(actual, expected, abs_tol=tolerance)):
            return f"{key} for {month} is {actual}, expected {expected:g} on {released}"


def retry_allowed(runs, now, workflow=None):
    # Spending runs at :36 and recovery at :09/:39. A 45-minute hold on
    # every hourly schedule would suppress both checks indefinitely.
    def cooldown(row):
        return 20 if workflow == SPENDING and row["event"] == "schedule" else 45

    return not any(row["event"] != "pull_request" and (
        row["status"] != "completed" or
        datetime.fromisoformat(row["createdAt"]) > now - timedelta(minutes=cooldown(row)))
        for row in runs)


def recover(now=None):
    now = now or datetime.now(timezone.utc)
    snapshots = gdp_packets()
    try:
        events = release_calendar(download(CALENDAR))
    except (OSError, HTTPException, ValueError) as exc:
        # Never infer an embargo time. Already captured estimates can still be
        # checked against Pages while the calendar is temporarily unavailable.
        print(f"::warning::GDP calendar unavailable ({type(exc).__name__}). Checking saved releases.")
        events = {}
    if missing_release(events, snapshots, now):
        workflow = UPDATE
    else:
        latest = snapshots[-1]
        stamp = events.get((latest["period"], latest["stage"]))
        publish_error = None
        publish_pending = False
        try:
            live = on_pages()
            if not isinstance(live, list) or not all(isinstance(p, dict) for p in live):
                raise ValueError("Invalid published GDP packets")
            # The checkout can be overtaken while a new estimate publishes.
            if live and live[-1]["released"] > latest["released"]:
                return
            # Staging adds forecast comparisons after building the source packets.
            published = [{k: v for k, v in packet.items() if k != "comparison"}
                         for packet in live]
            publish_pending = published != snapshots
            if publish_pending:
                dispatch_if_due(PUBLISH, now)
        except (OSError, HTTPException, ValueError, KeyError, TypeError, subprocess.SubprocessError) as exc:
            # A Pages outage must not prevent recovery of a stale local snapshot.
            publish_error = exc
        workflow = None
        if not stamp or stamp + timedelta(minutes=20) <= now:
            issue = spending_issue(latest, spending_snapshot())
            if issue:
                print("::warning::Spending snapshot:", issue)
                workflow = SPENDING
            elif publish_error is None and not publish_pending:
                issue = spending_issue(latest, spending_on_pages())
                if issue:
                    print("::warning::Live spending:", issue)
                    workflow = PUBLISH
        if workflow:
            dispatch_if_due(workflow, now)
        if publish_error:
            raise publish_error
        return
    dispatch_if_due(workflow, now)


def dispatch_if_due(workflow, now):
    runs = json.loads(subprocess.check_output([
        "gh", "run", "list", "--workflow", workflow, "--branch", "main",
        "--limit", "20", "--json", "createdAt,status,event"]))
    if retry_allowed(runs, now, workflow):
        print("Recovering GDP data via", workflow)
        subprocess.run(["gh", "workflow", "run", workflow, "--ref", "main"], check=True)


if __name__ == "__main__":
    recover()
