"""Walk forward through release dates and score against first-published headline PCE."""
from datetime import date
import statistics

from pce_nowcast import CPI, PPI, annualize, fit_prediction, historical_example, load_first_releases


def evaluate(start="2020-01"):
    history = load_first_releases()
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
            example = historical_example(history,period,gap,signals)
            if example is None or example[3]>origin:
                break
            prediction = fit_prediction(history,period,gap,signals,origin,example[0])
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
