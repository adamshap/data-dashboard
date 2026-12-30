"use strict";
const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const packed=(id,value)=>({id,rates:{year:{start:1,values:[value,null,value+1]}},levels:{start:0,values:[1,2,3,4]}});
const series=(id)=>({id,rates:{year:[]},levels:[],history_url:id+'.json'});
const snapshot=(version,value)=>({browser_schema:1,version,dates:['a','b','c','d'],series:[{...series('default'),history:packed('default',value)},series('extra')]});
const files={'first.json':snapshot('v1',2),'second.json':snapshot('v2',7),'extra.json':packed('extra',5)};
const staging=process.argv[2],calls=[],window={},faults=[];let fail=false;
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../../assets/data-loader.js'),'utf8'),{window,crypto:require('node:crypto').webcrypto,TextDecoder,fetch:async(url,options)=>{
 calls.push({url,cache:options.cache,range:options.headers?.Range});if(fail)throw Error('offline');
 const fault=faults.shift();
 if(fault instanceof Error)throw fault;
 if(fault instanceof Response)return fault;
 if(fault)return {ok:false,status:fault};
 const payload=files[url] || (staging && fs.existsSync(path.join(staging,url)) ? JSON.parse(fs.readFileSync(path.join(staging,url),'utf8')) : null);
 return {ok:!!payload,json:async()=>structuredClone(payload)};
}});
(async()=>{
 const loader=window.DashboardData,m={browser_schema:1,browser_data:'first.json',version:'v1'};
 const first=await loader.load(m,'',['default']);
 assert.deepEqual(JSON.parse(JSON.stringify(first.series[0].rates.year)),[null,2,null,3]);
 assert.deepEqual(calls.map(c=>c.url),['first.json'],'Initial chart does not fetch unselected histories');
 await Promise.all([loader.ensure(first,['extra']),loader.ensure(first,['extra'])]);
 assert.equal(calls.filter(c=>c.url==='extra.json').length,1,'Concurrent selections share one request');
 await loader.ensure(first,['extra']);assert.equal(calls.length,2,'Loaded histories are reused');
 const revision={dates:first.dates,series:[series('extra')]};
 files['revised.json']=packed('extra',12);
 const pendingHistory=loader.ensure(revision,['extra']);
 revision.series[0].history_url='revised.json';
 await Promise.all([pendingHistory,loader.ensure(revision,['extra']),loader.ensure(revision,['extra'])]);
 assert.equal(revision.series[0].rates.year[1],12,'An earlier request cannot claim a revised history URL');
 assert.equal(calls.filter(c=>c.url==='revised.json').length,1,'Concurrent revision requests share one download');
 revision.series[0].history_url='extra.json';
 await loader.ensure(revision,['extra']);
 assert.equal(revision.series[0].rates.year[1],5,'Loaded history belongs to its URL');
 revision.series[0].history_url='rates-only.json';
 files['rates-only.json']={id:'extra',rates:packed('extra',20).rates};
 await loader.ensure(revision,['extra']);
 assert.equal(revision.series[0].rates.year[1],20);
 assert.equal(revision.series[0].levels,undefined,'A rates-only revision must not show levels from an older history');
 const next=await loader.load({...m,browser_data:'second.json',version:'v2'},'',['default']);
 assert.equal(next.series[0].rates.year[1],7,'A revised release cannot reuse old readings');
 assert.equal(first.series[0].rates.year[1],2,'Another release is not mutated');
 await assert.rejects(()=>loader.load({...m,version:'wrong'},'',['default']),/version mismatch/);
 fail=true;await assert.rejects(()=>loader.ensure(next,['extra']),/offline/);
 fail=false;await loader.ensure(next,['extra']);assert.equal(next.series[1].rates.year[1],5,'Failed histories can be retried');
 files['data.json?v=legacy']={dates:['a'],series:[{id:'old',rates:{year:[2]}}]};
 const legacy=await loader.load({version:'legacy'},'',['old']);
 assert.equal(legacy.series[0].rates.year[0],2,'Older manifests retain their complete-snapshot fallback');
 assert.ok(calls.every(c=>c.cache==='force-cache'),'Only content/version-addressed payloads reuse the HTTP cache');
 for(const fault of [503,429,new TypeError('network'),new SyntaxError('truncated JSON'),Object.assign(Error('slow'),{name:'TimeoutError'})]){
  faults.push(fault);
  const start=calls.length;
  await Promise.all([loader.load(m,'',[]),loader.load(m,'',[])]);
  assert.deepEqual(calls.slice(start).map(c=>c.cache),['force-cache','reload']);
 }
 for(const statuses of [[404],[503,503]]){
  faults.push(...statuses);
  const start=calls.length;
  await assert.rejects(()=>loader.load(m,'',[]),new RegExp('HTTP '+statuses.at(-1)));
  assert.equal(calls.length-start,statuses.length);
 }
 // A dial can be missing or one release behind on a CDN edge. Retrying the
 // same cache key can leave the reading blank even after the file arrives.
 for(const name of ['employment-barometer.json','barometer-measures.json','gdp-year-forecast.json','assets/dial-details.json','labor-manifest.json']){
  const url=name+'?v=test&revision=abc', start=calls.length;
  faults.push(404,new Response('{"version":"stale"}'),new Response('{"version":"test"}'));
  const fresh=await loader.download(url,'no-store',async response=>{
   const row=await response.json();
   if(row.version!=='test')throw Object.assign(Error('Waiting for the release'),{retry:true});
   return row;
  });
  assert.equal(fresh.version,'test');
  assert.equal(calls.length-start,3);
  assert.ok(calls.slice(start+1).every(c=>c.url.startsWith(url+'&retry=') && c.cache==='no-store'));
 }
 // Some Pages edges cache the compressed 404 across query strings. Recover
 // the same immutable catalog using its full uncompressed representation.
 const catalog='assets/data/1234567890abcdef12345678.json';
 const body=JSON.stringify(files['first.json']);
 // An old cached CPI catalog and a bodyless revalidation cannot satisfy a new release.
 const oldTag={ETag:'"old-cpi"'};
 faults.push(new Response(body,{headers:oldTag}),new Response(null,{status:304,headers:oldTag}),
   new Response(JSON.stringify(files['second.json']),{headers:{ETag:'"new-cpi"'}}));
 const refreshed=await loader.load({...m,browser_data:catalog,version:'v2'},'',['default']);
 assert.equal(refreshed.series[0].rates.year[1],7,'Stale catalog and ETag recover the requested release');
 assert.deepEqual(calls.slice(-3).map(c=>c.cache),['force-cache','reload','reload']);
 assert.ok(calls.slice(-2).every(c=>c.url.startsWith(catalog+'?retry=')));
 const part=(last,total)=>new Response(body,{status:206,headers:{'Content-Range':'bytes 0-'+last+'/'+total}});
 const start=calls.length;
 faults.push(404,part(body.length-1,body.length));
 const restored=await loader.load({...m,browser_data:catalog},'spending-',[]);
 assert.equal(restored.version,'v1');
 assert.deepEqual(calls.slice(start).map(c=>c.range),[undefined,'bytes=0-']);
 for(const fault of [416,part(body.length-1,body.length+1),part(body.length,body.length+1)]){
  const index=calls.length;
  faults.push(404,fault,new Response(body));
  await loader.load({...m,browser_data:catalog},'spending-',[]);
  assert.deepEqual(calls.slice(index).map(c=>c.range),[undefined,'bytes=0-',undefined]);
 }
 // A missing release URL may be served as an HTML error page. Never display
 // a stale mirror even if it has the same published version and series IDs.
 const digest=require('node:crypto').createHash('sha256').update(body).digest('hex').slice(0,24);
 const manifest={...m,browser_data:'assets/data/'+digest+'.json'};
 const stale=()=>new Response(JSON.stringify(snapshot('v1',99)));
 faults.push(404,404,404,stale(),stale(),stale());
 await assert.rejects(()=>loader.load(manifest,'',[]),/Recovery catalog differs/);
 faults.push(404,404,404,stale(),503,new Response(body));
 await loader.load(manifest,'',[]);
 assert.ok(calls.slice(-2).every(c=>c.url.includes('&retry=')),'Keep bypassing stale mirrors after a temporary outage');
 faults.push(...Array.from({length:3},()=>new Response('<html>Loading</html>')),stale(),new Response(body));
 const recovered=await loader.load(manifest,'',[]);
 assert.equal(recovered.series[0].rates.year[1],2);
 assert.ok(calls.at(-1).url.startsWith('assets/catalog.json?v='+digest+'&retry='));
 files['foreign.json']={browser_schema:1,version:'f1',dates:['c','d','e','f'],
   series:[{...series('borrowed'),history_url:'borrowed.json'}]};
 files['borrowed.json']=packed('borrowed',8);
 const foreign=await loader.load({browser_schema:1,browser_data:'foreign.json',version:'f1'},'labor-',[]);
 const joined=loader.combine(first,[{origin:'Labor Market',snapshot:foreign}]);
 assert.deepEqual([...joined.dates],['a','b','c','d','e','f']);
 assert.deepEqual([...joined.series[0].rates.year],[null,2,null,3,null,null]);
 assert.equal(joined.series.at(-1).dashboardOrigin,'Labor Market');
 assert.ok(!calls.some(c=>c.url==='borrowed.json'),'Joining catalogs leaves unselected histories unloaded');
 await loader.ensure(joined,['borrowed']);
 assert.deepEqual([...joined.series.at(-1).rates.year],[null,null,null,8,null,9]);
 assert.deepEqual([...joined.series.at(-1).levels],[null,null,1,2,3,4]);
 assert.equal(first.series[0].rates.year.length,4,'Combining calendars preserves the native snapshot');
 assert.equal(foreign.series[0].rates.year.length,0,'Hydration does not mutate the cached foreign catalog');
 // A rejected prefix must not leave stale levels that win over a corrected retry.
 const ids=['real_gdp','nominal_gdp'];
 const gdp={dates:['1958-09','1958-10','1958-11','1958-12'],series:ids.map(id=>({
  id,prefixURL:id+'.json',levels:[null,null,null,0],rates:{year:Array(4).fill(null)}
 }))};
 const prefix=(id,value,start='1958-09')=>({id,columns:{levels:['1958-09',3,[value,99]],year:[start,3,[2]]}});
 files['real_gdp.json']=prefix('real_gdp',10);
 files['nominal_gdp.json']=prefix('nominal_gdp',20,'1958-06');
 await assert.rejects(loader.ensure(gdp,ids),/Unaligned history extension/);
 files['nominal_gdp.json']=prefix('nominal_gdp',21);
 await loader.ensure(gdp,ids);
 assert.deepEqual(gdp.series.map(s=>s.levels),[[10,null,null,0],[21,null,null,0]],'Retry uses only validated GDP histories and preserves published zeroes');
 assert.equal(calls.filter(c=>c.url==='real_gdp.json').length,1,'Retry reuses the successful sibling history');
 const dynamic={dates:['a','b','c','d'],series:[series('extra')]};
 await loader.ensure(dynamic,['extra']);
 dynamic.series.push(series('extra'),series('borrowed'));
 await loader.ensure(dynamic,['extra','borrowed','absent']);
 assert.deepEqual(dynamic.series.map(s=>s.rates.year[1]),[5,5,8],'New and repeated ids remain available after the lookup is built');
 dynamic.series=[series('first'),series('extra'),series('borrowed')];
 await loader.ensure(dynamic,['extra']);
 assert.equal(dynamic.series[1].rates.year[1],5,'A different catalog of the same size has its own lookups');
 const cpi={dates:['2023-01','2023-02','2024-01','2024-02'],series:[{
  id:'cpi_detail_example',measure_type:'cpi_detail',rates:{reported:[100,101,105,108],exclusion_nsa:[100,102,106,null]}
 }]};
 await loader.ensure(cpi,['cpi_detail_example']);
 const detail=cpi.series[0];
 assert.deepEqual([...detail.levels],[100,101,105,108]);
 assert.equal(detail.rates.monthly[2],null,'Missing months do not become one-month growth');
 assert.ok(Math.abs(detail.rates.year[2]-6)<1e-10,'Twelve-month change prefers the unadjusted index');
 assert.ok(Math.abs(detail.rates.year[3]-(108/101-1)*100)<1e-10,'Two observations of the published adjusted index can supply the comparison');
 if(staging){
  const app=fs.readFileSync(path.join(__dirname,'../../app.js'),'utf8');
  for(const [prefix,laborView,spendingView,ids] of [['',false,false,['headline','core']],['spending-',false,true,['real_pce']],['labor-',true,false,['unrate','vacancy_unemployment']]]){
   const original=JSON.parse(fs.readFileSync(path.join(staging,prefix+'data.json'),'utf8'));
   const manifest=JSON.parse(fs.readFileSync(path.join(staging,prefix+'manifest.json'),'utf8'));
   const small=await loader.load(manifest,prefix,ids);
   const ctx=vm.createContext({data:original,laborView,spendingView,chartRates:{},selected:ids});
   vm.runInContext(app.slice(app.indexOf('function hasReportedMeasures()'),app.indexOf('function latest()'))+app.slice(app.indexOf('function heatmapSeries('),app.indexOf('function heatmapScore(')),ctx);
   for(let i=0;i<original.series.length;i++){
    const full=ctx.heatmapSeries(original.series[i],original.dates,'heatmap'),preview=ctx.heatmapSeries(small.series[i],small.dates,'heatmap');
    for(const key of ['mean','sd','n','latestIndex']){
     if(full[key]===null)assert.equal(preview[key],null);
     else assert.ok(Math.abs(full[key]-preview[key])<1e-10,prefix+original.series[i].id+' '+key);
    }
    for(const j of [full.latestIndex,...original.dates.slice(-12).map(d=>original.dates.indexOf(d))]) assert.equal(preview.values[j]??null,full.values[j]??null,'Heat-map cell '+original.series[i].id);
   }
   await loader.ensure(small,original.series.map(s=>s.id));
   for(let i=0;i<original.series.length;i++){
    for(const key of ['rates','levels','quarterly'])if(original.series[i][key])assert.deepEqual(structuredClone(small.series[i][key]),original.series[i][key],original.series[i].id+' '+key);
   }
   console.log(prefix+' browser snapshot: every series, rate, quarterly history and heat-map statistic matches the full source.');
  }
  for (const prefix of ['financial-','fiscal-']) {
   const read=suffix=>JSON.parse(fs.readFileSync(path.join(staging,prefix+suffix),'utf8'));
   const catalog=await loader.load(read('manifest.json'),prefix,[]);
   assert.ok(catalog.series.every(item=>!item.historyLoaded && !item.heatmap_preview),prefix+' unloaded chart-only catalog');
   await loader.ensure(catalog,catalog.series.map(item=>item.id));
   const source=read('data.json');
   assert.deepEqual(structuredClone(catalog.dates),source.dates);
   assert.deepEqual(structuredClone(catalog.series.map(item=>item.rates)),source.series.map(item=>item.rates));
   console.log(prefix+' browser snapshot: published values match the direct-source histories.');
  }
 }
 {const cpi={id:'cpi',code:'CUSR0000SA0 / CUUR0000SA0',rates:{monthly:[1,null,null,1],year:[2,null,2,2]}};
 const price={id:'cpi_detail_sa0',code:'CUSR0000SA0',measure_type:'cpi_detail',seasonal_adjustment:'SA',rates:{reported:[100,null,102,103]}};
 const prices={dates:['2025-09','2025-10','2025-11','2025-12'],series:[cpi,price]};
 await loader.ensure(prices,['cpi']);
 assert.deepEqual(structuredClone(cpi.normalizationLevels),[100,null,102,103],'Normalization retains published index levels after a missing month');
 assert.deepEqual(cpi.rates.year,[2,null,2,2],'Published inflation rates are unchanged');
 assert.equal(cpi.levels,undefined,'Normalization history does not change the available chart rates');
 const combined=loader.combine({dates:['2025-08'],series:[]},[{snapshot:prices}]);
 assert.deepEqual(structuredClone(combined.series.find(s=>s.id==='cpi').normalizationLevels),[null,100,null,102,103],'Normalization levels align when catalogs extend the dates');}
 console.log('Lazy histories, lossless decoding, cache reuse, release changes and retry behavior passed.');
})().catch(e=>{console.error(e);process.exitCode=1;});
