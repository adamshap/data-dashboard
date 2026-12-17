"""Build the on-demand dial explanations from the same release as the dials."""
from collections import defaultdict
from pathlib import Path
import json
import math
from datetime import datetime, timezone
from hashlib import sha256

from pce_components import CPI_COMPONENTS, PPI_COMPONENTS
from industry_ppi import INDUSTRIES
from pce_nowcast import CPI, MEASURES
from gdp_activity_releases import SERIES as GDP_ACTIVITY_SERIES, PARAMETERS as GDP_ACTIVITY_PARAMETERS


def model_versions(root):
    # Pin the forecasting code and model specifications, not the input snapshots
    # or fitted weights. Scheduled data updates should not restart the chart.
    gdp = ("gdp_consensus.py", "gdp_survey.py")
    forward_gdp = gdp + ("gdp_forward.py", "gdp_monthly_claims.py", "gdp_activity_releases.py",
                         GDP_ACTIVITY_PARAMETERS, "gdp_targets.py")
    labor = ("labor_barometers.py", "model_input_order.py", "activity_barometer.py")
    sources = {
        "monthly": ("pce_nowcast.py", "pce_components.py", "inflation_bridge_inputs.py",
                    "pce_wti.py", "industry_ppi.py", "inflation_breadth_ids.py"),
        "forward": ("barometer.py", "barometer-config.json",
                    "pce_wti.py", "industry_ppi.py", "inflation_breadth_ids.py"),
        "activity-barometer": gdp + ("gdp_nowcast.py", "gdp_release_nowcast.py", "gdp_targets.py"),
        "gdp-forecast-barometer": forward_gdp,
        "gdp-year-forecast-barometer": forward_gdp + ("gdp_year_forecast.py",),
        "employment-barometer": labor + ("employment_barometer.py",),
        "wage-barometer": labor + ("wage_ridge.py",),
        "tightness-barometer": labor,
    }
    def digest(group, files):
        contents = [(root/"automation"/f).read_text(encoding="utf-8") for f in files]
        if group == "forward":
            # Only these two constants are imported from the monthly estimator.
            contents.append(json.dumps([CPI, MEASURES], sort_keys=True))
        return sha256("\0".join(contents).encode()).hexdigest()[:20]
    # These exact builds can share a history ID. Later source changes get a new ID.
    compatible_builds = {
        # Only the wage fit changed in the shared labor builder.
        "0fac95ae23179fdd67e3": "5eb6560258ad186203ad",
        "8e1b2fb87331db337ced": "469c69a315a5343163e9",
        # Payroll uses a two-month minimum even for ECI and weekly earnings.
        "f10f7fa1d403b4306a60": "5eb6560258ad186203ad",
        "3d3414b486f7d44e5c64": "25cba43b77643988b7ae",
        "02c005cbf04979539cc3": "06dd25ec3d4e8f77311e",
        "965372dc62ca40b6e328": "a98d35db524d0af90500",
        "d9e97f2fd7bdc50e6d3e": "5efca2712442db0b1270",
        # The current-quarter GDP blend starts earlier with the same estimator.
        # The GDPNow input change starts its own segment in forecast_updates.
        "0a5dacdad09f15831a62": "f2273ca0c8f81d216edb",
        # The BEA-confirmed rollover changes the target clock, not the
        # coefficients or the comparability of the active forecast window.
        "a1eaaf0c1fed64c57747": "f2273ca0c8f81d216edb",
        "a8170c4b4eda2983c23c": "a165e395b3039984566f",
        "225905ea44aea05d1a41": "761a4041a7671e1247b9",
    }
    versions = {key:digest(key, files) for key,files in sources.items()}
    return {key:compatible_builds.get(version,version) for key,version in versions.items()}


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


def forward_releases(record, sources, series):
    """Track releases for all fitted predictors, including revised lagged history."""
    dates = {}
    for key in record["input_importance"]:
        if key in ("MCOILWTICO", "MCOILBRENTEU"):
            name = "wti" if key == "MCOILWTICO" else "brent"
            dates[name] = record[name + "_price_through"]
            continue
        source = sources[key]
        item = series[source]
        stamp = item.get("source_release_date") or item.get("source_as_of") or item["through"]
        if item.get("source_edition") == "final":
            stamp += "-final"
        # Multiple transformations of a source belong to the same release.
        # The price and breadth overrides use the actual month selected by the fit.
        if "_breadth_" in source:
            stamp = record["breadth_input_months"].get(key, item["through"])
        else:
            stamp = record["bls_input_months"].get(key, stamp)
        if not stamp:
            raise ValueError("Missing forecast input date for " + source)
        dates[source] = max(stamp, dates.get(source, ""))
    return inflation_releases(dates)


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
        # The November ZORI release revised earlier rents too. Its eight
        # published forecasts survived, but only their last points were kept.
        # Restore only the exact affected publication, never a later forecast.
        rent = replay["rent_release"]
        value = rent["readings"].get(key)
        point = [rent["observedUTC"], value]
        if (value is not None and old.get("updates") == [point]
                and old.get("modelVersion") == rent["modelVersion"]
                and old.get("period") == prior["period"]
                and round(old.get("value", 0), 6) == value):
            result[key]["modelVersion"] = rent["modelVersion"]
            result[key]["updates"].append(point)
            result[key]["drivers"] = [["Zillow rent update", round(value - end, 6)]]
        if stamp != replay["observedUTC"]:
            result[key]["replayed"] = True
    # The same forecasts were public throughout Dec 9–16. Restore that
    # comparison once, while each dial still has its initial tracking point.
    gdp_week = gdp_history()
    for key, reading in gdp_week["readings"].items():
        old = (previous or {}).get(key, {})
        value = reading["value"]
        if (old.get("updates") == [[gdp_week["trackedSinceUTC"], value]]
                and old.get("period") == reading["period"]
                and old.get("modelVersion") == reading["modelVersion"]
                and round(old.get("value", 0), 6) == value):
            result[key] = dict(period=reading["period"], modelVersion=reading["modelVersion"],
                               updates=[[p["observedUTC"], value] for p in gdp_week["publications"]],
                               drivers=[], replayed=True)
    return result


def gdp_history():
    return json.loads(Path(__file__).with_name("gdp-dec16-history.json").read_bytes())


def gdp_data_comparison(row, archive):
    """Extend the comparable series with one estimate from archived releases."""
    prior = archive["readings"]["activity-barometer"]
    news = archive["gdpnowUpdate"]
    segments = row.get("earlierSegments", [])
    first_date, first_value = row["updates"][0]
    if (row["period"] == prior["period"] and row["modelVersion"] == prior["modelVersion"]
            and segments and first_date[:10] == news["to"]
            and segments[-1]["updates"][-1][1] == prior["value"]
            and row.get("releases", {}).get("gdpnow_atlanta", "") >= news["to"]
            and first_value == round(news["after"], 6)):
        return dict(baseline=[news["from"]+"T12:00:00Z", round(news["before"], 6)],
                    date=news["to"], releases=news["releases"],
                    change=round(news["after"]-news["before"], 6))


def forward_data_comparison(row, replay):
    """Attach a dated release comparison to its verified publication only."""
    if (row.get("gdpBlend") and row["period"] == replay["period"]
            and row["modelVersion"] == replay["modelVersion"]
            and row["updates"][0] == replay["published"]):
        baseline, ending = replay["baseline"], replay["published"]
        if (baseline[0] >= ending[0] or not replay["drivers"]
                or not math.isclose(sum(value for _, value in replay["drivers"]),
                                    ending[1]-baseline[1], abs_tol=1e-6)):
            raise ValueError("Forward GDP release comparison disagrees with the published reading")
        return {k:replay[k] for k in ("baseline","date","drivers")}


GDP_SOURCES = {"real_gdp":"gdp", "real_pce":"consumption", "payems":"payroll",
               "industrial_production":"production", "housing_starts":"housing", "unrate":"unemployment",
               "consensus":"consensus", "gdpnow_atlanta":"gdpnow_atlanta"}
GDP_BASE_LABELS = {"consensus":"Philly Fed consensus", "gdp":"Long-run GDP growth",
                   "initial_claims":"Initial jobless claims"}
GDP_BLEND_LABELS = {**GDP_BASE_LABELS,**{key:spec[1] for key,spec in GDP_ACTIVITY_SERIES.items()}}
GDP_BLEND_MODES = {"survey_trend_claims", "survey_trend_claims_activity"}


def check_model_inputs(record, row):
    """Every fitted source needs a vintage, independent of its fitted weight."""
    if record.get("forecast_mode") in GDP_BLEND_MODES:
        expected = set(GDP_BLEND_LABELS if record["forecast_mode"] == "survey_trend_claims_activity"
                       else GDP_BASE_LABELS)
        if expected != record["contributions"].keys():
            raise ValueError("Incomplete GDP blend contributions")
    elif record["model"] == "ridge" and record.get("kind") != "wage":
        # Growth, gaps and quarter-to-date terms share their source vintage.
        expected = {GDP_SOURCES[key] for key in record["importance"]}
        if "consensus" not in expected:
            raise ValueError("Missing GDP consensus input")
    else:
        expected = record["importance"].keys() - {"month_of_quarter"}
        if record.get("forecast_mode") == "consensus_plus_surprise":
            expected.add("payroll_consensus")
    missing = expected - row["releases"].keys()
    extra = row["releases"].keys() - expected
    if missing or extra or not all(row["releases"].values()):
        raise ValueError(f"Inconsistent forecast inputs: missing {sorted(missing)}, extra {sorted(extra)}")


def labor_release_details(row, snapshot, specs):
    """Pair verified release dates with the input data, including weekly revisions."""
    series = {item["id"]:item for item in snapshot["series"]}
    rates = {spec["id"]:spec["rates"] for spec in specs}
    dates = snapshot["dates"]
    details = {}
    for key, stamp in row["releases"].items():
        if key == "payroll_consensus":
            continue
        item = series[key]
        source = snapshot.get("series_releases", {}).get(key)
        # A newer observation can be intentionally excluded (weather-adjusted
        # payrolls, for example). Never borrow its posting date for an older fit.
        if (not source or stamp[:7] != item["through"]
                or source["period"] != item.get("source_period", item["through"])):
            continue
        digest = sha256()
        for rate in rates[key]:
            raw = item["rates"]["reported" if rate == "change" else rate]
            for month, value in zip(dates, raw, strict=True):
                if month > stamp[:7]:
                    break
                if value is not None:
                    digest.update(f"{rate}:{month}:{float(value)};".encode())
        details[key] = [source["date"], digest.hexdigest()[:16]]
    row["releaseDetails"] = details


def record_inputs(row, record):
    """Only date the inputs selected by this fit, never the dashboard build."""
    dates = dict(record.get("input_vintages", {}))
    if record.get("input_vintage"):
        dates["gdpnow_atlanta"] = record["input_vintage"]
    if record.get("consensus_release"):
        dates["consensus"] = record["consensus_release"]
    if "payroll_consensus" in dates:
        row["payrollConsensus"] = record["consensus"]
    row["releases"] = dates
    row["modelInputs"] = True


def model_releases(row, previous):
    """Require a new observation or a dated revision of an existing input."""
    if not previous.get("modelInputs"):
        return []
    prior = previous["releases"]
    advanced = []
    for key, stamp in row["releases"].items():
        if key == "payroll_consensus":
            if row.get("payrollConsensus") == previous.get("payrollConsensus"):
                continue
        elif key != "gdpnow_atlanta" and key not in prior:
            continue
        if stamp > prior.get(key, ""):
            advanced.append(key)
        elif stamp == prior.get(key):
            before = previous.get("releaseDetails", {}).get(key)
            after = row.get("releaseDetails", {}).get(key)
            if before and after and after[0] > before[0] and after[1] != before[1]:
                advanced.append(key)
    return advanced


def advanced_inputs(row, previous):
    prior = previous.get("releases", {})
    if not row.get("modelInputs"):
        # Registering additional tracked predictors is not itself a release.
        return prior and any(date > prior.get(key, "") for key,date in row["releases"].items()
                             if not row.get("forwardInputs") or key in prior)
    return bool(model_releases(row, previous))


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
        # The GDPNow handoff starts a separate sequence of readings.
        phase_change = ("gdpnow_atlanta" in row["releases"]) != ("gdpnow_atlanta" in previous.get("releases", {}))
        if phase_change or not same_model:
            return [[timestamp, current]]
        if not advanced_inputs(row, previous) or baseline == current:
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
    series = {r["id"]:r for r in read("data")["series"]}
    sources = {p["id"]:p.get("source_id", p["id"])
               for p in read("automation/barometer-config")["predictors"]}
    for measure, bundle in forecasts.items():
        estimate=nowcasts[measure]
        if estimate.get("period"):
            current=dict(date=estimate["period"],value=estimate["monthly"])
            result[measure+"/now"]=details(current,live_terms[measure])
            result[measure+"/now"]["releases"]=inflation_releases(estimate["input_dates"])
        for h,record in bundle.items():
            result[measure+"/"+h]=details(record["history"][-1],record["contributions"])
            result[measure+"/"+h]["releases"] = forward_releases(record, sources, series)
            result[measure+"/"+h]["forwardInputs"] = True

    labor = read("labor-data")
    for kind in ("activity","gdp-forecast","gdp-year-forecast","employment","wage","tightness"):
        record=read(kind if kind.startswith("gdp") else kind+"-barometer")
        last=record["history"][-1]
        terms=record.get("contributions")
        blend = record.get("forecast_mode") in GDP_BLEND_MODES
        if kind=="activity" or (kind.startswith("gdp") and not blend):
            terms={"Survey consensus":last["consensus"],"Model adjustment":last["predicted_surprise"]}
        unit={"employment":"k","tightness":"V/U"}.get(kind,"pp")
        row = result[kind+"-barometer"]=details(last,terms,unit)
        if blend:
            row["gdpBlend"] = True
        record_inputs(row, record)
        check_model_inputs(record, row)
        if kind in ("employment", "wage", "tightness"):
            specs = read("automation/" + kind + "-barometer-state")["predictors"]
            labor_release_details(row, labor, specs)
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
            and not row.get("earlierSegments") and len(row["updates"]) == 1 and row["updates"][-1][0] >= after
            and row["releases"].get("ppi") == replay["period"]
            and all(row["releases"].get(k) == replay["oil_through"]
                    for k in ("commodity_wti", "commodity_brent"))):
        row["updates"] = [[before, pair[0]], [after, pair[1]]]
        row["drivers"] = [["Producer price release", round(pair[1] - pair[0], 6)]]
        row["recalculatedThrough"] = after
    elif old.get("recalculatedThrough") and row["updates"][:2] == old["updates"][:2]:
        row["recalculatedThrough"] = old["recalculatedThrough"]


def retain_segments(row, old):
    """A technical rebaseline must neither create a movement nor erase releases."""
    row.pop("earlierSegments", None)
    if row["period"] != old["period"] or "releases" not in row or "releases" not in old:
        return
    segments = list(old.get("earlierSegments", []))
    if len(row["updates"]) == 1 and len(old["updates"]) > 1:
        # Preserve publication records without presenting model changes as data news.
        segments.append({k:old[k] for k in ("updates", "drivers", "recalculatedThrough") if k in old})
    if segments:
        row["earlierSegments"] = segments


def verify_continuity(key, row, previous):
    """Reject dropped or reordered published comparisons before uploading Pages."""
    def sequences(record):
        return [s["updates"] for s in [*record.get("earlierSegments", []), record]
                if len(s["updates"]) > 1]
    current = sequences(row)
    stamps = [date for seq in current for date, _ in seq]
    if stamps != sorted(set(stamps)):
        raise ValueError("Unordered forecast history for " + key)
    if (previous.get("period") != row["period"] or previous.get("modelVersion") != row["modelVersion"]
            or (key.endswith("/now") and has_later_oil(previous))):
        return
    for i, seq in enumerate(sequences(previous)):
        if i >= len(current) or current[i][:len(seq)] != seq:
            raise ValueError("Lost published forecast history for " + key)


def carry_forward(path, previous, labels=None):
    """Advance from the last public release, ignoring failed or cancelled builds."""
    rows = json.loads(path.read_bytes())
    stamp = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    previous = dict(previous)
    restored = restored_comparisons(previous)
    for key, row in rows.items():
        row.pop("driverReleaseDate", None)
        row.pop("driverReleaseDates", None)
        old = previous.get(key, {})
        anchor = restored.get(key)
        if (anchor and (old.get("updates") == anchor["updates"][-1:] or anchor.get("replayed"))
                and anchor["period"] == old.get("period")
                and anchor["modelVersion"] == old.get("modelVersion")):
            old = previous[key] = {**old, **anchor}
        # Older monthly forecasts sometimes used next month's oil prices.
        # Start tracking from the corrected reading instead of carrying those
        # comparisons or their input dates into the new history.
        if key.endswith("/now") and has_later_oil(old):
            continue
        if not old.get("updates"):
            continue
        points = row["updates"] = forecast_updates(row, old, stamp)
        retain_segments(row, old)
        if "releases" in row and old.get("period") == row["period"]:
            # Preserve the high-water mark across a delayed feed or stale cache.
            prior_dates = old.get("releases", {}) if row.get("modelInputs")==old.get("modelInputs") else {}
            for source, prior in prior_dates.items():
                # Retire inactive inputs (particularly at the GDPNow handoff).
                if row.get("modelInputs") and source not in row["releases"]:
                    continue
                old_detail = old.get("releaseDetails", {}).get(source)
                current = row["releases"].get(source, "")
                if old_detail and current <= prior:
                    updated = row.get("releaseDetails", {}).get(source)
                    if current < prior or not updated or old_detail[0] > updated[0]:
                        row.setdefault("releaseDetails", {})[source] = old_detail
                row["releases"][source] = max(prior, current)
        if "drivers" in row:
            row["drivers"] = []
        if len(points)<2:
            continue
        # A site republish is not a new forecast. Keep the last comparison
        # attached to the exact same two published points.
        if points[-2:] == old["updates"][-2:]:
            if old.get("terms"):
                row["drivers"] = old.get("drivers", [])
                if old.get("driverReleaseDate"):
                    row["driverReleaseDate"] = old["driverReleaseDate"]
                if old.get("driverReleaseDates"):
                    row["driverReleaseDates"] = old["driverReleaseDates"]
                if round(row["value"],6) == points[-1][1] and old.get("value",points[-1][1]) == row["value"]:
                    row["terms"] = old["terms"]
            continue
        before,after = old.get("terms"),row.get("terms")
        if not before or not after or points[-2][0] != old["updates"][-1][0]:
            continue
        if row.get("gdpBlend"):
            advanced = set(model_releases(row,old))
            dates = {}
            for source in after:
                label = GDP_BLEND_LABELS[source]
                change = after[source]-before[source]
                if abs(change) > 1e-9:
                    if source not in advanced:
                        raise ValueError(f"GDP forecast input changed without a release: {key}/{source}")
                    row["drivers"].append([label,change])
                    release = row["releases"][source]
                    if len(release) == 10:
                        dates[label] = release
            if dates:
                row["driverReleaseDates"] = dates
            continue
        # A changed input can move all fitted coefficients. When just one
        # release advanced, attribute the net effect to that release.
        if row.get("modelInputs"):
            advanced = model_releases(row, old)
            if len(advanced) == 1:
                source = advanced[0]
                labels_by_source = {"gdpnow_atlanta":"Atlanta Fed GDPNow", "consensus":"Philly Fed consensus",
                                    "payroll_consensus":"Payroll consensus", "payroll":"Payrolls",
                                    "gdp":"Real GDP", "production":"Industrial production",
                                    "housing":"Housing starts", "consumption":"Real consumption",
                                    "unemployment":"Unemployment rate"}
                label = labels_by_source.get(source) or (labels or {}).get(source)
                if label:
                    row["drivers"] = [[label, round(points[-1][1]-points[-2][1], 6)]]
                    detail = row.get("releaseDetails", {}).get(source)
                    release = detail[0] if detail else row["releases"][source]
                    if len(release) == 10:
                        row["driverReleaseDate"] = release
                    continue
        if row.get("forwardInputs") and "releases" in row:
            advanced = [key for key, date in row["releases"].items()
                        if key in prior_dates and date > prior_dates[key]]
            if len(advanced) == 1:
                source = advanced[0]
                name = {"wti":"Oil prices", "brent":"Oil prices", "ppi":"Producer prices",
                        "cpi":"Consumer prices", "pce":"PCE prices", "zillow_zori":"Zillow rent update"}
                label = name.get(source) or (labels or {}).get(source, source.replace("_"," "))
                row["drivers"] = [[label, round(points[-1][1]-points[-2][1], 6)]]
                continue
        changes={k:after.get(k,0)-before.get(k,0) for k in before.keys() | after.keys()}
        row["drivers"] = summarize(changes, labels or {}, points[-1][1]-points[-2][1])
    folder = Path(__file__).parent
    replay = json.loads((folder / "dial-dec15.json").read_bytes())
    baseline = json.loads((folder / "dial-baseline.json").read_bytes())
    history = gdp_history()
    activity = rows.get("activity-barometer")
    if activity:
        activity.pop("handoffNews", None)
        activity.pop("dataComparison", None)
        comparison = gdp_data_comparison(activity, history) if activity.get("updates") else None
        if comparison:
            activity["dataComparison"] = comparison
    for key, row in rows.items():
        forward_replay = history["forwardReleaseReplay"].get(key)
        if forward_replay and row.get("updates"):
            row.pop("dataComparison", None)
            comparison = forward_data_comparison(row, forward_replay)
            if comparison:
                row["dataComparison"] = comparison
        restore_monthly_comparison(key, row, previous.get(key, {}), replay["recalculated_monthly"],
                                   baseline["observedUTC"], replay["observedUTC"])
        if key.endswith("/now") and has_later_oil(row):
            raise ValueError("Monthly forecast used oil prices from a later month for " + key)
        if not row.get("updates") or row["updates"][-1][1] != round(row["value"], 6):
            raise ValueError("Forecast history disagrees with dial for " + key)
        verify_continuity(key, row, previous.get(key, {}))
        drivers = row.get("drivers", [])
        if drivers:
            points = row["updates"]
            if len(points)<2 or abs(sum(v for _,v in drivers)-(points[-1][1]-points[-2][1]))>5e-6:
                raise ValueError("Forecast drivers disagree with update for " + key)
    path.write_text(json.dumps(rows, allow_nan=False, separators=(",",":")), encoding="utf-8")


if __name__ == "__main__":
    import sys
    previous = json.loads(Path(sys.argv[2]).read_bytes())
    expected = json.loads(Path(sys.argv[1]).read_bytes())
    if not previous or expected.keys() - previous.keys() or any(not r.get("updates") for r in previous.values()):
        raise ValueError("Incomplete public dial history. Retry before publishing.")
    carry_forward(Path(sys.argv[1]), previous, indicator_labels(Path(__file__).resolve().parents[1]))
