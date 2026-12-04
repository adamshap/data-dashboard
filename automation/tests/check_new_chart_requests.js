"use strict";

const assert = require("node:assert/strict");
const grammar = require("../../assets/chart-commands.js");

const openers = ["Could you please","Would you please","Can you please","Could you kindly",
  "Would you kindly","Will you please","Please could you","Please would you"];
const months = ["January","February","March","April","May","June","July","August","September","October","November","December"];
const subjects = [
  ["both",2],["both series",2],["both of them",2],["them both",2],["the two plotted series",2],
  ["both charts",2],["both of the displayed plots",2],["the three plotted series",3],
  ["all plotted series"],["all of the current indicators"],["the displayed series"],["them all"],
];
const formats = [
  ["lines","line"],["line charts","line"],["line plots","line"],["a line graph","line"],
  ["bars","bar"],["bar charts","bar"],["bar plots","bar"],["columns","bar"],["column charts","bar"],
];
const rates = [
  ["m/m","monthly"],["month-on-month","monthly"],["monthly","monthly"],["mom","monthly"],
  ["y/y","year"],["annual","year"],["year-over-year","year"],
  ["1m annualized","annualized"],["3m annualized","three"],["six-month annualized","six"],["levels","level"],
];
const formatting = [
  ["make",[" "," as "," into "]],["switch",[" to "," into "]],["change",[" to "," into "]],
  ["set",[" to "," as "]],["turn",[" into "]],["convert",[" into "," to "]],["replot",[" as "," in "]],
  ["format",[" as "]],["adjust",[" to "]],["modify",[" to "]],["reformat",[" as "]],
];
const measures = {
  inflation:["Headline PCE","Core PCE","Headline CPI","Core CPI","Dallas Fed trimmed mean","Median CPI","PPI",
    "Core goods PCE","PCE services","Shelter CPI","PCE goods","Core services PCE","Treasury breakeven"],
  spending:["Real GDP","Real consumer spending","Real GDP per capita","Real PCE goods","Real PCE services",
    "Industrial production","Housing starts","Housing completions","Housing permits","Real personal income",
    "Real disposable personal income","Real retail sales"],
  labor:["Unemployment rate","V/U ratio","U-6","Labor force participation rate","Employment-population ratio",
    "Hiring rate","Quits rate","Job openings rate","Average hourly earnings","Nonfarm business unit labor costs",
    "Initial claims per 1,000 payroll jobs","Long-term unemployed"],
};
const eventLabels=["Policy meeting","Rate decision","Data release","Market turning point","Survey release",
  "GDP release","Budget announcement","Inflation release","Reopening","Forecast revision","Oil price shock",
  "Labor report","Federal budget","Production slowdown","Investment rebound","Market volatility","Housing report",
  "Supply disruption","Fiscal announcement","Policy change"];
const shadeLabels=["Comparison window","Policy window","Benchmark period","Reference period","Inflation episode",
  "Spending slowdown","Labor market recovery","Forecast period","Market adjustment","Supply shock"];

function* dateWindows() {
  for (const offset of [12,24,36,6,18,3,9,48]) {
    for (let index=0; index<12*45-offset; index++) {
      const dates=[index,index+offset].map(m=>months[m%12]+" "+(1980+Math.floor(m/12)));
      yield dates;
    }
  }
}
function* groupRequests(period,withRate) {
  const dateSuffix=" from "+period[0]+" to "+period[1];
  for (const opener of openers) for (const [verb,joins] of formatting)
    for (const [subject,count] of subjects) for (const join of joins) for (const [label,type] of formats) {
      const lead=opener+" "+verb+" "+subject+join;
      if (withRate) {
        for (const [rateLabel,rate] of rates) yield [lead+rateLabel+" as "+label+dateSuffix,
          {action:"rateAll",count,rate,type,period}];
      } else yield [lead+label+dateSuffix,{action:"styleAll",count,type,period}];
    }
}
function* chartRequests(period,family) {
  const [start,end]=period;
  for (const opener of openers) for (const series of Object.values(measures)) for (const [i,name] of series.entries()) {
    if (family==="named benchmarks") {
      for (const verb of ["add","overlay","include","show","draw","plot","insert"])
        for (const basis of ["average","avg","mean"]) for (const link of [" "," for "," of "])
          for (const destination of [" to the chart"," on the same graph"," on the plot",""])
            yield [opener+" "+verb+" the "+start+" to "+end+" "+basis+link+name+destination,
              {action:"showRemovedComponent",component:"average",adjustedSeries:name,period,namedAverage:true}];
    } else if (family==="comparisons") {
      const other=series[(i+3)%series.length];
      for (const verb of ["show","plot","graph","draw","display","visualize","chart","view"])
        for (const link of ["alongside","on the same chart as","paired with","in comparison with","compared with","against"])
          for (const [first,second] of [["bar","line"],["line","bar"]])
            yield [opener+" "+verb+" "+name+" as "+first+"s "+link+" "+other+" as "+second+"s from "+start+" to "+end,
              {action:"compare",series:name,other,types:[first,second],period}];
    } else {
      for (const verb of ["show","plot","graph","draw","display","visualize","chart","view"])
        for (const relation of ["relative to","minus","less","in relation to","with respect to","as a deviation from"])
          for (const basis of ["average","mean","avg"])
            yield [opener+" "+verb+" "+name+" "+relation+" its "+basis+" over "+start+" to "+end,
              {action:"overlay",kind:"relative",series:name,period}];
    }
  }
}
function* annotationRequests(period,shading) {
  const [start,end]=period;
  for (const opener of openers) {
    if (shading) {
      for (const verb of ["shade","tint","highlight","fill in","mark"])
        for (const color of ["light blue","dark blue","gray","light green","dark burgundy"])
          for (const label of shadeLabels)
            yield [opener+" "+verb+" the period from "+start+" to "+end+" in "+color+" and label it "+label,
              {action:"shade",label,shadeStyle:color,dates:start+" to "+end}];
    } else {
      for (const verb of ["add","put","draw","mark","place","insert"])
        for (const label of eventLabels)
          for (const noun of ["event line","event marker","event bar"])
            yield [opener+" "+verb+" an "+noun+" at "+start+" labeled "+label,
              {action:"event",date:start,label}];
    }
  }
}

const families = ["chart types","combined rates and styles","comparisons","historical adjustments","named benchmarks","events","shading"];
function run(family,limit) {
  const seen=new Set();
  for (const period of dateWindows()) {
    const requests=family==="chart types" || family==="combined rates and styles"
      ? groupRequests(period,family==="combined rates and styles")
      : ["comparisons","historical adjustments","named benchmarks"].includes(family)
        ? chartRequests(period,family)
        : annotationRequests(period,family==="shading");
    for (const [request,expected] of requests) {
      const key=request.toLowerCase();
      if (seen.has(key)) continue;
      const parsed=grammar.parse(request);
      assert.ok(parsed,request);
      for (const [property,value] of Object.entries(expected)) assert.deepEqual(parsed[property],value,request+" · "+property);
      seen.add(key);
      if (seen.size%250_000===0) console.log(family+": "+seen.size.toLocaleString("en-US")+" passed");
      if (seen.size===limit) {
        console.log(family+": "+limit.toLocaleString("en-US")+" distinct requests verified");
        return;
      }
    }
  }
  assert.equal(seen.size,limit,family+" request supply");
}

const perFamily=process.argv[2]==="--full" ? null : Number(process.argv[2] || 1000);
const requested=process.argv[3];
assert.ok(perFamily===null || (Number.isSafeInteger(perFamily) && perFamily>0));
const fullQuotas={"chart types":800_000,"combined rates and styles":800_000,comparisons:800_000,
  "historical adjustments":400_000,"named benchmarks":400_000,events:900_000,shading:900_000};
const quota=family=>perFamily ?? fullQuotas[family];
if (requested) {
  assert.ok(families.includes(requested),requested);
  run(requested,quota(requested));
} else {
  for (const family of families) run(family,quota(family));
}
