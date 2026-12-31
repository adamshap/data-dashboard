"""Catch alignment regressions in the packaged site and the matching public release."""
import argparse
import json
import mimetypes
import re
from pathlib import Path
from urllib.parse import unquote, urlsplit

from playwright.sync_api import TimeoutError as PlaywrightTimeout, sync_playwright
from check_chart_genie_requests import wait_for_release

SITE = "https://econheatmap.org/"
PAGES = ("", "spending.html", "labor.html", "chart-genie.html", "ismi/", "supply-demand/",
         "analytics-preferences.html", "ismi/analytics-preferences.html")
# Both sides of the navigation, compact laptop and phone layout breakpoints.
VIEWS = {
    "desktop": [1920, 1801, 1707, 1366, 1100, 1099, 1050, 1049, 1024, 981, 980, 851, 850, 768, 641],
    "mobile": [390, 320, 360, 375, 430, 640, 768, 820, 1024],
}
MEASURE = Path(__file__).with_name("site_alignment.js").read_text(encoding="utf-8")


def serve_release(context, root):
    def serve(route):
        path = (root / unquote(urlsplit(route.request.url).path).lstrip("/")).resolve()
        if path.is_dir():
            path /= "index.html"
        if not path.is_relative_to(root) or not path.is_file():
            route.fulfill(status=404)
            return
        route.fulfill(path=path, content_type=mimetypes.guess_type(path)[0])
    context.route(SITE + "**", serve)


def open_ready_page(page, slug, release, output, view):
    """Retry a cold public page load once. Never retry a measurement or assertion."""
    attempts = 2 if release else 1
    for attempt in range(attempts):
        suffix = f"?release={release}&attempt={attempt}" if release else ""
        try:
            response = page.goto(SITE + slug + suffix, wait_until="domcontentloaded")
            if not response.ok:
                raise ConnectionError(f"{slug or '/'}: HTTP {response.status}")
            if slug.endswith("analytics-preferences.html"):
                page.locator("#exclude").wait_for()
            elif slug in PAGES[:3]:
                page.locator("#heatmap-body .heatmap-row:not([inert])").first.wait_for()
                # Heat maps and forecasts load independently. Never use an
                # incomplete panel as the reference for all other dashboards.
                page.locator('[data-reading-ready] .barometer-reading:visible:text-matches("[0-9]")').nth(2).wait_for(timeout=25_000)
                page.locator(".barometer-dial:visible").nth(2).wait_for(timeout=5_000)
            elif slug in ("ismi/", "supply-demand/"):
                page.wait_for_function("typeof Chart!=='undefined' && Chart.getChart(document.querySelector('.chart-wrapper canvas'))")
            else:
                page.locator("#chart-command").wait_for()
                page.wait_for_function("typeof chart!=='undefined' && chart?.data.datasets.length")
            return
        except (PlaywrightTimeout, ConnectionError) as exc:
            print(f"{view} {slug or '/'} load {attempt + 1}/{attempts}: {exc}", flush=True)
            label = slug.replace("/", "-") or "inflation"
            page.screenshot(path=output / f"{view}-{label}-load-{attempt+1}.png")
            if attempt + 1 == attempts:
                raise


def audit(browser, args, view, results):
    mobile = view == "mobile"
    context = browser.new_context(is_mobile=mobile, has_touch=mobile, reduced_motion="reduce")
    context.add_init_script("localStorage.setItem('skipgc','t')")
    context.route(re.compile(r"^https?://(?:[^/]+\.)?(?:gc\.zgo\.at|goatcounter\.com)\.?(?:[:/]|$)", re.I), lambda route: route.abort())
    if args.site:
        serve_release(context, args.site.resolve())
    page = context.new_page()
    reference = {}
    captured = set()

    def check(state):
        sample = page.evaluate(MEASURE)
        errors = sample["errors"]
        anchors = sample["anchors"]
        if not utility and not anchors:
            errors.append("missing dashboard header")
        for key, actual in anchors.items():
            # The extra controls and explanatory text in expanded views can add rows.
            if state not in ("default", "restored") and key != "navigation":
                continue
            expected = reference.setdefault((width, key), actual)
            if len(actual) != len(expected) or any(abs(a-b) >= 1 for a,b in zip(actual,expected)):
                errors.append(f"{key} moved from {expected} to {actual}")
        name = f"{view}-{width}-{slug.rstrip('/') or 'inflation'}-{state}".replace("/", "-")
        results[name] = sample
        if errors:
            print(name, *errors, sep=" | ", flush=True)
            if (slug, state) not in captured:
                page.screenshot(path=args.output / (name + ".png"), full_page=True)
                captured.add((slug, state))

    widths = VIEWS[view]
    for slug in PAGES:
        utility = slug.endswith("analytics-preferences.html")
        overview = slug in PAGES[:3]
        companion = slug in ("ismi/", "supply-demand/")
        for width in (widths[:2] if utility else widths):
            page.set_viewport_size({"width": width, "height": 1055 if width == 1707 else 844})
            if width == widths[0]:
                open_ready_page(page, slug, args.release, args.output, view)
            check("default")
            if utility or width not in (320, 390, 768, 1024, 1366):
                continue
            about = page.locator("#about-toggle")
            if not mobile and width >= 851:
                # The secondary links and About follow the four tabs directly.
                page.locator(".dashboard-tabs a").last.focus()
                for target in ('.dashboard-related a[href*="/ismi/"]',
                               '.dashboard-related a[href*="/supply-demand/"]', '#about-toggle'):
                    page.keyboard.press("Tab")
                    assert page.locator(target).evaluate("el => el === document.activeElement"), (slug, target)
                page.keyboard.press("Enter")
            else:
                about.click()
            page.locator("#econ-about").wait_for()
            check("about")
            page.keyboard.press("Escape")
            page.locator("#econ-about").wait_for(state="hidden")
            assert about.evaluate("el => el === document.activeElement")
            if overview:
                page.locator("#heat-filters summary").click()
                page.wait_for_function("""() => {
                    const box = document.querySelector('#heat-filters .control-panel').getBoundingClientRect();
                    return box.height > 0 && box.top >= 0 && box.bottom <= innerHeight + 1;
                }""")
                page.select_option("#heatmap-sort", "importance")
                page.select_option("#heatmap-rate", "monthly")
                page.select_option("#heatmap-importance", "2")
                if slug == "labor.html":
                    page.select_option("#labor-heatmap-family", "Unemployment")
                check("importance-monthly")
                if slug == "labor.html":
                    page.select_option("#labor-heatmap-family", "Overview")
                page.select_option("#heatmap-rate", "year")
                page.select_option("#heatmap-sort", "category")
                page.locator("#heat-filters .filter-done").click()
            elif companion and page.locator("#mobileToggle").is_visible():
                page.evaluate("document.querySelector('#mobileToggle').click()")
                check("options")
                page.evaluate("document.querySelector('#mobileToggle').click()")
            elif not companion:
                page.evaluate("document.querySelector('.command-guide').open=true")
                page.locator(".command-guide-panel").wait_for()
                check("help")
                page.evaluate("document.querySelector('.command-guide').open=false")
            check("restored")
        print(view, slug or "inflation", "checked", flush=True)
    context.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    target = parser.add_mutually_exclusive_group(required=True)
    target.add_argument("--site", type=Path)
    target.add_argument("--release")
    parser.add_argument("--viewport", choices=VIEWS)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--channel", default="chrome")
    args = parser.parse_args()
    if args.release:
        wait_for_release(args.release)
    args.output.mkdir(parents=True, exist_ok=True)
    results = {}
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(channel=args.channel, ignore_default_args=["--hide-scrollbars"])
            for view in ([args.viewport] if args.viewport else VIEWS):
                audit(browser, args, view, results)
            browser.close()
    finally:
        (args.output / "alignment.json").write_text(json.dumps(results, indent=2), encoding="utf-8")
    failures = sum(bool(row["errors"]) for row in results.values())
    print(f"Site alignment: {len(results)} views checked, {failures} failed.")
    return failures > 0


if __name__ == "__main__":
    raise SystemExit(main())
