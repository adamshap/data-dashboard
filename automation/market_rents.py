"""National Zillow asking rents with provider smoothing and seasonal adjustment."""
from io import BytesIO
import re
import pandas as pd
from update import rates

ZILLOW_URL='https://files.zillowstatic.com/research/public_csvs/zori/Metro_zori_uc_sfrcondomfr_sm_sa_month.csv'
IDS={'zillow_zori'}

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
