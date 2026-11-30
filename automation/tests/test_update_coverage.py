"""Guard against a displayed series being omitted from automatic updates."""
import json
from pathlib import Path
import sys
import unittest
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from update_all import EXTRA_IDS,PCE_EXTRA_IDS,ROOT
from update import SERIES
from expectations import EXPECTATION_IDS
from source_status import CPI_IDS,cpi_needs_refresh

class UpdateCoverageTests(unittest.TestCase):
    def test_every_published_series_has_an_updater(self):
        data=json.loads((ROOT/'data.json').read_text(encoding='utf-8'))
        self.assertEqual({s['id'] for s in data['series']},{s[0] for s in SERIES}|{'trimmed'}|EXTRA_IDS)
        self.assertEqual(CPI_IDS,EXTRA_IDS-PCE_EXTRA_IDS-set(EXPECTATION_IDS))

    def test_each_cpi_series_can_trigger_an_independent_retry(self):
        series={key:{'through':'2026-10'} for key in CPI_IDS}
        self.assertFalse(cpi_needs_refresh(series,'2026-10'))
        for key in CPI_IDS:
            with self.subTest(series=key):
                lagged={**series,key:{'through':'2026-09'}}
                self.assertTrue(cpi_needs_refresh(lagged,'2026-10'))
                self.assertTrue(cpi_needs_refresh({k:v for k,v in series.items() if k!=key},'2026-10'))
