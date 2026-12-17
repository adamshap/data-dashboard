"""Check vintage and target-release boundaries for the GDP surprise nowcast."""
import sys
from datetime import datetime
from pathlib import Path
import unittest
from unittest.mock import patch

import pandas as pd

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from gdp_nowcast import EASTERN, pending_release_forecast, qtd_growth, training_sample
from gdp_release_nowcast import late_nowcast


class GDPNowcastTests(unittest.TestCase):
    def test_live_vintage_dates_follow_available_archives(self):
        from gdp_consensus import features, FILES
        archives = {}
        for key in FILES:
            freq = 'Q' if key in ('gdp','consumption') else 'M'
            dates = pd.period_range('2000-01','2026-12',freq=freq)
            archives[key] = pd.DataFrame({pd.Period(month,'M'):range(1,len(dates)+1)
                for month in ('2026-10','2026-11','2026-12')},index=dates)
        archives['payroll'] = archives['payroll'].iloc[:,:1]
        stamps = {}
        features(archives,datetime(2026,12,15),vintages=stamps)
        self.assertEqual(stamps,{k:('2026-10' if k=='payroll' else '2026-11') for k in FILES})

    def test_late_nowcast_adjusts_gdpnow_only_when_consensus_differs(self):
        training=pd.period_range('2018Q1','2019Q4',freq='Q')
        covid=pd.Period('2020Q4',freq='Q')
        target=pd.Period('2026Q4',freq='Q')
        now=datetime(2027,1,21,12,tzinfo=EASTERN)
        release=now.replace(day=28,hour=8,minute=30)
        rows=[]
        surveys=[]
        outcomes={}
        for index, quarter in enumerate([*training,covid,target],1):
            stamp=quarter.end_time.normalize()+pd.Timedelta(days=28)
            rows.append(dict(target=quarter,release=stamp,date=stamp-pd.Timedelta(days=7),gdpnow=3.))
            consensus=3. if quarter==target else 3.-index
            surveys.append(dict(target=quarter,consensus=consensus,released=quarter.start_time.date()))
            outcomes[quarter]=3.+.5*(consensus-3.)
        labels=pd.Series(outcomes)
        forecasts=pd.DataFrame(rows)
        surveys.append(dict(target=target,consensus=20.,released=now.date().replace(day=22)))
        survey=pd.DataFrame(surveys)
        with patch('gdp_release_nowcast.atlanta_forecasts',return_value=forecasts), \
             patch('gdp_release_nowcast.survey_history',return_value=survey):
            agreement=late_nowcast({},b'',release,now,target,labels,2020)
            self.assertEqual(agreement['value'],3.)
            survey.loc[(survey.target==target)&(survey.released<=now.date()),'consensus']=2.
            corrected=late_nowcast({},b'',release,now,target,labels,2020)
            self.assertGreater(corrected['value'],2.5)
            self.assertLess(corrected['value'],3.)
            self.assertAlmostEqual(corrected['value'],corrected['consensus']+corrected['predicted_surprise'])
            labels.at[covid]=1000.
            self.assertEqual(late_nowcast({},b'',release,now,target,labels,2020),corrected)

    def test_same_gdpnow_and_consensus_do_not_drift_on_a_quiet_day(self):
        target=pd.Period("2026Q4",freq="Q")
        now=datetime(2027,1,20,12,tzinfo=EASTERN)
        release=now.replace(day=28,hour=8,minute=30)
        rows, surveys, outcomes = [], [], {}
        for i,q in enumerate([*pd.period_range("2017Q1","2019Q4",freq="Q"),target]):
            day=q.end_time.normalize()+pd.Timedelta(days=28)
            for lead in ([8] if q==target else [8,7]):
                rows.append(dict(target=q,release=day,date=day-pd.Timedelta(days=lead),
                                 gdpnow=(2. if lead==8 else 1.+i*.15)))
            surveys.append(dict(target=q,consensus=1.+.2*i,released=q.start_time.date()))
            outcomes[q]=1.4+.12*i
        forecasts=pd.DataFrame(rows)
        with patch("gdp_release_nowcast.atlanta_forecasts",return_value=forecasts), \
             patch("gdp_release_nowcast.survey_history",return_value=pd.DataFrame(surveys)):
            first=late_nowcast({},b"",release,now,target,pd.Series(outcomes),2020)
            self.assertEqual(first,late_nowcast({},b"",release,now.replace(day=21),target,pd.Series(outcomes),2020))

    def test_delayed_gdpnow_does_not_switch_back(self):
        from gdp_nowcast import check_gdpnow_vintage
        prior=dict(target_quarter="2026Q4",input_vintage="2026-12-29")
        with self.assertRaisesRegex(ValueError,"regressed"):
            check_gdpnow_vintage(prior,None,datetime(2026,12,30))
        with self.assertRaisesRegex(ValueError,"regressed"):
            check_gdpnow_vintage(prior,dict(target_period="2026Q4",input_vintage="2026-12-28"),datetime(2027,1,5))
        check_gdpnow_vintage(prior,None,datetime(2027,2,1))

    def test_uses_first_gdpnow_for_current_quarter_with_existing_calibration(self):
        calendar=(
            'BEGIN:VEVENT\nSUMMARY:GDP (Advance Estimate)\\, 3rd Quarter 2026\n'
            'DTSTART;TZID=America/New_York:20261028T083000\nEND:VEVENT\n'
            'BEGIN:VEVENT\nSUMMARY:GDP (Advance Estimate)\\, 4th Quarter and Year 2026\n'
            'DTSTART;TZID=America/New_York:20270128T083000\nEND:VEVENT\n'
        )
        target=pd.Period('2026Q4',freq='Q')
        first=datetime(2026,10,29,12,tzinfo=EASTERN)
        prior=pd.period_range('2018Q1','2019Q4',freq='Q')
        # Older quarters have readings at the existing 42-day fit cap.
        # An uncapped fit at the new 91-day activation would have no sample.
        rows, surveys, labels = [], [], {}
        for i, quarter in enumerate(prior, 1):
            release=quarter.end_time.normalize()+pd.Timedelta(days=28)
            rows.append(dict(target=quarter,release=release,date=release-pd.Timedelta(days=42),gdpnow=3.))
            surveys.append(dict(target=quarter,released=quarter.start_time.date(),consensus=3.-i/8))
            labels[quarter]=3.-i/16
        rows.extend([dict(target=target-1,release=pd.Timestamp('2026-10-28'),date=pd.Timestamp('2026-10-27'),gdpnow=2.),
                     dict(target=target,release=pd.Timestamp('2027-01-28'),date=pd.Timestamp(first.date()),gdpnow=3.)])
        surveys.append(dict(target=target,released=target.start_time.date(),consensus=3.))
        available=pd.Series({target-1:pd.Period('2026-11',freq='M')})
        labels=pd.Series(labels)
        with patch('gdp_nowcast.archive'), patch('gdp_nowcast.first_releases',return_value=(labels,available)), \
             patch('gdp_release_nowcast.atlanta_forecasts',return_value=pd.DataFrame(rows)), \
             patch('gdp_release_nowcast.survey_history',return_value=pd.DataFrame(surveys)):
            self.assertIsNone(pending_release_forecast({},first.replace(day=28),str(target),lambda:calendar,lambda _:b'GDPNow'))
            forecast=pending_release_forecast({},first,str(target),lambda:calendar,lambda _:b'GDPNow')
        self.assertEqual(forecast['target_period'],'2026Q4')
        self.assertEqual(forecast['target_period'],str(target))
        self.assertEqual(forecast['input_vintage'],'2026-10-29')
        self.assertEqual(forecast['value'],3.)

    def test_keeps_prior_quarter_until_the_advance_estimate_arrives(self):
        vintage_calendar=(
            'BEGIN:VEVENT\nSUMMARY:GDP (Advance Estimate)\\, 4th Quarter and Year 2026\n'
            'DTSTART;TZID=America/New_York:20270128T083000\nEND:VEVENT\n'
        )
        target=pd.Period('2026Q4',freq='Q')
        before=datetime(2027,1,28,8,29,tzinfo=EASTERN)
        after=before.replace(minute=30)
        labels=pd.Series({target:2.3})
        available=pd.Series({target:pd.Period('2027-02',freq='M')})
        with patch('gdp_nowcast.archive'), patch('gdp_nowcast.first_releases',return_value=(labels,available)), \
             patch('gdp_nowcast.late_nowcast',return_value={'target_period':str(target)}) as late:
            forecast=pending_release_forecast({},before,str(target),lambda:vintage_calendar,lambda _:b'GDPNow')
            self.assertEqual(forecast['target_period'],str(target))
            self.assertEqual(late.call_args.args[3:],(before,target,labels,2020))
            held = pending_release_forecast({},after,str(target),lambda:vintage_calendar,lambda _:b'GDPNow')
            self.assertEqual(held['target_period'],str(target))
            self.assertIsNone(pending_release_forecast({},after,str(target+1),lambda:vintage_calendar))
            self.assertEqual(late.call_count,2)

    def test_training_uses_completed_release_months_and_excludes_2020(self):
        periods=['2019-12','2020-12','2021-09','2022-12','2022-11']
        available=['2020-01','2021-01','2021-10','2023-03','2023-01']
        data=pd.DataFrame({
            'origin':pd.PeriodIndex(periods,freq='M'),
            'target':pd.PeriodIndex(periods,freq='M').asfreq('Q'),
            'available':pd.PeriodIndex(available,freq='M'),
            'actual':[2.,4.,3.,1.,1.],
        })
        sample=training_sample(data,pd.Period('2023-03',freq='M'))
        self.assertEqual(list(map(str,sample.target)),['2019Q4','2021Q3'])

    def test_partial_quarter_uses_only_the_available_vintage(self):
        months=pd.period_range('2026-07','2026-12',freq='M')
        source=pd.DataFrame({
            pd.Period('2026-11',freq='M'):[100.,100.,100.,101.,None,None],
            pd.Period('2026-12',freq='M'):[100.,100.,100.,107.,108.,None],
        },index=months)
        self.assertAlmostEqual(qtd_growth(source,pd.Period('2026Q4',freq='Q'),pd.Period('2026-11',freq='M')),
                               100*((101/100)**4-1))


if __name__=='__main__':
    unittest.main()
