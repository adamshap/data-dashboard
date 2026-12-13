"""Click chart labels, delete only their text, and verify undo and PNG behavior."""
import argparse,json,mimetypes
from pathlib import Path
from urllib.parse import unquote,urlsplit
from playwright.sync_api import sync_playwright
from check_chart_genie_requests import SITE,wait_for_release,route_site

def main():
    p=argparse.ArgumentParser();p.add_argument('--candidate-code',action='store_true');p.add_argument('--site',type=Path);p.add_argument('--release');p.add_argument('--channel',default='msedge');args=p.parse_args()
    root=Path(__file__).resolve().parents[2]
    if args.release:wait_for_release(args.release)
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel=args.channel);context=browser.new_context(viewport={'width':1280,'height':900})
        context.add_init_script("localStorage.setItem('skipgc','t')");context.route('**/*goatcounter*',lambda r:r.abort());context.route('https://*.workers.dev/**',lambda r:r.abort())
        if args.site:route_site(context,args.site.resolve())
        elif args.candidate_code:
            def overlay(route):
                f=root/unquote(urlsplit(route.request.url).path).removeprefix('/data-dashboard/')
                if f.is_file() and f.suffix in ['.js','.mjs','.css']:route.fulfill(path=f,content_type=mimetypes.guess_type(f.name)[0] or 'text/javascript')
                else:route.continue_()
            context.route(SITE+'**',overlay)
        page=context.new_page();page.goto(SITE+'chart-genie.html',wait_until='domcontentloaded');page.wait_for_function("typeof chart!=='undefined'&&chart?.data.datasets.length&&appliedCatalogs.length>=10",timeout=90000)
        page.evaluate("reportChartSubmission=(text,status,reason)=>window.__submitted={text,status,reason}")
        def submit(text):
            page.evaluate("t=>{window.__submitted=null;const i=document.getElementById('chart-command');i.value=t;i.form.requestSubmit()}",text)
            page.wait_for_function('window.__submitted!==null');result=page.evaluate('window.__submitted');assert result['status']=='worked',result
        def click_series(key=None):
            page.locator('#chart').scroll_into_view_if_needed()
            label=page.evaluate("""key=>{const boxes=seriesLabelInteractions.get(chart).boxes;const b=key?boxes.find(b=>b.key===key):boxes[0];const r=chart.canvas.getBoundingClientRect();return {key:b.key,x:r.left+(b.x+b.right)/2,y:r.top+(b.y+b.bottom)/2}}""",key)
            page.mouse.click(label['x'],label['y']);page.get_by_role('dialog',name='Edit series label').wait_for();return label['key']
        submit('show core PCE versus CPI');submit('put label on chart')
        before=page.evaluate('({selected:[...selected],width:chart.chartArea.width,height:chart.chartArea.height})')
        key=click_series();editor=page.get_by_role('dialog',name='Edit series label');editor.get_by_role('textbox').fill('Hidden label 932');editor.get_by_role('button',name='Apply',exact=True).click()
        click_series(key);editor.get_by_role('button',name='Delete label',exact=True).click()
        assert page.evaluate('key=>chartText.hiddenSeriesLabels[key]&&!seriesLabelInteractions.get(chart).boxes.some(b=>b.key===key)',key)
        after=page.evaluate('({selected:[...selected],width:chart.chartArea.width,height:chart.chartArea.height})');assert before==after,(before,after)
        submit('undo');assert page.evaluate('key=>seriesLabelInteractions.get(chart).boxes.some(b=>b.key===key)',key)
        click_series(key);editor.get_by_role('button',name='Delete label',exact=True).click()
        texts=page.evaluate("""async()=>{const texts=[],original=CanvasRenderingContext2D.prototype.fillText;CanvasRenderingContext2D.prototype.fillText=function(t,...args){texts.push(String(t));return original.call(this,t,...args)};try{await createChartPNG('Label deletion check')}finally{CanvasRenderingContext2D.prototype.fillText=original}return texts}""")
        assert not any('Hidden label 932' in x for x in texts),texts
        submit('add oil prices');assert page.evaluate('key=>chartText.hiddenSeriesLabels[key]',key)
        submit('show core PCE versus unemployment rate');submit('show as scatter')
        for axis_id in ['x','y']:
            page.locator('#chart').scroll_into_view_if_needed()
            point=page.evaluate("""id=>{const a=chart.scales[id],r=chart.canvas.getBoundingClientRect();if(id==='y')return [r.left+a.left+8,r.top+(a.top+a.bottom)/2];const t=a.options.title,b=a.bottom-Chart.helpers.toPadding(t.padding).bottom;return [r.left+(a.left+a.right)/2,r.top+b-Chart.helpers.toFont(t.font).lineHeight/2]}""",axis_id)
            page.mouse.click(*point);dialog=page.get_by_role('dialog',name=f'Edit {axis_id}-axis label');dialog.get_by_role('button',name='Delete label',exact=True).click()
            assert page.evaluate('id=>chart.scales[id].options.title.display===false',axis_id)
        submit('label the y axis "Restored axis"');assert page.evaluate('chart.scales.y.options.title.display&&chart.scales.y.options.title.text==="Restored axis"')
        submit('show WTI');assert page.evaluate('!chartText.hiddenSeriesLabels&&!chartText.hiddenAxisTitles')
        browser.close();print('Label clicks: delete, unchanged series/plot size, undo, PNG omission, scatter axes, relabel and new-chart reset passed.')

if __name__=='__main__':main()
