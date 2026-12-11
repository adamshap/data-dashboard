"""Build Chart Genie's BEA national accounts chain-type quantity index catalog."""
import argparse
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from csv import DictReader
from datetime import datetime
import gzip
from hashlib import sha256
from html import unescape
from io import BytesIO, StringIO
import json
import math
from pathlib import Path
import re
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
BASE = "https://apps.bea.gov/national/Release/XLS/"
ACCOUNTS = "https://www.bea.gov/itable/national-gdp-and-personal-income"
FIXED_ASSETS = "https://www.bea.gov/itable/fixed-assets"
FRED = "https://fred.stlouisfed.org/"
INDUSTRY_TABLES = {
    "1459": "Value added by industry",
    "1987": "Gross output by industry",
    "1890": "Intermediate inputs by industry",
}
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
        variants = tuple(dict.fromkeys([row["title"],*COMMON_ALIASES.get(code,())]))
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
            provider,link = "BEA · GDP by industry via FRED",row["source"]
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
    with urlopen(Request(url,headers={"User-Agent":"Chart Genie BEA quantity catalog"}),timeout=50) as response:
        return response.read()


def industry_indexes(local, table):
    key, title = table
    url = FRED+f"release/tables?eid={key}&rid=331"
    table_path = local/(f"industry-{key}.html") if local else None
    html = table_path.read_text(encoding="utf-8") if table_path and table_path.exists() else fetch(url).decode("utf-8")
    if not re.search(r"Chain-Type Quantity Indexes",html,re.I):
        raise ValueError("FRED did not return a BEA quantity-index release table")
    labels = {code:unescape(label).strip() for code,label in re.findall(
              r'<a[^>]*href="(?:https://fred\.stlouisfed\.org)?/series/([A-Z0-9]+)"[^>]*>([^<]+)</a>',html)}
    if len(labels)<30:
        raise ValueError("FRED industry release table coverage changed: "+key)
    codes = list(labels)
    results = []
    for start in range(0,len(codes),8):
        batch = codes[start:start+8]
        path = local/(f"industry-{key}-{start}.csv") if local else None
        if path and path.exists():
            csv = path.read_text(encoding="utf-8")
        else:
            csv = fetch(FRED+"graph/fredgraph.csv?id="+",".join(batch)).decode("utf-8-sig")
            if path:
                path.write_text(csv,encoding="utf-8")
        reader = DictReader(StringIO(csv.replace("\r\r\n","\n")))
        if set(reader.fieldnames)!={"observation_date",*batch}:
            raise ValueError("FRED did not return the requested industry series")
        records = {code:{} for code in batch}
        for row in reader:
            date = datetime.fromisoformat(row["observation_date"])
            month = ((date.month-1)//3+1)*3
            for code in batch:
                if row[code] not in (".",""):
                    records[code][f"{date.year}-{month:02d}"] = float(row[code])
        for code in batch:
            label = labels[code]
            if not records[code]:
                raise ValueError("No observations for "+code)
            results.append(dict(code=code,title=title+" · "+label,label=label,frequency="Quarterly",
                                adjustment="SA",base="2017",values=records[code],table=key,
                                table_title="Chain-type quantity indexes for "+title.lower(),
                                source=FRED+"series/"+code,released=None,topic="GDP by industry · "+title,
                                fixed=False,industry=True))
    return results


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
    with ThreadPoolExecutor(max_workers=6) as pool:
        records = [row for workbook in pool.map(lambda item: download(args.workbooks,item), BOOKS.items())
                   for row in workbook]
        records.extend(row for table in pool.map(lambda item: industry_indexes(args.workbooks,item), INDUSTRY_TABLES.items())
                       for row in table)
    data = snapshot(records)
    path = ROOT/"bea-quantity-data.json.gz"
    if path.exists():
        old = json.loads(gzip.decompress(path.read_bytes()))
        if len(data["series"])<.95*len(old["series"]) or data["latest_month"]<old["latest_month"]:
            raise ValueError("BEA quantity index catalog lost coverage")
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
