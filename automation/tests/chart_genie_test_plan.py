"""Select a small safety suite plus changed regressions and nearby cases.

This changes test selection only. Expected clarifications remain explicit cases;
the normal browser runner still treats an unexpected clarification as a miss.
"""
import json
from pathlib import Path
import re
import subprocess


def identity(case):
    return json.dumps(case, sort_keys=True, ensure_ascii=False)


def select_cases(cases, previous=None, groups=(), quick=False, affected=()):
    known = {case["group"] for case in cases}
    unknown = set(groups) - known
    if unknown:
        raise ValueError("Unknown test groups: " + ", ".join(sorted(unknown)))
    if groups:
        return [case for case in cases if case["group"] in groups]
    if not quick:
        return list(cases)
    # One representative from EVERY group prevents a changed-area heuristic
    # from silently omitting a whole feature. Include new/edited cases in full.
    first = {}
    for index, case in enumerate(cases):
        first.setdefault(case["group"], index)
    selected = set(first.values())
    # Preserve the multi-step regressions even on releases with no case edits.
    required = (
        "checkPendingChange", "checkBasketHelp", "calculatorTransition", "checkYieldLegend",
        "checkTaylorScenario", "checkQuarterExport", "checkSurveySelection",
    )
    transition_groups = {
        "Slideshow playback and return", "Scatter axis transformations", "Custom inflation transitions",
        "Flow date readouts", "Stack average index edits", "Treasury comparison continuity",
        "Inflation path category edits", "Oil comparison edits", "Waterfall comparisons and readings", "Genie keyboard navigation",
        "Forecast control recovery", "Labor subgroup history", "Horizon export and timing comparison",
        "Inflation measure and unit switches", "Compact legend axis history", "Inflation view switch persistence", "History range endpoints",
        "Flat paired observations",
        "Goods contribution categories", "Picker punctuation",
        "Loan delinquency scope", "JOLTS follow-up units", "Cumulative chart readings",
        "Interrupt add series before calculator",
        "Real GDP per person",
        "OMB debt units", "Scatter equality switch",
        "Employment direction",
    }
    selected.update(index for index, case in enumerate(cases)
                    if case["group"] in transition_groups or any(case.get(key) for key in required)
                    or case.get("checkDirectPng", {}).get("keepRateTogether")
                    or case.get("checkIterateCustom", {}).get("scenario") == "dismissOverlap"
                    or case.get("checkCustomReview", {}).get("scenario") == "restoredWarning"
                    or case.get("checkCommandBox") == "menus")
    selected.update(index for index, case in enumerate(cases) if case["group"] in affected)
    if previous is not None:
        old = {identity(case) for case in previous}
        changed = {index for index, case in enumerate(cases) if identity(case) not in old}
        selected.update(changed)
        related = {cases[index]["group"] for index in changed}
        for group in related:
            selected.update([index for index, case in enumerate(cases) if case["group"] == group][:3])
    # Guarantee that both clarifications and refusals exercise their own outcome
    # paths even if a group's first case expects a normal chart.
    for kind in ("clarification", "decline"):
        selected.update([index for index, case in enumerate(cases) if kind in case][:2])
    return [case for index, case in enumerate(cases) if index in selected]


def partition_cases(cases, selection, partition, partitions):
    """Split one reviewed selection across runners before local worker sharding."""
    if not 0 <= partition < partitions:
        raise ValueError("Require --partitions >= 1 and 0 <= --partition < --partitions")
    if partitions == 1:
        return cases, selection
    part = cases[partition::partitions]
    if not part:
        raise ValueError("Empty replay partition")
    return part, {**selection, "partition": partition, "partitions": partitions,
                  "totalSelected": len(cases), "selected": len(part),
                  "groups": sorted({case["group"] for case in part}),
                  "requests": [case["request"] for case in part]}


def load_cases(path, *, quick=False, base="HEAD^", groups=()):
    path = Path(path).resolve()
    cases = json.loads(path.read_text(encoding="utf-8"))
    # Parallel replay reports carry only the reviewed cases that failed. Their
    # original expected results and setup remain authoritative on the next run.
    if isinstance(cases, dict):
        if quick or not isinstance(cases.get("replay"), list) or not cases["replay"]:
            raise ValueError("Use a nonempty replay report without --quick")
        cases = cases["replay"]
    previous, affected = None, set()
    if quick and not groups:
        root = Path(__file__).resolve().parents[2]
        relative = path.relative_to(root).as_posix()
        # Fail clearly on a bad base instead of pretending the changed cases
        # were covered. CI checks out enough history; local users can use HEAD.
        result = subprocess.run(["git", "show", f"{base}:{relative}"], cwd=root,
                                capture_output=True, encoding="utf-8")
        if result.returncode:
            raise ValueError(f"Cannot load baseline {base}:{relative}: {result.stderr.strip()}")
        previous = json.loads(result.stdout)
        files = subprocess.run(["git", "diff", "--name-only", base, "--"], cwd=root,
                               capture_output=True, encoding="utf-8", check=True).stdout
        # Inspect changed source lines, not the entire generated parser bundle:
        # a minified bundle mentions every feature even for a one-rule fix.
        diff = subprocess.run(["git", "diff", "--unified=0", base, "--", "app.js", "assets/chart-commands.js"],
                              cwd=root, capture_output=True, encoding="utf-8", check=True).stdout
        changed_text = "\n".join(line[1:] for line in diff.splitlines()
                                 if line.startswith(("+", "-")) and not line.startswith(("+++", "---")))
        if "assets/series-search.mjs" in files or "assets/chart-command-parser.mjs" in files:
            affected.update(("Series lookup", "Catalog comparison recovery", "Avoid unnecessary clarifications",
                             "plain-language comparisons", "Spelling and shorthand"))
        if re.search(r"^(assets/taylor[.-]|tools/\w*taylor|\.github/workflows/update-taylor\.yml)", files, re.M):
            affected.add("Taylor rule calculator")
        areas = {
            r"interactiveChartOpen|standardSeriesView|seriesOrigin|syncCommandBox|runChartPreset|return-to-series|restoreChartEdit":
                ("Interactive chart transitions", "Review navigation"),
            r"switchInflationView|editInflationBreadth|switchBasket": ("Review context", "Iterate breadth"),
            r"scatter|regressionDegree|polynomial": ("scatter",),
            r"residuali|residualiz": ("Residualization", "Residualization shorthand"),
            r"normaliz|anchoredPath|cumulativeGrowth": ("chart transforms", "cumulative growth base"),
            r"axis|chartText|tickFont|gridline": ("Axis labels", "Axis label editing", "Conversational axis edits", "Gridlines"),
            r"contrib|stacked": ("Contribution follow-ups", "Quick chart rates"),
            r"movingAverage|centered|rolling": ("Centered moving averages",),
            r"seriesLabel|directLabel": ("Direct series labels", "Series label fonts"),
            r"pceBasket|cpiBasket|exclusion": ("inflation exclusions",),
        }
        for pattern, related in areas.items():
            if re.search(pattern, changed_text, re.I):
                affected.update(related)
    selected = select_cases(cases, previous, groups, quick, affected)
    if not selected:
        raise ValueError("Test selection is empty")
    return selected, {"suite": "targeted" if groups else "quick" if quick else "full",
                      "base": base if quick and not groups else None,
                      "selected": len(selected), "available": len(cases),
                      "affectedGroups": sorted(affected),
                      "groups": sorted({case["group"] for case in selected}),
                      "requests": [case["request"] for case in selected]}
