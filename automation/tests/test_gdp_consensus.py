"""Check release-date gating for the next-quarter consensus and training labels."""
from datetime import date
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

import pandas as pd

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from gdp_consensus import opportunity, predictions, FEATURES, SETTINGS


class GDPConsensusTests(unittest.TestCase):
    def test_uses_an_older_survey_for_the_same_target_until_the_new_release(self):
        target = pd.Period('2027Q1',freq='Q')
        surveys = pd.DataFrame([
            dict(target=target, survey=pd.Period('2026Q3'), released=date(2026,8,14), consensus=2.,
                 survey_horizon=2),
            dict(target=target, survey=pd.Period('2026Q4'), released=date(2026,11,16), consensus=2.14,
                 survey_horizon=1),
        ])
        with patch('gdp_consensus.features',return_value={'trailing_average':2.8}):
            before=opportunity({},surveys,{}, {},date(2026,11,15))
            after=opportunity({},surveys,{}, {},date(2026,11,16))
        self.assertEqual((before['target'],before['consensus'],before['survey_horizon']),(target,2.,2))
        self.assertEqual((after['target'],after['consensus'],after['survey_horizon']),(target,2.14,1))

    def test_current_month_first_release_is_embargoed_in_training(self):
        # Same target quarters and model features, so only adding the withheld label could change the fit.
        origin=pd.Period('2027-01',freq='M')
        monthly=pd.period_range('2000-01',periods=90,freq='M')[::3]
        inputs=dict.fromkeys(FEATURES,0.)
        inputs['consensus']=2.
        rows=[dict(origin=month,available=month+5,target=month.asfreq('Q')+1,
                   actual=2.5,survey_horizon=1,**inputs) for month in monthly]
        withheld=dict(rows[-1],origin=origin-3,available=origin,target=pd.Period('2026Q4',freq='Q'),actual=100.)
        covid=dict(rows[-1],origin=pd.Period('2020-06',freq='M'),available=pd.Period('2020-10',freq='M'),
                   target=pd.Period('2020Q3',freq='Q'),actual=100.)
        live=pd.DataFrame([dict(origin=origin,target=pd.Period('2027Q2',freq='Q'),
                                survey_horizon=1,actual=float('nan'),trailing_average=2.2,
                                released=date(2026,11,16),**inputs)])
        reference=predictions(pd.DataFrame(rows),live,SETTINGS)
        for excluded in (withheld,covid):
            with_extra=predictions(pd.DataFrame([*rows,excluded]),live,SETTINGS)
            pd.testing.assert_frame_equal(reference,with_extra)
        self.assertAlmostEqual(reference.predicted_surprise.iloc[0],.125)
        self.assertAlmostEqual(reference.value.iloc[0],2.125)
        changed_consensus=predictions(pd.DataFrame(rows),live.assign(consensus=4.),SETTINGS)
        self.assertAlmostEqual(changed_consensus.value.iloc[0],4.125)


if __name__=='__main__':
    unittest.main()
