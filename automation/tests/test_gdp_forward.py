"""Check the release cutoff and history for the forward GDP blend."""

from datetime import date, datetime, timezone
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import pandas as pd

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from dial_details import carry_forward
from gdp_forward import CALIBRATION, inputs_at
from gdp_monthly_claims import checked_month, claims_measure, load_months


class ForwardGDP(unittest.TestCase):
    def test_claims_window_uses_only_points_in_the_published_vintage(self):
        weeks = pd.date_range("2018-01-06",periods=56,freq="7D")
        values = pd.Series([200.]*52+[220.]*4,index=weeks)
        last = weeks[-1].date()
        release = date(2019,1,31)
        result = claims_measure(values,release)
        self.assertEqual(result["week"],last.isoformat())
        self.assertAlmostEqual(result["growth"],10.)
        with self.assertRaisesRegex(ValueError,"match their vintage"):
            claims_measure(values,date(2019,1,24))
        with self.assertRaisesRegex(ValueError,"Invalid point-in-time"):
            checked_month(pd.Period("2018-12",freq="M"),result)

    def test_only_a_completed_month_can_enter_the_claims_archive(self):
        december = dict(vintage="2019-12-26",week="2019-12-21",growth=0.)
        january = dict(vintage="2020-01-30",week="2020-01-25",growth=1.)
        cutoffs = []
        def download(when):
            cutoffs.append(when)
            return january
        with TemporaryDirectory() as base:
            path = Path(base) / "claims.json"
            path.write_text(json.dumps({"2019-12":december}),encoding="utf-8")
            self.assertEqual(load_months(path,date(2020,1,31),download),{"2019-12":december})
            self.assertFalse(cutoffs)
            self.assertEqual(load_months(path,date(2020,2,1),download),
                             {"2019-12":december,"2020-01":january})
            self.assertEqual(cutoffs,[date(2020,1,31)])

    def test_both_horizons_hold_the_claims_input_fixed_and_keep_their_targets(self):
        quarters = pd.period_range("2008Q1","2019Q4",freq="Q")
        values = [100. * 1.01**i for i in range(len(quarters))]
        columns = pd.PeriodIndex(["2019-12","2020-01"], freq="M")
        gdp = pd.DataFrame({column:values for column in columns},index=quarters)
        claims = {"2019-12":dict(vintage="2019-12-26",growth=400.),
                  "2020-01":dict(vintage="2020-01-30",growth=0.)}
        for year,target in ((False,"2020Q2"),(True,"2020Q4")):
            survey = pd.DataFrame([dict(target=pd.Period(target,freq="Q"),released=date(2019,11,15),consensus=2.)])
            first = inputs_at(date(2020,1,1),gdp,survey,claims,year)
            last = inputs_at(date(2020,1,31),gdp,survey,claims,year)
            self.assertEqual(first,last)
            self.assertEqual(first[0]["target_period"],target)
            self.assertEqual(first[2]["initial_claims"],"2019-12-26")
            settings = CALIBRATION[year]
            self.assertAlmostEqual(first[1]["initial_claims"],
                                   settings["slope"]*(settings["high"]-settings["center"]))
            fresh = inputs_at(date(2020,2,1),gdp,survey,claims,year)
            self.assertEqual(fresh[2]["initial_claims"],"2020-01-30")
            self.assertAlmostEqual(fresh[0]["value"]-last[0]["value"],
                                   fresh[1]["initial_claims"]-last[1]["initial_claims"])

    def test_model_change_is_hidden_from_comparisons_and_release_changes_reconcile(self):
        with TemporaryDirectory() as base, patch("dial_details.datetime") as clock:
            path = Path(base)/"history.json"
            key = "gdp-forecast-barometer"
            current = dict(period="2027Q1",modelVersion="blend",modelInputs=True,gdpBlend=True,drivers=[],
                           releases=dict(consensus="2026-11-16",gdp="2026-11",initial_claims="2026-11-25"),
                           terms=dict(consensus=1.8,gdp=.3,initial_claims=-.05))
            def publish(row, previous, day):
                clock.now.return_value = datetime(2027,1,day,20,tzinfo=timezone.utc)
                row = dict(row,value=sum(row["terms"].values()))
                row["updates"] = [[f"2027-01-{day:02d}T20:00:00Z",round(row["value"],6)]]
                path.write_text(json.dumps({key:row}),encoding="utf-8")
                carry_forward(path,{key:previous})
                return json.loads(path.read_bytes())[key]
            old = dict(current,modelVersion="old",value=2.4,
                       updates=[["2026-12-20T15:00:00Z",2.5],["2026-12-29T21:00:00Z",2.4]])
            first = publish(current,old,1)
            self.assertEqual(first["earlierSegments"][0]["updates"],old["updates"])
            self.assertEqual(len(first["updates"]),1)
            self.assertFalse(first["drivers"])
            next_row = dict(current,releases={**current["releases"],"initial_claims":"2026-12-31","gdp":"2026-12"},
                            terms={**current["terms"],"initial_claims":-.03,"gdp":.31})
            second = publish(next_row,first,2)
            self.assertEqual(len(second["updates"]),2)
            self.assertAlmostEqual(dict(second["drivers"])["Initial jobless claims"],.02)
            self.assertAlmostEqual(dict(second["drivers"])["Long-run GDP growth"],.01)
            self.assertEqual(second["driverReleaseDates"],{"Initial jobless claims":"2026-12-31"})
            self.assertEqual(publish(next_row,second,3),second)


if __name__ == "__main__":
    unittest.main()
