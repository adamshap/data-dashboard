"use strict";
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const root=path.join(__dirname,'../..'),source=fs.readFileSync(path.join(root,'app.js'),'utf8');
const hundredths=new Intl.NumberFormat('en-US',{minimumFractionDigits:2,maximumFractionDigits:2,useGrouping:false,signDisplay:'negative'});
let monthlySeries=0;
for(const [file,laborView,spendingView] of [['data.json',false,false],['spending-data.json',false,true],['labor-data.json',true,false]]){
 const data=JSON.parse(fs.readFileSync(path.join(root,file),'utf8'));
 const ctx=vm.createContext({data,laborView,spendingView,selected:[],chartRates:{},chartAxes:{},$:()=>({value:'series'})});
 const display=source.slice(source.indexOf('const tenthDisplay ='),source.indexOf('function stockCloseDates('));
 vm.runInContext(display+'\nthis.showValue=format;',ctx);
 assert.deepEqual([59.30,60.27,0.56,-0.01,-1.25,null].map(ctx.showValue),['59.3','60.3','0.6','0.0','-1.3','—']);
 assert.deepEqual([.175,-.025,-.001,0,.2,null].map(v=>ctx.showValue(v,"monthly")),['0.18','-0.03','0.00','0.00','0.20','—']);
 vm.runInContext(source.slice(source.indexOf('function hasReportedMeasures()'),source.indexOf('function latest()'))+source.slice(source.indexOf('function tooltipSeriesName('),source.indexOf('function draw(')),ctx);
 if(file==='data.json'){
  const unit='Index (1982-84 = 100)';
  for(const [id,raw,levelUnit] of [['cpi',271.903,'Index'],['cpi_detail_sa0',271.903,unit],['cpi_detail_sa0l1e',278.648,unit]]){
   const levels=id==='cpi'?{normalizationLevels:[raw]}:{measure_type:'cpi_detail',level_unit:levelUnit,levels:[raw]};
   const series={id,name:id,rates:{year:[4.25]},...levels};
   ctx.data={series:[series]};
   ctx.chartRates[id]='level';
   const point={dataset:{seriesId:id,unit:levelUnit},raw};
   assert.equal(ctx.chartTooltipEntry(point,'series').reading,raw+' '+levelUnit,id+' July 2021 index');
   assert.equal(ctx.chartTooltipEntry({...point,raw:null},'series').reading,'—');
   ctx.chartRates[id]='year';
   assert.equal(ctx.chartTooltipEntry({dataset:{seriesId:id,unit:'percent'},raw:4.25},'series').reading,'4.3% · y/y');
   delete ctx.chartRates[id];
  }
  const units={thousands:"12k",millions:"12.0 mn",home_sales_millions:"12.0 mn",count:"12",
   usd_billions_saar:"$12.0 bn",real_billions:"$12.0 bn",real_trillions:"$12.0 tn",usd_millions:"$12.0 mn",
   dollars:"$12",usd_weekly:"$12/wk",usd_hourly:"$12.0/hr",price_index:"12.0 index",temperature:"12.0°C",
   years:"12.0 yr",months:"12.0 mo",days:"12 days",million_miles:"12.0 mn mi",percent:"12.0%",pp:"12.0 pp"};
  for(const [unit,expected] of Object.entries(units)){
    const series={name:unit,id:"sample",measure_type:"published_finance",unit,rates:{reported:[12]}};
    ctx.data={series:[series]};
    assert.equal(ctx.chartTooltipEntry({dataset:{seriesId:"sample",unit},raw:12},"series").reading,expected,unit);
    assert.equal(ctx.chartTooltipEntry({dataset:{seriesId:"sample",unit},raw:null},"series").reading,"—",unit);
  }
  ctx.data=data;
 }
 for(const s of data.series){
  ctx.selected=[s.id];
  if(ctx.hasSeriesRates(s) && !ctx.isBreadthRate(s) && s.rates.monthly?.some(Number.isFinite)){
   ctx.chartRates[s.id]='monthly';
   const raw=s.rates.monthly.findLast(Number.isFinite);
   const point={raw,dataIndex:0,dataset:{seriesId:s.id,yAxisID:'y',rawValues:[raw],unit:s.unit}};
   const reading=hundredths.format(raw)+(s.unit==='pp'?' pp':'%');
   assert.equal(ctx.chartTooltipEntry(point,'series',true).reading,reading,s.id+' m/m tooltip');
   for(const width of [320,390,1280])
    assert.ok(ctx.chartTooltipLines(point,'series',width).join(' ').includes(reading),s.id+' m/m chart hover');
   delete ctx.chartRates[s.id];
   monthlySeries++;
  }
  const rate=ctx.selectedSeriesRate(s,'series'),raw=ctx.valuesFor(s,rate)?.findLast(Number.isFinite);
  if(!Number.isFinite(raw))continue;
  const c={raw,dataIndex:0,dataset:{seriesId:s.id,yAxisID:'y',rawValues:[raw],label:s.name+' (right axis) · a deliberately long definition',unit:s.unit}};
  for(const width of [320,390,1280]){
   const lines=ctx.chartTooltipLines(c,'series',width);
   const original=ctx.chartTooltipEntry(c,'series').name;
   const compact=ctx.mobileHoverName(original);
   assert.ok(compact && compact.length<=24,s.id+' fits the mobile hover label limit');
   assert.ok(lines.length<=2,s.id+' tooltip stays within two lines');
   assert.ok(lines.every(line=>!line.includes('right axis') && !line.includes('deliberately')),s.id+' omits repeated chart metadata');
   assert.ok(lines[0].length<=(width<=640?30:46),s.id+' label fits');
   if(s.id==='vacancy_unemployment')assert.equal(lines.join(' '),'V/U: '+ctx.showValue(raw));
  }
 }
}
{
 const ctx=vm.createContext({window:{innerWidth:390},$:()=>null});
 vm.runInContext(source.slice(source.indexOf("function mobileHoverName("),source.indexOf("function showGenieTooltip(")),ctx);
 assert.equal(ctx.compactHoverReading("321.1 Index (1982-84 = 100)"),"321.1 (1982–84=100)");
 assert.equal(ctx.compactHoverReading("123 Index (DECEMBER 1997 = 100)"),"123 (Dec 1997=100)");
 assert.equal(ctx.compactHoverReading("2411.2 bn chained 2017 $, SAAR"),"2411.2 ch. 2017 $bn SAAR");
 assert.equal(ctx.compactHoverReading("18.37 Dollars per Hour"),"18.37 $/hr");
 assert.equal(ctx.compactHoverReading("1.75 pp · m/m"),"1.75 pp · m/m");
 for(const [seriesId,months] of [["wgt_data_chart2_overall_median",3],["wgt_alternative_wgt_female",3],["wgt_sex_female",12]]){
  const wageHorizon=months+"-month moving average · 12-month wage change";
  const e={name:"Atlanta tracker · Female"};
  assert.equal(ctx.mobileHoverRows([e],[{dataset:{seriesId,wageHorizon}}]),"Atlanta wages · "+months+"m avg");
  assert.equal(e.shortName,"Female");
 }
 const points=[{dataset:{seriesId:"a"}},{dataset:{seriesId:"b"}}];
 const entries=["A very long name A with the same suffix","A very long name B with the same suffix"].map(name=>({name}));
 ctx.mobileHoverRows(entries,points);
 assert.notEqual(...entries.map(e=>e.shortName||e.name),"Long labels with distinct middle terms stay distinguishable");
 assert.ok(entries.every(e=>e.shortName.length<=24));
 assert.ok(entries[0].shortName.includes("A with") && entries[1].shortName.includes("B with"));
 const repeated=["mcgtotl1eq00","mcntotl1eq00"].map(code=>({dataset:{seriesId:"bea_qty_"+code+"_a"}}));
 for(const mobile of [true,false]){
  const equal=repeated.map(()=>({name:"Depreciation of Fixed Assets and Consumer Durable Goods · Equipment · BEA quantity index · annual"}));
  ctx.mobileHoverRows(equal,repeated,mobile);
  assert.notEqual(equal[0].shortName,equal[1].shortName);
  assert.ok(equal.every(e=>e.shortName.length<=(mobile ? 24 : 46)));
 }
 assert.equal(ctx.mobileHoverName("PCE ex health care & housing"),"PCE ex health & housing");
 const long="Real nonresidential fixed investment";
 const callbacks={title:()=>"September 2026",label:()=>[long,"X  2.3%","Y  −3.1 pp"]};
 ctx.tightenCanvasHover({options:{plugins:{tooltip:{callbacks}}}});
 const point={dataset:{label:long}};
 assert.equal(callbacks.title([]),"Sep 2026");
 assert.deepEqual(callbacks.label(point),[ctx.mobileHoverName(long),"X  2.3%","Y  −3.1 pp"]);
 ctx.window.innerWidth=1280;
 assert.equal(callbacks.title([]),"September 2026");
 assert.deepEqual(callbacks.label(point),[long,"X  2.3%","Y  −3.1 pp"]);
}
{
 const total={id:"timing_cpisupercore_total",family:"CPI",timing_scope:"cpiSupercore",rates:{reported:[null,null,3]}};
 const bar={...total,id:"timing_cpisupercore_1",contribution_scope:"timing_cpiSupercore",rates:{reported:[null,null,.5]}};
 const groups=["sam2","setd","other"].map((id,i)=>({id,contribution_scope:"cpiSupercore",contribution_group:id,
   rates:{year:[[1.066063,.204716,1.566378][i],i===2?null:1,2]}}));
 const data={series:[total,bar,...groups]};
 const ctx=vm.createContext({data,chartGenie:true,spendingView:false,laborView:false,selected:[total.id],chartRates:{},chartAxes:{}});
 const section=(start,end)=>source.slice(source.indexOf(start),source.indexOf(end));
 vm.runInContext(section("function hasReportedMeasures()","function latest()")+
   section("const contributionBreakdowns=","function resetReopenedContributionColors(")+
   section("function timingAnnualIds(","function chartDataset(")+
   section("const tenthDisplay =","function stockCloseDates(")+
   section("function tooltipSeriesName(","function chartTooltipLines("),ctx);
 assert.deepEqual(Array.from(ctx.timingHistoryIds(ctx.selected,data.series)),[total.id,"sam2","setd","other"]);
 const values=ctx.valuesFor(total,"reported");
 assert.ok(Math.abs(values[0]-2.837157)<1e-10);
 assert.deepEqual(values.slice(1),[null,3]);
 assert.deepEqual(total.rates.reported,[null,null,3]);
 assert.deepEqual(ctx.valuesFor(bar,"reported"),[null,null,.5]);
 const dataset={seriesId:total.id,rawValues:values,incompleteTiming:[true],contributionTooltip:{name:"Supercore CPI",period:"y/y"}};
 assert.equal(ctx.chartTooltipEntry({dataset,raw:values[0],dataIndex:0},"reported",true).reading,"2.84%");
}
assert.ok(monthlySeries>0);
console.log('Compact tooltips retain distinct labels and dates. Verified m/m precision for '+monthlySeries+' series.');
