from pathlib import Path
import json,sys,tempfile,unittest
import numpy as np
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from model_input_order import ordered_snapshot
from validate_barometers import validate,GROUPS
import activity_barometer as activity
import labor_barometers as labor
import employment_barometer as employment
import barometer as inflation
import test_activity_barometer as activity_tests
import test_labor_barometers as labor_tests
import test_employment_barometer as employment_tests


class UpdateIntegrityTests(unittest.TestCase):
    def test_inflation_uses_configured_order_not_provider_order(self):
        data=dict(dates=[f'2020-{m:02}' for m in range(1,13)],series=[
            dict(id='headline',rates=dict(year=list(range(12)))),
            dict(id='core',rates=dict(year=list(range(12,24))))])
        config=dict(forecast_horizon_months=3,predictors=[dict(id=k,rate='year',frequency='Monthly',assumed_publication_lag_months=1) for k in ('core','headline')])
        before=inflation.dataset(data,config)
        after=inflation.dataset({**data,'series':list(reversed(data['series']))},config)
        np.testing.assert_array_equal(before[1],after[1])
        np.testing.assert_array_equal(before[2],after[2])

    def test_provider_order_cannot_change_any_model_features(self):
        cases=[(activity.dataset,activity_tests.ActivityBarometerTests().fixture()),
               (labor.inputs,labor_tests.LaborBarometerTests().fixture()),
               (employment.inputs,employment_tests.EmploymentTests().fixture())]
        for fn,data in cases:
            with self.subTest(model=fn.__module__):
                order=[s['id'] for s in data['series']]
                before=fn(data,'2026-12-03',order)
                after=fn({**data,'series':list(reversed(data['series']))},'2026-12-03',order)
                np.testing.assert_array_equal(before[1],after[1])
                self.assertEqual(before[-2],after[-2])
                self.assertEqual(before[-1],after[-1])

    def test_actual_new_indicators_are_not_hidden_by_saved_order(self):
        data=dict(series=[dict(id='a'),dict(id='new')])
        self.assertEqual([s['id'] for s in ordered_snapshot(data,['a'])['series']],['a','new'])
        with self.assertRaisesRegex(ValueError,'Duplicate'):
            ordered_snapshot(dict(series=[dict(id='a'),dict(id='a')]),['a'])

    def test_each_of_five_barometers_must_match_its_dataset(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            for manifest,models in GROUPS.values():
                for name in (manifest,*models):(root/name).write_text(json.dumps(dict(version='latest')))
            validate(root)
            for group,(manifest,models) in GROUPS.items():
                for name in models:
                    with self.subTest(model=name):
                        (root/name).write_text(json.dumps(dict(version='old')))
                        with self.assertRaisesRegex(ValueError,name):validate(root,group)
                        (root/name).write_text(json.dumps(dict(version='latest')))
            validate(root)


if __name__=='__main__':unittest.main()
