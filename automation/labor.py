"""Labor-market observations, native units, and independently retryable updates.

FRED distributes the BLS/CBO/DOL observations; Atlanta and Census are downloaded
directly. No interpolation, forecast-as-observation, or invented release dates.
"""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from html import unescape
from io import BytesIO
from pathlib import Path
from urllib.parse import urljoin, urlsplit
import argparse, hashlib, json, os, re, urllib.request, zipfile
import numpy as np
import pandas as pd
from update import rates, clean
from source_releases import text, day
from pressure_indicators import SHORTAGE_URL,SHORTAGE_PAGE,LABOR_SHORTAGE,parse_shortages
from browser_data import public_labor_snapshot
from fred_download import read as read_source,DownloadBudget
from bls_labor import bls_id,refresh as refresh_bls,request_batch as bls_request

ROOT=Path(__file__).resolve().parents[1]
ATLANTA='https://www.atlantafed.org/-/media/Project/Atlanta/FRBA/Documents/research-and-data/data/wage-growth-tracker/wage-growth-data.xlsx'
ATLANTA_PAGE='https://www.atlantafed.org/research-and-data/data/wage-growth-tracker'
CENSUS_PAGE='https://www.census.gov/programs-surveys/qpc/data/tables.html'
ADP_PAGE='https://payinsights.adp.com/'
ADP_JSON=ADP_PAGE+'us_pay_insights_production.json'
INDEED='https://raw.githubusercontent.com/hiring-lab/indeed-wage-tracker/main/'
INDEED_POSTINGS_PAGE='https://github.com/hiring-lab/job_postings_tracker'
INDEED_POSTINGS_URL='https://raw.githubusercontent.com/hiring-lab/job_postings_tracker/master/US/aggregate_job_postings_US.csv'
BARNICHON_HWI_URL='https://www.frbsf.org/wp-content/uploads/sites/4/HWI_index.txt'
BARNICHON_HWI_PAPER='https://doi.org/10.1016/j.econlet.2010.08.029'
WEATHER_PAGE='https://www.frbsf.org/research-and-insights/data-and-indicators/weather-adjusted-employment-change/'
WEATHER_XLSX='https://www.frbsf.org/wp-content/uploads/weather-adjustment-time-series.xlsx'
WEATHER_SOURCE='SF Fed · Weather-adjusted payrolls'
HORIZONS=('monthly','annualized','three','six','year')
EXCLUDED_ATLANTA={'wgt_data_chart3_overall_percent_of_zero_wage_changes','wgt_wgt_1983_overall_from_1983','wgt_wgt_1983_overall_non_smoothed_from_1983'}

def observation_month():
    # U.S. publication calendar; UTC can already be tomorrow in the evening.
    return pd.Period(pd.Timestamp.now(tz='America/New_York').strftime('%Y-%m'),freq='M')

def fetch(url):
    if isinstance(url,urllib.request.Request):return read_source(url,timeout=40)
    headers={'User-Agent':'Economic-data-dashboard/1.0','Cache-Control':'no-cache'}
    if urlsplit(url).hostname=='api.github.com' and os.environ.get('GH_TOKEN'):
        headers['Authorization']='Bearer '+os.environ['GH_TOKEN']
    req=urllib.request.Request(url,headers=headers)
    return read_source(req, timeout=40)

def unchanged_release(previous,dates,s):
    old=next((v for v in previous.get('series',[]) if v['id']==s['id']),None)
    record=previous.get('series_releases',{}).get(s['id'])
    if not old or not record or record['period']!=s.get('source_period',s['through']):return None
    before={d:v for d,v in zip(previous['dates'],old['levels']) if v is not None}
    after={d:v for d,v in zip(dates,s['levels']) if v is not None}
    return record if before==after else None

def gap_release(gap,unrate,cbo,calendar,today):
    """Date the completed-quarter gap by its later input: the jobs report for the
    quarter's final month, or CBO's posting. A stored report calendar is used only
    when it agrees with the verified date of the latest report."""
    period=gap.get('source_period',gap['through'])
    if not unrate or not cbo or cbo['period']!=period:return None
    if unrate['period']==gap['through']:report=unrate['date']
    elif calendar.get(unrate['period'])==unrate['date']:report=calendar.get(gap['through'])
    else:report=None
    if not report or not gap['through']<=report[:7] or max(report,cbo['date'])>today:return None
    url='https://www.bls.gov/news.release/empsit.htm' if report>=cbo['date'] else cbo['url']
    return dict(date=max(report,cbo['date']),period=period,kind='Inputs updated',url=url)

def validate(values, label):
    if values.index.has_duplicates or not values.index.is_monotonic_increasing:raise ValueError('Duplicate/unordered dates: '+label)
    if not np.isfinite(values.dropna()).all() or values.dropna().empty:raise ValueError('Empty/nonfinite series: '+label)
    if values.last_valid_index()>observation_month():raise ValueError('Future observation: '+label)
    return values

def percentage_basis(spec,reported):
    code=spec.get('code','');name=spec['name']
    if not reported:return 'Growth denominator: the same series at the start of the selected comparison period; annualized choices compound that change to a yearly rate.'
    if code in ('JTSJOR','JTS1000JOR'):return 'Denominator: employment plus job openings (filled and unfilled jobs) in the same sector. Job openings divided by this total, times 100.'
    if code.startswith('JTS') and spec.get('level_unit') in ('Rate','Percent'):return 'Denominator: employment in the same sector. The monthly number of hires or separations of the named type is divided by employment, times 100.'
    if code in ('EMRATIO','CIVPART') or code.startswith(('LNS123','LNS113')):
        numerator='Employed people' if code=='EMRATIO' or code.startswith('LNS123') else 'Employed plus unemployed people (the labor force)'
        return numerator+' divided by the civilian noninstitutional population, times 100. Denominator: population age 16+ unless the series specifies an age or demographic group; then that same group.'
    if code=='UNRATE' or code.startswith('LNS140'):return 'Unemployed people divided by the civilian labor force (employed plus unemployed), times 100. Denominator: labor force age 16+ unless the series names an age or demographic group; then that same group.'
    bases={'U1RATE':'civilian labor force; numerator: people unemployed 15 weeks or longer','U2RATE':'civilian labor force; numerator: job losers and people who completed temporary jobs','U4RATE':'civilian labor force plus discouraged workers','U5RATE':'civilian labor force plus all marginally attached workers','U6RATE':'civilian labor force plus all marginally attached workers','LNS13025703':'all unemployed people; numerator: people unemployed 27 weeks or longer','NROU':'civilian labor force. CBO estimates the unemployment rate absent cyclical fluctuations'}
    if code in bases:return 'Denominator: '+bases[code]+'. Expressed as a percentage.'
    if code.startswith('ADP_'):return 'Growth denominator: pay 12 months earlier for the matched worker; the published measure summarizes individual pay changes.'
    if code.startswith('Indeed'):return 'Year-over-year posted-wage growth compares wages with 12 months earlier, controlling for job titles, regions and salary type.'
    if 'tracker' in spec.get('group','').lower():
        if 'zero wage' in name.lower():return 'Denominator: matched workers in the tracker sample; numerator: workers with no wage change over 12 months.'
        return 'Growth denominator: hourly wage for the same worker 12 months earlier. Published statistics summarize these individual percentage changes.'
    return ''

def measure(spec,values,source,*,reported=False,unit=None,definition='',release=None):
    values=validate(values,spec['id']);values=values.loc[:values.last_valid_index()]
    quarterly=spec.get('frequency')=='Quarterly'
    if reported:
        rr={h:pd.Series(np.nan,index=values.index) for h in HORIZONS};rr['reported']=values
    elif quarterly:
        if (values.dropna()<=0).any():raise ValueError('Nonpositive growth denominator')
        q=values.reindex(pd.period_range(values.index[0],values.index[-1],freq='Q').asfreq('M'))
        blank=pd.Series(np.nan,index=q.index)
        rr=dict(monthly=blank,annualized=blank,three=((q/q.shift(1))**4-1)*100,six=((q/q.shift(2))**2-1)*100,year=(q/q.shift(4)-1)*100)
    else:
        values=values.reindex(pd.period_range(values.index[0],values.index[-1],freq='M'))
        if (values.dropna()<=0).any():raise ValueError('Nonpositive growth denominator')
        rr=rates(values)
    item=dict(id=spec['id'],name=spec['name'],provider_name=spec['name'],source=source,
        family=spec['group'].split(' · ')[0],group=spec['group'],code=spec.get('code',''),
        measure_type='labor_level' if reported else 'labor_growth',unit=unit or ('percent' if reported else 'percent'),
        level_unit=spec.get('level_unit','Percent'),frequency=spec.get('frequency','Monthly'),
        seasonal_adjustment=spec.get('seasonal_adjustment','NSA'),definition=definition,
        through=str(values.last_valid_index()),_levels=values,_rates=rr)
    basis=percentage_basis(spec,reported)
    if basis:item['definition']+=' '+basis
    if quarterly:item['source_period']=f'{values.index[-1].year} Q{(values.index[-1].month-1)//3+1}'
    if release:item['source_release_date']=release
    if reported:item['horizon']=spec.get('level_unit','Percent')
    return item

def fred_values(raw,catalog):
    if raw.startswith(b'PK'):
        # FRED returns a ZIP of separate native-frequency CSVs for mixed
        # frequencies. Do not resample the entire batch onto one frequency.
        result={}
        with zipfile.ZipFile(BytesIO(raw)) as archive:
            for name in archive.namelist():
                if not name.endswith('.csv'):continue
                blob=archive.read(name);columns=pd.read_csv(BytesIO(blob),nrows=0).columns
                subset=[s for s in catalog if s['code'] in columns]
                if subset:result.update(fred_values(blob,subset))
        if set(result)!={s['id'] for s in catalog}:raise ValueError('FRED ZIP omitted a series')
        return result
    f=pd.read_csv(BytesIO(raw),na_values=['.'])
    if set(f.columns[1:])!={s['code'] for s in catalog}:raise ValueError('FRED batch missing or unexpected columns')
    dates=pd.DatetimeIndex(pd.to_datetime(f.iloc[:,0],errors='raise'))
    if dates.has_duplicates or not dates.is_monotonic_increasing:raise ValueError('FRED dates changed')
    output={};now=observation_month()
    for spec in catalog:
        v=pd.Series(pd.to_numeric(f[spec['code']],errors='raise').to_numpy(),index=dates)
        if spec['frequency']=='Quarterly':
            v=v.dropna();v.index=v.index.to_period('Q').asfreq('M')
        else:
            # Weekly claims use a monthly mean (latest month may be partial).
            v=v.groupby(v.index.to_period('M')).mean()
        cutoff=(now.asfreq('Q')-1).asfreq('M') if spec['code']=='NROU' else now
        output[spec['id']]=validate(v.loc[:cutoff],spec['id'])
    return output

def source_for(spec):
    group=spec['group'];code=spec['code']
    if code=='NROU':return 'CBO · Noncyclical unemployment'
    if code=='SAHMREALTIME':return 'St. Louis Fed · Sahm rule'
    if code in ('ICSA','CCSA'):return 'U.S. Department of Labor · Claims'
    if 'cost index' in group:return 'BLS · Employment cost index'
    if group.startswith('Compensation') or code=='HOANBS':return 'BLS · Productivity and costs'
    if 'distribution' in group:return 'BLS · Usual weekly earnings'
    if code.startswith('JTS'):return 'BLS · JOLTS'
    if 'CPS transitions' in group:return 'BLS · Labor force flows'
    return 'BLS · Employment situation'

def native_unit(spec):
    u=spec['level_unit'].lower()
    if 'percentage point' in u:return 'pp'
    if 'percent' in u or u=='rate':return 'percent'
    if 'thousand' in u:return 'thousands'
    if 'person' in u or 'number' in u:return 'persons'
    if 'week' in u:return 'weeks'
    if 'hour' in u:return 'hours'
    if 'index' in u:return 'index_level'
    return 'number'

def fred_item(spec,values):
    if spec['code'] in ('ICSA','CCSA'):
        values=values/1000
        spec={**spec,'level_unit':'Thousands of persons'}
    if spec['level_unit']=='Rate':spec={**spec,'level_unit':'Percent'}
    reported=spec['kind']=='level'
    desc=spec['name']+'. '+spec['level_unit']+'; '+spec['frequency'].lower()+'. '+('Not seasonally adjusted.' if spec['seasonal_adjustment']=='NSA' else 'Seasonally adjusted.')
    desc+=' Source: https://fred.stlouisfed.org/series/'+spec['code']
    if not reported:desc+=' Chart rates are compounded changes in the published level; quarterly observations are not interpolated.'
    if spec['code'] in ('ICSA','CCSA'):desc+=' Monthly mean of weekly claims, expressed in thousands of people; the latest month may be partial.'
    if spec['code']=='NROU':desc+=' CBO estimate, not directly observed unemployment. Future projections are excluded.'
    if spec['code']=='U6RATE':
        desc='Broad unemployment (U-6): unemployed people, marginally attached workers, and involuntary part-time workers, as a share of the labor force plus marginally attached workers. Seasonally adjusted. Source: https://fred.stlouisfed.org/series/U6RATE'
    item=measure(spec,values,source_for(spec),reported=reported,unit=native_unit(spec) if reported else 'percent',definition=desc)
    if spec['code']=='U6RATE':item['name']='Broad unemployment (U-6)'
    if spec['id']=='awhi' or spec.get('dashboard_only'):item['dashboard_only']=True
    if spec['code'] in ('ICSA','CCSA'):item['partial_month']=True;item['frequency']='Monthly'
    return item

def atlanta_metadata(sheet,label,notes):
    match=re.search(r'\b(3|12)[ -]month moving averages?',notes,re.I)
    smooth='unsmoothed' if 'Non-smoothed' in label else ((match[1] if match else '12' if sheet=='Overall 12ma' else '3')+'-month moving average')
    name='Wage Growth Tracker: '+label+(' (12-month moving average)' if smooth.startswith('12-') else ' (alternative)' if sheet=='Alternative WGT' else '')
    definition='Atlanta Fed Wage Growth Tracker. '+smooth+' of individual 12-month nominal wage changes; median unless explicitly labeled mean, trimmed mean, percentile, or zero-change share. This is already a growth rate and is never compounded again. Source: '+ATLANTA_PAGE
    return dict(name=name,provider_name=name,horizon=smooth+' \u00b7 '+('zero-change share' if 'zero wage' in label else '12-month wage change'),definition=definition)

def parse_atlanta(raw):
    workbook=pd.ExcelFile(BytesIO(raw));items=[]
    header=pd.read_excel(workbook,sheet_name='data_overall',header=None,nrows=1)
    stamps=[v.date().isoformat() for v in header.iloc[0] if isinstance(v,(datetime,pd.Timestamp)) and v.year>1990]
    sheets=['data_overall','data_chart2','Race','Education','Age','Sex','Occupation','Industry','Census Divisions','Full-Time or Part-Time','Job Switcher','MSA or non-MSA','Average Wage Quartile','Paid Hourly','Overall 12ma','Alternative WGT']
    for sheet in sheets:
        f=pd.read_excel(workbook,sheet_name=sheet,header=None)
        start=next(i for i,v in enumerate(f.iloc[:,0]) if isinstance(v,(datetime,pd.Timestamp)))
        header=f.iloc[start-1];body=f.iloc[start:];valid=body.iloc[:,0].map(lambda v:isinstance(v,(datetime,pd.Timestamp)))
        body=body.loc[valid];dates=pd.PeriodIndex(pd.to_datetime(body.iloc[:,0]),freq='M')
        group='Wages · Atlanta tracker' if sheet.startswith('data_') or sheet=='WGT_1983' else 'Wages · Atlanta tracker: '+sheet
        for col in range(1,f.shape[1]):
            label=str(header[col])
            if label=='Recession' or label=='nan' or label=='Overall' and sheet!='data_overall' or 'zero wage changes' in label.lower() or 'from 1983' in label.lower():continue
            slug=re.sub('[^a-z0-9]+','_',sheet.lower()+'_'+label.lower()).strip('_')
            from openpyxl.utils.datetime import to_excel
            numeric=body.iloc[:,col].map(lambda v: np.nan if str(v)=='.' else to_excel(v) if isinstance(v,(datetime,pd.Timestamp)) and v.year==1900 else v)
            values=pd.Series(pd.to_numeric(numeric,errors='raise').to_numpy(),index=dates)
            if values.dropna().empty:continue
            metadata=atlanta_metadata(sheet,label,' '.join(str(v) for v in f.iloc[:start-1].to_numpy().flat))
            spec=dict(id='wgt_'+slug,name=metadata['name'],group=group,frequency='Monthly',level_unit='Percent',seasonal_adjustment='NSA',code=sheet+': '+label)
            item=measure(spec,values,'Atlanta Fed · Wage Growth Tracker',reported=True,definition=metadata['definition'])
            item.update({key:value for key,value in metadata.items() if key!='definition'})
            if len(stamps)==1:item['_release']=dict(date=stamps[0],period=item['through'],kind='Workbook updated',url=ATLANTA_PAGE)
            items.append(item)
    if len({s['id'] for s in items})!=len(items):raise ValueError('Duplicate Atlanta series')
    return items

def qpc_workbook(raw,url):
    book=pd.ExcelFile(BytesIO(raw));items=[];table=None
    for sheet in book.sheet_names:
        f=pd.read_excel(book,sheet_name=sheet,header=None)
        cells=f.astype(str)
        hits=np.argwhere(cells.apply(lambda col:col.str.replace(r'\s+',' ',regex=True).str.strip().str.match(r'^Insufficient supply of labor(?:\s*\d/?|\s*)$',case=False)).to_numpy())
        if len(hits):table=f;header,col=hits[0];break
    if table is None:raise ValueError('Census labor-shortage header changed: '+url)
    title=' '.join(str(v) for v in table.iloc[:4,0]);match=re.search(r'(20\d{2})\s+Quarter\s+([1-4])',title,re.I)
    if match:year,quarter=match[1],match[2]
    else:
        match=re.search(r'(First|Second|Third|Fourth)\s+Quarter\s+(20\d{2})',title,re.I)
        if not match:raise ValueError('Census quarter not identified: '+url)
        year,quarter=match[2],str(['first','second','third','fourth'].index(match[1].lower())+1)
    period=pd.Period(f'{year}Q{quarter}',freq='Q').asfreq('M')
    if period>pd.Period(datetime.now(timezone.utc).strftime('%Y-%m'),freq='M'):raise ValueError('Future Census quarter')
    if col==0:
        # Earlier releases transpose reasons and NAICS industries.
        if 'all manufacturing' not in ' '.join(table.iloc[:header,1].astype(str)).lower():raise ValueError('Census transposed column changed')
        value,se=float(table.iloc[header,1]),float(table.iloc[header,2])
        if not 0<=value<=100 or not 0<=se<=100:raise ValueError('Invalid Census share/SE')
        return period,value,se,url
    for _,row in table.iloc[header+2:].iterrows():
        if str(row.iloc[0]).strip()!='31-33':continue
        value=float(row.iloc[col]);se=float(row.iloc[col+1])
        if not 0<=value<=100 or not 0<=se<=100:raise ValueError('Invalid Census shortage share/SE')
        # Denominator is plants reporting at least one reason for operating
        # below full production capability, not all U.S. businesses.
        return period,value,se,url
    raise ValueError('Census all-manufacturing row changed')

def parse_adp(raw):
    with zipfile.ZipFile(BytesIO(raw)) as archive:
        frame=pd.read_csv(archive.open('ADP_PAY_history.csv'))
    if not {'Date','Median Change %','Aggregation Group','Category','Pay Type'}<=set(frame):raise ValueError('ADP history schema changed')
    items=[]
    for (group,category,pay),f in frame.groupby(['Aggregation Group','Category','Pay Type'],sort=True):
        if group=='metro_area':continue # National dashboard, not local wage comparisons.
        dates=pd.PeriodIndex(pd.to_datetime(f.Date,errors='raise'),freq='M')
        values=pd.Series(pd.to_numeric(f['Median Change %'],errors='raise').to_numpy(),index=dates).sort_index()
        slug=re.sub('[^a-z0-9]+','_',f'{group}_{category}_{pay}'.lower()).strip('_')
        spec=dict(id='adp_'+slug,name='ADP Pay Insights: '+category+' ('+pay+' pay)',group='Wages · ADP: '+group.replace('_',' '),frequency='Monthly',level_unit='Percent',seasonal_adjustment='NSA',code='ADP_PAY_history: '+group+'/'+category+'/'+pay)
        item=measure(spec,values,'ADP · Pay Insights',reported=True,definition='ADP Pay Insights median 12-month change in '+pay+' pay. Private employers using ADP payroll services; not the BLS household or establishment survey. Published wage-growth rate, not compounded again. Data © Automatic Data Processing, Inc. (ADP); provided for general informational, noncommercial research use. Source: '+ADP_PAGE)
        item['horizon']='12-month '+pay+' pay change';item['benchmark_unavailable']=True;items.append(item)
    return items

def parse_indeed(country,sector):
    national=pd.read_csv(BytesIO(country));industries=pd.read_csv(BytesIO(sector));items=[]
    for f in (national,industries):
        if not {'jobcountry','month','posted_wage_growth_yoy','posted_wage_growth_yoy_3moavg'}<=set(f):raise ValueError('Indeed schema changed')
    national=national.loc[national.jobcountry=='US'].copy();national['sector']='Overall'
    f=pd.concat([national,industries.loc[industries.jobcountry=='US']],ignore_index=True)
    for label,subset in f.groupby('sector',sort=True):
        for field,smooth in [('posted_wage_growth_yoy','monthly'),('posted_wage_growth_yoy_3moavg','3-month average')]:
            dates=pd.PeriodIndex(pd.to_datetime(subset.month,format='%b-%y',errors='raise'),freq='M')
            values=pd.Series(pd.to_numeric(subset[field],errors='raise').to_numpy()*100,index=dates).sort_index()
            slug=re.sub('[^a-z0-9]+','_',label.lower())+('_3ma' if smooth!='monthly' else '')
            spec=dict(id='indeed_'+slug,name='Indeed Wage Tracker: '+label+' ('+smooth+')',group='Wages · Indeed posted wages',frequency='Monthly',level_unit='Percent',seasonal_adjustment='NSA',code='Indeed '+field+': US/'+label)
            item=measure(spec,values,'Indeed · Wage Tracker',reported=True,definition='Indeed Hiring Lab Wage Tracker. U.S. year-over-year advertised wage growth, controlling for job titles, regions and salary type. Published fractions converted to percent; not compounded again. Job postings, not the pay of all employed workers. Source: https://github.com/hiring-lab/indeed-wage-tracker')
            item['horizon']='12-month posted wage change · '+smooth
            # The series starts in 2019; do not color against a misleading
            # one-year fragment of the requested 2016–2019 reference period.
            item['benchmark_unavailable']=True;items.append(item)
    return items

def qpc_updates(previous,get):
    prior=next((s for s in previous.get('series',[]) if s['id']=='census_labor_shortage'),None)
    rows=dict(previous.get('census_observations',{}));now=datetime.now(timezone.utc)
    # Discover published filenames rather than treating a missing future file
    # as an error. Each run refreshes the full available history for revisions.
    listing=get(CENSUS_PAGE).decode(errors='replace')
    pages=sorted(set(re.findall(r'(?:https://www.census.gov)?(/data/tables/20\d{2}/econ/qpc/qpc-quarterly-tables.html)',listing)))
    pages=[urljoin(CENSUS_PAGE,p) for p in pages if int(re.search(r'/tables/(\d{4})',p)[1])>=2016]
    if not pages:raise ValueError('Census annual index changed')
    def yearlinks(url):
        raw=get(url).decode(errors='replace')
        return list(dict.fromkeys(urljoin(url,u) for u in re.findall(r'href=["\']([^"\']+\.xlsx?)',raw,re.I) if 'qpc' in u.lower()))
    links=[]
    for result in ThreadPoolExecutor(4).map(yearlinks,pages):links.extend(result)
    if not links:raise ValueError('Census workbook index changed')
    def parse(url):return qpc_workbook(get(url),url)
    for period,value,se,url in ThreadPoolExecutor(5).map(parse,links):rows[str(period)]=dict(value=value,standard_error=se,url=url)
    values=pd.Series({pd.Period(k,freq='M'):v['value'] for k,v in rows.items()},dtype=float).sort_index()
    spec=dict(id='census_labor_shortage',name='Insufficient supply of labor: All Manufacturing',group='Shortages · Census',frequency='Quarterly',level_unit='Percent',seasonal_adjustment='NSA',code='QPC Table 3b, NAICS 31–33')
    item=measure(spec,values,'Census · Plant capacity',reported=True,definition='Census Quarterly Survey of Plant Capacity Utilization, Table 3b. Weighted percent of manufacturing plants reporting insufficient labor, among plants reporting at least one reason for operating below full production capability. Not all businesses or all plants. Not seasonally adjusted. Quarterly observations only. Standard errors and original workbook links are in the Excel download. Source: '+CENSUS_PAGE)
    return item,rows

def cps_transition_rates(items):
    # Each row of the CPS matrix describes the same starting population.
    origins = (
        ('employed', ('lns17000000', 'lns17400000', 'lns17800000')),
        ('unemployed', ('lns17100000', 'lns17500000', 'lns17900000')),
        ('not in the labor force', ('lns17200000', 'lns17600000', 'lns18000000')),
    )
    by_id = {item['id']: item for item in items}
    output = []
    for origin, ids in origins:
        if not all(key in by_id for key in ids):
            continue
        counts = pd.concat({key: by_id[key]['_levels'] for key in ids}, axis=1)
        counts = counts.where(counts.ge(0))
        total = counts.sum(axis=1, min_count=len(ids))
        percentages = counts.div(total.where(total.gt(0)), axis=0) * 100
        for key, (destination, _) in zip(ids, origins):
            values = percentages[key]
            if not values.notna().any():
                continue
            name = f'CPS transition rate: {origin.capitalize()} to {destination}'
            if key == 'lns17100000':
                name = 'Job finding rate (unemployed to employed)'
            spec = dict(id=key+'_rate', name=name, group='Flows · CPS transition rates',
                        frequency='Monthly', level_unit='Percent', seasonal_adjustment='SA')
            definition = (
                f'Share of people who were {origin} in the previous month and are {destination} in the current month. '
                'The denominator sums all three BLS CPS flows from the same previous-month status. '
                'Calculated from seasonally adjusted counts for people with a status in both months. '
                'Months with any missing component or a zero denominator are blank. '
                'Source: https://www.bls.gov/cps/cps_flows.htm'
            )
            item = measure(spec, values, 'Dashboard calculations · BLS',
                           reported=True, unit='percent', definition=definition)
            item['dashboard_only'] = True
            output.append(item)
    return output


def derived(items):
    by={s['id']:s for s in items};output=[]
    def make(key,name,values,group,unit,definition,quarterly=False):
        spec=dict(id=key,name=name,group=group,frequency='Quarterly' if quarterly else 'Monthly',level_unit={'percent':'Percent','pp':'Percentage points','ratio':'Vacancies per unemployed person','per_1000':'Claims per 1,000 payroll jobs','thousands':'Thousands of persons'}[unit],seasonal_adjustment='SA')
        item=measure(spec,values,'Dashboard calculations · BLS'+(' / CBO' if 'gap' in key else ''),reported=True,unit=unit,definition=definition)
        if key=='initial_claims_per_1000':item['dashboard_only']=True
        output.append(item)
    if {'jtsjol','unemploy'}<=by.keys():
        make('vacancy_unemployment','Job openings per unemployed person',by['jtsjol']['_levels']/by['unemploy']['_levels'],'Vacancies · Tightness','ratio','BLS JOLTS total nonfarm job openings divided by CPS unemployment; both in thousands, same month only. No forward filling. JOLTS and household survey populations differ.')
    if {'icsa','payems'}<=by.keys():
        make('initial_claims_per_1000','Initial claims per 1,000 payroll jobs',by['icsa']['_levels']/by['payems']['_levels']*1000,
             'Unemployment · Claims','per_1000','Monthly average of weekly initial claims divided by total nonfarm payroll jobs in the same month, times 1,000.')
    if {'unrate','nrou'}<=by.keys():
        u=by['unrate']['_levels'];q=u.groupby(u.index.asfreq('Q'));means=q.mean();counts=q.count();means[counts!=3]=np.nan;means.index=means.index.asfreq('M')
        make('unemployment_gap','Unemployment gap (U − CBO noncyclical rate)',means-by['nrou']['_levels'],'Unemployment · Gap','pp','Quarterly average of BLS unemployment rate minus CBO noncyclical unemployment rate, in percentage points. Positive means more unemployment than the CBO benchmark. Only complete three-month quarters; missing months are not interpolated. CBO benchmark is estimated, not observed.',True)
    payrolls=[s['id'] for s in items if s.get('group') in ['Employment · Payrolls','Employment · Payroll levels']]
    household=['ce16ov','lns12500000','lns12600000']
    for key in payrolls+household:
        if key in by:
            s=by[key];v=s['_levels'].reindex(pd.period_range(s['_levels'].index[0],s['_levels'].index[-1],freq='M'))
            make(key+'_change',s['name']+' · Monthly change',v.diff(),'Employment · Monthly job changes' if key not in household else 'Employment · Household survey','thousands','First difference of the published seasonally adjusted employment level, in thousands. No interpolation. '+('Household-survey employment counts people, not payroll jobs.' if key in household else 'Establishment-survey payroll jobs; revisions and annual benchmarks incorporated.'))
    return output + cps_transition_rates(items)

def weather_adjusted_payrolls(get):
    table=pd.read_excel(BytesIO(get(WEATHER_XLSX)),sheet_name='Data')
    months=table['Time'].str.strip().str.replace('.','',regex=False).str.replace('Sept ','Sep ',regex=False)
    dates=pd.to_datetime(months,format='%b %Y').dt.to_period('M')
    effect='Weather effect on employment change (thousands; Regional-Heterogeneity Model)'
    # The workbook posts the official change and the weather effect separately.
    values=pd.Series((pd.to_numeric(table['Official BLS'])-pd.to_numeric(table[effect])).round(0).to_numpy(),
                     index=pd.PeriodIndex(dates))
    spec=dict(id='sf_fed_weather_payrolls',name='Weather-Adjusted Employment Change (SF Fed)',
              group='Employment · Monthly job changes',level_unit='Thousands of jobs',seasonal_adjustment='SA')
    release=None
    try:
        body=text(get(WEATHER_PAGE).decode(errors='replace'))
        stamp=re.search(r'\bUpdated\s+(\d{1,2}/\d{1,2}/\d{4})',body)
        section=body.split('Weather-Adjusted Change in Total Nonfarm Employment',1)[-1].split('Sources',1)[0]
        rows=re.findall(r'\b([A-Z][a-z]{2}) (\d{4}) [−+\-\d,]+ [−+\-\d,]+ ([−+\-\d,]+)(?=\s|$)',section)
        if stamp and rows:
            posted=datetime.strptime(stamp[1],'%m/%d/%Y').date()
            published=pd.Series({pd.Period(f'{month} {year}',freq='M'):int(value.replace(',','').replace('−','-'))
                                 for month,year,value in rows},dtype=float)
            latest=published.index.max()
            if latest>=values.last_valid_index() and latest<=pd.Period(posted,freq='M') and posted<=pd.Timestamp.now(tz='America/New_York').date():
                # The table gives the official rounded readings for recent months.
                values=published.combine_first(values).sort_index()
                release=dict(date=posted.isoformat(),period=str(latest),kind='Updated',url=WEATHER_PAGE)
    except (OSError,ValueError):
        pass
    item=measure(spec,values,WEATHER_SOURCE,reported=True,unit='thousands',
                 definition='Seasonally adjusted total nonfarm payroll change less the estimated effect of unusual weather. Uses the SF Fed regional model. Source: '+WEATHER_PAGE)
    if release:item['_release']=release
    item['dashboard_only']=True
    return item

def publish(content):
    raw=(json.dumps(content,separators=(',',':'),allow_nan=False)+'\n').encode();version=hashlib.sha256(raw).hexdigest()[:16]
    content=public_labor_snapshot(content)
    frame=pd.DataFrame({'date':content['dates'],**{s['id']+'_'+h:v for s in content['series'] for h,v in s['rates'].items() if h=='reported' or 'reported' not in s['rates']}})
    book=BytesIO()
    with pd.ExcelWriter(book,engine='openpyxl') as writer:
        frame.to_excel(writer,sheet_name='Labor market',index=False)
        pd.DataFrame({'date':content['dates'],**{s['id']:s['levels'] for s in content['series']}}).to_excel(writer,sheet_name='Series levels',index=False)
        pd.DataFrame([{k:v for k,v in s.items() if k not in ('rates','levels')} for s in content['series']]).to_excel(writer,sheet_name='Definitions',index=False)
        pd.DataFrame([dict(source=k,**v) for k,v in content['source_releases'].items()]).to_excel(writer,sheet_name='Source dates',index=False)
        pd.DataFrame([dict(series_id=k,**v) for k,v in content.get('series_releases',{}).items()]).to_excel(writer,sheet_name='Series update dates',index=False)
        pd.DataFrame([dict(date=k,**v) for k,v in content['census_observations'].items()]).to_excel(writer,sheet_name='Census shortage survey',index=False)
        for ws in writer.sheets.values():ws.freeze_panes='B2';ws.column_dimensions['A'].width=24
    for name,value in [('labor-data.json',raw),('labor.csv',frame.to_csv(index=False,float_format='%.6f').encode()),('labor.xlsx',book.getvalue()),('labor-manifest.json',(json.dumps(dict(version=version,bea_through=content['bea_through'],latest_month=content['latest_month']))+'\n').encode())]:
        temp=ROOT/(name+'.tmp');temp.write_bytes(value);temp.replace(ROOT/name)


def parse_caldara_labor(raw):
    original=parse_shortages(raw,[LABOR_SHORTAGE])[0]
    spec=dict(id=original['id'],name=original['name'],group='Shortages · News-based',frequency='Monthly',level_unit='Index',seasonal_adjustment='NSA',code=original['code'])
    return [measure(spec,original['_levels'],original['source'],reported=True,unit='index_level',definition=original['definition'])]


def parse_barnichon_hwi(raw):
    lines=raw.decode('utf-8-sig').splitlines()
    header=next(i for i,line in enumerate(lines) if line.split()==['Date','composite','HWI'])
    rows=[line.split() for line in lines[header+1:] if line.strip()]
    dates=pd.to_datetime([date for date,_ in rows],format='%YM%m').to_period('M')
    if not len(dates) or dates[0]!=pd.Period('1951-01') or not dates.equals(pd.period_range(dates[0],dates[-1],freq='M')):
        raise ValueError('Unexpected coverage in the Barnichon HWI file')
    values=pd.Series([float(value) for _,value in rows],index=dates)
    spec=dict(id='barnichon_hwi',name='Barnichon Composite Help-Wanted Index',group='Vacancies · Help-wanted advertising',
        level_unit='Index',seasonal_adjustment='As published')
    item=measure(spec,values,'Barnichon (2010)',reported=True,unit='index_level',
        definition='Historical U.S. index of print and online help-wanted advertising. Régis Barnichon (2010), “Building a composite Help-Wanted Index,” Economics Letters 109(3), 175–178.')
    return {**item,'source_url':BARNICHON_HWI_PAPER,'historical_start':str(dates[0])}


def parse_indeed_postings(raw):
    data=pd.read_csv(BytesIO(raw))
    total=data.loc[(data['jobcountry']=='US') & (data['variable']=='total postings')]
    dates=pd.DatetimeIndex(pd.to_datetime(total['date'],format='%Y-%m-%d'))
    if not len(dates) or not dates.equals(pd.date_range(dates[0],dates[-1],freq='D')):
        raise ValueError('Missing, duplicate or unordered dates in Indeed total job postings')
    daily=pd.Series(pd.to_numeric(total['indeed_job_postings_index_SA']).to_numpy(),index=dates)
    if not np.isfinite(daily).all():
        raise ValueError('Invalid values in Indeed total job postings')
    values=daily.groupby(dates.to_period('M')).mean()
    spec=dict(id='job_postings_indeed',name='Indeed U.S. Job Postings Index',group='Vacancies · Help-wanted advertising',
        level_unit='Index (Feb. 1, 2020 = 100)',seasonal_adjustment='SA')
    item=measure(spec,values,'Indeed Hiring Lab',reported=True,unit='index_level',
        definition='Monthly average of the daily seasonally adjusted U.S. total job postings index on Indeed. The latest month can be partial. February 1, 2020 = 100.')
    return {**item,'source_url':INDEED_POSTINGS_PAGE,'source_license':'https://creativecommons.org/licenses/by/4.0/',
        'source_as_of':dates[-1].date().isoformat(),'partial_month':not dates[-1].is_month_end,'benchmark_unavailable':True}


def run(cache=None):
    download=DownloadBudget(fetch)
    previous=json.loads((ROOT/'labor-data.json').read_text()) if (ROOT/'labor-data.json').exists() else {}
    catalog=json.loads((ROOT/'automation/labor-catalog.json').read_text());errors=[]
    def get(url):
        path=Path(cache)/(hashlib.sha256(url.encode()).hexdigest()+'.bin') if cache else None
        if path and path.exists():return path.read_bytes()
        result=download(url)
        if path:path.parent.mkdir(exist_ok=True,parents=True);path.write_bytes(result)
        return result
    gathered={s['id']:{**s,'_levels':pd.Series(s['levels'],index=pd.PeriodIndex(previous['dates'],freq='M'),dtype=float),'_rates':{k:pd.Series(v,index=pd.PeriodIndex(previous['dates'],freq='M'),dtype=float) for k,v in s['rates'].items()}} for s in previous.get('series',[]) if '(DISCONTINUED)' not in s['name'] and s['id'] not in EXCLUDED_ATLANTA}
    direct_releases={}
    for key in ('icsa','ccsa'):
        if key in gathered and gathered[key].get('unit')=='persons':
            gathered[key]=fred_item(next(s for s in catalog if s['id']==key),gathered[key]['_levels'])
    if 'nrou' in gathered and gathered['nrou']['through']>str((observation_month().asfreq('Q')-1).asfreq('M')):
        del gathered['nrou'] # Never preserve a previously included projected quarter.
    def batch(specs):
        direct=[s for s in specs if bls_id(s['code'])]
        other=[s for s in specs if not bls_id(s['code'])]
        values={}
        if direct:
            try:values=refresh_bls(direct,previous,lambda ids:bls_request(ids,fetch))
            except (OSError,ValueError):
                if not os.environ.get('FRED_API_KEY'):raise
                print('BLS batch unavailable; using official keyed FRED observations.',flush=True)
                values=fred_values(get('https://fred.stlouisfed.org/graph/fredgraph.csv?id='+','.join(s['code'] for s in direct)),direct)
        if other:
            from cbo_economic import csv as cbo_csv
            for spec in other:
                if spec['code']=='NROU':
                    raw,meta=cbo_csv('NROU',get);values.update(fred_values(raw,[spec]))
                    direct_releases[spec['id']]=dict(date=meta['updated'],url=meta['url'],kind=meta['kind'],period=str(values[spec['id']].last_valid_index()))
                elif spec['code'] in ('ICSA','CCSA'):
                    continue # One independent DOL task refreshes both claims series.
                else:
                    url='https://fred.stlouisfed.org/graph/fredgraph.csv?id='+spec['code']
                    values.update(fred_values(get(url),[spec]))
        items=[]
        for s in specs:
            if s['kind']=='deflator' or s['id'] not in values:continue
            item=fred_item(s,values[s['id']])
            if bls_id(s['code']):
                url='https://data.bls.gov/timeseries/'+bls_id(s['code'])
                item['definition']=item['definition'].replace('https://fred.stlouisfed.org/series/'+s['code'],url)
                item['source_url']=url
            if s['id'] in direct_releases:
                item['_release']=direct_releases[s['id']]
                item['source_url']=direct_releases[s['id']]['url']
                item['definition']=item['definition'].replace('https://fred.stlouisfed.org/series/'+s['code'],item['source_url'])
            items.append(item)
        return items,values
    bls_catalog=[s for s in catalog if bls_id(s['code'])]
    fred_catalog=[s for s in catalog if not bls_id(s['code'])]
    batches=[bls_catalog[i:i+20] for i in range(0,len(bls_catalog),20)]+[[s] for s in fred_catalog if s['code'] not in ('ICSA','CCSA')]
    def safe(task):
        label,fn=task
        try:return label,fn(),None
        except Exception as exc:return label,None,str(exc)
    tasks=[('FRED '+','.join(s['code'] for s in chunk),lambda chunk=chunk:batch(chunk)) for chunk in batches]
    def claims():
        from dol_claims import refresh
        values,records=refresh(previous,get)
        return [{**fred_item(s,values[s['id']]),'_release':records[s['id']], 'source_url':records[s['id']]['url']}
                for s in catalog if s['code'] in ('ICSA','CCSA')]
    tasks.append(('DOL weekly claims',claims))
    tasks.append(('Atlanta wage tracker',lambda:parse_atlanta(get(ATLANTA))))
    tasks.append(('Census labor shortages',lambda:qpc_updates(previous,get)))
    tasks.append(('Caldara labor shortages',lambda:parse_caldara_labor(get(SHORTAGE_URL))))
    tasks.append(('SF Fed weather-adjusted payrolls',lambda:[weather_adjusted_payrolls(get)]))
    tasks.append(('Barnichon Help-Wanted Index',lambda:[parse_barnichon_hwi(get(BARNICHON_HWI_URL))]))
    tasks.append(('Indeed job postings',lambda:[parse_indeed_postings(get(INDEED_POSTINGS_URL))]))
    def adp():
        metadata=json.loads(get(ADP_JSON));link=urljoin(ADP_PAGE,metadata['reportDownloadLink'])
        values=parse_adp(get(link));stamp=re.search(r'/us_wage/(\d{8})/',metadata['reportDownloadLink'])[1]
        at=datetime.strptime(stamp,'%Y%m%d').date().isoformat()
        period=datetime.strptime(str(metadata['reportMonth'])+' '+str(metadata['reportYear']),'%B %Y').strftime('%Y-%m')
        for s in values:
            if s['through']!=period:raise ValueError('ADP history and release metadata differ')
            s['_release']=dict(date=at,period=period,kind='Released',url=ADP_PAGE)
        return values
    tasks.append(('ADP pay',adp))
    def indeed():
        blobs=[];records=[]
        for filename in ['posted-wage-growth-by-country.csv','posted-wage-growth-by-sector.csv']:
            url='https://api.github.com/repos/hiring-lab/indeed-wage-tracker/commits?path='+filename+'&per_page=1'
            try:
                commit=json.loads(get(url))[0];sha=commit['sha']
                # Pin the observations to the commit whose date is displayed.
                blob=get('https://raw.githubusercontent.com/hiring-lab/indeed-wage-tracker/'+sha+'/'+filename)
                records.append(dict(date=commit['commit']['committer']['date'][:10],kind='Data updated',url='https://github.com/hiring-lab/indeed-wage-tracker/commit/'+sha))
            except Exception:
                blob=get(INDEED+filename);records.append(None)
            blobs.append(blob)
        values=parse_indeed(*blobs)
        for s in values:
            candidate=records[0 if s['id'].startswith('indeed_overall') else 1]
            s['_release']={**candidate,'period':s['through']} if candidate else False
        return values
    tasks.append(('Indeed posted wages',indeed))
    census=previous.get('census_observations',{});all_values={}
    for label,result,error in ThreadPoolExecutor(5).map(safe,tasks):
        if error:errors.append(label+': '+error);continue
        if label.startswith('FRED '):candidates,values=result;all_values.update(values)
        elif label.startswith('Census'):item,census=result;candidates=[item]
        else:candidates=result
        for s in candidates:
            if s['id'] in gathered and s['through']<gathered[s['id']]['through']:errors.append('Source regressed: '+s['id']);continue
            gathered[s['id']]=s
    # Rebuild derived observations from the accepted source histories, never
    # from ratios of different reference months or stale derived output.
    for key,deflator in [('ces0500000003','cpiaucsl'),('ces0500000011','cpiaucsl'),('ahetpi','cwsr0000sa0'),('ces0500000030','cwsr0000sa0')]:
        if key not in gathered or deflator not in all_values:continue
        original=gathered[key];values=original['_levels']/all_values[deflator]*100
        spec=dict(id='real_'+key,name='Real '+original['name']+' (CPI-adjusted)',group='Wages · Real earnings',frequency='Monthly',level_unit='1982–84 dollars',seasonal_adjustment='SA')
        gathered[spec['id']]=measure(spec,values,'Dashboard calculations · BLS',definition='Published average earnings divided by '+('CPI-U' if deflator=='cpiaucsl' else 'CPI-W')+' and multiplied by 100. Dashboard estimate in 1982–84 dollars, not an independently published BLS real-earnings series. Missing CPI months remain blank.')
    for s in derived(list(gathered.values())):gathered[s['id']]=s
    required={'unrate','payems','ce16ov','jtsqur','jtsjor','eciwag','ulcnfb','census_labor_shortage','shortage_labor'}
    if not required<=gathered.keys():raise RuntimeError('Missing required sources: '+str(required-gathered.keys())+'; '+'; '.join(errors))
    groups={}
    # Catalog order is authoritative; put additions and derived series after
    # their existing family, without dropping validated delayed sources.
    dates=pd.period_range(min(s['_levels'].first_valid_index() for s in gathered.values()),max(s['_levels'].last_valid_index() for s in gathered.values()),freq='M')
    items=[]
    for s in gathered.values():
        item={k:v for k,v in s.items() if not k.startswith('_') and k not in ('rates','levels')}
        # Retain full source precision so a failed-source retry can reconstruct
        # derived gaps/ratios without cumulative round-trip rounding drift.
        item['levels']=[float(v) if pd.notna(v) else None for v in s['_levels'].reindex(dates)]
        item['rates']={h:clean(v.reindex(dates)) for h,v in s['_rates'].items()}
        if 'reported' in item['rates']:item['rates']['reported']=item['levels'][:]
        items.append(item)
    family_order={name:i for i,name in enumerate(['Wages','Compensation & unit labor costs','Employment','Unemployment','Vacancies','Flows','Shortages'])}
    group_order={s['group']:i for i,s in reversed(list(enumerate(items)))}
    items.sort(key=lambda s:(family_order.get(s['family'],99),group_order[s['group']]))
    for item in items:groups.setdefault(item['group'],[]).append(item['id'])
    # Verify source posting dates against the exact reference month downloaded.
    def metadata(s):
        if not s.get('code') or s['code'] not in {v['code'] for v in catalog}:return None
        url='https://fred.stlouisfed.org/series/'+s['code']
        if os.environ.get('FRED_API_KEY'):
            from fred_download import series_metadata
            record=series_metadata(s['code'])
            at=record['last_updated'][:10];end=record['observation_end'][:7]
        else:
            raw=get(url).decode(errors='replace')
            at=day(text(re.search(r'class="series-meta-updated-date">([^<]+)',raw)[1]))
            end=re.search(r'id="coed" value="(\d{4}-\d{2})-\d{2}"',raw)[1]
        if s['frequency']=='Quarterly':end=str(pd.Period(end,freq='M').asfreq('Q').asfreq('M'))
        if end!=s['through'] and not(s['code']=='NROU' and end>=s['through']):return None
        return dict(date=at,period=s.get('source_period',s['through']),kind='FRED updated',url=url)
    def bls_release(source,s):
        aliases={'BLS · Employment situation':'empsit','BLS · Employment cost index':'eci','BLS · Usual weekly earnings':'wkyeng','BLS · Productivity and costs':'prod2','BLS · JOLTS':'jolts','BLS · Labor force flows':'empsit'}
        if source not in aliases:return None
        url='https://www.bls.gov/news.release/'+aliases[source]+'.nr0.htm'
        body=text(get(url).decode(errors='replace'));start=re.search(r'(?:Transmission|embargoed)',body,re.I)
        if not start:raise ValueError('BLS publication header unavailable')
        header=body[start.start():start.start()+2500]
        stamp=re.search(r'([A-Za-z]+\s+\d{1,2},\s+20\d{2})',header)
        if not stamp:raise ValueError('BLS release date unavailable')
        at=day(stamp[1]);p=pd.Period(s['through'],freq='M')
        month=p.strftime('%B')+r'\s+'+str(p.year)
        quarter=['First','Second','Third','Fourth'][(p.month-1)//3]+r'\s+Quarter\s+'+str(p.year)
        if not re.search(quarter if s['frequency']=='Quarterly' and aliases[source] not in ['eci'] else month,header,re.I):raise ValueError('BLS report period mismatch')
        if at>pd.Timestamp.now(tz='America/New_York').date().isoformat():raise ValueError('Future BLS release')
        return dict(date=at,period=s.get('source_period',s['through']),kind='Released',url=url)
    releases={};sources={}
    for s in items:sources.setdefault(s['source'],[]).append(s)
    def release_task(pair):
        source,members=pair;periods={s.get('source_period',s['through']) for s in members}
        try:
            if source==WEATHER_SOURCE and gathered[members[0]['id']].get('_release'):
                return source,gathered[members[0]['id']]['_release']
            if source=='Caldara, Iacoviello & Yu · Shortages':
                body=text(get(SHORTAGE_PAGE).decode(errors='replace'))
                at=day(re.search(r'Last updated:\s*([A-Za-z]+\s+\d{1,2},\s+\d{4})',body)[1])
                period=max(s['through'] for s in members)
                if (pd.Period(at,freq='M')-1).strftime('%Y-%m')!=period:raise ValueError('Shortage update month does not match reference period')
                return source,dict(date=at,period=period,kind='Updated',url=SHORTAGE_PAGE)
            if source=='Atlanta Fed · Wage Growth Tracker':
                raw=get(ATLANTA_PAGE).decode(errors='replace');at=day(re.search(r'Updated:\s*([A-Za-z]+\s+\d{1,2},\s+\d{4})',text(raw))[1])
                # A page timestamp is a source update, only attached if it is
                # at least as recent as all observation periods downloaded.
                if at[:7]<max(s['through'] for s in members):return source,None
                return source,dict(date=at,period=members[0]['through'],kind='Updated',url=ATLANTA_PAGE)
            if source=='ADP · Pay Insights':
                meta=json.loads(get(ADP_JSON));stamp=re.search(r'/us_wage/(\d{8})/',meta['reportDownloadLink'])[1]
                at=datetime.strptime(stamp,'%Y%m%d').date().isoformat()
                period=datetime.strptime(str(meta['reportMonth'])+' '+str(meta['reportYear']),'%B %Y').strftime('%Y-%m')
                if periods!={period}:raise ValueError('ADP report period mismatch')
                return source,dict(date=at,period=period,kind='Released',url=ADP_PAGE)
            if source=='Census · Plant capacity':
                period=max(s['through'] for s in members);year=period[:4];url=f'https://www.census.gov/data/tables/{year}/econ/qpc/qpc-quarterly-tables.html'
                raw=text(get(url).decode(errors='replace'));stamp=re.search(r'Page Last Revised\s*-\s*([A-Za-z]+\s+\d{1,2},\s+\d{4})',raw)
                if not stamp:return source,None
                at=day(stamp[1])
                if at[:7]<period:return source,None
                return source,dict(date=at,period=members[0].get('source_period',period),kind='Page updated',url=url)
            try:
                original=bls_release(source,members[0])
                if original and periods=={original['period']}:return source,original
            except Exception:pass # Explicitly label the verified FRED fallback.
            candidates=[metadata(s) for s in members[:1]]
            candidate=candidates[0]
            if candidate and periods=={candidate['period']}:return source,candidate
        except Exception:pass
        prior=previous.get('source_releases',{}).get(source)
        return source,prior if prior and periods=={prior['period']} else None
    for source,value in ThreadPoolExecutor(5).map(release_task,sources.items()):
        if value:releases[source]=value
    series_releases={}
    def verified_prior(s):
        return unchanged_release(previous,content_dates,s)
    content_dates=dates.astype(str).tolist()
    catalog_codes={s['code'] for s in catalog}
    def series_release(s):
        period=s.get('source_period',s['through'])
        if gathered[s['id']].get('_release') is False:return s['id'],verified_prior(s)
        candidate=gathered[s['id']].get('_release') or verified_prior(s) or releases.get(s['source'])
        if s.get('code') in catalog_codes and not gathered[s['id']].get('_release') and (not candidate or candidate.get('kind')!='Released'):
            try:candidate=metadata(s)
            except Exception:candidate=verified_prior(s)
        return s['id'],candidate if candidate and candidate['period']==period else None
    for key,candidate in ThreadPoolExecutor(6).map(series_release,items):
        if candidate:series_releases[key]=candidate
    input_releases={}
    for spec in catalog:
        if spec['kind']!='deflator':continue
        key=spec['id'];values=all_values.get(key)
        if values is None:continue
        through=str(values.last_valid_index())
        try:candidate=metadata({**spec,'through':through})
        except Exception:candidate=previous.get('input_releases',{}).get(key)
        if candidate and candidate['period']==through:input_releases[key]=candidate
    # Calculations have input update dates, not independent statistical releases.
    def calculation_inputs(s):
        key=s['id']
        if key=='vacancy_unemployment':return ['jtsjol','unemploy']
        if key=='initial_claims_per_1000':return ['icsa','payems']
        if key=='unemployment_gap':return ['unrate','nrou']
        if key.endswith('_change'):return [key.removesuffix('_change')]
        if key.startswith('real_'):
            original=key.removeprefix('real_')
            return [original,'cpiaucsl' if original in ['ces0500000003','ces0500000011'] else 'cwsr0000sa0']
        return []
    for s in items:
        if not s['source'].startswith('Dashboard calculations'):continue
        inputs=calculation_inputs(s);available={**input_releases,**series_releases};candidates=[available[key] for key in inputs if key in available]
        if inputs and len(candidates)==len(inputs):
            latest=max(candidates,key=lambda v:v['date']);series_releases[s['id']]={**latest,'kind':'Inputs updated','period':s.get('source_period',s['through'])}
    gap=next((s for s in items if s['id']=='unemployment_gap' and s['id'] not in series_releases),None)
    if gap:
        try:
            reports=json.loads((ROOT/'automation/payroll-consensus.json').read_text(encoding='utf-8'))['forecasts']
            dated=gap_release(gap,series_releases.get('unrate'),releases.get('CBO · Noncyclical unemployment'),
                {row['target_period']:row['release_at'][:10] for row in reports},datetime.now(timezone.utc).date().isoformat())
            if dated:series_releases[gap['id']]=dated
        except Exception as error:print('Unemployment gap date unavailable: '+str(error),flush=True)
    # A verified posting date may predate the estimated quarter for CBO's model.
    # It remains a posting date, never a fabricated release for that quarter.
    inflation=json.loads((ROOT/'data.json').read_text())
    recession_release=inflation.get('source_releases',{}).get('NBER recession dates / FRED')
    if recession_release:releases['NBER recession dates / FRED']=recession_release
    content=dict(dates=dates.astype(str).tolist(),series=items,groups=[[g,ids,g.split(' · ')[0]] for g,ids in groups.items()],latest_month=str(dates[-1]),bea_through=gathered['payems']['through'],cpi_through='',source_releases=releases,series_releases=series_releases,input_releases=input_releases,recessions=inflation.get('recessions'),census_observations=census,updated_at=datetime.now(timezone.utc).isoformat())
    if {k:v for k,v in content.items() if k!='updated_at'}!={k:v for k,v in previous.items() if k!='updated_at'}:publish(content)
    print('Labor market:',len(items),'series; payrolls through',content['bea_through'])
    if errors:raise RuntimeError('; '.join(errors))
    return content

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--cache',type=Path);args=parser.parse_args();run(args.cache)
