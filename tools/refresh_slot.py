"""Coalesce delayed off-peak source refreshes without changing the scheduler."""
from datetime import datetime, timezone, timedelta
import json
import os
import subprocess
from zoneinfo import ZoneInfo

SOURCES = {
    "update-labor.yml": ("15 * * * *", "Refresh labor market sources"),
    "update-spending.yml": ("36 * * * *", "Refresh official spending and sentiment sources"),
}


def off_peak(instant):
    local = instant.astimezone(ZoneInfo("America/New_York"))
    return local.weekday() >= 5 or local.hour < 7 or local.hour >= 20


def covered(env, now, sha, get):
    workflow = env["GITHUB_WORKFLOW_REF"].split("@")[0].split("/")[-1]
    hourly, source = SOURCES[workflow]
    if (env["GITHUB_EVENT_NAME"] != "schedule" or env["GITHUB_REF"] != "refs/heads/main"
            or env["GITHUB_RUN_ATTEMPT"] != "1" or env["SLOT"] != hourly
            or not off_peak(now) or env["GITHUB_SHA"] != sha):
        return False
    runs = get(f"workflows/{workflow}/runs?event=schedule&branch=main&per_page=10")["workflow_runs"]
    current = next(r for r in runs if str(r["id"]) == env["GITHUB_RUN_ID"])
    triggered = datetime.fromisoformat(current["created_at"])
    if not off_peak(triggered) or not timedelta(0) < now-triggered < timedelta(minutes=30):
        return False
    # A prior run finishing late is insufficient. Its actual first source read
    # must have started AFTER our trigger, on the same code and data snapshot.
    for r in runs:
        if (r["id"] == current["id"] or r["conclusion"] != "success" or r["head_sha"] != sha
                or datetime.fromisoformat(r["updated_at"]) <= triggered):
            continue
        jobs = get(f"runs/{int(r['id'])}/jobs")["jobs"]
        for job in jobs:
            if job["name"] != "update" or job["conclusion"] != "success":
                continue
            for step in job["steps"]:
                if step["name"] == source and step["conclusion"] == "success":
                    started = datetime.fromisoformat(step["started_at"])
                    if triggered < started <= now and now-started < timedelta(minutes=5):
                        return True
    return False


def main():
    def get(path):
        return json.loads(subprocess.check_output(
            ["gh", "api", "repos/{owner}/{repo}/actions/" + path], timeout=4,
            stderr=subprocess.DEVNULL))
    try:
        sha = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
        skip = covered(os.environ, datetime.now(timezone.utc), sha, get)
    except Exception:
        print("Cannot confirm coverage. Running the scheduled refresh.")
        return
    if skip:
        print("A successful refresh already read sources after this off-peak trigger.")
        with open(os.environ["GITHUB_OUTPUT"], "a") as output:
            print("covered=true", file=output)


if __name__ == "__main__":
    main()
