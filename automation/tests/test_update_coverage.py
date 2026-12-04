"""Guard against a displayed series being omitted from automatic updates."""
import json
from pathlib import Path
import sys
import unittest
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from update_all import EXTRA_IDS,PCE_EXTRA_IDS,ROOT
from market_rents import IDS as RENT_IDS
from cpi_contributions import IDS as CONTRIBUTION_IDS
from update import SERIES
from broad_indicators import BROAD_IDS
from expectations import EXPECTATION_IDS
from source_status import CPI_IDS,cpi_needs_refresh,cpi_contributions_needs_refresh,PPI_IDS,IMPORT_IDS,producer_import_needs_refresh

class UpdateCoverageTests(unittest.TestCase):
    def test_every_published_series_has_an_updater(self):
        data=json.loads((ROOT/'data.json').read_text(encoding='utf-8'))
        self.assertEqual({s['id'] for s in data['series']},{s[0] for s in SERIES}|{'trimmed'}|EXTRA_IDS)
        self.assertEqual(CPI_IDS,EXTRA_IDS-PCE_EXTRA_IDS-set(EXPECTATION_IDS)-PPI_IDS-IMPORT_IDS-set(BROAD_IDS)-RENT_IDS-set(CONTRIBUTION_IDS))

    def test_contributions_retry_when_behind_the_bls_indexes(self):
        series = {key: {'through': '2026-10'} for key in CONTRIBUTION_IDS}
        self.assertFalse(cpi_contributions_needs_refresh(series, '2026-10'))
        self.assertTrue(cpi_contributions_needs_refresh(series, '2026-11'))
        self.assertTrue(cpi_contributions_needs_refresh({}, '2026-10'))

    def test_producer_import_sources_retry_independently(self):
        series={key:{'through':'2026-10'} for key in PPI_IDS|IMPORT_IDS}
        self.assertFalse(producer_import_needs_refresh(series,'2026-10'))
        for key in series:
            with self.subTest(series=key):
                lagged={**series,key:{'through':'2026-09'}}
                self.assertTrue(producer_import_needs_refresh(lagged,'2026-10'))
                self.assertTrue(producer_import_needs_refresh({k:v for k,v in series.items() if k!=key},'2026-10'))

    def test_each_cpi_series_can_trigger_an_independent_retry(self):
        series={key:{'through':'2026-10'} for key in CPI_IDS}
        self.assertFalse(cpi_needs_refresh(series,'2026-10'))
        for key in CPI_IDS:
            with self.subTest(series=key):
                lagged={**series,key:{'through':'2026-09'}}
                self.assertTrue(cpi_needs_refresh(lagged,'2026-10'))
                self.assertTrue(cpi_needs_refresh({k:v for k,v in series.items() if k!=key},'2026-10'))
