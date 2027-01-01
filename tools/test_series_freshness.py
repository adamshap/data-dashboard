from contextlib import nullcontext, redirect_stdout
from types import SimpleNamespace
from datetime import date, datetime, timezone
from http.client import IncompleteRead
import check_published_series as deployed
import gzip
from io import BytesIO, StringIO
import json
from unittest.mock import patch
import check_series_freshness as freshness
import unittest
from pathlib import Path
from check_published_series import fingerprint, compare
from tempfile import TemporaryDirectory
from check_series_freshness import coverage_issues, gdpnow_issues, primary_release_issues

from check_series_freshness import atlanta_periods, check_period, compare_spending, overdue


class Freshness(unittest.TestCase):
    def test_brent_missed_sessions_and_publication(self):
        key = "assets/brent-futures.json"
        self.assertIn(key, deployed.SUPPLEMENT)
        expected = fingerprint(key, lambda _: b'{"asOf":"2026-12-24"}')
        with self.assertRaisesRegex(ValueError, "brent-futures"):
            compare(key, expected, lambda _: b'{"asOf":"2026-12-23"}')
        # Allow a holiday and weekend, but flag a second missed weekday.
        for day in (24, 25, 26, 27, 28):
            self.assertEqual(freshness.brent_issues("2026-12-24", date(2026, 12, day)), [])
        self.assertTrue(freshness.brent_issues("2026-12-24", date(2026, 12, 29)))
        self.assertTrue(freshness.brent_issues("2026-12-28", date(2026, 12, 24)))

    def run_calendar_check(self, now, bls, *, updated="2027-01-13T13:30:00Z",
                           late=False, supplement=(), bea=RuntimeError("offline"),
                           pair_error=None, labor=()):
        # Run the monitor end to end with small local panels and offline HTTP responses.
        month = "2026-11"
        def row(key):
            return dict(id=key, through=month, source="fixture")
        keys = ("headline", "core", "goods", "services", "cpi", "core_cpi", "ppi", "ppi_core",
                "ismi_cpi", "ismi_core_cpi")
        prices = dict(bea_through=month, updated_at=updated, series=list(map(row, keys)))
        empty = dict(bea_through=month, dates=[], series=[])
        panels = {"": prices, "labor-": dict(series=[row("jtsjol")]), "bea-quantity-": empty,
                  "spending-": empty, "pce-detail-": empty}
        live_rows = list(map(row, keys))
        if late:
            for item in live_rows:
                if item["id"] in ("headline", "ppi", "cpi"):
                    item["through"] = "2026-10"
        served = [BytesIO(b'{"browser_data":"assets/data/abc.json"}'),
                  BytesIO(json.dumps(dict(series=live_rows)).encode())]
        records = [dict(IconAlias=alias, UpdatedDate="2027-01-20T12:00:00", Name=alias)
                   for alias in ("BIE", "CPI", "GDPNow")]
        with TemporaryDirectory() as folder:
            root = Path(folder)
            for prefix, panel in panels.items():
                (root / (prefix + "data.json")).write_bytes(json.dumps(panel).encode())
            (root / "tools").mkdir()
            (root / "tools/series_history.json").write_bytes(b"{}")
            (root / "pce-detail-manifest.json").write_bytes(b"{}")
            (root / "stock-closes.json.gz").write_bytes(gzip.compress(b"[]"))
            (root / "assets/coverage").mkdir(parents=True)
            coverage = [row(key) for key in ("a229rx0", "total_population", "population_growth")]
            (root / "assets/coverage/manifest.json").write_bytes(json.dumps(dict(series=coverage)).encode())
            output = StringIO()
            with (patch.multiple(freshness, ROOT=root, DATASETS=panels, COMPRESSED=set(), GROUPS={}),
                  patch.object(freshness, "check_dataset"), patch.object(freshness, "check", side_effect=pair_error),
                  patch.object(freshness, "labor_schedule", return_value=[]),
                  (patch.object(freshness, "labor_release_issues", return_value=list(labor))
                   if labor else nullcontext()),
                  patch.object(freshness, "packet_issues", return_value=[]) as packets,
                  patch.object(freshness, "download_calendar", side_effect=bea),
                  patch.object(freshness, "expected_prices", side_effect=bls),
                  patch("check_published_series.urlopen", side_effect=served) as live,
                  patch.object(freshness, "urlopen", return_value=BytesIO(
                      json.dumps(dict(ResearchData=records)).encode())) as atlanta,
                  patch.object(freshness, "coverage_issues", return_value=[]) as coverage,
                  patch.object(freshness, "supplemental_issues", return_value=supplement) as extra,
                  redirect_stdout(output)):
                try:
                    freshness.main(datetime.fromisoformat(now))
                except SystemExit as exc:
                    self.assertTrue(exc.code)
                    self.assertIn("::error::", output.getvalue())
                else:
                    self.assertNotIn("::error::", output.getvalue())
                self.assertEqual(live.call_count, 2)
                atlanta.assert_called_once()
                extra.assert_called_once()
                self.assertEqual(coverage.call_args.args[3], extra.call_args.args[1])
                self.packet_cpi = packets.call_args.args[1]
                self.checked_day = coverage.call_args.args[3]
            return output.getvalue()

    def test_saved_prices_survive_noon_outage(self):
        for instant in ("16:59", "17:00", "17:59", "18:00"):
            with self.subTest(instant=instant):
                report = self.run_calendar_check(f"2027-01-13T{instant}Z", OSError("offline"),
                                                 updated="2027-01-13T15:00Z", late=True)
                for key in ("cpi", "ppi"):
                    self.assertIn(f"Live release late: {key}: 2026-10, expected 2026-11", report)
                self.assertEqual(self.packet_cpi, "2026-11")
        report = self.run_calendar_check("2027-01-13T17:00Z", OSError("offline"),
                                         updated="2027-01-13T16:36Z", late=True)
        self.assertNotIn("Live release late:", report)
        self.assertFalse(self.packet_cpi)

    def test_pce_failure_preserves_other_diagnostics(self):
        report = self.run_calendar_check("2027-01-13T14:00Z", OSError("offline"), late=True,
                                         pair_error=ValueError("months disagree"),
                                         labor=["late labor"], supplement=["late market"])
        for problem in ("PCE pair validation failed: months disagree", "Live release late: cpi:",
                        "late labor", "late market"):
            self.assertIn("::error::" + problem, report)

    def test_monitor_uses_eastern_date_for_all_panels(self):
        for instant, day in [("04:59", date(2026, 12, 31)), ("05:00", date(2027, 1, 1))]:
            self.run_calendar_check(f"2027-01-01T{instant}Z", OSError("offline"))
            self.assertEqual(self.checked_day, day)

    def test_truncated_catalog_retries_only_incomplete_files(self):
        with (patch.object(deployed, "PANELS", ("labor-", "")), patch.object(deployed, "SUPPLEMENT", ()),
              patch.object(deployed.time, "sleep"), redirect_stdout(StringIO())):
            seen = []
            def compare_one(panel, expected, read):
                seen.append(panel)
                if panel == "labor-" and seen.count(panel) == 1:
                    raise IncompleteRead(b"partial")
            with patch.object(deployed, "compare", side_effect=compare_one):
                deployed.verify({"labor-": "a", "": "b"})
            self.assertCountEqual(seen, ["labor-", "labor-", ""])
            with patch.object(deployed, "compare", side_effect=IncompleteRead(b"partial")), \
                    self.assertRaisesRegex(SystemExit, "still differs"):
                deployed.verify({"labor-": "a", "": "b"})

    def test_interrupted_calendars_do_not_disable_independent_checks(self):
        report = self.run_calendar_check("2027-01-13T14:45Z", IncompleteRead(b"partial"),
                                         bea=IncompleteRead(b"partial"), supplement=["other late feed"])
        self.assertIn("BEA calendar unavailable", report)
        self.assertIn("BLS calendar unavailable", report)
        self.assertIn("::error::other late feed", report)

    def test_weekly_mortgage_deadline_including_holidays(self):
        def check(cutoff, observed):
            panel = {"series": [{"id": "mortgage_rate_30y", "source_as_of": observed},
                                 {"id": "mortgage_rate_15y", "source_as_of": observed}]}
            files = {"financial-manifest.json": '{"browser_data":"assets/data/ab.json"}',
                     "assets/data/ab.json": json.dumps(panel)}
            return freshness.mortgage_release_issues(datetime.fromisoformat(cutoff), files.__getitem__)
        self.assertFalse(check("2026-12-24T17:04:59Z", "2026-12-17"))
        self.assertEqual(len(check("2026-12-24T17:05:00Z", "2026-12-17")), 2)
        self.assertFalse(check("2026-12-24T17:05:00Z", "2026-12-24"))
        self.assertEqual(len(check("2026-11-25T17:05:00Z", "2026-11-19")), 2)
        self.assertFalse(check("2026-11-26T17:05:00Z", "2026-11-25"))

        for stamp in ("", "2026-02-30", "2026-03-05"):
            with self.subTest(stamp=stamp):
                self.assertEqual(len(check("2026-02-26T18:00:00Z", stamp)), 2)

    def test_labor_release_deadline_and_lagging_publication(self):
        from stage_release_days import JOBS

        at = datetime.fromisoformat("2027-01-08T13:30Z")
        before = datetime.fromisoformat("2027-01-08T13:29Z")
        active = SimpleNamespace(at=at, month="2026-12")
        jobs = [dict(id=key, through="2026-12") for key in JOBS.split() + ["unemploy"]]
        published = {"labor-manifest.json": '{"browser_data":"assets/data/ab.json"}',
                     "assets/data/ab.json": json.dumps({"series": jobs + [
                         {"id":"payems", "through":"2026-11"},
                         {"id":"jtsjol", "through":"2026-10"}]})}
        def check(panel, cutoff):
            return freshness.labor_release_issues(panel, at, cutoff, published.__getitem__)
        with patch.object(freshness, "labor_schedule", return_value=[("employment", active)]):
            self.assertEqual(check({}, before), [])
            self.assertEqual(check({}, at), ["Live release late: payems: 2026-11, expected 2026-12"])
        saved = {"updated_at":before.isoformat(), "series":[{"id":"jtsjol", "through":"2026-11"}]}
        with patch.object(freshness, "labor_schedule", side_effect=OSError("offline")), redirect_stdout(StringIO()):
            self.assertEqual(check(saved, at), ["Live release late: jtsjol: 2026-10, expected 2026-11"])

    def test_labor_subseries_deadlines_and_saved_periods(self):
        from stage_release_days import JOBS

        at = datetime.fromisoformat("2027-01-08T13:30Z")
        jobs = JOBS.split() + ["payems", "unemploy"]
        jolts = ("jtsjol jtsjor jts1000jol jts1000jor jtshil jtshir jtstsl jtstsr "
                 "jtsqul jtsqur jtsldl jtsldr jtsosl jtsosr extra_jolts").split()
        current = [dict(id=k, through="2026-12") for k in jobs]
        current += [dict(id=k, through="2026-11", source="BLS · JOLTS") for k in jolts]
        current += [dict(id="real_ces0500000003", through="2026-10", source="Dashboard calculations · BLS"),
                    dict(id="lns17100000", through="2026-10", source="BLS · Labor force flows"),
                    dict(id="eciwag", through="2026-09", source="BLS · Employment cost index", frequency="Quarterly")]
        current.append(dict(id="usmine_change", through="2026-12", source="Dashboard calculations · BLS"))
        saved = dict(updated_at=at.isoformat(), series=current + [
            dict(id=key, through="2026-12", source="BLS · Employment situation") for key in ("ce16ov", "usmine")])

        def check(panel, rows):
            files = {"labor-manifest.json": '{"browser_data":"assets/data/ab.json"}',
                     "assets/data/ab.json": json.dumps(dict(series=rows))}
            return freshness.labor_release_issues(panel, at, at, files.__getitem__)

        for report, keys, month in [("employment", jobs, "2026-12"), ("JOLTS", jolts, "2026-11")]:
            event = SimpleNamespace(at=at, month=month)
            with patch.object(freshness, "labor_schedule", return_value=[(report, event)]):
                self.assertEqual(check(saved, current), [])
                for key in keys:
                    with self.subTest(key=key):
                        old = [dict(s, through="2026-10") if s["id"] == key else s for s in current]
                        self.assertEqual(check({}, old), [f"Live release late: {key}: 2026-10, expected {month}"])
                missing = "ces0500000003" if report == "employment" else "jtsqur"
                self.assertEqual(check(dict(series=current), [s for s in current if s["id"] != missing]),
                                 [f"Live release late: {missing}: missing, expected {month}"])
                if report == "employment":
                    self.assertEqual(check(saved, current[:-1]),
                                     ["Live release late: usmine_change: missing, expected 2026-12"])
        with patch.object(freshness, "labor_schedule", side_effect=OSError("offline")), redirect_stdout(StringIO()):
            old = [dict(s, through="2026-10") if s["id"] in {"jtsqur", "ces0500000003"} else s for s in current]
            self.assertCountEqual(check(saved, old), ["Live release late: ces0500000003: 2026-10, expected 2026-12",
                                                      "Live release late: jtsqur: 2026-10, expected 2026-11"])
            self.assertEqual(check(dict(saved, updated_at="2027-01-08T13:31Z"), old), [])

    def test_bea_outage_preserves_live_bls_deadline_and_other_checks(self):
        before = dict(cpi="2026-11", ppi="2026-11", imports="2026-10")
        after = dict(cpi="2026-12", ppi="2026-11")
        report = self.run_calendar_check("2027-01-13T13:55Z", [before, after], supplement=["stalled feed"])
        self.assertIn("::warning::BEA calendar unavailable: offline", report)
        self.assertIn("::error::Live release late: cpi: 2026-11, expected 2026-12", report)
        self.assertNotIn("late: ppi", report)
        self.assertIn("::error::stalled feed", report)

    def test_outages_alone_do_not_fail_or_bypass_the_grace_period(self):
        report = self.run_calendar_check("2027-01-13T13:54Z", RuntimeError("offline"), late=True)
        self.assertIn("::warning::BLS calendar unavailable", report)
        self.assertNotIn("::error::", report)
        report = self.run_calendar_check("2027-01-13T13:55Z", RuntimeError("offline"), late=True)
        self.assertIn("::error::Live release late: headline: 2026-10, expected 2026-11", report)

    def test_stale_bea_and_missing_import_calendar_keep_confirmed_price_checks(self):
        stale = "BEGIN:VEVENT\nSUMMARY:Personal Income and Outlays, May 2026\nDTSTART:20260615T123000Z\nEND:VEVENT"
        bls = [ValueError("imports"), dict(cpi="2026-12", ppi="2026-11"), OSError("offline")]
        report = self.run_calendar_check("2027-01-13T16:40Z", bls, bea=[stale])
        self.assertIn("BEA calendar is stale", report)
        self.assertIn("::error::ismi_cpi: 2026-11, expected 2026-12", report)
        self.assertIn("::error::Live release late: cpi: 2026-11, expected 2026-12", report)

    def test_outage_keeps_late_prices_visible_without_guessing_a_month(self):
        report = self.run_calendar_check("2027-01-13T14:00Z", OSError("offline"),
                                         updated="2027-01-13T13:35Z", late=True)
        self.assertNotIn("expected 2026-12", report)
        self.assertIn("::error::Live release late: ppi: 2026-10, expected 2026-11", report)

    def test_live_page_stuck_while_repository_has_advanced(self):
        files = {"manifest.json": b'{"browser_data":"assets/data/abc.json"}',
                 "assets/data/abc.json": b'{"series":[{"id":"headline","through":"2026-11"},'
                                        b'{"id":"core","through":"2026-10"}]}'}
        self.assertFalse(primary_release_issues("2026-10", {}, files.__getitem__))
        issues = primary_release_issues("2026-11", {"cpi":"2026-11"}, files.__getitem__)
        self.assertEqual(len(issues),3)
        self.assertIn("core: 2026-10",issues[0])

    def test_stale_monthly_packet_and_partially_refreshed_spending(self):
        rows = {"pce": {"period":"2026-11","series":{k: {"monthly":[0.0]} for k in ("headline","core")}},
                "cpi": {"period":"2026-10"}}
        def read(path):
            self.assertEqual(path, "release-day.html")
            return b'<script id="release-data">' + json.dumps(rows).encode() + b'</script>'
        issues = freshness.packet_issues("2026-11", "2026-11", "", read)
        self.assertEqual(len(issues), 6)
        self.assertIn("Live pce packet missing real_pce for 2026-11", issues)
        self.assertIn("Live cpi packet through 2026-10, expected 2026-11", issues)
        self.assertFalse(freshness.packet_issues("2026-10", "", "", read))

    def test_weekly_claims_on_pages_even_with_current_month(self):
        rows = {key: dict(through="2026-12") for key in ("icsa", "ccsa")}
        records = {key: dict(period="2026-12", date="2026-12-17") for key in rows}
        check = lambda stamp: freshness.claims_issues(datetime.fromisoformat(stamp), rows, records)
        self.assertFalse(check("2026-12-23T13:29:59Z"))
        self.assertEqual(len(check("2026-12-23T13:30:00Z")), 2)
        records["icsa"]["date"] = "2026-12-23"
        self.assertEqual(len(check("2026-12-24T17:00:00Z")), 1)
        records["ccsa"]["date"] = "2026-12-24"
        self.assertFalse(check("2026-12-24T17:00:00Z"))

    def test_weekly_claims_invalid_release_dates(self):
        rows = {key: dict(through="2026-02") for key in ("icsa", "ccsa")}
        cutoff = datetime.fromisoformat("2026-02-26T18:00Z")
        for stamp in ("", "2026-02-30", "2026-03-05"):
            with self.subTest(stamp=stamp):
                records = {key: dict(period="2026-02", date="2026-02-26") for key in rows}
                records["icsa"]["date"] = stamp
                self.assertEqual(freshness.claims_issues(cutoff, rows, records),
                                 ["icsa: missing weekly claims for 2026-02-26"])

    def test_previous_year_end_close_due_in_january(self):
        old = date(2024, 12, 31)
        self.assertFalse(freshness.stock_overdue("RUT", old, date(2026, 1, 7)))
        self.assertTrue(freshness.stock_overdue("RUT", old, date(2026, 1, 8)))
        self.assertFalse(freshness.stock_overdue("RUT", date(2025, 12, 31), date(2026, 12, 24)))

    def test_coverage_monitor_matches_refresh_at_year_end(self):
        import chart_catalog
        with TemporaryDirectory() as folder:
            root = Path(folder)
            output = root / "assets/coverage"
            output.mkdir(parents=True)
            for key, frequency, month in [("fdhbfin", "Quarterly", "2026-06"),
                                          ("survey", "Semiannual", "2026-05"),
                                          ("termcbccallns", "Monthly", "2026-07")]:
                row = dict(id=key, frequency=frequency, through=month, source="fixture",
                           rates={"reported": []})
                payload = dict(id=key, rates=dict(reported=dict(start=0, values=[1])))
                (output / (key + ".json")).write_bytes(json.dumps(payload).encode())
                for day, stale in [(date(2026, 12, 31), False), (date(2027, 1, 1), True)]:
                    data = dict(dates=[month], series=[row])
                    self.assertEqual(bool(coverage_issues(root, data, "", day, {})), stale)
                    self.assertEqual(bool(chart_catalog.coverage_issues({key: row}, output, day)), stale)

    def test_independent_frequencies_and_archives(self):
        today = date(2027, 4, 2)
        row = dict(id="example", through="2026-12")
        self.assertTrue(overdue(row, today, {}))
        self.assertFalse(overdue(dict(row, frequency="Quarterly"), today, {}))
        self.assertFalse(overdue(dict(row, frequency="Annual"), today, {}))
        self.assertFalse(overdue(row, today, {"example": "2026-12"}))
        self.assertTrue(overdue(row, today, {"example": "2022-01"}))

    def test_current_provider_page_but_stale_workbook(self):
        rows = [dict(IconAlias="BIE", UpdatedDate="2026-12-23T10:00:00", Name="BIE (December data)"),
                dict(IconAlias="CPI", UpdatedDate="2026-12-10T10:42:00", Name="CPI (November 2026)")]
        periods = atlanta_periods(rows, datetime(2026,12,23,14,tzinfo=timezone.utc))
        self.assertEqual(periods, {"CPI": "2026-11", "BIE": ""})
        stale = {"sticky_cpi": {"through": "2026-10"}}
        self.assertTrue(check_period(stale, stale, periods["CPI"]))
        self.assertEqual(atlanta_periods(rows, datetime(2026,12,24,tzinfo=timezone.utc))["BIE"],
                         "2026-12")

    def test_live_catalog_rejects_stale_file_with_current_manifest(self):
        files = {"manifest.json": b'{"browser_data":"assets/data/abc.json"}',
                 "assets/data/abc.json": b'{"series":[{"through":"2026-11"}]}'}
        expected = fingerprint("", files.__getitem__)
        compare("", expected, files.__getitem__)
        files["assets/data/abc.json"] = b'{"series":[{"through":"2026-10"}]}'
        with self.assertRaisesRegex(ValueError, "inflation"):
            compare("", expected, files.__getitem__)

    def test_revised_estimate_in_the_same_quarter(self):
        rows = [dict(IconAlias="GDPNow", UpdatedDate="2026-12-23T13:32:00",
                     Name="Estimate for 2026:Q4", Indicator="0.8%")]
        data = dict(dates=["2026-12"], series=[dict(id="gdpnow_atlanta", through="2026-12",
                    rates=dict(reported=[1.465431]))])
        before = datetime(2026,12,23,18,31,tzinfo=timezone.utc)
        after = datetime(2026,12,23,18,32,tzinfo=timezone.utc)
        self.assertFalse(gdpnow_issues(rows, data, before))
        self.assertTrue(gdpnow_issues(rows, data, after))
        data["series"][0]["rates"]["reported"] = [.812]
        self.assertTrue(gdpnow_issues(rows, data, after))
        data["series"][0]["source_release_date"] = "2026-12-23"
        self.assertFalse(gdpnow_issues(rows, data, after))

    def test_state_gdp_year_end(self):
        with TemporaryDirectory() as folder:
            root = Path(folder)
            coverage = root / "assets/coverage"
            coverage.mkdir(parents=True)
            rows = []
            for key, end in (("state_gdp_tx", 1), ("state_rgdp_ca", 0), ("state_income_tx", 0)):
                rows.append(dict(id=key, source="BEA · Regional Economic Accounts",
                                 frequency="Quarterly", through=["2026-09", "2026-12"][end],
                                 rates={"level": []}))
                payload = dict(id=key, rates={"level": dict(start=0, values=[1] * (end + 1))})
                (coverage / (key + ".json")).write_text(json.dumps(payload))
            data = dict(dates=["2026-09", "2026-12"], series=rows)
            issues = coverage_issues(root, data, "", date(2027, 3, 31), {})
            self.assertEqual(issues, ["state_rgdp_ca: missing state GDP for 2026-12"])

    def test_industry_history_does_not_hide_behind_current_aggregate(self):
        with TemporaryDirectory() as folder:
            root = Path(folder)
            path = root / "assets/coverage/x.json"
            path.parent.mkdir(parents=True)
            row = dict(id="x", source="BLS · JOLTS", frequency="Monthly",
                       through="2026-09", rates={"reported":[]})
            data = dict(dates=["2026-09","2026-10"], series=[row])
            def issues():
                return coverage_issues(root,data,"2026-10",date(2026,12,23),{})
            path.write_text('{"id":"x","rates":{"reported":{"start":0,"values":[1,null]}}}')
            self.assertIn("JOLTS",issues()[0])
            row["through"] = "2026-10"
            self.assertIn("disagree",issues()[0])
            path.write_text('{"id":"x","rates":{"reported":{"start":0,"values":[1,2]}}}')
            self.assertFalse(issues())
            path.unlink()
            self.assertTrue(issues())

    def test_stalled_and_missing_sibling(self):
        rows = {"prices": {"through": "2026-11"}, "services": {"through": "2026-10"}}
        issues = check_period(rows, ["prices", "services", "goods"], "2026-11")
        self.assertEqual(len(issues), 2)
        self.assertIn("services", issues[0])
        self.assertIn("goods", issues[1])

    def test_revised_month_is_checked_across_tables_after_both_arrive(self):
        common = dict(bea_through="2026-11", dates=["2026-10", "2026-11"])
        spending = dict(common, series=[dict(id="nominal_goods", code="DGDSRC",
                        source="BEA · Nominal household spending", levels=[1200, 1400])])
        detail = dict(common, series=[dict(code="DGDSRC", levels=[1.2, 1.4])])
        self.assertFalse(compare_spending(spending, detail))
        detail["series"][0]["levels"][0] = 1.1
        self.assertIn("2026-10", compare_spending(spending, detail)[0])
        detail["bea_through"] = "2026-10"
        self.assertFalse(compare_spending(spending, detail))


    def test_atlanta_survey_year_when_december_is_reposted_in_january(self):
        bie = dict(IconAlias="BIE", UpdatedDate="2027-01-04T10:00:00",
                   Name="Business Inflation Expectations (December data)")
        rows = [bie, dict(IconAlias="CPI", UpdatedDate="2026-12-10T10:42:00",
                          Name="CPI (November 2026)")]
        before = datetime.fromisoformat("2027-01-04T14:59:59Z")
        after = datetime.fromisoformat("2027-01-04T15:00:00Z")
        self.assertEqual(atlanta_periods(rows, before), {"CPI": "2026-11", "BIE": ""})
        for label, expected in (("December data", "2026-12"), ("January data", "2027-01"),
                                ("December 2025", "2025-12")):
            with self.subTest(label=label):
                bie["Name"] = f"Business Inflation Expectations ({label})"
                got = atlanta_periods(rows, after)
                self.assertEqual(got, {"CPI": "2026-11", "BIE": expected})
                series = {"exp_bie": {"through": expected}}
                self.assertFalse(check_period(series, series, got["BIE"]))
                series["exp_bie"]["through"] = "2025-11"
                self.assertTrue(check_period(series, series, got["BIE"]))

    def test_holiday_claims_keep_the_confirmed_wednesday_stamp(self):
        rows = {key: dict(through="2025-12") for key in ("icsa", "ccsa")}
        for prior, release, thursday in (("2025-12-18", "2025-12-24", "2025-12-25"),
                                         ("2025-12-24", "2025-12-31", "2026-01-01")):
            with self.subTest(release=release):
                records = {key: dict(period="2025-12", date=prior) for key in rows}
                def check(day, time):
                    return freshness.claims_issues(datetime.fromisoformat(day + "T" + time + "Z"),
                                                   rows, records)
                self.assertFalse(check(release, "13:29:59"))
                self.assertEqual(len(check(release, "13:30:00")), 2)
                records["icsa"]["date"] = release
                self.assertEqual(check(thursday, "14:00:00"),
                                 ["ccsa: missing weekly claims for " + release])
                records["ccsa"]["date"] = release
                self.assertFalse(check(release, "13:30:00"))
                self.assertFalse(check(thursday, "14:00:00"))
                records["ccsa"]["period"] = "2025-11"
                self.assertEqual(len(check(thursday, "14:00:00")), 1)
                records["ccsa"]["period"] = "2025-12"
                records["ccsa"]["date"] = thursday
                self.assertEqual(len(check(release, "15:00:00")), 1)


if __name__ == "__main__":
    unittest.main()
