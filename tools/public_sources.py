"""Download public time series. Each refresh starts with a fresh cache."""
from pathlib import Path
from urllib.request import Request, urlopen
from urllib.error import HTTPError
import hashlib
import json
import os
import sys
import subprocess
import re
import time

from chart_catalog import ROOT, STATES, fred as parse_fred

sys.path.insert(0, str(ROOT/'automation'))


def _public_download(url, timeout):
    # Public graph CSVs and EIA workbooks only. Never put keys, headers from
    # other services, POST data or arbitrary URLs on the command line.
    if not re.fullmatch(r"https://(?:fred\.stlouisfed\.org/graph/fredgraph\.csv\?id=[a-zA-Z0-9_,]+|www\.eia\.gov/dnav/pet/(?:hist_)?xls/[a-zA-Z0-9_]+\.xls)", url):
        raise ValueError("Expected a public workbook or series URL")
    return subprocess.run(["curl", "-q", "-fsS", "--compressed", "--proto", "=https",
                           "--max-time", str(timeout), "--max-filesize", "25000000", url],
                          capture_output=True, check=True, timeout=timeout+3).stdout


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
            # Some networks stall the entire state payroll batch on the
            # initial TLS read. Use a bounded CSV transfer before urllib.
            raw = None
            if (i == 0 and request.data is None and
                    request.full_url.startswith('https://fred.stlouisfed.org/graph/fredgraph.csv?id=')):
                try:
                    raw = _public_download(request.full_url, min(timeout, 15))
                except (OSError, ValueError, subprocess.SubprocessError):
                    pass
            if not raw:
                with urlopen(request,timeout=timeout) as response:
                    raw = response.read()
            if not raw:
                raise IOError('Empty response')
            break
        except OSError as exc:
            if (request.data is None and request.full_url.startswith("https://www.eia.gov/dnav/pet/")
                    and (not isinstance(exc, HTTPError) or exc.code in (403,408,500,502,503,504))):
                try:
                    raw = _public_download(request.full_url, timeout)
                    if raw:
                        break
                except (OSError, ValueError, subprocess.SubprocessError):
                    pass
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
