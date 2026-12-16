"""Give the browser real heat-map rows to paint during dashboard navigation.

Run after package_site.py against the same immutable release. Use the dashboard
renderer itself so a preview never has a second set of formulas, labels or colors.
"""
import argparse
import mimetypes
from pathlib import Path
from urllib.parse import unquote, urlsplit

from playwright.sync_api import sync_playwright

ORIGIN = "https://dashboard.invalid/"
PAGES = ("index.html", "spending.html", "labor.html")

# Include enough rows for a tall laptop. The normal synchronous render replaces
# these rows and the header together, with live events and the full data set.
PREVIEW = """() => {
  const table = document.getElementById("heatmap-table");
  const rows = [...table.tBodies[0].rows].slice(0, 26);
  if (!rows.length || !table.tHead.rows.length) throw Error("Missing heat map");
  const body = document.createElement("tbody");
  for (const row of rows) {
    const copy = row.cloneNode(true);
    copy.inert = true;
    // Keep only visual attributes. No duplicated tooltips or inactive tab stops.
    for (const el of copy.querySelectorAll("button,select")) {
      for (const attr of el.getAttributeNames()) {
        if (!["class","style","type"].includes(attr)) el.removeAttribute(attr);
      }
    }
    body.append(copy);
  }
  return {
    grouped: table.classList.contains("heatmap-grouped"),
    head: table.tHead.innerHTML,
    rows: body.innerHTML,
    scale: document.getElementById("heatmap-color-scale").outerHTML
  };
}"""


def stage(root, channel):
    root = root.resolve()

    def serve(route):
        url = urlsplit(route.request.url)
        path = (root / unquote(url.path).lstrip("/")).resolve()
        if url.hostname != "dashboard.invalid" or not path.is_relative_to(root) or not path.is_file():
            route.abort()
            return
        route.fulfill(path=path, content_type=mimetypes.guess_type(path.name)[0] or "application/octet-stream")

    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel=channel)
        page = browser.new_page(viewport={"width": 1366, "height": 900})
        page.route("**/*", serve)
        page.add_init_script("localStorage.setItem('skipgc','t')")
        for name in PAGES:
            page.goto(ORIGIN + name, wait_until="domcontentloaded")
            page.wait_for_selector("#heatmap-body .heatmap-row:not([inert])")
            preview = page.evaluate(PREVIEW)
            file = root / name
            html = file.read_text(encoding="utf-8")
            # The current-view rules apply only on small screens. Live controls
            # switch these classes to the selected view when the data arrives.
            classes = "heatmap-current-view" + (" heatmap-grouped" if preview["grouped"] else "")
            for old, new in (
                ('<table id="heatmap-table">', f'<table id="heatmap-table" class="{classes}">'),
                ('<thead id="heatmap-head"></thead>', '<thead id="heatmap-head">' + preview["head"] + '</thead>'),
                ('<tbody id="heatmap-body"></tbody>', '<tbody id="heatmap-body">' + preview["rows"] + '</tbody>'),
                ('<i id="heatmap-color-scale" aria-hidden="true"></i>', preview["scale"]),
            ):
                if html.count(old) != 1:
                    raise ValueError(f"Unexpected heat-map markup in {name}: {old}")
                html = html.replace(old, new)
            file.write_text(html, encoding="utf-8")
        browser.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--site", type=Path, required=True)
    parser.add_argument("--channel", default="chrome")
    args = parser.parse_args()
    stage(args.site, args.channel)
