"""Offline checks for the public-data refresh and the committed catalog."""
from datetime import date, timedelta
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import chart_catalog as cc
from public_consumer import control, monthly_sales
import update_public_groups as groups


class ConsumerTests(unittest.TestCase):
    def test_census_sales_stop_before_factors(self):
        rows = ['YEAR JAN FEB MAR']
        for year in range(1992,2026):
            rows.append(str(year)+' '+' '.join(['10000']*12))
        raw = ('\r\n'.join(rows)+'\r\n2026 20000 30000\r\nSEASONAL FACTORS\r\n1992 1.09').encode()
        data = monthly_sales(raw)
        self.assertEqual(len(data),410)
        self.assertEqual(data['2026-02-01'],30000)
        with self.assertRaises(ValueError):
            monthly_sales(raw.replace(b'1995 ',b'1996 '))

    def test_census_sales_reject_blank_month_in_partial_year(self):
        history = ''.join(str(y)+'\t'+'\t'.join(['10000']*12)+'\n' for y in range(1992,2026))
        for blank in (b'', b' ', b'\xa0'):
            with self.subTest(blank=blank), self.assertRaises(ValueError):
                monthly_sales(history.encode()+b'2026\t20000\t'+blank+b'\t40000')
            with self.subTest(trailing=blank):
                partial = monthly_sales(history.encode()+b'2026\t20000\t'+blank+b'\t')
                self.assertEqual(max(partial), '2026-01-01')
                self.assertEqual(partial['2026-01-01'], 20000)

    def test_control_uses_same_month_and_avoids_double_subtraction(self):
        rows = {'44W72':{'2026-11':546378},'44400':{'2026-11':44345},'72200':{'2026-11':94059}}
        self.assertEqual(control(rows),{'2026-11':407974})
        rows['72200'] = {'2026-10':93301}
        with self.assertRaises(ValueError):
            control(rows)


class CatalogTests(unittest.TestCase):
    def test_every_committed_history_is_loadable(self):
        snapshot=json.loads((cc.OUT/'manifest.json').read_bytes())
        by_id={s['id']:s for s in snapshot['series']}
        self.assertEqual(len(by_id),len(snapshot['series']))
        cc.check_histories(by_id,cc.OUT)
        for kind in groups.SOURCES:
            self.assertTrue(any(s.get('refresh_group')==kind for s in by_id.values()),kind)
        for code in cc.STATES:
            for prefix in ['state_payroll','state_gdp','state_rgdp','state_income','state_pcpi',
                           'claims_initial','claims_continued']:
                self.assertIn(prefix+'_'+code.lower(),by_id)
        for row in by_id.values():
            if not row.get('refresh_group'):
                continue
            self.assertTrue(row['source_url'].startswith('https://'))
            if row['frequency']=='Quarterly':
                self.assertIn(row['through'][-2:],('03','06','09','12'))
            if row['frequency']=='Weekly':
                payload=json.loads((cc.OUT/(row['id']+'.json')).read_bytes())
                weekday={'claims':5,'energy':4,'consumer':2}[row['refresh_group']]
                days=[date.fromisoformat(d) for d,_ in payload['stock_closes']]
                self.assertTrue(all(d.weekday()==weekday for d in days))
                self.assertEqual(days,sorted(set(days)))
                self.assertEqual(row['through'],days[-1].isoformat()[:7])

    def test_no_partial_or_regressing_weekly_refresh(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(cc,'OUT',Path(tmp)):
            catalog={}
            add=cc.series_writer(catalog,None,{})
            def send(pts):
                add('probe','Probe','P','test','count','Counts','Weekly','Test',[],pts)
            day=date(2026,1,7)
            points={(day+timedelta(days=7*i)).isoformat():i for i in range(6)}
            send(points)
            original=(cc.OUT/'probe.json').read_bytes()
            for d in list(points):
                with self.assertRaises(ValueError):
                    send({k:v for k,v in points.items() if k!=d})
                self.assertEqual(original,(cc.OUT/'probe.json').read_bytes())
            send({**points,'2026-01-14':17})
            self.assertNotEqual(original,(cc.OUT/'probe.json').read_bytes())

    def test_unavailable_source_is_reported(self):
        with patch.object(groups.importlib,'import_module',side_effect=OSError('private details')):
            rows,errors=groups.refresh('consumer')
        self.assertFalse(rows)
        self.assertTrue(errors)
        self.assertNotIn('private details',str(errors))


if __name__=='__main__':
    unittest.main()
