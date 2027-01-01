"""Click y-axis numbers across the Chart Genie renderers."""
import argparse
import re
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from check_chart_genie_requests import (
    SITE, expect_hidden_command_box, open_chart, route_site, series_signature,
    wait_for_genie_section, wait_for_release,
)


CASES = (
    ("line", ["show CPI"], "#chart", "y"),
    ("bar", ["show CPI", "make this a bar chart"], "#chart", "y"),
    ("right axis", ["show CPI vs WTI"], "#chart", "right"),
    ("scatter", ["scatter CPI vs unemployment"], "#chart", "y"),
    ("second scatter axis", ["scatter CPI and WTI against unemployment"], "#chart", "yRight"),
    ("briefing", ["PCE trend bar chart"], "#chart", "y"),
    ("histogram", ["Chicago Fed final unemployment histogram for November 2026"], "#chart", "y"),
    ("Treasury curve", ["show the Treasury yield curve"], "#treasury-curve-canvas", "y"),
    ("recession comparison", ["compare Core PCE across the 2007 and 2020 recessions"],
     "#recession-canvas", "y"),
)

TICK = """(canvas,id) => {
    const instance=Chart.getChart(canvas), scale=instance.scales[id];
    const labels=scale.getLabelItems(), item=labels[Math.floor(labels.length/2)];
    instance.ctx.save();
    instance.ctx.font=item.font.string;
    const width=instance.ctx.measureText(item.label).width;
    instance.ctx.restore();
    const [x,y]=item.options.translation;
    return {x:x+(item.options.textAlign==="right" ? -width/2 : item.options.textAlign==="left" ? width/2 : 0),
        y:y+item.textOffset,size:item.font.size};
}"""


def submit(page, command):
    outcome = page.evaluate("async text => { const r=await runChartCommand(text); return r.error || null; }", command)
    assert outcome is None, (command, outcome)


def check(page, case, url, mobile=False, *, live=False):
    name, commands, canvas, axis = case
    open_chart(page, url, live=live)
    for command in commands:
        submit(page, command)
    locator = page.locator(canvas)
    locator.scroll_into_view_if_needed()
    if name == "line" and not mobile:
        submit(page, "label series")
        x, y = page.evaluate("""() => {
            const label = seriesLabelInteractions.get(chart).boxes[0];
            const rect = chart.canvas.getBoundingClientRect();
            return [rect.left + (label.x + label.right)/2, rect.top + (label.y + label.bottom)/2];
        }""")
        page.mouse.move(x, y)
        page.mouse.down()
        assert page.evaluate("Boolean(seriesLabelInteractions.get(chart).drag)")
        page.evaluate("window.dispatchEvent(new Event('blur'))")
        assert not page.evaluate("Boolean(seriesLabelInteractions.get(chart).drag)")
        page.mouse.up()
        assert not page.get_by_role("dialog", name="Edit series label").is_visible()
    if name == "bar":
        assert locator.evaluate("el=>Chart.getChart(el).getDatasetMeta(0).type") == "bar"
    tick = locator.evaluate(TICK, axis)
    position = {key: tick[key] for key in ("x", "y")}
    menu = page.get_by_role("dialog", name="Y-axis number font size")
    if mobile:
        locator.tap(position=position)
        expect(menu).to_be_hidden()
        assert locator.evaluate(TICK, axis)["size"] == tick["size"]
        print(f"Touch {name}: y-axis numbers keep their size.")
        return
    locator.click(position=position)
    expect(menu).to_be_visible()
    menu.get_by_role("button", name="Increase y-axis number size").click()
    assert locator.evaluate(TICK, axis)["size"] == tick["size"] + 2, name
    page.keyboard.press("Escape")
    submit(page, "undo")
    assert locator.evaluate(TICK, axis)["size"] == tick["size"], name
    print(f"Desktop {name}: y-axis numbers resize and undo.")


def check_mobile_horizons(page):
    original = series_signature(page)
    assert original[0] == ["cpi"]
    submit(page, "PCE frequency chart April 2020")
    panels = page.locator(".briefing-panel canvas")
    title = page.locator("#mobile-chart-title")
    options = page.locator(":is(#chart-options, #chart-history-options):visible")
    summary = options.locator(":scope > summary")
    # Negative and positive readings must stay labeled, even after rotating twice.
    for width in (390, 844, 320):
        page.set_viewport_size({"width": width, "height": 844 if width < 844 else 390})
        expect(page.locator(".chart-commands")).to_have_attribute("data-mobile-section", "charts")
        expect(title).to_be_visible()
        expect(title).to_have_role("heading")
        expect(title).to_have_text("PCE by horizon")
        expect(title.locator("button, [role=button]")).to_have_count(0)
        expect_hidden_command_box(page)
        expect(page.locator("#return-to-series")).to_be_hidden()
        expect(page.locator("#briefing-exit")).to_be_hidden()
        expect(options).to_have_count(1)
        expect(summary).to_have_text("Options")
        expect(summary).to_be_visible()
        assert summary.evaluate("""el => {
            const heading = document.getElementById("mobile-chart-title").getBoundingClientRect();
            const button = el.getBoundingClientRect();
            return heading.left >= 0 && heading.right <= button.left + 1 && button.right <= innerWidth + 1 &&
                Math.abs(heading.top + heading.height/2 - button.top - button.height/2) < 3;
        }"""), f"Options must sit beside the horizon title at {width}px"
        summary.tap()
        expect(options.locator(".control-panel .chart-history button:visible")).to_have_text(["Undo", "Redo"])
        summary.press("Escape")
        expect(options).to_have_js_property("open", False)
        if width == 844:
            expect(panels).to_have_count(0)
            assert page.evaluate("chart.data.datasets.length") == 5
            continue
        expect(panels).to_have_count(2)
        scales = panels.evaluate_all("""canvases => canvases.map((canvas,i)=>{
            const c=Chart.getChart(canvas), group=briefingView.model.groups[i];
            const drawn=[], original=c.ctx.fillText;
            c.ctx.fillText=function(text,...args) {
                drawn.push(text);
                original.call(this,text,...args);
            };
            try { c.draw(); } finally { c.ctx.fillText=original; }
            // test_briefing_charts.mjs pins the exact wording. Here verify every
            // horizon is actually painted, even at narrow widths after rotation.
            const horizons=briefingView.model.labels.slice(0,4);
            if (new Set(horizons).size!==4) throw Error("Expected four distinct rate labels");
            const labels=[group.label,...horizons,"2016–19","avg",
                ...group.values.map(v=>v.toFixed(1)+"%")];
            for (const text of labels) {
                const index=drawn.indexOf(text);
                if (index<0) throw Error("Missing label: "+text);
                drawn.splice(index,1);
            }
            return [c.scales.y.min,c.scales.y.max];
        })""")
        assert scales[0] == scales[1] and scales[0][0] < 0 < scales[0][1], scales
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    # Only the active tab opens this picker, in a single tap.
    menu = page.locator("#menu-interactive")
    tab = menu.locator(":scope > summary")
    expect(tab).to_have_attribute("aria-current", "page")
    title.tap()
    expect(menu).to_have_js_property("open", False)
    tab.tap()
    expect(menu.locator(".command-tools-panel")).to_be_visible()
    tab.press("Escape")
    expect(menu).to_have_js_property("open", False)
    page.locator("#genie-ask").tap()
    wait_for_genie_section(page)
    expect(panels).to_have_count(0)
    expect(page.locator("#chart")).to_be_visible()
    expect(page.locator(".chart-commands")).to_have_attribute("data-mobile-section", "ask")
    expect(page.locator("#chart-command")).to_be_visible()
    assert page.evaluate("!briefingView && chart.data.datasets[0].seriesId==='cpi'")
    assert series_signature(page) == original
    print("Touch PCE passed for all ten readings, shared scale, rotation, Options and CPI restoration.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--site", type=Path)
    parser.add_argument("--release")
    parser.add_argument("--channel")
    args = parser.parse_args()
    url = SITE + "chart-genie.html"
    if args.release:
        wait_for_release(args.release)
        url += "?release=" + args.release
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel=args.channel)
        for mobile, width in ((False, 1366), (True, 390)):
            context = browser.new_context(viewport={"width": width, "height": 850},
                                          is_mobile=mobile, has_touch=mobile)
            context.route(re.compile(r"^https?://(?:[^/]+\.)?(?:gc\.zgo\.at|goatcounter\.com)\.?(?:[:/]|$)", re.I), lambda r:r.abort())
            context.add_init_script("localStorage.setItem('skipgc','t'); sessionStorage.clear()")
            if args.site:
                route_site(context, args.site.resolve())
            page = context.new_page()
            for case in (CASES[:1] if mobile else CASES):
                check(page, case, url, mobile, live=bool(args.release))
            if mobile:
                check_mobile_horizons(page)
            context.close()
        # A real mouse can be present even when the browser reports touch-only capabilities.
        context = browser.new_context(viewport={"width": 1366, "height": 850})
        context.route(re.compile(r"^https?://(?:[^/]+\.)?(?:gc\.zgo\.at|goatcounter\.com)\.?(?:[:/]|$)", re.I), lambda r:r.abort())
        context.add_init_script("""const media=window.matchMedia.bind(window);
            window.matchMedia=q=>media(q.includes('any-pointer: fine')?'not all':q);
            localStorage.setItem('skipgc','t');""")
        if args.site:
            route_site(context, args.site.resolve())
        page = context.new_page()
        open_chart(page, url, live=bool(args.release))
        page.mouse.move(45, 80)
        toggle = page.locator("#series-label-toggle")
        for command, enabled in (
            ("show CPI", True), ("PCE trend bar chart", False),
            ("scatter CPI vs unemployment", False), ("CPI trend bar chart", False),
            ("show core PCE", True),
        ):
            submit(page, command)
            assert toggle.is_enabled() == enabled, command
            trend = "trend bar" in command
            if trend:
                expect(toggle).to_be_hidden()
                expect(page.locator("#chart-style-hint")).to_be_visible()
                expect(page.locator("#chart-style-hint")).to_contain_text("adjust its width")
                expect(page.locator(".canvas-wrap.scatter-active")).to_have_count(0)
            elif not enabled:
                expect(page.locator("#chart-options")).to_be_hidden()
                expect(toggle).to_be_hidden()
                expect(page.locator("#chart-style-hint")).to_be_hidden()
            if enabled or trend:
                page.locator("#chart-options summary").click()
                expect(toggle).to_be_visible()
                expect(toggle).to_be_enabled()
                # Horizon labels start on, while direct time-series labels start off.
                expect(toggle).to_have_attribute("aria-pressed", str(trend).lower())
                for show in (not trend, trend):
                    toggle.click()
                    expect(toggle).to_have_attribute("aria-pressed", str(show).lower())
                    if trend:
                        expect(page.locator("#latest-values")).to_be_checked()
                        assert page.evaluate("""show => {
                            const labels = chart.options.plugins.briefingLabels;
                            return labels.showValues && labels.showLabels === show &&
                                chart.options.scales.x.ticks.display === show;
                        }""", show), command
                page.locator("#chart-options summary").click()
                if trend:
                    expect(toggle).to_be_hidden()
                    expect(toggle).to_be_disabled()
            canvas = page.locator("#chart")
            tick = canvas.evaluate(TICK, "y")
            canvas.click(position={key: tick[key] for key in ("x", "y")})
            expect(page.get_by_role("dialog", name="Y-axis number font size")).to_be_visible()
            page.keyboard.press("Escape")
        for special in ("scatter CPI vs unemployment", "PCE trend bar chart"):
            submit(page, "show core PCE")
            if special == "PCE trend bar chart":
                original = series_signature(page)
                assert original[0] == ["core"]
            submit(page, special)
            picker = page.locator("#series-picker > summary")
            if special == "PCE trend bar chart":
                expect(picker).to_be_hidden()
                back = page.locator("#briefing-exit")
                expect(back).to_have_accessible_name("Back to time series")
                back.click()
                expect(back).to_be_hidden()
                assert page.evaluate("!briefingView && chart.data.datasets[0].seriesId==='core'")
                assert series_signature(page) == original
            expect(picker).to_be_visible()
            picker.click()
            page.locator("#series-search").fill("WTI")
            checkbox = page.locator('#series-menu input[value="commodity_wti"]').first
            expect(checkbox).not_to_be_checked()
            checkbox.check()
            page.wait_for_function("!scatterView && !briefingView && chart.data.datasets.some(d=>d.seriesId==='commodity_wti')")
            picker.click()
            expect(toggle).to_be_enabled()
            point = canvas.evaluate("""el=>{
                const c=Chart.getChart(el), points=c.getDatasetMeta(0).data.filter(p=>!p.skip);
                const {x,y}=points[Math.floor(points.length/2)]; return {x,y};
            }""")
            canvas.click(position=point)
            expect(page.locator("dialog[aria-labelledby='chart-style-heading']")).to_be_visible()
            page.keyboard.press("Escape")
        for query, ids in (
            ("Productivity chart", ["productivity_nonfarm"]),
            ("Output and labor chart", ["real_gdp", "hoanbs"]),
            ("Us unemployment rate versus us cpi", ["unrate", "cpi"]),
            ("Showing financial condition index", ["nfci"]),
            ("Make FCI series to bar chart", ["nfci"]),
        ):
            submit(page, query)
            assert page.evaluate("selected") == ids, query
            assert page.evaluate('sliderMonths[0] > "1790-12"'), query
        submit(page, "Make positive and negative bars different colors")
        assert page.evaluate("""() => {
            const d=chart.data.datasets[0], colors=d.backgroundColor;
            return Array.isArray(colors) && d.data.every((v,i)=>!v ||
                colors[i]===(v>0 ? "#1974b8" : "#cb553b"));
        }""")
        submit(page, "undo")
        assert page.evaluate("!Array.isArray(chart.data.datasets[0].backgroundColor)")
        context.close()


if __name__ == "__main__":
    main()
