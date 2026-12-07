"use strict";
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
class Node {
 constructor(){this.open=false;this.attrs={hidden:''};this.style={};this.children=[];this.offsetWidth=160;this.offsetHeight=45;}
 setAttribute(k,v){this.attrs[k]=String(v);}
 removeAttribute(k){delete this.attrs[k];}
 getAttribute(k){return this.attrs[k];}
 append(...nodes){this.children.push(...nodes);}
 replaceChildren(...nodes){this.children=nodes;}
 addEventListener(){}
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
}:({version:'v1',model:kind.startsWith('inflation-')||kind==='activity'||kind==='gdp-forecast'?'ridge':'xgboost',target_end:'2027-01',estimator_method:kind==='activity'?'ridge-gdp-consensus-surprise-v1':kind==='gdp-forecast'?'ridge-next-quarter-gdp-consensus-surprise-v1':kind==='employment'?'xgboost-payroll-consensus-residual-v2':'xgboost-labor-v1',kind:kind==='gdp-forecast'?'next_quarter_gdp':kind,
 target_rate:kind==='inflation-12'?'forward_twelve_month':kind==='inflation-3'?'forward_three_month_annualized':kind==='employment'?'monthly_change':kind==='tightness'?'level':'quarterly_annualized',forecast_horizon_months:kind==='inflation-12'?12:3,units:kind==='employment'?'thousands':kind==='tightness'?'ratio':'percent',
 as_of:kind.startsWith('inflation-')?'2026-11':'2026-12-01',as_of_month:'2026-12',target_period:kind==='employment'?'2026-11':kind==='tightness'?'2027-03':'2026Q4',target_quarter:kind==='gdp-forecast'?'2027Q1':'2026Q4',
 value:4.1, consensus:4.5, predicted_surprise:-.4,
 benchmark:kind==='employment'?55.6:kind==='tightness'?1:3.8,benchmark_source:{updated:'2026-11-01',vintage:'2026-02'},position:.6,
 history:[{date:'2010-01',value:.8,position:.2,benchmark:3.8,target_period:kind==='employment'?'2009-12':kind==='tightness'?'2010-04':kind==='gdp-forecast'?'2010Q2':'2010Q1'},
 {date:'2026-12',value:kind==='employment'?158.4:kind==='tightness'?1.12:4.1,position:.6,benchmark:kind==='employment'?55.6:kind==='tightness'?1:3.8,target_period:kind==='employment'?'2026-11':kind==='tightness'?'2027-03':kind==='gdp-forecast'?'2027Q1':'2026Q4'}]});
const ready=[];
const ctx=vm.createContext({document:{querySelectorAll:()=>roots,createElementNS:()=>new Node(),addEventListener:(event,fn)=>{if(event==='DOMContentLoaded')ready.push(fn);}},
 window:{matchMedia:()=>({matches:true,addEventListener(){}}),addEventListener(){}},setInterval(){},
 fetch:async url=>({ok:true,json:async()=>payload(url.startsWith('activity')?'activity':url.startsWith('gdp-forecast')?'gdp-forecast':url.startsWith('gdp-year-forecast')?'gdp-year-forecast':url.startsWith('wage')?'wage':url.startsWith('tightness')?'tightness':url.startsWith('employment')?'employment':url.startsWith('barometer-year')?'inflation-12':'inflation-3')})});
(async()=>{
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
  assert.equal(reading,kinds[i]==='employment'?'+158k':kinds[i]==='tightness'?'1.12 V/U':'4.10%','History preserves percent versus ratio units');
  if(kinds[i]==='employment')assert.equal(root.querySelector('.barometer-reference').textContent,'56k estimated breakeven');
  if(kinds[i]==='tightness')assert.equal(root.querySelector('.barometer-reference').textContent,'V/U = 1');
  if(kinds[i]==='wage')assert.equal(root.querySelector('.barometer-reference').textContent,'3.8% nominal wage target');
  if(kinds[i]==='gdp-forecast'){
    assert.equal(root.querySelector('.barometer-period').textContent,'2027 Q1 · annualized');
    assert.equal(root.querySelector('.barometer-reading').attrs.title,'Survey consensus 4.50%');
  }
  if(kinds[i]==='gdp-year-forecast'){
    assert.equal(root.querySelector('.barometer-period').textContent,'2027 Q4 · 4-quarter growth');
    assert.match(root.querySelector('.barometer-history-tooltip').querySelector('.barometer-tooltip-date').textContent,/2027 Q4/);
  }
  if(kinds[i]==='activity')assert.equal(root.querySelector('.barometer-reference').textContent,'3.8% potential growth');
 }
 assert.equal(new Set(gradients).size,roots.length,'Each history owns a distinct SVG gradient');
 console.log('Inflation, activity, wage, tightness and employment dials render independently with correct units and history tooltips.');
})().catch(error=>{console.error(error);process.exitCode=1;});
