"""Block lost forecast comparisons and exercise the published controls as a visitor."""
import argparse
import hashlib
import json
import math
import re
import time
from datetime import datetime
from pathlib import Path

SITE = "https://econheatmap.org/"
PAGES = {
    "index.html": ("now", "3", "12"),
    "labor.html": ("employment-barometer", "unemployment-barometer", "wage-barometer"),
    "spending.html": ("activity-barometer", "gdp-forecast-barometer", "gdp-year-forecast-barometer"),
}
MEASURES = ("headline", "core", "cpi", "core_cpi")


def groups():
    for page, ids in PAGES.items():
        for measure in (MEASURES if page == "index.html" else (None,)):
            yield page, measure, [f"{measure}/{i}" if measure else i for i in ids]


def require(condition, message):
    if not condition:
        raise ValueError(message)


def visible(row):
    archive = row.get("dataComparison")
    history = (archive.get("points") or [archive["baseline"]]) if archive else []
    return history + row["updates"]


def comparison(row):
    archive = row.get("dataComparison")
    if len(row["updates"]) == 1 and archive:
        return archive["baseline"], archive.get("ending", row["updates"][0]), archive
    a, b = row["updates"][-2:]
    return a, b, row


def has_news(row, previous):
    # A newly tracked series alone is not a release. Allow dated revisions
    # when both the source's release date and reported value have changed.
    prior = previous.get("releases", {})
    consensus = {"payroll_consensus": "payrollConsensus", "unemployment_consensus": "unemploymentConsensus"}
    for key, date in row.get("releases", {}).items():
        if key in consensus and row.get(consensus[key]) == previous.get(consensus[key]):
            continue
        if key not in prior:
            if key in consensus and row.get(consensus[key]) and date:
                return True
            continue
        if date > prior[key]:
            return True
        old = previous.get("releaseDetails", {}).get(key)
        new = row.get("releaseDetails", {}).get(key)
        if old and new and date == prior[key] and new[0] > old[0] and new[1] != old[1]:
            return True
    return False


def check_model_transition(row, previous):
    """A same-target refit needs comparable estimates for prior release dates."""
    before = visible(previous)
    if len(visible(row)) == 1 and len(before) == 1:
        return  # Neither version has a revision to compare.
    archive = row.get("dataComparison")
    if archive:
        require(len(row["updates"]) == 1, "old and new model readings mixed as published updates")
        replay = archive.get("points") or [archive["baseline"]]
        end = archive.get("ending", row["updates"][0])
        require(replay[0] == archive["baseline"] and end[1] == row["updates"][0][1]
                and end[0] <= row["updates"][0][0], "model replay does not meet the first published reading")
        replay = [*replay, end]
    else:
        through = row.get("recalculatedThrough")
        require(through == row["updates"][-1][0],
                "model changed without a labeled release replay through the current reading")
        replay = row["updates"]
    covered = {stamp for stamp, _ in replay}
    require(all(stamp in covered for stamp, _ in before),
            "new model replay omits prior release dates")
    added = covered.difference(stamp for stamp, _ in before)
    if added:
        require(added == {replay[-1][0]} and replay[-1][0] > before[-1][0] and has_news(row, previous),
                "model change introduced a revision without a new data release")


def target_index(key, period):
    quarterly = key in {"wage-barometer", "activity-barometer", "gdp-forecast-barometer",
                        "gdp-year-forecast-barometer"}
    pattern = r"([0-9]{4})Q([1-4])" if quarterly else r"([0-9]{4})-(0[1-9]|1[0-2])"
    match = re.fullmatch(pattern, period)
    require(match, "invalid forecast target")
    return int(match[1]) * (4 if quarterly else 12) + int(match[2])


def validate_row(key, row, previous):
    points = visible(row)
    stamps = [datetime.fromisoformat(t) for t, _ in points]
    require(stamps == sorted(set(stamps)), "unordered or duplicate dates")
    require(all(math.isfinite(v) for _, v in points), "nonfinite history")
    require(row["updates"][-1][1] == round(row["value"], 6), "endpoint disagrees with forecast")
    target = target_index(key, row["period"])
    if previous and previous["period"] != row["period"]:
        require(target > target_index(key, previous["period"]), "forecast target moved backwards")
        # Newly published readings belong to one target only. Archived prior
        # targets are stored separately, never in the current comparison.
        last = datetime.fromisoformat(previous["updates"][-1][0])
        require(stamps[0] > last, "reused history from the previous target")
    if previous and previous["period"] == row["period"]:
        before = visible(previous)
        # The GDPNow handoff starts a separate sequence. A changed code
        # fingerprint alone must never silently clear a visible comparison.
        same = previous["modelVersion"] == row["modelVersion"]
        handoff = (same and key == "activity-barometer" and "gdpnow_atlanta" in row.get("releases", {})
                   and "gdpnow_atlanta" not in previous.get("releases", {}))
        if not handoff:
            if same or len(before) > 1:
                require(len(points) > 1 or points == before, "same-target forecast tracking restarted")
            if not same:
                check_model_transition(row, previous)
            else:
                # New evidence may extend the beginning of the chart.
                require(all(point in points for point in before), "lost or rewrote a visible observation")
                if points[-1] != before[-1]:
                    require(has_news(row, previous), "new forecast observation without a new data release")
                if previous.get("recalculatedThrough"):
                    require(row.get("recalculatedThrough") == previous["recalculatedThrough"],
                            "lost the recalculated-history label")
                if previous.get("dataComparison"):
                    require(row.get("dataComparison") == previous["dataComparison"],
                            "lost or changed the archived release comparison")
    if len(points) == 1:
        require(not row.get("drivers"), "baseline has a spurious explanation")
        return
    a, b, source = comparison(row)
    delta = b[1] - a[1]
    if source is not row and "drivers" not in source:
        require(key == "activity-barometer" and source.get("releases")
                and abs(source["change"] - delta) < 5e-6, "missing or inconsistent GDPNow explanation")
    elif delta:
        drivers = source.get("drivers")
        require(drivers and all(d[0].strip() and math.isfinite(d[1]) for d in drivers),
                "missing driver for a changed forecast")
        require(abs(math.fsum(d[1] for d in drivers) - delta) <= 5e-6, "drivers do not sum to the change")


def validate_intervals(row, previous):
    points = visible(row)
    moves = row.get("movements")
    require(isinstance(moves, list) and len(moves) == len(points)-1, "missing point explanations")
    retained = {}
    if previous and previous["period"] == row["period"] and previous["modelVersion"] == row["modelVersion"]:
        retained = {(tuple(m["before"]), tuple(m["after"])): m["drivers"] for m in previous.get("movements", [])}
    for before, after, move in zip(points, points[1:], moves):
        require(move["before"] == before and move["after"] == after, "wrong interval for selected point")
        delta = after[1] - before[1]
        drivers = move["drivers"]
        require((not delta or drivers) and all(d[0].strip() and math.isfinite(d[1]) for d in drivers),
                "missing interval driver")
        require(abs(math.fsum(d[1] for d in drivers) - delta) <= 5e-6, "interval drivers do not sum to change")
        key = tuple(before), tuple(after)
        if key in retained:
            require(retained[key] == drivers, "changed attribution of a previous release")


def validate(rows, previous, require_intervals=False):
    failures = []
    checks = list(groups())
    # The V/U forecast ships in the data even when the labor page has only
    # three gauges. Require continuity once this forecast is present.
    if "tightness-barometer" in rows or "tightness-barometer" in previous:
        checks.append((None, None, ["tightness-barometer"]))
    for _, measure, keys in checks:
        periods = set()
        for key in keys:
            try:
                period = rows[key]["period"]
                require(isinstance(period, str) and period.strip(), "missing forecast period")
                if measure:
                    require(period not in periods, "duplicate forecast period across horizons")
                    periods.add(period)
                    offset = {"now": 0, "3": 2, "12": 11}[key.split("/")[1]]
                    require(target_index(key, period) == target_index(keys[0], rows[keys[0]]["period"]) + offset,
                            "incorrect forecast horizon for the current month")
                validate_row(key, rows[key], previous.get(key))
                if require_intervals or "movements" in rows[key] or "movements" in previous.get(key, {}):
                    validate_intervals(rows[key], previous.get(key))
            except (KeyError, IndexError, TypeError, ValueError) as exc:
                failures.append(f"{key}: {exc}")
    if failures:
        raise ValueError("\n".join(failures))


def number(text, expected):
    match = re.fullmatch(r"([+−-]?[\d,]+(?:\.(\d+))?)(?:%(?: m/m)?|k| pp| V/U)?", text)
    require(match, f"invalid displayed number {text!r}")
    value = float(match[1].replace("−", "-").replace(",", ""))
    precision = len(match[2] or "")
    require(abs(value - expected) <= .5 * 10**-precision + 1e-9, f"{text} disagrees with {expected}")
    return precision


def displayed_number(text, expected, monthly=False, movement=False):
    if monthly and movement and 0 < abs(expected) < .005 - 1e-12:
        direction = "↑" if expected > 0 else "↓"
        require(text == direction + " <0.01 pp", f"Incorrect small revision: {text}")
        return 2
    precision = number(text, expected)
    if monthly:
        require(precision == 2, f"Monthly values need two decimal places: {text}")
        require(text.endswith(" pp" if movement else ("%", "% m/m")), f"Unexpected monthly unit: {text}")
    return precision


def check_breakdown(stats, row, index=-1, monthly=False, notes=()):
    points = visible(row)
    if index == -1:
        index = len(points)-1
    if index == 0:
        require(len(stats) == 1 and stats[0][0] == "Starting estimate", "spurious change on first dot")
        return
    a, b = points[index-1:index+1]
    source = row["movements"][index-1] if "movements" in row else row
    delta = b[1] - a[1]
    if index == 1 and row.get("dataComparison", {}).get("releases") and "drivers" not in row["dataComparison"]:
        require(stats and stats[0][0].startswith("GDPNow update"), "GDPNow explanation missing")
        number(stats[0][1], delta)
        return
    require(len(stats) >= 4 and stats[3][0] == "Change", "missing change table")
    displayed_number(stats[1][1], a[1], monthly)
    displayed_number(stats[2][1], b[1], monthly)
    if not delta:
        require(stats[3][1] == "No change", "unexpected movement on flat reading")
        return
    digits = displayed_number(stats[3][1], delta, monthly, movement=True)
    # Some effects round to zero. Every effect visible at this precision must
    # be rendered and every displayed amount must correspond to a real driver.
    remaining = list(source["drivers"])
    for label, amount in stats[4:]:
        for i, (name, effect, *_) in enumerate(remaining):
            if label == name or label.startswith(name + " · "):
                displayed_number(amount, effect, monthly, movement=True)
                remaining.pop(i)
                break
        else:
            raise ValueError(f"unexpected driver {label}")
    threshold = 0 if monthly else .5 * 10**-digits
    require(all(abs(d[1]) <= threshold for d in remaining), "missing visible driver")
    if monthly:
        require(stats[4:], "change displayed without any drivers")
        return

    # Compare the visible arithmetic, separately from checking each raw effect.
    # A combined amount must come from the omitted terms, never from the gap.
    def shown(amount):
        return float(amount.split()[0].rstrip("k").replace("−", "-"))

    effects = [shown(amount) for _, amount in stats[4:]]
    for note in notes:
        if " combined " in note:
            amount = note.rsplit(" combined ", 1)[1].removesuffix(".")
            require(remaining and all(d[0] in note for d in remaining if d[1]), "unnamed combined driver")
            number(amount, math.fsum(d[1] for d in remaining))
            effects.append(shown(amount))
    require(effects, "change displayed without any drivers")
    gap = shown(stats[3][1]) - math.fsum(effects)
    if abs(gap) > 1e-10:
        require(digits == 6, "display precision hides part of the change")
        rounding = next((n for n in notes if n.startswith("Rounding difference ")), "")
        require(rounding and abs(math.fsum(d[1] for d in source["drivers"]) - delta) <= 1e-6 + 1e-12,
                "unexplained difference between visible drivers and change")
        require(abs(shown(rounding.removeprefix("Rounding difference ").removesuffix(".")) - gap) < 1e-10,
                "incorrect displayed rounding difference")


def check_monthly_history(card, display, expect):
    page = card.page
    measure = page.locator("#inflation-measure").input_value()
    record = json.loads(page.locator("#inflation-nowcast-measures").text_content())[measure]
    chart = card.locator(".barometer-history-chart")
    tip = card.locator(".barometer-history-tooltip")
    expect(chart).to_be_visible()
    expect(card.locator(".barometer-history .note")).to_contain_text(display + " m/m")
    expect(card.locator(".barometer-instrument")).to_have_attribute("title", display + " m/m")
    for key, point in (("Home", record["history"][0]), ("End", record["history"][-1])):
        chart.press(key)
        expect(tip).to_be_visible()
        expect(tip.locator("span:last-child")).to_contain_text("m/m")
        date = datetime.strptime(point["date"], "%Y-%m").strftime("%b %Y")
        expect(tip.locator(".barometer-tooltip-date")).to_have_text(date)
        displayed_number(tip.locator(".barometer-tooltip-value").inner_text(), point["monthly"], monthly=True)


def exercise(card, row, expect, mobile, monthly=False):
    display = card.locator(".barometer-reading").inner_text()
    displayed_number(display, row["value"], monthly)
    if monthly:
        expect(card.locator(".barometer-dial")).to_have_attribute(
            "aria-label", re.compile(re.escape(display) + " month over month"))
    points = visible(row)
    plot = card.locator(".dial-updates")
    detail = card.locator(".dial-detail")
    recent = card.get_by_role("button", name="Forecast updates", exact=True)
    expect(recent).to_have_attribute("aria-pressed", "true")
    expect(plot).to_be_visible()
    if len(points) == 1:
        expect(plot).to_contain_text("Tracking since")
    else:
        slider = plot.locator("svg[role=slider]")
        expect(slider).to_be_visible()
        expect(slider).to_have_attribute("aria-valuemax", str(len(points)-1))
        for key, index in [("Home", 0), ("End", len(points)-1)]:
            slider.press(key)
            expect(slider).to_have_attribute("aria-valuenow", str(index))
            displayed_number(plot.locator("strong").inner_text(), points[index][1], monthly)
    title = card.locator(".dial-movement > summary")
    expect(title).to_have_text("What moved the needle?")
    title.click()
    expect(detail).to_be_visible()
    if len(points) == 1:
        expect(detail).to_contain_text("No revisions yet")
    else:
        expect(detail).to_contain_text(re.compile("GDPNow update|Change"))
        stats = detail.locator(".dial-stat").evaluate_all(
            "rows => rows.map(r => [r.querySelector('span').textContent, r.querySelector('strong').textContent])")
        check_breakdown(stats, row, monthly=monthly, notes=detail.locator("p").all_text_contents())
        # Select every actual dot, including the oldest, in nondefault order.
        # A selection must survive pointer exit and reopen a closed disclosure.
        title.click()
        expect(detail).to_be_hidden()
        dots = slider.locator("circle[data-update-index]")
        expect(dots).to_have_count(len(points))
        for index in [*reversed(range(len(points)-1)), len(points)-1]:
            slider.scroll_into_view_if_needed()
            rect = dots.nth(index).bounding_box()
            x = rect["x"] + rect["width"]/2
            y = rect["y"] + rect["height"]/2
            if mobile:
                card.page.touchscreen.tap(x, y)
            else:
                card.page.mouse.click(x, y)
                card.page.mouse.move(1, 1)
            expect(slider).to_have_attribute("aria-valuenow", str(index), timeout=3000)
            displayed_number(plot.locator("strong").inner_text(), points[index][1], monthly)
            expect(detail).to_be_visible()
            stats = detail.locator(".dial-stat").evaluate_all(
                "rows => rows.map(r => [r.querySelector('span').textContent, r.querySelector('strong').textContent])")
            check_breakdown(stats, row, index, monthly, detail.locator("p").all_text_contents())
        slider.press("Home")
        expect(detail).to_contain_text("Starting estimate")
        slider.press("End")
        expect(detail).to_contain_text(re.compile("GDPNow update|Change"))
    first = detail.inner_text()
    if len(points) > 1:
        slider.press("Home")
        expect(detail).to_contain_text("Starting estimate")
    card.get_by_role("button", name="Longer history", exact=True).click()
    expect(plot).to_be_hidden()
    expect(detail).to_have_text(first, use_inner_text=True)
    chart = card.locator(".barometer-history-chart")
    tip = card.locator(".barometer-history-tooltip")
    expect(chart).to_be_visible()
    if monthly:
        check_monthly_history(card, display, expect)
    else:
        chart.press("Home")
        expect(tip).to_be_visible()
        oldest = tip.locator(".barometer-tooltip-date").inner_text()
        chart.press("ArrowRight")
        expect(tip.locator(".barometer-tooltip-date")).not_to_have_text(oldest)
        chart.press("End")
        expect(tip.locator(".barometer-tooltip-date")).to_contain_text("Current")
        displayed_number(tip.locator(".barometer-tooltip-value").inner_text(), row["value"])
    # A monthly history can end before the current nowcast. A tap at its
    # right edge should select the same observation as the End key.
    endpoint = tip.inner_text()
    chart.press("Escape")
    expect(tip).to_be_hidden()
    if mobile:
        chart.scroll_into_view_if_needed()
        box = chart.bounding_box()
        card.page.touchscreen.tap(box["x"] + box["width"] - 2, box["y"] + box["height"]/2)
        expect(tip).to_be_visible()
        expect(tip).to_have_text(endpoint, use_inner_text=True)
    recent.click()
    expect(tip).to_be_hidden()
    expect(plot).to_be_visible()
    if len(points) > 1:
        expect(slider).to_have_attribute("aria-valuenow", str(len(points)-1))
    expect(detail).to_have_text(first, use_inner_text=True)
    card.locator(".barometer-history > summary").click()
    expect(detail).to_be_hidden()
    card.locator(".barometer-dial").click()
    expect(detail).to_be_visible()
    expect(detail).to_have_text(first, use_inner_text=True)
    dial = card.locator(".barometer-dial")
    dial.press("Space")
    expect(detail).to_be_hidden()
    expect(dial).to_have_attribute("aria-expanded", "false")
    dial.press("Enter")
    expect(detail).to_have_text(first, use_inner_text=True)
    expect(dial).to_have_attribute("aria-expanded", "true")
    dial.click()
    expect(detail).to_be_hidden()


def check_group(context, page_name, measure, keys, release, digest, mobile):
    from playwright.sync_api import expect

    page = context.new_page()
    page.set_default_timeout(12_000)
    key = measure or page_name
    try:
        page.goto(SITE + page_name + "?release=" + release, wait_until="domcontentloaded", timeout=30_000)
        ready = page.locator('[data-reading-ready] .barometer-reading:visible:text-matches("[0-9]")')
        ready.nth(2).wait_for(timeout=30_000)
        if measure:
            page.select_option("#inflation-measure", measure)
            expect(page.locator(".barometer-grid")).not_to_have_attribute("aria-busy", "true", timeout=15_000)
        cards = page.locator("section.inflation-barometer")
        expect(cards).to_have_count(len(keys))
        for i, key in enumerate(keys):
            card = cards.nth(i)
            if not measure:
                expect(card).to_have_attribute("id", key)
            history = card.locator(".barometer-history > summary")
            if i == 0:
                with page.expect_response(lambda r: "/assets/dial-details.json" in r.url and r.ok,
                                          timeout=20_000) as response:
                    history.click()
                raw = response.value.body()
                require(hashlib.sha256(raw).hexdigest() == digest, "browser received stale forecast data")
                rows = json.loads(raw)
            else:
                history.click()
            exercise(card, rows[key], expect, mobile, key.endswith("/now"))
            print(f"PASS {key} ({len(visible(rows[key]))} readings)", flush=True)
    except Exception as exc:
        raise RuntimeError(f"{key}: {str(exc)[:320]}") from exc
    finally:
        page.close()


def check_live(args):
    from playwright.sync_api import sync_playwright
    from check_chart_genie_requests import wait_for_release

    wait_for_release(args.release)
    mobile = args.viewport == "mobile"
    failures = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")
        for page, measure, keys in groups():
            for attempt in range(2):
                context = browser.new_context(viewport={"width": 390 if mobile else 1366, "height": 900},
                                              is_mobile=mobile, has_touch=mobile)
                context.add_init_script("localStorage.setItem('skipgc','t')")
                context.route(re.compile(r"^https?://(?:[^/]+\.)?(?:gc\.zgo\.at|goatcounter\.com)(?:[:/]|$)", re.I),
                              lambda route: route.abort())
                try:
                    check_group(context, page, measure, keys, args.release, args.digest, mobile)
                    break
                except RuntimeError as exc:
                    if attempt:
                        failures.append(str(exc))
                    else:
                        print(f"Retrying {measure or page} in a fresh browser context: {exc}", flush=True)
                        time.sleep(5)
                finally:
                    context.close()
        browser.close()
    require(not failures, "\n".join(failures))
    print(f"All 18 live forecast histories and explanations passed on {args.viewport}.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--previous", type=Path)
    parser.add_argument("--candidate", type=Path)
    parser.add_argument("--release")
    parser.add_argument("--digest")
    parser.add_argument("--viewport", choices=("desktop", "mobile"))
    args = parser.parse_args()
    if args.previous and args.candidate:
        validate(json.loads(args.candidate.read_bytes()), json.loads(args.previous.read_bytes()), require_intervals=True)
        print("All forecast histories checked against the previous public release.")
    elif args.release and args.digest and args.viewport:
        check_live(args)
    else:
        parser.error("provide --previous and --candidate, or --release, --digest and --viewport")
