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
    def test_every_derived_measure_retries_independently(self):
        from source_status import pce_derived_pending, PCE_CONTRIBUTIONS, PCE_BREADTH_IDS, PCE_EXCLUSION_IDS
        pce = {k:dict(through='2026-10', source_release_date='2026-11-25')
               for k in (*PCE_CONTRIBUTIONS,*PCE_BREADTH_IDS,*PCE_EXCLUSION_IDS)}
        self.assertFalse(pce_derived_pending(pce,'2026-10','2026-11-25'))
        for k in pce:
            self.assertTrue(pce_derived_pending({**pce,k:dict(through='2026-10')},'2026-10','2026-11-25'))
        cpi = {k:dict(through='2026-11') for k in CONTRIBUTION_IDS}
        for k in cpi:
            self.assertTrue(cpi_contributions_needs_refresh({**cpi,k:dict(through='2026-10')},'2026-11'))
        prices = {k:dict(through='2026-11') for k in CPI_IDS}
        prices['cpi_breadth_raw_ge3'].update(through='2026-09',source_as_of='2026-11')
        self.assertTrue(cpi_needs_refresh(prices,'2026-11'))

    def test_breadth_bulk_outage_uses_exact_month_and_ids(self):
        from tempfile import TemporaryDirectory
        from unittest.mock import patch
        import pandas as pd
        import inflation_breadth as ib
        import cpi_detail
        def offline(url):
            raise PermissionError('403')
        with TemporaryDirectory() as tmp, patch.object(ib,'ROOT',Path(tmp)):
            path=Path(tmp)/'automation/cpi-breadth-prices.csv.gz'
            path.parent.mkdir()
            codes=['CUUR0000'+c for c in ib.cpi_categories().item_code]
            pd.DataFrame(100.,index=['2026-10'],columns=codes).to_csv(path)
            with patch.object(cpi_detail,'latest_api_points',return_value={}) as api:
                with self.assertRaises(ValueError):
                    ib.cpi_prices(offline,'2026-11')
                api.assert_called_once_with(set(codes),'2026-11')
                api.return_value={key:101. for key in codes}
                result=ib.cpi_prices(offline,'2026-11')
                self.assertTrue((result.iloc[-1]==101).all())
                self.assertEqual(str(result.index[-1]),'2026-11')
                api.reset_mock()
                ib.cpi_prices(offline,'2026-11')
                api.assert_not_called()

    def test_cpi_comparable_basket(self):
        import pandas as pd
        from inflation_breadth import cpi_categories, cpi_breadth_items
        p=pd.DataFrame(100.,index=pd.period_range('2025-09','2026-11',freq='M'),
                       columns=cpi_categories().item_code.tolist())
        w=p.copy()
        p.loc['2025-10']=float('nan')
        p.loc['2025-11','SETE']=float('nan')
        p.iloc[-1,0]=104
        w.iloc[-1,0]=200
        rows={s['id']:s for s in cpi_breadth_items(p,w,'2026-11')}
        for item in rows.values():
            self.assertEqual(item['through'],'2026-11')
            self.assertTrue(pd.isna(item['_rates']['reported'].iloc[-2]))
        self.assertAlmostEqual(rows['cpi_breadth_raw_ge3']['_rates']['reported'].iloc[-1],100/63)
        self.assertAlmostEqual(rows['cpi_breadth_weighted_ge4']['_rates']['reported'].iloc[-1],200/64)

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
