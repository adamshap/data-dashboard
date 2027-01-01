"""Score the Fed Chair's own words in post-FOMC press conference transcripts."""
from collections import Counter
from datetime import date, datetime, timedelta, timezone
from io import BytesIO
import json
import re
from urllib.error import HTTPError

import update_fomc_tone as tone

OUT = tone.ROOT.parent / "assets/fomc-press.json"
PAGE = re.compile(r"/monetarypolicy/fomcpress?conf(\d{8})\.htm", re.I)
PDF = re.compile(r"/mediacenter/files/fomcpresconf(\d{8})\.pdf", re.I)
# All-caps speaker labels at paragraph starts. Do not split on e.g. U.S., GDP or SEP.
SPEAKER = re.compile(r"^((?:[A-ZÀ-ÖØ-Þ][A-ZÀ-ÖØ-Þc'’-]* +)+[A-ZÀ-ÖØ-Þ][A-ZÀ-ÖØ-Þc'’-]*|"
                     r"QUESTION|REPORTER|MODERATOR|OPERATOR)[.:](?:\s+|$)")
CHAIR = re.compile(r"CHAIR(?:MAN|WOMAN)? ([A-Z'-]+)")
# Printed labels and text extraction errors in the Board's historical PDFs.
CORRECTIONS = {"CHAIRMAN BERNAKE": "CHAIRMAN BERNANKE", "CHAIRIMAN POWELL": "CHAIRMAN POWELL",
               "CHAIMRAN POWELL": "CHAIRMAN POWELL"}


def conferences(raw):
    pages = {}
    for url in tone.parse(raw).xpath("//a/@href"):
        path = url.strip().removeprefix(tone.FED)
        match = PAGE.fullmatch(path)
        if match:
            day = datetime.strptime(match[1], "%Y%m%d").date()
            pages[day] = tone.FED + path
    if not pages:
        raise ValueError("No Chair press conferences on the Fed calendar")
    return pages


def transcript_url(day, page):
    stamp = day.strftime("%Y%m%d")
    links = {url.strip().removeprefix(tone.FED) for url in tone.parse(page).xpath("//a/@href")}
    paths = [p for p in links if PDF.fullmatch(p)]
    if paths and (len(paths) != 1 or PDF.fullmatch(paths[0])[1] != stamp):
        raise ValueError("Unexpected conference transcript link for " + stamp)
    # Some Board pages only link the PDF through a video player.
    return tone.FED + (paths[0] if paths else f"/mediacenter/files/FOMCpresconf{stamp}.pdf")


def chair_turns(pages, day):
    """Remove page furniture and keep turns by one Chair only. Fail closed on format drift."""
    stamp = f"{day:%B} {day.day}, {day.year}"
    lines = []
    for i, page in enumerate(pages, 1):
        text = "\n".join(tone.norm(line) for line in page.splitlines() if line.strip())
        header = re.match(re.escape(stamp) + r"\s+Chair[^\n]{1,80}?\s+(FINAL|PRELIMINARY)\b", text, re.I)
        if not header or "conference" not in header[0].lower().replace(" ", ""):
            raise ValueError(f"Unexpected press conference header on page {i} of {day}")
        if i == 1:
            status = header[1].upper()
        if header[1].upper() != status:
            raise ValueError("Inconsistent transcript status")
        text, removed = re.subn(rf"(?m)^(?:Page )?{i} of {len(pages)}$", "", text[header.end():])
        if removed != 1:
            raise ValueError(f"Missing or incorrect page number on page {i} of {day}")
        lines.extend(text.replace("CHAI\nRMAN WARSH.", "CHAIRMAN WARSH.").splitlines())
    speaker = chair = None
    turns = []
    other_turns = 0
    for line in lines:
        if not line:
            continue
        if day.isoformat() == "2021-11-03" and line.startswith("CHAIR POWELL "):
            line = line.replace("CHAIR POWELL ", "CHAIR POWELL. ", 1)
        label = SPEAKER.match(line)
        if label:
            name = CORRECTIONS.get(label[1], label[1])
            chair_label = CHAIR.fullmatch(name)
            if chair_label:
                if chair and chair != chair_label[1]:
                    raise ValueError("Multiple Chairs in one press conference")
                chair = chair_label[1]
                turns.append([])
            else:
                other_turns += 1
            speaker = bool(chair_label)
            line = line[label.end():]
        elif re.match(r"^(?:CHAIR|[A-Z]{2,} [A-Z]{2,})", line):
            raise ValueError(f"Unrecognized speaker in {day}: {line[:40]}")
        if speaker and line:
            turns[-1].append(line)
    bodies = [" ".join(parts) for parts in turns]
    if (len(bodies) < 5 or other_turns < 4 or len(bodies[0].split()) < 100
            or not 900 <= sum(len(b.split()) for b in bodies) <= 18000):
        raise ValueError("Incomplete Chair remarks on " + day.isoformat())
    return chair.title(), bodies, status


def extract(raw):
    from pypdf import PdfReader
    if not raw.startswith(b"%PDF-"):
        raise ValueError("Expected a Federal Reserve transcript PDF")
    return [page.extract_text() for page in PdfReader(BytesIO(raw)).pages]


def observation(day, source, pages, dictionary):
    chair, turns, status = chair_turns(pages, day)
    counts = Counter()
    for body in turns:
        _, _, _, matches = tone.score(body, dictionary)
        counts.update((m["side"], m["term"], m["modifier"]) for m in matches)
    pairs = [[term, modifier, n if side == "hawk" else -n]
             for (side, term, modifier), n in counts.most_common()]
    h = sum(max(n, 0) for _, _, n in pairs)
    d = sum(max(-n, 0) for _, _, n in pairs)
    if not h+d:
        raise ValueError("No dictionary matches on " + day.isoformat())
    return dict(meeting=day.isoformat(), chair=chair, source=source, h=h, d=d, pairs=pairs,
                **({"preliminary": True} if status == "PRELIMINARY" else {}))


def validate(rows):
    if not rows:
        raise ValueError("Missing press conference history")
    last = ""
    for row in rows:
        stamp = row["meeting"]
        path = row["source"]
        ref = PDF.fullmatch(path.removeprefix(tone.FED))
        if (not last < stamp or not row["chair"] or not path.startswith(tone.FED + "/") or not ref
                or ref[1] != date.fromisoformat(stamp).strftime("%Y%m%d")):
            raise ValueError("Invalid conference date, Chair or link for " + stamp)
        counts = [n for term, modifier, n in row["pairs"]]
        if (not counts or not all(type(n) is int and n for n in counts)
                or sum(max(0, n) for n in counts) != row["h"]
                or sum(max(0, -n) for n in counts) != row["d"]):
            raise ValueError("Invalid conference match counts on " + stamp)
        last = stamp


def refresh(rows, fetcher=tone.fetch, today=None, reader=extract, rebuild=False, errors=None):
    today = today or datetime.now(timezone.utc).date()
    if not rebuild:
        validate(rows)
    pages = conferences(fetcher(tone.CALENDAR))
    if rebuild:
        for year in range(2011, min(pages).year):
            pages.update(conferences(fetcher(tone.FED + f"/monetarypolicy/fomchistorical{year}.htm")))
    by_day = {date.fromisoformat(r["meeting"]): r for r in rows}
    if by_day and max(by_day) not in pages:
        raise ValueError("Calendar does not confirm latest conference")
    dictionary = tone.load()
    for day, page in sorted(pages.items()):
        if day > today or (day in by_day and not by_day[day].get("preliminary")):
            continue
        try:
            url = transcript_url(day, fetcher(page))
            raw = fetcher(url)
            by_day[day] = observation(day, url, reader(raw), dictionary)
        except Exception as error:
            if isinstance(error, HTTPError) and error.code == 404 and not rebuild and today - day <= timedelta(days=2):
                error.close()
                print("Awaiting transcript for", day)
                continue
            if rebuild or errors is None:
                raise
            errors.append(f"{day}: {error}")
    result = [by_day[d] for d in sorted(by_day)]
    validate(result)
    return result


def save(rows, path=OUT):
    validate(rows)
    tmp = path.with_suffix(".json.tmp")
    lines = (json.dumps(row, separators=(",", ":")) for row in rows)
    tmp.write_bytes(("[\n" + ",\n".join(lines) + "\n]\n").encode())
    tmp.replace(path)


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--rebuild", action="store_true", help="Re-read all historical Board PDFs")
    args = parser.parse_args()
    previous = json.loads(OUT.read_bytes()) if OUT.exists() else []
    errors = []
    current = refresh([] if args.rebuild else previous, rebuild=args.rebuild, errors=errors)
    if current != previous:
        save(current, tone.candidate(OUT))
    print("Verified", len(current), "Chair press conferences through", current[-1]["meeting"])
    if errors:
        raise RuntimeError("Conference retries required: " + ", ".join(errors))
