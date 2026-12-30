"""Refresh the additional Chart Genie sources, keeping the last good history on failure.

Use GENIE_ASSETS for an isolated output directory. The workflow copies the
result only after every history in the final manifest passes verification.
"""
from concurrent.futures import ThreadPoolExecutor
from datetime import date
import importlib
import json
import re
from pathlib import Path

import chart_catalog as cc

SOURCES = ('consumer','regional','claims','debt','energy','localcpi','jobs','jolts')


def refresh(kind, seed=None):
    rows, issues = {}, []

    def add(key,name,code,source,unit,horizon,frequency,definition,aliases,points,url=None,group='Economic data'):
        if key in rows or not re.fullmatch(r'[a-z0-9_]+',key):
            raise ValueError('Invalid or duplicate series ID')
        rows[key] = dict(key=key,name=name,code=code,source=source,unit=unit,horizon=horizon,
                         frequency=frequency,definition=definition,aliases=aliases,points=points,url=url,group=group)

    def run(key,fn):
        try:
            return fn()
        except Exception as exc:
            # Omit request URLs and exception bodies, which can include API credentials.
            issues.append(f'{key} ({type(exc).__name__})')

    if seed:
        for row in json.loads((seed/(kind+'.json')).read_bytes()).values():
            add(**row)
    else:
        module = 'localcpi' if kind == 'localcpi/discontinued' else kind
        fn = 'collect_discontinued' if module != kind else 'collect'
        run(kind,lambda: getattr(importlib.import_module('public_'+module),fn)(add,run))
    if not rows:
        issues.append('No observations for '+kind)
    return rows, issues


def update(kinds, seed=None):
    original = json.loads((cc.OUT/'manifest.json').read_bytes())
    catalog = {row['id']:row for row in original['series']}
    writer = cc.series_writer(catalog,None,{})
    issues = []
    with ThreadPoolExecutor(max_workers=3) as pool:
        results = pool.map(lambda kind: refresh(kind,seed),kinds)
        for kind, (rows, errors) in zip(kinds,results):
            issues.extend(errors)
            expected = {k for k,s in catalog.items() if s.get('refresh_group') == kind}
            missing = expected - rows.keys()
            if missing:
                issues.append(f'{kind} retained {len(missing)} missing series (first: {min(missing)})')
            count = 0
            for key,row in sorted(rows.items()):
                if key in catalog and key not in expected:
                    raise ValueError('Unexpected collision: '+key)
                try:
                    writer(**row)
                except Exception as exc:
                    issues.append(f'{key} ({type(exc).__name__})')
                    continue
                catalog[key]['refresh_group'] = kind
                if key.startswith('local_cpi_'):
                    # Reuse the same exact-calendar growth and level controls as national CPI.
                    catalog[key].update(measure_type='cpi_detail',level_unit=row['horizon'])
                count += 1
            print(f'{kind}: updated {count} series')
    cc.check_histories(catalog,cc.OUT)
    bea, jolts = cc.publication_months(cc.ROOT)
    updated = {k:s for k,s in catalog.items() if s.get('refresh_group') in kinds}
    issues.extend(cc.coverage_issues(updated,cc.OUT,date.today(),bea,jolts))
    if issues:
        for issue in issues[:30]:
            print('::warning::'+issue)
        if seed:
            raise SystemExit('Incomplete historical import')
    cc.write_manifest(catalog)
    if issues:
        raise SystemExit(f'{len(issues)} public data issues. Check source warnings above.')


if __name__ == '__main__':
    import argparse
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--seed',type=Path,help='Import reviewed source snapshots')
    cli.add_argument('--groups',nargs='+',choices=(*SOURCES,'localcpi/discontinued'))
    args = cli.parse_args()
    default = (*SOURCES,'localcpi/discontinued') if args.seed else SOURCES
    update(tuple(args.groups or default), args.seed)
