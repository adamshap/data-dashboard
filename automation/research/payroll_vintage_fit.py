from pathlib import Path
import sys,json,time
import numpy as np
import pandas as pd
from threadpoolctl import threadpool_limits
ROOT=Path.cwd();OUT=ROOT/'scratch/employment-vintage';sys.path.insert(0,str(ROOT/'automation'))
import employment_barometer as e
comparison=pd.read_csv(ROOT/'scratch/employment-consensus/scored-comparison.csv')
first=e.first_releases((ROOT/'scratch/employment-barometer/employ_level_first_second_third.xlsx').read_bytes())
current=json.loads((ROOT/'automation/employment-barometer-state.json').read_text())['parameters']
settings_file=OUT/'pretest-settings.json'
initial=np.load(OUT/'matrices'/(comparison.iloc[0].target+'.npz'))
dates=pd.PeriodIndex(initial['dates'],freq='M');periods=dates-1;y=first.reindex(periods).to_numpy();available=periods+2
train=np.flatnonzero((dates<dates[-1])&(available<=dates[-1])&np.isfinite(y))
with threadpool_limits(limits=2):
    if not settings_file.exists():
        chosen,validation=e.tune_payroll(initial['vintage'][train],y[train],available[train],dates[train])
        settings_file.write_text(json.dumps(dict(chosen=chosen,validation=validation,cutoff=str(initial['cutoff']),last_training_target=str(periods[train][-1])),indent=2))
    chosen=json.loads(settings_file.read_text())['chosen']
    print('Settings selected before test period:',chosen,'current settings:',current,flush=True)
    variants={'vintage':('vintage',current),'revised_matched':('revised',current)}
    if chosen!=current:variants.update({'vintage_pretest':('vintage',chosen),'revised_pretest':('revised',chosen)})
    output=OUT/'predictions.jsonl'
    done={r['target']:r for r in [json.loads(x) for x in output.read_text().splitlines()]} if output.exists() else {}
    for i,row in comparison.iterrows():
        if row.target in done:continue
        path=OUT/'matrices'/(row.target+'.npz')
        while not path.exists():time.sleep(1)
        z=np.load(path);dates=pd.PeriodIndex(z['dates'],freq='M');periods=dates-1;y=first.reindex(periods).to_numpy()
        train=np.flatnonzero((dates<dates[-1])&(periods+2<=dates[-1])&np.isfinite(y))
        assert periods[-1]==pd.Period(row.target,'M'),row.target
        values={};active_counts={}
        for name,(source,params) in variants.items():
            X=z[source];model,active=e.payroll_fit(X[train],y[train],params)
            values[name]=float(e.predict(model,active,X[-1:])[0]);active_counts[name]=int(active.sum())
        rec=dict(target=row.target,release=row.release,cutoff=str(z['cutoff']),actual=float(row.actual),consensus=float(row.consensus),previous_revised_full=float(row.model),**values,
                 active_features=active_counts,coverage=json.loads(str(z['coverage'])))
        with output.open('a') as f:f.write(json.dumps(rec)+'\n')
        done[row.target]=rec
        if (i+1)%10==0 or i==0:print('Fitted',i+1,'/',len(comparison),row.target,{k:round(v,1) for k,v in values.items()},flush=True)
    frame=pd.DataFrame(sorted(done.values(),key=lambda r:r['target']))
    names=['vintage','revised_matched','consensus']+(['vintage_pretest','revised_pretest'] if chosen!=current else [])
    scores={};rng=np.random.default_rng(20261202)
    for label,part in [('all',frame),('excluding_2020',frame[~frame.target.str.startswith('2020')]),('2021_onward',frame[frame.target>='2021-01']),('2023_onward',frame[frame.target>='2023-01']),('2026',frame[frame.target>='2026-01'])]:
        err=part[names].sub(part.actual,axis=0);comparisons={}
        for model in [n for n in names if n.startswith('vintage')]:
            delta=(err.consensus.abs()-err[model].abs()).to_numpy();boot=[]
            for _ in range(5000):
                starts=rng.integers(0,len(delta),size=int(np.ceil(len(delta)/3)))
                indices=np.concatenate([(s+np.arange(3))%len(delta) for s in starts])[:len(delta)]
                boot.append(float(delta[indices].mean()))
            comparisons[model]=dict(mae_improvement_thousands=float(delta.mean()),wins=int((delta>0).sum()),
                block_bootstrap_95ci=np.quantile(boot,[.025,.975]).tolist())
        scores[label]=dict(n=len(part),mae=err.abs().mean().to_dict(),rmse=err.pow(2).mean().pow(.5).to_dict(),bias=err.mean().to_dict(),comparisons=comparisons)
    report=dict(scores=scores,current_parameters=current,pretest_parameters=chosen,
        cutoff='Calendar day before the actual payroll release; ALFRED date-granular vintage, no same-day data.',
        design='Expanding-window re-estimation. Each fit uses only predictor revisions known by that cutoff, including historical backcasts published by then. Target is first-release payroll change; previous outcomes have a two-month availability embargo. No future training targets or target-month payroll observations enter the predictors.',
        sample=dict(n=len(frame),first=frame.target.min(),last=frame.target.max()),
        caveats=['Archive coverage is incomplete: this tests the archived subset, not every input of the 335-indicator production model. Unverifiable sources are missing, not filled with revised data.',
                 'Current fixed hyperparameters were chosen retrospectively; the separate pretest setting comparison is chosen only using data known before the first scored forecast.',
                 'Historical consensus comes from a public calendar archive, not independently timestamped Bloomberg/Reuters survey snapshots. Intraday consensus changes and source-to-ALFRED posting delays may differ.',
                 'Indicator-universe and model-design choices were made today; this is a real-vintage pseudo-out-of-sample exercise, not a record of forecasts actually issued historically.'])
    (OUT/'report.json').write_text(json.dumps(report,indent=2));frame.to_csv(OUT/'predictions.csv',index=False)
    print(json.dumps(report,indent=2),flush=True)
