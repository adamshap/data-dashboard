"""Reuse exact public file bytes only for differences in computed float noise.

Never edit private state, source data, code, the Git index, or model inputs.
Operate in the refresh job before git add. New metadata, any real revision or
an unrecognized difference keeps the complete candidate intact.
"""
import argparse
import json
import math
from pathlib import Path
import subprocess


FILES = {
    "inflation": ("barometer-quarter.json", "barometer-year.json", "barometer-measures.json"),
    "activity": ("activity-barometer.json", "gdp-forecast.json", "gdp-year-forecast.json"),
    "labor": ("employment-barometer.json", "unemployment-barometer.json"),
}


def unique(pairs):
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise ValueError("Duplicate JSON key")
    return obj


def finite(value):
    result = float(value)
    if not math.isfinite(result):
        raise ValueError("Nonfinite forecast output")
    return result


def derived(path):
    # No fuzzy matching of arbitrary inputs, dates, settings or release evidence.
    if path[:1] == ("measures",):
        if len(path) < 4 or path[1] not in ("core", "cpi", "core_cpi") or path[2] not in ("3", "12"):
            return False
        path = path[3:]
    if len(path) == 1:
        return path[0] in ("position", "value", "predicted_surprise")
    if len(path) == 2:
        return (path[0] in ("importance", "input_importance", "contributions") or
                path[0] == "scale" and path[1] in ("min", "max", "prediction_sd", "min_gap", "max_gap"))
    return (len(path) == 3 and path[:2] == ("history", None) and
            path[2] in ("value", "position", "predicted_surprise", "sd", "consensus"))


def equivalent(a, b, path=()):
    if type(a) is not type(b):
        return False
    if isinstance(a, dict):
        return (list(a) == list(b) and
                all(equivalent(a[k], b[k], (*path, k)) for k in a))
    if isinstance(a, list):
        return len(a) == len(b) and all(equivalent(x, y, (*path, None)) for x, y in zip(a, b))
    if a == b:
        return True
    # Absolute cap in native units, plus a relative guard near zero.
    return (type(a) is float and derived(path) and a * b > 0 and
            abs(a-b) <= 1e-13 and math.isclose(a, b, rel_tol=1e-10, abs_tol=0))


def roundoff(before, candidate):
    def decode(raw):
        obj = json.loads(raw, object_pairs_hook=unique, parse_constant=finite, parse_float=finite)
        if not isinstance(obj, dict) or not obj.get("version"):
            raise ValueError("Missing snapshot version")
        return obj
    return equivalent(decode(before), decode(candidate))


def stabilize(root, group):
    def git(*args):
        return subprocess.check_output(["git", *args], cwd=root)
    names = FILES[group]
    if git("diff", "--cached", "--name-only", "--", *names):
        raise RuntimeError("Refusing to touch already staged forecasts")
    reused = []
    for name in names:
        path = root / name
        if path.is_symlink() or not path.is_file():
            raise ValueError("Expected a generated forecast file")
        before, candidate = git("show", "HEAD:" + name), path.read_bytes()
        if candidate != before and roundoff(before, candidate):
            reused.append((path, before, candidate))
    for path, before, candidate in reused:
        if path.is_symlink() or path.read_bytes() != candidate:
            raise RuntimeError("Concurrent change during snapshot comparison")
        path.write_bytes(before)
    return [path.name for path, _, _ in reused]


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("group", choices=FILES)
    group = parser.parse_args().group
    saved = stabilize(Path(__file__).resolve().parents[1], group)
    print(f"Reused {len(saved)} public snapshots with equivalent output.")
