import sys,unittest
from pathlib import Path
import numpy as np
import pandas as pd
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from barometer import dataset,position,prepare,standardized_reading,forecast_horizon,training_indices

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

if __name__=='__main__':unittest.main()
