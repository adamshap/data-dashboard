"""Retry transient failures from the public FRED site."""
from time import sleep
from urllib import request
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit


def read(source, timeout):
    is_fred = urlsplit(source.full_url).hostname == "fred.stlouisfed.org"
    delays = (5, 15, None) if is_fred else (None,)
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
        print(f"FRED request failed ({reason}); retrying in {delay} seconds.", flush=True)
        sleep(delay)
