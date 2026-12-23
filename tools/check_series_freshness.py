"""Report stalled feeds independently of site publication. Use source calendars when available."""
from datetime import date, datetime, timedelta, timezone
import gzip
import json
from pathlib import Path
import re
import sys
from urllib.request import urlopen
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "automation"))
from release_inputs import DATASETS, COMPRESSED, check_dataset
from release_calendar import decide, download_calendar, parse_calendar
from source_releases import period_in
from bls_price_calendar import expected_prices
from check_pce_pair import check
from pce_companions import GROUPS, published


def ordinal(period):
    year, month = map(int, period.split("-"))
    return year * 12 + month


def overdue(row, today, archives):
    # Reviewed historical endpoints are exempt only at that exact observation.
    # Any new observation automatically returns the series to normal monitoring.
    key, last = row["id"], row["through"]
    if archives.get(key) == last:
        return False
    # Conservative fallback for providers without a release calendar. The
    # quarterly Business Employment Dynamics and annual MNE tables arrive later.
    allowance = {"Annual": 24, "Quarterly": 6}.get(row.get("frequency"), 3)
    if key in {"private_gross_job_gains", "private_gross_job_losses"}:
        allowance = 10
    if key.startswith("us_mne_affiliate_"):
        allowance = 30
    if key == "fhfa_house_prices":
        allowance = 4
    return ordinal(today.strftime("%Y-%m")) - ordinal(last) > allowance


def compare_spending(spending, detail):
    # The two BEA tables report the same nominal spending in millions vs billions.
    # They can arrive separately. Check revisions as soon as both have rolled.
    if spending["bea_through"] != detail["bea_through"]:
        return []
    levels = {}
    for row in detail["series"]:
        levels.setdefault(row["code"], row["levels"])
    dates = {d: i for i, d in enumerate(detail["dates"])}
    issues = []
    for row in spending["series"]:
        if row["source"] != "BEA · Nominal household spending":
            continue
        other = levels.get(row["code"])
        for i, month in enumerate(spending["dates"]):
            if month not in dates or row["levels"][i] is None:
                continue
            if (other is None or other[dates[month]] is None or
                    abs(row["levels"][i] / 1000 - other[dates[month]]) > 0.000001):
                issues.append(f"{row['id']} differs from BEA detail in {month}")
                break
    return issues


def check_period(series, keys, expected):
    return [f"{key}: {series.get(key, {}).get('through', 'missing')}, expected {expected}"
            for key in keys if expected and series.get(key, {}).get("through", "") < expected
            and series.get(key, {}).get("gap_month") != expected]


def atlanta_periods(records, cutoff):
    # A retired spreadsheet can still return 200 and valid-looking old values.
    periods = {}
    for row in records:
        alias = row["IconAlias"]
        if alias not in ("CPI", "BIE"):
            continue
        released = datetime.fromisoformat(row["UpdatedDate"])
        if released.tzinfo is None:
            released = released.replace(tzinfo=ZoneInfo("America/New_York"))
        name = row["Name"]
        if alias == "BIE":
            name = re.sub(r"\bdata\b", str(released.year), name)
        periods[alias] = period_in(name) if released <= cutoff else ""
    if set(periods) != {"CPI", "BIE"}:
        raise ValueError("Atlanta Fed indicator records changed")
    return periods


def main(now):
    archives = json.loads((ROOT / "tools/series_history.json").read_bytes())
    panels, issues, total = {}, [], 0
    for prefix in DATASETS:
        file = ROOT / (prefix + "data.json" + (".gz" if prefix in COMPRESSED else ""))
        raw = file.read_bytes()
        data = json.loads(gzip.decompress(raw) if prefix in COMPRESSED else raw)
        check_dataset(data)
        total += len(data["series"])
        for row in data["series"]:
            if overdue(row, now.date(), archives):
                issues.append(f"{row['id']}: review stalled history through {row['through']}")
        if prefix in ("", "spending-", "pce-detail-"):
            panels[prefix] = data
    prices, spending, detail = (panels[k] for k in ("", "spending-", "pce-detail-"))
    check(prices, detail, json.loads((ROOT / "pce-detail-manifest.json").read_bytes()))
    issues += compare_spending(spending, detail)
    series = {s["id"]: s for s in prices["series"]}
    # Do not declare a failed release while the independent jobs are in flight.
    cutoff = now - timedelta(hours=3)
    month = prices["bea_through"]
    try:
        expected = decide(parse_calendar(download_calendar()), month, cutoff)["expected_month"]
        issues += check_period(series, ["headline", "core", "goods", "services"], expected)
        households = {s["id"]: s for s in spending["series"] if "household spending" in s["source"].lower()}
        issues += check_period(households, households, expected)
    except (OSError, ValueError) as exc:
        issues.append(f"BEA calendar unavailable: {exc}")
    try:
        expected = expected_prices(cutoff)
        for release, keys in [("cpi", ["cpi", "core_cpi"]), ("ppi", ["ppi", "ppi_core"])]:
            issues += check_period(series, keys, expected.get(release))
    except (OSError, ValueError) as exc:
        issues.append(f"BLS calendar unavailable: {exc}")
    try:
        with urlopen("https://www.atlantafed.org/data/research-data", timeout=15) as response:
            atlanta = atlanta_periods(json.load(response)["ResearchData"], cutoff)
        issues += check_period(series, ["exp_bie"], atlanta["BIE"])
        issues += check_period(series, ["sticky_cpi", "flexible_cpi", "core_sticky_cpi",
                                        "core_flexible_cpi"], atlanta["CPI"])
    except (OSError, ValueError, KeyError) as exc:
        issues.append(f"Atlanta Fed release check unavailable: {exc}")
    for repo, keys in GROUPS.items():
        if check_period(series, keys, month):
            try:
                issues += check_period(series, keys, min(published(repo), month))
            except (OSError, ValueError, KeyError) as exc:
                issues.append(f"{repo} release unavailable: {exc}")
    stocks = json.loads(gzip.decompress((ROOT / "stock-closes.json.gz").read_bytes()))
    for code, *_, points in stocks:
        last = date.fromisoformat(points[-1][0])
        if (now.date() - last).days > (730 if code == "RUT" else 7):
            issues.append(f"{code}: latest close dated {last}")
    print(f"Checked {total} source histories and {len(stocks)} stock indexes")
    if issues:
        for problem in issues[:25]:
            print(f"::error::{problem}")
        raise SystemExit(f"{len(issues)} data freshness issues. Check the affected providers.")


if __name__ == "__main__":
    main(datetime.now(timezone.utc))
