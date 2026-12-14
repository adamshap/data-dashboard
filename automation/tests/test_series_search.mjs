// Run directly with node automation/tests/test_series_search.mjs
import assert from "node:assert/strict";
import {lookup, everyday, subject, choiceLabels, matchingIndexes, priceChoices, release}
  from "../../assets/series-search.mjs";

const rows=[
  {id:"unemploy",name:"Unemployment Level"},
  {id:"unrate",name:"Unemployment Rate"},
  {id:"jtsjol",name:"Job Openings: Total Nonfarm"},
  {id:"jtsjor",name:"Job Openings: Total Nonfarm",unit:"Percent"},
  {id:"men",name:"Unemployment rate · Men age 35"},
  {id:"women",name:"Unemployment rate · Women age 35"},
  {id:"retired",name:"Unemployment rate · Women age 35",unavailable:true},
  {id:"a",name:"Depreciation of Private Equipment · Food · BEA quantity index",frequency:"Annual",quantity_index:true},
  {id:"b",name:"Depreciation of Private Equipment · Food · BEA quantity index",frequency:"Quarterly",quantity_index:true},
  {id:"cpi_detail_saf11",name:"Food at home (CPI)",dashboardOrigin:"CPI Detail"},
  {id:"pce_detail_price_73",name:"Food and beverages purchased for off-premises consumption prices (PCE)",dashboardOrigin:"PCE Detail"}
];
const ids=q=>lookup(q,rows)?.map(row=>row.id).sort();
assert.deepEqual(ids("how many people are unemployed?"),["unemploy"]);
assert.deepEqual(ids("share out of work"),["unrate"]);
assert.deepEqual(ids("how many unfilled positions?"),["jtsjol"]);
assert.deepEqual(ids("please show jobless women 35"),["women"]);
assert.deepEqual(ids("35 male unemploymnet"),["men"]);
assert.equal(ids("35 male unemployment 42"),undefined);
assert.deepEqual(ids("food equipment depreciation qty"),["a","b"]);
assert.deepEqual(ids("yearly depreciation food equipment"),["a"]);
assert.deepEqual(ids("depreciation gear qtrly"),["b"]);
assert.equal(ids("annual unknownsubject equipment"),undefined);
assert.equal(ids("compare unemployment vs job openings"),undefined);
assert.equal(ids("plot unemployment since 2020"),undefined);
assert.equal(ids("add a moving average"),undefined);
for(const frame of ["please can you show the %s data points please", "could you plot %s values",
  "give me a chart of %s", "what is happening with %s", "show us %s historical series"])
  assert.deepEqual(ids(frame.replace("%s","unemployment rate")),["unrate"]);
const alternativeNames=[
  {id:"loan",name:"Commercial and industrial loans",code:"BUSLOANS",aliases:["C&I bank lending","business bank loans"]},
  {id:"rate",name:"Other lending rate",aliases:["business bank loans"]}
];
assert.deepEqual(lookup("please show C&I bank lending values",alternativeNames),[alternativeNames[0]]);
assert.deepEqual(lookup("show BUSLOANS",alternativeNames),[alternativeNames[0]]);
assert.deepEqual(lookup("show data points for Commercial and industrial loans",alternativeNames),[alternativeNames[0]]);
assert.deepEqual(lookup("business bank loans",alternativeNames),alternativeNames);
assert.deepEqual(lookup("C&I loans",alternativeNames),[alternativeNames[0]]);
const shorthandNames=[
  {id:"mortgage",name:"30-Year Fixed Rate Mortgage Average in the United States"},
  {id:"notes",name:"Treasury Floating Rate Notes held by the public"},
  {id:"nominal",name:"Nominal Personal Consumption Expenditures: Goods"},
  {id:"indeed",name:"Indeed Wage Tracker: Community & Social Service (monthly)"}
];
for(const query of ['show 30-year fixed rate mortgage average in the US','show 30-year fixed rate mortgage average in the U.S.'])
  assert.deepEqual(lookup(query,shorthandNames),[shorthandNames[0]]);
assert.deepEqual(lookup('plot UST FRNs held by public',shorthandNames),[shorthandNames[1]]);
const noteAlias=[{id:'notes',name:'Floating Rate Notes',aliases:['Treasury FRNs']}];
assert.deepEqual(lookup('UST FRNs',noteAlias),noteAlias);
const travel=[{id:'travel',name:'U.S. travel outside the United States prices (PCE)',dashboardOrigin:'PCE Detail'}];
assert.deepEqual(lookup('show U.S. travel outside the United States inflation',travel),travel);
assert.deepEqual(lookup('show us U.S. travel outside the United States inflation',travel),travel);
assert.deepEqual(lookup('show personal consumption expenditures goods in current dollars',shorthandNames),[shorthandNames[2]]);
assert.deepEqual(lookup('Indeed posted wage growth Community and Social Service monthly',shorthandNames),[shorthandNames[3]]);
assert.deepEqual(lookup('please could you please display Treasury floating rate notes held by the public please thanks',shorthandNames),[shorthandNames[1]]);
const cpiNames=[
  {id:"breadth",name:"CPI category share: ≥3%"},
  {id:"food_energy",name:"Food & energy contribution to Headline CPI"}
];
assert.deepEqual(lookup("consumer price index category share at least 3 percent",cpiNames),[cpiNames[0]]);
assert.deepEqual(lookup("food and energy effect on headline consumer price index",cpiNames),[cpiNames[1]]);
assert.equal(everyday(subject("could you show hourly wages after inflation?")),"real_ces0500000003");
assert.equal(everyday(subject("how many got laid off")),"jtsldl");
assert.equal(everyday(subject("how many got hired")),"jtshil");
for(const query of ["price of groceries","what groceries cost","supermarket prices"])
  assert.deepEqual(priceChoices(query,rows).map(item=>item.id),["cpi_detail_saf11","pce_detail_price_73"]);
assert.equal(priceChoices("groceries CPI",rows),undefined);
assert.equal(priceChoices("groceries PCE",rows),undefined);
assert.equal(priceChoices("plot grocery prices vs milk",rows),undefined);
assert.equal(release("mortality age 78 CBO Jan 2025"),"cbo-2025-01");
assert.equal(release("OMB FY2024 outlays"),"omb-2024");
assert.equal(release("CBO 2025-04 real GDP"),"cbo-2025-04");
assert.equal(everyday(subject("nonfarm jobs total")),"payems");
assert.equal(everyday(subject("monthly jobs added")),"payems_change");
assert.equal(everyday(subject("pce stripping out food and energy")),"core");
assert.equal(everyday(subject("fed preferred inflation gauge")),"headline");
const wages=[
  {id:"industry",name:"Average hourly earnings, manufacturing"},
  {id:"ces0500000003",name:"Average hourly earnings, total private"}
];
assert.deepEqual(lookup("average hourly pay",wages),[wages[1],wages[0]]);
assert.deepEqual(lookup("average hourly pay manufacturing",wages),[wages[0]]);
const expectations=[
  {id:"near",name:"SPF · CPI, 1-year ahead",family:"Expectations"},
  {id:"long",name:"SPF · CPI, 10-year average",family:"Expectations"}
];
assert.deepEqual(lookup("SPF 1 year ahead CPI inflation",expectations),[expectations[0]]);
assert.deepEqual(lookup("CPI prices SPF 10 year average",expectations),[expectations[1]]);
const eggs=[
  {id:"pce_detail_price_85",name:"Milk, dairy products, and eggs prices (PCE)",dashboardOrigin:"PCE Detail"},
  {id:"pce_detail_price_88",name:"Eggs prices (PCE)",dashboardOrigin:"PCE Detail"},
  {id:"cpi_detail_sefh",name:"Eggs (CPI)",dashboardOrigin:"CPI Detail"}
];
for(const query of ["egg prices at the store","how much are eggs","cost of eggs"])
  assert.deepEqual(lookup(query,eggs).slice(0,2),[eggs[2],eggs[1]]);
assert.deepEqual(lookup("eggs CPI",eggs),[eggs[2]]);
assert.deepEqual(lookup("eggs prices",eggs),[eggs[2],eggs[1],eggs[0]]);
const archive=[
  {name:"Mortality rates · age 78, sex female"},
  {name:"Mortality rates · age 87, sex female"},
  {name:"Mortality rates · age 78, sex male"}
];
assert.deepEqual(lookup("mortality women 78 CBO Jan 2025",archive,"cbo-2025-01"),[archive[0]]);
assert.equal(lookup("mortality women 78 CBO Jan 2025",archive,"cbo-2024-01"),undefined);
assert.deepEqual(lookup("mortality 78 CBO Jan 2025",archive,"cbo-2025-01"),[archive[0],archive[2]]);
const labels=choiceLabels([{name:"Private investment",code:"AAA"},{name:"Private investment",code:"BBB"}]);
assert.notEqual(labels[0],labels[1]);
assert.deepEqual(matchingIndexes(labels,"investment bbb"),[1]);
assert.deepEqual(matchingIndexes(labels,""),[0,1]);
assert.deepEqual(matchingIndexes(labels,"unrelated"),[]);
console.log("Short series lookup, units, price baskets, archive dates and choice filters passed.");
