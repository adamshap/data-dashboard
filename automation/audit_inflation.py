"""Read-only diagnostic for the deployed Inflation Barometer.

Group all 13 lag features by indicator. Gain and TreeSHAP describe a fitted
model, not causal weights. Chronological ablations use the production annual
parameters unchanged and revised source data, not real-time vintages.
"""
import sys,json
from pathlib import Path
import numpy as np
import pandas as pd
import xgboost as xgb
from threadpoolctl import threadpool_limits
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT/'automation'));import barometer as b
config=json.loads((ROOT/'automation/barometer-config.json').read_text());data=json.loads((ROOT/'data.json').read_text());state=json.loads((ROOT/'automation/barometer-state.json').read_text());published=json.loads((ROOT/config['public_artifact']).read_text())
dates,X,y=b.dataset(data,config);p=len(config['predictors']);origin=len(dates)-1;ix=b.training_indices(dates,y,origin,b.forecast_horizon(config));params=state['annual_parameters'][str(dates[origin].year)]
with threadpool_limits(limits=2):
 active=np.flatnonzero(np.isfinite(X[ix]).sum(axis=0)>=36)
 a,z=b.prepare(X[ix],X[origin:origin+1]);model=b.fit_model(config,params,a,y[ix]);prediction=float(model.predict(z)[0]);expected=published['history'][-1]['value']
 print('Reproduced',prediction,'Published',expected,'Difference',prediction-expected,flush=True)
 if abs(prediction-expected)>1e-5:raise ValueError('Audit must reproduce the published forecast in its production environment')
 gain=model.get_booster().get_score(importance_type='total_gain');groupgain=np.zeros(p)
 for key,v in gain.items():groupgain[active[int(key[1:])]%p]+=v
 groupgain/=groupgain.sum()
 # Aggregate all 13 lag contributions back to their underlying indicators.
 _,recent=b.prepare(X[ix],X[max(0,origin-119):origin+1]);contrib=model.get_booster().predict(xgb.DMatrix(recent),pred_contribs=True)
 grouped=np.zeros((len(contrib),p))
 for j,k in enumerate(active):grouped[:,k%p]+=contrib[:,j]
 meanabs=np.mean(np.abs(grouped),axis=0);meanabs/=meanabs.sum()
 ranked=[dict(id=s['id'],name=s.get('name',next(t['name'] for t in data['series'] if t['id']==s['id'])),gain_share=float(groupgain[j]),recent_mean_absolute_shap_share=float(meanabs[j]),current_shap_pp=float(grouped[-1,j])) for j,s in enumerate(config['predictors'])]
 ranked.sort(key=lambda r:r['gain_share'],reverse=True)
 keep=np.array([k%p!=next(i for i,s in enumerate(config['predictors']) if s['id']=='headline') for k in range(X.shape[1])])
 a0,z0=b.prepare(X[ix][:,keep],X[origin:origin+1,keep]);without=float(b.fit_model(config,params,a0,y[ix]).predict(z0)[0])
 rows=[]
 # Recent chronological forecasts, using the production annual parameter choices.
 for t in range(origin-62,origin+1):
  if not np.isfinite(y[t]):continue
  train=b.training_indices(dates,y,t,b.forecast_horizon(config));parameters=state['annual_parameters'][str(dates[t].year)]
  aa,zz=b.prepare(X[train],X[t:t+1]);full=float(b.fit_model(config,parameters,aa,y[train]).predict(zz)[0])
  aa,zz=b.prepare(X[train][:,keep],X[t:t+1,keep]);nohead=float(b.fit_model(config,parameters,aa,y[train]).predict(zz)[0])
  available_head=float(X[t,next(i for i,s in enumerate(config['predictors']) if s['id']=='headline')])
  rows.append(dict(origin=str(dates[t]),actual=float(y[t]),full=full,without_headline=nohead,headline_persistence=available_head))
  if len(rows)%12==0:print('Chronological checks',len(rows),flush=True)
 report=dict(as_of=str(dates[origin]),production_prediction=expected,reproduced_prediction=prediction,replication_difference=prediction-expected,without_headline_prediction=without,available_headline=float(X[-1,next(i for i,s in enumerate(config['predictors']) if s['id']=='headline')]),shap_base=float(contrib[-1,-1]),importance=ranked,chronological=rows,xgboost_version=xgb.__version__)
 for method in ('full','without_headline','headline_persistence'):
  errors=np.array([r[method]-r['actual'] for r in rows]);report[method+'_rmse']=float(np.sqrt(np.mean(errors**2)))
 report['current_headline']=next(r for r in ranked if r['id']=='headline')
 report['snapshot_version']=published['version']
 report['limitations']='Revised data and approximate release lags. Gain and SHAP shares are not forecast weights or causal effects. Ablations hold the annual production hyperparameters fixed.'
 destination=ROOT/'scratch/inflation-model-audit/production-report.json';destination.parent.mkdir(parents=True,exist_ok=True);destination.write_text(json.dumps(report,indent=2))
 print(json.dumps({k:v for k,v in report.items() if k not in ('importance','chronological')},indent=2),flush=True)
 print('TOP GAIN',json.dumps(ranked[:10]),flush=True)
 print('TOP MEAN ABS SHAP',json.dumps(sorted(ranked,key=lambda r:r['recent_mean_absolute_shap_share'],reverse=True)[:10]),flush=True)
