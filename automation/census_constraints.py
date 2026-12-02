"""QPC Table 3b manufacturing constraints in native quarterly percentages."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from io import BytesIO
from urllib.parse import urljoin
import re
import numpy as np
import pandas as pd

PAGE='https://www.census.gov/programs-surveys/qpc/data/tables.html'
SOURCE='Census · Manufacturing constraints'
SPECS=[('census_materials','Insufficient supply of materials'),('census_orders','Insufficient orders')]


def workbook(raw,url):
    book=pd.ExcelFile(BytesIO(raw));result={};frames={}
    for key,reason in SPECS:
        table=None
        for sheet in book.sheet_names:
            if sheet not in frames:frames[sheet]=pd.read_excel(book,sheet_name=sheet,header=None)
            frame=frames[sheet]
            cells=frame.astype(str).apply(lambda col:col.str.replace(r'\s+',' ',regex=True).str.strip())
            hits=np.argwhere(cells.apply(lambda col:col.str.match('^'+re.escape(reason)+r'(?:\s*\d/?|\s*)$',case=False)).to_numpy())
            if len(hits)==1:table=frame;row,col=hits[0];break
        if table is None:raise ValueError('Census constraint header changed: '+reason+' '+url)
        title=' '.join(table.iloc[:4,0].astype(str))
        found=re.search(r'(20\d{2})\s+Quarter\s+([1-4])',title,re.I)
        if found:year,quarter=found[1],found[2]
        else:
            found=re.search(r'(First|Second|Third|Fourth)\s+Quarter\s+(20\d{2})',title,re.I)
            if not found:raise ValueError('Census quarter missing: '+url)
            year,quarter=found[2],str(['first','second','third','fourth'].index(found[1].lower())+1)
        period=pd.Period(f'{year}Q{quarter}',freq='Q-DEC').asfreq('M','end')
        if period>pd.Period(datetime.now(timezone.utc).strftime('%Y-%m'),freq='M'):raise ValueError('Future Census quarter')
        if col==0:
            if 'all manufacturing' not in ' '.join(table.iloc[:row,1].astype(str)).lower():raise ValueError('Census transposed industry changed')
            value,se=float(table.iloc[row,1]),float(table.iloc[row,2])
        else:
            rows=table.loc[table.iloc[:,0].astype(str).str.strip().eq('31-33')]
            if len(rows)!=1:raise ValueError('Census all-manufacturing row changed')
            value,se=float(rows.iloc[0,col]),float(rows.iloc[0,col+1])
        if not np.isfinite([value,se]).all() or not 0<=value<=100 or not 0<=se<=100:raise ValueError('Invalid Census share or standard error')
        result[key]=dict(period=str(period),value=value,standard_error=se,url=url)
    return result


def updates(get):
    listing=get(PAGE).decode(errors='replace')
    paths=sorted(set(re.findall(r'(?:https://www.census.gov)?(/data/tables/20\d{2}/econ/qpc/qpc-quarterly-tables.html)',listing)))
    pages=[urljoin(PAGE,p) for p in paths if int(re.search(r'/tables/(\d{4})',p)[1])>=2016]
    if not pages:raise ValueError('Census annual index changed')
    def links(page):
        body=get(page).decode(errors='replace')
        return list(dict.fromkeys(urljoin(page,u) for u in re.findall(r'href=["\']([^"\']+\.xlsx?)',body,re.I) if 'qpc' in u.lower()))
    urls=list(dict.fromkeys(u for group in ThreadPoolExecutor(4).map(links,pages) for u in group))
    if not urls:raise ValueError('Census workbook index changed')
    observations={key:{} for key,_ in SPECS}
    def parse(url):return workbook(get(url),url)
    for result in ThreadPoolExecutor(5).map(parse,urls):
        for key,row in result.items():
            if row['period'] in observations[key] and observations[key][row['period']]['value']!=row['value']:raise ValueError('Conflicting Census quarter')
            observations[key][row['period']]=row
    items=[]
    for key,name in SPECS:
        rows=observations[key]
        values=pd.Series({pd.Period(k,freq='M'):v['value'] for k,v in rows.items()},dtype=float).sort_index()
        quarters=values.index.asfreq('Q-DEC')
        if not quarters.equals(pd.period_range('2016Q1',quarters[-1],freq='Q-DEC')):raise ValueError('Missing Census quarter: '+key)
        missing=pd.Series(np.nan,index=values.index)
        items.append(dict(id=key,name=name,provider_name=name+': All Manufacturing',code='QPC Table 3b, NAICS 31–33',
            source=SOURCE,family='Conditions',measure_type='constraint',unit='percent',horizon='Percent of reporting plants',
            frequency='Quarterly',seasonal_adjustment='NSA',through=str(values.index[-1]),source_period=f'{quarters[-1].year} Q{quarters[-1].quarter}',
            level_unit='Percent of reporting manufacturing plants, NSA',
            definition='Weighted percent of manufacturing plants citing '+name.lower()+', among plants reporting at least one reason for operating below full production capability. Not seasonally adjusted. Multiple responses allowed. Source: '+PAGE,
            observations=[rows[k] for k in sorted(rows)],_levels=values,
            _rates={**{h:missing for h in ('monthly','annualized','three','six','year')},'reported':values}))
    return items
