"""Reconstruct a bounded Chart Genie command correction from a reviewed case.

No model output, issue body, log, downloaded file or test assertion becomes code.
"""
import hashlib
import json
import os
from pathlib import Path
import re
import sys

APP = Path("app.js")
CASES = Path("automation/tests/chart_genie_requests.json")
# No financial terms, units, numbers, expressions, or operand names.
SPELLINGS = {
    "shwo": "show", "plto": "plot", "polt": "plot",
    "grpah": "graph", "grahp": "graph", "chrat": "chart", "cahrt": "chart",
    "comapre": "compare", "comprae": "compare", "compre": "compare",
    "remvoe": "remove", "remoove": "remove", "chnage": "change",
}
ANCHOR = '    const token=word.toLowerCase();\n'
MARK = '    // Reviewed command spelling\n'


def key(row):
    return hashlib.sha256(json.dumps(row, sort_keys=True).encode()).hexdigest()


def eligible(row):
    request = row.get("request", "")
    word = request.split(" ", 1)[0]
    return (word in SPELLINGS and row.get("group") == "Command typos"
            and row.get("result", {}).get("series") and " " in request
            and not row.get("clarification") and not row.get("declined"))


def patch(text, row):
    if not eligible(row):
        raise ValueError("No preapproved correction")
    word = row["request"].split(" ", 1)[0]
    start = text.index("function correctChartCommand(text) {")
    stop = text.index("    for (const verb of [", start)
    block = text[start:stop]
    if (block.count(ANCHOR) != 1 or block.count(MARK) >= 4 or "text.replace(lead," not in block or text.count(ANCHOR) != 1
            or f'if (token==="{word}")' in block):
        raise ValueError("Unexpected command handler or previous repair")
    insert = MARK + f'    if (token==="{word}") return prefix+"{SPELLINGS[word]}";\n'
    return text[:start] + block.replace(ANCHOR, ANCHOR + insert) + text[stop:]


def reviewed():
    rows = json.loads(CASES.read_bytes())
    matches = [row for row in rows if eligible(row) and key(row) == os.environ["CASE_KEY"]]
    if len(matches) != 1:
        raise ValueError("Expected one independently verified fixture")
    return matches[0]


def check_report(report, size, misses):
    for device in ("desktop", "mobile"):
        counts = report["counts"][device]
        if counts.get("miss", 0) != misses or sum(counts.values()) != size:
            raise ValueError("Incomplete or unexpected result on " + device)
    if not misses and (report.get("groups") or report.get("failures")):
        raise ValueError("Unresolved failures")


def main(action):
    row = reviewed()
    if action == "fixture":
        Path("reproduce.json").write_text(json.dumps([row]))
        word, rest = row["request"].split(" ", 1)
        control = dict(row, request=SPELLINGS[word] + " " + rest)
        Path("control.json").write_text(json.dumps([control]))
    elif action == "baseline":
        report = json.loads(Path("before.json").read_bytes())
        check_report(report, 1, 1)
        failures = report["failures"]
        if (len(failures) != 2 or any(f["request"] != row["request"] for f in failures)
                or any(not re.match(r"wrong |unexpected clarification|unexpected decline|unexpected refusal",
                                    f["problem"], re.I) for f in failures)):
            raise ValueError("Unconfirmed defect or infrastructure failure")
    elif action == "complete":
        check_report(json.loads(Path("after.json").read_bytes()), len(json.loads(CASES.read_bytes())), 0)
    elif action == "apply":
        body = APP.read_bytes()
        corrected = patch(body.decode().replace("\r\n", "\n"), row)
        out = corrected.replace("\n", "\r\n" if b"\r\n" in body else "\n").encode()
        APP.write_bytes(out)
        with open(os.environ["GITHUB_OUTPUT"], "a") as fp:
            print("digest=" + hashlib.sha256(out).hexdigest(), file=fp)
    else:
        raise ValueError(action)


if __name__ == "__main__":
    main(sys.argv[1])
