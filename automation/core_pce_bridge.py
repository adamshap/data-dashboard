"""Post-CPI/PPI core PCE: six disjoint contributions plus a ridge residual."""
from functools import lru_cache
import gzip
import json
from pathlib import Path

import numpy as np

from industry_ppi import CODES
from inflation_bridge_inputs import offset

# BEA underlying detail lines. Each health care PPI predicts the same single
# health care price change, so its providers never enter the sum separately.
COMPONENTS = {
    5: ("CUSR0000SETA01",),    # new vehicles
    12: ("CUSR0000SETA02",),   # used vehicles
    154: ("CUSR0000SEHA",),    # tenant rent
    160: ("CUSR0000SEHC",),    # imputed owner rent
    172: tuple(CODES[key] for key in ("ppi_health", "ppi_hospitals", "ppi_general_hospitals",
                                      "ppi_physicians", "ppi_nursing", "ppi_labs", "ppi_home_health")),
    207: (CODES["ppi_air_domestic"],),
}
CORE = 374


@lru_cache(maxsize=1)
def detail():
    with gzip.open(Path(__file__).resolve().parents[1]/"pce-detail-data.json.gz") as f:
        data = json.load(f)
    series = {s["id"]:s["levels"] for s in data["series"]}
    def levels(kind, line):
        return dict(zip(data["dates"], series[f"pce_detail_{kind}_{line}"], strict=True))
    spending, changes = {}, {}
    for line in (*COMPONENTS, CORE):
        spending[line] = levels("nominal", line)
        prices = levels("price", line)
        changes[line] = {m:100*(v/prices[offset(m,-1)]-1) for m,v in prices.items()
                         if v and prices.get(offset(m,-1))}
    return spending, changes


def component_fit(history, period, origin, line, keys, prices):
    # Match unadjusted PPI movements to monthly PCE changes with month effects.
    def features(month):
        return [history[k][month][1] for k in keys] + [
            float(int(month[-2:]) == j) for j in range(1,13)]
    months = [m for m,(stamp,_) in history["headline"].items()
              if m < period and stamp <= origin and m in prices and
              all(m in history[k] and history[k][m][0] < stamp for k in keys)]
    if len(months) < 48:
        return None
    x = np.array([features(m) for m in months])
    y = np.array([prices[m] for m in months])
    sd = x.std(0)
    sd[sd == 0] = 1
    z = (x-x.mean(0))/sd
    penalty = [12 if line == 172 else 2]*len(keys) + [12]*12
    beta = np.linalg.solve(z.T@z + np.diag(penalty), z.T@(y-y.mean()))
    prediction = y.mean() + (features(period)-x.mean(0))/sd@beta
    return float(prediction), dict(zip(keys,beta))


def reconstruct(history, period, gap, origin, details):
    spending, changes = detail()
    prior = offset(period,-gap)
    if not spending[CORE].get(prior):
        return None
    contributions, weights = {}, {}
    for line, codes in COMPONENTS.items():
        keys = [k for k in codes if k in details and history[k][period][0] <= origin]
        if not keys or not spending[line].get(prior):
            continue  # Keep a missing component in the residual on both sides.
        result = component_fit(history,period,origin,line,keys,changes[line])
        if result is None:
            continue
        estimate, beta = result
        share = spending[line][prior]/spending[CORE][prior]
        contributions[line] = share*estimate
        for key,value in beta.items():
            weights[key] = share*abs(float(value))
    if not contributions:
        return None
    # Consistent revised BEA total and parts. Keep first-print release dates
    # for eligibility and never use the target month's BEA prices or shares.
    residual = {}
    for m,(stamp,_) in history["core"].items():
        prev = offset(m,-1)
        if m >= period or stamp > origin or not spending[CORE].get(prev) or m not in changes[CORE]:
            continue
        if all(m in changes[i] and spending[i].get(prev) for i in contributions):
            parts = sum(spending[i][prev]/spending[CORE][prev]*changes[i][m] for i in contributions)
            residual[m] = (stamp,changes[CORE][m]-parts)
    months = [offset(prior,-j) for j in range(3)]
    if not all(m in residual for m in months):
        return None
    lags = [residual[m][1] for m in months]
    return residual, [lags[0],sum(lags)/3], contributions, weights
