"use strict";
const assert = require("node:assert/strict");
const commands = require("../../assets/chart-commands.js");

assert.deepEqual(commands.split("Add CPI then show the average of CPI between 2016 and 2019; show CPI as bars"), [
  "Add CPI", "show the average of CPI between 2016 and 2019", "show CPI as bars",
]);
assert.deepEqual(commands.split("What is the correlation between CPI and PCE and then remove PCE?"), [
  "What is the correlation between CPI and PCE", "remove PCE?",
]);
assert.deepEqual(commands.parse("Compare y/y core PCE inflation against the average level between 2016 and 2019"), {
  action:"overlay", kind:"benchmark", series:"y/y core PCE inflation", period:["2016","2019"],
});
for (const lead of ["Add","Add back","Plot","Overlay","Draw","Put in","Could you show","I'd like to see","Include"]) {
  for (const name of ["pre-pandemic","pre-pandmeic","pre pandemic","prepandamic","pre-pendemic","pre-COVID"]) {
    for (const average of ["avg","mean","average line"]) {
      assert.deepEqual(commands.parse(lead+" the "+name+" "+average), {
        action:"showRemovedComponent",component:"average",period:["2016","2019"],
      },lead+" "+name+" "+average);
    }
  }
  for (const [label,period] of [
    ["2017–19 avg",["2017","19"]],
    ["average from March 2018 to June 2022",["March 2018","June 2022"]],
    ["historical mean between 1990 and 2000",["1990","2000"]],
  ]) assert.deepEqual(commands.parse(lead+" the "+label),{action:"showRemovedComponent",component:"average",period});
}
for (const phrase of ["What did you subtract?", "Show what you detrended by", "Show what was subtracted",
  "Plot the trend you used to detrend it", "Put what you took out on the chart", "Overlay the removed component",
  "Show both the detrended series and what you removed", "Show what the model subtracted"]) {
  assert.equal(commands.parse(phrase)?.action,"showRemovedComponent",phrase);
}
assert.deepEqual(commands.parse("Add back the 5-year trailing average"), {
  action:"showRemovedComponent",component:"trailingTrend",years:5,
});
assert.deepEqual(commands.parse("Add the quadratic fitted trend as a dashed line"), {
  action:"showRemovedComponent",component:"trend",trend:"quadratic",
});
assert.deepEqual(commands.parse("Show core relative to its pre-pandmeic avg").period,["2016","2019"]);
assert.deepEqual(commands.parse("Add the 2019 average").period,["2019","2019"]);
assert.deepEqual(commands.parse("Add the subtracted series (Core PCE)"), {
  action:"showRemovedComponent",subtractedSeries:"Core PCE",
});
assert.equal(commands.parse("Show core relative to headline").action,"namedGap");
for (const request of ["Add the 2016-19 avg core PCE to the chart",
  "Overlay the 2016 to 19 average of core PCE on the same graph",
  "Could you please include the 2016–19 mean for core PCE"]) {
  assert.deepEqual(commands.parse(request),{
    action:"showRemovedComponent",component:"average",adjustedSeries:"core PCE",
    period:["2016","19"],namedAverage:true,
  },request);
}
assert.deepEqual(commands.parse("Add the pre-pandemic average (Core PCE)"), {
  action:"showRemovedComponent",component:"average",period:["2016","2019"],adjustedSeries:"Core PCE",
});
assert.deepEqual(commands.parse("Add the HP trend (Unemployment)"), {
  action:"showRemovedComponent",component:"hpTrend",adjustedSeries:"Unemployment",
});
assert.deepEqual(commands.seriesQuery("y/y core PCE inflation"), {name:"core PCE inflation",rate:"year"});
assert.deepEqual(commands.parse("I'd love to see monthly core against monthly headline"), {
  action:"compare", series:"monthly core", other:"monthly headline", period:undefined,
});
assert.deepEqual(commands.parse("Work out the covariance between Real GDP and Real consumer spending from 2016 to 2019"), {
  action:"stat", kind:"covariance", series:"Real GDP", other:"Real consumer spending", period:["2016","2019"],
});
assert.deepEqual(commands.parse("Tell me the standard deviation of the unemployment rate from 2016 to 2019"), {
  action:"stat", kind:"standard deviation", series:"the unemployment rate", period:["2016","2019"],
});
assert.deepEqual(commands.bounds(["2016","2019"]), ["2016-01","2019-12"]);
assert.deepEqual(commands.bounds(["Mar 2018","June 2022"]), ["2018-03","2022-06"]);
assert.deepEqual(commands.bounds(["Apr 2020","Apr 2020"]), ["2020-04","2020-04"]);
assert.equal(commands.parse("Compare core PCE against its average").period,undefined);
assert.deepEqual(commands.parse("Compare core PCE against its pre-pandemic average").period,["2016","2019"]);
assert.deepEqual(commands.parse("Show the average of core PCE between Mar 2018 and Jun 2022").period,["Mar 2018","Jun 2022"]);
assert.equal(commands.bounds(["2020-13","2021"]), null);
assert.equal(commands.bounds(["2021","2019"]), null);
for (const example of commands.examples) assert.ok(commands.parse(example.replace(/START/g,"2018-03").replace(/END/g,"2022-06").replace(/\bN\b/g,"3")),example);
assert.deepEqual(commands.parse("From Mar 2018 to Jun 2022, make a bar graph of Core PCE in y/y"),{
  action:"range",series:"Core PCE y/y",type:"bar",period:["Mar 2018","Jun 2022"]
});
assert.deepEqual(commands.parse("Over the last five years: build a line chart showing real GDP"),{
  action:"range",series:"real GDP",type:"line",period:undefined,months:60
});
assert.deepEqual(commands.parse("Plot unemployment as bars on the same chart as the V/U ratio as a line"),{
  action:"compare",series:"unemployment",other:"the V/U ratio",types:["bar","line"],period:undefined
});
assert.equal(commands.parse("How did the unemployment rate and the hiring rate compare over time?").action,"briefingChart");
assert.deepEqual(commands.comparisonOperand("From 2018 to 2024, make a line plot showing core PCE in the same chart as Dal"),[
  "From 2018 to 2024, make a line plot showing core PCE in the same chart as ","Dal"
]);
assert.equal(commands.parse("Draw a line chart of real GDP with recession shading").recessionOverlay,true);
for (const [text,style,name,rate] of [
  ["Give me a bar chart of monthly core","bar","core","monthly"],
  ["Bar chart of monthly core","bar","core","monthly"],
  ["Line chart of annual headline CPI","line","headline CPI","year"],
  ["I’d like a line chart showing annual headline CPI","line","headline CPI","year"],
  ["I'd like a bar chart of monthly core","bar","core","monthly"],
  ["I want to see a bar chart of monthly core","bar","core","monthly"],
  ["Plot for me a line chart of annual headline CPI","line","headline CPI","year"],
  ["Give me a line chart of y/y headline PCE","line","headline PCE","year"],
  ["Give me a column graph of 3m annualized core CPI","bar","core CPI","three"],
  ["Give me a line plot of 6m annualized real consumer spending","line","real consumer spending","six"],
]) {
  const chart=commands.parse(text);
  assert.equal(chart.type,style,text);
  assert.deepEqual(commands.seriesQuery(chart.series),{name,rate},text);
}
assert.ok(commands.starterSuggestions("Give me a bar chart of ").includes("Give me a bar chart of monthly SERIES"));
assert.equal(commands.parse("Plot for me core CPI").series,"core CPI");
assert.equal(commands.parse("I want to see headline CPI").series,"headline CPI");
for (const [input,series,other,rates,sharedRate] of [
  ["I want core monthly against headline monthly","core","headline",["monthly","monthly"]],
  ["I want see core monthly against headline monthly","core","headline",["monthly","monthly"]],
  ["Plot me monthly core against headline","core PCE","headline PCE",[undefined,undefined],"monthly"],
  ["I want to see trimmed mean against core","trimmed mean","core",[undefined,undefined]],
  ["I want to see monthly trimmed mean against core","trimmed mean","core",["monthly",undefined]],
]) {
  const command=commands.parse(input);
  const operands=[command.series,command.other].map(commands.seriesQuery);
  assert.equal(command.action,"compare",input);
  assert.deepEqual(operands.map(item=>item.name),[series,other],input);
  assert.deepEqual(operands.map(item=>item.rate),rates,input);
  assert.equal(command.rate,sharedRate,input);
}
assert.equal(commands.parse("I want the core series green").action,"color");
for (const input of [
  "Change color of the line to green", "Set the line’s colour to green",
  "Make the line green", "Can you paint the line green?", "Use green for the line",
  "Turn the line green", "Recolor the line in green", "Color it green",
  "I'd like the line in green", "Switch the line to green", "Give the line a green color",
]) {
  const color=commands.parse(input);
  assert.equal(color.action,"color",input);
  assert.equal(color.color,"#447457",input);
}
assert.deepEqual(commands.parse("Change color of the line..."),{action:"color",series:"the line"});
assert.deepEqual(commands.parse("Use blue for core CPI"),{
  action:"color",series:"core CPI",colorName:"blue",color:"#174f7c"
});
for (const input of [
  "Remove the 2% line", "Take the horizontal line at 2 percent off the chart",
  "Get rid of the line set at 2.0 percent", "Could you delete the 2 per cent line from the graph?",
]) assert.deepEqual(commands.parse(input),{action:"removeReference",level:2,targetOnly:false},input);
assert.deepEqual(commands.parse("Drop the 2% dashed inflation target line"),{action:"removeReference",level:2,targetOnly:true});
assert.deepEqual(commands.parse("Hide the Fed’s goal line"),{action:"removeReference",targetOnly:true});
assert.deepEqual(commands.parse("Hide all reference lines"),{action:"removeReference",all:true});
for (const input of [
  "Remove the core CPI plot", "Take core CPI off the chart", "Delete the line for core CPI",
  "Drop core CPI from the plot", "Stop plotting core CPI", "I don’t want to see core CPI anymore",
]) assert.deepEqual(commands.parse(input),{action:"deselect",series:"core CPI"},input);
assert.deepEqual(commands.parse("Remove the core plot"),{action:"deselect",series:"core"});
assert.deepEqual(commands.parse("Drop core plot and headline line"),{action:"deselect",series:"core and headline"});
const run = (command,values,sample=values,other,dates=[])=>commands.transform(command,values,sample,other,dates);
assert.deepEqual(run({kind:"benchmark"},[1,2,5],[1,null,5]), [3,3,3]);
assert.deepEqual(run({kind:"rolling",window:2},[1,3,null,4,6]), [null,2,null,null,5]);
assert.deepEqual(run({kind:"rollingMedian",window:3},[1,10,3,4]), [null,null,3,4]);
assert.deepEqual(run({kind:"ema",window:3},[2,4,null,6,8]), [2,3,null,6,7]);
assert.deepEqual(run({kind:"divide"},[2,0,3,null],undefined,[2,0,null,5]), [1,null,null,null]);
assert.deepEqual(run({kind:"multiply"},[2,0,3],undefined,[2,0,null]), [4,0,null]);
assert.deepEqual(run({kind:"log"},[0,-2,1,Math.E]), [null,null,0,1]);
assert.deepEqual(run({kind:"rebase",base:"2019-02"},[2,4,8],undefined,undefined,["2019-01","2019-02","2019-03"]),[50,100,200]);
assert.deepEqual(commands.statistic("standard deviation",[1,2,3]), {value:1,indices:[0,1,2]});
assert.equal(commands.statistic("correlation",[1,2,3,null],[7,null,9,99]).value,1);
assert.equal(commands.statistic("correlation",[1,1],[3,4]).value,null);
for (const [type,expected] of [
  ["linear",[1,3,5,7]], ["quadratic",[1,4,9,16]], ["cubic",[1,8,27,64]],
  ["exponential",[1,2,4,8]], ["logarithmic",[1,2,3,4].map(Math.log)], ["power",[1,4,9,16]],
]) {
  const fitted=run({kind:"trend",trend:type},expected);
  assert.ok(fitted.every((value,i)=>Math.abs(value-expected[i])<1e-9), type);
  assert.ok(run({kind:"detrend",trend:type},expected).every(value=>Math.abs(value)<1e-9),type);
}
assert.ok(Math.abs(run({kind:"trend",trend:"linear"},[1,null,5])[1]-3)<1e-9);
assert.ok(run({kind:"hpCycle"},[1,3,null,7,9]).every(v=>v===null || Math.abs(v)<1e-8));
const hp=run({kind:"hpCycle",quarterly:true},[1,4,2,10,3,8]);
assert.ok(Math.abs(hp.reduce((sum,v)=>sum+v,0))<1e-8,"HP cycle has zero mean");
assert.deepEqual(run({kind:"trailingCycle",years:1,quarterly:true},[1,2,3,4,5]),[null,null,null,1.5,1.5]);
assert.equal(commands.parse("show me y/y core pce inflation against the dallas fed trimmed mean").action,"compare");
assert.equal(commands.parse("detrend the trimmed mean using the HP filter").kind,"hpCycle");
assert.equal(commands.parse("detrend the trimmed mean using the 10-year trailing average").years,10);
const hpCommand=commands.parse("HP filter the core PCE series");
assert.equal(hpCommand.kind,"hpTrend");
assert.deepEqual(commands.seriesQuery(hpCommand.series),{name:"core PCE"});
const hpRange=commands.parse("Show the HP trend for core PCE with lambda 14400 from 2016-01 to 2019-12");
assert.equal(hpRange.lambda,14400);
assert.deepEqual(hpRange.period,["2016-01","2019-12"]);
assert.equal(commands.parse("Plot the HP cycle of core PCE").kind,"hpCycle");
const trend=run({...hpRange,quarterly:false},[1,4,2,10,3,8]);
const cycle=run({...hpRange,kind:"hpCycle",quarterly:false},[1,4,2,10,3,8]);
assert.ok(trend.every((v,i)=>Math.abs(v+cycle[i]-[1,4,2,10,3,8][i])<1e-8));
assert.deepEqual(run({kind:"trailingTrend",years:1,quarterly:true},[1,2,3,4,5]),[null,null,null,2.5,3.5]);
assert.equal(commands.statistic("variance",[1,2,3]).value,1);
assert.equal(commands.statistic("covariance",[1,2,3],[2,4,6]).value,2);
assert.equal(commands.statistic("percentile",[10,20,30],[],90).value,28);
assert.equal(commands.statistic("interquartile range",[1,2,3,4,5]).value,2);
assert.equal(commands.parse("What's the variance of core PCE?").kind,"variance");
assert.equal(commands.parse("How volatile is core PCE?").kind,"standard deviation");
assert.equal(commands.parse("Show the last 18 months").months,18);
assert.equal(commands.parse("Show data since 2020").period[0],"2020");
assert.deepEqual(commands.parse("make the series m/m"),{action:"rateAll",rate:"monthly"});
for (const verb of ["Make","Change","Switch","Set","Convert","Replot","Could you make"]) {
  for (const scope of ["both series","both of the plotted lines","them both","the two plotted series","both of them","both charts"]) {
    for (const phrase of ["m/m","monthly","month-over-month","mom"]) {
      const request=verb+" "+scope+" to "+phrase;
      assert.deepEqual(commands.parse(request),{action:"rateAll",rate:"monthly",count:2},request);
    }
    for (const phrase of ["lines","line charts","line graphs","a line chart"]) {
      const request=verb+" "+scope+" as "+phrase;
      assert.deepEqual(commands.parse(request),{action:"styleAll",type:"line",count:2},request);
    }
  }
}
assert.deepEqual(commands.parse("make both series m/m"),{action:"rateAll",rate:"monthly",count:2});
assert.deepEqual(commands.parse("make both series line charts"),{action:"styleAll",type:"line",count:2});
assert.deepEqual(commands.parse("Use bars for both"),{action:"styleAll",type:"bar",count:2});
assert.deepEqual(commands.parse("Make a line chart of both series"),{action:"styleAll",type:"line",count:2});
assert.deepEqual(commands.parse("Both series should be line charts"),{action:"styleAll",type:"line",count:2});
assert.deepEqual(commands.parse("Use m/m on all the plotted series"),{action:"rateAll",rate:"monthly"});
assert.deepEqual(commands.parse("Turn both from lines to monthly bars"),{action:"rateAll",rate:"monthly",type:"bar",count:2});
assert.deepEqual(commands.parse("Convert the three plotted series to y/y"),{action:"rateAll",rate:"year",count:3});
assert.deepEqual(commands.parse("Switch to a line chart"),{action:"styleAll",type:"line"});
for (const [type,label] of [["bar","bar chart"],["line","line chart"]]) {
  for (const phrase of ["Make this "+label,"Make this a "+label,"Make that a "+label,
    "Turn this into a "+label,"This should be a "+label,"Use a "+label+" for this"]) {
    assert.deepEqual(commands.parse(phrase),{action:"styleAll",type},phrase);
  }
}
for (const verb of ["Include","Add","Overlay","Could you please include","Put in","Append"]) {
  for (const phrase of ["cumulative growth of","cumulative change in","compounded growth for","cumualtive gorwth of"]) {
    for (const [spelling,series] of [["non-housing services","non-housing services"],["supercore","supercore"],["super core","super core"],["nonhousing services","nonhousing services"]]) {
      const request=verb+" "+phrase+" "+spelling;
      assert.deepEqual(commands.parse(request),
        {action:"anchoredPath",kind:"cumulativeGrowth",series,base:undefined,end:undefined,addToChart:true},request);
    }
  }
}
for (const [request,period] of [
  ["Show 2025 only",["2025","2025"]],
  ["Show me just 2025",["2025","2025"]],
  ["Display only 2025",["2025","2025"]],
  ["Show just Q2 2025",["Q2 2025","Q2 2025"]],
  ["Show 2018 to 2021",["2018","2021"]],
  ["Show 2025–26",["2025","26"]],
  ["Show January 2025 through March 2026",["January 2025","March 2026"]],
  ["Show 2025-01 to 2025-12",["2025-01","2025-12"]],
  ["Plot the chart from Q1 2024 to Q3 2025",["Q1 2024","Q3 2025"]],
]) assert.deepEqual(commands.parse(request),{action:"range",period},request);
for (const start of ["show 2025","Show January 2025","Display Q2 2025","show 2024-03"]) {
  const choices=commands.dateOnlySuggestions(start);
  assert.deepEqual(choices,[{label:"only",value:start+" only"},{label:"to",value:start+" to "}]);
  assert.equal(commands.inlineSuffix(start,choices.map(choice=>choice.value))," only");
}
for (const partial of ["show 2025 t","show 2025  to"]) {
  const choices=commands.dateOnlySuggestions(partial);
  assert.deepEqual(choices,[{label:"to",value:partial+(partial.endsWith("to")?" ":"o ")}]);
}
for (const complete of ["show 2025 only","show 2025 to ","show 2025 to July 2026"]) {
  assert.deepEqual(commands.dateOnlySuggestions(complete),[]);
}
for (const unrelated of ["show core PCE in 2025","show 10 years","show nonsense 2025"]) {
  assert.equal(commands.dateOnlySuggestions(unrelated),null);
}
for (const [request,start] of [
  ["Show since 2019","2019"],
  ["Show since March 2020","March 2020"],
  ["Show since 2023-05","2023-05"],
  ["Show since Q1 2024","Q1 2024"],
  ["Show since 2020-02-29","2020-02"],
  ["Show since February 29, 2020","2020-02"],
]) assert.deepEqual(commands.parse(request),{action:"range",period:[start,null]},request);
assert.deepEqual(commands.dateOnlySuggestions("show since "),[{label:"Start date",value:"show since DATE"}]);
assert.equal(commands.inlineSuffix("Show sin",commands.dateOnlySuggestions("Show sin").map(choice=>choice.value)),"ce ");
assert.deepEqual(commands.dateOnlySuggestions("show since Ma"),[
  {label:"March",value:"show since March "},{label:"May",value:"show since May "},
]);
assert.deepEqual(commands.dateOnlySuggestions("show since Q2 2024"),[]);
assert.equal(commands.dateOnlySuggestions("show core since March"),null);

for (const [phrase,start] of [
  ["Go back to 2016","2016"],["Go all the way back to March 2020?","March 2020"],
  ["Could you take me back to Q2 2020?","Q2 2020"],["Scroll back to 1996","1996"],
  ["Go bcak to January 2016","January 2016"],["Show the chart going back to 2017","2017"],
  ["Move the start date of the chart to 2019-05","2019-05"],["Set the chart's start date to 1998","1998"],
  ["Extend the chart back to the beginning of 2018","2018"],["Show all data starting from 2001","2001"],
  ["Please start from 2020-03-16","2020-03"],["Zoom out to May 2017","May 2017"],
  ["have chart go back to 1998","1998"],["chart go back to Q2 2020","Q2 2020"],
  ["Can you have our plot go all the way back to Jan. 2012?","Jan 2012"],
  ["Could the graph go further back to 2015-02?","2015-02"],
  ["make this chart run back to the beginning of 2016","2016"],
  ["please get the plot to extend back as far as 2009","2009"],
  ["the chart should go back through March 2005","March 2005"],
  ["have it go back to May 2016","May 2016"],["chart back to 1998","1998"],
  ["I'd like the chart to go back all the way to 1990","1990"],
  ["Chart goes back to September 2018","September 2018"],
  ["Chart go back 2004","2004"],["Make the chart start in 2006","2006"],
]) assert.deepEqual(commands.parse(phrase),{action:"range",period:[start,null],keepEnd:true},phrase);
assert.equal(commands.parse("Start the line at March 2020").action,"editLineDate");
assert.equal(commands.inlineSuffix("Have chart go back t",commands.dateOnlySuggestions("Have chart go back t").map(choice=>choice.value)),"o ");
assert.deepEqual(commands.dateOnlySuggestions("Chart go back to Ma"),[
  {label:"March",value:"Chart go back to March "},{label:"May",value:"Chart go back to May "},
]);
assert.equal(commands.parse("Have chart go back to February 30, 2020")?.keepEnd,undefined);
assert.equal(commands.parse("Go back to February 30, 2020")?.keepEnd,undefined);
assert.deepEqual(commands.dateOnlySuggestions("Go back t"),[{label:"Start date",value:"Go back to DATE"}]);
assert.deepEqual(commands.dateOnlySuggestions("Go back to Ma"),[
  {label:"March",value:"Go back to March "},{label:"May",value:"Go back to May "},
]);

for (const [request,end] of [
  ["Show through 2019","2019"],
  ["Could you display history through March 2020","March 2020"],
  ["Show up to 2023-05","2023-05"],
  ["Show until Q1 2024","Q1 2024"],
  ["Show all available data up through 2020-02-29","2020-02"],
  ["Show everything up until February 29, 2020","2020-02"],
  ["Show the chart to 2024","2024"],
  ["Show ending at 2024","2024"],
  ["Show the historical data no later than 2024","2024"],
  ["Show through the end of 2024","2024"],
]) assert.deepEqual(commands.parse(request),{action:"range",period:[null,end]},request);
assert.deepEqual(commands.dateOnlySuggestions("Show thr"),[{label:"End date",value:"Show through DATE"}]);
assert.deepEqual(commands.dateOnlySuggestions("show until "),[{label:"End date",value:"show until DATE"}]);
assert.deepEqual(commands.dateOnlySuggestions("show the chart up to Ma"),[
  {label:"March",value:"show the chart up to March "},{label:"May",value:"show the chart up to May "},
]);
assert.deepEqual(commands.dateOnlySuggestions("show through the end of "),[
  {label:"End date",value:"show through the end of DATE"},
]);
assert.deepEqual(commands.dateOnlySuggestions("show up").map(choice=>choice.label),["up to","up through","up until"]);
assert.deepEqual(commands.dateOnlySuggestions("show through Q2 2024"),[]);
assert.equal(commands.dateOnlySuggestions("show unemployment"),null);
assert.equal(commands.dateOnlySuggestions("show core through March"),null);
for (const [request,period] of [
  ["Show between March 2020 and June 2022",["March 2020","June 2022"]],
  ["Show from 2024-01 to 2025-03",["2024-01","2025-03"]],
  ["Display the chart between Q2 2020 and Q4 2022",["Q2 2020","Q4 2022"]],
  ["Show from 2020-02-29 to March 15, 2025",["2020-02","2025-03"]],
]) assert.deepEqual(commands.parse(request),{action:"range",period},request);
assert.deepEqual(commands.dateOnlySuggestions("show bet"),[{label:"Start date",value:"show between DATE"}]);
assert.deepEqual(commands.dateOnlySuggestions("show between "),[{label:"Start date",value:"show between DATE"}]);
assert.deepEqual(commands.dateOnlySuggestions("show from Ma"),[
  {label:"March",value:"show from March "},{label:"May",value:"show from May "},
]);
assert.deepEqual(commands.dateOnlySuggestions("show between March 2020"),[
  {label:"and",value:"show between March 2020 and "},
]);
assert.deepEqual(commands.dateOnlySuggestions("show from 2024-01 t"),[{label:"to",value:"show from 2024-01 to "}]);
assert.deepEqual(commands.dateOnlySuggestions("show from 2024-01 to "),[
  {label:"End date",value:"show from 2024-01 to DATE"},
]);
assert.deepEqual(commands.dateOnlySuggestions("show between Q1 2024 and Oct"),[
  {label:"October",value:"show between Q1 2024 and October "},
]);
assert.deepEqual(commands.dateOnlySuggestions("show between 2024 and 2025"),[]);
assert.equal(commands.dateOnlySuggestions("show GDP between 2020 and 2024"),null);
for (const [request,topic] of [
  ["Show me indicators that measure labor flows","labor flows"],
  ["Show me indicators to measure labor flows","labor flows"],
  ["Show measures for tracking labor market flows","labor flows"],
  ["Which indicators track job flows?","labor flows"],
  ["Show me some indicators of the labor force flows","labor flows"],
  ["Plot labour-force flows","labor flows"],
  ["Labor market flow indicators","labor flows"],
  ["Show labor market folws as bars","labor flows"],
  ["Show labor flows since 2020","labor flows"],
  ["JOLTS flows","jolts flows"],
  ["Show labor flow rates","labor flow rates"],
  ["Show labor flow counts","labor flow counts"],
  ["Show household survey flows","worker transitions"],
  ["What measures labor market tightness?","labor market tightness"],
  ["I want to see how tight the jobs market is","labor market tightness"],
  ["Show me the tightness measures","labor market tightness"],
  ["tightness","labor market tightness"],
  ["tighness","labor market tightness"],
  ["Show labor market slack","labor market slack"],
  ["Plot worker shortages","labor shortages"],
]) assert.equal(commands.laborTopic(commands.parse(request)?.series || request),topic,request);
for (const series of ["V/U ratio","unemployment rate","hiring rate","core CPI","labor market tightness barometer"])
  assert.equal(commands.laborTopic(series),undefined,series);
assert.deepEqual(commands.laborTopicSuggestions("Show me indicators that measure labor mar"),[
  "Show me indicators that measure labor market tightness",
  "Show me indicators that measure labor market slack",
  "Show me indicators that measure labor market flows",
]);
for (const start of ["show the last 18","Show me the last 123456","Display the past twelve"]) {
  const choices=commands.recentWindowSuggestions(start);
  assert.deepEqual(choices,["months","quarters","years"].map(label=>({label,value:start+" "+label})));
  assert.equal(commands.inlineSuffix(start,choices.map(choice=>choice.value))," months");
}
assert.deepEqual(commands.recentWindowSuggestions("show the last"),[]);
assert.deepEqual(commands.recentWindowSuggestions("show the last 18 q"),[{label:"quarters",value:"show the last 18 quarters"}]);
assert.deepEqual(commands.recentWindowSuggestions("show the last 1 ").map(choice=>choice.label),["month","quarter","year"]);
assert.deepEqual(commands.recentWindowSuggestions("show the last 3 months"),[]);
assert.equal(commands.recentWindowSuggestions("show GDP over the last 18"),null);
assert.deepEqual(commands.parse("show the last 18 months"),{action:"range",months:18});
assert.deepEqual(commands.parse("show the last 18 quarters"),{action:"range",months:54});
assert.deepEqual(commands.parse("show the last 18 years"),{action:"range",years:"18"});
for (const prefix of ["include cumulative growth of ","Could you add compounded growth for ",
  "Include cumualtive gorwth of ","Show cumulative change in "]) {
  const request=prefix+"super";
  assert.deepEqual(commands.anchoredOperand(request),[request,prefix,"super"]);
}
assert.equal(commands.parse("Include cumulative growth of super core since January 2020").base,"January 2020");
assert.deepEqual(commands.parse("Show core and headline prices"),{
  action:"compare",series:"core PCE",other:"headline PCE",period:undefined,
});
assert.deepEqual(commands.parse("Show headline and core CPI prices"),{
  action:"compare",series:"headline CPI",other:"core CPI",period:undefined,
});
assert.equal(commands.chartRequestIntent(commands.parse("Show filtered Core PCE using the HP filter"),"Show filtered Core PCE using the HP filter"),"transform");
assert.deepEqual(commands.parse("Include the filtered Core PCE using the HP filter"),{
  action:"overlay",kind:"hpTrend",series:"Core PCE",period:undefined,lambda:undefined,filter:true,addToChart:true,
});
const twoPlotted=()=>({total:2,rates:["monthly","year"]});
for (const lead of ["make both","could you change both","turn both of them","switch both",
  "convert the two plotted series","set both charts","put both series","apply the format for both series",
  "format both","adjust both","reformat both","modify both"]) {
  const predictions=commands.plottedFormatSuggestions(lead,twoPlotted);
  assert.equal(predictions.length,4,lead);
  assert.ok(predictions.every(text=>text.startsWith(lead+" ")),lead);
  assert.deepEqual(predictions.map(text=>commands.parse(text)),[
    {action:"styleAll",type:"line",count:2},{action:"styleAll",type:"bar",count:2},
    {action:"rateAll",rate:"monthly",count:2},{action:"rateAll",rate:"year",count:2},
  ],lead);
}
assert.deepEqual(commands.plottedFormatSuggestions("make both",()=>({total:2,rates:[]})),["make both lines","make both bars"]);
assert.deepEqual(commands.plottedFormatSuggestions("make both",()=>({total:3,rates:["monthly"]})),[]);
assert.deepEqual(commands.plottedFormatSuggestions("make both to 3",twoPlotted),[]);
assert.deepEqual(commands.plottedFormatSuggestions("make both lines",twoPlotted),[]);
assert.equal(commands.plottedFormatSuggestions("show Core PCE",twoPlotted),null);
assert.equal(commands.parse("Could you please show Hiring rate as bars compared with Average hourly earnings as lines from January 2000 to January 2010").action,"compare");
assert.deepEqual(commands.parse("change to monthly"),{action:"rateAll",rate:"monthly"});
assert.deepEqual(commands.parse("make Core PCE m/m"),{action:"rate",series:"Core PCE",rate:"monthly"});
assert.deepEqual(commands.parse("change the color to green"),{action:"color",colorName:"green",color:"#447457"});
for (const phrase of ["Make the line blue","Let’s make the line blue","Paint the line blue",
  "Make the line look blue","Render the line in blue","The line should be blue","Use blue for the line",
  "Give the line a blue color","Give the line a blue shade","Make the color of the line blue"]) {
  const command=commands.parse(phrase);
  assert.deepEqual({...command,series:command?.series?.toLowerCase()},
    {action:"color",series:"the line",colorName:"blue",color:"#174f7c"},phrase);
}
assert.deepEqual(commands.parse("Make its colour blue"),{action:"color",colorName:"blue",color:"#174f7c"});
assert.deepEqual(commands.parse("i want the core series green"),
  {action:"color",series:"the core series",colorName:"green",color:"#447457"});
assert.equal(commands.parse("show the last 123456 months").months,123456);
assert.equal(commands.parse("show the last 1.5 years").years,"1.5");
assert.deepEqual(commands.parse("show me the series between March 2018 and March 2018"),
 {action:"range",period:["March 2018","March 2018"]});
assert.deepEqual(commands.parse("show me core PCE between 2015 and 2025"),
 {action:"range",series:"core PCE",period:["2015","2025"]});
for(const rate of ["y/y","YoY","y-o-y","year-over-year","year on year","year-over-year growth",
  "yr/yr","annual","annual growth rate","yearly","12-month","12 month","12m","1-year","one-year"]) {
  assert.deepEqual(commands.seriesQuery(rate+" core PCE inflation"),{name:"core PCE inflation",rate:"year"},rate);
  assert.deepEqual(commands.seriesQuery("core PCE inflation ("+rate+")"),{name:"core PCE inflation",rate:"year"},rate);
}
assert.deepEqual(commands.seriesQuery("3-month annualized core PCE"),{name:"core PCE",rate:"three"});
assert.deepEqual(commands.parse("show me annual core PCE inflation relative to its 2016-2019 average"),
 {action:"overlay",kind:"relative",series:"annual core PCE inflation",period:["2016","2019"]});
assert.deepEqual(commands.parse("show core PCE relative to its 2018-01–2022-06 average").period,["2018-01","2022-06"]);
assert.deepEqual(run({kind:"relative"},[1,2,5,null],[1,null,5,null]),[-2,-1,2,null]);
for (const phrase of ["plot","show me","I want to see","I'd like to look at","can you display","pull up","graph","shwo me"]) {
  assert.equal(commands.parse(phrase+" core PCE").series,"core PCE",phrase);
}
for (const phrase of [
  "I want to see how high core PCE is relative to its 2019-22 avg",
  "How far above its 2019–22 avg is core PCE?",
  "What is the gap between core PCE and its 2019–22 mean?",
  "Plot core PCE minus its 2019–22 avg",
  "Where is core PCE vs its 2019–22 avg?",
]) {
  const parsed=commands.parse(phrase);
  assert.equal(parsed.kind,"relative",phrase);
  assert.deepEqual(commands.bounds(parsed.period),["2019-01","2022-12"],phrase);
}
assert.deepEqual(commands.bounds(commands.parse("plot core PCE 19-22").period),["2019-01","2022-12"]);
assert.deepEqual(commands.bounds(commands.parse("plot core PCE 1998–02").period),["1998-01","2002-12"]);
assert.deepEqual(commands.parse("Plot the pre-COVID data").period,["2016","2019"]);
assert.deepEqual(commands.parse("Show me the pre-pandemic years").period,["2016","2019"]);
assert.deepEqual(commands.parse("Plot core PCE relative to pre-pandemic").period,["2016","2019"]);
assert.deepEqual(commands.parse("Plot core PCE relative to its pre-pandemic average from 2010 to 2014").period,["2016","2019"]);
assert.equal(commands.parse("What's the stdev of core PCE?").kind,"standard deviation");
assert.equal(commands.parse("What's the corr between PCE and CPI?").kind,"correlation");
for (const [phrase,kind] of [
  ["What's the correlation between these two series?","correlation"],
  ["What’s the correlation of these two series?","correlation"],
  ["Calculate Pearson correlation across both series","correlation"],
  ["How correlated are these two series?","correlation"],
  ["Compute covariance of the plotted pair","covariance"],
]) {
  assert.deepEqual(commands.parse(phrase),{action:"plottedStatistic",kind,period:undefined},phrase);
}
assert.deepEqual(commands.parse("What is the correlation of the two series between 2016 and 2019").period,["2016","2019"]);
assert.ok(commands.predictivePhrases("What's the correlation of ").includes("What's the correlation of these two series"));
assert.equal(commands.parse("Add a 12m MA of core PCE").kind,"rolling");
assert.equal(commands.parse("Add a 5y MA of core PCE").frequency,"year");
assert.equal(commands.parse("shwo the last 5 yrs").years,"5");
assert.equal(commands.distance("croe pce","core pce"),1);
assert.ok(commands.suggest("something to calculate correlations")[0].includes("correlation"));
for (const [rate, phrases] of [
  ["monthly",["m/m","monthly","MoM","month on month","1m","monthly change"]],
  ["annualized",["monthly annualized","m/m annualised","annualized","1-month annualized","an annual rate"]],
  ["three",["3m","3 mo","3-month","three months","3m annualized","three-month annualised","3m at an annual rate"]],
  ["six",["6m","6 mo","6-month","six months","6m ann.","six-month annualized","6m at an annual rate"]],
]) {
  for (const phrase of phrases) {
    assert.deepEqual(commands.parse("Show me these series in "+phrase),{action:"rateAll",rate},phrase);
    assert.deepEqual(commands.parse("I want to see the selected series in "+phrase),{action:"rateAll",rate},phrase);
    assert.deepEqual(commands.parse("Plot them "+phrase),{action:"rateAll",rate},phrase);
  }
}
assert.deepEqual(commands.parse("m/m"),{action:"rateAll",rate:"monthly"});
assert.deepEqual(commands.parse("View the series at an annual rate"),{action:"rateAll",rate:"annualized"});
assert.deepEqual(commands.parse("What is the corr between core PCE and CPI in 1981").period,["1981","1981"]);
assert.deepEqual(commands.parse("HP filter core PCE since Feb 1986").period,["Feb 1986",null]);
assert.deepEqual(commands.parse("What is the average of core PCE through 1972").period,[null,"1972"]);
assert.equal(commands.parse("Rebase core PCE to 100 in 1972-03").base,"1972-03");
assert.equal(commands.parse("Rebase core PCE to 100 in Mar 1972").base,"Mar 1972");
assert.equal(commands.parse("Smooth core PCE with a 40-year trailing average").years,40);
assert.deepEqual(commands.parse("Show these series in m/m from 1970 to 72").period,["1970","72"]);
assert.deepEqual(commands.parse("headline PCE inflation relative to its 10-year trailing avg"),
  {action:"overlay",kind:"relativeTrailing",series:"headline PCE inflation",years:10,period:undefined});
assert.deepEqual(commands.parse("headline PCE inflation relative to its 2015-2019 avg").period,["2015","2019"]);
assert.deepEqual(run({kind:"relativeTrailing",years:1,quarterly:true},[1,2,3,4,5]),[null,null,null,1.5,1.5]);
assert.deepEqual(commands.parse("headline minus its 10-year trailing avg"),
  {action:"overlay",kind:"relativeTrailing",series:"headline",years:10,period:undefined});
assert.deepEqual(commands.parse("headline PCE inflation minus its 2015–2019 average"),
  {action:"overlay",kind:"relative",series:"headline PCE inflation",period:["2015","2019"]});
assert.deepEqual(commands.parse("Can you add recession bars"),{action:"recessions",enabled:true});
assert.deepEqual(commands.parse("Remove recession shading"),{action:"recessions",enabled:false});
for (const phrase of ["Make the shading dark blue","Change the shading color to dark blue","Recolour this shaded region dark blue"]) {
  assert.deepEqual(commands.parse(phrase),
    {action:"recolorShading",label:"",color:"#174f7c",shadeTone:"dark",shadeStyle:"dark blue"},phrase);
}
for (const phrase of ["Rename the COVID shading to Recovery","Change the COVID shading label to Recovery",
  "Change the label of the shaded area called COVID to Recovery","Relabel the shading labeled COVID as Recovery"]) {
  assert.deepEqual(commands.parse(phrase),{action:"renameShading",label:"COVID",newLabel:"Recovery"},phrase);
}
assert.deepEqual(commands.parse("Call this shaded area Recovery"),{action:"renameShading",label:"",newLabel:"Recovery"});
assert.deepEqual(commands.parse("I want an event bar on September 2001"),
  {action:"event",date:"September 2001",label:""});
assert.deepEqual(commands.parse("Add an event on September 2001 labeled Sept 11th 2001"),
  {action:"event",date:"September 2001",label:"Sept 11th 2001"});
assert.deepEqual(commands.eventPeriod("September 11, 2001"),["2001-09","2001-09"]);
assert.deepEqual(commands.eventPeriod("2016"),["2016-01","2016-12"]);
assert.equal(commands.eventPeriod("February 30, 2016"),null);
assert.deepEqual(commands.split('Add an event in 2016 labeled "First and then second" then add recession bars'),
  ['Add an event in 2016 labeled "First and then second"', "add recession bars"]);
for (const phrasing of [
  "Put an event line at March 2016", "Place a date marker on March 2016", "Draw a vertical marker at March 2016",
  "Can you insert an annotation at the date of March 2016", "Pin a flag around March 2016",
  "Drop a vertical line as of March 2016", "Mark March 2016 as an event", "Annotate March 2016",
]) {
  assert.deepEqual(commands.parse(phrasing+' labeled "March milestone"'),
    {action:"event",date:"March 2016",label:"March milestone"},phrasing);
}
assert.deepEqual(commands.parse("shade from March 2020 to June 2020 and label it COVID"),
  {action:"shade",dates:"March 2020 to June 2020",label:"COVID"});
assert.deepEqual(commands.shadePeriod("March 2020 to June 2020"),["2020-03","2020-06"]);
assert.deepEqual(commands.shadePeriod("2019–22"),["2019-01","2022-12"]);
assert.equal(commands.shadePeriod("June 2020 to March 2020"),null);
const shadePeriods=[
  ["Put shading between 2022 and 2024",["2022-01","2024-12"]],
  ["Put in shading between 2022 and 2024",["2022-01","2024-12"]],
  ["Put light red shading between 2022 and 2024",["2022-01","2024-12"],"#ad4a48","light"],
  ["Put in light red shading from 2022 through 2024",["2022-01","2024-12"],"#ad4a48","light"],
  ["Place a pale yellow shaded area over 2022 to 2024",["2022-01","2024-12"],"#b58a24","light"],
  ["Add a #abc band across 2022–24",["2022-01","2024-12"],"#aabbcc"],
  ["Insert dark navy shading during 2022",["2022-01","2022-12"],"#173861","dark"],
  ["Give me a coral band covering Q1 2022 through Q2 2024",["2022-01","2024-06"],"#d2796d"],
  ["Apply green shading from Feb 10, 2022 to 2024-05-15",["2022-02","2024-05"],"#447457"],
  ["Put shading in the year 2022",["2022-01","2022-12"]],
  ["Shade 2022",["2022-01","2022-12"]],
];
for (const [request,period,color,tone] of shadePeriods) {
  const result=commands.parse(request+' and label it "Example"');
  assert.equal(result?.action,"shade",request);
  assert.deepEqual(commands.shadePeriod(result.dates),period,request);
  assert.deepEqual([result.color,result.shadeTone,result.label],[color,tone,"Example"],request);
}
for (const color of ["blue","burgundy","teal","ochre","violet","purple","green","red","orange","gray","grey","black","yellow","pink","cream","sky blue"])
  for (const tone of ["light","dark"]) {
    const result=commands.parse("Put in "+tone+" "+color+" shading between 2022 and 2024");
    assert.equal(result.shadeStyle,tone+" "+color);
    assert.match(result.color,/^#[0-9a-f]{6}$/);
  }
assert.ok(commands.predictivePhrases("Put in light re").includes("Put in light red shading between START and END"));
assert.ok(commands.predictivePhrases("Put light red shading between 2022 a").includes("Put light red shading between 2022 and END"));
assert.deepEqual(commands.parse("Mark 2022"),{action:"event",date:"2022",label:""});
for (const [phrase,color,shadeTone] of [
  ["Shade the area from March 2020 to June 2020 in light blue and label it COVID","#174f7c","light"],
  ["Highlight the period between March 2020 and June 2020 labeled COVID in dark red","#ad4a48","dark"],
  ["Fill in the region from March 2020 through June 2020 in light named COVID",undefined,"light"],
  ["Tint March 2020 to June 2020 with green named COVID","#447457",undefined],
  ["Shade March 2020 to June 2020 as light blue and label it COVID","#174f7c","light"],
  ["Shade the area as light blue from March 2020 to June 2020 and label it COVID","#174f7c","light"],
  ["Highlight March 2020 to June 2020 as a dark green and label it COVID","#447457","dark"],
]) {
  const result=commands.parse(phrase);
  assert.equal(result.action,"shade",phrase);
  assert.deepEqual(commands.shadePeriod(result.dates),["2020-03","2020-06"],phrase);
  assert.equal(result.color,color,phrase);
  assert.equal(result.shadeTone,shadeTone,phrase);
  assert.equal(result.label,"COVID",phrase);
}
assert.ok(commands.predictivePhrases("Shade the area from March 2020 to June 2020 in dark gr").includes(
  "Shade the area from March 2020 to June 2020 in dark green"));
assert.ok(commands.predictivePhrases("Shade from March 2020 to June 2020 as light bl").includes(
  "Shade from March 2020 to June 2020 as light blue"));
assert.ok(commands.predictivePhrases("Shade March 2020 to June 2020 as light ").includes(
  "Shade March 2020 to June 2020 as light blue"));
assert.ok(commands.predictivePhrases("Tint March 2020 to June 2020 using dark gr").includes(
  "Tint March 2020 to June 2020 using dark green"));
assert.equal(commands.parse("Show this serise relative to its historical avg").series,"this series");
assert.deepEqual(commands.parse("Show these seres as bars"),{action:"styleAll",type:"bar"});
assert.equal(commands.parse("filter the series using the HP filter").kind,"hpTrend");
for (const method of commands.filterOptions) assert.ok(commands.parse("Filter core PCE using "+method)?.filter,method);
assert.deepEqual(run({kind:"centered",window:3},[1,2,3,4,5]).map(v=>v===null?null:Math.round(v)),[null,2,3,4,null]);
assert.deepEqual(run({kind:"centered",window:4},[1,2,3,4,5,6]),[null,null,3,4,null,null]);
assert.ok(Math.abs(run({kind:"gaussian",window:1},Array(9).fill(3))[4]-3)<1e-10);
const linearQuarterly=Array.from({length:50},(_,i)=>i+3);
const band=run({kind:"bandpass",quarterly:true},linearQuarterly);
assert.equal(band.filter(Number.isFinite).length,26);
assert.ok(band.every(v=>v===null || Math.abs(v)<1e-10),"Baxter–King removes a deterministic linear trend");
assert.equal(commands.inlineSuffix("Dal",["Plot Dallas Fed trimmed mean","Dallas Fed trimmed mean"]),"las Fed trimmed mean");
assert.equal(commands.inlineSuffix("Filter",["Filter SERIES using the HP filter"])," ");
assert.equal(commands.inlineSuffix("Dal",["Plot Dallas Fed trimmed mean"]),"");
assert.equal(commands.inlineSuffix("Show the last 13 m",commands.predictivePhrases("Show the last 13 m")),"onths");
assert.equal(commands.inlineSuffix("What's the corr",commands.predictivePhrases("What's the corr")),"elation between ");
assert.equal(commands.inlineSuffix("Shade from March 2020 to June 2020 and la",
  commands.predictivePhrases("Shade from March 2020 to June 2020 and la")),"bel it ");
assert.equal(commands.inlineSuffix("Put an event on Sept",commands.predictivePhrases("Put an event on Sept")),"ember ");
for (const phrase of ["Put an event marker in m", "Place a vertical line at y", "Shade a period from March 2020 to m"]) {
  assert.equal(commands.dateAnnotationIntent(phrase),true,phrase);
  assert.ok(!commands.predictivePhrases(phrase).some(choice=>/m\/m|y\/y|monthly|annualized/.test(choice)),phrase);
}
assert.equal(commands.dateAnnotationIntent("Put real GDP on the right axis"),false);
assert.ok(commands.starterSuggestions("Add").includes("Add an event on DATE"));
assert.equal(commands.inlineSuffix("Add an event ",commands.predictivePhrases("Add an event ")),"on ");
assert.equal(commands.parse("Dallas Fed trimmed mean in m/m").series,"Dallas Fed trimmed mean m/m");
assert.equal(commands.parse("Dallas Fed trimmed mean as bars").type,"bar");
assert.ok(commands.starterSuggestions("Show").includes("Show SERIES relative to its START–END average"));
assert.ok(commands.starterSuggestions("Plot").includes("Plot SERIES between START and END"));
assert.ok(commands.starterSuggestions("What’s").includes("What’s the standard deviation of SERIES"));
assert.ok(commands.starterSuggestions("Shade").includes("Shade from START to END and label it LABEL"));
assert.ok(commands.afterSeries("Show Dallas Fed trimmed mean").includes("Show Dallas Fed trimmed mean relative to its START–END average"));
assert.ok(commands.afterSeries("Filter Dallas Fed trimmed mean").includes("Filter Dallas Fed trimmed mean using the HP filter"));
const partialFilter="Filter Dallas Fed trimmed mean us";
assert.equal(commands.inlineSuffix(partialFilter,commands.predictivePhrases(partialFilter)),"ing ");
console.log("Command grammar, benchmarks, transformations, trend fits and paired statistics passed.");

for (const [input,target,rate,component,barsOnly] of [
  ["Show core PCE alongside its contributions","core",undefined,undefined],
  ["Plot services with its contributions","services",undefined,undefined],
  ["Break down PCE goods as stacked bars","goods",undefined,undefined,true],
  ["Show m/m contributions to headline PCE","headline","monthly",undefined],
  ["Show core PCE with contributions in 3m annualized","core","three",undefined],
  ["What drove supercore inflation?","supercore",undefined,undefined],
  ["Show how much housing contributed to headline PCE","headline",undefined,"housing"],
  ["Show the contribution of food and energy to headline PCE","headline",undefined,"food and energy"],
  ["Show me a stacked bar chart of the contributions to Core PCE","core",undefined,undefined,true],
  ["Can you make me a stacked column chart showing contributions to services?","services",undefined,undefined,true],
  ["I want a stacked bar chart of monthly contributions to non-housing services","supercore","monthly",undefined,true],
  ["Stack the contributions to nonhousing services in 3m annualized","supercore","three",undefined,true],
  ["Contributions to non housing services as stacked bars","supercore",undefined,undefined,true],
  ["Plot contributions to services excluding housing and energy","supercore",undefined,undefined],
  ["Show stacked contributions to core PCE with the total as a line","core",undefined,undefined],
  ["What makes up services inflation?","services",undefined,undefined],
  ["Show core PCE with its contributions as a stacked bar chart","core",undefined,undefined],
  ["Chart PCE goods as stacked bars","goods",undefined,undefined,true],
]) {
  const actual=commands.parse(input);
  assert.deepEqual(actual,{action:"contributions",target,rate,component,period:undefined,...(barsOnly ? {barsOnly} : {})},input);
}
assert.ok(commands.contributionSuggestions("Show services wi").includes("Show services with its contributions"));
for (const [request,target,rate] of [
  ["Show CPI with its contributions","cpiHeadline",undefined],
  ["Show contributions to headline CPI in monthly terms","cpiHeadline","monthly"],
  ["Show a stacked bar chart of contributions to core CPI","cpiCore",undefined],
  ["Break down CPI excluding food and energy","cpiCore",undefined],
]) {
  const parsed=commands.parse(request);
  assert.equal(parsed?.action,"contributions",request);
  assert.equal(parsed.target,target,request);
  assert.equal(parsed.rate,rate,request);
}
assert.ok(commands.contributionSuggestions("Show contributions to core C").includes("Show contributions to core CPI"));
for (const request of [
  "Show me cyclical and acyclical as stacked bar",
  "Show core cyclical against core acyclical both as bars",
  "Show a stacked bar chart of cyclical inflation and acyclical inflation",
  "Show acyclical and cyclical stacked",
  "Show cyclical inflation and acyclical inflation stacked bars",
  "Stack cyclical and acyclical together",
  "Plot cyclical and acyclical on a stacked column chart",
  "Show stacked bars for core cyclical and acyclical PCE",
  "Stack cyclical core PCE and acyclical core PCE",
  "Show cyclical and acyliclal as stacked bars",
  "Show cyclical and acyclical as stacked bars in 1m annualized",
]) {
  const parsed=commands.parse(request);
  assert.equal(parsed?.action,"contributions",request);
  assert.equal(parsed.target,"cyclicalCore",request);
  assert.equal(parsed.barsOnly,true,request);
}
assert.equal(commands.parse("Show cyclical and acyclical as stacked bars in 1m annualized").rate,"annualized");
assert.equal(commands.parse("Show cyclical contribution to core PCE").component,"cyclical");
assert.equal(commands.parse("Show contributions of cyclical and acyclical to core PCE").target,"cyclicalCore");
assert.equal(commands.parse("Show core PCE split into cyclical and acyclical").target,"cyclicalCore");
for (const phrase of ["Show cyclical and acyclical","cyclical and acyclical PCE",
  "acyclical and cyclical PCE","Plot cyclical core PCE alongside acyclical PCE","core cyclical & core acyclical"]) {
  const parsed=commands.parse(phrase);
  assert.equal(parsed.action,"cyclicalPceChoice",phrase);
  const rates=commands.cyclicalPceChart(parsed,"rates");
  assert.equal(rates.action,"compare",phrase);
  assert.deepEqual([rates.series,rates.other].sort(),["[acyclical_pce]","[cyclical_pce]"],phrase);
  const parts=commands.cyclicalPceChart(parsed,"contributions");
  assert.equal(parts.target,"cyclicalCore",phrase);
  assert.equal(parts.barsOnly,true,phrase);
}
for (const [partial,suffix] of [["cyclical"," and acyclical"],["acyclical"," and cyclical"],
  ["Plot cyclical and acy","clical"],["Show acyclical PCE and c","yclical"]])
  assert.equal(commands.inlineSuffix(partial,commands.cyclicalPceSuggestions(partial)),suffix,partial);
assert.equal(commands.parse("cyclical and acyclical inflation rates").action,"compare");
assert.equal(commands.parse("Show acyclical and cyclical y/y").rate,"year");
assert.equal(commands.parse("Show a stacked bar chart of cyclical and acyclical").target,"cyclicalCore");
assert.equal(commands.parse("Show cyclical and acyclical over the entire history").fullHistory,true);
for (const [phrase,groups,basis] of [
  ["Stack on supply driven inflation contribution",["supply"]],
  ["Stack on supply and the ambiguous contribution",["supply","ambiguous"]],
  ["Layer headline supply on top of the existing bars",["supply"],"headline"],
  ["Add the acyclical contribution on top",["acyclical"]],
  ["Add to the stack the cyclical part",["cyclical"]],
]) {
  const command=commands.parse(phrase);
  assert.equal(command.action,"stackContributionAdd",phrase);
  assert.deepEqual(command.parts.map(part=>part.group),groups,phrase);
  assert.equal(command.parts[0].basis,basis,phrase);
}
assert.equal(commands.parse("Put supply on top").action,"reorderStack");
for (const [input,component,mode] of [
  ["Show me just the cyclical series","cyclical"], ["Just show acyclical","acyclical"],
  ["Keep only the acyclical contribution","acyclical","contributions"],
  ["Show cyclical by itself","cyclical"], ["Isolate the non-cyclical part","acyclical"],
  ["I only want to see the cyclical bars","cyclical"],
  ["Show me nothing but acyclical","acyclical"],
  ["Show only the cyclical inflation rate","cyclical","rates"],
]) {
  const command=commands.parse(input);
  assert.equal(command.action,"cyclicalComponentOnly",input);
  assert.equal(command.component,component,input);
  assert.equal(command.mode,mode,input);
}
assert.equal(commands.parse("Show cyclical").action,"range");
assert.ok(commands.contributionSuggestions("Show cyclical and acyclical as st").includes("Show cyclical and acyclical as stacked bars"));
const cyclicalStack="show cyclical and acyclical as stacked bars";
const lookupOverlay=(target,partial)=>["core PCE","headline CPI"].filter(name=>
  name.toLowerCase().startsWith(partial.toLowerCase())).slice(0,partial ? 2 : 1);
for (const suffix of [""," with"," with core"," with core PCE over"]) {
  const input=cyclicalStack+suffix;
  const expected=cyclicalStack+" with core PCE overlaid as a line";
  const choices=commands.contributionOverlayChoices(input,lookupOverlay);
  assert.equal(choices[0].value,expected,input);
  assert.equal(commands.inlineSuffix(input,choices.map(choice=>choice.value)),expected.slice(input.length));
}
for (const [suffix,line] of [
  [" with core PCE overlaid as a line","core PCE"],
  [" with a line for core PCE","core PCE"],
  [" overlaying core PCE","core PCE"],
  [" alongside core PCE as a line","core PCE"],
  [" plus headline CPI as a line","headline CPI"],
  [" with core PCE and headline CPI overlaid as lines","core PCE and headline CPI"],
]) {
  const parsed=commands.parse(cyclicalStack+suffix);
  assert.equal(parsed?.action,"contributions",suffix);
  assert.equal(parsed.target,"cyclicalCore",suffix);
  assert.equal(parsed.overlaySeries,line,suffix);
}
assert.equal(commands.contributionOverlayChoices(cyclicalStack+" plus headline C",lookupOverlay)[0].value,
  cyclicalStack+" plus headline CPI as a line");
const lookupSecondOverlay=(target,partial,previous)=>
  previous && previous.toLowerCase()!=="core pce" ? null :
    ["core PCE","headline CPI","headline PCE"].filter(name=>
      name.toLowerCase()!==previous?.toLowerCase() && name.toLowerCase().startsWith(partial.toLowerCase()));
for (const suffix of [" and"," and "," and headline C"," and headline CPI over",", and headline"]) {
  const input=cyclicalStack+" with core PCE"+suffix;
  const choices=commands.contributionOverlayChoices(input,lookupSecondOverlay);
  const join=suffix.startsWith(",") ? ", and " : " and ";
  const expected=cyclicalStack+" with core PCE"+join+"headline CPI overlaid as lines";
  assert.equal(choices[0].value,expected,input);
  assert.equal(commands.inlineSuffix(input,choices.map(choice=>choice.value)),expected.slice(input.length));
  assert.equal(commands.parse(expected).overlaySeries,"core PCE"+join+"headline CPI");
}
assert.deepEqual(commands.contributionOverlayChoices(
  cyclicalStack+" with core PCE and core PCE",lookupSecondOverlay),[]);
assert.equal(commands.contributionOverlayChoices("Show core PCE with",lookupOverlay),null);
assert.deepEqual(commands.contributionOverlayChoices(cyclicalStack+" with core PCE overlaid as a line",lookupOverlay),[]);
for (const [prefix,completion,target] of [
  ["Show me a stacked bar chart of the contributions to Co","Show me a stacked bar chart of the contributions to core PCE","core"],
  ["Stack the contributions to ser","Stack the contributions to services","services"],
  ["Contributions to non-h","Contributions to non-housing services","supercore"],
]) {
  const choices=commands.contributionSuggestions(prefix);
  assert.ok(choices.some(choice=>choice.toLowerCase()===completion.toLowerCase()),prefix);
  assert.ok(commands.inlineSuffix(prefix,choices),prefix);
  assert.equal(commands.parse(completion).target,target);
}
assert.deepEqual(commands.parse("Show me a stacked bar chart of monthly contributions to services between 2019 and 2022").period,["2019","2022"]);

for (const [text,series,rate,months,type,period] of [
  ["Could I get Dallas Fed trimmed mean in monthly terms over the past 8 months","Dallas Fed trimmed mean","monthly",8],
  ["I'd like to see real GDP in y/y for the previous three quarters","real GDP","year",9],
  ["Draw a chart of unemployment from May 2019 until October 2022","unemployment",undefined,undefined,undefined,["May 2019","October 2022"]],
  ["Please show me new york starting in 2020","new york",undefined,undefined,undefined,["2020",null]],
  ["Make a chart of real personal consumption spending as a bar chart for the last 2 years","real personal consumption spending",undefined,24,"bar"],
  ["How has core PCE changed since 2020?","core PCE",undefined,undefined,undefined,["2020",null]],
]) {
  const result=commands.parse(text);
  assert.equal(result.action,"range",text);
  assert.deepEqual(commands.seriesQuery(result.series),{name:series,...(rate ? {rate} : {})},text);
  assert.equal(result.months,months,text);
  assert.equal(result.type,type,text);
  assert.deepEqual(result.period,period,text);
}
assert.equal(commands.parse("Could you plot real GDP alongside real PCE since 2019").other,"real PCE");
for (const connector of ["alongside","along with","with","paired with","compared to","together with","side by side with","next to","versus","plus"]) {
  const phrase="Plot real GDP "+connector+" real PCE";
  assert.equal(commands.parse(phrase).other,"real PCE",phrase);
  assert.equal(commands.comparisonOperand(phrase)[1],"real PCE",phrase);
}
assert.deepEqual(commands.parse("include the 2% goal"),{action:"referenceLine",level:2,target:true,label:null});
assert.deepEqual(commands.parse("Show core PCE along with the 2% goal").analysis,{kind:"reference",level:2,target:true});
assert.deepEqual(commands.parse("put a horizontal like at -3.5%"),{action:"referenceLine",level:-3.5,target:false,label:null});
assert.deepEqual(commands.parse("draw a horizontal line at 2% labeled 2%"),{action:"referenceLine",level:2,target:false,label:"2%"});
assert.equal(commands.inlineSuffix("Could I g",commands.seriesRequestSuggestions("Could I g",()=>false)),"et ");
const isCore=name=>name.toLowerCase()==="core pce";
assert.equal(commands.inlineSuffix("Could I get Core PCE over the past 13 m",
  commands.seriesRequestSuggestions("Could I get Core PCE over the past 13 m",isCore)),"onths");

assert.equal(commands.parse("Show me the unemployment rate as bars").type,"bar");
for (const [text,types] of [
  ["Show me the unemployment rate against VU ratio, both as as bars",["bar","bar"]],
  ["Show me the unemployment rate as bars against the VU ratio as a line chart",["bar","line"]],
  ["Plot the unemployment rate as a bar chart alongside VU ratio as a line graph",["bar","line"]],
]) {
  const result=commands.parse(text);
  assert.equal(result.action,"compare",text);
  assert.deepEqual(result.types,types,text);
  assert.equal(commands.seriesQuery(result.series).name,"unemployment rate",text);
  assert.equal(commands.seriesQuery(result.other).name,"VU ratio",text);
}
const gdpComparison=commands.parse("show me GDP against Real PCE  Goods in y/y as bars");
assert.equal(gdpComparison.series,"GDP");
assert.equal(commands.seriesQuery(gdpComparison.other).name,"Real PCE Goods");
assert.equal(gdpComparison.rate,"year");
assert.deepEqual(gdpComparison.types,["bar","bar"]);
const gdpStack=commands.parse("Show me a stacked bar chart of the contributions to GDP");
assert.equal(gdpStack.target,"gdp");
assert.equal(gdpStack.barsOnly,true);
assert.equal(commands.parse("What drove GDP growth?").target,"gdp");
assert.equal(commands.parse("Show me the contributions to GDP").allSubcategories,undefined);
for (const phrase of ["Show me all contributions to GDP","Show me the contributions to GDP including all subcategories"]) {
  const request=commands.parse(phrase);
  assert.equal(request.target,"gdp",phrase);
  assert.equal(request.allSubcategories,true,phrase);
}
assert.ok(commands.contributionSuggestions("Stack contributions to G","gdp").includes("Stack contributions to GDP"));
for (const [phrase,series] of [
  ["Inflation and the labor market",["headline","unrate"]],
  ["How are U.S. wages and inflation doing right now?",["ces0500000003","headline"]],
  ["What about the economy, consumer spending, and job openings?",["real_gdp","real_pce","jtsjor"]],
  ["Inflaiton and the labour makret",["headline","unrate"]],
  ["Show me employment alongside inflation expectations",["payems_change","exp_mich_1"]],
]) {
  const command=commands.parse(phrase);
  assert.equal(command.action,"briefingChart",phrase);
  assert.deepEqual(command.broadTopics,series,phrase);
}
assert.deepEqual(commands.parse("Inflation and the labor market from 2016 to 2019").period,["2016","2019"]);
assert.equal(commands.parse("Show me inflation and the job market over the last five years").months,60);
assert.equal(commands.parse("Compare core PCE with the Dallas Fed trimmed mean").broadTopics,undefined);
for (const [phrase,first,other] of [
  ["How do inflation and unemployment move together?","inflation and unemployment"],
  ["What's the relationship between inflation and the labor market?","inflation and the labor market"],
  ["Is there a link between wages and prices?","wages and prices"],
  ["Do job openings and payrolls tend to move in tandem?","job openings and payrolls"],
  ["How closely correlated are wages and core PCE?","wages and core PCE"],
  ["What's the correlation between inflation and joblessness?","inflation and joblessness"],
  ["How does unemployment relate to inflation?","unemployment","inflation"],
]) {
  const command=commands.parse(phrase);
  assert.equal(command.relationship,true,phrase);
  assert.equal(command.series,first,phrase);
  assert.equal(command.other,other,phrase);
}
assert.deepEqual(commands.parse("What is the connection between core PCE and wages from 2016 to 2019").period,["2016","2019"]);
assert.equal(commands.parse("Do these two series move in opposite directions?").action,"plottedStatistic");
for (const [phrase,sector,measure,provider,rate] of [
  ["Show me wages in the construction industry","construction","wages"],
  ["How much do construction workers make?","construction","hourly",undefined,"level"],
  ["How many jobs did the construction sector add last month?","construction","employment"],
  ["Is manufacturing losing jobs?","manufacturing","employment"],
  ["What do wages look like in retail?","retail trade","wages"],
  ["ADP gross pay in finance","financial activities","gross","adp"],
  ["Wages in manufacturing according to the Atlanta Fed","manufacturing","wages","atlanta"],
  ["Construction wages and employment","construction","both"],
  ["Show me wages in construction in m/m","construction","wages",undefined,"monthly"],
]) {
  const command=commands.parse(phrase);
  assert.equal(command.action,"industry",phrase);
  assert.equal(commands.industryKey(command.sector),sector,phrase);
  assert.equal(command.measure,measure,phrase);
  assert.equal(command.provider,provider,phrase);
  assert.equal(command.rate,rate,phrase);
}
assert.equal(commands.parse("Show me employment by industry").action,"range");
assert.deepEqual(commands.parse("Wages in manufacturing from 2016 to 2019").period,["2016","2019"]);
const constructionCatalog=commands.laborIndustryCatalog([
  {id:"ces2000000003",name:"Average Hourly Earnings of All Employees, Construction"},
  {id:"uscons",name:"All Employees, Construction"},
  {id:"uscons_change",name:"All Employees, Construction · Monthly change"},
  {id:"indeed_construction",name:"Indeed Wage Tracker: Construction (monthly)"},
]);
assert.deepEqual(constructionCatalog.get("construction").map(s=>[s.id,s.measure,s.provider]),[
  ["ces2000000003","hourly","bls"],["uscons_change","employment","bls"],["indeed_construction","wages","indeed"],
]);
for (const [text,prefix,sector,measure] of [
  ["show me wages in constr","show me wages in ","constr","wages"],
  ["show me wages in construction and","show me wages in ","construction and ","wages"],
  ["show me wages in construction and man","show me wages in ","construction and man","wages"],
  ["Could you plot employment in manuf","Could you plot employment in ","manuf","employment"],
  ["Show me ADP gross pay in constr","Show me ADP gross pay in ","constr","gross"],
]) {
  const completion=commands.industryCompletionOperand(text);
  assert.deepEqual([completion.prefix,completion.sector,completion.command.measure],[prefix,sector,measure],text);
}
assert.equal(commands.industryCompletionOperand("show core PCE"),null);
for (const [phrase,measure,groups] of [
  ["Show me wages for age 25 to 54","wages",["prime age"]],
  ["Compare unemployment for women and men","unemployment",["women","men"]],
  ["What share of women are employed?","employment",["women"]],
  ["Are women’s wages rising?","wages",["women"]],
  ["How fast are wages growing for women?","wages",["women"]],
  ["Show employment for full-time and part-time workers","employment",["full-time workers","part-time workers"]],
  ["Show labor force participation among prime-age workers","participation",["prime age"]],
]) {
  const command=commands.parse(phrase);
  assert.equal(command.action,"demographics",phrase);
  assert.equal(command.measure,measure,phrase);
  assert.deepEqual(command.groups,groups,phrase);
}
const demographicCompletion=commands.demographicOperand("show unemployment for women and");
assert.deepEqual([demographicCompletion.prefix,demographicCompletion.sector],["show unemployment for ","women and "]);
assert.deepEqual(commands.parse("Show unemployment for aged 25-54 from 2016 to 2019").period,["2016","2019"]);
for (const [phrase,groups,measures] of [
  ["Show me wage growth and unemployment for workers ages 25–54",["prime age"],["wages","unemployment"]],
  ["How do wage growth and the unemployment rate compare for workers ages 25–54?",["prime age"],["wages","unemployment"]],
  ["Compare unemployment with ADP gross pay for women",["women"],["unemployment","wages"]],
  ["Show women’s wage growth and unemployment",["women"],["wages","unemployment"]],
  ["Plot unemployment, wage growth, and participation for women and men",["women","men"],["unemployment","wages","participation"]],
]) {
  const command=commands.parse(phrase);
  assert.equal(command.action,"demographics",phrase);
  assert.deepEqual(command.groups,groups,phrase);
  assert.deepEqual(command.measures.map(item=>item.measure),measures,phrase);
}
const mixedPay=commands.parse("Compare unemployment with ADP gross pay for women");
assert.equal(mixedPay.measures[1].source,"adp");
assert.equal(mixedPay.measures[1].pay,"gross");
assert.deepEqual(commands.parse("Compare wage growth and unemployment for prime-age workers from 2016 to 2019").period,["2016","2019"]);
for (const [phrase,measure,groups] of [
  ["Show wage growth for high school or less and college graduates","wages",["high school or less","bachelor's degree or higher"]],
  ["Compare wage growth between job stayers and job leavers","wages",["job stayers","job switchers"]],
  ["Show the 25th and 75th percentiles of weekly earnings","weekly earnings",["25th percentile","75th percentile"]],
  ["Show unemployment rates for Black and Hispanic workers","unemployment",["black","hispanic"]],
  ["Show wage growth for White and non-White workers","wages",["white","non-white"]],
  ["Show ADP gross pay for the bottom quartile","wages",["bottom quartile"]],
  ["Show weekly earnings across percentiles","weekly earnings",["10th percentile","25th percentile","median","75th percentile","90th percentile"]],
]) {
  const command=commands.parse(phrase);
  assert.equal(command.action,"demographics",phrase);
  assert.equal(command.measure,measure,phrase);
  assert.deepEqual(command.groups,groups,phrase);
}
assert.equal(commands.indicatorBreakdownKey("how do unemployment rates vary by race and ethnicity"),"unemployment rates by race");
assert.equal(commands.parse("How many people were laid off?").series,"[jtsldl]");
assert.equal(commands.parse("Are layoffs increasing?").series,"[jtsldr]");
assert.equal(commands.parse("Could I see Hires: Total Nonfarm in the Flows · JOLTS rates group over time?").series,
  "Hires: Total Nonfarm in the Flows · JOLTS rates group");
assert.deepEqual(commands.parse("Unemployment for Black with Hispanic workers").groups,["black","hispanic"]);
assert.deepEqual(commands.parse("Show wage growth for workers with a high school or less").groups,["high school or less"]);
assert.deepEqual(commands.parse("Show weekly earnings at the 25th percentile with the 75th percentile").groups,["25th percentile","75th percentile"]);
for (const [phrase,groups,period] of [
  ["Add the 75th percentile of weekly earnings",["75th percentile"]],
  ["Include the 25th and 75th percentiles of weekly earnings",["25th percentile","75th percentile"]],
  ["Could you add the 50th percentile of weekly earnings from 2019 to 2024",["median"],["2019","2024"]],
]) {
  const command=commands.parse(phrase);
  assert.equal(command.measure,"weekly earnings",phrase);
  assert.deepEqual(command.groups,groups,phrase);
  assert.deepEqual(command.period,period,phrase);
  assert.equal(commands.chartRequestIntent(command,phrase),"add",phrase);
}
for (const phrase of ["What kind of edits can I make?", "What can I do with this chart?",
  "Which chart commands are available?", "How can I customize my chart?", "Help with Chart Genie"]) {
  assert.deepEqual(commands.parse(phrase),{action:"chartHelp"},phrase);
}
assert.equal(commands.parse("How hot is inflation?").series,"[headline]");
assert.equal(commands.parse("what was federal funds rate").series,"[effective_fed_funds]");
assert.deepEqual(commands.parse("wat was fed funds rate in 2019").period,["2019","2019"]);
assert.equal(commands.parse("what was the Fed target rate").series,"[fed_funds_midpoint]");
assert.deepEqual(commands.parse("show me the stock market since 2019"),{action:"range",series:"the stock market",period:["2019",null]});
assert.deepEqual(commands.parse("how much did stock market go up since 2019"),{
  action:"anchoredPath",kind:"cumulativeGrowth",series:"stock market",base:"2019",end:undefined,
});
for (const text of ["what do I type?", "how do I use this?", "I don't know how Chart Genie works"])
  assert.deepEqual(commands.parse(text),{action:"chartHelp"},text);
assert.equal(commands.parse("What are the Atlanta Fed numbers for people changing jobs?").series,"[wgt_data_overall_job_switcher]");
assert.equal(commands.parse("What do markets think inflation will be?").series,"market inflation expectations");
assert.equal(commands.parse("What are consumers expecting for inflation?").series,"household inflation expectations");
assert.deepEqual(commands.parse("pls put on right axis"),{action:"axis",axis:"right",series:"it"});
assert.deepEqual(commands.parse("set dates 2018 to 2024").period,["2018","2024"]);
assert.equal(commands.parse("can u change to blue").series,"it");
const informalAverage="pls add the historical average of Core PCE between January 2016 and December 2019";
assert.equal(commands.chartRequestIntent(commands.parse(informalAverage),informalAverage),"add");

assert.deepEqual(commands.parse("add average 2016-19 to chart"),{action:"showRemovedComponent",component:"average",period:["2016","19"]});
assert.equal(commands.plottedPosition("second line",3),1);
assert.equal(commands.plottedPosition("last series",3),2);
assert.equal(commands.plottedPosition("series",3),undefined);
assert.deepEqual(commands.parse("Add deficit to GDP"),{action:"select",series:"deficit to GDP",period:undefined});
assert.equal(commands.parse("Is the yield curve inverted?").series,"[treasury_10y_2y]");
assert.equal(commands.parse("How much revenue does the federal government collect?").series,"[federal_receipts]");
assert.equal(commands.parse("Would you show me how hot is inflation?").series,"[headline]");
const datedChart = commands.parse("Plot Core PCE as bars from 2016-01 to 2019-12");
assert.deepEqual(datedChart.period,["2016-01","2019-12"]);
datedChart.series = "Changed by caller";
datedChart.period[0] = "1900-01";
assert.deepEqual(commands.parse("Plot Core PCE as bars from 2018-01 to 2021-12"),{
  action:"style",type:"bar",series:"Core PCE",period:["2018-01","2021-12"],
});
assert.deepEqual(commands.parse("Can you kindly display the chart from 2017-11 to 2019-02"),{
  action:"range",period:["2017-11","2019-02"],
});

assert.equal(commands.parse("How fast is the economy growing?").series,"[real_gdp]");
assert.equal(commands.parse("What is the unemployment rate?").series,"[unrate]");
assert.equal(commands.parse("Is there data on what families buy?").series,"consumer purchases");
assert.equal(commands.parse("Plot real consumer spending").series,"[real_pce]");
assert.deepEqual(commands.parse("Can I change the dates to 2019 to 2024?"),{action:"range",period:["2019","2024"]});
assert.deepEqual(commands.parse("Show the gap between these two series from 2016-01 to 2019-12"),
  {action:"selectedGap",period:["2016-01","2019-12"]});
assert.deepEqual(commands.parse("Make both series dashed"),{action:"styleAll",line:"dashed",count:2});
const housingLevels=commands.parse("Show the level of housing starts");
assert.equal(housingLevels.rate,"level");
assert.equal(housingLevels.series,"housing starts");
const isVU=name=>name.toLowerCase()==="vu ratio";
assert.equal(commands.inlineSuffix("Show VU ratio, both as b",
  commands.seriesRequestSuggestions("Show VU ratio, both as b",isVU,true)),"ars");

assert.deepEqual(commands.split("Remove all series and show New York then change the color to green"),
  ["Remove all series and show New York","change the color to green"]);
assert.deepEqual(commands.split("Clear all selections and then plot unemployment as bars"),
  ["Clear all selections and plot unemployment as bars"]);
assert.deepEqual(commands.parse("Remove all series and plot unemployment as bars"),
  {action:"range",series:"unemployment",type:"bar",replaceSelection:true});
assert.deepEqual(commands.parse("Remove all series and show New York"),
  {action:"range",series:"New York",period:undefined,replaceSelection:true});
assert.deepEqual(commands.parse("Clear all series"),{action:"clearSeries"});
assert.equal(commands.replacementPrefix("Remove all series and Pl"),"Remove all series and ");

for (const [phrase,size,period] of [
  ["Show me these two series against their 2016 - 19 avgs.",2,["2016","19"]],
  ["Compare these 3 series versus their avgs between March 2016 and May 2020",3,["March 2016","May 2020"]],
  ["Show these four series alongside historical avergs",4,undefined],
  ["Show these five series against their pre-pandemic avrg",5,["2016","2019"]],
  ["Compare all selected series with their avges",undefined,undefined],
  ["Historical avgs.",undefined,undefined],
]) {
  assert.deepEqual(commands.parse(phrase),{action:"selectedAverages",size,period},phrase);
}
assert.equal(commands.inlineSuffix("Show me these two series against their histor",
  commands.selectedAverageSuggestions("Show me these two series against their histor")),"ical averages");
assert.equal(commands.inlineSuffix("Show these series against their 2016–2019 av",
  commands.selectedAverageSuggestions("Show these series against their 2016–2019 av")),"erage");
assert.ok(commands.afterSeries("Show me y/y Core PCE").every(choice=>!choice.includes(" in ")));
const coreOnly=name=>commands.seriesQuery(name).name.toLowerCase()==="core pce";
assert.ok(commands.seriesRequestSuggestions("Show me y/y Core PCE ",coreOnly).length);
assert.ok(commands.seriesRequestSuggestions("Show me y/y Core PCE ",coreOnly).every(choice=>!choice.includes(" in ")));
assert.ok(commands.seriesRequestSuggestions("Show Core PCE ",coreOnly,true).some(choice=>choice.endsWith("in y/y")));
assert.deepEqual(commands.seriesQuery(commands.parse("Show me y/y Core PCE in 6m annualized").series),
  {name:"Core PCE",rate:"year",conflictingRates:true});
assert.deepEqual(commands.predictivePhrases("Show me y/y Core PCE in "),[]);
assert.ok(commands.predictivePhrases("Show y/y Core PCE against Dallas Fed trimmed mean in ").length);
const invalidPair=commands.parse("Show me y/y core PCE against the trimmed mean in y/y in monthly terms");
assert.deepEqual(commands.seriesQuery(invalidPair.other),{name:"trimmed mean",rate:"monthly",conflictingRates:true});
assert.deepEqual(commands.predictivePhrases("Show y/y Core PCE against trimmed mean in y/y in "),[]);
for (const phrase of [
  "Show me the gap between the two series",
  "What's the spread between them?",
  "Plot the difference between these two lines",
  "Calculate the wedge between the selected series",
  "How far apart are the two series?",
  "Subtract the second series from the first series",
]) assert.deepEqual(commands.parse(phrase),{action:"selectedGap",period:undefined},phrase);
assert.equal(commands.inlineSuffix("Could I see the spr",commands.selectedGapSuggestions("Could I see the spr")),
  "ead between the two series");
const michigan=name=>name.toLowerCase()==="michigan sentiment";
assert.ok(commands.seriesRequestSuggestions("Show Michigan sentiment ",michigan,false,()=>[]).every(s=>!s.includes(" in ")));
assert.ok(commands.afterSeries("Show Michigan sentiment",[]).every(s=>!s.includes(" in ")));
assert.deepEqual(commands.predictivePhrases("Show Michigan sentiment in ",()=>[]),[]);
assert.deepEqual(commands.predictivePhrases("Show Dallas Fed trimmed mean in ",()=>["six","year"]),
  ["Show Dallas Fed trimmed mean in 6m annualized","Show Dallas Fed trimmed mean in y/y","Show Dallas Fed trimmed mean in year-over-year"]);
assert.deepEqual(commands.parse("Show me the gap between Michigan's 5yr and 1yr"),
  {action:"namedGap",series:"[exp_mich_5_10]",other:"[exp_mich_1]",period:undefined});
assert.deepEqual(commands.parse("Show the spread between Michigan’s 1-year and 5–10-year expectations"),
  {action:"namedGap",series:"[exp_mich_1]",other:"[exp_mich_5_10]",period:undefined});
assert.equal(commands.inlineSuffix("Show me the gap between Michigan's 5yr and 1y",
  commands.selectedGapSuggestions("Show me the gap between Michigan's 5yr and 1y")),"r");

assert.deepEqual(commands.parse("Show me the cumulative change of core PCE since March 2020"),
  {action:"anchoredPath",kind:"cumulativeGrowth",series:"core PCE",base:"March 2020",end:undefined});
assert.deepEqual(commands.parse("Normalize the series to March 2020"),
  {action:"anchoredPath",kind:"normalizedIndex",series:undefined,base:"March 2020",end:undefined});
assert.deepEqual(commands.parse("Calculate cumulative growth in headline PCE from March 2020 through June 2021"),
  {action:"anchoredPath",kind:"cumulativeGrowth",series:"headline PCE",base:"March 2020",end:"June 2021"});
assert.deepEqual(commands.parse("core and headline PCE"),
  {action:"compare",series:"core PCE",other:"headline PCE",period:undefined});
assert.deepEqual(commands.parse("Normalize core and headline PCE to 2020-03").names,["core PCE","headline PCE"]);
assert.equal(commands.parse("Index real GDP to 2019 Q4").base,"2019 Q4");
for (const [phrase,series] of [
  ["Show me the same for headline","headline"],
  ["Plot the same thing for headline","headline"],
  ["Can you do the same calculation for CPI?","CPI"],
  ["Do that for headline too","headline"],
  ["Repeat for GDP","GDP"],
  ["Likewise for real PCE","real PCE"],
  ["Add headline the same way","headline"],
]) assert.deepEqual(commands.parse(phrase),{action:"repeatChart",series},phrase);
assert.deepEqual(commands.repeatOperand("Plot the same thing for headl"),["Plot the same thing for ","headl"]);
const repeatWithRate=commands.parse("Do the same for core in 3m annualized");
assert.equal(repeatWithRate.action,"repeatChart");
assert.deepEqual(commands.seriesQuery(repeatWithRate.series),{name:"core",rate:"three"});
assert.deepEqual(commands.seriesQuery(commands.parse("Do the same for core").series),{name:"core"});
for (const [phrase,replace,series] of [
  ["Remove New York and do the same for headline","New York","headline"],
  ["Drop GDP then plot the same for Real PCE","GDP","Real PCE"],
  ["Take off core PCE and then do the same for core CPI in 3m annualized","core PCE","core CPI in 3m annualized"],
]) {
  assert.deepEqual(commands.split(phrase).map(commands.parse),[{action:"repeatChart",series:commands.normalize(series),replace}],phrase);
  assert.deepEqual(commands.parse(phrase),{action:"repeatChart",series:commands.normalize(series),replace},phrase);
}
assert.deepEqual(commands.repeatOperand("Remove New York and do the same for headl"),
  ["Remove New York and do the same for ","headl"]);
assert.equal(commands.split("Remove New York then show headline").length,2);
assert.deepEqual(commands.split("Remove New York and do the same for headline then add recession bars"),
  ["Remove New York and do the same for headline","add recession bars"]);
for (const phrase of [
  "Show me detrended employment", "Plot detrended employment", "I'd like to see detrended employment",
  "What does employment look like after detrending?", "Show employment with its trend removed",
  "Show the detrended version of employment", "Remove the trend from employment",
]) assert.deepEqual(commands.parse(phrase),{action:"chooseDetrend",series:"employment",period:undefined},phrase);
for (const phrase of ["Detrend this series", "Can you detrend it?", "Could you de-trend those data?",
  "Take the trend out of this chart", "Strip these series of their trends", "Show me the current chart without its trend",
  "Show me the detrended form of the plotted series", "Run detrending on these series", "Make these series trend-free"]) {
  assert.deepEqual(commands.parse(phrase),{action:"chooseDetrend",series:"this series",period:undefined},phrase);
}
assert.deepEqual(commands.parse("Detrend this series using the HP filter"),
  {action:"overlay",series:"this series",kind:"hpCycle",period:undefined});
assert.deepEqual(commands.parse("Plot detrended employment using the HP filter"),
  {action:"overlay",series:"employment",period:undefined,kind:"hpCycle"});
assert.deepEqual(commands.detrendMethod("a 5-year trailing average"),{kind:"trailingCycle",years:5});
assert.deepEqual(commands.detrendMethod("use quadratic"),{kind:"detrend",trend:"quadratic"});
assert.deepEqual(commands.parse("Plot a stacked bar chart of the contributions to supply and demand driven inflation"),
  {action:"contributions",target:"supplyDemandHeadline",component:undefined,rate:undefined,period:undefined,barsOnly:true});
assert.equal(commands.parse("Show stacked contributions to supply & demand-driven core PCE inflation").target,"supplyDemandCore");
assert.ok(commands.contributionSuggestions("Plot a stacked bar chart of contributions to supply","headline")
  .some(phrase=>phrase.endsWith("supply and demand driven inflation")));
for (const [phrase,series,type] of [
  ["Over lay a line chart of GDP","GDP","line"], ["Overlay real consumer spending","real consumer spending","line"],
  ["Superimpose real GDP on the stacked bars","real GDP","line"], ["Add GDP as a line","GDP","line"],
  ["Plot GDP on top","GDP","line"], ["Show GDP on the same chart as a line","GDP","line"],
  ["Put the GDP line over the contribution bars","GDP","line"], ["Layer real consumer spending in y/y","real consumer spending in y/y","line"],
  ["Put real consumer spending on the chart as bars","real consumer spending","bar"],
]) assert.deepEqual(commands.parse(phrase),{action:"addChartSeries",series,type,period:undefined},phrase);
assert.deepEqual(commands.split("Plot a stacked bar chart of GDP and overlay a line chart of GDP").map(text=>commands.parse(text).action),
  ["contributions","addChartSeries"]);
assert.deepEqual(commands.overlayOperand("Overlay a line chart of real cons"),["Overlay a line chart of ","real cons"]);
for (const [phrase,target,overlaySeries,period] of [
  ["Show me a stacked bar chart of GDP with GDP and real consumer spending overlaid as lines","gdp","GDP and real consumer spending"],
  ["Plot a stacked bar chart of GDP with GDP, real consumer spending, and real PCE goods as line charts","gdp","GDP, real consumer spending, and real PCE goods"],
  ["Stacked bars of headline PCE with lines for core PCE and headline CPI","headline","core PCE and headline CPI"],
  ["Plot a stacked bar chart of GDP with GDP as a line between 2016 and 2024","gdp","GDP",["2016","2024"]],
]) {
  const [part]=commands.split(phrase);
  assert.equal(part,phrase);
  assert.deepEqual(commands.parse(part),{action:"contributions",target,component:undefined,rate:undefined,period,overlaySeries,barsOnly:true});
}
for (const phrase of ["Make the COVID shading dark blue","Change the color of the COVID shading to dark blue",
  'Recolor the shaded area labeled "COVID" as dark blue']) {
  assert.deepEqual(commands.parse(phrase),{action:"recolorShading",label:"COVID",color:"#174f7c",shadeTone:"dark",shadeStyle:"dark blue"},phrase);
}
for (const [phrase,series,barRate,lineRate] of [
  ["Show GDP with quarterly annualized bars and a four-quarter line","GDP","three","year"],
  ["Plot core PCE with 1-month annualized bars and a 3-month annualized line","core PCE","annualized","three"],
  ["Plot 1-month annualized core PCE as bars and its 3-month annualized growth as a line","core PCE","annualized","three"],
  ["Show quarterly annualized GDP as bars and four-quarter GDP as a line","GDP","three","year"],
]) {
  const plotted=commands.parse(phrase);
  assert.equal(plotted?.series,series,phrase);
  assert.equal(plotted.type,"bar",phrase);
  assert.equal(plotted.rate,barRate,phrase);
  assert.deepEqual(plotted.analysis,{kind:"alternateRate",rate:lineRate,type:"line"},phrase);
}
for (const [phrase,series,episodes] of [
  ["Compare real spending in 2007 and 2020","real spending",["2007","2020"]],
  ["Compare how much real spending fell in 2007 versus in 2020","real spending",["2007","2020"]],
  ["How did real spending fare during the Great Recession compared with COVID?","real spending",["2007","2020"]],
  ["Compare the 2007 and 2020 recessions for real spending","real spending",["2007","2020"]],
  ["Overlay real GDP around the 2001 and 2007 recession peaks","real GDP",["2001","2007"]],
  ["Line up unemployment in the 2008 and pandemic downturns with time zero at each peak","unemployment",["2008","2020"]],
  ["Graph payrolls in December 2007 vs. February 2020, lined up at each peak","payrolls",["2007","2020"]],
]) assert.deepEqual(commands.parse(phrase),{action:"recessionCompare",series,episodes,mode:"values"},phrase);
const recessionWindow=commands.parse("Compare real spending in 2007 and 2020, rebased to 100 at each peak, 6 months before and 18 months after each peak");
assert.equal(recessionWindow.mode,"index");
assert.deepEqual(recessionWindow.before,[6,"months"]);
assert.deepEqual(recessionWindow.after,[18,"months"]);
const recessions=[{start:"2008-01",end:"2009-07"},{start:"2020-03",end:"2020-05"}];
assert.equal(commands.findRecession("2008",recessions,false).anchor,"2007-12");
assert.equal(commands.findRecession("2020",recessions,false).anchor,"2020-02");
assert.equal(commands.findRecession("2020",recessions,true).anchor,"2019-12");
const paths=commands.alignRecessionPaths(["2007-12","2008-03","2019-12","2020-03"],[10,9,20,null],
  ["2007","2020"].map(year=>commands.findRecession(year,recessions,true)),
  {before:0,after:1,quarterly:true,mode:"index"});
assert.deepEqual(paths.offsets,[0,1]);
assert.deepEqual(paths.paths.map(path=>path.points),[[100,90],[100,null]]);
for (const phrase of [
  "I'd like to see the historical average of core between 1990 and 2000",
  "Plot the historic mean for core from 1990 through 2000",
  "Show the historical average of core 1990–2000",
  "Show core's historical average between 1990 and 2000",
]) assert.deepEqual(commands.parse(phrase),{action:"historicalAverage",series:"core",period:["1990","2000"]},phrase);
for (const [phrase,date,type] of [
  ["End the line at 2000","2000","auto"],["End the historical avg line at 2000","2000","average"],
  ["Shorten the historical average line to March 2003","March 2003","average"],
  ["Extend the benchmark line through 2021-07","2021-07","average"],["Stop it at 2001","2001","auto"],
]) assert.deepEqual(commands.parse(phrase),{action:"editLineDate",edge:"end",type,date},phrase);
for (const [phrase,date,type] of [
  ["Start the line at 1995","1995","auto"],
  ["Start the historical avg line at 1995","1995","average"],
  ["Begin the historical average line in June 1997","June 1997","average"],
  ["Set the start of the historical average line to 1997-06","1997-06","average"],
  ["Start the event line at 1995","1995","event"],
]) assert.deepEqual(commands.parse(phrase),{action:"editLineDate",edge:"start",type,date},phrase);
assert.deepEqual(commands.parse("Move the COVID event line to 2020-03-12"),
  {action:"editLineDate",edge:"move",type:"event",date:"2020-03-12",label:"COVID"});
for (const typo of ["cumulative","cummulative","cumualtive","cumlative","comulative"]) {
  const phrase="Show me "+typo+" Dallas Fed inflation since January 2021";
  const command=commands.parse(phrase);
  assert.equal(command?.kind,"cumulativeGrowth",phrase);
  assert.equal(command.series,"Dallas Fed inflation",phrase);
  assert.equal(command.base,"January 2021",phrase);
  assert.deepEqual(commands.anchoredOperand("Show "+typo+" Dal"),["Show "+typo+" Dal","Show "+typo+" ","Dal"],phrase);
}
const targetChart=commands.parse("Show headline and core PCE against the Fed's 2% goal");
assert.deepEqual(targetChart.analysis,{kind:"reference",level:2,target:true});
assert.deepEqual(commands.transform(targetChart.analysis,[1,null,3],[1,null,3]),[2,2,2]);
for (const input of [
  "Show payroll gains as bars with a 3-month moving average", "Plot payroll gains as bars alongside its 3-month rolling average",
]) {
  const command=commands.parse(input);
  assert.equal(command.type,"bar",input);
  assert.deepEqual(command.analysis,{kind:"rolling",window:3,frequency:"month"},input);
}
assert.equal(commands.parse("Are there more job openings than job seekers?").other,"job seekers");
const shaded=commands.parse("Compare job openings and job seekers with recessions shaded");
assert.equal(shaded.action,"briefingChart");
assert.equal(shaded.recessionOverlay,true);
const investment=commands.parse("How much of GDP growth came from investment?");
assert.equal(investment.target,"gdp");
assert.equal(investment.component,"investment");
assert.equal(commands.parse("Break down headline PCE inflation by spending category").target,"headline");
assert.equal(commands.parse("How does unemployment compare with the CBO natural rate?").other,"the CBO natural rate");
assert.equal(commands.parse("How many openings per job seeker?").series,"vacancy unemployment ratio");
for (const phrase of ["Compare this with 1yr breakevens","Compare that with 1yr breakevens","Compare to 1yr breakevens",
  "Compare the current chart to 1yr breakevens","Can we compare this against 1yr breakevens?"]) {
  const command=commands.parse(phrase);
  assert.equal(command?.action,"select",phrase);
  assert.equal(commands.treasuryBreakevenHorizon(command.series),1,phrase);
  assert.equal(commands.chartRequestIntent(command,phrase),"add",phrase);
}
assert.deepEqual(commands.parse("Compare this to the 2% goal"),{action:"referenceLine",level:2,target:true});
assert.equal(commands.parse("Compare this with its pre-pandemic average").kind,"benchmark");
assert.equal(commands.parse("Compare core PCE against headline PCE").action,"compare");
for (const phrase of [
  "Are we in a recession?", "Is the U.S. economy currently in recession?", "Is there a recession right now?",
  "Have we entered a recession?", "Are we heading into a recession?", "Has a recession started yet?",
  "Can you tell me if we’re already in a recession today?",
]) {
  const command=commands.parse(phrase);
  assert.equal(command?.action,"range",phrase);
  assert.equal(command.series,"real GDP",phrase);
  assert.equal(command.recessionOverlay,true,phrase);
  assert.equal(commands.chartRequestIntent(command,phrase),"replace",phrase);
}
for (const phrase of [
  "Is it getting harder to find a job?", "Is finding work getting tougher?", "Are jobs getting harder to find these days?",
  "Has it gotten more difficult to land a job?", "How hard is it to get a job right now?",
  "Are workers struggling to find work?", "Are people having a harder time finding jobs?",
  "Could you tell me whether jobs are getting harder to get lately?",
]) {
  const key=phrase.toLowerCase().replace(/[’']/g,"").replace(/[^a-z0-9]+/g," ").trim();
  assert.equal(commands.indicatorTopicKey(key,false),"job finding conditions",phrase);
}
for (const key of ["hows the supply side doing","are supply chains still getting worse","are supply issues driving inflation",
  "are shortages holding back output","how much of inflation comes from supply constraints","show supply constraints",
  "is shipping still constrained","whats going on with shipping delays","are material shortages getting worse",
  "is manufacturing constrained by shortages","how constrained are supply chains","are materials in short supply",
  "are supply shocks hitting the economy","is the economy being hit by negative supply shocks","are supply constraints affecting the economy",
  "are supply constraints increasing inflation","are supply chain disruptions increasing inflation",
  "are supply shortages making inflation worse","could improving supply chains lower inflation",
  "can production constraints explain why prices are still high","what role are shipping delays playing in higher prices",
  "how much is inflation high because of supply constraints","what share of inflation stems from supply shocks",
  "how much have shipping delays pushed up inflation","how much has inflation risen because of supply shocks",
  "to what extent are supply bottlenecks driving higher prices","what is the impact of supply shocks on the us economy"])
  assert.equal(commands.indicatorTopicKey(key,false),"supply conditions",key);
for (const [phrase,dimension] of [["Show me this chart by age group","age"],["How does this vary across age cohorts?","age"],
  ["Break it down by gender","sex"],["Can you split these series by ethnicity?","race"],
  ["What’s the demographics breakdown for this chart?","demographics"],["Show employment by age group",null],
  ["Plot core PCE by age group",null]]) assert.equal(commands.plottedBreakdownDimension(phrase),dimension,phrase);
for (const prefix of ["Are we in a rec","Is it getting harder to find a j"]) {
  assert.equal(commands.parse(prefix),null,prefix);
  assert.deepEqual(commands.predictivePhrases(prefix),[],prefix);
}
assert.equal(commands.seriesQuery("real GDP 4-quarter growth").rate,"year");
assert.ok(commands.repeatSuggestions("Show me the sa").includes("Show me the same for SERIES"));
assert.deepEqual(commands.parse("Show me 5yr minus 1yr breakevens"),
  {action:"namedGap",series:"[exp_market_5]",other:"[exp_market_1]",period:undefined});
assert.deepEqual(commands.parse("Show me core minus headline"),
  {action:"namedGap",series:"core",other:"headline",period:undefined});
for (const phrase of [
  "Plot this gap against the same gap for the New York Fed measure",
  "Compare the original spread to the same gap for the New York Fed measure",
  "Compare this spread with an equivalent one for the New York Fed measure",
  "Put this difference side by side with a comparable gap built from the New York Fed measure",
  "Overlay the same difference using the New York Fed measure",
  "Add another gap like this for the New York Fed measure alongside the current gap",
  "Repeat the current differential using the New York Fed measure",
]) assert.deepEqual(commands.parse(phrase),{action:"repeatChart",series:"the New York Fed measure",gap:true},phrase);
assert.deepEqual(commands.parse("Do the New York Fed measure version of this gap"),
  {action:"repeatChart",series:"New York Fed measure",gap:true});
assert.ok(commands.repeatSuggestions("Compare this spread with an equi",true)
  .includes("Compare this spread with an equivalent one for SERIES"));
for (const [phrase,names] of [
  ["show me cumulative core PCE against Headline PCE since march 2022",["core PCE","Headline PCE"]],
  ["Compare cumulative core PCE and cumulative headline PCE since 2022-03",["core PCE","headline PCE"]],
  ["Plot cumulative real GDP versus real PCE from Q1 2019",["real GDP","real PCE"]],
]) {
  const result=commands.parse(phrase);
  assert.equal(result.kind,"cumulativeGrowth",phrase);
  assert.deepEqual(result.names,names,phrase);
}
assert.deepEqual(commands.predictivePhrases("Show cumulative Core PCE in y"),[]);
assert.deepEqual(commands.predictivePhrases("Plot cumulative Core PCE against Headline PCE in mo"),[]);
assert.ok(commands.predictivePhrases("Show cumulative Core PCE since Mar").includes("Show cumulative Core PCE since March "));
const gapRelative=commands.parse("show me the gap relative to its 2016-19 avg");
assert.equal(gapRelative.series,"the gap");
assert.equal(gapRelative.kind,"relative");
assert.deepEqual(commands.bounds(gapRelative.period),["2016-01","2019-12"]);
for (const [phrase,period] of [
  ["Show me the gap with its 2016-2019 avg",["2016-01","2019-12"]],
  ["Show the gap with its Mar 2018 to Oct 2022 avg",["2018-03","2022-10"]],
  ["Show the gap with its avg from Q2 2021 to Q3 2024",["2021-04","2024-09"]],
]) {
  const parsed=commands.parse(phrase);
  assert.equal(parsed.kind,"benchmark",phrase);
  assert.deepEqual(commands.bounds(parsed.period),period,phrase);
}
assert.deepEqual(commands.parse("Show me the gap between the 5yr and 1yr breakeven"),
  {action:"namedGap",series:"[exp_market_5]",other:"[exp_market_1]",period:undefined});
assert.equal(commands.treasuryBreakevenHorizon("5yr breakevens"),5);
assert.equal(commands.treasuryBreakevenHorizon("one-year Treasury breakeven"),1);
assert.deepEqual(commands.seriesQuery("one-year Treasury breakevens"),{name:"one-year Treasury breakevens"});
assert.equal(commands.parse("Show these series relative to their own historical averages").kind,"relative");
assert.equal(commands.parse("Show this series with its 2016-19 average").kind,"benchmark");
const plottedRelative=commands.parse("Show me the series relative to its 2016-19 avg");
assert.equal(plottedRelative.series,"the series");
assert.deepEqual(commands.bounds(plottedRelative.period),["2016-01","2019-12"]);
for (const wording of ["relative to","realitve to","minus","less","compared to","against","versus"]) {
  const parsed=commands.parse("Show Treasury breakeven "+wording+" its historical avg");
  assert.equal(parsed.kind,"relative",wording);
  assert.equal(parsed.series,"Treasury breakeven",wording);
  assert.deepEqual(parsed.period,[null,null],wording);
}
assert.ok(commands.selectedGapSuggestions("Show the gap wi",true).includes("Show the gap with its START–END average"));

assert.ok(commands.selectedGapSuggestions("Show me the gap rel",true).includes("Show me the gap relative to its START–END average"));
assert.deepEqual(commands.anchoredPath([8,10,11,12],null,1,false).map(Math.round),[80,100,110,120]);
assert.deepEqual(commands.anchoredPath([8,10,11,12],null,1,true).map(v=>v===null ? null : Math.round(v)),[null,0,10,20]);
const linked=commands.anchoredPath(null,[null,25,25,10,null,4],2,false);
assert.deepEqual(linked.map(v=>v===null ? null : Math.round(v)),[64,80,100,110,null,null]);
assert.deepEqual(commands.anchoredPath(null,[null,10,0,-100,25],4,false).map(v=>v===null ? null : Math.round(v)),[null,null,null,80,100]);
for (const phrase of ["Undo","Undo that","Could you undo the last chart edit?","Go back one step","Restore the previous chart"])
  assert.deepEqual(commands.parse(phrase),{action:"undoChart"},phrase);
assert.equal(commands.parse("Chart go back to 2003").keepEnd,true);
const growth=commands.anchoredPath(null,[null,10,20,null,4],0,true);
assert.ok(Math.abs(growth[2]-32)<1e-9);
assert.equal(growth[3],null);
assert.equal(growth[4],null);
for (const phrase of ["Flip the gap","Reverse the spread","Swap the order of the difference","Invert the gap","Change the sign of the gap"])
  assert.deepEqual(commands.parse(phrase),{action:"flipGap"},phrase);
for (const phrase of ["Shwo me teh core PCE agaisnt hte Dallas Fed trimmed mean",
  "Comapre teh core PCE aginst the Dallas Fed trimmed mean","Can you compair core PCE aganst Dallas Fed trimmed mean",
  "Shiw core PCE gainst Dallas Fed trimmed mean"]) {
  const parsed=commands.parse(phrase);
  assert.equal(parsed.action,"compare",phrase);
  assert.equal(commands.seriesQuery(parsed.series).name.toLowerCase(),"core pce",phrase);
  assert.equal(commands.seriesQuery(parsed.other).name,"Dallas Fed trimmed mean",phrase);
}
assert.deepEqual(commands.comparisonOperand("Comapre Core PCE agianst teh Dal"),
  ["Comapre Core PCE agianst ","teh Dal"]);
assert.ok(commands.afterSeries("Show Core PCE as bars").every(s=>!s.endsWith("as bars as bars")));
assert.deepEqual(commands.predictivePhrases("Show Core PCE as bars"),[]);
assert.ok(commands.seriesRequestSuggestions("Show Core PCE as bars ",coreOnly).every(s=>!s.endsWith("as bars as bars")));
assert.ok(commands.seriesRequestSuggestions("Show Core PCE as lines ",coreOnly,true)
  .every(s=>!s.slice("Show Core PCE as lines ".length).includes("as ")));
assert.ok(commands.seriesRequestSuggestions("Show Core PCE ",coreOnly,true).some(s=>s.endsWith("as bars")));

for (const lead of ["","Please ","Can you ","Could you "]) {
  for (const request of [
    "stack these series","stack both contributions","stack the plotted contribution bars",
    "lay bars on top of each other","put the bars one above the other","pile these contributions into one stack",
    "layer the two bars vertically","show me these contributions as stacked bars",
    "plot them as stacked columns","make the current series into a stacked bar chart"
  ]) assert.deepEqual(commands.parse(lead+request),{action:"stackPlotted",enabled:true},lead+request);
  for (const request of ["unstack the contributions","show the bars side by side","separate these bars"])
    assert.deepEqual(commands.parse(lead+request),{action:"stackPlotted",enabled:false},lead+request);
}

for (const lead of ["","Please ","Can you ","Could you "]) {
  for (const [phrase,series,axis] of [
    ["put core PCE on the right axis","core PCE","right"],
    ["move core PCE to the right-hand side","core PCE","right"],
    ["assign core PCE to axis 2","core PCE","right"],
    ["set the axis for core PCE to the right scale","core PCE","right"],
    ["switch core PCE's axis to the left","core PCE","left"],
    ["core PCE should go on the right axis","core PCE","right"],
    ["use the secondary y-axis for core PCE","core PCE","right"],
    ["plot core PCE on the RHS","core PCE","right"],
    ["core PCE on the right y axis","core PCE","right"],
    ["move core PCE over to the left-hand axis","core PCE","left"],
    ["use y1 for core PCE","core PCE","left"],
    ["put core PCE and headline on the right axis","core PCE and headline","right"],
    ["put both series on the left axis","both series","left"],
    ["put it on the right axis","it","right"],
  ])
    assert.deepEqual(commands.parse(lead+phrase),{action:"axis",series,axis},lead+phrase);
}
assert.deepEqual(commands.axisSuggestions("Put core PCE on the r"),["Put core PCE on the right axis"]);
assert.deepEqual(commands.axisSuggestions("Show core PCE relative to "),[]);

for (const [request,color] of [
  ["Change the color of core to #abc","#aabbcc"],
  ["Make core #3265b1","#3265b1"],
  ["Set core to rgb(12, 34, 56)","#0c2238"],
  ["Use rgb(0 100 200) for core","#0064c8"],
  ["Change core's color to light blue",commands.blendColor("#174f7c","#ffffff",.28)],
]) {
  assert.equal(commands.parse(request)?.color,color,request);
}
for (const [request,adjustment] of [
  ["Make the color lighter",{color:"#ffffff",factor:.25}],
  ["Make it more red",{color:"#ad4a48",factor:.25}],
  ["Make the color of core darker by 20%",{color:"#000000",factor:.2}],
  ["Make the line thicker",{widthFactor:1.25}],
  ["Can you make core a little thinner",{widthFactor:.75}],
  ["Thicken core",{widthFactor:1.25}],
]) assert.deepEqual(commands.parse(request)?.adjustment,adjustment,request);
assert.equal(commands.commandColor("rgb(999, 0, 0)"),undefined);
assert.equal(commands.commandColor("invalid"),undefined);

assert.equal(commands.parse("Make the color lighter").series,"it");
assert.equal(commands.parse("Make the line thicker").series,"it");
assert.equal(commands.parse("Make the core PCE line heavier").series,"the core PCE");
for (const phrase of ["Use a lighter red","Apply a lighter red","Go with a lighter shade of red","Pick a lighter red tone"]) {
  const result=commands.parse(phrase);
  assert.equal(result.action,"color",phrase);
  assert.equal(result.color,commands.commandColor("light red"),phrase);
}
assert.equal(commands.parse("Apply a darker red").color,commands.commandColor("dark red"));
assert.equal(commands.parse("Change the color of Core PCE to a darker red").series,"Core PCE");
for (const [phrase,type,factor,all] of [
  ["Use bolder lines","line",1.25,true], ["Give core PCE a bolder line","line",1.25,undefined],
  ["Use thinner bars on this chart","bar",.75,true], ["Reduce bar width by 20%","bar",.8,undefined],
  ["Make these bars 25% thinner","bar",.75,true], ["Apply narrower bars to Core PCE","bar",.75,undefined],
]) {
  const result=commands.parse(phrase);
  assert.equal(result.targetType,type,phrase);
  assert.equal(result.adjustment.widthFactor,factor,phrase);
  assert.equal(result.allTargets,all,phrase);
}

for (const [phrase,series,color] of [
  ["Make food and energy a lighter color","food and energy","#ffffff"],
  ["Give the food & energy bar a darker shade","the food & energy","#000000"],
  ["Make the food energy segment paler","the food energy segment","#ffffff"],
  ["Make the colour of food and energy lighter","food and energy","#ffffff"],
]) {
  const [part]=commands.split(phrase);
  assert.equal(part,phrase);
  const result=commands.parse(phrase);
  assert.equal(result?.action,"color",phrase);
  assert.equal(result.series,series,phrase);
  assert.equal(result.adjustment.color,color,phrase);
}

for (const [request,operation] of [
  ["Change how the bars are stacked","askOrder"],
  ["Switch up the stacking order","askOrder"],
  ["Show the stack in the opposite order","reverse"],
  ["Reorganise these layers: goods, housing, services","list"],
  ["Put goods at the very top","position"],
]) assert.equal(commands.parse(request)?.operation,operation,request);

for (const phrase of [
  "Put services on top","Place services at the top","Please place services on top of the stack",
  "Make services the top layer","Use services as the top segment","Services should go on top",
  "Services on top","Raise services to the top","Move services all the way up",
  "Put services above the rest","Top the stack with services","Have services sit on top",
]) assert.deepEqual(commands.parse(phrase.toLowerCase()),{action:"reorderStack",operation:"position",series:"services",position:-1},phrase);

for (const phrase of [
  "Show the 2% target","Show the target","Show the goal","Inflation target","Plot the Fed target",
  "Overlay the Fed's 2-percent inflation goal","Display the inflation target at 2%",
  "Add the two percent target line","Draw the FOMC's long-run inflation objective",
  "Put the 2% target on top of the existing chart","Put the 2% goal on top",
]) assert.deepEqual(commands.parse(phrase),{action:"referenceLine",level:2,target:true,label:null},phrase);
for (const phrase of ["Show the 2% line","Put a dashed horizontal line at 2 pct","Overlay a horizontal line at 2 percent"])
  assert.deepEqual(commands.parse(phrase),{action:"referenceLine",level:2,target:false,label:null},phrase);
assert.deepEqual(commands.parse("Show core PCE with the inflation target").analysis,{kind:"reference",level:2,target:true});

assert.deepEqual(commands.predictivePhrases("show the 2%"),["show the 2% target","show the 2% line"]);
assert.equal(commands.inlineSuffix("Show the 2%",commands.referenceSuggestions("Show the 2%"))," target");
assert.deepEqual(commands.referenceSuggestions("Show the 2% t"),["Show the 2% target"]);
assert.deepEqual(commands.referenceSuggestions("Plot 2 percent l"),["Plot 2 percent line"]);
assert.deepEqual(commands.referenceSuggestions("Show the 2% line"),[]);
assert.deepEqual(commands.referenceSuggestions("Show CPI above 2%"),[]);

assert.deepEqual(commands.parse("Label the core PCE line"),{action:"labelSeries",series:"the core PCE line",reference:null});
assert.deepEqual(commands.parse("Label the 2% target"),{action:"labelSeries",series:"the 2% target",reference:{level:2,target:true}});
assert.equal(commands.parse("Label all series").action,"labelSeries");
for (const phrase of [
  "Make all series relative to their pre-pandemic avg",
  "Show all the plotted series relative to their own pre-pandemic average",
  "Make every series minus its pre-pandemic average",
  "All plotted series relative to their pre-pandemic avg",
]) {
  const actual=commands.parse(phrase);
  assert.equal(actual?.allPlotted,true,phrase);
  assert.equal(actual.kind,"relative",phrase);
  assert.deepEqual(actual.period,["2016","2019"],phrase);
}
assert.equal(commands.parse("Make all series minus their 10-year trailing average").years,10);
for (const phrase of [
  "Add a 3.5% inflation line","Overlay a flat 3.5% inflation reference line",
  "Put in an inflation rate line at 3.5 percent","Draw an inflation line for 3.5% inflation",
  "Show a line at 3.5%","Give me a 3.5% inflation marker","Put a 3.5% inflation line on the existing chart",
]) assert.deepEqual(commands.parse(phrase),{action:"referenceLine",level:3.5,target:false,label:null},phrase);

const averagePrompt="Make all series relative to";
assert.deepEqual(commands.plottedAverageSuggestions(averagePrompt).map(choice=>choice.label),[
  "their pre-pandemic average","Custom date range"
]);
assert.equal(commands.inlineSuffix(averagePrompt,commands.predictivePhrases(averagePrompt))," their pre-pandemic average");
assert.deepEqual(commands.plottedAverageSuggestions(averagePrompt+" their 2018").map(choice=>choice.label),["to"]);
assert.deepEqual(commands.plottedAverageSuggestions(averagePrompt+" their 2018 to 2020 a").map(choice=>choice.label),["average"]);
assert.deepEqual(commands.parse(averagePrompt+" their 2018 to 2020 average").period,["2018","2020"]);
assert.deepEqual(commands.parse(averagePrompt+" their January 12, 2018 to 2020-02-15 average").period,["2018-01","2020-02"]);
for (const suffix of ["for all time","all years","over all available observations","over the entire dataset",
  "for every recorded month","from the beginning","from start to finish","since records began","as far back as possible"
]) assert.equal(commands.parse("Show US GDP "+suffix)?.fullHistory,true,suffix);
assert.deepEqual(commands.parse("Show me all years"),{action:"range",years:"all"});

for (const [phrase,topic] of [
  ["which indicators track trend inflation","trend inflation"],
  ["show me the available series for expectations","expectations"],
  ["what data do we have on industrial output","industrial output"],
  ["what are the underlying measures","underlying measures"],
  ["what do households expect inflation to be","consumer inflation expectations"],
  ["what do firms expect prices to do","business inflation expectations"],
  ["how much do markets expect inflation to rise","market inflation expectations"],
  ["how high are inflation expectations","inflation expectations"],
  ["are expectations going up or down","inflation expectations"],
  ["how far above target are inflation expectations","inflation expectations"],
  ["have expectations for inflation risen","inflation expectations"],
  ["what inflation do consumers expect","consumer inflation expectations"],
  ["what price increases do households expect","consumer inflation expectations"],
  ["where do consumers see inflation going","consumer inflation expectations"],
  ["what are investors pricing in for inflation","market inflation expectations"],
  ["are businesses expecting prices to rise","business inflation expectations"],
  ["what are economists projecting for prices","professional inflation forecasts"],
  ["hows the economy doing","total activity"],
  ["hows the overall economy doing","total activity"],
  ["hows the us economy doing","total activity"],
  ["hows the u s economy doing","total activity"],
  ["what shape is the economy in","total activity"],
  ["how has the american economy held up","total activity"],
  ["how are things looking economically","total activity"],
  ["could you tell me hows the u s economy looking in the latest figures can you chart it please","total activity"],
  ["how is the job market holding up","main job market indicators"],
  ["are prices going up today","main inflation readings"],
  ["what is happening to pay these days","main wage indicators"],
  ["are people spending less right now","consumer spending components"],
  ["how is the housing market looking","housing market"],
  ["are employers laying people off lately","labor flow rates"],
  ["how do people feel about the economy","household confidence"],
  ["how is manufacturing doing now","industrial output"],
  ["whats happening with supply chains","supply conditions"]
]) assert.equal(commands.indicatorTopicKey(phrase,false),topic,phrase);
assert.equal(commands.indicatorTopicKey("how is core pce doing relative to its average",false),"how is core pce doing relative to its average");
