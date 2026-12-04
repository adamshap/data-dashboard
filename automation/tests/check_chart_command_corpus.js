"use strict";
const assert = require("node:assert/strict");
const {createWriteStream} = require("node:fs");
const {Readable} = require("node:stream");
const {pipeline} = require("node:stream/promises");
const {createGzip} = require("node:zlib");
const commands = require("../../assets/chart-commands.js");

const catalogs = {
  inflation: ["Headline PCE", "Core PCE", "Headline CPI", "Core CPI", "Dallas Fed trimmed mean", "Median CPI",
    "PPI", "Core goods PCE", "PCE services", "Shelter CPI", "Owners' equivalent rent", "PCE goods", "Core services PCE"],
  spending: ["Real GDP", "Real consumer spending", "Real GDP per capita", "Real PCE goods", "Real PCE services",
    "Industrial production", "Housing starts", "Housing completions", "Housing permits",
    "Real personal income", "Real disposable personal income", "Real retail sales"],
  labor: ["Unemployment rate", "V/U ratio", "U-6", "Labor force participation rate", "Employment-population ratio",
    "Hiring rate", "Quits rate", "Job openings rate", "Average hourly earnings", "Nonfarm business unit labor costs",
    "Initial claims per 1,000 payroll jobs", "Long-term unemployed"],
};
const growth = {
  inflation: ["Headline PCE", "Core PCE", "Headline CPI", "Core CPI", "Dallas Fed trimmed mean",
    "PCE services", "Core goods PCE", "PCE goods", "Core services PCE"],
  spending: ["Real GDP", "Real consumer spending", "Real PCE goods", "Real PCE services", "Industrial production",
    "Real GDP per capita", "Real personal income", "Real disposable personal income", "Real retail sales", "Housing starts"],
  labor: ["Average hourly earnings", "Nonfarm business unit labor costs"],
};
const targets = [
  ["inflation","Headline PCE","headline"],
  ["inflation","Core PCE","core"],
  ["inflation","PCE goods","goods"],
  ["inflation","PCE services","services"],
  ["inflation","Non-housing services","supercore"],
  ["inflation","Supply and demand driven inflation","supplyDemandHeadline"],
  ["spending","Real GDP","gdp"],
];
const headings = ["Make a","Build a","Could you draw a","Show me a","Produce a","Put together a",
  "Give me a","Can we get a","I need a","I'd like a","Render a","Display a","Draw a","Let's make a",
  "Prepare a","Create a","Can I see a","Let me see a","Plot for me a","I want to see a",""];
const chartWords = ["chart","plot","graph"];
const links = ["of","for","showing","tracking","that shows","featuring","that plots","with","displaying","covering"];
const pairLinks = ["against","alongside","along with","versus","with","paired with","on the same chart as",
  "in comparison with","shown alongside","plotted against","stacked up against","side-by-side with",
  "on the same graph as","on the same plot as","juxtaposed with","in the same chart as","together with","vs."];
const show = ["Plot","Show me","Graph","Let's chart","View","Can we plot","I need to see","I'd like to graph",
  "Track","Pull up the history of","Show the trajectory of","Bring onto the screen","Draw the series for","Plot the path of","Plot for me","I want to see","I'd love to see",
  "I need to plot","Could I have a look at","Can I take a look at","Graph for me",
  "Bring up the chart for","Pull up the data for","Chart the course of"];
const rateNames = [["monthly","monthly"],["monthly","m/m"],["annualized","1m annualized"],
  ["year","annual"],["year","y/y"],["year","year over year"],["year","12-month growth"],
  ["three","3m annualized"],["three","three-month annualized"],["six","6m annualized"]];
const startMonth = ["January","February","March","April","May","June","July","August","September","October","November","December"];

function* windows() {
  for (let offset=1;offset<=8;offset++) {
    for (let year=2012;year+offset<=2025;year++) {
      for (let month=0;month<12;month++) yield [startMonth[month]+" "+year,startMonth[month]+" "+(year+offset)];
    }
  }
}

const statistics = ["standard deviation","variance","interquartile range","median","minimum","maximum","count"];
const statVerbs = ["What's","Calculate","Compute","Find","Report","Tell me","Work out","Give"];

function* transformations(family, tab, name, other, period) {
  const [start,end]=period;
  const dates=" between "+start+" and "+end;
  if (family==="distribution") {
    for (const kind of statistics) for (const verb of statVerbs) for (const link of ["of","for"])
      yield [tab,verb+" the "+kind+" "+link+" "+name+dates,{action:"stat",kind,series:name,period}];
  } else if (family==="percentiles") {
    for (const percentile of [5,10,25,50,75,90,95,99]) for (const lead of ["Calculate the","What's the","The"])
      for (const link of ["of","for"])
        yield [tab,lead+" "+percentile+"th percentile "+link+" "+name+dates,{action:"stat",kind:"percentile",percentile,series:name,period}];
  } else if (family==="correlation" || family==="covariance") {
    for (const verb of statVerbs) for (const link of ["between","of","for","across","among"])
      for (const conjunction of ["and","with","versus"])
        yield [tab,verb+" the "+family+" "+link+" "+name+" "+conjunction+" "+other+dates,
          {action:"stat",kind:family,series:name,other,period}];
  } else if (family==="arithmetic") {
    for (const [verb,join,kind] of [["Multiply","by","multiply"],["Divide","by","divide"],["Subtract","from","subtract"]])
      yield [tab,verb+" "+name+" "+join+" "+other+dates,
        {action:"overlay",kind,series:kind==="subtract"?other:name,other:kind==="subtract"?name:other,period}];
  } else if (family==="HP filter") {
    for (const filter of ["HP","Hodrick-Prescott"]) {
      for (const [label,kind] of [["trend","hpTrend"],["cycle","hpCycle"]]) for (const link of ["for","of"])
        for (const verb of ["Show","Plot","Add"])
          yield [tab,verb+" the "+filter+" "+label+" "+link+" "+name+dates,{action:"overlay",kind,series:name,period}];
      for (const link of ["using","with"])
        yield [tab,"Detrend "+name+" "+link+" the "+filter+" filter"+dates,{action:"overlay",kind:"hpCycle",series:name,period}];
    }
  } else if (family==="detrending") {
    for (const trend of ["linear","quadratic","cubic","exponential","logarithmic","power"])
      yield [tab,"Detrend "+name+" using a "+trend+" trend"+dates,{action:"overlay",kind:"detrend",trend,series:name,period}];
  } else if (family==="trailing baseline") {
    for (const years of [2,3,4,5,7,10,12,15,20]) for (const basis of ["average","mean"])
      for (const [verb,kind] of [["Smooth","trailingTrend"],["Detrend","trailingCycle"]])
        yield [tab,verb+" "+name+" using the "+years+"-year trailing "+basis+dates,
          {action:"overlay",kind,years,series:name,period}];
  } else if (family==="normalization") {
    for (const [text,kind] of [["Standardize","standardize"],["Difference","difference"],["Take the natural log of","log"],
      ["Take the log of","log"],["Log","log"]])
      yield [tab,text+" "+name+dates,{action:"overlay",kind,series:name,period}];
  } else if (family==="relative average") {
    for (const intro of show) for (const relation of ["relative to","minus","less"])
      for (const basis of ["average","avg","mean"])
        yield [tab,intro+" "+name+" "+relation+" its "+basis+dates,{action:"overlay",kind:"relative",series:name,period}];
  }
}

function* requests(family) {
  for (const period of windows()) {
    const [start,end]=period;
    const dates=" between "+start+" and "+end;
    for (const [tab,series] of Object.entries(catalogs)) {
      for (const [index,name] of series.entries()) {
        const other=series[(index+3)%series.length];
        if (family==="chart") {
          for (const title of headings) for (const noun of chartWords) for (const style of ["line","bar","column"]) {
            const link=links[(index+title.length+noun.length)%links.length];
            yield [tab,[title,style,noun,link,name].filter(Boolean).join(" ")+dates,{action:"range",series:name,type:style==="line"?"line":"bar",period}];
          }
        } else if (family==="front dates") {
          for (const intro of show) for (const prefix of ["From","Between","For","Over"]) {
            const join=prefix==="Between"?" and ":" to ";
            yield [tab,prefix+" "+start+join+end+", "+intro+" "+name,{action:"range",series:name,period}];
          }
        } else if (family==="comparisons") {
          for (const intro of show) for (const link of pairLinks) {
            yield [tab,intro+" "+name+" "+link+" "+other+dates,{action:"compare",series:name,other,period}];
          }
        } else if (family==="mixed charts") {
          for (const intro of show) for (const link of pairLinks) {
            yield [tab,intro+" "+name+" as bars "+link+" "+other+" as a line chart"+dates,
              {action:"compare",series:name,other,types:["bar","line"],period}];
          }
        } else if (family==="benchmark") {
          for (const intro of ["Show","Plot","Draw","Calculate","Please show","Could you draw","Let's chart"])
            for (const historical of ["historical","historic","long-run"]) for (const basis of ["average","mean"]) {
              yield [tab,intro+" the "+historical+" "+basis+" of "+name+dates,{action:"historicalAverage",series:name,period}];
            }
        } else if (family==="rolling") {
          if (/GDP|unit labor costs/i.test(name)) continue;
          for (const size of [3,4,6,9,12,18,24]) for (const title of ["Add","Show","Plot","Could you show","Please add"])
            for (const [label,kind] of [["moving average","rolling"],["moving median","rollingMedian"],["exponential moving average","ema"]]) {
              yield [tab,title+" a "+size+"-month "+label+" of "+name+dates,
                {action:"overlay",kind,series:name,window:size,frequency:"month",period}];
            }
        } else if (family==="trends") {
          for (const trend of ["linear","quadratic","cubic","exponential","logarithmic","power"])
            for (const intro of ["Add","Please add","Can you add","Could you add","Would you add"])
              for (const bridge of ["for","of","to"]) {
                yield [tab,intro+" a "+trend+" trend line "+bridge+" "+name+dates,{action:"overlay",kind:"trend",series:name,trend,period}];
              }
        } else if (family==="rates" && growth[tab].includes(name)) {
          for (const title of headings) for (const [rate,wording] of rateNames) for (const format of ["line","bar"]) {
            if (name==="Dallas Fed trimmed mean" && rate==="three") continue;
            if (/GDP|unit labor costs/i.test(name) && ["monthly","annualized"].includes(rate)) continue;
            for (const query of [wording+" "+name,name+" in "+wording]) {
              yield [tab,[title,format,"chart of",query].filter(Boolean).join(" ")+dates,{action:"range",type:format,period,query:{name,rate}}];
            }
          }
        } else if (family==="cumulative" && tab!=="labor" && growth[tab].includes(name)) {
          for (const intro of show) for (const form of ["cumulative growth of","cumulative change in",
            "cumulative percentage growth for","compounded growth in","cumulative"]) {
            yield [tab,intro+" "+form+" "+name+" since "+start+" through "+end,
              {action:"anchoredPath",kind:"cumulativeGrowth",series:name,base:start,end}];
          }
        } else if (family==="arithmetic") {
          for (const alternative of series.filter(candidate=>candidate!==name))
            yield* transformations(family,tab,name,alternative,period);
        } else {
          yield* transformations(family,tab,name,other,period);
        }
      }
    }
    if (family==="contributions") {
      for (const [tab,name,target] of targets) for (const form of ["of","for","showing","with"])
        for (const chart of ["stacked bars","stacked columns","stacked bar chart","stacked column chart","stacked chart"])
          for (const basis of ["contributions to","contributions for","the category contributions to","the component contributions to"]) {
            yield [tab,"Show "+chart+" "+form+" "+basis+" "+name+dates,{action:"contributions",target,barsOnly:true,period}];
          }
    }
  }
}

function check(tab,text,expected) {
  const result=commands.parse(text);
  assert.ok(result,tab+" · "+text);
  for (const [property,value] of Object.entries(expected)) {
    if (property==="query") assert.deepEqual(commands.seriesQuery(result.series),value,text);
    else assert.deepEqual(result[property],value,text+" · "+property);
  }
}

async function main() {
  const families=["chart","front dates","comparisons","mixed charts","benchmark","rolling","trends","rates","cumulative","contributions",
    "distribution","percentiles","correlation","covariance","arithmetic","HP filter","detrending","trailing baseline",
    "normalization","relative average"];
  const count=Number(process.argv[2] ?? 500000);
  const output=process.argv[3];
  assert.ok(Number.isSafeInteger(count) && count>=families.length && count%families.length===0,"Use a positive multiple of "+families.length+".");
  const seen=new Set();
  const coverage={};
  function* validate() {
    for (const family of families) {
      let covered=0;
      for (const [tab,text,expected] of requests(family)) {
        const identity=text.toLowerCase();
        if (seen.has(identity)) continue;
        seen.add(identity);
        check(tab,text,expected);
        coverage[tab]=(coverage[tab]||0)+1;
        if (output) yield JSON.stringify({tab,family,text,expected})+"\n";
        if (++covered===count/families.length) break;
      }
      assert.equal(covered,count/families.length,family);
      process.stdout.write(family+": "+covered.toLocaleString("en-US")+" verified\n");
    }
  }
  if (output) await pipeline(Readable.from(validate()),createGzip(),createWriteStream(output,{flags:"wx"}));
  else for (const _ of validate()) {}
  console.log(seen.size.toLocaleString("en-US")+" distinct requests verified.",coverage);
}
main().catch(error=>{console.error(error);process.exitCode=1;});
