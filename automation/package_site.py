"""Stage public files with content-versioned styles and scripts."""
from pathlib import Path
import argparse
import hashlib
import gzip
import json
import shutil
from sharing_preview import generate,generate_spending,generate_labor,BASE_URL
from browser_data import public_labor_snapshot, stage
from validate_barometers import validate
from pce_detail import add_rates
from pce_nowcast import add_nowcast
from stock_indexes import stage_stocks

ROOT=Path(__file__).resolve().parents[1]
def package(output):
    validate(ROOT)
    output.mkdir(parents=True,exist_ok=True)
    for name in ('index.html','chart-genie.html','googleccef145d9de8210f.html', 'analytics-preferences.html','style.css','app.js','barometer.json','barometer-quarter.json','barometer-year.json','activity-barometer.json','consumption-barometer.json','wage-barometer.json','tightness-barometer.json','employment-barometer.json','data.json','manifest.json','inflation.csv','inflation.xlsx','spending.html','spending-data.json','spending-manifest.json','spending.csv','spending.xlsx','labor.html','labor-data.json','labor-manifest.json','labor.csv','labor.xlsx'):
        shutil.copy2(ROOT/name,output/name)
    shutil.copytree(ROOT/'assets',output/'assets',dirs_exist_ok=True)
    inflation = output/'data.json'
    snapshot = json.loads(inflation.read_bytes())
    forecasts = add_nowcast(snapshot)
    inflation_dates = snapshot["dates"]
    inflation.write_text(json.dumps(snapshot, separators=(',', ':'), ensure_ascii=False), encoding='utf-8')
    manifest_path = output/'manifest.json'
    manifest = json.loads(manifest_path.read_bytes())
    manifest['version'] = hashlib.sha256(inflation.read_bytes()).hexdigest()[:16]
    manifest_path.write_text(json.dumps(manifest), encoding='utf-8')
    labor=output/'labor-data.json'
    snapshot=public_labor_snapshot(json.loads(labor.read_text(encoding='utf-8')))
    labor.write_text(json.dumps(snapshot,separators=(',',':'))+'\n',encoding='utf-8')
    for prefix in ('financial-','fiscal-'):
        for suffix in ('data.json','manifest.json'):
            name=prefix+suffix
            shutil.copy2(ROOT/name,output/name)
    detail=output/'pce-detail-data.json'
    with gzip.open(ROOT/'pce-detail-data.json.gz','rt',encoding='utf-8') as source:
        detail.write_text(json.dumps(add_rates(json.load(source)),separators=(',',':'),ensure_ascii=False),encoding='utf-8')
    shutil.copy2(ROOT/'pce-detail-manifest.json',output/'pce-detail-manifest.json')
    cpi=output/'cpi-detail-data.json'
    cpi.write_bytes(gzip.decompress((ROOT/'cpi-detail-data.json.gz').read_bytes()))
    shutil.copy2(ROOT/'cpi-detail-manifest.json',output/'cpi-detail-manifest.json')
    stage_stocks(output)
    for prefix in ('','stock-','spending-','labor-','financial-','fiscal-','pce-detail-','cpi-detail-'):stage(output,prefix)
    detail.unlink()
    cpi.unlink()
    (output/'treasury-curves.json').write_bytes(gzip.decompress((ROOT/'treasury-curves.json.gz').read_bytes()))
    image_url=generate(output)
    spending_image=generate_spending(output)
    labor_image=generate_labor(output)
    for page in ('index.html','spending.html','labor.html','chart-genie.html'):
        html=(ROOT/page).read_text(encoding='utf-8')
        if page in ('index.html','chart-genie.html'):html=html.replace(BASE_URL+'preview.png',image_url)
        elif page=='spending.html':html=html.replace(BASE_URL+'spending-preview.png',spending_image)
        else:html=html.replace(BASE_URL+'labor-preview.png',labor_image)
        if page == 'chart-genie.html':
            readings = ''.join(f'<p><strong>{inflation_dates[i]} &nbsp; {value:.2f}% annualized ({100*((1+value/100)**(1/12)-1):.2f}% m/m)</strong> · {status}</p>'
                               for i, value, status in reversed(forecasts))
            html = html.replace('<!-- PCE nowcast readings -->', readings or '<p>No current estimate available.</p>')
        for name in ('style.css','app.js','assets/stock-indexes.js','assets/analytics.js','assets/barometer.js','assets/data-loader.js','assets/chart-commands.js'):
            version=hashlib.sha256((ROOT/name).read_bytes()).hexdigest()[:12]
            html=html.replace('"'+name+'"','"'+name+'?v='+version+'"')
        (output/page).write_text(html,encoding='utf-8')

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--output',type=Path,default=ROOT/'_site');package(p.parse_args().output)
