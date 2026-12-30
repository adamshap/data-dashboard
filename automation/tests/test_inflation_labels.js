"use strict";
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const read=file=>fs.readFileSync(path.join(__dirname,"../..",file),"utf8");
const app=read("app.js"),data=JSON.parse(read("data.json"));
const ctx=vm.createContext({housingLevelSeries:new Set()});
vm.runInContext(app.slice(app.indexOf("function briefSeriesDefinition("),app.indexOf("function closeDefinitions("))+
  app.slice(app.indexOf("const providerWebsites ="),app.indexOf("function sourceDisplayName(")),ctx);

// SA for monthly changes and NSA for year-over-year changes, regardless of the provider-wide release URL.
const expected={
  cpi:["CPIAUCSL","CPIAUCNS"],core_cpi:["CPILFESL","CPILFENS"],
  cpi_food:["CPIUFDSL","CPIUFDNS"],cpi_energy:["CPIENGSL","CPIENGNS"],
  cpi_ex_shelter:["CUSR0000SA0L2","CUUR0000SA0L2"],cpi_core_goods:["CUSR0000SACL1E","CUUR0000SACL1E"],
  cpi_services_ex_energy:["CUSR0000SASLE","CUUR0000SASLE"],cpi_shelter:["CUSR0000SAH1","CUUR0000SAH1"],
  cpi_rent:["CUSR0000SEHA","CUUR0000SEHA"],cpi_oer:["CUSR0000SEHC","CUUR0000SEHC"]
};
for (const [id,[sa,nsa]] of Object.entries(expected)) {
  const row=data.series.find(s=>s.id===id);
  for (const [rate,code] of [["heatmap",nsa],["monthly",sa],["year",nsa]])
    assert.equal(ctx.seriesSourceWebsite(row,data,rate),"https://fred.stlouisfed.org/series/"+code,id+" "+rate);
  const brief=ctx.briefSeriesDefinition(row);
  assert.match(brief,/U\.S\. city average\. .+\.$/,id);
  assert.ok(brief.length<=180 && row.definition.startsWith(brief),id);
}

// Exercise the same caption and accessible value that the keyboard and pointer update.
class Element {
  children=[];
  attrs={};
  setAttribute(name,value){this.attrs[name]=String(value);}
  append(...nodes){this.children.push(...nodes);}
  replaceChildren(...nodes){this.children=nodes;}
}
const script=read("assets/barometer.js");
const ui=vm.createContext({document:{createElement:()=>new Element(),createElementNS:()=>new Element()}});
vm.runInContext(script.slice(script.indexOf("const tenth ="),script.indexOf("const selector ="))+
  script.slice(script.indexOf("const publicationDay="),script.indexOf("function dialControls(")),ui);
const points=[["2026-12-14T18:00:00Z",.022562],["2026-12-15T16:40:22Z",-.051245],["2026-12-15T19:00:00Z",-.04]];
function plot(updates,through) {
  const host=new Element();
  ui.renderUpdates(host,{unit:"pp",recalculatedThrough:through},updates,true,null,()=>{});
  return host;
}
// Successive releases a few minutes apart previously shared one click target.
const crowded=plot([["2026-12-10T15:00:00Z",3.55],["2026-12-23T16:03:00Z",3.354794],
  ["2026-12-23T16:15:00Z",3.354274]]);
const crowdedSlider=crowded.children[0];
const dots=crowdedSlider.children.filter(n=>"data-update-index" in n.attrs);
assert.ok(+dots[2].attrs.cx-Number(dots[1].attrs.cx)>=8);
const latest=crowded.children[1].children[0].textContent;
crowdedSlider.onkeydown({key:"ArrowLeft",preventDefault(){}});
assert.notEqual(crowded.children[1].children[0].textContent,latest);
const mixed=plot(points,points[1][0]);
const [slider,caption]=mixed.children;
assert.equal(mixed.children[2],"Filled circles mark published forecasts.");
for (const [key,date] of [["Home","Dec 14"],["ArrowRight","Dec 15 8:40 AM PT"],["End","Dec 15 11:00 AM PT · Published"]]) {
  slider.onkeydown({key,preventDefault(){}});
  assert.equal(caption.children[0].textContent,date);
  assert.equal(slider.attrs["aria-valuetext"],date+", "+caption.children[1].textContent);
}
assert.deepEqual(slider.children.filter(n=>"data-update-index" in n.attrs).map(n=>n.attrs.fill),
  ["white","white","currentColor"]);
assert.match(plot(points.slice(0,2),points[1][0]).children[0].attrs["aria-valuetext"],/^Dec 15, /);
assert.match(plot(points).children[0].attrs["aria-valuetext"],/Published/);
assert.equal(plot(points.slice(0,1),points[0][0]).textContent,"Tracking since Dec 14");
assert.equal(plot(points.slice(1,2),points[0][0]).textContent,"Tracking since Dec 15 · Published");
console.log("CPI definitions, source links and forecast update captions passed.");
