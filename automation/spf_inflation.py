"""Aggregate the Philadelphia Fed SPF microdata. Publish only completed survey summaries."""
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
import json
from pathlib import Path
from urllib.request import Request

import numpy as np
import pandas as pd
from fred_download import read

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / 'automation/spf-inflation.json'
FILES = 'https://www.philadelphiafed.org/-/media/FRBP/Assets/Surveys-And-Data/survey-of-professional-forecasters/data-files/files/'
KEYS = ('CPI', 'PCE', 'CPI5YR', 'PCE5YR', 'CPI10', 'PCE10')


def compound(values):
    # SPF3 through SPF6 are annualized q/q rates in the four quarters after the survey.
    return 100 * (np.prod(1 + np.asarray(values) / 100, axis=-1) ** 0.25 - 1)


def summarize(frames, survey):
    year, quarter = map(int, survey.split(' Q'))
    result = {'survey': survey, 'cpi': {}, 'pce': {}}
    for key in KEYS:
        frame = frames[key]
        panel = frame.loc[(frame.YEAR == year) & (frame.QUARTER == quarter)]
        if panel.empty or panel.ID.duplicated().any() or panel.ID.isna().any():
            raise ValueError(f'{key}: missing or duplicate SPF responses for {survey}')
        short = key in ('CPI', 'PCE')
        cols = [key+str(i) for i in range(3, 7)] if short else [key]
        rates = panel[cols].apply(pd.to_numeric, errors='coerce')
        complete = rates.dropna()
        if len(complete) < 5 or (rates <= -100).any().any() or np.isinf(rates.to_numpy()).any():
            raise ValueError(f'{key}: insufficient or invalid SPF responses for {survey}')
        # Match the Fed's one-year CPI convention (also applied to PCE).
        # Compute the range from complete individual paths, never from marginal quartiles.
        values = compound(complete) if short else complete[key].to_numpy()
        center = compound(rates.median()) if short else np.median(values)
        low, high = np.percentile(values, [25, 75], method='averaged_inverted_cdf')
        horizon = '1' if short else '5' if key.endswith('5YR') else '10'
        result[key[:3].lower()][horizon] = dict(
            estimate=round(float(center), 4), p25=round(float(low), 4),
            p75=round(float(high), 4), n=len(values))
    return result


def download(key):
    url = FILES + 'Individual_' + key + '.xlsx'
    content = read(Request(url, headers={'User-Agent':'Economic-data-dashboard/1.0'}), timeout=30)
    return pd.read_excel(BytesIO(content))


def refresh(snapshot, path=OUTPUT, fetch=download):
    series = {s['id']: s for s in snapshot['series']}
    targets = {'exp_spf_cpi_1': ('cpi', '1'), 'exp_spf_cpi_10': ('cpi', '10'),
               'exp_spf_pce_10': ('pce', '10')}
    survey = series['exp_spf_cpi_1']['source_period']
    if any(series[key]['source_period'] != survey for key in targets):
        raise ValueError('Waiting for matching survey quarters in the SPF workbooks')
    previous = json.loads(path.read_bytes()) if path.exists() else {}
    if previous.get('survey', '') > survey:
        raise ValueError('SPF survey regressed')
    def agrees(summary):
        for key, (family, term) in targets.items():
            row = series[key]
            actual = row['rates']['reported'][snapshot['dates'].index(row['through'])]
            if abs(summary[family][term]['estimate'] - actual) > .001:
                return False
        return True
    if previous.get('survey') == survey and agrees(previous):
        return
    with ThreadPoolExecutor(max_workers=3) as pool:
        summary = summarize(dict(zip(KEYS, pool.map(fetch, KEYS))), survey)
    if not agrees(summary):
        raise ValueError('SPF microdata disagree with published inflation forecasts')
    path.write_text(json.dumps(summary, indent=2, allow_nan=False)+'\n', encoding='utf8')


if __name__ == '__main__':
    refresh(json.loads((ROOT/'data.json').read_bytes()))
