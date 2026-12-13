"""Retry transient failures from the public economic-data sites."""
from time import sleep,monotonic
from threading import Lock
from urllib import request
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit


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
    host = urlsplit(source.full_url).hostname
    delays = (5, 15, None) if host in ("fred.stlouisfed.org", "apps.bea.gov") else (None,)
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
