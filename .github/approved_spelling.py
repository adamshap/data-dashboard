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


# Patterns and replacement tokens are constants shared by Python and JavaScript.
# Capture groups only preserve the original words, operands and year boundaries.
WORD_ANCHOR = "  // Remove conversational wrappers before matching dates, frequencies and local chart commands.\n"
WORD_MARK = "  // Verified request wording\n"
RULES = (
    ("jobless", r"^(?:give me a graph of |plot |show )?(?:the )?jobless rate$", "show unemployment rate"),
    ("cpi-medical", r"^all healthcare inflation combined [(]CPI[)]$", "show CPI medical care inflation year over year"),
    ("pce-health", r"^PCE healthcare inflation YoY$", "show PCE health care inflation year over year"),
    ("annual-rate", r"^([a-z0-9 ._-]+) (?:y[/]y|yoy|year-on-year)$", "$1 year over year"),
    ("monthly-rate", r"^([a-z0-9 ._-]+) (?:m[/]m|mom)$", "$1 month over month"),
    ("follow-up", r"^now add ([a-z0-9 ._-]+)$", "add $1"),
    ("covid", r"^([a-z0-9 ._-]+) since (?:covid|the pandemic)$", "$1 since 2020"),
    ("quarters", r"^([a-z0-9 ._-]+) (?:q[/]q|qoq)$", "$1 quarter over quarter"),
    ("courtesy", r"^(?:please |can you |could you |would you mind )(show|plot|graph|chart|compare|add|remove|hide|move) ", "$1 "),
    ("show", r"^(?:show me|let me see|give me a graph of|give me a chart of) ", "show "),
    ("comparison", r"^([a-z0-9 ._-]+) vs[.]? ([a-z0-9 ._-]+)$", "$1 versus $2"),
    ("between", r"^((?:show|plot|graph|chart) [a-z0-9 ._-]+) between ([0-9]{4}) and ([0-9]{4})$", "$1 from $2 to $3"),
    ("until", r"^((?:show|plot|graph|chart) [a-z0-9 ._-]+) from ([0-9]{4}) until ([0-9]{4})$", "$1 from $2 to $3"),
    ("years", r"^((?:show|plot|graph|chart) [a-z0-9 ._-]+) for ([0-9]{4}) to ([0-9]{4})$", "$1 from $2 to $3"),
    ("bars", r"^(?:as bars|now make it bars)$", "make it a bar chart"),
    ("grid-off", r"^(?:remove all gridlines|switch off horizontal and vertical gridlines)$", "hide grid lines"),
    ("grid-on", r"^(?:turn the gridlines on|add gridlines)$", "show gridlines"),
    ("legend", r"^restore the legend$", "show the legend"),
)


def wording(row):
    request = row.get("request", "")
    result = row.get("result", {})
    legend = request.lower() == "restore the legend" and result.get("directLabels") is False
    if ((not result.get("series") and not legend) or row.get("clarification") or row.get("declined")
            or len(request) > 600 or re.search(r'["“”=;]|\b(?:title|label|rename|called|caption|annotate|named)\b', request, re.I)):
        return None
    for name, pattern, target in RULES:
        match = re.search(pattern, request, re.I | re.ASCII)
        if not match:
            continue
        expected_ids = {"jobless": "unrate", "cpi-medical": "cpi_detail_sam", "pce-health": "health"}
        if name in expected_ids and result["series"] != [expected_ids[name]]:
            continue
        rate = {"annual-rate": "year", "monthly-rate": "monthly", "quarters": "three",
                "cpi-medical": "year", "pce-health": "year"}.get(name)
        if rate and any(result.get("rates", {}).get(sid) != rate for sid in result["series"]):
            continue
        if name == "follow-up" and (not row.get("setup") or len(result["series"]) < 2):
            continue
        if name == "covid" and result.get("start") != "2020-01":
            continue
        if name == "comparison" and (len(result["series"]) != 2 or request.lower().count(" vs") != 1):
            continue
        if name in ("between", "until", "years"):
            if not (match[2] <= match[3] and str(result.get("start", ""))[:4] == match[2]
                    and str(result.get("end", ""))[:4] == match[3]):
                continue
        if name in ("bars", "grid-off", "grid-on", "legend"):
            if not row.get("setup"):
                continue
            if name == "bars" and set(result.get("styles", [])) != {"bar"}:
                continue
            if name.startswith("grid-") and not row.get("checkGridlines"):
                continue
            if name == "legend" and not (row.get("checkLegend") or "directLabels" in result):
                continue
        control = target
        for i, part in enumerate(match.groups(), 1):
            control = control.replace("$" + str(i), part)
        return name, pattern, target, control + request[match.end():]
    return None


def control_request(row):
    rule = wording(row)
    if rule:
        return rule[-1]
    word, rest = row["request"].split(" ", 1)
    return SPELLINGS[word] + " " + rest


def anchor(row):
    return WORD_ANCHOR if wording(row) else ANCHOR


def family(row):
    rule = wording(row)
    return rule[0] if rule else "spell:" + row["request"].split(" ", 1)[0]


def key(row):
    return hashlib.sha256(json.dumps(row, sort_keys=True).encode()).hexdigest()


def eligible(row):
    if row.get("group", "").startswith("Verified repair "):
        return False
    request = row.get("request", "")
    word = request.split(" ", 1)[0]
    return bool(wording(row)) or (word in SPELLINGS and row.get("group") == "Command typos"
            and row.get("result", {}).get("series") and " " in request
            and not row.get("clarification") and not row.get("declined"))


def patch(text, row):
    if not eligible(row):
        raise ValueError("No preapproved correction")
    rule = wording(row)
    if rule:
        _, pattern, target, _ = rule
        start = text.index("function requestWording(text) {")
        end = text.index("  const normalized=text.trim()", start)
        block = text[start:end]
        insert = WORD_MARK + f'  text=text.replace(/{pattern}/i,"{target}");\n'
        if (text.count(WORD_ANCHOR) != 1 or WORD_ANCHOR not in block or insert in text
                or block.count(WORD_MARK) >= 6 or "return text;" not in block):
            raise ValueError("Unknown or previously repaired normalization")
        return text[:start] + block.replace(WORD_ANCHOR, WORD_ANCHOR + insert) + text[end:]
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
    if os.environ["CASE_KEY"].startswith("display-"):
        import display_repairs
        if display_repairs.select(APP.read_text(encoding="utf8")) != os.environ["CASE_KEY"]:
            raise ValueError("Unconfirmed display failure")
        return next(r for r in rows if r["request"] == "CPI level since 2020" and r.get("checkObservation"))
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
    if action == "complete":
        check_report(json.loads(Path("fixed.json").read_bytes()), 1, 0)
        rows = json.loads(CASES.read_bytes())
        prior = json.loads(Path("prior.json").read_bytes())
        after = json.loads(Path("after.json").read_bytes())
        check_report(after, len(rows), 0)
        if key(rows[:-1]) != Path("prior.sha").read_text():
            raise ValueError("Existing expectations changed")
        for device in ("desktop", "mobile"):
            counts = prior["counts"][device]
            if sum(counts.values()) != len(rows)-1 or any(
                    after["counts"][device].get(k, 0) < n for k, n in counts.items() if k != "miss"):
                raise ValueError("Previously passing coverage lost")
        return
    row = reviewed()
    ticket = os.environ["CASE_KEY"]
    display = ticket.startswith("display-")
    if action == "fixture":
        Path("reproduce.json").write_text(json.dumps([row]))
        Path("prior.sha").write_text(key(json.loads(CASES.read_bytes())))
        control = row if display else dict(row, request=control_request(row))
        Path("control.json").write_text(json.dumps([control]))
    elif action == "baseline":
        check_report(json.loads(Path("control-result.json").read_bytes()), 1, 0)
        report = json.loads(Path("before.json").read_bytes())
        check_report(report, 1, 1)
        failures = report["failures"]
        if (len(failures) != 2 or any(f["request"] != row["request"] for f in failures)
                or any(not re.match(r"wrong |unexpected clarification|unexpected decline|unexpected refusal|gridlines$",
                                    f["problem"], re.I) for f in failures)):
            raise ValueError("Unconfirmed defect or infrastructure failure")
    elif action == "apply":
        body = APP.read_bytes()
        text = body.decode().replace("\r\n", "\n")
        if display:
            import display_repairs
            corrected = display_repairs.restore(text, ticket)
        else:
            corrected = patch(text, row)
        raw = CASES.read_bytes()
        rows = json.loads(raw)
        group = "Verified repair " + ticket
        if any(r["group"] == group for r in rows):
            raise ValueError("Repeated repair requires review")
        regression = dict(row, group=group)
        if display:
            regression["displayContract"] = ticket
        else:
            regression["request"] = control_request(row)
        nl = b"\r\n" if b"\r\n" in raw else b"\n"
        cases = (raw.rstrip()[:-1].rstrip() + b"," + nl + b"  " +
                 json.dumps(regression, separators=(",", ":")).encode() + nl + b"]" + nl)
        if json.loads(cases) != rows + [regression]:
            raise ValueError("Invalid regression")
        CASES.write_bytes(cases)
        out = corrected.replace("\n", "\r\n" if b"\r\n" in body else "\n").encode()
        APP.write_bytes(out)
        with open(os.environ["GITHUB_OUTPUT"], "a") as fp:
            print("digest=" + hashlib.sha256(out + b"\0" + cases).hexdigest(), file=fp)
    else:
        raise ValueError(action)


if __name__ == "__main__":
    main(sys.argv[1])
