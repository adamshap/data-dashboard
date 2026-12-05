"use strict";
const student={
  commands:["","pls ","plz ","can u ","could u ","please "],
  questions:["","pls tell me ","plz tell me ","can u tell me ","could u tell me ","please tell me "],
  views:["show me","plot me","need chart of","show","chart","graph","get me","i want see"],
  names:["stock market","small company stocks","rent people pay","mortgage rate","inflation","core CPI",
    "new homes being built","CPI food prices","prices people pay","unemployment rate","number of people unemployed",
    "job openings","payrolls","Fed funds rate","national debt","tariff revenue","GDP","real retail sales"],
  pairs:[["stock market","small company stocks"],["mortgage rate","rent people pay"],["CPI food prices","core CPI"],
    ["Fed funds rate","mortgage rate"],["job openings","number of people unemployed"],["national debt","tariff revenue"],
    ["unemployment rate","stock market"]],
  scenarios:["covid hit","prices went up","schools reopened","job losses","houses got expensive",
    "interest rates went up","stocks fell","rent jumped","people got jobs","pandemic recovery"],
  questionsToChart:[
    ["how stock market doin","tsp_c_fund"],["stock market up or down","tsp_c_fund"],["are stocks going up","tsp_c_fund"],
    ["how much more does stuff cost","cpi"],["are prices still going up","cpi"],["is everything getting more expensive","cpi"],
    ["how many unemployed","unemploy"],["how many people are out of work","unemploy"],["what jobs lost","payems_change"],
    ["how many jobs did we add","payems_change"],["how many jobs were lost","payems_change"],
    ["what was federal funds rate","effective_fed_funds"],["wat was fed funds rate","effective_fed_funds"],
    ["how high did the Fed set rates","fed_funds_midpoint"],["what did the Fed set interest rates to","fed_funds_midpoint"],
    ["how much more does food cost","food inflation"],["are food prices going up","food inflation"],
    ["how fast is rent going up","cpi_rent"],["how much is rent rising","cpi_rent"],["are renters paying more","cpi_rent"],
    ["how many new houses are getting built","housing_starts"],["how many homes are they building","housing_starts"],
    ["what do people buy with their money","consumer purchases"],["what are families spending money on","consumer purchases"],
    ["how much did the economy grow","real_gdp"],["did the economy grow much","real_gdp"],
    ["how big is deficit","federal_deficit"],["what is national debt","federal_debt_gross"],
    ["how high are mortgage rates","mortgage_rate_30y"],["is the yield curve inverted","treasury_10y_2y"],
  ],
};
const analyst={
  commands:["Can you ","Could you please ","Would you ","I would like to ","Please ","Can you kindly "],
  questions:["Can you tell me ","Could you show me ","Would you tell me ","I would like to know ","Please tell me ","Can you kindly tell me "],
  views:["show","chart","display","get me","graph","visualize","show me","pull up"],
  names:["real retail sales","inflation adjusted household spending","overall cost of living","CPI food prices",
    "CBO potential gap","Atlanta GDP model","national debt","deficit","federal receipts","federal outlays","Fed funds rate",
    "Treasury yield curve slope","mortgage rate","stock market performance","small company stocks","unemployment rate",
    "vacancies per job seeker","payrolls","ongoing unemployment claims","private domestic final demand"],
  pairs:[["real retail sales","inflation adjusted household spending"],["mortgage rate","Fed funds rate"],
    ["federal receipts","federal outlays"],["stock market performance","small company stocks"],["payrolls","unemployment rate"],
    ["CPI food prices","overall cost of living"],["CBO potential gap","vacancies per job seeker"]],
  scenarios:["Quarterly business review","Consumer slowdown","Borrowing costs jumped","Policy change","Inventory cycle",
    "Staffing shortage","Inflation peak","Forecast window","Before rate hikes","Recovery"],
  questionsToChart:[
    ["how fast is the economy growing","real_gdp"],["what is the growth rate of the economy","real_gdp"],
    ["what do people buy with their money","consumer purchases"],["where is household spending going","consumer purchases"],
    ["how are consumers feeling","consumer mood"],["how confident are households","consumer mood"],
    ["how are businesses feeling","business mood"],["are companies optimistic about business conditions","business mood"],
    ["how much money does the federal government take in","federal_receipts"],["what are federal outlays","federal_outlays"],
    ["how big is the budget deficit","federal_deficit"],["what is the national debt","federal_debt_gross"],
    ["are corporate credit spreads widening","gz_credit_spread"],["how tight are financial conditions","nfci"],
    ["where is the fed setting rates","fed_funds_midpoint"],["what was the effective federal funds rate","effective_fed_funds"],
    ["what do markets think inflation will be","market inflation expectations"],["what are consumers expecting for inflation","household inflation expectations"],
    ["how high are mortgage rates","mortgage_rate_30y"],["is the Treasury yield curve inverted","treasury_10y_2y"],
    ["how tight is the job market","vacancy_unemployment"],["are firms struggling to find workers","labor shortages"],
    ["what is happening to worker pay","main wage indicators"],["is wage growth cooling","main wage indicators"],
    ["what does GDPNow say about growth","gdpnow_atlanta"],["where is the economy relative to CBO potential","output_gap"],
    ["how is the stock market doing","tsp_c_fund"],["how are US stocks doing","tsp_c_fund"],
  ],
};
const fedQuestions=[];
for (const subject of [
  "federal funds rate","fed funds rate","the federal funds rate","the fed funds rate","effective federal funds rate",
  "the effective fed funds rate","actual federal funds rate","the actual fed funds rate","federal fund rate",
  "feds funds rate","federal funds interest rate","fed funds interest rate","federal funds rates",
]) for (const ask of ["what was","what is","what","wat was","wut was","how high was","how low was","where was","what were"])
  fedQuestions.push([ask+" "+subject,"effective_fed_funds"]);
for (const subject of ["the Fed target rate","Fed target rate","the Fed policy rate","Fed policy rate","the Fed target interest rate",
  "the midpoint of the fed funds target range"])
  for (const ask of ["what was","what is","wat was","wut was"])
    fedQuestions.push([ask+" "+subject,"fed_funds_midpoint"]);
const fed={
  ...student,
  questionsToChart:fedQuestions,
};

module.exports={student,analyst,fed};
