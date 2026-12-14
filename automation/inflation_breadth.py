"""Inflation breadth from disjoint component indexes and spending weights.

Thresholds apply to unrounded 12-month or annualized one-month price changes.
CPI can use 63 categories if a single comparison price was unpublished.
PCE category definitions are the ISMI's versioned BEA mapping. CPI requires
its own explicit, non-overlapping BLS component mapping.
"""
from datetime import datetime, timezone, timedelta
from io import BytesIO
from pathlib import Path
from zipfile import BadZipFile
import re
import json
import urllib.request

import numpy as np
import pandas as pd
from inflation_breadth_ids import PCE_IDS, CPI_IDS

CATEGORIES = Path(__file__).with_name('ismi-categories.csv')
THRESHOLDS = {'ge3': (3., 'ge'), 'ge4': (4., 'ge'), 'lt0': (0., 'lt')}
ROOT = Path(__file__).resolve().parents[1]
CPI_WEIGHT_METHOD = 'The weighted series uses the latest complete set of BLS December expenditure weights available for each year. The dashboard carries those weights forward until a newer complete set is available.'
CPI_PARTS = ['11.USFoodBeverage', '12.USHousing', '13.USApparel', '14.USTransportation', '15.USMedical', '16.USRecreation', '17.USEducationAndCommunication', '18.USOtherGoodsAndServices']


def cpi_categories():
    mapping = pd.read_csv(Path(__file__).with_name('cpi-breadth-categories.csv'))
    if len(mapping) != 64 or mapping.item_code.duplicated().any():
        raise ValueError('CPI breadth mapping changed; review category coverage')
    return mapping


def cpi_prices(fetch, expected):
    """Official BLS history, supplemented by the newer API release if needed."""
    codes = ['CUUR0000' + code for code in cpi_categories().item_code]
    frames = []
    cached = ROOT/'automation/cpi-breadth-prices.csv.gz'
    for part in CPI_PARTS:
        try:
            raw = fetch('https://downloadt.bls.gov/pub/time.series/cu/cu.data.' + part)
        except OSError as error:
            # One failed archive invalidates the bulk set. Reuse the verified
            # history and obtain the same NSA series IDs from CPI detail.
            if not cached.exists():
                raise
            saved = pd.read_csv(cached, index_col=0)
            if list(saved.columns) != codes or saved.index.has_duplicates:
                raise ValueError('Invalid CPI breadth cache') from error
            saved.index = pd.PeriodIndex(saved.index, freq='M')
            month = pd.Period(expected, freq='M')
            if saved.index[-1] < month - 1 or saved.index[-1] > month:
                raise ValueError('CPI breadth needs an uninterrupted source history') from error
            if saved.index[-1] < month or saved.iloc[-1].isna().any():
                from cpi_detail import latest_api_points
                points = latest_api_points(set(codes), expected)
                if set(points) != set(codes) or not all(np.isfinite(x) and x > 0 for x in points.values()):
                    raise ValueError('BLS detail missing current breadth indexes for '+expected) from error
                saved.loc[month] = [points[c] for c in codes]
                saved.to_csv(cached, compression={'method':'gzip', 'mtime':0})
            print(f'CPI breadth: bulk unavailable ({error}), using verified BLS indexes through {expected}')
            saved.columns = cpi_categories().item_code.tolist()
            return saved
        f = pd.read_csv(BytesIO(raw), sep='\t', dtype=str)
        f.columns = f.columns.str.strip()
        f['series_id'] = f.series_id.str.strip()
        f['period'] = f.period.str.strip()
        f = f[f.series_id.isin(codes) & f.period.str.fullmatch(r'M(0[1-9]|1[0-2])')].copy()
        f['date'] = f.year.str.strip() + '-' + f.period.str[1:]
        f['value'] = pd.to_numeric(f.value, errors='coerce')
        frames.append(f[['date', 'series_id', 'value']])
    f = pd.concat(frames)
    if f.duplicated(['date', 'series_id']).any():
        raise ValueError('Duplicate CPI component observation')
    p = f.pivot(index='date', columns='series_id', values='value').reindex(columns=codes)
    p.index = pd.PeriodIndex(p.index, freq='M')
    p = p.reindex(pd.period_range('2009-12', max(p.index[-1], pd.Period(expected, freq='M')), freq='M'))
    # API calls are bounded to three batches and only needed if bulk files lag.
    if p.loc[pd.Period(expected, freq='M')].isna().any():
        state_path = ROOT/'automation/breadth-api-state.json'
        state = json.loads(state_path.read_text(encoding='utf8')) if state_path.exists() else {}
        now = datetime.now(timezone.utc)
        last = state.get('checked_at')
        if last and now - datetime.fromisoformat(last) < timedelta(hours=6) and state.get('expected') == expected:
            if cached.exists():
                saved = pd.read_csv(cached, index_col=0)
                saved.index = pd.PeriodIndex(saved.index, freq='M')
                p = p.fillna(saved)
        else:
            state_path.write_text(json.dumps(dict(checked_at=now.isoformat(), expected=expected))+'\n', encoding='utf8')
            for start in range(0, len(codes), 25):
                batch = codes[start:start+25]
                body = json.dumps(dict(seriesid=batch, startyear=str(int(expected[:4])-2), endyear=expected[:4])).encode()
                request = urllib.request.Request('https://api.bls.gov/publicAPI/v2/timeseries/data/', data=body, headers={'Content-Type':'application/json'})
                with urllib.request.urlopen(request, timeout=60) as response:
                    result = json.load(response)
                if result['status'] != 'REQUEST_SUCCEEDED' or {s['seriesID'] for s in result['Results']['series']} != set(batch):
                    raise ValueError('BLS CPI component API unavailable')
                for series in result['Results']['series']:
                    for row in series['data']:
                        if not re.fullmatch(r'M(0[1-9]|1[0-2])', row['period']):
                            continue
                        at = pd.Period(row['year']+'-'+row['period'][1:], freq='M')
                        if at in p.index:
                            p.loc[at, series['seriesID']] = pd.to_numeric(row['value'], errors='coerce')
    if p.loc[pd.Period(expected, freq='M')].isna().any():
        raise ValueError('CPI breadth components not complete for ' + expected + '; retry after API cooldown')
    p = p.loc[:expected]
    p.to_csv(ROOT/'automation/cpi-breadth-prices.csv.gz', compression={'method':'gzip', 'mtime':0})
    p.columns = cpi_categories().item_code.tolist()
    return p


def cpi_weights(prices, fetch):
    """Use the latest complete December weight set eligible for each year."""
    path = Path(__file__).with_name('cpi-breadth-weights.json')
    cache = json.loads(path.read_text(encoding='utf8'))
    archived = cache['years']
    mapping = cpi_categories()

    def complete(values):
        return (set(values) == set(prices.columns)
                and all(np.isfinite(weight) and weight >= 0 for weight in values.values())
                and abs(sum(values.values()) - 100) <= .02)

    def normalized(value):
        return re.sub('[^a-z0-9]', '', str(value).lower())

    available = {int(year): values for year, values in archived.items() if complete(values)}
    changed = False
    for year in sorted({d.year - 1 for d in prices.index if d.year >= 2010}):
        if year in available:
            continue
        try:
            raw = fetch(f'https://blsmon1.bls.gov/cpi/tables/relative-importance/{year}.xlsx')
            rows = {}
            for row in pd.read_excel(BytesIO(raw), header=None).itertuples(index=False, name=None):
                if len(row) < 3:
                    continue
                try:
                    rows.setdefault(normalized(row[1]), float(row[2]))
                except (ValueError, TypeError):
                    pass
            values = {r.item_code: rows[normalized(r.item_name)] for r in mapping.itertuples()
                      if normalized(r.item_name) in rows}
        except (OSError, ValueError, BadZipFile) as error:
            print(f'CPI breadth: December {year} weights unavailable ({error})')
            continue
        if not complete(values):
            print(f'CPI breadth: December {year} weights do not cover the basket')
            continue
        available[year] = archived[str(year)] = values
        changed = True

    weights = pd.DataFrame(np.nan, index=prices.index, columns=prices.columns)
    for year in sorted(set(prices.index.year)):
        vintage = max((v for v in available if v < year), default=None)
        if vintage is not None:
            weights.loc[prices.index.year == year] = [available[vintage][code] for code in prices.columns]
    if changed:
        path.write_text(json.dumps(cache, indent=2)+'\n', encoding='utf8')
    return weights


def items(frame, monthly, family, **metadata):
    result = []
    for weight in ('raw', 'weighted'):
        for threshold, label in [('ge3','≥3%'), ('ge4','≥4%'), ('lt0','<0%')]:
            values = frame[weight+'_'+threshold]
            valid = values.dropna()
            if valid.empty:
                raise ValueError('No complete inflation breadth history')
            kind = 'Category share' if weight == 'raw' else 'Expenditure share'
            definition = (f'{kind} with inflation {label}. The reported share uses 12-month changes. '
                'The m/m share applies the same cutoff to each one-month change compounded for 12 months. ' +
                ('128 ISMI PCE categories; excludes the two negative accounting adjustments. Prior-month spending weights.' if family == 'PCE' else
                 '64 non-overlapping CPI-U categories; NSA indexes. ' + CPI_WEIGHT_METHOD +
                 ' Household furnishings and operations is one category to retain full coverage. A single missing comparison price reduces the basket to 63 categories. Larger gaps stay blank.'))
            result.append(dict(id=family.lower()+'_breadth_'+weight+'_'+threshold, name=f'{family} {kind.lower()}: {label}',
                source='BEA' if family == 'PCE' else 'BLS · CPI breadth', family=family, frequency='Monthly',
                measure_type='breadth', unit='percent', horizon='Share (%) · 12-month or annualized 1-month inflation', definition=definition,
                through=str(valid.index[-1]), _rates={'reported':values, 'monthly':monthly[weight+'_'+threshold]}, **metadata))
    return result


def pce_items(raw):
    prices, weights, released = parse_pce(raw)
    frame, meta = shares(prices, weights, negative_policy='exclude')
    if meta['category_count'] != 128:
        raise ValueError('PCE breadth accounting adjustments changed')
    monthly, _ = shares(prices, weights, negative_policy='exclude', months=1)
    return items(frame, monthly, 'PCE', source_release_date=released)


def cpi_items(fetch, expected):
    prices = cpi_prices(fetch, expected)
    weights = cpi_weights(prices, fetch)
    return cpi_breadth_items(prices, weights, expected)


def cpi_breadth_items(prices, weights, expected):
    if len(prices.columns) != 64 or str(prices.index[-1]) != expected:
        raise ValueError('CPI breadth panel does not match the current release')

    def comparable_shares(months):
        frame, _ = shares(prices, weights, negative_policy='exclude', weight_lag=0, months=months)
        # Only relax the comparison basket if one base index is unavailable.
        # The current observation must cover all 64 categories.
        base = prices.shift(months)
        partial = prices.notna().all(axis=1) & base.notna().sum(axis=1).eq(63)
        omitted = {}
        for month in prices.index[partial]:
            missing = base.loc[month].index[base.loc[month].isna()][0]
            comparable, _ = shares(prices.drop(columns=missing), weights.drop(columns=missing),
                                   negative_policy='exclude', weight_lag=0, months=months)
            frame.loc[month] = comparable.loc[month]
            omitted[str(month)] = missing
        return frame, omitted

    frame, omitted = comparable_shares(12)
    monthly, monthly_omitted = comparable_shares(1)
    result = items(frame, monthly, 'CPI', source_as_of=expected, omitted_categories=omitted,
                   monthly_omitted_categories=monthly_omitted)
    names = cpi_categories().set_index('item_code').item_name
    for series in result:
        for rate, omissions in [('y/y', omitted), ('m/m', monthly_omitted)]:
            if expected in omissions:
                series['definition'] += f' {expected} {rate} excludes {names[omissions[expected]].lower()}.'
        if series['through'] != expected:
            series['gap_month'] = expected
    return result


def categories():
    frame = pd.read_csv(CATEGORIES)
    for key in ('haver_code', 'bea_price', 'bea_spending'):
        if frame[key].isna().any() or frame[key].duplicated().any():
            raise ValueError('Missing or duplicate ISMI category: ' + key)
    if len(frame) != 130:
        raise ValueError('ISMI category count changed; review the mapping')
    return frame


def parse_pce(raw, *, include_lines=False):
    """Read both monthly BEA tables; preserve the ISMI subtraction sign."""
    mapping = categories()
    panels = []
    release_dates = []
    for sheet, field in [('U20404-M', 'bea_price'), ('U20405-M', 'bea_spending')]:
        frame = pd.read_excel(BytesIO(raw), sheet_name=sheet, header=None)
        published = re.search(r'Data published (\w+ \d+, \d{4})', str(frame.iloc[4, 0]))
        if not published:
            raise ValueError('BEA breadth publication date missing')
        release_dates.append(datetime.strptime(published[1], '%B %d, %Y').date().isoformat())
        if field == 'bea_price' and include_lines:
            price_lines = frame.iloc[8:,[0,2]].set_axis(['line','code'],axis=1)
            price_lines = price_lines.assign(line=pd.to_numeric(price_lines.line,errors='coerce')).dropna()
        header = frame.iloc[7]
        columns = [i for i, value in header.items() if re.fullmatch(r'\d{4}M\d{2}', str(value))]
        dates = pd.PeriodIndex([str(header[i]).replace('M', '-') for i in columns], freq='M')
        if dates.empty or not dates.equals(pd.period_range(dates[0], dates[-1], freq='M')):
            raise ValueError('Invalid BEA breadth dates')
        lookup = mapping.set_index(field)
        found = {}
        for _, row in frame.iterrows():
            code = row[2]
            if not isinstance(code, str) or code not in lookup.index:
                continue
            values = pd.Series(pd.to_numeric(row[columns], errors='coerce').to_numpy(), index=dates, dtype=float)
            # BEA repeats identical lines under its functional breakdown.
            if code in found and not found[code].equals(values):
                raise ValueError('Conflicting BEA breadth component: ' + code)
            found[code] = values
        if set(found) != set(lookup.index):
            raise ValueError('Missing BEA breadth components: ' + ', '.join(sorted(set(lookup.index) - set(found))))
        panel = pd.DataFrame({row.haver_code: found[getattr(row, field)] for row in mapping.itertuples()})
        if field == 'bea_spending':
            for row in mapping.itertuples():
                if row.subtract:
                    panel[row.haver_code] *= -1
        panels.append(panel)
    if release_dates[0] != release_dates[1] or not panels[0].index.equals(panels[1].index):
        raise ValueError('BEA breadth price and spending vintages differ')
    if (panels[0].stack() <= 0).any():
        raise ValueError('Nonpositive component price index')
    panels.append(release_dates[0])
    return (*panels,price_lines) if include_lines else tuple(panels)


def shares(prices, weights, *, negative_policy, weight_lag=1, months=12):
    """Return raw and expenditure shares in percent (not fractions).

    Caller must explicitly choose exclusion or signed treatment of accounting
    adjustments. PCE uses the ISMI's lagged nominal expenditure convention.
    No silent dropping, filling or reweighting of missing observations.
    """
    if negative_policy not in ('exclude', 'signed'):
        raise ValueError('Specify accounting-adjustment treatment')
    if not isinstance(weight_lag, int) or weight_lag < 0:
        raise ValueError('Invalid weight lag')
    if not prices.index.equals(weights.index) or not prices.columns.equals(weights.columns):
        raise ValueError('Prices and weights must have identical components and dates')
    if prices.columns.has_duplicates or prices.index.has_duplicates or prices.empty:
        raise ValueError('Empty or duplicate component panel')
    dates = prices.index
    if not isinstance(dates, pd.PeriodIndex) or not dates.equals(pd.period_range(dates[0], dates[-1], freq='M')):
        raise ValueError('Component panel must use consecutive monthly dates')
    if not np.isfinite(prices.to_numpy()[prices.notna().to_numpy()]).all() or (prices.stack() <= 0).any():
        raise ValueError('Invalid component price index')
    if not np.isfinite(weights.to_numpy()[weights.notna().to_numpy()]).all():
        raise ValueError('Invalid component spending')
    negative = (weights < 0).any()
    if ((weights > 0).any() & negative).any():
        raise ValueError('Component spending changes sign; review classification')
    if negative_policy == 'exclude':
        prices = prices.loc[:, ~negative]
        weights = weights.loc[:, ~negative]
    if prices.shape[1] == 0:
        raise ValueError('No eligible components')
    if months not in (1, 12):
        raise ValueError('Breadth requires a one-month or twelve-month comparison')
    ratio = prices / prices.shift(months)
    inflation = (ratio ** 12 - 1) * 100 if months == 1 else (ratio - 1) * 100
    w = weights.shift(weight_lag)
    total = w.sum(axis=1, min_count=len(w.columns))
    complete = inflation.notna().all(axis=1)
    weighted_complete = complete & w.notna().all(axis=1) & (total > 0)
    result = {}
    for key, (threshold, comparison) in THRESHOLDS.items():
        # Avoid a floating-point division turning exactly 3% into 2.999999999.
        equal = pd.DataFrame(np.isclose(inflation, threshold, rtol=0, atol=1e-10), index=dates, columns=inflation.columns)
        selected = ((inflation >= threshold) | equal) if comparison == 'ge' else ((inflation < threshold) & ~equal)
        result['raw_' + key] = (selected.mean(axis=1) * 100).where(complete)
        result['weighted_' + key] = (w.where(selected, 0).sum(axis=1) / total * 100).where(weighted_complete)
    return pd.DataFrame(result), dict(category_count=len(prices.columns), negative_policy=negative_policy, weight_lag_months=weight_lag, inflation_horizon_months=months)
