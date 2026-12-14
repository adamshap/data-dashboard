"""Dispatch refreshes missed by the scheduler and recover unpublished data."""
import argparse
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import subprocess
from urllib.error import HTTPError
from urllib.request import urlopen
from zoneinfo import ZoneInfo

from dashboard_data_revision import REVISION_FILE, data_revision
from bls_price_calendar import expected_prices
from source_status import ny_sce_retry_due
from companion_dashboards import needs_publish as companions_need_publish

EASTERN = ZoneInfo("America/New_York")
PACIFIC = ZoneInfo("America/Los_Angeles")
SCHEDULES = {
    "update.yml": (EASTERN, tuple((hour, 31) for hour in range(24) if hour != 8) +
                   ((8, 31), (8, 41), (8, 51), (9, 1), (9, 11), (9, 21)), False),
    "update-labor.yml": (EASTERN, tuple((hour, 15) for hour in range(24)), False),
    "update-spending.yml": (EASTERN, tuple((hour, 36) for hour in range(24)), False),
    "update-financial-fiscal.yml": (EASTERN, ((16, 47), (21, 47)), True),
    "update-chart-price-curves.yml": (EASTERN, ((18, 33), (20, 33)), True),
    "update-pce-detail.yml": (EASTERN, ((13, 17),), True),
}
GRACE = timedelta(minutes=25)
COOLDOWN = timedelta(minutes=55)
ROOT = Path(__file__).resolve().parents[1]
LIVE = "https://adamshap.github.io/data-dashboard/"


def last_slot(now, schedule):
    zone, times, weekdays = schedule
    deadline = now - GRACE
    today = deadline.astimezone(zone).date()
    slots = []
    for days_ago in range(4):
        day = today - timedelta(days=days_ago)
        if weekdays and day.weekday() >= 5:
            continue
        for hour, minute in times:
            # Compare in UTC so the fall-back hour can occur twice.
            for fold in (0, 1):
                start = datetime(day.year, day.month, day.day, hour, minute,
                                 tzinfo=zone, fold=fold).astimezone(timezone.utc)
                if start.astimezone(zone).strftime("%H:%M") == f"{hour:02}:{minute:02}" and start <= deadline:
                    slots.append(start)
        if slots:
            return max(slots)
    raise ValueError("No dashboard refresh slot found")


def created(run):
    return datetime.fromisoformat(run["createdAt"])


def active(runs):
    return any(run["status"] != "completed" for run in runs)


def retry_reason(workflow, runs, now, survey, bls_pending=False):
    if active(runs):
        return None
    latest = max(runs, key=created, default=None)
    if (workflow == "update.yml" and bls_pending and
            (latest is None or created(latest) < now - timedelta(minutes=15))):
        return "a scheduled BLS price release is missing from the data"
    if latest and created(latest) >= now - COOLDOWN:
        return None
    if workflow == "update.yml" and ny_sce_retry_due(survey, runs, now):
        return "the latest NY Fed survey is missing"
    slot = last_slot(now, SCHEDULES[workflow])
    if workflow == "update.yml":
        slot = max(slot, last_slot(now, (PACIFIC, ((17, 5),), False)))
    if latest is None or created(latest) < slot:
        return f"no run since the {slot.isoformat()} scheduled slot"
    if latest["conclusion"] != "success":
        return f"latest run {latest['databaseId']} ended in {latest['conclusion']}"
    return None


def gh(*args):
    return subprocess.run(("gh", *args), cwd=ROOT, check=True, text=True, stdout=subprocess.PIPE).stdout


def list_runs(workflow):
    return json.loads(gh("run", "list", "--workflow", workflow, "--branch", "main",
                         "--limit", "10", "--json", "databaseId,status,conclusion,createdAt,event"))


def live_revision(now):
    try:
        with urlopen(f"{LIVE}{REVISION_FILE}?check={int(now.timestamp())}", timeout=15) as response:
            return response.read(128).decode("ascii").strip()
    except HTTPError as exc:
        if exc.code != 404:
            raise
        return None


def main(dry_run):
    now = datetime.now(timezone.utc)
    series = json.loads((ROOT / "data.json").read_bytes())["series"]
    survey = {item["id"]: item for item in series}
    detail = json.loads((ROOT / "cpi-detail-manifest.json").read_bytes())
    try:
        prices = expected_prices(now)
    except ValueError as exc:
        print(f"Release-specific recovery unavailable: {exc}")
        prices = {"cpi": "", "ppi": ""}
    bls_pending = (detail["through"] < prices["cpi"] or
                   any(survey.get(key, {}).get("through", "") < prices[release]
                       for release, keys in (("cpi", ("cpi", "core_cpi")), ("ppi", ("ppi", "ppi_core")))
                       for key in keys))
    messages, errors, update_runs = [], [], []
    dispatched = False

    def dispatch(workflow, reason):
        if not dry_run:
            gh("workflow", "run", workflow, "--ref", "main")
        action = "Would retry" if dry_run else "Dispatched"
        messages.append(f"{action} {workflow} because {reason}.")

    for workflow in SCHEDULES:
        try:
            runs = list_runs(workflow)
            update_runs.extend(runs)
            reason = retry_reason(workflow, runs, now, survey, bls_pending)
            if reason:
                dispatch(workflow, reason)
                dispatched = True
            else:
                messages.append(f"{workflow} has a current or recent run, or a run is active.")
        except (OSError, ValueError, subprocess.CalledProcessError) as exc:
            errors.append(f"{workflow} recovery check failed ({exc}).")

    try:
        publish_runs = [run for run in list_runs("publish.yml") if run["event"] != "pull_request"]
        if errors or dispatched or active(update_runs + publish_runs):
            messages.append("Pages recovery deferred while a refresh or publication is pending.")
        elif live_revision(now) == data_revision(ROOT) and not companions_need_publish():
            messages.append("Live Pages data revision matches the repository.")
        elif any(created(run) >= now - COOLDOWN for run in publish_runs):
            messages.append("Pages data revision differs. A recent publication has time to propagate.")
        else:
            dispatch("publish.yml", "live Pages data or a companion dashboard has a newer release")
    except (OSError, ValueError, subprocess.CalledProcessError) as exc:
        errors.append(f"Pages recovery check failed ({exc}).")

    for line in messages + errors:
        print(line)
    if "GITHUB_STEP_SUMMARY" in os.environ:
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as summary:
            summary.writelines(f"- {line}\n" for line in messages + errors)
    return bool(errors)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true")
    raise SystemExit(main(parser.parse_args().dry_run))
