from io import BytesIO
from pathlib import Path
import json, sys, unittest, zipfile
from unittest.mock import patch
import numpy as np
import pandas as pd
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from employment_barometer import first_releases, cbo_projection, benchmark, inputs, forecast_periods, load_cbo, prediction_sample, display_scale, dial_position, CBO_URL, CBO_PAGE


class EmploymentTests(unittest.TestCase):
    def test_scale_uses_only_pre_pandemic_readings_and_keeps_all_values(self):
        rows=[dict(target_period=m,value=v,benchmark=50.) for m,v in [
            ('2019-11',-50.),('2019-12',250.),('2020-01',-22000.),('2021-12',3000.),('2022-01',1000.)]]
        scale=display_scale(rows)
        self.assertEqual((scale['min_gap'],scale['max_gap']),(-100.,200.))
        positions=[dial_position(r['value'],r['benchmark'],scale) for r in rows]
        self.assertEqual(positions,[0.,1.,0.,1.,1.])
        self.assertEqual(len(rows),5)
        self.assertEqual(rows[2]['value'],-22000.)
        self.assertEqual(scale['reference_target_periods'],dict(start='2019-11',end='2019-12'))
        self.assertEqual(display_scale(rows+[dict(target_period='2027-01',value=-99999.,benchmark=50.)]),scale)
        self.assertEqual(dial_position(50.,50.,scale),.5)
        self.assertEqual(dial_position(150.,50.,scale),.75)

    def test_consensus_is_offset_and_target_is_realized_surprise(self):
        X=np.arange(20,dtype=float).reshape(5,4)
        y=np.array([120.,90.,150.,180.,np.nan])
        survey=np.array([100.,np.nan,140.,160.,92.])
        training,target,current,baseline,residual=prediction_sample(X,y,survey,np.arange(4),4,{})
        self.assertTrue(residual)
        np.testing.assert_equal(target,[20.,10.,20.])
        np.testing.assert_equal(training[:,:-1],X[[0,2,3],:-1])
        self.assertTrue(np.isnan(training[:,-1]).all())
        self.assertTrue(np.isnan(current[:,-1]).all())
        self.assertEqual(baseline,92.)
        self.assertEqual(baseline+15.,107.)

    def test_unavailable_consensus_falls_back_to_direct_target(self):
        X=np.ones((5,4));y=np.array([120.,90.,150.,180.,np.nan])
        survey=np.array([100.,np.nan,140.,160.,np.nan])
        training,target,current,baseline,residual=prediction_sample(X,y,survey,np.arange(4),4,{})
        self.assertIs(residual,False)
        np.testing.assert_equal(target,y[:4])
        self.assertEqual(baseline,0.)
        self.assertTrue(np.isnan(training[:,-1]).all())
        self.assertTrue(np.isnan(current[:,-1]).all())
        survey[-1]=92.
        self.assertFalse(prediction_sample(X,y,survey,np.arange(4),4,None)[-1])

    def fixture(self):
        dates=pd.period_range('2024-01','2026-12',freq='M')
        def series(key,values):
            return dict(id=key,name=key,source='BLS employment',frequency='Monthly',
                through=str(dates[-1]),levels=values,rates=dict(reported=values))
        return dict(dates=dates.astype(str).tolist(),series=[
            series('payems',[100.]*len(dates)),series('ce16ov',[100.]*len(dates))])

    def test_next_target_rolls_after_payroll_release(self):
        dates=pd.period_range('2026-01','2026-12',freq='M')
        self.assertEqual(str(forecast_periods(dates,'2026-10')[-1]),'2026-11')
        self.assertEqual(str(forecast_periods(dates,'2026-11')[-1]),'2026-12')
        self.assertEqual(str(forecast_periods(dates,'2026-10','2026-11')[-1]),'2026-12')
        with self.assertRaises(ValueError):forecast_periods(dates,'2026-12')

    def test_cbo_vintage_refresh_uses_validated_archive(self):
        buffer=BytesIO()
        with zipfile.ZipFile(buffer,'w') as archive:
            archive.writestr('Quarterly_March2026.csv',
                'date,potential_lf,noncyclical_rate_of_unemployment\n2026q1,170,4\n2026q2,171,4\n')
        expected='https://www.cbo.gov/system/files/2026-03/55022-2026-03-Historical-Economic-Data.zip'
        def provider(url):
            if url==CBO_PAGE:raise RuntimeError('Provider index unavailable')
            if url.endswith('/series/NROU'):
                return b'<span class="series-meta-updated-date">Mar 25, 2026</span>'
            if url==expected:return buffer.getvalue()
            raise AssertionError('Unexpected source '+url)
        with patch('employment_barometer.fetch',side_effect=provider):
            raw,projection,source=load_cbo({'url':CBO_URL})
        self.assertEqual(source['url'],expected)
        self.assertEqual(source['vintage'],'2026-03')
        self.assertAlmostEqual(projection.loc['2026-04','potential_lf'],170+1/3)

    def test_first_release_is_monthly_change_not_latest_revision(self):
        output=BytesIO()
        table=pd.DataFrame({'Date':['2025:01','2025:02'],'First':[100,-50],
            'Second':[80,20],'Third':[70,30],'Most_Recent':[60,40]})
        with pd.ExcelWriter(output,engine='openpyxl') as writer:
            table.to_excel(writer,sheet_name='DATA',index=False,startrow=4)
        target=first_releases(output.getvalue())
        self.assertEqual(target.tolist(),[100,-50])
        self.assertEqual(str(target.index[-1]),'2025-02')

    def test_trailing_coverage_ratio_ignores_later_employment(self):
        data=self.fixture();dates=pd.period_range('2025-01','2026-12',freq='M')
        projection=pd.DataFrame({'potential_lf':np.arange(len(dates))*.3+100,
            'noncyclical_rate_of_unemployment':[5.]*len(dates)},index=dates)
        periods=dates-1
        before=benchmark(data,dates,periods,projection)
        # June's benchmark cannot use June or May observed employment.
        for series in data['series']:
            if series['id']=='payems':
                for i,month in enumerate(data['dates']):
                    if month>='2026-05':series['levels'][i]=999999.
        after=benchmark(data,dates,periods,projection)
        self.assertAlmostEqual(before.loc['2026-06'],285.)
        self.assertEqual(before.loc['2026-06'],after.loc['2026-06'])

    def test_target_month_payroll_cannot_leak_into_historical_inputs(self):
        data=self.fixture()
        dates,X,names,specs=inputs(data,'2026-12-02')
        june=dates.get_loc('2026-06')
        index=names.index('payems:reported:lag0')
        self.assertEqual(X[june,index],100.)
        data['series'][0]['rates']['reported'][data['dates'].index('2026-05')]=99999.
        _,changed,_,_=inputs(data,'2026-12-02')
        self.assertEqual(changed[june,index],100.)
        self.assertEqual(next(s for s in specs if s['id']=='payems')['publication_lag_months'],2)
        self.assertIn('payems:reported:lag12',names)


    def test_weather_payrolls_use_prior_released_changes_and_stock_levels_are_excluded(self):
        root=Path(__file__).resolve().parents[2]
        data=json.loads((root/'labor-data.json').read_bytes())
        weather=next(s for s in data['series'] if s['id']=='sf_fed_weather_payrolls')
        october=data['dates'].index('2026-10')
        september=data['dates'].index('2026-09')
        weather['rates']['reported'][october]=99999.
        used={}
        _,X,names,specs=inputs(data,'2026-12-03',live_target=pd.Period('2026-10',freq='M'),periods_used=used)
        self.assertEqual(used['sf_fed_weather_payrolls'],'2026-09')
        self.assertEqual(X[-1,names.index('sf_fed_weather_payrolls:reported:lag0')],
                         weather['rates']['reported'][september])
        self.assertIn('sf_fed_weather_payrolls:reported:lag12',names)
        self.assertIn('payems_change:reported:lag0',names)
        self.assertNotIn('payems:reported:lag0',names)
        self.assertIn('unemploy:change:lag0',names)
        self.assertNotIn('unemploy:reported:lag0',names)
        self.assertIn('unrate:reported:lag0',names)
        self.assertTrue(next(s for s in specs if s['id']=='sf_fed_weather_payrolls')['publication_lag_months']>=2)


if __name__=='__main__':unittest.main()
