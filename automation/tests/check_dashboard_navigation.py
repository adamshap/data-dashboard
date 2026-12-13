"""Check first-paint dials and layout stability while navigating between dashboards."""
import argparse
import json
import mimetypes
from pathlib import Path
from urllib.parse import unquote, urlsplit
from playwright.sync_api import sync_playwright
from check_chart_genie_requests import SITE, wait_for_release

TRACE = """localStorage.setItem('skipgc','t');window.layoutShifts=[];
new PerformanceObserver(list=>{for(const entry of list.getEntries())
  if(!entry.hadRecentInput)window.layoutShifts.push(entry.value);
}).observe({type:'layout-shift',buffered:true});"""
SNAPSHOT = """() => ({
  readings:[...document.querySelectorAll('.barometer-reading')].map(n=>n.innerText.trim()),
  period:document.querySelector('#heatmap-period').textContent,
  bounds:[...document.querySelectorAll('.barometer-grid,.heatmap-scroll')].map(n=>({top:n.getBoundingClientRect().top,height:n.getBoundingClientRect().height})),
  dials:[...document.querySelectorAll('.barometer-instrument')].map(n=>!n.hidden),
  cls:window.layoutShifts.reduce((a,b)=>a+b,0)
})"""

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--site',type=Path)
    parser.add_argument('--release')
    parser.add_argument('--channel',default='chrome')
    parser.add_argument('--viewport',choices=['desktop','mobile','both'],default='both')
    parser.add_argument('--output',type=Path)
    args=parser.parse_args()
    if args.release:wait_for_release(args.release)
    results=[]
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel=args.channel)
        for view,width in [('desktop',1280),('mobile',390)]:
            if args.viewport not in ['both',view]:continue
            context=browser.new_context(viewport={'width':width,'height':900})
            context.add_init_script(TRACE)
            context.route('**/*goatcounter*',lambda route:route.abort())
            if args.site:
                root=args.site.resolve()
                def serve(route):
                    relative=unquote(urlsplit(route.request.url).path).removeprefix('/data-dashboard/') or 'index.html'
                    file=(root/relative).resolve()
                    if file.is_relative_to(root) and file.is_file():
                        route.fulfill(path=file,content_type=mimetypes.guess_type(file.name)[0] or 'application/octet-stream')
                    else:route.fulfill(status=404)
                context.route(SITE+'**',serve)
            static_context=browser.new_context(java_script_enabled=False,viewport={'width':width,'height':900})
            if args.site:static_context.route(SITE+'**',serve)
            static_page=static_context.new_page()
            static_readings={}
            for label,file in [('Inflation','index.html'),('Real activity','spending.html'),('Labor market','labor.html')]:
                static_page.goto(SITE+file,wait_until='load')
                static_page.evaluate('document.fonts.ready')
                static_readings[label]=static_page.locator('.barometer-reading').all_inner_texts()
                assert static_page.locator('.barometer-instrument:visible').count()==3, label+' must show all dials without JavaScript'
            static_context.close()
            page=context.new_page()
            page.goto(SITE+'index.html'+('?release='+args.release if args.release else ''),wait_until='domcontentloaded')
            for label in ['Inflation','Real activity','Labor market','Inflation','Labor market','Real activity']:
                if label!='Inflation' or results and results[-1]['viewport']==view:
                    with page.expect_navigation(wait_until='domcontentloaded'):
                        page.get_by_role('link',name=label,exact=True).click()
                initial=page.evaluate(SNAPSHOT)
                page.wait_for_function("document.querySelector('#heatmap-body').children.length>0 && [...document.querySelectorAll('.barometer-instrument')].every(n=>!n.hidden)",timeout=30000)
                page.evaluate('document.fonts.ready')
                page.wait_for_timeout(200)
                final=page.evaluate(SNAPSHOT)
                good=final['readings']==[s.strip() for s in static_readings[label]] and all(initial['dials']) and initial['readings']==final['readings'] and initial['period']==final['period'] and final['cls']<.01
                good=good and all(abs(a['top']-b['top'])<1 for a,b in zip(initial['bounds'],final['bounds']))
                row={'viewport':view,'dashboard':label,'pass':good,'staticReadings':static_readings[label],'initial':initial,'final':final}
                results.append(row)
                print(view,label,'passed' if good else 'FAILED','CLS',round(final['cls'],5),flush=True)
            context.close()
        browser.close()
    if args.output:args.output.write_text(json.dumps(results,indent=2),encoding='utf-8')
    return any(not row['pass'] for row in results)

if __name__=='__main__':raise SystemExit(main())
