"use strict";

const ChartTopicRequests=(()=>{
  // BEGIN generated subjects
  // Match a measure inside a single operand. A CPI on the other side of "vs" does not qualify it.
  function measureChoice(text) {
    const phrases=/\b(shelter(?: cost| price)?|oer|owners?['’]? (?:equivalent|eqiuvalent) rent) (?:inflation|infaltion|inflaton|inflaiton)\b/ig;
    const boundary=/\b(?:and|versus|vs|against|alongside|with|to)\b/i;
    let resolved=text;
    for (const match of text.matchAll(phrases)) {
      const before=text.slice(0,match.index).split(boundary).pop();
      const after=text.slice(match.index+match[0].length).split(boundary)[0];
      if (/\b(?:ex|less|excluding|minus|without) +$/i.test(before)) continue;
      const [question,candidates]=measures[/^shelter/i.test(match[1]) ? "shelter" : "oer"];
      const prefix=before.match(/\b(cpi|pce|consumer price index|personal consumption expenditures)\s+$/i);
      const suffix=after.match(/^\s+(?:(?:in|from|using) (?:the )?)?(cpi|pce|consumer price index|personal consumption expenditures)\b/i);
      const index=(prefix || suffix)?.[1];
      if (!index) return {phrase:match[0],question,candidates};
      const id=candidates[/^(cpi|consumer)/i.test(index) ? 0 : 1];
      resolved=resolved.replace((prefix?.[0] || "")+match[0]+(suffix?.[0] || ""),"["+id+"]");
    }
    return resolved===text ? null : {selected:resolved};
  }
  const measures={"oer":["Which owners’ rent measure?",["cpi_oer","pce_detail_price_160"]],"shelter":["Which shelter measure?",["cpi_shelter","pce_detail_price_153"]]};
  const rules=[
    ["aver | avera | averag","Which average did you mean? Choose an earnings series or enter the full measure.",["ces0500000003","ces0500000011"]],
    ["cost of living | prices people pay | overall inflation | what things cost | consumer prices | headline consumer inflation | consumer price inflation | what everyday goods cost | prices consumers face | all items CPI | CPI-U all items | overall consumer price index","cpi"],
    ["gas at the pump | gas prices | gasoline prices | CPI gasoline prices | CPI gas prices | gas CPI | gasoline CPI | pump prices | what drivers pay for gas | cost of filling a tank | price at the pump | gas prices at the pump | motor gasoline prices | pump gas prices | what motorists pay for gas","cpi_detail_setb01","level"],
    ["CPI m/m | headline CPI m/m | month over month CPI | monthly headline CPI","cpi","monthly"],
    ["share of PCE categories above 3% | share of PCE categories at or above 3% | PCE categories with inflation over 3% | fraction of PCE categories above 3%","pce_breadth_raw_ge3"],
    ["mortgage rates | home loan rates | borrowing to buy a house | rates for homebuyers | home loan interest rates | house borrowing rates | rates on a 30 year home loan | the going rate on a fixed mortgage | Freddie Mac 30 year rate | 30-year FRM","mortgage_rate_30y"],
    ["cost of a fixed mortgage","mortgage_rate_30y"],
    ["sales of existing homes | used house sales | resale housing sales | how many older homes sold | existing houses changing hands | how many existing homes sold | existing housing sales | secondhand home sales | home resales | existing homes changing hands | how many previously owned homes sold","redfin_existing_home_sales"],
    ["consumer mood | how shoppers feel | michigan sentiment | consumer confidence | what households think of the economy | how households feel about the economy | the mood of consumers","consumer_sentiment"],
    ["where consumers think prices are headed | expected price growth | household inflation expectations | what shoppers think inflation will be | how much people expect prices to rise","Which household inflation expectation?",["exp_ny_1","exp_mich_1","exp_mich_5_10","exp_ny_3","exp_ny_5"]],
    ["5 year inflation expectations | 5 year ahead inflation expectations | 5 year expected inflation | 5 year household inflation expectations | 5 year consumer inflation expectations | inflation expectations 5 year | inflation expectations in 5 years | inflation expectations over 5 years | NY Fed 5 year inflation expectations | NY Fed 5 year ahead inflation expectations | New York Fed 5 year inflation expectations | 5 year NY Fed inflation expectations","exp_ny_5"],
    ["Michigan 5 year inflation expectations | Michigan 5 year ahead inflation expectations | Michigan 5 to 10 year inflation expectations | 5 year Michigan inflation expectations","exp_mich_5_10"],
    ["Cleveland Fed 5 year inflation expectations | Cleveland Fed 5 year ahead inflation expectations | 5 year Cleveland Fed inflation expectations","exp_cleveland_5"],
    ["5 year market inflation expectations | 5 year Treasury inflation expectations | 5 year breakeven inflation expectations","exp_market_5"],
    ["trade deficit | the us trade gap | our import-export gap | how out of balance trade is | exports minus imports | the goods and services trade gap | our trade balance | net exports of goods and services monthly | international trade balance goods and services","bopgstb"],
    ["imports for ai buildouts | imports exposed to data centers | ai-sensitive imports | foreign gear for server farms | imports tied to ai infrastructure","ai_sensitive_imports"],
    ["spending tied to data centers | data center construction spending | investment in data centers","real_data_centers"],
    ["the artificial intelligence buildout | the ai investment boom | equipment for server farms | ai infrastructure investment","Would you like construction spending on data centers or imports of goods exposed to AI investment?",["real_data_centers","ai_sensitive_imports"]],
    ["retail sales | store sales | how much people spend in stores | sales at stores and restaurants | retail turnover | what stores ring up | dollars spent at retailers | retail and food services sales | dollar sales at retailers | retail receipts including restaurants | nominal store sales","nominal_retail"],
    ["consumer spending | household spending | how much families are spending | spending by shoppers | personal spending | inflation adjusted household spending | real spending by households | real PCE | real personal consumption expenditures | consumer outlays in constant dollars | real household consumption spending","real_pce"],
    ["how fast the economy grows | growth in the economy | the economy's growth rate | overall economic growth | how fast the us economy is growing | how fast the economy is expanding | growth in real output | GDP in chained dollars","real_gdp"],
    ["total economic output | size of the us economy | the economy's output | the country's total output","real_gdp","level"],
    ["business investment | business capital spending","real_business"],
    ["private investment | investment by the private sector | the private investment picture | private sector investment | private investment trends","Which type of private investment?",["real_business","real_residential"]],
    ["companies' spending on equipment | firms putting money into equipment","real_equipment"],
    ["crude prices | oil prices | how much crude costs | the price of a barrel | us crude | us crude oil prices | the price of american crude | West Texas crude price | price of a barrel of WTI","commodity_wti"],
    ["the budget shortfall | how far federal spending exceeds revenue | federal deficit | the government's red ink | washington's budget gap | monthly federal budget deficit | monthly budget deficit | federal budget deficit | us budget shortfall | the federal budget hole | the shortfall in the federal budget","federal_deficit"],
    ["interest on federal debt | what the government pays on its borrowing | the federal interest bill | washington's debt service costs | cost of servicing national debt","federal_net_interest"],
    ["federal revenue | what washington takes in | government receipts | tax money coming in | us tax collections","federal_receipts"],
    ["what rate the fed sets | the fed's rate | central bank borrowing rate | fed policy rates | the rate banks lend at overnight | the federal reserve's rate | the fed interest rate | the federal reserve interest rate | where the fed has set rates | the fed's policy rate | the overnight fed funds rate | the effective policy rate | effective overnight fed funds | effective fed funds print","effective_fed_funds"],
    ["treasury yields | what government bonds pay | us government bond rates | interest on treasury securities | rates on government bonds | ten year UST yield | 10-year note yield | UST 10yr | yield on ten year Treasuries","treasury_10y"],
    ["fed funds upper bound | fed funds target upper bound | upper bound of the fed funds target | upper end of fed funds range","fed_funds_upper"],
    ["fed funds lower bound | fed funds target lower bound | lower bound of the fed funds target | lower end of fed funds range","fed_funds_lower"],
    ["fed funds target range | federal funds target range | fed funds target bounds","@compare",["fed_funds_lower","fed_funds_upper"]],
    ["2-year vs 10-year yields | 2-year versus 10-year yields | 2y vs 10y yields | 2-year vs 10-year Treasury yields | 2s vs 10s","@compare",["treasury_2y","treasury_10y"]],
    ["financial conditions vs 10-year breakeven | financial conditions versus 10-year breakeven | NFCI vs 10-year breakeven | NFCI vs 10y breakeven","@compare",["nfci","exp_market_10"]],
    ["prices without food and fuel | inflation without groceries and energy | underlying cpi | consumer inflation excluding food and gas | core consumer prices | consumer prices excluding food and energy | cpi without food and energy | CPI ex food and energy | consumer inflation excluding food and fuel | underlying CPI excluding food and energy | all items CPI less food and energy","core_cpi"],
    ["financial conditions | how tight money is in markets | market stress | how hard it is to borrow | pressure in financial markets | how tight financial conditions are | the state of financial conditions","Which financial conditions measure?",["nfci","excess_bond_premium","ofr_financial_stress"]],
    ["the stock market | how stocks are doing | the big stock indexes | us share prices | the market for stocks","@market"],
    ["jobless claims | claims for unemployment checks | initial claims for jobless benefits | new claims for unemployment insurance | initial UI filings | weekly initial claims | first filings for jobless benefits","icsa"],
    ["continuing jobless claims | continuing unemployment claims | continued claims | continuing claims | continued UI claims | insured unemployment claims | repeat jobless claims | ongoing unemployment benefit claims","ccsa"],
    ["people filing for benefits | new unemployment filings | workers applying for benefits","icsa"],
    ["payrolls | payroll gains | jobs being added | job gains | job gains and losses | how many jobs employers added | us employee payrolls | net jobs added | monthly payroll gains | change in nonfarm payrolls | net payroll adds | monthly NFP change | change in payroll jobs","payems_change"],
    ["grocery prices | how expensive groceries are | what people pay for groceries","cpi_detail_saf11"],
    ["the cost of food | food inflation","cpi_food"],
    ["joblessness | civilian unemployment rate | official joblessness rate","unrate"],
    ["workers out of a job | the number of people out of work | unemployed headcount | jobless workers in thousands | total persons unemployed | count of unemployed Americans","unemploy"],
    ["the jobless rate | unemployment | latest unemployment rate | current unemployment rate | latest jobless rate | headline jobless rate | share of the labor force out of work","unrate"],
    ["how long people stay unemployed | time out of a job | length of unemployment | typical unemployment spell","Average or median unemployment duration?",["uempmean","uempmed"]],
    ["the average workweek | hours people work per week | weekly hours on the job | whether people are working shorter weeks | hours workers put in","awhaetp"],
    ["pay after inflation | what wages buy | inflation-adjusted pay | whether earnings keep up with prices","Which inflation-adjusted earnings measure?",["real_ces0500000003","real_ces0500000011","real_ahetpi"]],
    ["real hourly earnings","Which inflation-adjusted hourly earnings measure?",["real_ces0500000003","real_ahetpi"]],
    ["shiller valuation | stock prices versus long-run earnings | how expensive stocks are compared with earnings | cyclically adjusted stock valuations | stock market valuation over the cycle","shiller_cape"],
    ["inflation priced into bonds | where bond traders see inflation | market inflation expectations | what markets expect prices to do | inflation investors expect","Which horizon for market inflation expectations?",["exp_market_1","exp_market_5","exp_market_10","exp_market_5_5"]],
    ["how much banks are lending | loans from commercial banks | bank lending | bank credit to customers | credit on bank balance sheets","loans"],
    ["job openings | job opening | job openings series | job openings level | job openings count | total job openings | total nonfarm job openings | jolts job openings | jolts openings | open jobs | number of open jobs | job vacancies | total vacancies | unfilled jobs | how many vacancies | how many openings employers have | jobs waiting to be filled | number of job vacancies | vacant positions | number of unfilled positions | vacancies | unfilled positions | number of vacant jobs","jtsjol"],
    ["private job openings | private sector job openings | private sector vacancies | job openings in the private sector | total private job openings","jts1000jol"],
    ["private job openings rate | private sector job openings rate | private sector vacancy rate | job openings rate in the private sector | total private job openings rate","jts1000jor"],
    ["hwi | hwi series | barnichon hwi | barnichons hwi | regis barnichon hwi | regis barnichons hwi | help wanted | help wanted series | help wanted index | composite help wanted index | help wanted advertising index | barnichon help wanted | barnichons help wanted | regis barnichon help wanted | regis barnichons help wanted | barnichon help wanted series | barnichon help wanted index | barnichons help wanted index | regis barnichon help wanted index | regis barnichons help wanted index | barnichon composite help wanted index | historical help wanted index","barnichon_hwi"],
    ["job posting | job postings | job posting series | job postings series | job postings index | online job posting | online job postings | online job ads | online job listings | indeed job postings | indeed job postings index | indeed postings | indeed hiring lab job postings | Indeed job ads | Indeed hiring ads index | Indeed vacancies index | online listings on Indeed","job_postings_indeed"],
    ["treasury bills | short-term federal borrowing | short-dated government debt","Treasury bill yields or amount outstanding?",["treasury_3m","treasury_debt_bills_total"]],
    ["outstanding t bills","treasury_debt_bills_total"],
    ["what short government paper pays","treasury_3m"],
    ["the underlying jobless rate | unemployment in normal times | long-run unemployment | unemployment excluding the cycle | the sustainable unemployment rate","nrou"],
    ["how fast job seekers find work | the job finding rate | unemployed people finding jobs | getting a job after unemployment | share of the jobless who find work | shares of the jobless who find work","lns17100000_rate"],
    ["weeks it takes to find work","Chart a related measure of unemployment duration or job finding?",["uempmean","uempmed","lns17100000_rate"]],
    ["job market tightness | how tight hiring is","Which measure of labor market tightness?",["vacancy_unemployment","unrate","jtsqur"]],
    ["jobs per unemployed worker | vacancies per job seeker | job openings per unemployed worker | job openings per person out of work | JOLTS openings divided by unemployed workers","vacancy_unemployment"],
    ["vacancies versus job seekers","@compare",["jtsjol","unemploy"]],
    ["quits vs layoffs | quits versus layoffs | layoffs vs quits | compare quits and layoffs | compare layoffs and quits","@compare",["jtsqul","jtsldl"]],
    ["inflation businesses expect | what firms expect prices to do | business inflation expectations | price expectations at companies | where employers think inflation is headed","exp_bie"],
    ["the outlook for inflation | inflation forecast | expected inflation ahead | how much inflation is forecast","Which inflation forecast?",["headline_pce_nowcast","exp_spf_pce_next","exp_spf_core_pce_next"]],
    ["where the fed sees prices headed | fed inflation forecast | fomc inflation forecast","Would you like an available inflation forecast from the Survey of Professional Forecasters?",["exp_spf_pce_next","exp_spf_core_pce_next"]],
    ["inflation due to supply | supply-driven price growth | the supply part of inflation | prices from supply shocks | how much inflation comes from shortages","supply_headline_pce"],
    ["people in the workforce | how many people are working or looking | labor participation | share active in the job market | the participation rate | participation rate age 16 plus | labor market participation rate | share working or seeking work","civpart"],
    ["women who work | female employment | women with jobs","lns12000002"],
    ["share of women in work","lns12300002"],
    ["women in the workforce","lns11300002"],
    ["take-home income after inflation | how far after-tax incomes go | real income after taxes | purchasing power of household incomes | real disposable income","real_disposable_income"],
    ["all us imports | how much the country buys from abroad | imports of goods and services | incoming foreign goods | american purchases from overseas","nominal_imports"],
    ["the fed's preferred inflation measure | inflation for personal spending | pce prices | inflation in what households spend on | prices in the consumption deflator | all items PCE price index | overall personal consumption price index | headline consumption deflator","headline"],
    ["how fast pay is rising | hourly pay | worker earnings | what workers earn an hour | hourly wage growth","ces0500000003"],
    ["people newly out of a job | joblessness under five weeks | short spells of unemployment | people unemployed less than a month | recently unemployed people","uemplt5"],
    ["long-term unemployment | people jobless more than half a year | people out of work for six months | long unemployment spells | long-term joblessness","uemp27ov"],
    ["prices of imported goods | import prices | what foreign goods cost | cost of goods coming into america | price changes on imports","import_prices"],
    ["plane ticket prices | the cost of flying | domestic air fares | airline tickets | what people pay for flights","cpi_detail_setg01","level"],
    ["spending on air travel | household spending on flights | air travel spending | money consumers spend on airline tickets | how much americans spend on air fares","pce_detail_nominal_207"],
    ["wholesale inflation | prices producers get | producer prices | price pressure before retail | prices at the factory gate","ppi"],
    ["pay of job stayers | wages for workers who stay put | raises for people in the same job | wage growth for people not changing employers | pay for workers who keep their jobs","wgt_data_overall_job_stayer"],
    ["how much people spend on food | household food spending | money spent on groceries | what families spend on food | spending at the grocery store","pce_detail_nominal_75"],
    ["jobs in health care | health services employment | workers in clinics and hospitals | healthcare employment | healthcare jobs","ces6562000001"],
    ["health care hiring | jobs added in health services | health sector payroll growth","ces6562000001_change"],
    ["people stuck working part time | part time because they can't find full time | workers wanting more hours | involuntary part-time work | part time for economic reasons","lns12032194"],
    ["broad unemployment | hidden joblessness | underemployment | unemployment including discouraged workers | the wider jobless rate","u6rate"],
    ["wa","Did you mean a wage measure?",["wgt_data_overall_overall","ces0500000003","eciwag"]],
    ["output and labor | output vs labor | output versus labor | output and labor hours | output and hours worked | output and labour","@compare",["real_gdp","hoanbs"]],
    ["unemployment rate versus us cpi | unemployment rate vs us cpi | unemployment rate vs cpi | unemployment rate versus cpi | unemployment vs us cpi","@compare",["unrate","cpi"]],
    ["financial condition index | financial conditions index | national financial conditions index","nfci"],
    ["productivity | output per hour | how much workers produce per hour | labor productivity | how efficiently americans work | productivity growth","productivity_nonfarm"],
    ["labor cost per unit of output | unit labor costs | labor costs adjusted for productivity | what labor costs per unit produced | cost of labor per unit","ulcnfb"],
    ["the rate of open jobs | the rate of job openings | rate of job openings | vacancy rate | jolts vacancy rate | jolts job openings rate | job openings as a share of jobs | the share of positions unfilled | job openings rate | job opening rate | openings as a share of jobs | percent of positions vacant","jtsjor"],
    ["pay by education | how much degree holders earn | weekly earnings by schooling | the pay gap by education | weekly pay by highest degree","Which education group?",["leu0252916700q","leu0252917300q","leu0254929400q","leu0252918500q"]],
    ["weekly pay for college women | what women with a college degree earn | college-educated women's weekly earnings | college graduate women's pay | women with degrees and their weekly wages","leu0252926500q"],
    ["the energy part of inflation | consumer fuel and power prices | energy costs for households | energy cpi | energy inflation","cpi_energy"],
    ["the cost of employee benefits | growth in benefits costs | employer benefits costs | how much employers pay in benefits","eciben"],
    ["the benefits share of compensation","Would you like to chart the growth in employer benefit costs?",["eciben"]],
    ["people quitting their jobs | workers leaving on their own | voluntary job departures","Number of quits or quits rate?",["jtsqul","jtsqur"]],
    ["the rate of quits | how often people quit | voluntary quits percentage | monthly worker quit rate","jtsqur"],
    ["jobs in restaurants and hotels | leisure and hospitality jobs | workers in hospitality","uslah"],
    ["restaurant and hotel hiring","uslah_change"],
    ["employment in accommodation and food services","Would you like payrolls for the broader leisure and hospitality sector?",["uslah"]],
    ["prices for imports other than fuel | foreign goods prices without oil | import inflation excluding energy | nonfuel import prices | cost of non-energy imports","import_nonfuel"],
    ["share of americans with jobs | the fraction of people who work | employment as a share of population | proportion of people who are working | percentage of americans employed | jobs-to-population ratio","emratio"],
    ["young people with jobs | employment for ages 16 to 24 | young workers with jobs | employment of young adults","lns12024887"],
    ["share of youth who are employed","lns12324887"],
    ["what employers pay workers overall | compensation costs | labor compensation | wages plus benefits | what it costs companies to employ workers","ecicom"],
    ["unemployment for people without diplomas | people who dropped out of high school and are unemployed | joblessness without a high school diploma | the jobless rate for high school dropouts | unemployment below high school","lns14027659"],
    ["joblessness by education | unemployment rates by diploma | who is unemployed by schooling | jobless rates by degree | unemployment by education level","Which education group?",["lns14027659","lns14027660","lns14027689","lns14027662"]],
    ["teenagers with jobs | teen employment | working teenagers | employment for ages 16 to 19","lns12000012"],
    ["share of teens who work","lns12300012"],
    ["gold prices | what gold costs | the price of gold | gold per ounce | the price investors pay for gold | gold bullion prices","commodity_gold"],
    ["college women who work | women with degrees who have jobs | employed female college graduates | employment of college-educated women","cps_employment_women_college"],
    ["share of college women working","cps_employment_ratio_women_college"],
    ["factory output | what factories produce | manufacturing production | output in manufacturing","manufacturing_production"],
    ["industrial production","industrial_production"],
    ["mothers in the workforce | working or job-seeking mothers | participation of mothers | labor force participation of mothers | how many moms are in the job market","family_lfpr_mothers"],
    ["unemployment among immigrants | jobless rate of people born abroad | unemployment for foreign-born workers | jobless immigrants | joblessness of people born overseas","lnu04073395"],
    ["economic effects of el nino | how weather changes the economy | the economy during el nino | what weather shocks do to prices | the effect of unusual weather on spending","Which related chart would you like? NOAA tracks El Niño and the SF Fed estimates weather-adjusted payroll growth.",["noaa_enso_oni","sf_fed_weather_payrolls"]],
    ["el nino index | la nina index | oceanic nino index | noaa oni | enso index","noaa_enso_oni"],
    ["weather-adjusted payrolls | weather-adjusted payroll growth","sf_fed_weather_payrolls"],
    ["the jobs outlook | expected future job gains | expected payroll gains | payroll employment forecast | payroll forecast","Which SPF payroll forecast period?",["spf_payroll_current","spf_payroll_next","spf_payroll_two","spf_payroll_three","spf_payroll_four"]],
    ["what firms expect for hiring | companies' plans for staffing | what executives say about jobs ahead | employer hiring expectations","Which hiring outlook? The Philadelphia Fed survey covers regional manufacturers. The SPF forecasts U.S. payrolls.",["philly_fed_expected_hiring","spf_payroll_next"]],
    ["neutral interest rate | neither-stimulative-nor-restrictive rate | where interest rates are neutral | the natural real rate | neutral borrowing costs | r star | rstar | neutral real interest rate","Which New York Fed r-star model?",["rstar_ny_fed","rstar_ny_fed_lw"]],
    ["company profits | earnings of us corporations | profits at american businesses | how much companies make | corporate earnings economy-wide | corporate profits","corporate_profits"],
    ["corporate profits after tax | after-tax company profits","corporate_profits_after_tax"],
    ["multinational activity | american companies' overseas affiliates | what us multinationals do abroad","Which measure of U.S. multinational activity abroad?",["us_mne_affiliate_employment","us_mne_affiliate_capex"]],
    ["jobs at us-owned companies overseas | jobs at us companies abroad | us foreign affiliates employment","us_mne_affiliate_employment"],
    ["investment by american multinational firms | spending by us affiliates abroad | capital spending by us multinationals abroad","us_mne_affiliate_capex"],
    ["foreign direct investment | foreign-owned investment in america | investment coming from overseas | foreign firms investing in the us | us inbound fdi","foreign_direct_investment"],
    ["investment by foreign affiliates","Would you like U.S. inward direct investment or capital spending at foreign affiliates of U.S. companies?",["foreign_direct_investment","us_mne_affiliate_capex"]],
    ["outdoor recreation output | economic value of outdoor recreation | the outdoor economy | how big the recreation economy is | outdoor recreation gdp","Which measure of outdoor recreation’s economic contribution?",["outdoor_real_value","outdoor_nominal_value","outdoor_gdp_share"]],
    ["camping and boating's contribution to gdp","Which related GDP share would you like?",["outdoor_boating_gdp_share","outdoor_gdp_share"]],
    ["outdoor recreation share of gdp","outdoor_gdp_share"],
    ["the current account | the us external balance | the balance on us transactions with the world | balance of payments current account | the gap in international transactions | current account balance | current account deficit","current_account"],
    ["investment in worker skills | economic value of education and training | spending on workforce skills | human capital investment","Which research estimate of investment in formal education?",["human_capital_investment_cost","human_capital_investment_income"]],
    ["how skills add to output | gdp including human capital","Which research estimate of GDP including human capital?",["human_capital_gdp_cost","human_capital_gdp_income"]],
    ["inequality in household incomes | how income is divided | how incomes are distributed | household income inequality | income distribution | income inequality | inequality","Which measure of household income distribution?",["household_income_gini","household_income_share_1","household_income_share_2","household_income_share_3","household_income_share_4","household_income_share_5","household_income_share_6"]],
    ["who gets national income","Which measure of income distribution?",["employee_share_national_income","household_income_gini","household_income_share_5"]],
    ["the share going to high earners | top income shares","Top 5 percent or highest fifth of households?",["household_income_share_6","household_income_share_5"]],
    ["prices paid for imported fuel | cost of fuel imports | imported energy prices | what imported petroleum costs | prices of fuel from overseas | import fuel prices","import_fuel_prices"],
    ["producer energy prices | energy prices at the wholesale level | what fuel producers get | wholesale fuel prices | energy ppi","ppi_energy"],
    ["the energy part of producer inflation | energy ppi inflation","ppi_energy_yoy"],
    ["how long people stay with employers | time on the job with one employer | typical job tenure | how long workers keep jobs | years with the same employer | median job tenure","median_job_tenure"],
    ["access to paid time off | workers with paid leave | who can take paid days off | employers offering paid leave | how many workers have paid time off | paid leave access","Which paid-leave benefit? These series measure the share of civilian workers with access.",["paid_vacation_access","paid_sick_leave_access","paid_holidays_access"]],
    ["paid sick leave | access to paid sick leave","paid_sick_leave_access"],
    ["access to paid vacation | paid vacation access","paid_vacation_access"],
    ["workers finding jobs after layoffs | reemployment of laid-off workers | work after a job lost | getting work after being displaced | displaced workers reemployment","displaced_reemployment_rate"],
    ["how many displaced workers get new jobs","Would you like the BLS reemployment share for long-tenured displaced workers?",["displaced_reemployment_rate"]],
    ["prices for imported air travel | fares on foreign carriers | prices for international passenger air imports | what americans pay foreign airlines | import air passenger fares","import_air_fares"],
    ["workers offered retirement plans | access to employer retirement plans | employer pension coverage | how many jobs have retirement benefits | retirement plans at work","Which measure of employer retirement benefits?",["retirement_plan_access","retirement_plan_participation"]],
    ["retirement plan access","retirement_plan_access"],
    ["how many people work from home | workers teleworking | people working remotely | telework workers","telework_workers"],
    ["remote working | remote work rate | telework share","telework_share"],
    ["work from home availability | which jobs let people work at home","Which measure of actual telework? BLS tracks workers who did some or all of their work remotely.",["telework_share","telework_all_hours"]],
    ["job growth over the next decade | long run employment projections | 10 year jobs forecast | bls employment projections","bls_projection_total"],
    ["long run industry employment projections | forecast future jobs by industry | future job growth by sector | where jobs are projected to grow","Which BLS industry employment projection?",["bls_projection_total","bls_projection_healthcare","bls_projection_professional","bls_projection_accommodation","bls_projection_construction","bls_projection_transportation","bls_projection_retail","bls_projection_manufacturing","bls_projection_finance","bls_projection_education","bls_projection_state_local","bls_projection_federal","bls_projection_agriculture","bls_projection_mining","bls_projection_utilities","bls_projection_wholesale","bls_projection_information","bls_projection_real_estate","bls_projection_management","bls_projection_administrative","bls_projection_arts","bls_projection_other_services","bls_projection_self_employed","bls_projection_wage_salary"]],
    ["school meal prices | cost of a school lunch | what parents pay for school cafeteria meals | how much school meals cost | school lunch prices","cpi_detail_ssfv031a","level"],
    ["school lunch inflation | school meal inflation","cpi_detail_ssfv031a","year"],
    ["workers' share of national income | share of income going to workers | compensation share of national income","employee_share_national_income"],
    ["labor's share of output | the share of output paid to workers | labor income share | nonfarm business labor share","prs85006173"],
    ["labor share vs productivity | labor share versus productivity | labor share vs labor productivity","@compare",["prs85006173","productivity_nonfarm"]],
    ["prices for goods sold abroad | cost of american exports | export prices | what america charges overseas | export price index","export_prices"],
    ["price growth on us exports | export price inflation","export_prices_yoy"],
    ["pay differences by race | weekly earnings by race | earnings by racial group | racial differences in pay | weekly pay by race and ethnicity","Which race or ethnicity for median weekly earnings?",["weekly_earnings_white","weekly_earnings_black","weekly_earnings_asian","weekly_earnings_hispanic"]],
    ["gross job gains and losses | jobs created and destroyed | private sector job creation and destruction | total jobs firms added and cut | gross private job flows","@compare",["private_gross_job_gains","private_gross_job_losses"]],
    ["gross job gains","private_gross_job_gains"],
    ["gross job losses","private_gross_job_losses"],
    ["pay in oil and gas extraction | earnings of drilling workers | wages in oil production | what oilfield workers earn | hourly pay in oil and gas extraction","Which group of oil and gas extraction workers?",["oil_gas_hourly_pay","oil_gas_production_pay"]],
    ["families with someone out of work | families with an unemployed person","families_with_unemployed_member"],
    ["households with a family member unemployed","Would you like the number or share of families with an unemployed member?",["families_with_unemployed_member","families_with_unemployed_share"]],
    ["unemployment among families | families affected by unemployment","Number or share of families with an unemployed member?",["families_with_unemployed_member","families_with_unemployed_share"]],
    ["home prices | house prices | housing prices | national home price index | house price index | prices for homes | home purchase prices","fhfa_house_prices"],
    ["rent inflation | rent CPI | rental inflation | rent price growth | CPI rent | prices renters pay | rent costs | CPI for rent","cpi_rent"],
    ["layoffs | job layoffs | layoffs and discharges | workers laid off | JOLTS layoffs | people getting laid off | employer layoffs | workers getting laid off","jtsldl"],
    ["layoff rate | layoffs rate | layoffs and discharges rate | rate of layoffs","jtsldr"],
    ["exports | exports of goods and services | American exports | exports data | export sales | how much America exports | exports abroad","nominal_exports"],
    ["imports of goods and services | American purchases from overseas","nominal_imports"],
    ["federal debt | national debt | government debt | government borrowing outstanding | national debt levels | federal debt outstanding | the government's debt","federal_debt_gross"],
    ["tariff revenue | customs duties collected | tariff receipts | customs duties | revenue from tariffs | import duties collected | what tariffs bring in | money raised by tariffs","federal_tariffs"],
    ["dollar index | trade weighted dollar | broad dollar index | trade weighted exchange rate | broad US dollar | dollar strength | trade weighted US dollar | the dollar against trading partners | the dollar versus our trading partners | the broad value of the dollar | trade weighted USD | Fed broad dollar | broad trade-weighted exchange rate","dtwexbgs"],
    ["consumer credit | consumer debt | consumer borrowing | credit consumers owe | consumer credit outstanding | consumer credit balances | total consumer credit | outstanding consumer loans","totalsl"],
    ["credit card delinquencies | credit card delinquency rate | past due credit cards | late credit card payments | late payments on cards | credit cards past due | missed credit card payments | card loan delinquency | credit card balances falling behind | how often card borrowers fall behind","credit_card_delinquency"],
    ["prices in the consumption deflator | inflation for personal spending | the Fed's preferred inflation measure","headline"],
    ["grocery prices | the cost of food | food prices","cpi_food"],
    ["plane ticket prices | airline tickets | airfare","cpi_detail_setg01","level"],
    ["energy costs for households | energy inflation | the energy part of inflation","cpi_energy"],
    ["PCE prices ex food and energy | underlying PCE price index | PCE excluding food and energy","core"],
    ["owners equivalent rent inflation | owners' equivalent rent inflation | owner's equivalent rent inflation | OER inflation","Which owners’ rent measure?",["cpi_oer","pce_detail_price_160"]],
    ["shelter inflation | shelter cost inflation | shelter price inflation","Which shelter measure?",["cpi_shelter","pce_detail_price_153"]],
    ["real income less transfers | real income ex transfers | real personal income less transfers | real personal income less transfer payments | real personal income ex transfers | real personal income excluding transfers","real_income_ex_transfers"],
    ["6-month treasury bill | 6 month t bill | 6 month treasury bill yield","treasury_6m"],
    ["breakeven inflation | breakeven inflation rates | breakevens | tips breakevens | treasury breakevens | market inflation expectations | market-based inflation expectations","Which breakeven inflation horizon?",["exp_market_10","exp_market_5","exp_market_1","exp_market_5_5"]],
    ["ny fed inflation expectations | new york fed inflation expectations | nyfed inflation expectations | ny fed consumer inflation expectations | sce inflation expectations | survey of consumer expectations inflation","Which NY Fed inflation expectations horizon?",["exp_ny_1","exp_ny_3","exp_ny_5"]],
  ];
  // END generated subjects
  const key=value=>value.toLowerCase().replace(/[’‘]/g,"'").replace(/'/g,"")
    .replace(/\br\s*\*/g,"r star")
    .replace(/\b(?:infaltoin|infaltion|inflaton)\b/g,"inflation")
    .replace(/\b(?:unemploymnt|unemployemnt)\b/g,"unemployment")
    .replace(/\b(?:shwo|intrest|hosuing|mortage|payrols?|consmers?|wgaes|prcies|godos)\b/g,word=>({
      shwo:"show",intrest:"interest",hosuing:"housing",mortage:"mortgage",payrol:"payroll",
      payrols:"payrolls",consmer:"consumer",consmers:"consumers",wgaes:"wages",prcies:"prices",godos:"goods",
    })[word])
    .replace(/\brégis\b/g,"regis").replace(/\blabour\b/g,"labor").replace(/[^a-z0-9]+/g," ")
    .replace(/\bhelp\s*(?:wanted|waned|wantd|wated|wnted|wantedd)\b/g,"help wanted")
    .replace(/\bfive (years?)\b/g,"5 $1").replace(/\b5\s*(?:y|yr|yrs)\b/g,"5 year").trim();
  const subjects=new Map(rules.flatMap(([phrases,...target])=>phrases.split(" | ")
    .map(phrase=>[key(phrase).replace(/^the /,""),target])));
  const requestLead=/^(?:(?:please|pls|plz) )*(?:show|shwo|chart|plot|plt|graph|display|find|pull up|bring up|any data on|any numbers on|what(?:s| is) (?:up|happening) with|what happened to|do (?:we|you) (?:have (?:numbers|data) on|have|track)|(?:can|could|would) (?:i|we|you) (?:see|chart|plot|show me|show|get)|(?:got|have) anything on|got data for|(?:give|let) me(?: see)?|gimme|lemme see|what about|how bad is|(?:i )?want to see|i was wondering about|quick look at|which numbers (?:show|shwo)|where(?: is|s)|any way to see|trend (?:in|for)|look up|looking for|track|need|see|updated numbers on|recent readings on|latest on|how are we doing on|is there a chart of|got|get|history of) /;
  const questionFrame=/^(?:how(?:s| is) (.+) (?:looking|doing)|what does (.+) look like|how has (.+) moved|how does (.+) look)$/;
  const casualTail=/ (?:please|pls|plz|thanks|on a chart|in the us|in america|in the data|in recent data|by the numbers|lately|now|recently|these days|over time|as of today|compared with before|in the (?:latest|current) (?:outlook|forecast|projection)|in the new numbers)$/;
  const pandemicTail=/ (since (?:before )?(?:covid(?: 19)?|the pandemic)|before and after 2020)$/;
  const recentTail=/ (?:(?:over|for) (?:the )?)?(?:the )?(?:past|last) (?:(\d+) (years?|months?)|(year)|(decade)|few years)$/;
  const yearTail=/ (?:(?:for|in) ((?:19|20)\d{2})|(last|this) year)$/;
  const monthName="jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
  const sinceTail=new RegExp("(?: since (?:the (?:start|beginning) of )?((?:(?:"+monthName+") )?(?:19|20)\\d{2})| (?:for|from) ((?:19|20)\\d{2}) onward)$");
  const monthTail=new RegExp(" in ("+monthName+")(?: ((?:19|20)\\d{2}))?$");
  const monthFirst=new RegExp("^("+monthName+")(?: ((?:19|20)\\d{2}))? (.+)$");
  const cumulative=/^(?:how much (?:prices have risen|more things cost)|price buildup|cpi gains|the rise in consumer prices)$/;

  function match(input) {
    const choice=measureChoice(input);
    if (choice && !choice.selected) return {ids:choice.candidates,question:choice.question,add:/^(add|include|overlay)\b/i.test(input)};
    let subject=key(input).replace(/^showing /,"show ").replace(/ (?:chart|graph|plot)$/,"").replace(/ for (?:my|the|a|our) (?:talk|slides?|keynote|macro briefing|audience|opening slide|q a|presentation|closing slide)$/, "");
    subject=subject.replace(/^(?:any read on|what can we say about|give me a sense of) /, "");
    const add=/^(?:(?:please|pls|plz) )?(?:also (?:plot|show|chart)|add|include|overlay) /.test(subject);
    subject=subject.replace(/^(?:(?:please|pls|plz) )?(?:also (?:plot|show|chart)|add|include|overlay) /,"")
      .replace(requestLead,"").replace(/^me /,"").replace(/^(?:please|pls|plz) /,"");
    while (casualTail.test(subject) && !subjects.has(subject.replace(/^the /,"")))
      subject=subject.replace(casualTail,"");
    const leadingFrame=subject.match(questionFrame);
    if (leadingFrame) subject=leadingFrame.slice(1).find(Boolean);
    let period;
    const since=subject.match(sinceTail), pandemic=subject.match(pandemicTail), recent=subject.match(recentTail);
    const relative=subject.match(/ (this decade|since last year|over recent years)$/);
    const calendarYear=subject.match(yearTail);
    const calendarMonth=subject.match(monthTail), leadingMonth=subject.match(monthFirst);
    if (since) {
      subject=subject.slice(0,since.index);
      period={since:since[1] || since[2]};
    } else if (pandemic) {
      subject=subject.slice(0,pandemic.index);
      period={since:/before/.test(pandemic[1]) ? "2019" : "mar 2020"};
    } else if (relative) {
      subject=subject.slice(0,relative.index);
      const year=new Date().getFullYear();
      period=relative[1]==="over recent years" ? {months:36} :
        {since:String(relative[1]==="this decade" ? Math.floor(year/10)*10 : year-1)};
    } else if (calendarYear && !/ (?:over|for) (?:the )?last year$/.test(subject)) {
      subject=subject.slice(0,calendarYear.index);
      period={calendarYear:calendarYear[1],previousYear:calendarYear[2]==="last"};
    } else if (recent) {
      subject=subject.slice(0,recent.index);
      period={months:recent[1] ? Number(recent[1])*(recent[2][0]==="y" ? 12 : 1) : recent[3] ? 12 : recent[4] ? 120 : 36};
    } else if (calendarMonth) {
      subject=subject.slice(0,calendarMonth.index);
      period={month:calendarMonth[1],year:calendarMonth[2]};
    } else if (leadingMonth && subjects.has(leadingMonth[3])) {
      subject=leadingMonth[3];
      period={month:leadingMonth[1],year:leadingMonth[2]};
    } else if (subject.endsWith(" this fall")) {
      subject=subject.slice(0,-10);
      period={fall:true};
    }
    const future=subject.match(/ (next year|going forward)$/);
    if (future)
      subject=subject.slice(0,future.index);
    const frame=subject.match(questionFrame);
    if (frame) subject=frame.slice(1).find(Boolean);
    while (casualTail.test(subject) && !subjects.has(subject.replace(/^the /,"")))
      subject=subject.replace(casualTail,"");
    const exact=subject.replace(/^the /,"");
    if (!future && exact==="total nonfarm payroll employment")
      return {ids:["payems"],rate:"level",period,add};
    // Falling payroll gains can still mean rising employment. Use the level
    // only when the direction question is about employment itself.
    if (!future && /^(?:(?:is|are) )?(?:the )?(?:(?:us|u s) )?(?:(?:total )?(?:nonfarm |non farm )?(?:payroll )?employment|(?:nonfarm |non farm )?payrolls) (?:falling|rising|increasing|decreasing|growing|declining|shrinking|going (?:up|down))$/.test(exact))
      return {ids:["payems"],rate:"level",period,add};
    if (/^market based (?:core pce services|pce core services|core services pce) (?:less|without|excluding|ex) (?:airfares?|air fares?|airline fares?|air transportation)(?: (?:yoy|y y|year over year))?$/.test(exact))
      return {ids:["pce_detail_price_384","pce_detail_price_376","pce_detail_price_207"],
        question:"The catalog has no separate market-based airfare component to remove. Which related series would you like to chart?",rate:"year",add,period};
    if (since && cumulative.test(subject)) return {ids:["cpi"],add,base:period.since};
    const rule=subjects.get(exact) || subjects.get(exact.replace(/^(?:us|u s) (?:the )?/,""));
    if (!rule) return null;
    const [first,second]=rule;
    if (future && first!=="bls_projection_total" && !(Array.isArray(second) &&
        second.some(id=>/^(?:exp_spf_|spf_payroll_|bls_projection_)/.test(id)))) return null;
    if (future?.[1]==="next year" && Array.isArray(second) && second.includes("exp_spf_pce_next"))
      return {ids:["exp_ny_1","exp_mich_1","exp_market_1"],question:"Which one-year inflation expectation?",add,period};
    if (future?.[1]==="next year" && (first==="bls_projection_total" ||
        second?.some?.(id=>id.startsWith("bls_projection_") || id.startsWith("spf_payroll_"))))
      return {ids:["spf_payroll_four","bls_projection_total"],question:"Four-quarters-ahead payroll forecast or BLS ten-year employment projection?",add,period};
    return {ids:Array.isArray(second) ? second : [first], compare:first==="@compare",
      question:Array.isArray(second) && first!=="@compare" ? first : undefined,
      rate:typeof second==="string" ? second : undefined,period,add};
  }

  return {match,measureChoice};
})();
