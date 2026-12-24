"use strict";
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const root=path.join(__dirname,'../..'),source=fs.readFileSync(path.join(root,'app.js'),'utf8'),ctx=vm.createContext({});
vm.runInContext(source.slice(source.indexOf('function chartContextNote('),source.indexOf('function renderSources(')),ctx);
vm.runInContext(source.slice(source.indexOf('const providerWebsites ='),source.indexOf('function sourceDisplayName(')),ctx);
const sticky={id:"sticky_cpi",source:"Atlanta Fed",definition:"Sticky price CPI"};
const previous={source_releases:{"Atlanta Fed":{url:"https://www.atlantafed.org/data/research-data"}}};
assert.equal(ctx.seriesSourceWebsite(sticky,previous),"https://www.atlantafed.org/en/research-and-data/data/sticky-price-cpi");
assert.equal(ctx.seriesSourceWebsite({id:"test",source:"Provider",definition:"See https://example.org/data."},{}),"https://example.org/data");
assert.equal(ctx.seriesSourceWebsite({id:"test",source:"Provider"},{}),null);
vm.runInContext(source.slice(source.indexOf("const housingLevelSeries="),source.indexOf("let spendingPricePairCache"))+
  source.slice(source.indexOf("function briefSeriesDefinition("),source.indexOf("function closeDefinitions(")),ctx);
const spending=JSON.parse(fs.readFileSync(path.join(root,'spending-data.json'),'utf8'));
const rows=new Map(spending.series.map(s=>[s.id,s]));
const brief=(id,rate)=>ctx.briefSeriesDefinition(rows.get(id),rate);
assert.match(brief('real_gdp_gdi_average'),/real gross domestic product.*real gross domestic income/i);
assert.match(brief('real_manufacturing_trade_sales'),/^St\. Louis Fed .*manufacturing, wholesale and retail sales series\.$/);
for (const id of ['housing_starts','housing_permits','housing_under_construction','housing_completions','new_home_sales']) {
  assert.match(brief(id,'heatmap'),/year-over-year growth/,id);
  assert.match(brief(id,'monthly'),/month-over-month growth/,id);
  assert.ok(brief(id,'monthly').toLowerCase().includes(rows.get(id).level_unit.toLowerCase()),id);
}
assert.match(brief('real_residential','monthly'),/year-over-year growth/,'Residential investment stays quarterly');
const fred='https://fred.stlouisfed.org/series/';
const checkSource=(id,code)=>assert.equal(ctx.seriesSourceWebsite(rows.get(id),spending),fred+code,id);
for(const [id,series] of Object.entries({ismi:'headline_pce',ismi_core_pce:'core_pce',ismi_cpi:'headline_cpi',ismi_core_cpi:'core_cpi'}))
  assert.equal(ctx.seriesSourceWebsite({id},{}),'https://econheatmap.org/ismi/?series='+series);
for(const category of ['supply','demand','ambiguous']) for(const basket of ['headline','core'])
  for(const [rate,freq] of [['monthly','monthly'],['heatmap','yearly'],['year','yearly']])
    assert.equal(ctx.seriesSourceWebsite({id:category+'_'+basket+'_pce'},{},rate),
      'https://econheatmap.org/supply-demand/?series='+basket+'&frequency='+freq);
checkSource('productivity_nonfarm','OPHNFB');
checkSource('productivity_business','OPHPBS');
checkSource('productivity_manufacturing','OPHMFG');
checkSource('real_manufacturing_trade_sales','CMRMTSPL');
for (const [measure,code,ppi] of [
  ['manufacturing_shipments','AMTMVS','WPSFD49207'],['manufacturing_orders','AMTMNO','WPSFD49207'],
  ['durable_shipments','AMDMVS','WPSFD4131'],['durable_orders','DGORDER','WPSFD4131'],
  ['ex_transport_orders','ADXTNO','WPSFD4131'],['core_capital_shipments','ANXAVS','WPSFD41312'],
  ['core_capital_orders','ANDENO','WPSFD41312']
]) {
  checkSource('nominal_'+measure,code);
  checkSource('real_'+measure,code);
  assert.equal(ctx.fredSeriesUrl(rows.get('real_'+measure).deflator_code),fred+ppi,measure);
}
assert.equal(ctx.seriesSourceWebsite(rows.get('nominal_pce'),spending),'https://www.bea.gov/data/consumer-spending/main');
const prices=JSON.parse(fs.readFileSync(path.join(root,'data.json'),'utf8'));
const priceRow=id=>prices.series.find(s=>s.id===id);
for (const [id,key] of [
  ['headline','BEA'],['pce_breadth_raw_ge3','BEA'],['pce_nonhousing_services','BEA nonhousing services'],
  ['pce_ex_food_energy_housing','BEA nonhousing services'],['cpi_breadth_raw_ge3','BLS · CPI breadth'],
  ['cpi_breadth_weighted_lt0','BLS · CPI breadth']
]) for (const rate of ['heatmap','monthly']) {
  const link=ctx.heatmapDefinitionSource(priceRow(id),prices,rate);
  assert.equal(link,prices.sources[key],id);
  assert.doesNotMatch(link,/news\/schedule|CPIAUCSL/);
}
assert.equal(ctx.heatmapDefinitionSource(priceRow('cpi'),prices,'monthly'),fred+'CPIAUCSL');
for (const id of ['exp_market_1','exp_market_5','exp_market_10','exp_market_5_5'])
  assert.match(ctx.briefSeriesDefinition(priceRow(id)),/inflation compensation.*risk and liquidity/i,id);
const labor=JSON.parse(fs.readFileSync(path.join(root,'labor-data.json'),'utf8'));
for (const [id,stat] of [
  ['wgt_data_overall_job_switcher','3-month moving average of the median'],
  ['wgt_job_switcher_job_switcher','12-month moving average of the median'],
  ['wgt_data_chart2_overall_mean','3-month moving average of the mean'],
  ['wgt_data_chart2_overall_25th_percentile','3-month moving average of the 25th percentile'],
  ['wgt_data_overall_overall_25_20_trimmed_mean','3-month moving average of the 25/20 trimmed mean']
]) assert.ok(ctx.briefSeriesDefinition(labor.series.find(s=>s.id===id)).includes(stat),id);
const raw='Supply/demand series are contributions, in percentage points. Their 3- and 6-month views are unavailable. CPI gaps reflect missing BLS October 2025 data. Quarterly view; incomplete quarters omitted.';
const condensed=ctx.chartContextNote(raw);
assert.ok(!condensed.includes('contributions, in percentage points'));
for(const fragment of ['unavailable','CPI gaps','incomplete quarters']) assert.ok(condensed.includes(fragment),'Keep chart-specific exceptions');
assert.ok(raw.includes('contributions, in percentage points'),'Condensing the panel does not mutate the complete export note');
for(const file of ['chart-genie.html']) {
 const html=fs.readFileSync(path.join(root,file),'utf8'),panel=html.slice(html.indexOf('<details class="sources">'),html.indexOf('</details>',html.indexOf('<details class="sources">')));
 assert.ok(panel.includes('Sources &amp; notes'));
 assert.ok(!html.includes('class="chart-notes"') && !html.includes('class="source-credits"'),'One disclosure replaces the three overlapping controls');
 assert.equal((panel.match(/<details\b/g)||[]).length,1,'No nested source/credit disclosures');
 assert.equal((html.match(/id="chart-note"/g)||[]).length,1);
 assert.ok(panel.includes('id="chart-note" hidden'),'Complete export notes stay separate from the condensed visible text');
 const entries=Array.from(panel.matchAll(/<p\b[^>]*data-source-series="([^"]+)"[^>]*>([\s\S]*?)<\/p>/g)),seen=new Set();
 for(const [,ids,body] of entries) {const key=ids+' '+body.replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim();assert.ok(!seen.has(key),'Remove duplicate source entries');seen.add(key);}
}
const inflation=fs.readFileSync(path.join(root,'chart-genie.html'),'utf8');
for(const required of ['Lansing and Shapiro (2026)','Mahedy and Shapiro (2017)','CC BY-SA 4.0','FRBNY disclaims','not official estimates']) assert.ok(inflation.includes(required),'Retain attribution: '+required);
const activity=fs.readFileSync(path.join(root,'chart-genie.html'),'utf8');
assert.ok(activity.includes('Buckman, Shapiro, Sudhof and Wilson (2020)'));
assert.ok(activity.includes('University of Michigan Surveys of Consumers'));
assert.ok(source.includes('Data © ADP; noncommercial informational use.'));
console.log('One selected-series Sources & notes disclosure retains attributions and chart-specific exceptions, removes duplicates, and preserves full PNG notes.');
