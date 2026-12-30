"use strict";
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../../app.js'),'utf8').split('function hasReportedMeasures()')[0];
const store=new Map(),key='economic-dashboard:view:real-activity:v1';
const old={schema:1,selected:['real_gdp','housing_starts'],rates:{real_gdp:'three'},axes:{housing_starts:'right'},chartType:'line',range:{start:'2020-01',end:'2026-09',followLatest:true},recessions:true};
store.set(key,JSON.stringify(old));
const persistent=new Map([[key,JSON.stringify(old)],['goatcounter-ignore','true']]);
function context(dashboard='spending',session=store) {
 const nodes={start:{value:''},end:{value:''},recessions:{checked:false,disabled:false}};
 const ctx=vm.createContext({document:{addEventListener(){},body:{dataset:{dashboard}},getElementById:id=>nodes[id],querySelector:()=>null,querySelectorAll:()=>[]},window:{addEventListener(){}},sessionStorage:{getItem:k=>session.get(k)||null,setItem:(k,v)=>session.set(k,v)},localStorage:{removeItem:k=>persistent.delete(k)},latest:()=> '2026-11',draw(){},setRange(v){ctx.quick=v;},isLaborView:()=>dashboard==='labor'});
 vm.runInContext(source,ctx);return {ctx,nodes};
}
let {ctx,nodes}=context();
assert.deepEqual(Array.from(vm.runInContext('selected',ctx)),old.selected);
assert.equal(vm.runInContext('chartRates.real_gdp',ctx),'three');
assert.equal(vm.runInContext('activityChartStyle',ctx),'line');
assert.equal(persistent.has(key),false);assert.equal(persistent.get('goatcounter-ignore'),'true','Retiring saved views must not change analytics preferences');
assert.deepEqual(Array.from(vm.runInContext('selected',context('spending',new Map()).ctx)),['real_pce'],'A fresh tab/session starts at defaults even after the previous session had choices');
vm.runInContext('data={dates:Array.from({length:13},()=>"1960-01"),series:[{secret:"never saved"}]};restoreViewRange(savedView);restoringView=false;rememberViewPreferences()',ctx);
assert.equal(nodes.end.value,'2026-11','Following the latest observation must advance on a new release');
assert.equal(nodes.start.value,'2020-01');
assert.ok(!store.get(key).includes('never saved'),'Only preferences are stored, never observations');
assert.equal(JSON.parse(store.get(key)).range.followLatest,true);
assert.deepEqual(Array.from(vm.runInContext('selected',context('labor').ctx)),['unrate','vacancy_unemployment'],'Each dashboard has independent preferences');
store.set(key,JSON.stringify({...old,range:{years:'5',end:'2026-09'}}));
({ctx}=context());vm.runInContext('restoreViewRange(savedView)',ctx);assert.equal(ctx.quick,'5','Relative windows are reapplied to fresh data');
store.set(key,'bad json');assert.deepEqual(Array.from(vm.runInContext('selected',context().ctx)),['real_pce']);
store.set(key,JSON.stringify({schema:1,selected:['real_gdp'],range:{start:'bad',end:'date'}}));
({ctx}=context());vm.runInContext('restoreViewRange(savedView)',ctx);assert.equal(ctx.quick,'5');
const derived={ids:["real_gdp"],kind:"relativeTrailing",years:10,label:"GDP minus trailing average"};
store.set(key,JSON.stringify({...old,selected:[],analysis:[derived]}));
({ctx}=context());
assert.deepEqual(JSON.parse(vm.runInContext("JSON.stringify(chartAnalysis)",ctx)),[derived]);
assert.deepEqual(Array.from(vm.runInContext("selected",ctx)),[],"Hidden source series stay hidden on reload");
function savedSelection(view) {
 const prefs=new Map([[key,JSON.stringify({...old,...view})]]);
 return context("spending",prefs).ctx;
}
function reopenSelection(view) {
 const ctx=savedSelection(view);
 return Array.from(vm.runInContext('restoreAvailableSelection([{id:"real_pce"},{id:"real_gdp"}]);selected',ctx));
}
const retired={...derived,ids:["retired_gdp"]};
assert.deepEqual(reopenSelection({selected:[],analysis:[retired]}),["real_pce"],"A removed sole analysis source restores the dashboard default");
assert.deepEqual(reopenSelection({selected:["retired_gdp"],analysis:[derived]}),[],"A surviving analysis keeps its source hidden");
const stockView=savedSelection({selected:["SP500","NASDAQCOM"],rates:{SP500:"reported"},
 axes:{NASDAQCOM:"right"},styles:{SP500:{line:"dashed"}}});
assert.deepEqual(Array.from(vm.runInContext("selected",stockView)),["SP500","NASDAQCOM"]);
assert.equal(vm.runInContext("chartRates.SP500",stockView),"reported");
assert.equal(vm.runInContext("chartAxes.NASDAQCOM",stockView),"right");
assert.equal(vm.runInContext("chartStyles.SP500.line",stockView),"dashed");
const cpi={kind:"cpiExclusion",ids:["cpi_detail_sa0","cpi_detail_seta02","cpi_detail_sam"],
 basketCategories:["cpi_detail_seta02","cpi_detail_sam"],label:"CPI excluding used cars and medical care"};
const spread={kind:"subtract",ids:["SP500","NASDAQCOM"],label:"Index spread"};
const restored=savedSelection({selected:[],analysis:[cpi,spread,{...cpi,ids:["cpi_detail_sa0",null]},{...cpi,ids:["unrate"]}]});
assert.deepEqual(JSON.parse(vm.runInContext("JSON.stringify(chartAnalysis)",restored)),[cpi,spread]);
assert.equal(vm.runInContext("savedView",savedSelection({selected:["SP500/other"]})),null);
const comparison={kind:"alternateRate",stackComparison:true,ids:["core_cpi"],sourceRates:["year"],label:"Core CPI",style:{type:"line",color:"#526b79"}};
function restoredComparison(mergedComparison) {
 const view={schema:1,selected:["core_cpi","cpi_contrib_core_housing"],rates:{core_cpi:"year"},chartText:{mergedComparison}};
 const session=new Map([["economic-dashboard:view:chart-genie:v1",JSON.stringify(view)]]);
 return vm.runInContext("JSON.stringify(chartText.mergedComparison)",context("genie",session).ctx);
}
assert.deepEqual(JSON.parse(restoredComparison(comparison)),comparison);
assert.equal(restoredComparison({...comparison,ids:["headline"]}),undefined);
assert.equal(restoredComparison({...comparison,sourceRates:["monthly"]}),undefined);
console.log('Per-dashboard choices survive navigation and reloads within a tab session; fresh sessions start at defaults. Data updates and analytics preferences remain independent.');
