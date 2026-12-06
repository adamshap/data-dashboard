"""Check vintage and target-release boundaries for the GDP surprise nowcast."""
import sys
from datetime import datetime
from pathlib import Path
import unittest
from unittest.mock import patch

import pandas as pd

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from gdp_nowcast import EASTERN, pending_release_forecast, qtd_growth, training_sample


class GDPNowcastTests(unittest.TestCase):
    def test_keeps_prior_quarter_until_the_scheduled_advance_release(self):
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
            forecast=pending_release_forecast({},before,lambda:vintage_calendar,lambda _:b'GDPNow')
            self.assertEqual(forecast['target_period'],str(target))
            self.assertEqual(late.call_args.args[3:],(before,target,labels,2020))
            self.assertIsNone(pending_release_forecast({},after,lambda:vintage_calendar))
            late.assert_called_once()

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
