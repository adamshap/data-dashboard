"""Walk forward through release dates and score against first-published headline PCE."""
from datetime import date, timedelta
import json
from pathlib import Path
from inflation_bridge_inputs import BridgePanel
import statistics

from pce_nowcast import CPI, PPI, annualize, bridge_prediction, component_signals, historical_example, load_first_releases, release_signals


def historical_panel(history, include_oil=True):
    snapshot = json.loads((Path(__file__).resolve().parents[1]/"data.json").read_bytes())
    return BridgePanel(snapshot, history, include_oil=include_oil)


def evaluate(start="2020-01", include_wti=True, include_components=True, *, panel=None, latest_terms=None):
    history = load_first_releases()
    panel = panel or historical_panel(history, include_wti)
    stages = {"Prior PCE": (), "CPI": CPI, "PPI": PPI, "CPI and PPI": CPI+PPI}
    errors = {stage: [] for stage in stages}
    misses = []
    for period, (release, actual) in sorted(history["headline"].items()):
        if period < start:
            continue
        comparison = {}
        for stage, signals in stages.items():
            inputs = [history[k].get(period) for k in signals]
            if any(row is None for row in inputs):
                break
            # At the pre-release stage, use the latest prior PCE print before the first BLS release.
            all_inputs = [history[k].get(period) for k in CPI+PPI]
            if any(row is None for row in all_inputs):
                break
            origin = max(row[0] for row in inputs) if inputs else min(row[0] for row in all_inputs)
            if origin >= release:
                break
            prior = max((d for d, (r, _) in history["headline"].items() if d < period and r <= origin),default=None)
            if not prior:
                break
            a,b = (date.fromisoformat(d+"-01") for d in (period,prior))
            gap = (a.year-b.year)*12+a.month-b.month
            details = component_signals(history, period, signals, origin) if include_components else ()
            example = historical_example(history,period,gap,signals)
            if example is None or example[3]>origin:
                break
            predictors = panel.inputs(period, origin, signals)
            terms={} if latest_terms is not None else None
            prediction, _ = bridge_prediction(history, period, gap, signals, origin, example[0], predictors,
                                              details=details, detail_values=[history[k][period][1] for k in details],terms=terms)
            if prediction is None:
                break
            comparison[stage] = prediction
        if len(comparison) == len(stages):
            if latest_terms is not None:
                latest_terms.clear()
                latest_terms.update(terms)
            for stage, prediction in comparison.items():
                errors[stage].append((period,prediction-actual,annualize(prediction)-annualize(actual)))
        else:
            misses.append(period)
    return errors, misses


def evaluate_measure(measure, history, start="2020-01", *, panel=None, latest_terms=None):
    """Recreate each monthly estimate as of the day before its first release."""
    targets = history[measure]
    panel = panel or historical_panel(history)
    rows = []
    for period, (release, _) in sorted(targets.items()):
        if period < start:
            continue
        before_release = date.fromisoformat(release) - timedelta(days=1)
        origin = before_release.isoformat()
        prior = max((day for day, (published, _) in targets.items()
                     if day < period and published <= origin), default=None)
        if prior is None:
            continue
        a, b = (date.fromisoformat(day+"-01") for day in (period, prior))
        gap = (a.year-b.year)*12+a.month-b.month
        signals = tuple(key for key in release_signals(measure)
                        if (row := history[key].get(period)) and row[0] <= origin)
        signal_sets = (signals, ()) if measure in CPI and signals else (signals,)
        for inputs in signal_sets:
            example = historical_example(history, period, gap, inputs, measure=measure)
            if example is None or example[3] > origin:
                continue
            details = component_signals(history, period, inputs, origin)
            predictors = panel.inputs(period, origin, inputs)
            terms={} if latest_terms is not None else None
            value, _ = bridge_prediction(history, period, gap, inputs, origin, example[0], predictors,
                                         details=details,
                                         detail_values=[history[k][period][1] for k in details], measure=measure,terms=terms)
            if value is not None:
                if latest_terms is not None:
                    latest_terms.clear()
                    latest_terms.update(terms)
                rows.append((period, annualize(value)))
                break
    return rows


def report():
    errors, misses = evaluate()
    for stage, rows in errors.items():
        monthly = [abs(x) for _,x,_ in rows]
        annual = [abs(x) for _,_,x in rows]
        print(stage, len(rows), rows[0][0], rows[-1][0], "MAE m/m", round(statistics.mean(monthly),4),
              "annualized",round(statistics.mean(annual),3),"within 0.10 pp",sum(v<=.1 for v in monthly),
              "max",max((abs(value),day) for day,value,_ in rows))
    print("Missing or out-of-order releases:", ", ".join(misses))


if __name__ == "__main__":
    report()
