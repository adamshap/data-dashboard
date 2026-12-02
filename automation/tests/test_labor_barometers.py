from pathlib import Path
import json, sys, unittest
import numpy as np
import pandas as pd
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from labor_barometers import inputs, targets, training_indices, productivity_benchmark


class LaborBarometerTests(unittest.TestCase):
    def fixture(self):
        dates=pd.period_range('2000-01','2027-03',freq='M')
        eci=[3.+i/100 if d.month%3==0 else None for i,d in enumerate(dates)]
        monthly=list(np.arange(len(dates),dtype=float)+1)
        def series(key,frequency,rates,through,source='BLS'):
            return dict(id=key,name=key,frequency=frequency,rates=rates,through=through,source=source)
        return dict(dates=[str(d) for d in dates],series=[
            series('eciwag','Quarterly',dict(three=eci,year=eci),'2026-09','BLS · Employment cost index'),
            series('vacancy_unemployment','Monthly',dict(reported=monthly),'2026-10'),
            series('unrate','Monthly',dict(reported=monthly),'2026-10')])

    def test_eci_targets_next_released_quarter_and_live_vintage(self):
        d=self.fixture();dates=pd.period_range('2025-01','2026-12',freq='M')
        y,available,periods=targets(d,dates,'wage')
        self.assertEqual(periods[dates.get_loc('2026-09')],'2026Q3')
        self.assertEqual(periods[dates.get_loc('2026-10')],'2026Q4')
        self.assertEqual(periods[-1],'2026Q4')
        self.assertEqual(available[-1],pd.Period('2027-01',freq='M'))
        # Before a January ECI release, a live Q3 snapshot still nowcasts Q4.
        dates=pd.period_range('2025-01','2027-01',freq='M')
        self.assertEqual(targets(d,dates,'wage')[2][-1],'2026Q4')

    def test_tightness_is_three_months_ahead_with_two_month_release_delay(self):
        d=self.fixture();dates=pd.period_range('2025-01','2026-12',freq='M')
        y,available,periods=targets(d,dates,'tightness')
        self.assertEqual(periods[0],'2025-04')
        self.assertEqual(available[0],pd.Period('2025-06',freq='M'))
        ix=training_indices(dates,y,available,len(dates)-1)
        self.assertTrue(all(available[ix]<=dates[-1]))
        self.assertLessEqual(dates[ix[-1]],dates[-1]-5)

    def test_future_observations_do_not_change_historical_predictors(self):
        d=self.fixture();dates,X,names,specs=inputs(d,'2026-12-01');origin=dates.get_loc('2026-06')
        j=names.index('unrate:reported:lag0');k=names.index('unrate:reported:lag12')
        source=d['dates'].index('2026-05')
        self.assertEqual(X[origin,j],d['series'][2]['rates']['reported'][source])
        self.assertEqual(X[origin,k],d['series'][2]['rates']['reported'][source-12])
        changed=json.loads(json.dumps(d))
        for s in changed['series']:
            for values in s['rates'].values():
                for i,date in enumerate(changed['dates']):
                    if date>='2026-06':values[i]=999999.
        altered=inputs(changed,'2026-12-01')[1]
        np.testing.assert_equal(X[:origin+1],altered[:origin+1])
        self.assertEqual({s['id'] for s in specs},{s['id'] for s in d['series']})

    def test_productivity_benchmark_is_ten_year_compounded_growth(self):
        quarters=pd.period_range('2000Q1',periods=48,freq='Q-DEC')
        levels=100*1.02**(np.arange(48)/4)
        raw=('observation_date,OPHNFB\n'+'\n'.join(f'{q.start_time.date()},{v}' for q,v in zip(quarters,levels))).encode()
        benchmark,meta=productivity_benchmark(raw,pd.period_range('2000-01','2012-02',freq='M'))
        self.assertAlmostEqual(benchmark.iloc[-1],4.,places=8)
        self.assertTrue(np.isnan(benchmark.loc['2009-12']))
        self.assertEqual(meta['through'],'2011Q4')


if __name__=='__main__':unittest.main()
