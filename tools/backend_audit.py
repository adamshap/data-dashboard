"""Read-only consistency checks on committed public dashboard snapshots.

An error is a broken invariant. Warnings flag changes for investigation,
including possible releases and revisions not captured by public metadata.
Neither authorizes a repair or a model change.
"""
import argparse
from datetime import date, datetime
import json
import math
import subprocess
from tempfile import TemporaryDirectory
from pathlib import Path
from zoneinfo import ZoneInfo

FORECASTS = ("activity-barometer", "gdp-forecast", "gdp-year-forecast",
             "employment-barometer", "unemployment-barometer",
             "wage-barometer", "tightness-barometer")
ROOT = Path(__file__).resolve().parents[1]


def require(condition, message):
    if not condition:
        raise ValueError(message)


def number(x):
    require(type(x) in (float, int) and math.isfinite(x), "missing or nonfinite reading")
    return x


def same(x, y):
    return math.isclose(number(x), number(y), rel_tol=0, abs_tol=1e-8)


def month(s):
    dt = date.fromisoformat(s + "-01")
    return dt.year * 12 + dt.month


def vintage(s):
    # Some public inputs are observation months and others are dated releases.
    if len(s) == 7:
        return date.fromisoformat(s + "-01")
    dt = datetime.fromisoformat(s.replace("Z", "+00:00"))
    if dt.tzinfo:
        dt = dt.astimezone(ZoneInfo("America/New_York"))
    return dt.date()


def read(root, stem):
    return json.loads((root / (stem + ".json")).read_bytes())


def forecasts(root):
    result = {key: read(root, key) for key in (*FORECASTS, "barometer")}
    extra = read(root, "barometer-measures")
    for horizon, label in ((3, "quarter"), (12, "year")):
        for key in ("headline", "core", "cpi", "core_cpi"):
            if key == "headline":
                f = read(root, "barometer-" + label)
            else:
                f = extra["measures"][key][str(horizon)]
                require(f["measure"] == key, "wrong inflation series")
            require(f["forecast_horizon_months"] == horizon, "wrong inflation horizon")
            require(f["version"] == extra["version"], "mixed inflation builds")
            result[f"{key}-{horizon}"] = f
    return result


def check_history(f):
    history = f["history"]
    require(history, "empty history")
    previous = 0
    for row in history:
        current = month(row["date"])
        require(current > previous, "duplicate or out-of-order history")
        previous = current
        number(row["value"])
        require(0 <= number(row["position"]) <= 1, "invalid historical dial")
        if "target_end" in f:
            require(month(row["target_end"]) == current + f["forecast_horizon_months"],
                    "historical target horizon mismatch")
        if f.get("kind") == "tightness":
            require(month(row["target_period"]) == current + f["forecast_horizon_months"],
                    "historical tightness horizon mismatch")
        for field in ("consensus_release", "input_vintage"):
            if row.get(field):
                require(month(vintage(row[field]).isoformat()[:7]) <= current,
                        "history includes a later vintage")
        if row.get("predicted_surprise") is not None and row.get("consensus") is not None:
            require(same(number(row["consensus"]) + number(row["predicted_surprise"]), row["value"]),
                    "history does not reconcile with survey surprise")
    tail = history[-1]
    require(same(tail["position"], f["position"]), "dial differs from last history")
    period = f.get("target_period", f.get("target_quarter", f.get("target_end")))
    require(period == tail.get("target_period", tail.get("target_end")), "wrong last target")
    if "target_end" in f or not period:
        require(tail["date"] == f["as_of"], "history ends at wrong month")
    if period:
        require(same(f["value"], tail["value"]), "forecast differs from last history")
        for field in ("consensus", "predicted_surprise"):
            if f.get(field) is not None:
                require(same(f[field], tail[field]), "survey differs from last history")
        require(f["importance"] and all(number(v) >= 0 for v in f["importance"].values()),
                "missing or invalid predictor importance")


def check_forecast(key, f, series, warn):
    check_history(f)
    if key == "barometer":
        return
    if key != "activity-barometer" or "contributions" in f:
        drivers = f["contributions"]
        require(drivers and same(math.fsum(map(number, drivers.values())), f["value"]),
                "driver contributions do not sum to forecast")
    if "target_end" in f:
        measure = key.split("-")[0]
        if f["as_of"] != series[measure]["through"]:
            warn("forecast month differs from source")
        for field in ("bls_input_months", "breadth_input_months"):
            require(f[field], "empty inflation input panel")
            for ident, observed in f[field].items():
                source = series[ident.removesuffix("_monthly")]
                if month(observed) < month(source["through"]):
                    warn("inflation input trails available series")
                if month(observed) > month(source["through"]):
                    warn("inflation input ahead of available series")
        return
    cutoff = date.fromisoformat(f["as_of"])
    require(f["as_of_month"] == f["as_of"][:7], "wrong as-of month")
    require(f["input_vintages"], "empty input panel")
    for name, stamp in f["input_vintages"].items():
        dt = vintage(stamp)
        require(dt <= cutoff, "forecast contains a future vintage")
        # The historical help-wanted index ends in December 2014.
        if (name, stamp) != ("barnichon_hwi", "2014-12") and (cutoff - dt).days > 185:
            warn("input over six months old")
    for field in ("consensus_release", "input_vintage"):
        if f.get(field):
            require(vintage(f[field]) <= cutoff, "release after forecast cutoff")


def compare(f, old, warn):
    require(f["as_of"] >= old["as_of"], "forecast date regressed")
    require(f["history"][0]["date"] <= old["history"][0]["date"] or
            len(f["history"]) >= len(old["history"]), "lost historical coverage")
    if old.get("estimator_method") != f.get("estimator_method"):
        warn("estimator identifier changed")
    for field in ("importance", "input_vintages", "bls_input_months", "breadth_input_months"):
        if old.get(field, {}).keys() - f.get(field, {}).keys():
            warn("predictor or input coverage decreased")
        if field != "importance":
            for name, stamp in old.get(field, {}).items():
                if name in f.get(field, {}) and vintage(f[field][name]) < vintage(stamp):
                    warn("input vintage regressed")
    evidence = ("source_sha256", "oil_source_sha256", "version", "as_of", "target_quarter",
                "target_end", "target_period", "input_vintages", "bls_input_months",
                "breadth_input_months", "consensus", "consensus_release", "benchmark")
    if all(f.get(k) == old.get(k) for k in evidence):
        if not same(f["history"][-1]["value"], old["history"][-1]["value"]):
            warn("forecast moved without new input evidence")


def check_release_dates(data, series, warn):
    # Publication may legitimately trail a new source by one refresh.
    # Never demand simultaneous release of the BEA and companion files.
    released = data["source_releases"]
    bea = released["BEA"]
    require(month(data["bea_through"]) < month(data["bea_release_date"][:7]),
            "PCE release before reference month ended")
    if (bea["date"], bea["period"]) != (data["bea_release_date"], data["bea_through"]):
        warn("BEA release metadata differs from source")
    cpi = released["BLS via FRED"]
    if cpi["period"] != data["cpi_through"] or series["cpi"]["through"] != data["cpi_through"]:
        warn("CPI release metadata differs from source")
    for release in (bea, cpi):
        if vintage(release["date"]) > vintage(data["updated_at"]):
            warn("release postdates data snapshot")


def check_decomposition(data, series, warn):
    dates = data["dates"]
    require(dates == sorted(set(dates)), "invalid source calendar")
    for measure in ("headline", "core"):
        parts = [series[f"{part}_{measure}_pce"] for part in ("supply", "demand", "ambiguous")]
        end = series[measure]["through"]
        require(end == data["bea_through"], "PCE source month mismatch")
        through = min(p["through"] for p in parts)
        if any(p["through"] != end for p in parts):
            warn("PCE decomposition and aggregate months differ")
        # Sum only common months. The companion rounds each contribution
        # to hundredths and uses additive changes rather than compounding.
        last = dates.index(min(through, end))
        for horizon, threshold in (("monthly", 0.05), ("year", 0.10)):
            for i in range(max(0, last - 11), last + 1):
                total = math.fsum(number(p["rates"][horizon][i]) for p in parts)
                gap = abs(total - number(series[measure]["rates"][horizon][i]))
                if gap > threshold:
                    warn(f"{measure} {horizon} decomposition diverges from aggregate")


def audit(root, previous=None):
    errors, warnings = [], set()
    scope = "snapshot"
    try:
        data = read(root, "data")
        series = {s["id"]: s for s in data["series"]}
        require(len(series) == len(data["series"]), "duplicate input series")
        check_release_dates(data, series, warnings.add)
        check_decomposition(data, series, warnings.add)
        current = forecasts(root)
        prior = forecasts(previous) if previous else {}
        for scope, f in current.items():
            def warn(msg):
                warnings.add(f"{scope}: {msg}")
            try:
                check_forecast(scope, f, series, warn)
                if previous:
                    compare(f, prior[scope], warn)
            except ValueError as exc:
                errors.append(f"{scope}: {exc}")
    except ValueError as exc:
        errors.append(f"{scope}: {exc}")
    except (TypeError, AttributeError, ArithmeticError, KeyError, IndexError, OSError) as exc:
        errors.append(f"{scope}: invalid snapshot ({type(exc).__name__})")
    return errors, sorted(warnings)


def against_parent(root):
    """Load only public forecast snapshots from the pinned checkout's first parent."""
    with TemporaryDirectory() as tmp:
        previous = Path(tmp)
        for name in (*FORECASTS, "barometer", "barometer-year", "barometer-quarter", "barometer-measures"):
            filename = name + ".json"
            raw = subprocess.check_output(["git", "show", "HEAD^:" + filename], cwd=root)
            (previous / filename).write_bytes(raw)
        return audit(root, previous)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=ROOT)
    baseline = parser.add_mutually_exclusive_group()
    baseline.add_argument("--previous", type=Path)
    baseline.add_argument("--against-parent", action="store_true")
    args = parser.parse_args()
    errors, warnings = against_parent(args.root) if args.against_parent else audit(args.root, args.previous)
    for level, items in (("warning", warnings), ("error", errors)):
        for item in items:
            print(f"::{level}::{item.replace('%', '%25').replace(chr(10), '%0A').replace(chr(13), '%0D')}")
    print(f"Public forecast audit: {len(errors)} errors, {len(warnings)} warnings")
    return int(bool(errors))


if __name__ == "__main__":
    raise SystemExit(main())
