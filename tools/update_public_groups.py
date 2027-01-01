"""Refresh the additional Chart Genie sources, keeping the last good history on failure.

Use GENIE_ASSETS for an isolated output directory. The workflow copies the
result only after every history in the final manifest passes verification.
"""
from concurrent.futures import ThreadPoolExecutor
import eastern_date as date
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


def _catalog():
    original = json.loads((cc.OUT/'manifest.json').read_bytes())
    return {row['id']:row for row in original['series']}


def _verify(catalog, kinds=None):
    cc.check_histories(catalog, cc.OUT)
    bea, jolts = cc.publication_months(cc.ROOT)
    if kinds is not None and not set(SOURCES).issubset(kinds):
        catalog = {k:s for k,s in catalog.items() if s.get('refresh_group') in kinds}
    return cc.coverage_issues(catalog, cc.OUT, date.today(), bea, jolts)


def check():
    """Compare all release peers after adopting the independently staged refreshes."""
    issues = _verify(_catalog())
    for issue in issues[:30]:
        print('::warning::'+issue)
    if issues:
        # A stale but intact history can ship alongside successful updates.
        # Unexpected errors (including integrity failures) must block adoption.
        print(f'{len(issues)} combined catalog freshness issues.')
        raise SystemExit(3)


def update(kinds, seed=None):
    catalog = _catalog()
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
            if kind == 'jobs' and rows:
                months = {max(row['points'], default='')[:7] for row in rows.values()}
                if '' in months or len(months) != 1 or any(catalog[k]['through'] not in months for k in missing):
                    issues.append('Retained state payrolls because release months disagree')
                    continue
                # Check every payroll history before the first peer is written.
                def loses_history(key):
                    prior = json.loads((cc.OUT/(key+'.json')).read_bytes())
                    return not cc.unpack(prior['rates']['reported']).keys() <= rows[key]['points'].keys()

                if any(loses_history(key) for key in expected & rows.keys()):
                    issues.append('Retained state payrolls because histories lost observations')
                    continue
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
    issues.extend(_verify(catalog, kinds))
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
    mode = cli.add_mutually_exclusive_group()
    mode.add_argument('--groups',nargs='+',choices=(*SOURCES,'localcpi/discontinued'))
    mode.add_argument('--skip-jobs',action='store_true',help='Run payrolls in a separate stage')
    mode.add_argument('--check',action='store_true',help='Verify the combined catalog without refreshing')
    args = cli.parse_args()
    if args.check:
        check()
    else:
        default = (*SOURCES,'localcpi/discontinued') if args.seed else SOURCES
        kinds = tuple(k for k in (args.groups or default) if not args.skip_jobs or k != 'jobs')
        update(kinds, args.seed)
