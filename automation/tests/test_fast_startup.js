"use strict";
const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../../app.js'),'utf8');
const nodes=Object.fromEntries(['status','chart-feedback','excel','recessions','start','end','series-picker','source-dates'].map(id=>[id,{value:'',open:false}]));
const trace=[],frames=[],events=[];let release='v1',loads=0;
const make=()=>({dates:Array.from({length:24},(_,i)=>(2025+Math.floor(i/12))+'-'+String(i%12+1).padStart(2,'0')),series:[{id:'headline'},{id:'core'}],bea_through:'2026-10',latest_month:release==='v1'?'2026-10':'2026-11'});
const ctx=vm.createContext({savedView:null,restoringView:true,rememberViewPreferences(){},loadRequest:0,selectionRequest:0,pendingSelection:null,pickerVersion:null,data:undefined,version:undefined,selected:['headline','core','retired_series'],defaultSeries:['headline','core'],dataPrefix:'',spendingView:false,isLaborView:()=>false,
 $:id=>nodes[id],fetch:async()=>({ok:true,json:async()=>({version:release,bea_through:'2026-10'})}),
 DashboardData:{load:async()=>{loads++;return make();},ensure:async(_,ids)=>assert.ok(!ids.includes('retired_series'),'Removed catalog series must not block fresh-data loading')},month:v=>v,latest:()=>ctx.data?.latest_month || '',
 syncRateMode(){},syncPicker:()=>trace.push('picker'),renderSources:()=>trace.push('table'),renderPicker:()=>trace.push('menu'),renderSourceDates:()=>trace.push('dates'),renderHeatmap:()=>trace.push('heatmap'),
 setRange:()=>{trace.push('chart');nodes.end.value=ctx.data.latest_month;},draw:()=>trace.push('chart'),
 requestAnimationFrame:fn=>frames.push(fn),setTimeout:fn=>fn(),CustomEvent:function(name,options){this.type=name;this.detail=options.detail;},window:{dispatchEvent:event=>events.push(event)}});
vm.runInContext("const chartGenie=false;let includeCommandCatalogs=chartGenie, appliedCatalogs=[];"+source.slice(source.indexOf("function chartHistoryStart("),source.indexOf("function setRange(")),ctx);
  vm.runInContext((typeof source === "undefined" ? app : source).slice((typeof source === "undefined" ? app : source).indexOf('function restoreViewRange('),(typeof source === "undefined" ? app : source).indexOf('window.addEventListener("pagehide"')),ctx);
ctx.chartAnalysis=[];
vm.runInContext(source.slice(source.indexOf("function seriesWithIds("),source.indexOf("function asQuarterlySeries(")),ctx);
vm.runInContext(source.slice(source.indexOf("function chartInputIds("),source.indexOf("function quarterlyChart(")),ctx);
vm.runInContext(source.slice(source.indexOf('function readDashboardManifest('),source.indexOf('function save(')),ctx);
(async()=>{
 await ctx.load(true);
 assert.equal(loads,1);assert.ok(trace.includes('chart'));assert.ok(!trace.includes('heatmap') && !trace.includes('menu') && !trace.includes('dates'),'Initial chart does not wait on secondary UI');
 frames.shift()();assert.ok(trace.indexOf('chart')<trace.indexOf('heatmap'));
 await ctx.load();assert.equal(loads,1,'An unchanged manifest does not download another snapshot');
 release='v2';await ctx.load();assert.equal(loads,2);assert.equal(ctx.version,'v2');assert.equal(nodes.end.value,'2026-11');
 assert.equal(events.at(-1).detail.version,'v2','An automatic refresh notifies the barometer with the new version');
 console.log('Main chart paints first; unchanged snapshots are reused; new releases refresh dates and barometers.');
})().catch(e=>{console.error(e);process.exitCode=1;});
