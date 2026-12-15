"""Build the on-demand dial explanations from the same release as the dials."""
from collections import defaultdict
import json
import math
from statistics import mean

from pce_components import CPI_COMPONENTS, PPI_COMPONENTS
from industry_ppi import INDUSTRIES


def scores(pairs, basis):
    # One observation per target. A later estimate for the same quarter replaces
    # the earlier one instead of giving that quarter more weight.
    matched = {period: (forecast, actual) for period, forecast, actual in pairs
               if actual is not None and math.isfinite(actual) and math.isfinite(forecast)}
    if not matched:
        return None
    errors = [forecast-actual for forecast, actual in matched.values()]
    return dict(n=len(errors), start=min(matched), end=max(matched), basis=basis,
                mae=mean(map(abs, errors)), rmse=math.sqrt(mean(e*e for e in errors)))


def forward_scores(rows, dates, monthly, horizon):
    """Use the forward window on the dial, including SA CPI at both horizons."""
    pairs = []
    for row in rows:
        if row["target_end"] not in dates:
            continue
        i = dates.index(row["date"])
        j = dates.index(row["target_end"])
        window = monthly[i+1:j+1]
        if j-i != horizon or len(window) != horizon or any(x is None for x in window):
            continue
        growth = 100*(math.prod(1+x/100 for x in window)**(12/horizon)-1)
        pairs.append((row["target_end"], row["value"], growth))
    return scores(pairs, "Revised prices · "+str(horizon)+"-month growth"+(" annualized" if horizon==3 else ""))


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


def details(previous, current, terms, labels, stats, note, unit="pp"):
    delta = current["value"]-previous["value"]
    return dict(previous=previous["value"], value=current["value"], date=current["date"],
                priorDate=previous["date"], period=target(current), priorPeriod=target(previous),
                drivers=summarize(terms,labels,delta) if terms else [], stats=stats, note=note, unit=unit)


def build(root, output, nowcasts, forecasts, live_terms, past_terms, releases, labor):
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
            stats=scores(((row["date"],row["value"],releases[measure][row["date"]][1]) for row in history),
                         "First release · monthly change")
            if history:
                old,new=past_terms[measure],live_terms[measure]
                changes={key:new.get(key,0)-old.get(key,0) for key in new.keys()|old.keys()}
                current=dict(date=estimate["period"],value=estimate["monthly"])
                result[measure+"/now"]=details(history[-1],current,changes,labels,stats,"")
        for h,record in bundle.items():
            rows=record["history"]
            stats=forward_scores(rows,data["dates"],series[measure]["rates"]["monthly"],int(h))
            result[measure+"/"+h]=details(*rows[-2:],record.get("movement"),labels,stats,
                "" if record.get("movement") else "Individual contributions weren’t saved for these readings.")

    labor_series={row["id"]:row for row in labor["series"]}
    gdp=read("spending-data")
    gdp_rates=next(row["rates"]["three"] for row in gdp["series"] if row["id"]=="real_gdp")
    def quarter_rates(dates,rates):
        return {date[:4]+"Q"+str(int(date[-2:])//3):v for date,v in zip(dates,rates)
                if int(date[-2:])%3==0 and v is not None}
    actuals={
        "activity":quarter_rates(gdp["dates"],gdp_rates),
        "wage":quarter_rates(labor["dates"], labor_series["eciwag"]["rates"]["three"]),
        "tightness":dict(zip(labor["dates"],labor_series["vacancy_unemployment"]["rates"]["reported"])),
    }
    for kind in ("activity","gdp-forecast","gdp-year-forecast","employment","wage","tightness"):
        record=read(kind if kind.startswith("gdp") else kind+"-barometer")
        rows=record["history"]
        prior,last=rows[-2:]
        terms=record.get("movement")
        note=""
        if kind in actuals:
            basis={"activity":"Revised GDP · last estimate per quarter","wage":"Revised ECI · last estimate per quarter",
                   "tightness":"Revised vacancies per unemployed worker"}[kind]
            stats=scores(((target(row),row["value"],actuals[kind].get(target(row))) for row in rows),basis)
        elif kind=="employment":
            state=read("automation/employment-barometer-state")
            diag=state["diagnostics"]
            stats=None
            if [(r["date"],r["value"]) for r in state["history"]]==[(r["date"],r["value"]) for r in rows]:
                stats=dict(n=diag["months"],mae=diag["mae"],rmse=diag["rmse"],basis="First-release payroll changes")
            if prior["mode"]!=last["mode"]:
                note=("The model switched to labor indicators alone. The earlier estimate included survey consensus."
                      if last["consensus"] is None else "Survey consensus is now available and the model estimates the payroll surprise.")
        else:
            diag=record["diagnostics"]
            stats=dict(n=diag["holdout"]["quarters"],start=diag["start"],end=diag["end"],
                       basis="First-release GDP · holdout",**diag["holdout"]["model"],
                       consensus=diag["holdout"]["consensus"]["mae"])
        if kind=="activity" or kind.startswith("gdp") or (kind=="employment" and not terms and
                all(row.get("consensus") is not None for row in (last,prior))):
            terms={"Survey consensus":last["consensus"]-prior["consensus"],
                   "Model adjustment":last["predicted_surprise"]-prior["predicted_surprise"]}
        if not terms and not note:
            note="A breakdown by indicator is unavailable for these readings."
        unit={"employment":"k","tightness":"V/U"}.get(kind,"pp")
        result[kind+"-barometer"]=details(prior,last,terms,labels,stats,note,unit)
    (output/"assets/dial-details.json").write_text(json.dumps(result,allow_nan=False,separators=(",",":")),encoding="utf-8")
