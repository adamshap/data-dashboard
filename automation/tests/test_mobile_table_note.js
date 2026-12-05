"use strict";
const assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm"),path=require("node:path");
const source=fs.readFileSync(path.join(__dirname,"../../app.js"),"utf8");
const context=vm.createContext({horizons:["monthly","annualized","three","six","year"]});
vm.runInContext(source.slice(source.indexOf("function isLaborView("),source.indexOf("function isEmploymentCount("))+
  source.slice(source.indexOf("function isIndexMeasure("),source.indexOf("function seriesAxis("))+
  source.slice(source.indexOf("function compactTableNote("),source.indexOf("function responsiveTickLimit(")),context);
const dates=["2026-10"], pce={through:dates[0],rates:{monthly:[.3],annualized:[3.6],three:[3.5],six:[3.4],year:[3.2]}};
const note=(items,rate)=>context.compactTableNote(items,rate,dates);
assert.equal(note([pce],"year"),"12-month percentage changes.");
assert.equal(note([pce],"monthly"),"Monthly percentage changes. Seasonally adjusted.");
assert.equal(note([pce],"three"),"3-month annualized percentage changes. Seasonally adjusted.");
const cpi={...pce,source:"BLS via FRED"},ppi={...pce,source:"BLS · Producer prices"};
assert.equal(note([cpi,ppi],"year"),"12-month percentage changes. BLS CPI and PPI use unadjusted indexes.");
assert.ok(!/monthly|annualized|ISMI|expectations/i.test(note([cpi,ppi],"year")));
const imports={...pce,seasonal_adjustment:"NSA"};
assert.equal(note([imports],"monthly"),"Monthly percentage changes. Not seasonally adjusted.");
assert.ok(note([pce,imports],"three").includes("NSA series are unadjusted; other changes are seasonally adjusted."));
const ismi={through:dates[0],measure_type:"momentum",unit:"share",rates:{reported:[-.085]}},
  survey={through:dates[0],measure_type:"expectation",rates:{reported:[3.9]}},
  trend={...survey,measure_type:"trend"};
assert.equal(note([ismi],"index"),"ISMI uses shares on the right axis.");
assert.equal(note([survey],"reported"),"Expectations use the horizons shown.");
assert.equal(note([trend],"reported"),"Trend estimates use published annual rates.");
assert.equal(note([pce,survey,ismi],"reported"),"12-month percentage changes. Expectations use the horizons shown. ISMI uses shares on the right axis.");
const contribution={...pce,unit:"pp"};
assert.equal(note([contribution],"year"),"Contributions are in percentage points.");
assert.equal(note([contribution],"annualized"),"Contributions are in percentage points. Annualized contributions use monthly values × 12.");
const missing={...cpi,rates:{year:[null]}};
assert.equal(note([missing],"year"),"— = unavailable.");
assert.equal(note([pce,missing],"year"),"12-month percentage changes. — = unavailable.");
assert.equal(note([],"year"),"");
const desktop=(items,rate="year",single=false)=>context.desktopTableNote(items,rate,dates,single);
assert.equal(desktop([pce]),"Percentage changes. Monthly and annualized rates are seasonally adjusted.");
assert.equal(desktop([cpi,ppi]),"Percentage changes. Monthly and annualized rates are seasonally adjusted. BLS CPI and PPI 12-month rates use unadjusted indexes.");
assert.equal(desktop([imports]),"Percentage changes. Not seasonally adjusted.");
assert.equal(desktop([contribution]),"Contributions are in percentage points. Annualized contributions use monthly values × 12.");
assert.equal(desktop([survey],"reported",true),"Expectations use the horizons shown.");
assert.equal(desktop([ismi],"index",true),"ISMI uses shares on the right axis.");
assert.equal(desktop([pce,ismi],"year",true),"12-month percentage changes. ISMI uses shares on the right axis.");
assert.equal(desktop([missing]),"— = unavailable.");
assert.equal(desktop([{...pce,rates:{year:[3.2]}}]),"Percentage changes. — = unavailable.");
assert.equal(desktop([]),"");
vm.runInContext(source.slice(source.indexOf("function selectedSourceVisible("),source.indexOf("function renderSources(")),context);
assert.equal(context.selectedSourceVisible("headline core",["headline"]),true);
assert.equal(context.selectedSourceVisible("headline core",["cpi"]),false);
assert.equal(context.selectedSourceVisible("exp_ny_1 exp_ny_3",["exp_ny_5"]),false);
assert.equal(context.selectedSourceVisible("headline core",[]),false);
const html=fs.readFileSync(path.join(__dirname,"../../chart-genie.html"),"utf8"),
  mainSources=html.slice(html.indexOf('<details class="sources">'),html.indexOf('</details>',html.indexOf('<details class="sources">'))),
  sourceGroups=[...mainSources.replace(/<p class="source-license"[^>]*>[\s\S]*?<\/p>/g,"").matchAll(/data-source-series="([^"]+)"/g)].map(m=>m[1]),
  series=JSON.parse(fs.readFileSync(path.join(__dirname,"../../data.json"),"utf8")).series;
for(const s of series) assert.equal(sourceGroups.filter(ids=>context.selectedSourceVisible(ids,[s.id])).length,1,s.id+" has exactly one source entry");
console.log("Desktop and mobile table notes describe only selected, displayed values and rates.");
