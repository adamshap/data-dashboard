"""Publish selected CPS employment and unemployment series from BLS."""
import argparse
from collections import defaultdict
import hashlib
import json
from pathlib import Path

import pandas as pd
import requests

from barometer import atomic_json
from family_participation import update_family_participation
from labor import measure, native_unit, observation_month
from update import clean

ROOT = Path(__file__).resolve().parents[1]
API = "https://api.bls.gov/publicAPI/v2/timeseries/data/"
SERIES_URL = "https://data.bls.gov/timeseries/"
GROUPS = [
    ("women", "Women", "Sex", "S", "00002"),
    ("men", "Men", "Sex", "S", "00001"),
    ("ages 16-19", "Ages 16–19", "Age", "S", "00012"),
    ("ages 16-24", "Ages 16–24", "Age", "S", "24887"),
    ("ages 20-24", "Ages 20–24", "Age", "S", "00036"),
    ("prime age", "Ages 25–54", "Age", "S", "00060"),
    ("ages 25-34", "Ages 25–34", "Age", "S", "00089"),
    ("ages 35-44", "Ages 35–44", "Age", "S", "00091"),
    ("ages 45-54", "Ages 45–54", "Age", "S", "00093"),
    ("age 55+", "Age 55+", "Age", "S", "24230"),
    ("ages 55-64", "Ages 55–64", "Age", "U", "00095"),
    ("age 65+", "Age 65+", "Age", "U", "00097"),
    ("white", "White", "Race and ethnicity", "S", "00003"),
    ("black", "Black or African American", "Race and ethnicity", "S", "00006"),
    ("hispanic", "Hispanic or Latino", "Race and ethnicity", "S", "00009"),
    ("asian", "Asian", "Race and ethnicity", "S", "32183"),
    ("asian women", "Asian women", "Race and ethnicity by sex", "U", "32342"),
    ("asian men", "Asian men", "Race and ethnicity by sex", "U", "32301"),
    ("american indian or alaska native", "American Indian or Alaska Native", "Race and ethnicity", "U", "35243"),
    ("native hawaiian or other pacific islander", "Native Hawaiian or Other Pacific Islander", "Race and ethnicity", "U", "35553"),
    ("two or more races", "Two or more races", "Race and ethnicity", "U", "92154"),
    ("disability", "With a disability (age 16+)", "Disability status", "U", "74597"),
    ("no disability", "Without a disability (age 16+)", "Disability status", "U", "74593"),
    ("veterans", "Veterans (age 18+)", "Veteran status", "U", "49526"),
    ("nonveterans", "Nonveterans (age 18+)", "Veteran status", "U", "49601"),
    ("foreign born", "Foreign born", "Nativity", "U", "73395"),
    ("native born", "Native born", "Nativity", "U", "73413"),
    ("married", "Married, spouse present", "Marital status", "S", "25669"),
    ("less than high school", "Less than high school (age 25+)", "Education", "S", "27659"),
    ("high school no college", "High school, no college (age 25+)", "Education", "S", "27660"),
    ("some college or associate degree", "Some college or associate degree (age 25+)", "Education", "S", "27689"),
    ("bachelor's degree or higher", "Bachelor’s degree or higher (age 25+)", "Education", "S", "27662"),
    ("associate degree", "Associate degree (age 25+)", "Education", "U", "27683"),
    ("bachelor's degree only", "Bachelor’s degree only (age 25+)", "Education", "U", "92221"),
    ("advanced degree", "Advanced degree (age 25+)", "Education", "U", "91113"),
    ("college students", "Enrolled in college (ages 16–24)", "College enrollment", "U", "22996"),
]
MEASURES = {
    "employment": ("Employment level", "20", "Thousands of persons"),
    "employment_ratio": ("Employment-population ratio", "23", "Percent"),
    "unemployment": ("Unemployment rate", "40", "Percent"),
    "unemployment_count": ("Unemployment level", "30", "Thousands of persons"),
}


def specifications():
    existing = {
        row["id"]
        for prefix in ("labor", "education")
        for row in json.loads((ROOT / f"{prefix}-data.json").read_bytes())["series"]
    }
    specs = {}
    for key, group, dimension, adjustment, suffix in GROUPS:
        for kind, (label, digits, unit) in MEASURES.items():
            code = f"LN{adjustment}{'1' if adjustment == 'S' else '0'}{digits}{suffix}"
            if code.lower() in existing or code == "LNU02322996":
                continue
            specs[code] = dict(id=code.lower(), code=code, name=f"{label} · {group}",
                               group=f"{label} · {dimension}", level_unit=unit, frequency="Monthly",
                               seasonal_adjustment="SA" if adjustment == "S" else "NSA", demographic_group=key,
                               demographic_dimension=dimension.lower(), demographic_measure=kind)
    return specs


def historical(path, codes):
    values = defaultdict(dict)
    monthly = {f"M{month:02}" for month in range(1, 13)}
    with path.open(encoding="ascii") as handle:
        next(handle)
        for line in handle:
            code = line[:17].strip()
            if code not in codes:
                continue
            code, year, period, value, *_ = line.split("\t")
            if period in monthly and value.strip() not in ("-", ""):
                values[code.strip()][f"{year}-{period[1:]}"] = float(value)
    return values


def latest_values(codes, year):
    result = {}
    codes = list(codes)
    with requests.Session() as session:
        for offset in range(0, len(codes), 25):
            batch = codes[offset:offset + 25]
            response = session.post(API, json=dict(seriesid=batch, startyear=str(year - 2),
                                                   endyear=str(year)), timeout=40)
            response.raise_for_status()
            data = response.json()
            if data["status"] != "REQUEST_SUCCEEDED" or data.get("message"):
                raise ValueError(f"BLS API returned {data['status']}: {data.get('message')}")
            rows = {row["seriesID"]: row["data"] for row in data["Results"]["series"]}
            if set(rows) != set(batch) or any(not points for points in rows.values()):
                raise ValueError(f"BLS API omitted required data: {set(batch) - set(rows)}")
            for code, points in rows.items():
                result[code] = {
                    f"{point['year']}-{point['period'][1:]}": float(point["value"])
                    for point in points if point["period"] in {f"M{month:02}" for month in range(1, 13)}
                    and point["value"] not in ("-", "")
                }
    return result


def publish(history_path=None):
    specs = specifications()
    dest = ROOT / "demographics-data.json"
    old = json.loads(dest.read_bytes()) if dest.exists() else {"dates": [], "series": []}
    previous = {item["code"]: item for item in old["series"] if item.get("code") in specs}
    if history_path:
        values = historical(history_path, specs)
    else:
        values = {code: dict((date, value) for date, value in zip(old["dates"], item["levels"])
                             if value is not None) for code, item in previous.items()}
    now = observation_month()
    groups = defaultdict(list)
    items = []
    for code, fresh in latest_values(specs, now.year).items():
        if not values.get(code) or not fresh:
            raise ValueError(f"Missing BLS history or latest observations for {code}")
        if max(fresh) < previous.get(code, {}).get("through", ""):
            raise ValueError(f"BLS returned older data for {code}")
        values[code].update(fresh)
        dates = sorted(values[code])
        series = pd.Series([values[code][date] for date in dates], index=pd.PeriodIndex(dates, freq="M"))
        spec = specs[code]
        kind = spec["demographic_measure"]
        unit = spec["level_unit"]
        source_url = SERIES_URL + code
        adjustment = "Seasonally adjusted" if spec["seasonal_adjustment"] == "SA" else "Not seasonally adjusted"
        definition = f"{spec['name']}. {unit}. {adjustment}. Source: {source_url}."
        if kind == "unemployment" and spec["seasonal_adjustment"] == "NSA":
            definition += " Unemployed people as a share of the same group’s civilian labor force."
        if kind == "employment_ratio" and spec["seasonal_adjustment"] == "NSA":
            definition += " Employed people as a share of the same group’s civilian noninstitutional population."
        item = measure(spec, series, "BLS · Current Population Survey", reported=True,
                       unit=native_unit(spec), definition=definition)
        item.update({key: spec[key] for key in ("demographic_group", "demographic_measure", "demographic_dimension")},
                    source_url=source_url, chart_only=True)
        items.append(item)
    dates = pd.period_range(min(item["_levels"].index[0] for item in items),
                            max(item["through"] for item in items), freq="M")
    for item in items:
        groups[item["group"]].append(item["id"])
        item["levels"] = clean(item.pop("_levels").reindex(dates))
        item["rates"] = {"reported": clean(item.pop("_rates")["reported"].reindex(dates))}
    payload = dict(dates=list(map(str, dates)), latest_month=str(dates[-1]), series=items,
                   groups=list(groups.items()))
    update_family_participation(payload, old)
    save(payload)
    print(f"Published {len(payload['series'])} BLS demographic series through {dates[-1]}")


def save(payload):
    dest = ROOT / "demographics-data.json"
    atomic_json(dest, payload)
    atomic_json(ROOT / "demographics-manifest.json",
                {"version": hashlib.sha256(dest.read_bytes()).hexdigest()[:16]})


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--history", type=Path, help="BLS ln.data.1.AllData for the initial historical backfill")
    publish(parser.parse_args().history)
