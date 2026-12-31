"""Resolve the public deployment against trusted main and audit its GitHub checks."""
from http.client import HTTPException
import json
import os
import re
import subprocess
import sys
import time
from datetime import datetime, timedelta, timezone
from urllib.request import urlopen

REPO = os.environ.get("GITHUB_REPOSITORY", "adamshap/data-dashboard")


def api(path):
    return json.loads(subprocess.check_output(["gh", "api", f"repos/{REPO}/{path}"]))


def marker():
    for attempt in range(3):
        try:
            with urlopen(f"https://econheatmap.org/release-revision.txt?check={time.time_ns()}", timeout=12) as response:
                body = response.read(257)
            if len(body) > 256:
                raise ValueError("Invalid release marker")
            raw = body.decode().strip()
            match = re.fullmatch(r"([0-9]+)-([0-9]+) ([0-9a-f]{40})", raw)
            if not match:
                raise ValueError("Invalid release marker")
            return match.groups()
        except (OSError, HTTPException, ValueError):
            if attempt == 2:
                raise
            time.sleep(4)


def includes(base, head):
    return base == head or api(f"compare/{base}...{head}?per_page=1")["status"] in ("ahead", "identical")


def audit(run, attempt, sha, now):
    cutoff = (now - timedelta(hours=6)).strftime("%Y-%m-%dT%H:%M:%SZ")
    # A fresh push must not reset the deadline for an earlier unpublished change.
    for path in ("app.js", "automation/tests/chart_genie_requests.json", "assets/chart-command-parser.mjs"):
        commits = api(f"commits?sha=main&path={path}&until={cutoff}&per_page=1")
        if commits and not includes(commits[0]["sha"], sha):
            raise RuntimeError(f"{path} has unpublished changes older than six hours")
    prefix = f"actions/runs/{run}/attempts/{attempt}"
    jobs = api(prefix + "/jobs?per_page=100")["jobs"]
    # A failed prerequisite is definitive even while check-live is queued.
    for job in jobs:
        name = job["name"].split(" / ")[-1]
        if name == "check-pce" or name.startswith(("replay-live (", "inspect-live (")):
            result = job["conclusion"]
            if result and result != "success":
                raise RuntimeError(f"{name}: {result} at https://github.com/{REPO}/actions/runs/{run}")
    for viewport in ("desktop", "mobile"):
        name = f"check-live ({viewport})"
        matches = [j for j in jobs if j["name"].split(" / ")[-1] == name]
        if any(j["conclusion"] == "success" for j in matches):
            continue
        if any(j["conclusion"] for j in matches) or api(prefix)["run_started_at"] <= cutoff:
            raise RuntimeError(f"Missing successful {name} at https://github.com/{REPO}/actions/runs/{run}")
        print(f"{name} still pending")


def main():
    run, attempt, sha = marker()
    if not includes(sha, "main"):
        raise RuntimeError("Live revision is outside main")
    print(f"Live release {run}-{attempt} at {sha}")
    if sys.argv[1:] == ["--resolve"]:
        if not includes(os.environ["TRIGGER_SHA"], sha):
            raise RuntimeError("The live site does not include the triggering revision")
        with open(os.environ["GITHUB_OUTPUT"], "a") as output:
            print(f"release={run}-{attempt}\nsha={sha}", file=output)
    else:
        audit(run, attempt, sha, datetime.now(timezone.utc))


if __name__ == "__main__":
    main()
