from pathlib import Path
import sys
import unittest
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from recessions import parse_recessions

class RecessionTests(unittest.TestCase):
    def test_source_flags_form_exclusive_end_months(self):
        r=parse_recessions(b'observation_date,USREC\n2020-02-01,0\n2020-03-01,1\n2020-04-01,1\n2020-05-01,0\n')
        self.assertEqual(r['periods'],[{'start':'2020-03','end':'2020-05'}])
        self.assertEqual(r['through'],'2020-05')

    def test_ongoing_recession_stops_at_latest_known_month(self):
        r=parse_recessions(b'observation_date,USREC\n2020-03-01,1\n2020-04-01,1\n')
        self.assertEqual(r['periods'],[{'start':'2020-03','end':'2020-05'}])
        self.assertEqual(r['through'],'2020-04')
        for raw in [b'observation_date,USREC\n2020-03-01,1\n2020-05-01,0\n',b'observation_date,USREC\n2020-03-01,2\n']:
            with self.assertRaises(ValueError):parse_recessions(raw)
