from io import BytesIO
from pathlib import Path
import sys
import unittest
from unittest.mock import call, patch
import tempfile
import json
import pandas as pd
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from update_all import monthly_rates,parse_bls,parse_median_cpi,parse_median_pce,parse_atlanta,parse_sf,parse_supply_demand,parse_nonhousing_pce,BLS_SPECS
from source_status import sf_needs_refresh,sd_needs_refresh,SD_IDS,SF_CONTRIBUTION_IDS
import update_all

class ExtraTests(unittest.TestCase):
    def test_inflation_fred_download_retries_with_bounded_timeouts(self):
        with patch('fred_download.request.urlopen', side_effect=[TimeoutError(), BytesIO(b'data')]) as download, \
             patch('fred_download.sleep') as delay:
            self.assertEqual(update_all.fetch(update_all.RECESSION_URL), b'data')
        self.assertEqual([item.kwargs['timeout'] for item in download.call_args_list], [30, 30])
        self.assertEqual(delay.call_args_list, [call(5)])

    def test_supply_demand_contributions_and_annualization(self):
        f=pd.DataFrame({'date':['2026m9','2026m10']})
        for scope in ('hdln','core'):
            for prefix in ('sup','dem','amb'):
                f[f'{prefix}_{scope}_mom']=[.3,-.1]
                f[f'{prefix}_{scope}_yoy']=[1.4,1.2]
        items=parse_supply_demand(f.to_csv(index=False).encode())
        self.assertEqual(len(items),6)
        self.assertEqual({s['id'] for s in items},set(SD_IDS))
        for s in items:
            self.assertEqual(s['family'],'PCE')
            self.assertEqual(s['unit'],'pp')
            self.assertAlmostEqual(s['_rates']['annualized'].iloc[-1],-1.2)
            self.assertEqual(s['_rates']['year'].iloc[-1],1.2)
            self.assertTrue(s['_rates']['three'].isna().all())
        f.loc[1,'date']='2026m11'
        with self.assertRaisesRegex(ValueError,'gaps or duplicates'):
            parse_supply_demand(f.to_csv(index=False).encode())

    def test_supply_demand_retries_independently(self):
        s={key:{'through':'2026-10'} for key in SD_IDS}
        self.assertFalse(sd_needs_refresh(s,'2026-10'))
        s['supply_core_pce']['through']='2026-09'
        self.assertTrue(sd_needs_refresh(s,'2026-10'))
        self.assertTrue(sd_needs_refresh({},'2026-10'))

    def test_bea_refresh_preserves_existing_cpi_even_when_unchanged(self):
        original=json.loads((update_all.ROOT/'data.json').read_text(encoding='utf-8'))
        original['cpi_through']=next(row['through'] for row in original['series'] if row['id']=='cpi')
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            (root/'data.json').write_text(json.dumps(original),encoding='utf-8')
            saved=(root/'data.json').read_bytes()
            (root/'inflation.xlsx').write_bytes((update_all.ROOT/'inflation.xlsx').read_bytes())
            def refresh(force):
                interim={**original,'series':[s for s in original['series'] if s['id'] not in update_all.EXTRA_IDS]}
                (root/'data.json').write_text(json.dumps(interim),encoding='utf-8')
            # Zillow's posting date comes from a separate HTTP response header.
            # Simulate the same outage there so a real timestamp cannot change the fixture.
            with (
                patch.object(update_all, 'ROOT', root),
                patch.object(update_all.update, 'run', side_effect=refresh),
                patch.object(update_all, 'fetch', side_effect=OSError('temporary source outage')),
                patch.object(update_all, 'direct_bls_prices', side_effect=OSError('temporary source outage')),
                patch('urllib.request.urlopen', side_effect=OSError('temporary source outage')),
            ):
                # Even if every extra source fails after a PCE refresh, keep
                # the exact complete snapshot and report the failure for retry.
                with self.assertRaisesRegex(RuntimeError,'temporary source outage'):
                    update_all.run(True)
            result=json.loads((root/'data.json').read_text(encoding='utf-8'))
            self.assertEqual(len(result['series']),len(original['series']))
            self.assertEqual((root/'data.json').read_bytes(),saved)
            self.assertEqual(next(s for s in result['series'] if s['id']=='sticky_cpi')['rates'],next(s for s in original['series'] if s['id']=='sticky_cpi')['rates'])
            self.assertEqual(next(s for s in result['series'] if s['id']=='cyclical_pce')['rates'],next(s for s in original['series'] if s['id']=='cyclical_pce')['rates'])

    def sf_workbook(self,dates=(' 2026m9','2026m10')):
        f=pd.DataFrame({'time_month':dates,'Cyclical core PCE inflation (y/y)':[3.19,3.54],
            'Acyclical core PCE inflation (y/y)':[3.2,3.18],
            'Cyclical core PCE inflation (m/m, ar)':[4.06,5.5],
            'Acyclical core PCE inflation (m/m, ar)':[3.96,2.38],
            'Cyclical core PCE contribution (y/y)':[1.23,1.37],
            'Ayclical core PCE contribution (y/y)':[1.98,1.94],
            'Cyclical core PCE contribution (m/m, ar)':[1.57,2.09],
            'Ayclical core PCE contribution (m/m, ar)':[2.46,1.44]})
        b=BytesIO();f.to_excel(b,sheet_name='Data',index=False);return b.getvalue()

    def test_sf_rates_not_contributions_or_monthly_fractions(self):
        cyc,acyc,cyc_part,acyc_part=parse_sf(self.sf_workbook())
        self.assertEqual(cyc['family'],'PCE')
        self.assertEqual(cyc['through'],'2026-10')
        self.assertEqual(cyc['_rates']['year'].iloc[-1],3.54)
        self.assertEqual(acyc['_rates']['annualized'].iloc[-1],2.38)
        self.assertAlmostEqual(cyc['_rates']['monthly'].iloc[-1],((1.055)**(1/12)-1)*100)
        self.assertTrue(cyc['_rates']['three'].isna().all())
        self.assertTrue(cyc['_rates']['six'].isna().all())
        self.assertEqual({cyc_part['id'],acyc_part['id']},set(SF_CONTRIBUTION_IDS))
        self.assertEqual(cyc_part['_rates']['year'].iloc[-1],1.37)
        self.assertEqual(acyc_part['_rates']['annualized'].iloc[-1],1.44)
        self.assertEqual(set(acyc_part['_rates']),{'year','annualized'})
        self.assertTrue(acyc_part['picker_only'])

    def test_sf_date_gap_rejected(self):
        with self.assertRaisesRegex(ValueError,'gaps or duplicates'):
            parse_sf(self.sf_workbook(('2026m8','2026m10')))

    def test_sf_retries_after_bea_has_already_updated(self):
        series={'cyclical_pce':{'through':'2026-09'},'acyclical_pce':{'through':'2026-09'}}
        self.assertTrue(sf_needs_refresh(series,'2026-10'))
        series['cyclical_pce']['through']='2026-10'
        self.assertTrue(sf_needs_refresh(series,'2026-10'))
        series['acyclical_pce']['through']='2026-10'
        self.assertTrue(sf_needs_refresh(series,'2026-10'))
        series.update({key:{'through':'2026-10'} for key in SF_CONTRIBUTION_IDS})
        self.assertFalse(sf_needs_refresh(series,'2026-10'))
        self.assertTrue(sf_needs_refresh({},'2026-10'))

    def test_monthly_compounding_preserves_gaps(self):
        monthly=pd.Series([.2]*26)
        expected=(1.002**12-1)*100
        self.assertAlmostEqual(monthly_rates(monthly)['year'].iloc[-1],expected)
        monthly.iloc[15]=float('nan')
        self.assertTrue(pd.isna(monthly_rates(monthly)['year'].iloc[-1]))
        self.assertFalse(pd.isna(monthly_rates(monthly)['six'].iloc[-1]))

    def test_fractional_cleveland_cpi(self):
        raw=b'date ,mcpi_monthly_chg,mcpi_ann_monthly_chg\r\r\n1/1/2026,0.003,3.7\r\r\n2/1/2026,0.002,2.4\r\r\n'
        s=parse_median_cpi(raw)
        self.assertAlmostEqual(s['_rates']['monthly'].iloc[-1],.2)
        self.assertAlmostEqual(s['_rates']['annualized'].iloc[-1],(1.002**12-1)*100)

    def test_published_median_pce_year_retained(self):
        raw=b'Date,"Median PCE Inflation, monthly percent change","Median PCE Inflation, year-over-year percent change"\n01/01/2026,0.25,2.8\n'
        s=parse_median_pce(raw)
        self.assertEqual(s['_rates']['year'].iloc[-1],2.8)

    def test_cpi_annual_rate_uses_unadjusted_index(self):
        dates=pd.date_range('2025-01-01',periods=14,freq='MS')
        f=pd.DataFrame({'observation_date':dates,'CPIAUCSL':[100+i for i in range(14)],'CPILFESL':[100+i for i in range(14)],'CPIAUCNS':[100+2*i for i in range(14)],'CPILFENS':[100+2*i for i in range(14)]})
        for _,_,sa,nsa,_ in BLS_SPECS[2:]:
            f[sa]=f.CPIAUCSL;f[nsa]=f.CPIAUCNS
        items,_=parse_bls(f.to_csv(index=False).encode())
        self.assertAlmostEqual(items[0]['_rates']['year'].iloc[12],24)
        self.assertAlmostEqual(items[0]['_rates']['monthly'].iloc[12],(112/111-1)*100)
        f.loc[0,'CPIAUCNS']=None
        items,_=parse_bls(f.to_csv(index=False).encode())
        self.assertTrue(pd.isna(items[0]['_rates']['year'].iloc[12]))
        self.assertEqual(len(items),10)
        with self.assertRaisesRegex(ValueError,'schema changed'):
            parse_bls(f.drop(columns='CUSR0000SEHA').to_csv(index=False).encode())

    def test_official_nonhousing_pce_index_and_compounding(self):
        rows=[[None]*17 for _ in range(8)]
        months=pd.period_range('2025-01',periods=14,freq='M')
        rows[7]=['Line',None,None]+[str(m).replace('-','M') for m in months]
        rows.append([28,'PCE services excluding energy and housing','IA001260']+[100*1.002**i for i in range(14)])
        b=BytesIO();pd.DataFrame(rows).to_excel(b,sheet_name='T20804-M',index=False,header=False)
        s,index=parse_nonhousing_pce(b.getvalue())
        self.assertEqual(s['code'],'IA001260')
        self.assertEqual(s['family'],'PCE')
        self.assertAlmostEqual(s['_rates']['monthly'].iloc[-1],.2)
        self.assertAlmostEqual(s['_rates']['year'].iloc[-1],(1.002**12-1)*100)
        self.assertEqual(len(index),14)

    def test_atlanta_published_columns_and_fraction_units(self):
        columns=['Date']
        for group in ['Flexible CPI (monthly)','Core Flexible CPI (monthly)','Sticky CPI (monthly)','Core Sticky CPI (monthly)']:
            columns.extend([group,'1-mo annualized percent change','3-mo a.r.','12mo'])
        f=pd.DataFrame([[pd.Timestamp('2026-01-01')]+[.002,2.4266,2.5,2.6]*4],columns=columns)
        b=BytesIO();f.to_excel(b,sheet_name='Data',index=False)
        items=parse_atlanta(b.getvalue())
        self.assertEqual(len(items),4)
        self.assertAlmostEqual(items[0]['_rates']['monthly'].iloc[0],.2)
        self.assertEqual(items[0]['_rates']['three'].iloc[0],2.5)
        self.assertEqual(items[0]['_rates']['year'].iloc[0],2.6)

if __name__=='__main__':unittest.main()
