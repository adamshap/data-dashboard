"""Download public time series. Each refresh starts with a fresh cache."""
from pathlib import Path
from urllib.request import Request, urlopen
from urllib.error import HTTPError
import hashlib
import json
import os
import sys
import time

from chart_catalog import ROOT, STATES, fred as parse_fred

sys.path.insert(0, str(ROOT/'automation'))


def fetch(url, timeout=30):
    request = url if isinstance(url, Request) else Request(url)
    key = hashlib.sha256(request.full_url.encode()+b'\0'+(request.data or b'')).hexdigest()
    folder = os.getenv('PUBLIC_DATA_CACHE')
    cached = Path(folder)/key if folder else None
    if cached and cached.is_file():
        return cached.read_bytes()
    if not request.has_header('User-agent'):
        request.add_header('User-Agent','EconHeatmap public series refresh')
    for i in range(3):
        try:
            with urlopen(request,timeout=timeout) as response:
                raw = response.read()
            if not raw:
                raise IOError('Empty response')
            break
        except OSError as exc:
            if i == 2 or isinstance(exc, HTTPError) and exc.code not in (408,429,500,502,503,504):
                raise
            time.sleep(1+i*2)
    if cached:
        cached.parent.mkdir(parents=True,exist_ok=True)
        cached.write_bytes(raw)
    return raw


def fred(code):
    url='https://fred.stlouisfed.org/graph/fredgraph.csv?id='+code
    if os.getenv('FRED_API_KEY') and (ROOT/'automation/fred_download.py').is_file():
        from fred_download import read
        return parse_fred(read(Request(url), 25),code)
    return parse_fred(fetch(url),code)


if __name__ == '__main__':
    # Export a reviewable source snapshot without updating any production files.
    import argparse
    from update_public_groups import SOURCES, refresh
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('group', choices=(*SOURCES,'localcpi/discontinued'))
    cli.add_argument('--output', type=Path, required=True)
    args = cli.parse_args()
    entries, errors = refresh(args.group)
    if errors:
        raise SystemExit(', '.join(errors))
    args.output.write_text(json.dumps(entries,ensure_ascii=False,allow_nan=False), encoding='utf-8')
    print(len(entries),'series')
