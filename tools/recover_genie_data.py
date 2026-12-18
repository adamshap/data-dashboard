"""Recover one missed or failed Chart Genie public data refresh per weekday slot."""
from datetime import datetime, timedelta, timezone
import json
import subprocess
from zoneinfo import ZoneInfo

WORKFLOW = "update-genie-public.yml"
EASTERN = ZoneInfo("America/New_York")


def due(now, runs):
    deadline = (now - timedelta(minutes=25)).astimezone(EASTERN)
    slot = deadline.replace(hour=17, minute=17, second=0, microsecond=0)
    while slot > deadline or slot.weekday() >= 5:
        slot -= timedelta(days=1)
    if any(run["status"] != "completed" for run in runs):
        return False
    recent = [r for r in runs if datetime.fromisoformat(r["createdAt"]) >= slot]
    if not recent:
        return True
    if any(r["event"] == "workflow_dispatch" or r["conclusion"] == "success" for r in recent):
        return False
    return all(r["conclusion"] == "failure" and
               datetime.fromisoformat(r["createdAt"]) <= now - timedelta(minutes=55)
               for r in recent)


if __name__ == "__main__":
    runs = json.loads(subprocess.check_output([
        "gh", "run", "list", "--workflow", WORKFLOW, "--branch", "main",
        "--limit", "30", "--json", "createdAt,event,conclusion,status"]))
    if due(datetime.now(timezone.utc), runs):
        print("Recovering the missing or failed public series update")
        subprocess.run(["gh", "workflow", "run", WORKFLOW, "--ref", "main"], check=True)
