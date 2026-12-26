"""Verify startup and chart recovery during a partial Pages rollout."""
import argparse
import re
import json
from pathlib import Path

from playwright.sync_api import Error, sync_playwright

from check_chart_genie_requests import SITE, SNAPSHOT, check_result, open_chart, route_site


def dashboard_context(browser):
    context = browser.new_context()
    context.add_init_script("localStorage.setItem('skipgc','t')")
    context.route(re.compile(r"^https?://(?:[^/]+\.)?(?:gc\.zgo\.at|goatcounter\.com)(?:[:/]|$)"),
                  lambda route: route.abort())
    return context


def interrupt(page, url, count, status=404):
    attempts = []

    def respond(route):
        attempts.append(route.request.url)
        if len(attempts) <= count:
            route.fulfill(status=status, body=b"[]" if status == 200 else b"Waiting for release")
        else:
            route.fallback()

    page.route(SITE + url + "*", respond)
    return attempts


def check(browser, root, mode, url, failures):
    context = dashboard_context(browser)
    try:
        context.route("https://*.workers.dev/**", lambda route: route.abort())
        route_site(context, root)
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        attempts = interrupt(page, url, failures, 503 if mode == "dial" else 404)
        if mode in ("primary", "secondary", "outage"):
            # Exercise the ordinary retry and total-outage paths even when
            # an independent copy of the starting catalog is available.
            interrupt(page, "assets/" + ("labor-" if mode == "secondary" else "") + "catalog.json", 100)
        if mode == "dial":
            page.goto(SITE + "index.html")
            page.locator('[data-reading-ready] .barometer-reading:visible:text-matches("[0-9]")').nth(2).wait_for(timeout=25_000)
        elif mode == "details":
            page.goto(SITE + "index.html")
            card = page.locator("section.inflation-barometer").first
            page.locator('[data-reading-ready] .barometer-reading:visible:text-matches("[0-9]")').nth(2).wait_for(timeout=25_000)
            card.locator(".barometer-history > summary").click()
            page.wait_for_function("""() => {
                const text = document.querySelector('.dial-updates')?.textContent;
                return text && !text.includes('Loading') && !text.includes('unavailable');
            }""", timeout=20_000)
            card.locator(".dial-movement > summary").click()
            card.locator(".dial-detail .dial-comparison").wait_for(timeout=20_000)
            assert len(attempts)==failures+1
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


def check_scatter_recovery(browser, root, case):
    context = dashboard_context(browser)
    try:
        context.route("https://*.workers.dev/**", lambda route: route.abort())
        route_site(context, root)
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        attempts = [interrupt(page, "assets/" + script + ".js", 1) for script in case["retryScripts"]]
        open_chart(page, SITE + "chart-genie.html")
        for request in case["setup"]:
            assert not page.evaluate(SNAPSHOT, request)["error"]
        result = page.evaluate(SNAPSHOT, case["request"])
        assert not errors, errors
        assert not result["error"] and not check_result(result, case["result"]), result["error"]
        assert all(len(urls) == 2 and urls[0] != urls[1] for urls in attempts), attempts
        print("Scatter controls recovered from unavailable scripts", flush=True)
    finally:
        context.close()


def check_dial_rollout(browser, root):
    """A stale edge must not overwrite first paint with an older forecast."""
    context = dashboard_context(browser)
    try:
        route_site(context, root)
        page = context.new_page()
        attempts = []
        filename = "employment-barometer.json"
        current = json.loads((root / filename).read_bytes())

        def serve(route):
            attempts.append(route.request.url)
            if len(attempts) == 1:
                route.fulfill(json={**current, "version": "previous"})
            elif len(attempts) == 2:
                route.fulfill(status=404)
            else:
                route.fallback()

        page.route(SITE + filename + "*", serve)
        page.goto(SITE + "labor.html", wait_until="domcontentloaded")
        page.locator('#employment-barometer [data-reading-ready]').wait_for(timeout=15_000)
        assert len(attempts) >= 3 and all("?v=" + current["version"] in s for s in attempts), attempts
        assert all("&revision=" + current["revision"] in s for s in attempts), attempts
        assert all("&retry=" in s for s in attempts[1:3]), attempts
        print("Labor dial recovered from stale and missing versions", flush=True)
    finally:
        context.close()


def check_pending_measure(browser, root):
    """A slow CPI bundle must not expose PCE readings or an open PCE history."""
    context = dashboard_context(browser)
    try:
        route_site(context, root)
        page = context.new_page()
        page.goto(SITE + "index.html", wait_until="domcontentloaded")
        readings = page.locator("[data-reading-ready] .barometer-reading:visible")
        readings.nth(2).wait_for()
        monthly = page.locator("#pce-nowcast-barometer")
        monthly.locator(".barometer-history > summary").click()
        monthly.locator(".dial-views button").last.click()
        chart = monthly.locator(".barometer-history-chart")
        chart.press("End")
        tooltip = monthly.locator(".barometer-history-tooltip")
        assert "Headline PCE" in tooltip.inner_text()
        held = []
        page.route(SITE + "barometer-measures.json*", lambda route: held.append(route))
        with page.expect_request(SITE + "barometer-measures.json*"):
            page.select_option("#inflation-measure", "cpi")
        assert page.locator('.barometer-grid[aria-busy="true"][inert]').count() == 1
        assert not page.locator(".barometer-reading:visible, .barometer-history:visible, .barometer-needle:visible").count()
        assert not tooltip.is_visible() and not chart.is_visible()
        for route in held:
            route.fallback()
        readings.nth(2).wait_for()
        chart.press("End")
        assert "Headline CPI" in tooltip.inner_text()
        print("Pending CPI switch hid old readings and restored the selected history", flush=True)
    finally:
        context.close()


def check_snapshot_copy(browser, root):
    """A second path may recover the same bytes, never a different release."""
    context = dashboard_context(browser)
    try:
        route_site(context, root)
        page = context.new_page()
        seen = []
        catalogs = {}
        for prefix in ("", "labor-", "spending-"):
            name = json.loads((root / (prefix + "manifest.json")).read_bytes())["browser_data"]
            copy = "assets/" + prefix + "catalog.json"
            assert (root / copy).read_bytes() == (root / name).read_bytes()
            catalogs[copy] = interrupt(page, name, 100)
        page.on("request", lambda request: seen.append(request.url.split("?")[0]))
        open_chart(page, SITE + "chart-genie.html")
        for name, requests in catalogs.items():
            assert len(requests) >= 3 and SITE + name in seen, name
        # Even an otherwise valid catalog with the right version must be rejected
        # if an edge serves a different payload under that alias.
        changed = json.loads((root / "assets/catalog.json").read_bytes())
        changed["series"][0]["name"] += " changed"
        page.route(SITE + "assets/catalog.json*", lambda route: route.fulfill(json=changed))
        result = page.evaluate("""async () => {
            const manifest = await (await fetch("manifest.json")).json();
            try { await DashboardData.load(manifest, "", []); return "accepted"; }
            catch (error) { return error.message; }
        }""")
        assert "differs from the requested release" in result, result
        print("Recovered three missing catalogs and rejected a changed copy", flush=True)
    finally:
        context.close()


def check_catalog_recovery(browser, root):
    """An edge serves a cached 404 for every ordinary copy of the current spending catalog."""
    catalog = json.loads((root / "spending-manifest.json").read_bytes())["browser_data"]
    payload = (root / catalog).read_bytes()
    attempts = []

    def serve(route):
        requested = route.request.headers.get("range")
        attempts.append(requested)
        if requested != "bytes=0-":
            route.fulfill(status=404, body="Cached error")
            return
        route.fulfill(status=206, body=payload, content_type="application/json",
                      headers={"Content-Range": f"bytes 0-{len(payload)-1}/{len(payload)}"})

    context = dashboard_context(browser)
    try:
        route_site(context, root)
        page = context.new_page()
        page.route(SITE + catalog + "*", serve)
        open_chart(page, SITE + "chart-genie.html")
        result = page.evaluate(SNAPSHOT, "show real GDP")
        issue = check_result(result, {"series": ["real_gdp"]})
        assert not result["error"] and not issue, (issue, result["error"])
        assert attempts == [None, "bytes=0-"], attempts
        print("Recovered the real activity catalog from a cached 404 and plotted GDP", flush=True)
    finally:
        context.close()


def check_auxiliary(browser, root, resource, request, expected, status, failures, attempts_expected):
    """One user command. Only the failed GET can retry. Permanent errors must stay visible."""
    context = dashboard_context(browser)
    try:
        context.route("https://*.workers.dev/**", lambda route: route.abort())
        route_site(context, root)
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        attempts = interrupt(page, resource, failures, status)
        # The latest Treasury curves load from the small file first. Exercise
        # the archive only after the small file has exhausted its retries.
        if resource == "treasury-curves.json":
            recent = interrupt(page, "assets/implied-path-recent.json", 5, 503)
        elif resource == "assets/implied-path-recent.json":
            archive = interrupt(page, "treasury-curves.json", 0)
        open_chart(page, SITE + "chart-genie.html")
        previous = page.evaluate("() => [...selected]")
        result = page.evaluate(SNAPSHOT, request)
        assert len(attempts) == attempts_expected, (resource, status, attempts)
        if resource == "treasury-curves.json":
            assert len(recent) == 3, recent
        elif resource == "assets/implied-path-recent.json":
            assert not archive, "Recovered recent curves should not download the archive"
        if resource.startswith("projection-data/") and len(attempts) > 1:
            assert all("retry=" in url for url in attempts[1:]), attempts
            if resource.endswith(".gz"):
                assert "?v=" in attempts[0] and all(url.startswith(attempts[0]+"&") for url in attempts[1:])
        if attempts_expected > failures:
            assert not result["error"] and not check_result(result, expected), (resource, result)
        else:
            assert "load" in result["error"].lower() and not result.get(next(iter(expected))), result
            assert result["selected"] == previous, "A failed download replaced the chart"
        assert not errors, errors
        print(f"{resource} HTTP {status}: {len(attempts)} attempts, checks passed", flush=True)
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
            check_catalog_recovery(browser, root)
            check_snapshot_copy(browser, root)
            check(browser, root, "history", history, 2)
            check(browser, root, "dial", "barometer-quarter.json", 2)
            check_dial_rollout(browser, root)
            check_pending_measure(browser, root)
            check(browser, root, "details", "assets/dial-details.json", 2)
            check(browser, root, "outage", primary, 100)
            cases = json.loads(Path(__file__).with_name("chart_genie_requests.json").read_bytes())
            check_scatter_recovery(browser, root, next(case for case in cases if case.get("retryScripts")))
            for resource, request, status in (
                ("projection-data/cbo-2026-02.json.gz", "compare CBO and OMB GDP growth projections", 404),
                ("projection-data/omb-2025.json.gz", "show OMB GDP projections from FY2025", 200),
                ("assets/implied-path-recent.json", "show treasury yield curve", 503),
            ):
                expected = next(c["result"] for c in cases if c["request"] == request)
                check_auxiliary(browser, root, resource, request, expected, status, 2, 3)
            for resource, request in (
                ("projection-data/index.json", "what is the CBO debt to GDP forecast?"),
                ("assets/chicago-fed-labor-probabilities.json", "chigaco fed unememployment histogarm fianl Nov '26"),
                ("treasury-curves.json", "show treasury yield curve"),
            ):
                expected = next(c["result"] for c in cases if c["request"] == request)
                check_auxiliary(browser, root, resource, request, expected, 503, 2, 3)
                check_auxiliary(browser, root, resource, request, expected, 503, 5, 3)
                check_auxiliary(browser, root, resource, request, expected, 403, 1, 1)
        finally:
            browser.close()


if __name__ == "__main__":
    main()
