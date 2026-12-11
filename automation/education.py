"""Publish BLS outcomes for people age 25 or older by educational attainment."""
from datetime import datetime
import hashlib
import json
from pathlib import Path

import pandas as pd
import requests

from labor import fred_item, fred_values
from cps_education_by_sex import add_sex_by_education
from update import clean

ROOT = Path(__file__).resolve().parents[1]
BASE = "https://fred.stlouisfed.org"
GROUPS = [
    ("less than high school", "Less than high school", "27659", "LEU0252916700Q"),
    ("high school no college", "High school, no college", "27660", "LEU0252917300Q"),
    ("some college or associate degree", "Some college or associate degree", "27689", "LEU0254929400Q"),
    ("bachelor's degree or higher", "Bachelor’s degree or higher", "27662", "LEU0252918500Q"),
]
MEASURES = {
    "participation": ("Labor force participation rate", "LNS113", "Percent"),
    "unemployment": ("Unemployment rate", "LNS140", "Percent"),
    "employment": ("Employment level", "LNS120", "Thousands of persons"),
    "employment_ratio": ("Employment-population ratio", "LNS123", "Percent"),
    "weekly earnings": ("Median weekly earnings", "", "Dollars per week"),
}


def specs_for(measure):
    label, prefix, unit = MEASURES[measure]
    weekly = measure == "weekly earnings"
    group = ("Wages · Educational attainment distribution" if weekly else label+" · Education")
    return [dict(id=code.lower(), code=code, name=f"{label} · {name} (age 25+)", group=group,
                 kind="growth" if weekly else "level", level_unit=unit, frequency="Quarterly" if weekly else "Monthly",
                 seasonal_adjustment="NSA" if weekly else "SA", education_group=key, education_measure=measure)
            for key, name, suffix, wage_code in GROUPS for code in [wage_code if weekly else prefix+suffix]]


def run():
    dest = ROOT/"education-data.json"
    previous = json.loads(dest.read_bytes()) if dest.exists() else {}
    series = []
    for measure in MEASURES:
        specs = specs_for(measure)
        response = requests.get(BASE+"/graph/fredgraph.csv",params={"id":",".join(spec["code"] for spec in specs)},timeout=35)
        response.raise_for_status()
        values = fred_values(response.content,specs)
        for spec in specs:
            item = fred_item(spec,values[spec["id"]])
            item.update(education_group=spec["education_group"], education_measure=measure,
                        source_url=BASE+"/series/"+spec["code"], chart_only=True)
            if measure=="weekly earnings":
                item["definition"] += " Usual median weekly earnings for full-time wage and salary workers aged 25 and older."
            series.append(item)
    dates = pd.period_range(min(s["_levels"].first_valid_index() for s in series),
                            max(s["_levels"].last_valid_index() for s in series),freq="M")
    groups = {}
    output = []
    for s in series:
        groups.setdefault(s["group"],[]).append(s["id"])
        item = {k:v for k,v in s.items() if not k.startswith("_")}
        item["levels"] = clean(s["_levels"].reindex(dates))
        item["rates"] = {k:clean(v.reindex(dates)) for k,v in s["_rates"].items()}
        output.append(item)
    for item in add_sex_by_education(dates, previous):
        groups.setdefault(item["group"], []).append(item["id"])
        output.append(item)
    raw = (json.dumps(dict(dates=list(map(str,dates)),latest_month=str(dates[-1]),series=output,
                          groups=[[name,ids] for name,ids in groups.items()]),separators=(",",":"),ensure_ascii=False,
                      allow_nan=False)+"\n").encode("utf-8")
    previous_months = {s["id"]:s["through"] for s in previous.get("series", [])}
    if any(s["through"] < previous_months.get(s["id"],"") for s in output):
        raise ValueError("A provider returned older education observations")
    dest.write_bytes(raw)
    (ROOT/"education-manifest.json").write_text(json.dumps({"version":hashlib.sha256(raw).hexdigest()[:16]})+"\n",encoding="utf-8",newline="\n")
    print(f"Published {len(output)} education series through {dates[-1]}")


if __name__ == "__main__":
    run()
