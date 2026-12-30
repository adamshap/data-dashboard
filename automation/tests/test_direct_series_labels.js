"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../..");
const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
const helper = fs.readFileSync(path.join(root, "assets/chart-commands.js"), "utf8");
const recognizer = app.slice(app.indexOf("const seriesLabelObjects="), app.indexOf("async function runChartCommand("));
const { chartLabelRequest, directSeriesLabelRequest, chartGridlineRequest } = vm.runInNewContext(
  helper + "\n" + recognizer + "\n({chartLabelRequest: ChartCommands.chartLabelRequest, directSeriesLabelRequest, chartGridlineRequest})"
);

const openings = ["", "please", "can you", "could u", "would you please", "pls", "plz", "also"];
const endings = ["", "please", "thanks", "thx", "for me", "pls"];
const actions = ["", "show", "put", "place", "display", "write", "add", "move", "i want"];
const names = ["label", "labels", "the names", "series name", "series labels", "the series names",
  "variable names", "the line names", "bar labels", "dataset names", "indicator labels", "trace names",
  "names of the variables", "labels for each series", "labels for every line"];
const chartPositions = ["on chart", "on the chart", "onto this chart", "directly on the chart",
  "right on the plot", "inside the graph", "on my chart", "within the current plot", "directly on the graph"];
const markPositions = ["beside each line", "alongside the bars", "by each series", "next to the lines",
  "right next to their endpoints", "at the ends", "at their endpoints", "directly", "inline"];

function* requests(verbs, objects, positions) {
  for (const verb of verbs) for (const object of objects) for (const position of positions)
    for (const opening of openings) for (const ending of endings) {
      yield [opening, verb, object, position, ending].filter(Boolean).join(" ");
    }
}

const cases = new Set([
  "put label on chart", "put lable on chrat", "labels on chart", "line names at the ends",
  "turn on inline labels", "replace the legend with line names", "label each line with its own name",
  "show series names directly on the chart", "display the names beside each line instead of the legend",
  "CAN YOU   PUT LABEL ON CHART, PLEASE?"
]);

function sample(pool, target) {
  const phrases = [...pool];
  // Shuffle reproducibly so each sample covers the whole set of wording choices.
  let seed = 271828;
  for (let i = phrases.length - 1; i > 0; i--) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const j = seed % (i + 1);
    [phrases[i], phrases[j]] = [phrases[j], phrases[i]];
  }
  for (const request of phrases) {
    cases.add(request);
    if (cases.size === target) return;
  }
  assert.fail("Too few distinct requests for sample");
}

sample(requests(actions, names, chartPositions), 5000);
sample(requests(actions, names, markPositions), 10000);
sample(requests(["label", "name", "tag", "annotate"],
  ["each series", "each line", "the bars", "all the variables", "both lines", "every dataset", "each indicator"],
  [...chartPositions, ...markPositions, "with its own name", "with their names"]), 15000);
sample(requests(["put", "show", "display", "write", "add", "move"],
  ["lable", "lables", "the labesl", "serise labels", "seires name", "vairable names"],
  ["on chrat", "directly on the chrat", "on the grpha", "on this chrat", "by each line", "next to the lines"]), 20000);

for (const request of cases) {
  assert.equal(chartLabelRequest(request), null, request);
  assert.equal(directSeriesLabelRequest(request), "direct", request);
}
for (const request of ["restore the legend", "can you bring back the chart legend, please?", "show legend again"]) {
  assert.equal(directSeriesLabelRequest(request), "legend", request);
}
for (const request of [
  "label the right axis as Percent", "put GDP growth as the chart title", "add a 2% target",
  "show CPI directly", "plot lines", "move GDP to the right axis", "hide legend", "remove labels from chart",
  "put labels on chart; add unemployment", "put labels on chart and then add unemployment"
]) assert.equal(directSeriesLabelRequest(request), null, request);

console.log(`Passed ${cases.size.toLocaleString("en-US")} distinct direct-series-label requests and routing checks.`);

const lineSubjects=["gridlines","grid lines","grid-lines","the grid","all gridlines","all the grid lines",
  "horizontal and vertical gridlines","the background grid","all background grid lines","plot grid lines"];
const lineOpeners=["","please ","can you ","could you please ","pls ","kindly ","plz ","would you ","could u ","can you please "];
const lineEndings=[""," on the chart"," on this chart"," on my chart"," in the current plot",
  " on this plot"," on the graph"," in this scatter plot"," on the current graph"," in my plot"];
const off=["remove","hide","turn off","disable","erase","drop","clear","delete","get rid of","take out",
  "switch off","ditch","lose","kill","strip out","suppress","no","without","i don't want"];
const on=["show","restore","turn on","enable","add","bring back","put back","switch on","re-enable","reinstate",
  "return","redraw","redisplay","unhide","display","draw","include","i want"];
const gridlineCases=new Set();
for (const label of lineSubjects) {
  for (const [hidden, commands] of [
    [true,[...off.map(verb=>verb+" "+label),"make "+label+" disappear"]],
    [false,[...on.map(verb=>verb+" "+label),"switch "+label+" on","make "+label+" visible"]],
  ]) for (const command of commands) for (const prefix of lineOpeners) for (const suffix of lineEndings) {
    const phrase=prefix+command+suffix;
    assert.ok(!gridlineCases.has(phrase),phrase);
    gridlineCases.add(phrase);
    const parsed=chartGridlineRequest(phrase);
    assert.equal(parsed?.action,"chartGridlines",phrase);
    assert.equal(parsed.hidden,hidden,phrase);
  }
}
assert.equal(gridlineCases.size,40000);
assert.equal(chartGridlineRequest("pls hide gridliens")?.hidden,true);
assert.equal(chartGridlineRequest("remove all gridlines except the zero line")?.hidden,true);
assert.equal(chartGridlineRequest("restore the grid again")?.hidden,false);
for (const request of ["remove the zero line","show a reference line","remove gridline labels","remove this series"])
  assert.equal(chartGridlineRequest(request),null,request);
console.log("Passed 20,000 hide and 20,000 restore gridline requests.");

// Use the renderer's geometry in chart units, including the space between samples.
const {clearSeriesLabelSpot,compactSeriesLabel,seriesLabelHit}=vm.runInNewContext(
  app.slice(app.indexOf("function mobileHoverName("),app.indexOf("function mobileHoverRows("))+
  app.slice(app.indexOf("function seriesLabelHit("),app.indexOf("function enableSeriesLabelDragging("))+
  app.slice(app.indexOf("function compactSeriesLabel("),app.indexOf("function directLabelSpace("))+
  "({clearSeriesLabelSpot,compactSeriesLabel,seriesLabelHit})"
);
const area={left:0,right:300,top:0,bottom:200};
const point=(x,y)=>({x,y,options:{radius:0}});
const line={type:"line",dataset:{options:{borderWidth:4}},data:[point(0,100),point(300,100)]};
const place=()=>clearSeriesLabelSpot([line],area,[],120,90,60,20,4);
assert.ok(Math.abs(place().y-90)>=16);
line.data=[point(149,0),point(151,200)];
assert.ok(place().x+60<149 || place().x>151);
line.data=[point(0,100),{skip:true},point(300,100)];
assert.equal(place().y,90);
line.dataset.options.spanGaps=true;
assert.ok(Math.abs(place().y-90)>=16);
const boxes=[{x:50,right:90,y:0,bottom:14},{x:50,right:90,y:17,bottom:31}];
assert.equal(seriesLabelHit(boxes,48,13,true),boxes[0]);
assert.equal(seriesLabelHit(boxes,40,25,true),boxes[1]);
assert.equal(seriesLabelHit(boxes,30,25,true),undefined);
assert.equal(compactSeriesLabel("Headline CPI"),"CPI");
assert.equal(compactSeriesLabel("Labor force participation rate"),"LFPR");
assert.equal(compactSeriesLabel("Core PCE"),"Core PCE");

// Cross-check everyday requests independently of the parser's patterns.
// Test relative increases with and without an explicit pixel increment.
const fontRequest=vm.runInNewContext(recognizer+"\nseriesLabelFontRequest");
const fontCases=new Set();
const subjects=["labels","series labels","line labels","bar labels","data labels","chart labels",
  "legend labels","legend text","legend","label font","label font size","label text","series names",
  "line names","bar names","direct labels","inline labels","on-chart labels","endpoint labels",
  "labels on the chart","labels on the lines","names of the series","labels in the legend",
  "labels next to the lines","labels for each series","font size of the labels","font for the labels",
  "size of the labels","font size on the legend","text size of the series labels"];
const requestsFor=subject=>[
  "make "+subject+" larger","make "+subject+" bigger","make "+subject+" more readable",
  "make "+subject+" easier to read","make "+subject+" a bit larger","make "+subject+" a little bigger",
  "make "+subject+" slightly bigger","make "+subject+" much larger","make "+subject+" more legible",
  "increase "+subject,"enlarge "+subject,"bump up "+subject,"scale up "+subject,
  "increase "+subject+" by 2 px","increase "+subject+" by 3 pixels","make "+subject+" 4px bigger",
  "bump "+subject+" up","boost "+subject,"raise "+subject,"grow "+subject
];
for (const subject of subjects) for (const article of ["","the "]) {
  for (const phrase of requestsFor(article+subject)) {
    for (const opener of ["","please ","can you ","could you ","would you please ","can we "]) {
      for (const ending of [""," for me"," thanks"]) {
        const text=opener+phrase+ending;
        const request=fontRequest(text);
        assert.equal(request?.action,"seriesLabelFont",text);
        assert.equal(request.all,false,text);
        assert.equal(request.step,/much larger|4px/.test(text) ? 4 : text.includes("3 pixels") ? 3 : 2,text);
        fontCases.add(text);
      }
    }
  }
}
assert.ok(fontCases.size>=20001);
for (const phrase of ["larger labels","use bigger labels","make lables larger","Make my labels larger!",
  "a bigger font for the legend","make the font larger for the labels","increase label size a bit","can you make all the labels bigger?","increase the size of the series names"]) {
  assert.equal(fontRequest(phrase)?.step,2,phrase);
}
for (const phrase of ["increase font size","make the chart font larger","make all text more readable",
  "increase the font size on the chart","bigger fonts"]) {
  assert.equal(fontRequest(phrase)?.all,true,phrase);
}
assert.equal(fontRequest("set the label font size to 18px").size,18);
assert.equal(fontRequest("make labels smaller by 3 px").step,-3);
assert.equal(fontRequest("reset label size").reset,true);
for (const phrase of ["restore the legend","restore labels","label the y axis Larger","label series",
  "increase font size of y-axis label","make the y axis label smaller","make the bars larger",
  "make the line thicker","make the label red","show labels on chart","set the chart title to Big",
  "make the dot labels larger","increase CPI by 2","make labels larger and then add oil"]) {
  assert.equal(fontRequest(phrase),null,phrase);
}
console.log("Passed "+fontCases.size.toLocaleString("en-US")+" distinct label enlargement requests and font routing checks.");

// Capture actual canvas text paint after switching from SF Fed to the default palette.
const renderInk=vm.runInNewContext(
  fs.readFileSync(path.join(root,"assets/sf-fed-format.js"),"utf8")+
  app.slice(app.indexOf("const colors = ["),app.indexOf(";",app.indexOf("const colors = ["))+1)+
  app.slice(app.indexOf("function seriesColor("),app.indexOf("const chartStylePointerQuery"))+
  app.slice(app.indexOf("const directSeriesLabelsPlugin="),app.indexOf("function enableStackLegend("))+
  "({directSeriesLabelsPlugin,seriesColor,SFFedFormat})",
  {seriesLabelInteractions:new WeakMap(),chartText:{},chartGenie:false,spendingView:false,
    compactSeriesLabel:text=>text,canvasLines:(_,text)=>[text]});
const teal=renderInk.seriesColor({id:"cpi"},2);
const paint=[];
const noop=()=>{};
const ctx={save:noop,restore:noop,beginPath:noop,moveTo:noop,lineTo:noop,stroke:noop,strokeText:noop,
  measureText:()=>({width:30}),fillText(){paint.push(this.fillStyle);}};
renderInk.directSeriesLabelsPlugin.afterDatasetsDraw({ctx,chartArea:{left:0,right:300,top:0,bottom:200},
  data:{datasets:[{label:"CPI",data:[1],borderColor:teal}]},isDatasetVisible:()=>true,
  getDatasetMeta:()=>({data:[{x:300,y:100}]}),getSortedVisibleDatasetMetas:()=>[]},null,{enabled:true,gutter:100});
assert.deepEqual(paint,[renderInk.SFFedFormat.labelColor(teal)]);
