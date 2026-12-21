const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const root=path.join(__dirname,'../..');
const app=fs.readFileSync(path.join(root,'app.js'),'utf8'),loader=fs.readFileSync(path.join(root,'assets/data-loader.js'),'utf8');
const body=app.slice(app.indexOf('function readDashboardManifest('),app.indexOf('function save('));
(async()=>{
 for(const [prefix,laborView,spendingView,ids,eventName] of [
  ['',false,false,['headline','core'],'inflation-data-updated'],
  ['spending-',false,true,['real_pce'],'activity-data-updated'],
  ['labor-',true,false,['unrate','vacancy_unemployment'],'labor-data-updated']]){
  let release=1,offline=false;const cache=new Map(),network=[],requests=[],events=[],paint=[];
  const nodes=Object.fromEntries(['status','chart-feedback','excel','recessions','start','end','series-picker','source-dates'].map(id=>[id,{value:'',open:false}]));
  const pack=(id)=>({id,rates:{reported:{start:23,values:[release]}}});
  const snapshot=()=>({browser_schema:1,version:'v'+release,dates:Array.from({length:24},(_,i)=>(2025+Math.floor(i/12))+'-'+String(i%12+1).padStart(2,'0')),bea_through:'2026-10',latest_month:release===1?'2026-10':'2026-11',groups:[],series:[...ids.map(id=>({id,rates:{reported:[]},history:pack(id)})),{id:'extra',rates:{reported:[]},history_url:prefix+'history-v'+release+'.json'}]});
  const ctx=vm.createContext({window:{dispatchEvent:e=>events.push(e)},savedView:null,restoringView:true,rememberViewPreferences(){},loadRequest:0,selectionRequest:0,pendingSelection:null,pickerVersion:null,data:undefined,version:undefined,selected:[...ids],defaultSeries:ids,dataPrefix:prefix,spendingView,isLaborView:()=>laborView,$:id=>nodes[id],month:v=>v,latest:()=>ctx.data?.latest_month||'',syncRateMode(){},syncPicker(){},renderSources(){},renderPicker(){},renderSourceDates(){},renderHeatmap(){},draw:()=>paint.push(ctx.data.series[0].rates.reported[23]),setRange:()=>{paint.push(ctx.data.series[0].rates.reported[23]);nodes.end.value=ctx.data.latest_month;},requestAnimationFrame:fn=>fn(),setTimeout:fn=>fn(),CustomEvent:function(name,opts){this.type=name;this.detail=opts.detail;},fetch:async(url,opts)=>{
   requests.push([url,opts.cache]);if(offline)throw Error('offline');
   if(url.endsWith('retired.json'))return {ok:false,status:404};
   if(url.startsWith(prefix+'manifest.json?')){
    assert.equal(opts.cache,'no-store');network.push(url);
    return {ok:true,json:async()=>({browser_schema:1,version:'v'+release,bea_through:'2026-10',browser_data:prefix+'bootstrap-v'+release+'.json'})};
   }
   if(!cache.has(url)){network.push(url);cache.set(url,url.includes('history-')?pack('extra'):snapshot());}
   return {ok:true,json:async()=>structuredClone(cache.get(url))};
  }});
  vm.runInContext("const chartGenie=false;let includeCommandCatalogs=chartGenie, appliedCatalogs=[];"+app.slice(app.indexOf("function chartHistoryStart("),app.indexOf("function setRange(")),ctx);
  vm.runInContext((typeof source === "undefined" ? app : source).slice((typeof source === "undefined" ? app : source).indexOf('function restoreViewRange('),(typeof source === "undefined" ? app : source).indexOf('window.addEventListener("pagehide"')),ctx);
  ctx.chartAnalysis=[{ids:["extra"]}];
  vm.runInContext(app.slice(app.indexOf("function seriesWithIds("),app.indexOf("function asQuarterlySeries(")),ctx);
  vm.runInContext(app.slice(app.indexOf("function chartInputIds("),app.indexOf("function quarterlyChart(")),ctx);
  vm.runInContext(loader,ctx);ctx.DashboardData=ctx.window.DashboardData;vm.runInContext(body,ctx);
  await ctx.load(true);assert.equal(paint.at(-1),1);
  assert.equal(ctx.data.series.at(-1).rates.reported[23],1,'Hidden analysis dependencies load on startup');
  const downloads=network.filter(url=>!url.includes('manifest')).length;
  await ctx.load();assert.equal(network.filter(url=>!url.includes('manifest')).length,downloads);
  // A newly opened page reuses the same HTTP cache, but checks the manifest.
  ctx.version=undefined;await ctx.load(true);
  assert.equal(network.filter(url=>!url.includes('manifest')).length,downloads);
  const packaged={browser_schema:1,version:'v1',bea_through:'2026-10',browser_data:prefix+'bootstrap-v1.json'};
  ctx.document={getElementById:id=>id==='packaged-dashboard-manifests' ? {textContent:JSON.stringify({[prefix]:packaged})} : null};
  const manifests=network.filter(url=>url.includes('manifest')).length;
  ctx.version=undefined;await ctx.load(true);
  assert.equal(network.filter(url=>url.includes('manifest')).length,manifests,'A fresh page uses the matching packaged manifest during a release');
  packaged.browser_data=prefix+'retired.json';
  ctx.version=undefined;await ctx.load(true);
  assert.equal(network.filter(url=>url.includes('manifest')).length,manifests+1,'An obsolete packaged snapshot retries with the network manifest');
  release=2;await ctx.load();assert.equal(paint.at(-1),2);assert.equal(ctx.data.series.at(-1).rates.reported[23],2);
  assert.equal(nodes.end.value,'2026-11');assert.equal(events.at(-1).type,eventName);assert.equal(events.at(-1).detail.version,'v2');
  // Revisions within the same month must also refresh, without clearing cache.
  release=3;await ctx.load();assert.equal(paint.at(-1),3);assert.equal(nodes.end.value,'2026-11');
  offline=true;await assert.rejects(()=>ctx.load(),/offline/);assert.equal(paint.at(-1),3);
  offline=false;release=4;await ctx.load();assert.equal(paint.at(-1),4);
  assert.ok(requests.filter(([url])=>!url.includes('manifest')).every(([,mode])=>mode==='force-cache'));
  console.log((prefix||'inflation')+': warm reopen reused cached histories; new month + same-month revision replaced cached readings; barometer version updated; temporary outage recovered.');
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
