"""Build the release-day views from the same public snapshots as the heatmaps."""
import hashlib
import calendar
import json
import math
import re
import sys
from datetime import datetime
from pathlib import Path
from statistics import fmean
from zoneinfo import ZoneInfo

from forecast_archive import sealed
from consensus_history import read as read_surveys
from release_comparison import attach
from gdp_release import EASTERN, PACKETS, folder, validate

ROOT = Path(__file__).resolve().parents[1]
PCE = """headline core pce_contrib_core_core_goods pce_contrib_core_housing
pce_contrib_core_supercore demand_core_pce supply_core_pce ambiguous_core_pce
food energy core_goods housing pce_nonhousing_services trimmed median_pce market market_core
pce_contrib_cyclical pce_contrib_acyclical ismi ismi_core_pce
bands_pce_weighted_0 bands_pce_weighted_1 bands_pce_weighted_2
bands_pce_weighted_3 bands_pce_weighted_4 bands_pce_weighted_5"""
SPENDING = "real_pce real_disposable_income real_goods real_services personal_saving_rate"
CPI = """cpi core_cpi cpi_contrib_headline_core_goods cpi_contrib_headline_housing
cpi_contrib_headline_supercore cpi_contrib_headline_food_energy cpi_contrib_core_core_goods
cpi_contrib_core_housing cpi_contrib_core_supercore cpi_food cpi_energy
cpi_core_goods cpi_shelter cpi_supercore
bands_cpi_weighted_0 bands_cpi_weighted_1 bands_cpi_weighted_2
bands_cpi_weighted_3 bands_cpi_weighted_4 bands_cpi_weighted_5"""
JOBS = """payems_change unrate ces0500000003 awhaetp uspriv_change usgovt_change
usehs_change uslah_change uscons_change manemp_change uspbs_change temphelps_change
civpart emratio lns11300060 lns12300060 ce16ov_change lns12500000_change
lns12600000_change ahetpi uempmed u5rate u6rate uemp27ov"""


def load(path):
    return json.loads(path.read_bytes())


def extract(data, fields, period):
    dates = data["dates"]
    rows = {row["id"]: row for row in data["series"]}
    # Use the complete supercore basket already staged for Chart Genie. A
    # contribution to headline CPI alone is not the category's price change.
    if "cpi_supercore" in fields.split():
        parts = [row["rates"]["monthly"] for row in rows.values()
                 if row.get("contribution_scope") == "cpiSupercore"]
        if len(parts) != 3:
            raise ValueError("Expected the three staged CPI supercore components")
        rows["cpi_supercore"] = {"rates": {"monthly": [
            round(sum(month), 6) if None not in month else None
            for month in zip(*parts, strict=True)
        ]}}
    stop = dates.index("2019-12") + 1
    periods = {}
    for start_year in (2015, 1990):
        months = (2020 - start_year) * 12
        if stop >= months and dates[stop - months] == f"{start_year}-01":
            periods[str(start_year)] = slice(stop - months, stop)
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
        values = result[key] = {"avg": {year: {} for year in periods}}
        for rate in ("monthly", "year", "three", "six", "reported", "share", "ma"):
            if rate not in rates:
                continue
            seq = rates[rate]
            for year, window in periods.items():
                baseline = seq[window]
                if len(baseline) == window.stop - window.start and None not in baseline:
                    values["avg"][year][rate] = fmean(baseline)
            values[rate] = [seq[i] if 0 <= i < len(seq) else None for i in range(end-60, end)]
    return result


def jobs_flows(labor, period):
    """Match Chart Genie's monthly net flows, including the change in the denominator."""
    dates = labor["dates"]
    if period not in dates:
        return None
    i = dates.index(period)
    year, month = map(int, period.split("-"))
    prior = f"{year - 1}-12" if month == 1 else f"{year}-{month - 1:02}"
    if not i or dates[i - 1] != prior:
        return None
    levels = {row["id"]: row["levels"] for row in labor["series"] if "levels" in row}

    def value(key, index):
        seq = levels.get(key)
        return seq[index] if seq and index < len(seq) else None

    # BLS labor flows have a separate publication schedule. Never fill in
    # another month's flows, or treat an unpublished movement as zero.
    u0, l0 = (value(key, i - 1) for key in ("unemploy", "clf16ov"))
    u1, l1 = (value(key, i) for key in ("unemploy", "clf16ov"))
    ue, eu = value("lns17100000", i), value("lns17400000", i)
    nu, un = value("lns17600000", i), value("lns17900000", i)
    en, ne = value("lns17800000", i), value("lns17200000", i)
    if not all(x is not None and math.isfinite(x) and x >= 0
               for x in (u0, l0, u1, l1, ue, eu, nu, un, en, ne)):
        return None
    if not l0 or not l1 or u0 > l0 or u1 > l1:
        return None
    start, end = u0 / l0, u1 / l1
    # Δu = (ΔU - u0 ΔL) / L1. Counts are in thousands, effects in pp.
    change = 100 * (end - start)
    net = [dict(count=count, effect=100 * count * coefficient / l1)
           for count, coefficient in ((ue - eu, -1), (nu - un, 1 - start), (en - ne, start))]
    return dict(start=100 * start, end=100 * end, change=change, net=net,
                adjustment=change - sum(row["effect"] for row in net))


def gdp_packets():
    """Publish all available estimates for the latest quarter. Keep the dated sources in Git."""
    files = sorted(PACKETS.glob("*.json"))
    latest = files[-1].stem.split("-")[0] if files else None
    reports = []
    for path in files:
        if path.stem.split("-")[0] != latest:
            continue
        packet = load(path)
        validate(packet)
        period, stage = packet["period"], packet["stage"]
        if path.stem != f"{period}-{stage}":
            raise ValueError(f"GDP packet name mismatch: {path}")
        if stage > 1 and (not reports or reports[-1]["period"] != period
                          or reports[-1]["stage"] != stage - 1
                          or reports[-1]["released"] >= packet["released"]):
            raise ValueError(f"Missing preceding GDP estimate for {path}")
        rows = packet.pop("values")
        series = {}
        for code, values in rows.items():
            # Keep the price indexes in the dated source, outside the GDP release view.
            if code in ("DPCERV", "DPCCRV", "A712RV"):
                continue
            # All source arrays start at 1990 Q1. Use this estimate's own history.
            averages = {str(year): {"q": fmean(values[4*(year-1990):120])}
                        for year in (1990, 2015)}
            series[code] = {"q": values[-20:], "avg": averages}
        source = folder(period, stage, datetime.fromisoformat(packet["released"]))
        packet.update(series=series, slug="gdp-" + path.stem.lower(), archive=source)
        reports.append(packet)
    if not reports:
        raise ValueError("No GDP releases")
    return reports


def render_pdfs(site, reports):
    """Build a native PDF for each release, range and benchmark selected on the page."""
    from playwright.sync_api import sync_playwright

    directory = site / "release-pdfs"
    directory.mkdir(exist_ok=True)
    rendered = set()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")
        context = browser.new_context(viewport={"width": 1280, "height": 900})
        context.add_init_script("try {localStorage.setItem('skipgc','t')} catch {}")
        context.route(re.compile(r"^https?://(?:[^/]+\.)?(?:gc\.zgo\.at|goatcounter\.com)(?:[:/]|$)", re.I),
                      lambda route: route.abort())
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda exc: errors.append(str(exc)))
        page.set_default_timeout(15_000)
        page.emulate_media(media="print")
        views = {key: key for key in reports if key != "gdp"}
        views.update({packet["slug"]: "gdp" for packet in reports["gdp"]})
        for slug, report in views.items():
            page.goto((site / "release-day.html").resolve().as_uri() + "#" + slug)
            page.locator(f'#charts[data-report="{report}"] article').first.wait_for()
            if report == "gdp":
                page.wait_for_function("slug => document.querySelector('#estimate').dataset.slug === slug", arg=slug)
            page.evaluate("document.fonts.ready")
            for button in page.locator(".ranges button").all():
                button.evaluate("el => el.click()")
                for average in ("2015", "1990", ""):
                    page.locator("#average").select_option(average, force=True)
                    if errors:
                        raise ValueError(f"Release page failed: {errors[0]}")
                    # Use the actual link to keep the page and exports in sync.
                    link = page.locator("#download").get_attribute("href")
                    path = site / link.split("?")[0]
                    if path.parent != directory or path.suffix != ".pdf" or path in rendered:
                        raise ValueError("Unexpected release PDF link: " + link)
                    # Catch page breaks or a crowded footer before publishing any variant.
                    fits = page.evaluate("""async () => {
                        await document.fonts.ready;
                        const sheets = [...document.querySelectorAll('#charts .sheet')];
                        return sheets.length === 2 && sheets.every(sheet => {
                            const row = sheet.querySelector('.duo:last-child');
                            const footer = sheet.querySelector('.foot');
                            return row && row.getBoundingClientRect().bottom + 4 <= footer.getBoundingClientRect().top
                                && sheet.querySelector('.mast img').naturalWidth > 0;
                        });
                    }""")
                    if not fits:
                        raise ValueError(f"Check the release PDF page layout: {path.name}")
                    page.pdf(path=path, format="A4", print_background=True, prefer_css_page_size=True)
                    rendered.add(path)
        browser.close()
    if len(rendered) != len(views) * 9:
        raise ValueError("Incomplete release PDF set")


def build(site, archive=None, observations=()):
    inflation = load(site / "data.json")
    labor = load(site / "labor-data.json")
    jobs = next(s["through"] for s in labor["series"] if s["id"] == "payems")
    pce, cpi = inflation["bea_through"], inflation["cpi_through"]
    reports = {
        "pce": dict(period=pce, series=extract(inflation, PCE, pce) |
                    extract(load(site / "spending-data.json"), SPENDING, pce)),
        "cpi": dict(period=cpi, series=extract(inflation, CPI, cpi)),
        "jobs": dict(period=jobs, series=extract(labor, JOBS, jobs), flows=jobs_flows(labor, jobs)),
        "gdp": gdp_packets(),
    }
    # Use the first release for this reference month, never a refresh timestamp.
    prices = load(ROOT / "automation/pce-first-releases.json")
    jobs_calendar = load(ROOT / "automation/unemployment-calendar-history.json")["records"]
    timestamps = {"jobs": next((r["release_at"] for r in jobs_calendar
                                if r["target_period"] == jobs), "")}
    latest = reports["gdp"][-1]
    timestamps["gdp"] = latest.get("released_at") or datetime.fromisoformat(
        latest["released"] + "T08:30:00").replace(tzinfo=EASTERN).isoformat()
    for tab, key, period in (("pce", "headline", pce), ("cpi", "cpi", cpi)):
        stamp = prices[key]["observations"].get(period, [None])[0]
        if stamp:
            release = datetime.fromisoformat(stamp + "T08:30:00")
            timestamps[tab] = release.replace(tzinfo=ZoneInfo("America/New_York")).isoformat()
    # Attach the publication date of this observation, never the site's build time.
    for tab in ("cpi", "jobs", "pce"):
        if not timestamps.get(tab):
            continue
        published = datetime.fromisoformat(timestamps[tab].replace("Z", "+00:00")).astimezone(EASTERN)
        packet = reports[tab]
        packet["released"] = published.date().isoformat()
        if tab == "pce":
            year, month = packet["period"].split("-")
            slug = f"personal-income-and-outlays-{calendar.month_name[int(month)].lower()}-{year}"
            packet["source"] = f"https://www.bea.gov/news/{published.year}/{slug}"
        else:
            series = "cpi" if tab == "cpi" else "empsit"
            packet["source"] = f"https://www.bls.gov/news.release/archives/{series}_{published:%m%d%Y}.htm"
    attach(reports, timestamps, prices, EASTERN, archive, observations)
    template = (ROOT / "tools/release-day.html").read_text(encoding="utf-8-sig")
    payload = json.dumps(reports, allow_nan=False, separators=(",", ":")).replace("<", r"\u003c")
    assert template.count("RELEASE_DATA") == 1 and template.count("PDF_VERSION") == 1
    css = (ROOT / "tools/release-print.css").read_text(encoding="utf8")
    html = template.replace("/* RELEASE_PRINT */", css).replace(
        "// GDP_CHARTS", (ROOT / "tools/release-gdp.js").read_text(encoding="utf8")
    ).replace(
        "// RELEASE_SHARE", (ROOT / "tools/release-share.js").read_text(encoding="utf8")
    ).replace("RELEASE_DATA", payload)
    if archive is not None:
        archive = sealed(archive, (site / "assets/dial-details.json").read_bytes())
        encoded = json.dumps(archive, allow_nan=False, separators=(",", ":")).replace("<", r"\u003c")
        html = html.replace("</body>", '<script id="forecast-archive" type="application/json">' + encoded + '</script></body>')
        assert html.count('id="forecast-archive"') == 1
    version = hashlib.sha256(html.encode("utf8")).hexdigest()[:16]
    (site / "release-day.html").write_text(html.replace("PDF_VERSION", version), encoding="utf8")
    render_pdfs(site, reports)
    (site / "release-periods.json").write_text(json.dumps({
        "jobs": jobs, "cpi": cpi, "pce": pce, "gdp": latest["released"],
        "jobsFlows": jobs if reports["jobs"]["flows"] else None,
    }), encoding="utf8")
    for file, tabs in (("index.html", ["pce", "cpi"]), ("labor.html", ["jobs"]), ("spending.html", ["gdp"])):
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
    build(Path(sys.argv[1]), load(Path(sys.argv[2])) if len(sys.argv) > 2 else None,
          read_surveys(sys.argv[3])["observations"] if len(sys.argv) > 3 else ())
