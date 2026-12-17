"""Forward GDP forecasts with survey, trend, claims and real activity releases."""

from argparse import ArgumentParser
from datetime import date, datetime
import json
from pathlib import Path
from statistics import pstdev
from zoneinfo import ZoneInfo

import pandas as pd

from activity_barometer import ROOT, dial_position
from barometer import atomic_json
from gdp_activity_releases import STATE, SERIES, contribution, load_activity
from gdp_consensus import FILES, archive, download
from gdp_monthly_claims import FIRST_MONTH, load_months
from gdp_survey import survey_history
from gdp_targets import gdp_targets
from gdp_year_forecast import annual_surveys, four_quarter_growth


CLAIMS_ARCHIVE = "automation/gdp-claims-monthly.json"
MODE = "survey_trend_claims_activity"
METHODS = {False:"survey-trend-claims-activity-next-quarter-v2", True:"survey-trend-claims-activity-one-year-v2"}
FILENAMES = {False:"gdp-forecast.json", True:"gdp-year-forecast.json"}
# Trend weights and the quarter-strength ridge adjustments estimated from
# real-time observations with GDP outcomes available before January 2020.
CALIBRATION = {
    False:dict(trend_weight=.10570850233127026, low=-20.239272554380122,
               high=6.091453882230299, center=-8.384315377977236, slope=.012138058068675413),
    True:dict(trend_weight=.32233046856993275, low=-21.71109200343938,
              high=8.92156862745097, center=-8.784772801385849, slope=.00699606570910591),
}


def live_consensus(surveys, when, target, year):
    available = surveys[surveys.released <= when]
    if not year:
        matching = available[available.target == target]
        if matching.empty:
            raise ValueError(f"No published survey covers {target} at {when}")
        return matching.iloc[-1]

    window = pd.period_range(target-3,target,freq="Q")
    matching = available[available.target == window[0]]
    if matching.empty:
        raise ValueError(f"No published survey covers {window[0]} at {when}")
    edition = matching.iloc[-1]
    rates = available[available.survey == edition.survey].set_index("target").consensus.reindex(window)
    extended = rates.notna().tolist() == [True,True,True,False]
    if extended:
        rates.iloc[-1] = rates.iloc[-2]
    if rates.isna().any():
        raise ValueError(f"Incomplete four-quarter GDP forecast through {target} at {when}")
    return pd.Series(dict(consensus=four_quarter_growth(rates),target=target,released=edition.released,
                          consensus_extended=extended))


def inputs_at(when, gdp, surveys, claims, year, activity=None, *, survey=None):
    origin = pd.Period(when,freq="M")
    if survey is None:
        available = surveys[surveys.released <= when]
        if not year:
            available = available[available.target == origin.asfreq("Q")+1]
        if available.empty:
            return None
        survey = available.iloc[-1]
    cutoff = origin-1
    vintage = gdp.columns[gdp.columns <= cutoff][-1]
    output = gdp[vintage].loc[:cutoff.asfreq("Q")].dropna()
    lag, power = (4,1) if year else (1,4)
    rates = 100*((output/output.shift(lag))**power-1)
    trailing = float(rates.dropna().tail(40).mean())
    claim = claims[str(cutoff)]
    settings = CALIBRATION[year]
    bounded = min(settings["high"],max(settings["low"],claim["growth"]))
    trend_weight = settings["trend_weight"]
    terms = {"consensus":(1-trend_weight)*float(survey.consensus),
             "gdp":trend_weight*trailing,
             "initial_claims":settings["slope"]*(bounded-settings["center"])}
    vintages = dict(gdp=str(vintage),initial_claims=claim["vintage"])
    if activity is not None:
        for key in SERIES:
            entry = activity[key]
            if entry["vintage"] > str(when):
                raise ValueError(f"Future real activity vintage for {key} at {when}")
            terms[key] = contribution(key,entry["momentum"],year)
            vintages[key] = entry["vintage"]
    value = sum(terms.values())
    row = dict(date=str(origin), target_period=str(survey.target),
               value=value, consensus=float(survey.consensus),
               predicted_surprise=value-float(survey.consensus), consensus_release=survey.released.isoformat())
    return row, terms, vintages


def build(raw, version, benchmark, claims, as_of, activity, targets):
    gdp = archive(raw,FILES["gdp"])
    survey = {False:survey_history(raw), True:annual_surveys(raw)}
    quarter_surveys = survey_history(raw,horizons=(0,1,2,3,4))
    months = pd.period_range(FIRST_MONTH+1,pd.Period(as_of,freq="M")-1,freq="M")
    dates = [month.end_time.date() for month in months]
    records = {}
    for year in (False,True):
        history = []
        components = []
        for when in dates:
            point = inputs_at(when,gdp,survey[year],claims,year,activity["month_end"][when.isoformat()[:7]])
            if point is not None:
                row, terms, _ = point
                history.append(row)
                components.append(terms)
        target = pd.Period(targets[2 if year else 1],freq="Q")
        consensus = live_consensus(quarter_surveys,as_of,target,year)
        current = inputs_at(as_of,gdp,survey[year],claims,year,activity["latest"],survey=consensus)
        last, terms, vintages = current
        history.append(last)
        components.append(terms)
        for row in history:
            target = pd.Period(row["target_period"],freq="Q")
            growth = benchmark["growth"]
            row["benchmark"] = (four_quarter_growth([growth[str(q)] for q in pd.period_range(target-3,target,freq="Q")])
                                if year else growth[str(target)])
        gaps = [row["value"]-row["benchmark"] for row in history]
        scale = dict(min_gap=min(min(gaps),-1.),max_gap=max(max(gaps),1.))
        for row in history:
            row["position"] = dial_position(row["value"],row["benchmark"],scale)
        # Compare how much each input's contribution typically varies, in
        # forecast percentage points on a common point-in-time sample.
        row_ids = {"gdp":"real_gdp", "initial_claims":"icsa"}
        importance = {row_ids.get(key,key):pstdev(row[key] for row in components)
                      for key in terms if key != "consensus"}
        records[FILENAMES[year]] = dict(
            version=version, schema_version=1, model="blend", estimator_method=METHODS[year],
            kind="one_year_gdp" if year else "next_quarter_gdp", units="percent",
            target_rate="four_quarter_growth" if year else "quarterly_annualized",
            as_of=as_of.isoformat(), as_of_month=last["date"], target_quarter=last["target_period"],
            value=last["value"], position=last["position"], benchmark=last["benchmark"],
            benchmark_source=benchmark["url"], scale=scale, history=history,
            consensus=last["consensus"], consensus_release=last["consensus_release"],
            consensus_extended=bool(consensus.get("consensus_extended",False)),
            predicted_surprise=last["predicted_surprise"], forecast_mode=MODE,
            contributions=terms, input_vintages=vintages,
            importance=importance,
            methodology="Blend of Philly Fed survey consensus and 10-year real GDP growth, "
                        f"with monthly initial claims and an adjustment for {len(SERIES)} Real Activity indicators "
                        "as their releases arrive. "
                        "Historical estimates use data available at the time.",
        )
    return records


def run(destination, cache=None, as_of=None):
    as_of = as_of or datetime.now(ZoneInfo("America/New_York")).date()
    version = json.loads((ROOT/"spending-manifest.json").read_bytes())["version"]
    benchmark = json.loads((ROOT/"automation/activity-potential.json").read_bytes())
    path = ROOT / CLAIMS_ARCHIVE
    claims = load_months(path,as_of)
    spending = json.loads((ROOT/"spending-data.json").read_bytes())
    activity = load_activity(ROOT/STATE,spending,as_of)
    # Build and validate both horizons before replacing either output.
    results = build(download(cache),version,benchmark,claims,as_of,activity,gdp_targets(spending,as_of))
    for filename,record in results.items():
        atomic_json(destination/filename,record)
        print(json.dumps({key:record[key] for key in ("target_quarter","value","input_vintages","contributions")}),
              flush=True)
    for name,payload in ((CLAIMS_ARCHIVE,claims),(STATE,activity)):
        output_archive = destination/name
        if not output_archive.is_file() or payload != json.loads(output_archive.read_bytes()):
            output_archive.parent.mkdir(parents=True,exist_ok=True)
            atomic_json(output_archive,payload)


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--output-dir",type=Path,default=ROOT)
    parser.add_argument("--cache-dir",type=Path)
    parser.add_argument("--as-of",type=date.fromisoformat)
    args = parser.parse_args()
    run(args.output_dir,args.cache_dir,args.as_of)
