import sys,unittest
from datetime import date
from pathlib import Path
import numpy as np
import pandas as pd
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from barometer import (WTI_SERIES, completed_wti_changes, dataset, forecast_horizon, live_oil_input,
                       position, prepare, ridge_history, standardized_reading, training_indices)

class BarometerTests(unittest.TestCase):
    def test_horizon_and_label_availability(self):
        self.assertEqual(forecast_horizon({}),12)
        self.assertEqual(forecast_horizon({'forecast_horizon_months':3}),3)
        for invalid in [0,13,'3']:
            with self.assertRaises(ValueError):forecast_horizon({'forecast_horizon_months':invalid})
        dates=pd.period_range('1985-01',periods=60,freq='M');y=np.arange(60,dtype=float)
        self.assertEqual(training_indices(dates,y,50,3)[-1],46)
        self.assertEqual(training_indices(dates,y,50,12)[-1],37)

    def test_history_sd_is_distance_from_target_not_percent(self):
        scale={'prediction_sd':.75}
        self.assertEqual(standardized_reading(2,scale),0)
        self.assertEqual(standardized_reading(2.75,scale),1)
        self.assertEqual(standardized_reading(.5,scale),-2)
        with self.assertRaises(ValueError):standardized_reading(2,{'prediction_sd':0})

    def test_frozen_endpoints_and_target(self):
        scale={'min':.3,'max':4.26}
        self.assertEqual(position(.3,scale),0)
        self.assertEqual(position(2,scale),.5)
        self.assertEqual(position(4.26,scale),1)
        self.assertEqual(position(-1,scale),0)
        self.assertEqual(position(8,scale),1)
        self.assertGreater(position(3,scale),position(2.5,scale))
        with self.assertRaises(ValueError):position(2,{'min':3,'max':4})

    def test_publication_lags_precede_added_lags_and_target_is_future(self):
        dates=pd.period_range('2000-01',periods=60,freq='M').astype(str).tolist()
        values=list(range(60));quarter=[v if i%3==2 else None for i,v in enumerate(values)]
        data={'dates':dates,'series':[{'id':'headline','rates':{'year':values}}, {'id':'q','rates':{'year':quarter}}]}
        config={'predictors':[dict(id='headline',rate='year',frequency='Monthly',assumed_publication_lag_months=1),dict(id='q',rate='year',frequency='Quarterly',assumed_publication_lag_months=2)]}
        _,X,y=dataset(data,config)
        self.assertEqual(X.shape,(60,26))
        self.assertEqual(X[30,0],29)
        self.assertEqual(X[30,24],17)
        self.assertEqual(X[30,1],26)
        self.assertEqual(y[30],42)
        self.assertTrue(np.isnan(y[-12:]).all())
        _,quarter_X,quarter_y=dataset(data,{**config,'forecast_horizon_months':3})
        np.testing.assert_equal(X,quarter_X)
        self.assertEqual(quarter_y[30],33)
        self.assertTrue(np.isnan(quarter_y[-3:]).all())
        changed={**data,'series':[{'id':'headline','rates':{'year':values[:-1]+[99999]}},data['series'][1]]}
        _,altered,_=dataset(changed,config)
        np.testing.assert_equal(X[:59],altered[:59])

    def test_imputation_and_screening_only_use_training_history(self):
        train=np.column_stack([np.arange(40.),np.full(40,np.nan)])
        train[0,0]=np.nan
        a,b=prepare(train,np.array([[np.nan,999.],[1000.,999.]]))
        self.assertEqual(a.shape,(40,1))
        self.assertEqual(b.shape,(2,1))
        self.assertAlmostEqual(b[0,0],a[0,0])
        self.assertGreater(b[1,0],a.max())

    def test_live_oil_uses_daily_prices_through_the_forecast_date(self):
        monthly=pd.Series([-10,90],index=pd.period_range('2026-11','2026-12',freq='M'))
        prices={'2026-11':[('2026-11-27',95),('2026-11-30',105)],
                '2026-12':[('2026-12-01',90),('2026-12-02',80),('2026-12-07',55)]}
        early=live_oil_input(monthly,prices,date(2026,12,1))
        latest=live_oil_input(monthly,prices,date(2026,12,6))
        self.assertEqual(latest['wti_through'],'2026-12')
        self.assertEqual(latest['wti_price_through'],'2026-12-02')
        self.assertAlmostEqual(early['wti_monthly_change'],-10)
        self.assertAlmostEqual(latest['wti_monthly_change'],-15)
        fallback=live_oil_input(monthly,{'2026-11':prices['2026-11']},date(2026,12,6))
        self.assertEqual(fallback['wti_basis'],'published_monthly')
        self.assertEqual(fallback['wti_through'],'2026-11')
        self.assertEqual(fallback['wti_monthly_change'],-10)

    def test_live_oil_can_advance_past_pce_without_changing_historical_forecasts(self):
        dates=pd.period_range('1984-12','2026-10',freq='M')
        oil_dates=pd.period_range(dates[0],'2026-12',freq='M')
        oil=pd.Series(10*np.sin(np.arange(len(oil_dates))/5),index=oil_dates)
        oil.loc['2026-11']=-18
        oil.loc['2026-12']=200
        available=completed_wti_changes(oil,'2026-12-06')
        self.assertEqual(str(available.index[-1]),'2026-11')
        self.assertEqual(available.iloc[-1],-18)
        data={'dates':dates.astype(str).tolist(),'bea_through':'2026-10','series':[
            {'id':'headline','rates':{'monthly':(.2+oil.loc[dates].to_numpy()/100).tolist()}},
            {'id':'core','rates':{'year':(2+np.cos(np.arange(len(dates))/12)/10).tolist()}},
        ]}
        config={'predictors':[
            dict(id='core',rate='year',frequency='Monthly',assumed_publication_lag_months=1),
            dict(id=WTI_SERIES,rate='monthly',frequency='Monthly',assumed_publication_lag_months=1),
        ]}
        for horizon in (3,12):
            with self.subTest(horizon=horizon):
                before,after={},{}
                baseline=ridge_history(data,config,horizon,wti_change=oil,live_wti_month=dates[-1],terms=before)
                updated=ridge_history(data,config,horizon,wti_change=oil,live_wti_month=available.index[-1],terms=after)
                self.assertAlmostEqual(sum(before.values()),baseline['2026-10'])
                self.assertAlmostEqual(sum(after.values()),updated['2026-10'])
                self.assertAlmostEqual(after[WTI_SERIES]-before[WTI_SERIES],updated['2026-10']-baseline['2026-10'])
                self.assertEqual(list(baseline),list(updated))
                self.assertEqual(list(baseline.values())[:-1],list(updated.values())[:-1])
                self.assertNotAlmostEqual(baseline['2026-10'],updated['2026-10'])
                partial=ridge_history(data,config,horizon,wti_change=oil,live_wti_month=pd.Period('2026-12','M'),live_wti_change=-4)
                self.assertEqual(list(baseline.values())[:-1],list(partial.values())[:-1])
                self.assertNotAlmostEqual(updated['2026-10'],partial['2026-10'])

if __name__=='__main__':unittest.main()
