from pathlib import Path
import sys, unittest
from datetime import date
import numpy as np
import pandas as pd
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from activity_barometer import dataset,training_indices,potential,dial_position,quarter_momentum,fit,predict,PARAMETERS,validate_input_vintage,run
from unittest.mock import patch
from activity_barometer import publication_lag, CONSENSUS_ID

class ActivityBarometerTests(unittest.TestCase):
    def test_source_reordering_preserves_trained_feature_positions(self):
        data=self.fixture()
        order=[s['id'] for s in data['series']]
        reference=dataset(data,'2026-12-01',order)
        reordered={**data,'series':list(reversed(data['series']))}
        result=dataset(reordered,'2026-12-01',order)
        np.testing.assert_array_equal(reference[1],result[1])
        self.assertEqual(reference[4],result[4])
        self.assertEqual(reference[5],result[5])

    def test_census_quarterly_release_delay(self):
        self.assertEqual(publication_lag(dict(source='Census · Manufacturing constraints',frequency='Quarterly')),3)

    def test_local_research_cannot_overwrite_production_predictions(self):
        with patch('activity_barometer.sys.platform','win32'):
            with self.assertRaisesRegex(RuntimeError,'scratch directory'):
                run()

    def test_stale_major_inputs_cannot_receive_a_fresh_nowcast_date(self):
        data=dict(series=[dict(id='real_pce',through='2026-10'),dict(id='industrial_production',through='2026-10'),dict(id='real_gdp',through='2026-09')])
        validate_input_vintage(data,'2026-12-01')
        with self.assertRaisesRegex(ValueError,'stale'):
            validate_input_vintage(data,'2027-07-01')

    def fixture(self):
        dates=pd.period_range('2025-01','2026-12',freq='M')
        q=[float(i) if d.month%3==0 else None for i,d in enumerate(dates)]
        return dict(dates=dates.astype(str).tolist(),series=[
            dict(id='real_gdp',name='GDP',source='BEA · Real GDP',frequency='Quarterly',rates=dict(three=q,year=q)),
            dict(id='real_pce',name='PCE',source='BEA · Household spending',frequency='Monthly',rates=dict(monthly=list(range(24)),year=list(range(24))))])

    def test_unreleased_quarterly_gdp_is_not_a_predictor_or_training_label(self):
        data=self.fixture();dates,X,y,available,names,_=dataset(data,'2026-12-01')
        j=dates.get_loc('2026-12');i=names.index('real_gdp:three:lag0')
        self.assertEqual(X[j,i],20,'September GDP is the last released quarter')
        data['series'][0]['rates']['three'][-1]=999999
        _,changed,changed_y,_,_,_=dataset(data,'2026-12-01')
        np.testing.assert_equal(X,changed,'December GDP cannot enter December inputs')
        ix=training_indices(dates,changed_y,available,j)
        self.assertTrue(all(dates[ix].asfreq('Q-DEC')<pd.Period('2026Q4')))
        self.assertTrue(all(available[ix]<=dates[j]))
        self.assertNotIn(999999,changed_y[ix])

    def test_next_quarter_target_is_withheld_until_its_release_month(self):
        data=self.fixture()
        dates,X,y,available,_,_=dataset(data,'2026-12-01',quarters_ahead=1)
        _,current_X,_,_,_,_=dataset(data,'2026-12-01')
        np.testing.assert_array_equal(X,current_X)
        origin=dates.get_loc('2026-06')
        self.assertEqual(y[origin],20,'June targets September-quarter growth')
        self.assertEqual(available[origin],pd.Period('2026-10',freq='M'))
        self.assertNotIn(origin,training_indices(dates,y,available,dates.get_loc('2026-09')))
        self.assertIn(origin,training_indices(dates,y,available,dates.get_loc('2026-10')))
        self.assertTrue(np.isnan(y[-1]),'The next quarter has no realized GDP at the live origin')

    def test_consensus_is_only_available_after_its_public_release(self):
        q=pd.Period('2026Q4',freq='Q')
        surveys=pd.DataFrame([
            dict(target=q,released=date(2026,8,14),consensus=2.1),
            dict(target=q,released=date(2026,11,16),consensus=2.3),
            dict(target=q+1,released=date(2026,11,16),consensus=8.0),
        ])
        for origin,expected in [('2026-11-15',2.1),('2026-11-16',2.3),('2026-12-01',2.3)]:
            _,X,_,_,features,specs=dataset(self.fixture(),origin,surveys=surveys)
            self.assertEqual(X[-1,features.index(CONSENSUS_ID)],expected)
            self.assertEqual(specs[-1]['id'],CONSENSUS_ID)

    def test_training_can_exclude_2020_gdp_outcomes(self):
        dates=pd.period_range('2019-01','2021-06',freq='M')
        for horizon in (0,1):
            quarters=dates.asfreq('Q-DEC')+horizon
            available=quarters.asfreq('M','end')+1
            ix=training_indices(dates,np.ones(len(dates)),available,len(dates)-1,(2020,))
            self.assertTrue(all(quarters[ix].year!=2020))
            self.assertIn(2019,quarters[ix].year)
            self.assertIn(2021,quarters[ix].year)

    def test_housing_uses_year_over_year_growth_and_twelve_lags(self):
        data=self.fixture()
        ids=('housing_starts','housing_permits','housing_under_construction','housing_completions')
        for key in ids:
            data['series'].append(dict(id=key,name=key,source='Census housing',
                frequency='Monthly',levels=[1000.]*24,
                rates=dict(monthly=[99.]*24,year=list(range(24)))))
        dates,X,_,_,names,specs=dataset(data,'2026-12-01')
        for key in ids:
            self.assertEqual(X[-1,names.index(key+':year:lag0')],22)
            self.assertEqual(X[-1,names.index(key+':year:lag12')],10)
            self.assertNotIn(key+':reported:lag0',names)
            self.assertNotIn(key+':monthly:lag0',names)
            self.assertNotIn(key+':quarter_to_date:lag0',names)
            self.assertEqual(next(s for s in specs if s['id']==key)['rates'],['year'])

    def test_monthly_release_delay_and_twelve_lags(self):
        dates,X,_,_,names,specs=dataset(self.fixture(),'2026-12-01')
        j=dates.get_loc('2026-12')
        self.assertEqual(X[j,names.index('real_pce:monthly:lag0')],22)
        self.assertEqual(X[j,names.index('real_pce:monthly:lag12')],10)
        self.assertEqual({s['id'] for s in specs},{'real_gdp','real_pce'})
        self.assertTrue(np.isnan(X[dates.get_loc('2025-01'),names.index('real_pce:monthly:lag0')]))

    def test_potential_growth_uses_quarterly_compounding(self):
        raw=b'observation_date,GDPPOT\n2025-10-01,100\n2026-01-01,101\n'
        cbo=potential(raw,'<span class="series-meta-updated-date">Feb 27, 2026</span>')
        self.assertAlmostEqual(cbo['growth']['2026Q1'],(1.01**4-1)*100)
        self.assertEqual(cbo['updated'],'2026-02-27')
        with self.assertRaises(ValueError):potential(raw.replace(b'101',b'-1'),'<span class="series-meta-updated-date">Feb 27, 2026</span>')

    def test_utilization_predictor_keeps_percent_level(self):
        data=self.fixture()
        data['series'].append(dict(id='capacity_utilization',name='Capacity utilization',source='Federal Reserve · Capacity utilization',frequency='Monthly',measure_type='utilization',levels=[75.]*24,rates=dict(reported=[75.]*24)))
        dates,X,_,_,names,specs=dataset(data,'2026-12-01')
        self.assertEqual(X[-1,names.index('capacity_utilization:reported:lag0')],75.)
        self.assertNotIn('capacity_utilization:quarter_to_date',names)
        self.assertEqual(next(s for s in specs if s['id']=='capacity_utilization')['rates'],['reported'])

    def test_midpoint_tracks_potential_not_a_fixed_number(self):
        scale=dict(min_gap=-5,max_gap=8)
        for benchmark in (1.4,2.1,3):
            self.assertEqual(dial_position(benchmark,benchmark,scale),.5)
            self.assertEqual(dial_position(benchmark-5,benchmark,scale),0)
            self.assertEqual(dial_position(benchmark+8,benchmark,scale),1)
            self.assertGreater(dial_position(benchmark+1,benchmark,scale),.5)

    def test_quarter_momentum_uses_only_released_months(self):
        dates=pd.period_range('2025-01',periods=9,freq='M')
        levels=pd.Series([100.,100.,100.,101.,102.,5000.,104.,105.,106.],index=dates)
        q=quarter_momentum(levels,dates,1)
        self.assertTrue(np.isnan(q[3]),'April cannot use unreleased April spending')
        self.assertAlmostEqual(q[4],100*((101/100)**4-1))
        self.assertAlmostEqual(q[5],100*((101.5/100)**4-1),'June cannot use June spending')
        changed=levels.copy();changed.iloc[5:]=999999.
        np.testing.assert_equal(q[:6],quarter_momentum(changed,dates,1)[:6])

    def test_xgboost_fits_gdp_directly_without_a_regression_offset(self):
        from xgboost import XGBRegressor
        rng=np.random.default_rng(41)
        X=rng.normal(size=(100,12));y=2+1.2*X[:,0]+.8*X[:,1]
        X[:,11]=np.nan
        with patch.dict(PARAMETERS,dict(n_estimators=10)):
            model,active=fit(X,y,dict(max_depth=2,reg_lambda=50))
            reference=XGBRegressor(**PARAMETERS,max_depth=2,reg_lambda=50,base_score=float(np.mean(y)))
            reference.fit(X[:,active],y)
        self.assertFalse(active[11])
        probe=rng.normal(size=(3,12))
        np.testing.assert_array_equal(predict(model,active,probe),reference.predict(probe[:,active]))
        self.assertEqual(model.get_params()['base_score'],float(np.mean(y)))

if __name__=='__main__':unittest.main()
