from pathlib import Path
import sys, unittest
import numpy as np
import pandas as pd
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from activity_barometer import dataset,training_indices,potential,dial_position,quarter_momentum,fit,predict,PARAMETERS,validate_input_vintage,run
from unittest.mock import patch

class ActivityBarometerTests(unittest.TestCase):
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

    def test_bridge_and_boosting_are_train_only_and_predict_together(self):
        rng=np.random.default_rng(41)
        X=rng.normal(size=(100,12));y=2+1.2*X[:,0]+.8*X[:,1]
        with patch.dict(PARAMETERS,dict(n_estimators=10)):
            model,active,bridge=fit(X,y,dict(max_depth=2,reg_lambda=50),[0,1])
        coef=bridge['model'][-1].coef_.copy()
        future=np.zeros((1,12));future[0,:2]=20
        forecast=predict(model,active,bridge,future)
        self.assertGreater(forecast[0],max(y),'Prediction must include the bridge, not just XGBoost residuals')
        np.testing.assert_equal(coef,bridge['model'][-1].coef_,'Prediction cannot refit preprocessing')
        no_history=X.copy();no_history[:,0]=np.nan
        with patch.dict(PARAMETERS,dict(n_estimators=10)):
            model,active,bridge=fit(no_history,y,dict(max_depth=2,reg_lambda=50),[0,1])
        self.assertFalse(bridge['usable'][0])
        self.assertTrue(np.isfinite(predict(model,active,bridge,future)).all())

if __name__=='__main__':unittest.main()
