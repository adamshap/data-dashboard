"""Stage public files with content-versioned styles and scripts."""
from pathlib import Path
import argparse
import hashlib
import shutil
from sharing_preview import generate,BASE_URL

ROOT=Path(__file__).resolve().parents[1]
def package(output):
    output.mkdir(parents=True,exist_ok=True)
    for name in ('index.html','analytics-preferences.html','style.css','app.js','data.json','manifest.json','inflation.csv','inflation.xlsx'):
        shutil.copy2(ROOT/name,output/name)
    shutil.copytree(ROOT/'assets',output/'assets',dirs_exist_ok=True)
    image_url=generate(output)
    html=(ROOT/'index.html').read_text(encoding='utf-8')
    html=html.replace(BASE_URL+'preview.png',image_url)
    for name in ('style.css','app.js','assets/analytics.js'):
        version=hashlib.sha256((ROOT/name).read_bytes()).hexdigest()[:12]
        html=html.replace('"'+name+'"','"'+name+'?v='+version+'"')
    (output/'index.html').write_text(html,encoding='utf-8')

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--output',type=Path,default=ROOT/'_site');package(p.parse_args().output)
