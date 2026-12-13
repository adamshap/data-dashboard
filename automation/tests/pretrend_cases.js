"use strict";
// Vary the command, fitting window and series independently. Keep the expected
// series and dates alongside each question, without using the parser as an oracle.
function preTrendCases() {
  const windows=[
    ["2005-2010","2005-01","2010-12"],["2012–19","2012-01","2019-12"],
    ["2015 to 2019","2015-01","2019-12"],["2010 through 2018","2010-01","2018-12"],
    ["2002 thru 2007","2002-01","2007-12"],["Q1 2012 to Q4 2019","2012-01","2019-12"],
    ["2010Q2–2016Q3","2010-04","2016-09"],["Jan 2010 - Dec 2019","2010-01","2019-12"],
    ["2005-01 to 2010-12","2005-01","2010-12"],["’12–’19","2012-01","2019-12"],
    ["2012 until 2019","2012-01","2019-12"],["2009:2015","2009-01","2015-12"]
  ];
  for (const start of [1995,2000,2005,2010,2012,2015,2016,2017]) {
    for (const end of [2007,2010,2015,2019,2021,2023]) {
      if (end<=start+1) continue;
      for (const join of ["–"," to "," through ","-"," thru "," until "])
        windows.push([start+join+end,start+"-01",end+"-12"]);
    }
  }
  const subjects=[
    ["business sector output per hour","productivity_business"],["business sector productivity","productivity_business"],
    ["OPHPBS","productivity_business"],["real output per hour of all persons in the business sector","productivity_business"],
    ["nonfarm business output per hour","productivity_nonfarm"],["output per hr","productivity_nonfarm"],
    ["manufacturing output per hour","productivity_manufacturing"],["output/hr","productivity_nonfarm"],
    ["real GDP","real_gdp"],["unemployment rate","unrate"],["CPI","cpi"],["core CPI","core_cpi"],
    ["output per hour in the business sector","productivity_business"],["buisness sector output per hour","productivity_business"],
    ["OPHNFB","productivity_nonfarm"],["OPHMFG","productivity_manufacturing"]
  ];
  const verbs=["show","plot","graph","chart","draw","add","overlay","give me","show me","fit","display","put in","include","pls add","plto","shwo","please plot","can you add","could you show me","stick in","let me see","put on","throw in","add in","plot me","superimpose","put","lay in","gimme","trace"];
  const terms=["pre trend","pretrend","pre-trend","pre trend line","pretrend line","pre-trendline","pre trnd","pre-tredn","pre tre nd","pre treand","pre trned","pretrnd","pre trent","pre tred","pre trand","pre-trend line"];
  const projections=["extend","project","extrapolate","carry","continue","roll","proejct","extend out","run","push"];
  const tails=["forward","out to today","through today","to the present","to now","through the latest data","to the end of the chart","to the latest observation","through the present","out"];
  const forms=[
    ["V the D T","T D","V T from D","V a T using D","D T","V the T for D","V a D T on this chart","V a T based on D","V T over D","V the D T for this series"],
    ["V S with a D T","V S and add the D T","V the D T for S","S + D T","V a T for S using D","V S with its T from D","S vs D T","V S alongside the D T","S, T D","V a T on S over D"],
    ["P the D trend F","P the trend from D F","P the D trend line F","P the trend for S from D F","P the D trend for S F","P the D S trend F","V S and P its D trend F","V the D trend for S and P it F","V the trend from D and P it F","S, P the D trend F"],
    ["V the M D T","V a M T over D","V S with a M D T","V a D M T for S","V the M T for S from D","V the D M T on this series","S with M T D","V S and add the M T using D","V a M trend for D and P it F","V the M D trend and P it F"],
    ["what if S kept growing at its D pace","what if the D trend continued","where would S be if the D trend continued","what if S stayed on its D trend","V S against its D trend extended","V S vs its D trend projected forward","V the D trend extrapolated to today","V the D trend carried forward","V S with the D trend extended to now","V the D trend continued through today"]
  ];
  const methods=[["linear","linear"],["log-linear","exponential"],["exponential","exponential"],["straight line","linear"],["log linear","exponential"]];
  let seed=87361;
  const pick=arr=>arr[Math.floor((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/2**32*arr.length)];
  const cases=new Map();
  for (const group of forms) for (const form of group) {
    const goal=cases.size+200;
    for (let attempt=0;cases.size<goal && attempt<5000;attempt++) {
      const [D,start,end]=pick(attempt%2 ? windows : windows.slice(0,12)),[S,id]=pick(subjects),[M,method]=pick(methods);
      if (form.includes("S") && (form.includes("M") && method==="exponential" || form.includes("kept growing")) && !id.startsWith("productivity_")) continue;
      const fields={D,S,M,V:pick(verbs),T:pick(terms),P:pick(projections),F:pick(tails)};
      const text=form.replace(/[DSMVTPF]/g,key=>fields[key]);
      cases.set(text,{text,period:[start,end],id:form.includes("S")?id:null,
        method:form.includes("M") ? method : /kept growing/.test(form) ? "exponential" : null});
    }
    if (cases.size!==goal) throw Error("Insufficient variety for "+form+" "+(goal-cases.size));
  }
  return [...cases.values()];
}
module.exports=preTrendCases;
