"""Build the release-day views from the same public snapshots as the heatmaps."""
import hashlib
import json
import re
import sys
from datetime import datetime
from pathlib import Path
from statistics import fmean
from zoneinfo import ZoneInfo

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
        page.set_default_timeout(15_000)
        page.emulate_media(media="print")
        for report in reports:
            page.goto((site / "release-day.html").resolve().as_uri() + "#" + report)
            page.locator(f'#charts[data-report="{report}"] article').first.wait_for()
            page.evaluate("document.fonts.ready")
            for button in page.locator(".ranges button").all():
                button.evaluate("el => el.click()")
                for average in ("2015", "1990", ""):
                    page.locator("#average").select_option(average, force=True)
                    # Use the actual link to keep the page and exports in sync.
                    link = page.locator("#download").get_attribute("href")
                    path = site / link.split("?")[0]
                    if path.parent != directory or path.suffix != ".pdf" or path in rendered:
                        raise ValueError("Unexpected release PDF link: " + link)
                    page.pdf(
                        path=path, format="A4", print_background=True, display_header_footer=True,
                        header_template="<span></span>",
                        footer_template=(
                            '<div style="width:100%;padding:0 8mm;color:#587083;font:10px sans-serif;'
                            'display:flex;justify-content:space-between">'
                            '<span class="title"></span>'
                            '<span><span class="pageNumber"></span> / <span class="totalPages"></span></span>'
                            '</div>'
                        ),
                    )
                    rendered.add(path)
        browser.close()
    if len(rendered) != len(reports) * 9:
        raise ValueError("Incomplete release PDF set")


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
    assert template.count("RELEASE_DATA") == 1 and template.count("PDF_VERSION") == 1
    html = template.replace("RELEASE_DATA", payload)
    version = hashlib.sha256(html.encode("utf8")).hexdigest()[:16]
    (site / "release-day.html").write_text(html.replace("PDF_VERSION", version), encoding="utf8")
    render_pdfs(site, reports)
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
