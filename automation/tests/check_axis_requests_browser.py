"""Apply the frozen axis requests to real Chart Genie charts and inspect their state."""
import argparse
import json
import mimetypes
from pathlib import Path
from urllib.parse import urlsplit, unquote
from playwright.sync_api import sync_playwright

SITE="https://adamshap.github.io/data-dashboard/"
ROOT=Path(__file__).resolve().parents[2]
RUN=r"""async c=>{
 const ids={"core pce":"core","unemployment rate":"unrate","real gdp":"real_gdp","fed funds":"effective_fed_funds","cpi":"cpi","wti":"commodity_wti"};
 for(const obj of [chartText,chartAxes,chartYBounds,chartStyles,chartRates])for(const k of Object.keys(obj))delete obj[k];
 chartAnalysis.length=0;briefingView=undefined;scatterView=undefined;
 const e=c.expected, target=ids[e.series?.toLowerCase()];
 selected=[...new Set(["core","unrate",...(target?[target]:[])])];
 chartAxes.core="left";chartAxes.unrate="right";
 if(e.action==="axis")chartAxes[target]=e.axis==="right"?"left":"right";
 chartText.x="Date";chartText.y="Inflation (%)";chartText.right="Rate (%)";
 chartYBounds.y={min:-20,max:40};chartYBounds.right={min:-20,max:40};
 chartStyles.core={type:"line"};chartStyles.unrate={type:"line"};
 draw();
 if(c.context==="scatter"){
   const first=target==="core"?"cpi":"core",second=target==="unrate"?"cpi":"unrate";
   await runChartCommand("scatter ["+first+"] against ["+second+"]");
 }
 const snapshot=()=>({selected:[...selected],axes:{...chartAxes},bounds:structuredClone(chartYBounds),text:structuredClone(chartText)});
 const before=snapshot(), reply=await runChartCommand(c.text);
 const side=e.axis==="right"?"right":"left";
 const scale=e.key==="x"?chart.scales.x:Object.values(chart.scales).find(s=>s.axis==="y"&&s.options.display!==false&&s.position===(e.key==="right"?"right":side));
 let good=!reply.error, reason=reply.error||"";
 if(e.action==="axisClarification"){
   good=Boolean(reply.clarification)&&JSON.stringify(before)===JSON.stringify(snapshot());
 } else if(e.action==="yAxisBounds"){
   const entry=chartYBounds[scale?.id];
   good=good&&(e.reset?!entry:entry&&["min","max"].every(k=>e[k]===undefined||Math.abs(entry[k]-e[k])<1e-9));
 } else if(e.action==="axisRangeScale"){
   const entry=chartYBounds[scale?.id],half=30*e.factor;
   good=good&&entry&&Math.abs(entry.min-(10-half))<1e-9&&Math.abs(entry.max-(10+half))<1e-9;
 } else if(e.action==="chartText")good=good&&chartText[e.key]===e.text;
 else if(e.action==="axisTitleFont")good=good&&scale?.options.title.font.size===e.size;
 else if(e.action==="axisTickFont")good=good&&scale?.options.ticks.font.size===e.size;
 else if(e.action==="axis"){
   const dataset=chart.data.datasets.find(d=>d.seriesId===target);
   good=good&&chartAxes[target]===e.axis&&chart.scales[dataset?.yAxisID]?.position===e.axis&&JSON.stringify([...selected].sort())===JSON.stringify(before.selected.sort());
 } else if(e.action==="scatterAxisEdit")good=good&&scatterView?.x?.id===target;
 return {n:c.n,text:c.text,family:c.family,outcome:good?(e.action==="axisClarification"?"clarification":"correct"):"miss",
   ...(good?{}:{reason:reason||"Chart state differs from requested edit",expected:e,actual:{...snapshot(),message:reply.message,scales:Object.fromEntries(Object.entries(chart.scales).map(([id,s])=>[id,{min:s.min,max:s.max,font:s.options.ticks?.font?.size,title:s.options.title?.text,titleSize:s.options.title?.font?.size}]))}})};
}"""

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--cases",type=Path,required=True);p.add_argument("--output",type=Path,required=True)
    p.add_argument("--shards",type=int,default=1);p.add_argument("--shard",type=int,default=0)
    p.add_argument("--candidate-code",action="store_true");p.add_argument("--limit",type=int)
    p.add_argument("--release");p.add_argument("--channel",default="msedge")
    p.add_argument("--reset-checks",action="store_true")
    args=p.parse_args()
    cases=[json.loads(l) for l in args.cases.read_text(encoding="utf8").splitlines()]
    cases=[c for c in cases if c['n']%args.shards==args.shard][:args.limit]
    done={json.loads(l)['n'] for l in args.output.read_text(encoding="utf8").splitlines()} if args.output.exists() else set()
    with sync_playwright() as pw,args.output.open('a',encoding='utf8') as output:
        browser=pw.chromium.launch(channel=args.channel)
        context=browser.new_context(viewport={"width":1280,"height":850})
        context.add_init_script("localStorage.setItem('skipgc','t')")
        context.route("**/*goatcounter*",lambda route:route.abort())
        context.route("https://*.workers.dev/**",lambda route:route.abort())
        if args.candidate_code:
            def overlay(route):
                file=ROOT/unquote(urlsplit(route.request.url).path).removeprefix('/data-dashboard/')
                if file.suffix in ('.js','.mjs','.css') and file.is_file():
                    route.fulfill(path=file,content_type=mimetypes.guess_type(file.name)[0] or 'text/javascript')
                else:route.continue_()
            context.route(SITE+'**',overlay)
        page=context.new_page()
        page.goto(SITE+'chart-genie.html'+('?release='+args.release if args.release else '?axis-candidate=1'),wait_until='domcontentloaded')
        page.wait_for_function("typeof chart!=='undefined' && chart?.data.datasets.length && appliedCatalogs.length>=10",timeout=90000)
        page.evaluate("async()=>{await DashboardData.ensure(data,['core','unrate','cpi','real_gdp','effective_fed_funds','commodity_wti']);}")
        page.evaluate('()=>{window.__axisCase='+RUN+';}')
        counts={}
        if args.reset_checks:
            results=page.evaluate(r"""async()=>{
              const result=[];
              const side=id=>{const d=chart.data.datasets.find(d=>d.seriesId===id);return chart.scales[d?.yAxisID]?.position;};
              for(const [a,b] of [["core","unrate"],["unrate","cpi"],["cpi","real_gdp"],["core","ismi"],["core","consumer_sentiment"]]){
                await runChartCommand("show ["+b+"]");const expected=side(b);
                await runChartCommand("show ["+a+"]");await runChartCommand("put ["+a+"] on the right axis");
                await runChartCommand("set the right axis from 0 to 20");
                const reply=await runChartCommand("show ["+b+"]");
                result.push({text:"New "+b+" after moving "+a+" right",outcome:!reply.error&&!chartAxes[b]&&side(b)===expected&&!Object.keys(chartYBounds).length?"correct":"miss",expected,actual:{axes:{...chartAxes},bounds:{...chartYBounds},side:side(b)}});
              }
              await runChartCommand("show core PCE");await runChartCommand("put core PCE on the right axis");
              await runChartCommand("add unemployment rate");
              result.push({text:"Adding a series keeps the current axis assignment",outcome:chartAxes.core==="right"&&side("core")==="right"?"correct":"miss"});
              await runChartCommand("put unemployment rate on the right axis");await runChartCommand("show unemployment rate");
              result.push({text:"A new standalone chart resets a previously plotted variable",outcome:!chartAxes.unrate&&side("unrate")==="left"?"correct":"miss"});
              await runChartCommand("put unemployment rate on the right axis");const before=JSON.stringify({selected,axes:chartAxes});
              await runChartCommand("show nonexistenteconomicseriesxyz");
              result.push({text:"An unsuccessful replacement keeps the prior chart and axes",outcome:before===JSON.stringify({selected,axes:chartAxes})?"correct":"miss"});
              return result;
            }""")
            for row in results:output.write(json.dumps(row)+'\n');counts[row['outcome']]=counts.get(row['outcome'],0)+1
            print(counts,flush=True);return bool(counts.get('miss'))
        for case in cases:
            if case['n'] in done:continue
            try:result=page.evaluate("c=>window.__axisCase(c)",case)
            except Exception as error:result={**case,'outcome':'miss','reason':str(error).splitlines()[0]}
            output.write(json.dumps(result,ensure_ascii=False)+'\n');output.flush()
            counts[result['outcome']]=counts.get(result['outcome'],0)+1
            if sum(counts.values())%100==0 or result['outcome']=='miss':print(args.shard,counts,case['text'] if result['outcome']=='miss' else '',flush=True)
        print(args.shard,counts,flush=True)
        browser.close()
    return bool(counts.get('miss'))

if __name__=='__main__':raise SystemExit(main())
