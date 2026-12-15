"""Publish the existing public ISMI and supply/demand releases under EconHeatmap."""
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path, PurePosixPath
import re
from urllib.request import Request, urlopen

BASE = "https://econheatmap.org/"
APPS = {
    "ismi": ("https://adamshap.github.io/ismi-webapp/", "ism_webapp.html"),
    "supply-demand": ("https://adamshap.github.io/supply-demand-webapp/", "supply_demand_webapp.html"),
}


def fetch(url):
    request = Request(url, headers={"Cache-Control": "no-cache", "User-Agent": "EconHeatmap publisher"})
    with urlopen(request, timeout=45) as response:
        return response.read()


def release(slug):
    source, page = APPS[slug]
    manifest = json.loads(fetch(source + "data-manifest.json"))
    html = fetch(source + page)
    return manifest, html


def identity(manifest, html):
    return {"version": manifest["version"], "html_sha256": hashlib.sha256(html).hexdigest()}


def public_html(raw):
    html = raw.decode("utf-8")
    if 'class="dashboard-brand"' not in html:
        html = html.replace('<div class="dashboard-navigation">',
                            '<div class="dashboard-navigation">\n'
                            '            <a class="dashboard-brand" href="https://econheatmap.org/" '
                            'aria-label="EconHeatmap home">EconHeatmap</a>', 1)
    for slug, (source, page) in APPS.items():
        html = html.replace(source + page, BASE + slug + "/")
        html = html.replace(source, BASE + slug + "/")
    html = html.replace("https://adamshap.github.io/data-dashboard/", BASE)
    html = re.sub(r'(<meta property="og:site_name" content=")[^"]*', r'\g<1>EconHeatmap', html)
    if '</head>' in html and 'assets/about.js' not in html:
        def site_asset(name):
            content = (Path(__file__).resolve().parents[1] / "assets" / name).read_bytes()
            return f"/assets/{name}?v={hashlib.sha256(content).hexdigest()[:12]}"

        html = html.replace(BASE + "assets/dashboard-shell.css", site_asset("dashboard-shell.css"))
        html = html.replace('<head>', '<head><link rel="preload" href="/assets/source-sans-3.woff2" '
                                      'as="font" type="font/woff2" crossorigin>', 1)
        html = re.sub(r'(<nav class="dashboard-related"[^>]*>.*?)(</nav>)',
                      r'\1<button type="button" id="about-toggle" aria-expanded="false" aria-controls="econ-about">About</button>\2', html, count=1, flags=re.S)
        html = html.replace('</head>', f'<link rel="stylesheet" href="{site_asset("about.css")}">'
                            f'<script src="{site_asset("about.js")}" defer></script></head>', 1)
    return html


def stage(output):
    published = {}
    for slug, (source, page) in APPS.items():
        manifest, raw = release(slug)
        target = output / slug
        target.mkdir(parents=True, exist_ok=True)
        files = {}
        for name, snapshot in manifest["files"].items():
            # Only the public release's own relative files belong in this site.
            for path in (name, snapshot):
                parsed = PurePosixPath(path)
                if parsed.is_absolute() or ".." in parsed.parts or ":" in path or "\\" in path:
                    raise ValueError("Invalid companion release path")
            files[snapshot] = snapshot
            files[name] = snapshot
        files["preview.png"] = "preview.png?v=" + manifest["version"]

        def copy(item):
            destination, resource = item
            path = target / destination
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(fetch(source + resource))

        with ThreadPoolExecutor(max_workers=6) as pool:
            list(pool.map(copy, files.items()))
        html = public_html(raw)
        (target / "index.html").write_text(html, encoding="utf-8")
        (target / page).write_text(html, encoding="utf-8")
        (target / "data-manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
        if slug == "ismi":
            (target / "analytics-preferences.html").write_bytes(fetch(source + "analytics-preferences.html"))
        published[slug] = identity(manifest, raw)
    (output / "companion-dashboards.json").write_text(json.dumps(published), encoding="utf-8")
    return published


def needs_publish():
    try:
        current = json.loads(fetch(BASE + "companion-dashboards.json"))
    except Exception:
        return True
    return any(current.get(slug) != identity(*release(slug)) for slug in APPS)


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    stage(parser.parse_args().output)
