"use strict";
const assert=require("node:assert/strict"), fs=require("node:fs"), vm=require("node:vm"), path=require("node:path");
const source=fs.readFileSync(path.join(__dirname,"../../app.js"),"utf8"), ctx=vm.createContext({selectedSeriesRate:()=>"year"});
vm.runInContext(source.slice(source.indexOf("function heatmapEligible("),source.indexOf("function renderHeatmap(")),ctx);
for (const unit of ["billions","millions","thousands","index","index_level","hours","weeks"])
  assert.equal(ctx.heatmapEligible({id:"raw_level",unit,rates:{reported:[]}}),false,unit);
for (const unit of ["percent","pp","share","ratio","per_1000"])
  assert.equal(ctx.heatmapEligible({id:"rate",unit,rates:{reported:[]}}),true,unit);
assert.equal(ctx.heatmapEligible({id:"reported_forecast",measure_type:"expectation",rates:{reported:[]}}),true);
assert.equal(ctx.heatmapEligible({id:"jobs_change",unit:"thousands",rates:{reported:[]}}),true);
assert.equal(ctx.heatmapEligible({id:"growth",rates:{year:[]}}),true);
for(const id of ["cfnai","cfnai_ma3","cfnai_diffusion"])
  assert.equal(ctx.heatmapEligible({id,unit:"index_level",rates:{reported:[]}}),true);
assert.equal(ctx.heatmapAtVerticalEdge(0,1000,480,-10),true);
assert.equal(ctx.heatmapAtVerticalEdge(0,1000,480,10),false);
assert.equal(ctx.heatmapAtVerticalEdge(520,1000,480,10),true);
assert.equal(ctx.heatmapAtVerticalEdge(520,1000,480,-10),false);
assert.equal(ctx.heatmapAtVerticalEdge(240,1000,480,10),false);
assert.equal(ctx.heatmapAtVerticalEdge(240,1000,480,-10),false);
assert.equal(ctx.heatmapAtVerticalEdge(0,100,480,10),false);
assert.equal(ctx.heatmapAtVerticalEdge(0,1000,1000,-10),false);
assert.equal(ctx.heatmapAtVerticalEdge(0,1000,1000,10),false);
assert.equal(ctx.heatmapAtVerticalEdge(-4,1000,480,-10),true);
assert.equal(ctx.heatmapAtVerticalEdge(525,1000,480,10),true);
assert.equal(ctx.heatmapAtVerticalEdge(0,1000,480,0),false);
const dates=["2015-12","2016-01","2017-01","2019-12","2020-01","2026-10","2026-11"],
  s={rates:{year:[99,1,2,3,99,4,null]}};
let r=ctx.heatmapSeries(s,dates);
assert.equal(r.mean,2);assert.equal(r.sd,1);assert.equal(r.n,3);assert.equal(r.latestIndex,5);
assert.equal(r.values[6],null);
const multi={rates:{year:[99,1,2,3,99,4,null],monthly:[99,.1,.2,.3,99,.4,.5],three:[99,3,6,9,99,12,15]}};
assert.ok(Math.abs(ctx.heatmapSeries(multi,dates,"monthly").mean-.2)<1e-12);
assert.equal(ctx.heatmapSeries(multi,dates,"monthly").latestIndex,6);
assert.equal(ctx.heatmapSeries(multi,dates,"three").mean,6);
assert.equal(ctx.heatmapSeries(multi,dates,"six").mean,null);
assert.equal(ctx.heatmapScore(3,r.mean,r.sd),1);
assert.equal(ctx.heatmapScore(1,r.mean,r.sd),-1);
assert.equal(ctx.heatmapScore(2,r.mean,r.sd),0);
assert.equal(ctx.heatmapScore(9,r.mean,r.sd),7);
assert.equal(ctx.heatmapScore(-9,r.mean,r.sd),-11);
assert.equal(ctx.heatmapScore(null,r.mean,r.sd),null);
r=ctx.heatmapSeries({rates:{reported:[99,0,null,2,99,-.1,null],year:[9,9,9,9,9,9,9]}},dates);
assert.equal(r.mean,1);assert.equal(r.n,2);assert.equal(r.latestIndex,5);
assert.equal(ctx.heatmapSeries({rates:{reported:[99,0,null,2,99,-.1,null],monthly:[9,9,9,9,9,9,9]}},dates,"monthly").mean,1,"Published rates must not be transformed by the heat map selector");
r=ctx.heatmapSeries({rates:{reported:[null,null,null,null,null,3,4]}},dates);
assert.equal(r.mean,null);assert.equal(ctx.heatmapScore(4,r.mean,r.sd),null);
assert.equal(r.latestIndex,6);
// Missing year-over-year bases leave three identical benchmark readings.
const flat=ctx.heatmapSeries({rates:{year:[null,1.9,1.9,1.9,null,1.9,null]}},["2016-01","2017-01","2018-01","2019-01","2020-01",...dates.slice(5)]);
assert.equal(flat.sd,0,"Constant year-over-year benchmark has zero spread");
assert.equal(ctx.heatmapColor(ctx.heatmapScore(flat.values[5],flat.mean,flat.sd)),ctx.heatmapColor(0),"Matching inflation stays neutral");
assert.equal(ctx.heatmapColor(ctx.heatmapScore(flat.values[6],flat.mean,flat.sd)),"transparent");
assert.equal(ctx.heatmapScore(1,1,0),0);
assert.equal(ctx.heatmapScore(2,1,0),Infinity);
assert.equal(ctx.heatmapScore(0,1,0),-Infinity);
assert.equal(ctx.heatmapRowRate(multi,true),"monthly");
assert.equal(ctx.heatmapRowRate({...multi,frequency:"Quarterly"},true),"heatmap");
assert.equal(ctx.heatmapRowRate({rates:{reported:[4],monthly:[3]}},true),"heatmap");
assert.equal(ctx.heatmapRowRate(multi,false),"heatmap");
const breadth={measure_type:"breadth",rates:{reported:[null,4,null,2],monthly:[null,40,null,20]}};
assert.equal(ctx.heatmapRowRate(breadth,true),"monthly");
assert.equal(ctx.heatmapSeries(breadth,dates,"monthly").mean,30);
assert.equal(ctx.heatmapSeries(breadth,dates,"heatmap").mean,3);
const compact={rates:{year:[],monthly:[]},heatmap_monthly:{mean:.25,sd:.3,latestIndex:5,points:[[5,.1]]}};
assert.equal(ctx.heatmapRowRate(compact,true),"monthly");
assert.equal(ctx.heatmapSeries(compact,dates,"monthly").values[5],.1);
// Test the packer independently of the release's oil archive.
const stage=fs.readFileSync(path.join(__dirname,"../../tools/stage-genie-tools.mjs"),"utf8");
vm.runInContext(stage.match(/^function oilHistory\([\s\S]*?^}/m)[0],ctx);
const calendar=Array.from({length:18},(_,i)=>new Date(Date.UTC(2024,i,1)).toISOString().slice(0,7));
const oil={
  heatmap_preview:{currentValue:87,latestIndex:17,points:[[16,80],[17,84]]},
  heatmap_monthly:{currentValue:5,latestIndex:17,points:[[17,5]]}
};
const history=ctx.oilHistory(calendar,{
  "2024-01":80,"2024-02":84,"2024-04":70,"2024-05":0,"2024-06":72,
  "2024-07":73,"2025-06":85
},oil);
assert.deepEqual(history.heatmap.slice(0,7),[80,84,null,70,0,72,null]);
assert.deepEqual(history.monthly.slice(0,7),[null,5,null,null,-100,null,null]);
assert.deepEqual(history.heatmap.slice(-2),[80,84],"Keep the packaged monthly averages");
assert.deepEqual(history.monthly.slice(-2),[null,5],"Do not fill gaps in the preview");
assert.equal(ctx.heatmapCurrent({...oil.heatmap_preview,values:history.heatmap}),87);
assert.equal(ctx.heatmapCurrent({...oil.heatmap_monthly,values:history.monthly}),5);

ctx.sourceReleaseKey=s=>s.source;
ctx.matchingRelease=(key,items,data)=>data.source_releases[key];
ctx.observationLabel=s=>s.source_as_of;
const releases=ctx.heatmapByRelease([
  {series:{id:"unknown",through:"2026-12"}},
  {series:{id:"later_period",through:"2026-11",source_release_date:"2026-12-04"}},
  {series:{id:"earlier_period",source:"provider",through:"2026-10"}},
  {series:{id:"same_day",through:"2026-11"}},
  {series:{id:"mismatch",through:"2026-11",source:"other"}}
],{series_releases:{same_day:{period:"2026-11",date:"2026-12-04"}},
   source_releases:{provider:{period:"2026-10",date:"2026-12-09"},other:{period:"2026-09",date:"2026-12-15"}}});
assert.deepEqual(Array.from(releases,g=>g.group),["2026-12-09","2026-12-04","Release date unavailable"]);
assert.deepEqual(Array.from(releases.flatMap(g=>g.rows),r=>r.series.id),["earlier_period","later_period","same_day","unknown","mismatch"]);
const rank = (id, value, sd) => ({id, stats:{values:[value], latestIndex:0, mean:0, sd}});
const spot=rank("spot",70,1);
spot.stats.currentValue=85;
assert.equal(ctx.rankHeatmapRows([rank("other",80,1),spot])[0].id,"spot");
spot.stats.currentValue=null;
assert.equal(ctx.heatmapCurrent(spot.stats),null,"A missing monthly comparison must stay blank");
const ranked = ctx.rankHeatmapRows([rank("missing",10,null),rank("above",6,2),rank("below",-8,2),rank("constant above",1,0),rank("constant below",-1,0),rank("equal",0,1)]);
assert.deepEqual(Array.from(ranked,row=>row.id),["constant above","above","equal","below","constant below","missing"]);
assert.ok(ranked.every(row=>row.depth===0 && row.parent===null));
assert.equal(ctx.heatmapColor(null),"transparent");
assert.equal(ctx.heatmapColor(0),"rgb(247, 248, 247)");
assert.equal(ctx.heatmapColor(Infinity),"rgb(177, 66, 68)");
assert.equal(ctx.heatmapColor(-Infinity),"rgb(45, 110, 163)");
const warm=[2,3,4,6,9,13].map(z=>ctx.heatmapColor(z));
assert.equal(new Set(warm).size,warm.length,"Elevated readings must not share one clipped color");
const green=rgb=>Number(rgb.split(",")[1]);
for(let i=1;i<warm.length;i++) assert.ok(green(warm[i])<green(warm[i-1]),"Darker reds must preserve deviation ordering");
assert.notEqual(ctx.heatmapColor(-3),ctx.heatmapColor(-9));
const legend=ctx.heatmapLegendGradient();
assert.ok(legend.startsWith("linear-gradient(to right, "+ctx.heatmapColor(-9)+" 0%"));
assert.ok(legend.includes(ctx.heatmapColor(0)+" 50%"));
assert.ok(legend.endsWith(ctx.heatmapColor(9)+" 100%)"));
for(const score of [-6,-3,3,6]) assert.ok(legend.includes(ctx.heatmapColor(score)+" "+((score+9)/18*100)+"%"));
assert.equal(ctx.heatmapTextColor("transparent"),"#243640");
const luminance=rgb=>{
  const c=rgb.map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;});
  return c[0]*.2126+c[1]*.7152+c[2]*.0722;
};
for(const z of [-Infinity,-13,-9,-6,-3,0,3,6,9,13,Infinity]){
  const bg=ctx.heatmapColor(z),fg=ctx.heatmapTextColor(bg),
    a=luminance(bg.match(/\d+/g).map(Number)),
    b=luminance(fg.slice(1).match(/../g).map(v=>parseInt(v,16)));
  assert.ok((Math.max(a,b)+.05)/(Math.min(a,b)+.05)>=4.5,"Readable text at score "+z);
}
const controls = {
  "inflation-measure":{value:"core"},
  "heatmap-importance":{value:"1"},
  "inflation-nowcast-measures":{textContent:JSON.stringify({
    headline:{forecast_importance:{"3":{headline:10}}},
    core:{forecast_importance:{"3":{core:10}}},
  })},
};
ctx.$=id=>controls[id];
const importanceRows=(...ids)=>ids.map(id=>({series:{id}}));
assert.equal(ctx.heatmapImportance(importanceRows("headline","core")).totals.get("core"),1);
controls["inflation-measure"].value="headline";
assert.equal(ctx.heatmapImportance(importanceRows("headline","core")).totals.get("headline"),1);
delete controls["inflation-nowcast-measures"];
ctx.document={querySelectorAll:()=>[
  {indicatorWeights:{hidden:99,a:1}},
  {indicatorWeights:{b:1}},
]};
controls["heatmap-importance"].value="average";
assert.deepEqual(Array.from(ctx.heatmapImportance(importanceRows("a","b")).totals,entry=>Array.from(entry)),[["a",.5],["b",.5]]);
ctx.manufacturingBasis="real";
ctx.manufacturingVariant=()=>"nominal_manufacturing_orders";
ctx.data={series:[]};
ctx.document={querySelectorAll:()=>[{indicatorWeights:{nominal_manufacturing_orders:1}}]};
assert.equal(ctx.heatmapImportance([{series:{id:"real_manufacturing_orders",price_basis:"real"}}])
  .totals.get("real_manufacturing_orders"),1);
const data=JSON.parse(fs.readFileSync(path.join(__dirname,"../../data.json"),"utf8"));
assert.equal(data.dates.slice(-12).length,12);
for(const series of data.series){
  const stats=ctx.heatmapSeries(series,data.dates);
  if(stats.mean!==null) assert.ok(Number.isFinite(stats.sd),series.id);
  assert.equal(stats.values.length,data.dates.length,series.id);
  if(stats.latestIndex>=0) assert.ok(Number.isFinite(stats.values[stats.latestIndex]),series.id);
}
assert.equal(ctx.heatmapSeries(data.series.find(s=>s.id==="exp_ny_5"),data.dates).mean,null);
const headline=ctx.heatmapSeries(data.series.find(s=>s.id==="headline"),data.dates);
assert.ok(new Set(headline.values.slice(-12).filter(Number.isFinite).map(v=>ctx.heatmapColor(ctx.heatmapScore(v,headline.mean,headline.sd)))).size>=4,"Headline PCE must show month-to-month color differences");
console.log("Heat map: fixed 2016–19 baseline, sample SD, colors, missing months, reported units and all live measures passed.");

for(const id of ["gdp_prices","domestic_purchases_prices","exp_spf_pce_next","exp_spf_core_pce_next","exp_cleveland_1","exp_cleveland_5","exp_cleveland_10"]){
  const item=data.series.find(s=>s.id===id), stats=ctx.heatmapSeries(item,data.dates);
  assert.ok(item,id+" must be present");
  assert.equal(stats.n,item.frequency==="Quarterly"?16:48,id+" pre-pandemic observation count");
  assert.ok(Number.isFinite(stats.mean)&&Number.isFinite(stats.sd),id+" benchmark and colors");
  assert.equal(stats.latestIndex,data.dates.indexOf(item.through),id+" current date");
  if(item.rates.reported) for(const rate of ["monthly","three","six","year"])
    assert.equal(ctx.heatmapSeries(item,data.dates,rate).mean,stats.mean,id+" keeps its forecast horizon");
}


const hierarchy=ctx.heatmapHierarchy(["real_pce","real_services","real_durables","real_goods","real_nondurables","real_retail"].map(id=>({id})));
assert.equal(JSON.stringify(hierarchy.map(r=>[r.series.id,r.depth])),JSON.stringify([["real_pce",0],["real_services",1],["real_goods",1],["real_durables",2],["real_nondurables",2],["real_retail",0]]));
assert.equal(ctx.heatmapHierarchy([{id:"cpi_rent"}])[0].depth,0,"Do not indent beneath a parent that is absent from the group");
const shelter=ctx.heatmapHierarchy(["cpi_oer","cpi_shelter","cpi_rent"].map(id=>({id})));
assert.equal(shelter[0].series.id,"cpi_shelter");assert.equal(shelter[1].depth,1);assert.equal(shelter[2].depth,1);
const productivity=ctx.heatmapHierarchy([{id:"tfp"},{id:"tfp_util"}]);
assert.ok(productivity.every(r=>r.depth===0),"Utilization adjustment is a variant, not an accounting subcomponent");
for(const file of ["data.json","spending-data.json"]){
 const live=JSON.parse(fs.readFileSync(path.join(__dirname,"../..",file),"utf8")),rows=ctx.heatmapHierarchy(live.series);
 assert.equal(rows.length,live.series.length);assert.equal(new Set(rows.map(r=>r.series.id)).size,live.series.length);
 for(const row of rows.filter(r=>r.parent))assert.ok(rows.findIndex(r=>r.series.id===row.parent)<rows.indexOf(row));
}
ctx.isLaborView=()=>false;ctx.displaySeriesName=s=>s.name || s.id;
assert.equal(ctx.heatmapSeriesName({id:'real_equipment'},'real_business'),'Equipment');
assert.equal(ctx.heatmapSeriesName({id:'productivity_nonfarm'},null),'Nonfarm business');
assert.equal(ctx.heatmapSeriesName({id:'real_durable_orders',price_basis:'PPI-adjusted estimate'},'real_manufacturing_orders'),'Durable goods');
assert.equal(ctx.heatmapSeriesName({id:'real_core_capital_shipments',price_basis:'PPI-adjusted estimate'},'real_durable_shipments'),'Nondefense capital ex aircraft');
assert.equal(ctx.heatmapSeriesName({id:'real_durable_orders',name:'Orders · Durable goods',price_basis:'PPI-adjusted estimate'},null),'Orders · Durable goods','Keep context when the parent is absent');
const activity=JSON.parse(fs.readFileSync(path.join(__dirname,'../../spending-data.json'),'utf8'));
const grouped=ctx.heatmapGroups(activity.groups);
const housing=ctx.heatmapGroupLabels('Housing investment',true);
assert.equal(housing.family,ctx.heatmapGroupLabels('Housing investment · Prices & financing',true).family);
assert.equal(housing.title,'Residential investment & construction');
assert.equal(ctx.heatmapGroupLabels('Businesses · Industrial production',true).family,'Businesses');
assert.equal(ctx.heatmapGroupLabels('Businesses · Industrial production',true).title,'Industrial production');
assert.equal(ctx.heatmapGroupLabels('PCE · Prices',false).title,'PCE · Prices','Other dashboard headings stay unchanged');
assert.equal(ctx.heatmapGroupLabels('Wages · Employment cost index',true).family,'Wages');
assert.equal(ctx.heatmapGroupLabels('Employment · Payroll levels',true).title,'Payroll levels');
assert.equal(ctx.heatmapGroupLabels('Flows · JOLTS rates',true).family,'Job flows');
assert.deepEqual(Array.from(grouped.flatMap(g=>g[1])).sort(),activity.groups.flatMap(g=>g[1]).sort(),'Short headings preserve every series exactly once');
assert.ok(grouped.some(g=>g[0]==='Businesses · Labor productivity (BLS)'));
assert.ok(grouped.some(g=>g[0]==='Businesses · Total factor productivity (SF Fed)'));

// Each fitted model contributes equally, regardless of its raw units.
const weights=ctx.averageImportance([{x:3,y:1},{y:100,z:0},null,{}],new Map([["x","x"],["y","y"],["z","z"]]));
assert.equal(weights.count,2);
assert.equal(weights.totals.get("x"),.375);
assert.equal(weights.totals.get("y"),.625);
assert.equal(weights.totals.has("z"),false);
// The nowcast includes consensus even though only GDPNow has a heat map row.
const nowcast=ctx.averageImportance([{gdpnow_atlanta:69,consensus:31}],new Map([["gdpnow_atlanta","gdpnow_atlanta"]]),"0");
assert.equal(nowcast.totals.get("gdpnow_atlanta"),.69);
// Filtering can remove all weighted rows without unloading the selected model.
const wages=new Map([["wage","wage"]]);
const models=[{wage:2},{unrate:1,wage:0},null];
const filtered=ctx.averageImportance(models,wages,"1");
assert.equal(filtered.available,true);
assert.equal(filtered.count,0);
assert.equal(filtered.totals.size,0);
assert.equal(ctx.averageImportance(models,wages,"2").available,false);
assert.equal(ctx.averageImportance([{},null],wages).available,false);
assert.equal(ctx.averageImportance(models,wages).totals.get("wage"),1);
const gdpQuarter={frequency:"Quarterly",source_period:"2026 Q3"};
assert.equal(ctx.heatmapPeriod(gdpQuarter,"2026-09",true,2.3),"2026 Q3");
assert.equal(ctx.heatmapPeriod(gdpQuarter,"2026-06",false,0),"2026 Q2");

const market={source_as_of:"2026-12-18",horizon:"Average inflation over next 5 years"};
assert.equal(ctx.heatmapMarketRateLabel(market,"2026-12"),"Monthly average through 2026-12-18 · "+market.horizon);
for (const date of ["2026-11",undefined])
  assert.equal(ctx.heatmapMarketRateLabel(market,date),"Monthly average · "+market.horizon);

// Every monthly payroll change has the same parent as its industry level.
const payroll=JSON.parse(fs.readFileSync(path.join(__dirname,"../../labor-data.json"),"utf8")).series
  .filter(s=>s.group==="Employment · Monthly job changes" && s.id.endsWith("_change"));
const changeParents=new Map(ctx.heatmapHierarchy(payroll).map(r=>[r.series.id,r.parent]));
for (const [parent,children] of Object.entries({
  payems:["uspriv","usgovt"],uspriv:["usmine","usinfo","usfire","usserv","usehs"],
  usehs:["ces6562000001","ces6561000001"],usgovt:["ces9091000001","ces9092000001","ces9093000001"]
})) for (const id of children) assert.equal(changeParents.get(id+"_change"),parent+"_change",id);

// Native focus may land underneath either sticky heading. Scroll only enough to reveal the cell.
vm.runInContext(source.slice(source.indexOf("function revealHeatmapCell("),source.indexOf("function focusHeatmapCell(")),ctx);
ctx.$=()=>({querySelector:()=>({getBoundingClientRect:()=>({right:159,bottom:200})})});
const scroller={scrollLeft:552,scrollTop:319,scrollHeight:3000,clientHeight:560};
const reveal=(left,top,name=false)=>ctx.revealHeatmapCell({classList:{contains:key=>name && key==="measure-name"},
  closest:()=>scroller,getBoundingClientRect:()=>({left,top})});
reveal(110,160.5);
assert.deepEqual([scroller.scrollLeft,scroller.scrollTop],[503,279]);
reveal(210,275);
assert.deepEqual([scroller.scrollLeft,scroller.scrollTop],[503,279]);
reveal(0,138,true);
assert.deepEqual([scroller.scrollLeft,scroller.scrollTop],[503,217],"Opening the next definition reveals its row without moving the timeline");
