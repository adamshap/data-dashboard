"""Forecast four-quarter real GDP growth from consensus and real-time data."""
from argparse import ArgumentParser
from datetime import date, datetime
import json
from pathlib import Path
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd
from threadpoolctl import threadpool_limits

from activity_barometer import ROOT, dial_position
from barometer import atomic_json
from gdp_consensus import FILES, archive, download, features, first_releases, predictions, scores
from gdp_survey import survey_history

METHOD = 'ridge-one-year-gdp-consensus-surprise-v1'
START = pd.Period('2017-01', freq='M')
HOLDOUT = pd.Period('2020-01', freq='M')
SETTINGS = [(1., .25), (1., .5), (1., 1.), (4., .25), (4., .5), (4., 1.)]


def four_quarter_growth(annualized_rates):
    return float(100 * np.expm1(np.log1p(np.asarray(annualized_rates) / 100).sum() / 4))


def annual_surveys(raw):
    quarterly = survey_history(raw, horizons=(1, 2, 3, 4))
    rows = []
    for survey, group in quarterly.groupby('survey'):
        if set(group.survey_horizon) == {1, 2, 3, 4}:
            rows.append(dict(survey=survey, target=survey + 4, survey_horizon=4,
                             released=group.released.iloc[0],
                             consensus=four_quarter_growth(group.consensus)))
    return pd.DataFrame(rows).sort_values('released')


def annual_releases(quarterly, released):
    values, available = {}, {}
    for target in quarterly.index.sort_values():
        window = pd.period_range(target - 3, target, freq='Q')
        rates, dates = quarterly.reindex(window), released.reindex(window)
        if rates.notna().all() and dates.notna().all():
            values[target] = four_quarter_growth(rates)
            available[target] = dates.max()
    return values, available


def opportunity(archives, surveys, labels, available, when):
    options = surveys[surveys.released <= when]
    if options.empty:
        return None
    survey = options.iloc[-1].to_dict()
    target = survey['target']
    vintages = {}
    macro = features(archives, when, vintages=vintages)
    macro['input_vintages'] = vintages
    macro['trailing_average'] = macro['trailing_annual_average']
    return dict(**survey, **macro, origin=pd.Period(when, freq='M'),
                actual=labels.get(target, np.nan), available=available.get(target, pd.NaT))


def overlaps_2020(target):
    return target.year == 2020 or (target - 3).year == 2020


def build(raw, version, benchmark, as_of):
    archives = {key: archive(raw, filename) for key, filename in FILES.items()}
    surveys = annual_surveys(raw)
    labels, available = annual_releases(*first_releases(raw, archives['gdp']))
    current_month = pd.Period(as_of, freq='M')
    months = pd.period_range('1990-07', current_month - 1, freq='M')
    history = pd.DataFrame([row for month in months
                            if (row := opportunity(archives, surveys, labels, available, month.end_time.date()))])
    live = opportunity(archives, surveys, labels, available, as_of)
    if live is None:
        raise ValueError('No published survey covers a full year of real GDP growth')

    eligible = history[~history.target.map(overlaps_2020)]
    quarter_ends = history[history.origin.dt.month.mod(3).eq(0) & history.actual.notna()]
    development = quarter_ends[(quarter_ends.origin >= START) & (quarter_ends.available < HOLDOUT)]
    holdout = quarter_ends[(quarter_ends.origin >= HOLDOUT) & (quarter_ends.available < current_month)]
    with threadpool_limits(limits=1):
        def development_rmse(settings):
            result = predictions(eligible, development, settings)
            if result.empty or len(result) != len(development):
                raise ValueError('Incomplete one-year GDP development sample')
            return scores(result)['model']['rmse']

        settings = min(SETTINGS, key=development_rmse)
        test = predictions(eligible, holdout, settings)
        origins = pd.concat([history[history.origin >= HOLDOUT], pd.DataFrame([live])])
        weights = {}
        forecast = predictions(eligible, origins, settings, weights=weights)
    if test.empty or len(test) != len(holdout) or len(forecast) != len(origins):
        raise ValueError('Incomplete one-year GDP forecasts')

    columns = ['date', 'value', 'target_period', 'consensus', 'predicted_surprise', 'consensus_release']
    rows = forecast[columns].to_dict('records')
    for row in rows:
        target = pd.Period(row['target_period'], freq='Q')
        row['benchmark'] = four_quarter_growth([benchmark['growth'][str(q)]
                                               for q in pd.period_range(target - 3, target, freq='Q')])
    gaps = [row['value'] - row['benchmark'] for row in rows]
    scale = dict(min_gap=min(gaps), max_gap=max(gaps))
    for row in rows:
        row['position'] = dial_position(row['value'], row['benchmark'], scale)
    last = rows[-1]
    clean_test = test[~test.target_period.map(lambda q: overlaps_2020(pd.Period(q, freq='Q')))]
    return dict(input_vintages=live['input_vintages'], importance=weights, version=version, model='ridge', estimator_method=METHOD, kind='one_year_gdp',
                target_rate='four_quarter_growth', units='percent', as_of=as_of.isoformat(),
                as_of_month=last['date'], target_quarter=last['target_period'], value=last['value'],
                benchmark=last['benchmark'], benchmark_source=benchmark['url'], position=last['position'],
                scale=scale, history=rows, forecast_mode='consensus_plus_surprise',
                consensus=last['consensus'], predicted_surprise=last['predicted_surprise'],
                consensus_release=last['consensus_release'],
                excluded_training_growth_years=[2020],
                diagnostics=dict(holdout=scores(test), excluding_windows_overlapping_2020=scores(clean_test),
                                 start=test.target_period.iloc[0], end=test.target_period.iloc[-1],
                                 settings=dict(penalty=settings[0], surprise_weight=settings[1])),
                methodology='Four-quarter real GDP growth from the latest released survey quarter. '
                            'Ridge adjusts Philadelphia Fed survey consensus using real-time indicators. '
                            'Targets compound first-release quarterly growth rates. '
                            'Training excludes four-quarter growth windows that include 2020.')


if __name__ == '__main__':
    parser = ArgumentParser()
    parser.add_argument('--cache-dir', type=Path)
    parser.add_argument('--as-of', type=date.fromisoformat)
    args = parser.parse_args()
    as_of = args.as_of or datetime.now(ZoneInfo('America/New_York')).date()
    version = json.loads((ROOT / 'spending-manifest.json').read_bytes())['version']
    benchmark = json.loads((ROOT / 'automation/activity-potential.json').read_bytes())
    result = build(download(args.cache_dir), version, benchmark, as_of)
    atomic_json(ROOT / 'gdp-year-forecast.json', result)
    print(json.dumps({key: result[key] for key in ('target_quarter', 'value', 'consensus', 'diagnostics')}), flush=True)
