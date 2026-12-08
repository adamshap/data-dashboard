"""BLS annual CPS participation rates for parents with own children under 18."""
from datetime import date
import re

import requests

TABLE = "https://www.bls.gov/news.release/famee.t05.htm"
HISTORY = ("https://www.bls.gov/opub/ted/2026/"
           "labor-force-participation-rate-was-73-9-percent-for-mothers-and-93-7-percent-for-fathers-in-2025.htm")
GROUP = "Labor force participation · Parents"
# Table data published by BLS in the May 1, 2026 release, 1995–2025.
RATES = {
    "mothers": (69.8, 70.8, 71.9, 71.8, 72.2, 72.3, 72.1, 71.1, 71.1, 70.4, 70.5, 70.9, 70.6, 71.4, 71.4, 70.8,
                70.6, 70.5, 69.9, 70.1, 69.9, 70.5, 71.1, 71.5, 72.3, 71.2, 71.2, 72.9, 74.0, 74.0, 73.9),
    "fathers": (94.1, 94.5, 94.3, 94.5, 94.6, 94.7, 94.3, 94.1, 94.1, 94.1, 92.9, 94.1, 93.9, 93.8, 92.7, 93.1,
                93.5, 93.9, 93.5, 93.5, 93.1, 92.8, 92.8, 93.3, 93.4, 92.3, 92.5, 92.9, 93.4, 93.5, 93.7),
}


def table_rates(html):
    caption = re.search(r'<caption>.*?Table 5\..*?(\d{4})\s*[-–]\s*(\d{4}) annual averages.*?</caption>',
                        html, re.DOTALL)
    row = re.search(r'id="cps_fm_pchld\.r\.2\.1\.1"[^>]*>.*?Participation rate.*?</tr>', html, re.DOTALL)
    cells = re.findall(r'<span class="datavalue">\s*(\d+(?:\.\d+)?)\s*</span>', row[0]) if row else []
    if not caption or len(cells) != 6:
        raise ValueError("BLS family participation table layout changed")
    years = tuple(map(int, caption.groups()))
    if years[1] != years[0] + 1 or not all(0 < float(cell) <= 100 for cell in cells):
        raise ValueError("Invalid BLS family participation values")
    return {"mothers": dict(zip(years, map(float, cells[2::3]))),
            "fathers": dict(zip(years, map(float, cells[1::3])))}


def update_family_participation(payload, previous, *, refresh=True):
    dates = payload["dates"]
    groups = {key: list(ids) for key, ids in payload["groups"]}
    old = {item.get("demographic_group"): item for item in previous["series"]
           if item["id"].startswith("family_lfpr_")}
    values = {}
    for key, rates in RATES.items():
        values[key] = dict(enumerate(rates, start=1995))
        if key in old:
            values[key].update((int(day[:4]), value) for day, value in
                               zip(previous["dates"], old[key]["levels"]) if value is not None)
    today = date.today()
    if refresh and today.month >= 4 and today.year - 1 > max(values["mothers"]):
        try:
            response = requests.get(TABLE, timeout=20)
            response.raise_for_status()
            fresh = table_rates(response.text)
            if max(fresh["mothers"]) < max(values["mothers"]):
                raise ValueError("BLS returned an older family participation table")
            for key in values:
                values[key].update(fresh[key])
        except (requests.RequestException, ValueError) as error:
            print(f"BLS family participation will retry on the next demographics refresh ({error})", flush=True)

    groups[GROUP] = []
    payload["series"] = [item for item in payload["series"] if not item["id"].startswith("family_lfpr_")]
    for key, rates in values.items():
        points = [rates.get(int(day[:4])) if day.endswith("-12") else None for day in dates]
        through = next(day for day, value in reversed(list(zip(dates, points))) if value is not None)
        series_id = "family_lfpr_" + key
        name = f"Labor force participation rate · {key.title()} with children under 18"
        payload["series"].append(dict(
            id=series_id, name=name, provider_name=name, source="BLS · Employment Characteristics of Families",
            source_url=TABLE, group=GROUP, family="Labor force participation", frequency="Annual",
            unit="percent", level_unit="Percent", horizon="Percent", seasonal_adjustment="NSA",
            measure_type="labor_level", demographic_group=key, demographic_measure="participation",
            demographic_dimension="parental status", chart_only=True, through=through, levels=points,
            rates={"reported": points},
            definition=("Annual CPS participation rate for parents with their own child under 18 living at home. "
                        "BLS changed the method in 2012. The 2025 average excludes October. Historical source: " + HISTORY),
        ))
        groups[GROUP].append(series_id)
    payload["groups"] = list(groups.items())
