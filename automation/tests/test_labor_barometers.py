from pathlib import Path
import json, sys, unittest
from io import BytesIO
from unittest.mock import call, patch
from urllib.error import HTTPError
import numpy as np
import pandas as pd
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from labor_barometers import inputs, targets, training_indices, productivity_benchmark, labor_terms


class LaborBarometerTests(unittest.TestCase):
    def test_current_contributions_group_lags_and_include_bias(self):
        from unittest.mock import Mock
        model=Mock()
        model.get_booster.return_value.predict.return_value=np.array([[.5,-.25,.1,2.]])
        terms=labor_terms(model,np.array([True,True,False,True]),np.ones((1,4)),
                         ["w:lag0","w:lag1","unused","jobs:lag0"],2.35)
        self.assertEqual(terms,{"w":.25,"jobs":.1,"Model baseline":2.})


    def test_wage_blend_matches_two_independent_ridge_solves(self):
        import wage_ridge
        rng=np.random.default_rng(20261215)
        names=list(wage_ridge.FOCUS)+["extra:year:lag1","recent:year:lag0"]
        train=rng.normal(size=(120,len(names)))
        target=3.+train[:,1]-.5*train[:,5]
        train[:12,0]=np.nan  # short model requires released trailing ECI
        train[:100,-1]=np.nan  # too little training history
        current=rng.normal(size=(3,len(names)))
        current[-1,1]=100  # clipping must use training moments
        current[-1,2]=np.nan
        values,active,terms,importance,parts=wage_ridge.fit_predict(train,target,current,names)

        def solve(sample,outcome,probe,penalty):
            mu,sd=np.nanmean(sample,axis=0),np.nanstd(sample,axis=0)
            scale=lambda x: np.nan_to_num((x-mu)/sd).clip(-3,3)
            z=scale(sample)
            x=z-z.mean(axis=0)
            beta=np.linalg.solve(x.T@x+penalty*len(sample)*np.eye(x.shape[1]),
                                 x.T@(outcome-outcome.mean()))
            return outcome.mean()+(scale(probe)-z.mean(axis=0))@beta

        direct=solve(train[:,:6],target,current[:,:6],30.)
        adjusted=current[:,0]+solve(train[12:,:5],target[12:]-train[12:,0],current[:,:5],1.)
        np.testing.assert_allclose(values,(direct+adjusted)/2,atol=1e-10,rtol=0)
        self.assertAlmostEqual(parts["direct"],direct[-1])
        self.assertAlmostEqual(parts["adjusted"],adjusted[-1])
        self.assertAlmostEqual(sum(terms.values()),values[-1])
        self.assertAlmostEqual(sum(importance.values()),1.)
        self.assertFalse(active[-1])
        self.assertNotIn("recent",importance)
        self.assertIn("extra",importance)
        current[-1,0]=np.nan
        with self.assertRaisesRegex(ValueError,"four-quarter ECI"):
            wage_ridge.fit_predict(train,target,current,names)

    def fixture(self):
        dates=pd.period_range('2000-01','2027-03',freq='M')
        eci=[3.+i/100 if d.month%3==0 else None for i,d in enumerate(dates)]
        monthly=list(np.arange(len(dates),dtype=float)+1)
        def series(key,frequency,rates,through,source='BLS'):
            return dict(id=key,name=key,frequency=frequency,rates=rates,through=through,source=source)
        return dict(dates=[str(d) for d in dates],series=[
            series('eciwag','Quarterly',dict(three=eci,year=eci),'2026-09','BLS Ã‚Â· Employment cost index'),
            series('vacancy_unemployment','Monthly',dict(reported=monthly),'2026-10'),
            series('unrate','Monthly',dict(reported=monthly),'2026-10')])

    def test_quarterly_release_lags_match_the_actual_catalog(self):
        from labor_barometers import publication_lag
        data = json.loads((Path(__file__).resolve().parents[2]/'labor-data.json').read_bytes())
        quarterly = [item for item in data["series"] if item["frequency"]=="Quarterly"]
        for name, lag in (("Employment cost index",1), ("Usual weekly earnings",1), ("Productivity and costs",2)):
            items = [item for item in quarterly if item["source"].endswith(name)]
            self.assertTrue(items)
            for item in items:
                self.assertEqual(publication_lag(item), lag, item["id"])
        fixture = self.fixture()
        fixture["series"][0].update(id="ecicom",source="BLS \u00b7 Employment cost index")
        dates, X, names, _ = inputs(fixture, '2026-12-01')
        ix = dates.get_loc("2026-10")
        col = names.index("ecicom:three:lag0")
        september = fixture["series"][0]["rates"]["three"][fixture["dates"].index("2026-09")]
        self.assertEqual(X[ix,col],september)
        self.assertNotEqual(X[ix-1,col],september)

    def test_productivity_retries_repeated_403_then_recovers(self):
        from labor_barometers import fetch_productivity, PRODUCTIVITY_URL
        denied = HTTPError(PRODUCTIVITY_URL, 403, "Forbidden", {}, BytesIO())
        with patch("labor_barometers.fetch_bls_productivity",side_effect=OSError("Unavailable")), \
             patch("labor_barometers.fetch", side_effect=[denied, denied, b"series"]) as fetch, \
             patch("labor_barometers.sleep") as sleep:
            self.assertEqual(fetch_productivity(), b"series")
            self.assertEqual(fetch.call_args_list, [call(PRODUCTIVITY_URL), call(PRODUCTIVITY_URL+"&cosd=1947-01-01"), call(PRODUCTIVITY_URL)])
            self.assertEqual(sleep.call_args_list, [call(5), call(15)])

    def test_productivity_retry_limits(self):
        from labor_barometers import fetch_productivity, PRODUCTIVITY_URL
        for status, attempts, exception in [(403, 5, RuntimeError), (404, 1, HTTPError)]:
            with self.subTest(status=status), patch("labor_barometers.sleep") as sleep, \
                 patch("labor_barometers.fetch_bls_productivity",side_effect=OSError("Unavailable")), patch(
                "labor_barometers.fetch", side_effect=HTTPError(PRODUCTIVITY_URL, status, "unavailable", {}, BytesIO())
            ) as fetch:
                with self.assertRaises(exception):
                    fetch_productivity()
                self.assertEqual(fetch.call_count, attempts)
                self.assertEqual(sleep.call_count, attempts-1)

    def test_productivity_uses_latest_bls_levels_when_fred_is_forbidden(self):
        from labor_barometers import fetch_productivity, PRODUCTIVITY_URL, PRODUCTIVITY_BLS_ID
        denied=HTTPError(PRODUCTIVITY_URL,403,"Forbidden",{},BytesIO())
        bulk='series_id\tyear\tperiod\tvalue\n'+''.join(
            f'{PRODUCTIVITY_BLS_ID}\t1947\tQ0{q}\t{q}\n' for q in range(1,5))
        recent=json.dumps(dict(status='REQUEST_SUCCEEDED',Results={'series':[{
            'seriesID':PRODUCTIVITY_BLS_ID,'data':[{'year':'1947','period':'Q04','value':'4.1'},
                                                 {'year':'1948','period':'Q01','value':'5'}]}]}))
        with patch("labor_barometers.fetch",side_effect=[denied,bulk.encode(),recent.encode()]), \
             patch("labor_barometers.sleep") as sleep:
            self.assertEqual(fetch_productivity().decode().splitlines()[-2:],
                             ['1947-10-01,4.1','1948-01-01,5.0'])
            sleep.assert_not_called()

    def test_productivity_timeout_uses_bls_without_waiting_for_five_http_retries(self):
        from labor_barometers import fetch_productivity
        with patch('labor_barometers.fetch',side_effect=TimeoutError('offline')) as fred, \
             patch('labor_barometers.fetch_bls_productivity',return_value=b'official BLS') as bls, \
             patch('labor_barometers.sleep') as pause:
            self.assertEqual(fetch_productivity(),b'official BLS')
        self.assertEqual(fred.call_count,1)
        bls.assert_called_once()
        pause.assert_not_called()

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
        d=self.fixture()
        used={}
        dates,X,names,specs=inputs(d,'2026-12-01',periods_used=used)
        origin=dates.get_loc('2026-06')
        self.assertEqual(used['unrate'],max(day for day,v in zip(d['dates'],d['series'][2]['rates']['reported'])
                                            if v is not None and day<='2026-12'))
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
