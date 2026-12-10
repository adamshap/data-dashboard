"""Validate dataset/model pairs before committing or publishing an update."""
from pathlib import Path
import argparse,json

GROUPS={
    'inflation':('manifest.json',('barometer-quarter.json','barometer-year.json','barometer-measures.json')),
    'activity':('spending-manifest.json',('activity-barometer.json','gdp-forecast.json','gdp-year-forecast.json')),
    'labor':('labor-manifest.json',('wage-barometer.json','tightness-barometer.json','employment-barometer.json')),
}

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
    args=parser.parse_args();validate(Path(__file__).resolve().parents[1],args.group)
