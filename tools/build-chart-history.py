"""One-time Chart Genie prefixes from public releases. Input CSVs are named for their FRED series.
Supply the published labor-data.json, Shiller's data.csv (shiller.csv) and Michigan tbmics.csv (mich.csv).
No revisions of the existing observations, interpolations or private forecasting inputs.
"""
import csv
from datetime import datetime
import hashlib
import json
from pathlib import Path
import sys

def number(t):
    return int(t[:4])*12+int(t[5:7])-1

def month(n):
    return f'{n//12:04}-{n%12+1:02}'

def pack(values,step=1):
    a,b=min(values),max(values)
    assert all((t-a)%step==0 for t in values)
    return [month(a),step,[round(values[t],8) if t in values else None for t in range(a,b+1,step)]]

def csv_points(path,q=False,scale=1):
    rows=csv.reader(path.open(encoding="utf-8-sig"))
    next(rows)
    return {number(t)+(2 if q else 0):float(v)*scale for t,v,*_ in rows if v not in ("",".")}

def change(v,n):
    return {t:100*((v[t]/v[t-n])**(12/n)-1) for t in v if t-n in v}

def growth(v,quarter=False,nsa=None):
    out={k:change(nsa if n==12 and nsa is not None else v,n) for k,n in (("three",3),("six",6),("year",12))}
    if not quarter:
        out["monthly"]=change(v,1)
        out["annualized"]={t:100*((v[t]/v[t-1])**12-1) for t in v if t-1 in v}
    return out

def build(cache,labor,out):
    def get(code,q=False,scale=1):
        return csv_points(cache/(code+".csv"),q,scale)
    out.mkdir(exist_ok=True,parents=True)
    info={}
    def put(key,note,columns,until,step=1):
        values={}
        for name,series in columns.items():
            end=until[name] if isinstance(until,dict) else until
            points={t:v for t,v in series.items() if t<number(end)}
            if points:
                stride=1 if key=='real_pce' and not name.startswith('q.') else step
                values[name]=pack(points,stride)
        assert values,key
        raw=json.dumps(dict(id=key,columns=values),allow_nan=False,separators=(',',':')).encode()
        (out/(key+'.json')).write_bytes(raw)
        info[key]=dict(note=note,version=hashlib.sha256(raw).hexdigest()[:16])
    yields={}
    for code in ["3M","6M","1","2","5","10","20","30"]:
        tenor=code.lower() if code.endswith('M') else code+'y'
        v=get('GS'+code)
        note='Earlier monthly averages from Federal Reserve H.15 (GS'+code+').'
        if code.endswith('M'):
            bill='TB'+code+'S'
            v={**{t:n for t,n in get(bill).items() if t<min(v)},**v}
            note+=' Before September 1981, '+bill+' secondary-market Treasury bills on a discount basis replace constant maturities.'
        if code=='20':note+=' The 20-year series was discontinued in 1987 and resumed in October 1993. The gap is preserved.'
        yields[tenor]=v
        put('treasury_'+tenor,note,{'reported':v},'1993-10' if code=='20' else '1990-01')
    for tenor in ('2y','3m'):
        v={t:y-yields[tenor][t] for t,y in yields['10y'].items() if t in yields[tenor]}
        put('treasury_10y_'+tenor,'Before 1990, difference of monthly H.15 averages.'+(' Three-month leg uses discount bills before September 1981.' if tenor=='3m' else ''),{'reported':v},'1990-01')
    for key,code,end,note,q,scale in [
      ('effective_fed_funds','FEDFUNDS','2000-07','Federal Reserve H.15 monthly effective federal funds rate',False,1),
      ('dprime','MPRIME','1955-08','Federal Reserve monthly bank prime loan rate',False,1),
      ('commodity_wti','WTISPLC','1982-01','FRED historical monthly WTI spot prices in dollars per barrel',False,1),
      ('current_account','BOPBCA','1999-03','BEA legacy balance on current account, discontinued presentation, quarterly billions of dollars',True,1),
      ('federal_deficit','MTSDS133FMS','2015-03','Treasury monthly surplus/deficit, sign reversed and millions converted to billions',False,-.001)]:
        put(key,f'Before {end}, {note} ({code}).',{'reported':get(code,q,scale)},end,3 if q else 1)
    mich={number(datetime.strptime(y+'-'+m,'%Y-%B').strftime('%Y-%m')):float(v) for m,y,v in list(csv.reader((cache/'mich.csv').open()))[1:] if v.strip()}
    put('consumer_sentiment','University of Michigan early surveys are irregular. Only published survey months are plotted.',{'reported':mich},'1959-05')
    prices=get('shiller')
    put('SP500','Before the first daily close in December 1927, monthly U.S. stock price averages from Robert Shiller via DataHub, including predecessor indexes. These are not daily closes.',{'reported':prices},'1927-12')
    for key,code,q,scale in [('real_gdp','GDPC1',True,1000),('nominal_gdp','GDP',True,1),
        ('gdp_prices','GDPCTPI',True,1),('productivity_nonfarm','OPHNFB',True,1),('industrial_production','INDPRO',False,1)]:
        v=get(code,q,scale)
        put(key,'Before 1959, public '+code+' history via FRED. Growth uses the same horizon and annualization.',{**({} if key=='gdp_prices' else {'levels':v}),**growth(v,q)},'1959-01',3 if q else 1)
    gdp=get('GDP',True)
    debt=get('FYGFDPUN',True,.001)
    ratio={t:400*v/sum(gdp[t-n] for n in (0,3,6,9)) for t,v in debt.items() if all(t-n in gdp for n in (0,3,6,9))}
    for key,values in [('federal_debt_public',debt),('federal_debt_public_gdp',ratio)]:
        put(key,'Earlier quarterly debt held by the public from OMB via FRED (FYGFDPUN), starting 1970. Gross federal debt is a different measure.',{'reported':values},'2020-01',3)
    pot=get('GDPPOT',True)
    real=get('GDPC1',True)
    gap={t:100*(real[t]/v-1) for t,v in pot.items() if t in real}
    put('output_gap','Earlier quarters use BEA GDPC1 and CBO GDPPOT.',{'reported':gap,'levels':gap},'1959-01',3)
    for key,sa,nsa in [('cpi','CPIAUCSL','CPIAUCNS'),('core_cpi','CPILFESL','CPILFENS'),('cpi_food','CPIUFDSL','CPIUFDNS'),
          ('cpi_shelter','CUSR0000SAH1','CUUR0000SAH1'),('cpi_rent','CUSR0000SEHA','CUUR0000SEHA')]:
        v=get(sa)
        put(key,f'BLS via FRED. Short rates use {sa} (SA). Twelve-month rates use {nsa} (NSA) including earlier observations where available.',growth(v,nsa=get(nsa)),'1959-01')
    q=get('PCECC96',True,1000)
    base=sum(q[number('2017-'+m)] for m in ('03','06','09','12'))/4
    m=get('DPCERA3M086SBEA',False,base/100)
    assert abs(m[number('2007-01')]-11181011)<1000
    m.update(get('PCEC96',False,1000))
    both={'levels':m,**growth(m),**{'q.'+k:v for k,v in {'levels':q,**growth(q,True)}.items()}}
    put('real_pce','Before 2007, monthly real PCE from BEA quantity index DPCERA3M086SBEA scaled by 2017 annual spending (rounded source index), quarterly values from BEA PCECC96. Growth across the splice uses published real levels where available.',both,'2008-03',3)
    d=json.loads(labor.read_bytes())
    hwi=next(s for s in d['series'] if s['id']=='barnichon_hwi')
    h={number(t):v for t,v in zip(d['dates'],hwi['levels']) if v is not None}
    u=get('UNEMPLOY')
    first=number('2000-12')
    scale=get('JTSJOL')[first]/h[first]
    vu={t:scale*v/u[t] for t,v in h.items() if t in u}
    put('vacancy_unemployment','Before December 2000, estimated vacancies equal the Barnichon (2010) Composite Help-Wanted Index scaled to JOLTS openings in December 2000, divided by BLS CPS unemployment. This proxy is not a JOLTS observation.',{'reported':vu,'levels':vu},'2000-12')
    # SF Fed quarterly productivity starts with a level normalized to 100 in 1947Q1.
    from openpyxl import load_workbook
    from io import BytesIO
    from math import exp
    table=list(load_workbook(BytesIO((cache/'tfp').read_bytes()),data_only=True)['quarterly'].values)
    for key,col in [('tfp','dtfp'),('tfp_util','dtfp_util')]:
        pos=table[1].index(col)
        levels={number('1947-03'):100}
        rates={}
        for r in table[2:]:
            if not isinstance(r[pos],(int,float)) or ':Q' not in str(r[0]):continue
            y,quarter=r[0].split(':Q')
            t=int(y)*12+int(quarter)*3-1
            if t>=number('1959-01'):break
            rates[t]=r[pos]
            levels[t]=levels[t-3]*exp(r[pos]/400)
        cols={'levels':levels,'three':rates}
        for k,n in [('six',2),('year',4)]:
            cols[k]={t:sum(rates[t-3*i] for i in range(n))/n for t in rates if t-3*(n-1) in rates}
        put(key,'SF Fed quarterly TFP dataset. Level indexed to 100 in 1947 Q1. Rates use Fernald annualized log changes from 1947 Q2.',cols,'1959-01',3)

    (out/'prefixes.json').write_text(json.dumps(info,indent=2,sort_keys=True)+'\n',encoding='utf8')

if __name__=='__main__':
    build(*map(Path,sys.argv[1:]))
