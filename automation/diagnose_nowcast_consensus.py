import collections
import json
from pathlib import Path
import subprocess
import sys
import numpy as np
from threadpoolctl import threadpool_limits
from xgboost import DMatrix
sys.path.insert(0,'automation')
import activity_barometer as nowcast
from gdp_survey import SURVEY_URLS, survey_history

def file(path): return json.loads(Path(path).read_bytes())
def old_file(path): return json.loads(subprocess.check_output(['git','show','18a70f7:'+path]))
assert file('spending-manifest.json')['version']==old_file('spending-manifest.json')['version']
payload=file('activity-barometer.json')
survey=survey_history({k:nowcast.fetch(v) for k,v in SURVEY_URLS.items()},(0,1))
data=file('spending-data.json')
old_state=old_file('automation/activity-barometer-state.json')
new_state=file('automation/activity-barometer-state.json')
def design(state, consensus, day):
    order=[spec['id'] for spec in state['predictors'] if spec['id']!=nowcast.CONSENSUS_ID]
    return nowcast.dataset(data,day,order,surveys=survey if consensus else None)
old_data=design(old_state,False,old_file('activity-barometer.json')['as_of'])
new_data=design(new_state,True,payload['as_of'])
variants=[]
with threadpool_limits(limits=2):
    for name,make,include,omit,params in [
        ('previous_published',old_data,False,False,old_state['parameters']),
        *[(f'before_retune_consensus_{c}_omit2020_{e}',new_data,c,e,old_state['parameters'])
          for c in (False,True) for e in (False,True)],
        *[(f'after_retune_consensus_{c}_omit2020_{e}',new_data,c,e,new_state['parameters'])
          for c in (False,True) for e in (False,True)],
    ]:
        dates,X,y,available,features,_=make
        if make is new_data and not include:
            X=X[:,:-1]
            features=features[:-1]
        key=len(dates)-1
        train=nowcast.training_indices(dates,y,available,key,(2020,) if omit else ())
        model,used=nowcast.fit(X[train],y[train],params)
        latest=X[key:key+1]
        result=dict(variant=name,value=float(nowcast.predict(model,used,latest)[0]),parameters=params)
        if name=='after_retune_consensus_True_omit2020_True':
            pred=model.get_booster().predict(DMatrix(latest[:,used]),pred_contribs=True)[0]
            contributions=collections.defaultdict(float)
            for feature,delta in zip(np.array(features)[used],pred[:-1]):
                contributions[feature.split(':')[0]]+=float(delta)
            result.update(base=float(pred[-1]),contributions=dict(sorted(contributions.items(),key=lambda x:-abs(x[1]))))
            sensitivities={}
            if used[-1]:
                probes=latest[:,used].copy()
                for level in (1.,2.2892,3.,4.):
                    probes[0,-1]=level
                    sensitivities[str(level)]=float(model.predict(probes)[0])
            result['consensus_sensitivity']=sensitivities
        print(json.dumps({k:v for k,v in result.items() if k!='contributions'}),flush=True)
        variants.append(result)
out=dict(published_nowcast=payload['value'],old_published_nowcast=old_file('activity-barometer.json')['value'],variants=variants)
Path('gdp-nowcast-consensus-attribution-linux.json').write_text(json.dumps(out,indent=2)+'\n',encoding='utf8')
