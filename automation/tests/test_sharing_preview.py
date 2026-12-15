from copy import deepcopy
from io import BytesIO
import json
import re
from pathlib import Path
import sys
import tempfile
import unittest
from PIL import Image
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from sharing_preview import preview_png
from package_site import package,ROOT


class SharingPreviewTests(unittest.TestCase):
    def setUp(self):
        self.content=json.loads((ROOT/'data.json').read_text(encoding='utf-8'))
        self.font=ROOT/'assets/source-sans-3-preview.ttf'

    def test_card_is_png_at_social_sharing_dimensions(self):
        raw,through=preview_png(self.content,self.font)
        with Image.open(BytesIO(raw)) as image:
            self.assertEqual(image.format,'PNG')
            self.assertEqual(image.size,(1200,630))
            # A rendered blue curve must be present, not a blank chart.
            self.assertGreater(sum(1 for r,g,b in image.get_flattened_data() if b>r*1.5 and b>g and r<80),1000)
        self.assertEqual(through,self.content['bea_through'])

    def test_new_month_and_revisions_change_the_image(self):
        raw,_=preview_png(self.content,self.font)
        revised=deepcopy(self.content)
        s=next(s for s in revised['series'] if s['id']=='headline')
        i=revised['dates'].index(s['through'])
        s['rates']['year'][i]+=0.3
        self.assertNotEqual(raw,preview_png(revised,self.font)[0])
        # Advance the staged PCE vintage, without relying on a wall-clock date.
        year,month=map(int,s['through'].split('-'))
        new=f'{year+(month==12):04}-{month%12+1:02}'
        revised['dates']=revised['dates'][:i+1]+[new]
        s['rates']['year']=s['rates']['year'][:i+1]+[3.0]
        s['through']=new
        image,through=preview_png(revised,self.font)
        self.assertEqual(through,new)
        self.assertNotEqual(raw,image)

    def test_packaged_metadata_points_to_rendered_image_without_changing_body(self):
        with tempfile.TemporaryDirectory() as tmp:
            out=Path(tmp)
            package(out)
            report=json.loads((out/'preview-release.json').read_text())
            for page in ('index.html','chart-genie.html'):
                with self.subTest(page=page):
                    html=(out/page).read_text(encoding='utf-8')
                    original=(ROOT/page).read_text(encoding='utf-8')
                    if page=='index.html':
                        pattern=r'<section id="pce-nowcast-barometer"[^>]*>.*?</section>'
                        rendered=re.search(pattern,html,flags=re.S)[0]
                        self.assertNotIn('NOWCAST_READING',rendered)
                        self.assertNotIn('NOWCAST_ANNUALIZED',rendered)
                        self.assertRegex(rendered,r'class="barometer-reading">-?\d+\.\d{2}%</strong>')
                        self.assertRegex(rendered,r'class="note">-?\d+\.\d{2}% annualized</p>')
                        self.assertIn('<h3 id="pce-nowcast-heading">Monthly nowcast</h3>',rendered)
                        payload=json.loads(re.search(r'id="inflation-nowcast-measures">(.*?)</script>',rendered)[1])
                        self.assertEqual(set(payload),{'headline','core','cpi','core_cpi'})
                        for record in payload.values():
                            self.assertGreater(len(record['history']),36)
                            self.assertTrue(all(0 <= row['position'] <= 1 for row in record['history']))
                        html=re.sub(pattern,'',html,flags=re.S)
                        original=re.sub(pattern,'',original,flags=re.S)
                        # Forecasts and the heat-map period are intentionally rendered
                        # before JavaScript loads; sharing metadata must preserve the
                        # rest of the body outside those dynamic first-paint slots.
                        for horizon in (3,12):
                            forecast=rf'<section id="inflation-{horizon}-barometer"[^>]*>.*?</section>'
                            section=re.search(forecast,html,flags=re.S)[0]
                            self.assertRegex(section,r'class="barometer-reading">-?\d+(?:\.\d+)?%')
                            self.assertNotIn('class="barometer-instrument" hidden',section)
                            html=re.sub(forecast,'',html,flags=re.S)
                            original=re.sub(forecast,'',original,flags=re.S)
                        period=r'<span id="heatmap-period">(.*?)</span>'
                        self.assertTrue(re.search(period,html)[1].strip())
                        html=re.sub(period,'<span id="heatmap-period"></span>',html)
                    self.assertEqual(html.split('<body',1)[1],original.split('<body',1)[1])
                    self.assertIn(report['image'],html)
            self.assertEqual((out/report['image']).read_bytes(),(out/'preview.png').read_bytes())
            self.assertEqual(report['data_through'],self.content['bea_through'])
            staged=json.loads((out/'manifest.json').read_text())
            self.assertEqual(report['data_version'],staged['version'])
            self.assertEqual(staged['barometer_version'],json.loads((ROOT/'manifest.json').read_text())['version'])


    def test_spending_tab_has_its_own_snapshot_link_image(self):
        with tempfile.TemporaryDirectory() as tmp:
            out=Path(tmp);package(out)
            report=json.loads((out/'spending-preview-release.json').read_text())
            html=(out/'spending.html').read_text(encoding='utf8')
            self.assertIn(report['image'],html)
            self.assertEqual(report['data_version'],json.loads((out/'spending-manifest.json').read_text())['version'])
            with Image.open(out/report['image']) as image:self.assertEqual(image.size,(1200,630))
            self.assertIn('<h1 class="sr-only">Real Activity</h1>',html)
            self.assertEqual(json.loads((out/'spending-data.json').read_text()),json.loads((ROOT/'spending-data.json').read_text()))
