"""Official broad-economy prices and additional inflation expectations."""
from io import BytesIO
import re
import pandas as pd
from expectations import expectation
from additional_indicators import quarterly

BEA_BROAD_URL = 'https://apps.bea.gov/national/Release/XLS/Survey/Section1All_xls.xlsx'
SPF_NEAR_URL = 'https://www.philadelphiafed.org/-/media/FRBP/Assets/Surveys-And-Data/survey-of-professional-forecasters/data-files/files/Median_PCE_Level.xlsx'
SPF_CORE_NEAR_URL = SPF_NEAR_URL.replace('Median_PCE_', 'Median_COREPCE_')
CLEVELAND_EXPECTATIONS_URL = 'https://www.clevelandfed.org/-/media/files/webcharts/inflationexpectations/inflation-expectations.xlsx'
BROAD_IDS = ('gdp_prices', 'domestic_purchases_prices')
NEW_EXPECTATION_IDS = ('exp_spf_pce_next', 'exp_spf_core_pce_next', 'exp_cleveland_1', 'exp_cleveland_5', 'exp_cleveland_10')


def parse_spf_near(raw, core_raw):
    result = []
    for payload, prefix, key, name in [
        (raw, 'PCE', 'exp_spf_pce_next', 'SPF · PCE, next quarter'),
        (core_raw, 'COREPCE', 'exp_spf_core_pce_next', 'SPF · Core PCE, next quarter'),
    ]:
        frame = pd.read_excel(BytesIO(payload), sheet_name='Median_Level')
        # SPF 1 = previous quarter, 2 = current quarter, 3 = next quarter.
        s = quarterly(frame, prefix + '3', key, name, 'Next quarter · annualized',
            'Philadelphia Fed Survey of Professional Forecasters: median forecast of ' +
            ('core PCE' if prefix == 'COREPCE' else 'headline PCE') +
            ' inflation in the quarter following the survey quarter, at a seasonally adjusted annual rate. This is not a next-four-quarter forecast.')
        result.append(s)
    if len({s['source_period'] for s in result}) != 1:
        raise ValueError('SPF near-term workbooks are from different quarters')
    return result


def parse_cleveland_expectations(raw):
    frame = pd.read_excel(BytesIO(raw), sheet_name='Expected Inflation')
    frame.columns = frame.columns.str.strip()
    if frame.columns[0] != 'Model Output Date':
        raise ValueError('Cleveland expectations date schema changed')
    dates = pd.DatetimeIndex(pd.to_datetime(frame.iloc[:, 0], errors='raise')).to_period('M')
    if not dates.equals(pd.period_range(dates[0], dates[-1], freq='M')):
        raise ValueError('Cleveland model dates have gaps or duplicates')
    result = []
    for years in (1, 5, 10):
        column = f'{years} year Expected Inflation'
        if column not in frame:
            raise ValueError('Cleveland expectations horizon missing')
        fractions = pd.to_numeric(frame[column], errors='raise')
        if fractions.isna().any() or not fractions.between(-.1, .5).all():
            raise ValueError('Invalid Cleveland expectation fractions')
        values = pd.Series(fractions.to_numpy() * 100, index=dates)
        s = expectation(f'exp_cleveland_{years}', f'Cleveland Fed · {years}-year average',
            'Cleveland Fed expectations', f'Average inflation over next {years} ' + ('year' if years == 1 else 'years'), values,
            f'Cleveland Fed model-based expected average annual CPI inflation over the next {years} ' +
            ('year.' if years == 1 else 'years.') +
            ' Uses Treasury yields, inflation, inflation swaps and surveys, accounting separately for risk premiums. Model-output month; source decimal fractions converted to percent. Historical estimates may be revised. The provider uses its nowcast for missing October 2025 CPI.')
        result.append(s)
    return result


def parse_broad_prices(raw):
    frame = pd.read_excel(BytesIO(raw), sheet_name='T10604-Q', header=None)
    header = frame.iloc[7]
    columns = [i for i, v in header.items() if isinstance(v, str) and re.fullmatch(r'\d{4}Q[1-4]', v)]
    if not columns:
        raise ValueError('BEA quarterly index dates missing')
    quarters = pd.PeriodIndex([header[i] for i in columns], freq='Q-DEC')
    if not quarters.equals(pd.period_range(quarters[0], quarters[-1], freq='Q-DEC')):
        raise ValueError('BEA quarterly dates have gaps or duplicates')
    dates = quarters.asfreq('M', how='end')
    publication = re.fullmatch(r'Data published (.+)', str(frame.iloc[4, 0]))
    if not publication:
        raise ValueError('BEA workbook publication date missing')
    published = pd.to_datetime(publication[1], format='%B %d, %Y').date().isoformat()
    result, indexes = [], {'date': dates.astype(str)}
    for key, code, name, description in [
        ('gdp_prices', 'A191RG', 'GDP price index', 'Prices of goods and services produced in the United States, including exports and excluding imports.'),
        ('domestic_purchases_prices', 'B712RG', 'Gross domestic purchases prices', 'Prices paid by U.S. consumers, businesses and governments, including imports and excluding exports.'),
    ]:
        rows = frame.loc[frame[2] == code]
        if len(rows) != 1:
            raise ValueError('BEA broad price index missing or duplicated: ' + code)
        index = pd.Series(pd.to_numeric(rows.iloc[0][columns], errors='coerce').to_numpy(), index=dates, dtype=float)
        if index.isna().any() or (index <= 0).any():
            raise ValueError('Invalid BEA quarterly indexes')
        missing = pd.Series(float('nan'), index=dates)
        values = {'monthly': missing, 'annualized': missing,
                  'three': ((index / index.shift(1)) ** 4 - 1) * 100,
                  'six': ((index / index.shift(2)) ** 2 - 1) * 100,
                  'year': (index / index.shift(4) - 1) * 100}
        result.append(dict(id=key, name=name, source='BEA · GDP release', code=code,
            family='Broad economy', frequency='Quarterly', through=str(dates[-1]),
            source_period=f'{quarters[-1].year} Q{quarters[-1].quarter}', source_release_date=published,
            unavailable_horizons=['monthly', 'annualized'],
            definition='BEA NIPA Table 1.6.4, official seasonally adjusted quarterly chain-type price index. ' + description +
                ' Dated to the quarter-end month; intervening months are not filled. Three-month rates are quarter-over-quarter annualized, six-month rates are two-quarter annualized, and 12-month rates compare four quarters. Monthly rates are unavailable.', _rates=values))
        indexes[code] = index.to_numpy()
    return result, pd.DataFrame(indexes)
