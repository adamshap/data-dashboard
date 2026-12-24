"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../..");
const input = process.argv[2] ? path.resolve(process.argv[2]) : root;
const contents = name => fs.readFileSync(path.join(input, name), "utf8");
const helper = vm.runInNewContext(contents("assets/chart-commands.js") + "\nChartCommands;");
assert.equal(typeof helper.bounds, "function");
assert.equal(typeof helper.transform, "function");
assert.equal(helper.chartLabelRequest('left axis: -2 to 8'),null);
assert.equal(helper.chartLabelRequest('label the y axis "-2 to 8"').text,'-2 to 8');
for (const text of ["plot as scatter", "chart as bars", "plot as lines"]) {
  assert.equal(helper.chartLabelRequest(text), null, text + " must change chart type, not its title");
}
assert.deepEqual(Array.from(helper.anchoredPath([-2,0,4],null,0,false)),[100,0,-200]);
assert.equal(helper.anchoredPath([-2,0,4],null,0,true).length,0);
assert.equal(helper.anchoredPath([-2,0,4],null,1,false).length,0);
{
  const x = [-2,-1,0,1,2,null,5];
  const z = [2,-1,-2,-1,2,4,6];
  const expectedResiduals = [-1,2,0,-2,1];
  const outcome = expectedResiduals.map((residual,i)=>10+3*x[i]-2*z[i]+residual).concat(900,null);
  const fit = helper.residualize(outcome,[x,z.map(value=>value*1e8),x.map(value=>value===null ? null : value*2)]);
  assert.equal(fit.observations,5);
  assert.equal(fit.rank,2);
  assert.equal(fit.mean,10);
  expectedResiduals.forEach((residual,i)=>assert.ok(Math.abs(fit.values[i]-10-residual)<1e-12));
  assert.deepEqual(Array.from(fit.values.slice(5)),[null,null]);
  assert.match(helper.residualize([1,2,3],[[1,0,-1],[1,-2,1]]).error,/Too few overlapping observations/);
  assert.match(helper.residualize([1,2,3],[[2,2,2]]).error,/do not vary/);
}
const targets = [
  ["chart title", "title"], ["plot caption", "title"], ["heading for the graph", "title"],
  ["X axis label", "x"], ["horizontal axis title", "x"], ["label for the bottom axis", "x"],
  ["left y-axis title", "y"], ["vertical axis label", "y"], ["label of the primary axis", "y"],
  ["right y-axis label", "right"], ["secondary axis title", "right"], ["label for the right-hand axis", "right"],
];
const phrasing = ["", "please ", "pls ", "can you ", "could u ", "would you please "];
const verbs = ["label", "lable", "set", "change", "rename", "update", "name", "edit"];
const connectors = [": ", " to ", " as ", " with the text ", " to read ", " = "];
const seen = new Set();
for (const [object, key] of targets) for (const prefix of phrasing)
  for (const verb of verbs) for (const join of connectors) for (const article of ["", "the "]) {
    const request = prefix + verb + " " + article + object + join + '"Growth (%)"';
    const label = helper.chartLabelRequest(request);
    assert.equal(label?.key, key, request);
    assert.equal(label.text, "Growth (%)", request);
    seen.add(request);
  }
assert.equal(seen.size, 6912);
for (const [request, key, text] of [
  ["title this chart Inflation vs. GDP", "title", "Inflation vs. GDP"],
  ["label the left axis Inflation (%)", "y", "Inflation (%)"],
  ["xaxis: Quarter", "x", "Quarter"],
  ["label yaxis Participation (%)", "y", "Participation (%)"],
  ["use Nominal GDP as the chart title", "title", "Nominal GDP"],
  ["add a chart title called Policy; demand", undefined, undefined],
  ["add a chart title called “Policy; demand”", "title", "Policy; demand"],
]) {
  const label = helper.chartLabelRequest(request);
  assert.equal(label?.key, key, request);
  assert.equal(label?.text, text, request);
}
assert.equal(helper.chartLabelRequest("clear the right axis label").clear, true);
for (const request of ["put GDP on the X axis", "change the right axis minimum to 0", "label the latest point as January", "name chartreuse"])
  assert.equal(helper.chartLabelRequest(request), null, request);
console.log(seen.size + " chart-title and axis-label phrasings passed.");

// A missing component removes the whole observation. The last visible month
// and the average window are independent of each other and of any total line.
{
  const stack=vm.runInNewContext(contents("assets/stack-average.js")+"\nStackAverage;");
  const dates=["2019-01","2019-02","2019-03","2019-04","2019-05"];
  const parts=[
    {seriesId:"a",history:[0,100,-2,null,8],data:[-2,null,8],yAxisID:"y"},
    {seriesId:"b",history:[2,null,4,3,null],data:[4,3,null],yAxisID:"y"}
  ];
  const visible=dates.slice(2);
  const period={from:"2019-01",to:"2019-03",enabled:true};
  assert.ok(stack.valid(period));
  assert.ok(!stack.valid({...period,from:"2020-01"}));
  const {comparison,count,expected}=stack.compare(dates,parts,period,visible,false);
  assert.equal(expected,3);
  assert.equal(count,2);
  assert.equal(comparison.date,"2019-03");
  assert.deepEqual(Array.from(comparison.rows,r=>[r.latest,r.average]),[[-2,-1],[4,3]]);
  assert.equal(stack.compare(dates,parts,{...period,from:"2019-02",to:"2019-02"},visible,false).comparison,undefined);
  const quarter=stack.compare(dates,parts,period,visible,true);
  assert.equal(quarter.count,1);
  const partial=stack.compare(dates,parts,{...period,to:"2019-02"},visible,true);
  assert.equal(partial.expected,0);
  assert.equal(partial.count,0);
  assert.equal(partial.comparison,undefined);
  const trimmed=stack.compare(dates,parts,{...period,from:"2019-02",to:"2019-05"},visible,false);
  assert.equal(trimmed.expected,4);
  assert.equal(trimmed.count,1);
  assert.equal(trimmed.comparison.from,"2019-03");
  assert.equal(trimmed.comparison.to,"2019-03");
  assert.equal(quarter.comparison.rows[0].average,-2);
}
// The monthly window has no quarter end. Opening a picker must preserve
// both dates, and choosing Q1 from either side must complete the quarter.
{
  const elements={};
  let picker,selection;
  const stack=vm.runInNewContext(contents("assets/stack-average.js")+"\nStackAverage;",{
    document:{getElementById:id=>elements[id]??={hidden:true,setAttribute(){},replaceChildren(){}}},
    openMonthPicker:(button,side,dates,current,choose,panel,quarterly,allowReselect)=>{
      picker={dates,current,choose,allowReselect};
    }
  });
  const dates=["1999-03","2017-12","2018-01","2018-02","2018-03","2018-06"];
  const parts=[{history:dates.map(()=>1),data:[1]}];
  const state={from:"2018-01",to:"2018-02",enabled:true};
  const sync=range=>stack.sync({append(){}},range,value=>{selection=value;},
    ()=>({dates,parts,quarterly:true,labels:["2018-06"]}));
  sync(state);
  for (const side of ["from","to"]) {
    selection=null;
    elements["stack-"+side].onclick();
    assert.equal(selection,null);
    assert.equal(picker.current.slice(0,4),"2018");
    assert.ok(picker.dates.includes("2018-03"));
    assert.notEqual(picker.current,"2018-03");
    picker.choose("2018-03");
    assert.deepEqual({...selection},{...state,to:"2018-03"});
  }
  // Q1 is highlighted at both ends, but neither stored month is a quarter boundary.
  const exact={...state,from:"2018-02",to:"2018-05"};
  for (const side of ["from","to"]) {
    selection=null;
    sync(exact);
    elements["stack-"+side].onclick();
    assert.equal(selection,null);
    assert.equal(picker.current,"2018-03");
    assert.equal(picker.allowReselect,true);
    picker.choose(picker.current);
    assert.deepEqual({...selection},{...exact,[side]:side==="from"?"2018-01":"2018-03"});
    sync(selection);
    elements["stack-"+side].onclick();
    assert.equal(picker.allowReselect,false);
  }
}
const app = contents("app.js");
{
  const {parse,extend,output}=vm.runInNewContext(app.slice(app.indexOf("function preTrendRequest("),
    app.indexOf("async function showPreTrend("))+"\n({parse:preTrendRequest,extend:extendPreTrend,output:outputPerHourId})",{ChartCommands:helper});
  for (const text of ["show the 2005-2010 pre trend","plot a pretrend between 2005 and 2010",
      "add 2005–10 pre-trend","pre trend 2005 through 2010","extend the 2005-2010 trend forward"]) {
    const request=parse(text);
    assert.deepEqual(Array.from(request.period),["2005-01","2010-12"]);
    assert.equal(request.series,"",text);
  }
  const cases=require("./pretrend_cases.js")();
  const catalog={"unemployment rate":"unrate","real gdp":"real_gdp","cpi":"cpi","core cpi":"core_cpi"};
  assert.equal(cases.length,10000);
  for (const {text,id,period,method} of cases) {
    const request=parse(text);
    assert.ok(request && !request.error,text);
    const target=request.series ? output(request.series) || catalog[request.series] : null;
    assert.equal(target,id,text);
    assert.deepEqual(Array.from(request.period),period,text);
    assert.equal(request.method,method,text);
  }
  console.log("10,000 pre-trend phrasings passed.");
  assert.ok(parse("show the 2010-2005 pretrend").error);
  assert.equal(parse("add a linear trend from 2005 to 2010"),null);
  assert.equal(parse("show CPI trend bar chart"),null);
  // An extreme post-period observation cannot affect the fit, and the line
  // should neither run backward nor continue past the last actual observation.
  for (const log of [false,true]) {
    const sample=[null,2,4,log ? 8 : 6,null,null,null];
    const values=[1,...sample.slice(1,4),null,1e6,null];
    const fit=helper.transform({kind:"trend",trend:log ? "exponential" : "linear"},values,sample);
    assert.equal(fit[5],null);
    const slope=extend(fit,values,log);
    assert.equal(fit[0],null);
    assert.equal(fit[6],null);
    assert.ok(Math.abs(slope-(log ? Math.log(2) : 2))<1e-10);
    assert.ok(Math.abs(fit[5]-(log ? 32 : 10))<1e-10);
  }
}
assert.doesNotMatch(app, /https:\/\/chart-genie-(?:engine|standby)\.chart-genie-engine\.workers\.dev/);
assert.match(app, /import\("\.\/assets\/chart-command-parser\.mjs\?v="\+/);
assert.match(contents("chart-genie.html"), /assets\/chart-commands\.js/);
async function checkParser() {
  const { default: parser } = await import(pathToFileURL(path.join(input, "assets/chart-command-parser.mjs")).href);
  assert.equal(parser.parse("plot CPI").series, "[cpi]");
  assert.equal(parser.parse("U to E").series, "[lns17100000]");
  assert.equal(parser.parse("for the staff briefing plot core PCE").series, "[core]");
  assert.deepEqual(parser.split("plot CPI; add core PCE"), ["plot CPI", "add core PCE"]);
  assert.ok(Array.isArray(parser.complete("plot core").choices));
  console.log("Chart Genie renders and interprets commands in the browser.");
}
checkParser().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
