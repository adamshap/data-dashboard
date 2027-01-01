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
 after(...nodes){this.children=this.children.filter(n=>!nodes.includes(n));this.following=nodes;}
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
  const spoken=root.querySelector('.barometer-dial').attrs['aria-label'];
  if(['activity','gdp-forecast','gdp-year-forecast','inflation-3','inflation-12'].includes(kinds[i]))
    assert.ok(spoken.includes(root.querySelector('.barometer-period').textContent),spoken);
  if(kinds[i]==='inflation-3')assert.match(spoken,/annualized/);
  if(kinds[i]==='inflation-12')assert.doesNotMatch(spoken,/annualized/);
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
 // Scrub across months without losing the reading. Vertical scrolling cancels inspection.
 chart.onpointerdown({pointerType:'touch',clientX:12});
 assert.equal(tooltip.querySelector('.barometer-tooltip-date').textContent,'Jan 2010');
 chart.onpointermove({pointerType:'touch',isPrimary:true,buttons:1,clientX:588});
 assert.equal(tooltip.querySelector('.barometer-tooltip-date').textContent,'Dec 2026 · Current');
 assert.equal(chart.style.touchAction,'pan-y pinch-zoom');
 chart.onpointercancel();
 assert.equal(tooltip.hidden,true);
 // A narrow card has its own controls above and its own explanation below.
 {
  const host=card.querySelector('.barometer-history');
  const summary=card.querySelector('.dial-movement > summary');
  let y=15;
  ctx.window.innerHeight=320;
  host.getBoundingClientRect=()=>({left:10,top:0,width:210});
  chart.getBoundingClientRect=()=>({left:20,top:y,bottom:y+35,width:190});
  host.querySelector('.dial-views').getBoundingClientRect=()=>({bottom:y-54});
  summary.getBoundingClientRect=()=>({bottom:y+63});
  Object.defineProperty(tooltip,'offsetHeight',{get:()=>tooltip.style.lineHeight?48:63});
  chart.onkeydown({key:'End',preventDefault(){}});
  assert.equal(tooltip.style.top,'82px');
  assert.ok(parseFloat(tooltip.style.width)<=210,'Do not cover the adjacent open card');
  assert.ok(parseFloat(summary.style.marginBottom)>=tooltip.offsetHeight);
  y=284;
  chart.onkeydown({key:'End',preventDefault(){}});
  assert.ok(parseFloat(tooltip.style.top)>=y-54,'Keep the view buttons visible at the bottom edge');
  assert.ok(parseFloat(tooltip.style.top)+tooltip.offsetHeight<=y);
  assert.equal(summary.style.marginBottom,'');
  chart.onkeydown({key:'Escape',preventDefault(){}});
  assert.equal(host.querySelector('.note').style.visibility,'');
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
  const movement=history.children.find(n=>n.className==='dial-movement');
  views.children[1].onclick();
  assert.equal(movement.children[1].children[0].children[2]?.children[0].textContent,'Dec 18',
    kind+' must clear the hidden selection before opening What moved');
  dial.events.click();
  assert.ok(movement.open);
  assert.equal(movement.children[1].children[0].children[2].children[0].textContent,'Dec 18',kind);
  views.children[0].onclick();
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(updates.children[0].attrs['aria-valuetext'],/Dec 18/);
  updates.children[0].onkeydown({key:'Home',preventDefault(){}});
  assert.equal(movement.children[1].children[0].children[0].textContent,'Starting estimate');
  views.children[1].onclick();
  assert.ok(movement.open);
  assert.equal(movement.children[1].children[2].children[0].textContent,'Oil prices',
    'An already open explanation must return to the current drivers');
  views.children[0].onclick();
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(updates.children[0].attrs['aria-valuetext'],/Dec 18/);
  updates.children[0].onkeydown({key:'Home',preventDefault(){}});
  // Escape must release the pin so the next hover can inspect another update.
  const slider=updates.children[0];
  slider.onkeydown({key:'Escape',preventDefault(){}});
  assert.match(slider.attrs['aria-valuetext'],/Dec 18/);
  ctx.DOMPoint=class {constructor(x=54,y=96){this.x=x;this.y=y;} matrixTransform(){return this;}};
  slider.getScreenCTM=()=>({inverse(){}});
  slider.onpointermove({pointerType:'mouse'});
  assert.match(slider.attrs['aria-valuetext'],/Dec 14/);
  slider.onpointerleave();
  assert.match(slider.attrs['aria-valuetext'],/Dec 18/);
  // A horizontal drag has no click on phones. Preview while moving, commit on release.
  const touch={pointerType:'touch',isPrimary:true,pointerId:2,clientX:280,clientY:40};
  const left={...touch,clientX:54};
  slider.onpointerdown(touch);
  slider.onpointermove(left);
  assert.match(slider.attrs['aria-valuetext'],/Dec 14/);
  slider.onpointercancel(touch);
  assert.match(slider.attrs['aria-valuetext'],/Dec 18/);
  movement.open=false;
  slider.onpointerdown(touch);
  slider.onpointermove({...touch,clientX:275,clientY:80});
  slider.onpointercancel(touch);
  assert.equal(movement.open,false);
  slider.onpointerdown(touch);
  slider.onpointermove(left);
  assert.equal(movement.open,false);
  slider.onpointerup(left);
  slider.onpointerleave();
  assert.equal(movement.open,true);
  assert.match(slider.attrs['aria-valuetext'],/Dec 14/);
  assert.equal(movement.children[1].children[0].children[0].textContent,'Starting estimate');
  slider.onpointerdown(left);
  slider.onpointermove(touch);
  assert.match(slider.attrs['aria-valuetext'],/Dec 18/);
  slider.onpointercancel(touch);
  assert.match(slider.attrs['aria-valuetext'],/Dec 14/,'Cancel keeps the previous pin');
  slider.onkeydown({key:'Home',preventDefault(){}});
  history.open=false;
  if (kind==='wage') history.events.toggle();
  dial.events.keydown({key:' ',preventDefault(){}});
  if (kind!=='wage') history.events.toggle();
  assert.ok(movement.open && !history.contains(movement),'Delayed history close must not hide the reopened dial');
  assert.equal(movement.children[1].children[0].children[2].children[0].textContent,'Dec 18',
    'Reopening a dial must show the latest change even before toggle fires');
  dial.events.click();
  movement.events.toggle();
 }
 // Each displayed contribution is independently rounded. A near cancellation
 // and individually small terms must still explain the displayed change.
 {
  const history=card.querySelector('.barometer-history');
  const row=details['headline/3'];
  const move=async (delta,drivers)=>{
   const before=['2026-12-14T18:00:00Z',Number((4.1-delta).toFixed(6))];
   const after=['2026-12-18T18:00:00Z',4.1];
   row.updates=[before,after];
   row.movements=[{before,after,drivers}];
   history.open=true;
   history.events.toggle();
   await new Promise(resolve=>setImmediate(resolve));
   const body=history.children.find(n=>n.className==='dial-movement').children[1];
   const lines=body.children.slice(1).map(n=>n.children.length?n.children.map(c=>c.textContent):n.textContent);
   history.open=false;
   history.events.toggle();
   return lines;
  };
  assert.deepEqual(await move(-.000794,[['Acyclical',-.001277574],['Oil',.00055882],['Cyclical',-.000074875]]),
   [['Change','−0.0008 pp'],['Acyclical','−0.0013 pp'],['Oil','+0.0006 pp'],['Cyclical','−0.0001 pp']]);
  assert.deepEqual(await move(.001539,[['Ten years',.000822752],['Five years',.000384376],['Forward',.000331024]]),
   [['Change','+0.0015 pp'],['Ten years','+0.0008 pp'],['Five years','+0.0004 pp'],['Forward','+0.0003 pp']]);
  assert.deepEqual(await move(.0012,[['A',.0016],['B',-.0012],['Other releases',.0008,'2026-12-15']]),
   [['Change','+0.0012 pp'],['A','+0.0016 pp'],['B','−0.0012 pp'],['Other releases · Dec 15','+0.0008 pp']]);
  // Decimal ties must not depend on binary subtraction or the direction of a move.
  for(const sign of [1,-1]){
   const value=(sign>0?'+':'−')+'0.15 pp';
   assert.deepEqual(await move(sign*.145,[['Survey',sign*.145]]),[['Change',value],['Survey',value]]);
  }
  // Three individually suppressed changes together account for the entire movement.
  assert.deepEqual(await move(.000001,[['A',.0000003],['B',.0000004],['C',.0000003]]),
   [['Change','+0.000001 pp'],'A, B, C combined +0.000001 pp.']);
  // Six-place publication rounding can leave a real difference. Never add it to a driver.
  const tiny=await move(.000013,[['Continued claims',.0000070623],['Initial claims',.000005353]]);
  assert.deepEqual(tiny.slice(0,3),[['Change','+0.000013 pp'],['Continued claims','+0.000007 pp'],['Initial claims','+0.000005 pp']]);
  assert.match(tiny[3],/rounding.*\+0\.000001 pp/i);
  const inconsistent=await move(.03,[['Survey',.01]]);
  assert.match(inconsistent.at(-1),/unexplained|unattributed|not explained/i);
 }
 // A quick reversal can cover a nonadjacent update at the same level.
 {
  const history=card.querySelector('.barometer-history');
  const updates=history.querySelector('summary').following[1];
  const row=details['headline/3'];
  row.levelDigits=1;
  row.updates=[['2026-12-06T20:00:00Z',4.099998],['2026-12-21T21:00:00Z',4.1],
   ['2026-12-21T21:02:00Z',4.099996],['2026-12-21T21:04:00Z',4.1]];
  row.movements=row.updates.slice(1).map((after,i)=>({before:row.updates[i],after,
   drivers:[['Release '+i,after[1]-row.updates[i][1]]]}));
  history.open=true;
  history.events.toggle();
  await new Promise(resolve=>setImmediate(resolve));
  const plot=updates.children[0];
  const dots=plot.children.filter(n=>n.attrs['data-update-index']!==undefined);
  assert.equal(dots.length,4);
  assert.ok(dots[3].attrs.cx-dots[1].attrs.cx>=10,'Keep both hits selectable after a reversal');
  const tick=plot.children.find(n=>n.textContent==='−0.000002 pp');
  assert.ok(plot.children.some(n=>n.textContent==='0.000000 pp'),'A midpoint at the initial estimate must read zero without a minus sign');
  assert.ok(Number(tick.attrs.x)>=70,'Leave room for the minus sign on six-place changes');
  plot.getScreenCTM=()=>({inverse(){}});
  for(const i of [3,1,2]){
   const {cx,cy}=dots[i].attrs;
   ctx.DOMPoint=class {matrixTransform(){return {x:Math.round(cx),y:Math.round(cy)};}};
   plot.onclick({});
   assert.equal(plot.attrs['aria-valuenow'],String(i));
   const body=history.children.find(n=>n.className==='dial-movement').children[1];
   assert.equal(body.children[2].children[0].textContent,'Release '+(i-1));
  }
  history.open=false;
  history.events.toggle();
 }
 ctx.fetch=fetchReading;
 assert.equal(versions.length,8);
 await Promise.all(versions.map(notify=>notify({detail:{version:"v1"}})));
 assert.equal(polls.length,6);
 // The heat map version can stay fixed across forecast revisions. Retry both
 // stale and missing revision tags before painting, including on first load.
 for (const [prefix,kind] of [['labor-','employment'],['spending-','gdp-year-forecast']]) {
  const dial=Object.assign(new Node(),{id:kind+'-barometer'});
  const manifest={version:'v1',forecast_revisions:{[dial.id]:'first'}};
  const events={}, urls=[], reading=dial.querySelector('.barometer-reading');
  let version='v1', revision='first', previous, attempt=0;
  const rollout=vm.createContext({
   document:{...ctx.document,querySelectorAll:()=>[dial],
    getElementById:id=>id==='packaged-dashboard-manifests'?{textContent:JSON.stringify({[prefix]:manifest})}:null,
    addEventListener(name,fn){events[name]=fn;}},
   window:{matchMedia:ctx.window.matchMedia,addEventListener(name,fn){events[name]=fn;}},
   fetch:async url=>{
    urls.push(url);
    const result=payload(kind);
    result.version=version;
    result.revision=[undefined,'stale',revision][attempt++];
    if(version==='v2' && kind==='employment') result.value=result.history.at(-1).value=64;
    if(result.revision!==revision) result.history.at(-1).value=41;
    assert.equal(reading.textContent,previous);
    return {ok:true,json:async()=>result};
   }});
  for (const file of ['data-loader.js','barometer.js'])
   vm.runInContext(fs.readFileSync(path.join(__dirname,'../../assets',file),'utf8'),rollout);
  for (revision of ['first','second']) {
   attempt=0;
   urls.length=0;
   if(revision==='first') await events.DOMContentLoaded();
   else await events['forecast-revisions']({detail:{[dial.id]:revision}});
   assert.equal(attempt,3,kind+' '+revision);
   assert.ok(urls.every(url=>url.includes('?v=v1&revision='+revision)));
   assert.ok(urls.slice(1).every(url=>url.includes('&retry=')));
   previous=kind==='employment'?'+158k':'4.1%';
   assert.equal(reading.textContent,previous);
  }
  // An older page picks up a new snapshot. Drive the real overview event so
  // dropping the dial revision at either end cannot silently paint +41k.
  version='v2';
  revision='third';
  attempt=0;
  urls.length=0;
  const next={version,forecast_revisions:{'other-barometer':'other',[dial.id]:revision}};
  const app=fs.readFileSync(path.join(__dirname,'../../app.js'),'utf8');
  let updated;
  const overview=vm.createContext({
   dataPrefix:prefix,laborView:prefix==='labor-',spendingView:prefix==='spending-',version:'v1',loadRequest:0,
   readDashboardManifest:async()=>next,loadDashboardSnapshot:async()=>({manifest:next,snapshot:{series:[{}]}}),
   document:{querySelectorAll:()=>[],dispatchEvent:e=>events[e.type](e)},$:()=>new Node(),month:v=>v,closeDateRange(){},restoreHeatmapView(){},renderHeatmap(){},
   CustomEvent:function(type,{detail}={}){this.type=type;this.detail=detail;},
   window:{dispatchEvent(event){updated=events[event.type](event);}}
  });
  vm.runInContext(app.slice(app.indexOf('let overviewAsset,'),app.indexOf('const refreshDashboard=')),overview);
  await overview.loadOverview();
  await updated;
  assert.equal(reading.textContent,kind==='employment'?'+64k':'4.1%');
  assert.equal(urls.length,3);
  assert.ok(urls.every(url=>url.includes('?v=v2&revision=third')));
  // Forecast history can change while the heat map stays on v2.
  const revisions=[];
  events['forecast-revisions']=event=>revisions.push(event.detail[dial.id]);
  let finishOlder;
  overview.readDashboardManifest=()=>new Promise(resolve=>{finishOlder=resolve;});
  const older=overview.loadOverview();
  overview.readDashboardManifest=async()=>({version,forecast_revisions:{[dial.id]:'fourth'}});
  await overview.loadOverview();
  finishOlder(next);
  await older;
  assert.deepEqual(revisions,['fourth'],kind+' ignores a superseded forecast poll');
 }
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
 // A release with no numerical change still adds a dated point and explanation.
 const wage=roots[kinds.indexOf('wage')], history=wage.querySelector('.barometer-history');
 const plot=history.querySelector('summary').following[1];
 const wageRow={...details['wage-barometer'],value:3.75,updates:[['2026-12-19T18:00:00Z',3.75]]};
 ctx.fetch=async url=>({ok:true,json:async()=>url.startsWith('assets/') ?
  {'wage-barometer':wageRow} : {...payload('wage'),revision:'r3',history:[{...payload('wage').history.at(-1),value:3.75}]}});
 history.open=true;
 history.events.toggle();
 await new Promise(resolve=>setImmediate(resolve));
 assert.match(plot.textContent,/Tracking since Dec 19/);
 const next={...wageRow,updates:[...wageRow.updates,['2026-12-20T18:00:00Z',3.75]]};
 const revisionFetch=ctx.fetch;
 ctx.fetch=async url=>url.startsWith('assets/') ? {ok:true,json:async()=>({'wage-barometer':next})} : revisionFetch(url);
 await check({'wage-barometer':'r3'});
 await new Promise(resolve=>setImmediate(resolve));
 assert.match(plot.children[0].attrs['aria-valuetext'],/Dec 20/);
 history.open=false;
 history.events.toggle();
 ctx.clearTimeout=()=>{};
 ctx.setTimeout=()=>0;
 ctx.fetch=async()=>({ok:false});
 await check({"activity-barometer":"r3"});
 for (const root of roots) assert.equal(root.querySelector('.barometer-instrument').attrs.hidden,undefined);
 // A new, unavailable reading must not carry the old window or readiness flag.
 for (const kind of ['activity','wage']) {
  const root=roots[kinds.indexOf(kind)];
  const snapshot=()=>[root.querySelector('.barometer-reading').textContent,
   root.querySelector('.barometer-needle').attrs.x2,root.querySelector('.barometer-dial').attrs['aria-label']];
  const before=snapshot(), broken=payload(kind);
  broken.position=.9;
  broken.benchmark=null;
  broken.revision='incomplete';
  ctx.fetch=async()=>({ok:true,json:async()=>broken});
  await check({[root.id]:'incomplete'});
  assert.deepEqual(snapshot(),before,'Incomplete revision must leave the entire verified dial intact');
 }
 // GDP readings are displayed as percentages, even when another dial uses ratios.
 for (const kind of ['activity','gdp-forecast','gdp-year-forecast']) {
  const root=roots[kinds.indexOf(kind)], reading=root.querySelector('.barometer-reading');
  const before=reading.textContent, broken={...payload(kind),units:'ratio',revision:'wrong-units'};
  broken.history.at(-1).value=broken.value=1.2;
  broken.consensus=1.6;
  ctx.fetch=async()=>({ok:true,json:async()=>broken});
  await check({[root.id]:broken.revision});
  assert.equal(reading.textContent,before,kind+' must reject ratio readings');
 }
 // Reject invalid calendar months before replacing a verified needle or chart.
 for (const kind of ['activity','gdp-forecast','gdp-year-forecast','employment','wage','tightness']) {
  const root=roots[kinds.indexOf(kind)], svg=root.querySelector('.barometer-history-chart');
  const needle=root.querySelector('.barometer-needle').attrs.x2, marks=svg.children;
  for (const badMonth of ['2026-00','2026-13']) {
   const broken={...payload(kind),position:.92,revision:badMonth};
   broken.history.at(-1).date=badMonth;
   ctx.fetch=async()=>({ok:true,json:async()=>broken});
   await check({[root.id]:badMonth});
   assert.equal(root.querySelector('.barometer-needle').attrs.x2,needle,kind+' rejected '+badMonth);
   assert.equal(svg.children,marks,'Keep the verified history');
   svg.onkeydown({key:'End',preventDefault(){}});
  }
 }
 ctx.fetch=async()=>({ok:false});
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
 // A missing monthly estimate may leave past months available for inspection.
 const monthly=new Node(), changes=[];
 monthly.id='pce-nowcast-barometer';
 const headline={period:'2026-12',monthly:.2,position:.55,history:[{date:'2026-11',monthly:.1}]};
 const ui=vm.createContext({document:{...ctx.document,querySelectorAll:()=>[monthly],
  getElementById:id=>id==='inflation-nowcast-measures'?{textContent:JSON.stringify({headline})}:null},
  window:{...ctx.window,addEventListener:(event,fn)=>changes.push(fn)}});
 vm.runInContext(fs.readFileSync(path.join(__dirname,'../../assets/barometer.js'),'utf8'),ui);
 const refresh=monthlyValue=>changes[0]({detail:{nowcasts:{headline:{...headline,monthly:monthlyValue}}}});
 const past=monthly.querySelector('.barometer-history');
 const views=past.querySelector('summary').following[0];
 refresh(null);
 assert.equal(past.hidden,false);
 assert.equal(views.children[0].disabled,true);
 assert.equal(views.children[1].attrs['aria-pressed'],'true');
 assert.equal(past.children[0].hidden,true);
 assert.equal(monthly.querySelector('.barometer-reading').textContent,'');
 refresh(.3);
 assert.equal(views.children[0].disabled,false);
 assert.equal(views.children[0].attrs['aria-pressed'],'true');
 assert.equal(past.children[0].hidden,false);
 assert.equal(monthly.querySelector('.barometer-reading').textContent,'0.30%');
 // Reject a malformed revision before it can replace the verified monthly chart.
 const monthlyChart=monthly.querySelector('.barometer-history-chart');
 const verifiedMarks=monthlyChart.children;
 for (const badMonth of ['2026-00','2026-13']) {
  for (const invalid of [{period:badMonth},{history:[{date:badMonth,monthly:.8}]}]) {
   changes[0]({detail:{nowcasts:{headline:{...headline,monthly:.7,...invalid}}}});
   assert.equal(monthly.querySelector('.barometer-reading').textContent,'0.30%');
   assert.equal(monthly.querySelector('.barometer-period').textContent,'December 2026');
   assert.equal(monthlyChart.children,verifiedMarks);
   monthlyChart.onkeydown({key:'End',preventDefault(){}});
   assert.equal(monthly.querySelector('.barometer-history-tooltip').querySelector('.barometer-tooltip-date').textContent,'Nov 2026');
  }
 }
 // Explicit nulls behave like omitted months, while a legacy zero is a reading.
 changes[0]({detail:{nowcasts:{headline:{...headline,history:[
  {date:'2026-08',monthly:null},{date:'2026-09',value:0},
  {date:'2026-10',monthly:null,value:null},...headline.history,{date:'2026-12',monthly:null}
 ]}}}});
 const monthlyTip=monthly.querySelector('.barometer-history-tooltip');
 for (const [key,date,value] of [['Home','Sep 2026','0.00%'],['ArrowRight','Oct 2026','No estimate'],['End','Nov 2026','0.10%']]) {
  monthlyChart.onkeydown({key,preventDefault(){}});
  assert.equal(monthlyTip.querySelector('.barometer-tooltip-date').textContent,date);
  assert.equal(monthlyTip.querySelector('.barometer-tooltip-value').textContent,value);
 }
 refresh(.4);
 assert.equal(monthly.querySelector('.barometer-reading').textContent,'0.40%');
 // An empty monthly series must not take away a valid current forecast's updates.
 views.children[1].onclick();
 monthlyChart.onkeydown({key:'End',preventDefault(){}});
 const emptyHistory=monthly=>changes[0]({detail:{nowcasts:{headline:{...headline,monthly,history:[]}}}});
 emptyHistory(.4);
 assert.equal(past.hidden,false);
 assert.equal(views.children[0].attrs['aria-pressed'],'true');
 assert.equal(views.children[1].disabled,true);
 assert.equal(monthly.querySelector('.barometer-history-tooltip').hidden,true);
 emptyHistory(null);
 assert.equal(past.hidden,true);
 refresh(.4);
 assert.equal(past.hidden,false);
 assert.equal(views.children[1].disabled,false);
 // A new inflation release can add a flat point on all three open charts.
 const inflation=[monthly,...roots.slice(0,2)].map(({id})=>Object.assign(new Node(),{id}));
 const listeners=[], init=[], historyChecks=[];
 let release='first', downloads=0;
 const rows={};
 for (const [key,period,value] of [['now','2026-12',.155],['3','2027-03',4.1],['12','2027-12',4.1]]) {
  rows['headline/'+key]={date:'2026-12',period,value,unit:'pp',drivers:[],
   updates:[['2026-12-18T18:00:00Z',value]]};
 }
 const nowcasts={headline:{...headline,monthly:.1549999}};
 rows['headline/now'].value=nowcasts.headline.monthly;
 const page=vm.createContext({document:{...ctx.document,querySelectorAll:()=>inflation,
  getElementById:id=>id==='inflation-nowcast-measures'?{textContent:JSON.stringify(nowcasts)}:null,
  addEventListener:(name,fn)=>{
   if(name==='DOMContentLoaded')init.push(fn);
   if(name==='dashboard-history-check')historyChecks.push(fn);
  }},
  window:{...ctx.window,addEventListener:(name,fn)=>{if(name==='inflation-data-updated')listeners.push(fn);},
   DashboardData:{validNowcast:ctx.window.DashboardData.validNowcast,async download(url){
    if (url==='assets/dial-details.json') {downloads++;return structuredClone(rows);}
    const horizon=url.startsWith('barometer-year')?'12':'3';
    const data=payload('inflation-'+horizon);
    data.history.at(-1).target_period=rows['headline/'+horizon].period;
    // A later release can carry the forecast end only on the dial itself.
    if (release==='second' && horizon==='3') {
     data.as_of=data.history.at(-1).date;
     data.target_end=data.history.at(-1).target_period;
     delete data.history.at(-1).target_period;
    }
    return {...data,version:release};
   }}}});
 vm.runInContext(fs.readFileSync(path.join(__dirname,'../../assets/barometer.js'),'utf8'),page);
 await Promise.all(init.map(fn=>fn()));
 const panels=inflation.map(root=>root.querySelector('.barometer-history'));
 const updatesFor=panel=>panel.querySelector('summary').following[1];
 for (const panel of panels) {panel.open=true;panel.events.toggle();}
 await new Promise(resolve=>setImmediate(resolve));
 for (const panel of panels) assert.match(updatesFor(panel).textContent,/Tracking since Dec 18/);
 assert.equal(downloads,1);
 // A stale details response matches every value, but lacks a flat update.
 for (const row of Object.values(rows)) row.updates.push(['2026-12-18T20:00:00Z',row.updates[0][1]]);
 page.Date=class extends Date {static now(){return Date.now()+300000;}};
 await Promise.all(historyChecks.map(fn=>fn()));
 assert.equal(downloads,2,'Revalidate open histories with one shared download');
 for (const panel of panels) assert.match(updatesFor(panel).children[0].attrs['aria-valuetext'],/Dec 18/);
 for (const row of Object.values(rows)) row.updates.pop();
 release='second';
 for (const row of Object.values(rows)) row.updates.push(['2026-12-19T18:00:00Z',row.updates[0][1]]);
 async function publishInflation() {
  const event={detail:{barometerVersion:release,nowcasts:structuredClone(nowcasts)}};
  await Promise.all(listeners.map(fn=>fn(event)));
  await new Promise(resolve=>setImmediate(resolve));
 }
 await publishInflation();
 for (const panel of panels) {
  assert.match(updatesFor(panel).children[0]?.attrs['aria-valuetext'] || '',/Dec 19/);
  const body=panel.children.find(n=>n.className==='dial-movement').children[1];
  assert.equal(body.children[1].children[1].textContent,'No change');
 }
 assert.equal(downloads,3,'Fetch shared details once per inflation release');
 // Use the full-precision current reading, but retain the six-place update for attribution.
 const monthlyPlot=updatesFor(panels[0]).children[0];
 assert.equal(inflation[0].querySelector('.barometer-reading').textContent,'0.15%');
 assert.match(monthlyPlot.attrs['aria-valuetext'],/0\.15% m\/m/);
 const explanation=panels[0].children.find(n=>n.className==='dial-movement').children[1];
 const latestLevel=()=>explanation.children[0].children[2].children[1].textContent;
 assert.equal(latestLevel(),'0.15%');
 assert.equal(explanation.children[0].children[1].children[1].textContent,'0.15%','Flat levels must agree');
 // A new nowcast asset need not change the forward forecasts' version.
 const row=rows['headline/now'];
 row.value=nowcasts.headline.monthly=-.1549999;
 const before=row.updates.at(-1), after=['2026-12-20T18:00:00Z',-.155];
 row.updates.push(after);
 row.movements=[{before:row.updates[0],after:before,drivers:[]},
  {before,after,drivers:[['Energy',-.31,'2026-12-20']]}];
 await publishInflation();
 assert.equal(downloads,4);
 assert.equal(inflation[0].querySelector('.barometer-reading').textContent,'-0.15%');
 assert.match(updatesFor(panels[0]).children[0].attrs['aria-valuetext'],/−0\.15% m\/m/);
 assert.equal(latestLevel(),'−0.15%');
 assert.equal(explanation.children[1].children[1].textContent,'−0.31 pp');
 assert.equal(explanation.children[2].children[0].textContent,'Energy · Dec 20');
 // Both previously observed endpoints must keep the precision shown during the flat run.
 const priorLevel=()=>explanation.children[0].children[1].children[1].textContent;
 const step=key=>{
  const plot=updatesFor(panels[0]).children[0];
  plot.onkeydown({key,preventDefault(){}});
  return plot.attrs['aria-valuetext'];
 };
 assert.equal(priorLevel(),'0.15%');
 assert.equal(explanation.children[2].children[1].textContent,'−0.31 pp');
 assert.match(step('ArrowLeft'),/Dec 19 .*0\.15% m\/m/);
 assert.equal(priorLevel(),'0.15%');
 assert.equal(latestLevel(),'0.15%');
 assert.equal(explanation.children[1].children[1].textContent,'No change');
 assert.match(step('Home'),/Dec 18 .*0\.15% m\/m/);
 step('End');
 // An unobserved stamp with the same stored value has only six-place precision.
 const initialPoint=row.updates[0];
 row.updates[0]=['2026-12-18T19:00:00Z',.155];
 await publishInflation();
 assert.match(step('Home'),/Dec 18 .*0\.16% m\/m/,'Do not extend past precision to a backfilled stamp');
 step('End');
 row.updates[0]=initialPoint;
 row.updates[1]=['2026-12-19T19:00:00Z',.155];
 await publishInflation();
 assert.equal(priorLevel(),'0.16%');
 row.updates[1]=[before[0],.165];
 await publishInflation();
 assert.equal(priorLevel(),'0.17%','A correction to the same stamp supersedes the old level');
 row.updates[1]=before;
 row.date=row.period=nowcasts.headline.period='2027-01';
 await publishInflation();
 assert.equal(priorLevel(),'0.16%','An observation cannot cross forecast periods');
 // Two verified readings can straddle a half-hundredth yet share six stored decimals.
 for (const sign of [1,-1]) {
  const prefix=sign<0?'−':'';
  const day=sign<0?23:21;
  row.value=nowcasts.headline.monthly=sign*.1549999;
  row.updates.push(['2026-12-'+day+'T18:00:00Z',sign*.155]);
  await publishInflation();
  assert.equal(latestLevel(),prefix+'0.15%');
  row.value=nowcasts.headline.monthly=sign*.1550001;
  row.updates.push(['2026-12-'+(day+1)+'T18:00:00Z',sign*.155]);
  await publishInflation();
  assert.equal(priorLevel(),prefix+'0.15%','Keep the previous verified endpoint');
  assert.equal(latestLevel(),prefix+'0.16%');
  assert.equal(explanation.children[1].children[1].textContent,(sign<0?'↓':'↑')+' <0.01 pp');
  assert.ok(step('ArrowLeft').endsWith(', '+prefix+'0.15% m/m'));
  assert.equal(latestLevel(),prefix+'0.15%');
  step('End');
  assert.equal(priorLevel(),prefix+'0.15%');
 }
 // The rate still uses hundredths when the whole axis would round to one label.
 row.value=nowcasts.headline.monthly=.176;
 row.updates=[['2026-12-25T18:00:00Z',.177],['2026-12-26T18:00:00Z',.176]];
 await publishInflation();
 const fine=updatesFor(panels[0]).children[0];
 assert.match(fine.attrs['aria-valuetext'],/0\.18% m\/m/);
 assert.match(fine.attrs['aria-label'],/changes since Dec 25/);
 assert.deepEqual(fine.children.filter(n=>n.textContent?.endsWith(' pp')).map(n=>n.textContent),
   ['0.0000 pp','−0.0005 pp','−0.0010 pp']);
 // Preserve monthly hundredths, with arithmetic for two individually sub-threshold drivers.
 row.value=nowcasts.headline.monthly=.171688;
 row.updates=[['2026-12-25T18:00:00Z',.177],['2026-12-26T18:00:00Z',.171688]];
 row.movements=[{before:row.updates[0],after:row.updates[1],drivers:[['A',-.002875],['B',-.002437]]}];
 await publishInflation();
 assert.equal(explanation.children[1].children[1].textContent,'−0.01 pp');
 assert.equal(explanation.children[2].children[1].textContent,'↓ <0.01 pp');
 assert.equal(explanation.children[3].children[1].textContent,'↓ <0.01 pp');
 assert.match(explanation.children[4].textContent,/−0\.003 pp −0\.002 pp = −0\.005 pp/);
 // A model change rebuilds both forward histories. Only later releases were published on those dates.
 const forward=[rows['headline/3'],rows['headline/12']];
 for (const r of forward) r.recalculatedThrough=r.updates.at(-1)[0];
 release='new-model';
 await publishInflation();
 for (const panel of panels.slice(1)) {
  const chart=updatesFor(panel).children[0];
  const body=panel.children.find(n=>n.className==='dial-movement').children[1];
  assert.equal(chart.attrs['aria-valuetext'],'Dec 19, 4.1%');
  assert.deepEqual(body.children[0].children.map(line=>line.children[0].textContent),
   ['Forecast updates','Dec 18','Dec 19']);
 }
 for (const r of forward) r.updates.push(['2026-12-20T18:00:00Z',r.value]);
 release='next-release';
 await publishInflation();
 for (const panel of panels.slice(1)) {
  const chart=updatesFor(panel).children[0];
  const body=panel.children.find(n=>n.className==='dial-movement').children[1];
  assert.equal(chart.attrs['aria-valuetext'],'Dec 20 · Published, 4.1%');
  assert.deepEqual(body.children[0].children.map(line=>line.children[0].textContent),
   ['Forecast updates','Dec 19','Dec 20 · Published']);
 }
 // Back can restore the select silently after pageshow. Both that path and an
 // ordinary change must keep the old geometry inert until all three dials agree.
 for (const back of [false,true]) {
  const cards=inflation.map(({id})=>Object.assign(new Node(),{id}));
  const grid=new Node(), select=Object.assign(new Node(),{value:'headline'});
  const names={headline:'Headline PCE',core:'Core PCE'};
  Object.defineProperty(select,'selectedOptions',{get:()=>[{textContent:names[select.value]}]});
  const estimates={};
  for (const [key,monthly] of [['headline',.18],['core',.19]])
   estimates[key]={...headline,monthly,history:[{date:headline.period,monthly}]};
  const elements={'inflation-measure':select,'inflation-nowcast-measures':{textContent:JSON.stringify(estimates)},
   'packaged-dashboard-manifests':{textContent:JSON.stringify({'':{barometer_version:'v1'}})}};
  const startup=[], resize=[], events={};
  let finishDownload;
  const pending=new Promise(resolve=>{finishDownload=resolve;});
  function forecast(horizon,measure) {
   const data=payload('inflation-'+horizon);
   data.measure=measure;
   data.history.at(-1).value=measure==='headline'?3.2:3.3;
   return data;
  }
  const testPage=vm.createContext({setTimeout,clearTimeout,cancelAnimationFrame(){},
   document:{...ctx.document,getElementById:id=>elements[id],querySelector:()=>grid,
    querySelectorAll:key=>key.includes('needle')?[]:cards,
    addEventListener(name,fn){if(name==='DOMContentLoaded')startup.push(fn);}},
   window:{addEventListener(name,fn){events[name]=fn;},
    matchMedia(query){return {matches:true,addEventListener(name,fn){
     if(query.includes('1024px'))resize.push(()=>{this.matches=!this.matches;fn();});
    }};},
    DashboardData:{validNowcast:ctx.window.DashboardData.validNowcast,async download(url){
     if(url.startsWith('barometer-measures'))return pending;
     return forecast(url.startsWith('barometer-year')?12:3,'headline');
    }}}});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../../assets/barometer.js'),'utf8'),testPage);
  await Promise.all(startup.map(fn=>fn()));
  function checkDials(key,values) {
   for(const [i,card] of cards.entries()) {
    const svg=card.querySelector('.barometer-history-chart');
    assert.equal(card.querySelector('.barometer-reading').textContent,values[i]);
    assert.ok(card.querySelector('.barometer-dial').attrs['aria-label'].startsWith(names[key]));
    assert.ok(svg.attrs['aria-label'].startsWith('Historical '+names[key]),svg.attrs['aria-label']);
    assert.ok(svg.children[0].textContent.startsWith('Historical '+names[key]));
    svg.onkeydown({key:'End',preventDefault(){}});
    assert.equal(card.querySelector('.barometer-history-tooltip').querySelector('.barometer-tooltip-value').textContent,values[i]);
   }
  }
  // Resizing a focused history should preserve both the tooltip and arrow-key position.
  const plot=cards[1].querySelector('.barometer-history-chart');
  const tip=cards[1].querySelector('.barometer-history-tooltip');
  plot.onkeydown({key:'Home',preventDefault(){}});
  resize[1]();
  assert.equal(tip.hidden,false);
  assert.equal(tip.querySelector('.barometer-tooltip-date').textContent,'Jan 2010');
  plot.onkeydown({key:'ArrowRight',preventDefault(){}});
  assert.equal(tip.querySelector('.barometer-tooltip-date').textContent,'Feb 2010');
  plot.onkeydown({key:'Escape',preventDefault(){}});
  resize[1]();
  assert.equal(tip.hidden,true,'Resizing does not reopen a dismissed reading');
  if(back)events.pageshow?.({persisted:false});
  select.value='core';
  if(!back)select.events.change();
  await new Promise(resolve=>setTimeout(resolve,0));
  assert.equal(grid.attrs['aria-busy'],'true',back?'Restore Core PCE after Back':'Start Core PCE switch');
  assert.equal(grid.inert,true,'Pending readings and open histories must be inaccessible');
  assert.equal(resize.length,3);
  resize.forEach(fn=>fn());
  checkDials('headline',['0.18%','3.2%','3.2%']);
  finishDownload({version:'v1',measures:{core:{3:forecast(3,'core'),12:forecast(12,'core')}}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(grid.attrs['aria-busy'],undefined);
  assert.equal(grid.inert,false);
  checkDials('core',['0.19%','3.3%','3.3%']);
 }
 // Exercise both overview startup loads before the deferred dial script runs.
 {
  const app=fs.readFileSync(path.join(__dirname,'../../app.js'),'utf8');
  const section=(start,end)=>app.slice(app.indexOf(start),app.indexOf(end,app.indexOf(start)));
  const card=Object.assign(new Node(),{id:'inflation-3-barometer'});
  const nodes={}, events={}, requests=[], checks=[];
  const get=id=>nodes[id]??=new Node();
  const first={version:'v1',browser_data:'first',nowcasts:'monthly1'};
  let live={version:'v2',browser_data:'second',nowcasts:'monthly2'}, malformed=false, stale=true;
  get('packaged-dashboard-manifests').textContent=JSON.stringify({'':first});
  get('inflation-nowcast-measures').textContent='{}';
  const addEventListener=(name,fn)=>(events[name]??=[]).push(fn);
  const dispatchEvent=event=>Promise.all((events[event.type]||[]).map(fn=>fn(event)));
  const overview=vm.createContext({
   overviewPage:true,chartGenie:false,dataPrefix:'',laborView:false,spendingView:false,version:undefined,loadRequest:0,
   $:get,month:v=>v,closeDateRange(){},restoreHeatmapView(){},renderHeatmap(){},setInterval(){},
   setTimeout:(fn,ms)=>{assert.ok(ms<15000,'Unexpected dial retry');fn();},clearTimeout(){},CustomEvent:function(type,opts){this.type=type;this.detail=opts?.detail;},
   document:{...ctx.document,getElementById:id=>nodes[id],addEventListener,dispatchEvent,querySelectorAll:q=>q.startsWith('#pce-')?[card]:[],
    body:{hasAttribute:()=>true}},
   window:{matchMedia:ctx.window.matchMedia,addEventListener,dispatchEvent},
   fetch:async(url,{cache})=>{
    requests.push([url,cache]);
    let value;
    if(url.startsWith('manifest.json'))value=live;
    else if(url.startsWith('monthly')) {
     const estimate={period:'2026-12',monthly:.2,history:[]};
     value={headline:estimate,core:estimate,cpi:{...estimate,period:malformed?'2026-13':'2026-12'}};
    } else if(url.startsWith('assets/heatmap-history')) {
     value={version:stale?'old':live.version,dates:['2026-12'],series:{ok:true}};
     stale=false;
    } else {
     value=payload('inflation-3');
     value.version=live.barometer_version||live.version;
     value.history.at(-1).value=value.version==='dial3'?5:4;
    }
    return {ok:true,json:async()=>value};
   }
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../../assets/data-loader.js'),'utf8'),overview);
  overview.DashboardData=overview.window.DashboardData;
  overview.DashboardData.load=async m=>{checks.push(m.version);return {series:[{}]};};
  vm.runInContext(section('async function loadHeatHistory(', 'const heatFilters=')+
   section('function readDashboardManifest(', 'function missingChartCatalogs(')+
   section('let overviewAsset,','setInterval(refreshVisibleDashboard,300000);'),overview);
  await vm.runInContext('overviewRefresh',overview);
  assert.deepEqual(checks,['v1','v2']);
  assert.ok(requests.some(([url])=>url==='monthly1'),'Repair incomplete embedded estimates before accepting v1');
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../../assets/barometer.js'),'utf8'),overview);
  await dispatchEvent({type:'DOMContentLoaded'});
  assert.ok(requests.some(([url])=>url==='barometer-quarter.json?v=v2'));
  assert.equal(card.querySelector('.barometer-reading').textContent,'4.0%');
  live={...live,barometer_version:'dial3'};
  const before=requests.length;
  void dispatchEvent({type:'pageshow',persisted:true});
  assert.ok(vm.runInContext('overviewRefresh',overview),'Back alone starts a release check');
  await overview.refreshVisibleDashboard();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(requests.slice(before).filter(([url])=>url.startsWith('manifest.json')).length,1);
  assert.deepEqual(checks,['v1','v2'],'A dial-only release keeps the current heatmap');
  assert.equal(card.querySelector('.barometer-reading').textContent,'5.0%');
  live={...live,nowcasts:'monthly3'};
  malformed=true;
  const previous=get('inflation-nowcast-measures').textContent;
  await assert.rejects(overview.loadOverview(),/Incomplete monthly nowcasts/);
  assert.equal(get('inflation-nowcast-measures').textContent,previous);
  assert.equal(overview.window.dashboardOverviewManifest.nowcasts,'monthly2');
  malformed=false;
  await overview.loadOverview();
  assert.equal(overview.window.dashboardOverviewManifest.nowcasts,'monthly3');
  assert.equal(requests.filter(([url])=>url.startsWith('monthly3')).length,4);
  const pack=await overview.loadHeatHistory({version:'v2',dates:['2026-12']});
  assert.equal(pack.ok,true);
  const history=requests.filter(([url])=>url.startsWith('assets/heatmap-history'));
  assert.equal(history.length,2);
  assert.ok(history.every(([,cache])=>cache==='no-store'));
  assert.match(history[1][0],/v=v2&retry=/);
 }
 console.log('Dials render independently and refresh without a heat map change.');
})().catch(error=>{console.error(error);process.exitCode=1;});
