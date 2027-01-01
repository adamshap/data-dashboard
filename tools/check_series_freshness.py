"""Report stalled feeds independently of site publication. Use source calendars when available."""
from datetime import date, datetime, timedelta, timezone
import gzip
import math
from http.client import HTTPException
import json
from pathlib import Path
import re
import sys
from urllib.request import urlopen
from zoneinfo import ZoneInfo
from chart_catalog import coverage_overdue, weekly_issue
from verify_delayed_observations import confirmed, school_cpi_confirmed
import eastern_date

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "automation"))
sys.path.insert(0, str(ROOT / ".github"))
from release_clock import pmms_day
from release_inputs import DATASETS, COMPRESSED, check_dataset
from release_calendar import decide, download_calendar, parse_calendar
from source_releases import period_in
from bls_price_calendar import expected_prices
from bls_labor_calendar import HEADLINES, labor_schedule
from check_pce_pair import check
from check_published_series import live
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
    allowance = {"Annual": 24, "Semiannual": 9, "Quarterly": 6}.get(row.get("frequency"), 3)
    if key in {"private_gross_job_gains", "private_gross_job_losses"}:
        allowance = 10
    if key.startswith("us_mne_affiliate_"):
        allowance = 30
    if key in {"termcbccallns", "termcbauto48ns"}:
        allowance = 5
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


def gdpnow_issues(records, spending, cutoff):
    row = next((r for r in records if r["IconAlias"] == "GDPNow"), None)
    if not row:
        return ["GDPNow indicator missing from Atlanta Fed"]
    stamp = datetime.fromisoformat(row["UpdatedDate"])
    if stamp.tzinfo is None:
        stamp = stamp.replace(tzinfo=ZoneInfo("America/New_York"))
    if stamp > cutoff:
        return []
    target = re.search(r"(\d{4}):Q([1-4])", row["Name"])
    if not target:
        return ["GDPNow target quarter unrecognized"]
    expected = f"{target[1]}-{3 * int(target[2]):02d}"
    source = next((s for s in spending["series"] if s["id"] == "gdpnow_atlanta"), None)
    if not source or source["through"] < expected:
        return [f"GDPNow target missing for {expected}"]
    if source["through"] > expected:
        return []
    if source.get("source_release_date", "") < stamp.date().isoformat():
        return [f"GDPNow missing updated vintage of {stamp.date()}"]
    estimate = source["rates"]["reported"][spending["dates"].index(expected)]
    if estimate is None or abs(estimate - float(row["Indicator"].rstrip("%"))) > .050001:
        return [f"GDPNow differs from the Atlanta Fed update of {stamp.date()}"]
    return []


def coverage_issues(root, data, openings, today, archives):
    issues = []
    payrolls = max((s["through"] for s in data["series"] if s.get("refresh_group") == "jobs"), default="")
    # BEA publishes nominal and real state GDP together in SQGDP1.
    state_gdp = {s["id"]: s["through"] for s in data["series"]
                 if s["frequency"] == "Quarterly" and s["id"].startswith(("state_gdp_", "state_rgdp_"))}
    latest_gdp = max(state_gdp.values(), default="")
    for row in data["series"]:
        key = row["id"]
        file = root / "assets" / "coverage" / (key + ".json")
        payload = None
        try:
            payload = json.loads(file.read_bytes())
            valid = payload["id"] == key
            for rate in row["rates"]:
                values = payload["rates"][rate]
                end = max(i for i, v in enumerate(values["values"]) if v is not None)
                valid &= data["dates"][values["start"] + end] == row["through"]
            if not valid:
                issues.append(f"{key}: coverage dates disagree with chart history")
            elif row["frequency"] == "Weekly" and archives.get(key) != row["through"]:
                if issue := weekly_issue(key, payload, today, row["through"]):
                    if not confirmed(row, payload):
                        issues.append(issue)
        except (OSError, KeyError, TypeError, IndexError, ValueError):
            issues.append(f"{key}: missing or unreadable chart history")
        if row["source"] == "BLS · JOLTS" and row["through"] < openings:
            issues.append(f"{key}: missing industry JOLTS for {openings}")
        if row.get("refresh_group") == "jobs" and row["through"] < payrolls:
            issues.append(f"{key}: missing state payrolls for {payrolls}")
        if key in state_gdp and row["through"] < latest_gdp:
            issues.append(f"{key}: missing state GDP for {latest_gdp}")
        if row["frequency"] == "Annual" and not row["through"].endswith("-12"):
            issues.append(f"{key}: annual observation not dated at year-end")
        if (archives.get(key) != row["through"]
                and coverage_overdue(key, row["frequency"], row["through"], today)
                and not (row["source"] == "BLS · JOLTS" and row["through"] < openings)):
            if not confirmed(row, payload):
                issues.append(f"{key}: stalled chart history through {row['through']}")
    return issues


def brent_issues(stamp, today):
    # Only count completed weekdays. Allow one market holiday without
    # treating the weekend or a session still in progress as missing.
    session = date.fromisoformat(stamp)
    if session > today or session.weekday() >= 5:
        return [f"Brent futures: unexpected ICE session date {stamp}"]
    if sum((today - timedelta(days=i)).weekday() < 5
           for i in range(1, min(8, (today - session).days))) >= 2:
        return [f"Brent futures: no new ICE settlement since {stamp}"]
    return []


def supplemental_issues(root, today):
    curves = json.loads(gzip.decompress((root / "treasury-curves.json.gz").read_bytes()))
    path = json.loads((root / "assets/implied-path.json").read_bytes())
    oil = json.loads((root / "automation/heatmap-oil.json").read_bytes())
    futures = json.loads((root / "assets/wti-futures.json").read_bytes())
    brent = json.loads((root / "assets/brent-futures.json").read_bytes())
    states = json.loads((root / "assets/state-education.json").read_bytes())
    issues = brent_issues(brent["asOf"], today)
    if path["bills"][-1][0] != path["effr"][0] or not any(r[0] == path["effr"][0] for r in path["daily"]):
        issues.append("Treasury path dates disagree across adjusted bills, ACM and effective fed funds")
    stamps = [(key, curves[key]["rows"][-1][0], 7) for key in ("nominal", "real")]
    stamps += [("Treasury implied path", path["daily"][-1][0], 10),
               ("Adjusted T-bill rates", path["bills"][-1][0], 10),
               ("effective funds rate", path["effr"][0], 7),
               ("WTI futures", futures["asOf"], 50)]
    for key, stamp, limit in stamps:
        if (today - date.fromisoformat(stamp)).days > limit:
            issues.append(f"{key}: stalled at {stamp}")
    for key in ("commodity_wti", "commodity_brent"):
        close = date.fromisoformat(oil[key]["as_of"])
        # A delayed wholesale quote must not block other releases.
        if sum((today - timedelta(days=i)).weekday() < 5
               for i in range(1, min(15, (today - close).days))) >= 3:
            issues.append(f"{key}: no new spot close since {close}")
    if len(states) != 51 or len({max(years) for years in states.values()}) != 1 or any(
            today.year - int(max(years)) > 2 for years in states.values()):
        issues.append("State education years are incomplete or stale")
    return issues


def live_catalog(prefix, read, *, releases=None):
    path = json.loads(read(prefix + "manifest.json"))["browser_data"]
    if not re.fullmatch(r"assets/data/[0-9a-f]+\.json", path):
        raise ValueError("Invalid live catalog")
    catalog = json.loads(read(path))
    if releases is not None:
        releases.update(catalog.get("series_releases", {}))
    return {row["id"]: row for row in catalog["series"]}


def packet_issues(bea, cpi, jobs, read=live):
    """A fresh catalog does not guarantee that the published reports advanced."""
    html = read("release-day.html")
    match = re.search(rb'<script[^>]*id="release-data"[^>]*>(.*?)</script>', html, re.S)
    if not match:
        return ["Missing live release packets"]
    reports = json.loads(match[1])
    required = {
        "pce": (bea, ["headline", "core", "real_pce", "real_disposable_income",
                       "real_goods", "real_services", "personal_saving_rate"]),
        "cpi": (cpi, ["cpi", "core_cpi"]),
        "jobs": (jobs, ["payems_change", "unrate", "ces0500000003", "awhaetp"]),
    }
    issues = []
    for key, (expected, fields) in required.items():
        if not expected:
            continue
        row = reports.get(key, {})
        period = row.get("period", "")
        if period < expected:
            issues.append(f"Live {key} packet through {period or 'missing'}, expected {expected}")
            continue
        # A newer report still within grace can precede its companion data.
        if period > expected:
            continue
        for field in fields:
            rate = "reported" if field in ("personal_saving_rate", "payems_change", "unrate", "awhaetp") else "monthly"
            values = row.get("series", {}).get(field, {}).get(rate, [])
            if not values or type(values[-1]) not in (float, int) or not math.isfinite(values[-1]):
                issues.append(f"Live {key} packet missing {field} for {period}")
    return issues


def stock_overdue(code, last, today):
    if code == "RUT":
        # Year-end closes are due in January. A rolling two-year threshold
        # previously hid a missed annual close for almost an entire year.
        year = today.year - (2 if today.month == 1 and today.day <= 7 else 1)
        return last < date(year, 12, 31)
    return (today - last).days > 7


def primary_release_issues(bea, bls, read=live):
    # Check the data actually served to visitors, even if the scheduled source
    # job never ran or committed successfully without deploying.
    rows = live_catalog("", read)
    issues = check_period(rows, ("headline", "core"), bea)
    issues += check_period(rows, ("cpi", "core_cpi"), bls.get("cpi"))
    issues += check_period(rows, ("ppi", "ppi_core"), bls.get("ppi"))
    return ["Live release late: " + issue for issue in issues]


PROVIDER_ERRORS = (OSError, HTTPException, ValueError, KeyError)
CALENDAR_ERRORS = PROVIDER_ERRORS + (RuntimeError,)


def valid_weekly_date(stamp, due, today):
    try:
        observed = date.fromisoformat(stamp)
    except (TypeError, ValueError):
        return False
    return observed.isoformat() == stamp and due <= observed <= today


def mortgage_release_issues(cutoff, read=live):
    # A monthly average can be in the right month and still miss a weekly release.
    local = cutoff.astimezone(ZoneInfo("America/New_York"))
    day = local.date()
    if (local.hour, local.minute) < (12, 5):
        day -= timedelta(days=1)
    while not pmms_day(day):
        day -= timedelta(days=1)
    rows = live_catalog("financial-", read)
    issues = []
    for key in ("mortgage_rate_30y", "mortgage_rate_15y"):
        observed = rows.get(key, {}).get("source_as_of")
        if not valid_weekly_date(observed, day, local.date()):
            issues.append(f"Live release late: {key} through {observed or 'missing'}, expected {day}")
    return issues


def claims_issues(cutoff, rows, records):
    from dol_claims import LAGS, scheduled_release
    local = cutoff.astimezone(ZoneInfo("America/New_York"))
    thursday = local.date() + timedelta(days=3 - local.weekday())
    day = scheduled_release(thursday)
    if local.date() < day or (local.date() == day and (local.hour, local.minute) < (8, 30)):
        thursday -= timedelta(days=7)
        day = scheduled_release(thursday)
    issues = []
    for code, lag in LAGS.items():
        key = code.lower()
        expected = (thursday - timedelta(days=lag)).strftime("%Y-%m")
        stamp = records.get(key) or {}
        # The two weekly series can refer to different months. A Thursday
        # FRED update of a Wednesday DOL release is not a missing week.
        if (not valid_weekly_date(stamp.get("date"), day, local.date()) or
                (stamp.get("period") or "") < expected or
                (rows.get(key, {}).get("through") or "") < expected):
            issues.append(f"{key}: missing weekly claims for {day}")
    return issues


def labor_release_issues(panel, now, cutoff, read=live):
    """Check the live site even if a fetch succeeded but publication failed."""
    from stage_release_days import JOBS

    # The jobs page publishes changes in place of many source employment
    # levels. Keep its full set of fields mandatory even if a row disappears.
    keys = {report: set(ids) for report, ids in HEADLINES.items()}
    keys["employment"].update(JOBS.split(), {"unemploy"})
    saved = {row["id"]: row for row in panel.get("series", [])}
    try:
        stamp = datetime.fromisoformat(panel.get("updated_at", ""))
    except (TypeError, ValueError):
        stamp = None
    use_saved = stamp and stamp.tzinfo and stamp <= cutoff
    due = {}
    try:
        for report, event in labor_schedule(now):
            if event.at <= cutoff:
                due[report] = max(event.month, due.get(report, ""))
    except CALENDAR_ERRORS as exc:
        print(f"::warning::BLS labor calendar unavailable: {exc}")
    check_claims = "icsa" in saved or "ccsa" in saved
    if not due and not use_saved and not check_claims:
        return []
    records = {}
    rows = live_catalog("labor-", read, releases=records)
    for catalog in (saved, rows):
        for key, row in catalog.items():
            if row.get("frequency", "Monthly") != "Monthly":
                continue
            if row.get("source") == "BLS · JOLTS":
                keys["JOLTS"].add(key)
            elif row.get("source") == "BLS · Employment situation":
                if key in rows:
                    keys["employment"].add(key)
                change = key + "_change"
                if change in saved or change in rows:
                    keys["employment"].add(change)
    issues = claims_issues(cutoff, rows, records) if check_claims else []
    for report, ids in keys.items():
        for key in sorted(ids):
            month = due.get(report, "")
            if use_saved:
                month = max(month, saved.get(key, {}).get("through") or "")
            issues.extend(check_period(rows, [key], month))
    return ["Live release late: " + issue for issue in issues]


def saved_periods(prices, series, cutoff):
    # A validated snapshot already present before the grace period is evidence
    # of publication, even when today's release calendars cannot be retrieved.
    try:
        stamp = datetime.fromisoformat(prices.get("updated_at", ""))
    except (TypeError, ValueError):
        return "", {}
    if stamp.tzinfo is None or stamp > cutoff:
        return "", {}
    keys = {"cpi": "cpi", "ppi": "ppi", "imports": "import_prices"}
    return prices["bea_through"], {code: series[key]["through"]
                                   for code, key in keys.items() if key in series}


def main(now):
    today = eastern_date.today(now)
    archives = json.loads((ROOT / "tools/series_history.json").read_bytes())
    panels, issues, total = {}, [], 0
    for prefix in DATASETS:
        file = ROOT / (prefix + "data.json" + (".gz" if prefix in COMPRESSED else ""))
        raw = file.read_bytes()
        data = json.loads(gzip.decompress(raw) if prefix in COMPRESSED else raw)
        check_dataset(data)
        total += len(data["series"])
        for row in data["series"]:
            if overdue(row, today, archives) and not school_cpi_confirmed(row, data["dates"]):
                issues.append(f"{row['id']}: review stalled history through {row['through']}")
        if prefix in ("", "spending-", "pce-detail-", "labor-", "bea-quantity-"):
            panels[prefix] = data
    prices, spending, detail = (panels[k] for k in ("", "spending-", "pce-detail-"))
    try:
        check(prices, detail, json.loads((ROOT / "pce-detail-manifest.json").read_bytes()))
    except (OSError, ValueError, KeyError, TypeError, IndexError, ArithmeticError) as exc:
        issues.append(f"PCE pair validation failed: {exc}")
    try:
        issues += compare_spending(spending, detail)
    except (ValueError, KeyError, TypeError, IndexError, ArithmeticError) as exc:
        issues.append(f"PCE spending comparison failed: {exc}")
    series = {s["id"]: s for s in prices["series"]}
    # Do not declare a failed release while the independent jobs are in flight.
    cutoff = now - timedelta(hours=3)
    month = prices["bea_through"]
    deadline = now - timedelta(minutes=25)
    expected, bls = saved_periods(prices, series, cutoff)
    due, saved_bls = saved_periods(prices, series, deadline)
    try:
        releases = parse_calendar(download_calendar())
        expected = decide(releases, month, cutoff)["expected_month"]
        due = decide(releases, month, deadline)["expected_month"]
    except CALENDAR_ERRORS as exc:
        print(f"::warning::BEA calendar unavailable: {exc}")
    if expected:
        keys = {"headline", "core", "goods", "services"} | {
            k for k, s in series.items() if s["source"] == "BEA"}
        issues += check_period(series, keys, expected)
        for group in GROUPS.values():
            issues += check_period(series, group, expected)
        quantity = {s["id"]: s for s in panels["bea-quantity-"]["series"]
                    if s["frequency"] == "Monthly" and archives.get(s["id"]) != s["through"]}
        issues += check_period(quantity, quantity, expected)
        households = {s["id"]: s for s in spending["series"] if "household spending" in s["source"].lower()
                      or s.get("code") in {"RPI", "W875RX1", "DSPIC96", "PSAVERT"}}
        issues += check_period(households, households, expected)
        extra = json.loads((ROOT / "assets/coverage/manifest.json").read_bytes())
        issues += check_period({r["id"]: r for r in extra["series"]},
                               ("a229rx0", "total_population", "population_growth"), expected)
    try:
        bls = expected_prices(cutoff, include_imports=True)
    except CALENDAR_ERRORS as exc:
        print(f"::warning::BLS calendar unavailable: {exc}")
        # Missing import dates must not disable the independent CPI/PPI checks.
        try:
            bls.update(expected_prices(cutoff))
        except CALENDAR_ERRORS as exc:
            print(f"::warning::BLS CPI/PPI calendar unavailable: {exc}")
    for release, keys in [("cpi", ["cpi", "core_cpi", "ismi_cpi", "ismi_core_cpi"]), ("ppi", ["ppi", "ppi_core"])]:
        issues += check_period(series, keys, bls.get(release))
    for k, s in series.items():
        source = s["source"]
        if source in ("BLS via FRED", "BLS · CPI breadth", "BLS · CPI contributions"):
            issues += check_period(series, [k], bls.get("cpi"))
        elif source in ("BLS · Producer prices", "BLS · Import prices"):
            issues += check_period(series, [k], bls.get("ppi" if "Producer" in source else "imports"))
    # Only the morning live check uses the shorter BLS grace period.
    morning = {}
    if 8 <= now.astimezone(eastern_date.EASTERN).hour < 12:
        try:
            morning = expected_prices(deadline)
        except CALENDAR_ERRORS as exc:
            print(f"::warning::BLS release deadline unavailable: {exc}")
    # Saved evidence remains valid after noon, even during a calendar outage.
    live_bls = {code: max(bls.get(code, ""), saved_bls.get(code, ""), morning.get(code, ""))
                for code in ("cpi", "ppi")}
    try:
        # Keep live misses visible even when many dependent series are also late.
        issues[:0] = primary_release_issues(due, live_bls)
    except PROVIDER_ERRORS as exc:
        issues.append(f"Live price check unavailable: {exc}")
    try:
        issues[:0] = labor_release_issues(panels["labor-"], now, deadline)
    except PROVIDER_ERRORS as exc:
        issues.append(f"Live labor check unavailable: {exc}")
    try:
        jobs = next((r.get("through") for r in panels["labor-"]["series"] if r["id"] == "payems"), None)
        stamp = panels["labor-"].get("updated_at")
        if stamp:
            updated = datetime.fromisoformat(stamp)
            if not updated.tzinfo or updated > deadline:
                jobs = None
        issues[:0] = packet_issues(due, live_bls.get("cpi"), jobs)
    except PROVIDER_ERRORS as exc:
        issues.append(f"Live report check unavailable: {exc}")
    if "financial-" in DATASETS:
        try:
            issues[:0] = mortgage_release_issues(deadline)
        except PROVIDER_ERRORS as exc:
            issues.append(f"Live mortgage check unavailable: {exc}")
    try:
        with urlopen("https://www.atlantafed.org/data/research-data", timeout=15) as response:
            records = json.load(response)["ResearchData"]
            atlanta = atlanta_periods(records, cutoff)
        issues += gdpnow_issues(records, spending, cutoff)
        issues += check_period(series, ["exp_bie"], atlanta["BIE"])
        issues += check_period(series, ["sticky_cpi", "flexible_cpi", "core_sticky_cpi",
                                        "core_flexible_cpi"], atlanta["CPI"])
    except PROVIDER_ERRORS as exc:
        issues.append(f"Atlanta Fed release check unavailable: {exc}")
    for repo, keys in GROUPS.items():
        if check_period(series, keys, month):
            try:
                issues += check_period(series, keys, min(published(repo), month))
            except PROVIDER_ERRORS as exc:
                issues.append(f"{repo} release unavailable: {exc}")
    stocks = json.loads(gzip.decompress((ROOT / "stock-closes.json.gz").read_bytes()))
    for code, *_, points in stocks:
        last = date.fromisoformat(points[-1][0])
        if stock_overdue(code, last, today):
            issues.append(f"{code}: latest close dated {last}")
    coverage = json.loads((ROOT / "assets/coverage/manifest.json").read_bytes())
    openings = next(s["through"] for s in panels["labor-"]["series"] if s["id"] == "jtsjol")
    issues += coverage_issues(ROOT, coverage, openings, today, archives)
    issues += supplemental_issues(ROOT, today)
    print(f"Checked {total} source histories, {len(coverage['series'])} chart histories, "
          f"{len(stocks)} stock indexes and supplemental feeds")
    if issues:
        for problem in issues[:25]:
            print(f"::error::{problem}")
        raise SystemExit(f"{len(issues)} data freshness issues. Check the affected providers.")


if __name__ == "__main__":
    main(datetime.now(timezone.utc))
