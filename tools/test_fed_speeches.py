"""Offline release, coverage and provenance checks for Fed speeches."""
from datetime import datetime, timezone
import json
import unittest
from unittest.mock import patch
from types import SimpleNamespace

import fed_speeches as speech
import update_fed_speeches as update
import fomc_ai as ai


class SpeechTests(unittest.TestCase):
    @patch("fed_speeches.subprocess.run")
    def test_archive_redirect(self, run):
        url = "https://www.kansascityfed.org/speeches/example/"
        target = "https://www.kansascityfed.org/documents/123/example.pdf"
        run.side_effect = [SimpleNamespace(stdout=("redirect\n302 "+target).encode()),
                           SimpleNamespace(stdout=b"%PDF-example\n200 "),
                           SimpleNamespace(stdout=b"redirect\n302 https://other.example/doc.pdf")]
        self.assertEqual(speech.fetch(url), b"%PDF-example")
        self.assertEqual(run.call_args.args[0][-1], target)
        with self.assertRaises(ValueError):
            speech.fetch(url)
        self.assertEqual(run.call_count, 3)

    def test_event_and_turn_boundaries(self):
        url="https://www.frbsf.org/news-and-media/events/2030/01/mary-c-daly-panel/"
        page=b"""<main><h1>Mary C. Daly at a policy forum</h1><p>Date</p><p>Jan 5, 2030</p>
        <div class="sffed__accordion_item_container"><h4 class="sffed__accordion_title">Transcript</h4>
        <div class="sffed__accordion_body"><p>Host:</p><p>I expect rate cuts.</p>
        <p>Mary C. Daly:</p><p>First answer.</p><p>Continuation.</p>
        <p>Audience Member 1:</p><p>Lower rates now!</p><p>Mary Daly:</p><p>Second answer.</p></div></div></main>"""
        doc,body=speech.read_text("San Francisco",url,page)
        self.assertEqual(body,"First answer. Continuation. Second answer.")
        self.assertEqual(doc["meeting"],"2030-01-05")
        self.assertTrue(doc["transcript"])
        self.assertFalse(speech.read_text("San Francisco",url,page.replace(b"Daly:",b"Smith:"))[1])
        nodes=speech.tone.parse(b"<div><p><strong>Host:</strong> Our view.</p><p><strong>Alberto Musalem:</strong> My view.</p><p><strong>Other:</strong> Cut rates.</p></div>").xpath("//p")
        self.assertEqual(speech.transcript_turns(nodes,"Alberto Musalem"),"My view.")

    def test_speech_policy_evidence(self):
        f=ai.features
        for sentence in ("Asset purchases can provide additional monetary stimulus at the effective lower bound.",
                         "In my view, cutting rates could do more harm than good.",
                         "I believe it would be unadvisable to lower the policy rate.",
                         "Market participants expect the Fed will raise rates this year.",
                         "I expect that higher tariff rates will affect the price level.",
                         "I would like to see stronger evidence before considering reducing the policy rate.",
                         "I believe we should not raise interest rates.",
                         "We raised rates last year in response to inflation."):
            self.assertIsNone(f.speech_view(sentence),sentence)
        for expected,sentence in [(1,"I believe that raising the policy rate is needed to bring inflation down."),
                                  (-1,"I expect we will cut the federal funds rate at the next meeting."),
                                  (0,"I believe the best course is to hold rates steady.")]:
            value,focus=f.speech_signal([sentence])
            self.assertIsNotNone(focus,sentence)
            self.assertEqual(value,expected*2)

    def test_regional_history(self):
        rows=ai.read(speech.AI)
        by_speaker={(r["speaker"],r["meeting"]):r for r in rows}
        for who,day in [("Mary Daly","2026-11-12"),("Mary Daly","2026-11-13"),
                        ("Neel Kashkari","2026-09-30"),("Alberto Musalem","2026-05-06"),
                        ("Cheryl Venable","2026-05-18")]:
            self.assertTrue(by_speaker[who,day]["transcript"])
        self.assertEqual({r["bank"]for r in rows if r["meeting"].startswith("2026")},set(speech.HOSTS))
        self.assertIsNone(by_speaker["Beth Hammack","2026-11-17"]["value"])
        self.assertGreater(by_speaker["Beth Hammack","2026-11-05"]["value"],0)
        self.assertEqual(by_speaker["Beth Hammack","2026-02-10"]["value"],0)
        for r in rows:
            if r["value"] is None:
                self.assertEqual(r["parts"],[None]*3)
                self.assertNotIn("focus",r)
            else:
                self.assertIn("focus",r)
                self.assertIn(r["focus"]["index"],range(len(r["excerpts"])))

    def test_published_history(self):
        rows=ai.read(speech.OUT)
        speech.validate(rows)
        self.assertEqual({r["bank"] for r in rows},set(speech.HOSTS))
        self.assertEqual([ai.identity(r) for r in rows],[ai.identity(r) for r in ai.read(speech.AI)])
        self.assertGreater(len(rows),3400)
        self.assertTrue(any(not r["h"] and not r["d"] for r in rows))
        for row in rows:
            self.assertTrue(speech.eligible(row,"The outlook for the economy is uncertain. "*110))
        first=rows[0]
        for overrides in ({"source":"https://example.org/other"},{"h":-1},{"speaker":""}):
            with self.assertRaises(ValueError):
                speech.validate([{**first,**overrides}])

    def test_future_appearances_are_not_scored(self):
        root="https://www.chicagofed.org"
        link="/publications/speeches/2031/jan-13-forum"
        fake={root+update.ARCHIVES["Chicago"][0]:("<loc>"+root+link+"</loc>").encode(),
              root+update.DIRECT["Chicago"]:('<a href="'+link+'">Forum</a>').encode(),
              root+link:b'<html><body><h1>Forum</h1><div class="cfedContent__text"><p>Chicago Fed President Austan Goolsbee will speak at 10:00 am CT on January 13.</p></div></body></html>'}
        now=datetime(2031,1,12,tzinfo=timezone.utc)
        events,items,errors=update.collect("Chicago",set(),now,fake.__getitem__)
        self.assertFalse(items or errors)
        self.assertEqual(len(events),1)
        del fake[root+update.ARCHIVES["Chicago"][0]]
        fallback,_,issues=update.collect("Chicago",set(),now,fake.__getitem__)
        self.assertEqual(fallback,events)
        self.assertEqual(len(issues),1)
        self.assertEqual(events[0]["speaker"],"Austan Goolsbee")
        self.assertEqual(events[0]["start"],"2031-01-13T16:00:00+00:00")
        self.assertFalse(update.upcoming(events[0],datetime.fromisoformat(events[0]["start"])))
        self.assertEqual(update.start_at("2031-07-01","10:00 am CT"),"2031-07-01T15:00:00+00:00")

    def test_board_calendar(self):
        base=dict(month="2031-02",days="6",title="Speech - Governor Test Name",type="Speeches",time="2:00 p.m.")
        raw=json.dumps({"events":[base,{**base,"type":"Testimony"},{}]})
        before=datetime(2031,2,6,18,tzinfo=timezone.utc)
        events=list(update.board_events(raw,before))
        self.assertEqual(len(events),1)
        self.assertEqual(events[0]["speaker"],"Test Name")
        self.assertEqual(events[0]["start"],"2031-02-06T19:00:00+00:00")
        self.assertFalse(list(update.board_events(raw,before.replace(hour=19))))

    def test_publication_and_idempotence(self):
        url=speech.tone.FED+"/newsevents/speech/test20310113a.htm"
        today=datetime(2031,1,13,23,tzinfo=timezone.utc)
        entry=dict(l=url[len(speech.tone.FED):],s="Governor Test Name",t="Policy outlook",d="1/13/2031 1:00:00 PM")
        files={update.BOARD_INDEX:json.dumps([entry,{}]).encode(),
               url:('<div id="article"><p class="article__time">January 13, 2031</p>'
                    '<p class="speaker">Governor Test Name</p><div class="col-sm-8"><p>'+
                    'We expect to raise rates next year if inflation remains high. '*25+'</p></div></div>').encode()}
        events,items,errors=update.collect(speech.BOARD,set(),today,files.__getitem__)
        self.assertFalse(events or errors)
        self.assertEqual(len(items),1)
        doc,excerpts=speech.process(*items[0],speech.tone.load())
        model=speech.model_for_speeches()
        row=speech.calculate([doc],[{**ai.identity(doc),"excerpts":excerpts}],model)[0]
        self.assertGreater(doc["h"],0)
        self.assertGreater(row["parts"][1],0)
        self.assertEqual(row["speaker"],"Test Name")
        self.assertEqual(update.collect(speech.BOARD,{url},today,files.__getitem__),([],[],[]))
        self.assertFalse(speech.eligible(doc,"Watch the video."))
        files[url]=files[url].replace(b"January 13",b"January 15")
        self.assertTrue(update.collect(speech.BOARD,set(),today,files.__getitem__)[2])

    def test_no_duplicate_or_misattributed_speeches(self):
        rows=ai.read(speech.AI)
        self.assertEqual(len(set((r["speaker"],r["meeting"],tuple(r["excerpts"])) for r in rows)),len(rows))
        self.assertFalse(speech.verified("https://www.federalreserve.gov.example.org/","Boston"))
        self.assertIsNone(speech.speaker("Cleveland","Research economist"))
        self.assertEqual(speech.cover_title("1 New Outlook"),"New Outlook")


if __name__=="__main__":
    unittest.main()
