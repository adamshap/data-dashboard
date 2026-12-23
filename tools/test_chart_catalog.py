from contextlib import redirect_stdout
from io import BytesIO, StringIO
import json
import sys
import unittest
from datetime import date
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import Mock, call, patch
from urllib.error import HTTPError, URLError
from zipfile import ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parent))
import chart_catalog as catalog


class PublicCatalogTests(unittest.TestCase):
    def test_periods(self):
        for m in ('01', '12'):
            self.assertEqual(catalog.observation_month(f'2025-{m}-01', 'Annual'), catalog.idx('2025-12'))
        self.assertEqual(catalog.observation_month('2026-07-01', 'Quarterly'), catalog.idx('2026-09'))
        self.assertEqual(catalog.observation_month('2026-07-01', 'Monthly'), catalog.idx('2026-07'))

    def test_migrate_old_annual_files_once_without_changing_values(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            for key, first in catalog.ANNUAL_START.items():
                path = root/(key+'.json')
                values = [1.0]+[None]*11+[2.0]
                series = dict(start=catalog.idx(f'{first+1}-11')-catalog.FIRST, values=values)
                path.write_bytes(catalog.encode(dict(id=key, rates=dict(reported=series))))
                meta = {key:dict(frequency='Annual', through=f'{first+2}-11')}
                catalog.correct_annual_dates(meta,root)
                raw = path.read_bytes()
                actual = json.loads(raw)['rates']['reported']
                self.assertEqual(catalog.unpack(actual), {f'{first}-12-01':1.0,f'{first+1}-12-01':2.0})
                self.assertEqual(meta[key]['through'],f'{first+1}-12')
                self.assertTrue(meta[key]['history_url'].endswith(catalog.digest(raw)))
                catalog.correct_annual_dates(meta,root)
                self.assertEqual(raw,path.read_bytes())

    def test_invalid_legacy_layout_stops(self):
        with TemporaryDirectory() as tmp:
            key = 'poverty_rate'
            path = Path(tmp)/(key+'.json')
            path.write_bytes(catalog.encode(dict(id=key,rates=dict(reported=dict(start=0,values=[1])))))
            with self.assertRaises(ValueError):
                catalog.correct_annual_dates({key:dict(frequency='Annual',through='2026-11')},Path(tmp))

    def http_error(self, code):
        error = HTTPError('url', code, 'fixture', {}, None)
        self.addCleanup(error.close)
        return error

    def test_bis_api_selects_index_without_bulk(self):
        raw = (b'TITLE_GRP,UNIT_MEASURE,TIME_PERIOD,OBS_VALUE\n'
               b'"United States - Commercial property price index, all properties",628,2026-Q3,120\n'
               b'"United States - Commercial property price index, all properties",999,2026-Q3,999\n')
        read = Mock(return_value=raw)
        self.assertEqual(catalog.bis_prices(read), {'2026-07-01':120})
        read.assert_called_once_with('bis', 'https://stats.bis.org/api/v1/data/WS_CPP/Q.US?format=csv')

    def test_bis_bulk_uses_exact_quarterly_series_and_metadata(self):
        def bulk(unit='628'):
            buf = BytesIO()
            with ZipFile(buf, 'w') as archive:
                archive.writestr('WS_CPP_csv_flat.csv',
                    'FREQ:Frequency,REF_AREA:Reference area,COVERED_AREA,RE_TYPE,RE_VINTAGE,COMPILING_ORG,'
                    'PRICED_UNIT,ADJUST_CODED,TIME_PERIOD,OBS_VALUE,TITLE_GRP,UNIT_MEASURE,UNIT_MULT\n'
                    ',US: United States,0,A,0,2,6,0,,,"United States - Commercial property price index, all properties",'
                    f'{unit}: Index,0: Units\n'
                    'Q: Quarterly,US,0,A,0,2,6,0,2026-Q2,NaN,,,\n'
                    'Q: Quarterly,US,0,A,0,2,6,0,2026-Q3,120,,,\n'
                    'Q,US,0,A,0,2,6,1,2026-Q3,999,,,\n'
                    'Q,CA,0,A,0,2,6,0,2026-Q3,999,,,\n'
                    'A,US,0,A,0,2,6,0,2026,999,,,\n')
            return buf.getvalue()

        unavailable = self.http_error(503)
        read = Mock(side_effect=[unavailable, bulk()])
        with redirect_stdout(StringIO()) as log:
            self.assertEqual(catalog.bis_prices(read), {'2026-07-01':120})
        self.assertIn('503', log.getvalue())
        self.assertEqual(read.call_args, call('bis_bulk','https://data.bis.org/static/bulk/WS_CPP_csv_flat.zip'))
        with redirect_stdout(StringIO()), self.assertRaises(ValueError):
            catalog.bis_prices(Mock(side_effect=[unavailable, bulk('999')]))
        with redirect_stdout(StringIO()), self.assertRaises(TimeoutError):
            catalog.bis_prices(Mock(side_effect=[unavailable, TimeoutError()]))

    def test_sep_retries_same_request_once_and_propagates_outage(self):
        for error in (TimeoutError(), URLError(ConnectionResetError()), self.http_error(503)):
            read = Mock(side_effect=[error, b'csv'])
            with patch.object(catalog.time,'sleep') as sleep, redirect_stdout(StringIO()):
                self.assertEqual(catalog.sep_read(read,'sep2026-09-30','url'), b'csv')
            self.assertEqual(read.call_args_list, [call('sep2026-09-30','url')]*2)
            sleep.assert_called_once_with(2)
        read = Mock(side_effect=TimeoutError())
        with patch.object(catalog.time,'sleep'), redirect_stdout(StringIO()), self.assertRaises(TimeoutError):
            catalog.sep_read(read,'FEDTARMD')
        self.assertEqual(read.call_count, 2)

    def test_permanent_errors_do_not_trigger_other_requests(self):
        for fn in (catalog.bis_prices, catalog.sep_read):
            for error in (self.http_error(404), ValueError('invalid CSV')):
                read = Mock(side_effect=error)
                with self.assertRaises(type(error)):
                    fn(read)
                read.assert_called_once()

    def test_bls_batches_and_exact_ids(self):
        batches = []
        def read(request):
            ids = json.loads(request.data)['seriesid']
            batches.append(len(ids))
            return catalog.encode(dict(status='REQUEST_SUCCEEDED',Results=dict(series=[
                dict(seriesID=sid,data=[dict(year='2026',period='M10',value='0'),
                                      dict(year='2026',period='M13',value='999')]) for sid in reversed(ids)])))
        ids = ['JTS'+str(i).zfill(6)+'000000000JOL' for i in range(27)]
        result = catalog.bls_recent(ids,2026,read)
        self.assertEqual(batches,[25,2])
        self.assertEqual(result,{k:{'2026-10-01':0} for k in ids})
        for response in [dict(status='REQUEST_NOT_PROCESSED'),
                         dict(status='REQUEST_SUCCEEDED',Results=dict(series=[])),
                         dict(status='REQUEST_SUCCEEDED',Results=dict(series=[dict(seriesID='wrong')]))]:
            with self.assertRaises(ValueError):
                catalog.bls_recent(ids[:1],2026,lambda _:catalog.encode(response))

    def test_jolts_revisions_and_missing_month(self):
        prior = {'2026-06-01':10,'2026-07-01':11}
        recent = {'2026-07-01':12,'2026-08-01':13,'2026-09-01':14,'2026-10-01':15}
        for bulk in ({},prior):
            self.assertEqual(catalog.merge_jolts(prior,bulk,recent,'2026-10'),{**prior,**recent})
        for bad in ({},{'2026-10-01':15},{'2026-08-01':float('nan')}):
            with self.assertRaises(ValueError):
                catalog.merge_jolts(prior,prior,bad,'2026-10')

    def test_bulk_outage_backfills_both_industry_families(self):
        industries = json.loads((catalog.ROOT/'tools/jolts_industries.json').read_bytes())
        requested = []
        def offline(*args):
            raise OSError('fixture has no other providers')
        def read(request):
            if isinstance(request,str):
                return offline()
            query = json.loads(request.data)
            ids = query['seriesid']
            requested.extend(ids)
            assert len(ids) <= 25
            records = [dict(year=query['endyear'],period='M'+m,value='10') for m in ('08','09','10')]
            return catalog.encode(dict(status='REQUEST_SUCCEEDED',Results=dict(series=[
                dict(seriesID=sid,data=records) for sid in ids])))
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            output = root/'assets/coverage'
            output.mkdir(parents=True)
            (root/'tools').mkdir()
            (root/'tools/jolts_industries.json').write_bytes(catalog.encode(industries))
            (root/'tools/chart_series.txt').write_text('',encoding='utf8')
            (output/'prefixes.json').write_bytes(b'{}')
            year = date.today().year
            histories = []
            keys = ['jts'+(i if i.endswith('99') else i[:4])+kind
                    for i in industries for kind in ('qul','jol')]
            for key in keys + ['other'+str(i) for i in range(25)]:
                history = catalog.packed({catalog.idx(f'{year}-07'):9})
                raw = catalog.encode(dict(id=key,rates=dict(reported=history)))
                (output/(key+'.json')).write_bytes(raw)
                histories.append(dict(id=key,frequency='Monthly',through=f'{year}-07',
                                      history_url=f'assets/coverage/{key}.json?v={catalog.digest(raw)}'))
            (output/'manifest.json').write_bytes(catalog.encode(dict(series=histories)))
            with (patch.object(catalog,'ROOT',root), patch.object(catalog,'OUT',output),
                  patch.object(catalog,'fetch',side_effect=read),patch.object(sys,'path',sys.path.copy()),
                  patch.dict(sys.modules,fred_download=SimpleNamespace(read=offline)),redirect_stdout(StringIO())):
                with self.assertRaises(SystemExit):  # Other providers deliberately unavailable.
                    catalog.build(None)
            self.assertCountEqual(requested,['JTS'+i+'000000000'+kind for i in industries for kind in ('JOL','QUL')])
            after = json.loads((output/'manifest.json').read_bytes())
            self.assertEqual({s['through'] for s in after['series'] if s['id'] in keys},{f'{year}-10'})
            for key in keys:
                payload = json.loads((output/(key+'.json')).read_bytes())
                self.assertEqual(payload['rates']['reported']['values'],[9,10,10,10])

    def test_bea_months_and_units(self):
        rows = [['Line',None,None,'1959M01','1959M02'],
                [40,'Population, thousands','B230RC',100,101],
                [39,'Chained (2017) dollars','A229RX',15000,15500]]
        with patch.object(catalog,'sheet',return_value=rows):
            result = catalog.bea_households(b'')
            self.assertEqual(result['POPTHM']['1959-02-01'],101)
            self.assertEqual(result['A229RX0']['1959-01-01'],15000)
            rows[1][1] = 'millions'
            with self.assertRaises(ValueError):
                catalog.bea_households(b'')
            rows[1][1] = 'thousands'
            rows[0][-1] = '1959M03'
            with self.assertRaises(ValueError):
                catalog.bea_households(b'')

    def test_staleness_independent_of_transport(self):
        def monthly(period):
            return dict(through=period,frequency='Monthly')
        entries = {'a229rx0':monthly('2026-10'), 'population_growth':monthly('2026-10'),
                   'total_population':monthly('2026-11'), 'wu_xia_shadow':monthly('2022-02'),
                   'jts':dict(monthly('2026-09'),source='BLS · JOLTS'),
                   'termcbccallns':monthly('2026-08'), 'other':monthly('2026-08')}
        issues = catalog.coverage_issues(entries,None,date(2026,12,23),'2026-11','2026-10')
        self.assertEqual({msg.split()[0] for msg in issues},{'a229rx0','population_growth','jts','other'})

    def test_weekly_same_month_stall(self):
        with TemporaryDirectory() as tmp:
            root=Path(tmp)
            (root/'weekly.json').write_bytes(catalog.encode(dict(stock_closes=[['2026-12-01',12]])))
            data={'weekly':dict(through='2026-12',frequency='Weekly')}
            self.assertTrue(catalog.coverage_issues(data,root,date(2026,12,23)))

    def test_catalog_versions_and_endpoints_must_match(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            raw = catalog.encode(dict(id='a', rates=dict(reported=dict(start=0, values=[5]))))
            (root/'a.json').write_bytes(raw)
            item = dict(through='1871-01', history_url='assets/coverage/a.json?v='+catalog.digest(raw))
            catalog.check_histories({'a':item},root)
            with self.assertRaises(ValueError):
                catalog.check_histories({'a':dict(item,through='1871-02')},root)
            with self.assertRaises(ValueError):
                catalog.check_histories({'a':dict(item,history_url='wrong')},root)

    def test_publication_months_and_peer_release(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root/'manifest.json').write_bytes(catalog.encode(dict(bea_through='2026-11')))
            (root/'labor-data.json').write_bytes(catalog.encode(dict(series=[
                dict(id='jtsqul',through='2026-10'),dict(id='unrelated',through='2026-12')])))
            self.assertEqual(catalog.publication_months(root),('2026-11','2026-10'))
        catalog_rows = {k:dict(frequency='Monthly',source='BLS · JOLTS',through=t)
                        for k,t in [('fresh','2026-10'),('late','2026-09')]}
        issues = catalog.coverage_issues(catalog_rows,None,date(2026,12,23))
        self.assertEqual(issues,['late through 2026-09, expected 2026-10'])


if __name__ == '__main__':
    unittest.main()
