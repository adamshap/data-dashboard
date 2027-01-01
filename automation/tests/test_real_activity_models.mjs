import assert from "node:assert/strict";
import test from "node:test";
import {model,settings,toggleForecast} from "../../assets/real-activity.mjs";

const categories=["computers","accessories","chips","telecom","metals"];
test("settings normalize selections and leave standard charts to the dashboard",()=>{
  assert.equal(settings("unknown"),undefined);
  assert.deepEqual(settings("imports",{mode:"bad",keep:["bad"]}),{tool:"imports",mode:"levels",keep:categories});
  assert.deepEqual(settings("imports",{keep:[]}).keep,categories);
  assert.deepEqual(settings("imports",{keep:["chips","bad","computers","chips"]}).keep,["computers","chips"]);
  assert.equal(model(settings("gdp"),{},[]),null);
  assert.equal(model(settings("budget"),{},[]),null);
});

const dates=Array.from({length:14},(_,i)=>new Date(Date.UTC(2023,i)).toISOString().slice(0,7));
const series=(a,b,c,d)=>[a,b,...Array(10).fill(1),c,d];
const imports={
  dates,computers:series(30,0,37.5,4),chips:series(20,20,17.5,0),goods:series(200,200,250,0),
  accessories:series(null,1,1,null),telecom:series(40,40,80,80),metals:series(5,5,5,5)
};
const selected=(mode,feed=imports,start=dates[0],end=dates[13])=>
  model(settings("imports",{mode,keep:["computers","chips"]}),feed,[],start,end);

test("only selected categories enter levels and shares use all goods imports",()=>{
  const levels=selected("levels",imports,dates[12],dates[13]);
  assert.deepEqual(levels.all.map(p=>p.id),categories);
  assert.deepEqual(levels.parts.map(p=>p.id),["computers","chips"]);
  assert.deepEqual(levels.csv.slice(1),[["2024-01",55,37.5,17.5],["2024-02",4,4,0]]);
  const share=selected("share",imports,dates[12],dates[13]);
  assert.deepEqual(share.csv.slice(1),[["2024-01",22,15,7]]); // February has zero goods imports.
});

test("12-month contributions use the prior selected total and add to growth",()=>{
  const growth=selected("growth");
  assert.deepEqual(growth.csv[0],["Period","Selected (%)","Computers (pp)","Chips (pp)"]);
  assert.deepEqual(growth.rows.map(r=>[r.date,r.value,...r.values]),[
    ["2024-01",100*(55-50)/50,15,-5],
    ["2024-02",100*(4-20)/20,20,-100]
  ]);
  for (const r of growth.rows) assert.equal(r.values[0]+r.values[1],r.value);
  assert.deepEqual(selected("growth",imports,dates[12],dates[12]).rows,[growth.rows[0]]);
  assert.deepEqual(selected("growth",imports,dates[0],dates[11]).rows,[]);
});

test("growth skips zero bases, missing selected observations and mismatched months",()=>{
  assert.deepEqual(selected("growth",{...imports,chips:series(0,0,17.5,0),computers:series(0,0,1,4)}).rows,[]);
  assert.deepEqual(selected("growth",{...imports,chips:series(null,20,17.5,null)}).rows,[]);
  assert.deepEqual(selected("growth",{...imports,dates:[...dates.slice(0,12),"2024-02","2024-03"]}).rows,[]);
});

const gdp={
  dates:["2023-12","2024-03","2024-06"],gdp:[1.2,1.1,2.3],
  consumption:[1.2,.9,1.68],business:[.3,.1,.6],housing:[-.1,.1,.1],
  inventories:[.15,.12,-.25],trade:[-.55,-.3,-.08],government:[.2,.18,.24]
};
test("detailed GDP keeps the reported growth rate even when rounded parts sum to 2.29",()=>{
  const detail=model(settings("gdp",{mode:"detail"}),gdp,[],"2024-06","2024-06");
  assert.deepEqual(detail.parts.map(p=>p.id),["consumption","business","housing","inventories","trade","government"]);
  assert.deepEqual(detail.rows,[{date:"2024-06",label:"Q2 2024",value:2.3,values:[1.68,.6,.1,-.25,-.08,.24]}]);
  assert.deepEqual([detail.unitLine,detail.unitPart],["%","pp"]);
});

const change=(from,to)=>model(settings("gdp",{mode:"change",from,to}),gdp,[]);
test("GDP change ranks signed percentage-point differences across selected quarters",()=>{
  const m=change("2023-12","2024-06");
  assert.deepEqual(m.rows.map(r=>[r.id,r.value]),[
    ["consumption",.48],["trade",.47],["business",.3],["housing",.2],["government",.04],["inventories",-.4]
  ]);
  assert.deepEqual(m.csv[0],["Category","Q4 2023 (pp)","Q2 2024 (pp)","Change (pp)"]);
  assert.deepEqual(m.csv[2],["Net exports",-.55,-.08,.47]);
  assert.deepEqual(m.csv.at(-1),["Real GDP growth (%)",1.2,2.3,1.1]);
});

test("GDP comparison resolves missing or reversed endpoints to an ordered pair",()=>{
  const [first,middle,last]=gdp.dates;
  for (const [from,to,a,b] of [[undefined,undefined,middle,last],["bad",first,middle,last],
    [last,middle,first,middle],[middle,middle,first,middle],[first,"bad",first,last]]) {
    const m=change(from,to);
    assert.deepEqual([m.from,m.to],[a,b]);
  }
});

test("retired GDP gap view defaults to growth and the index adds a common base year",()=>{
  const items=[{vintage:"cbo-2024-02",source:"CBO"},{vintage:"omb-2025",source:"OMB"}];
  const pack={engine:{gdpComparisonRows(input){
    assert.deepEqual(input,items);
    return {years:[2025,2026],indices:[[102,105.06],[103,104.03]]};
  }}};
  const project=mode=>model(settings("budget",{mode}),pack,items);
  assert.equal(settings("budget",{mode:"gap"}).mode,"growth");
  assert.equal(project("gap"),null);
  const index=project("index");
  assert.deepEqual(index.columns,["CBO Feb 2024","OMB FY2025"]);
  assert.deepEqual(index.csv.slice(1),[["2024",100,100],["2025",102,103],["2026",105.06,104.03]]);
});

test("AI-sensitive spending uses four-quarter growth and a fixed business investment denominator",()=>{
  const feed={dates:["2020-03","2020-06","2020-09","2020-12","2021-03"],
    equipment:[20,22,24,27,30],software:[40,40,40,40,45],centers:[5,5,5,5,10],business:[150,150,160,160,200]};
  const spending=(mode,keep)=>model(settings("spending",{mode,keep}),feed,[],"2020-03","2021-03");
  const levels=spending("levels");
  assert.deepEqual(levels.rows.at(-1),{date:"2021-03",label:"Q1 2021",values:[30,45,10],value:85});
  assert.deepEqual(spending("share",["software","centers"]).csv.at(-1),["2021-03",27.5,22.5,5]);
  assert.deepEqual(spending("growth",["equipment","centers"]).csv.slice(1),[["2021-03",60,40,20]]);
  assert.deepEqual(spending("levels",["centers"]).csv[0],
    ["Period","Selected ($ billions SAAR)","Data center construction ($ billions SAAR)"]);
  assert.equal(spending("levels",["chips"]).parts.length,3);
});

test("GDP source toggles allow any single forecast and keep only compatible comparisons",()=>{
  const all=["cbo","omb","sep","dsge"];
  assert.deepEqual(toggleForecast(["cbo","omb","sep"],"dsge"),all);
  assert.deepEqual(toggleForecast(all,"spf"),["cbo","omb","spf"]);
  assert.deepEqual(toggleForecast(["spf"],"sep"),["sep"]);
  assert.deepEqual(toggleForecast(["spf"],"dsge"),["dsge"]);
  for (const id of [...all,"spf"]) assert.deepEqual(toggleForecast([id],id),[id]);
});
