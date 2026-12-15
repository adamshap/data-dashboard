import math
import sys
import unittest
from pathlib import Path

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from dial_details import scores, summarize, forward_scores


class DetailTests(unittest.TestCase):
    def test_one_per_target(self):
        stats=scores([("q1",0,2),("q1",1,2),("q2",5,2),("q3",3,None)],"test")
        self.assertEqual(stats["n"],2)
        self.assertEqual(stats["mae"],2)
        self.assertAlmostEqual(stats["rmse"],math.sqrt(5))

    def test_alignment(self):
        rows=[{"date":"a","target_end":"d","value":2},{"date":"b","target_end":"e","value":1}]
        stats=forward_scores(rows,list("abcde"),[5,1,1,1,None],3)
        self.assertEqual(stats["n"],1)
        self.assertAlmostEqual(stats["mae"],100*(1.01**12-1)-2)
        self.assertIsNone(forward_scores(rows,list("abcde"),[5,1,None,1,0],3))

    def test_reconcile(self):
        terms={"MCOILWTICO":-.4,"a":.2,"b":.4,"c":.1,"d":.3}
        rows=summarize(terms,{},.6)
        self.assertLessEqual(len(rows),4)
        self.assertAlmostEqual(sum(v for _,v in rows),.6)
        self.assertIn(("WTI oil",-.4),rows)
        with self.assertRaises(ValueError):
            summarize(terms,{},-.6)
