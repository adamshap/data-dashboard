"""Build the on-demand dial explanations from the same release as the dials."""
from collections import defaultdict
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
    return {key:digest(files) for key,files in sources.items()}


def family(key):
    if "/" not in key:
        return key
    return "monthly" if key.endswith("/now") else "forward"


def forecast_updates(row, previous, timestamp):
    """Only retain real readings for the same target. Never substitute backtest points."""
    points = []
    if previous.get("period") == row["period"] and previous.get("modelVersion") == row["modelVersion"]:
        for date, value in previous.get("updates", []):
            if (isinstance(date, str) and date < timestamp and
                    (not points or date > points[-1][0]) and math.isfinite(value)):
                points.append([date, value])
    value = round(row["value"], 6)
    if not points or points[-1][1] != value:
        points.append([timestamp, value])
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
        if key in ("commodity_wti", "MCOILWTICO"):
            label = "WTI oil"
        elif key in ("commodity_brent", "MCOILBRENTEU"):
            label = "Brent oil"
        elif key == "Model refit":
            label = "Model update"
        elif "breadth" in key:
            label = ("CPI" if "cpi" in key else "PCE")+" breadth"
        elif key in PPI_COMPONENTS or key in INDUSTRIES:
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


def details(previous, current, terms, labels, note="", unit="pp"):
    delta = current["value"]-previous["value"]
    return dict(previous=previous["value"], value=current["value"], date=current["date"],
                priorDate=previous["date"], period=target(current), priorPeriod=target(previous),
                drivers=summarize(terms,labels,delta) if terms else [], note=note, unit=unit)


def build(root, output, nowcasts, forecasts, live_terms, past_terms, labor):
    def read(name):
        return json.loads((root/(name+".json")).read_bytes())
    data=read("data")
    series={row["id"]:row for row in data["series"]}
    labels={key:row["name"] for key,row in series.items()}
    labels.update({row["id"]:row["name"] for row in labor["series"]})
    labels.update({row["id"]:row["name"] for row in read("automation/barometer-config")["predictors"] if row.get("name")})
    result={}
    for measure, bundle in forecasts.items():
        estimate=nowcasts[measure]
        if estimate.get("period") and estimate["history"]:
            history=[dict(date=row["date"],value=100*math.expm1(math.log1p(row["value"]/100)/12))
                     for row in estimate["history"] if row["date"]<estimate["period"]]
            if history:
                old,new=past_terms[measure],live_terms[measure]
                changes={key:new.get(key,0)-old.get(key,0) for key in new.keys()|old.keys()}
                current=dict(date=estimate["period"],value=estimate["monthly"])
                result[measure+"/now"]=details(history[-1],current,changes,labels)
        for h,record in bundle.items():
            rows=record["history"]
            result[measure+"/"+h]=details(*rows[-2:],record.get("movement"),labels,
                "" if record.get("movement") else "Individual contributions weren’t saved for these readings.")

    for kind in ("activity","gdp-forecast","gdp-year-forecast","employment","wage","tightness"):
        record=read(kind if kind.startswith("gdp") else kind+"-barometer")
        rows=record["history"]
        prior,last=rows[-2:]
        terms=record.get("movement")
        note=""
        if kind=="employment" and prior["mode"]!=last["mode"]:
            note=("The model switched to labor indicators alone. The earlier estimate included survey consensus."
                  if last["consensus"] is None else "The latest forecast now includes survey consensus.")
        if kind=="activity" or kind.startswith("gdp") or (kind=="employment" and not terms and
                all(row.get("consensus") is not None for row in (last,prior))):
            terms={"Survey consensus":last["consensus"]-prior["consensus"],
                   "Model adjustment":last["predicted_surprise"]-prior["predicted_surprise"]}
        if not terms and not note:
            note="A breakdown by indicator is unavailable for these readings."
        unit={"employment":"k","tightness":"V/U"}.get(kind,"pp")
        result[kind+"-barometer"]=details(prior,last,terms,labels,note,unit)
    seed_updates(root, result)
    (output/"assets/dial-details.json").write_text(json.dumps(result,allow_nan=False,separators=(",",":")),encoding="utf-8")


def carry_forward(path, previous):
    """Advance from the last public release, ignoring failed or cancelled builds."""
    rows = json.loads(path.read_bytes())
    stamp = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    for key, row in rows.items():
        old = previous.get(key, {})
        if old.get("updates"):
            row["updates"] = forecast_updates(row, old, stamp)
    path.write_text(json.dumps(rows, allow_nan=False, separators=(",",":")), encoding="utf-8")


if __name__ == "__main__":
    from pathlib import Path
    import sys
    carry_forward(Path(sys.argv[1]), json.loads(Path(sys.argv[2]).read_bytes()))
