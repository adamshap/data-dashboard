"""Validate dataset/model pairs before committing or publishing an update."""
from pathlib import Path
import argparse,json

GROUPS={
    'inflation':('manifest.json',('barometer-quarter.json','barometer-year.json','barometer-measures.json')),
    'activity':('spending-manifest.json',('activity-barometer.json','gdp-forecast.json','gdp-year-forecast.json')),
    'labor':('labor-manifest.json',('wage-barometer.json','tightness-barometer.json','employment-barometer.json')),
}

def validate_industry_inputs(root):
    from industry_ppi import INDUSTRIES
    data = json.loads((root/'data.json').read_bytes())
    through = {s['id']:s['through'] for s in data['series'] if s['id'] in INDUSTRIES}
    if set(through) != set(INDUSTRIES):
        raise ValueError('Missing industry PPI series')
    models = json.loads((root/'barometer-measures.json').read_bytes())['measures']
    for horizon, name in [('3','quarter'),('12','year')]:
        headline = json.loads((root/f'barometer-{name}.json').read_bytes())
        forecasts = {k:models[k][horizon] for k in ('core','cpi','core_cpi')}
        forecasts['headline'] = headline
        for measure, model in forecasts.items():
            for key, month in through.items():
                if model.get('bls_input_months',{}).get(key) != month:
                    raise ValueError(f'{measure} {horizon}-month forecast missing {key} for {month}')


def validate_gdp_target_alignment(root):
    from datetime import date
    from gdp_targets import gdp_targets

    data = json.loads((root/"spending-data.json").read_bytes())
    _, names = GROUPS["activity"]
    forecasts = [json.loads((root/name).read_bytes()) for name in names]
    as_of = max(date.fromisoformat(forecast["as_of"]) for forecast in forecasts)
    for name, forecast, target in zip(names,forecasts,gdp_targets(data,as_of),strict=True):
        if forecast["target_quarter"] != target:
            raise ValueError(f"{name} must target {target} after the latest BEA GDP release")


def validate(root,group=None):
    root=Path(root)
    for name in ([group] if group else GROUPS):
        manifest,models=GROUPS[name]
        version=json.loads((root/manifest).read_text(encoding='utf8')).get('version')
        if not version:raise ValueError('Missing dataset version: '+manifest)
        for model in models:
            if json.loads((root/model).read_text(encoding='utf8')).get('version')!=version:
                raise ValueError(model+' must be refreshed for '+manifest+' before saving or publishing')


if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--group',choices=GROUPS)
    args=parser.parse_args()
    root = Path(__file__).resolve().parents[1]
    validate(root,args.group)
    if args.group in (None, 'activity'):
        validate_gdp_target_alignment(root)
    if args.group in (None, 'inflation'):
        validate_industry_inputs(root)
