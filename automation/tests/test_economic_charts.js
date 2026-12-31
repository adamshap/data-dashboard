"use strict";
require("./test_chart_statistics.cjs");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const source=fs.readFileSync(path.join(__dirname,"../../app.js"),"utf8");
let saved="",idle;
const context={window:{requestIdleCallback:f=>{idle=f;}},localStorage:{
  getItem:()=>saved,setItem:(_,v)=>{saved=v;}
}};
vm.runInNewContext(source.slice(source.indexOf("function economicChartRequest("),source.indexOf("function outlookEdit(")),context);
const {economicChartRequest:plan,chartMismatch:check,queueRegression:queue,localRegressions:rows}=context;
const query="compare headline and core CPI inflation";
const expected=plan(query);
const lines=["cpi","core_cpi"].map(seriesId=>({seriesId,economicRate:"year",data:[null,2]}));
assert.equal(check(expected,lines),undefined);
assert.equal(check(expected,lines.slice(1)),"series");
assert.equal(check(expected,[lines[0],lines[0]]),"series");
assert.equal(check(expected,[lines[0],{...lines[1],economicRate:"monthly"}]),"rate");
assert.equal(check(expected,[lines[0],{...lines[1],data:[null,NaN]}]),"observations");
assert.equal(check({...expected,period:["2015-01"]},lines,"2015-01"),undefined);
assert.equal(check({...expected,period:["2015"]},lines,"2020-01"),"dates");
for (const q of ["add CPI inflation","CPI and PCE food inflation","PCE shelter inflation",
  "CPI inflation vs SPF forecasts","year over year CPI inflation vs monthly PCE inflation",
  "CPI inflation contribution","core CPI inflation as a bar chart"]) assert.equal(plan(q),undefined,q);
queue(query);
assert.equal(saved,"");
idle();
queue(query);idle();
assert.equal(rows()[0].count,2);
assert.equal(rows()[0].result.series.join(","),"cpi,core_cpi");
queue("SPF CPI 5y5y");idle();
assert.equal(rows()[1].result.series[0],"exp_spf_cpi_5_5");
queue("Alex private@example.org CPI inflation");idle();
assert.equal(rows().length,2);
assert(!saved.includes("Alex"));
context.data={series:[{id:"real_gdp",code:"GDPC1"},{id:"example",code:"DUP"},{id:"other",code:"DUP"}]};
queue("plot GDPC1");idle();
assert(rows().some(row=>row.request==="GDPC1" && row.result.series[0]==="real_gdp"));
const cleanStorage=saved;
for (const q of ["plot DUP","plot GDPC1 for Alice","my private chart","name it GDPC1"]) {
  queue(q);idle();assert.equal(saved,cleanStorage);
}
saved="bad JSON";
assert.equal(rows().length,0);
context.localStorage.setItem=()=>{throw Error("quota");};
queue(query);idle();
console.log("Economic chart plans, mismatch detection and private regression cases passed.");
// Check mismatches by injecting incorrect render state independently of the parser.
const state={
  chart:{data:{datasets:lines}},selected:["cpi","core_cpi"],chartText:{},chartAnalysis:[],chartEvents:[],
  calculatorView:null,briefingView:null,scatterView:null,treasuryCurveQuery:null,recessionQuery:null,
  $:id=>({value:id==="start"?"2015-01":"2025-12",checked:false})
};
vm.runInNewContext(source.slice(source.indexOf("function inconclusiveChart("),source.indexOf("async function runChartCommand(")),state);
const ok={message:"OK"};
const verify=(command,proof)=>state.checkChartResult(ok,command,proof);
assert.equal(verify({action:"range"},{ids:["cpi"]}),ok);
assert(verify({action:"range"},{ids:["core"]}).verificationFailed);
assert.equal(check({...expected,period:["2015-03","2025-11"]},lines,"2015-01",null,"2025-11"),"dates");
assert.equal(check({...expected,period:["2015-03","2025-11"]},lines,"2015-03",null,"2025-12"),"dates");
assert.equal(context.chartConflict('set title to "from 2025 to 2010"'),undefined);
assert.equal(context.chartConflict("compare monthly CPI and year-over-year PCE"),undefined);
assert.equal(context.chartConflict("compare 2020 and 2010"),undefined);
assert.equal(context.chartConflict("plot CPI from 2021-04 to 2021-02")?.startsWith("The start date"),true);
state.treasuryCurveQuery={mode:"nominal"};
state.treasuryCurveChart={data:{datasets:[{data:[null,{x:1,y:NaN}]}]}};
assert(verify({action:"treasuryCurve"}).verificationFailed);
state.treasuryCurveChart.data.datasets[0].data=[{x:1,y:4}];
const titleEdit={action:"chartText",key:"title",text:"Policy outlook"};
state.chartText={title:"Labor market",y:"Jobs"};
for (const mode of ["impliedPath","nominal","real","both","breakeven"]) {
  state.treasuryCurveQuery={mode,title:titleEdit.text};
  assert.equal(verify(titleEdit),ok,mode);
  assert(verify({...titleEdit,text:"Labor market"}).verificationFailed,mode);
  delete state.treasuryCurveQuery.title;
  assert.equal(verify({...titleEdit,clear:true}),ok,mode);
  assert(verify({...titleEdit,text:"Labor market"}).verificationFailed,mode);
  for (const key of ["x","y"]) {
    const id=(mode==="impliedPath"?"path:":"treasury:")+key;
    state.chartText.extraAxisTitles={[id]:"Rate"};
    const label={action:"chartText",key,text:"Rate"};
    assert.equal(verify(label),ok);
    assert(verify({...label,text:"Jobs"}).verificationFailed);
    state.chartText.hiddenAxisTitles={[id]:true};
    assert.equal(verify({...label,clear:true}),ok);
    assert(verify(label).verificationFailed);
  }
}
state.treasuryCurveQuery=null;
state.briefingView={model:{kind:"oilCurve"}};
assert(verify(titleEdit).verificationFailed);
assert.equal(verify({...titleEdit,text:"Labor market"}),ok);
state.briefingView=null;
state.chartText={};
const comparison={action:"compare"}, partial={ids:["cpi","core_cpi"],unavailableIds:["core_cpi"]};
const missingCore={...lines[1],data:[null,null]};
state.chart.data.datasets=[lines[0],missingCore];
assert.equal(verify(comparison,partial),ok);
assert(verify(comparison,{ids:partial.ids}).verificationFailed);
assert(verify(comparison,{...partial,rates:["year","monthly"]}).verificationFailed);
state.chart.data.datasets=[{...lines[0],data:[null,null]},missingCore];
assert(verify(comparison,partial).verificationFailed);
state.chart.data.datasets=lines;
for (const [action,proof] of [
  ["range",{ids:["unrate"]}],["compare",{ids:["cpi","core"]}],["deselect",{removed:["cpi"]}],
  ["range",{window:["2016-01","2025-12"]}],["rate",{ids:["cpi"],rates:["monthly"]}],
  ["style",{ids:["cpi"],types:["bar"]}],["scatterPlot"],["openCalculator"]
]) assert(verify({action},proof).verificationFailed,action);
for (const command of [{action:"recessions",enabled:true},{action:"chartText",key:"title",text:"Other"},
    {action:"chartGridlines",hidden:true},{action:"event",label:"Event"},{action:"seriesLabelMode",mode:"direct"}])
  assert(verify(command).verificationFailed,command.action);
state.chartAnalysis.push({kind:"rolling"});
assert(verify({action:"overlay",kind:"rolling"}).verificationFailed);
const clarification={clarification:true,error:"Which one?"};
assert.equal(state.checkChartResult(clarification,{action:"scatterPlot"}),clarification);
const {requestWording:rewrite,regressionExample:fixture,economicChoice:choice}=context;
// Check normalization across the current corpus without changing literal chart text.
const reviewed=JSON.parse(fs.readFileSync(path.join(__dirname,"chart_genie_requests.json"),"utf8"));
for (const {request} of reviewed) {
  if (request.length>580 || /["“”=]|\b(?:title|label|rename|called|caption|annotate|named)\b/i.test(request)) continue;
  const original=rewrite(request);
  assert.equal(rewrite("Please "+request),original,request);
  assert.equal(rewrite(request.replace(/[?!]$/,"")+", please?"),original,request);
}
assert.equal(rewrite("Please November 2026 CPI m/m?"),"November 2026 CPI month over month");
assert.equal(rewrite("GDP relative to potential, please?"),"GDP relative to potential");
assert.equal(rewrite('set title to "Prices, please?"'),'set title to "Prices, please?"');
// Every single-letter insertion, deletion, substitution and adjacent swap.
const verb="subtract";
for (let i=0;i<=verb.length;i++) {
  const prefix=verb.slice(0,i),suffix=verb.slice(i);
  const typos=new Set();
  for (const letter of "abcdefghijklmnopqrstuvwxyz") {
    typos.add(prefix+letter+suffix);
    if (suffix) typos.add(prefix+letter+suffix.slice(1));
  }
  if (suffix) typos.add(prefix+suffix.slice(1));
  if (suffix.length>1) typos.add(prefix+suffix[1]+suffix[0]+suffix.slice(2));
  for (const typo of typos) for (const operands of ["red from blue","blue from red","E to U from U to E"])
    assert.equal(rewrite(typo+" "+operands),"subtract "+operands,typo);
}
assert.equal(rewrite("please substract blue form red"),"subtract blue from red");
assert.equal(rewrite("shwo red miuns blue"),"plot red minus blue");
for (const text of ["gold mines","30 mins","30 mins of data","show 5 mins ago","interest rate swaps","extract data from CPI","compare costs",
    "show jobs in mines","set title to substract red from blue",'rename "miuns" to "minus"'])
  assert.equal(rewrite(text),text);
assert.equal(rewrite("plto core CPI infaltion"),"plot core CPI inflation");
assert.equal(rewrite('set title to "plto my infaltion"'),'set title to "plto my infaltion"');
assert.equal(rewrite("show CPI followed by hide gridlines and finally add PCE"),"show CPI; hide gridlines; add PCE");
assert.equal(choice("show 5 year inflation expectations"),undefined);
assert.equal(choice("show inflation excluding food and energy").candidates.length,2);
assert.equal(fixture("show plto CPI inflation private"),undefined);
assert.equal(fixture("comapre headline and core CPI inflation").result.series.join(","),"cpi,core_cpi");
assert.equal(fixture("move CPI to the right axis").result.seriesAxes.cpi,"right");
assert.equal(fixture("remove unemployment rate").setup[0],"compare CPI and unemployment rate");
assert.equal(fixture("scatter CPI vs unemployment").result.scatterX,"unrate");
assert.equal(fixture("show real GDP").result.series[0],"real_gdp");
assert.equal(fixture("hide gridlines").checkGridlines,"zeroOnly");
// Compare compounded rates with a known index. A missing return must invalidate
// every window containing it and leave subsequent windows usable.
{
  const start=source.indexOf("function compoundPublishedGrowth(");
  const end=source.indexOf("function standardInflationRate(",start);
  assert(start>=0 && end>start);
  const compound=vm.runInNewContext(source.slice(start,end)+"\ncompoundPublishedGrowth");
  assert.equal(compound({monthly:[1e100]},1,true,false)[0],null);
  assert.equal(compound({three:[null,null,-100]},3,false,true)[2],-100);
  assert.equal(compound({monthly:[-100,5]},2,false,false)[1],null);
  assert.ok(Math.abs(compound({monthly:Array(12).fill(-1)},12,false,false)[11]-100*(.99**12-1))<1e-9);
  assert.ok(Math.abs(compound({three:[4,4]},6,true,true,[3,6])[1]-4)<1e-9);
  assert.ok(Math.abs(compound({monthly:[1,1,1]},3,false,false)[2]-3.0301)<1e-9);
  assert.equal(compound({monthly:[1,1,1]},3,false,false,[1,3,4])[2],null);
  const levels=Array.from({length:240},(_,i)=>100+Math.cos(i/2)+i/10);
  for (const [key,step,power] of [["monthly",1,1],["annualized",1,12],["three",3,4],["six",6,2],["year",12,1]]) {
    const rates=levels.map((value,i)=>i<step || i===104 ? null : 100*((value/levels[i-step])**power-1));
    for (let lag=step;lag<=60;lag+=step) for (const annualize of [true,false]) {
      const actual=compound({[key]:rates},lag,annualize,false);
      assert.equal(actual.length,levels.length);
      for (let i=0;i<levels.length;i++) {
        const missing=i<lag || (i>=104 && i<104+lag && (i-104)%step===0);
        if (missing) assert.equal(actual[i],null);
        else {
          const expected=100*((levels[i]/levels[i-lag])**(annualize?12/lag:1)-1);
          assert(Number.isFinite(actual[i]) && Math.abs(actual[i]-expected)<1e-8,
            key+" lag="+lag+" annualize="+annualize+" index="+i);
        }
      }
    }
  }
}
// Reference calculations are deliberately independent of the display algorithms.
{
  const {transform}=vm.runInNewContext(fs.readFileSync(path.join(__dirname,"../../assets/chart-commands.js"),"utf8")+"\nChartCommands");
  const {fit}=require("../../assets/scatter-chart.js");
  const close=(actual,expected)=>{
    if (expected===null) assert.equal(actual,null);
    else assert(Number.isFinite(actual) && Math.abs(actual-expected)<1e-8*Math.max(1,Math.abs(expected)),
      "Numeric mismatch "+actual+" vs "+expected);
  };
  const input=Array.from({length:121},(_,i)=>i===53?null:Math.sin(i/5)*4+i/40);
  const other=input.map((_,i)=>i===68?null:i%13-6);
  const ops={subtract:(a,b)=>a-b,add:(a,b)=>a+b,multiply:(a,b)=>a*b,divide:(a,b)=>b===0?null:a/b};
  for (const [kind,op] of Object.entries(ops)) {
    const out=transform({kind},input,input,other);
    input.forEach((a,i)=>close(out[i],a===null||other[i]===null?null:op(a,other[i])));
  }
  for (const window of [2,3,4,6,12,24,36]) {
    const avg=transform({kind:"rolling",window},input,input);
    const median=transform({kind:"rollingMedian",window},input,input);
    for (let i=0;i<input.length;i++) {
      const xs=input.slice(Math.max(0,i+1-window),i+1).sort((a,b)=>a-b);
      const valid=xs.length===window && !xs.includes(null);
      close(avg[i],valid?xs.reduce((a,b)=>a+b,0)/window:null);
      close(median[i],valid?(xs[Math.floor((window-1)/2)]+xs[Math.floor(window/2)])/2:null);
    }
  }
  // Compare the renderer's online least-squares fit with a two-pass estimate.
  const sum=xs=>xs.reduce((a,b)=>a+b,0);
  for (const n of [3,8,24,120,500]) for (const beta of [-2.25,0,0.035,3]) {
    const points=Array.from({length:n},(_,i)=>({x:i-5,y:17+beta*i+Math.cos(i)}));
    const xbar=sum(points.map(p=>p.x))/n, ybar=sum(points.map(p=>p.y))/n;
    const slope=sum(points.map(p=>(p.x-xbar)*(p.y-ybar)))/sum(points.map(p=>(p.x-xbar)**2));
    const intercept=ybar-slope*xbar;
    const r2=1-sum(points.map(p=>(p.y-intercept-slope*p.x)**2))/sum(points.map(p=>(p.y-ybar)**2));
    const result=fit(points);
    close(result.slope,slope);close(result.intercept,intercept);close(result.r2,r2);
    for (const {x,y} of result.endpoints) close(y,slope*x+intercept);
  }
  assert.equal(fit([{x:1,y:1},{x:1,y:2},{x:1,y:3}]),null);
}
console.log("Command wording, step boundaries, clarification, plot verification and local test generation passed.");
