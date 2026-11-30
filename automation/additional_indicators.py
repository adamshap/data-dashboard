"""Public professional/business expectations and the NY Fed inflation trend."""
from io import BytesIO
import pandas as pd
from expectations import expectation

SPF_URL='https://www.philadelphiafed.org/-/media/FRBP/Assets/Surveys-And-Data/survey-of-professional-forecasters/historical-data/Inflation.xlsx'
SPF_PCE_URL='https://www.philadelphiafed.org/-/media/FRBP/Assets/Surveys-And-Data/survey-of-professional-forecasters/data-files/files/Median_PCE10_Level.xlsx'
BIE_URL='https://www.atlantafed.org/-/media/Project/Atlanta/FRBA/Documents/research-and-data/data/business-inflation-expectations/bie-data.xlsx'
MCT_URL='https://www.newyorkfed.org/medialibrary/Research/Interactives/Data/mct/mct-chart-data.csv'
ISMI_URL='https://adamshap.github.io/ismi-webapp/ism_data.csv'

def parse_ismi(raw):
    f=pd.read_csv(BytesIO(raw))
    column='ismi_headline_ar1_k3'
    if not {'date',column}<=set(f.columns):raise ValueError('ISMI baseline column is missing')
    dates=pd.PeriodIndex(f['date'],freq='M')
    if not dates.equals(pd.period_range(dates[0],dates[-1],freq='M')):raise ValueError('ISMI dates have gaps or duplicates')
    values=pd.Series(pd.to_numeric(f[column],errors='raise').values,index=dates)
    if values.isna().any() or not values.between(-1,1).all():raise ValueError('Invalid ISMI shares')
    s=expectation('ismi','ISMI · Headline PCE','Lansing and Shapiro / SF Fed','Momentum index · right axis',values,
        'Inflation Shock Momentum Index (ISMI), headline PCE baseline AR(1), k=3, from Lansing and Shapiro (2026) and the ISMI dashboard. Balance of persistent positive and negative inflation shocks, expressed as a share. It is not an inflation rate or a forecast. Always plotted on a separate right-hand axis; the published index is never annualized or converted into a price change.')
    s.update(measure_type='momentum',family='PCE',unit='share',y_axis='right',code=column)
    return [s]

def quarterly(frame,column,key,name,horizon,definition):
    if not {'YEAR','QUARTER',column} <= set(frame.columns):raise ValueError('SPF schema changed')
    years=pd.to_numeric(frame.YEAR,errors='raise').astype(int)
    quarters=pd.to_numeric(frame.QUARTER,errors='raise').astype(int)
    if not quarters.between(1,4).all():raise ValueError('Invalid SPF quarter')
    # Date the observation to its survey month, not its forecast target year.
    dates=pd.PeriodIndex(years.astype(str)+'-'+(quarters*3-1).astype(str).str.zfill(2),freq='M')
    values=pd.Series(pd.to_numeric(frame[column],errors='coerce').values,index=dates)
    if pd.isna(values.iloc[-1]):raise ValueError('Missing latest SPF forecast')
    s=expectation(key,name,'Philadelphia Fed SPF',horizon,values,definition+' Median forecast, quarterly. Observations are dated to the February, May, August or November survey; intervening months are not filled. Published annual percentages are retained.')
    s.update(frequency='Quarterly',source_period=f'{years.iloc[-1]} Q{quarters.iloc[-1]}')
    return s

def parse_spf(raw,pce_raw):
    f=pd.read_excel(BytesIO(raw),sheet_name='INFLATION')
    p=pd.read_excel(BytesIO(pce_raw),sheet_name='Median_Level')
    result=[quarterly(f,'INFCPI1YR','exp_spf_cpi_1','SPF · CPI, 1-year ahead','Next 4 quarters','Philadelphia Fed Survey of Professional Forecasters: median CPI inflation over the next four quarters.'),
        quarterly(f,'INFCPI10YR','exp_spf_cpi_10','SPF · CPI, 10-year average','Current and next 9 calendar years','Philadelphia Fed Survey of Professional Forecasters: annual-average CPI inflation over the current and next nine calendar years.'),
        quarterly(p,'PCE10','exp_spf_pce_10','SPF · PCE, 10-year average','Current and next 9 calendar years','Philadelphia Fed Survey of Professional Forecasters: annual-average PCE inflation over the current and next nine calendar years.')]
    if len({s['through'] for s in result})!=1:raise ValueError('SPF workbooks are from different quarters')
    return result

def parse_bie(raw):
    f=pd.read_excel(BytesIO(raw),sheet_name='BIE Survey results',header=None)
    if f.iloc[2,29]!='Mean' or 'next 12 months' not in str(f.iloc[1,24]):raise ValueError('BIE schema changed')
    rows=f.iloc[3:].dropna(subset=[0])
    dates=pd.DatetimeIndex(pd.to_datetime(rows[0],format='mixed',errors='raise')).to_period('M')
    values=pd.Series(pd.to_numeric(rows[29],errors='coerce').values*100,index=dates)
    if pd.isna(values.iloc[-1]):raise ValueError('Missing latest BIE expectation')
    return [expectation('exp_bie','Atlanta Fed · Business unit costs','Atlanta Fed BIE','Next 12 months, own-firm unit costs',values,
        'Atlanta Fed Business Inflation Expectations: mean expected percentage change in own-firm unit costs over the next 12 months, among Sixth District businesses. This is a business cost expectation, not a forecast of aggregate CPI or PCE. Source decimal fractions are converted to percent; the reported mean is not the median.')]

def parse_mct(raw):
    f=pd.read_csv(BytesIO(raw),header=None)
    if list(f.iloc[3,1:5])!=['Date','MCT','MCT','MCT']:raise ValueError('MCT schema changed')
    dates=pd.DatetimeIndex(pd.to_datetime(f.iloc[4:,1],errors='raise')).to_period('M')
    # Official chart parser: col 2 lower band, col 3 central line, col 4 upper band.
    values=pd.Series(pd.to_numeric(f.iloc[4:,3],errors='raise').values,index=dates)
    if values.isna().any():raise ValueError('Missing MCT estimate')
    lower=pd.to_numeric(f.iloc[4:,2],errors='raise').values
    upper=pd.to_numeric(f.iloc[4:,4],errors='raise').values
    if not ((lower<=values.values)&(values.values<=upper)).all():raise ValueError('MCT central estimate is outside its confidence band')
    s=expectation('mct','NY Fed multivariate core trend','New York Fed MCT','Underlying annual inflation trend',values,
        'Federal Reserve Bank of New York, Multivariate Core Trend Inflation: central estimate of persistent core PCE inflation from a dynamic factor model. Published annual percentage rate, not an observed 12-month price change or a forecast horizon. Historical estimates incorporate revisions. These estimates are not official estimates of the New York Fed, its President, the Federal Reserve System, or the FOMC.')
    s.update(measure_type='trend',family='PCE')
    return [s]
