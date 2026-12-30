"""Run with python automation/tests/check_release_ui.py https://econheatmap.org/

The URL can also point to a local staged site. The badge check always exercises
the working tree script with an isolated clock and a synthetic release time.
"""
import argparse
import calendar
from datetime import datetime, timezone
from pathlib import Path
import re

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[2]
ANALYTICS = re.compile(r"^https?://(?:[^/]+\.)?(?:gc\.zgo\.at|goatcounter\.com)\.?(?:[:/]|$)", re.I)


def isolated(browser, mobile):
    context = browser.new_context(
        viewport={"width": 375 if mobile else 1280, "height": 850},
        has_touch=mobile, is_mobile=mobile, service_workers="block",
    )
    context.add_init_script("try { localStorage.setItem('skipgc','t') } catch {}")
    context.route(ANALYTICS, lambda route: route.abort())
    return context


def check_badges(context):
    page = context.new_page()
    page.clock.install(time=datetime(2026, 12, 23, 13, 29, tzinfo=timezone.utc))
    page.clock.pause_at(datetime(2026, 12, 23, 13, 29, 59, tzinfo=timezone.utc))
    url = "https://release.invalid/"
    page.route(url, lambda route: route.fulfill(content_type="text/html", body="""
        <div class="release-links">
          <a data-released="2026-12-23T08:30:00-05:00">GDP<span hidden>New</span></a>
          <a data-released="2026-12-04T13:30:00+00:00">Jobs<span hidden>New</span></a>
          <a data-released="2027">Incomplete<span hidden>New</span></a>
        </div>"""))
    page.goto(url)
    page.add_script_tag(path=ROOT / "assets/release-links.js")
    badges = page.locator(".release-links span:visible")
    expect(badges).to_have_count(0)
    page.clock.fast_forward(1000)
    expect(badges).to_have_count(1)
    expect(page.locator("a").first.locator("span")).to_be_visible()
    page.clock.fast_forward(86_399_999)
    expect(badges).to_have_count(1)
    page.clock.fast_forward(1)
    expect(badges).to_have_count(0)
    page.clock.fast_forward(8 * 86_400_000)
    page.evaluate("window.dispatchEvent(new Event('pageshow'))")
    expect(badges).to_have_count(0)
    page.close()


def check_view(page, tab, packet, mobile):
    slug = packet.get("slug", tab)
    if tab == "gdp":
        button = page.locator("#estimate button").nth(packet["stage"] - 1)
        button.click()
        expect(button).to_have_attribute("aria-pressed", "true")
        expect(page.locator("#estimate")).to_have_attribute("data-slug", slug)
        stamp = datetime.fromisoformat(packet["released"])
        date = f"{calendar.month_abbr[stamp.month]} {stamp.day}, {stamp.year}"
        latest = packet["period"][4:] + " " + packet["period"][:4]
        expect(page.locator("#estimate .quarter")).to_have_text(latest)
        expect(page.locator(".comparison")).to_have_count(2)
        assert page.locator("article .head > div:first-child small").evaluate_all("""
            units => units.length === 12 && units.every(unit => /annualized/i.test(unit.textContent))
        """), slug
        steps = page.locator(".revision-path .step strong")
        expect(steps).to_have_count(packet["stage"] if packet["stage"] > 1 else 0)
        if packet["stage"] > 1:
            vintages = page.locator("#release-data").evaluate("e=>JSON.parse(e.textContent).gdp")
            values = [v["series"]["A191RL"]["q"][-1] for v in vintages[:packet["stage"]]]
            expect(steps).to_have_text([f"{value:.1f}%" for value in values])
            change = round(values[-1]-values[0], 1)
            expect(page.locator(".revision-path .change")).to_have_text(
                ("+" if change > 0 else "") + f"{change:.1f} pp since advance")
    else:
        year, month = map(int, packet["period"].split("-"))
        date = f"{calendar.month_name[month]} {year}"
        latest = f"{calendar.month_abbr[month]} {year}"
        expect(page.locator("#estimate")).to_be_hidden()
        expect(page.locator(".revision-path")).to_have_count(0)
        if packet.get("released"):
            expect(page.locator("#publication time")).to_have_attribute("datetime", packet["released"])
            expect(page.locator("#publication a")).to_have_attribute("href", packet["source"])
    expect(page.locator(".date")).to_have_text(date)
    charts = page.locator("#charts")
    count = {"pce": 20, "cpi": 12, "jobs": 16, "gdp": 12}[tab]
    if tab == "jobs":
        flow = charts.locator(".jobs-flows")
        expect(flow.locator("h3")).to_have_text("Change in the unemployment rate")
        expect(charts.get_by_role("heading", name="Average weekly hours")).to_have_count(0)
        if packet.get("flows"):
            readings = packet["flows"]
            change = round(readings["change"], 3)
            label = f"{change:+.3f}".replace("-", "−") if change else "0.000"
            expect(flow.locator(".head b")).to_have_text(label + " pp")
            expect(flow.locator(".flow-chart rect")).to_have_count(4)
            expect(flow.locator(".flow-chart")).to_contain_text(latest)
            expect(flow.locator(".flow-chart")).to_contain_text("Population adjustments")
            flow.locator(".share-chart").click()
            page.wait_for_function("document.querySelector('#chart-preview img').naturalWidth === 1740")
            expect(page.locator("#save-chart")).to_have_attribute("download", re.compile("Change-in-the-unemployment-rate"))
            page.locator("#chart-preview form button").click()
        else:
            expect(flow.locator("small")).to_have_text(f"Labor force flows are unavailable for {latest}.")
            expect(flow.locator(".share-chart")).to_have_count(0)
            count -= 1
    expect(charts.locator(".plot")).to_have_count(count)
    expect(charts.locator(".share-chart")).to_have_count(count)
    for years in (5, 3, 1):
        button = page.locator(f'.ranges button[data-months="{years * 12}"]')
        button.click()
        expect(button).to_have_attribute("aria-pressed", "true")
        for base in ("1990", "", "2015"):
            page.select_option("#average", base)
            suffix = f"-avg-{base}-2019" if base else ""
            edition = slug if tab == "gdp" else f"{slug}-{packet['period']}"
            path = f"release-pdfs/{edition}-{years}y{suffix}.pdf"
            version = page.locator("#pdf").get_attribute("data-version")
            expect(page.locator("#download")).to_have_attribute("href", f"{path}?v={version}")
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), (slug, years, base)
            assert charts.evaluate(r"""(root, count) =>
                root.querySelectorAll('.plot').length === count &&
                !/NaN|Infinity|undefined/.test(root.innerHTML) &&
                [...root.querySelectorAll('.plot')].every(svg =>
                    svg.clientWidth && svg.querySelector('path:not(.hair), rect, circle')) &&
                (!!root.querySelector('.baseline') === !!document.querySelector('#average').value)
            """, count), (slug, years, base)
    article = page.locator("article:has(.plot)").first
    plot = article.locator(".plot")
    plot.evaluate("svg => svg.scrollIntoView({block:'center'})")
    point = {"x": plot.bounding_box()["width"] - 5, "y": 60}
    (plot.tap if mobile else plot.hover)(position=point)
    tip = article.locator(".tip")
    expect(tip).to_be_visible()
    expect(tip).to_contain_text(latest)
    page.keyboard.press("Escape")
    expect(tip).to_be_hidden()
    article.locator(".share-chart").click()
    page.wait_for_function("document.querySelector('#chart-preview img').naturalWidth === 1740", timeout=5000)
    expect(page.locator("#save-chart")).to_have_attribute("download", re.compile(f"^EconHeatmap-{slug}-.*[.]png$"))
    page.locator("#chart-preview form button").click()
    expect(page.locator("#chart-preview")).to_be_hidden()


def check_print_links(page):
    """Follow the printed links on the same test origin, even for a dated GDP estimate."""
    root = page.url.split("release-day.html")[0]
    for tab, months, average in (("cpi", "60", ""), ("gdp", "36", "1990")):
        page.goto(root + "release-day.html#" + tab)
        if tab == "gdp":
            page.locator("#estimate button").first.click()
            expect(page.locator("#estimate button").first).to_have_attribute("aria-pressed", "true")
        page.locator(f'button[data-months="{months}"]').click()
        page.select_option("#average", average)
        filename = page.locator("#download").get_attribute("download")
        slug = page.locator("#estimate").get_attribute("data-slug") if tab == "gdp" else tab
        page.emulate_media(media="print")
        links = page.locator(".mast .home, .foot a").filter(has_text="EconHeatmap")
        expect(links).to_have_count(3)
        path = f"release-day.html?releaseView={months}-{average or 'off'}#{slug}"
        assert links.evaluate_all("els => els.map(el => el.href)") == ["https://econheatmap.org/" + path] * 3
        page.emulate_media(media="screen")
        page.goto(root + path)
        expect(page.locator("#download")).to_have_attribute("download", filename)
        expect(page.locator("#average")).to_have_value(average)
        expect(page.locator(f'button[data-months="{months}"]')).to_have_attribute("aria-pressed", "true")


def check_phone_charts(page):
    """The CPI legend, chart reading and PNG controls must fit a small phone."""
    def resize(width, height):
        page.set_viewport_size(dict(width=width, height=height))
        page.evaluate("new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(() => ok())))")

    resize(320, 568)
    legend = page.locator(".key.four")
    expect(legend.locator("span")).to_have_count(4)
    assert legend.evaluate("""el => [...el.children].every(entry =>
        entry.offsetHeight <= Math.ceil(parseFloat(getComputedStyle(entry).lineHeight)))""")

    resize(568, 320)
    card = page.locator("article:has(.key.bands)").first
    plot = card.locator(".plot")
    plot.evaluate("el => el.scrollIntoView({block: 'center'})")
    plot.tap(position={"x": 215, "y": 70})
    expect(card.locator(".tip")).to_be_visible()
    assert card.evaluate("""el => {
        const tip = el.querySelector('.tip').getBoundingClientRect();
        const line = el.querySelector('.hair').getBoundingClientRect();
        return tip.top >= 0 && tip.bottom <= innerHeight &&
            (tip.right <= line.left || tip.left >= line.right);
    }""")
    page.keyboard.press("Escape")
    card.locator(".share-chart").tap()
    preview = page.locator("#chart-preview")
    expect(preview.locator("img")).to_be_visible()
    expect(preview.locator("#save-chart")).to_be_in_viewport(ratio=1)
    assert preview.evaluate("el => el.scrollHeight <= el.clientHeight + 1")
    preview.locator("form button").tap()

    # WebKit may target the newly visible reading with the same tap's click.
    resize(800, 320)
    page.locator('.ranges button[data-months="36"]').tap()
    card = page.locator("article:has(.key.four)")
    plot = card.locator(".plot")
    plot.evaluate("el => el.scrollIntoView({block: 'center'})")
    plot.tap(position={"x": 162, "y": 104})
    tip = card.locator(".tip")
    expect(tip).to_be_visible()
    expect(tip).to_contain_text("pp")
    tip.tap()
    expect(tip).to_be_hidden()

    # Reproduce an older release with only one available annualized reading.
    resize(303, 512)
    page.evaluate("""() => {
        const core = releases.cpi.series.core_cpi;
        core.three[core.three.length - 1] = null;
        core.six[core.six.length - 1] = -0.001;
        selectedMonths = 60;
        render();
    }""")
    card = page.locator("article:has(.plot)").nth(3)
    expect(card.locator(".key em")).to_have_text(["n/a", "0.00%"])
    expect(page.locator("footer")).to_contain_text("line breaks", ignore_case=True)
    plot = card.locator(".plot")
    plot.evaluate("svg => svg.scrollIntoView({block:'center'})")
    plot.tap(position={"x": plot.bounding_box()["width"] - 5, "y": 60})
    expect(card.locator(".tip")).to_contain_text("n/a")
    expect(card.locator(".tip")).to_contain_text("0.00%")
    page.keyboard.press("Escape")
    expect(card.locator(".tip")).to_be_hidden()
    card.locator(".share-chart").click()
    expect(preview).to_be_visible()
    expect(preview.locator("img")).to_have_js_property("naturalWidth", 1740)
    # Exercise the tightest layout even on browsers without native sharing.
    assert preview.locator(".chart-actions").evaluate("""row => {
        for (const action of row.children) action.hidden = false;
        return row.scrollWidth <= row.clientWidth &&
            [...row.children].every(el => el.offsetHeight <= parseFloat(getComputedStyle(el).lineHeight));
    }""")
    # Reopen before the queued close event. No stale image or download should
    # be actionable, even if the next chart takes a long time to encode.
    assert page.evaluate("""() => {
        Object.defineProperties(navigator, {
            share: {configurable: true, value: async ({files}) => { window.sharedPNG = files[0]; }},
            canShare: {configurable: true, value: () => { throw new Error('Share blocked'); }},
        });
        const oldURL = chartImage.src;
        const revoke = URL.revokeObjectURL;
        URL.revokeObjectURL = function(url) {
            if (url === oldURL) {
                window.releasedPreview = {url, attached: [chartImage.src, saveChart.href].includes(url)};
                URL.revokeObjectURL = revoke;
            }
            return revoke.call(URL, url);
        };
        chartPreview.close();
        document.querySelector('.share-chart').click();
        return chartActions.hidden && !chartImage.hasAttribute('src') && !saveChart.hasAttribute('href');
    }""")
    save = preview.locator("#save-chart")
    expect(save).to_be_visible()
    expect(preview.locator("#send-chart")).to_be_hidden()
    expect(save).to_have_attribute("download", re.compile(r"^EconHeatmap-cpi-.*-5y-.*Headline-CPI-.*[.]png$"))
    page.wait_for_function("!!window.releasedPreview")
    assert page.evaluate("!releasedPreview.attached && releasedPreview.url !== saveChart.href")
    with page.expect_download() as event:
        save.click()
    assert event.value.suggested_filename == save.get_attribute("download")
    payload = event.value.path().read_bytes()
    assert payload.startswith(bytes.fromhex("89504e470d0a1a0a0000000d49484452"))
    assert int.from_bytes(payload[16:20], "big") == 1740
    preview.locator("form button").tap()

    # A portrait-to-landscape redraw replaces the button that opened the dialog.
    page.evaluate("""Object.defineProperty(navigator, 'canShare', {
        configurable: true, value: () => true
    }); true""")
    resize(375, 812)
    page.locator("nav").get_by_role("button", name="PCE", exact=True).tap()
    page.locator('.ranges button[data-months="36"]').tap()
    page.select_option("#average", "2015")
    card = page.locator("article").filter(has_text="Trimmed mean, median and core PCE")
    trigger = card.locator(".share-chart")
    trigger.tap()
    send = preview.locator("#send-chart")
    expect(send).to_be_visible()
    name = save.get_attribute("download")
    assert "-3y-avg-2015-2019-Trimmed-mean-" in name
    resize(800, 320)
    expect(send).to_be_in_viewport(ratio=1)
    send.tap()
    expect(preview).to_be_hidden()
    assert page.evaluate("sharedPNG.name") == name
    expect(trigger).to_be_focused()
    expect(trigger).to_be_in_viewport(ratio=1)
    plot = card.locator(".plot")
    plot.evaluate("el => el.scrollIntoView({block: 'center'})")
    plot.tap(position={"x": 160, "y": 103})
    expect(card.locator(".tip")).to_be_visible()
    assert card.evaluate("""el => {
        const t = el.querySelector('.tip').getBoundingClientRect();
        const g = el.querySelector('.hair').getBoundingClientRect();
        return t.left >= 0 && t.right <= innerWidth && t.top >= 0 && t.bottom <= innerHeight &&
            (t.right <= g.left || t.left >= g.right || t.top >= g.bottom || t.bottom <= g.top);
    }""")


def check_wide_reading(page):
    # On a short screen the full Jobs table fits below the guide, but
    # following the tap alone would hide the selected U-6 reading.
    page.set_viewport_size(dict(width=480, height=320))
    page.locator("nav").get_by_role("button", name="Jobs", exact=True).tap()
    page.locator('.ranges button[data-months="36"]').tap()
    page.select_option("#average", "2015")
    card = page.locator("article").filter(has_text="Unemployment measures")
    plot = card.locator(".plot")
    plot.evaluate("el => scrollBy(0, el.getBoundingClientRect().top - 55)")
    box = plot.bounding_box()
    plot.tap(position={"x": box["width"] / 2, "y": box["height"] * 0.7})
    expect(card.locator(".tip")).to_contain_text("U-6")
    assert card.evaluate("""el => {
        const t = el.querySelector('.tip').getBoundingClientRect();
        const g = el.querySelector('.hair').getBoundingClientRect();
        return t.top >= g.bottom && t.bottom <= innerHeight;
    }""")


def check_packet_refresh(page, packets):
    """A new month and delayed Jobs flows can arrive in two separate deployments."""
    page.set_viewport_size(dict(width=280, height=600))
    page.locator("nav").get_by_role("button", name="GDP", exact=True).tap()
    expect(page.locator("#charts")).to_have_attribute("data-report", "gdp")
    page.select_option("#average", "1990")
    page.locator('.ranges button[data-months="60"]').tap()
    page.locator(".export").tap()
    expect(page.locator("#download")).to_be_visible()
    assert page.evaluate("""() => {
        const button = document.querySelector('.export').getBoundingClientRect();
        const menu = document.querySelector('.pdf-options').getBoundingClientRect();
        return Math.abs(menu.right - button.right) < 1 && menu.left >= 0 &&
            [...document.querySelectorAll('.comparison th, .key.bands')].every(
                el => el.scrollWidth <= el.clientWidth + 1);
    }""")
    page.keyboard.press("Escape")
    page.locator("nav").get_by_role("button", name="Jobs", exact=True).tap()
    expect(page.locator("#charts")).to_have_attribute("data-report", "jobs")
    marker = {key: packets[key]["period"] for key in ("jobs", "pce", "cpi")}
    marker["gdp"] = packets["gdp"][-1]["released"]
    page.route("**/release-periods.json", lambda route: route.fulfill(json=marker))
    page.evaluate("releases.jobs.period = '2000-01'")
    page.locator(".export").tap()
    page.wait_for_url(re.compile(r"[?&]edition=[^#]+#jobs$"))
    expect(page.locator("#average")).to_have_value("1990")
    expect(page.locator("#download")).to_have_attribute("href", re.compile(r"-5y-avg-1990-2019\.pdf\?"))

    # Same dates, but this tab opened before the flow series was published.
    page.select_option("#average", "")
    page.evaluate("releases.jobs.flows = null")
    marker["jobsFlows"] = marker["jobs"]
    page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
    page.wait_for_url(re.compile(r"\.flows#jobs$"))
    expect(page.locator("#average")).to_have_value("")
    expect(page.locator("#download")).to_have_attribute("href", re.compile(r"-5y\.pdf\?"))
    expect(page.locator(".baseline")).to_have_count(0)


def check_report_keyboard(page):
    page.locator("nav button").nth(2).press("Enter")
    expect(page.locator("#charts")).to_have_attribute("data-report", "jobs")
    if page.locator("#publication a").count():
        expect(page.locator("#publication a")).to_have_accessible_name("BLS official JOBS release")
    page.locator("nav button").last.focus()
    page.keyboard.press("Tab")
    expect(page.locator("#average")).to_be_focused()
    page.keyboard.press("Tab")
    expect(page.locator(".ranges button").first).to_be_focused()
    assert page.locator("#average").bounding_box()["y"] <= page.locator(".ranges button").first.bounding_box()["y"] + 8


def run(browser, url, mobile):
    context = isolated(browser, mobile)
    if not mobile:
        check_badges(context)
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(url.rstrip("/") + "/release-day.html#gdp")
    page.set_default_timeout(5000)
    page.evaluate("document.fonts.ready")
    packets = page.locator("#release-data").evaluate("node => JSON.parse(node.textContent)")
    expect(page.locator("#estimate")).to_have_attribute("data-slug", packets["gdp"][-1]["slug"])
    # History navigation while the preview is open must not leave a stale download.
    page.locator("nav").get_by_role("button", name="Jobs", exact=True).click()
    expect(page.locator("#charts")).to_have_attribute("data-report", "jobs")
    page.locator(".share-chart").first.click()
    expect(page.locator("#save-chart")).to_have_attribute("download", re.compile("^EconHeatmap-jobs-"))
    page.go_back()
    expect(page.locator("#charts")).to_have_attribute("data-report", "gdp")
    expect(page.locator("#chart-preview")).to_be_hidden()
    expect(page.locator("#save-chart")).not_to_have_attribute("href", re.compile(".+"))
    expect(page.locator("nav button").last).to_be_focused()
    check_report_keyboard(page)
    if mobile:
        for width in (320, 430, 375):
            page.set_viewport_size(dict(width=width, height=850))
            page.evaluate("new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(() => ok())))")
    for tab in ("gdp", "jobs", "pce", "cpi"):
        label = "Jobs" if tab == "jobs" else tab.upper()
        page.locator("nav").get_by_role("button", name=label, exact=True).click()
        expect(page.locator("#charts")).to_have_attribute("data-report", tab)
        for packet in packets[tab] if tab == "gdp" else [packets[tab]]:
            check_view(page, tab, packet, mobile)
        print(tab, "mobile" if mobile else "desktop", "passed", flush=True)
    if mobile:
        check_phone_charts(page)
        check_wide_reading(page)
        check_packet_refresh(page, packets)
    check_print_links(page)
    assert not errors, errors
    context.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("url", help="Root URL of a staged or live site")
    args = parser.parse_args()
    with sync_playwright() as pw:
        for mobile in (False, True):
            browser = pw.webkit.launch() if mobile else pw.chromium.launch(channel="chrome")
            run(browser, args.url, mobile)
            browser.close()
