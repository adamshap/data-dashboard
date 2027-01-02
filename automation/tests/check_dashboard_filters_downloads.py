"""Exercise dashboard rankings and full data downloads against a packaged site."""
import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
import re
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

class DashboardFiles(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def list_directory(self, path):
        self.send_error(404)


def swipe(page, session, x, y, dx, dy):
    for i in range(11):
        session.send("Input.dispatchTouchEvent", {"type": "touchMove" if i else "touchStart",
                                                  "touchPoints": [{"x": x + dx*i/10, "y": y + dy*i/10}]})
        page.wait_for_timeout(25)
    # Hold the finger still before releasing so inertia doesn't race the next zoom.
    page.wait_for_timeout(180)
    session.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})


def resize_history(page, width, height):
    page.set_viewport_size({"width": width, "height": height})
    page.evaluate("() => new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))")


def check_latest_month(table):
    assert table.evaluate("""s=>{
        const rows=[...s.querySelectorAll('.heatmap-row')];
        const head=[...s.querySelectorAll('thead .heatmap-history-column')];
        const last=head.findLastIndex((_,i)=>rows.some(r=>r.cells[i+3].innerText.trim()!=='—'));
        return last>=0 && Math.abs(head[last].getBoundingClientRect().right-s.getBoundingClientRect().right)<3;
    }""")


def check_page_scroll(page, session, table, history=False):
    # The whole table should be part of the document, even away from its edges.
    assert table.evaluate("s=>s.scrollHeight===s.clientHeight && s.clientHeight>innerHeight")
    table.evaluate("e=>e.scrollIntoView({block:'start',behavior:'instant'})")
    before = page.evaluate("scrollY")
    x = page.viewport_size["width"] - 60
    y = page.viewport_size["height"] / 2
    swipe(page, session, x, y+70, 0, -140)
    page.wait_for_function("before=>scrollY>before+50", arg=before, timeout=3000)
    expect(table.locator("thead th").first).to_be_in_viewport(ratio=1)
    assert table.evaluate("s=>Math.abs(s.querySelector('thead th').getBoundingClientRect().top)<2")
    if table.locator(".heatmap-current-view").count():
        # Pinning every name can leave the first column lagging behind a fast
        # vertical swipe. Only the header needs to stick in the Current view.
        assert table.evaluate("""s=>{
            const labels=s.querySelectorAll('tbody th, .heatmap-group span, .heatmap-family span');
            return labels.length>0 && [...labels].every(n=>getComputedStyle(n).position!=='sticky')
              && [...s.querySelectorAll('.heatmap-row')].every(row=>{
                const name=row.querySelector('.measure-name').getBoundingClientRect();
                const value=row.cells[1].getBoundingClientRect();
                return name.width>0 && name.height>0 && name.top<value.bottom && name.bottom>value.top;
              });
        }"""), "Current-view names must scroll with the values"
    if history:
        top = page.evaluate("scrollY")
        left = table.evaluate("s=>s.scrollLeft")
        swipe(page, session, x-135, y, 135, 0)
        swiped = table.evaluate("s=>s.scrollLeft")
        assert swiped < left-50
        assert abs(page.evaluate("scrollY")-top) < 2
        assert table.evaluate("""s=>Math.abs(s.querySelector('.heatmap-row th').getBoundingClientRect().left
            - s.getBoundingClientRect().left)<2""")
        # Neither a height-only resize nor a rotation should undo a deliberate swipe.
        portrait = page.viewport_size
        for width, height in [(portrait["width"], 700), (568, 320), (portrait["width"], portrait["height"])]:
            resize_history(page, width, height)
            assert table.evaluate("s=>s.scrollLeft") == swiped
        # A wider landscape layout can clamp the offset. Restore it when the phone turns back.
        resize_history(page, portrait["height"], portrait["width"])
        resize_history(page, portrait["width"], portrait["height"])
        assert table.evaluate("s=>s.scrollLeft") == swiped
        table.evaluate("(s,x)=>s.scrollLeft=x",left)
    top = page.evaluate("scrollY")
    swipe(page, session, x, y-70, 0, 140)
    page.wait_for_function("top=>scrollY<top-50", arg=top, timeout=3000)
    assert table.evaluate("s=>s.scrollTop") == 0


def check_history_columns(page, table):
    # A short range (or the last page of a longer one) used to leave part of
    # Current or the average behind the sticky names, cutting off leading digits.
    portrait = page.viewport_size
    page.locator("#heat-filters summary").tap()
    for count, date in enumerate(page.evaluate("data.dates.slice(-12, -9)"), 1):
        page.locator("#heat-end").tap()
        page.select_option("#range-year", date[:4])
        page.locator(f'#range-months button[value="{date}"]').tap()
        expect(table.locator("thead .heatmap-history-column")).to_have_count(count)
        for width, height in [(320, 568), (390, 844)]:
            resize_history(page, width, height)
            assert table.evaluate("""s=>{
                const head=s.querySelector('thead tr'), edge=head.cells[0].getBoundingClientRect().right;
                const end=s.getBoundingClientRect().right;
                const labels=s.querySelectorAll('thead th, .heatmap-asof');
                if ([...labels].some(el=>el.scrollWidth>el.clientWidth+1)) return false;
                return [head, s.querySelector('.heatmap-row')].every(row=>{
                    const boxes=[...row.cells].slice(1).map(cell=>cell.getBoundingClientRect());
                    return Math.abs(boxes.at(-1).right-end)<1 &&
                        boxes.every(r=>r.width>0 && (r.right<=edge+1 || r.left>=edge-1));
                });
            }"""), (page.url, width, date)
    page.locator("#heat-reset").tap()
    page.locator(".filter-done").tap()
    resize_history(page, **portrait)
    check_latest_month(table)


def check_date_endpoints(page, activate):
    table = page.locator(".heatmap-scroll")
    activate(page.locator("#heat-filters summary"))

    def choose(side, date, label):
        activate(page.locator("#heat-" + side))
        page.select_option("#range-year", date[:4])
        activate(page.locator(f'#range-months button[value="{date}"]'))
        column = table.locator(f'thead .heatmap-history-column[title="{label}"]')
        expect(column).to_be_visible(timeout=15000)
        assert column.evaluate("""el=>{
            const s=el.closest('.heatmap-scroll'), box=el.getBoundingClientRect();
            return box.left>=s.querySelector('thead th').getBoundingClientRect().right-1 &&
                   box.right<=s.getBoundingClientRect().right+1;
        }"""), (page.url, side, date)

    # All three windows have twelve columns. An old swipe must not hide the
    # chosen endpoint behind the pinned names or off the right of the screen.
    table.evaluate("s=>s.scrollLeft=s.scrollWidth")
    choose("start", "2018-01", "Jan 2018")
    table.evaluate("s=>s.scrollLeft=0")
    choose("end", "2020-12", "Dec 2020")
    table.evaluate("s=>s.scrollLeft=0")
    activate(page.locator("#heat-reset"))
    activate(page.locator(".filter-done"))
    if page.viewport_size["width"] < 1024:
        check_latest_month(table)


def check_mobile_heatmap(page):
    session = page.context.new_cdp_session(page)
    table = page.locator(".heatmap-scroll")
    center = "e=>e.scrollIntoView({block:'center',behavior:'instant'})"
    portrait = page.viewport_size
    page.set_viewport_size({"width": 844, "height": 600})
    table.evaluate("e=>e.scrollIntoView({block:'start',behavior:'instant'})")
    cell = table.locator(".heatmap-row .heatmap-cell").first
    cell.tap()
    expect(table.locator(".mobile-reading div")).to_be_visible()
    page.set_viewport_size({"width": 844, "height": 390})
    table.evaluate("e=>e.scrollIntoView({block:'start',behavior:'instant'})")
    cell.tap()
    detail = page.locator("#heatmap-detail")
    expect(detail).to_have_text(cell.get_attribute("data-description"))
    expect(table.locator(".mobile-reading div")).to_be_in_viewport(ratio=1)
    expect(cell).to_be_in_viewport(ratio=1)
    check_page_scroll(page, session, table)

    page.set_viewport_size(portrait)
    expect(table.locator(".mobile-reading, .heatmap-picked")).to_have_count(0)
    table.evaluate("e=>e.scrollIntoView({block:'start',behavior:'instant'})")
    cell.tap()
    sibling = table.locator(".mobile-reading div")
    expect(sibling).to_be_in_viewport(ratio=1)
    expect(sibling).to_contain_text("2016–19 average")
    expect(table.locator(".heatmap-picked")).to_have_count(1)
    check_page_scroll(page, session, table)
    page.locator("#heat-filters summary").tap()
    start = page.locator("#heat-start")
    start.evaluate(center)
    session.send("Emulation.setPageScaleFactor", {"pageScaleFactor": 2})
    start.tap()
    picker = page.locator("#date-range-picker")
    expect(picker).to_be_visible()
    assert picker.evaluate("""panel=>{
        const v=visualViewport;
        return v.scale===2 && panel.scrollWidth<=panel.clientWidth &&
            [panel,...panel.querySelectorAll('button,select')].every(el=>{
                const r=el.getBoundingClientRect();
                return r.left>=v.offsetLeft && r.right<=v.offsetLeft+v.width &&
                       r.top>=v.offsetTop && r.bottom<=v.offsetTop+v.height;
            });
    }""")
    year = page.locator("#range-year")
    current = year.input_value()
    page.locator("#range-year-prev").tap()
    expect(year).to_have_value(str(int(current)-1))
    page.locator("#range-year-next").tap()
    expect(year).to_have_value(current)
    page.keyboard.press("Escape")
    session.send("Emulation.setPageScaleFactor", {"pageScaleFactor": 1})
    expect(page.locator("#heat-start")).to_be_visible()
    page.locator(".filter-done").tap()
    resize_history(page, 320, 568)
    page.locator('[data-heatmap-view="history"]').tap()
    expect(table.locator(".mobile-reading")).to_have_count(0)
    # Both orientations use the same compact layout, but the month widths change.
    check_latest_month(table)
    for width, height in [(568, 320), (320, 568), (portrait["width"], portrait["height"])]:
        resize_history(page, width, height)
        check_latest_month(table)
    check_page_scroll(page, session, table, history=True)
    check_history_columns(page, table)
    session.detach()


def check(browser, root, width, origin):
    touch = width < 640
    context = browser.new_context(viewport={"width": width, "height": 844},
                                  has_touch=touch, is_mobile=touch, service_workers="block")
    context.add_init_script("try {localStorage.setItem('skipgc','t')} catch {}")

    def respond(route):
        if route.request.url.startswith(origin):
            return route.continue_()
        route.abort()

    context.route("**/*", respond)
    context.route(re.compile(r"^https?://(?:[^/]+\.)?(?:gc\.zgo\.at|goatcounter\.com)(?:[:/]|$)", re.I),
                  lambda route: route.abort())
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))

    def activate(locator):
        locator.tap() if touch else locator.click()

    page.goto(origin)
    for stem in ("inflation", "spending", "labor"):
        if stem != "inflation":
            activate(page.locator(f'.dashboard-tabs a[href="{stem}.html"]'))
        page.locator(".heatmap-row:not([inert])").first.wait_for()
        expect(page.locator(".barometer-instrument[data-reading-ready]")).to_have_count(3, timeout=15000)
        if stem == "labor":
            for dial in page.locator(".inflation-barometer").all():
                period = dial.locator(".barometer-period").inner_text()
                assert period and period in dial.locator(".barometer-dial").get_attribute("aria-label")
        if touch:
            info=page.locator(".release-head .method-toggle")
            expect(info).to_have_accessible_name("How it works")
            activate(info)
            expect(info).to_have_attribute("aria-expanded","true")
            expect(page.locator(".barometer-method .method-intro")).to_be_visible()
            activate(info)
            expect(info).to_have_attribute("aria-expanded","false")
        expect(page.locator("#heatmap-rate-note")).to_be_hidden()
        help_control = page.locator('#heatmap-heading .method-toggle:visible, .heatmap-method > summary:visible')
        activate(help_control)
        expect(page.locator("#heatmap-rate-note")).to_be_visible()
        expect(page.locator(".heatmap-hint")).to_be_visible()
        activate(help_control)
        if not touch:
            page.locator(".heatmap-scroll").focus()
            page.keyboard.press("Shift+Tab")
            expect(page.locator(".skip-heatmap")).to_be_focused()
            page.keyboard.press("Enter")
            expect(page.locator("#after-heatmap")).to_be_focused()
            # Native focus scrolling must leave the measure visible under the sticky header.
            table = page.locator(".heatmap-scroll")
            table.evaluate("s=>s.scrollIntoView({block:'start'})")
            measures = table.locator(".measure-name")
            # Include the real/nominal selector partway through Real activity.
            start = measures.count()-1 if stem=="spending" else min(26, measures.count()-1)
            measures.nth(start).focus()
            visited_basis = False
            for _ in range(start):
                page.keyboard.press("Shift+Tab")
                assert table.evaluate("""async s=>{
                    // Data cells complete their focus scroll on the next frame.
                    await new Promise(requestAnimationFrame);
                    const el=document.activeElement, r=el.getBoundingClientRect();
                    return s.contains(el) && r.top>=s.querySelector('thead th').getBoundingClientRect().bottom-1 &&
                        el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
                }"""), (width, stem)
                if stem=="spending" and not visited_basis:
                    visited_basis = table.locator("select.manufacturing-basis:focus").count()>0
            if stem=="spending":
                assert visited_basis, "Manufacturing selector missing from keyboard navigation"
            table.evaluate("s=>s.scrollTop=0")
        if touch:
            check_mobile_heatmap(page)
            if stem == "labor":
                activate(page.locator("#heat-filters summary"))
                page.select_option("#labor-heatmap-family", "Unemployment")
                table = page.locator(".heatmap-scroll")
                check_latest_month(table)
                page.select_option("#labor-heatmap-family", "Overview")
                activate(page.locator(".filter-done"))
        check_date_endpoints(page, activate)
        if width < 1024:
            table = page.locator(".heatmap-scroll")
            # The definition and its links should stay beside the newest months.
            table.evaluate("s=>s.scrollLeft=s.scrollWidth")
            measure = table.locator(".heatmap-row .measure-name").first
            activate(measure)
            expect(table.locator(".brief-definition > p").first).to_be_visible()
            assert table.evaluate("""s=>{
                const left=s.getBoundingClientRect().left, right=left+s.clientWidth;
                return s.scrollLeft>0 && [...s.querySelectorAll('.brief-definition > *, .definition-meta a')].every(el=>{
                    const r=el.getBoundingClientRect();
                    return r.left>=left-1 && r.right<=right+1;
                });
            }"""), (width, stem)
            activate(measure)
            # A deliberate swipe away from the newest month must survive every
            # filter change, including ones that change the latest available month.
            table.evaluate("s=>s.scrollLeft=150")
            choices = [("#heatmap-sort", "importance"), ("#heatmap-importance", "1"),
                       ("#heatmap-sort", "release")]
            if stem == "inflation":
                choices.insert(1, ("#inflation-measure", "core"))
            if stem == "spending":
                choices.extend([("#heatmap-sort", "distance"),
                                ('select[aria-label="Heat map manufacturing values"]', "nominal")])
            if stem == "labor":
                choices.extend([("#labor-heatmap-family", "All"), ("#labor-heatmap-family", "Wages")])
            for selector, value in choices:
                left = table.evaluate("(s,y)=>{s.scrollTop=y;return s.scrollLeft}",
                                      380 if selector == "#inflation-measure" else 800)
                assert left > 0
                if touch:
                    assert table.evaluate("s=>s.scrollTop===0 && s.scrollHeight===s.clientHeight")
                else:
                    assert table.evaluate("s=>s.scrollTop") > 0
                if selector != "#inflation-measure" and not page.locator("#heat-filters").evaluate("e=>e.open"):
                    activate(page.locator("#heat-filters summary"))
                page.select_option(selector, value)
                if selector == "#inflation-measure":
                    expect(page.locator("#pce-nowcast-barometer .barometer-dial")).to_have_attribute(
                        "aria-label", re.compile(r"^Core PCE "))
                    assert table.evaluate("""s=>s.querySelector('.heatmap-row th').getBoundingClientRect().top
                        >= s.querySelector('thead th').getBoundingClientRect().bottom - 1"""), selector
                assert table.evaluate("s=>[s.scrollTop,s.scrollLeft]") == [0, left], selector
        if page.locator("#heat-filters").evaluate("e=>e.open"):
            activate(page.locator(".filter-done"))
        for extension in ("csv", "xlsx"):
            name = f"{stem}.{extension}"
            link = page.locator(f'.dashboard-downloads a[download][href*="/{name}?v="]')
            with page.expect_download(timeout=10000) as event:
                activate(link)
            saved = event.value
            assert saved.suggested_filename == name
            assert saved.path().read_bytes() == (root / name).read_bytes()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        assert not errors, errors
        print(width, stem, "passed")
    context.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--site", required=True, type=Path)
    parser.add_argument("--channel")
    args = parser.parse_args()
    root = args.site.resolve()
    if not (root / "dashboard-data-revision.txt").is_file() or (root / "automation").exists():
        parser.error("Use the packaged site directory")
    handler = partial(DashboardFiles, directory=str(root))
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server, sync_playwright() as pw:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            browser = pw.chromium.launch(channel=args.channel)
            for width in (390, 880, 1366):
                check(browser, root, width, f"http://127.0.0.1:{server.server_port}/")
            browser.close()
        finally:
            server.shutdown()
