"""Retry transient failures from the public economic-data sites."""
from time import sleep,monotonic
from threading import Lock
from urllib import request
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.parse import parse_qs,urlencode
import csv,json,os
from io import StringIO


_api_lock=Lock()
_api_next=0.

def api_wait():
    """Pace requests across download threads; keep headroom for API retries."""
    global _api_next
    with _api_lock:
        delay=max(0.,_api_next-monotonic())
        if delay:sleep(delay)
        _api_next=monotonic()+.65


def api_result(endpoint,code,timeout,**args):
    args.update(api_key=os.environ['FRED_API_KEY'],file_type='json',series_id=code)
    url='https://api.stlouisfed.org/fred/'+endpoint+'?'+urlencode(args)
    for delay in (5, 15, None):
        try:
            api_wait()
            with request.urlopen(request.Request(url,headers={'User-Agent':'Economic-data-dashboard/1.0'}),timeout=timeout) as response:
                result=json.load(response)
            break
        except HTTPError as error:
            code_status=error.code;error.close()
            if delay is None or code_status not in (429,500,502,503,504):
                raise URLError(f'FRED API returned HTTP {code_status} for {code}') from None
        except (URLError,TimeoutError,ConnectionError):
            if delay is None:raise URLError(f'FRED API temporarily unavailable for {code}') from None
        print(f'FRED API request for {code} failed; retrying in {delay} seconds.',flush=True)
        sleep(delay)
    return result


def series_metadata(code,timeout=25):
    result=api_result('series',code,timeout).get('seriess',[])
    if len(result)!=1 or result[0].get('id')!=code:raise ValueError('Invalid FRED series metadata: '+code)
    return result[0]


def api_csv(source, timeout):
    """Official keyed API alternative; never print a URL containing the key."""
    key=os.environ.get('FRED_API_KEY')
    parts=urlsplit(source.full_url)
    if not key or parts.hostname!='fred.stlouisfed.org' or parts.path!='/graph/fredgraph.csv':return None
    query=parse_qs(parts.query);codes=query.get('id',[''])[0].split(',')
    if not all(code and code.replace('_','').isalnum() for code in codes):raise ValueError('Invalid FRED series identifier')
    columns={};dates=set()
    for code in codes:
        args=dict(api_key=key,file_type='json',series_id=code,sort_order='asc',limit=100000)
        for original,target in [('cosd','observation_start'),('coed','observation_end')]:
            if original in query:args[target]=query[original][0]
        result=api_result('series/observations',code,timeout,**args)
        points=result.get('observations')
        if not points or result.get('count',len(points))!=len(points):raise ValueError('Incomplete FRED API observations: '+code)
        values={}
        for row in points:
            date=row['date'];value=row['value']
            if date in values:raise ValueError('Duplicate FRED API date: '+code)
            values[date]='' if value=='.' else value;dates.add(date)
        columns[code]=values
    output=StringIO();writer=csv.writer(output,lineterminator='\n');writer.writerow(['observation_date',*codes])
    for date in sorted(dates):writer.writerow([date,*[columns[code].get(date,'') for code in codes]])
    return output.getvalue().encode()


class DownloadBudget:
    """Bound repeated provider outages within one refresh; the next run starts fresh."""
    def __init__(self,download,max_failed_seconds=180,clock=monotonic):
        self.download=download
        self.max_failed_seconds=max_failed_seconds
        self.clock=clock
        self.failed_seconds={}
        self.lock=Lock()

    def __call__(self,url):
        host=urlsplit(url).hostname
        with self.lock:
            if self.failed_seconds.get(host,0)>=self.max_failed_seconds:
                raise URLError(f'{host} temporarily unavailable; this refresh exhausted its failed-request budget')
        started=self.clock()
        try:
            return self.download(url)
        except (HTTPError,URLError,TimeoutError,ConnectionError) as error:
            transient=not isinstance(error,HTTPError) or error.code in (403,429,500,502,503,504)
            if transient:
                with self.lock:self.failed_seconds[host]=self.failed_seconds.get(host,0)+max(0,self.clock()-started)
            raise


def read(source, timeout):
    alternate=api_csv(source,timeout)
    if alternate is not None:return alternate
    host = urlsplit(source.full_url).hostname
    delays = (5, 15, None) if host in ("fred.stlouisfed.org", "apps.bea.gov", "oui.doleta.gov", "www.philadelphiafed.org") else (None,)
    for delay in delays:
        try:
            with request.urlopen(source, timeout=timeout) as response:
                return response.read()
        except HTTPError as error:
            if delay is None or error.code not in (429, 500, 502, 503, 504):
                raise
            error.close()
            reason = f"HTTP {error.code}"
        except (URLError, TimeoutError, ConnectionError) as error:
            if delay is None:
                raise
            reason = str(error)
        print(f"Request to {host} failed ({reason}); retrying in {delay} seconds.", flush=True)
        sleep(delay)
