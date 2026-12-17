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
from gdp_forward import CALIBRATION, inputs_at, live_consensus
from gdp_activity_releases import QUARTERLY, REPORTED, SERIES, archived_signal, load_activity, momentum, released_signals
from gdp_monthly_claims import api_observations, checked_month, claims_measure, load_months
from gdp_targets import gdp_targets
from gdp_year_forecast import four_quarter_growth
from validate_barometers import validate_gdp_target_alignment


class ForwardGDP(unittest.TestCase):
    def test_gdp_release_rolls_all_horizons_only_after_the_new_quarter_is_confirmed(self):
        def snapshot(month, period, stamp):
            return dict(dates=[month],series=[dict(id="real_gdp",frequency="Quarterly",
                        source="BEA",through=month,levels=[100.])],
                        source_releases={"BEA":dict(period=period,date=stamp)})
        late_january = date(2027,1,28)
        before = snapshot("2026-09","2026 Q3","2026-12-22")
        after = snapshot("2026-12","2026 Q4","2027-01-28")
        self.assertEqual(gdp_targets(before,date(2026,12,31)),("2026Q4","2027Q1","2027Q4"))
        self.assertEqual(gdp_targets(before,late_january),("2026Q4","2027Q1","2027Q4"))
        self.assertEqual(gdp_targets(after,late_january),("2027Q1","2027Q2","2028Q1"))
        revised = snapshot("2026-12","2026 Q4","2027-02-25")
        self.assertEqual(gdp_targets(revised,date(2027,2,25)),("2027Q1","2027Q2","2028Q1"))
        with self.assertRaisesRegex(ValueError,"verified BEA"):
            gdp_targets(snapshot("2026-12","2026 Q3","2026-12-22"),late_january)
        with self.assertRaisesRegex(ValueError,"verified BEA"):
            gdp_targets(after,date(2027,1,27))

        with TemporaryDirectory() as folder:
            root = Path(folder)
            (root/"spending-data.json").write_text(json.dumps(after),encoding="utf-8")
            models = ("activity-barometer.json","gdp-forecast.json","gdp-year-forecast.json")
            for name,target in zip(models,gdp_targets(after,late_january),strict=True):
                (root/name).write_text(json.dumps(dict(as_of=str(late_january),target_quarter=target)),encoding="utf-8")
            validate_gdp_target_alignment(root)
            (root/models[-1]).write_text(json.dumps(dict(as_of=str(late_january),target_quarter="2027Q4")),encoding="utf-8")
            with self.assertRaisesRegex(ValueError,"gdp-year-forecast.*2028Q1"):
                validate_gdp_target_alignment(root)

    def test_live_survey_uses_the_new_fixed_four_quarter_window(self):
        rows = []
        for edition,released,rates in (
            ("2026Q4",date(2026,11,13),[1.,2.,3.,4.,5.]),
            ("2027Q1",date(2027,2,12),[2.,4.,6.,8.,10.]),
        ):
            survey = pd.Period(edition,freq="Q")
            rows.extend(dict(survey=survey,released=released,target=survey+i,consensus=number)
                        for i,number in enumerate(rates))
        surveys = pd.DataFrame(rows)
        rollover_day = date(2027,1,28)
        first = live_consensus(surveys,rollover_day,pd.Period("2027Q2","Q"),False)
        self.assertEqual(first.consensus,3.)
        new_year_target = pd.Period("2028Q1","Q")
        extended = live_consensus(surveys,rollover_day,new_year_target,True)
        self.assertEqual(extended.consensus,four_quarter_growth([3.,4.,5.,5.]))
        self.assertTrue(extended.consensus_extended)
        self.assertEqual(extended.released,date(2026,11,13))
        refreshed = live_consensus(surveys,date(2027,2,12),new_year_target,True)
        self.assertEqual(refreshed.consensus,four_quarter_growth([4.,6.,8.,10.]))
        self.assertFalse(refreshed.consensus_extended)
        self.assertEqual(refreshed.target,extended.target)

    def test_activity_inputs_require_matching_dated_releases_and_drop_stale_values(self):
        months = pd.period_range("2025-06","2026-12",freq="M")
        dates = [str(month) for month in months]
        snapshot = dict(dates=dates,source_releases={},series=[])
        cached = {}
        for key in SERIES:
            quarterly = key in QUARTERLY
            period = "2026-09" if quarterly else "2026-12"
            release_period = "2026 Q3" if quarterly else period
            snapshot["series"].append(dict(id=key,source=key,through=period,
                levels=[100.]*18+[110.],rates={"reported":[2.]*19}))
            snapshot["source_releases"][key] = dict(date="2026-12-16",period=release_period)
            cached[key] = dict(vintage="2026-11-25",period="2026-11",momentum=0.)
        as_of = date(2026,12,16)
        snapshot["source_releases"]["housing_starts"]["period"] = "2026-11"
        snapshot["source_releases"]["real_pce"]["date"] = "2026-12-17"
        signals = released_signals(snapshot,as_of)
        self.assertEqual(len(signals),len(SERIES)-2)
        self.assertAlmostEqual(signals["real_retail"]["momentum"],momentum(110.,100.,100.))
        self.assertEqual(signals["real_exports"]["period"],"2026-09")
        self.assertEqual(set(REPORTED),{key for key,entry in signals.items() if entry["momentum"]==2.})
        with TemporaryDirectory() as folder:
            path = Path(folder)/"activity.json"
            history = {str(month):{key:dict(vintage=str(month)+"-25",period=str(month),momentum=0.)
                                   for key in SERIES}
                       for month in pd.period_range("2020-01","2026-11",freq="M")}
            path.write_text(json.dumps(dict(month_end=history,latest=cached)),encoding="utf-8")
            state = load_activity(path,snapshot,as_of)
            self.assertEqual(state["latest"]["housing_starts"],cached["housing_starts"])
            self.assertEqual(state["latest"]["real_pce"],cached["real_pce"])
            self.assertEqual(state["latest"]["real_retail"],signals["real_retail"])
            path.write_text(json.dumps(state),encoding="utf-8")
            snapshot["series"][0]["levels"][-1] = 118.
            self.assertEqual(load_activity(path,snapshot,as_of),state)

    def test_month_end_activity_prefers_the_exact_api_vintage_and_can_fall_back(self):
        from datetime import timedelta

        cutoff = date(2026,11,30)
        vintage = date(2026,11,25)
        points = pd.Series([100.,104.,106.],index=pd.to_datetime(["2025-04-01","2026-04-01","2026-07-01"]))
        stub = {"count":3,"observations":[{"date":str(d.date()),"value":str(v)} for d,v in points.items()]}
        with patch("gdp_monthly_claims.api_result",side_effect=[{"vintage_dates":[vintage.isoformat()]},stub]) as api:
            observations,observed = api_observations("GCEC1",cutoff,timedelta(days=640),timedelta(days=370))
            self.assertEqual(observed,vintage)
            self.assertEqual(api.call_args.kwargs["realtime_start"],vintage.isoformat())
            self.assertEqual(api.call_args.kwargs["realtime_end"],vintage.isoformat())
            self.assertEqual(list(observations),list(points))
        with (patch.dict("os.environ",{"FRED_API_KEY":"mock"}),
              patch("gdp_monthly_claims.api_observations",return_value=(points.copy(),vintage)) as api,
              patch("gdp_monthly_claims.public_observations",return_value=(points,vintage)) as public):
            first = archived_signal("real_government","GCEC1",cutoff)
            public.assert_not_called()
            self.assertEqual(first,dict(vintage=vintage.isoformat(),period="2026-09",
                                        momentum=momentum(106.,104.,100.)))
            api.side_effect = OSError("FRED API unavailable")
            self.assertEqual(archived_signal("real_government","GCEC1",cutoff),first)
            public.assert_called_once()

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

    def test_activity_release_moves_are_dated_and_quiet_republishes_preserve_history(self):
        with TemporaryDirectory() as base, patch("dial_details.datetime") as clock:
            path = Path(base)/"history.json"
            key = "gdp-forecast-barometer"
            terms = {name:0. for name in SERIES}
            terms.update(consensus=1.8,gdp=.3,initial_claims=-.05)
            releases = {name:"2026-12-08" for name in SERIES}
            releases.update(consensus="2026-11-16",gdp="2026-11",initial_claims="2026-11-25")
            earlier = dict(period="2027Q1",modelVersion="broad-blend",modelInputs=True,gdpBlend=True,
                           releases=releases,terms=terms,value=2.05,drivers=[],
                           updates=[["2026-12-15T20:00:00Z",2.05]])
            now = dict(earlier,terms={**terms,"real_retail":.008125,"industrial_production":-.00075},
                       releases={**releases,"real_retail":"2026-12-16","industrial_production":"2026-12-16"},
                       value=2.057375)
            clock.now.return_value=datetime(2026,12,16,20,tzinfo=timezone.utc)
            path.write_text(json.dumps({key:now}),encoding="utf-8")
            carry_forward(path,{key:earlier})
            moved = json.loads(path.read_bytes())[key]
            self.assertEqual(moved["updates"],[*earlier["updates"],["2026-12-16T20:00:00Z",2.057375]])
            self.assertEqual(moved["driverReleaseDates"],
                             {"Real retail sales":"2026-12-16","Industrial production":"2026-12-16"})
            self.assertAlmostEqual(sum(v for _,v in moved["drivers"]),.007375)
            clock.now.return_value=datetime(2026,12,17,20,tzinfo=timezone.utc)
            path.write_text(json.dumps({key:now}),encoding="utf-8")
            carry_forward(path,{key:moved})
            self.assertEqual(json.loads(path.read_bytes())[key],moved)


if __name__ == "__main__":
    unittest.main()
