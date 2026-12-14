import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import companion_dashboards as companions


class CompanionReleases(unittest.TestCase):
    def test_companion_brand_is_a_single_home_link(self):
        raw = b'<div class="dashboard-navigation"><nav class="dashboard-tabs"></nav></div>'
        html = companions.public_html(raw)
        self.assertIn('class="dashboard-brand" href="https://econheatmap.org/"', html)
        self.assertLess(html.index('dashboard-brand'), html.index('dashboard-tabs'))
        self.assertEqual(companions.public_html(html.encode()).count('class="dashboard-brand"'), 1)

    def test_routes_and_release_files_stay_together(self):
        sources = {}
        for slug, (base, page) in companions.APPS.items():
            manifest = {"version": slug + "-release", "files": {"series.csv": "data/release/series.csv"}}
            sources[base + "data-manifest.json"] = json.dumps(manifest).encode()
            sources[base + page] = (f'<meta property="og:url" content="{base}{page}">'
                                    '<meta property="og:site_name" content="Old site">'
                                    '<a href="https://adamshap.github.io/data-dashboard/">Inflation</a>').encode()
            sources[base + "data/release/series.csv"] = b"date,value\n2026-11,1.5\n"
            sources[base + "preview.png?v=" + manifest["version"]] = b"preview"
            sources[base + "analytics-preferences.html"] = b"preferences"
        with TemporaryDirectory() as directory, patch.object(companions, "fetch", side_effect=sources.__getitem__):
            output = Path(directory)
            companions.stage(output)
            for slug in companions.APPS:
                folder = output / slug
                self.assertEqual((folder / "series.csv").read_bytes(), (folder / "data/release/series.csv").read_bytes())
                html = (folder / "index.html").read_text()
                self.assertIn(f'https://econheatmap.org/{slug}/', html)
                self.assertNotIn("adamshap.github.io", html)
                self.assertIn('content="EconHeatmap"', html)
            current = (output / "companion-dashboards.json").read_bytes()
            sources[companions.BASE + "companion-dashboards.json"] = current
            self.assertFalse(companions.needs_publish())
            base, page = companions.APPS["ismi"]
            sources[base + page] += b"<!-- new interface -->"
            self.assertTrue(companions.needs_publish())

    def test_missing_publication_is_retried(self):
        with patch.object(companions, "fetch", side_effect=OSError("temporarily unavailable")):
            self.assertTrue(companions.needs_publish())


if __name__ == "__main__":
    unittest.main()
