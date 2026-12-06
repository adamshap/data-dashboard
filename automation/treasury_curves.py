
"""Official daily Treasury curve history for Chart Genie."""
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime
import gzip
import json

from financial_fiscal import ROOT, csv_rows, fetch, numeric, yield_file

ARCHIVE = "https://home.treasury.gov/system/files/276/"
SERIES = {
    "nominal": ("daily_treasury_yield_curve", "yield-curve-rates-1990-2024.csv",
                ("1 mo","1.5 mo","2 mo","3 mo","4 mo","6 mo","1 yr","2 yr","3 yr","5 yr","7 yr","10 yr","20 yr","30 yr")),
    "real": ("daily_treasury_real_yield_curve", "par-real-yield-curve-rates-2003-2024.csv",
             ("5 yr","7 yr","10 yr","20 yr","30 yr")),
}


def archive(filename):
    output={}
    for row in csv_rows(fetch(ARCHIVE+filename)):
        source_date=row["Date"].strip()
        pattern="%Y-%m-%d" if "-" in source_date else "%m/%d/%Y" if len(source_date.split("/")[-1])==4 else "%m/%d/%y"
        day=datetime.strptime(source_date,pattern).date().isoformat()
        output[day]={key.strip().lower(): numeric(value) for key,value in row.items() if key and key!="Date"}
    return output


def main():
    output={}
    with ThreadPoolExecutor(max_workers=6) as pool:
        archives={key:pool.submit(archive,file) for key,(_,file,_) in SERIES.items()}
        current={key:[pool.submit(yield_file,kind,year) for year in range(2025,date.today().year+1)]
                 for key,(kind,_,_) in SERIES.items()}
        for key,(_,_,tenors) in SERIES.items():
            records=archives[key].result()
            for future in current[key]:
                records.update(future.result())
            points=[[day,*[values.get(tenor) for tenor in tenors]] for day,values in sorted(records.items())
                    if any(values.get(tenor) is not None for tenor in tenors)]
            if len(points) < 4000 or points[-1][0]<f"{date.today().year-1}-12-01":
                raise ValueError(f"Incomplete Treasury {key} curve data")
            output[key]=dict(tenors=tenors,rows=points)
    raw=(json.dumps(output,separators=(",", ":"),allow_nan=False)+"\n").encode()
    path=ROOT/"treasury-curves.json.gz"
    if path.exists():
        last=json.loads(gzip.decompress(path.read_bytes()))
        if any(group["rows"][-1][0]<last[key]["rows"][-1][0] for key,group in output.items()):
            raise ValueError("Treasury returned an older observation")
    path.write_bytes(gzip.compress(raw,mtime=0))
    print({key:(len(group["rows"]),group["rows"][-1][0]) for key,group in output.items()})


if __name__=="__main__":
    main()
