"""Verify published series using the same browser loader as interactive charts."""
import json
from datetime import datetime
from pathlib import Path
from urllib.request import urlopen
import time
import os
from playwright.sync_api import sync_playwright, expect
from pce_companions import GROUPS

BASE = "https://econheatmap.org/"
READ = """async ([prefix, ids, month]) => {
    const manifest = await (await fetch(prefix+'manifest.json?v='+Date.now(),
                                       {cache:'no-store'})).json();
    const snapshot = await window.DashboardData.load(manifest, prefix, ids);
    const i = snapshot.dates.indexOf(month);
    if (i < 0) throw Error(prefix+' missing '+month);
    return ids.map(id => {
        const item = snapshot.series.find(s => s.id === id);
        const value = prefix ? item?.levels?.[i] :
            item?.rates?.[id === 'ismi' ? 'reported' : 'monthly']?.[i];
        if (!Number.isFinite(value)) throw Error(id+' missing '+month);
        return [id, value];
    });
}"""


def check(page, data):
    month = data["bea_through"]
    groups = {s["id"]: s["through"] for s in data["series"] if "through" in s}
    page.goto(BASE, wait_until="domcontentloaded")
    page.wait_for_function("!!window.DashboardData")
    print("Nowcast", page.locator("#pce-nowcast-barometer .barometer-period").inner_text())
    ids = ["headline", "core"] + [key for keys in GROUPS.values() for key in keys
                                  if groups[key] == month]
    print("Heat map", month, page.evaluate(READ, ["", ids, month]))
    page.goto(BASE + "chart-genie.html", wait_until="domcontentloaded")
    page.wait_for_function("!!window.DashboardData")
    detail = ["pce_detail_price_1", "pce_detail_price_374", "pce_detail_price_115"]
    print("Chart Genie", month, page.evaluate(READ, ["pce-detail-", detail, month]))
    for slug, badge, canvas, key in [
        ("ismi", "#dataThrough", "timeSeriesChart", "ismi"),
        ("supply-demand", "#dataThroughBadge", "mainChart", "supply_headline_pce"),
    ]:
        page.goto(BASE + slug + "/", wait_until="domcontentloaded")
        page.wait_for_function("""id => window.Chart?.getChart(document.getElementById(id))
            ?.data.datasets.some(d=>d.data.some(p=>Number.isFinite(p)||Number.isFinite(p?.y)))""",
                               arg=canvas, timeout=60000)
        if groups[key] == month:
            expect(page.locator(badge)).to_contain_text(
                datetime.strptime(month, "%Y-%m").strftime("%B %Y"), timeout=30000)
        else:
            print(f"::warning::{key} heat map through {groups[key]}, waiting for {month}")
        print(slug, page.locator(badge).text_content(), flush=True)


if __name__ == "__main__":
    source = json.loads(Path("data.json").read_bytes())
    with urlopen(BASE + f"release-revision.txt?v={time.time_ns()}", timeout=20) as response:
        marker = response.read().decode().strip()
    print("Live release", marker, flush=True)
    if marker.split() != [os.environ["EXPECTED_RELEASE"], os.environ["SOURCE_SHA"]]:
        raise RuntimeError("Live release differs from the verified build")
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")
        for width in (1280, 390):
            print("Viewport", width, flush=True)
            context = browser.new_context(viewport={"width": width, "height": 850})
            context.add_init_script("localStorage.setItem('skipgc','t')")
            context.route("**/*goatcounter*", lambda route: route.abort())
            context.route("**/*gc.zgo.at*", lambda route: route.abort())
            check(context.new_page(), source)
            context.close()
        browser.close()
