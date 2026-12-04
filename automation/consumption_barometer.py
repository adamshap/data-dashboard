"""Forecast forward three-month real PCE growth with expanding-window boosted trees."""
import hashlib
import json
from pathlib import Path

import numpy as np
import pandas as pd
from xgboost import XGBRegressor
from threadpoolctl import threadpool_limits

from activity_barometer import dial_position, publication_lag
from barometer import atomic_json

ROOT = Path(__file__).resolve().parents[1]


def build(data, version):
    dates = pd.PeriodIndex(data["dates"], freq="M")
    levels = next(s["levels"] for s in data["series"] if s["id"] == "real_pce")
    pce = pd.Series(levels, index=dates, dtype=float)
    dates = pd.period_range(dates.min(), pce.last_valid_index(), freq="M")
    pce = pce.reindex(dates)
    target = 100 * ((pce.shift(-3) / pce) ** 4 - 1)
    trend = 100 * ((pce / pce.shift(120)) ** 0.1 - 1)
    features = []
    for series in sorted(data["series"], key=lambda s: s["id"]):
        if series.get("dashboard_only"):
            continue
        rates = series["rates"]
        # Restrict observations to the base month or earlier, allowing one
        # month for PCE publication and additional delays for slower releases.
        delay = max(0, publication_lag(series) - 1)
        for rate in ("reported", "monthly", "three", "year"):
            if rate not in rates:
                continue
            values = pd.Series(rates[rate], index=pd.PeriodIndex(data["dates"], freq="M"), dtype=float)
            released = values.reindex(dates).shift(delay).ffill(limit=3)
            features.extend(released.shift(lag) for lag in (0, 1, 3))
    X = np.column_stack(features)
    history = []
    with threadpool_limits(limits=1):
        for i in np.flatnonzero((dates >= "2005-01") & trend.notna()):
            train = (dates >= "1985-01") & (dates <= dates[i] - 3) & target.notna()
            active = np.isfinite(X[train]).sum(axis=0) >= 36
            model = XGBRegressor(n_estimators=80, learning_rate=.04, max_depth=2,
                                 min_child_weight=12, reg_lambda=20, colsample_bytree=.5,
                                 tree_method="hist", max_bin=32, n_jobs=2, random_state=41)
            model.fit(X[train][:, active], target[train])
            value = float(model.predict(X[i:i+1, active])[0])
            history.append(dict(date=str(dates[i]), value=value, benchmark=float(trend.iloc[i])))
    gaps = [r["value"] - r["benchmark"] for r in history]
    scale = dict(min_gap=min(gaps), max_gap=max(gaps))
    for row in history:
        row["position"] = dial_position(row["value"], row["benchmark"], scale)
    return dict(version=version, model="xgboost", kind="consumption", units="percent",
                target_rate="forward_three_month_annualized", forecast_horizon_months=3,
                as_of=str(dates[-1]), target_end=str(dates[-1]+3), history=history,
                value=history[-1]["value"], benchmark=history[-1]["benchmark"], position=history[-1]["position"])


if __name__ == "__main__":
    raw = (ROOT / "spending-data.json").read_bytes()
    version = json.loads((ROOT / "spending-manifest.json").read_bytes())["version"]
    digest = hashlib.sha256(raw + Path(__file__).read_bytes()).hexdigest()
    output = ROOT / "consumption-barometer.json"
    old = json.loads(output.read_bytes()) if output.exists() else {}
    if old.get("source_sha256") != digest or old.get("version") != version:
        result = build(json.loads(raw), version)
        atomic_json(output, dict(result, source_sha256=digest))
