"""Run every reviewed request in independent browser processes, then merge results."""
import argparse
from collections import Counter
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument("--output", type=Path, required=True)
    args, forwarded = parser.parse_known_args()
    if not 1 <= args.workers <= 4:
        parser.error("--workers must be between 1 and 4")
    env = dict(os.environ)
    env.pop("GITHUB_STEP_SUMMARY", None)
    counts, groups, failures, failed, selection = {}, [], [], False, None
    with TemporaryDirectory(prefix="chart-genie-replay-") as scratch:
        jobs = []
        for index in range(args.workers):
            output = Path(scratch) / f"shard-{index}.json"
            command = [sys.executable, "-u", str(Path(__file__).with_name("check_chart_genie_requests.py")),
                       *forwarded, "--shards", str(args.workers), "--shard", str(index),
                       "--output", str(output)]
            jobs.append((subprocess.Popen(command, env=env), output))
        for process, output in jobs:
            failed |= process.wait() != 0
            if not output.exists():
                failed = True
                groups.append({"category": "Infrastructure", "problem": "Missing shard report",
                               "count": 1, "examples": [{"detail": output.name}]})
                continue
            report = json.loads(output.read_text(encoding="utf-8"))
            selection = report.get("selection", selection)
            failures.extend(report.get("failures", []))
            for viewport, values in report["counts"].items():
                counts.setdefault(viewport, Counter()).update(values)
            groups.extend(report["groups"])
    # Keep a deduplicated --cases fixture inside the existing CI report artifact.
    # Both viewport failures can refer to the same conversation.
    replay = {}
    for failure in failures:
        case = failure.pop("replay", None)
        if case:
            replay[json.dumps(case, sort_keys=True)] = case
    args.output.write_text(json.dumps({"selection": selection, "counts": counts, "groups": groups,
                                      "replay": list(replay.values()),
                                      "failures": failures}, indent=2) + "\n",
                           encoding="utf-8")
    lines = ["### Chart Genie request replay", "",
             f"Selection: {selection['suite']} ({selection['selected']}/{selection['available']} cases)." if selection else "Selection unavailable.", "",
             "| Viewport | Correct | Appropriate clarifications | Declined as expected | Misses |",
             "| --- | ---: | ---: | ---: | ---: |"]
    for viewport, values in counts.items():
        lines.append(f"| {viewport} | {values['correct']} | {values['clarification']} | {values['declined']} | {values['miss']} |")
    summary = "\n".join(lines)
    print(summary, flush=True)
    if destination := os.getenv("GITHUB_STEP_SUMMARY"):
        with open(destination, "a", encoding="utf-8") as handle:
            handle.write(summary + "\n")
    return failed or bool(groups)


if __name__ == "__main__":
    raise SystemExit(main())
