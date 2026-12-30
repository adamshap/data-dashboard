"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const app = fs.readFileSync(path.resolve(__dirname, "../../app.js"), "utf8");
const residualizationRequest = vm.runInNewContext(app.slice(
  app.indexOf("function residualizationRequest("), app.indexOf("function deriveResidualizedValues(")
) + "\nresidualizationRequest;");
for(const name of ["interest on reserve balances","interest rate on reserve balances"]){
  const result=residualizationRequest("rez "+name+" on unemployment and fed funds");
  assert.equal(result.series,name);
  assert.equal(result.controls,"unemployment and fed funds");
}

const outcomes = ["CPI", "core PCE", "real GDP", "payroll employment", "consumer credit",
  "industrial production", "WTI", "nominal GDP", "retail sales", "wage growth", "CPI y/y", "housing starts"];
const controls = ["unemployment", "the federal funds rate", "UR, FFR", "10-year Treasury yield and job openings",
  "unemployment, oil prices, and the federal funds rate", "core CPI and the dollar index",
  "the labor force participation rate and consumer sentiment", "unemployment and FFR plus real consumption"];
const openings = ["", "please ", "can you ", "could u ", "pls ", "plz ", "also ", "would you please "];
const endings = ["", "?", " pls", ", please", " thx!", " for me", " thanks"];
const connectors = ["on", "against", "wrt", "w.r.t.", "w/r/t", "with respect to", "controlling for", "conditional on",
  "with controls for", "using", "by", "vs."];

function* generate(patterns, targets, predictors) {
  for (const pattern of patterns) for (const series of targets) for (const controls of predictors)
    for (const start of openings) for (const end of endings)
      yield {request: start + pattern(series, controls) + end, series, controls};
}

const patterns = (verbs, joins) => verbs.flatMap(verb => joins.map(join =>
  (series, controls) => `${verb}${series ? " " + series : ""} ${join} ${controls}`));

const selected = new Set();
function testFamily(cases, count) {
  const pool = [...cases];
  // A fixed shuffle distributes the sample across economic series and phrasings.
  let seed = 314159;
  for (let i = pool.length - 1; i > 0; i--) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const j = seed % (i + 1);
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  let tested = 0;
  for (const {request, series, controls} of pool) {
    if (selected.has(request)) continue;
    const result = residualizationRequest(request);
    assert.equal(result?.action, "residualize", request);
    assert.equal(result.series, series, request);
    assert.equal(result.controls, controls, request);
    selected.add(request);
    if (++tested === count) break;
  }
  assert.equal(tested, count);
}

testFamily(generate(patterns(["residualize", "residualise", "show residualized", "plot residuals of",
  "graph the residualised values of", "show residuals from regressing"], connectors), outcomes, controls), 5000);
for (const [shorthand, count] of [["resid", 1500], ["rez", 1500], ["res", 2000]]) {
  testFamily(generate(patterns([shorthand, shorthand + ".", "plot " + shorthand], connectors),
    [...outcomes, "", "it", "this line", "current series"], controls), count);
}
const formula = ["resid", "rez", "residualize", "plot resid"].flatMap(verb =>
  [" ~ ", "~", " | ", "|"].map(join => (series, controls) => verb + " " + series + join + controls));
testFamily(generate(formula, outcomes, ["UR + FFR", "unemployment + job openings", "WTI + FFR + unemployment",
  "the dollar index + oil prices"]), 5000);
const regression = ["show the", "plot", "give me the", "return", "keep the", "add the recentered"].flatMap(verb =>
  ["on", "against"].map(join => (series, controls) => `regress ${series} ${join} ${controls} and ${verb} residuals`));
testFamily(generate(regression, outcomes, controls), 5000);
const partial = ["partial out", "net out", "remove the effect of", "remove the linear effect of"].map(
  verb => (series, controls) => `${verb} ${controls} from ${series}`);
testFamily(generate(partial, outcomes, controls), 5000);
testFamily(generate(patterns(["residulize", "residulise", "residuaize", "residulazed", "residualzie", "residialize"],
  connectors), [...outcomes, "it", "this series"], controls), 5000);

assert.equal(selected.size, 30000);
assert.equal(residualizationRequest("rez").controls, undefined);
assert.equal(residualizationRequest("resid on UR").series, "");
assert.equal(residualizationRequest("res wrt UR and FFR").series, "");
assert.equal(residualizationRequest("res wrt UR and FFR").controls, "UR and FFR");
assert.equal(residualizationRequest("res. CPI w.r.t. unemployment").series, "CPI");
assert.equal(residualizationRequest("res wrt").controls, undefined);
assert.equal(residualizationRequest("rez it on WTI and add the sample mean back").controls, "WTI");
for (const request of ["show CPI", "show reserve balances", "show residential investment", "plot residential prices", "plot real estate",
  "add a linear trend", "regress GDP on CPI", "resid CPI on WTI; show GDP", "rez it and then plot CPI"]) {
  assert.equal(residualizationRequest(request), null, request);
}
console.log("Passed 30,000 distinct residualization requests and shortcut and routing checks.");

// A reported payroll count and its recentered residual share one scale.
const payroll = {id:"payems_change",measure_type:"labor_level",unit:"thousands",level_unit:"Thousands of persons"};
const line = {kind:"residualized",ids:[payroll.id,"unrate"],sourceRates:["reported","reported"],sourceUnit:payroll.unit};
const helpers = (start,end) => app.slice(app.indexOf("function "+start+"("),app.indexOf("function "+end+"("));
const {assignAnalysisUnits,monthlyAnalysis,endpointText} = vm.runInNewContext(
  helpers("seriesUnitAtRate","chartUnitAxes")+helpers("pngHorizon","pngDatasetUnits")+
  helpers("assignAnalysisUnits","chartGridlineWidth")+helpers("preservesRate","chartAnalysisDatasets")+
  helpers("endpointText","readingOptions")+"\n({assignAnalysisUnits,monthlyAnalysis,endpointText})",
  {data:{series:[payroll]},chartAnalysis:[line],plottedUnit:s=>s.level_unit,
    isBasketLine:()=>false,isBreadthRate:()=>false,selectedSeriesRate:(_,rate)=>rate});
const overlay = {analysisIndex:0,yAxisID:"y",unit:payroll.unit};
assignAnalysisUnits([{seriesId:payroll.id,yAxisID:"y"}],[overlay]);
assert.equal(overlay.yAxisID,"y");
assert.equal(overlay.axisUnitLabel,payroll.level_unit);
const monthlyGrowth = monthlyAnalysis({...line,ids:["cpi","unrate"],sourceRates:["monthly","reported"]},
  [{id:"cpi"},{id:"unrate"}],"series");
assert.equal(endpointText({unit:"percent",monthlyGrowth},0.237),"0.24%");
