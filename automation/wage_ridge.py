"""Private-industry ECI wage growth, quarterly at an annual rate.

Average a direct ridge nowcast with a ridge correction to the latest
four-quarter wage growth rate. Penalties were chosen with rolling forecasts
for 2005 Q3 through 2009 Q4, before the 2010 Q1 start of the reported scores.
"""
import numpy as np
from sklearn.linear_model import Ridge

METHOD = "ridge-wage-blend-v1"
FOCUS = ("eciwag:year:lag0", "wgt_data_overall_overall:reported:lag0",
         "jtsqur:reported:lag0", "vacancy_unemployment:reported:lag0",
         "unrate:reported:lag0")
PARAMETERS = dict(direct_penalty=30., adjustment_penalty=1., direct_weight=.5,
                  min_observations=36, clip=3., focus=FOCUS)
DESCRIPTION = ("Two equally weighted ridge models nowcast annualized quarterly growth "
               "in private-industry ECI wages. One uses the full labor panel. The other "
               "adjusts trailing four-quarter wage growth using wage and labor tightness "
               "indicators. Historical estimates use revised data and approximate release lags.")


def _ridge(train, target, current, penalty):
    # Fit every preprocessing step on the released training sample alone.
    active = np.isfinite(train).sum(axis=0) >= PARAMETERS["min_observations"]
    if not active.any():
        raise ValueError("Insufficient wage predictor history")
    sample = train[:, active]
    mean = np.nanmean(sample, axis=0)
    scale = np.nanstd(sample, axis=0)
    scale[scale < 1e-8] = 1.

    def transform(values):
        z = (values - mean) / scale
        return np.nan_to_num(z, nan=0.).clip(-PARAMETERS["clip"], PARAMETERS["clip"])

    z = transform(sample)
    new = transform(current[:, active])
    model = Ridge(alpha=len(target) * penalty, solver="cholesky").fit(z, target)
    values = model.predict(new)
    # Signed last-reading components around the fitted training mean.
    effects = np.zeros(train.shape[1])
    slopes = np.zeros_like(effects)
    effects[active] = (new[-1] - z.mean(axis=0)) * model.coef_
    slopes[active] = model.coef_
    return values, effects, slopes, active


def fit_predict(train, target, current, features):
    """One fit can cover multiple months only if their released outcomes match."""
    if len(target) < 80 or not np.isfinite(target).all():
        raise ValueError("Insufficient released wage outcomes")
    focus = [features.index(name) for name in FOCUS]
    baseline = train[:, focus[0]]
    known = np.isfinite(baseline)
    trend = current[:, focus[0]]
    if not np.isfinite(trend).all():
        raise ValueError("Missing released four-quarter ECI wage growth")
    direct, effects, slopes, active = _ridge(
        train, target, current, PARAMETERS["direct_penalty"])
    correction, small_effects, small_slopes, small_active = _ridge(
        train[known][:, focus], target[known] - baseline[known],
        current[:, focus], PARAMETERS["adjustment_penalty"])
    # Account for the unstandardized ECI anchor in both the forecast and its
    # attribution. Its slope is one in raw units, or one SD in standardized units.
    small_effects[0] += trend[-1] - baseline[known].mean()
    small_slopes[0] += baseline[known].std()
    w = PARAMETERS["direct_weight"]
    adjusted = trend + correction
    values = w * direct + (1 - w) * adjusted
    if not np.isfinite(values).all():
        raise ValueError("Nonfinite wage prediction")
    effects *= w
    effects[focus] += (1 - w) * small_effects
    slopes *= w
    slopes[focus] += (1 - w) * small_slopes
    active[focus] |= small_active
    active[focus[0]] = True
    terms, importance = {}, {}
    for i in np.flatnonzero(active):
        key = features[i].split(":")[0]
        terms[key] = terms.get(key, 0.) + float(effects[i])
        importance[key] = importance.get(key, 0.) + abs(float(slopes[i]))
    total = sum(importance.values())
    if not np.isfinite(total) or total <= 0:
        raise ValueError("Invalid wage model importance")
    importance = {key: value / total for key, value in importance.items()}
    terms["Model baseline"] = float(values[-1]) - sum(terms.values())
    components = dict(direct=float(direct[-1]), adjusted=float(adjusted[-1]),
                      trailing=float(trend[-1]), adjustment=float(correction[-1]))
    return values, active, terms, importance, components
