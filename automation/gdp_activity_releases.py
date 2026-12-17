"""Track the dated Real Activity inputs for forward GDP forecasts."""

from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
import json
import math
from pathlib import Path

import pandas as pd

from gdp_monthly_claims import public_observations


STATE = "automation/gdp-activity-releases.json"
PARAMETERS = "gdp-activity-calibration.json"
FIRST_MONTH = pd.Period("2020-01",freq="M")
SERIES = {
    "real_retail":("RRSFS","Real retail sales"),
    "industrial_production":("INDPRO","Industrial production"),
    "housing_starts":("HOUST","Housing starts"),
    "real_pce":("PCEC96","Real consumer spending"),
    "real_disposable_income":("DSPIC96","Real disposable income"),
    "real_income_ex_transfers":("W875RX1","Real income excluding transfers"),
    "housing_permits":("PERMIT","Building permits"),
    "new_home_sales":("HSN1F","New-home sales"),
    "manufacturing_production":("IPMAN","Manufacturing production"),
    "capacity_utilization":("TCU","Capacity utilization"),
    "nominal_core_capital_orders":("ANDENO","Core capital goods orders"),
    "nominal_manufacturing_shipments":("AMTMVS","Manufacturing shipments"),
}
# Each tuple is the pre-2020 5th and 95th percentiles, weighted center,
# and ten percent of the fitted ridge coefficient in the original units.
_parameters = json.loads(Path(__file__).with_name(PARAMETERS).read_bytes())
CALIBRATION = {False:_parameters["next_quarter"],True:_parameters["one_year"]}


def momentum(current, previous, year_before):
    """Annualized three-month growth less the previous twelve-month pace."""
    if any(value is None or not math.isfinite(value) or value <= 0
           for value in (current,previous,year_before)):
        return None
    return 400*math.log(current/previous)-100*math.log(previous/year_before)


def contribution(key, value, year):
    low,high,center,slope = CALIBRATION[year][key]
    return slope*(min(high,max(low,value))-center)


def released_signals(snapshot, as_of):
    series = {row["id"]:row for row in snapshot["series"]}
    positions = {stamp:i for i,stamp in enumerate(snapshot["dates"])}
    results = {}
    for key in SERIES:
        item = series[key]
        release = snapshot["source_releases"].get(item["source"],{})
        period = item["through"]
        if release.get("period") != period or not release.get("date"):
            continue
        day = date.fromisoformat(release["date"])
        month = pd.Period(period,freq="M")
        if not month.start_time.date() <= day <= as_of:
            continue
        dates = [str(month-offset) for offset in (0,3,15)]
        if any(stamp not in positions for stamp in dates):
            continue
        value = momentum(*(item["levels"][positions[stamp]] for stamp in dates))
        if value is not None:
            results[key] = dict(vintage=day.isoformat(),period=period,momentum=value)
    return results


def archived_signal(code, cutoff):
    observations,vintage = public_observations(code,cutoff,timedelta(days=580))
    observations.index = observations.index.to_period("M")
    latest = observations.last_valid_index()
    if latest is None or not observations.index.is_unique or latest > pd.Period(vintage,freq="M"):
        raise ValueError(f"Invalid ALFRED activity vintage for {code}")
    value = momentum(*(observations.get(latest-offset) for offset in (0,3,15)))
    return None if value is None else dict(vintage=str(vintage),period=str(latest),momentum=value)


def archived_month(cutoff, previous):
    with ThreadPoolExecutor(max_workers=4) as pool:
        observed = list(pool.map(lambda spec:archived_signal(spec[0],cutoff),SERIES.values()))
    return {key:entry if entry is not None else previous[key]
            for key,entry in zip(SERIES,observed,strict=True)}


def validate(entries, cutoff):
    if set(entries) != set(SERIES):
        raise ValueError("Incomplete real activity release inputs")
    for key,entry in entries.items():
        period = pd.Period(entry["period"],freq="M")
        day = date.fromisoformat(entry["vintage"])
        if not period.start_time.date() <= day <= cutoff or not math.isfinite(entry["momentum"]):
            raise ValueError(f"Invalid {key} archive at {cutoff}")


def load_activity(path, snapshot, as_of, download=archived_month):
    state = json.loads(path.read_bytes())
    month_end = state["month_end"]
    previous = {}
    for month in pd.period_range(FIRST_MONTH,pd.Period(as_of,freq="M")-1,freq="M"):
        cutoff = month.end_time.date()
        if str(month) not in month_end:
            month_end[str(month)] = download(cutoff,previous)
        previous = month_end[str(month)]
        validate(previous,cutoff)
    # Historical builds cannot borrow the most recently downloaded observation.
    latest = {}
    for records in (state.get("latest",{}),previous,released_signals(snapshot,as_of)):
        for key, entry in records.items():
            if entry["vintage"] > str(as_of):
                continue
            old = latest.get(key)
            if old and (entry["vintage"] <= old["vintage"] or entry["period"] < old["period"]):
                continue
            latest[key] = entry
    validate(latest,as_of)
    state["latest"] = latest
    return state
