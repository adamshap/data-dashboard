from io import BytesIO
import json,sys,unittest,zipfile
from pathlib import Path
import numpy as np
import pandas as pd
from unittest.mock import call, patch
from urllib.error import HTTPError
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import labor

class LaborTests(unittest.TestCase):
    def test_atlanta_metadata_uses_the_sheet_smoothing_description(self):
        three=labor.atlanta_metadata('data_overall','Female','Reported as 3-month moving averages of monthly series')
        twelve=labor.atlanta_metadata('Sex','Female','The data are 12 month moving averages of monthly median wage growth')
        self.assertTrue(three['horizon'].startswith('3-month'))
        self.assertNotIn('12-month moving average',three['name'])
        self.assertTrue(twelve['horizon'].startswith('12-month'))
        self.assertIn('(12-month moving average)',twelve['name'])
        self.assertIn('12-month moving average',twelve['definition'])
        raw=labor.atlanta_metadata('data_chart2','Overall: Non-smoothed','')
        self.assertTrue(raw['horizon'].startswith('unsmoothed'))

    def test_fred_download_retries_timeouts_and_temporary_http_errors(self):
        url = 'https://fred.stlouisfed.org/graph/fredgraph.csv?id=UNRATE'
        timeout = TimeoutError('Read timed out')
        unavailable = HTTPError(url, 503, 'Unavailable', {}, BytesIO())
        with patch('fred_download.request.urlopen', side_effect=[timeout, unavailable, BytesIO(b'csv')]) as opened, \
             patch('fred_download.sleep') as delay:
            self.assertEqual(labor.fetch(url), b'csv')
            self.assertEqual(opened.call_count, 3)
            self.assertEqual(delay.call_args_list, [call(5), call(15)])

    def test_fred_download_preserves_errors_after_retry_limit(self):
        url = 'https://fred.stlouisfed.org/graph/fredgraph.csv?id=UNRATE'
        with patch('fred_download.request.urlopen', side_effect=TimeoutError('Read timed out')) as opened, \
             patch('fred_download.sleep'):
            with self.assertRaises(TimeoutError):
                labor.fetch(url)
            self.assertEqual(opened.call_count, 3)

    def test_github_metadata_auth_is_not_sent_to_other_sources(self):
        with patch.dict(labor.os.environ,{'GH_TOKEN':'fixture-token'}),patch.object(labor.urllib.request,'urlopen') as opened:
            for url,expected in [('https://api.github.com/repos/hiring-lab/indeed-wage-tracker/commits','Bearer fixture-token'),('https://fred.stlouisfed.org/graph/fredgraph.csv?id=UNRATE',None)]:
                labor.fetch(url)
                self.assertEqual(opened.call_args.args[0].get_header('Authorization'),expected)

    def test_fred_mixed_frequency_zip_and_missing_months(self):
        blob=BytesIO()
        with zipfile.ZipFile(blob,'w') as z:
            z.writestr('monthly.csv','observation_date,M\n2025-09-01,100\n2025-10-01,.\n2025-11-01,102\n')
            z.writestr('quarterly.csv','observation_date,Q\n2025-07-01,101\n2025-10-01,103\n')
        c=[dict(id='m',code='M',frequency='Monthly'),dict(id='q',code='Q',frequency='Quarterly')]
        values=labor.fred_values(blob.getvalue(),c)
        self.assertTrue(np.isnan(values['m'].loc['2025-10']))
        self.assertEqual(list(values['q'].index.astype(str)),['2025-09','2025-12'])
        self.assertEqual(values['q'].loc['2025-12'],103)

    def test_quarterly_growth_and_published_rates_not_recompounded(self):
        spec=dict(id='fixture',name='Fixture',group='Wages',frequency='Quarterly',level_unit='Index')
        values=pd.Series([100,101,102,103,104],index=pd.period_range('2024Q1',periods=5,freq='Q').asfreq('M'))
        growth=labor.measure(spec,values,'Fixture')
        self.assertAlmostEqual(growth['_rates']['year'].iloc[-1],4)
        self.assertAlmostEqual(growth['_rates']['three'].iloc[-1],((104/103)**4-1)*100)
        self.assertTrue(growth['_rates']['monthly'].isna().all())
        published=labor.measure(spec,values,'Fixture',reported=True)
        pd.testing.assert_series_equal(published['_rates']['reported'],values)
        self.assertTrue(published['_rates']['year'].isna().all())

    def test_unemployment_gap_requires_complete_quarter_and_aligned_vacancies(self):
        monthly=pd.period_range('2024-01',periods=6,freq='M')
        values=pd.Series([4,4,4,5,np.nan,5],index=monthly)
        items=[dict(id='unrate',_levels=values),dict(id='nrou',_levels=pd.Series([4.5,4.5],index=monthly[[2,5]])),dict(id='jtsjol',_levels=pd.Series([10],index=monthly[[2]])),dict(id='unemploy',_levels=pd.Series([5],index=monthly[[2]]))]
        d={s['id']:s for s in labor.derived(items)}
        self.assertEqual(d['unemployment_gap']['_levels'].loc['2024-03'],-.5)
        self.assertEqual(d['unemployment_gap']['through'],'2024-03')
        self.assertEqual(d['vacancy_unemployment']['_levels'].loc['2024-03'],2)

    def test_unemployment_gap_is_dated_by_the_report_that_completed_its_quarter(self):
        gap=dict(id='unemployment_gap',through='2026-09',source_period='2026 Q3')
        cbo=dict(date='2026-02-27',period='2026 Q3',kind='FRED updated',url='https://fred.stlouisfed.org/series/NROU')
        latest=dict(date='2026-12-04',period='2026-11',kind='FRED updated',url='unrate')
        calendar={'2026-09':'2026-10-02','2026-11':'2026-12-04'}
        dated=labor.gap_release(gap,latest,cbo,calendar,'2026-12-16')
        self.assertEqual(dated,dict(date='2026-10-02',period='2026 Q3',kind='Inputs updated',url='https://www.bls.gov/news.release/empsit.htm'))
        # The verified report for the quarter's final month needs no calendar.
        final=dict(date='2026-10-02',period='2026-09',kind='Released',url='unrate')
        self.assertEqual(labor.gap_release(gap,final,cbo,{},'2026-12-16')['date'],'2026-10-02')
        # A later CBO posting is the later input.
        late=labor.gap_release(gap,latest,{**cbo,'date':'2026-11-10'},calendar,'2026-12-16')
        self.assertEqual((late['date'],late['url']),('2026-11-10',cbo['url']))
        # Never date the gap from an unconfirmed calendar, another quarter or the future.
        for unrate,cbo_record,dates,today in ((latest,cbo,{**calendar,'2026-11':'2026-12-05'},'2026-12-16'),(latest,cbo,{'2026-11':'2026-12-04'},'2026-12-16'),
                (latest,{**cbo,'period':'2026 Q2'},calendar,'2026-12-16'),(None,cbo,calendar,'2026-12-16'),(latest,None,calendar,'2026-12-16'),
                (latest,cbo,{**calendar,'2026-09':'2026-08-30'},'2026-12-16'),(final,cbo,{},'2026-10-01')):
            self.assertIsNone(labor.gap_release(gap,unrate,cbo_record,dates,today))

    def test_cps_transition_rates_use_the_complete_origin_row(self):
        months = pd.period_range('2024-01', periods=4, freq='M')
        rows = [
            (('lns17000000', 'lns17400000', 'lns17800000'), (900, 30, 70)),
            (('lns17100000', 'lns17500000', 'lns17900000'), (25, 55, 20)),
            (('lns17200000', 'lns17600000', 'lns18000000'), (50, 80, 1870)),
        ]
        items = [
            dict(id=key, _levels=pd.Series([value, value if i else np.nan, 0, value], index=months))
            for ids, values in rows for i, (key, value) in enumerate(zip(ids, values))
        ]
        rates = {item['id']: item for item in labor.cps_transition_rates(items)}
        self.assertEqual(len(rates), 9)
        for ids, values in rows:
            for key, value in zip(ids, values):
                item = rates[key+'_rate']
                self.assertEqual(item['unit'], 'percent')
                self.assertTrue(item['dashboard_only'])
                expected = 100*value/sum(values)
                pd.testing.assert_series_equal(item['_rates']['reported'],
                    pd.Series([expected, np.nan, np.nan, expected], index=months, name=key))

    def test_caldara_labor_index_retains_provider_levels_and_units(self):
        raw=b'date,index_all_shortage,energy_shortage,food_shortage,industry_shortage,labor_shortage\n2016m1,10,1,2,3,4\n2016m2,20,2,4,6,8\n'
        item=labor.parse_caldara_labor(raw)[0]
        self.assertEqual(item['id'],'shortage_labor')
        self.assertEqual(item['unit'],'index_level')
        self.assertEqual(item['measure_type'],'labor_level')
        self.assertEqual(item['_rates']['reported'].tolist(),[4,8])
        self.assertTrue(item['_rates']['year'].isna().all())

    def test_live_snapshot_units_alignment_and_payroll_changes(self):
        d=json.loads((labor.ROOT/'labor-data.json').read_text());series={s['id']:s for s in d['series']};n=len(d['dates'])
        self.assertGreater(len(series),150)
        self.assertEqual(len(series),len(d['series']))
        self.assertFalse(labor.EXCLUDED_ATLANTA.intersection(series))
        self.assertEqual({i for _,ids,_ in d['groups'] for i in ids},set(series))
        for s in series.values():
            self.assertEqual(len(s['levels']),n,s['id'])
            for h,v in s['rates'].items():
                self.assertEqual(len(v),n,(s['id'],h))
                self.assertTrue(all(x is None or np.isfinite(x) for x in v))
                if s['frequency']=='Quarterly':self.assertTrue(all(x is None or int(date[-2:])%3==0 for date,x in zip(d['dates'],v)))
            if s['measure_type']=='labor_level':self.assertEqual(s['rates']['reported'],s['levels'])
        for key in ['payems','ce16ov']:
            i=d['dates'].index(series[key]['through'])
            self.assertAlmostEqual(series[key+'_change']['rates']['reported'][i],series[key]['levels'][i]-series[key]['levels'][i-1])
        q=series['census_labor_shortage'];self.assertEqual(q['unit'],'percent');self.assertEqual(q['frequency'],'Quarterly')
        baseline=[v for date,v in zip(d['dates'],q['levels']) if '2016-01'<=date<='2019-12' and v is not None]
        self.assertEqual(len(baseline),16)
        self.assertEqual(series['sahmrealtime']['unit'],'pp')
        self.assertTrue(all(s.get('benchmark_unavailable') for s in series.values() if s['id'].startswith(('adp_','indeed_'))))
        self.assertLessEqual(pd.Period(d['latest_month'],freq='M'),labor.observation_month())
        self.assertLessEqual(pd.Period(series['nrou']['through'],freq='M'),(labor.observation_month().asfreq('Q')-1).asfreq('M'))
        for s in d['series']:
            if s['group'] in ['Employment · Payroll levels','Employment · Household survey']:
                self.assertEqual(s['measure_type'],'labor_level',s['id'])
                self.assertEqual(s['unit'],'thousands',s['id'])
                self.assertTrue(all(v is None for v in s['rates']['year']),s['id'])
        columns=pd.read_csv(labor.ROOT/'labor.csv',nrows=0).columns
        self.assertNotIn('payems_year',columns)
        self.assertIn('payems_change_reported',columns)
        self.assertIn('payems_reported',columns)
        exported=pd.read_csv(labor.ROOT/'labor.csv').set_index('date')['payems_reported']
        observed=pd.Series(series['payems']['levels'],index=d['dates'],dtype=float).dropna()
        np.testing.assert_allclose(exported.loc[observed.index],observed)
        public={s['id']:s for s in labor.public_labor_snapshot(d)['series']}
        self.assertFalse({'ce16ov','uspriv'} & public.keys())
        self.assertIn('payems',public)
        self.assertEqual(public['payems']['measure_type'],'labor_level')
        self.assertEqual(public['payems']['unit'],'thousands')
        self.assertEqual(public['payems']['levels'],series['payems']['levels'])
        self.assertTrue({'payems_change','ce16ov_change','uspriv_change','sf_fed_weather_payrolls'} <= public.keys())

    def test_weather_adjustment_uses_regional_model_and_published_values(self):
        workbook=pd.DataFrame({'Time':['May 2026 ','Jun. 2026'],
                               'Official BLS':[63,31],
                               'Weather effect on employment change (thousands; Regional-Heterogeneity Model)':[-168.58,-29.01]})
        page=b'Updated 7/2/2026 Weather-Adjusted Change in Total Nonfarm Employment Jun 2026 31 83 60 Sources'
        with patch.object(labor.pd,'read_excel',return_value=workbook):
            item=labor.weather_adjusted_payrolls(lambda _:page)
        self.assertEqual(item['_rates']['reported'].tolist(),[232,60])
        self.assertEqual(item['_release']['date'],'2026-07-02')
        self.assertEqual(item['unit'],'thousands')
        self.assertTrue(item['dashboard_only'])

    def test_late_sf_fed_update_is_used_with_the_previous_workbook(self):
        workbook=pd.DataFrame({'Time':['Sep 2020 '],
                               'Official BLS':[100],
                               'Weather effect on employment change (thousands; Regional-Heterogeneity Model)':[5]})
        first=b'Updated 10/2/2020 Weather-Adjusted Change in Total Nonfarm Employment Sep 2020 100 94 95 Sources'
        late=b'Updated 11/9/2020 Weather-Adjusted Change in Total Nonfarm Employment Sep 2020 100 94 95 Oct 2020 110 105 101 Sources'
        with patch.object(labor.pd,'read_excel',return_value=workbook):
            previous=labor.weather_adjusted_payrolls(lambda _:first)
            updated=labor.weather_adjusted_payrolls(lambda _:late)
        self.assertEqual(previous['through'],'2020-09')
        self.assertEqual(updated['through'],'2020-10')
        self.assertEqual(updated['_rates']['reported'].tolist(),[95,101])
        self.assertEqual(updated['_release']['date'],'2020-11-09')

    def test_claims_and_percentage_denominators(self):
        d=json.loads((labor.ROOT/'labor-data.json').read_text());series={s['id']:s for s in d['series']}
        for key in ('icsa','ccsa'):
            self.assertEqual(series[key]['unit'],'thousands')
            self.assertLess(max(v for v in series[key]['levels'] if v is not None),50000)
            self.assertIn('thousands of people',series[key]['definition'])
        self.assertEqual(series['longterm_share']['code'],'LNS13025703')
        self.assertIn('all unemployed people',series['longterm_share']['definition'])
        self.assertIn('employment plus job openings',series['jtsjor']['definition'])
        self.assertIn('Denominator: employment in the same sector',series['jtshir']['definition'])
        for item in series.values():
            if item['unit']=='percent':
                self.assertTrue(any(word in item['definition'].lower() for word in ('denominator','divided by','among plants','compares wages')),item['id'])

    def test_unavailable_sources_preserve_validated_histories(self):
        before=json.loads((labor.ROOT/'labor-data.json').read_text());published=[]
        with patch.object(labor,'fetch',side_effect=OSError('Fixture source unavailable')),patch.object(labor,'publish',side_effect=published.append):
            with self.assertRaisesRegex(RuntimeError,'Fixture source unavailable'):labor.run()
        if published:
            after={s['id']:s for s in published[0]['series']}
            existing={s['id'] for s in before['series']}
            derived_rates={s['id']+'_rate' for s in before['series']
                           if s['group']=='Flows · CPS transitions' and s['name'].startswith('Labor Force Flows ')}
            self.assertEqual(set(after),existing|derived_rates)
            for s in before['series']:
                self.assertEqual(after[s['id']]['levels'],s['levels'],s['id'])
                self.assertEqual(after[s['id']]['rates'],s['rates'],s['id'])

    def test_individual_update_dates_match_displayed_periods(self):
        d=json.loads((labor.ROOT/'labor-data.json').read_text());records=d['series_releases']
        # Posting dates are optional when the provider metadata is unavailable.
        # Missing metadata must not prevent the next source refresh from running.
        self.assertLessEqual(set(records),{s['id'] for s in d['series']})
        for s in d['series']:
            if s['id'] not in records:continue
            r=records[s['id']]
            self.assertEqual(r['period'],s.get('source_period',s['through']),s['id'])
            self.assertRegex(r['date'],r'^\d{4}-\d{2}-\d{2}$')
            self.assertTrue(r['url'].startswith('https://'))
        if 'nrou' in records:self.assertIn(records['nrou']['kind'],('FRED updated','Catalog updated'))
        if 'indeed_overall' in records:self.assertEqual(records['indeed_overall']['kind'],'Data updated')
        if {'real_ces0500000003','ces0500000003'}<=records.keys() and 'cpiaucsl' in d['input_releases']:
            self.assertEqual(records['real_ces0500000003']['date'],max(records['ces0500000003']['date'],d['input_releases']['cpiaucsl']['date']))

    def test_prior_posting_date_only_survives_identical_observations(self):
        series=dict(id='indeed_overall',through='2026-10',levels=[3.,4.])
        record=dict(date='2026-11-15',period='2026-10',kind='Data updated')
        prior=dict(dates=['2026-09','2026-10'],series=[series],series_releases={'indeed_overall':record})
        self.assertEqual(labor.unchanged_release(prior,prior['dates'],series),record)
        self.assertIsNone(labor.unchanged_release(prior,prior['dates'],{**series,'levels':[3.,4.1]}))
        self.assertIsNone(labor.unchanged_release(prior,prior['dates'],{**series,'through':'2026-11'}))

if __name__=='__main__':unittest.main()
