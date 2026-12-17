"""Freeze each completed month's GDP-forecast claims input as it was known then."""

from datetime import date, timedelta
from io import BytesIO
import json
import math
import os
import re
from zipfile import ZipFile

import pandas as pd
import requests

from fred_download import api_result


SERIES = "ICSA"
FORM = "https://alfred.stlouisfed.org/series/downloaddata"
FIRST_MONTH = pd.Period("2019-12", freq="M")


def claims_measure(observations, vintage):
    """Year-over-year growth in the four-week mean, using exact weekly dates."""
    if not observations.index.is_unique or not observations.index.is_monotonic_increasing:
        raise ValueError("Invalid weekly claims dates")
    if observations.empty or not observations.notna().any():
        raise ValueError("Missing weekly claims observations")
    last = observations.last_valid_index()
    if last.date() > vintage or (vintage-last.date()).days > 21 or last.weekday() != 5:
        raise ValueError("Weekly claims observations do not match their vintage")
    weeks = pd.date_range(end=last, periods=4, freq="7D")
    current = observations.reindex(weeks).mean(skipna=False)
    earlier = observations.reindex(weeks-pd.Timedelta(weeks=52)).mean(skipna=False)
    if not (math.isfinite(current) and math.isfinite(earlier) and current > 0 and earlier > 0):
        raise ValueError("Incomplete current or year-ago claims window")
    return dict(vintage=vintage.isoformat(), week=last.date().isoformat(), growth=100*(current/earlier-1))


def api_observations(code, cutoff, lookback, max_age):
    """Read a single validated point-in-time snapshot from the official API."""
    candidates = api_result("series/vintagedates",code,25,limit=1,sort_order="desc",
                            realtime_start=str(cutoff-max_age),realtime_end=str(cutoff))
    vintage, = map(date.fromisoformat,candidates["vintage_dates"])
    if not cutoff-max_age <= vintage <= cutoff:
        raise ValueError(f"FRED returned an incompatible vintage for {code}")
    result = api_result("series/observations",code,25,sort_order="asc",
                        observation_start=str(vintage-lookback),observation_end=str(vintage),
                        realtime_start=str(vintage),realtime_end=str(vintage))
    points = result["observations"]
    values = pd.Series({row["date"]:row["value"] for row in points})
    if not len(values) or len(values) != result["count"]:
        raise ValueError(f"Incomplete archived FRED observations for {code}")
    values.index = pd.to_datetime(values.index)
    return pd.to_numeric(values,errors="coerce"),vintage


def api_snapshot(cutoff):
    observations,vintage = api_observations(SERIES,cutoff,timedelta(weeks=60),timedelta(days=40))
    return claims_measure(observations,vintage)


def public_observations(code, cutoff, lookback):
    """Read the exact public ALFRED vintage available by a calendar date."""
    with requests.Session() as session:
        page = session.get(FORM, params={"seid":code}, timeout=25)
        page.raise_for_status()
        menu = re.search(r'<select id="form_selected_vintage_dates".*?</select>', page.text, re.S)
        if not menu:
            raise ValueError(f"ALFRED vintage catalog unavailable for {code}")
        stamps = re.findall(r'value="(\d{4}-\d{2}-\d{2})"', menu[0])
        eligible = [date.fromisoformat(stamp) for stamp in stamps if stamp <= cutoff.isoformat()]
        vintage = max(eligible)
        end = re.search(r'id="form_obs_end_date"[^>]*value="([^"]+)"',page.text)
        obs_end = min(vintage,date.fromisoformat(end[1])) if end else vintage
        params = {"form[units]":"lin", "form[obs_start_date]":str(vintage-lookback),
                  "form[obs_end_date]":str(obs_end), "form[file_type]":"2", "form[file_format]":"csv",
                  "form[download_data]":"", "form[selected_vintage_dates][]":str(vintage)}
        result = session.post(FORM, params={"seid":code}, data=params, timeout=35)
        result.raise_for_status()
    with ZipFile(BytesIO(result.content)) as bundle:
        name, = [name for name in bundle.namelist() if re.fullmatch(r"vintages_starting_\d{4}-\d{2}-\d{2}\.csv",name)]
        data = pd.read_csv(bundle.open(name),index_col=0,parse_dates=True)
    expected = code + "_" + vintage.strftime("%Y%m%d")
    if list(data) != [expected]:
        raise ValueError(f"ALFRED returned the wrong vintage for {code}")
    return pd.to_numeric(data[expected],errors="coerce"),vintage


def public_snapshot(cutoff):
    observations,vintage = public_observations(SERIES,cutoff,timedelta(weeks=60))
    if (cutoff-vintage).days > 40:
        raise ValueError("No recent claims vintage by month-end")
    return claims_measure(observations,vintage)


def month_end_snapshot(cutoff):
    if os.environ.get("FRED_API_KEY"):
        try:
            return api_snapshot(cutoff)
        except (OSError, ValueError, KeyError):
            pass  # ALFRED can independently verify the same historical cutoff.
    return public_snapshot(cutoff)


def checked_month(period, entry):
    cutoff = period.end_time.date()
    vintage, week = (date.fromisoformat(entry[key]) for key in ("vintage","week"))
    if (not cutoff-timedelta(days=40) <= vintage <= cutoff or
            not vintage-timedelta(days=21) <= week <= vintage or week.weekday() != 5 or
            not math.isfinite(entry["growth"]) or entry["growth"] <= -100):
        raise ValueError(f"Invalid point-in-time monthly claims entry for {period}")
    return entry


def load_months(path, as_of, download=month_end_snapshot):
    archive = json.loads(path.read_bytes())
    final = pd.Period(as_of,freq="M") - 1
    for period in pd.period_range(FIRST_MONTH,final,freq="M"):
        key = str(period)
        if key not in archive:
            archive[key] = download(period.end_time.date())
        checked_month(period,archive[key])
    return archive
