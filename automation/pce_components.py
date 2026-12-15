"""Collect CPI and PPI component changes from their dated ALFRED releases."""
import csv
from datetime import date, timedelta
from io import StringIO
import json
import os,math
from pathlib import Path
from urllib.parse import urlencode
from industry_ppi import INDUSTRIES, CODES
from urllib.request import urlopen

ARCHIVE = Path(__file__).with_name("pce-first-releases.json")

OUTPUT = Path(__file__).with_name("pce-component-releases.json")
CPI_COMPONENTS = {
    "CUSR0000SEHA": "Rent of primary residence",
    "CUSR0000SEHC": "Owners’ equivalent rent",
    "CUSR0000SETB": "Motor fuel",
    "CUSR0000SETA01": "New vehicles",
    "CUSR0000SETA02": "Used cars and trucks",
}
PPI_COMPONENTS = {code: INDUSTRIES[key][1] for key, code in CODES.items()}
# Keep these out of the shared detail panel used by headline and early bridges.
CORE_VINTAGES = {
    "core_cpi": ("CPILFESL", "Core CPI"),
    "core": ("PCEPILFE", "Core PCE"),
    "ppi": ("WPU402101", "Portfolio management"),
}
URL = "https://alfred.stlouisfed.org/graph/alfredgraph.csv"


def download(code, releases):
    if os.environ.get('FRED_API_KEY'):
        from fred_download import api_result
        results={}
        for period,released in releases:
            y,m=map(int,period.split('-'));prior=f'{y if m>1 else y-1}-{m-1 if m>1 else 12:02}'
            response=api_result('series/observations',code,45,realtime_start=released,realtime_end=released,
                                observation_start=prior+'-01',observation_end=period+'-01',sort_order='asc',limit=100000)
            rows=response.get('observations',[])
            if response.get('count',len(rows))!=len(rows):raise ValueError('Incomplete component vintage: '+code)
            values={row['date'][:7]:row['value'] for row in rows}
            current,previous=values.get(period),values.get(prior)
            if current not in (None,'','.') and previous not in (None,'','.'):
                current,previous=float(current),float(previous)
                if not all(math.isfinite(v) and v>0 for v in (current,previous)):raise ValueError('Invalid component price index: '+code)
                results[period]=[released,round(100*(current/previous-1),8)]
        return results
    dates = [r for _, r in releases]
    year = int(releases[0][0][:4])-1
    params = {"id": ",".join([code]*len(dates)), "vintage_date": ",".join(dates),
              "cosd": ",".join([f"{year}-12-01"]*len(dates)),
              "coed": ",".join([releases[-1][0]+"-01"]*len(dates))}
    with urlopen(URL+"?"+urlencode(params), timeout=45) as response:
        table = csv.DictReader(StringIO(response.read().decode("utf-8")))
    expected = [code+"_"+r.replace("-","") for r in dates]
    if table.fieldnames != ["observation_date", *expected]:
        raise ValueError(f"Unexpected ALFRED vintage columns for {code}: {table.fieldnames}")
    levels = {row["observation_date"][:7]: row for row in table}
    results = {}
    for (period, released), column in zip(releases, expected):
        y, m = map(int, period.split("-"))
        prior = f"{y if m>1 else y-1}-{m-1 if m>1 else 12:02}"
        current = levels.get(period, {}).get(column)
        previous = levels.get(prior, {}).get(column)
        if current not in (None, "", ".") and previous not in (None, "", "."):
            results[period] = [released, round(100*(float(current)/float(previous)-1), 8)]
    return results


def refresh():
    releases = json.loads(ARCHIVE.read_bytes())
    data = json.loads(OUTPUT.read_bytes()) if OUTPUT.exists() else {}
    recent = (date.today()-timedelta(days=45)).isoformat()
    panels = [("cpi", CPI_COMPONENTS), ("ppi", PPI_COMPONENTS)]
    panels.extend((key, {code: name}) for key, (code, name) in CORE_VINTAGES.items())
    for aggregate, components in panels:
        calendar = releases[aggregate]["observations"]
        for code, name in components.items():
            history = data.get(code, {}).get("observations", {})
            wanted = [(m, value[0]) for m, value in sorted(calendar.items())
                      if m >= "2015-05" and m not in history
                      and (code not in data or value[0] >= recent)]
            # A delayed release can have two observation months on one day.
            # Retrieve them separately so each CSV column has a unique label.
            pending = []
            for item in wanted:
                if any(r == item[1] for _, r in pending) or len(pending) == 12:
                    history.update(download(code, pending))
                    pending = []
                pending.append(item)
            if pending:
                history.update(download(code, pending))
            data[code] = {"name": name, "observations": history}
            print(code,len(history),flush=True)
    temp = OUTPUT.with_suffix(".tmp")
    temp.write_text(json.dumps(data,separators=(",",":"),sort_keys=True)+"\n",encoding="utf-8")
    temp.replace(OUTPUT)


if __name__ == "__main__":
    refresh()

