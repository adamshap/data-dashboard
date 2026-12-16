"""Release dates must describe the exact data vintage, never a download time."""
from datetime import datetime, timezone
from pathlib import Path
import json
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import patch
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from source_releases import collect, record, due

NOW = datetime(2026, 11, 29, 12, tzinfo=timezone.utc)


def series(source, key='example', period='2026-10', **extra):
    return {'id':key, 'source':source, 'through':period, **extra}


class ReleaseDatesTests(unittest.TestCase):
    def test_cpi_breadth_release_tracks_component_vintage_not_last_computable_yoy(self):
        records, errors = self.collect([series('BLS · CPI breadth',period='2026-09',source_as_of='2026-10')],{
            'cpi.htm':'CONSUMER PRICE INDEX – October 2026 embargoed until 8:30 a.m. November 10, 2026'})
        self.assertFalse(errors)
        self.assertEqual(records['BLS · CPI breadth']['period'],'2026-10')
        self.assertEqual(records['BLS · CPI breadth']['date'],'2026-11-10')

    def collect(self, items, pages, previous=None):
        def fetch(url):
            for suffix, body in pages.items():
                if url.endswith(suffix):
                    return body.encode() if isinstance(body, str) else body
            raise OSError('source unavailable')
        return collect({'series':items}, previous, fetch, NOW)

    def test_cleveland_cpi_and_pce_are_independent(self):
        records, errors = self.collect([series('Cleveland Fed','median_pce'),series('Cleveland Fed','median_cpi')],{
            'median-pce-inflation':'Latest Numbers Change in median PCE: +0.3% in October 2026 Update Schedule Last updated <br>November 25, 2026 Next update December 23, 2026',
            'median-cpi':'Latest Numbers Change in median CPI: +0.3% in October 2026 Update Schedule Last updated <br>November 10, 2026 Next update December 10, 2026'})
        self.assertFalse(errors)
        self.assertEqual(records['Cleveland Fed · PCE']['date'],'2026-11-25')
        self.assertEqual(records['Cleveland Fed · CPI']['date'],'2026-11-10')

    def test_mct_uses_latest_release_not_observation_month(self):
        records, errors = self.collect([series('New York Fed MCT')],{'mct-chart-meta-content.json':json.dumps({'--#mct':{'chart-update-note':'October 2026 Update','chart-latest-release':'10:00 a.m. ET November 27, 2026'}})})
        self.assertFalse(errors)
        self.assertEqual(records['New York Fed MCT']['date'],'2026-11-27')
        self.assertEqual(records['New York Fed MCT']['kind'],'Released')

    def test_atlanta_bie_year_comes_from_publication_timestamp(self):
        records, errors = self.collect([series('Atlanta Fed BIE',period='2026-11')],{'research-data':json.dumps({'ResearchData':[{'IconAlias':'BIE','Name':'Business Inflation Expectations (November data)','UpdatedDate':'2026-11-18T10:00:00'}]})})
        self.assertFalse(errors)
        self.assertEqual(records['Atlanta Fed BIE']['date'],'2026-11-18')

    def test_sf_visible_note_ignores_stale_seo_dates(self):
        records, errors = self.collect([series('SF Fed')],{'cyclical-and-acyclical-core-pce-inflation/':'<meta content="Updated 4/30/2026"><h1>Cyclical</h1><p>Updated 11/25/2026</p>', 'cyclical_acyclical_data_chart_1.csv':'Year-month,Cyclical\n2026m10,3.5\n'})
        self.assertFalse(errors)
        self.assertEqual(records['SF Fed']['date'],'2026-11-25')

    def test_failed_fetch_preserves_only_matching_vintage(self):
        old={'New York Fed MCT':{'date':'2026-11-27','period':'2026-10','kind':'Released','url':'https://www.newyorkfed.org/'}}
        kept, errors = self.collect([series('New York Fed MCT')],{},old)
        self.assertEqual(kept,old)
        self.assertTrue(errors)
        missing, _ = self.collect([series('New York Fed MCT',period='2026-11')],{},old)
        self.assertEqual(missing,{})

    def test_source_ahead_of_download_cannot_date_old_data(self):
        records, errors = self.collect([series('New York Fed MCT')],{'mct-chart-meta-content.json':json.dumps({'--#mct':{'chart-update-note':'November 2026 Update','chart-latest-release':'10:00 a.m. ET November 27, 2026'}})})
        self.assertEqual(records,{})
        self.assertTrue(errors)

    def test_future_and_pre_observation_dates_are_rejected(self):
        for value in ('2026-12-01','2026-09-30'):
            with self.assertRaises(ValueError):
                record(value,'2026-10','Released','https://example.com',NOW)
        self.assertEqual(record('2026-11-16','2026 Q4','Released','https://example.com',NOW)['period'],'2026 Q4')

    def test_dallas_uses_latest_not_next_update(self):
        records, errors = self.collect([series('Dallas Fed')],{'/pce':'Latest update: Nov. 25 Next update: Dec. 23 October 2026'})
        self.assertFalse(errors)
        self.assertEqual(records['Dallas Fed']['date'],'2026-11-25')

    def test_bls_fallback_is_explicitly_fred_posting(self):
        records, errors = self.collect([series('BLS via FRED')],{'CPIAUCSL':'<span class="series-meta-updated-date">Nov 10, 2026</span><input id="coed" value="2026-10-01">'})
        self.assertFalse(errors)
        self.assertEqual(records['BLS via FRED']['kind'],'FRED updated')

    def test_ppi_and_import_dates_use_their_own_releases(self):
        records, errors = self.collect([series('BLS · Producer prices'),series('BLS · Import prices')],{
            'ppi.htm':'Transmission of material in this release is embargoed until USDL 26-1687 8:30 a.m. (ET) Friday, November 13, 2026 PRODUCER PRICE INDEXES - OCTOBER 2026',
            'ximpim.htm':'Transmission of material in this release is embargoed until USDL 26-1711 8:30 a.m. (ET) Tuesday, November 17, 2026 U.S. IMPORT AND EXPORT PRICE INDEXES - OCTOBER 2026'})
        self.assertFalse(errors)
        self.assertEqual(records['BLS · Producer prices']['date'],'2026-11-13')
        self.assertEqual(records['BLS · Import prices']['date'],'2026-11-17')
        self.assertEqual(records['BLS · Import prices']['kind'],'Released')

    def test_wrong_month_or_outage_never_reuses_old_ppi_release(self):
        old={'BLS · Producer prices':{'date':'2026-11-13','period':'2026-10','kind':'Released','url':'https://www.bls.gov/news.release/ppi.htm'}}
        records, errors = self.collect([series('BLS · Producer prices',period='2026-11')],{
            'ppi.htm':'embargoed until Friday, November 13, 2026 PRODUCER PRICE INDEXES - OCTOBER 2026',
            'PPIFIS':'<span class="series-meta-updated-date">Nov 13, 2026</span><input id="coed" value="2026-10-01">'},old)
        self.assertEqual(records,{})
        self.assertTrue(errors)

    def test_michigan_calendar_requires_published_matching_results(self):
        pages={'www.sca.isr.umich.edu/':'<h1>Final Results for November 2026</h1>', 'survey-info.php':'<a href="fetchdoc.php?docid=42">2026 Release Dates</a>', 'fetchdoc.php?docid=42':b'pdf'}
        page=SimpleNamespace(extract_text=lambda:'November 6 November Prelim November 20 November Final December 4 December Prelim')
        with patch('pypdf.PdfReader',return_value=SimpleNamespace(pages=[page])):
            records, errors = self.collect([series('Michigan Surveys of Consumers',period='2026-11')],pages)
            self.assertFalse(errors)
            self.assertEqual(records['Michigan Surveys of Consumers']['date'],'2026-11-20')
            pages['www.sca.isr.umich.edu/']='Preliminary Results for November 2026'
            records, errors = self.collect([series('Michigan Surveys of Consumers',period='2026-11')],pages)
            self.assertEqual(records['Michigan Surveys of Consumers']['date'],'2026-11-06')
            self.assertEqual(records['Michigan Surveys of Consumers']['kind'],'Released · prelim')
            records, errors = self.collect([series('Michigan Surveys of Consumers',period='2026-10')],pages)
            self.assertEqual(records,{})

    def test_polling_is_independent_and_retries_missing_state(self):
        self.assertTrue(due({},NOW))
        self.assertFalse(due({'release_dates_checked_at':'2026-11-29T10:00:00+00:00'},NOW))
        self.assertTrue(due({'release_dates_checked_at':'2026-11-29T05:00:00+00:00'},NOW))

    def zillow(self, file, stamp, previous=None, period='2026-10'):
        content = {'series':[series('Zillow','zillow_zori',period)], 'sources':{'Zillow':'https://files.example/zori.csv'}}
        return collect(content, previous, lambda url:b'', NOW, posted=lambda url:(file.encode(), stamp))

    def test_zillow_shows_its_file_posting_date_for_the_matching_month(self):
        file = 'RegionID,RegionName,RegionType,2026-09-30,2026-10-31\n1,United States,country,1990.5,1995.1\n2,"New York, NY",msa,3000,3010\n'
        # Evening Eastern time on 16 November is already 17 November in UTC.
        records, errors = self.zillow(file, 'Tue, 17 Nov 2026 02:16:43 GMT')
        self.assertFalse(errors)
        self.assertEqual(records['Zillow'], {'date':'2026-11-16', 'period':'2026-10', 'kind':'File posted', 'url':'https://files.example/zori.csv'})
        # A later re-upload of the same month keeps the first posting date.
        kept, errors = self.zillow(file, 'Mon, 23 Nov 2026 15:00:00 GMT', records)
        self.assertFalse(errors)
        self.assertEqual(kept['Zillow']['date'], '2026-11-16')

    def test_zillow_posting_never_dates_another_month_or_a_file_without_a_time(self):
        ahead = 'RegionID,RegionName,RegionType,2026-10-31,2026-11-30\n1,United States,country,1995.1,1999.9\n'
        blank = 'RegionID,RegionName,RegionType,2026-10-31,2026-11-30\n1,United States,country,1995.1,\n'
        old = {'Zillow':{'date':'2026-10-15', 'period':'2026-09', 'kind':'File posted', 'url':'https://files.example/zori.csv'}}
        for file, stamp, period in ((ahead, 'Tue, 17 Nov 2026 02:16:43 GMT', '2026-10'), (blank, 'Tue, 17 Nov 2026 02:16:43 GMT', '2026-11'),
                                    (ahead, None, '2026-11'), ('RegionID,RegionName\n', 'Tue, 17 Nov 2026 02:16:43 GMT', '2026-10')):
            records, errors = self.zillow(file, stamp, old, period)
            self.assertNotIn('Zillow', records)
            self.assertEqual(len(errors), 1)

    def test_treasury_spreads_are_dated_by_their_latest_trading_day(self):
        rows = [series('U.S. Treasury · Nominal/TIPS spreads', key, '2026-11', source_as_of='2026-11-27',
                       source_release_date='2026-11-27', source_url='https://home.treasury.gov/rates') for key in ('five', 'ten')]
        records, errors = self.collect(rows, {})
        self.assertFalse(errors)
        self.assertEqual(records['U.S. Treasury · Nominal/TIPS spreads'],
            {'date':'2026-11-27', 'period':'2026-11-27', 'kind':'Updated', 'url':'https://home.treasury.gov/rates'})
        del rows[0]['source_release_date']
        records, errors = self.collect(rows[:1], {})
        self.assertFalse(records)
        self.assertEqual(len(errors), 1)
