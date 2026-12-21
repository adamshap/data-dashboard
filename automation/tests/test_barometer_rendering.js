"use strict";
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
class Node {
 constructor(){this.open=false;this.attrs={hidden:''};this.style={};this.children=[];this.offsetWidth=160;this.offsetHeight=45;}
 setAttribute(k,v){this.attrs[k]=String(v);}
 removeAttribute(k){delete this.attrs[k];}
 getAttribute(k){return this.attrs[k];}
 append(...nodes){this.children.push(...nodes);}
 replaceChildren(...nodes){this.children=nodes;}
 events={};
 addEventListener(type,listener){this.events[type]=listener;}
 classList={toggle(){}};
 after(...nodes){this.following=nodes;}
 contains(node){return this.children.includes(node);}
 getBoundingClientRect(){return {left:0,top:80,width:600,height:280};}
 focus(){}
 querySelectorAll(){return [];}
 querySelector(key){this.nodes??={};return this.nodes[key]??=new Node();}
}
const kinds=['inflation-3','inflation-12','activity','gdp-forecast','gdp-year-forecast','wage','tightness','employment'];
const roots=kinds.map(k=>{const n=new Node();n.id=k+'-barometer';return n;});
const payload=kind=>kind==='gdp-year-forecast'?{
 ...payload('gdp-forecast'),kind:'one_year_gdp',estimator_method:'ridge-one-year-gdp-consensus-surprise-v1',
 target_rate:'four_quarter_growth',target_quarter:'2027Q4',
 history:payload('gdp-forecast').history.map(row=>({...row,target_period:row.target_period.replace(/Q.$/,'Q4')}))
}:({version:'v1',model:kind.startsWith('inflation-')||kind==='activity'||kind==='gdp-forecast'||kind==='wage'?'ridge':'xgboost',target_end:'2027-01',estimator_method:kind==='activity'?'ridge-gdp-consensus-surprise-v1':kind==='gdp-forecast'?'ridge-next-quarter-gdp-consensus-surprise-v1':kind==='employment'?'xgboost-payroll-consensus-residual-v2':kind==='wage'?'ridge-wage-blend-v1':'xgboost-labor-v1',kind:kind==='gdp-forecast'?'next_quarter_gdp':kind,
 target_rate:kind==='inflation-12'?'forward_twelve_month':kind==='inflation-3'?'forward_three_month_annualized':kind==='employment'?'monthly_change':kind==='tightness'?'level':'quarterly_annualized',forecast_horizon_months:kind==='inflation-12'?12:3,units:kind==='employment'?'thousands':kind==='tightness'?'ratio':'percent',
 as_of:kind.startsWith('inflation-')?'2026-11':'2026-12-01',as_of_month:'2026-12',target_period:kind==='employment'?'2026-11':kind==='tightness'?'2027-03':'2026Q4',target_quarter:kind==='gdp-forecast'?'2027Q1':'2026Q4',
 value:4.1, consensus:4.5, predicted_surprise:-.4,
 benchmark:kind==='employment'?55.6:kind==='tightness'?1:3.8,benchmark_source:{updated:'2026-11-01',vintage:'2026-02'},position:.6,
 history:[{date:'2010-01',value:.8,position:.2,benchmark:3.8,target_period:kind==='employment'?'2009-12':kind==='tightness'?'2010-04':kind==='gdp-forecast'?'2010Q2':'2010Q1'},
 ...(kind==='inflation-3'?[{date:'2010-02',value:1,position:.3},{date:'2026-08',value:2,position:.5},{date:'2026-11',value:3,position:.55}]:[]),
 {date:'2026-12',value:kind==='employment'?158.4:kind==='tightness'?1.12:4.1,position:.6,benchmark:kind==='employment'?55.6:kind==='tightness'?1:3.8,target_period:kind==='inflation-3'?'2027-03':kind==='employment'?'2026-11':kind==='tightness'?'2027-03':kind==='gdp-forecast'?'2027Q1':'2026Q4'}]});
const ready=[],polls=[],versions=[];
const ctx=vm.createContext({document:{visibilityState:"visible",querySelectorAll:()=>roots,createElement:()=>new Node(),createElementNS:(_,tag)=>Object.assign(new Node(),{tag}),addEventListener:(event,fn)=>{if(event==='DOMContentLoaded')ready.push(fn);}},
 window:{matchMedia:()=>({matches:true,addEventListener(){}}),addEventListener(event,fn){if(event.endsWith('-data-updated'))versions.push(fn);if(event==='forecast-revisions')polls.push(fn);}},setInterval(){},
 fetch:async url=>({ok:true,json:async()=>payload(url.startsWith('activity')?'activity':url.startsWith('gdp-forecast')?'gdp-forecast':url.startsWith('gdp-year-forecast')?'gdp-year-forecast':url.startsWith('wage')?'wage':url.startsWith('tightness')?'tightness':url.startsWith('employment')?'employment':url.startsWith('barometer-year')?'inflation-12':'inflation-3')})});
(async()=>{
 vm.runInContext(fs.readFileSync(path.join(__dirname,'../../assets/data-loader.js'),'utf8'),ctx);
 vm.runInContext(fs.readFileSync(path.join(__dirname,'../../assets/barometer.js'),'utf8'),ctx);
 await Promise.all(ready.map(fn=>fn()));
 const gradients=[];
 for(const [i,root] of roots.entries()){
  assert.equal(root.querySelector('.barometer-history').open,false,'History is collapsed by default');
  assert.equal(root.querySelector('.barometer-status').hidden,true,kinds[i]+' loads successfully');
  assert.equal(root.querySelector('.barometer-instrument').attrs.hidden,undefined);
  const svg=root.querySelector('.barometer-history-chart');
  gradients.push(svg.children.find(n=>n.children?.[0]?.attrs.id)?.children[0].attrs.id);
  svg.onkeydown({key:'End',preventDefault(){}});
  const reading=root.querySelector('.barometer-history-tooltip').querySelector('.barometer-tooltip-value').textContent;
  assert.equal(reading,kinds[i]==='employment'?'+158k':kinds[i]==='tightness'?'1.1 V/U':'4.1%','History preserves percent versus ratio units');
  if(kinds[i]==='employment')assert.equal(root.querySelector('.barometer-reference').textContent,'56k estimated breakeven');
  if(kinds[i]==='tightness')assert.equal(root.querySelector('.barometer-reference').textContent,'V/U = 1');
  if(kinds[i]==='wage')assert.equal(root.querySelector('.barometer-reference').textContent,'3.8% nominal wage target');
  if(kinds[i]==='gdp-forecast'){
    assert.equal(root.querySelector('.barometer-period').textContent,'2027 Q1 · annualized');
    assert.equal(root.querySelector('.barometer-reading').attrs.title,'Survey consensus 4.5%');
  }
  if(kinds[i]==='gdp-year-forecast'){
    assert.equal(root.querySelector('.barometer-period').textContent,'2027 Q4 · 4-quarter growth');
    assert.match(root.querySelector('.barometer-history-tooltip').querySelector('.barometer-tooltip-date').textContent,/2027 Q4/);
  }
  if(kinds[i]==='activity')assert.equal(root.querySelector('.barometer-reference').textContent,'3.8% potential growth');
 }
 assert.equal(new Set(gradients).size,roots.length,'Each history owns a distinct SVG gradient');
 const card=roots[0], chart=card.querySelector('.barometer-history-chart');
 assert.equal(chart.children.filter(n=>n.attrs.class==='barometer-history-line').length,2,'Break lines across missing months');
 assert.equal(chart.children.filter(n=>n.attrs.class==='barometer-history-area').length,2,'Break shading at the same gaps');
 assert.equal(chart.children.filter(n=>n.tag==='circle').length,1,'Retain an isolated month between gaps');
 const tooltip=card.querySelector('.barometer-history-tooltip');
 for(const [month,value] of [['Nov 2026','3.0%'],['Oct 2026','No estimate'],['Sep 2026','No estimate'],['Aug 2026','2.0%']]){
  chart.onkeydown({key:'ArrowLeft',preventDefault(){}});
  assert.equal(tooltip.querySelector('.barometer-tooltip-date').textContent,month);
  assert.equal(tooltip.querySelector('.barometer-tooltip-value').textContent,value);
 }
 // Missing months have no target or benchmark, including in labor and GDP histories.
 for(const kind of ['employment','wage','activity','gdp-forecast']){
  const root=roots[kinds.indexOf(kind)], svg=root.querySelector('.barometer-history-chart');
  const tip=root.querySelector('.barometer-history-tooltip');
  svg.onkeydown({key:'ArrowLeft',preventDefault(){}});
  assert.equal(tip.querySelector('.barometer-tooltip-date').textContent,'Nov 2026');
  assert.equal(tip.querySelector('.barometer-tooltip-value').textContent,'No estimate');
  assert.equal(tip.querySelector('.barometer-tooltip-reference').textContent,'');
  svg.onkeydown({key:'End',preventDefault(){}});
  assert.ok(tip.querySelector('.barometer-tooltip-reference').textContent);
 }
 // Pin the prior revision, hide the plot, then ask each dial for its latest change.
 const fetchReading=ctx.fetch;
 const targets={'inflation-3':'2027-03','gdp-forecast':'2027Q1',wage:'2026Q4'};
 const details={};
 for(const [kind,period] of Object.entries(targets)){
  const key=kind==='inflation-3'?'headline/3':kind+'-barometer';
  details[key]={date:'2026-12',period,value:4.1,unit:'pp',drivers:[['Oil prices',-.1]],
   updates:[['2026-12-14T18:00:00Z',4],['2026-12-15T18:00:00Z',4.2],['2026-12-18T18:00:00Z',4.1]]};
 }
 ctx.fetch=async()=>({ok:true,json:async()=>details});
 for(const kind of Object.keys(targets)){
  const root=roots[kinds.indexOf(kind)];
  const history=root.querySelector('.barometer-history'),dial=root.querySelector('.barometer-dial');
  const [views,updates]=history.querySelector('summary').following;
  history.open=true;
  history.events.toggle();
  await new Promise(resolve=>setImmediate(resolve));
  updates.children[0].onkeydown({key:'ArrowLeft',preventDefault(){}});
  assert.match(updates.children[0].attrs['aria-valuetext'],/Dec 15/);
  views.children[1].onclick();
  dial.events.click();
  const movement=history.children.find(n=>n.className==='dial-movement');
  assert.ok(movement.open);
  assert.equal(movement.children[1].children[0].children[2].children[0].textContent,'Dec 18',kind);
  views.children[0].onclick();
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(updates.children[0].attrs['aria-valuetext'],/Dec 18/);
  history.open=false;
  history.events.toggle();
 }
 ctx.fetch=fetchReading;
 assert.equal(versions.length,8);
 await Promise.all(versions.map(notify=>notify({detail:{version:"v1"}})));
 assert.equal(polls.length,6);
 const initialFetch=ctx.fetch, requests=[];
 ctx.fetch=async url=>{
  requests.push(url);
  const result=await (await initialFetch(url)).json();
  if(result.kind==="activity" || result.kind==="wage") result.value=result.history.at(-1).value=3.75;
  result.revision='r2';
  if(result.kind==="activity") result.predicted_surprise=result.value-result.consensus;
  return {ok:true,json:async()=>result};
 };
 const check=detail=>Promise.all(polls.map(fn=>fn({detail})));
 const revisions={"activity-barometer":"r2","wage-barometer":"r2"};
 await check(revisions);
 await check(revisions);
 assert.equal(requests.length,2);
 for (const url of requests) assert.match(url,/v=v1&revision=r2/);
 for (const kind of ['wage','activity']) {
  assert.equal(roots[kinds.indexOf(kind)].querySelector('.barometer-reading').textContent,'3.8%');
 }
 ctx.fetch=async()=>({ok:false});
 await check({"activity-barometer":"r3"});
 for (const root of roots) assert.equal(root.querySelector('.barometer-instrument').attrs.hidden,undefined);
 // A new, unavailable reading must not carry the old window or readiness flag.
 ctx.clearTimeout=()=>{};
 ctx.setTimeout=()=>0;
 const update=()=>versions[0]({detail:{version:'v2'}});
 await update();
 assert.equal(card.querySelector('.barometer-period').textContent,'');
 assert.equal(card.querySelector('.barometer-instrument').attrs['data-reading-ready'],undefined);
 assert.equal(card.querySelector('.barometer-history').hidden,true);
 ctx.fetch=async()=>({ok:true,json:async()=>({...payload('inflation-3'),version:'v2',as_of:'2026-12',target_end:'2027-03'})});
 await update();
 assert.equal(card.querySelector('.barometer-period').textContent,'Jan 2027 – Mar 2027');
 assert.equal(card.querySelector('.barometer-instrument').attrs['data-reading-ready'],'');
 assert.equal(card.querySelector('.barometer-history').hidden,false);
 console.log('Dials render independently and refresh without a heat map change.');
})().catch(error=>{console.error(error);process.exitCode=1;});
