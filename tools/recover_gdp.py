"""Recheck the scheduled GDP release and the actual packets served by Pages."""
from datetime import datetime, timedelta, timezone
import json
import re
import subprocess
import time
from urllib.request import urlopen

from gdp_release import CALENDAR, FIRST, download, release_calendar
from stage_release_days import gdp_packets

UPDATE = "update-gdp.yml"
PUBLISH = "publish.yml"


def missing_release(events, packets, now):
    due = [(p, stage) for (p, stage), stamp in events.items()
           if p >= FIRST and stamp + timedelta(minutes=20) <= now]
    available = {(row["period"], row["stage"]) for row in packets}
    return bool(due and max(due) not in available)


def on_pages():
    url = f"https://econheatmap.org/release-day.html?check={time.time_ns()}"
    with urlopen(url, timeout=20) as response:
        match = re.search(rb'<script[^>]*id="release-data"[^>]*>(.*?)</script>', response.read(), re.S)
    if not match:
        raise ValueError("Could not read the published release packets")
    return json.loads(match[1]).get("gdp", [])


def retry_allowed(runs, now):
    return not any(row["event"] != "pull_request" and (
        row["status"] != "completed" or
        datetime.fromisoformat(row["createdAt"]) > now - timedelta(minutes=45))
        for row in runs)


def recover():
    now = datetime.now(timezone.utc)
    snapshots = gdp_packets()
    if missing_release(release_calendar(download(CALENDAR)), snapshots, now):
        workflow = UPDATE
    else:
        live = on_pages()
        # The recovery checkout can be overtaken while a new estimate publishes.
        if live == snapshots or (live and live[-1]["released"] > snapshots[-1]["released"]):
            return
        workflow = PUBLISH
    runs = json.loads(subprocess.check_output([
        "gh", "run", "list", "--workflow", workflow, "--branch", "main",
        "--limit", "20", "--json", "createdAt,status,event"]))
    if retry_allowed(runs, now):
        print("Recovering missing GDP release via", workflow)
        subprocess.run(["gh", "workflow", "run", workflow, "--ref", "main"], check=True)


if __name__ == "__main__":
    recover()
