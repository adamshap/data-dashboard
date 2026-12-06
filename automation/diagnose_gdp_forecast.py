import collections
import json
from pathlib import Path
import sys

from xgboost import DMatrix
from threadpoolctl import threadpool_limits
sys.path.insert(0, 'automation')
from activity_barometer import dataset, fit, training_indices

data=json.loads(Path("spending-data.json").read_bytes())
f=json.loads(Path("gdp-forecast.json").read_bytes())
state=json.loads(Path("automation/gdp-forecast-state.json").read_bytes())
dates,X,y,available,names,_=dataset(data,f["as_of"],[p["id"] for p in state["predictors"]],quarters_ahead=1)
with threadpool_limits(limits=2):
    idx=training_indices(dates,y,available,len(dates)-1)
    model,active=fit(X[idx],y[idx],state["parameters"])
    parts=model.get_booster().predict(DMatrix(X[-1:,active]),pred_contribs=True)[0]
by_series=collections.defaultdict(float)
for name,score in zip([name for name,keep in zip(names,active) if keep],parts[:-1]):
    by_series[name.split(":")[0]]+=float(score)
out=dict(published=f["value"],replicated=float(parts.sum()),base=float(parts[-1]),contributions=by_series)
Path('gdp-low-reading-attribution.json').write_text(json.dumps(out,indent=2)+'\n',encoding='utf8')
print(json.dumps({**out,"contributions":sorted(by_series.items(),key=lambda item:item[1])[:10]}))
