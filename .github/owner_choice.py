"""Notify the owner only about a specific unresolved Chart Genie policy choice."""
import json
import os
from pathlib import Path
import re
import subprocess
from approved_spelling import CASES, key


def alternatives(failed, reviewed):
    # Identical standalone requests with two distinct single-series expectations.
    # A technical failure, different follow-up context or free-form text never qualifies.
    def simple(row):
        result = row.get("result", {})
        series = result.get("series", [])
        return (set(row) == {"group", "request", "result"}
                and set(result) == {"series"} and len(series) == 1
                and re.fullmatch(r"[a-zA-Z0-9_]{1,64}", series[0])
                and re.fullmatch(r"[A-Za-z0-9 ,.?%()/+-]{3,110}", row["request"]))
    if failed not in reviewed or not simple(failed):
        return []
    pairs = sorted({row["result"]["series"][0] for row in reviewed
                    if simple(row) and row["request"] == failed["request"]})
    return pairs if len(pairs) == 2 else []


def main():
    repo = os.environ["GITHUB_REPOSITORY"]
    if repo != "adamshap/data-dashboard":
        raise ValueError("Unexpected repository")
    rows = json.loads(CASES.read_bytes())
    row = next((r for r in rows if key(r) == os.environ["CHOICE_KEY"]), None)
    choices = alternatives(row, rows)
    if not choices:
        return
    run = int(os.environ["GITHUB_RUN_ID"])
    title = f"Chart Genie decision: {row['request']}"
    body = (f"Which series should Chart Genie use for **{row['request']}**?\n\n"
            f"Two reviewed examples disagree. Choose **{choices[0]}**, **{choices[1]}**, "
            "or ask the visitor to clarify. Reply here with your preference. No debugging is needed.\n\n"
            f"[Verification run](https://github.com/{repo}/actions/runs/{run})")
    existing = subprocess.check_output(["gh", "api", "--paginate",
        f"repos/{repo}/issues?state=all&creator=github-actions%5Bbot%5D&per_page=100",
        "--jq", ".[].title"], text=True)
    if title not in existing.splitlines():
        subprocess.run(["gh", "issue", "create", "--repo", repo, "--title", title, "--body", body,
                        "--assignee", "adamshap"], check=True)


if __name__ == "__main__":
    main()
