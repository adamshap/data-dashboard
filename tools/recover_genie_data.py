"""Recover one missed or failed Chart Genie public data refresh per weekday slot."""
from datetime import datetime, timedelta, timezone
import json
import subprocess
from zoneinfo import ZoneInfo

WORKFLOW = "update-genie-public.yml"
EASTERN = ZoneInfo("America/New_York")
SLOTS = ((10, 12), (14, 0), (17, 17))
PRIMARY = "Public series from release clock"


def latest_slot(now):
    local = now.astimezone(EASTERN)
    day = local
    while True:
        if day.weekday() < 5:
            for hour, minute in reversed(SLOTS):
                slot = day.replace(hour=hour, minute=minute, second=0, microsecond=0)
                if slot <= local:
                    return slot
        day -= timedelta(days=1)


def history(workflow, fields):
    return json.loads(subprocess.check_output([
        "gh", "run", "list", "--workflow", workflow, "--branch", "main",
        "--limit", "100", "--json", fields], timeout=20))


def due(now, runs):
    slot = latest_slot(now)
    # Once a new window opens, do not catch up its predecessor during grace.
    if now < slot + timedelta(minutes=25) or any(r["status"] != "completed" for r in runs):
        return False
    dispatches = []
    for run in runs:
        created = datetime.fromisoformat(run["createdAt"])
        if created < slot:
            continue
        # Respect explicit cancellations and other non-retryable outcomes.
        if (run["conclusion"] not in ("failure", "timed_out")
                or created > now - timedelta(minutes=55)
                or run.get("attempt", 1) > 1):
            return False
        if run["event"] == "workflow_dispatch":
            dispatches.append(run.get("displayTitle"))
        elif run["event"] != "schedule":
            return False
    # Missing slot or only failed schedules. One clock primary can coexist
    # with cron. A second dispatch or an unrecognized one consumes the retry.
    return not dispatches or dispatches == [PRIMARY]


def main():
    now = datetime.now(timezone.utc)
    runs = history(WORKFLOW, "createdAt,event,conclusion,status,attempt,displayTitle")
    if due(now, runs):
        print(f"Recovering public series for {latest_slot(now):%Y-%m-%d %H:%M} ET")
        subprocess.run(["gh", "workflow", "run", WORKFLOW, "--ref", "main", "-f", "origin=recovery"],
                       check=True, timeout=25)


if __name__ == "__main__":
    main()
