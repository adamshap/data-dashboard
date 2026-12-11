"""Estimate labor outcomes by sex and education from public monthly CPS files."""
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from zipfile import ZipFile

import numpy as np
import requests


BASE = "https://www2.census.gov/programs-surveys/cps/datasets"
SOURCE = "https://www.census.gov/data/datasets/time-series/demo/cps/cps-basic.html"
FIRST_MONTH = "2019-01"
NO_SURVEY = {"2025-10"}
MONTH_NAMES = "jan feb mar apr may jun jul aug sep oct nov dec".split()
GROUPS = (
    ("less_hs", "less than high school", "less than a high school diploma", 31, 38),
    ("high_school", "high school no college", "a high school diploma and no college", 39, 39),
    ("some_college", "some college or associate degree", "some college or an associate degree", 40, 42),
    ("associate", "associate degree", "an associate degree", 41, 42),
    ("bachelors_only", "bachelor's degree only", "a bachelor’s degree only", 43, 43),
    ("college", "bachelor's degree or higher", "a bachelor’s degree or higher", 43, 46),
    ("advanced", "advanced degree", "an advanced degree", 44, 46),
)
MEASURES = (
    ("participation", "Labor force participation rate", "Percent"),
    ("employment", "Employment level", "Thousands of persons"),
    ("employment_ratio", "Employment-population ratio", "Percent"),
    ("unemployment", "Unemployment rate", "Percent"),
    ("unemployment_count", "Unemployment level", "Thousands of persons"),
)
SEX = ((1, "Men"), (2, "Women"))


def weighted_counts(raw, month):
    # Census Basic Monthly CPS record layouts, verified for 2019 onward.
    width = raw.index(b"\n") + 1
    if width < 856 or len(raw) % width or len(raw) // width < 50_000:
        raise ValueError(f"Unexpected CPS record layout for {month}")

    def field(first, last):
        return np.ndarray((len(raw) // width,), dtype=f"S{last-first+1}", buffer=raw,
                          offset=first-1, strides=(width,)).astype(np.int64)

    if not (field(16, 21) == month.month*10000+month.year).all():
        raise ValueError(f"CPS reference month does not match {month}")
    age, sex, education = field(122, 123), field(129, 130), field(137, 138)
    status, weight = field(180, 181), field(846, 855)
    # Positive PWCMPWGT identifies the eligible civilian population. PEMLR codes
    # 1–2 are employed, 3–4 unemployed, and 5–7 not in the labor force.
    eligible = (age >= 25) & (status >= 1) & (status <= 7) & (weight > 0)
    totals = {}
    for sex_code, label in SEX:
        population = eligible & (sex == sex_code)
        for group, _, _, low, high in GROUPS:
            sample = population & (education >= low) & (education <= high)
            if sample.sum() < 100:
                raise ValueError(f"Unexpected CPS subgroup sample for {month}: {label}, {group}")
            total = weight[sample].sum() / 10_000
            employed = weight[sample & (status <= 2)].sum() / 10_000
            labor_force = weight[sample & (status <= 4)].sum() / 10_000
            totals[label.lower(), group] = total, employed, labor_force
    return totals


def observations(month):
    short = MONTH_NAMES[month.month-1] + str(month.year)[-2:] + "pub"
    url = f"{BASE}/{month.year}/basic/{short}.zip"
    with requests.get(url, timeout=50) as response:
        if response.status_code == 404:
            return None
        response.raise_for_status()
        with ZipFile(BytesIO(response.content)) as archive:
            member, = [name for name in archive.namelist() if name.lower().endswith(".dat")]
            totals = weighted_counts(archive.read(member), month)
    result = {}
    for (sex, group), (population, employed, labor_force) in totals.items():
        unemployed = labor_force - employed
        readings = (100*labor_force/population, employed/1000, 100*employed/population,
                    100*unemployed/labor_force, unemployed/1000)
        for (measure, _, _), value in zip(MEASURES, readings):
            result[f"cps_{measure}_{sex}_{group}"] = round(float(value), 4)
    return result


def add_sex_by_education(dates, previous):
    history = {
        item["id"]: {day: value for day, value in zip(previous["dates"], item["levels"]) if value is not None}
        for item in previous.get("series", []) if item["id"].startswith("cps_")
    }
    expected = [f"cps_{key}_{label.lower()}_{group}" for key, _, _ in MEASURES for _, label in SEX
                for group, *_ in GROUPS]
    months = [month for month in dates if str(month) >= FIRST_MONTH and str(month) not in NO_SURVEY
              and any(str(month) not in history.get(key, {}) for key in expected)]
    with ThreadPoolExecutor(max_workers=4) as pool:
        for month, values in zip(months, pool.map(observations, months)):
            if values is None:
                if month < dates[-1]-1:
                    raise ValueError(f"Census CPS archive is missing for {month}")
                print(f"Census CPS file waiting for publication for {month}", flush=True)
                continue
            for key, value in values.items():
                history.setdefault(key, {})[str(month)] = value
    series = []
    for key, label, unit in MEASURES:
        for _, sex in SEX:
            for group, descriptor, cohort, *_ in GROUPS:
                series_id = f"cps_{key}_{sex.lower()}_{group}"
                values = history[series_id]
                points = [values.get(str(month)) for month in dates]
                title = f"{label} · {sex} with {cohort} (age 25+)"
                measure = unit.lower().split(" ")[0]
                series.append(dict(
                    id=series_id, name=title, provider_name=title, source="BLS and Census Bureau · Basic Monthly CPS",
                    group=f"{label} · Education by sex", family=label, source_url=SOURCE,
                    through=max(values), frequency="Monthly", seasonal_adjustment="NSA", unit=measure,
                    level_unit=unit, horizon=unit, measure_type="labor_level", chart_only=True,
                    demographic_group=f"{sex.lower()} with {descriptor}", demographic_measure=key,
                    demographic_dimension="education by sex", levels=points, rates={"reported": points},
                    definition="Chart Genie estimate from Census and BLS Basic Monthly CPS public-use files. "
                               "Covers the civilian noninstitutional population age 25 and older, using CPS "
                               "composited final weights. Monthly estimates are not seasonally adjusted. "
                               "The CPS did not collect data in October 2025.",
                ))
    return series
