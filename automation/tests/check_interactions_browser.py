"""Exercise real Chart Genie form submissions and retain chart-state evidence."""
import argparse
import json
import mimetypes
from pathlib import Path
from urllib.parse import unquote,urlsplit
from playwright.sync_api import sync_playwright
from check_chart_genie_requests import SITE,wait_for_release

ROOT=Path(__file__).resolve().parents[2]
SNAPSHOT=r"""() => ({
 result:window.__uiSubmission,selected:[...selected],mode:scatterView?'scatter':briefingView?'preset':'series',
 inputIds:chartInputIds(),start:document.getElementById('start').value,end:document.getElementById('end').value,
 text:structuredClone(chartText),bounds:structuredClone(chartYBounds),scatter:scatterView?structuredClone(scatterView):null,
 scales:Object.fromEntries(Object.entries(chart.scales).map(([k,s])=>[k,{min:s.options.min,max:s.options.max,font:s.options.ticks?.font?.size,title:s.options.title?.text}])),
 analyses:chartAnalysis.map(a=>({kind:a.kind,ids:a.ids,period:a.period,base:a.base,window:a.window,frequency:a.frequency,annualize:a.annualize,level:a.level,target:a.target,preTrend:!!a.preTrend,trend:a.trend,inputKind:a.seriesInput?.kind,style:a.style})),
 datasets:chart.data.datasets.filter(d=>d.data.some(v=>Number.isFinite(v)||Number.isFinite(v?.y))).map(d=>({
  id:d.seriesId,analysis:d.isAnalysis?chartAnalysis[d.analysisIndex]?.kind:null,
  ids:d.isAnalysis?chartAnalysis[d.analysisIndex]?.ids:null,type:d.type||chart.config.type,
  sample:d.isAnalysis?Object.fromEntries(chart.data.labels.flatMap((date,i)=>Number.isFinite(d.data[i])&&/-(03|06|09|12)$/.test(date)?[[date,d.data[i]]]:[]).slice(-40)):null,
  projected:d.isAnalysis&&chartAnalysis[d.analysisIndex]?.preTrend?chart.data.labels.filter((date,i)=>date>chartAnalysis[d.analysisIndex].period[1]&&Number.isFinite(d.data[i])).length:null
 })),
 labelsAvailable:!!document.getElementById('series-label-toggle')&&!document.getElementById('series-label-toggle').hidden
})"""
EQUIVALENT={'pce_detail_price_1':'headline','pce_detail_price_374':'core','cpi_detail_sa0':'cpi','cpi_detail_sa0l1e':'core_cpi'}
def normalize_id(value):return EQUIVALENT.get(value,value)

def check(expected,state,before):
    kind=expected['kind'];clarification=kind in ['clarification','scatterClarification']
    if kind=='unavailable':return state['result']['status']=='worked' and 'privately owned, licensed data' in state['result']['reason'] and all(state[k]==before[k] for k in ['selected','analyses','mode'])
    if clarification:
        return state['result']['status']=='clarification' and all(state[k]==before[k] for k in ['selected','analyses','mode'])
    if state['result']['status']!='worked' or not state['datasets']:return False
    drawn={normalize_id(d.get('id')) for d in state['datasets'] if d.get('id')}
    if kind=='plot':return drawn==set(expected['ids']) and state['mode']=='series' and (not expected.get('clearTitle') or not state['text'].get('title'))
    if kind in ['growth','annualize']:return any(a['kind']=='periodGrowth' and a['window']==expected['window'] and a['annualize']==expected['annualize'] and a['ids']==[expected['id']] for a in state['analyses'])
    if kind=='overlay':return any(a['kind']==expected['analysis'] and a['window']==expected['window'] and a['ids']==[expected['id']] for a in state['analyses']) and any(d['analysis']==expected['analysis'] for d in state['datasets'])
    if kind=='residualize':return any(a['kind']=='residualized' and a['ids'][0]==expected['id'] and set(expected['controls'])<=set(a['ids'][1:]) for a in state['analyses']) and any(d['analysis']=='residualized' for d in state['datasets'])
    if kind=='relative':return any(a['kind']=='relative' and a['period']==expected['period'] and a['ids']==[expected['id']] for a in state['analyses'])
    if kind=='text':return state['text'].get(expected['key'])==expected['text']
    if kind=='grid':return bool(state['text'].get('hideGridlines'))==expected['hidden']
    if kind=='bounds':return state['scales']['y'].get('min')==expected['min'] and state['scales']['y'].get('max')==expected['max']
    if kind=='boundsReset':return not state['bounds'] and state['scales']['y'].get('min') is None and state['scales']['y'].get('max') is None
    if kind=='font':return state['scales'][expected['key']]['font']==expected['size']
    if kind=='scatterX':return state['mode']=='scatter' and state['scatter']['x']['id']==expected['id']
    if kind=='regression':return state['mode']=='scatter' and state['scatter'].get('regression') and state['scatter'].get('regressionDegree',1)==expected['degree'] and any(d['type']=='line' for d in state['datasets'])
    if kind=='dotTone':return state['mode']=='scatter' and state['scatter']!=before['scatter']
    if kind=='target':return sum(a['kind']=='reference' and a['target'] for a in state['analyses'])==1 and any(a['kind']=='reference' and a['level']==expected['level'] and a['target'] for a in state['analyses'])
    if kind=='remove':return expected['id'] not in state['inputIds'] and drawn==set(expected['remaining'])
    if kind=='undo':return drawn==set(expected['ids'])
    if kind=='preset':return state['mode']=='preset'
    if kind=='detrend':return any(a['kind']=='detrend' and [normalize_id(x) for x in a['ids']]==[expected['id']] for a in state['analyses']) and any(d['analysis']=='detrend' for d in state['datasets'])
    if kind=='pretrend':
        return any(a['preTrend'] and a['period']==expected['period'] and [normalize_id(x) for x in a['ids']]==[expected['id']] and (not expected.get('derived') or a.get('inputKind')=='detrend') for a in state['analyses']) and any((d.get('projected') or 0)>0 for d in state['datasets'])
    if kind=='add':
        if before['mode']=='scatter':return state['mode']=='scatter' and expected['id'] in state['inputIds'] and set(before['inputIds'])<=set(state['inputIds']) and len(state['datasets'])>=2
        preserved=expected['id'] in drawn and set(before['inputIds'])<=set(state['inputIds']) and all(a in state['analyses'] for a in before['analyses'])
        for original in before['datasets']:
            if not original.get('analysis'):continue
            matches=[d for d in state['datasets'] if d.get('analysis')==original['analysis'] and d.get('ids')==original.get('ids')]
            if not matches:return False
            for date,value in (original.get('sample') or {}).items():
                current=matches[0].get('sample') or {}
                if date in current and abs(current[date]-value)>1e-7:return False
        return preserved
    if kind=='style':return state['mode']=='series' and all(d['type']==expected['type'] for d in state['datasets'] if d.get('analysis') not in ['trend','benchmark','reference','hpTrend','trailingTrend'])
    if kind=='scatter':return state['mode']=='scatter' and set(state['inputIds'])==set(expected['ids'])
    if kind in ['cumulative','normalize','rebase']:
        target='normalizedIndex' if kind=='normalize' else 'cumulativeGrowth'
        year=expected['base'][:4]
        return any(a['kind']==target and (str(a.get('base','')).startswith(year) or year in str(a.get('base',''))) for a in state['analyses'])
    if kind=='window':return int(state['end'][:4])-int(state['start'][:4]) in [expected['years'],expected['years']-1] and state['analyses']==before['analyses']
    raise ValueError('Unknown expectation '+kind)

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--cases',type=Path,required=True);p.add_argument('--output',type=Path,required=True)
    p.add_argument('--candidate-code',action='store_true');p.add_argument('--release');p.add_argument('--channel',default='msedge')
    p.add_argument('--limit',type=int);p.add_argument('--shards',type=int,default=1);p.add_argument('--shard',type=int,default=0)
    p.add_argument('--aliases',action='store_true');p.add_argument('--site',type=Path);p.add_argument('--viewport',choices=['desktop','mobile'],default='desktop')
    args=p.parse_args()
    if args.release:wait_for_release(args.release)
    cases=json.loads(args.cases.read_text(encoding='utf-8'))[args.shard::args.shards][:args.limit]
    counts={};done=set()
    if args.output.exists():done={json.loads(line)['n'] for line in args.output.read_text(encoding='utf-8').splitlines()}
    with sync_playwright() as pw,args.output.open('a',encoding='utf-8') as output:
        browser=pw.chromium.launch(channel=args.channel)
        context=browser.new_context(viewport={'width':390 if args.viewport=='mobile' else 1280,'height':900})
        context.add_init_script("localStorage.setItem('skipgc','t')")
        context.route('**/*goatcounter*',lambda r:r.abort());context.route('https://*.workers.dev/**',lambda r:r.abort())
        if args.site:
            root=args.site.resolve()
            def staged(route):
                relative=unquote(urlsplit(route.request.url).path).removeprefix('/data-dashboard/') or 'index.html'
                file=(root/relative).resolve()
                if file.is_relative_to(root) and file.is_file():route.fulfill(path=file,content_type=mimetypes.guess_type(file.name)[0] or 'application/octet-stream')
                else:route.fulfill(status=404)
            context.route(SITE+'**',staged)
        elif args.candidate_code:
            def overlay(route):
                file=ROOT/unquote(urlsplit(route.request.url).path).removeprefix('/data-dashboard/')
                if file.is_file() and file.suffix in ['.js','.mjs','.css']:route.fulfill(path=file,content_type=mimetypes.guess_type(file.name)[0] or 'text/javascript')
                else:route.continue_()
            context.route(SITE+'**',overlay)
        page=context.new_page();page.goto(SITE+'chart-genie.html'+('?release='+args.release if args.release else '?interaction-candidate=1'),wait_until='domcontentloaded')
        page.wait_for_function("typeof chart!=='undefined'&&chart?.data.datasets.length&&appliedCatalogs.length>=10",timeout=90000)
        page.evaluate("reportChartSubmission=(text,status,reason)=>{window.__uiSubmission={text,status,reason};}")
        def submit(text):
            page.evaluate("t=>{window.__uiSubmission=null;const input=document.getElementById('chart-command');input.value=t;input.dispatchEvent(new Event('input',{bubbles:true}));input.form.requestSubmit();}",text)
            page.wait_for_function('window.__uiSubmission!==null',timeout=30000)
            return page.evaluate(SNAPSHOT)
        for index,item in enumerate(cases):
            n=index*args.shards+args.shard if args.aliases else item['n']
            if n in done:continue
            if args.aliases:item={'n':n,'family':'aliases','turns':[{'text':'show '+item['name'],'expect':{'kind':'plot','ids':[item['id']]}}]}
            results=[]
            try:
                control=submit('show [core]')
                if control['result']['status']!='worked':raise RuntimeError('Could not reset the conversation: '+control['result']['reason'])
                for turn,row in enumerate(item['turns']):
                    before=page.evaluate(SNAPSHOT);state=submit(row['text']);good=check(row['expect'],state,before)
                    results.append({'turn':turn,'text':row['text'],'outcome':'clarification' if good and row['expect']['kind'] in ['clarification','scatterClarification'] else 'correct' if good else 'miss',
                        **({} if good else {'expected':row['expect'],'before':before,'actual':state})})
                    if not good:break
            except Exception as e:results.append({'outcome':'miss','reason':str(e).splitlines()[0]})
            result={'n':n,'family':item['family'],'outcome':'miss' if any(x['outcome']=='miss' for x in results) else 'correct','turns':results}
            output.write(json.dumps(result,ensure_ascii=False)+'\n');output.flush()
            counts[result['outcome']]=counts.get(result['outcome'],0)+1
            if (index+1)%25==0 or result['outcome']=='miss':print(index+1,counts,item['family'],flush=True)
        print('Completed',counts,flush=True);browser.close()
    return bool(counts.get('miss'))

if __name__=='__main__':raise SystemExit(main())
