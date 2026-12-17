"""Track the dated Real Activity inputs for forward GDP forecasts."""

from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
import json
import math
import os
from pathlib import Path

STATE = "automation/gdp-activity-releases.json"
PARAMETERS = "gdp-activity-calibration.json"
FIRST_MONTH = "2020-01"

# Dashboard series IDs, exact ALFRED counterparts, and labels for release news.
GROUPS = {
    "activity": {
        "cfnai": ("CFNAI", "Chicago Fed National Activity Index"),
        "cfnai_diffusion": ("CFNAIDIFF", "Chicago Fed activity diffusion"),
        "real_gdi": ("A261RX1Q020SBEA", "Real gross domestic income"),
        "real_domestic_final": ("A713RX1Q020SBEA", "Real final sales to domestic purchasers"),
    },
    "spending": {
        "real_retail": ("RRSFS", "Real retail sales"),
        "real_pce": ("PCEC96", "Real consumer spending"),
        "real_durables": ("PCEDGC96", "Real durable goods spending"),
        "real_nondurables": ("PCENDC96", "Real nondurable goods spending"),
        "real_services": ("PCESC96", "Real services spending"),
    },
    "income": {
        "real_income": ("RPI", "Real personal income"),
        "real_disposable_income": ("DSPIC96", "Real disposable income"),
        "real_income_ex_transfers": ("W875RX1", "Real income excluding transfers"),
        "personal_saving_rate": ("PSAVERT", "Personal saving rate"),
    },
    "housing": {
        "housing_starts": ("HOUST", "Housing starts"),
        "housing_permits": ("PERMIT", "Building permits"),
        "housing_under_construction": ("UNDCONTSA", "Homes under construction"),
        "housing_completions": ("COMPUTSA", "Housing completions"),
        "new_home_sales": ("HSN1F", "New-home sales"),
        "fhfa_house_prices": ("HPIPONM226S", "FHFA house prices"),
        "real_residential": ("PRFIC1", "Real residential investment"),
    },
    "sales_and_orders": {
        "real_manufacturing_trade_sales": ("CMRMTSPL", "Real manufacturing and trade sales"),
        "nominal_manufacturing_shipments": ("AMTMVS", "Manufacturing shipments"),
        "nominal_manufacturing_orders": ("AMTMNO", "Manufacturing orders"),
        "nominal_durable_shipments": ("AMDMVS", "Durable goods shipments"),
        "nominal_durable_orders": ("DGORDER", "Durable goods orders"),
        "nominal_ex_transport_orders": ("ADXTNO", "Durable orders excluding transportation"),
        "nominal_core_capital_shipments": ("ANXAVS", "Core capital goods shipments"),
        "nominal_core_capital_orders": ("ANDENO", "Core capital goods orders"),
    },
    "production": {
        "industrial_production": ("INDPRO", "Industrial production"),
        "manufacturing_production": ("IPMAN", "Manufacturing production"),
        "ip_durable": ("IPDMAN", "Durable goods production"),
        "ip_nondurable": ("IPNMAN", "Nondurable goods production"),
        "ip_mining": ("IPMINE", "Mining production"),
        "ip_utilities": ("IPUTIL", "Utilities production"),
        "ip_motor_vehicles": ("IPG3361T3S", "Motor vehicles and parts production"),
        "ip_consumer_goods": ("IPCONGD", "Consumer goods production"),
        "ip_business_equipment": ("IPBUSEQ", "Business equipment production"),
        "ip_defense": ("IPB52300S", "Defense and space equipment production"),
        "ip_construction_supplies": ("IPB54100S", "Construction supplies production"),
        "ip_materials": ("IPMAT", "Materials production"),
    },
    "capacity": {
        "capacity_utilization": ("TCU", "Capacity utilization"),
        "capacity_manufacturing": ("MCUMFN", "Manufacturing capacity utilization"),
        "capacity_mining": ("CAPUTLG21S", "Mining capacity utilization"),
        "capacity_utilities": ("CAPUTLG2211A2S", "Utilities capacity utilization"),
    },
    "investment": {
        "real_business": ("PNFIC1", "Real nonresidential investment"),
        "real_equipment": ("Y033RX1Q020SBEA", "Real equipment investment"),
        "real_structures": ("B009RX1Q020SBEA", "Real structures investment"),
        "real_intellectual": ("Y001RX1Q020SBEA", "Real intellectual property investment"),
    },
    "productivity": {
        "productivity_nonfarm": ("OPHNFB", "Nonfarm business productivity"),
        "productivity_business": ("OPHPBS", "Business productivity"),
        "productivity_manufacturing": ("OPHMFG", "Manufacturing productivity"),
    },
    "trade": {
        "real_exports": ("EXPGSC1", "Real exports"),
        "real_exports_goods": ("A253RX1Q020SBEA", "Real goods exports"),
        "real_exports_services": ("A646RX1Q020SBEA", "Real services exports"),
        "real_imports": ("IMPGSC1", "Real imports"),
        "real_imports_goods": ("A255RX1Q020SBEA", "Real goods imports"),
        "real_imports_services": ("B656RX1Q020SBEA", "Real services imports"),
    },
    "government": {
        "real_government": ("GCEC1", "Real government purchases"),
    },
}
SERIES = {key: spec for group in GROUPS.values() for key, spec in group.items()}
REPORTED = {"cfnai", "cfnai_diffusion", "personal_saving_rate"}
QUARTERLY = {
    "real_gdi", "real_domestic_final", "real_residential", "real_business", "real_equipment", "real_structures",
    "real_intellectual", "productivity_nonfarm", "productivity_business", "productivity_manufacturing",
    "real_exports", "real_exports_goods", "real_exports_services", "real_imports", "real_imports_goods",
    "real_imports_services", "real_government",
}
# Each tuple is the pre-2020 5th and 95th percentiles, weighted center,
# and the fitted slope after shrinkage in the original units.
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


def release_value(key, values):
    """Use the published index or rate directly, and growth momentum for levels."""
    if key in REPORTED:
        current, = values
        return current if current is not None and math.isfinite(current) else None
    return momentum(*values)


def month_lags(period, offsets):
    year, month = map(int, period.split("-"))
    for offset in offsets:
        y, m = divmod(12*year+month-1-offset, 12)
        yield f"{y:04d}-{m+1:02d}"


def released_signals(snapshot, as_of):
    series = {row["id"]:row for row in snapshot["series"]}
    positions = {stamp:i for i,stamp in enumerate(snapshot["dates"])}
    results = {}
    for key in SERIES:
        item = series[key]
        release = snapshot["source_releases"].get(item["source"],{})
        period = item["through"]
        release_period = period
        if key in QUARTERLY:
            quarter = (int(period[-2:])-1)//3+1
            release_period = f"{period[:4]} Q{quarter}"
        if release.get("period") != release_period or not release.get("date"):
            continue
        day = date.fromisoformat(release["date"])
        if not date.fromisoformat(period+"-01") <= day <= as_of:
            continue
        offsets = (0,) if key in REPORTED else (0,3,15)
        dates = tuple(month_lags(period,offsets))
        if any(stamp not in positions for stamp in dates):
            continue
        readings = item["rates"]["reported"] if key in REPORTED else item["levels"]
        value = release_value(key, (readings[positions[stamp]] for stamp in dates))
        if value is not None:
            results[key] = dict(vintage=day.isoformat(),period=period,momentum=value)
    return results


def archived_signal(key, code, cutoff):
    import pandas as pd
    from gdp_monthly_claims import api_observations, public_observations

    lookback = timedelta(days=640)
    if os.environ.get("FRED_API_KEY"):
        try:
            observations,vintage = api_observations(code,cutoff,lookback,timedelta(days=370))
        except (OSError, ValueError, KeyError):
            observations,vintage = public_observations(code,cutoff,lookback)
    else:
        observations,vintage = public_observations(code,cutoff,lookback)
    months = observations.index.to_period("M")
    observations.index = months.asfreq("Q").asfreq("M","end") if key in QUARTERLY else months
    latest = observations.last_valid_index()
    if latest is None or not observations.index.is_unique or latest > pd.Period(vintage,freq="M"):
        raise ValueError(f"Invalid ALFRED activity vintage for {code}")
    offsets = (0,) if key in REPORTED else (0,3,15)
    value = release_value(key, (observations.get(latest-offset) for offset in offsets))
    return None if value is None else dict(vintage=str(vintage),period=str(latest),momentum=value)


def archived_month(cutoff, previous):
    with ThreadPoolExecutor(max_workers=6) as pool:
        observed = list(pool.map(lambda key:archived_signal(key,SERIES[key][0],cutoff),SERIES))
    return {key:entry if entry is not None else previous[key]
            for key,entry in zip(SERIES,observed,strict=True)}


def validate(entries, cutoff):
    if set(entries) != set(SERIES):
        raise ValueError("Incomplete real activity release inputs")
    for key,entry in entries.items():
        period = date.fromisoformat(entry["period"]+"-01")
        day = date.fromisoformat(entry["vintage"])
        if not period <= day <= cutoff or not math.isfinite(entry["momentum"]):
            raise ValueError(f"Invalid {key} archive at {cutoff}")


def load_activity(path, snapshot, as_of, download=archived_month):
    import pandas as pd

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
