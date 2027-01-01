"""Retain actual deployed readings, keyed by forecast and target period."""
import json
from http.client import HTTPException
import re
import subprocess
import sys
import time
from pathlib import Path

from release_comparison import FIELDS, fetch, instant, number


def deployment_time(run, attempt):
    # A candidate can be generated before a release but deployed after it.
    endpoint = (f"repos/adamshap/data-dashboard/actions/runs/{run}/attempts/"
                f"{attempt}/jobs?per_page=100")
    jobs = json.loads(subprocess.check_output(["gh", "api", endpoint]))["jobs"]
    times = [step["completed_at"] for job in jobs
             if job["name"].endswith("release / deploy")
             for step in job["steps"] if step["conclusion"] == "success"
             and "actions/deploy-pages@" in step["name"]]
    if len(times) != 1:
        raise ValueError("Could not verify the previous Pages deployment time")
    instant(times[0])
    return times[0]


def record(history, dials, stamp, release):
    for fields in FIELDS.values():
        for ticker, key in fields:
            dial = dials[key]
            period = dial["period"]
            value = number(dial.get("value"))
            unit = "k" if ticker == "USNFP" else "pp"
            pattern = r"\d{4}Q[1-4]" if ticker == "USGDPQQ" else r"\d{4}-(0[1-9]|1[0-2])"
            if (not re.fullmatch(pattern, period) or dial["unit"] != unit or value is None
                    or round(value, 6) != dial["updates"][-1][1]):
                raise ValueError(f"Unverified published forecast for {ticker}")
            points = history.setdefault(ticker, {}).setdefault(period, [])
            if points and instant(points[-1][0]) > instant(stamp):
                raise ValueError("Forecast archive is newer than the live deployment")
            if not points or points[-1][1] != value:
                points.append([stamp, value, release])
    return history


def recover(html, marker):
    release, sha = marker.split()
    match = re.search(r'<script id="forecast-archive" type="application/json">(.*?)</script>', html, re.S)
    if match:
        archive = json.loads(match[1])
        if archive["release"] != release:
            raise ValueError("Release archive and site marker disagree")
        for fields in FIELDS.values():
            for ticker, _ in fields:
                if not archive["history"].get(ticker):
                    raise ValueError(f"Missing published history for {ticker}")
        return archive
    # The workflow explicitly fetches the deployed source before this step.
    # Allow an empty archive only when upgrading from the old release page.
    if (not re.fullmatch("[0-9a-f]{40}", sha) or 'id="release-data"' not in html
            or "forecast-archive" in html or subprocess.check_output(
                ["git", "ls-tree", "--name-only", sha, "tools/forecast_archive.py"])):
        raise ValueError("Missing release archive")
    return {"history": {}}


def capture(dials_path, output, candidate):
    root = "https://econheatmap.org/"
    for delay in (0, 4, 12):
        time.sleep(delay)
        try:
            query = "?snapshot=" + str(time.time_ns())
            marker = fetch(root + "release-revision.txt" + query).strip()
            release = marker.split()[0]
            if not re.fullmatch(r"\d+-\d+", release):
                raise ValueError("Invalid live revision")
            stamp = deployment_time(*release.split("-"))
            html = fetch(root + "release-day.html" + query)
            archive = recover(html, marker)
            raw = fetch(root + "assets/dial-details.json" + query)
            if marker != fetch(root + "release-revision.txt?after=" + str(time.time_ns())).strip():
                raise ValueError("Site changed during forecast capture")
            record(archive["history"], json.loads(raw), stamp, release)
            archive["release"] = candidate
            dials_path.write_text(raw, encoding="utf8")
            output.write_text(json.dumps(archive, allow_nan=False, separators=(",", ":")), encoding="utf8")
            return
        except (HTTPException, OSError, KeyError, ValueError, subprocess.CalledProcessError):
            if delay == 12:
                raise


if __name__ == "__main__":
    capture(Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3])
