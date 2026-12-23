"""Compare live chart data against the exact revision used to build the site."""
import gzip
import json
import math
import os
import re
import time
from datetime import datetime
from pathlib import Path
from urllib.request import urlopen

from playwright.sync_api import sync_playwright, expect
from pce_companions import GROUPS

BASE = "https://econheatmap.org/"
READ = """async ([prefix, rows]) => {
    const manifest = await (await fetch(prefix+'manifest.json?v='+Date.now(),
                                       {cache:'no-store'})).json();
    const snapshot = await window.DashboardData.load(manifest, prefix, [...new Set(rows.map(r=>r[0]))]);
    return rows.map(([id, field, month]) => {
        const i = snapshot.dates.indexOf(month);
        const item = snapshot.series.find(s => s.id === id);
        const values = field === 'levels' ? item?.levels : item?.rates?.[field];
        if (i < 0 || !Number.isFinite(values?.[i])) throw Error(id+' missing '+field+' '+month);
        return values[i];
    });
}"""


def verify(page, prefix, source, columns):
    series = {s["id"]: s for s in source["series"]}
    queries, expected = [], []
    for key, field in columns:
        item = series[key]
        month = item["through"]
        i = source["dates"].index(month)
        values = item["levels"] if field == "levels" else item["rates"][field]
        queries.append([key, field, month])
        expected.append(values[i])
    actual = page.evaluate(READ, [prefix, queries])
    for query, value, target in zip(queries, actual, expected, strict=True):
        if target is None or not math.isclose(value, target, abs_tol=1e-6, rel_tol=0):
            raise ValueError(f"{query}: live {value}, expected {target}")
    print(prefix or "Inflation", len(queries), "verified values", sorted({r[2] for r in queries}))


def check(page, data, detail, spending, labor):
    month = data["bea_through"]
    series = {s["id"]: s for s in data["series"]}
    page.goto(BASE, wait_until="domcontentloaded")
    page.wait_for_function("!!window.DashboardData")
    date = datetime.strptime(month, "%Y-%m")
    next_month = datetime(date.year + date.month//12, date.month%12+1, 1)
    expect(page.locator("#pce-nowcast-barometer .barometer-period")).to_have_text(
        next_month.strftime("%B %Y"), timeout=30000)
    columns = [(key, field) for key in ["headline", "core", "goods", "services", "cpi", "core_cpi"]
               for field in ["monthly", "year"] if series[key]["rates"][field][
                   data["dates"].index(series[key]["through"])] is not None]
    columns += [(key, "reported") for key in ("ismi", "ismi_core_pce", "ismi_cpi", "ismi_core_cpi", "exp_bie")]
    columns += [(key, field) for key in GROUPS["supply-demand-webapp"] for field in ("monthly", "year")]
    columns += [(key, "year") for key in ("sticky_cpi", "flexible_cpi", "core_sticky_cpi", "core_flexible_cpi")]
    columns += [(key, "year") for key in ("cyclical_pce", "acyclical_pce",
                                           "pce_contrib_cyclical", "pce_contrib_acyclical")]
    verify(page, "", data, columns)
    page.goto(BASE + "chart-genie.html", wait_until="domcontentloaded")
    page.wait_for_function("!!window.DashboardData")
    detail_ids = ["pce_detail_price_1", "pce_detail_price_374", "pce_detail_price_115"]
    verify(page, "pce-detail-", detail, [(key, "levels") for key in detail_ids])
    for path, snapshot, checks in [
        ("spending", spending, [(s["id"], "levels") for s in spending["series"]
                                if "household spending" in s["source"].lower()] + [("gdpnow_atlanta", "reported")]),
        ("labor", labor, [("payems", "reported"), ("unrate", "reported")]),
    ]:
        page.goto(BASE + path + ".html", wait_until="domcontentloaded")
        page.wait_for_function("!!window.DashboardData")
        verify(page, path + "-", snapshot, checks)
    for slug, badge, canvas, keys in [
        ("ismi", "#dataThrough", "timeSeriesChart", ["ismi"]),
        ("supply-demand", "#dataThroughBadge", "mainChart",
         ["demand_headline_pce", "ambiguous_headline_pce", "supply_headline_pce"]),
    ]:
        page.goto(BASE + slug + "/", wait_until="domcontentloaded")
        page.wait_for_function("""id => window.Chart?.getChart(document.getElementById(id))
            ?.data.datasets.some(d=>d.data.some(p=>Number.isFinite(p)||Number.isFinite(p?.y)))""",
                               arg=canvas, timeout=60000)
        if all(series[key]["through"] == month for key in keys):
            expect(page.locator(badge)).to_contain_text(date.strftime("%B %Y"), timeout=30000)
            points = page.evaluate("""id=>Chart.getChart(document.getElementById(id)).data.datasets
                .map(d=>d.data.at(-1))""", canvas)
            for key, point in zip(keys, points, strict=True):
                field = "reported" if key == "ismi" else "year"
                target = series[key]["rates"][field][data["dates"].index(month)]
                if point["x"][:7] != month or not math.isclose(point["y"], target, abs_tol=1e-6):
                    raise ValueError(f"{key}: plotted {point}, expected {month} {target}")
        else:
            print(f"::warning::{slug} heat map awaiting {month}")
        print(slug, page.locator(badge).text_content(), flush=True)


if __name__ == "__main__":
    source = json.loads(Path("data.json").read_bytes())
    detail = json.loads(gzip.decompress(Path("pce-detail-data.json.gz").read_bytes()))
    spending = json.loads(Path("spending-data.json").read_bytes())
    labor = json.loads(Path("labor-data.json").read_bytes())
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
            context.add_init_script("try {localStorage.setItem('skipgc','t')} catch {}")
            context.route(re.compile(r"^https?://(?:[^/]+\.)?(?:gc\.zgo\.at|goatcounter\.com)(?:[:/]|$)"),
                          lambda route: route.abort())
            check(context.new_page(), source, detail, spending, labor)
            context.close()
        browser.close()
