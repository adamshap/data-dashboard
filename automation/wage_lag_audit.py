"""Factorial ECI audit. Run from the dashboard root at ede5b16."""
from pathlib import Path
import json, sys
import numpy as np
import pandas as pd
from threadpoolctl import threadpool_limits
from unittest.mock import patch
sys.path.insert(0,"automation")
import labor_barometers as m

def read(name):
    return json.loads(Path(name).read_bytes())

def get_data(legacy=False):
    labor=read("labor-data.json")
    labor["series"]=[s for s in labor["series"] if not s.get("dashboard_only")]
    report=read("wage-barometer.json")
    state=read("automation/wage-barometer-state.json")
    order=[s["id"] for s in state["predictors"]]
    lag=m.publication_lag
    def old_lag(s):
        return 2 if s["frequency"]=="Quarterly" and s["id"]!="eciwag" else lag(s)
    with patch.object(m,"publication_lag",old_lag if legacy else lag):
        dates,X,names,specs=m.inputs(labor,report["as_of"],order)
    assert sum(a!=b for a,b in zip(specs,state["predictors"],strict=True))==(15 if legacy else 0)
    y,avail,p=m.targets(labor,dates,"wage")
    return dates,X,names,y,avail,np.array(p)

def run(setting):
    legacy=setting.startswith("old")
    depth=int(setting[-1])
    dates,X,names,y,avail,p=get_data(legacy)
    first=dates.get_loc("2010-01")
    rows=[]
    for target in pd.unique(p[first:]):
        group=np.flatnonzero(p==target)
        ix=m.training_indices(dates,y,avail,group[0])
        assert len(group)==3 and (avail[ix]<=dates[group[0]]).all()
        assert all(np.array_equal(ix,m.training_indices(dates,y,avail,i)) for i in group)
        model,active=m.fit(X[ix],y[ix],dict(max_depth=depth,reg_lambda=50))
        vals=m.predict(model,active,X[group])
        for i,v in zip(group,vals,strict=True):
            rows.append(dict(date=str(dates[i]),period=target,actual=y[i] if avail[i]<=dates[-1] else np.nan,**{setting:float(v)}))
        if target.endswith("Q4"): print(setting,target,vals,flush=True)
    out=Path("scratch/labor-barometers")
    out.mkdir(exist_ok=True,parents=True)
    data=pd.DataFrame(rows)
    data.to_csv(out/(setting+".csv"),index=False)
    q=data.groupby("period").mean(numeric_only=True).dropna()
    assert len(q)==67
    print(setting,len(q),np.mean((q[setting]-q.actual)**2)**.5)
if __name__=="__main__":
    with threadpool_limits(limits=2): run(sys.argv[1])
