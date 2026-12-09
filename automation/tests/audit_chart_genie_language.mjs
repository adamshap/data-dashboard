import { readFileSync, writeFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const read = file => readFileSync(new URL(file, import.meta.url), "utf8");
const bundle = read("../../assets/chart-command-parser.mjs");
// Expose the bundled catalog to this audit without adding browser API surface.
const { default: parser, rows, commandWords } = await import("data:text/javascript;base64," +
  Buffer.from(bundle + "\nexport { rows, commandWords };").toString("base64"));
const app = read("../../app.js");
const chartCommands = read("../../assets/chart-commands.js");
const section = (start, end) => app.slice(app.indexOf(start), app.indexOf(end));
const recognize = runInNewContext(chartCommands + "\n" +
  section("function residualizationRequest(", "function deriveResidualizedValues(") + "\n" +
  section("const seriesLabelObjects=", "async function runChartCommand(") + "\n" +
  '(text => ChartCommands.chartLabelRequest(text) || residualizationRequest(text) || directSeriesLabelRequest(text));');
const cases = JSON.parse(read("chart_genie_requests.json"));
const keyboard = ["qwertyuiop", "asdfghjkl", "zxcvbnm"];
const shorthand = {
  add:["ad"], against:["agst", "agnst"], annualized:["ann"], average:["avg", "avge", "mv avg"],
  chart:["cht"], compare:["comp", "cmp"], correlation:["corr"], covariance:["cov"], cumulative:["cum"],
  detrend:["dtrend", "dtrnd"], federal:["fed"], graph:["grph"], inflation:["infl"], monthly:["mthly", "mnthly", "m/m"],
  mortgage:["mtg"], normalize:["norm"], plot:["plt"], quarterly:["qtrly", "q/q"], relative:["rel"],
  residualize:["resid", "rez", "res", "resd"], scatter:["scat"], unemployment:["unemp", "UR"], versus:["vs", "v"],
  respect:["wrt", "w.r.t.", "w/r/t"], cpi:["C.P.I."], gdp:["G.D.P.", "rGDP", "nom GDP"],
  pce:["P.C.E."], participation:["LFP", "LFPR"], earnings:["AHE", "AWE"], funds:["FFR", "EFFR"],
};
const tokens = text => text.matchAll(/\b[a-z]+\b/gi);
const vocabulary = new Map();
const register = word => {
  if (!vocabulary.has(word)) vocabulary.set(word, new Map());
  return vocabulary.get(word);
};
const project = result => JSON.stringify(result, (_, value) => typeof value === "string" ? value.toLowerCase() : value);
const parse = text => recognize(text) || parser.parse(text);

function note(text, category, expected, seriesId) {
  for (const token of tokens(text)) {
    const entry = register(token[0].toLowerCase());
    if (category && !entry.has(category)) {
      entry.set(category, {text, token:token[0], start:token.index, expected, seriesId});
    }
  }
}
for (const word of [...commandWords, ...Object.keys(shorthand), "u", "e", "n"]) register(word);
for (const row of rows) for (const label of row.labels) {
  const text = "plot " + label;
  const result = parse(text);
  const direct = result?.action === "range" && result.series === "[" + row.id + "]";
  note(text, direct ? "catalog" : null, project(result), row.id);
}
for (const {request} of cases) {
  const result = parse(request);
  note(request, result ? "reviewed command" : null, project(result));
}

function neighbors(letter) {
  const row = keyboard.findIndex(keys=>keys.includes(letter));
  const column = keyboard[row].indexOf(letter);
  return keyboard.slice(Math.max(0,row-1),row+2)
    .flatMap(keys=>[...keys.slice(Math.max(0,column-1),column+2)])
    .filter(key=>key!==letter);
}
function variantsFor(word) {
  const variants = new Map();
  for (let index=0;index<word.length;index++) {
    const head = word.slice(0,index), tail = word.slice(index+1);
    const letter = word[index], next = word[index+1];
    if (word.length>2) variants.set(head+tail,"omitted");
    variants.set(head+letter+letter+tail,"doubled");
    if (next && next!==letter) variants.set(head+next+letter+word.slice(index+2),"transposed");
    for (const key of neighbors(letter)) variants.set(head+key+tail,"nearby key");
  }
  return [...variants];
}

const report = {catalogSeries:rows.length, catalogLabels:rows.reduce((sum,row)=>sum+row.labels.length,0),
  words:vocabulary.size, generated:0, tested:0, exact:0, collisions:0, missingContext:0, groups:{}, inventory:[]};
for (const [word, contexts] of [...vocabulary].sort(([a],[b])=>a.localeCompare(b))) {
  const variants = variantsFor(word);
  const candidates = variants.filter(([variant])=>!vocabulary.has(variant));
  const collisions = variants.filter(([variant])=>vocabulary.has(variant));
  report.generated += variants.length;
  report.collisions += collisions.length;
  if (!contexts.size) report.missingContext++;
  report.inventory.push({word, shorthand:shorthand[word] || [], typos:candidates.map(([variant])=>variant),
    collidesWith:collisions.map(([variant])=>variant), testedIn:[...contexts.keys()]});
  for (const [category, example] of contexts) for (const [variant, kind] of candidates) {
    const printed = /^[A-Z]+$/.test(example.token) ? variant.toUpperCase() : variant;
    const text = example.text.slice(0,example.start)+printed+example.text.slice(example.start+word.length);
    const result = parse(text);
    const matched = project(result) === example.expected ||
      example.seriesId && result?.action === "range" && result.series === "["+example.seriesId+"]";
    const stats = report.groups[category+" / "+kind] ??= {tested:0, exact:0, differences:[]};
    stats.tested++;
    report.tested++;
    if (matched) {
      stats.exact++;
      report.exact++;
    } else if (stats.differences.length<12) {
      stats.differences.push({text, original:example.text, result});
    }
  }
}
if (process.argv[2]) writeFileSync(process.argv[2],JSON.stringify(report,null,2)+"\n");
const {inventory,groups,...counts} = report;
console.log(counts);
console.table(Object.fromEntries(Object.entries(groups).map(([key,{tested,exact}])=>[key,{tested,exact}])));
