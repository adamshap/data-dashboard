"""Roll back only a reproducible bot patch on the current deployed commit."""
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

import approved_spelling as rules
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
from monitor_release import marker


def git(*args):
    return subprocess.check_output(["git", *args])


def previous():
    message = git("log", "-1", "--format=%ae%n%B").decode().strip()
    matched = re.fullmatch(
        r"41898282\+github-actions\[bot\]@users\.noreply\.github\.com\n"
        r"Restore verified Chart Genie behavior\n\nChart-Genie-Repair: ((?:display-)?[a-f0-9]{64})",
        message)
    if not matched:
        return
    files = git("diff", "--name-only", "HEAD^", "HEAD").decode().splitlines()
    if files != ["app.js", rules.CASES.as_posix()]:
        return
    old = git("show", "HEAD^:app.js")
    with tempfile.TemporaryDirectory() as tmp:
        base = Path(tmp)
        app, cases = rules.APP, rules.CASES
        try:
            rules.APP = base / "app.js"
            rules.CASES = base / "cases.json"
            rules.APP.write_bytes(old)
            rules.CASES.write_bytes(git("show", "HEAD^:" + cases.as_posix()))
            os.environ.update(CASE_KEY=matched[1], GITHUB_OUTPUT=str(base / "output"))
            rules.main("apply")
            if rules.APP.read_bytes() == app.read_bytes() and rules.CASES.read_bytes() == cases.read_bytes():
                return old
        finally:
            rules.APP, rules.CASES = app, cases


def confirmed(event, live):
    run, attempt, sha = live
    publish = event["name"] == "Publish dashboard"
    if publish and (str(event["id"]), str(event["run_attempt"]), event["head_sha"]) != live:
        return False
    if not publish and event["event"] != "workflow_run":
        return False
    def api(path):
        return subprocess.check_output(["gh", "api", "repos/adamshap/data-dashboard/actions/" + path])
    jobs = json.loads(api(f"runs/{event['id']}/attempts/{event['run_attempt']}/jobs?per_page=100"))
    for job in jobs["jobs"]:
        if not any(s["conclusion"] == "failure" and s["name"] in (
                "Verify safety cases and changed regressions on the live site",
                "Full reviewed suite on the deployed release") for s in job["steps"]):
            continue
        log = api(f"jobs/{job['id']}/logs").decode(errors="replace")
        if not publish and f"Live release {run}-{attempt} at {sha}" not in log:
            continue
        # A failed install, network timeout, or a stale release is not a failed assertion.
        if re.search(r"\| (desktop|mobile) \| \d+ \| \d+ \| \d+ \| [1-9]\d* \|", log):
            return True
    return False


if __name__ == "__main__":
    old = previous()
    if old:
        event = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_bytes())["workflow_run"]
        live = marker()
        if (live[2] == git("rev-parse", "HEAD").decode().strip()
                and confirmed(event, live) and marker() == live):
            rules.APP.write_bytes(old)
