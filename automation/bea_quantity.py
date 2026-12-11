"""Build Chart Genie's BEA national accounts chain-type quantity index catalog."""
import argparse
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import datetime
import gzip
from hashlib import sha256
from io import BytesIO
import json
import math
from pathlib import Path
import re
from urllib.request import Request

from fred_download import read as read_source

ROOT = Path(__file__).resolve().parents[1]
BASE = "https://apps.bea.gov/national/Release/XLS/"
ACCOUNTS = "https://www.bea.gov/itable/national-gdp-and-personal-income"
FIXED_ASSETS = "https://www.bea.gov/itable/fixed-assets"
INDUSTRY = "https://www.bea.gov/itable/gdp-by-industry"
INDUSTRY_BOOKS = [
    (folder, name)
    for folder, names in (
        ("GDPxInd", ("ValueAdded", "GrossOutput", "IntermediateInputs", "KLEMS")),
        ("UGdpxInd", ("ValueAdded", "GrossOutput", "IntermediateInputs")),
    )
    for name in names
]
LEGACY_INDUSTRY_TABLES = {"1459": "TVA103-Q", "1987": "TGO103-Q", "1890": "TII103-Q"}
BOOKS = {
    **{f"nipa{i}": BASE + f"Survey/Section{i}All_xls.xlsx" for i in range(1, 9)},
    **{f"underlying{i}": BASE + f"Underlying/Section{i}All_xls.xlsx" for i in (2, 3, 4, 5, 7)},
    **{f"fixed{i}": f"https://apps.bea.gov/national/FixedAssets/Release/XLS/Section{i}All_xls.xlsx"
       for i in range(1,9)},
}
FREQUENCY = {"A": "Annual", "Q": "Quarterly", "M": "Monthly"}
TOPICS = {"1":"GDP and domestic activity","2":"Personal consumption expenditures",
          "3":"Government spending and investment","4":"Exports and imports",
          "5":"Private and public fixed investment","7":"Motor vehicle, farm and housing output",
          "8":"GDP and components, not seasonally adjusted"}
COMMON_NAMES = {
    "A191RA":"Real gross domestic product",
    "A011RA":"Real private residential fixed investment",
    "A007RA":"Real private fixed investment",
    "A008RA":"Real private nonresidential fixed investment",
    "DPCERA":"Real personal consumption expenditures",
    "B020RA":"Real exports of goods and services",
    "B021RA":"Real imports of goods and services",
}
COMMON_ALIASES = {
    "A191RA": ("GDP","real GDP","economic output"),
    "A011RA": ("residential investment","real residential investment","private residential fixed investment",
               "real residential fixed investment","housing investment","real housing investment"),
    "A007RA": ("private fixed investment","real fixed investment"),
    "A008RA": ("business investment","nonresidential investment","real nonresidential fixed investment"),
    "DPCERA": ("PCE","real PCE","real consumer spending","consumption"),
    "B020RA": ("real exports","export volume"),
    "B021RA": ("real imports","import volume"),
}


def period_date(period, frequency):
    text = str(period).strip()
    if frequency=="Annual" and re.fullmatch(r"\d{4}",text):
        return text+"-12"
    if frequency=="Quarterly" and re.fullmatch(r"\d{4}Q[1-4]",text):
        return f"{text[:4]}-{int(text[-1])*3:02d}"
    if frequency=="Monthly" and re.fullmatch(r"\d{4}M(?:0[1-9]|1[0-2])",text):
        return text[:4]+"-"+text[-2:]
    return None


def numeric(value):
    if not isinstance(value, (int,float)) or isinstance(value,bool) or not math.isfinite(value):
        return None
    return value


def display_component(label):
    label = re.sub(r"\\\d+\\", "", label).strip()
    return re.sub(r"\s*\(\d+(?:,\s*\d+)*\)$","",label)


def parse_nipa_book(raw, source):
    from openpyxl import load_workbook

    result = []
    fixed = "/FixedAssets/" in source
    with closing(load_workbook(BytesIO(raw),read_only=True,data_only=True)) as book:
        for sheet in book:
            if not re.fullmatch(r"(?:[TU]\d+[A-Z]?|FAAt\d+[A-Z]*)-[AQM]",sheet.title):
                continue
            rows = sheet.values
            headline = str(next(rows)[0] or "")
            if not re.search(r"\bquantity index(?:es|ices)\b",headline,re.I):
                continue
            basis = str(next(rows)[0] or "")
            base = re.search(r"(\d{4})\s*=\s*100",basis)
            if not base:
                raise ValueError("Unrecognized index base on "+sheet.title)
            released = None
            if not fixed:
                published = next((row[0] for row in rows if str(row[0]).startswith("Data published ")),None)
                if not published:
                    raise ValueError("Missing release date on "+sheet.title)
                released = datetime.strptime(published.removeprefix("Data published "),"%B %d, %Y").date().isoformat()
            header = next(row for row in rows if row[0]=="Line")
            frequency = FREQUENCY[sheet.title[-1]]
            periods = [(i,stamp) for i,value in enumerate(header[3:],3)
                       if (stamp:=period_date(value,frequency))]
            if not periods or len({stamp for _,stamp in periods})!=len(periods):
                raise ValueError("Missing or duplicate dates on "+sheet.title)
            if fixed:
                measure = re.split(r"\bquantity indexes for ",headline,flags=re.I)[-1]
                measure = re.split(r"\s+by\s+",measure,flags=re.I)[0]
                topic = "Fixed assets · " + measure
            else:
                topic = TOPICS[sheet.title[1]]
            nsa = "not seasonally adjusted" in headline.lower()
            adjustment = "NSA" if nsa else "SA" if frequency!="Annual" and "seasonally adjusted" in basis.lower() else ""
            subject_stack = []
            for row in rows:
                line,label,code = row[:3]
                if not str(line).strip().isdigit() or not isinstance(label,str):
                    continue
                indent = len(label)-len(label.lstrip())
                label = display_component(label)
                while subject_stack and subject_stack[-1][0]>=indent:
                    subject_stack.pop()
                parent = subject_stack[-1][1] if subject_stack else ""
                subject_stack.append((indent,label))
                if not re.fullmatch(r"[A-Z0-9]{6,15}",str(code or ""),re.I):
                    continue
                code = code.upper()
                values = {stamp:value for col,stamp in periods if (value:=numeric(row[col])) is not None}
                if not values:
                    continue
                title = COMMON_NAMES.get(code,label)
                if fixed:
                    title = measure+" · "+label
                elif not COMMON_NAMES.get(code) and parent and title.lower() in {
                    "goods","services","residential","nonresidential","structures","equipment","other","total",
                    "consumption expenditures","gross investment","durable goods","nondurable goods"
                }:
                    title = parent+" · "+title
                result.append(dict(code=code,title=title,label=label,frequency=frequency,adjustment=adjustment,
                                   base=base[1],values=values,table=sheet.title,table_title=headline,source=source,
                                   released=released,topic=topic,fixed=fixed))
    return result


def series(records):
    duplicates = defaultdict(list)
    for row in records:
        duplicates[row["code"],row["frequency"],row["adjustment"],row["base"]].append(row)
    for group in duplicates.values():
        # Keep the latest complete publication for a repeated concept.
        row = max(group,key=lambda x:(max(x["values"]),len(x["values"]),x["released"] or ""))
        frequency = row["frequency"]
        code, adjustment = row["code"], row["adjustment"]
        variants = tuple(dict.fromkeys([
            row["title"], *row.get("legacy_titles", ()), *COMMON_ALIASES.get(code, ())
        ]))
        freq = frequency.lower()
        description = " · "+freq+(" NSA" if adjustment=="NSA" else "")
        aliases = [f"{label} quantity index {freq}" for label in variants]
        aliases += [f"{freq} {label} quantity index" for label in variants]
        aliases += [f"{freq} quantity index for {label}" for label in variants]
        if adjustment=="NSA":
            aliases = [text+" NSA" for text in aliases]
        else:
            aliases += [f"{label} quantity index" for label in variants]
            aliases += [f"quantity index for {label}" for label in variants]
        all_tables = sorted(set(x["table"] for x in group))
        key = f"bea_qty_{code.lower()}_{freq[0]}"+("_nsa" if adjustment=="NSA" else "")
        title = row["title"]+" · BEA quantity index"+description
        basis = "Index ("+row["base"]+" = 100)"
        dataset,link = ("Fixed Assets Accounts",FIXED_ASSETS) if row["fixed"] else ("NIPA",ACCOUNTS)
        provider = "BEA · "+dataset+" quantity indexes"
        if row.get("industry"):
            provider,link = "BEA · GDP by industry",INDUSTRY
        yield dict(id=key,name=title,provider_name=title,code=code,
                   source=provider,source_url=link,
                   source_workbook=row["source"],source_tables=all_tables,
                   definition=row["table_title"]+" Series: "+row["label"]+". "+basis+". "
                   "Published observations are kept at their original frequency. Missing values are left blank.",
                   group=row["topic"],family="BEA quantity indexes",measure_type="real_activity",
                   quantity_index=True,chart_only=True,frequency=frequency,
                   seasonal_adjustment=adjustment,level_unit=basis,unit="index_level",
                   aliases=list(dict.fromkeys(aliases)),**({"source_release_date":row["released"]} if row["released"] else {}),
                   through=max(row["values"]),values=row["values"])


def date_index(earliest, latest):
    start_y,start_m = map(int,earliest.split("-"))
    end_y,end_m = map(int,latest.split("-"))
    return [f"{i//12:04d}-{i%12+1:02d}" for i in range(start_y*12+start_m-1,end_y*12+end_m)]


def materialize(compact):
    dates = compact["dates"]
    result = []
    for item in compact["series"]:
        values = dict(item["observations"])
        level = [values.get(index) for index in range(len(dates))]
        periods = (("year",12,1),)
        if item["frequency"]!="Annual":
            periods += (("three",3,4),("six",6,2))
        if item["frequency"]=="Monthly":
            periods += (("monthly",1,1),("annualized",1,12))
        rates = {}
        for horizon,lag,power in periods:
            rates[horizon] = [
                round(100*((value/previous)**power-1),6)
                if value is not None and previous is not None and min(value,previous)>0 else None
                for index,value in enumerate(level)
                for previous in [values.get(index-lag)]
            ]
        result.append({**{key:value for key,value in item.items() if key!="observations"},"levels":level,"rates":rates})
    return {**compact,"series":result}


def snapshot(records):
    items = sorted(series(records),key=lambda row: (row["group"],row["name"],row["id"]))
    ids = Counter(item["id"] for item in items)
    if not items or any(count>1 for count in ids.values()):
        raise ValueError("Missing or duplicate BEA quantity index IDs")
    dates = date_index(min(min(item["values"]) for item in items),max(item["through"] for item in items))
    offsets = {stamp:i for i,stamp in enumerate(dates)}
    groups = defaultdict(list)
    for item in items:
        groups[item["group"]].append(item["id"])
        item["observations"] = [[offsets[stamp],value] for stamp,value in sorted(item.pop("values").items())]
    return {"dates":dates,"series":items,"groups":[[title,keys,"BEA quantity indexes"] for title,keys in groups.items()],
            "latest_month":dates[-1]}


def fetch(url):
    return read_source(Request(url,headers={"User-Agent":"Chart Genie BEA quantity catalog"}),timeout=50)


def prior_industry_series(previous):
    existing = {}
    for row in previous.get("series", ()):
        if not row["code"].startswith(("VAQI", "GOQI", "IIQI")):
            continue
        use = row["source_tables"][0]
        sheet = LEGACY_INDUSTRY_TABLES.get(use, use)
        label = row["definition"].split(" Series: ", 1)[1].split(". Index", 1)[0]
        if use in ("1987", "1890") and label == "Gross domestic product":
            label = "All industries"
        title = row["name"].split(" · BEA quantity index", 1)[0]
        if row["code"] in ("GOQIAI", "IIQIAI"):
            title = title.split(" · ", 1)[0] + " · Gross domestic product"
        existing[sheet, label.casefold()] = (row["code"], title)
    return existing


def industry_indexes(local, book_key, existing):
    from openpyxl import load_workbook

    folder, name = book_key
    detailed = folder == "UGdpxInd"
    url = f"https://apps.bea.gov/industry/Release/XLS/{folder}/{name}.xlsx"
    filename = f"industry-{'underlying' if detailed else 'bea'}-{name}.xlsx"
    raw = (local / filename).read_bytes() if local else fetch(url)
    result = []
    with closing(load_workbook(BytesIO(raw), read_only=True, data_only=True)) as book:
        for sheet in book:
            rows = iter(sheet.values)
            headline = str(next(rows)[0]).removeprefix("U.")
            prefix = "Chain-Type Quantity Indexes for "
            if not headline.startswith(prefix):
                continue
            basis = str(next(rows)[0])
            base = re.search(r"(\d{4})\s*=\s*100", basis)
            if not base:
                raise ValueError("Unrecognized industry index base: " + sheet.title)
            release = next(row[0] for row in rows if str(row[0]).startswith("Data published "))
            released = datetime.strptime(release.removeprefix("Data published "), "%B %d, %Y").date().isoformat()
            header = next(row for row in rows if row[0] == "Line")
            frequency = FREQUENCY[sheet.title[-1]]
            adjustment = "SA" if frequency == "Quarterly" and "seasonally adjusted" in basis.lower() else ""
            dates = [period_date(value, frequency) for value in header[3:]]
            measure = headline.removeprefix(prefix).capitalize()
            if detailed and not measure.endswith("detail level"):
                measure += " (underlying detail)"
            data_rows = [
                row for row in rows if str(row[0]).isdigit() and isinstance(row[1], str)
            ]
            label_counts = Counter(display_component(row[1]).casefold() for row in data_rows)
            parents = []
            for row in data_rows:
                line, label = row[:2]
                indent = len(label) - len(label.lstrip())
                label = display_component(label)
                while parents and parents[-1][0] >= indent:
                    parents.pop()
                path = " · ".join(part for _, part in parents)
                parents.append((indent, label))
                values = {
                    date: value for date, cell in zip(dates, row[3:])
                    if date and (value := numeric(cell)) is not None
                }
                if not values:
                    continue
                code = f"{sheet.title.split('-')[0]}L{line}"
                component = f"{path} · {label}" if path and label_counts[label.casefold()] > 1 else label
                title = f"{measure} · {component}"
                code, legacy_title = existing.get((sheet.title, label.casefold()), (code, title))
                result.append(dict(
                    code=code, title=title, label=label, frequency=frequency,
                    adjustment=adjustment, base=base[1], values=values, table=sheet.title,
                    table_title=headline, source=url, released=released, fixed=False, industry=True,
                    topic=f"GDP by industry · {measure}", legacy_titles=(legacy_title,),
                ))
    if not result:
        raise ValueError("Missing industry quantity indexes: " + url)
    return result


def download(local, item):
    label,url = item
    if local:
        raw = (local/(label+".xlsx")).read_bytes()
    else:
        raw = fetch(url)
    return parse_nipa_book(raw,url)


def write(path, content):
    if not path.exists() or path.read_bytes()!=content:
        tmp = path.with_suffix(path.suffix+".tmp")
        tmp.write_bytes(content)
        tmp.replace(path)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--workbooks",type=Path,help="Use verified local copies of the official workbooks")
    args = parser.parse_args()
    path = ROOT/"bea-quantity-data.json.gz"
    old = json.loads(gzip.decompress(path.read_bytes())) if path.exists() else {}
    existing_industry = prior_industry_series(old)
    with ThreadPoolExecutor(max_workers=6) as pool:
        records = [row for workbook in pool.map(lambda item: download(args.workbooks,item), BOOKS.items())
                   for row in workbook]
        records.extend(row for workbook in pool.map(
            lambda item: industry_indexes(args.workbooks, item, existing_industry), INDUSTRY_BOOKS
        ) for row in workbook)
    data = snapshot(records)
    if old:
        if len(data["series"])<.95*len(old["series"]) or data["latest_month"]<old["latest_month"]:
            raise ValueError("BEA quantity index catalog lost coverage")
        retained_codes = {(row["code"], row["frequency"]) for row in data["series"]}
        for (sheet, label), (code, _) in existing_industry.items():
            if (code, FREQUENCY[sheet[-1]]) not in retained_codes:
                raise ValueError(f"Industry index lost coverage: {sheet}, {label}")
    raw = (json.dumps(data,ensure_ascii=False,allow_nan=False,separators=(",",":"))+"\n").encode()
    output = BytesIO()
    with gzip.GzipFile(fileobj=output,mode="wb",mtime=0) as stream:
        stream.write(raw)
    write(path,output.getvalue())
    manifest={"version":sha256(raw).hexdigest()[:16]}
    write(ROOT/"bea-quantity-manifest.json",(json.dumps(manifest,separators=(",",":"))+"\n").encode())
    print(f"BEA national quantity indexes: {len(data['series']):,} series in "
          f"{len({row['table'] for row in records})} table/frequency combinations")


if __name__=="__main__":
    main()
