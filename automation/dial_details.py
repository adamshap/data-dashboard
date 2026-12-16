"""Build the on-demand dial explanations from the same release as the dials."""
from collections import defaultdict
from pathlib import Path
import json
import math
from datetime import datetime, timezone
from hashlib import sha256

from pce_components import CPI_COMPONENTS, PPI_COMPONENTS
from industry_ppi import INDUSTRIES


def model_versions(root):
    # Pin the forecasting code and model specifications, not the input snapshots
    # or fitted weights. Scheduled data updates should not restart the chart.
    gdp = ("gdp_consensus.py", "gdp_survey.py")
    labor = ("labor_barometers.py", "model_input_order.py", "activity_barometer.py")
    sources = {
        "monthly": ("pce_nowcast.py", "pce_components.py", "inflation_bridge_inputs.py",
                    "pce_wti.py", "industry_ppi.py", "inflation_breadth_ids.py"),
        "forward": ("barometer.py", "barometer-config.json", "pce_nowcast.py",
                    "pce_wti.py", "industry_ppi.py", "inflation_breadth_ids.py"),
        "activity-barometer": gdp + ("gdp_nowcast.py", "gdp_release_nowcast.py"),
        "gdp-forecast-barometer": gdp,
        "gdp-year-forecast-barometer": gdp + ("gdp_year_forecast.py",),
        "employment-barometer": labor + ("employment_barometer.py",),
        "wage-barometer": labor,
        "tightness-barometer": labor,
    }
    def digest(files):
        contents = [(root/"automation"/f).read_text(encoding="utf-8") for f in files]
        return sha256("\0".join(contents).encode()).hexdigest()[:20]
    # These exact builds added component reporting without changing any estimator.
    # Keep the Dec 14 series intact. Any subsequent source change gets a new ID.
    reporting_only = {
        "02c005cbf04979539cc3": "06dd25ec3d4e8f77311e",
        "965372dc62ca40b6e328": "a98d35db524d0af90500",
        "d9e97f2fd7bdc50e6d3e": "5efca2712442db0b1270",
    }
    versions = {key:digest(files) for key,files in sources.items()}
    return {key:reporting_only.get(version,version) for key,version in versions.items()}


def family(key):
    if "/" not in key:
        return key
    return "monthly" if key.endswith("/now") else "forward"


def inflation_releases(dates):
    # A late industry backfill is still the same PPI release. Count the
    # release month once regardless of how many components were retrieved.
    releases = {}
    for key, date in dates.items():
        if not date:
            continue
        if key == "WPU402101" or key in PPI_COMPONENTS or key in INDUSTRIES or key in ('ppi','ppi_core','ppi_ex_food_energy'):
            key = 'ppi'
        elif key in CPI_COMPONENTS or key in ('cpi','core_cpi') or key.startswith('cpi_breadth'):
            key = 'cpi'
        elif key.startswith('pce_breadth'):
            key = 'pce'
        releases[key] = max(date, releases.get(key,''))
    return releases


def restored_comparisons(previous=None):
    # Both endpoints were published. The intermediate oil-only replay is
    # attribution, never an additional point on the public update chart.
    folder = Path(__file__).parent
    baseline = json.loads((folder/'dial-baseline.json').read_bytes())
    replay = json.loads((folder/'dial-dec15.json').read_bytes())
    result = {}
    for key, reading in replay['readings'].items():
        prior = baseline['readings'][key]
        start, oil, end = (reading[k] for k in ('yesterday','oil_only','today'))
        if prior['value'] != start:
            raise ValueError('Mismatched Dec 14 forecast for '+key)
        stamp = replay['observedUTC']
        version = replay['versions'][family(key)]
        # A post-release model replaced the PPI endpoint. The pre-PPI model
        # and oil-only replay are unchanged. Require an exact public match.
        revised = reading.get("republished")
        old = (previous or {}).get(key, {})
        if (revised and old.get("modelVersion") == revised["modelVersion"]
                and old.get("period") == prior["period"]
                and round(old.get("value", 0), 6) == revised["value"]
                and old.get("updates") == [[baseline["observedUTC"], start], [stamp, end]]):
            end, stamp, version = revised["value"], revised["observedUTC"], revised["modelVersion"]
        result[key] = dict(period=prior['period'],modelVersion=version,
            updates=[[baseline['observedUTC'],start],[stamp,end]],
            drivers=sorted([['Oil prices',round(oil-start,6)],['Producer prices',round(end-oil,6)]],
                           key=lambda pair:-abs(pair[1])))
        if stamp != replay["observedUTC"]:
            result[key]["replayed"] = True
    return result


def record_inputs(row, record):
    """Only date the inputs selected by this fit, never the dashboard build."""
    dates = dict(record.get("input_vintages", {}))
    if record.get("input_vintage"):
        dates = {"gdpnow_atlanta":record["input_vintage"]}
    if record.get("consensus_release"):
        dates["consensus"] = record["consensus_release"]
    if "payroll_consensus" in dates:
        row["payrollConsensus"] = record["consensus"]
    row["releases"] = dates
    row["modelInputs"] = True


def advanced_inputs(row, previous):
    prior = previous.get("releases", {})
    if not row.get("modelInputs"):
        return prior and any(date > prior.get(key, "") for key,date in row["releases"].items())
    # Introducing metadata for an existing input is not a release. A new
    # payroll survey or the first GDPNow vintage can enter mid-forecast.
    if not previous.get("modelInputs"):
        return False
    for key, stamp in row["releases"].items():
        if key == "payroll_consensus":
            if row.get("payrollConsensus") == previous.get("payrollConsensus"):
                continue
        elif key != "gdpnow_atlanta" and key not in prior:
            continue
        if stamp > prior.get(key, ""):
            return True
    return False


def forecast_updates(row, previous, timestamp):
    """Only retain real readings for the same target. Never substitute backtest points."""
    points = []
    current = round(row["value"], 6)
    same_model = previous.get("modelVersion") == row["modelVersion"]
    tracked = "releases" in row and "releases" in previous
    if previous.get("period") == row["period"] and (same_model or tracked):
        for date, value in previous.get("updates", []):
            if (isinstance(date, str) and (date < timestamp or (date == timestamp and value == current)) and
                    (not points or date > points[-1][0]) and math.isfinite(value)):
                points.append([date, value])
    if points and "releases" in row:
        baseline = round(previous.get("value", points[-1][1]), 6)
        if not same_model or not advanced_inputs(row, previous) or baseline == current:
            # A correction cannot be plotted as a data release. If no verified
            # replay exists, restart tracking at the actual published value.
            return points if points[-1][1] == current else [[timestamp, current]]
        if baseline != points[-1][1]:
            points = [[points[-1][0], baseline]]
    if not points or points[-1][1] != current:
        points.append([timestamp, current])
    return points


def seed_updates(root, rows):
    baseline = json.loads((root / "automation/dial-baseline.json").read_bytes())
    versions = model_versions(root)
    stamp = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    for key, row in rows.items():
        group = family(key)
        row["modelVersion"] = versions[group]
        prior = baseline["readings"].get(key)
        previous = {} if not prior else dict(period=prior["period"],
            modelVersion=baseline["versions"][group],
            updates=[[baseline["observedUTC"],prior["value"]]])
        row["updates"] = forecast_updates(row, previous, stamp)


def summarize(terms, labels, delta):
    grouped = defaultdict(float)
    for key, value in sorted(terms.items()):
        key=key.removesuffix("_target")
        if key in ("commodity_wti", "MCOILWTICO", "commodity_brent", "MCOILBRENTEU"):
            label = "Oil prices"
        elif "breadth" in key:
            label = ("CPI" if "cpi" in key else "PCE")+" breadth"
        elif key == "WPU402101" or key in PPI_COMPONENTS or key in INDUSTRIES:
            label = "Producer prices"
        elif key in CPI_COMPONENTS:
            label = "CPI components"
        else:
            label = labels.get(key, key.replace("_"," "))
        grouped[label] += float(value)
    if not math.isclose(sum(grouped.values()), delta, abs_tol=1e-5):
        raise ValueError("Dial movements must reconcile to the change in the reading")
    top = sorted(((k,v) for k,v in grouped.items() if abs(v)>1e-8), key=lambda x:(-abs(x[1]),x[0]))[:3]
    remainder = delta-sum(v for _,v in top)
    if abs(remainder)>1e-6:
        top.append(("Other changes",remainder))
    return top


def target(row):
    return row.get("target_period",row.get("target_end",row["date"]))


def details(current, terms, unit="pp"):
    if terms and not math.isclose(sum(terms.values()),current["value"],abs_tol=1e-6):
        raise ValueError("Dial components must add up to the published reading")
    return dict(value=current["value"], date=current["date"], period=target(current),
                terms=terms, drivers=[], unit=unit)


def indicator_labels(root):
    labels={}
    for filename in ("data.json","labor-data.json"):
        labels.update({r["id"]:r["name"] for r in json.loads((root/filename).read_bytes())["series"]})
    predictors=json.loads((root/"automation/barometer-config.json").read_bytes())["predictors"]
    labels.update({r["id"]:r["name"] for r in predictors if r.get("name")})
    return labels


def build(root, output, nowcasts, forecasts, live_terms):
    def read(name):
        return json.loads((root/(name+".json")).read_bytes())
    result={}
    for measure, bundle in forecasts.items():
        estimate=nowcasts[measure]
        if estimate.get("period"):
            current=dict(date=estimate["period"],value=estimate["monthly"])
            result[measure+"/now"]=details(current,live_terms[measure])
            result[measure+"/now"]["releases"]=inflation_releases(estimate["input_dates"])
        for h,record in bundle.items():
            result[measure+"/"+h]=details(record["history"][-1],record["contributions"])
            result[measure+"/"+h]["releases"]=inflation_releases({
                **record["bls_input_months"], **record["breadth_input_months"],
                "wti":record.get("wti_price_through"), "brent":record.get("brent_price_through")})

    for kind in ("activity","gdp-forecast","gdp-year-forecast","employment","wage","tightness"):
        record=read(kind if kind.startswith("gdp") else kind+"-barometer")
        last=record["history"][-1]
        terms=record.get("contributions")
        if kind=="activity" or kind.startswith("gdp"):
            terms={"Survey consensus":last["consensus"],"Model adjustment":last["predicted_surprise"]}
        unit={"employment":"k","tightness":"V/U"}.get(kind,"pp")
        row = result[kind+"-barometer"]=details(last,terms,unit)
        record_inputs(row, record)
    seed_updates(root, result)
    (output/"assets/dial-details.json").write_text(json.dumps(result,allow_nan=False,separators=(",",":")),encoding="utf-8")


def has_later_oil(row):
    return any(key.startswith("commodity_") and stamp[:7] > row["period"]
               for key, stamp in row.get("releases", {}).items())


def restore_monthly_comparison(key, row, old, replay, before, after):
    # The replay uses each day's archived inputs with the corrected oil cutoff.
    # Seed it only when the current published value matches the verified endpoint.
    pair = replay["readings"].get(key)
    if (pair and row["period"] == replay["period"]
            and row["modelVersion"] == replay["modelVersion"]
            and round(row["value"], 6) == pair[-1]
            and len(row["updates"]) == 1 and row["updates"][-1][0] >= after
            and row["releases"].get("ppi") == replay["period"]
            and all(row["releases"].get(k) == replay["oil_through"]
                    for k in ("commodity_wti", "commodity_brent"))):
        row["updates"] = [[before, pair[0]], [after, pair[1]]]
        row["drivers"] = [["Producer price release", round(pair[1] - pair[0], 6)]]
        row["recalculatedThrough"] = after
    elif old.get("recalculatedThrough") and row["updates"][:2] == old["updates"][:2]:
        row["recalculatedThrough"] = old["recalculatedThrough"]


def carry_forward(path, previous, labels=None):
    """Advance from the last public release, ignoring failed or cancelled builds."""
    rows = json.loads(path.read_bytes())
    stamp = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    restored = restored_comparisons(previous)
    for key, row in rows.items():
        old = previous.get(key, {})
        anchor = restored.get(key)
        if (anchor and (old.get("updates") == anchor["updates"][-1:] or anchor.get("replayed"))
                and anchor["period"] == old.get("period")
                and anchor["modelVersion"] == old.get("modelVersion")):
            old = {**old, **anchor}
        # Older monthly forecasts sometimes used next month's oil prices.
        # Start tracking from the corrected reading instead of carrying those
        # comparisons or their input dates into the new history.
        if key.endswith("/now") and has_later_oil(old):
            continue
        if not old.get("updates"):
            continue
        points = row["updates"] = forecast_updates(row, old, stamp)
        if "releases" in row and old.get("period") == row["period"]:
            # Preserve the high-water mark across a delayed feed or stale cache.
            prior_dates = old.get("releases", {}) if row.get("modelInputs")==old.get("modelInputs") else {}
            for source, prior in prior_dates.items():
                row["releases"][source] = max(prior, row["releases"].get(source,""))
        if "drivers" in row:
            row["drivers"] = []
        if len(points)<2:
            continue
        # A site republish is not a new forecast. Keep the last comparison
        # attached to the exact same two published points.
        if points[-2:] == old["updates"][-2:]:
            if old.get("terms"):
                row["drivers"] = old.get("drivers", [])
                if round(row["value"],6) == points[-1][1] and old.get("value",points[-1][1]) == row["value"]:
                    row["terms"] = old["terms"]
            continue
        before,after = old.get("terms"),row.get("terms")
        if not before or not after or points[-2][0] != old["updates"][-1][0]:
            continue
        changes={k:after.get(k,0)-before.get(k,0) for k in before.keys() | after.keys()}
        row["drivers"] = summarize(changes, labels or {}, points[-1][1]-points[-2][1])
    folder = Path(__file__).parent
    replay = json.loads((folder / "dial-dec15.json").read_bytes())
    baseline = json.loads((folder / "dial-baseline.json").read_bytes())
    for key, row in rows.items():
        restore_monthly_comparison(key, row, previous.get(key, {}), replay["recalculated_monthly"],
                                   baseline["observedUTC"], replay["observedUTC"])
        if key.endswith("/now") and has_later_oil(row):
            raise ValueError("Monthly forecast used oil prices from a later month for " + key)
        if not row.get("updates") or row["updates"][-1][1] != round(row["value"], 6):
            raise ValueError("Forecast history disagrees with dial for " + key)
        drivers = row.get("drivers", [])
        if drivers:
            points = row["updates"]
            if len(points)<2 or abs(sum(v for _,v in drivers)-(points[-1][1]-points[-2][1]))>5e-6:
                raise ValueError("Forecast drivers disagree with update for " + key)
    path.write_text(json.dumps(rows, allow_nan=False, separators=(",",":")), encoding="utf-8")


if __name__ == "__main__":
    import sys
    previous = json.loads(Path(sys.argv[2]).read_bytes())
    if not previous or any(not r.get("updates") for r in previous.values()):
        raise ValueError("Incomplete public dial history. Retry before publishing.")
    carry_forward(Path(sys.argv[1]), previous, indicator_labels(Path(__file__).resolve().parents[1]))
