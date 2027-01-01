"""Recheck recent feed failures once a newer source implementation is on main."""
from datetime import datetime, timedelta, timezone
import os
import re
import subprocess

from retry_refresh import REPO, get, read

# Only these workflows support a normal, unforced refresh with the current code.
CHECKS = {
    "update": {
        "Verify official inflation sources": r"RuntimeError: Expectations · Markets: HTTP Error 404: Not Found",
    },
    "update-chart-price-curves": {
        "Verify Treasury curves": r"urllib\.error\.HTTPError: HTTP Error 404: Not Found",
        "Verify demographic indicators": (
            r"ValueError: BLS API returned REQUEST_SUCCEEDED: \["
            r"'No Data Available for Series \w+ Year: \d{4}'"
            r"(?:, 'No Data Available for Series \w+ Year: \d{4}')*\]"),
    },
}


def matches(name, job, log):
    if job["name"] != "update" or job["conclusion"] != "failure":
        return False
    failed = {s["name"] for s in job["steps"] if s["conclusion"] not in ("skipped", "success")}
    if not failed or not failed <= CHECKS[name].keys():
        return False
    # Compare the exception lines, including any conflicting validation errors.
    lines = {re.sub(r"^\S+Z (?:##\[error\])?", "", s) for s in log.splitlines()}
    errors = {s for s in lines if re.match(r"^(?:[\w.]+(?:Error|Exception):|curl: \()", s)}
    return (len(errors) == len(failed) and
            all(any(re.fullmatch(CHECKS[name][step], e) for e in errors) for step in failed))


def latest(name):
    runs = get(f"actions/workflows/{name}.yml/runs?branch=main&per_page=1")["workflow_runs"]
    return runs[0] if runs else None


def candidate(name, source, now):
    run = latest(name)
    if not run or not ((run.get("head_repository") or {}).get("full_name") == REPO and run["head_branch"] == "main"
                       and run["path"] == f".github/workflows/{name}.yml"
                       and run["event"] in ("schedule", "workflow_dispatch", "push")
                       and run["status"] == "completed" and run["conclusion"] == "failure"
                       and run["run_attempt"] == 1):
        return None
    finish = datetime.fromisoformat(run["updated_at"])
    if not now - timedelta(hours=6) <= finish < datetime.fromisoformat(source["commit"]["committer"]["date"]) <= now:
        return None
    old = get(f"commits?sha={run['head_sha']}&path=.github/build-inputs/source.enc&per_page=1")
    if not old or old[0]["sha"] == source["sha"]:
        return None
    run_id = int(run["id"])
    page = get(f"actions/runs/{run_id}/attempts/1/jobs?per_page=100")
    updates = [job for job in page["jobs"] if job["name"] == "update"]
    if page["total_count"] != len(page["jobs"]) or len(updates) != 1:
        return None
    job = updates[0]
    if job["conclusion"] != "failure":
        return None
    log = read(f"actions/jobs/{int(job['id'])}/logs").decode(errors="replace")
    return run if matches(name, job, log) else None


def recheck(head, now):
    source = get("commits?sha=main&path=.github/build-inputs/source.enc&per_page=1")[0]
    for name in CHECKS:
        run = candidate(name, source, now)
        if not run or get("commits/main")["sha"] != head:
            continue
        current = latest(name)
        if not current or any(current[k] != run[k] for k in ("id", "run_attempt", "status", "updated_at")):
            continue
        # Never rerun an obsolete publish workflow. The current workflow applies
        # its normal release calendar, data checks, concurrency and Pages gates.
        subprocess.run(["gh", "api", "--method", "POST",
                        f"repos/{REPO}/actions/workflows/{name}.yml/dispatches",
                        "-f", "ref=main"], check=True, timeout=30, stdout=subprocess.DEVNULL)
        print(f"Requested current {name} checks after source update for run {int(run['id'])}.")


if __name__ == "__main__":
    recheck(os.environ["GITHUB_SHA"], datetime.now(timezone.utc))
