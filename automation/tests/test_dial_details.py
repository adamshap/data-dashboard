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
                self.assertEqual(repaired["updates"],previous["updates"])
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
