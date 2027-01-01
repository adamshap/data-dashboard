"""One retry for a transient failure of an unpublished main-branch refresh."""
from datetime import datetime, timedelta, timezone
import json
import os
import re
import subprocess

REPO = "adamshap/data-dashboard"
SOURCES = {
    "update", "update-labor", "update-spending", "update-financial-fiscal",
    "update-chart-price-curves", "update-gdp", "update-genie-public", "update-brent",
    "update-fed-speeches", "update-fomc-tone", "update-pce-detail", "update-taylor",
}
TRANSIENT = re.compile(
    r"^(?:(?:urllib\.error\.)?HTTPError: HTTP Error (?:408|429|500|502|503|504):"
    r"|(?:TimeoutError|socket\.timeout|ConnectionResetError|http\.client\.(?:RemoteDisconnected|IncompleteRead)):"
    r"|urllib\.error\.URLError: <urlopen error (?:timed out|\[Errno (?:-3|104|110)\])"
    r"|curl: \((?:6|7|18|28|52|56)\) )"
)


def transient(log):
    # Only classify fixed error types. No output from the log becomes a command,
    # argument, workflow ID, URL, repair instruction or comment.
    lines = [re.sub(r"^\d{4}-\d\d-\d\dT\S+Z (?:##\[error\])?", "", line)
             for line in log.splitlines()]
    errors = [line for line in lines if re.match(
        r"^(?:[\w.]+(?:Error|Exception|IncompleteRead|RemoteDisconnected|\.timeout):|curl: \()", line)]
    return bool(errors) and all(TRANSIENT.match(line) for line in errors)


def read(path):
    command = ["gh", "api", f"repos/{REPO}/{path}"]
    if re.fullmatch(r"actions/jobs/[0-9]+/logs", path):
        # The CLI rejects color codes even in a pipe. Capture the bytes
        # privately for transient() and never write log content to the terminal.
        return subprocess.run([*command, "--allow-escape-sequences"], capture_output=True,
                              check=True, timeout=30).stdout
    return subprocess.check_output(command, timeout=30)


def get(path):
    return json.loads(read(path))


def eligible(run, now):
    return (run["head_repository"]["full_name"] == REPO and run["head_branch"] == "main"
            and run["path"] in {f".github/workflows/{s}.yml" for s in SOURCES}
            and run["event"] in ("schedule", "workflow_dispatch", "push")
            and run["status"] == "completed" and run["conclusion"] == "failure"
            and run["run_attempt"] == 1 and timedelta(0) <=
            now - datetime.fromisoformat(run["updated_at"]) < timedelta(minutes=30))


def retryable_job(jobs):
    active = [j for j in jobs if j["conclusion"] != "skipped"]
    if len(active) != 1 or active[0]["name"] not in ("update", "capture"):
        return None
    job = active[0]
    failed = [s for s in job["steps"] if s["conclusion"] in ("failure", "timed_out")]
    if job["conclusion"] != "failure" or len(failed) != 1:
        return None
    if re.search(r"commit|push|save|publish|deploy|forecast|barometer|validat|test",
                 failed[0]["name"], re.I):
        return None
    return job["id"]


def choose(run_id, now):
    path = f"actions/runs/{run_id}"
    run = get(path)
    if not eligible(run, now):
        return None
    page = get(path + "/attempts/1/jobs?per_page=100")
    if page["total_count"] != len(page["jobs"]):
        return None
    job = retryable_job(page["jobs"])
    if not job or not transient(read(f"actions/jobs/{int(job)}/logs").decode(errors="replace")):
        return None
    # Give the existing catch-up mechanism priority. Never replay an old revision.
    recent = get(f"actions/workflows/{int(run['workflow_id'])}/runs?branch=main&per_page=10")
    if not recent["workflow_runs"] or recent["workflow_runs"][0]["id"] != run_id:
        return None
    if get("commits/main")["sha"] != run["head_sha"] or not eligible(get(path), now):
        return None
    return int(job)


if __name__ == "__main__":
    job_id = choose(int(os.environ["FAILED_RUN"]), datetime.now(timezone.utc))
    if job_id:
        subprocess.run(["gh", "api", "--method", "POST",
                        f"repos/{REPO}/actions/jobs/{job_id}/rerun"], check=True, timeout=30)
        print(f"Requested one retry for transient source failure in job {job_id}.")
    else:
        print("No eligible transient source failure.")
