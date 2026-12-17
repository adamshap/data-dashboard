import json
import math
from datetime import datetime, timedelta, timezone
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from dial_details import carry_forward, details, forecast_updates, seed_updates, summarize


class DetailTests(unittest.TestCase):
    def test_forward_release_replay_stays_separate_from_published_updates(self):
        from unittest.mock import patch
        from dial_details import gdp_history
        history = gdp_history()["forwardReleaseReplay"]
        self.assertEqual(len(history), 2)
        with tempfile.TemporaryDirectory() as folder, patch("dial_details.datetime") as clock:
            path = Path(folder)/"details.json"
            clock.now.return_value = datetime(2026,12,17,20,tzinfo=timezone.utc)
            for key, replay in history.items():
                public = replay["published"]
                start = public[1]
                old = dict(period=replay["period"], modelVersion=replay["modelVersion"],
                           value=start, terms={"real_retail":start}, releases={"real_retail":"2026-12-16"},
                           updates=[public], drivers=[], gdpBlend=True, modelInputs=True)

                def publish(row, previous):
                    path.write_text(json.dumps({key:row}), encoding="utf-8")
                    carry_forward(path,{key:previous})
                    return json.loads(path.read_bytes())[key]

                seeded = publish(old,old)
                self.assertEqual(seeded["updates"],[public])
                self.assertEqual(seeded["drivers"],[])
                archived = seeded["dataComparison"]
                self.assertEqual(archived["baseline"],replay["baseline"])
                self.assertAlmostEqual(sum(value for _,value in archived["drivers"]),
                                       public[1]-archived["baseline"][1], delta=1e-6)
                self.assertEqual(publish(old,seeded),seeded)

                following = dict(old,value=start+.015,terms={"real_retail":start+.015},
                                 releases={"real_retail":"2026-12-17"})
                fresh = publish(following,seeded)
                self.assertEqual(fresh["updates"],[public,["2026-12-17T20:00:00Z", round(start+.015,6)]])
                self.assertEqual(fresh["dataComparison"],archived)
                self.assertAlmostEqual(dict(fresh["drivers"])["Real retail sales"],.015)
                self.assertEqual(fresh["driverReleaseDates"],{"Real retail sales":"2026-12-17"})
                self.assertNotIn("dataComparison",publish(dict(old,modelVersion="new-model"),seeded))
                self.assertNotIn("dataComparison",publish(dict(old,period="2028Q1"),seeded))
                off = dict(old,updates=[[public[0],start+.02]],value=start+.02)
                self.assertNotIn("dataComparison",publish(off,off))

    def test_wage_release_matches_both_ridge_components(self):
        root = Path(__file__).resolve().parents[2]
        record = json.loads((root / "wage-barometer.json").read_bytes())
        self.assertEqual(record["model"], "ridge")
        self.assertEqual(record["estimator_method"], "ridge-wage-blend-v1")
        parts = record["wage_components"]
        self.assertAlmostEqual(parts["adjusted"], parts["trailing"] + parts["adjustment"])
        self.assertAlmostEqual(record["value"], (parts["direct"] + parts["adjusted"]) / 2)
        self.assertAlmostEqual(record["value"], record["history"][-1]["value"])
        self.assertAlmostEqual(record["value"], sum(record["contributions"].values()))
        self.assertAlmostEqual(sum(record["importance"].values()), 1.)
        self.assertEqual(record["target_period"], record["history"][-1]["target_period"])

    def test_every_dial_restarts_when_its_own_forecast_target_rolls(self):
        from dial_details import family, gdp_history, model_versions
        root = Path(__file__).resolve().parents[2]
        baseline = json.loads((root/"automation/dial-baseline.json").read_bytes())
        versions = model_versions(root)
        week = gdp_history()
        self.assertEqual(versions["activity-barometer"],week["readings"]["activity-barometer"]["modelVersion"])
        for key,replay in week["forwardReleaseReplay"].items():
            self.assertEqual(versions[key],replay["modelVersion"])
        self.assertEqual(len(baseline["readings"]),18)
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder)/"details.json"
            for key,record in baseline["readings"].items():
                with self.subTest(key=key):
                    target = record["period"]
                    late_year = target[:4]+"Q4" if "Q" in target else target[:4]+"-12"
                    new_year = str(int(target[:4])+1)+("Q1" if "Q" in target else "-01")
                    seed = dict(date=target,period=late_year,value=2.3,modelVersion=versions[family(key)],
                                drivers=[],terms={},releases={"input":"2026-12-12"})
                    pubs = [["2026-12-13T12:00:00Z",2.3],["2026-12-16T12:00:00Z",2.3]]
                    archived = dict(seed,updates=pubs)
                    rolled = dict(seed,updates=[],period=new_year,releases={"input":"2026-12-17"})
                    path.write_text(json.dumps({key:rolled}),encoding="utf-8")
                    carry_forward(path,{key:archived})
                    latest = json.loads(path.read_bytes())[key]
                    self.assertEqual(latest["period"],new_year)
                    self.assertEqual(len(latest["updates"]),1)
                    self.assertEqual(latest["updates"][0][1],2.3)
                    self.assertFalse(latest.get("earlierSegments"))
                    self.assertFalse(latest["drivers"])
                    self.assertFalse(latest.get("dataComparison"))

    def test_data_release_vs_technical_correction(self):
        from dial_details import inflation_releases
        earlier, later = "2026-12-15T14:00:00Z","2026-12-15T17:00:00Z"
        old = dict(modelVersion="v1",period="2026-11",updates=[[earlier,.2]],releases={"ppi":"2026-11"})
        row = dict(modelVersion="v1",period="2026-11",value=.1,
                   releases=inflation_releases({"ppi":"2026-11","ppi_health":"2026-11"}))
        self.assertEqual(forecast_updates(row,old,later),[[later,.1]])
        row["releases"]["cpi"]="2026-11"
        self.assertEqual(forecast_updates(row,old,later),[[earlier,.2],[later,.1]])

    def test_restoration_republish_delay_and_correction(self):
        from dial_details import restored_comparisons
        restored = restored_comparisons()
        self.assertEqual(len(restored),12)
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder)/"details.json"
            for key,anchor in restored.items():
                start,end = anchor["updates"]
                self.assertAlmostEqual(sum(x for _,x in anchor["drivers"]),end[1]-start[1])
                row = dict(anchor, updates=[end], value=end[1], releases={"ppi":"2026-11"},
                           terms={"ppi":end[1]},drivers=[])
                def publish(current,previous):
                    path.write_text(json.dumps({key:current}))
                    carry_forward(path,{key:previous})
                    return json.loads(path.read_bytes())[key]
                previous = publish(row,row)
                self.assertEqual(previous["updates"],[start,end])
                self.assertEqual(previous["drivers"],anchor["drivers"])
                self.assertEqual(publish(row,previous),previous)
                delayed = publish(dict(row,releases={"ppi":"2026-10"}), previous)
                self.assertEqual(delayed,previous)
                self.assertEqual(publish(row,delayed),previous)
                repaired = publish(dict(row,modelVersion="repair"),previous)
                self.assertEqual([v for _,v in repaired["updates"]],[end[1]])
                self.assertEqual(repaired["earlierSegments"][0]["updates"],previous["updates"])
                self.assertEqual(repaired["drivers"],[])
                corrected = dict(row,value=end[1]+.01,terms={"ppi":end[1]+.01})
                held = publish(corrected,previous)
                self.assertEqual([v for _,v in held["updates"]],[round(corrected["value"],6)])
                self.assertEqual(held["drivers"],[])
                held["updates"][-1][0] = "2026-12-15T17:00:00Z"  # distinct publication times
                next_row = dict(row,value=end[1]+.03,terms={"ppi":end[1]+.03},releases={"ppi":"2026-12"})
                updated = publish(next_row,held)
                self.assertEqual(len(updated["updates"]),2)
                self.assertAlmostEqual(sum(v for _,v in updated["drivers"]),.02)

    def test_core_replay_and_endpoint_guard(self):
        from dial_details import restored_comparisons
        key = "core/now"
        row = dict(restored_comparisons()[key], value=.20744906182525,
                   releases={"ppi":"2026-11"},terms={"ppi":.20744906182525},
                   modelVersion="fbcf2e2286f2c10e0622")
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder)/"details.json"
            path.write_text(json.dumps({key:row}))
            carry_forward(path,{key:row})
            fixed = json.loads(path.read_bytes())
            self.assertEqual([v for _,v in fixed[key]["updates"]],[.230892,.207449])
            self.assertEqual(dict(fixed[key]["drivers"]),{"Oil prices":-.001954,"Producer prices":-.021489})
            carry_forward(path,fixed)
            self.assertEqual(json.loads(path.read_bytes()),fixed)
            path.write_text(json.dumps({key:row}))
            with self.assertRaisesRegex(ValueError,"history disagrees"):
                carry_forward(path,{})

    def test_monthly_history_drops_readings_using_future_oil(self):
        key = "core/now"
        new = dict(period="2026-11", modelVersion="v2", value=.21,
                   updates=[["2026-12-15T23:00:00Z",.21]], drivers=[],
                   releases={"commodity_wti":"2026-11-30"})
        old = dict(new, releases={"commodity_wti":"2026-12-14"},
                   updates=[["2026-12-14T12:00:00Z",.23],["2026-12-15T20:00:00Z",.21]],
                   drivers=[["Oil prices",-.02]])
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder)/"details.json"
            path.write_text(json.dumps({key:new}))
            carry_forward(path,{key:old})
            self.assertEqual(json.loads(path.read_bytes())[key],new)
            path.write_text(json.dumps({key:old}))
            with self.assertRaisesRegex(ValueError,"later month"):
                carry_forward(path,{})

    def test_recalculated_pce_history_keeps_only_the_ppi_move(self):
        from unittest.mock import patch
        key = "core/now"
        base = dict(period="2026-11", modelVersion="e744929150db45ec469d", value=.207635757478,
                    terms={"ppi":.207635757478}, drivers=[],
                    updates=[["2026-12-16T01:00:00Z",.207636]],
                    releases={"commodity_wti":"2026-11-30", "commodity_brent":"2026-11-30", "ppi":"2026-11"})
        with tempfile.TemporaryDirectory() as folder, patch("dial_details.datetime") as clock:
            clock.now.return_value = datetime(2026,12,16,2,tzinfo=timezone.utc)
            path = Path(folder)/"details.json"
            def publish(row, old):
                path.write_text(json.dumps({key:row}))
                carry_forward(path,{key:old})
                return json.loads(path.read_bytes())[key]
            restored = publish(base,base)
            self.assertEqual([v for _,v in restored["updates"]],[.21492,.207636])
            self.assertEqual(restored["drivers"],[["Producer price release",-.007284]])
            self.assertEqual(restored["recalculatedThrough"], restored["updates"][-1][0])
            self.assertEqual(publish(base,restored),restored)
            new = dict(base, value=.22, terms={"ppi":.22}, releases={**base["releases"],"pce":"2026-11"})
            updated = publish(new,restored)
            self.assertEqual([v for _,v in updated["updates"]],[.21492,.207636,.22])
            self.assertEqual(updated["recalculatedThrough"],restored["recalculatedThrough"])
            self.assertEqual(len(publish(dict(base,period="2026-12"),restored)["updates"]),1)

    def test_six_noninflation_dials_only_record_released_inputs(self):
        from dial_details import record_inputs
        root = Path(__file__).resolve().parents[2]
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder)/"details.json"
            for kind in ("activity","gdp-forecast","gdp-year-forecast","employment","wage","tightness"):
                key = kind+"-barometer"
                name = kind if kind.startswith("gdp") else key
                record = json.loads((root/(name+".json")).read_bytes())
                def publish(value, inputs, old, version="model", **changes):
                    row = dict(period="2027Q1", value=value, terms={"input":value}, drivers=[],
                               updates=[["2026-01-01T00:00:00Z",value]], modelVersion=version)
                    record_inputs(row,dict(record,input_vintages=inputs,input_vintage=None,**changes))
                    path.write_text(json.dumps({key:row}))
                    carry_forward(path,{key:old})
                    return json.loads(path.read_bytes())[key]
                with self.subTest(dial=key):
                    initial = publish(2,{"input":"2025-11"},{})
                    repeat = publish(2,{"input":"2025-11"},initial,as_of="2026-01-08")
                    stale = publish(2,{"input":"2025-10"},repeat)
                    correction = publish(2.3,{"input":"2025-11"},stale,"repair")
                    self.assertEqual([v for _,v in correction["updates"]],[2.3])
                    self.assertFalse(correction["drivers"])
                    for row in (repeat,stale):
                        self.assertEqual(row["updates"],initial["updates"])
                        self.assertFalse(row["drivers"])
                    correction["updates"][-1][0] = "2026-01-08T00:00:00Z"
                    release = publish(2.4,{"input":"2025-12"},correction,"repair")
                    self.assertEqual([p[1] for p in release["updates"]],[2.3,2.4])
                    self.assertAlmostEqual(sum(x[1] for x in release["drivers"]),.1)
                    self.assertEqual(publish(2.4,{"input":"2025-12"},release,"repair"),release)

    def test_forward_catalog_and_release_dates(self):
        from dial_details import forward_releases
        root = Path(__file__).resolve().parents[2]
        def read(name):
            return json.loads((root / (name + ".json")).read_bytes())
        series = {row["id"]:row for row in read("data")["series"]}
        sources = {p["id"]:p.get("source_id",p["id"]) for p in read("automation/barometer-config")["predictors"]}
        forecasts = read("barometer-measures")["measures"]
        forecasts["headline"] = {"3": read("barometer-quarter"), "12": read("barometer-year")}
        for measure, records in forecasts.items():
            for horizon, record in records.items():
                with self.subTest(measure=measure, horizon=horizon):
                    releases = forward_releases(record, sources, series)
                    for key in ("zillow_zori", "import_prices", "exp_ny_1", "exp_market_5", "gdp_prices",
                                "cpi", "ppi", "pce", "wti", "brent"):
                        self.assertTrue(releases[key])
                    self.assertEqual(releases["zillow_zori"],series["zillow_zori"]["through"])
                    self.assertEqual(releases["exp_market_5"],series["exp_market_5"]["source_as_of"])
                    self.assertEqual(releases["wti"],record["wti_price_through"])
                    self.assertEqual(releases["brent"],record["brent_price_through"])
                    self.assertNotIn("ppi_health", releases)
        # Preliminary and final surveys are different releases of one month.
        spec = dict(input_importance={"rent":1,"survey":1},bls_input_months={},breadth_input_months={})
        def dates(edition):
            return forward_releases(spec,{"rent":"rent","survey":"survey"},{
                "rent":dict(through="2026-11"),"survey":dict(through="2026-12",source_edition=edition)})
        self.assertGreater(dates("final")["survey"],dates("preliminary")["survey"])

    def test_eight_missing_forecasts_and_later_publication(self):
        from unittest.mock import patch
        from dial_details import restored_comparisons
        replay = json.loads((Path(__file__).resolve().parents[1]/"dial-dec15.json").read_bytes())
        rent = replay["rent_release"]
        initial = restored_comparisons()
        missing = {key:dict(period=initial[key]["period"],modelVersion=rent["modelVersion"],
                            releases={"ppi":"2026-11"},updates=[[rent["observedUTC"],value]],
                            value=value,terms={"zillow_zori":value},drivers=[])
                   for key,value in rent["readings"].items()}
        self.assertEqual(len(missing),8)
        with tempfile.TemporaryDirectory() as folder, patch("dial_details.datetime") as clock:
            path = Path(folder)/"details.json"
            def publish(rows, old):
                path.write_text(json.dumps(rows))
                carry_forward(path,old)
                return json.loads(path.read_bytes())
            clock.now.return_value = datetime(2026,12,16,5,tzinfo=timezone.utc)
            fresh = {k:dict(r,forwardInputs=True, releases={"ppi":"2026-11","zillow_zori":"2026-11"}) for k,r in missing.items()}
            restored = publish(fresh, missing)
            for key, row in restored.items():
                self.assertEqual(row["updates"], initial[key]["updates"]+missing[key]["updates"])
                self.assertEqual(row["drivers"][0][0],"Zillow rent update")
            self.assertEqual(publish(fresh,restored),restored)
            unrelated = {k:dict(r,period="2028-02") for k,r in missing.items()}
            self.assertEqual(publish(unrelated,unrelated),unrelated)
            later = {k:dict(r,value=r["value"]+.01, terms={"zillow_zori":r["value"]+.01},
                            releases={"ppi":"2026-11","zillow_zori":"2026-12"}) for k,r in fresh.items()}
            updated = publish(later,restored)
            for key,row in updated.items():
                self.assertEqual(row["updates"][:-1],restored[key]["updates"])
                self.assertEqual(row["drivers"],[["Zillow rent update",.01]])
            self.assertEqual(publish(later,updated),updated)

    def test_verified_moves_survive_unexplained_change_without_connecting_across_it(self):
        from unittest.mock import patch
        with tempfile.TemporaryDirectory() as folder, patch("dial_details.datetime") as clock:
            path = Path(folder)/"details.json"
            for key in ("headline/12","core/now","employment-barometer","activity-barometer"):
                def publish(day, value, release, old, period="2027-01"):
                    clock.now.return_value = datetime(2026,12,day,tzinfo=timezone.utc)
                    row = dict(period=period, value=value, terms={"rent":value}, modelVersion="v1",
                               updates=[["2026-12-01T00:00:00Z",value]], drivers=[], releases={"rent":release})
                    path.write_text(json.dumps({key:row}))
                    carry_forward(path,{key:old})
                    return json.loads(path.read_bytes())[key]
                first = publish(1,1,"2026-10",{})
                second = publish(2,2,"2026-11",first)
                correction = publish(3,4,"2026-11",second)
                self.assertFalse(correction["drivers"])
                self.assertEqual(correction["earlierSegments"][0]["updates"],second["updates"])
                self.assertEqual(publish(4,4,"2026-11",correction),correction)
                new = publish(5,5,"2026-12",correction)
                self.assertEqual(new["earlierSegments"],correction["earlierSegments"])
                self.assertEqual([v for _,v in new["updates"]],[4,5])
                self.assertEqual(new["drivers"],[["rent",1]])
                self.assertNotIn("earlierSegments",publish(6,6,"2027-01",new,"2027-02"))

    def test_publish_rejects_silent_history_loss(self):
        from dial_details import verify_continuity
        previous = dict(period="2027-01",modelVersion="v1",updates=[["2026-11-01",2],["2026-11-02",3]])
        broken = dict(previous,updates=[["2026-11-03",2.5]])
        with self.assertRaisesRegex(ValueError, "Lost published"):
            verify_continuity("core/3", broken, previous)
        verify_continuity("core/3",dict(broken,period="2027-02"),previous)

    def test_complete_labor_and_activity_coverage(self):
        from dial_details import record_inputs, check_model_inputs, labor_release_details
        root = Path(__file__).resolve().parents[2]
        def read(name):
            return json.loads((root / (name + ".json")).read_bytes())
        labor = read("labor-data")
        for name in ("employment-barometer","wage-barometer","tightness-barometer",
                     "activity-barometer","gdp-forecast","gdp-year-forecast"):
            with self.subTest(dial=name):
                record = read(name)
                row = {}
                record_inputs(row,record)
                check_model_inputs(record,row)
                if name in ("employment-barometer","wage-barometer","tightness-barometer"):
                    specs = read("automation/"+name+"-state")["predictors"]
                    labor_release_details(row,labor,specs)
                    # Include fitted zero-gain sources and every historical lag.
                    self.assertTrue(set(record["importance"])-{"month_of_quarter"} <= row["releases"].keys())
                    for key in ("icsa","ccsa"):
                        self.assertIn(key,row["releases"])
                        if key in labor["series_releases"]:
                            self.assertEqual(row["releaseDetails"][key][0],labor["series_releases"][key]["date"])
                elif name in ("gdp-forecast","gdp-year-forecast"):
                    from gdp_activity_releases import SERIES
                    self.assertEqual(set(row["releases"]),{"consensus","gdp","initial_claims",*SERIES})
                elif record.get("input_vintage"):
                    self.assertEqual(set(row["releases"]),{"gdpnow_atlanta","consensus"})
                else:
                    self.assertEqual(set(row["releases"]),{"gdp","consumption","payroll","production",
                                                            "housing","unemployment","consensus"})
                row["releases"].pop(next(iter(row["releases"])))
                with self.assertRaisesRegex(ValueError,"Inconsistent forecast inputs"):
                    check_model_inputs(record,row)

    def test_weekly_release_requires_both_new_numbers_and_new_release(self):
        from dial_details import labor_release_details, model_releases
        def claims(day, value, period="2026-12"):
            row = dict(modelInputs=True,releases={"icsa":"2026-12"})
            source = dict(id="icsa",through="2026-12",rates={"reported":[210,value]})
            data = dict(dates=["2026-11","2026-12"],series=[source],
                        series_releases={"icsa":dict(date=day,period=period)})
            labor_release_details(row,data,[dict(id="icsa",rates=["reported"])])
            return row
        old = claims("2026-12-03",221)
        fresh = claims("2026-12-10",223)
        self.assertEqual(model_releases(fresh,old),["icsa"])
        for change in (old,claims("2026-12-10",221),claims("2026-12-03",223),
                       claims("2026-12-10",223,"2026-11"),claims("2026-11-30",230)):
            self.assertFalse(model_releases(change,old))
        self.assertFalse(model_releases(fresh,fresh))

    def test_gdpnow_handoff_preserves_previous_moves_and_then_tracks_the_new_inputs(self):
        from unittest.mock import patch
        from dial_details import record_inputs
        key = "activity-barometer"
        with tempfile.TemporaryDirectory() as folder, patch("dial_details.datetime") as clock:
            path = Path(folder)/"details.json"
            def publish(day,value,vintage,old):
                clock.now.return_value=datetime(2026,12,day,20,tzinfo=timezone.utc)
                row = dict(period="2026Q4",value=value,terms={"Model adjustment":value},
                           modelVersion="gdp",drivers=[],updates=[["2026-12-01T00:00:00Z",value]])
                record_inputs(row,dict(input_vintage=vintage,consensus_release="2026-11-16"))
                path.write_text(json.dumps({key:row}))
                carry_forward(path,{key:old})
                return json.loads(path.read_bytes())[key]
            early = dict(period="2026Q4",value=2.1,terms={"Model adjustment":2.1},
                         modelVersion="gdp",modelInputs=True,drivers=[["Payrolls",.1]],
                         releases={"consensus":"2026-11-16","payroll":"2026-11"},
                         updates=[["2026-12-01T00:00:00Z",2],["2026-12-10T00:00:00Z",2.1]])
            same_reading = publish(17,2.1,"2026-12-16",early)
            self.assertEqual(same_reading["earlierSegments"][0]["updates"],early["updates"])
            self.assertEqual(same_reading["updates"],[["2026-12-17T20:00:00Z",2.1]])
            late = publish(17,3,"2026-12-16",early)
            self.assertEqual(late["earlierSegments"][0]["updates"],early["updates"])
            self.assertFalse(late["drivers"])
            self.assertNotIn("payroll",late["releases"])
            self.assertEqual(publish(18,3,"2026-12-16",late),late)
            fresh = publish(19,3.2,"2026-12-19",late)
            self.assertEqual(fresh["drivers"],[["Atlanta Fed GDPNow",.2]])
            self.assertEqual(fresh["driverReleaseDate"],"2026-12-19")
            self.assertEqual([v for _,v in fresh["updates"]],[3,3.2])
            self.assertEqual(publish(20,3.2,"2026-12-19",fresh),fresh)

    def test_gdpnow_data_comparison_extends_only_the_verified_history(self):
        from dial_details import gdp_data_comparison, gdp_history
        archive = gdp_history()
        prior = archive["readings"]["activity-barometer"]
        row = dict(period=prior["period"], modelVersion=prior["modelVersion"],
                   releases={"gdpnow_atlanta":"2026-12-16"},
                   earlierSegments=[dict(updates=[["2026-12-16T17:39:31Z", prior["value"]]])],
                   updates=[["2026-12-16T19:13:00Z", 1.853634]])
        news = gdp_data_comparison(row, archive)
        self.assertEqual(news["baseline"], ["2026-12-09T12:00:00Z", 1.748337])
        self.assertEqual((news["date"], news["change"]), ("2026-12-16", .105297))
        self.assertIn("Retail sales", news["releases"])
        self.assertIsNone(gdp_data_comparison(dict(row, releases={"gdpnow_atlanta":"2026-12-15"}), archive))
        self.assertIsNone(gdp_data_comparison(dict(row, modelVersion="later"), archive))
        self.assertIsNone(gdp_data_comparison(dict(row, earlierSegments=[]), archive))
        fresh = [*row["updates"], ["2026-12-17T19:00:00Z", 1.8]]
        self.assertEqual(gdp_data_comparison(dict(row, updates=fresh, releases={"gdpnow_atlanta":"2026-12-17"}),
                                            archive), news)
        self.assertIsNone(gdp_data_comparison(dict(row, updates=fresh[1:]), archive))

    def test_special_forecast_inputs(self):
        from dial_details import advanced_inputs, record_inputs
        def row(**record):
            result = {}
            record_inputs(result,record)
            return result
        base = row(consensus_release="2026-11-16")
        late = row(input_vintage="2026-12-19",consensus_release="2026-11-16")
        self.assertTrue(advanced_inputs(late,base))
        self.assertFalse(advanced_inputs(late,late))
        self.assertTrue(advanced_inputs(row(input_vintage="2026-12-20"),late))
        self.assertTrue(advanced_inputs(row(consensus_release="2027-02-12"),base))
        survey = row(input_vintages={"payroll_consensus":"2026-12-19"},consensus=90)
        self.assertTrue(advanced_inputs(survey,row()))
        self.assertFalse(advanced_inputs(row(input_vintages={"payroll_consensus":"2026-12-20"},consensus=90),survey))
        self.assertTrue(advanced_inputs(row(input_vintages={"payroll_consensus":"2026-12-20"},consensus=85),survey))

    def test_gdp_week_is_restored_only_from_the_matching_public_baseline(self):
        archive = json.loads((Path(__file__).resolve().parents[1] / "gdp-dec16-history.json").read_bytes())
        previous = {}
        for key, reading in archive["readings"].items():
            value = reading["value"]
            previous[key] = dict(reading, drivers=[], modelInputs=True,
                                 releases={"consensus":"2026-11-16"},
                                 updates=[[archive["trackedSinceUTC"], value]])
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "details.json"
            path.write_text(json.dumps(previous), encoding="utf-8")
            carry_forward(path, previous)
            first = json.loads(path.read_bytes())
            for key, row in first.items():
                self.assertEqual(row["updates"], [[p["observedUTC"], row["value"]]
                                                  for p in archive["publications"]])
                self.assertEqual(row["drivers"], [])
            carry_forward(path, first)
            self.assertEqual(first, json.loads(path.read_bytes()))
            different_version = {key: dict(row, modelVersion="later") for key, row in previous.items()}
            path.write_text(json.dumps(different_version), encoding="utf-8")
            carry_forward(path, different_version)
            self.assertEqual(different_version, json.loads(path.read_bytes()))

    def test_updates(self):
        earlier = "2026-12-14T12:00:00Z"
        later = "2026-12-14T14:00:00Z"
        previous = dict(modelVersion="v1", period="2027-01", updates=[[earlier, 3.1]])
        row = dict(modelVersion="v1", period="2027-01", value=3.10000001)
        self.assertEqual(forecast_updates(row, previous, later), previous["updates"])
        row["value"] = 3.2
        self.assertEqual(forecast_updates(row, previous, later), [[earlier, 3.1], [later, 3.2]])
        self.assertEqual(forecast_updates(dict(row,modelVersion="v2"), previous, later), [[later, 3.2]])
        self.assertEqual(forecast_updates(row, dict(previous,modelVersion=None), later), [[later, 3.2]])
        row["period"] = "2027-02"
        self.assertEqual(forecast_updates(row, previous, later), [[later, 3.2]])
        self.assertEqual(forecast_updates(row, {}, later), [[later, 3.2]])

    def test_only_one_baseline_per_dial(self):
        root=Path(__file__).resolve().parents[2]
        baseline=json.loads((root/"automation/dial-baseline.json").read_bytes())
        stamp=datetime.fromisoformat(baseline["observedUTC"].replace("Z","+00:00"))
        self.assertEqual(str(stamp.astimezone(timezone(timedelta(hours=-8))).date()),"2026-12-14")
        rows=baseline["readings"]
        self.assertEqual(len(rows),18)
        seed_updates(root,rows)
        for row in rows.values():
            self.assertEqual(len(row["updates"]),1)
            self.assertEqual(row["updates"][0][1],row["value"])

    def test_publication_uses_last_release_and_resets_each_dial_separately(self):
        stamp = "2026-06-01T10:00:00Z"
        previous = {"core/now": dict(modelVersion="v1", period="2026-05", updates=[[stamp, .2]]),
                    "cpi/now": dict(modelVersion="v1", period="2026-05", updates=[[stamp, .4]])}
        current = {"core/now": dict(modelVersion="v1", period="2026-05", value=.3),
                   "cpi/now": dict(modelVersion="v1", period="2026-06", value=.1),
                   "headline/3": dict(modelVersion="v1", period="2026-08", value=2, updates=[[stamp,2]])}
        with tempfile.TemporaryDirectory() as folder:
            path=Path(folder)/"dial-details.json"
            path.write_text(json.dumps(current),encoding="utf-8")
            carry_forward(path, previous)
            first=json.loads(path.read_bytes())
            carry_forward(path, first)
            self.assertEqual(first,json.loads(path.read_bytes()))
            self.assertEqual([v for _,v in first["core/now"]["updates"]],[.2,.3])
            self.assertEqual([v for _,v in first["cpi/now"]["updates"]],[.1])
            self.assertEqual(first["headline/3"],current["headline/3"])

    def test_reconcile(self):
        terms={"MCOILWTICO":-.4,"a":.2,"b":.4,"c":.1,"d":.3}
        rows=summarize(terms,{},.6)
        self.assertLessEqual(len(rows),4)
        self.assertAlmostEqual(sum(v for _,v in rows),.6)
        self.assertIn(("Oil prices",-.4),rows)
        with self.assertRaises(ValueError):
            summarize(terms,{},-.6)

    def test_net_oil_before_ranking(self):
        for wti,brent in (("MCOILWTICO","MCOILBRENTEU"),("commodity_wti","commodity_brent_target")):
            both={wti:.16,brent:.16,"a":.25,"b":.23,"c":.2}
            drivers=summarize(both,{},1.)
            self.assertEqual([name for name,_ in drivers],["Oil prices","a","b","Other changes"])
            self.assertAlmostEqual(drivers[0][1],.32)
            both[brent]=-.16
            self.assertEqual(summarize(both,{},.68),[("a",.25),("b",.23),("c",.2)])

    def test_publication_compares_only_the_last_two_distinct_releases(self):
        from unittest.mock import patch
        start=datetime(2026,12,15,tzinfo=timezone.utc)
        with tempfile.TemporaryDirectory() as folder, patch("dial_details.datetime") as clock:
            path=Path(folder)/"dial-details.json"
            def publish(hour,prior,wti,brent,level=2.,period="2027-01",version="v1"):
                clock.now.return_value=start+timedelta(hours=hour)
                terms={"MCOILWTICO":wti,"MCOILBRENTEU":brent,"core":level}
                row=details(dict(date="2026-10",target_end=period,value=sum(terms.values())),terms)
                row.update(modelVersion=version,updates=[["unused",row["value"]]])
                path.write_text(json.dumps({"headline/3":row}),encoding="utf-8")
                carry_forward(path,{"headline/3":prior},{"core":"Core inflation"})
                return json.loads(path.read_bytes())["headline/3"]
            legacy=dict(period="2027-01",modelVersion="v1",updates=[["2026-12-14T23:00:00Z",2.3]],
                        drivers=[["Brent oil",.7]],previous=1.6)
            first=publish(0,legacy,.1,.2)
            self.assertEqual(first["drivers"],[])
            self.assertEqual(first["updates"],legacy["updates"])
            second=publish(1,first,.6,-.1,2.1)
            self.assertEqual([r[0] for r in second["drivers"]],["Oil prices","Core inflation"])
            self.assertAlmostEqual(second["drivers"][0][1],.2)
            self.assertAlmostEqual(sum(v for _,v in second["drivers"]),.3)
            same=publish(2,second,.6,-.1,2.1)
            self.assertEqual(same,second)
            third=publish(3,same,.5,.0,1.8)
            self.assertEqual([v for _,v in third["updates"]],[2.3,2.6,2.3])
            self.assertEqual([name for name,_ in third["drivers"]],["Core inflation"])
            self.assertAlmostEqual(third["drivers"][0][1],-.3)
            for reset in (publish(4,third,.6,.1,period="2027-02"),publish(4,third,.6,.1,version="v2")):
                self.assertEqual(len(reset["updates"]),1)
                self.assertEqual(reset["drivers"],[])
            without_terms=publish(5,legacy,.5,.3)
            self.assertEqual(len(without_terms["updates"]),2)
            self.assertEqual(without_terms["drivers"],[])

    def test_inconsistent_reading_is_rejected(self):
        with self.assertRaises(ValueError):
            details(dict(date="2026-12",value=3.),{"Oil prices":.1})
