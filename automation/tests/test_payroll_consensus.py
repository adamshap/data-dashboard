from pathlib import Path
from datetime import datetime,timedelta
import sys,json,unittest
import numpy as np
import pandas as pd
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from payroll_consensus import FEED, early_calendar_url, feed_forecast,refresh,values,jobs_thousands


class ConsensusTests(unittest.TestCase):
    def setUp(self):
        self.now=datetime.fromisoformat('2026-12-03T03:00:00-05:00')
        self.event=dict(title='Non-Farm Employment Change',country='USD',date='2026-12-04T08:30:00-05:00',forecast='92K',previous='165K',actual='999K')
        self.empty=dict(schema_version=1,units='thousands',forecasts=[])

    def test_uses_forecast_not_actual_previous_or_adp(self):
        adp={**self.event,'title':'ADP Non-Farm Employment Change','forecast':'80K'}
        result=feed_forecast(json.dumps([adp,self.event]),'2026-11',self.now)
        self.assertEqual(result['value'],92)
        self.assertNotIn('actual',result)
        self.assertIsNone(feed_forecast(json.dumps([{**self.event,'forecast':''}]),'2026-11',self.now))
        self.assertIsNone(feed_forecast(json.dumps([self.event]),'2026-12',self.now))

    def test_early_consensus_then_release_week_handoff(self):
        now=datetime.fromisoformat('2026-12-06T12:00:00-05:00')
        release='2027-01-08T13:30:00Z'
        event=dict(country='US',ticker='ECONOMICS:USNFP',referenceDate='2026-12-31T00:00:00Z',
                   date=release,forecastRaw=75000,actualRaw=None,previousRaw=999000)
        url=early_calendar_url('2026-12')
        self.assertIn('2027-01-01',url)
        self.assertIn('2027-02-01',url)
        def sources(rows, weekly=None):
            return lambda address: json.dumps((weekly or []) if address==FEED else {'result':rows})
        def read(content, at, rows, weekly=None):
            return refresh(content,'2026-12',at,sources(rows,weekly))
        bad=[{**event,'ticker':'ECONOMICS:USMP'}, {**event,'referenceDate':'2026-11-30'},
             {**event,'forecastRaw':None}, {**event,'actualRaw':1000}, {**event,'actual':0}]
        self.assertFalse(read(self.empty,now,bad)['forecasts'])
        saved=read(self.empty,now,[*bad,event])
        row=saved['forecasts'][0]
        self.assertEqual((row['value'],row['source_url'],row['first_captured_at']),(75,url,now.isoformat()))
        dates=pd.period_range('2026-12',periods=1,freq='M')
        self.assertEqual(values(saved,dates,dates,now)[0],75)
        revised=read(saved,now+timedelta(days=1),[{**event,'forecastRaw':0}])
        self.assertEqual(revised['forecasts'][0]['value'],0)
        week=datetime.fromisoformat('2027-01-06T09:00:00-05:00')
        late=read(revised,week,[event],[{**self.event,'date':release,'forecast':'80K'}])
        self.assertEqual(late['forecasts'][0]['value'],77.5)
        self.assertEqual(len(late['forecasts'][0]['components']),2)
        self.assertEqual(late['forecasts'][0]['first_captured_at'],now.isoformat())
        self.assertEqual(read(late,week+timedelta(hours=2),[event])['forecasts'],late['forecasts'])
        changed=read(late,week+timedelta(hours=3),[{**event,'forecastRaw':70000}])
        self.assertEqual(changed['forecasts'][0]['value'],75)
        weekly_only=read(saved,week,[],[{**self.event,'date':release,'forecast':'80K'}])
        self.assertEqual(weekly_only['forecasts'][0]['value'],80)
        same_in_week=read(saved,week,[event])
        combined=read(same_in_week,week+timedelta(hours=3),[],[{**self.event,'date':release,'forecast':'80K'}])
        self.assertEqual(combined['forecasts'][0]['value'],77.5)
        self.assertFalse(read(self.empty,week+timedelta(days=3),[event])['forecasts'])

    def test_unit_conversion_and_ambiguous_units(self):
        self.assertEqual(jobs_thousands('-1.2M'),-1200)
        self.assertEqual(jobs_thousands('1,250K'),1250)
        for bad in ['92','3%','NaNK','100M']:
            with self.assertRaises(ValueError):jobs_thousands(bad)

    def test_no_capture_after_release_or_ambiguous_delayed_period(self):
        after=datetime.fromisoformat('2026-12-04T08:31:00-05:00')
        self.assertIsNone(feed_forecast(json.dumps([self.event]),'2026-11',after))
        self.assertIsNone(feed_forecast(json.dumps([self.event]),'2026-10',self.now))

    def test_cached_live_value_survives_provider_failure_but_not_rollover(self):
        saved=refresh(self.empty,'2026-11',self.now,lambda url:json.dumps([self.event] if url==FEED else {'result':[]}))
        def offline(_):raise RuntimeError('provider offline')
        retained=refresh(saved,'2026-11',self.now+timedelta(hours=2),offline)
        dates=pd.period_range('2026-11','2026-12',freq='M')
        self.assertEqual(values(retained,dates,dates-1,self.now)[-1],92)
        self.assertTrue(np.isnan(values(retained,dates,pd.PeriodIndex(['2026-10','2026-12'],freq='M'),self.now)[-1]))
        after=datetime.fromisoformat('2026-12-04T08:31:00-05:00')
        self.assertTrue(np.isnan(values(retained,dates,dates-1,after)[-1]))
        self.assertEqual(saved,refresh(saved,'2026-11',self.now,lambda url:json.dumps([self.event] if url==FEED else {'result':[]})))

    def test_future_capture_and_delayed_historical_release_cannot_leak(self):
        dates=pd.period_range('2026-10','2026-12',freq='M')
        row=feed_forecast(json.dumps([self.event]),'2026-11',self.now)
        row['captured_at']='2026-12-04T09:00:00-05:00'
        self.assertTrue(np.isnan(values({**self.empty,'forecasts':[row]},dates,dates-1,self.now)[-1]))
        old=dict(target_period='2026-09',value=80,release_at='2026-11-20T08:30:00-05:00',provenance='historical_calendar_forecast')
        self.assertTrue(np.isnan(values({**self.empty,'forecasts':[old]},dates,dates-1,self.now)[0]))


if __name__=='__main__':unittest.main()
