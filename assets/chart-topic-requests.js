"use strict";

const ChartTopicRequests=(()=>{
  // Whole subjects only. A chart edit or comparison must keep its own grammar.
  const rules=[
    ["cost of living | prices people pay | overall inflation | what things cost | consumer prices | headline consumer inflation | consumer price inflation | what everyday goods cost", "cpi"],
    ["gas at the pump | gasoline prices | pump prices | what drivers pay for gas | cost of filling a tank | price at the pump | gas prices at the pump | motor gasoline prices | pump gas prices | what motorists pay for gas", "cpi_detail_setb01", "level"],
    ["mortgage rates | home loan rates | borrowing to buy a house | rates for homebuyers | home loan interest rates | house borrowing rates", "Which mortgage rate?", ["mortgage_rate_30y", "mortgage_rate_15y"]],
    ["cost of a fixed mortgage", "mortgage_rate_30y"],
    ["sales of existing homes | used house sales | resale housing sales | how many older homes sold | existing houses changing hands | how many existing homes sold | existing housing sales | secondhand home sales | home resales", "redfin_existing_home_sales"],
    ["consumer mood | how shoppers feel | michigan sentiment | consumer confidence | what households think of the economy", "consumer_sentiment"],
    ["where consumers think prices are headed | expected price growth | household inflation expectations | what shoppers think inflation will be | how much people expect prices to rise", "Which household inflation expectation?", ["exp_ny_1", "exp_mich_1", "exp_mich_5_10", "exp_ny_3", "exp_ny_5"]],
    ["trade deficit | the us trade gap | our import-export gap | how out of balance trade is | exports minus imports", "bopgstb"],
    ["imports for ai buildouts | imports exposed to data centers | ai-sensitive imports | foreign gear for server farms | imports tied to ai infrastructure", "ai_sensitive_imports"],
    ["spending tied to data centers | data center construction spending | investment in data centers", "real_data_centers"],
    ["the artificial intelligence buildout | the ai investment boom | equipment for server farms | ai infrastructure investment", "Which available measure of the AI buildout?", ["real_data_centers", "ai_sensitive_imports"]],
    ["retail sales | store sales | how much people spend in stores | sales at stores and restaurants | retail turnover", "nominal_retail"],
    ["consumer spending | household spending | how much families are spending | spending by shoppers | personal spending", "real_pce"],
    ["how fast the economy grows | growth in the economy | the economy's growth rate | overall economic growth | how fast the us economy is growing", "real_gdp"],
    ["total economic output | size of the us economy | the economy's output | the country's total output", "real_gdp", "level"],
    ["business investment | business capital spending", "real_business"],
    ["private investment", "Which type of private investment?", ["real_business", "real_residential"]],
    ["companies' spending on equipment | firms putting money into equipment", "real_equipment"],
    ["crude prices | oil prices | how much crude costs | the price of a barrel | us crude", "commodity_wti"],
    ["the budget shortfall | how far federal spending exceeds revenue | federal deficit | the government's red ink | washington's budget gap | monthly federal budget deficit | monthly budget deficit | federal budget deficit | us budget shortfall", "federal_deficit"],
    ["interest on federal debt | what the government pays on its borrowing | the federal interest bill | washington's debt service costs | cost of servicing national debt", "federal_net_interest"],
    ["federal revenue | what washington takes in | government receipts | tax money coming in | us tax collections", "federal_receipts"],
    ["what rate the fed sets | the fed's rate | central bank borrowing rate | fed policy rates | the rate banks lend at overnight | the federal reserve's rate | the fed interest rate | the federal reserve interest rate | where the fed has set rates | the fed's policy rate", "effective_fed_funds"],
    ["treasury yields | what government bonds pay | us government bond rates | interest on treasury securities | rates on government bonds", "Which Treasury maturity?", ["treasury_3m", "treasury_2y", "treasury_10y", "treasury_30y"]],
    ["prices without food and fuel | inflation without groceries and energy | underlying cpi | consumer inflation excluding food and gas | core consumer prices", "core_cpi"],
    ["financial conditions | how tight money is in markets | market stress | how hard it is to borrow | pressure in financial markets", "Which financial conditions measure?", ["nfci", "excess_bond_premium", "ofr_financial_stress"]],
    ["the stock market | how stocks are doing | the big stock indexes | us share prices | the market for stocks", "@market"],
    ["jobless claims | claims for unemployment checks", "Which type of unemployment claim?", ["icsa", "ccsa"]],
    ["people filing for benefits | new unemployment filings | workers applying for benefits", "icsa"],
    ["payrolls | jobs being added | job gains and losses | how many jobs employers added | us employee payrolls", "payems_change"],
    ["grocery prices | how expensive groceries are | what people pay for groceries", "cpi_detail_saf11"],
    ["the cost of food | food inflation", "cpi_food"],
    ["joblessness", "Unemployment rate or number of unemployed people?", ["unrate", "unemploy"]],
    ["workers out of a job | the number of people out of work", "unemploy"],
    ["the jobless rate | unemployment", "unrate"],
    ["how long people stay unemployed | time out of a job | length of unemployment | typical unemployment spell", "Average or median unemployment duration?", ["uempmean", "uempmed"]],
    ["the average workweek | hours people work per week | weekly hours on the job | whether people are working shorter weeks | hours workers put in", "awhaetp"],
    ["pay after inflation | what wages buy | inflation-adjusted pay | whether earnings keep up with prices", "Which inflation-adjusted earnings measure?", ["real_ces0500000003", "real_ces0500000011", "real_ahetpi"]],
    ["real hourly earnings", "Which inflation-adjusted hourly earnings measure?", ["real_ces0500000003", "real_ahetpi"]],
    ["shiller valuation | stock prices versus long-run earnings | how expensive stocks are compared with earnings | cyclically adjusted stock valuations | stock market valuation over the cycle", "shiller_cape"],
    ["inflation priced into bonds | where bond traders see inflation | market inflation expectations | what markets expect prices to do | inflation investors expect", "Which horizon for market inflation expectations?", ["exp_market_1", "exp_market_5", "exp_market_10", "exp_market_5_5"]],
    ["how much banks are lending | loans from commercial banks | bank lending | bank credit to customers | credit on bank balance sheets", "loans"],
    ["open jobs | unfilled jobs | how many vacancies | how many openings employers have | jobs waiting to be filled | number of job vacancies | vacant positions | number of unfilled positions", "jtsjol"],
    ["treasury bills | short-term federal borrowing | short-dated government debt", "Treasury bill yields or amount outstanding?", ["treasury_3m", "treasury_debt_bills_total"]],
    ["outstanding t bills", "treasury_debt_bills_total"],
    ["what short government paper pays", "treasury_3m"],
    ["the underlying jobless rate | unemployment in normal times | long-run unemployment | unemployment excluding the cycle | the sustainable unemployment rate", "nrou"],
    ["how fast job seekers find work | the job finding rate | unemployed people finding jobs | getting a job after unemployment | share of the jobless who find work | shares of the jobless who find work", "lns17100000_rate"],
    ["weeks it takes to find work", "Chart a related measure of unemployment duration or job finding?", ["uempmean", "uempmed", "lns17100000_rate"]],
    ["job market tightness | how tight hiring is", "Which measure of labor market tightness?", ["vacancy_unemployment", "unrate", "jtsqur"]],
    ["jobs per unemployed worker | vacancies versus job seekers | job openings per person out of work", "vacancy_unemployment"],
    ["inflation businesses expect | what firms expect prices to do | business inflation expectations | price expectations at companies | where employers think inflation is headed", "exp_bie"],
    ["the outlook for inflation | inflation forecast | expected inflation ahead | how much inflation is forecast", "Which inflation forecast?", ["headline_pce_nowcast", "exp_spf_pce_next", "exp_spf_core_pce_next"]],
    ["where the fed sees prices headed | fed inflation forecast | fomc inflation forecast", "Would you like an available inflation forecast from the Survey of Professional Forecasters?", ["exp_spf_pce_next", "exp_spf_core_pce_next"]],
    ["inflation due to supply | supply-driven price growth | the supply part of inflation | prices from supply shocks | how much inflation comes from shortages", "supply_headline_pce"],
    ["people in the workforce | how many people are working or looking | labor participation | share active in the job market | the participation rate", "civpart"],
    ["women who work | female employment | women with jobs", "lns12000002"],
    ["share of women in work", "lns12300002"],
    ["women in the workforce", "lns11300002"],
    ["take-home income after inflation | how far after-tax incomes go | real income after taxes | purchasing power of household incomes | real disposable income", "real_disposable_income"],
    ["all us imports | how much the country buys from abroad | imports of goods and services | incoming foreign goods | american purchases from overseas", "nominal_imports"],
    ["the fed's preferred inflation measure | inflation for personal spending | pce prices | inflation in what households spend on | prices in the consumption deflator", "headline"],
    ["how fast pay is rising | hourly pay | worker earnings | what workers earn an hour | hourly wage growth", "ces0500000003"],
    ["people newly out of a job | joblessness under five weeks | short spells of unemployment | people unemployed less than a month | recently unemployed people", "uemplt5"],
    ["long-term unemployment | people jobless more than half a year | people out of work for six months | long unemployment spells | long-term joblessness", "uemp27ov"],
    ["prices of imported goods | import prices | what foreign goods cost | cost of goods coming into america | price changes on imports", "import_prices"],
    ["plane ticket prices | the cost of flying | domestic air fares | airline tickets | what people pay for flights", "cpi_detail_setg01", "level"],
    ["spending on air travel | household spending on flights | air travel spending | money consumers spend on airline tickets | how much americans spend on air fares", "pce_detail_nominal_207"],
    ["wholesale inflation | prices producers get | producer prices | price pressure before retail | prices at the factory gate", "ppi"],
    ["pay of job stayers | wages for workers who stay put | raises for people in the same job | wage growth for people not changing employers | pay for workers who keep their jobs", "wgt_data_overall_job_stayer"],
    ["how much people spend on food | household food spending | money spent on groceries | what families spend on food | spending at the grocery store", "pce_detail_nominal_75"],
    ["jobs in health care | health services employment | workers in clinics and hospitals | healthcare employment | healthcare jobs", "ces6562000001"],
    ["health care hiring | jobs added in health services | health sector payroll growth", "ces6562000001_change"],
    ["people stuck working part time | part time because they can't find full time | workers wanting more hours | involuntary part-time work | part time for economic reasons", "lns12032194"],
    ["broad unemployment | hidden joblessness | underemployment | unemployment including discouraged workers | the wider jobless rate", "u6rate"],
    ["output per hour | how much workers produce per hour | labor productivity | how efficiently americans work | productivity growth", "productivity_nonfarm"],
    ["labor cost per unit of output | unit labor costs | labor costs adjusted for productivity | what labor costs per unit produced | cost of labor per unit", "ulcnfb"],
    ["the rate of open jobs | vacancy rate | job openings as a share of jobs | the share of positions unfilled | job openings rate", "jtsjor"],
    ["pay by education | how much degree holders earn | weekly earnings by schooling | the pay gap by education | weekly pay by highest degree", "Which education group?", ["leu0252916700q", "leu0252917300q", "leu0254929400q", "leu0252918500q"]],
    ["weekly pay for college women | what women with a college degree earn | college-educated women's weekly earnings | college graduate women's pay | women with degrees and their weekly wages", "leu0252926500q"],
    ["the energy part of inflation | consumer fuel and power prices | energy costs for households | energy cpi | energy inflation", "cpi_energy"],
    ["the cost of employee benefits | growth in benefits costs | employer benefits costs | how much employers pay in benefits", "eciben"],
    ["the benefits share of compensation", "Would you like to chart the growth in employer benefit costs?", ["eciben"]],
    ["people quitting their jobs | workers leaving on their own | voluntary job departures", "Number of quits or quits rate?", ["jtsqul", "jtsqur"]],
    ["the rate of quits | how often people quit", "jtsqur"],
    ["jobs in restaurants and hotels | leisure and hospitality jobs | workers in hospitality", "uslah"],
    ["restaurant and hotel hiring", "uslah_change"],
    ["employment in accommodation and food services", "Would you like payrolls for the broader leisure and hospitality sector?", ["uslah"]],
    ["prices for imports other than fuel | foreign goods prices without oil | import inflation excluding energy | nonfuel import prices | cost of non-energy imports", "import_nonfuel"],
    ["share of americans with jobs | the fraction of people who work | employment as a share of population | proportion of people who are working | percentage of americans employed", "emratio"],
    ["young people with jobs | employment for ages 16 to 24 | young workers with jobs | employment of young adults", "lns12024887"],
    ["share of youth who are employed", "lns12324887"],
    ["what employers pay workers overall | compensation costs | labor compensation | wages plus benefits | what it costs companies to employ workers", "ecicom"],
    ["unemployment for people without diplomas | people who dropped out of high school and are unemployed | joblessness without a high school diploma | the jobless rate for high school dropouts | unemployment below high school", "lns14027659"],
    ["joblessness by education | unemployment rates by diploma | who is unemployed by schooling | jobless rates by degree | unemployment by education level", "Which education group?", ["lns14027659", "lns14027660", "lns14027689", "lns14027662"]],
    ["teenagers with jobs | teen employment | working teenagers | employment for ages 16 to 19", "lns12000012"],
    ["share of teens who work", "lns12300012"],
    ["gold prices | what gold costs | the price of gold | gold per ounce | the price investors pay for gold | gold bullion prices", "commodity_gold"],
    ["college women who work | women with degrees who have jobs | employed female college graduates | employment of college-educated women", "cps_employment_women_college"],
    ["share of college women working", "cps_employment_ratio_women_college"],
    ["factory output | what factories produce | manufacturing production | output in manufacturing", "manufacturing_production"],
    ["industrial production", "industrial_production"],
    ["mothers in the workforce | working or job-seeking mothers | participation of mothers | labor force participation of mothers | how many moms are in the job market", "family_lfpr_mothers"],
    ["unemployment among immigrants | jobless rate of people born abroad | unemployment for foreign-born workers | jobless immigrants | joblessness of people born overseas", "lnu04073395"],
  ];

  const key=value=>value.toLowerCase().replace(/[’‘]/g,"'").replace(/'/g,"")
    .replace(/\b(?:infaltoin|infaltion|inflaton)\b/g,"inflation")
    .replace(/\b(?:unemploymnt|unemployemnt)\b/g,"unemployment")
    .replace(/\blabour\b/g,"labor").replace(/[^a-z0-9]+/g," ").trim();
  const subjects=new Map(rules.flatMap(([phrases,...target])=>phrases.split(" | ")
    .map(phrase=>[key(phrase).replace(/^the /,""),target])));
  const requestLead=/^(?:(?:please|pls|plz) )*(?:show|shwo|chart|plot|plt|graph|display|find|pull up|bring up|any data on|any numbers on|what(?:s| is) (?:up|happening) with|do (?:we|you) (?:have (?:numbers|data) on|track)|(?:can|could|would) (?:i|we|you) (?:see|chart|plot|show me)|(?:got|have) anything on|(?:give|let) me(?: see)?|gimme|lemme see|what about|how bad is|i (?:want to see|was wondering about)|quick look at|which numbers (?:show|shwo)|where is|any way to see|trend in) /;
  const questionFrame=/^(?:how(?:s| is) (.+) (?:looking|doing)|what does (.+) look like)$/;
  const casualTail=/ (?:please|pls|plz|thanks|on a chart|in the us|in the data|by the numbers|lately|now|recently|these days|over time|as of today|this year|compared with before|in the (?:latest|current) (?:outlook|forecast|projection)|in the new numbers)$/;
  const pandemicTail=/ (since (?:before )?(?:covid(?: 19)?|the pandemic)|before and after 2020)$/;
  const recentTail=/ (?:(?:over|for) (?:the )?)?(?:the )?(?:past|last) (?:(\d+) (years?|months?)|(year)|few years)$/;
  const monthName="jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
  const sinceTail=new RegExp(" since ((?:(?:"+monthName+") )?(?:19|20)\\d{2})$");
  const monthTail=new RegExp(" in ("+monthName+")(?: ((?:19|20)\\d{2}))?$");
  const cumulative=/^(?:how much (?:prices have risen|more things cost)|price buildup|cpi gains|the rise in consumer prices)$/;

  function match(input) {
    let subject=key(input);
    const add=/^(?:(?:please|pls|plz) )?(?:also (?:plot|show|chart)|add|include|overlay) /.test(subject);
    subject=subject.replace(/^(?:(?:please|pls|plz) )?(?:also (?:plot|show|chart)|add|include|overlay) /,"")
      .replace(requestLead,"").replace(/^me /,"").replace(/^(?:please|pls|plz) /,"");
    while (casualTail.test(subject)) subject=subject.replace(casualTail,"");
    const leadingFrame=subject.match(questionFrame);
    if (leadingFrame) subject=leadingFrame[1] || leadingFrame[2];
    let period;
    const since=subject.match(sinceTail), pandemic=subject.match(pandemicTail), recent=subject.match(recentTail);
    const calendarMonth=subject.match(monthTail);
    if (since) {
      subject=subject.slice(0,since.index);
      period={since:since[1]};
    } else if (pandemic) {
      subject=subject.slice(0,pandemic.index);
      period={since:/before/.test(pandemic[1]) ? "2019" : "mar 2020"};
    } else if (recent) {
      subject=subject.slice(0,recent.index);
      period={months:recent[1] ? Number(recent[1])*(recent[2][0]==="y" ? 12 : 1) : recent[3] ? 12 : 36};
    } else if (calendarMonth) {
      subject=subject.slice(0,calendarMonth.index);
      period={month:calendarMonth[1],year:calendarMonth[2]};
    } else if (subject.endsWith(" this fall")) {
      subject=subject.slice(0,-10);
      period={fall:true};
    }
    const future=subject.match(/ (next year|going forward)$/);
    if (future && /(?:forecast|outlook|expected inflation|sees prices headed)/.test(subject))
      subject=subject.slice(0,future.index);
    const frame=subject.match(questionFrame);
    if (frame) subject=frame[1] || frame[2];
    const exact=subject.replace(/^the /,"");
    if (since && cumulative.test(subject)) return {ids:["cpi"],add,base:since[1]};
    const rule=subjects.get(exact) || (exact.startsWith("us ") && subjects.get(exact.slice(3)));
    if (!rule) return null;
    const [first,second]=rule;
    if (future?.[1]==="next year" && Array.isArray(second) && second.includes("exp_spf_pce_next"))
      return {ids:["exp_ny_1","exp_mich_1","exp_market_1"],question:"Which one-year inflation expectation?",add,period};
    return {ids:Array.isArray(second) ? second : [first], question:Array.isArray(second) ? first : undefined,
      rate:typeof second==="string" ? second : undefined,period,add};
  }

  return {match};
})();
