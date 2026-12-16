import json
from io import BytesIO
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

import pandas as pd

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import bls_labor
import direct_activity
from dol_claims import parse_text
from expectations import treasury_market
from fred_download import api_csv
from cbo_economic import parse as parse_cbo
from recessions import from_nber
from datetime import datetime,timezone
from urllib.request import Request


class DirectSourceTests(unittest.TestCase):
    def test_direct_gdp_matches_cbo_units_and_fred_gap(self):
        from activity_indicators import GAP_URL,parse_gap
        dates=pd.period_range('2026-09',periods=1,freq='M')
        actual=pd.DataFrame({'A191RX':[24665201.]},index=dates)
        potential=pd.DataFrame({'real_potential_gdp':[24200.4]},index=dates.asfreq('Q'))
        with patch('direct_activity.fetch',return_value=b''), patch('spending.bea_table',return_value=(actual,None)), patch('cbo_economic.load',return_value=(potential,{})):
            raw=direct_activity.csv_for_url(GAP_URL)
        self.assertAlmostEqual(parse_gap(raw)[0]['_levels'].iloc[0],1.920633543,places=8)

    def test_bls_retains_history_and_replaces_explicit_missing_month(self):
        spec=dict(id='unrate',code='UNRATE',frequency='Monthly')
        old=dict(dates=['2023-12','2024-01','2024-02'],series=[dict(id='unrate',levels=[3.6,3.7,3.8])])
        rows=[dict(year='2024',period='M01',value='3.7'),dict(year='2024',period='M02',value='-'),dict(year='2024',period='M03',value='3.9')]
        values=bls_labor.refresh([spec],old,lambda _:dict(LNS14000000=rows))['unrate']
        self.assertEqual(values.loc['2023-12'],3.6)
        self.assertTrue(pd.isna(values.loc['2024-02']))
        self.assertEqual(values.loc['2024-03'],3.9)
        with self.assertRaisesRegex(ValueError,'units'):
            bls_labor.refresh([spec],old,lambda _:dict(LNS14000000=[dict(year='2024',period='M01',value='3700')]))

    def test_bls_quarterly_dates_and_identifiers_are_native(self):
        values=bls_labor.observations([dict(year='2026',period='Q03',value='100')],True)
        self.assertEqual(list(values.index.astype(str)),['2026-09'])
        self.assertEqual(bls_labor.bls_id('LEU0252881500Q'),'LEU0252881500')
        self.assertEqual(bls_labor.bls_id('JTSJOL'),'JTS000000000000000JOL')
        self.assertEqual(bls_labor.bls_id('JTS1000JOR'),'JTS100000000000000JOR')
        self.assertIsNone(bls_labor.bls_id('SAHMREALTIME'))

    @patch('fred_download.api_wait',lambda:None)
    def test_fred_api_preserves_native_dates_and_missing_values(self):
        payload=dict(count=2,observations=[dict(date='2026-07-01',value='100'),dict(date='2026-10-01',value='.')])
        with patch.dict('os.environ',{'FRED_API_KEY':'fixture-key'}),patch('fred_download.request.urlopen',return_value=BytesIO(json.dumps(payload).encode())):
            result=api_csv(Request('https://fred.stlouisfed.org/graph/fredgraph.csv?id=GDPPOT'),5)
        self.assertEqual(result,b'observation_date,GDPPOT\n2026-07-01,100\n2026-10-01,\n')
        self.assertTrue(pd.isna(pd.read_csv(BytesIO(result)).iloc[-1]['GDPPOT']))

    @patch('fred_download.api_wait',lambda:None)
    def test_fred_api_retries_and_never_exposes_key_in_errors(self):
        from urllib.error import HTTPError,URLError
        payload=json.dumps(dict(count=1,observations=[dict(date='2026-01-01',value='1')])).encode()
        with patch.dict('os.environ',{'FRED_API_KEY':'private-fixture-key'}),patch('fred_download.sleep') as pause:
            with patch('fred_download.request.urlopen',side_effect=[HTTPError('https://api.example/?api_key=private-fixture-key',503,'busy',{},None),BytesIO(payload)]):
                self.assertIn(b'2026-01-01,1',api_csv(Request('https://fred.stlouisfed.org/graph/fredgraph.csv?id=TEST'),5))
                pause.assert_called_once_with(5)
            with patch('fred_download.request.urlopen',side_effect=HTTPError('https://api.example/?api_key=private-fixture-key',400,'bad',{},None)):
                with self.assertRaises(URLError) as error:api_csv(Request('https://fred.stlouisfed.org/graph/fredgraph.csv?id=TEST'),5)
                self.assertNotIn('private-fixture-key',str(error.exception))

    @patch('fred_download.api_wait',lambda:None)
    def test_fred_metadata_verifies_the_requested_series(self):
        from fred_download import series_metadata
        payload=dict(seriess=[dict(id='UNRATE',last_updated='2026-12-04 07:45:01-06',observation_end='2026-11-01')])
        with patch.dict('os.environ',{'FRED_API_KEY':'fixture-key'}),patch('fred_download.request.urlopen',return_value=BytesIO(json.dumps(payload).encode())):
            self.assertEqual(series_metadata('UNRATE')['observation_end'],'2026-11-01')
        with patch.dict('os.environ',{'FRED_API_KEY':'fixture-key'}),patch('fred_download.request.urlopen',return_value=BytesIO(json.dumps(payload).encode())):
            with self.assertRaisesRegex(ValueError,'metadata'):series_metadata('PAYEMS')

    def test_component_history_requests_the_release_vintage_not_revised_data(self):
        from pce_components import download
        rows=dict(count=2,observations=[dict(date='2026-10-01',value='100'),dict(date='2026-11-01',value='100.2')])
        with patch.dict('os.environ',{'FRED_API_KEY':'fixture-key'}),patch('fred_download.api_result',return_value=rows) as api:
            self.assertEqual(download('CUSR0000SEHA',[('2026-11','2026-12-10')]),{'2026-11':['2026-12-10',.2]})
            self.assertEqual(api.call_args.kwargs['realtime_start'],'2026-12-10')
            self.assertEqual(api.call_args.kwargs['realtime_end'],'2026-12-10')
            self.assertEqual(api.call_args.kwargs['observation_start'],'2026-10-01')

    def test_g17_rebases_index_and_keeps_utilization_as_percent(self):
        raw=b'"B50001: Total index"\n"B50001" 2022 '+b' '.join([b'80']*12)+b'\n"B50001" 2023 88\n'
        with patch.object(direct_activity,'fetch',return_value=raw):
            self.assertAlmostEqual(direct_activity.agency_series('INDPRO').iloc[-1],110)
            self.assertEqual(direct_activity.agency_series('TCU').iloc[-1],88)

    def test_dol_retries_bad_gateway_but_not_missing_release(self):
        from urllib.error import HTTPError
        from fred_download import read
        req=Request('https://oui.doleta.gov/press/2026/121026.pdf')
        def failure(code):
            return HTTPError(req.full_url,code,'unavailable',{},BytesIO())
        with patch('fred_download.sleep') as pause, patch('fred_download.request.urlopen',
                side_effect=[failure(502),TimeoutError(),BytesIO(b'pdf')]) as download:
            self.assertEqual(read(req,40),b'pdf')
            self.assertEqual(download.call_count,3)
            self.assertEqual([c.args[0] for c in pause.call_args_list],[5,15])
        with patch('fred_download.request.urlopen',side_effect=failure(404)) as download:
            with self.assertRaises(HTTPError):
                read(req,40)
            download.assert_called_once()

    def test_dol_outage_only_reuses_the_complete_release_due_today(self):
        from tempfile import TemporaryDirectory
        from urllib.error import HTTPError
        from dol_claims import refresh
        previous={'dates':['2026-10'], 'series':[
            {'id':key,'levels':[200.],'through':'2026-10'} for key in ('icsa','ccsa')]}
        state={'published':'2026-12-10','ICSA':{'2026-12-05':193000},
               'CCSA':{f'2026-11-{day:02}':1661000 for day in (7,14,21,28)}}
        def outage(url):
            raise HTTPError(url,502,'bad gateway',{},BytesIO())
        with TemporaryDirectory() as tmp:
            path=Path(tmp)/'claims.json'
            raw=json.dumps(state).encode()
            path.write_bytes(raw)
            values,dates=refresh(previous,outage,path,datetime(2026,12,17,8,29))
            self.assertEqual(values['icsa'].iloc[-1],193000)
            self.assertEqual(dates['ccsa']['period'],'2026-11')
            self.assertEqual(dates['icsa']['date'],'2026-12-10')
            self.assertEqual(path.read_bytes(),raw)
            with self.assertRaises(HTTPError):
                refresh(previous,outage,path,datetime(2026,12,17,8,30))
            self.assertEqual(path.read_bytes(),raw)
            del state['CCSA']['2026-11-28']
            path.write_text(json.dumps(state))
            with self.assertRaises(HTTPError):
                refresh(previous,outage,path,datetime(2026,12,16))

    def test_completed_claims_release_needs_no_download_until_new_release(self):
        from tempfile import TemporaryDirectory
        from dol_claims import refresh
        with TemporaryDirectory() as tmp:
            path=Path(tmp)/'claims.json'
            state={'published':'2026-12-10','ICSA':{'2026-12-05':193000},
                   'CCSA':{f'2026-11-{d:02}':1661000 for d in (7,14,21,28)}}
            path.write_text(json.dumps(state))
            before=path.read_bytes()
            previous={'dates':['2026-10'],'series':[
                {'id':key,'levels':[200.],'through':'2026-10'} for key in ('icsa','ccsa')]}
            values,meta=refresh(previous,lambda url:self.fail('unnecessary request'),path,datetime(2026,12,17,8,29))
            self.assertEqual(meta['ccsa']['date'],'2026-12-10')
            self.assertEqual(values['icsa'].iloc[-1],193000)
            self.assertEqual(path.read_bytes(),before)

    def test_claims_403_falls_back_to_matching_report_then_keyed_weekly_data(self):
        from tempfile import TemporaryDirectory
        from urllib.error import HTTPError
        from dol_claims import refresh, LATEST
        from datetime import date
        from os import environ
        previous={'dates':['2026-10'],'series':[
            {'id':key,'levels':[200.],'through':'2026-10'} for key in ('icsa','ccsa')]}
        state={'published':'2026-12-10','ICSA':{'2026-12-05':193000},
               'CCSA':{f'2026-11-{d:02}':1661000 for d in (7,14,21,28)}}
        rows=['observation_date,ICSA,CCSA']+[f'{day.date()},190000,1700000'
            for day in pd.date_range('2026-10-08','2026-12-05',freq='W-SAT')]
        rows.append('2026-12-12,200000,')
        def get(url):
            if 'fredgraph' in url:return '\n'.join(rows).encode()
            if url==LATEST:return b'%PDF'
            raise HTTPError(url,403,'blocked',{},BytesIO())
        def meta(code):
            return {'observation_end':'2026-12-12' if code=='ICSA' else '2026-12-05',
                    'seasonal_adjustment_short':'SA','last_updated':'2026-12-17 08:05:00-06'}
        with TemporaryDirectory() as tmp, patch.dict(environ,FRED_API_KEY='fixture'), \
                patch('fred_download.series_metadata',side_effect=meta),patch('dol_claims.PdfReader'), \
                patch('dol_claims.parse_text') as extract:
            path=Path(tmp)/'claims.json'
            raw=json.dumps(state).encode();path.write_bytes(raw)
            now=datetime(2026,12,17,8,30)
            extract.return_value=(date(2026,12,17),{'ICSA':{'2026-12-12':200000},'CCSA':{'2026-12-05':1700000}})
            values,record=refresh(previous,get,path,now)
            self.assertEqual(record['icsa']['url'],LATEST)
            self.assertEqual(values['icsa'].iloc[-1],196500)
            # Even a dated PDF cannot fill a hole outside its three weekly observations.
            missing={'published':'2026-12-17','ICSA':{'2026-12-12':200000},'CCSA':{'2026-12-05':1700000}}
            path.write_text(json.dumps(missing))
            values,record=refresh(previous,get,path,now)
            self.assertEqual(record['icsa']['kind'],'Data updated')
            self.assertEqual(values['icsa'].iloc[-1],195000)
            extract.return_value=(date(2026,12,10),state)
            path.write_bytes(raw)
            values,record=refresh(previous,get,path,now)
            self.assertEqual(values['icsa'].iloc[-1],195000)
            self.assertEqual(values['ccsa'].iloc[-1],1700000)
            self.assertEqual(record['ccsa']['date'],'2026-12-17')
            self.assertEqual(record['ccsa']['url'],'https://fred.stlouisfed.org/series/CCSA')
            self.assertEqual(record['icsa']['kind'],'Data updated')
            for index in (-1,-2,-4):
                path.write_bytes(raw)
                original=rows[index]
                rows[index]=original.split(',')[0]+',,'
                with self.assertRaisesRegex(ValueError,'Incomplete or stale'):refresh(previous,get,path,now)
                self.assertEqual(path.read_bytes(),raw)
                rows[index]=original

    def test_dol_keeps_current_and_continued_claims_reference_weeks_distinct(self):
        pages=['8:30 A.M. (Eastern) Thursday, December 10, 2026',
            'UNEMPLOYMENT INSURANCE DATA FOR REGULAR STATE PROGRAMS\n'
            'WEEK ENDING December 5 November 28 Change November 21 Prior Year\n'
            'Initial Claims (SA) 193,000 181,000 +12,000 191,000 235,000\n'
            'WEEK ENDING November 28 November 21 Change November 14 Prior Year\n'
            'Insured Unemployment (SA) 1,661,000 1,712,000 -51,000 1,686,000 1,894,000\n']
        published,result=parse_text(pages)
        self.assertEqual(str(published),'2026-12-10')
        self.assertEqual(max(result['ICSA']),'2026-12-05')
        self.assertEqual(max(result['CCSA']),'2026-11-28')
        self.assertEqual(result['ICSA']['2026-11-21'],191000)
        self.assertNotIn(12000,result['ICSA'].values())
        with self.assertRaises(ValueError):parse_text([pages[0],pages[1].replace('Initial Claims (SA)','Initial Claims (NSA)')])

    def test_treasury_spreads_align_trading_days_and_retain_older_history(self):
        previous=dict(dates=['2024-01','2025-01'],series=[
            dict(id=key,through='2025-01',rates={'reported':[1.9,2.]}) for key in ['exp_market_5','exp_market_10','exp_market_5_5']])
        def get(kind,year):
            return {f'{year}-01-02':{'5 yr':4. if kind=='daily_treasury_yield_curve' else 2.,
                                   '10 yr':4. if kind=='daily_treasury_yield_curve' else 2.}}
        result=treasury_market(previous,year=2026,get=get)
        for item in result:
            values=item['_rates']['reported']
            self.assertEqual(values.loc['2024-01'],1.9)
            self.assertEqual(values.loc['2026-01'],2.)
            self.assertEqual(item['source_as_of'],'2026-01-02')
            self.assertEqual(item['source_release_date'],'2026-01-02')

    def test_cbo_uses_real_potential_and_joins_history_to_projections(self):
        catalog=dict(generated='2026-02-11T00:00:00Z',datasets=[dict(identifier=family,distribution=[dict(vintage='2026-02',file_type='quarterly',downloadURL=family)]) for family in ['historical_economic','economic_projections']])
        def rows(quarter,gdp):
            return f'{quarter},real_potential_gdp,{gdp}\n{quarter},noncyclical_rate_of_unemployment,4.5\n{quarter},potential_gdp,999999\n'
        files={'historical_economic':('date,variable,value\n'+rows('2025q4',100)).encode(),
               'economic_projections':('date,variable,value\n'+rows('2026q1',101)).encode()}
        frame,meta=parse_cbo(catalog,files)
        self.assertEqual(frame.real_potential_gdp.tolist(),[100,101])
        self.assertEqual(meta['updated'],'2026-02-11')
        with self.assertRaisesRegex(ValueError,'Incomplete'):
            parse_cbo(catalog,{**files,'economic_projections':files['economic_projections'].replace(b'2026q1',b'2026q2')})

    def test_direct_nber_uses_peak_following_month_and_exclusive_end(self):
        rows=''.join(f'<tr><td>January {1900+3*i} ({1900+3*i}Q1)</td><td>June {1900+3*i} ({1900+3*i}Q2)</td></tr>' for i in range(30))
        raw=('<table>'+rows+'<tr><td>February 2020 (2020Q1)</td><td>April 2020 (2020Q2)</td></tr></table>').encode()
        result=from_nber(raw,datetime(2026,12,13,tzinfo=timezone.utc))
        self.assertEqual(result['periods'][-1],dict(start='2020-03',end='2020-05'))
        self.assertEqual(result['through'],'2026-11')
        ongoing=raw.replace(b'</table>',b'<tr><td>January 2026 (2026Q1)</td><td></td></tr></table>')
        self.assertEqual(from_nber(ongoing,datetime(2026,12,13,tzinfo=timezone.utc))['periods'][-1],dict(start='2026-02',end='2026-12'))
        with self.assertRaises(ValueError):from_nber(b'<table><tr><td>Not a cycle table</td></tr></table>')
