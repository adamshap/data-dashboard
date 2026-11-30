"""National asking rents from providers; retain smoothing and NSA conventions."""
from io import BytesIO
import re
import pandas as pd
from update import rates

ZILLOW_URL='https://files.zillowstatic.com/research/public_csvs/zori/Metro_zori_uc_sfrcondomfr_sm_sa_month.csv'
REDFIN_URL='https://public.tableau.com/views/RentalMarket-Public/DataTable.csv?:showVizHome=no'
IDS={'zillow_zori','redfin_rent'}

def rent(key,name,source,levels,definition,sa):
    if levels.index.has_duplicates or not levels.index.is_monotonic_increasing:raise ValueError('Invalid rent dates')
    if levels.empty or levels.isna().any() or (levels<=0).any():raise ValueError('Invalid rent levels')
    if not levels.index.equals(pd.period_range(levels.index[0],levels.index[-1],freq='M')):raise ValueError('Missing rent months')
    return dict(id=key,name=name,source=source,family='Market rents',frequency='Monthly',seasonal_adjustment=sa,through=str(levels.index[-1]),definition=definition,_rates=rates(levels))

def parse_zillow(raw):
    f=pd.read_csv(BytesIO(raw));rows=f[(f.RegionName=='United States')&(f.RegionType=='country')]
    if len(rows)!=1:raise ValueError('Zillow national row missing or duplicated')
    columns=[c for c in f if re.fullmatch(r'\d{4}-\d{2}-\d{2}',c)]
    values=pd.Series(pd.to_numeric(rows.iloc[0][columns],errors='raise').values,index=pd.PeriodIndex(pd.to_datetime(columns),freq='M'),dtype=float).dropna()
    return rent('zillow_zori','Zillow Observed Rent Index (ZORI)','Zillow',values,
        'National all-homes Zillow Observed Rent Index (ZORI), smoothed and seasonally adjusted. Repeat-rent index of asking rents, not rents paid by all tenants. Three-month moving-average smoothing is retained. Rates compound the published seasonally adjusted dollar-denominated index. Data provided by Zillow Group. Revisions are incorporated automatically.','SA'),values

def parse_redfin(raw):
    f=pd.read_csv(BytesIO(raw));required={'Bedrooms','End','Start','Measure Names','Measure Values','Region','Property Type'}
    if not required<=set(f):raise ValueError('Redfin rental schema changed')
    f=f[(f.Region.str.strip()=='National')&(f.Bedrooms=='All')&(f['Property Type']=='Multi-Family (25+ Units)')].copy()
    f['date']=pd.to_datetime(f.End,format='%B %Y').dt.to_period('M')
    starts=pd.to_datetime(f.Start,format='%B %Y').dt.to_period('M')
    if not (starts+2==f.date).all():raise ValueError('Redfin three-month window changed')
    levels=f[f['Measure Names']=='Median Asking Rent'].set_index('date')['Measure Values'].astype(str).str.replace(',','',regex=False).astype(float).sort_index()
    item=rent('redfin_rent','Redfin median asking rent','Redfin',levels,
        'Redfin national median asking rent for newly listed apartments in buildings with 25+ units, all bedroom counts. Rolling three-month median; not seasonally adjusted. These are new-listing asking rents, not rents paid by all tenants. The observation date is shown explicitly; updates to the public historical download are checked automatically. Year-over-year rates use Redfin’s published changes; other horizons use the rounded rent levels. No 2016–2019 year-over-year history is available, so the heat-map benchmark and color are unavailable.','NSA')
    yoy=f[f['Measure Names']=='Median Asking Rent YoY'].set_index('date')['Measure Values']
    item['_rates']['year']=pd.to_numeric(yoy,errors='coerce').sort_index()*100
    if item['_rates']['year'].index.has_duplicates or pd.isna(item['_rates']['year'].reindex(levels.index).iloc[-1]):raise ValueError('Redfin latest annual change missing or duplicated')
    item['benchmark_unavailable']=levels.index[0]>pd.Period('2015-01',freq='M')
    return item,levels
