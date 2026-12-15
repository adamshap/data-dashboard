"""Monthly inflation bridge regressions conditional on available releases."""
from datetime import date
import json
from pathlib import Path
import math

import numpy as np

from pce_components import CPI_COMPONENTS, PPI_COMPONENTS, OUTPUT as COMPONENT_ARCHIVE
from inflation_bridge_inputs import BridgePanel, offset
from industry_ppi import INDUSTRIES, CODES


CPI = ("cpi", "core_cpi")
PPI = ("ppi", "ppi_ex_food_energy")
MEASURES = {"headline": "Headline PCE", "core": "Core PCE", "cpi": "Headline CPI", "core_cpi": "Core CPI"}


def release_signals(target):
    return PPI if target in CPI else CPI + PPI


def historical_example(history, period, gap, signals, *, measure="headline"):
    """A training row uses only first prints available before its target release."""
    target = history[measure].get(period)
    if target is None:
        return None
    y, m = map(int, period.split("-"))
    def earlier(lag):
        year, month = divmod(y*12+m-1-lag, 12)
        return f"{year}-{month+1:02}"
    lags = [history[measure].get(earlier(lag)) for lag in range(gap, gap+3)]
    observations = [history[k].get(period) for k in signals]
    if any(row is None or row[0] >= target[0] for row in lags+observations):
        return None
    values = [lags[0][1], sum(row[1] for row in lags)/3, *[row[1] for row in observations]]
    return values, target[1], target[0], max(row[0] for row in lags+observations)


def component_signals(history, period, signals, origin):
    components = [*CPI_COMPONENTS] if any(key in CPI for key in signals) else []
    if any(key in PPI for key in signals):
        components.extend(PPI_COMPONENTS)
    return tuple(code for code in components
                 if (row := history.get(code, {}).get(period)) and row[0] <= origin)


def complete_release_signals(history, period, signals, origin):
    # Aggregate releases and industry details can arrive on separate retries.
    # Keep the pre-PPI specification until every current-month price is usable.
    if any(key in PPI for key in signals):
        for code in PPI_COMPONENTS:
            row = history.get(code, {}).get(period)
            if not row or row[0] > origin or row[1] is None or not math.isfinite(row[1]):
                return [key for key in signals if key not in PPI]
    return signals


def load_first_releases():
    raw = json.loads(Path(__file__).with_name("pce-first-releases.json").read_bytes())
    raw.update(json.loads(COMPONENT_ARCHIVE.read_bytes()))
    return {key: series["observations"] for key, series in raw.items()}


def both_released(measure, signals):
    return measure in ("headline", "core") and any(k in signals for k in CPI) and any(k in signals for k in PPI)


def fit_prediction(history, period, gap, signals, origin, now, predictors=None, *, measure="headline", weights=None, early=False, terms=None, reduced_season=False):
    x, y = [], []
    # The detailed producer indexes are published without seasonal adjustment.
    has_nsa_components = any(code in PPI_COMPONENTS for code in signals)
    def season(month):
        return [float(int(month[-2:]) == j) for j in range(1, 13)]
    for past in sorted(history[measure]):
        if past >= period:
            break
        example = historical_example(history, past, gap, signals, measure=measure)
        if example and example[2] <= origin:
            features = example[0]
            if predictors is not None:
                features = [*features, *predictors.training_row(past, example[2])]
            if has_nsa_components:
                features = [*features, *season(past)]
            x.append(features)
            y.append(example[1])
    if len(x) < 48:
        return None
    x, y = x[-180:], y[-180:]
    names = [measure, measure, *signals]
    if predictors is not None:
        now = [*now, *predictors.values.values()]
        names.extend(predictors.values)
    if has_nsa_components:
        now = [*now, *season(period)]
    x, y = np.array(x), np.array(y)
    # Center missing predictor histories at the training mean, using no future data.
    # Screen short histories before fitting either bridge.
    active = np.isfinite(x).sum(axis=0) >= 36
    x = x[:, active]
    now = np.asarray(now)[active]
    mean = np.nanmean(x, axis=0)
    x = np.where(np.isfinite(x), x, mean)
    scale = x.std(axis=0)
    scale[scale < 1e-10] = 1
    z = (x-mean)/scale
    penalty = np.ones(z.shape[1])
    for i, code in enumerate(signals, start=2):
        if code in CPI_COMPONENTS or code in PPI_COMPONENTS or code == "WPU402101":
            penalty[i] = 24
    # Lagged industry changes supplement the pre-release nowcast.
    for i, name in enumerate(name for name, keep in zip(names, active) if keep):
        if name in INDUSTRIES:
            penalty[i] = 120
    if not early and both_released(measure, signals):
        # After both same-month reports, shrink lagged inflation, oil and
        # breadth much harder than published prices. Keep calendar controls.
        penalty[:2] = 1200
        penalty[2+len(signals):] = 1200
    if has_nsa_components:
        penalty[-12:] = 1200 if reduced_season else 24
    beta = np.linalg.solve(z.T @ z + np.diag(penalty), z.T @ (y-y.mean()))
    if weights is not None:
        fitted = (name for name, keep in zip(names, active) if keep)
        for name, coefficient in zip(fitted, beta):
            weights[name] = weights.get(name, 0.) + abs(float(coefficient))
    if terms is not None:
        terms["Model baseline"]=float(y.mean())
        columns=names+(["Seasonality"]*12 if has_nsa_components else [])
        for name,value in zip(np.array(columns)[active],((now-mean)/scale)*beta,strict=True):
            terms[str(name)]=terms.get(name,0.)+float(value)
    return float(y.mean() + ((now-mean)/scale) @ beta)


def direct_core(history, period, gap, origin, now, signals, predictors, details,
                detail_values, weights, method, terms):
    """Post-release core model with precise first prints and reduced month effects."""
    def value(key, month):
        row = history.get(key, {}).get(month)
        if row and row[0] <= origin and row[1] is not None and math.isfinite(row[1]):
            return row[1]

    cpi = value("CPILFESL", period)
    portfolio = value("WPU402101", period)
    lags = [value("PCEPILFE", offset(period, -gap-j)) for j in range(3)]
    if (None in (cpi, portfolio, *lags) or "ppi_ex_food_energy" not in signals
            or "core_cpi" not in signals or not PPI_COMPONENTS.keys() <= set(details)
            or not CPI_COMPONENTS.keys() <= set(details)):
        return None
    # Retain rounded training observations only where no vintage exists.
    precise = dict(history)
    for target, code in (("core", "PCEPILFE"), ("core_cpi", "CPILFESL")):
        precise[target] = {**history[target], **history[code]}
    core_signals = ("core_cpi", "ppi_ex_food_energy")
    current = [lags[0], sum(lags)/3, cpi, now[2+signals.index("ppi_ex_food_energy")]]
    inputs = predictors.without_cpi_breadth() if predictors is not None else None
    result, count = ridge_bridge(
        precise, period, gap, core_signals, origin, current, inputs,
        (*details, "WPU402101"), [*detail_values, portfolio], measure="core",
        weights=weights, terms=terms, reduced_season=True)
    if not count:
        return None
    if method is not None:
        method.update(model="direct_core_ridge", seasonal_penalty=1200, detailed_share=0.8)
    return result, count


def bridge_prediction(history, period, gap, signals, origin, now, predictors=None,
                      details=(), detail_values=(), *, measure="headline", weights=None, method=None, terms=None):
    if terms is not None:
        terms.clear()
    if weights is not None:
        weights.clear()
    released = history.get(measure, {}).get(period)
    if released and released[0] <= origin:
        return None, 0
    late = both_released(measure, signals)
    if method is not None:
        method.update(model="combined" if late and measure=="headline" else "bridge")
    if measure == "core" and late:
        result = direct_core(history, period, gap, origin, now, signals, predictors, details,
                             detail_values, weights, method, terms)
        if result is not None:
            return result
        # Keep the existing early model while precise releases are delayed.
        if method is not None:
            method.update(model="bridge_pending_detail")
        return ridge_bridge(history, period, gap, signals, origin, now, predictors, details,
                            detail_values, measure=measure, weights=weights, early=True, terms=terms)
    return ridge_bridge(history, period, gap, signals, origin, now, predictors, details,
                        detail_values, measure=measure, weights=weights, terms=terms)


def ridge_bridge(history, period, gap, signals, origin, now, predictors, details, detail_values,
                 *, measure, weights, early=False, terms=None, reduced_season=False):
    baseline = fit_prediction(history, period, gap, signals, origin, now, predictors, measure=measure, weights=weights, early=early, terms=terms)
    if baseline is None or not details:
        return baseline, 0
    # Prefer the detailed bridge once both price releases are available.
    share = 0.8 if not early and both_released(measure, signals) else 0.25
    split = 2 + len(signals)
    detailed_now = [*now[:split], *detail_values, *now[split:]]
    extra = {}
    detailed_terms = {} if terms is not None else None
    detailed = fit_prediction(history, period, gap, (*signals, *details), origin, detailed_now,
                              predictors, measure=measure, weights=extra, early=early, terms=detailed_terms,
                              reduced_season=reduced_season)
    if detailed is None:
        return baseline, 0
    if terms is not None:
        for key in terms.keys() | detailed_terms.keys():
            terms[key] = (1-share)*terms.get(key,0.) + share*detailed_terms.get(key,0.)
    if weights is not None:
        for key in weights.keys() | extra.keys():
            weights[key] = (1-share)*weights.get(key,0.) + share*extra.get(key,0.)
    return baseline + share*(detailed-baseline), len(details)


def annualize(monthly):
    return 100*math.expm1(12*math.log1p(monthly/100))


def ensure_pce_month(snapshot, today=None):
    """Reserve the first unpublished month even when other feeds end at PCE."""
    target = offset(snapshot["bea_through"], 1)
    if target <= snapshot["dates"][-1] or target > (today or date.today()).strftime("%Y-%m"):
        return
    snapshot["dates"].append(target)
    snapshot["latest_month"] = target
    for row in snapshot["series"]:
        for values in row["rates"].values():
            values.append(None)
        if "levels" in row:
            row["levels"].append(None)


def forecast(snapshot, today=None, *, measure="headline", weights=None, input_dates=None, method=None, terms=None):
    dates = snapshot["dates"]
    month = (today or date.today()).strftime("%Y-%m")
    monthly = {s["id"]: s["rates"]["monthly"] for s in snapshot["series"]
               if s["id"] in (measure, *CPI, *PPI)}
    history = load_first_releases()
    as_of = (today or date.today()).isoformat()
    # Direct BLS levels may arrive before the corresponding ALFRED vintage.
    # Use only the current snapshot's latest observation and never persist it
    # as a historical first print.
    stamp = snapshot["updated_at"][:10]
    if stamp <= as_of:
        for row in snapshot["series"]:
            code = CODES.get(row["id"])
            if code and row["through"] in dates:
                value = row["rates"]["monthly"][dates.index(row["through"])]
                if value is not None:
                    history.setdefault(code, {}).setdefault(row["through"], [stamp, value])
    panel = BridgePanel(snapshot, history, live_as_of=as_of)
    def available(key, pos):
        archived = history.get(key, {}).get(dates[pos])
        if archived and archived[0] <= as_of:
            return archived[1]
        # New dashboard releases can arrive before the archival calendar updates.
        # Match the one-decimal precision of the official release headlines.
        values = monthly.get(key)
        if values and values[pos] is not None and snapshot["updated_at"][:10] <= as_of:
            return round(values[pos], 1)
        return None
    latest = max(i for i in range(len(dates)) if available(measure, i) is not None)
    estimates = []
    for i in range(latest+1, len(dates)):
        if dates[i] > month or i-latest > 3:
            break
        signals = [key for key in release_signals(measure) if available(key,i) is not None]
        signals = complete_release_signals(history, dates[i], signals, as_of)
        lags = [available(measure, pos) for pos in range(latest-2,latest+1)]
        if any(v is None for v in lags):
            continue
        signal_sets = [signals, []] if measure in CPI and signals else [signals]
        for signals in signal_sets:
            details = component_signals(history, dates[i], signals, as_of)
            now = [lags[-1], sum(lags)/3, *[available(key,i) for key in signals]]
            predictors = panel.inputs(dates[i], as_of, signals, live=True)
            value, detail_count = bridge_prediction(
                history, dates[i], i-latest, signals, as_of, now, predictors,
                details, [available(key,i) for key in details], measure=measure,
                weights=weights if not estimates else None, method=method if not estimates else None,
                terms=terms if not estimates else None)
            if value is not None:
                break
        if value is not None:
            inputs = [title for keys, title in ((CPI,"CPI"), (PPI,"PPI")) if any(k in signals for k in keys)]
            if detail_count:
                inputs.append(f"{detail_count} detailed price components")
            if input_dates is not None and not estimates:
                if measure == "core" and detail_count > len(details):
                    predictors = predictors.without_cpi_breadth()
                    signals = ("core_cpi", "ppi_ex_food_energy")
                    details = (*details, "WPU402101")
                input_dates.update(predictors.dates)
                input_dates.update({key:dates[i] for key in (*signals,*details) if weights is None or key in weights})
            for key, title in (("commodity_wti","WTI"), ("commodity_brent","Brent")):
                if key in predictors.dates:
                    inputs.append(title + " through " + predictors.dates[key])
            status = "Includes " + " and ".join(inputs) if inputs else ""
            estimates.append((i, annualize(value), status))
    return estimates


def add_nowcast(snapshot, *, weights=None, input_dates=None, method=None, terms=None):
    dates = snapshot["dates"]
    estimates = forecast(snapshot, weights=weights, input_dates=input_dates, method=method, terms=terms)
    if not estimates:
        return []
    values = [None]*len(dates)
    for i, value, _ in estimates:
        values[i] = round(value, 4)
    latest = dates[estimates[-1][0]]
    snapshot["series"].append(dict(id="headline_pce_nowcast", name="Headline PCE inflation nowcast",
        source="Chart Genie", family="PCE", frequency="Monthly", through=latest, unit="percent",
        horizon="Month-over-month annualized", measure_type="forecast", chart_only=True,
        aliases=["PCE nowcast","current month PCE nowcast","headline PCE nowcast","PCE inflation nowcast"],
        definition="Model estimate of headline PCE inflation, month-over-month compounded at an annual rate. "
                   "The model uses first-release inflation, available CPI and PPI components, daily WTI and Brent averages, and 12-month and annualized one-month inflation breadth. Historical breadth uses revised indexes with release-date restrictions. "
                   + " ".join(f"{dates[i]}: {status}." for i, _, status in estimates if status),
        rates={"reported":values}))
    return estimates
