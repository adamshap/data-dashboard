"""Published supply-pressure and policy-uncertainty index levels."""
from datetime import datetime, timezone
from io import BytesIO
import numpy as np
import pandas as pd

GSCPI_URL='https://www.newyorkfed.org/medialibrary/research/interactives/gscpi/downloads/gscpi_data.xlsx'
GSCPI_PAGE='https://www.newyorkfed.org/research/policy/gscpi'
GSCPI_META='https://www.newyorkfed.org/medialibrary/research/interactives/data/gscpi/gscpi.json'
SHORTAGE_URL='https://www.matteoiacoviello.com/shortages_files/shortage_index_web.csv'
SHORTAGE_PAGE='https://www.matteoiacoviello.com/shortages.html'
EPU_URL='https://www.policyuncertainty.com/media/US_Policy_Uncertainty_Data.xlsx'
EPU_PAGE='https://www.policyuncertainty.com/us_monthly.html'
CATEGORIES_URL='https://www.policyuncertainty.com/media/Categorical_EPU_Data.xlsx'
CATEGORIES_PAGE='https://www.policyuncertainty.com/categorical_epu.html'
CATEGORIES=[
 ('epu_categorical','U.S. Economic Policy Uncertainty (categorical)','1. Economic Policy Uncertainty'),
 ('epu_monetary','Monetary policy','2. Monetary policy'),
 ('epu_fiscal','Fiscal Policy (Taxes OR Spending)','Fiscal Policy (Taxes OR Spending)'),
 ('epu_taxes','Taxes','3. Taxes'),('epu_spending','Government spending','4. Government spending'),
 ('epu_health','Health care','5. Health care'),('epu_security','National security','6. National security'),
 ('epu_entitlements','Entitlement programs','7. Entitlement programs'),('epu_regulation','Regulation','8. Regulation'),
 ('epu_financial','Financial Regulation','Financial Regulation'),('epu_trade','Trade policy','9. Trade policy'),
 ('epu_debt','Sovereign debt, currency crises','10. Sovereign debt, currency crises')]
SHORTAGES=[('shortage','Shortage Index','index_all_shortage'),('shortage_industry','Industry shortages','industry_shortage'),('shortage_energy','Energy shortages','energy_shortage'),('shortage_food','Food shortages','food_shortage'),('shortage_labor','Labor shortages','labor_shortage')]
IDS={'gscpi','epu'}|{s[0] for s in CATEGORIES+SHORTAGES}

def index_item(key,name,source,values,definition,code,horizon='Published index level'):
    if values.empty or values.index.has_duplicates or not values.index.is_monotonic_increasing:raise ValueError('Invalid index dates: '+key)
    if not values.index.equals(pd.period_range(values.index[0],values.index[-1],freq='M')):raise ValueError('Missing index months: '+key)
    if values.isna().any() or not np.isfinite(values).all():raise ValueError('Missing/nonfinite index values: '+key)
    if values.index[-1]>pd.Period(datetime.now(timezone.utc).strftime('%Y-%m'),freq='M'):raise ValueError('Future index observation')
    missing=pd.Series(np.nan,index=values.index)
    return dict(id=key,name=name,source=source,family='Conditions',measure_type='index',unit='index',horizon=horizon,
        through=str(values.index[-1]),frequency='Monthly',definition=definition,code=code,
        _levels=values,_rates={**{h:missing for h in ('monthly','annualized','three','six','year')},'reported':values})

def parse_gscpi(raw):
    f=pd.read_excel(BytesIO(raw),sheet_name='GSCPI Monthly Data')
    if list(f.columns)!=['Date','GSCPI']:raise ValueError('GSCPI workbook schema changed')
    f=f.loc[f.Date.notna()].copy()
    dates=pd.PeriodIndex(pd.to_datetime(f.Date,format='%d-%b-%Y',errors='raise'),freq='M')
    values=pd.Series(pd.to_numeric(f.GSCPI,errors='raise').to_numpy(),index=dates,dtype=float)
    return [index_item('gscpi','Global Supply Chain Pressure Index (GSCPI)','New York Fed · Supply chain pressure',values,
        'Federal Reserve Bank of New York Global Supply Chain Pressure Index. Published standard deviations from its historical average; higher values indicate greater supply-chain pressure. Transportation costs and manufacturing indicators; not a growth rate. Source index levels appear in the table and heat map; the chart standardizes them to 2016–2019 for comparison with other indexes. Not an official estimate of the FRBNY, its President, the Federal Reserve System or FOMC. Source: '+GSCPI_PAGE,'GSCPI','Standard deviations · provider scale')]

def parse_shortages(raw):
    f=pd.read_csv(BytesIO(raw))
    if not {'date',*[s[2] for s in SHORTAGES]}<=set(f):raise ValueError('Shortage CSV schema changed')
    if not f.date.astype(str).str.fullmatch(r'\d{4}m(?:[1-9]|1[0-2])').all():raise ValueError('Invalid shortage dates')
    dates=pd.PeriodIndex(f.date.str.replace('m','-',regex=False),freq='M')
    components=f[[s[2] for s in SHORTAGES[1:]]].apply(pd.to_numeric,errors='raise')
    if not np.allclose(components.sum(axis=1),f.index_all_shortage,rtol=1e-5,atol=1e-4):raise ValueError('Shortage components do not sum to total')
    result=[]
    for key,name,col in SHORTAGES:
        values=pd.Series(pd.to_numeric(f[col],errors='raise').to_numpy(),index=dates,dtype=float)
        if (values<0).any():raise ValueError('Negative shortage index')
        result.append(index_item(key,name,'Caldara, Iacoviello & Yu · Shortages',values,
            'Caldara, Iacoviello and Yu (2026), Measuring Shortages since 1900. Monthly U.S. news-based shortage index; total normalized to a 1900–2019 mean of 100. Industry, energy, food and labor contributions sum to the total; their scales are not separately normalized. Current revised search-query vintage, including its full revised history; older vintages are not spliced. Published index levels, not growth rates. Data: '+SHORTAGE_PAGE,col))
    return result

def epu_frame(raw,sheet,required):
    f=pd.read_excel(BytesIO(raw),sheet_name=sheet)
    if not {'Year','Month',*required}<=set(f):raise ValueError('EPU workbook schema changed')
    # Source files contain attribution footers. Only numeric year rows are data;
    # malformed dates within those rows must fail rather than disappear.
    years=pd.to_numeric(f.Year,errors='coerce');f=f.loc[years.notna()].copy()
    years=pd.to_numeric(f.Year,errors='raise');months=pd.to_numeric(f.Month,errors='raise')
    if not ((years%1==0)&(months%1==0)&months.between(1,12)).all():raise ValueError('Invalid EPU year/month')
    f.index=pd.PeriodIndex([f'{int(y)}-{int(m):02}' for y,m in zip(years,months)],freq='M')
    if f.index.has_duplicates:raise ValueError('Duplicate EPU months')
    return f.sort_index()

def parse_epu(raw):
    col='News_Based_Policy_Uncert_Index';f=epu_frame(raw,'Main News Index',[col])
    return [index_item('epu','U.S. Economic Policy Uncertainty (news-based)','Baker, Bloom & Davis · U.S. EPU',pd.to_numeric(f[col],errors='raise'),
        'Baker, Bloom and Davis (2016), Measuring Economic Policy Uncertainty. U.S. monthly news-based EPU index from ten leading newspapers. Historical and modern source vintages are published together by the authors. Published index level, not growth; latest month may be preliminary. Distinct from the categorical EPU overall index, which uses a broader newspaper database. Data: '+EPU_PAGE,col)]

def parse_categories(raw):
    f=epu_frame(raw,'Indices',[s[2] for s in CATEGORIES]);result=[]
    for key,name,col in CATEGORIES:
        values=pd.to_numeric(f[col],errors='raise')
        if (values<0).any():raise ValueError('Negative EPU category index')
        s=index_item(key,name,'Baker, Bloom & Davis · Categorical EPU',values,
            'Baker, Bloom and Davis (2016), Measuring Economic Policy Uncertainty: U.S. categorical news-based index. '+col+'. Each series normalized to a 1985–2010 mean of 100. Categories overlap and are not additive contributions; fiscal policy includes taxes or spending, and financial regulation is a regulation subcategory. Published index level, not growth; latest month may be preliminary. Data: '+CATEGORIES_PAGE,col)
        s['provider_name']=col;result.append(s)
    return result
