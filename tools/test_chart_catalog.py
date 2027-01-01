from contextlib import redirect_stdout
from io import BytesIO, StringIO
import json
import sys
import unittest
from datetime import date, datetime, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import Mock, call, patch
from urllib.error import HTTPError, URLError
from zipfile import ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parent))
import chart_catalog as catalog


class PublicCatalogTests(unittest.TestCase):
    def test_civilian_population(self):
        groups = {code: {'2026-01-01': 24, '2026-03-01': 25} for code in catalog.CPS_POPULATION}
        total = {'2026-01-01': 100, '2026-02-01': 101}
        published = {}
        def save(key, name, code, source, unit, scale, frequency, definition, aliases, points, url):
            self.assertEqual((unit, frequency), ('thousands', 'Monthly'))
            published[key] = points
        catalog.population_breakdowns(save, total, groups)
        self.assertEqual(published['civilian_population_non_hispanic'], {'2026-01-01': 76})
        self.assertEqual(published['lnu00000009'], groups['LNU00000009'])
        groups['LNU00000009']['2026-01-01'] = 110
        with self.assertRaises(ValueError):
            catalog.population_breakdowns(save, total, groups)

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

    def sep_api(self, release='2026-12-09'):
        def interval(year, start, end, value):
            return dict(date=f'{year}-01-01', realtime_start=start, realtime_end=end, value=value)
        rows = [interval(2025,'2025-01-01','2025-06-15','4.2'),
                interval(2025,'2025-06-16','2026-03-17','3.9'),
                interval(2026,'2026-03-18','2026-09-15','3.8'),
                interval(2026,'2026-09-16','9999-12-31','4.1'),
                interval(2027,'2026-09-16','2026-12-08' if release else '9999-12-31','4.5')]
        if release:
            rows.append(interval(2027,release,'9999-12-31','4.6'))
        return Mock(return_value=dict(count=len(rows), observations=rows))

    def test_sep_uses_st_louis_date_on_utc_runners(self):
        for stamp, day in (
            ((2026, 12, 30, 2, 41), date(2026, 12, 29)),
            ((2027, 1, 1, 5, 59), date(2026, 12, 31)),
            ((2027, 1, 1, 6, 0), date(2027, 1, 1)),
            ((2026, 7, 1, 4, 59), date(2026, 6, 30)),
            ((2026, 7, 1, 5, 0), date(2026, 7, 1)),
        ):
            with self.subTest(stamp=stamp):
                self.assertEqual(catalog.sep_date(datetime(*stamp, tzinfo=timezone.utc)), day)

    def test_sep_one_request_rechecks_revisions_and_future_dots(self):
        api = self.sep_api()
        old = {'2024-10-01':4.4, '2025-04-01':4.2, '2026-10-01':4.1}
        csv = Mock(side_effect=AssertionError('unexpected graph download'))
        points, dots = catalog.sep_points(date(2026,12,24), old, '2026-12-09', csv, csv, api)
        api.assert_called_once_with('series/observations','FEDTARMD',20,output_type=1,
            observation_start='2025-01-01',realtime_start='2025-01-01',realtime_end='2026-12-24')
        self.assertEqual(list(points[k] for k in sorted(points)),[4.4,4.2,3.9,3.9,3.9,3.8,3.8,4.1,4.1])
        self.assertEqual(dots, [(2026,4.1),(2027,4.6)])
        self.assertEqual(old['2025-04-01'],4.2)
        self.assertEqual(catalog.sep_points(date(2026,12,24), points, '2026-12-09', csv, csv, api),
                         (points, dots))

    def test_sep_waits_for_release_and_rejects_stale_provider(self):
        api = self.sep_api(None)
        points, _ = catalog.sep_points(date(2026,12,2), {}, '2026-09-16', None, None, api)
        self.assertNotIn('2026-10-01', points)
        for today, published, old in [(date(2026,12,24),'2026-12-09',points),
                                      (date(2026,12,31),'',points),
                                      (date(2026,12,24),'',{'2026-10-01':4.1})]:
            with self.assertRaisesRegex(ValueError, 'SEP behind'):
                catalog.sep_points(today,old,published,None,None,api)
        fresh, _ = catalog.sep_points(date(2026,12,10), points, '2026-09-16', None, None, self.sep_api())
        self.assertEqual(fresh['2026-10-01'],4.1)

    def test_sep_rejects_partial_data_and_propagates_failure(self):
        for kind in ('truncated','gap','overlap','nonfinite'):
            api = self.sep_api()
            rows = api.return_value['observations']
            if kind == 'truncated':
                rows.pop()
            elif kind == 'gap':
                rows[0]['value'] = '.'
            elif kind == 'overlap':
                rows[0]['realtime_end'] = '2025-12-31'
            else:
                rows[0]['value'] = 'nan'
            with self.subTest(kind=kind), self.assertRaises(ValueError):
                catalog.sep_points(date(2026,12,24),{'2025-01-01':4.2},'',None,None,api)
        with self.assertRaises(TimeoutError):
            catalog.sep_points(date(2026,12,24),{},'',None,None,Mock(side_effect=TimeoutError()))

    def test_sep_january_keeps_december_survey_until_march(self):
        api = self.sep_api()
        records = api.return_value['observations']
        records[:] = [r for r in records if r['date'] >= '2026-01-01']
        records.append(dict(date='2028-01-01',realtime_start='2026-09-16',
                            realtime_end='9999-12-31',value='4.1'))
        api.return_value['count'] = len(records)
        points, dots = catalog.sep_points(date(2027,1,2), {'2025-10-01':3.9}, '2026-12-09',
                                          None, None, api)
        self.assertEqual(max(points),'2026-10-01')
        self.assertEqual(points['2025-10-01'],3.9)
        self.assertEqual(dots,[(2026,4.1),(2027,4.6),(2028,4.1)])
        self.assertEqual(api.call_args.kwargs['realtime_start'],'2026-01-01')

    def test_sep_csv_checks_each_closed_vintage_and_missing_median(self):
        data = Mock(return_value={'2026-01-01':4.1,'2027-01-01':4.6})
        csv = Mock(return_value=b'date,median\n2025-01-01,3.9\n2026-01-01,3.8\n')
        points, _ = catalog.sep_points(date(2026,12,24),{},'2026-12-09',data,csv)
        self.assertEqual(csv.call_count,7)
        self.assertEqual(points['2026-07-01'],3.8)
        self.assertEqual(points['2026-10-01'],4.1)
        csv.return_value = b'date,median\n2025-01-01,.\n'
        with self.assertRaisesRegex(ValueError,'Missing SEP median'):
            catalog.sep_points(date(2026,12,24),points,'2026-12-09',data,csv)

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

    def test_bls_rejects_duplicate_month_with_malformed_date(self):
        sid = 'JTS100000000000000JOL'
        for year, period in [('2026 ', 'M05'), ('02026', 'M05'), ('2026', 'M5')]:
            data = [dict(year='2026', period='M05', value='7'),
                    dict(year=year, period=period, value='8')]
            response = catalog.encode(dict(status='REQUEST_SUCCEEDED',
                                           Results=dict(series=[dict(seriesID=sid, data=data)])))
            with self.subTest(year=year, period=period), self.assertRaises(ValueError):
                catalog.bls_recent([sid], 2026, lambda _: response)

    def test_jolts_blank_value_cannot_be_replaced_by_footnote(self):
        for kind in ('QUL', 'JOL'):
            sid = 'JTS100000000000000' + kind
            text = (f'{sid}  \t2026\tM07\t   \t1\n{sid}\t2026\tM08\t  0\t2\n'
                    f'{sid} 2026 M09 102\n{sid}\t2026\tM13\t100\n')
            self.assertEqual(list(catalog.jolts_bulk_rows(text, {sid})),
                             [(sid, '2026-08-01', '0'), (sid, '2026-09-01', '102')])

    def test_jolts_duplicate_isolated_by_industry(self):
        ids = {code: 'JTS' + code + '000000000JOL' for code in ('100000', '230000')}
        a, b = ids.values()
        rows = f'{a} 2026 M05 7\n{a} 2026 M05 6\n{b} 2026 M05 0'
        points, duplicates = catalog.jolts_industry_points(rows, ids)
        self.assertEqual(duplicates, {a})
        self.assertEqual(points['100000'], {})
        self.assertEqual(points['230000'], {'2026-05-01': 0.0})

    def test_jolts_invalid_value_isolated_by_industry(self):
        ids = {code: 'JTS' + code + '000000000JOL' for code in ('100000', '230000')}
        a, b = ids.values()
        for value in ('N/A', 'NaN', '-1'):
            rows = f'{a} 2026 M05 {value}\n{b} 2026 M05 0'
            points, invalid = catalog.jolts_industry_points(rows, ids)
            self.assertEqual(invalid, {a})
            self.assertEqual(points['230000'], {'2026-05-01': 0.0})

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
            year = catalog.eastern_date.today().year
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
            jolts = ['JTS'+i+'000000000'+kind for i in industries for kind in ('JOL','QUL')]
            self.assertCountEqual(requested, [*catalog.CPS_POPULATION, *jolts])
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

    def test_eastern_freshness_boundaries(self):
        for instant, expected in [('2027-01-01T04:59Z', date(2026, 12, 31)),
                                  ('2027-01-01T05:00Z', date(2027, 1, 1)),
                                  ('2027-07-01T03:59Z', date(2027, 6, 30)),
                                  ('2027-07-01T04:00Z', date(2027, 7, 1))]:
            day = catalog.eastern_date.today(datetime.fromisoformat(instant))
            self.assertEqual(day, expected)
            if instant.startswith('2027-01'):
                issue = catalog.weekly_issue('claims_initial_ms',
                                             {'stock_closes': [['2026-12-12', 1]]}, day, '2026-12')
                self.assertEqual(bool(issue), day.year == 2027)

    def test_combined_check_flags_quarterly_stall_for_retry(self):
        import update_public_groups as groups
        entries = {'fdhbfin': dict(through='2026-06', frequency='Quarterly'),
                   'survey': dict(through='2026-05', frequency='Semiannual'),
                   'termcbccallns': dict(through='2026-08', frequency='Monthly')}
        self.assertFalse(catalog.coverage_issues(entries, None, date(2026, 12, 31)))
        issues = catalog.coverage_issues(entries, None, date(2027, 1, 1))
        self.assertEqual({s.split()[0] for s in issues}, {'fdhbfin', 'survey'})
        with (patch.object(groups, '_catalog', return_value=entries),
              patch.object(catalog, 'check_histories'), patch.object(groups.date, 'today',
                  return_value=date(2027, 1, 1)),
              patch.object(catalog, 'publication_months', return_value=('', '')),
              redirect_stdout(StringIO()), self.assertRaises(SystemExit) as stale):
            groups.check()
        self.assertEqual(stale.exception.code, 3)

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
