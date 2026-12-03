from io import BytesIO
from pathlib import Path
import sys, unittest
import numpy as np
import pandas as pd
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from employment_barometer import first_releases, cbo_projection, benchmark, inputs, forecast_periods


class EmploymentTests(unittest.TestCase):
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
        with self.assertRaises(ValueError):forecast_periods(dates,'2026-12')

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


if __name__=='__main__':unittest.main()
