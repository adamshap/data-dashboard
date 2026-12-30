import assert from "node:assert/strict";
import "./test_population_inflation.mjs";
import {readFileSync} from "node:fs";
import {parse,edit,makeModel,csvRows,configuration,referenceIds} from "../../assets/briefing-charts.mjs";

const read=name=>JSON.parse(readFileSync(new URL("../../"+name,import.meta.url)));
const data=read("data.json");
data.spf_inflation=read("automation/spf-inflation.json");
data.outlook_models={headline:{3:read("barometer-quarter.json"),12:read("barometer-year.json")},
  cpi:read("barometer-measures.json").measures.cpi};
const bases=["CPI","PCE","CPI and PCE"].map(s=>parse(s+" with forecasts"));
const make=c=>makeModel(c,data,null,()=>false);
const nextPce=parse("show the next quarter SPF PCE forecast");
const nextCore=edit("switch to core PCE",nextPce);
for (const [command,id,label] of [
  [nextCore,"exp_spf_core_pce_next","SPF core PCE"],
  [edit("switch to headline PCE",nextCore),"exp_spf_pce_next","SPF PCE"]
]) {
  const model=make(command);
  assert.deepEqual(referenceIds(command),[id]);
  assert.equal(model.bars[0].label,label);
  assert.ok(model.subtitle.startsWith(label+" · "));
  const series=data.series.find(row=>row.id===id);
  assert.equal(model.bars[0].forecasts[0].estimate,series.rates.reported[data.dates.indexOf(series.through)]);
  for (const request of ["switch to CPI","switch to both measures"])
    assert.match(edit(request,command).error,/specific to PCE/);
}

const starts=bases.map(make);
const specs=[
  ["ny",["1Y","3Y","5Y"],["NY Fed","new york fed expectations","N.Y. Fed","NYFED SCE","survey of consumer expectations"]],
  ["mich",["1Y","5–10Y"],["Michigan","UMich inflation expectations","U of Michigan","michgan","Michigan survey"]],
  ["market",["1Y","5Y","10Y","5y5y"],["market pricing","treasury breakevens","TIPS","break evens","market implied expectations"]],
  ["cleveland",["1Y","5Y","10Y"],["Cleveland Fed","Cleve Fed","Cleveland inflation expectations","Clevland Fed","Cleveland's estimates"]],
  ["bie",["1Y"],["Atlanta Fed BIE","business inflation expectations","BIE","Atlanta Fed","business unit costs"]],
  ["model",["3M","12M"],["EconHeatmap","dashboard forecasts","your model","our forecasts","barometer estimates"]],
  ["spf",["1Y","5Y","10Y"],["SPF","professional forecasters","Philly Fed","Philadelphia Fed","Survey of Professional Forecasters"]],
  ["market",["5y5y"],["5y5y","5y 5y forward","5 by 5","5 yr 5 yr forward","5year 5year breakeven"]],
  ["ny",["3Y"],["3yr SCE","3-year NY Fed expectations","New York Fed 3y","NY Fed three years ahead","3 yr ahead NYFED"]],
  ["mich",["5–10Y"],["long run Michigan","UMich long term","Michigan 5-10 year","5 to 10 yr michigan","Michigan longer term"]]
];
const lead=["","use ","show ","switch to ","replace the bars with ","swap SPF for ","put in ","go with ",
  "what about ","how about ","change the forecasts to ","try ","plot ","make it ","replace that with ",
  "swtich to ","do ","now use ","same chart but ","give me ","change the source to ","switch the bars to ",
  "switch from SPF to ","can you use ","let's use "];
const tail=[""," please"," instead"," for the bars"," for expectations"," for the outlook"," on this chart"," for the forecast"];
const seen=new Set(),misses=new Map();
const validated=new Set();
for (const [source,terms,names] of specs) for (const name of names) for (const start of lead) for (const end of tail) {
  const text=start+name+end;
  assert.ok(!seen.has(text),text);
  const n=seen.size%3;
  seen.add(text);
  const base=bases[n],standalone=parse(text);
  if (text==="SPF") {
    assert.deepEqual(standalone,{kind:"spfOutlook",source:"spf",terms:["1Y","5Y","10Y","5y5y"]});
    continue;
  }
  // Some unqualified prompts also name a historical series. Refer to the
  // forecast chart explicitly when testing substitutions with those prompts.
  const prompt=end===" on this chart" ? text : text+" on this chart";
  const after=edit(prompt,{...base,source:source==="spf"?"ny":"spf"});
  if (standalone || after?.source!==source || after.measure!==base.measure || String(after.terms)!==String(terms)) {
    const key=source+" / "+name+" / "+JSON.stringify(after);
    if(!misses.has(key)) misses.set(key,text);
    continue;
  }
  const model=make(after);
  assert.deepEqual(model.lines,starts[n].lines,text);
  assert.deepEqual(model.dates,starts[n].dates,text);
  assert.deepEqual(model.terms,terms,text);
  const key=[n,source,terms].join("/");
  if (validated.has(key)) continue;
  validated.add(key);
  assert.ok(model.note && !model.subtitle.includes(model.note),text);
  if (source!=="model") assert.ok(model.subtitle.includes(model.date),text);
  if (source!=="spf") {
    for (const line of model.lines) {
      const last=model.dates[line.values.findLastIndex(Number.isFinite)];
      const month=new Date(last+"-01T00:00Z").toLocaleString("en-US",{month:"long",year:"numeric",timeZone:"UTC"});
      assert.ok(model.note.includes(line.label+" through "+month),text);
    }
    if (source==="market") assert.match(model.subtitle,/risk premiums/);
    if (source==="model") assert.match(model.subtitle,/Annualized/);
  }
  const paired=source==="model"||source==="spf";
  assert.equal(model.bars.length,paired?model.lines.length:1,text);
  for (const [i,b] of model.bars.entries()) for (const [j,f] of b.forecasts.entries()) {
    assert.equal(Number.isFinite(f.estimate),true,text);
    assert.equal(Number.isFinite(f.p25)&&Number.isFinite(f.p75),source==="spf",text);
    if(!paired) {
      const s=data.series.find(s=>s.id===referenceIds(after)[j]);
      assert.equal(f.estimate,s.rates.reported[data.dates.indexOf(s.through)]);
    } else if(source==="model") {
      assert.equal(f.estimate,data.outlook_models[model.lines[i].id][parseInt(f.term)].value);
    }
  }
  assert.equal(csvRows(model).length,1+120*model.lines.length+model.bars.length*terms.length);
  for(const png of [true,false]){
    const plot=configuration(model,png);
    if (terms.length===4) {
      const axis={chart:{width:png?2220:288},options:plot.options.scales.x,
        ticks:plot.data.labels.map((_,value)=>({value}))};
      axis.options.afterBuildTicks(axis);
      const shown=axis.ticks.filter(t=>t.value>=model.dates.length)
        .flatMap(t=>axis.options.ticks.callback.call(axis,t.value)).filter(Boolean);
      assert.deepEqual(shown,terms);
    }
    const bars=plot.data.datasets.filter(d=>d.type==="bar");
    assert.equal(bars.length,model.bars.length);
    for(const [index,bar] of bars.entries())
      assert.deepEqual(bar.data.filter(Number.isFinite),model.bars[index].forecasts.map(f=>f.estimate));
  }
}
assert.equal(seen.size,10000);
for (const [key,example] of [...misses].slice(0,15)) console.log(key,example);
assert.equal(misses.size,0);
for(const q of ["Michigan sentiment","NY Fed manufacturing","Atlanta Fed GDPNow","10 year treasury yields",
  "plot 5 year breakevens vs inflation","show real GDP","last 5 years","make this a scatter","change to PCE y/y",
  "NY Fed 5-year inflation expectations","Michigan long-term inflation expectations","five year treasury breakeven","SPF PCE next quarter"])
  assert.equal(edit(q,bases[0]),null,q);
assert.ok(edit("use 10 year NY Fed expectations",bases[1]).error);
assert.deepEqual(edit("change to PCE",bases[0]),bases[1]);

for (const [text,ids,terms] of [
  ["SPF 5yr5yr forward",["cpi","headline"],["5y5y"]],
  ["SPF 5 year and 5y5y PCE forecasts",["headline"],["5Y","5y5y"]],
  ["quarterly SPF core CPI forecasts",["core_cpi"],["q0","q1","q2","q3","q4"]],
  ["annual SPF core inflation forecasts",["core_cpi","core"],["y0","y1","y2"]],
  ["SPF 3-year forward 2-year CPI forecast",["cpi"],["3y2y"]]
]) {
  const outlook=make(parse(text));
  assert.deepEqual(outlook.lines.map(line=>line.id),ids,text);
  assert.deepEqual(outlook.terms,terms,text);
  assert.equal(outlook.sourceKey,"spf",text);
  for (const bar of outlook.bars) for (const forecast of bar.forecasts)
    assert.ok([forecast.estimate,forecast.p25,forecast.p75].every(Number.isFinite),text);
  assert.equal(csvRows(outlook).length,1+120*ids.length+ids.length*terms.length,text);
}
const forward=make(parse("SPF 5y5y"));
assert.deepEqual(forward.bars.map(bar=>bar.forecasts[0].estimate),
  [data.spf_inflation.cpi["5y5y"].estimate,data.spf_inflation.pce["5y5y"].estimate]);
const spread=make(parse("show spf 5yr minus 1yr"));
assert.deepEqual(parse("spf 5 yr minus 1yr"),parse("show spf 5yr minus 1yr"));
assert.equal(spread.date,data.spf_inflation.survey);
assert.deepEqual(spread.terms,["5Y − 1Y"]);
const differences=["cpi","pce"].map(measure=>{
  const forecasts=data.spf_inflation[measure];
  return Number((forecasts[5].estimate-forecasts[1].estimate).toFixed(4));
});
assert.deepEqual(configuration(spread).data.datasets[0].data,differences);
assert.deepEqual(csvRows(spread).slice(1).map(row=>row.at(-1)),differences);
const pceSpread=make(parse("show PCE SPF 1-year - 5-year"));
assert.deepEqual(configuration(pceSpread).data.datasets[0].data,[-differences[1]]);
for (const previous of [undefined,bases[1],parse("quarterly SPF core CPI forecasts")]) {
  const shortcut=make(parse(" spf ",previous));
  assert.equal(shortcut.date,data.spf_inflation.survey);
  assert.deepEqual(shortcut.lines.map(line=>line.id),["cpi","headline"]);
  assert.deepEqual(shortcut.terms,["1Y","5Y","10Y","5y5y"]);
  const bars=configuration(shortcut).data.datasets.filter(dataset=>dataset.type==="bar");
  assert.deepEqual(bars.map(bar=>bar.data.filter(Number.isFinite)),
    ["cpi","pce"].map(measure=>[1,5,10,"5y5y"].map(term=>data.spf_inflation[measure][term].estimate)));
  assert.deepEqual(parse("spf 5y5y",previous),parse("spf 5y5y"));
  for (const request of ["spf 5 year","spf 5yr","spf five-year","show SPF 5-year forecast"]) {
    const fiveYear=make(parse(request,previous));
    assert.deepEqual(fiveYear.terms,["5Y"],request);
    assert.deepEqual(fiveYear.lines.map(line=>line.id),["cpi","headline"],request);
    assert.deepEqual(fiveYear.bars.map(bar=>bar.forecasts[0].estimate),
      ["cpi","pce"].map(measure=>data.spf_inflation[measure][5].estimate),request);
  }
}
console.log(seen.size+" distinct forecast changes passed across CPI, PCE and combined history.");
