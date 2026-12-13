import sys,unittest
from pathlib import Path
from unittest.mock import Mock
from urllib.error import URLError,HTTPError
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from fred_download import DownloadBudget

class DownloadBudgetTests(unittest.TestCase):
    def test_outage_does_not_consume_the_whole_refresh_or_block_other_sources(self):
        clock=iter([0,100,100,200])
        get=Mock(side_effect=[TimeoutError('offline'),TimeoutError('offline'),b'bea'])
        download=DownloadBudget(get,180,lambda:next(clock))
        for code in ['A','B']:
            with self.assertRaises(TimeoutError):download('https://fred.stlouisfed.org/graph?id='+code)
        with self.assertRaisesRegex(URLError,'budget'):download('https://fred.stlouisfed.org/graph?id=C')
        self.assertEqual(get.call_count,2)
        download.clock=lambda:200
        self.assertEqual(download('https://apps.bea.gov/data.xlsx'),b'bea')
        # A subsequent scheduled run gets a new budget and retries the host.
        self.assertEqual(DownloadBudget(lambda _:b'recovered')('https://fred.stlouisfed.org/graph?id=A'),b'recovered')

    def test_missing_single_series_does_not_block_the_provider(self):
        get=Mock(side_effect=[HTTPError('https://fred.stlouisfed.org/bad',404,'missing',{},None),b'valid'])
        download=DownloadBudget(get,1,lambda:0)
        with self.assertRaises(HTTPError):download('https://fred.stlouisfed.org/bad')
        self.assertEqual(download('https://fred.stlouisfed.org/good'),b'valid')
