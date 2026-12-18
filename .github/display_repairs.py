"""Recognize exact regressions in reviewed five-line contexts."""
from pathlib import Path
import hashlib
import json
import subprocess
import sys

RULES = json.loads(Path(__file__).with_name("display_rules.json").read_bytes())


def matches(text):
    lines = None
    for rule in RULES:
        name, line, good, bad, _, _, digest = rule
        fault = line.replace(good, bad)
        if fault not in text:
            continue
        if lines is None:
            lines = text.split("\n")
        for i, value in enumerate(lines):
            if value != fault or i < 2:
                continue
            context = "\n".join(lines[i-2:i] + [line] + lines[i+1:i+3])
            if hashlib.sha256(context.encode()).hexdigest() == digest:
                yield "display-" + digest, i, rule


def select(text):
    found = list(matches(text))
    return found[0][0] if len(found) == 1 else None


def restore(text, key):
    (actual, i, rule), = matches(text)
    if key != actual:
        raise ValueError("Changed display defect")
    name, line, good, bad, setup, expected, _ = rule
    # Both expressions are trusted literals. Never evaluate source or log text.
    subprocess.run(["node", "-e", "const a=require('node:assert/strict');" + setup +
                    "const want=" + json.dumps(expected) + ";a.notDeepEqual((" +
                    bad + "),want);a.deepEqual((" + good + "),want);"], check=True)
    lines = text.split("\n")
    lines[i] = line
    return "\n".join(lines)


def permanent(text, cases):
    contracts = {"display-" + r[-1]: r for r in RULES}
    for row in cases:
        if row.get("displayContract"):
            name, line, *_ = contracts[row["displayContract"]]
            if "\n" + line + "\n" not in text:
                raise ValueError("Review changed display contract: " + name)


def self_test(text):
    for name, line, good, bad, _, _, digest in RULES:
        fault = line.replace(good, bad)
        damaged = text.replace("\n"+line+"\n", "\n"+fault+"\n")
        assert restore(damaged, "display-"+digest) == text, name
        assert not select(damaged.replace("\n"+fault+"\n", "\n"+fault+"\n// changed\n"))
        print(name)


if __name__ == "__main__":
    body = Path("app.js").read_text(encoding="utf8")
    if sys.argv[1] == "test":
        self_test(body)
    elif list(matches(body)):
        sys.exit("Confirmed reviewed display regression")
    else:
        permanent(body, json.loads(Path("automation/tests/chart_genie_requests.json").read_bytes()))
