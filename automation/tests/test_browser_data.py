import json,math,statistics,sys,tempfile,unittest
from datetime import date, datetime
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from browser_data import stage,DEFAULTS,oil_heatmap
from heatmap_oil import DAILY_URL, PATH, SOURCES, combine, parse_daily, parse_table, refresh_due, summarize

ROOT=Path(__file__).resolve().parents[2]
def expand(packed,n):
    return [None]*packed['start']+packed['values']+[None]*(n-packed['start']-len(packed['values']))

class BrowserDataTests(unittest.TestCase):
    def test_eia_table_keeps_holidays_and_publication_dates_separate(self):
        html="""<title>Europe Brent Spot Price FOB (Dollars per Barrel)</title>
        <tr><td class='B6'>&nbsp;&nbsp;2025 Dec-29 to Jan- 2</td>
        <td class='B3'>80.00</td><td class='B3'>82.00</td><td class='B3'>78.00</td>
        <td class='B3'></td><td class='B3'>81.00</td></tr>
        <tr><td class='B6'>&nbsp;&nbsp;2026 Jan- 5 to Jan- 9</td>
        <td class='B3'>84.00</td><td class='B3'>87.00</td>
        <td class='B3'></td><td class='B3'></td><td class='B3'></td></tr>
        <td class='F2'>Release Date: 1/7/2026</td><td class='F2'>Next Release Date: 1/14/2026</td>"""
        released,prices=parse_table(html,'Brent')
        self.assertEqual(released,'2026-01-07')
        self.assertNotIn('2026-01-01',prices)
        self.assertEqual(prices['2026-01-02'],81)
        record=summarize(released,prices)
        for invalid in (html.replace('Release Date: 1/7','Release Date: 1/5'),
                        html.replace('81.00','nan'),html.replace("<td class='B3'></td>","",1)):
            with self.assertRaises(ValueError):
                parse_table(invalid,'Brent')
        with self.assertRaises(ValueError):
            parse_table(html,'WTI')
        records={key:record for key in SOURCES}
        for row in oil_heatmap(records,['2025-12','2026-01']):
            self.assertEqual(row['source_release_date'],'2026-01-07')
            self.assertEqual(row['source_as_of'],'2026-01-06')
            self.assertEqual(row['heatmap_preview']['currentValue'],87)
            self.assertEqual(row['heatmap_preview']['points'],[[0,80],[1,84]])
            self.assertAlmostEqual(row['heatmap_monthly']['currentValue'],5)
            self.assertAlmostEqual(row['heatmap_monthly']['points'][-1][1],5)
        del record['monthly']['2025-12']
        for row in oil_heatmap(records,['2025-12','2026-01']):
            self.assertIsNone(row['heatmap_monthly']['currentValue'])
            self.assertEqual(row['heatmap_monthly']['points'],[])

    def test_daily_oil_closes_use_the_spot_table_and_the_actual_release_day(self):
        page = """<span class="date">December 14, 2026</span>
            <h1>Daily Prices</h1>
            <table><b>Wholesale Spot Petroleum Prices, 12/11/26 Close</b>
            <td>Crude Oil<br> ($/barrel)</td><td class="s2">WTI</td><td class="d1">79.00</td>
            <td>Brent</td><td>84.37</td></table>
            <table>Prompt-Month Energy Futures<td>WTI</td><td>77.20</td></table>"""
        today = date(2026, 12, 14)
        quote = parse_daily(page, today)
        self.assertEqual(quote, ('2026-12-14', '2026-12-11', {'commodity_wti':79, 'commodity_brent':84.37}))
        self.assertEqual(parse_daily(page.replace('84.37','NA'),today)[2], {'commodity_wti':79})
        for bad in (page.replace('Brent','Other'), page.replace('84.37','nan'),
                    page.replace('12/11','12/13'), page.replace('12/11','12/14'),
                    page.replace('December 14','December 15'), page.replace('$/barrel','$/gallon')):
            with self.assertRaises(ValueError):
                parse_daily(bad, today)

    def test_merge_daily_oil_across_months_and_archive_revisions(self):
        key = 'commodity_wti'
        history = {f'{year}-{month:02}-01':70 for year in range(2021,2026) for month in range(1,13)}
        archive = ('2025-12-31', history)
        friday = ('2026-01-02', '2025-12-31', {key:80})
        monday = ('2026-01-05', '2026-01-02', {key:81})
        first = combine({}, archive, friday, key)
        record = combine(first, archive, monday, key)
        self.assertEqual(record['monthly']['2025-12'],75)
        self.assertEqual(record['monthly']['2026-01'],81)
        self.assertEqual(record['released'],monday[0])
        self.assertEqual(combine(record, archive, friday, key),record)
        stale = (friday[0], friday[1], {key:5})
        self.assertEqual(combine(record, archive, stale, key),record)
        self.assertEqual(combine(first, (first['released'], {}), monday, key),record)
        self.assertEqual(combine(record, archive, ('2026-01-06','2026-01-05',{}), key),record)
        # A weekly update corrects Dec 31, covers Jan 2, and fills a missed Jan 5.
        updated = ('2026-01-07', {**history,'2025-12-31':78,'2026-01-02':81,'2026-01-05':83})
        backfilled = combine(record, updated, ('2026-01-07','2026-01-06',{key:85}), key)
        self.assertEqual(backfilled['monthly']['2025-12'],74)
        self.assertEqual(backfilled['monthly']['2026-01'],83)
        self.assertEqual(backfilled['price'],85)
        self.assertEqual(backfilled['as_of'],'2026-01-06')
        self.assertEqual(len(backfilled['recent']),5)

    def test_heatmap_checks_for_both_daily_prices_in_the_morning(self):
        saved = {key:{'released':'2026-12-11'} for key in SOURCES}
        def due(ts):
            return refresh_due(saved, datetime.fromisoformat(ts+'+00:00'))
        self.assertFalse(due('2026-12-13T14:31'))
        self.assertFalse(due('2026-12-14T12:29'))
        self.assertTrue(due('2026-12-14T12:31'))
        saved['commodity_wti']['released']='2026-12-14'
        self.assertTrue(due('2026-12-14T13:31'))
        saved['commodity_brent']['released']='2026-12-14'
        self.assertFalse(due('2026-12-14T13:41'))

    def test_oil_snapshot_current_price_and_monthly_history(self):
        records=json.loads(PATH.read_bytes())
        dates=json.loads((ROOT/'data.json').read_bytes())['dates']
        oil=oil_heatmap(records,dates)
        self.assertEqual([s['id'] for s in oil],['commodity_wti','commodity_brent'])
        for row in oil:
            source=records[row['id']]
            self.assertLessEqual(row['source_as_of'],row['source_release_date'])
            self.assertEqual(row['source_url'], DAILY_URL)
            self.assertIn('Refinitiv', row['definition'])
            self.assertEqual(source['recent'][source['as_of']], source['price'])
            month = source['as_of'][:7]
            current = [v for d,v in source['recent'].items() if d.startswith(month)]
            self.assertAlmostEqual(source['monthly'][month], statistics.mean(current))
            self.assertEqual(row['heatmap_preview']['currentValue'],source['price'])
            self.assertEqual(row['heatmap_preview']['n'],48)
            self.assertEqual(row['heatmap_monthly']['n'],48)
            for i,value in row['heatmap_preview']['points']:
                self.assertEqual(value,source['monthly'][dates[i]])
            for i,value in row['heatmap_monthly']['points']:
                current,previous=(source['monthly'][d] for d in (dates[i],dates[i-1]))
                self.assertAlmostEqual(value,100*(current-previous)/previous)

    def test_every_series_history_is_lossless_and_heatmap_matches(self):
        with tempfile.TemporaryDirectory() as directory:
            out=Path(directory)
            for prefix in DEFAULTS:
                raw=(ROOT/(prefix+'data.json')).read_bytes()
                original=json.loads(raw);n=len(original['dates'])
                (out/(prefix+'data.json')).write_bytes(raw)
                manifest=json.loads((ROOT/(prefix+'manifest.json')).read_text())
                (out/(prefix+'manifest.json')).write_text(json.dumps(manifest))
                preview=stage(out,prefix)
                self.assertEqual([s['id'] for s in preview['series']],[s['id'] for s in original['series']])
                for before,small in zip(original['series'],preview['series']):
                    with self.subTest(prefix=prefix,id=before['id']):
                        packed=json.loads((out/small['history_url']).read_text(encoding='utf-8'))
                        self.assertEqual({k:expand(v,n) for k,v in packed['rates'].items()},before['rates'])
                        if 'levels' in before:self.assertEqual(expand(packed['levels'],n),before['levels'])
                        if 'quarterly' in before:
                            self.assertEqual(expand(packed['quarterly']['levels'],n),before['quarterly']['levels'])
                            self.assertEqual({k:expand(v,n) for k,v in packed['quarterly']['rates'].items()},before['quarterly']['rates'])
                        self.assertEqual('history' in small,before['id'] in DEFAULTS[prefix])
                        self.assertEqual(small['definition'],before['definition'])
                        rates=before['rates'];rate='reported' if 'reported' in rates else next((r for r in ['year','three','six','annualized','monthly'] if any(v is not None for v in rates.get(r,[]))),'year')
                        self.assertEqual(small['available_rates'],[key for key,values in rates.items() if any(v is not None for v in values)])
                        values=rates.get(rate,[])
                        reference=[] if before.get('benchmark_unavailable') else [v for d,v in zip(original['dates'],values) if '2016-01'<=d<='2019-12' and v is not None]
                        heat=small['heatmap_preview'];self.assertEqual(heat['n'],len(reference))
                        if len(reference)>=2:
                            mean=sum(reference)/len(reference)
                            self.assertAlmostEqual(heat['mean'],mean)
                            self.assertAlmostEqual(heat['sd'],math.sqrt(sum((v-mean)**2 for v in reference)/(len(reference)-1)))
                        else:self.assertIsNone(heat['mean'])
                        for i,v in heat['points']:self.assertEqual(v,values[i])
                        eligible=(not before.get('chart_only') and not before.get('picker_only') and
                                  before.get('frequency','Monthly')=='Monthly' and
                                  ('reported' not in rates or before.get('measure_type')=='breadth') and
                                  'monthly' in small['available_rates'])
                        self.assertEqual('heatmap_monthly' in small,eligible)
                        if eligible:
                            heat=small['heatmap_monthly']
                            values=rates['monthly']
                            for i,v in heat['points']: self.assertEqual(v,values[i])
                            ref=[] if before.get('benchmark_unavailable') else [v for d,v in zip(original['dates'],values) if '2016-01'<=d<='2019-12' and v is not None]
                            self.assertEqual(heat['n'],len(ref))
                            if len(ref)>1:
                                self.assertAlmostEqual(heat['mean'],statistics.mean(ref))
                                self.assertAlmostEqual(heat['sd'],statistics.stdev(ref))
                staged=json.loads((out/(prefix+'manifest.json')).read_text())
                self.assertEqual(staged['version'],manifest['version'])
                self.assertLess((out/staged['browser_data']).stat().st_size,len(raw)*.25)
                self.assertEqual((out/(prefix+'data.json')).read_bytes(),raw)

    def test_revisions_change_content_addresses_but_reuse_unchanged_histories(self):
        with tempfile.TemporaryDirectory() as directory:
            out=Path(directory);data=json.loads((ROOT/'data.json').read_text(encoding='utf-8'))
            manifest=json.loads((ROOT/'manifest.json').read_text())
            (out/'data.json').write_text(json.dumps(data));(out/'manifest.json').write_text(json.dumps(manifest))
            before=stage(out,'');first=json.loads((out/'manifest.json').read_text())['browser_data']
            series=data['series'][0];i=next(i for i in range(len(data['dates'])-1,-1,-1) if series['rates']['year'][i] is not None)
            series['rates']['year'][i]+=.01
            (out/'data.json').write_text(json.dumps(data));(out/'manifest.json').write_text(json.dumps({**manifest,'version':'revision'}))
            after=stage(out,'');second=json.loads((out/'manifest.json').read_text())['browser_data']
            self.assertNotEqual(first,second)
            self.assertNotEqual(before['series'][0]['history_url'],after['series'][0]['history_url'])
            self.assertEqual([s['history_url'] for s in before['series'][1:]],[s['history_url'] for s in after['series'][1:]])

if __name__=='__main__':unittest.main()
