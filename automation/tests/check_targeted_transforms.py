"""A named chart transformation edits one plotted line and preserves its companions."""
import argparse,json,math
from pathlib import Path
from playwright.sync_api import sync_playwright
from check_chart_genie_requests import SITE,route_site,wait_for_release

SNAPSHOT="""() => ({start:document.getElementById('start').value,end:document.getElementById('end').value,selected:[...selected], lines:chart.data.datasets.filter(d=>d.data.some(Number.isFinite)).map(d=>({
    key:d.isAnalysis?'analysis:'+d.label:d.seriesId,source:d.seriesId,analysis:Boolean(d.isAnalysis),
    kind:d.isAnalysis?chartAnalysis[d.analysisIndex]?.kind:null,ids:d.isAnalysis?chartAnalysis[d.analysisIndex]?.ids:[d.seriesId],
    label:d.label,chartLabel:d.chartLabel,axis:d.yAxisID,unit:d.unit,type:d.type,color:d.borderColor,dash:d.borderDash,data:d.data}))})"""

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

def check_companion_transforms(page,submit):
    cases=[]
    for count in (2,3):
        for mode,requests in [
            ('raw',['normalize CPI to 100 in January 2015','smooth CPI using a 5 month moving average',
                'take a 5 month centered moving average of CPI','add a 5 month centered moving average of CPI',
                'residualize CPI on unemployment','res CPI wrt unemployment and fed funds']),
            ('alias',['normalize inflation to 100 in January 2015','smooth inflation using a 5 month moving average','res inflation wrt unemployment']),
            ('custom',['normalize x1 to 100 in January 2015','smooth x1 using a 5 month moving average','res x1 wrt unemployment']),
            ('normalized',['take a 5 month centered moving average of CPI','smooth CPI using a 5 month moving average',
                'residualize CPI on unemployment','normalize CPI to 100 in January 2019']),
            ('smoothed',['normalize CPI to 100 in January 2015','residualize CPI on unemployment']),
            ('companion',['normalize CPI to 100 in January 2015','smooth CPI using a 5 month moving average','res CPI wrt unemployment']),
            ('quarterly',['normalize GDP to 100 in January 2015','smooth GDP using a 3 quarter moving average','res GDP wrt unemployment']),
            ('levels',['normalize unemployment to 100 in January 2015','smooth unemployment using a 5 month moving average','res unemployment wrt fed funds']),
            ('shared',['normalize CPI to 100 in January 2015','smooth CPI using a 5 month moving average','res CPI wrt unemployment']),
            ('mixed',['normalize CPI to 100 in January 2015','smooth CPI using a 5 month moving average','res CPI wrt unemployment']),
            ('mixedlast',['normalize CPI to 100 in January 2015','smooth CPI using a 5 month moving average','res CPI wrt unemployment']),
            ('last',['normalize CPI to 100 in January 2015','smooth CPI using a 5 month moving average','res CPI wrt unemployment']),
        ]:
            cases.extend((count,mode,request) for request in requests)
    for count,mode,request in cases:
        target_id='real_gdp' if mode=='quarterly' else 'unrate' if mode=='levels' else 'cpi'
        submit('show GDP vs unemployment' if mode=='quarterly' else 'show unemployment vs CPI' if mode in ('last','levels') else 'show CPI vs unemployment')
        if mode.startswith('mixed'):
            submit('show WTI vs CPI' if mode=='mixedlast' else 'show CPI vs WTI')
            if count==3:
                if mode=='mixedlast':
                    submit('show WTI vs existing home sales');submit('add CPI')
                else:submit('add existing home sales')
        elif count==3:submit('add fed funds')
        submit('show the last 10 years')
        if not mode.startswith('mixed') and mode!='shared':submit('put unemployment on the right axis')
        if mode=='custom':page.evaluate("chartStyles.cpi={...chartStyles.cpi,chartLabel:'x1'};draw()")
        if mode=='normalized':submit('normalize CPI to 100 in January 2015')
        if mode=='smoothed':submit('smooth CPI using a 5 month moving average')
        if mode=='companion':submit('add a 12-month moving average of unemployment')
        before=page.evaluate(SNAPSHOT)
        target=next(line for line in before['lines'] if line['ids']==[target_id])
        companions={line['key']:line for line in before['lines'] if line is not target}
        submit(request);after=page.evaluate(SNAPSHOT)
        current={line['key']:line for line in after['lines']}
        for key,line in companions.items():assert current.get(key)==line,(count,mode,request,'changed companion',key)
        assert [after['start'],after['end']]==[before['start'],before['end']],(request,'changed date range')
        kind='normalizedIndex' if request.startswith('normalize') else 'residualized' if request.startswith(('res ','residualize')) else 'centered' if 'centered' in request else 'rolling'
        output=page.evaluate("""kind=>{
            const entry=chartAnalysis.findLast(line=>line.kind===kind);
            const items=chartSeries(entry.ids),rate=document.getElementById('rate').value;
            const result=deriveChartValues(entry,items,rate);
            const source=entry.seriesInput && deriveChartValues(entry.seriesInput,items,rate);
            const values=source ? result.input.dates.map(date=>source.values[source.input.dates.indexOf(date)] ?? null)
                : result.input.dates.map(date=>chartValuesFor(items[0],entry.sourceRates[0])[data.dates.indexOf(date)]);
            return {normalizationLevels:!entry.seriesInput && items[0].normalizationLevels,through:items[0].through,window:entry.window,ids:entry.ids,inputKind:entry.seriesInput?.kind,base:entry.base,dates:result.input.dates,values:result.values,
                input:values,controls:entry.ids.slice(1,1+(entry.residualControlCount ?? entry.ids.length-1)).map((id,i)=>{
                    const item=items.find(item=>item.id===id),all=chartValuesFor(item,entry.sourceRates[i+1]);
                    return result.input.dates.map(date=>all[data.dates.indexOf(date)]);
                })};
        }""",kind)
        new_units=kind=='normalizedIndex' and target['unit']!='normalized_index' and any(line['axis']==target['axis'] for line in companions.values())
        if kind!='residualized':
            transformed=next(line for line in reversed(after['lines']) if line['kind']==kind and line['ids'][0]==target_id)
            assert (transformed['axis']!=target['axis'] if new_units else transformed['axis']==target['axis']),(request,'incorrect target axis')
        assert output['ids'][0]==target_id,(request,'changed target',output['ids'])
        expected_input={'normalized':'normalizedIndex','smoothed':'rolling'}.get(mode)
        if expected_input:assert output.get('inputKind')==expected_input,(request,'ignored existing calculation',output.get('inputKind'))
        values=output['values'];assert any(value is not None for value in values)
        if kind=='normalizedIndex':
            base_index=output['dates'].index(output['base'])
            assert math.isclose(values[base_index],100,abs_tol=1e-8)
            levels=output.get('normalizationLevels') or (output['input'] if output.get('inputKind') else None)
            if levels:
                for value,level in zip(values,levels):
                    assert (value is None if level is None else value is not None and math.isclose(value,100*level/levels[base_index],rel_tol=1e-10,abs_tol=1e-8)),(request,'incorrect normalized level')
            if output.get('normalizationLevels'):
                assert values[output['dates'].index(output['through'])] is not None,(request,'missing latest published level')
        elif kind in ('rolling','centered'):
            compared=0;window=output['window']
            for i,value in enumerate(values):
                indices=range(i-window+1,i+1) if kind=='rolling' else range(i-window//2,i+window//2+1)
                sample=[output['input'][j] for j in indices if 0<=j<len(output['input'])]
                if len(sample)==window and all(v is not None for v in sample):
                    assert value is not None and math.isclose(value,sum(sample)/window,rel_tol=1e-9,abs_tol=1e-8),(request,'incorrect average',i)
                    compared+=1
            assert compared>10
        else:
            rows=[(i,y,[x[i] for x in output['controls']]) for i,y in enumerate(output['input'])
                if y is not None and all(x[i] is not None for x in output['controls'])]
            n=len(rows);ys=sum(y for _,y,_ in rows)/n
            means=[sum(xs[j] for _,_,xs in rows)/n for j in range(len(output['controls']))]
            matrix=[[sum((xs[j]-means[j])*(xs[k]-means[k]) for _,_,xs in rows) for k in range(len(means))]+
                [sum((xs[j]-means[j])*(y-ys) for _,y,xs in rows)] for j in range(len(means))]
            for j in range(len(means)):
                divisor=matrix[j][j];assert abs(divisor)>1e-10
                matrix[j]=[v/divisor for v in matrix[j]]
                for k in range(len(means)):
                    if k!=j:
                        factor=matrix[k][j];matrix[k]=[a-factor*b for a,b in zip(matrix[k],matrix[j])]
            slopes=[row[-1] for row in matrix]
            for i,y,xs in rows:
                expected=y-sum(b*(x-mean) for b,x,mean in zip(slopes,xs,means))
                assert math.isclose(values[i],expected,rel_tol=1e-8,abs_tol=1e-7),(request,'incorrect residual',i)
        submit('undo');assert page.evaluate(SNAPSHOT)==before,(request,'undo changed companions')
        print(f'{count} series / {mode} / {kind}: companions, calculation and undo passed.',flush=True)
    print(f'{len(cases)} normalization, smoothing and residualization scenarios passed.',flush=True)

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--site',type=Path);parser.add_argument('--release');parser.add_argument('--channel',default='chrome')
    parser.add_argument('--viewport',choices=['desktop','mobile'],default='desktop')
    args=parser.parse_args()
    if args.release:wait_for_release(args.release)
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel=args.channel);context=browser.new_context(viewport={'width':1280 if args.viewport=='desktop' else 390,'height':900})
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
        check_companion_transforms(page,submit)
        browser.close()

if __name__=='__main__':main()
