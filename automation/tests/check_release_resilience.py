"""Verify startup and chart recovery during a partial Pages rollout."""
import argparse
import json
from pathlib import Path

from playwright.sync_api import Error, sync_playwright

from check_chart_genie_requests import SITE, SNAPSHOT, check_result, open_chart, route_site


def interrupt(page, url, count, status=404):
    attempts = []

    def respond(route):
        attempts.append(route.request.url)
        if len(attempts) <= count:
            route.fulfill(status=status, body="Waiting for release")
        else:
            route.fallback()

    page.route(SITE + url + "*", respond)
    return attempts


def check(browser, root, mode, url, failures):
    context = browser.new_context()
    try:
        context.route("https://*.workers.dev/**", lambda route: route.abort())
        context.add_init_script("localStorage.setItem('skipgc','t')")
        route_site(context, root)
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        attempts = interrupt(page, url, failures, 503 if mode == "dial" else 404)
        if mode == "dial":
            page.goto(SITE + "index.html")
            page.locator('[data-reading-ready] .barometer-reading:visible:text-matches("[0-9]")').nth(2).wait_for(timeout=25_000)
        elif mode == "outage":
            try:
                open_chart(page, SITE + "chart-genie.html")
            except Error as error:
                assert "Incomplete chart startup: primary chart" in str(error), str(error)
            else:
                raise AssertionError("Startup passed without the primary catalog")
            result = page.evaluate("() => runChartCommand('show unemployment')")
            assert "temporarily unavailable" in result["error"], result
            assert 1 <= len(attempts) <= failures
        else:
            open_chart(page, SITE + "chart-genie.html")
            result = page.evaluate(SNAPSHOT, "plot LFP \u00b7 Mothers with children under 18 vs Treasury forward \u00b7 5y5y since 2015?")
            issue = check_result(result, {"series": ["family_lfpr_mothers", "exp_market_5_5"]})
            assert not result["error"] and not issue, (mode, issue, result["error"])
        assert mode == "outage" or len(attempts) > failures, (mode, attempts)
        assert not errors, errors
        print(f"{mode} passed after {len(attempts)} download attempts", flush=True)
    finally:
        context.close()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--site", type=Path, required=True)
    parser.add_argument("--channel", default="chrome")
    args = parser.parse_args()
    root = args.site.resolve()
    primary = json.loads((root / "manifest.json").read_bytes())["browser_data"]
    labor = json.loads((root / "labor-manifest.json").read_bytes())["browser_data"]
    series = json.loads((root / primary).read_bytes())["series"]
    history = next(item["history_url"] for item in series if item["id"] == "exp_market_5_5")
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel=args.channel)
        try:
            check(browser, root, "primary", primary, 4)
            check(browser, root, "secondary", labor, 4)
            check(browser, root, "history", history, 2)
            check(browser, root, "dial", "barometer-quarter.json", 2)
            check(browser, root, "outage", primary, 100)
        finally:
            browser.close()


if __name__ == "__main__":
    main()
