"use strict";

// Profiles use descriptions and source clues a reader might know without the official label.
const profiles={
  "labor-phd":{
    commands:["Could you ","Would you ","Could you please ","Please ","Would you kindly ","Kindly "],
    questions:["Could you tell me ","Would you show me ","Could you please tell me ","Please tell me ","Would you kindly tell me ","Kindly tell me "],
    views:["plot","chart","display","track","graph","visualize","show","pull up"],
    names:["Atlanta pay switchers","Atlanta pay stayers","BLS private sector wage cost index","weather controlled job growth",
      "BLS hiring rate","JOLTS quit share","JOLTS layoff share","vacancies per job seeker","DOL new jobless claims","DOL ongoing claims",
      "prime age employed share","prime age working or looking","jobless to employed","employed to jobless","long term unemployment share",
      "employment","unemployment rate","hourly earnings"],
    pairs:[["Atlanta pay switchers","Atlanta pay stayers"],["BLS hiring rate","JOLTS quit share"],
      ["DOL new jobless claims","DOL ongoing claims"],["prime age employed share","prime age working or looking"],
      ["jobless to employed","employed to jobless"],["employment","weather controlled job growth"]],
    questionsToChart:[
      ["how tight is the job market","vacancy_unemployment"],["are there more vacancies than unemployed workers","vacancy_unemployment"],
      ["how many jobs added after weather adjustment","sf_fed_weather_payrolls"],["which payrolls are weather adjusted","sf_fed_weather_payrolls"],
      ["what are the Atlanta Fed numbers for people changing jobs","wgt_data_overall_job_switcher"],["how fast is pay growing for workers switching jobs","wgt_data_overall_job_switcher"],
      ["what are the Atlanta Fed numbers for people keeping their jobs","wgt_data_overall_job_stayer"],["how fast is pay rising for workers staying in their jobs","wgt_data_overall_job_stayer"],
      ["how many people are filing for unemployment for the first time","icsa"],["are first time jobless claims rising","icsa"],
      ["how many people are still collecting unemployment benefits","ccsa"],["are continuing claims falling","ccsa"],
      ["what share of prime age adults are employed","lns12300060"],["what share of prime age workers are working or looking for work","lns11300060"],
      ["how common is long term unemployment","longterm_share"],["what share of unemployed workers have been out of work for 27 weeks or more","longterm_share"],
      ["are firms struggling to find workers","labor shortages"],["are employers having trouble hiring","labor shortages"],
      ["how are workers moving between employment and unemployment","labor flows"],["how do people move between labor market states","labor flows"],
      ["how much are wages rising","main wage indicators"],["what is happening to worker pay","main wage indicators"],
    ],
    scenarios:["Labor demand cooled","Payroll benchmark","Reopening hiring","Participation recovery","Factory layoffs",
      "Pandemic displacement","Tight labor market","Post recession hiring","Claim surge","Quit wave"],
  },
  "monetary-policy":{
    commands:["Please ","Can you ","Can you please ","Please can you ","Will you ","Can you kindly "],
    questions:["Please tell me ","Can you tell me ","Can you please tell me ","Please can you tell me ","Will you tell me ","Can you kindly tell me "],
    views:["show me","plot for me","graph for me","let me see","i want to see","i'd like to see","bring up","show"],
    names:["NY Fed core inflation trend","Dallas trimmed PCE prices","Cleveland middle CPI reading","sticky prices Atlanta Fed",
      "Atlanta Fed fast moving prices","core services prices outside housing","CBO potential gap","Atlanta GDP model",
      "NY Fed supply bottleneck measure","Michigan households inflation next year","NY Fed households expected inflation next year",
      "Atlanta Fed business cost expectations","private domestic final demand","effective federal funds rate","Chicago Fed credit conditions",
      "5-year breakeven","Headline PCE","Core PCE"],
    pairs:[["NY Fed core inflation trend","Dallas trimmed PCE prices"],["sticky prices Atlanta Fed","Atlanta Fed fast moving prices"],
      ["Michigan households inflation next year","NY Fed households expected inflation next year"],["CBO potential gap","Chicago Fed credit conditions"],
      ["Core PCE","core services prices outside housing"],["effective federal funds rate","5-year breakeven"]],
    questionsToChart:[
      ["what does New York Fed say about the underlying trend","mct"],["how high is the NY Fed trend inflation estimate","mct"],
      ["how high is inflation after trimming the biggest price moves","trimmed"],["what does the Dallas Fed say about underlying inflation","trimmed"],
      ["what price change is in the middle of the CPI basket","median_cpi"],["what is the Cleveland Fed middle CPI reading","median_cpi"],
      ["which inflation series tracks slow moving prices","sticky_cpi"],["what does the Atlanta Fed say about slow changing prices","sticky_cpi"],
      ["what is inflation in services excluding housing and energy","pce_nonhousing_services"],["how fast are core services prices rising outside housing","pce_nonhousing_services"],
      ["what do markets think inflation will be","market inflation expectations"],["what are consumers expecting for inflation","household inflation expectations"],
      ["what inflation do Michigan households expect next year","exp_mich_1"],["what do Michigan consumers expect for inflation over the next year","exp_mich_1"],
      ["what do NY Fed consumers expect for inflation over the next year","exp_ny_1"],["what inflation do New York Fed households expect next year","exp_ny_1"],
      ["where is the economy relative to CBO potential","output_gap"],["how far is output from CBO potential","output_gap"],
      ["what is the Atlanta Fed tracking for GDP","gdpnow_atlanta"],["what does GDPNow say about growth","gdpnow_atlanta"],
      ["how much are supply chains still strained","gscpi"],["what does the New York Fed say about global supply chain pressures","gscpi"],
      ["what is the chance of PCE inflation topping 2.5 percent","stl_price_pressures"],["how likely is inflation to exceed 2.5 percent","stl_price_pressures"],
    ],
    scenarios:["First hike","Policy pause","Rate cuts","Supply shock","Reopening","Inflation surge",
      "Disinflation","Bank stress","Balance sheet runoff","Pre pandemic benchmark"],
  },
  "informal-business":{
    commands:["","pls ","plz ","can u ","please ","could u "],
    questions:["","pls tell me ","plz tell me ","can u tell me ","please tell me ","could u tell me "],
    views:["show","plot","chart","get me","pull up","plot me","i want see","need chart of"],
    names:["inflation","core","trimmed mean","unemployment","employment","hiring rate","vacancies","quit rate",
      "layoff rate","households spending real","personal saving rate","housing starts","mortgage rate","fed funds",
      "CBO potential gap","deficit","national debt","tariff revenue"],
    pairs:[["core","trimmed mean"],["inflation","unemployment"],["hiring rate","quit rate"],["employment","layoff rate"],
      ["housing starts","mortgage rate"],["deficit","tariff revenue"],["fed funds","mortgage rate"]],
    questionsToChart:[
      ["hows hiring rate","jtshir"],["hiring share of jobs","jtshir"],["people quitting rate","jtsqur"],["whats share of workers quitting","jtsqur"],
      ["gdp growth how much","real_gdp"],["economy growth what rate","real_gdp"],["saving out of income how much","personal_saving_rate"],["savings share of after tax income","personal_saving_rate"],
      ["cbo how far economy from potential","output_gap"],
      ["layoff rate whats","jtsldr"],["jolts layoffs as share of jobs","jtsldr"],["jobs per unemployed person","vacancy_unemployment"],["vacancies per job seeker","vacancy_unemployment"],
      ["is yield curve inverted","treasury_10y_2y"],["how high are mortgage rates","mortgage_rate_30y"],
      ["how big is deficit","federal_deficit"],["what is national debt","federal_debt_gross"],
      ["are firms struggling to hire","labor shortages"],["is wage growth cooling","main wage indicators"],
      ["what are consumers expecting for inflation","household inflation expectations"],
      ["new filings for unemployment insurance","icsa"],["ongoing unemployment insurance claims","ccsa"],
    ],
    scenarios:["rates up","bad jobs report","good jobs report","demand soft","shipping problems","covid",
      "housing slowdown","reopening","tariffs","inflation peak"],
  }
};

Object.assign(profiles,{
  "market-analyst":{
    ...profiles["monetary-policy"],
    names:["Brent crude oil","WTI crude oil","Henry Hub natural gas","Gold","Copper","Arabica coffee","Corn (maize)",
      "Soybeans","nominal broad U.S. dollar index","U.S. dollars per euro","Japanese yen per U.S. dollar",
      "2-year Treasury yield","10-year Treasury yield","10-year real Treasury yield","SOFR","Excess bond premium","Fed balance sheet","bank reserves"],
    pairs:[["Brent crude oil","WTI crude oil"],["Gold","10-year real Treasury yield"],["Copper","nominal broad U.S. dollar index"],
      ["SOFR","Effective federal funds rate"],["Fed balance sheet","bank reserves"],["10-year Treasury yield","2-year Treasury yield"]],
    questionsToChart:[["how strong is the dollar","dtwexbgs"],["is the dollar weakening","dtwexbgs"],
      ["how high are oil prices","commodity_wti"],["what was the price of crude oil","commodity_wti"],
      ["what is the price of gold","commodity_gold"],["is gold rising","commodity_gold"],
      ["what is the Fed balance sheet","walcl"],["are reserve balances falling","wresbal"],
      ["is the yield curve inverted","treasury_10y_2y"],["are credit spreads widening","gz_credit_spread"]],
    scenarios:["Commodity rally","Oil selloff","Tighter funding","Inverted curve","Spread widening","Flight to safety",
      "Dollar strength","Bank stress","Supply disruption","Fed runoff"],
  },
  "fed-briefing":{
    ...profiles["labor-phd"],
    names:["Headline PCE","Core PCE","CPI","Median CPI","Real GDP","Real consumer spending","Industrial production",
      "Private domestic final demand","Unemployment rate","job openings rate","Labor force participation rate",
      "employment","Effective federal funds rate","Fed policy rate","bank reserves","Fed balance sheet","Federal deficit","2-year Treasury yield"],
    pairs:[["Real GDP","Industrial production"],["Core PCE","Median CPI"],["Headline PCE","Fed policy rate"],
      ["Unemployment rate","job openings rate"],["Effective federal funds rate","Core PCE"],["Fed balance sheet","bank reserves"]],
    questionsToChart:[["how high is the fed funds rate","effective_fed_funds"],["what rate is the fed targeting","fed_funds_midpoint"],
      ["how fast is the economy growing","real_gdp"],["is inflation cooling","headline"],
      ["what is the unemployment rate","unrate"],["are there more vacancies than unemployed workers","vacancy_unemployment"],
      ["has the fed been shrinking its balance sheet","walcl"],["are bank reserve balances declining","wresbal"],
      ["how tight are financial conditions","nfci"],["how big is the deficit","federal_deficit"]],
    scenarios:["First rate hike","Policy hold","First rate cut","Supply shock","Hiring slowdown","Disinflation",
      "Bank stress","Balance sheet runoff","Expansion","Labor recovery"],
  },
});

function professionalInitial(voice,fixture) {
  const names=[],pairs=[],questions=[],styles=[],mixed=[],relative=[],averages=[],sources=[];
  for (const [text,id] of voice.questionsToChart) {
    const series=/^[a-z0-9_]+$/.test(id) ? "["+id+"]" : id;
    questions.push(fixture(text,{action:"catalogQuestion",series},"question"));
    // The question itself also serves as a terse topic after a conversational lead.
    if (/^(?:what|which|how|are|is)\b/i.test(text))
      sources.push(fixture("whether "+text,{action:"catalogQuestion",series},"question"));
  }
  for (const series of voice.names) {
    for (const verb of voice.views) {
      names.push(fixture(verb+" "+series,{action:["range","catalogQuestion"],series},"suffix","replace",[series]));
      for (const [label,type] of [["lines","line"],["bars","bar"]])
        styles.push(fixture(verb+" "+series+" as "+label,{action:"style",series,type},"suffix","replace",[series]));
    }
    for (const link of ["relative to","minus","less"]) for (const value of ["average","avg","mean"])
      relative.push(fixture("show "+series+" "+link+" its {start} to {end} "+value,
        {action:"overlay",kind:"relative",series},"inline","transform",[series]));
    for (const verb of ["show","plot","draw","add"])
      averages.push(fixture(verb+" the historical average of "+series+" between {start} and {end}",
        {action:"historicalAverage",series},"inline",verb==="add" ? "add" : "replace",[series]));
  }
  for (const [series,other] of voice.pairs) for (const verb of voice.views)
    for (const tag of ["against","alongside","versus","with"]) {
      pairs.push(fixture(verb+" "+series+" "+tag+" "+other,{action:"compare",series,other},"suffix","replace",[series,other]));
      mixed.push(fixture(verb+" "+series+" as bars "+tag+" "+other+" as lines",
        {action:"compare",series,other,types:["bar","line"]},"suffix","replace",[series,other]));
    }
  return {names,pairs,questions,sources,styles,mixed,relative,averages};
}

function professionalFollowup(voice,fixture,base) {
  const {additions,axis,format,range,shading,analyses,relationships,cleanup}=base;
  for (const word of ["put","move","shift","set","place","send"]) for (const side of ["left","right"])
    for (const separator of ["on","to","onto"])
      axis.push(fixture(word+" "+separator+" "+side+" axis",{action:"axis",series:"it",axis:side},"suffix","edit"));
  for (const [subject,index] of [["first",0],["second line",1],["third series",2],["last",3]])
    for (const side of ["left","right"]) for (const verb of ["put","move","place","shift","send"])
      axis.push({...fixture(verb+" "+subject+" on "+side+" axis",{action:"axis",series:subject,axis:side},"suffix","edit"),position:index});
  for (const [subject,index] of [["first",0],["second",1],["third",2],["last",3]])
    for (const verb of ["remove","hide","drop","delete"])
      cleanup.push({...fixture(verb+" "+subject,{action:"deselect",series:subject},"chained"),position:index});
  for (const color of ["blue","green","red","purple","orange","brown","gray","pink","navy","teal"])
    for (const lead of ["make it","change to","use","line"])
      format.push(fixture(lead+" "+color,{action:"color",series:"it",colorName:color},"suffix"));
  for (const verb of ["set","adjust","change","reset","switch"])
    for (const kind of ["dates","date range","time range","date window"])
      range.push(fixture(verb+" "+kind+" {start} to {end}",{action:"range"},"inline","edit"));
  for (const kind of ["correlation","covariance"])
    for (const lead of ["","show ","calculate ","find "])
      for (const subject of ["both","these two","those two","two lines"])
        relationships.push(fixture(lead+kind+" "+subject,{action:"plottedStatistic",kind},"suffix","edit"));
  return {additions,axis,format,range,shading,analyses,relationships,cleanup};
}

module.exports={profiles,professionalInitial,professionalFollowup};
