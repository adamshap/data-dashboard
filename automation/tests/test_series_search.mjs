// Run directly with node automation/tests/test_series_search.mjs
import assert from "node:assert/strict";
import {lookup, everyday, subject, choiceLabels, matchingIndexes, priceChoices, release, collapseSeriesChoices, describedLevel, lookupDescription}
  from "../../assets/series-search.mjs";

import {createHash} from "node:crypto";
import {resolve as resolveProjection} from "../../assets/budget-projections.mjs";

{
  const originalFetch=globalThis.fetch;
  const share={name:"Debt held by the public",unit:"% of GDP",aliases:[],frequency:"Annual",
    basis:"Fiscal year",code:"summary_budget_debt held by the public_1",key:"0123456789abcdef",
    source:"OMB",dates:[["2025",98]]};
  const body=JSON.stringify([share]);
  const version=createHash("sha256").update(body).digest("hex").slice(0,16);
  const index={"omb-2025":{file:"share.json",version},"omb-2026":{file:"newer.json",version}};
  try {
    globalThis.fetch=async url=>{
      if (url.pathname.endsWith("/index.json")) return Response.json(index);
      assert.ok(url.pathname.endsWith("/share.json"));
      return new Response(body);
    };
    const level=await resolveProjection("OMB FY2025 debt held by the public");
    assert.equal(level.keepChart,true);
    assert.match(level.error,/OMB 2025/);
    const ratio=await resolveProjection("OMB FY2025 debt as a percentage of GDP");
    assert.deepEqual(ratio.items,[{...share,vintage:"omb-2025"}]);
  } finally {
    globalThis.fetch=originalFetch;
  }
}

{
  const originalFetch=globalThis.fetch;
  const nominal={name:"GDP, percentage change (annual rate)",unit:"Percent",aliases:["gdp_pct_change"],
    frequency:"Annual",basis:"Calendar year",code:"economic_projections_calendar_gdp_pct_change",
    key:"6b4592380518cab4",dates:[["2025",4]],source:"CBO Economic Projections"};
  const real={...nominal,name:"Real GDP, percentage change (annual rate)",aliases:["real_gdp_pct_change"],
    code:"economic_projections_calendar_real_gdp_pct_change",key:"0123456789abcdef"};
  const files={"feb.json":JSON.stringify([real,nominal]),"jun.json":JSON.stringify([real])};
  const entry=file=>({file,version:createHash("sha256").update(files[file]).digest("hex").slice(0,16)});
  const index={"cbo-2024-02":entry("feb.json"),"cbo-2024-06":entry("jun.json")};
  try {
    globalThis.fetch=async url=>url.pathname.endsWith("/index.json") ? Response.json(index) :
      new Response(files[url.pathname.split("/").pop()]);
    for (const query of ["CBO 2024-02 nominal GDP growth","CBO nominal GDP growth"])
      assert.deepEqual((await resolveProjection(query)).items,[{...nominal,vintage:"cbo-2024-02"}]);
    assert.equal((await resolveProjection("CBO 2024-06 nominal GDP growth")).keepChart,true);
    assert.deepEqual((await resolveProjection("CBO 2024-02 real GDP growth")).items,[{...real,vintage:"cbo-2024-02"}]);
  } finally {
    globalThis.fetch=originalFetch;
  }
}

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
// A literal eggs request does not need the broader milk/dairy/eggs basket.
assert.deepEqual(lookup("eggs prices",eggs),[eggs[2],eggs[1]]);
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
const equipment=choiceLabels([{name:"Agricultural equipment",id:"bea_qty_ib001103_a",code:"IB001103",aliases:["Farm machinery"]}]);
assert.deepEqual(matchingIndexes(equipment,"IB001103"),[0]);
assert.deepEqual(matchingIndexes(equipment,"bea_qty_ib001103_a"),[0]);
assert.deepEqual(matchingIndexes(equipment,"farm-machinery"),[0]);
assert.deepEqual(matchingIndexes(equipment,"IB001104"),[]);
const typed=choiceLabels([{name:"Agricultural equipment",code:"IB001103"},{name:"Mining equipment",code:"IB001104"}]);
for (const [query,expected] of [["IB00110",[0,1]],["IB001104",[1]],["IB00110",[0,1]],["agr\u00edcultural, IB00110",[0]],["mining IB001103",[]]])
  assert.deepEqual(matchingIndexes(typed,query),expected,query);
assert.deepEqual(matchingIndexes(labels,"unrelated"),[]);
{
  const cities=prefix=>choiceLabels(["Caf\u00e9 \u6771\u4eac","Caf\u00e9 \u5927\u962a"]
    .map((name,i)=>({name,code:prefix+i})));
  const first=cities("EXP");
  assert.deepEqual(matchingIndexes(first,"EXP0"),[0]);
  const second=cities("IMP");
  assert.deepEqual(second,first);
  assert.deepEqual(matchingIndexes(second,"EXP0"),[]);
  assert.deepEqual(matchingIndexes(second,"IMP1"),[1]);
  assert.deepEqual(matchingIndexes(first,"IMP1"),[]);
  assert.deepEqual(matchingIndexes(second,"cafe \u6771\u4eac"),[0]);
  assert.deepEqual(matchingIndexes(second,"\u5927\u962a"),[1]);
  assert.deepEqual(matchingIndexes(second,"\u4eac\u90fd"),[]);
}
console.log("Short series lookup, units, price baskets, archive dates and choice filters passed.");

const apparel=[
  {id:'apparel',name:'Apparel (CPI)',measure_type:'cpi_detail'},
  {id:'women_apparel',name:'Women\u2019s apparel (CPI)',measure_type:'cpi_detail'},
  {id:'apparel_services',name:'Apparel services (CPI)',measure_type:'cpi_detail'}
];
assert.deepEqual(lookup('show consumer price index Apparel',apparel),[apparel[0]]);
const contributionScopes=[
  {id:'core',name:'Core services ex. housing contribution to Core PCE'},
  {id:'services',name:'Core services ex. housing contribution to PCE services'}
];
assert.deepEqual(lookup('Core services ex housing effect on Core personal consumption expenditures',contributionScopes),[contributionScopes[0]]);
assert.deepEqual(lookup('Core services ex housing effect on personal consumption expenditures services',contributionScopes),[contributionScopes[1]]);
const copies=[
  {id:'goods',name:'Goods',family:'PCE',code:'DGDSRG',source:'BEA'},
  {id:'detail',name:'Goods prices (PCE)',detail_kind:'price',frequency:'Monthly',code:'DGDSRG',source:'BEA \u00b7 Detailed PCE'}
];
assert.deepEqual(lookup('DGDSRG',copies),[copies[0]]);
assert.deepEqual(collapseSeriesChoices(copies,'PCE goods price index'),[copies[1]]);
const sameNames=[
  {id:'exports',name:'Agricultural equipment quantity index annual',quantity_index:true,code:'EXP',frequency:'Annual',source:'BEA'},
  {id:'imports',name:'Agricultural equipment quantity index annual',quantity_index:true,code:'IMP',frequency:'Annual',source:'BEA'}
];
assert.deepEqual(lookup('agricultural equipment quantity index annual',sameNames),sameNames);
const quantityFrequencies=['Annual','Quarterly','Monthly'].map(frequency=>({id:frequency,name:'Consumption quantity index '+frequency,quantity_index:true,code:'PCEQTY',frequency,source:'BEA'}));
assert.deepEqual(lookup('PCEQTY',quantityFrequencies),[quantityFrequencies[2]]);
assert.deepEqual(lookup('consumption qty',quantityFrequencies),quantityFrequencies);
assert.deepEqual(lookup('consumption qty quarterly',quantityFrequencies),[quantityFrequencies[1]]);
assert.deepEqual(lookup('annual Consumption quantity index',quantityFrequencies),[quantityFrequencies[0]]);
const jolts=[{id:'jtsjol',name:'Job Openings: Total Nonfarm',unit:'thousands'},{id:'jtsjor',name:'Job Openings: Total Nonfarm',unit:'percent'}];
assert.deepEqual(collapseSeriesChoices(jolts,'Job Openings: Total Nonfarm'),[jolts[0]]);
assert.deepEqual(collapseSeriesChoices(jolts,'job openings rate'),[jolts[1]]);
const plainDescriptions=[
  ["jtsjol","how many positions are waiting to be filled"],
  ["jtsjor","share of jobs waiting to be filled"],
  ["civpart","what proportion of adults are working or looking for work"],
  ["emratio","what percentage of adults are currently working"],
  ["nominal_gdp","the value of everything produced at current prices"],
  ["real_gdp","national output measured in constant prices"],
  ["nominal_retail","sales rung up at retail stores in current dollars"],
  ["real_retail","sales rung up at retail stores after inflation"],
  ["real_private_final","spending by businesses and households only in constant prices"],
  ["wgt_data_overall_job_switcher","pay gains for workers switching employers"],
  ["wgt_data_overall_job_stayer","earnings for workers who did not change jobs"],
  ["consumer_expectations","what Michigan households think the economy will do"],
  ["consumer_sentiment","how optimistic households feel about the economy"],
  ["treasury_2y","what lending to the US government for two years earns"],
  ["treasury_10y","borrowing rate for a ten year US government loan"],
  ["treasury_real_10y","ten year treasury interest rate adjusted for inflation"],
  ["commodity_brent","price per barrel of North Sea crude oil"],
  ["commodity_wti","the US oil benchmark"],
  ["commodity_natural_gas","US benchmark for natural gas"]
];
const described=[...new Set(plainDescriptions.map(([id])=>id))].map(id=>({id,name:id}));
for (const [id,request] of plainDescriptions) {
  assert.deepEqual(lookup(request,described)?.map(item=>item.id),[id],request);
}
assert.equal(describedLevel("national output measured in constant prices","real_gdp"),true);
assert.equal(describedLevel("groundbreakings for new homes","housing_starts"),true);
assert.equal(describedLevel("sales rung up at retail stores after inflation","real_retail"),false);
const nearby=[
  ["ccsa","how many people keep collecting unemployment benefits"],
  ["icsa","workers newly applying for jobless benefits"],
  ["uemp27ov","workers unemployed for six months or more"],
  ["cpi_detail_sa0","index level of the entire CPI basket"],
  ["core","household consumption prices excluding energy and food"],
  ["real_exports","total exports measured in constant prices"],
  ["real_imports","imports after removing inflation"],
  ["treasury_debt_total_marketable_public","marketable treasury debt held outside government accounts"],
  ["treasury_real_10y","after inflation rate on a ten year federal bond"]
];
const nearbyRows=[...nearby.map(([id])=>({id,name:id})),{id:"median_cpi",name:"Median CPI"},{id:"median_pce",name:"Median PCE"}];
for (const [expected,request] of nearby) {
  assert.deepEqual(lookupDescription(request,nearbyRows)?.map(item=>item.id),[expected],request);
}
assert.deepEqual(lookupDescription("Cleveland Fed gauge of the middle observation",nearbyRows).map(item=>item.id),["median_cpi","median_pce"]);
assert.equal(lookupDescription("imports against exports after inflation",nearbyRows),undefined);
assert.equal(lookupDescription("show imports after inflation since 2019",nearbyRows),undefined);
for (const request of [
  "unfilled roles per unemployed worker","people looking for work in the manufacturing sector",
  "US crude production","two year corporate borrowing rates","mortgage rates over the last two years",
  "two year treasury lending rate adjusted for inflation",
  "GDP in constant prices over time since 2019","how does the economy make you feel about sports"
]) assert.equal(lookup(request,described),undefined,request);
const wageAverages=[{id:'wgt_3',name:'Wage Growth Tracker: Female',horizon:'3-month moving average'},{id:'wgt_12',name:'Wage Growth Tracker: Female (12-month moving average)',horizon:'12-month moving average'}];
assert.deepEqual(collapseSeriesChoices(wageAverages,'wage growth tracker Female'),[wageAverages[0]]);
assert.deepEqual(collapseSeriesChoices(wageAverages,'female wage growth 12-month moving average'),[wageAverages[1]]);
assert.deepEqual(collapseSeriesChoices(wageAverages,'female 12-month wage growth'),[wageAverages[0]]);
