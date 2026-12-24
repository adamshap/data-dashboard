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
            activate(page.locator('[data-heatmap-view="history"]'))
        if width < 1024:
            table = page.locator(".heatmap-scroll")
            if not touch:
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
                assert left > 0 and table.evaluate("s=>s.scrollTop") > 0
                page.select_option(selector, value)
                if selector == "#inflation-measure":
                    expect(page.locator("#pce-nowcast-barometer .barometer-dial")).to_have_attribute(
                        "aria-label", re.compile(r"^Core PCE "))
                    assert table.evaluate("""s=>s.querySelector('.heatmap-row th').getBoundingClientRect().top
                        >= s.querySelector('thead th').getBoundingClientRect().bottom - 1"""), selector
                assert table.evaluate("s=>[s.scrollTop,s.scrollLeft]") == [0, left], selector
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
