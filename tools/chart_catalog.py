"""Build the public, lazy Chart Genie catalog separately from forecast inputs.
Run with an input directory to seed from public CSVs, or --refresh for scheduled updates.
"""
from pathlib import Path
from datetime import date
from io import BytesIO, StringIO
from urllib.request import Request, urlopen
import csv, hashlib, json, math, os, re, sys
import openpyxl

ROOT = Path(__file__).resolve().parents[1]
OUT = Path(os.environ.get('GENIE_ASSETS',ROOT/'assets'))/'coverage'
STATES = {
  "AL": "Alabama",
  "AK": "Alaska",
  "AZ": "Arizona",
  "AR": "Arkansas",
  "CA": "California",
  "CO": "Colorado",
  "CT": "Connecticut",
  "DE": "Delaware",
  "DC": "District of Columbia",
  "FL": "Florida",
  "GA": "Georgia",
  "HI": "Hawaii",
  "ID": "Idaho",
  "IL": "Illinois",
  "IN": "Indiana",
  "IA": "Iowa",
  "KS": "Kansas",
  "KY": "Kentucky",
  "LA": "Louisiana",
  "ME": "Maine",
  "MD": "Maryland",
  "MA": "Massachusetts",
  "MI": "Michigan",
  "MN": "Minnesota",
  "MS": "Mississippi",
  "MO": "Missouri",
  "MT": "Montana",
  "NE": "Nebraska",
  "NV": "Nevada",
  "NH": "New Hampshire",
  "NJ": "New Jersey",
  "NM": "New Mexico",
  "NY": "New York",
  "NC": "North Carolina",
  "ND": "North Dakota",
  "OH": "Ohio",
  "OK": "Oklahoma",
  "OR": "Oregon",
  "PA": "Pennsylvania",
  "RI": "Rhode Island",
  "SC": "South Carolina",
  "SD": "South Dakota",
  "TN": "Tennessee",
  "TX": "Texas",
  "UT": "Utah",
  "VT": "Vermont",
  "VA": "Virginia",
  "WA": "Washington",
  "WV": "West Virginia",
  "WI": "Wisconsin",
  "WY": "Wyoming"
}
FIRST = 1871*12

def idx(s):
    return int(s[:4])*12+int(s[5:7])-1

def label(m):
    return f'{m//12:04}-{m%12+1:02}'

def encode(obj):
    return json.dumps(obj,ensure_ascii=False,allow_nan=False,separators=(',',':')).encode()

def digest(raw):
    return hashlib.sha256(raw).hexdigest()[:16]

def packed(d):
    return dict(start=min(d)-FIRST, values=[d.get(i) for i in range(min(d),max(d)+1)])

# Only a moved file explicitly linked by its original publisher qualifies.
INDEXES = {
    'MedianGrowthRate.xlsx': 'https://www.philadelphiafed.org/surveys-and-data/real-time-data-research/livingston-historical-data',
    'WuXiaShadowRate.xlsx': 'https://www.atlantafed.org/research-and-data/data/wu-xia-shadow-federal-funds-rate',
    'hstpov2.xlsx': 'https://www.census.gov/data/tables/time-series/demo/income-poverty/historical-poverty-people.html',
}


def relocated(url):
    from html.parser import HTMLParser
    from urllib.parse import urljoin, urlsplit
    from urllib.request import HTTPRedirectHandler, build_opener
    from zipfile import ZipFile

    class NoRedirect(HTTPRedirectHandler):
        def redirect_request(self, *args):
            return None

    def read(link, limit):
        with build_opener(NoRedirect).open(link, timeout=12) as response:
            raw = response.read(limit + 1)
            if len(raw) > limit:
                raise ValueError('Oversized response')
            return raw

    original = urlsplit(url)
    filename = original.path.split('/')[-1]
    index = INDEXES[filename]
    links = set()

    class Links(HTMLParser):
        def handle_starttag(self, tag, attrs):
            if tag != 'a':
                return
            link = urlsplit(urljoin(index, dict(attrs).get('href') or ''))
            if (link.scheme == 'https' and link.netloc == original.netloc
                    and link.path.split('/')[-1] == filename and link.path != original.path
                    and not link.query and not link.fragment):
                links.add(link.geturl())

    Links().feed(read(index, 3000000).decode('utf8'))
    candidate, = links
    raw = read(candidate, 8000000)
    with ZipFile(BytesIO(raw)) as book:
        if sum(f.file_size for f in book.infolist()) > 64000000 or 'xl/workbook.xml' not in book.namelist():
            raise ValueError('Unexpected workbook')
    return candidate, raw


def fetch(url):
    with urlopen(Request(url,headers={'User-Agent':'EconHeatmap public series refresh'}),timeout=25) as response:
        return response.read()

def sheet(raw,name=None):
    w=openpyxl.load_workbook(BytesIO(raw),data_only=True,read_only=True)
    return list((w[name] if name else w.active).values)

def rows(raw):
    return list(csv.reader(StringIO(raw.decode('utf-8-sig'))))

def fred(raw,code):
    table=rows(raw)
    if table[0][1]!=code: raise ValueError('Unexpected column')
    return {t:float(v) for t,v in table[1:] if v not in ('','.')}

def build(cache):
    sys.path.insert(0,str(ROOT/"automation"))
    previous=json.loads((OUT/'manifest.json').read_bytes()) if (OUT/'manifest.json').exists() else {}
    catalog={s['id']:s for s in previous.get('series',[])}
    issues=[]
    moved={}
    def add(key,name,code,source,unit,horizon,frequency,definition,aliases,points,url=None,group='Economic data'):
        if not points or not all(math.isfinite(n) for n in points.values()): raise ValueError(key)
        observations={idx(t)+{'Quarterly':2,'Annual':11}.get(frequency,0):v for t,v in sorted(points.items())}
        through=label(max(observations))
        payload=dict(id=key,rates={'reported':packed(observations)})
        if frequency=='Weekly': payload['stock_closes']=sorted(points.items())
        raw=encode(payload)
        path=OUT/(key+'.json')
        if key in moved:
            old=json.loads(path.read_bytes())['rates']['reported']
            new=payload['rates']['reported']
            if (old['start'] != new['start'] or new['values'][:len(old['values'])] != old['values']
                    or not any(v is not None for v in old['values'])):
                raise ValueError('Moved workbook differs from published history')
            url=moved[key]
        if key in catalog and not cache:
            old=json.loads(path.read_bytes())['rates']['reported']
            new=payload['rates']['reported']
            if key not in ('exhoslusm495s','hosmedusm052n','hosinvusm495n','fixhai') and (through<catalog[key]['through'] or new['start']>old['start'] or any(
                v is not None and new['values'][old['start']+i-new['start']] is None for i,v in enumerate(old['values']))):
                raise ValueError('Lost previous observations')
        path.write_bytes(raw)
        catalog[key]=dict(id=key,name=name,provider_name=name,group=group,family=group,source=source,
            source_url=url or 'https://fred.stlouisfed.org/series/'+code,unit=unit,horizon=horizon,
            definition=definition,code=code,frequency=frequency,chart_only=True,measure_type='published_finance',
            aliases=aliases,through=through,rates={'reported':[]},history_url=f'assets/coverage/{key}.json?v={digest(raw)}')
    def run(key,fn):
        try: fn()
        except Exception as exc:
            if cache: raise
            issues.append(key)
            print(f'::warning::Retained previous {key} history ({type(exc).__name__})')
    def data(code):
        if cache: raw=(cache/(code+'.csv')).read_bytes()
        else:
            from fred_download import read
            raw=read(Request('https://fred.stlouisfed.org/graph/fredgraph.csv?id='+code),20)
        return fred(raw,code)
    # LAUS first. Keep all official survey gaps and avoid national-rate substitutions.
    for abbr,state in STATES.items():
        def laus():
            code=abbr+'UR'
            pts=data(code)
            if min(pts)!='1976-01-01' or not all(0<=v<=100 for v in pts.values()): raise ValueError(code)
            add('laus_'+abbr.lower(),state+' unemployment rate',code,'BLS · LAUS','percent','Percent','Monthly',
                'Seasonally adjusted unemployment rate for '+state+', Local Area Unemployment Statistics via FRED.',
                [state+' unemployment','unemployment in '+state,abbr+' unemployment rate'],pts,group='State unemployment')
        run(abbr+'UR',laus)
    specs=[
      ('light_vehicle_sales','Light vehicle sales','ALTSALES','BEA','millions','Millions, SAAR','Monthly','Autos and light trucks, seasonally adjusted annual rate.',['total light vehicle sales']),
      ('auto_sales','Auto sales','LAUTOSA','BEA','millions','Millions, SAAR','Monthly','Passenger autos, seasonally adjusted annual rate.',['passenger car sales']),
      ('light_truck_sales','Light truck sales','LTRUCKSA','BEA','millions','Millions, SAAR','Monthly','Light trucks, seasonally adjusted annual rate.',[]),
      ('vehicle_sales','Total vehicle sales','TOTALSA','BEA','millions','Millions, SAAR','Monthly','All motor vehicles including heavy trucks. Seasonally adjusted annual rate.',['motor vehicle sales']),
      ('philly_prices_paid','Philadelphia Fed prices paid','PPCDFSA066MSFRBPHI','Philadelphia Fed','index','Diffusion index','Monthly','Manufacturing Business Outlook Survey, current prices paid, seasonally adjusted.',['Philly Fed prices paid']),
      ('empire_manufacturing','Empire State Manufacturing Survey','GACDISA066MSFRBNY','New York Fed','index','Diffusion index','Monthly','Empire State Manufacturing Survey, current general business conditions, seasonally adjusted.',['Empire State manufacturing index']),
      ('recession_probability','Smoothed U.S. recession probability','RECPROUSM156N','Chauvet and Piger','percent','Percent','Monthly','Smoothed U.S. recession probabilities, Marcelle Chauvet and Jeremy Piger via FRED. Estimates can be revised.',['Chauvet Piger recession probability']),
      ('weekly_economic_index','Weekly Economic Index','WEI','Lewis, Mertens and Stock','index','Index','Weekly','Weekly Economic Index, weeks ending Saturday. Originally at the New York Fed, now published by the Dallas Fed. Mixed-frequency charts use the last reading of the month.',['NY Fed WEI','Dallas Fed WEI']),
      ('debt_service_ratio','Household debt service ratio','TDSP','Federal Reserve Board','percent','Percent','Quarterly','Required debt payments relative to disposable income. Earlier Fed methodology through 2004 from the June 2024 ALFRED vintage. Current methodology from 2005.',['household DSR']),
      ('homeownership_rate','Homeownership rate','RHORUSQ156N','Census Bureau · HVS','percent','Percent','Quarterly','Homeownership rate for the United States, not seasonally adjusted.',[]),
      ('rental_vacancy_rate','Rental vacancy rate','RRVRUSQ156N','Census Bureau · HVS','percent','Percent','Quarterly','Rental vacancy rate for the United States, not seasonally adjusted.',[]),
      ('mortgage_delinquency','Residential mortgage delinquency rate','DRSFRMACBS','Federal Reserve Board','percent','Percent','Quarterly','Delinquency rate on single-family residential mortgages booked in domestic offices of all commercial banks, seasonally adjusted.',['mortgage delinquency rate']),
      ('civilian_population','Civilian noninstitutional population, 16+','CNP16OV','BLS · CPS','thousands','Thousands of persons','Monthly','Civilian noninstitutional population aged 16 years or older, not seasonally adjusted.',[]),
      ('total_population','U.S. population','POPTHM','BEA','thousands','Thousands of persons','Monthly','BEA population including U.S. Armed Forces overseas.',['total population']),
      ('median_household_income_real','Real median household income','MEHOINUSA672N','Census Bureau','dollars','2025 dollars','Annual','Real median household income in the United States, inflation adjusted to 2025 dollars.',[]),
      ('potential_gdp','Real potential GDP','GDPPOT','Congressional Budget Office','usd_billions','Billions of chained 2017 dollars','Quarterly','CBO estimate of real potential output. Current estimates and projections through the current quarter.',['CBO potential GDP','potential GDP level']),
      ('cpi_nsa','CPI-U all items, not seasonally adjusted','CPIAUCNS','BLS','index_level','Index, 1982–84=100','Monthly','CPI for all urban consumers, all items, U.S. city average, not seasonally adjusted (CUUR0000SA0).',['CPI NSA','CUUR0000SA0']),
      ('ppi_all_commodities','PPI all commodities','PPIACO','BLS','index_level','Index, 1982=100','Monthly','Producer Price Index by commodity, all commodities, not seasonally adjusted (WPU00000000).',['WPU00000000','all commodities PPI'])]
    for spec in specs:
        def release():
            code=spec[2]
            pts=data(code)
            if code=='TDSP':
                if cache:
                    older={t:float(v) for t,v in rows((cache/'legacy').read_bytes())[1:] if t<'2005'}
                else:
                    old=json.loads((OUT/'debt_service_ratio.json').read_bytes())['rates']['reported']
                    older={label(FIRST+old['start']+i-2)+'-01':v for i,v in enumerate(old['values']) if v is not None and FIRST+old['start']+i<2005*12}
                pts={**older,**pts}
            if code=='GDPPOT':
                pts={t:v for t,v in pts.items() if t<=date.today().isoformat()}
            add(*spec,pts)
            if code=='POPTHM':
                changes={t:round(100*(v/pts[str(int(t[:4])-1)+t[4:]]-1),6) for t,v in pts.items() if str(int(t[:4])-1)+t[4:] in pts}
                add('population_growth','U.S. population growth','POPTHM','BEA','percent','12-month change, percent','Monthly',
                    'Percent change from the same month a year earlier in the BEA population series.',[],changes)
        run(spec[2],release)
    def special(name,url):
        from urllib.error import HTTPError
        if cache:
            return (cache/name).read_bytes()
        try:
            return fetch(url)
        except HTTPError as exc:
            if exc.code not in (404,410) or name not in ('livingxlsx','wu.xlsx','census'):
                raise
            link, raw = relocated(url)
            keys = {'livingxlsx': ('livingston_cpi_6','livingston_cpi_12'),
                    'wu.xlsx': ('wu_xia_shadow',), 'census': ('poverty_rate',)}
            moved.update(dict.fromkeys(keys[name], link))
            return raw
    def livingston():
        url='https://www.philadelphiafed.org/-/media/FRBP/Assets/Surveys-And-Data/livingston-survey/historical-data/MedianGrowthRate.xlsx'
        table=sheet(special('livingxlsx',url),'CPI')
        for n in (6,12):
            pos=table[0].index(f'G_BP_To_{n}M')
            pts={r[0].date().isoformat():r[pos] for r in table[1:] if isinstance(r[pos],(float,int))}
            add(f'livingston_cpi_{n}',f'Livingston Survey CPI expectations, {n} months',table[0][pos],
                'Philadelphia Fed · Livingston Survey','percent','Annualized percent','Semiannual',
                f'Growth from the base period to the {n}-month median CPI forecast as published by the Philadelphia Fed. Surveys in June and December.',
                [f'Livingston {n} month inflation expectations'],pts,'https://www.philadelphiafed.org/surveys-and-data/real-time-data-research/livingston-historical-data')
    def shadow():
        url='https://www.atlantafed.org/-/media/Project/Atlanta/FRBA/Documents/research-and-data/data/wu-xia-shadow-federal-funds-rate/WuXiaShadowRate.xlsx'
        table=sheet(special('wu.xlsx',url),'Data')
        pts={r[0].date().isoformat():r[2] for r in table[1:] if isinstance(r[2],(float,int))}
        add('wu_xia_shadow','Wu–Xia shadow federal funds rate','Wu-Xia','Atlanta Fed','percent','Percent','Monthly',
            'Wu and Xia shadow federal funds rate on the last business day. The workbook begins in 1960 with effective funds only. Shadow estimates start in 1990 and end in February 2022.',
            ['Wu Xia shadow rate','shadow fed funds rate'],pts,'https://www.atlantafed.org/research-and-data/data/wu-xia-shadow-federal-funds-rate')
    def poverty():
        url='https://www2.census.gov/programs-surveys/cps/tables/time-series/historical-poverty-people/hstpov2.xlsx'
        pts={}
        for r in sheet(special('census',url)):
            m=re.match(r'^((?:19|20)\d\d)\b',str(r[0]))
            if m and isinstance(r[3],(int,float)):
                pts.setdefault(m[1]+'-12-01',float(r[3]))
                if m[1]=='1959':break
        if len(pts)<67: raise ValueError('Unexpected Census table')
        add('poverty_rate','Official poverty rate','HSTPOV2','Census Bureau · CPS ASEC','percent','Percent','Annual',
            'Official poverty measure, all people, all races. Historical poverty table 2, first published row for each year.',[],pts,url)
    def annual():
        url='https://download.bls.gov/pub/time.series/ws/ws.data.1.AllData'
        pts={}
        for row in special('stops10',url).decode().splitlines()[1:]:
            fields=row.split()
            if fields and fields[0]=='WSU100' and fields[2]=='M13': pts[fields[1]+'-12-01']=int(fields[3])
        add('major_work_stoppages','Major work stoppages','WSU100','BLS','count','Work stoppages','Annual',
            'Number of work stoppages involving at least 1,000 workers beginning in the calendar year.',[],pts,'https://www.bls.gov/web/wkstp/annual-listing.htm')
    def unions():
        pts={}
        url='https://api.bls.gov/publicAPI/v2/timeseries/data/LUU0204899600'
        if not cache:
            old=json.loads((OUT/'union_membership.json').read_bytes())['rates']['reported']
            pts={label(FIRST+old['start']+i)+'-01':v for i,v in enumerate(old['values']) if v is not None}
        for start in (range(1983,2026,10) if cache else [date.today().year-8]):
            raw=special('union'+str(start),url+f'?startyear={start}&endyear={min(date.today().year,start+9)}')
            series=json.loads(raw)['Results']['series'][0]
            if series['seriesID']!='LUU0204899600':raise ValueError('Union series mismatch')
            for row in series['data']:
                if row['period']=='A01': pts[row['year']+'-12-01']=float(row['value'])
        add('union_membership','Union membership rate','LUU0204899600','BLS · CPS','percent','Percent','Annual',
            'Union members as a percent of wage and salary workers. The 2025 annual average excludes October, when data were not collected.',[],pts,'https://www.bls.gov/news.release/union2.htm')
    for fn in [livingston,poverty,annual,unions]+([shadow] if cache else []):
        run(fn.__name__,fn)
    # The second audit. Each definition retains its original provider, units and link.
    for line in (ROOT/'tools/chart_series.txt').read_text(encoding='utf8').splitlines():
        code,name,provider,freq,unit,horizon,definition=line.split('|')
        def extra():
            key=code.lower()
            pts=data(code)
            if code=='MDSP':
                if cache:
                    old={t:float(v) for t,v in rows((cache/'mdlegacy').read_bytes())[1:] if t<'2005'}
                else:
                    h=json.loads((OUT/'mdsp.json').read_bytes())['rates']['reported']
                    old={label(FIRST+h['start']+i-2)+'-01':v for i,v in enumerate(h['values']) if v is not None and FIRST+h['start']+i<2005*12}
                pts={**old,**pts}
            freq_name={'W':'Weekly','M':'Monthly','Q':'Quarterly'}[freq]
            cite=f' {provider}, {name} [{code}], via FRED, Federal Reserve Bank of St. Louis.'
            if provider.startswith('National Association'):
                cite+=' Copyright © 2016 National Association of REALTORS®. FRED reprints with permission.'
            if freq=='W':cite+=' Mixed-frequency charts use the last observation of the month.'
            add(key,name,code,provider+' via FRED',unit,horizon,freq_name,definition+cite,[],pts)
        run(code,extra)
    def bis():
        url='https://stats.bis.org/api/v1/data/WS_CPP/Q.US?format=csv'
        table=csv.DictReader(StringIO(special('bis',url).decode('utf8')))
        pts={}
        for r in table:
            if r['TITLE_GRP']!='United States - Commercial property price index, all properties' or r['UNIT_MEASURE']!='628': continue
            if not math.isfinite(float(r['OBS_VALUE'])):continue
            y,q=r['TIME_PERIOD'].split('-Q')
            pts[f'{y}-{int(q)*3-2:02}-01']=float(r['OBS_VALUE'])
        add('bis_cre','U.S. commercial property prices','WS_CPP','Bank for International Settlements','index_level',
            'Index, 2010=100','Quarterly','Bank for International Settlements, commercial property price statistics, all U.S. commercial properties. National sources and methods change over time.',
            ['BIS commercial real estate prices'],pts,'https://data.bis.org/topics/CPP')
    run('BIS CPP',bis)
    def sep():
        dots=sorted((int(t[:4]),v) for t,v in data('FEDTARMD').items())
        if dots and dots[-1][0]>=date.today().year:
            (OUT.parent/'sep-dots.json').write_bytes(encode(dots))
        # Each point is the contemporaneous median for the end of the survey year.
        pts={}
        if not cache:
            old=json.loads((OUT/'fedtarmd.json').read_bytes())['rates']['reported']
            pts={label(FIRST+old['start']+i-2)+'-01':v for i,v in enumerate(old['values']) if v is not None}
        for y in range(2015 if cache else date.today().year-1,date.today().year+1):
            for q,end in enumerate(('03-31','06-30','09-30','12-31')):
                vintage=f'{y}-{end}'
                if vintage<'2015-12' or vintage=='2020-03-31':continue
                if vintage>date.today().isoformat():
                    if end[:2]!=date.today().strftime('%m'):continue
                    table=data('FEDTARMD')
                else:
                    raw=special('sep'+vintage,'https://alfred.stlouisfed.org/graph/alfredgraph.csv?id=FEDTARMD&vintage_date='+vintage)
                    table={t:float(v) for t,v in rows(raw)[1:] if v not in ('.','')}
                if f'{y}-01-01' in table:
                    pts[f'{y}-{1+q*3:02}-01']=table[f'{y}-01-01']
        add('fedtarmd','FOMC median year-end fed funds projection','FEDTARMD','Federal Reserve Board via ALFRED','percent',
            'Percent','Quarterly','Median projection of the federal funds rate at the end of each survey year, from quarter-end SEP vintages. No March 2020 SEP was released.',
            ['SEP median fed funds projection'],pts,'https://alfred.stlouisfed.org/series?seid=FEDTARMD')
    run('SEP',sep)
    industries=json.loads((ROOT/'tools/jolts_industries.json').read_bytes())
    def jolts(kind,file,url):
        published=special(file,url).decode()
        by_industry={code:{} for code in industries}
        for line in published.splitlines()[1:]:
            fields=line.split()
            if len(fields)<4: continue
            sid,y,m,v=fields[:4]
            group=sid[3:9]
            if group in industries and sid=='JTS'+group+'000000000'+kind and m!='M13' and v!='-':
                by_industry[group][y+'-'+m[1:]+'-01']=float(v)
        for industry,pts in by_industry.items():
            short=industry if industry.endswith('99') else industry[:4]
            code='JTS'+short+kind
            # FRED also distributes selected BLS industries. Prefer the latest official release.
            if (cache and (cache/(code+'.csv')).exists()) or (not cache and (code.lower() in catalog and catalog[code.lower()]['through']>max(pts)[:7])):
                fresher=data(code)
                if max(fresher)>=max(pts):pts=fresher
            what='Job openings' if kind=='JOL' else 'Quits'
            name=industries[industry]
            sid='JTS'+industry+'000000000'+kind
            add(code.lower(),what+' · '+name,code,'BLS · JOLTS','thousands','Thousands of positions' if kind=='JOL' else 'Thousands of quits',
                'Monthly',f'{what}, {name}, seasonally adjusted. BLS JOLTS {sid}. Openings are measured on the last business day. Quits are monthly flows.',
                [what+' in '+name,name+' '+what],pts,'https://data.bls.gov/timeseries/'+sid,group='JOLTS by industry')
    run('JOLTS openings',lambda:jolts('JOL','jt2','https://download.bls.gov/pub/time.series/jt/jt.data.2.JobOpenings'))
    run('JOLTS quits',lambda:jolts('QUL','jt5','https://download.bls.gov/pub/time.series/jt/jt.data.5.Quits'))

    assert len(catalog)>=76
    extensions=json.loads((OUT/'prefixes.json').read_bytes())
    latest=max(idx(s['through']) for s in catalog.values())
    obj=dict(extensions=extensions,series=list(catalog.values()),dates=[label(i) for i in range(FIRST,latest+1)])
    obj['version']=digest(encode(obj))
    (OUT/'manifest.json').write_bytes(encode(obj))
    print(len(catalog),'series and',len(extensions),'history extensions')
    if 'GENIE_ASSETS' in os.environ: (OUT.parent/'finished').touch()
    if issues: raise SystemExit('Sources not refreshed: '+', '.join(issues))

if __name__=='__main__':
    build(None if sys.argv[1]=='--refresh' else Path(sys.argv[1]))
