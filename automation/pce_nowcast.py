"""Monthly headline PCE bridge regressions conditional on released CPI and PPI."""
from datetime import date
import math

import numpy as np


CPI = ("cpi", "core_cpi", "cpi_food", "cpi_energy", "cpi_shelter")
PPI = ("ppi", "ppi_core")


def fit_prediction(monthly, index, gap, signals):
    """Use the same PCE publication lag and predictor set throughout the fit."""
    target = monthly["headline"]

    def features(i):
        history = target[i-gap-2:i-gap+1]
        if len(history) != 3 or any(v is None for v in history):
            return None
        observed = [monthly[k][i] for k in signals]
        if any(v is None for v in observed):
            return None
        return [history[-1], sum(history)/3, *observed]

    x, y = [], []
    for i in range(max(gap+2, index-180), index-gap+1):
        row = features(i)
        if row is not None and target[i] is not None:
            x.append(row)
            y.append(target[i])
    now = features(index)
    if now is None or len(x) < 48:
        return None
    x, y = np.array(x), np.array(y)
    mean, scale = x.mean(axis=0), x.std(axis=0)
    scale[scale < 1e-10] = 1
    z = (x-mean)/scale
    beta = np.linalg.solve(z.T @ z + np.eye(z.shape[1]), z.T @ (y-y.mean()))
    return float(y.mean() + ((now-mean)/scale) @ beta)


def annualize(monthly):
    return 100*math.expm1(12*math.log1p(monthly/100))


def forecast(snapshot, today=None):
    dates = snapshot["dates"]
    month = (today or date.today()).strftime("%Y-%m")
    monthly = {s["id"]: s["rates"]["monthly"] for s in snapshot["series"]
               if s["id"] in ("headline", *CPI, *PPI)}
    target = monthly["headline"]
    latest = max(i for i, value in enumerate(target) if value is not None)
    estimates = []
    for i in range(latest+1, len(dates)):
        if dates[i] > month or i-latest > 3:
            break
        signals = [key for key in (*CPI, *PPI) if monthly[key][i] is not None]
        value = fit_prediction(monthly, i, i-latest, signals)
        if value is not None:
            inputs = [title for keys, title in ((CPI,"CPI"), (PPI,"PPI")) if any(k in signals for k in keys)]
            status = "Includes same-month " + " and ".join(inputs) if inputs else "Awaiting same-month CPI and PPI"
            estimates.append((i, annualize(value), status))
    return estimates


def add_nowcast(snapshot):
    dates = snapshot["dates"]
    estimates = forecast(snapshot)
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
                   "The regression uses recent PCE and available same-month CPI and PPI changes. "
                   + ". ".join(f"{dates[i]}: {status}" for i, _, status in estimates)+".",
        rates={"reported":values}))
    return estimates
