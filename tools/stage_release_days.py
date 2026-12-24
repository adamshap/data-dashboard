"""Build the release-day views from the same public snapshots as the heatmaps."""
import json
import sys
from datetime import datetime
from pathlib import Path
from statistics import fmean
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[1]
PCE = """headline core pce_contrib_core_core_goods pce_contrib_core_housing
pce_contrib_core_supercore demand_core_pce supply_core_pce ambiguous_core_pce
food energy pce_nonhousing_services trimmed median_pce pce_breadth_weighted_ge4
pce_breadth_weighted_lt0 ismi ismi_core_pce"""
SPENDING = "real_pce real_disposable_income real_goods real_services personal_saving_rate"
CPI = """cpi core_cpi cpi_contrib_headline_core_goods cpi_contrib_headline_housing
cpi_contrib_headline_supercore cpi_contrib_headline_food_energy cpi_contrib_core_core_goods
cpi_contrib_core_housing cpi_contrib_core_supercore cpi_food cpi_energy
cpi_breadth_weighted_ge4 cpi_breadth_weighted_lt0"""
JOBS = """payems_change unrate ces0500000003 awhaetp uspriv_change usgovt_change
usehs_change uslah_change uscons_change manemp_change uspbs_change temphelps_change
civpart emratio lns11300060 lns12300060 ce16ov_change lns12500000_change
lns12600000_change ahetpi awhi u6rate uemp27ov"""


def load(path):
    return json.loads(path.read_bytes())


def extract(data, fields, period):
    dates = data["dates"]
    rows = {row["id"]: row for row in data["series"]}
    start = dates.index("2015-01")
    assert dates[start + 59] == "2019-12"
    # The income and spending snapshot can land later than the price report.
    year, month = map(int, period.split("-"))
    last_y, last_m = map(int, dates[-1].split("-"))
    end = len(dates) + (year - last_y) * 12 + month - last_m
    result = {}
    for key in fields.split():
        rates = rows[key]["rates"].copy()
        if key in ("payems_change", "ce16ov_change"):
            raw = rates["reported"]
            rates["ma"] = [None, None] + [
                fmean(window) if None not in window else None
                for window in zip(raw, raw[1:], raw[2:])
            ]
        if key == "uemp27ov":
            total = rows["unemploy"]["rates"]["reported"]
            rates["share"] = [100*x/y if x is not None and y else None
                              for x, y in zip(rates["reported"], total, strict=True)]
        values = result[key] = {"avg": {}}
        for rate in ("monthly", "year", "three", "six", "reported", "share", "ma"):
            if rate not in rates:
                continue
            seq = rates[rate]
            baseline = seq[start:start+60]
            if len(baseline) == 60 and None not in baseline:
                values["avg"][rate] = fmean(baseline)
            values[rate] = [seq[i] if 0 <= i < len(seq) else None for i in range(end-60, end)]
    return result


def build(site):
    inflation = load(site / "data.json")
    labor = load(site / "labor-data.json")
    jobs = next(s["through"] for s in labor["series"] if s["id"] == "payems")
    pce, cpi = inflation["bea_through"], inflation["cpi_through"]
    reports = {
        "pce": dict(period=pce, series=extract(inflation, PCE, pce) |
                    extract(load(site / "spending-data.json"), SPENDING, pce)),
        "cpi": dict(period=cpi, series=extract(inflation, CPI, cpi)),
        "jobs": dict(period=jobs, series=extract(labor, JOBS, jobs)),
    }
    # Use the first release for this reference month, never a refresh timestamp.
    prices = load(ROOT / "automation/pce-first-releases.json")
    jobs_calendar = load(ROOT / "automation/unemployment-calendar-history.json")["records"]
    timestamps = {"jobs": next((r["release_at"] for r in jobs_calendar
                                if r["target_period"] == jobs), "")}
    for tab, key, period in (("pce", "headline", pce), ("cpi", "cpi", cpi)):
        stamp = prices[key]["observations"].get(period, [None])[0]
        if stamp:
            release = datetime.fromisoformat(stamp + "T08:30:00")
            timestamps[tab] = release.replace(tzinfo=ZoneInfo("America/New_York")).isoformat()
    template = (ROOT / "tools/release-day.html").read_text(encoding="utf-8-sig")
    payload = json.dumps(reports, allow_nan=False, separators=(",", ":")).replace("<", r"\u003c")
    assert template.count("RELEASE_DATA") == 1
    (site / "release-day.html").write_text(template.replace("RELEASE_DATA", payload), encoding="utf8")
    for file, tabs in (("index.html", ["pce", "cpi"]), ("labor.html", ["jobs"])):
        path = site / file
        html = path.read_text(encoding="utf8")
        for tab in tabs:
            link = f'href="release-day.html#{tab}"'
            assert link in html
            if timestamps.get(tab):
                stamp = datetime.fromisoformat(timestamps[tab].replace("Z", "+00:00"))
                assert stamp.tzinfo is not None
                html = html.replace(link, f'{link} data-released="{stamp.isoformat()}"', 1)
        path.write_text(html, encoding="utf8")


if __name__ == "__main__":
    build(Path(sys.argv[1]))
