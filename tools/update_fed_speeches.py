"""Refresh the public Fed speaker calendar and score newly released speech texts."""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import json
import re
import time
import subprocess
from urllib.parse import urljoin
from urllib.error import HTTPError
from zoneinfo import ZoneInfo

import fed_speeches as speech
import fomc_ai as ai

BOARD=speech.BOARD
BOARD_INDEX="https://www.federalreserve.gov/json/ne-speeches.json"
BOARD_CALENDAR="https://www.federalreserve.gov/json/calendar.json"
EASTERN=ZoneInfo("America/New_York")
ARCHIVES={
    "Boston":("/sitemap.xml",r"/speeches/\d{4}/"),
    "New York":("/newsevents/speeches",r"/newsevents/speeches/\d{4}/"),
    "Philadelphia":("/sitemap.xml",r"/(?:monetary-policy/[^/]+|the-economy/[^/]+/\d{6}-[^/]+)$"),
    "Cleveland":("/sitemap.xml",r"/collections/speeches/\d{4}/"),
    "Richmond":("/sitemap.xml",r"/press_room/speeches/[^/]+/\d{4}/"),
    "Atlanta":("/-/media/Project/Atlanta/FRBA/Documents/sitemap.xml",r"/news-and-events/(?:speeches/\d{4}/|events/\d{4}/.+/transcripts/)"),
    "Chicago":("/sitemap.xml",r"/publications/speeches/\d{4}/"),
    "St. Louis":("/sitemap.xml",r"/from-the-president/remarks/\d{4}/"),
    "Minneapolis":("/sitemap.xml",r"/speeches/\d{4}/"),
    "Kansas City":("/sitemap.xml",r"/speeches/[^/]+/"),
    "Dallas":("/sitemap.xml",r"/news/speeches/(?!speeches-leaders/)[^/]+/\d{4}/"),
    "San Francisco":("/sffed_speeches-sitemap1.xml",r"/(?:speeches/(?!system-speeches/)[^/]+|news-and-media/events)/\d{4}/"),
}
DIRECT={
    "Chicago":"/utilities/about-us/office-of-the-president/office-of-the-president-speaking",
    "Philadelphia":"/the-economy/speeches-anna-paulson",
    "Dallas":"/news/speeches/logan",
    "Kansas City":"/senior-leadership/president/",
    "Boston":"/news-and-events/speeches.aspx",
    "San Francisco":"/news-and-media/speeches/mary-c-daly/",
}
ZONES={"ET":"New_York","CT":"Chicago","MT":"Denver","PT":"Los_Angeles"}


def start_at(day,description,zone=None):
    t=re.search(r"\b(1[0-2]|[1-9])(?::([0-5]\d))?\s*([ap])\.?m\.?(?:\s+([ECMP])(?:D|S)?T\b)?",description,re.I)
    if not t:
        return None
    if t[4]:
        zone=t[4].upper()+"T"
    if not zone:
        return None
    local=datetime.fromisoformat(day).replace(hour=int(t[1])%12+12*(t[3].lower()=="p"),
        minute=int(t[2] or 0),tzinfo=ZoneInfo("America/"+ZONES[zone]))
    return local.astimezone(timezone.utc).isoformat()


def upcoming(record,now):
    # Stop promising an event after it starts. Never invent a time from midnight.
    return (datetime.fromisoformat(record["start"])>now if record.get("start")
            else record["day"]>now.astimezone(EASTERN).date().isoformat())


def board_events(raw,now):
    rows=json.loads(raw)["events"]
    if not rows:
        raise ValueError("Board calendar missing")
    for r in rows:
        if r.get("type")!="Speeches" or not str(r.get("days","")).isdigit():
            continue
        speaker=r["title"].partition(" - ")[2]
        if not speaker.startswith(("Chair","Vice Chair","Governor")):
            continue
        day=datetime.fromisoformat(r["month"]+"-"+str(r["days"]).zfill(2))
        event=dict(speaker=speech.byline(speaker),bank=BOARD,day=day.date().isoformat(),
                   title=speech.norm(r.get("description") or r["title"].partition(" - ")[0]),
                   source=day.strftime("https://www.federalreserve.gov/newsevents/%Y-%B.htm").lower())
        event["start"]=start_at(event["day"],r.get("time",""),"ET")
        if upcoming(event,now):
            yield event


def index_urls(bank,raw):
    domain="https://"+speech.HOSTS[bank]
    links=re.findall(r"<loc>\s*([^<\s]+)",raw.decode("utf8","replace"),re.I)
    if not links:
        links=speech.tone.parse(raw).xpath("//@href")
    for ref in links:
        url=urljoin(domain,ref.strip())
        if speech.verified(url,bank) and re.search(ARCHIVES[bank][1],url,re.I):
            yield url


def candidate_urls(bank,now,fetcher,errors):
    root="https://"+speech.HOSTS[bank]
    def links(path):
        try:
            return list(index_urls(bank,fetcher(root+path)))
        except Exception as e:
            errors.append((root+path,type(e).__name__))
            return []
    pages=links(ARCHIVES[bank][0])
    if not pages and not errors:
        errors.append((root+ARCHIVES[bank][0],"Empty speech index"))
    if bank=="San Francisco":
        # Daly's System Speeches pages point to transcripts in Events.
        # Discover those directly to avoid including other districts' speeches.
        events=links("/sffed_events-sitemap1.xml")
        if not events:
            errors.append((root+"/sffed_events-sitemap1.xml","No events returned"))
        pages.extend(events)
    if bank=="Kansas City":
        pages=pages[-36:]
    if bank=="New York":
        # The main index also lists economists and executive vice presidents.
        pages=[u for u in pages if re.search(r"/wil\d",u)]
    if bank=="Richmond":
        pages=[u for u in pages if "/thomas_i_barkin/" in u]
    direct=[]
    if bank in DIRECT:
        direct=links(DIRECT[bank])[:18]
    year=now.astimezone(EASTERN).year
    for url in dict.fromkeys(direct+pages):
        if bank=="San Francisco" and "/events/" in url:
            stamp=re.search(r"/events/(\d{4})/(\d{2})/",url)
            if not stamp or stamp[1]+"-"+stamp[2] < (now-timedelta(days=100)).strftime("%Y-%m"):
                continue
            yield url
            continue
        if bank=="Kansas City" or url in direct or any(
                "/"+str(y)+"/" in url or bank=="Philadelphia" and re.search("/"+str(y)[2:]+r"\d{4}-",url)
                for y in range((now-timedelta(days=90)).year,year+2)):
            yield url


def collect(bank,known,now,fetcher=speech.fetch):
    today=now.astimezone(EASTERN).date()
    events=[]; records=[]; errors=[]
    if bank==BOARD:
        pages=speech.board_list(fetcher(BOARD_INDEX))
        if not pages:
            raise ValueError("Empty Board index")
    else:
        pages=dict.fromkeys(candidate_urls(bank,now,fetcher,errors))
    for url,entry in pages.items():
        if url in known or (entry and (today-entry[0]).days>90):
            continue
        # Kansas City's former November 15 link returns HTTP 500. Only
        # skip that alias once the bank's replacement is in the scored archive.
        if (bank=="Kansas City" and url.endswith("/the-economic-outlook-monetary-policy-and-payments-november/")
                and url.removesuffix("-november/")+"/" in known):
            continue
        try:
            # Limit requests to each site. Unscored announcements may gain text later.
            if fetcher is speech.fetch:
                time.sleep(.4)
            data=speech.read_text(bank,url,fetcher(url),entry,fetcher,today=today)
            if not data:
                if bank==BOARD:
                    raise ValueError("Unverified Board speech")
                continue
            info,body=data
            desc=info.pop("description","")
            day=info["meeting"]
            when=start_at(day,desc)
            event=dict(day=day,bank=bank,speaker=info["speaker"],title=info["title"],source=url,start=when)
            if bank!=BOARD and upcoming(event,now):
                events.append(event)
            elif day<=today.isoformat() and speech.eligible(info,body):
                records.append((info,body))
        except Exception as e:
            if isinstance(e,HTTPError) and e.code in (404,410) and bank!=BOARD:
                print("Unavailable archive link",url)
            else:
                errors.append((url,type(e).__name__))
    return events,records,errors


def _read_agenda(fetcher, now):
    try:
        return list(board_events(fetcher(BOARD_CALENDAR), now))
    except (OSError, ValueError, subprocess.SubprocessError):
        # Retry an incomplete calendar from the same Board endpoint. Parse
        # the entire response again before adopting any appointments.
        return list(board_events(fetcher(BOARD_CALENDAR + "?refresh=" + str(time.time_ns())), now))


def _collect_bank(bank, known, now, fetcher):
    try:
        result = collect(bank, known, now, fetcher)
    except (OSError, subprocess.SubprocessError):
        return collect(bank, known, now, fetcher)
    if any(reason in {"OSError", "TimeoutError", "CalledProcessError", "TimeoutExpired", "URLError"}
           for _, reason in result[2]):
        return collect(bank, known, now, fetcher)
    return result


def refresh(now,fetcher=speech.fetch):
    old=ai.read(speech.OUT)
    inputs=ai.read(speech.AI)
    known={r["source"] for r in old}
    existing=ai.read(speech.AGENDA)
    agenda=[]; additions=[]; errors=[]
    try:
        agenda=_read_agenda(fetcher,now)
    except Exception as e:
        errors.append((BOARD_CALENDAR,type(e).__name__))
        agenda.extend(e for e in existing if e["bank"]==BOARD and upcoming(e,now))
    with ThreadPoolExecutor(max_workers=6) as pool:
        jobs={bank:pool.submit(_collect_bank,bank,known,now,fetcher) for bank in speech.HOSTS}
        for bank,job in jobs.items():
            try:
                events,docs,issues=job.result()
                additions.extend(docs)
                agenda.extend(events)
                errors.extend(issues)
                failed={u for u,_ in issues}
                if issues and bank!=BOARD:
                    # A stale event must not outlive its scheduled start. Keep
                    # future entries if one of the two listing pages was down.
                    root="https://"+speech.HOSTS[bank]
                    missing_index=(root+ARCHIVES[bank][0] in failed or root+DIRECT.get(bank,"") in failed
                                   or root+"/sffed_events-sitemap1.xml" in failed)
                    seen={e["source"] for e in events}
                    agenda.extend(e for e in existing if e["bank"]==bank and e["source"] not in seen
                                  and (missing_index or e["source"] in failed) and upcoming(e,now))
            except Exception as e:
                errors.append((bank,type(e).__name__))
                if bank!=BOARD:
                    agenda.extend(e for e in existing if e["bank"]==bank and upcoming(e,now))
    agenda=sorted(agenda,key=lambda r:(r["day"],r["start"] or "~",r["speaker"]))
    if agenda!=existing:
        ai.save(agenda,speech.AGENDA)
    lex=speech.tone.load()
    if list(map(ai.identity,old))!=list(map(ai.identity,inputs)):
        raise ValueError("Mismatched speech histories")
    duplicates={(r["speaker"],r["meeting"],r["title"].lower(),bool(r.get("transcript"))) for r in old}
    changed=False
    evidence={(r["speaker"],r["meeting"],tuple(r["excerpts"])):r["source"] for r in inputs}
    prepared={(r["speaker"],r["meeting"]) for r in old if not r.get("transcript")}
    for info,body in sorted(additions,key=lambda z:(bool(z[0].get("transcript")),not bool(z[0].get("pdf")),z[0]["source"])):
        if info.get("transcript") and (info["speaker"],info["meeting"]) in prepared:
            continue
        key=info["speaker"],info["meeting"],info["title"].lower(),bool(info.get("transcript"))
        if info["bank"]!=BOARD and key in duplicates:
            continue
        try:
            result=speech.process(info,body,lex)
            if result:
                doc,excerpts=result
                fingerprint=info["speaker"],info["meeting"],tuple(excerpts)
                # A prepared text may arrive a day after the event transcript.
                # Only supersede it once the replacement has usable evidence.
                replaced={r["source"] for r in old if r.get("transcript") and not info.get("transcript")
                          and (r["speaker"],r["meeting"])==key[:2]}
                if fingerprint in evidence and evidence[fingerprint] not in replaced:
                    continue
                if replaced:
                    old=[r for r in old if r["source"] not in replaced]
                    inputs=[r for r in inputs if r["source"] not in replaced]
                    evidence={k:v for k,v in evidence.items() if v not in replaced}
                changed=True
                evidence[fingerprint]=info["source"]
                duplicates.add(key)
                old.append(doc)
                inputs.append({**ai.identity(doc),"excerpts":excerpts})
                if not info.get("transcript"):
                    prepared.add(key[:2])
        except Exception as e:
            errors.append((info["source"],type(e).__name__))
    if changed:
        old.sort(key=speech.sort_key)
        inputs.sort(key=speech.sort_key)
        scores=speech.calculate(old,inputs,speech.model_for_speeches())
        ai.save(old,speech.OUT)
        ai.save(scores,speech.AI)
    print(len(old),"speeches,",len(agenda),"future appearances")
    for source,problem in errors:
        print("::warning::",source,problem)
    if errors:
        raise RuntimeError("Incomplete speech refresh. Retrying on the next scheduled check.")


if __name__=="__main__":
    refresh(datetime.now(timezone.utc))
