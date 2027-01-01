"""Retain actual deployed readings, keyed by forecast and target period."""
import hashlib
import json
from http.client import HTTPException
import re
import subprocess
import sys
import time
from pathlib import Path

from release_comparison import FIELDS, comparison_rows, fetch, instant, number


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


def valid_period(ticker, period):
    pattern = r"\d{4}Q[1-4]" if ticker == "USGDPQQ" else r"\d{4}-(0[1-9]|1[0-2])"
    return isinstance(period, str) and re.fullmatch(pattern, period)


def history_digest(history):
    return hashlib.sha256(json.dumps(history, sort_keys=True, allow_nan=False).encode()).hexdigest()


def sealed(archive, dials):
    # The embedded history ends at the preceding deployment. Bind the candidate
    # dials separately, without treating them as published until the next capture.
    return dict(release=archive["release"], history=archive["history"],
                history_sha256=history_digest(archive["history"]),
                dials_sha256=hashlib.sha256(dials).hexdigest())


def record(history, dials, stamp, release):
    deployed = instant(stamp)
    for fields in FIELDS.values():
        for ticker, key in fields:
            dial = dials[key]
            period = dial["period"]
            value = number(dial.get("value"))
            unit = "k" if ticker == "USNFP" else "pp"
            updates = dial.get("updates")
            if (not valid_period(ticker, period) or dial["unit"] != unit or value is None
                    or not updates or len(updates[-1]) != 2 or instant(updates[-1][0]) > deployed
                    or round(value, 6) != number(updates[-1][1])):
                raise ValueError(f"Unverified published forecast for {ticker}")
            points = history.setdefault(ticker, {}).setdefault(period, [])
            if points:
                last = instant(points[-1][0])
                if last > deployed or (last == deployed and points[-1][1] != value):
                    raise ValueError("Forecast archive conflicts with the live deployment")
            if not points or points[-1][1] != value:
                points.append([stamp, value, release])
    return history


def validate_history(history, deployed):
    if not isinstance(history, dict):
        raise ValueError("Invalid forecast history")
    for fields in FIELDS.values():
        for ticker, _ in fields:
            periods = history.get(ticker)
            if not isinstance(periods, dict) or not periods:
                raise ValueError(f"Missing published history for {ticker}")
            for period, points in periods.items():
                if not valid_period(ticker, period) or not isinstance(points, list) or not points:
                    raise ValueError(f"Invalid history for {ticker} {period}")
                last = None
                for point in points:
                    if not isinstance(point, list) or len(point) != 3:
                        raise ValueError(f"Invalid publication for {ticker}")
                    stamp, value, revision = point
                    when = instant(stamp)
                    if (number(value) is None or not isinstance(revision, str)
                            or not re.fullmatch(r"\d+-\d+", revision)
                            or (last and when <= last) or (deployed and when > deployed)):
                        raise ValueError(f"Invalid publication for {ticker} {period}")
                    last = when


def recover(html, marker, deployed=None):
    release, sha = marker.split()
    match = re.search(r'<script id="forecast-archive" type="application/json">(.*?)</script>', html, re.S)
    if match:
        archive = json.loads(match[1])
        if archive["release"] != release:
            raise ValueError("Release archive and site marker disagree")
        validate_history(archive["history"], deployed)
        # Older deployments predate both checksums.
        if "history_sha256" in archive or "dials_sha256" in archive:
            if (archive.get("history_sha256") != history_digest(archive["history"])
                    or not re.fullmatch("[0-9a-f]{64}", archive.get("dials_sha256", ""))):
                raise ValueError("Damaged forecast archive")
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
            archive = recover(html, marker, instant(stamp))
            raw = fetch(root + "assets/dial-details.json" + query)
            if "dials_sha256" in archive and hashlib.sha256(raw.encode()).hexdigest() != archive["dials_sha256"]:
                raise ValueError("Dial file and release archive disagree")
            if marker != fetch(root + "release-revision.txt?after=" + str(time.time_ns())).strip():
                raise ValueError("Site changed during forecast capture")
            record(archive["history"], json.loads(raw), stamp, release)
            archive = dict(release=candidate, history=archive["history"], previous=comparison_rows(html))
            dials_path.write_text(raw, encoding="utf8")
            output.write_text(json.dumps(archive, allow_nan=False, separators=(",", ":")), encoding="utf8")
            return
        except (HTTPException, OSError, KeyError, ValueError, subprocess.CalledProcessError):
            if delay == 12:
                raise


if __name__ == "__main__":
    capture(Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3])
