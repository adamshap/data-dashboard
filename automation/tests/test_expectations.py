from datetime import datetime,timedelta,timezone
from io import BytesIO
import sys
from pathlib import Path
import unittest
import pandas as pd
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from expectations import parse_ny,parse_michigan,parse_market
from source_status import expectations_due, ny_sce_needs_refresh, ny_sce_retry_due, wti_refresh_due
from spending import parse_michigan as parse_michigan_sentiment

class ExpectationsTests(unittest.TestCase):
    def test_michigan_rates_are_reported_not_transformed(self):
        items=parse_michigan(b'Month,YYYY,PX_MD,PX5_MD\r\r\nOctober,2026,4.7,3.5\r\r\nNovember,2026,3.7,3.3\r\r\n')
        self.assertEqual(items[0]['_rates']['reported'].iloc[-1],3.7)
        self.assertEqual(items[1]['_rates']['reported'].iloc[-1],3.3)
        for item in items:
            self.assertEqual(item['family'],'Expectations')
            self.assertTrue(item['_rates']['monthly'].isna().all())
            self.assertTrue(item['_rates']['year'].isna().all())

    def test_michigan_uses_the_official_release_until_the_csv_catches_up(self):
        release = b'''<h1>Preliminary Results for December 2026</h1>
          <table id="front_table">
            <tr><td>Index of Consumer Sentiment</td><td>55.7</td><td>51.5</td></tr>
            <tr><td>Current Economic Conditions</td><td>50.8</td><td>49.4</td></tr>
            <tr><td>Index of Consumer Expectations</td><td>58.8</td><td>52.9</td></tr>
          </table>
          <a>Long-Run Inflation Expectations in Recent and Longer Historical Context</a>
          <p>Year-ahead inflation expectations ticked down from 3.7% last month to 3.5% this month.
          Long-run inflation expectations were unchanged at 3.2%.</p>'''
        inflation = b'Month,YYYY,PX_MD,PX5_MD\nNovember,2026,3.7,3.3\n'
        indexes = b'Month,YYYY,ICS_ALL\nNovember,2026,51.5\n'
        components = b'Month,YYYY,ICC,ICE\nNovember,2026,49.4,52.9\n'
        items = parse_michigan(inflation,release) + parse_michigan_sentiment(indexes,components,release)
        self.assertEqual({item['through'] for item in items},{'2026-12'})
        self.assertEqual({item['source_edition'] for item in items},{'preliminary'})
        self.assertEqual([item['_rates']['reported'].iloc[-1] for item in items],[3.5,3.2,55.7,50.8,58.8])
        final = parse_michigan(inflation+b'December,2026,3.6,3.2\n',release)
        self.assertEqual(final[0]['_rates']['reported'].iloc[-1],3.6)
        self.assertNotIn('source_edition',final[0])
        with self.assertRaisesRegex(ValueError,'labeled current inflation estimate'):
            parse_michigan(inflation,release.replace(b'to 3.5% this month',b'last month'))

    def test_missed_evening_oil_check_is_covered_by_an_hourly_run(self):
        before=datetime.fromisoformat('2026-12-09T00:55:00+00:00')
        after=datetime.fromisoformat('2026-12-09T01:33:00+00:00')
        self.assertFalse(wti_refresh_due({},before))
        self.assertTrue(wti_refresh_due({'wti_checked_at':before.isoformat()},after))
        self.assertFalse(wti_refresh_due({'wti_checked_at':'2026-12-08T17:10:00-08:00'},after))

    def test_ny_uses_median_expectations_and_distinct_horizons(self):
        rows=[[None]*14 for _ in range(4)]
        for col,name in [(1,'Median one-year ahead expected inflation rate'),(2,'Median three-year ahead expected inflation rate'),(10,'Median five-year ahead expected inflation rate')]:rows[3][col]=name
        rows.extend([[202609,3.9,3.3]+[None]*7+[3.0]+[None]*3,[202610,3.8,3.2]+[None]*7+[2.9]+[None]*3])
        b=BytesIO();pd.DataFrame(rows).to_excel(b,sheet_name='Inflation expectations',index=False,header=False)
        items=parse_ny(b.getvalue())
        self.assertEqual([s['_rates']['reported'].iloc[-1] for s in items],[3.8,3.2,2.9])
        self.assertIn('starting 2 years',items[1]['definition'])
        self.assertIn('starting 4 years',items[2]['definition'])

    def test_market_monthly_average_and_latest_quote_date(self):
        raw=b'observation_date,T5YIE,T10YIE,T5YIFR\n2026-10-29,2,3,4\n2026-10-30,4,5,6\n2026-11-02,6,7,8\n2026-11-03,,,\n'
        items=parse_market(raw)
        self.assertEqual(items[0]['_rates']['reported'].tolist(),[3,6])
        self.assertEqual(items[0]['source_as_of'],'2026-11-02')
        self.assertEqual(items[0]['through'],'2026-11')
        self.assertIn('premiums',items[0]['definition'])

    def test_refresh_schedule_is_independent_of_bea(self):
        now=datetime(2026,11,29,18,tzinfo=timezone.utc)
        self.assertTrue(expectations_due({},now))
        self.assertFalse(expectations_due({'checked_at':(now-timedelta(hours=5)).isoformat()},now))
        self.assertTrue(expectations_due({'checked_at':(now-timedelta(hours=6)).isoformat()},now))

    def test_ny_sce_retry_when_inflation_schedule_is_missed(self):
        now=datetime(2026,12,7,17,tzinfo=timezone.utc)
        series={f'exp_ny_{n}':{'through':'2026-10'} for n in (1,3,5)}
        old={'status':'completed','createdAt':(now-timedelta(minutes=76)).isoformat()}
        recent={'status':'completed','createdAt':(now-timedelta(minutes=60)).isoformat()}
        self.assertTrue(ny_sce_retry_due(series,[old],now))
        self.assertFalse(ny_sce_retry_due(series,[recent],now))
        self.assertFalse(ny_sce_retry_due(series,[{**old,'status':'queued'}],now))
        self.assertFalse(ny_sce_needs_refresh(series,datetime(2026,12,5,4,tzinfo=timezone.utc)))
        series.update({f'exp_ny_{n}':{'through':'2026-11'} for n in (1,3,5)})
        self.assertFalse(ny_sce_retry_due(series,[old],now))
        self.assertTrue(ny_sce_needs_refresh(series,datetime(2027,1,5,17,tzinfo=timezone.utc)))

if __name__=='__main__':unittest.main()
