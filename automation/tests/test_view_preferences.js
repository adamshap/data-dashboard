"use strict";
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../../app.js'),'utf8').split('function hasReportedMeasures()')[0];
const store=new Map(),key='economic-dashboard:view:real-activity:v1';
const old={schema:1,selected:['real_gdp','housing_starts'],rates:{real_gdp:'three'},axes:{housing_starts:'right'},chartType:'line',range:{start:'2020-01',end:'2026-09',followLatest:true},recessions:true};
store.set(key,JSON.stringify(old));
function context(dashboard='spending') {
 const nodes={start:{value:''},end:{value:''},recessions:{checked:false,disabled:false}};
 const ctx=vm.createContext({document:{body:{dataset:{dashboard}},getElementById:id=>nodes[id],querySelector:()=>null,querySelectorAll:()=>[]},window:{addEventListener(){}},localStorage:{getItem:k=>store.get(k)||null,setItem:(k,v)=>store.set(k,v)},latest:()=> '2026-11',draw(){},setRange(v){ctx.quick=v;},isLaborView:()=>dashboard==='labor'});
 vm.runInContext(source,ctx);return {ctx,nodes};
}
let {ctx,nodes}=context();
assert.deepEqual(Array.from(vm.runInContext('selected',ctx)),old.selected);
assert.equal(vm.runInContext('chartRates.real_gdp',ctx),'three');
assert.equal(vm.runInContext('activityChartStyle',ctx),'line');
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
console.log('Per-dashboard selections and settings persist independently; current data and relative windows keep advancing. Invalid storage falls back safely.');
