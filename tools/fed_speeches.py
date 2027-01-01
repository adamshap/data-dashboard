"""Read published Federal Reserve speeches. Only full texts can become observations."""
from collections import Counter
from datetime import date, datetime
from io import BytesIO
from pathlib import Path
from urllib.parse import urlsplit, urljoin
from urllib.request import Request, urlopen
import json
import subprocess
from urllib.error import HTTPError
import re

import update_fomc_tone as tone
import fomc_features as features

ROOT = Path(__file__).resolve().parents[1] / "assets"
OUT = ROOT / "fomc-speeches.json"
AI = ROOT / "fomc-ai-speeches.json"
AGENDA = ROOT / "fomc-agenda.json"
BOARD = "Board of Governors"
HOSTS = {
    BOARD: "www.federalreserve.gov", "Boston": "www.bostonfed.org", "New York": "www.newyorkfed.org",
    "Philadelphia": "www.philadelphiafed.org", "Cleveland": "www.clevelandfed.org",
    "Richmond": "www.richmondfed.org", "Atlanta": "www.atlantafed.org", "Chicago": "www.chicagofed.org",
    "St. Louis": "www.stlouisfed.org", "Minneapolis": "www.minneapolisfed.org",
    "Kansas City": "www.kansascityfed.org", "Dallas": "www.dallasfed.org", "San Francisco": "www.frbsf.org"
}
# Confirm an archival byline or speaker-specific path. No assignment based on a date alone.
PRESIDENTS = {
    "Boston": ("Susan Collins", "Eric Rosengren", "Cathy Minehan"),
    "New York": ("John Williams", "William Dudley", "Timothy Geithner", "William McDonough"),
    "Philadelphia": ("Anna Paulson", "Patrick Harker", "Charles Plosser", "Anthony Santomero"),
    "Cleveland": ("Beth Hammack", "Loretta Mester", "Sandra Pianalto"),
    "Richmond": ("Tom Barkin", "Jeffrey Lacker", "Alfred Broaddus"),
    "Atlanta": ("Cheryl Venable", "Raphael Bostic", "Dennis Lockhart", "Jack Guynn"),
    "Chicago": ("Austan Goolsbee", "Charles Evans", "Michael Moskow"),
    "St. Louis": ("Alberto Musalem", "James Bullard", "William Poole"),
    "Minneapolis": ("Neel Kashkari", "Narayana Kocherlakota", "Gary Stern"),
    "Kansas City": ("Jeff Schmid", "Esther George", "Thomas Hoenig"),
    "Dallas": ("Lorie Logan", "Robert Kaplan", "Richard Fisher", "Robert McTeer"),
    "San Francisco": ("Mary Daly", "John Williams", "Janet Yellen", "Robert Parry"),
}
MONTH = r"(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?"
def norm(s):
    return " ".join(s.split())


def parse_date(s):
    s = s.replace("’", "'").replace("Sept.", "Sep.")
    stamp = re.search(r"\b((?:19|20)\d\d)[-/](\d\d)[-/](\d\d)", s)
    if stamp:
        return date(*map(int, stamp.groups()))
    m = re.search(r"\b("+MONTH+r")\s+(\d{1,2})(?:st|th|rd|nd)?[,]?\s+((?:19|20)\d\d)\b",s,re.I)
    if m:
        month, day, year = m.groups()
    else:
        m = re.search(r"\b(\d{1,2})\s+("+MONTH+r")\s+'?(\d{2,4})\b",s,re.I)
        if not m:
            return None
        day, month, year = m.groups()
    return date(int(year) if len(year)==4 else 2000+int(year), datetime.strptime(month[:3],"%b").month,int(day))


def verified(url, bank):
    if url in GUESTS:
        return GUESTS[url][0]==bank
    p = urlsplit(url)
    return p.scheme=="https" and (p.netloc==HOSTS[bank] or (bank=="Minneapolis" and p.netloc=="minneapolisfed.org")) and p.path.startswith("/") and not p.fragment


def fetch(url, redirects=0, use_curl=False):
    if not any(verified(url,k) for k in HOSTS):
        raise ValueError("Unexpected speech URL")
    # These archives sometimes stall on urllib's TLS connection. Use the
    # runner's HTTPS client and validate each redirect before requesting it.
    if use_curl or urlsplit(url).netloc in (HOSTS["St. Louis"], HOSTS["Kansas City"], HOSTS["Chicago"]):
        result = subprocess.run(
            ["curl", "-q", "--silent", "--show-error", "--compressed", "--max-time", "20",
             "--max-filesize", "12000000", "--proto", "=https", "--write-out", "\n%{response_code} %{redirect_url}",
             "--url", url], capture_output=True, check=True, timeout=25)
        data, meta = result.stdout.rsplit(b"\n", 1)
        code, target = meta.split(b" ", 1)
        status = int(code)
        if status in (301, 302, 303, 307, 308) and redirects < 3:
            link = target.decode("utf-8")
            if urlsplit(link).netloc != urlsplit(url).netloc:
                raise ValueError("Unexpected speech redirect")
            return fetch(link, redirects + 1, True)
        if status != 200:
            raise HTTPError(url, status, "Speech archive unavailable", {}, None)
        return data
    req = Request(url, headers={"User-Agent":"EconHeatmap.org Federal Reserve speech research"})
    try:
        return download(req, url)
    except (ConnectionError, TimeoutError):
        return fetch(url, use_curl=True)


def download(req, url):
    with urlopen(req, timeout=18) as r:
        if urlsplit(r.geturl()).netloc.removeprefix("www.")!=urlsplit(url).netloc.removeprefix("www.") or not r.geturl().startswith("https://"):
            raise ValueError("Unexpected archive redirect")
        return r.read(12000000)


def byline(s):
    return re.sub(r"^(?:Governor|(?:Vice )?Chair(?:man)?(?: Pro Tempore)?(?: for Supervision(?: and Chair of the Financial Stability Board)?)?) ", "",norm(s))


def board_list(raw):
    result={}
    for t in json.loads(raw):
        url=urljoin(tone.FED,t.get("l",""))
        if not (re.fullmatch(r"/newsevents/speech/\w+\.htm",t.get("l","")) and verified(url,BOARD)):
            continue
        if t["s"].startswith(("Chair","Vice Chair","Governor")):
            day=datetime.strptime(t["d"].split()[0],"%m/%d/%Y").date()
            result[url]=(day,byline(t["s"]),norm(t["t"]))
    return result


def text(d, expr):
    return norm(" ".join(d.xpath(expr)))


def paragraphs(d,expr):
    parts=[]
    for node in d.xpath(expr):
        s=norm(" ".join(node.itertext()))
        if re.match(r"^(?:Footnotes?|References|Endnotes?|Notes|Sources|Bibliography|About the [Aa]uthor)$",s,re.I):
            break
        if re.search(r"Return to text|Back to top|Return to top|^Last Update:|^Share this",s,re.I):
            continue
        if s and len(s)>14:
            parts.append(s)
    return " ".join(parts)


def full_pdf(data):
    from pypdf import PdfReader
    if not data.startswith(b"%PDF"):
        return ""
    lines=[]
    for page in PdfReader(BytesIO(data)).pages[:70]:
        t=page.extract_text() or ""
        lines.extend(line for line in t.splitlines() if not re.fullmatch(r"\s*(?:Page )?[- ]*\d+[- ]*(?:of \d+)?\s*",line,re.I))
    return norm(re.sub(r"(?<=\w)-\s*\n(?=[a-z])","","\n".join(lines)))


def speaker(bank, attribution):
    return next((name for name in PRESIDENTS[bank] if re.search(r"\b"+name.split()[-1]+r"\b",attribution,re.I)),None)


def pdf_links(d, url, bank):
    for a in d.xpath("//*[@href]"):
        ref=a.get("href").strip(" \r\n\t'")
        if ".pdf" not in ref.lower():
            continue
        full=urljoin(url,ref).split("#")[0]
        if not verified(full,bank):
            continue
        if bank=="Boston" and ("speech" in ref.lower() or "full-text" in a.text_content().lower()) and not re.search(r"figure|slide|chart|presentation|exhibit",ref+a.text_content(),re.I):
            yield full
        if bank=="Philadelphia" and re.search(r"/speeches/",ref,re.I):
            yield full
        if bank=="Kansas City" and re.search(r"george|schmid|hoenig",ref,re.I):
            yield full
        if bank=="St. Louis" and "/musalem/" in ref and not re.search("transcript|slides",ref,re.I):
            yield full
        if bank=="San Francisco" and "/wp-content/" in ref:
            yield full
        if bank=="Cleveland" and "/collections/speeches/" in ref:
            yield full
        if bank=="Chicago" and re.search(r"speeches/|goolsbee|evans",ref,re.I):
            yield full
        if bank=="Atlanta" and re.search("bostic|venable",ref,re.I):
            yield full


def cover_title(title):
    title=re.sub(r"^The views expressed .*?representatives\.\s*|^1\s+","",title,flags=re.I)
    return re.sub(r"^MATERIALS REFERENCED IN THE SPEECH:\s*","",title).split("•")[0].strip()


# Only single-speaker turns count. A new speaker, including an unknown
# moderator or audience member, always ends the previous turn.
def transcript_turns(nodes, name, style="strong"):
    last=name.split()[-1]
    active=identified=False
    out=[]
    for p in nodes:
        line=norm(p.text_content())
        if not line:
            continue
        if line in ("(END)", "References", "Footnotes", "Notes"):
            break
        if style=="caps":
            tag=re.match(r"^([A-Z][A-Z0-9 .'&-]{0,52}):",line)
        elif style=="standalone":
            tag=re.fullmatch(r"([^:]{1,64}):",line)
        else:
            tag=re.match(r"^([^:]{1,55}):",line) if p.xpath("./strong|./b") else None
        if tag:
            who=re.sub(r"\b[A-Z]\.?\s+", "", tag[1]).strip()
            if who==name or (style=="caps" and who==last.upper()):
                active=identified=True
            else:
                active=identified and (who==last or (name=="Mary Daly" and who=="Mary"))
            line=line[tag.end():].strip()
        elif (p.xpath("./strong|./b") and ":" in line[:60]) or re.match(
                r"^[A-Z][^:?!]{0,63}:",line):
            # A plain or inline label may end a turn even if this transcript
            # normally uses bold names or a separate paragraph. Fail closed.
            active=False
        if active and line:
            out.append(line)
    return tone.norm(" ".join(out))


def event_text(bank,url,d,title,today):
    if bank=="San Francisco":
        stamp=text(d,'//main//p[normalize-space()="Date"]/following-sibling::p[1]//text()')
        if re.search(r"\s[–-]\s",stamp):
            return None
        desc=text(d,'//meta[@name="description"]/@content')
        # A visiting speaker's page can include Daly's questions as host.
        if not re.search(r"\bDaly(?:s)?\b",title+" "+url,re.I) and not re.search(r"\b(?:Mary (?:C\. )?Daly|President Daly)\b",desc):
            return None
        name="Mary Daly"
        clock=text(d,'//main//p[normalize-space()="Time"]/following-sibling::p[1]//text()')
        nodes=d.xpath('//main//*[contains(@class,"accordion_title") and normalize-space()="Transcript"]'
                      '/ancestor::*[contains(@class,"accordion_item_container")][1]//*[contains(@class,"accordion_body")]//p')
        body=transcript_turns(nodes,name,"standalone")
    elif bank=="Atlanta":
        nodes=d.xpath('//*[contains(@class,"article-frame")]//p')
        stamp=title
        clock=""
        name=next((n for n in PRESIDENTS[bank] if any(norm(x.text_content()).startswith(n+":")
                   for x in d.xpath('//p/strong'))),None)
        if not name:
            return None
        if name=="Raphael Bostic" and url.endswith(("/daly-hammack-keynote","/jefferson-keynote","/keynote-ferguson","/keynote-goodhart-pradhan")):
            return None  # Moderator, not the speaker.
        body=transcript_turns(nodes,name)
        title=re.split(r" [–-] "+MONTH+r" \d{1,2},",title)[0]
        title=re.sub(r"^(\d{4}|\d+th Annual) ","",title).replace(" Transcript","")
        if name=="Cheryl Venable":
            if url.endswith("/paulson-evening-keynote"):
                title="Financial Markets Conference closing remarks"
            elif url.endswith("/policy-session-one"):
                title="Financial Markets Conference opening remarks"
    else:
        return None
    day=parse_date(stamp)
    if not day or "/"+str(day.year)+"/" not in url or not title:
        return None
    info=dict(meeting=day.isoformat(),speaker=name,bank=bank,title=title,source=url,transcript=True)
    if clock and day>=today:
        info["description"]=clock
    return info,body


# Reviewed conference hosts outside the speaker's own bank. Text fragments
# distinguish two people speaking on one panel without changing the source.
JOINT="https://www.atlantafed.org/news-and-events/events/2025/05/18/financial-markets-conference/transcripts/daly-hammack-keynote"
CFR="https://www.cfr.org/event/c-peter-mccolough-series-on-international-economics-with-neel-kashkari"
GUESTS={
    JOINT+"#:~:text=Beth%20M.%20Hammack":("Cleveland","Beth Hammack","2025-05-20","Financial Markets Conference evening keynote"),
    CFR:("Minneapolis","Neel Kashkari","2026-09-30","Council on Foreign Relations Q&A"),
}


def guest_text(url,raw):
    bank,name,day,title=GUESTS[url]
    d=tone.parse(raw)
    if url==CFR:
        stamp=text(d,'//time/@datetime')
        body=transcript_turns(d.xpath('//p[contains(@class,"rich-text")]'),name,"caps")
    else:
        stamp=text(d,'//h1//text()')
        body=transcript_turns(d.xpath('//*[contains(@class,"article-frame")]//p'),name)
    if parse_date(stamp)!=date.fromisoformat(day):
        raise ValueError("Conference date does not match the speaker")
    return dict(meeting=day,speaker=name,bank=bank,title=title,source=url,transcript=True),body


def read_text(bank,url,raw,entry=None,fetcher=fetch,*,today=None):
    today=today or date.today()
    if not verified(url,bank):
        raise ValueError("Wrong bank for speech")
    if raw.startswith(b"%PDF"):
        if bank!="Kansas City":
            return None
        from pypdf import PdfReader
        first=norm(PdfReader(BytesIO(raw)).pages[0].extract_text() or "")
        m=re.search(r"(?:remarks|speech|address|comments|presentation|delivered)?\s*(?:prepared for delivery )?(?:by )?(?:Jeff(?:rey)? (?:R\. )?Schmid|Esther (?:L\. )?George|Thomas (?:M\. )?Hoenig)\b",first,re.I)
        if not m or m.start()>360 or not parse_date(first[:680]):
            return None
        title=first[:m.start()].strip(" ,:-*\u2013")
        title=cover_title(title)
        if not title:
            return None
        return dict(meeting=parse_date(first[:680]).isoformat(), speaker=speaker(bank,m[0]),bank=bank,
                    title=title,source=url),tone.norm(full_pdf(raw))
    d=tone.parse(raw)
    for n in d.xpath("//nav|//footer|//header|//form|//aside|//iframe"):
        n.drop_tree()
    def meta(name):
        return text(d,"//meta[@name='"+name+"' or @property='"+name+"']/@content")
    def cls(name):
        return "//*[contains(concat(' ',normalize-space(@class),' '),' "+name+" ')]"
    title=text(d,"(//h1)[1]//text()") or meta("og:title")
    if (bank=="San Francisco" and "/news-and-media/events/" in url) or (bank=="Atlanta" and "transcripts/" in url):
        return event_text(bank,url,d,title,today)
    head=text(d,"//body//text()")[:1450]
    auth=head[:460]
    stamp=""
    nodes=""
    if bank==BOARD:
        day,name,title=entry
        shown=text(d,'//*[@id="article"]//p[@class="speaker"]//text()')
        label=text(d,'//*[@id="article"]//p[@class="article__time"]//text()')
        if shown and name.split(",")[0].split()[-1].lower() not in shown.lower():
            return None
        if label and parse_date(label)!=day:
            return None
        nodes='//*[@id="article"]/div[contains(@class,"col-sm-8") and not(contains(@class,"heading"))]'
    elif bank=="New York":
        title=title or text(d,cls("ts-article-title")+"//text()")
        stamp=auth=text(d,cls("ts-contact-info")+"//text()")
        if re.search(r"vice president",auth,re.I):
            return None
        nodes=cls("ts-article-text")
    elif bank=="Richmond":
        stamp=meta("citation_publication_date")
        auth=meta("rfo_speaker") or meta("citation_author")
        nodes=cls("tmplt__content")
    elif bank=="Boston":
        stamp=meta("publication_date")
    elif bank=="Cleveland":
        stamp=meta("citation_date") or meta("releaseDate")
        auth=meta("author")
        nodes=cls("rich-text")
    elif bank=="Minneapolis":
        stamp=meta("sortDate")
        nodes=cls("i9-c-rich-text-area")
    elif bank=="Dallas":
        auth=url.replace("/"," ")+" "+text(d,cls("dal-author")+"//text()")
        stamp=text(d,cls("dal-inline-list")+"//text()") or head
        nodes=cls("dal-main-content")
    elif bank=="San Francisco":
        auth=meta("parsely-author") or url.replace("-"," ").replace("/"," ")+" "+head[:470]
        if "/system-speeches/" in url:
            return None
        stamp=meta("article:published_time")
        nodes=cls("sffed-main-content")
    elif bank=="Philadelphia":
        if meta("og:type").lower()!="speech":
            return None
        auth=text(d,cls("author-name")+"//text()")
        stamp=head
        nodes=cls("article-body")
    elif bank=="Atlanta":
        stamp=text(d,cls("article-date")+"//text()")
        auth=meta("afo_author") or auth
        nodes=cls("article-frame")
    elif bank=="Kansas City":
        stamp=auth=text(d,cls("article-meta")+"//text()")
        nodes=cls("rich-text")
    elif bank=="Chicago":
        nodes=cls("cfedContent__text")
        intro=text(d,cls("cfedDetail__introduction")+"//text()")
        stamp=intro+" "+text(d,nodes+"//text()")[:700]
        auth=intro+" "+head[:550]+" "+text(d,"//a[contains(@href,'/people/') or contains(@href,'evans-')]//text()")
        if not parse_date(stamp):
            num=re.search(r"/(\d{4})/(\d{2})-(\d{2})-",url)
            if num:stamp="-".join(num.groups())
        y=re.search(r"/speeches/(\d{4})/",url)
        if y and not parse_date(stamp):
            stamp=re.sub(r"("+MONTH+r") (\d{1,2})(?!\d)",r"\1 \2, "+y[1],stamp,flags=re.I)
    elif bank=="St. Louis":
        stamp=head.partition("Link Copied")[-1]
        nodes=cls("field-content")
    if bank!=BOARD:
        day=parse_date(stamp)
        name=speaker(bank,auth)
    if not name or not day or not title or day.year<1980:
        return None
    path_year=re.search(r"/((?:19|20)\d{2})/",url)
    if path_year and int(path_year[1])!=day.year:
        return None
    if re.search(r"testimony|interview|joint statement",title,re.I):
        return None
    info=dict(meeting=day.isoformat(),speaker=name,bank=bank,title=title,source=url)
    if day>=today:
        info["description"]=stamp if bank=="Chicago" else head[:650]
    body=paragraphs(d,nodes+"//p") if nodes else ""
    if bank=="St. Louis" and "View as PDF" not in head:
        turns=transcript_turns(d.xpath('//*[contains(@class,"accordion-section")]//p'),name)
        if turns:
            info["transcript"]=True
            return info,turns
    if bank=="St. Louis" and ("View as PDF" in head or len(body.split())<380):
        body=""
    if len(body.split())<200:
        pdf=next(pdf_links(d,url,bank),None)
        if pdf and day<=today:
            raw_pdf=full_pdf(fetcher(pdf))
            if len(raw_pdf.split())>=150 and (name.split()[-1].lower() in raw_pdf[:2000].lower() or bank=="Boston" and "text" in pdf.lower()):
                body=raw_pdf
                info["pdf"]=pdf
    return info,tone.norm(body)


def process(info,body,lexicon):
    if len(body.split())<150 or len(body)>350000:
        return None
    # Some early web archives serve Windows punctuation as C1 controls.
    body=body.translate({0x92:"’",0x93:"“",0x94:"”",0x97:"—"})
    excerpts=features.speech_excerpts(body)
    if not excerpts:
        return None
    _,h,d,all_hits=tone.score(body,lexicon)
    counts=Counter((m["side"],m["term"],m["modifier"]) for m in all_hits)
    pairs=[[t,m,n if side=="hawk" else -n] for (side,t,m),n in counts.most_common()]
    return {**info,"h":h,"d":d,"pairs":pairs},excerpts

def eligible(info,body):
    # These archives also list speeches given before taking office.
    if info["meeting"]<{"Cheryl Venable":"2026-03-01","William Dudley":"2009-01-27","Neel Kashkari":"2016-01-01"}.get(info["speaker"],""):
        return False
    if info["speaker"]=="Mary Daly" and info["meeting"]<"2018-10-01":
        return False
    if info["speaker"]=="Raphael Bostic" and info["meeting"]>"2026-02-28":
        return False
    if re.search(r"^speech archive|^statement (?:from|by)|^testimony|interview",info["title"],re.I):
        return False
    if info["bank"]=="Dallas" and info["source"].endswith("sp"):
        return False
    if re.search("/(?:test-|copy-of-|index$)",info["source"]):
        return False
    if info["bank"]=="St. Louis" and not info.get("pdf") and not info.get("transcript") and (
            len(body.split())<700 or re.search(r"Q&A|fireside chat",info["title"],re.I)):
        return False
    return len(body.split())>=150 and len(re.findall(r"\b(?:the|is|to|our|and|this|in|that)\b",body,re.I))>=12


def sort_key(info):
    return info["meeting"],info["speaker"],info["source"]


def validate(rows):
    if not rows or rows!=sorted(rows,key=sort_key) or len(set(r["source"]for r in rows))!=len(rows):
        raise ValueError("Missing, duplicate or unsorted speeches")
    for r in rows:
        date.fromisoformat(r["meeting"])
        if r["source"] in GUESTS and (r["bank"],r["speaker"],r["meeting"],r["title"])!=GUESTS[r["source"]]:
            raise ValueError("Mismatched conference guest")
        if (not r["speaker"] or not r["title"] or not verified(r["source"],r["bank"])
                or "pdf" in r and not verified(r["pdf"],r["bank"])
                or r["bank"]!=BOARD and r["speaker"] not in PRESIDENTS[r["bank"]]
                or r["h"]!=sum(max(n,0) for _,_,n in r["pairs"])
                or r["d"]!=sum(max(-n,0) for _,_,n in r["pairs"])):
            raise ValueError("Invalid speech metadata or dictionary counts")


def calculate(rows,examples,model):
    import fomc_ai as ai
    validate(rows)
    if list(map(ai.identity,rows))!=list(map(ai.identity,examples)):
        raise ValueError("Speech documents do not match the scoring inputs")
    return ai.score("speech",examples,model)


def model_for_speeches():
    import fomc_ai as ai
    from functools import lru_cache
    sample=ai.training(ai.read(ai.FILES["minutes"]),ai.read(ai.READERS))
    return lru_cache(maxsize=None)(lambda year:ai.train(sample,year))


def replay(model):
    import fomc_ai as ai
    documents,inputs=ai.read(OUT),ai.read(AI)
    if calculate(documents,inputs,model)!=inputs:
        raise ValueError("Speech scores do not reproduce")
    print("speeches",len(documents),"verified through",documents[-1]["meeting"])
