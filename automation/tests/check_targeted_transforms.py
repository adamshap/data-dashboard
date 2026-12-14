"""A named chart transformation edits one plotted line and preserves its companions."""
import argparse,json
from pathlib import Path
from playwright.sync_api import sync_playwright
from check_chart_genie_requests import SITE,route_site,wait_for_release

SNAPSHOT="""() => ({start:document.getElementById('start').value,end:document.getElementById('end').value,selected:[...selected], lines:chart.data.datasets.filter(d=>d.data.some(Number.isFinite)).map(d=>({
    key:d.isAnalysis?'analysis:'+d.label:d.seriesId,source:d.seriesId,analysis:Boolean(d.isAnalysis),
    kind:d.isAnalysis?chartAnalysis[d.analysisIndex]?.kind:null,ids:d.isAnalysis?chartAnalysis[d.analysisIndex]?.ids:[d.seriesId],
    label:d.label,chartLabel:d.chartLabel,axis:d.yAxisID,type:d.type,color:d.borderColor,dash:d.borderDash,data:d.data}))})"""

CASES=[
    ('two series',['show CPI vs unemployment','put unemployment on the right axis'],'cpi','detrend CPI using a linear trend',False),
    ('three series',['show core PCE vs headline PCE','add unemployment'],'core','detrend core PCE using a quadratic trend',False),
    ('current CPI meaning',['show CPI vs unemployment'],'cpi','detrend inflation using a linear trend',False),
    ('current core CPI meaning',['show core CPI vs unemployment'],'core_cpi','detrend core inflation using a linear trend',False),
    ('current oil meaning',['show WTI vs corn'],'commodity_wti','detrend oil using a linear trend',False),
    ('normalized input',['show CPI vs unemployment','normalize CPI to 100 in January 2015'],'cpi','detrend CPI using a linear trend',True),
    ('relative input',['show core PCE vs headline PCE','show core PCE relative to its 2016-2019 average'],'core','detrend core PCE using a linear trend',True),
    ('moving average companion',['show CPI','add a 12-month moving average of CPI'],'cpi','detrend CPI using a linear trend',False),
]

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--site',type=Path);parser.add_argument('--release');parser.add_argument('--channel',default='chrome')
    args=parser.parse_args()
    if args.release:wait_for_release(args.release)
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel=args.channel);context=browser.new_context(viewport={'width':1280,'height':900})
        context.add_init_script("localStorage.setItem('skipgc','t')");context.route('**/*goatcounter*',lambda route:route.abort())
        if args.site:route_site(context,args.site.resolve())
        page=context.new_page();page.goto(SITE+'chart-genie.html',wait_until='domcontentloaded')
        page.wait_for_function("typeof chart!=='undefined'&&appliedCatalogs.length>=10",timeout=90000)
        page.evaluate("reportChartSubmission=(text,status,reason)=>{window.__transformOutcome={text,status,reason};}")
        field=page.locator('#chart-command')
        def submit(text,status='worked'):
            field.fill(text);page.evaluate('window.__transformOutcome=null');field.press('Enter')
            page.wait_for_function('window.__transformOutcome!==null',timeout=30000)
            result=page.evaluate('window.__transformOutcome');assert result['status']==status,result
        for name,setup,target,request,derived in CASES:
            for text in setup:submit(text)
            before=page.evaluate(SNAPSHOT)
            chosen=next(line for line in before['lines'] if target in line['ids'] and line['analysis']==derived)
            companions={line['key']:line for line in before['lines'] if line is not chosen}
            submit(request);after=page.evaluate(SNAPSHOT);current={line['key']:line for line in after['lines']}
            assert len(after['lines'])==len(before['lines']),(name,'changed line count',before,after)
            for key,line in companions.items():assert current.get(key)==line,(name,'changed companion',key,[field for field in line if current.get(key,{}).get(field)!=line[field]])
            transformed=[line for line in after['lines'] if line['kind']=='detrend' and target in line['ids']]
            assert len(transformed)==1,(name,'missing transformed input',after)
            assert transformed[0]['data']!=chosen['data'],(name,'input did not change')
            assert transformed[0]['axis']==chosen['axis'],(name,'changed target axis')
            assert transformed[0]['color']==chosen['color'],(name,'changed target color')
            submit('undo');restored=page.evaluate(SNAPSHOT)
            if restored!=before:
                differences=[(a['key'],[key for key in a if a[key]!=b.get(key)]) for a,b in zip(before['lines'],restored['lines'])]
                raise AssertionError((name,'undo did not restore the chart',before['selected'],restored['selected'],[before['start'],before['end']],[restored['start'],restored['end']],differences))
            print(name+': target changed; companions and undo preserved.',flush=True)
        submit('show CPI vs unemployment')
        page.evaluate("chartStyles.cpi={...chartStyles.cpi,chartLabel:'x1'};chartStyles.unrate={...chartStyles.unrate,chartLabel:'x2'};draw()")
        submit('detrend x1')
        result=page.evaluate(SNAPSHOT)
        assert 'unrate' in result['selected'] and any(line['kind']=='detrend' and line['chartLabel']=='x1' for line in result['lines']),result
        print('Renamed x1/x2 target selection passed.',flush=True)
        browser.close()

if __name__=='__main__':main()
