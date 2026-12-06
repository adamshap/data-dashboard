"""Walk forward through release dates and score against first-published headline PCE."""
from datetime import date, timedelta
from pce_wti import load_prices, oil_signal
import statistics

from pce_nowcast import CPI, PPI, annualize, bridge_prediction, component_signals, historical_example, load_first_releases


def evaluate(start="2020-01", include_wti=True, include_components=True):
    history = load_first_releases()
    oil_prices = load_prices() if include_wti else None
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
            features = example[0]
            if include_wti:
                cutoff = (date.fromisoformat(origin)-timedelta(days=7)).isoformat()
                oil = oil_signal(oil_prices, period, cutoff)
                if oil is None:
                    break
                features = [*features, oil[0]]
            prediction, _ = bridge_prediction(history,period,gap,signals,origin,features,oil_prices,
                                              details=details, detail_values=[history[k][period][1] for k in details])
            if prediction is None:
                break
            comparison[stage] = prediction
        if len(comparison) == len(stages):
            for stage, prediction in comparison.items():
                errors[stage].append((period,prediction-actual,annualize(prediction)-annualize(actual)))
        else:
            misses.append(period)
    return errors, misses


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
