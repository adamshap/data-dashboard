"""Lightweight calendar gate before installing data-processing dependencies."""
from datetime import datetime, timezone
from pathlib import Path
import json
import os
from release_calendar import download_calendar, parse_calendar, decide

root=Path(__file__).resolve().parents[1]
state=json.loads((root/'data.json').read_text(encoding='utf-8'))
gate=decide(parse_calendar(download_calendar()),state['bea_through'],datetime.now(timezone.utc))
pending=gate['run_update'] or state['dallas_through'] < gate.get('expected_month','') or os.environ.get('FORCE')=='true'
print(json.dumps({**gate,'fetch_sources':pending}))
if os.environ.get('GITHUB_OUTPUT'):
    with open(os.environ['GITHUB_OUTPUT'],'a',encoding='utf-8') as output:
        output.write('fetch_sources='+str(pending).lower()+'\n')
