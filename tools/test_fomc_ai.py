import copy
from datetime import datetime, timezone
import unittest
from unittest.mock import patch

import fomc_ai as ai
import update_fomc_statements as st


class StatementTests(unittest.TestCase):
    def setUp(self):
        self.rows = ai.read(st.OUT)[:176]
        self.now = datetime(2026, 12, 9, 20, tzinfo=timezone.utc)
        self.url = self.rows[-1]["source"]
        calendar = b"""<div>Statement: <a href="/newsevents/pressreleases/monetary20261028a.htm">HTML</a></div>
            <div><a href="/newsevents/pressreleases/monetary20261102b.htm">Statement on Longer-Run Goals</a></div>"""
        feed = f"""<rss><channel><item><title>Federal Reserve issues FOMC statement</title>
            <link>{self.url}</link><pubDate>Wed, 09 Dec 2026 19:00:00 GMT</pubDate></item></channel></rss>""".encode()
        text = b"""<title>Federal Reserve issues FOMC statement</title><div class="col-sm-8">
            <p>December 09, 2026</p><p>For release at 2:00 p.m. EST</p>
            <p>The Committee expects to raise interest rates at the next meeting. Economic activity has been strong.
            The Committee will assess incoming data and the evolving outlook in determining the appropriate path
            of the target range for the federal funds rate. The Committee is strongly committed to returning
            inflation to its two percent objective over time.</p>
            <p>Voting for this action. Lower inflation. Lower inflation.</p>
            <p>Implementation Note issued December 9, 2026.</p></div>"""
        self.files = {st.tone.CALENDAR:calendar, st.tone.FEED:feed, self.url:text}

    def test_calendar_and_feed(self):
        st.validate(self.rows)
        self.assertEqual(self.rows[0]["meeting"], "2006-01-31")
        self.assertEqual(sum(not r["pairs"] for r in self.rows), 7)
        self.assertEqual(len(st.calendar(self.files[st.tone.CALENDAR])), 1)
        rows = st.refresh(self.rows[:-1], self.files.__getitem__, self.now)
        self.assertEqual(rows[-1]["meeting"], "2026-12-09")
        self.assertNotIn("Voting", st.statement(self.files[self.url], self.now.date()))
        self.assertEqual(rows, st.refresh(rows, self.files.__getitem__, self.now))
        self.assertEqual(self.rows[:-1], st.refresh(self.rows[:-1], self.files.__getitem__, self.now.replace(hour=18)))
        pending = ai.evidence("statement", rows[-1:], [], self.files.__getitem__)
        self.assertNotIn("Voting", " ".join(pending[0]["excerpts"]))
        self.assertEqual(pending, ai.evidence("statement", rows[-1:], pending, lambda url:self.fail(url)))

    def test_independent_discovery(self):
        def offline(url):
            if url == st.tone.CALENDAR:
                raise OSError("calendar down")
            return self.files[url]
        rows = st.refresh(self.rows[:-1], offline, self.now)
        self.assertEqual(rows[-1]["meeting"],"2026-12-09")
        self.files[st.tone.CALENDAR] += f'<div><a href="{self.url}">Statement</a></div>'.encode()
        self.assertEqual(st.refresh(self.rows[:-1],self.files.__getitem__,self.now.replace(hour=18)),self.rows[:-1])
        self.files[st.tone.FEED] = b"<rss/>"
        self.assertEqual(st.refresh(self.rows[:-1],self.files.__getitem__,self.now),rows)
        with self.assertRaises(RuntimeError):
            st.refresh(self.rows[:-1],offline,self.now)

    def test_ignore_stale_pages_and_invalid_metadata(self):
        for fragment in (b"unavailable", self.files[self.url].replace(b"2026", b"2025"),
                         self.files[self.url].replace(b"FOMC statement", b"Implementation note")):
            with self.assertRaises(ValueError):
                st.statement(fragment, self.now.date())
        with self.assertRaises(ValueError):
            st.validate(self.rows+[self.rows[0]])
        with self.assertRaises(ValueError):
            st.released("https://invalid.example/newsevents/pressreleases/monetary20261209a.htm")
        with self.assertRaises(ValueError):
            ai.extract("statement", self.rows[-1], self.files[self.url])


class ModelTests(unittest.TestCase):
    def test_retained_training_data(self):
        labels = ai.read(ai.READERS)
        inputs = ai.read(ai.FILES["minutes"])
        sample = ai.training(inputs, labels)
        self.assertEqual(len(sample), 272)
        bad = copy.deepcopy(labels)
        bad[0]["votes"].pop()
        with self.assertRaises(ValueError):
            ai.training(inputs, bad)
        with self.assertRaises(ValueError):
            ai.predictors("minutes", ())
        # Changing the excluded year's ratings cannot affect that year's model.
        changed = dict(sample)
        changed[ai.END] = (sample[ai.END][0], -2)
        a = ai.train(sample, "2026")
        b = ai.train(changed, "2026")
        self.assertTrue(ai.np.array_equal(a[2], b[2]))
        self.assertEqual(a[0], b[0])

    def test_future_releases_use_frozen_model(self):
        minutes = ai.read(ai.FILES["minutes"])
        sample = ai.training(minutes, ai.read(ai.READERS))
        fits = []
        def model(year):
            fits.append(year)
            return ai.train(sample, year)
        for src, path in ai.FILES.items():
            fresh = dict(ai.read(path)[-1], meeting="2027-01-27")
            result = ai.score(src, [fresh], model)[0]
            self.assertTrue(-2 <= result["value"] <= 2)
            self.assertAlmostEqual(result["value"], max(-2,min(2,sum(result["parts"]))), places=6)
        self.assertEqual(fits, [None]*3)

    def test_final_transcript_replaces_preliminary_reading(self):
        row = ai.read(ai.press.OUT)[0]
        prior = dict(ai.read(ai.FILES["press"])[0], preliminary=True)
        with patch.object(ai, "extract", return_value=["An official revised excerpt about the future of monetary policy."]) as reader:
            final = ai.evidence("press", [row], [prior], lambda url:b"final")
            reader.assert_called_once_with("press",row,b"final")
            self.assertNotIn("preliminary",final[0])

    def test_same_url_revision_and_failed_evidence(self):
        docs = ai.read(ai.press.OUT)[:3]
        old = ai.read(ai.FILES["press"])[:1]
        revised = dict(docs[0], h=docs[0]["h"]+1, pairs=docs[0]["pairs"]+[["inflation","higher",1]])
        errors = []
        quote = ["The Committee will review its policy stance at the next meeting."]
        with patch.object(ai, "extract", side_effect=[OSError("revision"), OSError("new"), quote]) as reader:
            result = ai.evidence("press", [revised]+docs[1:], old, lambda url:b"pdf",
                                 published={docs[0]["meeting"]:docs[0]}, errors=errors)
        self.assertEqual(reader.call_count, 3)
        self.assertEqual(len(errors), 2)
        self.assertEqual(result[0],old[0])
        self.assertEqual(result[1]["meeting"],docs[2]["meeting"])
        self.assertEqual(result[1]["vintage"],ai.vintage(docs[2]))
        with patch.object(ai, "extract", return_value=quote):
            fresh = ai.evidence("press",[revised],old,lambda url:b"pdf")
        self.assertEqual(fresh[0]["vintage"],ai.vintage(revised))
        with self.assertRaises(OSError):
            ai.evidence("press",[docs[0]],fresh,lambda url: (_ for _ in ()).throw(OSError("down")))

    def test_scheduled_revision_failure_retains_pair_and_adds_new_conference(self):
        # Simulate the runner's two steps with no disk writes or network requests.
        docs = ai.read(ai.press.OUT)[:2]
        prior = dict(docs[0], preliminary=True)
        prior_ai = dict(ai.read(ai.FILES["press"])[0], preliminary=True)
        new_ai = ai.read(ai.FILES["press"])[1]
        original = ai.evidence
        def evidence(src, records, old, **kwargs):
            return original(src, records, old, lambda _: b"pdf", **kwargs)
        candidate = ai.press.OUT.with_suffix(".candidate")
        files = {ai.press.OUT:[prior], candidate:docs, ai.FILES["press"]:[prior_ai],
                 ai.FILES["minutes"]:[], ai.READERS:[]}
        with patch.object(ai, "SOURCES", {"press":(ai.press,"C")}), \
                patch.object(ai, "FILES", {k:ai.FILES[k] for k in ("press","minutes")}), \
                patch.object(ai.minutes, "candidate", return_value=candidate), \
                patch.object(type(candidate), "exists", return_value=True), \
                patch.object(ai, "read", side_effect=files.__getitem__), patch.object(ai, "training"), \
                patch.object(ai, "evidence", side_effect=evidence), \
                patch.object(ai, "extract", side_effect=[OSError("down"),new_ai["excerpts"]]), \
                patch.object(ai, "score", return_value=[prior_ai,dict(new_ai,vintage=ai.vintage(docs[1]))]), \
                patch.object(ai, "save") as save_ai, patch.object(ai.press, "save") as save_docs:
            with self.assertRaisesRegex(RuntimeError, "down"):
                ai.run(refresh=True)
        save_docs.assert_called_once_with([prior,docs[1]])
        self.assertEqual(list(map(ai.identity,save_ai.call_args.args[0])),list(map(ai.identity,[prior,docs[1]])))

    def test_rejected_moves(self):
        for source in ai.SOURCES:
            for sentence in (
                    "We won't raise rates at the next meeting.",
                    "We wouldn't lower rates next quarter.",
                    "I don’t think that a rate hike is anybody’s base case as the next move.",
                    "It isn't anybody's base case that the next move will be a rate hike.",
                    "If we don't see that progress, then you won't see the rate cut.",
                    "We don't expect a rate cut next year.",
                    "I don't think we will raise rates next year.",
                    "A rate hike is not our base case for next year.",
                    "No member expressed a strong presumption about the likely need to ease policy.",
                    "Not a single person on the Committee wrote down a rate cut this year."):
                with self.subTest(source=source, sentence=sentence):
                    self.assertEqual(ai.predictors(source, (sentence,))[1], 0)
            for sentence in (
                    "I don't see a rate cut, but we expect to raise rates next year.",
                    "We don't see progress on inflation, so we expect a rate hike next year.",
                    "We do not expect a rate increase before 2015.",
                    "We don't expect a rate increase until inflation reaches target."):
                with self.subTest(source=source, sentence=sentence):
                    self.assertGreater(ai.predictors(source, (sentence,))[1], 0)

    def test_changed_readings(self):
        # These six observations contained directional hits from rejected moves.
        for source, meeting, score, guidance, topic in (
                ("minutes", "1995-07-06", -.657670, -.677352, "rates"),
                ("press", "2023-03-22", 1.658989, 1.328262, "rates"),
                ("press", "2023-06-14", 1.597903, 1.328262, "rates"),
                ("press", "2025-12-10", .264149, 0, "noHike"),
                ("press", "2026-01-28", -.066327, 0, "noHike"),
                ("press", "2026-03-18", -.020925, 0, "noCut")):
            row = next(r for r in ai.read(ai.FILES[source]) if r["meeting"] == meeting)
            with self.subTest(meeting=meeting):
                self.assertEqual(row["value"], score)
                self.assertEqual(row["parts"][1], guidance)
                self.assertEqual(row["focus"]["topic"], topic)
                self.assertEqual(row["focus"], ai.featured_quote(source, row["excerpts"], guidance, score))
                if not guidance:
                    self.assertEqual(ai.predictors(source, tuple(row["excerpts"]))[1], 0)

    def test_policy_direction(self):
        for source in ai.SOURCES:
            for verb, direction in (("raise",1), ("lower",-1)):
                signal = ai.predictors(source, (f"The Committee expects to {verb} rates next year.",))[1]
                self.assertGreater(signal*direction,0)


if __name__=="__main__":
    unittest.main()
