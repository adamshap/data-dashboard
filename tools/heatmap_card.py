"""Render the homepage share card from the release's staged, public heat map."""
import base64
import hashlib
import json
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright


def render(site):
    index = (site / "index.html").read_text(encoding="utf8")
    table = index[index.index('<table id="heatmap-table"'):]
    table = table[:table.index("</table>") + len("</table>")]
    report_path = site / "preview-release.json"
    report = json.loads(report_path.read_bytes())
    template = Path(__file__).with_suffix(".html").read_text(encoding="utf8")
    font = base64.b64encode((site / "assets/source-sans-3.woff2").read_bytes()).decode()
    logo = (site / "assets/favicon.svg").read_text(encoding="utf8")
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")
        page = browser.new_page(viewport={"width": 1200, "height": 630})
        page.route("**/*", lambda route: route.abort())
        page.set_content(template.replace("FONT_DATA", font).replace("LOGO_SVG", logo)
                         .replace("HEATMAP_TABLE", table))
        labels = page.evaluate("through => drawCard(through)", report["data_through"])
        page.evaluate("document.fonts.ready")
        if page.evaluate("document.body.scrollHeight > 630 || document.body.scrollWidth > 1200"):
            raise ValueError("Share card overflow")
        png = page.screenshot()
        browser.close()

    name = "preview-" + hashlib.sha256(png).hexdigest()[:20] + ".png"
    (site / name).write_bytes(png)
    (site / "preview.png").write_bytes(png)
    for filename in ("index.html", "chart-genie.html"):
        path = site / filename
        html = path.read_text(encoding="utf8")
        old = "https://econheatmap.org/" + report["image"]
        if html.count(old) < 3:
            raise ValueError(f"Missing sharing metadata in {filename}")
        path.write_text(html.replace(old, "https://econheatmap.org/" + name), encoding="utf8")
    report.update(image=name, series=labels)
    report_path.write_text(json.dumps(report) + "\n", encoding="utf8")
    print(name, report["data_through"])


if __name__ == "__main__":
    render(Path(sys.argv[1]))
