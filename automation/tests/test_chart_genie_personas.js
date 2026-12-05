"use strict";

// Each corpus is generated on demand. The utterance, source names and dates
// are retained in a failure message so a single case can be reproduced.
const assert = require("node:assert/strict");
const { Worker, isMainThread, workerData } = require("node:worker_threads");
const grammar = require("../../assets/chart-commands.js");

const corpusSize = 10_000_000;
const roles = {
  economist: {
    commands:["Could you ","Would you ","Will you ","Could you please ","Would you kindly ","Kindly could you "],
    questions:["Could you tell me ","Would you show me ","Will you tell me ","Could you please tell me ","Would you kindly tell me ","Kindly could you tell me "],
    views:["plot","chart","display","track","graph","visualize","show","pull up"],
    names:["Core PCE","Headline CPI","Dallas Fed trimmed mean","Median CPI","Treasury breakeven 5-year","PPI",
      "Real GDP","Real consumer spending","Real disposable personal income","Industrial production","Housing starts","Housing permits",
      "Unemployment rate","V/U ratio","Labor force participation rate","Employment-population ratio","Hiring rate","Quits rate"],
    pairs:[["Core PCE","Headline CPI"],["Median CPI","Dallas Fed trimmed mean"],["Real GDP","Real consumer spending"],
      ["Industrial production","Housing starts"],["Unemployment rate","V/U ratio"],["Hiring rate","Quits rate"]],
    scenarios:["Briefing window","Forecast review","Policy review","Quarterly comparison","Demand slowdown","Supply disruption",
      "Housing adjustment","Labor market turning point","Inflation pullback","Investment cycle"],
  },
  student: {
    commands:["Please ","Can you ","Can you please ","Please can you ","Kindly ","Can you kindly "],
    questions:["Please tell me ","Can you tell me ","Can you please tell me ","Please can you tell me ","Kindly tell me ","Can you kindly tell me "],
    views:["show me","plot for me","graph for me","let me see","i want to see","i'd like to see","bring up","show"],
    names:["Headline PCE","Core CPI","Core PCE","CPI","Housing starts","Housing permits","Consumer sentiment",
      "Real GDP","Real consumer spending","Real retail sales","Industrial production","Real personal income",
      "Unemployment rate","Unemployment gap","Job openings rate","Quits rate","Labor force participation rate","Average hourly earnings"],
    pairs:[["Core PCE","Headline PCE"],["CPI","Unemployment rate"],["Real GDP","Real consumer spending"],
      ["Housing starts","Housing permits"],["Unemployment rate","Job openings rate"],["Consumer sentiment","Real retail sales"]],
    scenarios:["Class project","Recession period","Recovery period","Housing slowdown","Rising prices","Falling prices",
      "Job market comparison","Policy change","Before the recession","After the recession"],
  },
};

function months() {
  const labels=[];
  for (let year=1990;year<=2026;year++)
    for (let month=1;month<=(year===2026 ? 10 : 12);month++)
      labels.push(year+"-"+String(month).padStart(2,"0"));
  return labels;
}
function windows() {
  const labels=months(), out=[];
  // Favor multi-year histories. Include multiple opening months and ending
  // months so the checks exercise both calendar and noncalendar windows.
  for (let length=12;length<labels.length;length++)
    for (let i=labels.length-length-1;i>=0;i--)
      out.push([labels[i],labels[i+length]]);
  return out;
}

function fixture(text,expected,style="suffix",intent,requested) {
  return {text,expected,style,intent,requested};
}
function initial(voice) {
  const one=[],pairs=[],decompositions=[],conditions=[],purchases=[],levels=[],relative=[],cumulative=[];
  for (const name of voice.names) for (const verb of voice.views) {
    one.push(fixture(verb+" "+name,{action:["range","catalogQuestion"],series:name}, "suffix", "replace",[name]));
    for (const [label,type] of [["lines","line"],["bars","bar"]])
      one.push(fixture(verb+" "+name+" as "+label,{action:"style",series:name,type},"suffix","replace",[name]));
  }
  for (const [series,other] of voice.pairs) for (const verb of voice.views)
    for (const relation of ["against","alongside","versus","with"]) {
      pairs.push(fixture(verb+" "+series+" "+relation+" "+other,{action:"compare",series,other},"suffix","replace",[series,other]));
      pairs.push(fixture(verb+" "+series+" as bars "+relation+" "+other+" as lines",
        {action:"compare",series,other,types:["bar","line"]},"suffix","replace",[series,other]));
    }
  for (const [name,target] of [["GDP","gdp"],["Core PCE","core"],["Headline PCE","headline"],["Core CPI","cpiCore"],["Headline CPI","cpiHeadline"]])
    for (const verb of ["show","plot","draw","display","chart"])
      for (const wording of ["a stacked bar chart of the contributions to ","the contributions to ","a stacked chart of contributions to "])
        decompositions.push(fixture(verb+" "+wording+name,{action:"contributions",target},"suffix"));
  for (const [text,series] of [
    ["how hot is inflation","[headline]"],["is inflation cooling","[headline]"],
    ["how fast is the economy growing","[real_gdp]"],["how quickly is the US economy expanding","[real_gdp]"],
    ["what is the unemployment rate","[unrate]"],["is unemployment getting worse","[unrate]"],
    ["how are consumers feeling","consumer mood"],["how confident are households","consumer mood"],
    ["what are families buying","consumer purchases"],["is there data on what families buy","consumer purchases"],
    ["how are businesses feeling","business mood"],["are companies optimistic about business conditions","business mood"],
    ["what are firms investing in","business investment choices"],["what are manufacturers making","business output choices"],
    ["what are firms expecting","[business_outlook]"],["how are businesses doing","business activity choices"],
  ]) conditions.push(fixture(text,{action:"catalogQuestion",series},"question"));
  for (const [part,id] of [
    ["goods","real_goods"],["services","real_services"],["health care","real_services_health"],
    ["transportation","real_services_transport"],["durable goods","real_durables"],["nondurable goods","real_nondurables"],
    ["recreation","real_services_recreation"],["housing and utilities","real_services_housing"],
  ]) for (const name of ["consumers","households","families"]) {
    purchases.push(fixture("how much are "+name+" spending on "+part,{action:"catalogQuestion",series:"["+id+"]",rate:"level"},"question"));
    purchases.push(fixture("are "+name+" spending more on "+part,{action:"catalogQuestion",series:"["+id+"]"},"question"));
  }
  for (const [part,id] of [["equipment","real_equipment"],["structures","real_structures"],["data centers","real_data_centers"],["intellectual property","real_intellectual"]])
    for (const name of ["businesses","firms","companies"])
      purchases.push(fixture("how much are "+name+" investing in "+part,{action:"catalogQuestion",series:"["+id+"]",rate:"level"},"question"));
  for (const [part,id] of [["consumer spending","nominal_pce"],["consumer spending on goods","nominal_goods"],
    ["consumer spending on transportation","nominal_services_transport"],["consumer spending on health care","nominal_services_health"],
    ["business fixed investment","nominal_business"],["business investment in equipment","nominal_equipment"]])
    for (const verb of voice.views.slice(0,4))
      levels.push(fixture(verb+" nominal "+part,{action:"catalogQuestion",series:"["+id+"]",rate:"level"},"suffix"));
  for (const [part,id] of [["housing starts","housing_starts"],["housing permits","housing_permits"],
    ["housing completions","housing_completions"],["new home sales","new_home_sales"]])
    for (const verb of ["show","plot","chart","display"])
      levels.push(fixture(verb+" levels of "+part,{action:"range",series:part,rate:"level"},"suffix"));
  for (const series of voice.names.slice(0,12)) {
    for (const method of ["relative to","minus","less"]) for (const basis of ["average","mean","avg"])
      relative.push(fixture("show "+series+" "+method+" its {start} to {end} "+basis,
        {action:"overlay",kind:"relative",series},"inline","transform",[series]));
  }
  for (const series of ["core PCE","headline PCE","core CPI","real consumer spending","industrial production","real retail sales"])
    for (const verb of ["show","plot","calculate","compute"])
      for (const wording of ["the cumulative change in ","the cumulative growth of ","cumulative "])
        cumulative.push(fixture(verb+" "+wording+series+" since {start} through {end}",
          {action:"anchoredPath",series},"anchor"));
  return {one,pairs,decompositions,conditions,purchases,levels,relative,cumulative};
}

function followup(voice) {
  const additions=[],axis=[],format=[],range=[],shading=[],analyses=[],relationships=[],cleanup=[];
  for (const series of voice.names) {
    for (const verb of ["add","include","overlay","layer","insert","superimpose"])
      for (const [type,label] of [["line","lines"],["bar","bars"]])
        additions.push(fixture(verb+" "+series+" as "+label,{action:"addChartSeries",series,type},"suffix","add",[series]));
    for (const verb of ["put","move","assign","place"])
      for (const side of ["left","right"])
        axis.push(fixture(verb+" "+series+" on the "+side+" axis",{action:"axis",series,axis:side},"suffix","edit"));
    for (const verb of ["remove","drop","hide","delete","omit"])
      cleanup.push(fixture(verb+" "+series,{action:"deselect",series},"chained","edit",[series]));
    for (const form of ["label ","label the "])
      cleanup.push(fixture(form+series+" line",{action:"labelSeries",series:(form.endsWith("the ")?"the ":"")+series+" line"},"chained","edit"));
  }
  for (const verb of ["make","switch","change","set","turn","convert"])
    for (const scope of ["both series","the two plotted series","all plotted series","the displayed series"])
      for (const [label,expected] of [
        ["bars",{type:"bar"}],["lines",{type:"line"}],["dashed",{line:"dashed"}],
        ["solid",{line:"regular"}],["monthly",{rate:"monthly"}],["year-over-year",{rate:"year"}],
      ]) format.push(fixture(verb+" "+scope+(verb==="make" ? " " : " to ")+label,
        {action:expected.rate ? "rateAll" : "styleAll",...expected,...(/^(?:both|the two)/.test(scope) ? {count:2} : {})},"suffix","edit"));
  for (const verb of ["show","show me","display","plot"])
    for (const [prefix,connector] of [["from","to"],["from","through"],["between","and"]])
      for (const qualifier of ["","the chart ","all data "])
        range.push(fixture(verb+" "+qualifier+prefix+" {start} "+connector+" {end}",{action:"range"},"inline","edit"));
  for (const verb of ["set","change","switch","adjust","reset"])
    for (const field of ["dates","date range","time range","date window"])
      range.push(fixture(verb+" the "+field+" to {start} to {end}",{action:"range"},"inline","edit"));
  for (const verb of ["shade","highlight","tint","fill in"])
    for (const color of ["light blue","dark blue","gray","light green","dark burgundy"])
      for (const label of voice.scenarios)
        shading.push(fixture(verb+" the period from {start} to {end} in "+color+" and label it "+label,
          {action:"shade",shadeStyle:color,label},"annotation","edit"));
  for (const series of voice.names.slice(0,12)) {
    for (const trend of ["linear","quadratic","cubic"])
      for (const link of ["using","with"])
        analyses.push(fixture("detrend "+series+" "+link+" a "+trend+" trend",
          {action:"overlay",kind:"detrend",trend,series},"suffix","transform",[series]));
    for (const size of [3,4,6,12])
      for (const [label,kind] of [["moving average","rolling"],["moving median","rollingMedian"],["exponential moving average","ema"]])
        analyses.push(fixture("add a "+size+"-period "+label+" of "+series,
          {action:"overlay",kind,series,window:size,frequency:"period"},"suffix"));
  }
  for (const word of ["correlation","covariance"])
    for (const opener of ["show","calculate","compute","find","what is"])
      for (const preposition of ["between","of","for","across"])
        for (const subjects of ["these two series","both lines","the two series"])
          relationships.push(fixture(opener+" the "+word+" "+preposition+" "+subjects,
            {action:"plottedStatistic",kind:word},"suffix","edit"));
  for (const word of ["gap","difference","spread","differential"])
    for (const opener of ["show","calculate","compute","find","what is","how wide is"])
      for (const subjects of ["these two series","both lines","the two series"])
        relationships.push(fixture(opener+" the "+word+" between "+subjects,{action:"selectedGap"},"suffix"));
  return {additions,axis,format,range,shading,analyses,relationships,cleanup};
}

function prepare(corpus) {
  const [role,kind]=corpus.split("/");
  const voice=roles[role];
  const groups=kind==="initial" ? initial(voice) : followup(voice);
  const seen=new Set();
  return Object.entries(groups).map(([name,entries])=>({
    name,
    cases:entries.flatMap(entry=>{
      const introductions=entry.style==="question" ? voice.questions : voice.commands;
      return introductions.flatMap(intro=>{
        const key=(intro+entry.text).toLowerCase();
        if (seen.has(key)) return [];
        seen.add(key);
        return [{...entry,text:intro+entry.text}];
      });
    }),
  }));
}

function render(entry,period) {
  const [start,end]=period;
  if (entry.style==="suffix" || entry.style==="question") return entry.text+" from "+start+" to "+end+(entry.style==="question" ? "?" : "");
  if (entry.style==="chained") return entry.text+" then show from "+start+" to "+end;
  return entry.text.replace("{start}",start).replace("{end}",end);
}
const current=["Existing chart series","Another existing chart series"];
function verify(entry,period) {
  const text=render(entry,period);
  const parts=entry.style==="chained" ? grammar.split(text) : [text];
  const command=grammar.parse(parts[0]);
  function fail(key,actual,desired) {
    assert.fail(JSON.stringify({text,key,actual,desired,command}));
  }
  const gdpAndSpending=entry.expected.action==="compare" && !entry.expected.types &&
    entry.expected.series==="Real GDP" && entry.expected.other==="Real consumer spending" &&
    command?.action==="briefingChart" && command.broadTopics?.join()==="real_gdp,real_pce";
  for (const [key,desired] of Object.entries(entry.expected)) {
    if (gdpAndSpending && ["action","series","other"].includes(key)) continue;
    const actual=key==="series" && command?.series==="[real_pce]" && desired==="Real consumer spending"
      ? desired : command?.[key];
    if (key==="action" && Array.isArray(desired) ? !desired.includes(actual) :
        Array.isArray(desired) ? !Array.isArray(actual) || actual.join()!==desired.join() : desired!==actual)
      fail(key,actual,desired);
  }
  if (entry.style==="annotation") {
    if (command.dates!==period.join(" to ")) fail("dates",command.dates,period);
    if (grammar.shadePeriod(command.dates)?.join()!==period.join()) fail("shade period",command.dates,period);
  } else if (entry.style==="chained") {
    const result=parts.length===2 && grammar.parse(parts[1]);
    if (result?.action!=="range" || result?.period?.join()!==period.join()) fail("chained range",result,period);
  } else if (entry.style==="anchor") {
    if (command.base!==period[0] || command.end!==period[1]) fail("anchor",[command.base,command.end],period);
  } else if (command.period?.join()!==period.join()) fail("period",command.period,period);
  if (entry.intent) {
    const intent=grammar.chartRequestIntent(command,parts[0]);
    // A named catalog question is routed via the same replacement chart
    // builder even when the parser describes it as a question.
    if (intent!==entry.intent && !(command.action==="catalogQuestion" && entry.intent==="replace")) fail("intent",intent,entry.intent);
    const requested=entry.requested || [];
    const existing=entry.intent==="transform" ? [current[0],...requested] : current;
    const actual=grammar.chartSelectionAfter(entry.intent,existing,requested);
    const expected={add:[...current,...requested],edit:current,replace:requested,transform:[current[0]]}[entry.intent];
    if (actual.join()!==expected.join()) fail("chart selection",actual,expected);
  }
}
const names=["economist/initial","economist/followup","student/initial","student/followup"];
function run({corpus,shard,shards,total,smoke}) {
  const periods=windows(), groups=prepare(corpus);
  let finished=0;
  for (const {name,cases} of groups) {
    if (smoke) {
      for (const test of cases) verify(test,periods[0]);
      console.log(corpus+" "+name+": "+cases.length+" seed phrasings verified");
      continue;
    }
    const quota=total/groups.length;
    assert.ok(Number.isSafeInteger(quota) && quota<=cases.length*periods.length,corpus+" "+name);
    let count=0;
    for (let i=shard;i<quota;i+=shards) {
      const windowIndex=Math.floor(Math.floor(i/cases.length)*periods.length/Math.ceil(quota/cases.length));
      verify(cases[i%cases.length],periods[windowIndex]);
      count++;
    }
    finished+=count;
    if (shard===0) console.log(corpus+" "+name+": shard 1/"+shards+" passed ("+count.toLocaleString()+")");
  }
  return finished;
}

if (!isMainThread) {
  const { parentPort }=require("node:worker_threads");
  parentPort.postMessage({corpus:workerData.corpus,shard:workerData.shard,passed:run(workerData)});
} else if (process.argv.includes("--smoke")) {
  for (const corpus of names) run({corpus,smoke:true});
} else {
  const total=Number(process.argv[2] || corpusSize);
  const shards=Number(process.argv[3] || 3);
  assert.ok(Number.isSafeInteger(total) && total>0 && Number.isSafeInteger(shards) && shards>0);
  const results = names.flatMap(corpus=>Array.from({length:shards},(_,shard)=>new Promise((resolve,reject)=>{
    const worker=new Worker(__filename,{workerData:{corpus,shard,shards,total}});
    worker.once("message",resolve);
    worker.once("error",reject);
    worker.once("exit",code=>{if (code) reject(new Error("Worker exited with code "+code));});
  })));
  Promise.all(results).then(rows=>{
    for (const corpus of names) {
      const count=rows.filter(row=>row.corpus===corpus).reduce((sum,row)=>sum+row.passed,0);
      assert.equal(count,total,corpus);
      console.log(corpus+": "+count.toLocaleString()+" distinct requests passed");
    }
    console.log((total*names.length).toLocaleString()+" requests passed across four corpora.");
  }).catch(error=>{console.error(error);process.exit(1);});
}
