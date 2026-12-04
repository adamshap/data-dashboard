import json,math,sys,tempfile,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from browser_data import stage,DEFAULTS

ROOT=Path(__file__).resolve().parents[2]
def expand(packed,n):
    return [None]*packed['start']+packed['values']+[None]*(n-packed['start']-len(packed['values']))

class BrowserDataTests(unittest.TestCase):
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
