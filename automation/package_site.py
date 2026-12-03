"""Stage public files with content-versioned styles and scripts."""
from pathlib import Path
import argparse
import hashlib
import json
import shutil
from sharing_preview import generate,generate_spending,generate_labor,BASE_URL
from browser_data import stage

ROOT=Path(__file__).resolve().parents[1]
def package(output):
    activity = json.loads((ROOT/'activity-barometer.json').read_text(encoding='utf8'))
    manifest = json.loads((ROOT/'spending-manifest.json').read_text(encoding='utf8'))
    if activity['version'] != manifest['version']:
        raise ValueError('Real Activity Barometer must be refreshed for this dataset before publishing')
    employment = json.loads((ROOT/'employment-barometer.json').read_text(encoding='utf8'))
    labor_manifest = json.loads((ROOT/'labor-manifest.json').read_text(encoding='utf8'))
    if employment['version'] != labor_manifest['version']:
        raise ValueError('Employment Barometer must be refreshed for this labor dataset before publishing')
    output.mkdir(parents=True,exist_ok=True)
    for name in ('index.html','googleccef145d9de8210f.html', 'analytics-preferences.html','style.css','app.js','barometer.json','barometer-quarter.json','activity-barometer.json','wage-barometer.json','tightness-barometer.json','employment-barometer.json','data.json','manifest.json','inflation.csv','inflation.xlsx','spending.html','spending-data.json','spending-manifest.json','spending.csv','spending.xlsx','labor.html','labor-data.json','labor-manifest.json','labor.csv','labor.xlsx'):
        shutil.copy2(ROOT/name,output/name)
    shutil.copytree(ROOT/'assets',output/'assets',dirs_exist_ok=True)
    for prefix in ('','spending-','labor-'):stage(output,prefix)
    image_url=generate(output)
    spending_image=generate_spending(output)
    labor_image=generate_labor(output)
    for page in ('index.html','spending.html','labor.html'):
        html=(ROOT/page).read_text(encoding='utf-8')
        if page=='index.html':html=html.replace(BASE_URL+'preview.png',image_url)
        elif page=='spending.html':html=html.replace(BASE_URL+'spending-preview.png',spending_image)
        else:html=html.replace(BASE_URL+'labor-preview.png',labor_image)
        for name in ('style.css','app.js','assets/analytics.js','assets/barometer.js','assets/data-loader.js'):
            version=hashlib.sha256((ROOT/name).read_bytes()).hexdigest()[:12]
            html=html.replace('"'+name+'"','"'+name+'?v='+version+'"')
        (output/page).write_text(html,encoding='utf-8')

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--output',type=Path,default=ROOT/'_site');package(p.parse_args().output)
