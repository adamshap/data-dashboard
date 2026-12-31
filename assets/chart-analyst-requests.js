"use strict";

// Second reading for requests the command grammar could not place. It restates
// an analyst's wording (question frames, shorthand names, date and growth-rate
// tails) as the plain commands the grammar already reads, with explicit series
// IDs. It runs only after the first reading fails, so requests that already
// work keep their behavior.
const ChartAnalystRequests=(()=>{
  // Names analysts use that are not catalog labels. Whole subjects only.
  // BEGIN generated analyst
  const ambiguousNames=new Set(["owners equivalent rent inflation","owners equivalent rent inflation","owners equivalent rent inflation","oer inflation","shelter inflation","shelter cost inflation","shelter price inflation"]);
  const aliases={
    "consumer_sentiment":"consumer sentiment | Michigan consumer sentiment | University of Michigan sentiment | UMich sentiment | Michigan sentiment | University of Michigan consumer sentiment | U Michigan sentiment | Michigan confidence",
    "consumer_expectations":"Michigan consumer expectations index | index of consumer expectations | UMich expectations index | Michigan expectations index",
    "exp_mich_1":"Michigan 1-year inflation expectations | UMich one-year inflation expectations | University of Michigan year-ahead inflation expectations | Michigan one-year inflation expectations | Michigan year-ahead inflation expectations | UMich 1-year inflation expectations",
    "exp_mich_5_10":"Michigan 5-10 year inflation expectations | UMich long-run inflation expectations | Michigan long-term inflation expectations | University of Michigan 5 to 10 year inflation expectations | Michigan long-run inflation expectations | UMich 5-10 year inflation expectations",
    "unemploy":"unemployment level | number of unemployed | number of unemployed persons | unemployed persons | unemployed | the unemployed | unemployed people | unemployed workers | number of people unemployed",
    "unrate":"UR | U-3 | U3 | U3 unemployment | U-3 unemployment | jobless rate | headline unemployment rate | U3 unemployment rate | U-3 unemployment rate | unemployment | unemployment rate | u rate | joblessness rate | headline unemployment",
    "civpart":"LFPR | participation rate | labor force participation | LFP | overall participation rate | LFP rate | labour force participation | civilian participation rate",
    "emratio":"EPOP | employment to population ratio | emp-pop ratio | employment rate | E/P ratio",
    "payems_change":"NFP | payroll growth | monthly payroll gains | payroll employment change | nonfarm payroll employment change | nonfarm payroll growth | change in nonfarm payrolls | payroll job growth | monthly payroll change | jobs added | monthly job gains | payroll gains",
    "icsa":"initial claims | initial jobless claims | weekly jobless claims | initial unemployment claims | new claims for unemployment insurance | jobless claims | weekly initial claims | initial UI claims | new unemployment claims | first time jobless claims",
    "ccsa":"continuing claims | continued claims | continuing jobless claims | insured unemployment | continuing UI claims | insured unemployment claims | ongoing unemployment claims | continued unemployment claims",
    "jtsjol":"JOLTS job openings | job vacancies | JOLTS openings | JOLTS vacancies | job openings | open jobs | vacancies | job opening level | unfilled job count",
    "jtsjor":"JOLTS job openings rate | JOLTS vacancy rate | job openings rate | JOLTS openings rate | vacancy rate JOLTS | job opening rate",
    "jtshil":"hires level | number of hires | JOLTS hires level | total hires | hires count | total nonfarm hires level",
    "jtshir":"hires rate | JOLTS hires rate | hiring rate from JOLTS | JOLTS hiring rate | hiring rate | rate of hires",
    "jtsqur":"quits rate | quit rate | JOLTS quit rate | JOLTS quits rate | rate of quits | quits share | worker quit rate",
    "housing_starts":"housing starts | total housing starts | new home construction starts | starts | house starts | home starts | new housing starts | residential starts | new home starts",
    "new_home_sales":"new home sales | new single-family home sales | sales of new homes",
    "housing_permits":"building permits | housing permits | residential building permits | permits | home permits | new home permits | house building permits",
    "manufacturing_production":"manufacturing production | manufacturing output | factory output | manufacturing IP | manufacturing industrial production | factory production",
    "industrial_production":"industrial production | IP | industrial production index | industrial output | IP index | ind prod | total industrial output | total industrial production",
    "real_gdp":"real GDP | real GDP growth | real gross domestic product | GDP | GDP growth | inflation adjusted GDP | GDP volume | real output GDP | real gdp",
    "real_pce":"real consumer spending | real PCE | real personal consumption expenditures | inflation-adjusted consumer spending | consumer spending | real consumption | inflation adjusted consumption | real personal consumption | real household consumption | real consumption spending",
    "real_disposable_income":"real disposable income | real disposable personal income | real DPI | inflation-adjusted disposable income | inflation adjusted disposable income",
    "cpi_shelter":"CPI shelter | CPI shelter inflation | shelter CPI inflation | shelter costs",
    "cpi_rent":"CPI rent | rent of primary residence | CPI rent of primary residence | rent inflation in the CPI | CPI rent inflation | rent inflation | CPI tenant rent",
    "cpi_oer":"OER | owners' equivalent rent | owners equivalent rent | CPI OER | CPI OER inflation | CPI owners' equivalent rent",
    "mortgage_rate_30y":"30-year mortgage rate | mortgage rates | 30-year fixed mortgage rate | 30-year fixed | Freddie Mac 30-year mortgage rate | mortgage rate | 30y mortgage rate | 30 year mortgage rate | 30yr mortgage | 30y fixed mortgage | thirty year mortgage rate | 30 yr home loan rate",
    "cpi":"consumer price index | CPI inflation | headline CPI inflation | CPI-U | all items CPI | CPI | headline CPI | headline consumer prices | all urban consumer price index",
    "iorb":"IORB | interest on reserve balances | interest rate on reserve balances | interest on reserves | reserve balance interest rate | interest rate on reserves",
    "headline":"PCE price index | PCE deflator | PCE inflation | headline PCE inflation | headline PCE prices | PCE prices | headline PCE | headline consumption inflation | personal consumption prices | headline pce",
    "SP500":"S&P 500 | the S&P | SPX | S&P 500 index | stocks | S&P | stock prices | equities",
    "supply_headline_pce":"supply-driven PCE inflation | supply-driven inflation | supply-driven contribution to PCE inflation | supply driven contribution to inflation",
    "median_cpi":"Cleveland Fed median CPI | median CPI inflation | Cleveland median CPI",
    "core":"core PCE prices | PCE ex food and energy | PCE excluding food and energy | core PCE price index | Fed preferred core inflation measure | Fed preferred inflation measure | Fed preferred core inflation gauge | Fed preferred inflation gauge | core PCE | core PCE inflation | core personal consumption expenditures inflation | core personal consumption prices | core pce | core consumption inflation",
    "core_cpi":"core CPI inflation | CPI ex food and energy | CPI less food and energy | CPI excluding food and energy | core consumer price index | core CPI | underlying CPI | core cpi inflation | core consumer prices",
    "NASDAQCOM":"Nasdaq | Nasdaq Composite | Nasdaq Composite index",
    "RUT":"Russell 2000 | small-cap stocks | Russell 2000 index | small caps",
    "u6rate":"U-6 | U6 | U6 unemployment | U-6 unemployment rate | U6 unemployment rate | underemployment rate | broad unemployment | U-6 unemployment",
    "demand_headline_pce":"demand-driven PCE inflation | demand-driven inflation | demand-driven contribution to PCE inflation | demand driven contribution to inflation",
    "dprime":"prime rate | bank prime loan rate | prime lending rate | prime loan rate | US prime rate",
    "ces0500000003":"AHE | average hourly earnings | average hourly earnings of all private employees | hourly earnings | average hourly earnings growth | wage growth from the payroll survey | private hourly pay | average hourly pay | private sector hourly earnings | hourly earnings all employees",
    "jtsqul":"quits level | number of quits | JOLTS quits level | total quits | quits count | total nonfarm quits level",
    "cpi_detail_setb01":"CPI gasoline | gasoline CPI | CPI gas | gas CPI | CPI gasoline prices | gas prices in the CPI | gasoline prices in the CPI | CPI gasoline inflation",
    "uempmed":"median duration of unemployment | median weeks unemployed | median unemployment duration",
    "federal_deficit_gdp":"deficit to GDP | deficit as a share of GDP | federal deficit as a percent of GDP | deficit-to-GDP ratio | federal deficit to GDP | deficit as a percent of GDP",
    "housing":"PCE housing inflation | housing PCE prices | PCE housing services inflation | PCE housing prices | housing PCE inflation | PCE housing | PCE housing services",
    "food":"PCE food inflation | food PCE prices | PCE food prices | food PCE inflation | PCE food",
    "services":"PCE services prices | services PCE | PCE services inflation | services PCE inflation | services PCE prices",
    "trimmed":"trimmed mean PCE | Dallas trimmed mean PCE | Dallas Fed trimmed mean PCE | trimmed mean PCE inflation | Dallas trimmed mean",
    "median_pce":"Cleveland Fed median PCE | median PCE inflation",
    "cyclical_pce":"SF Fed cyclical inflation | cyclical inflation | cyclical core PCE inflation",
    "acyclical_pce":"SF Fed acyclical inflation | acyclical inflation | acyclical core PCE inflation",
    "goods":"PCE goods prices | goods PCE | PCE goods inflation | goods PCE inflation | goods PCE prices",
    "core_goods":"PCE core goods | core goods PCE prices | PCE core goods prices | PCE core goods inflation | core goods PCE inflation",
    "core_services":"PCE core services | core services PCE prices | PCE core services prices | PCE core services inflation | core services PCE inflation",
    "pce_nonhousing_services":"supercore PCE | PCE supercore | core services ex housing PCE | PCE core services ex housing | PCE services ex energy and housing | non-housing core services PCE | nonhousing core services PCE | core services excluding housing",
    "durables":"durable goods PCE inflation | PCE durables prices | durables PCE inflation | PCE durable goods prices | durable goods PCE prices | PCE durables inflation",
    "nondurables":"nondurable goods PCE inflation | PCE nondurables prices | nondurables PCE inflation | PCE nondurable goods prices | nondurable goods PCE prices",
    "energy":"PCE energy inflation | energy PCE prices | PCE energy prices | energy PCE inflation | PCE energy",
    "health":"PCE health care inflation | health care PCE prices | PCE health care prices | health care PCE inflation | PCE health care",
    "market":"market-based PCE inflation | market-based PCE prices | market based PCE price index",
    "market_core":"market-based core PCE | market-based core PCE inflation | core market-based PCE",
    "mct":"multivariate core trend | MCT inflation | NY Fed MCT | MCT | New York Fed multivariate core trend | multivariate core trend inflation",
    "cpi_food":"CPI food inflation | food inflation in the CPI | food CPI inflation | food inflation",
    "cpi_energy":"CPI energy inflation | energy CPI inflation | energy inflation in the CPI | energy inflation",
    "cpi_core_goods":"CPI core goods | core goods CPI inflation | CPI commodities less food and energy | CPI core goods inflation | CPI core commodities | core commodities CPI",
    "cpi_services_ex_energy":"CPI core services | core services CPI | CPI services less energy | CPI services ex energy | CPI core services inflation | core services CPI inflation | CPI services less energy services",
    "cpi_ex_shelter":"CPI excluding shelter | CPI less shelter | CPI ex-shelter | CPI all items less shelter",
    "trimmed_cpi":"trimmed mean CPI | Cleveland trimmed mean CPI | Cleveland Fed trimmed mean CPI | 16 percent trimmed mean CPI | trimmed-mean CPI inflation",
    "sticky_cpi":"sticky CPI | sticky price CPI | Atlanta Fed sticky price CPI | sticky CPI inflation",
    "flexible_cpi":"flexible CPI | flexible price CPI | Atlanta Fed flexible CPI | Atlanta Fed flexible price CPI | flexible CPI inflation",
    "core_sticky_cpi":"core sticky CPI | core sticky price CPI | Atlanta Fed core sticky CPI",
    "cpi_detail_seta02":"used car CPI | used cars CPI | CPI used cars | used car prices in the CPI | used vehicle CPI | used vehicles CPI | CPI used vehicles | used car prices CPI | used car inflation",
    "cpi_detail_seta01":"new vehicle CPI | new car CPI | new cars CPI | CPI new cars | new car prices in the CPI | new vehicle prices CPI | new car prices CPI | new car inflation",
    "cpi_detail_setg01":"airfare CPI | airfares CPI | CPI airfares | CPI airfare | air fares in the CPI | airfares in the CPI | airline fares in the CPI | airfare inflation",
    "cpi_detail_sefh":"egg prices CPI | egg CPI | CPI egg prices | egg prices in the CPI | egg prices",
    "cpi_detail_sefv":"restaurant prices CPI | CPI restaurant prices | CPI food away from home inflation | food away from home inflation | restaurant inflation | CPI restaurants",
    "cpi_detail_saf11":"grocery prices CPI | CPI grocery prices | grocery inflation | CPI groceries | grocery prices | food at home inflation | CPI food at home inflation",
    "cpi_detail_sete":"auto insurance CPI | car insurance CPI | CPI auto insurance | CPI car insurance | motor vehicle insurance inflation | auto insurance inflation | car insurance inflation",
    "treasury_6m":"6-month treasury bill | 6 month t bill | 6 month treasury bill yield",
    "cpi_detail_sam":"CPI health care | CPI healthcare | health care CPI",
    "cpi_detail_sam2":"medical services inflation CPI | CPI medical services | medical services CPI | CPI medical care services inflation | medical care services inflation",
    "cpi_detail_saa":"apparel prices CPI | clothing CPI | CPI clothing | CPI apparel prices | apparel inflation | clothing prices CPI",
    "cpi_detail_sehf01":"electricity prices CPI | CPI electricity prices | electricity inflation | electricity prices in the CPI",
    "cpi_detail_sas4":"transportation services inflation | CPI transportation services inflation",
    "cpi_detail_sehb":"hotel prices CPI | CPI hotel prices | CPI hotels | hotel CPI | lodging CPI | CPI lodging | hotel prices in the CPI",
    "cpi_detail_semd01":"hospital services inflation | CPI hospital services inflation | hospital CPI | CPI hospitals",
    "cpi_detail_seeb01":"CPI college tuition | college tuition CPI | CPI tuition | tuition CPI | college tuition inflation",
    "cpi_detail_sefp01":"coffee prices CPI | CPI coffee prices | coffee prices in the CPI",
    "cpi_detail_sefc":"CPI beef | beef CPI | beef prices CPI | CPI beef prices | beef prices in the CPI",
    "ppi":"PPI final demand | producer prices | producer price inflation | headline PPI | producer price index | PPI inflation | final demand PPI | producer prices final demand",
    "ppi_core":"core PPI | PPI ex food, energy and trade services | PPI ex food energy and trade | PPI excluding food, energy and trade services | core producer prices | core PPI inflation | PPI ex food energy and trade services | core PPI excluding trade services | PPI less food energy and trade services | producer prices ex food energy and trade",
    "import_prices":"import price inflation | import price index | import prices",
    "import_nonfuel":"nonfuel import prices | import prices ex fuel | non-fuel import prices | import prices excluding fuel | import prices ex fuels | nonfuel import price index",
    "export_prices":"export price index",
    "gdp_prices":"GDP deflator | GDP deflator inflation | GDP price deflator | GDP price inflation",
    "zillow_zori":"Zillow rent index | ZORI | Zillow rents | Zillow observed rents | Zillow rent",
    "exp_ny_1":"NY Fed 1-year inflation expectations | NY Fed SCE one-year inflation expectations | SCE 1-year ahead inflation expectations | NY Fed one-year inflation expectations | SCE one-year inflation expectations | New York Fed 1-year inflation expectations",
    "exp_ny_3":"NY Fed 3-year inflation expectations | SCE three-year inflation expectations | NY Fed SCE 3-year ahead inflation expectations | NY Fed three-year inflation expectations | New York Fed 3-year inflation expectations",
    "exp_ny_5":"NY Fed 5-year inflation expectations | SCE five-year inflation expectations",
    "exp_market_5":"5y breakeven inflation | five-year TIPS breakeven | 5-year breakeven inflation rate | 5-year TIPS breakeven | 5y breakeven | five-year breakeven | 5-year breakeven inflation",
    "exp_market_10":"10y breakeven inflation | ten-year TIPS breakeven | 10-year breakeven inflation rate | 10-year TIPS breakeven | 10y breakeven | ten-year breakeven | 10-year breakeven inflation",
    "exp_market_5_5":"5y5y forward | 5y5y breakeven | five-year five-year forward inflation | 5-year, 5-year forward inflation expectation rate | 5y5y | 5y5y forward inflation | 5y5y forward breakeven | five-year forward breakeven",
    "exp_spf_cpi_10":"SPF 10-year CPI inflation expectations | SPF long-run CPI forecast | Survey of Professional Forecasters 10-year CPI | SPF 10-year CPI",
    "exp_cleveland_10":"Cleveland Fed 10-year inflation expectations | Cleveland Fed ten-year expected inflation | Cleveland Fed 10-year expected inflation",
    "exp_bie":"Atlanta Fed business inflation expectations | business inflation expectations | Atlanta Fed BIE | BIE",
    "uspriv_change":"private payrolls | private payroll growth | private sector job gains | change in private payrolls | private-sector payroll gains | private job growth",
    "usgovt_change":"government payrolls | government job gains | change in government employment | government job growth",
    "manemp_change":"manufacturing payrolls | manufacturing job gains | change in manufacturing employment | factory job growth | factory payrolls | manufacturing job growth",
    "uscons_change":"construction payrolls | construction job gains | change in construction employment | construction job growth",
    "uslah_change":"leisure and hospitality payrolls | leisure and hospitality job gains | change in leisure and hospitality employment | leisure and hospitality job growth",
    "temphelps_change":"temp help payrolls | temporary help employment change | temp help job gains | temp help employment change | temporary help job gains",
    "ces6562000001_change":"health care job gains | health care and social assistance payrolls change | change in health care employment | health care payroll gains | health care job growth",
    "ustrade_change":"retail trade payrolls | retail job gains | change in retail employment | retail payrolls | retail job growth",
    "ce16ov_change":"household survey employment change | household employment change | change in household survey employment | household survey job gains",
    "lns11300060":"prime-age participation rate | prime age LFPR | prime-age labor force participation | 25-54 participation rate | prime-age LFPR | prime-age labor force participation rate | prime age participation",
    "lns12300060":"prime-age EPOP | prime age employment-population ratio | prime-age employment rate | 25-54 EPOP | prime-age employment to population ratio | prime age EPOP",
    "lns11300002":"women's labor force participation rate | female LFPR | LFPR for women | participation rate of women | female labor force participation | women's participation rate | female participation rate",
    "lns11300001":"men's labor force participation rate | male LFPR | LFPR for men | participation rate of men | male labor force participation | men's participation rate | male participation rate",
    "lns14000006":"Black unemployment rate | unemployment rate for Black workers | African American unemployment rate | Black unemployment",
    "lns14000009":"Hispanic unemployment rate | unemployment rate for Hispanic workers | Latino unemployment rate | Hispanic unemployment",
    "lns14000003":"white unemployment rate | unemployment rate for white workers | white unemployment",
    "lns14000002":"women's unemployment rate | female unemployment rate | unemployment rate for women",
    "lns14000001":"men's unemployment rate | male unemployment rate | unemployment rate for men",
    "lns14000012":"teen unemployment rate | teenage unemployment rate | unemployment rate 16-19 | teen unemployment",
    "lns14024887":"youth unemployment rate | unemployment rate ages 16-24 | 16-24 unemployment rate | youth unemployment",
    "lns14000060":"prime-age unemployment rate | unemployment rate 25-54 | prime age unemployment | 25-54 unemployment rate",
    "lns14032183":"Asian unemployment rate | unemployment rate for Asian workers",
    "lnu04073395":"foreign-born unemployment rate | unemployment rate for foreign born workers | immigrant unemployment rate | foreign born unemployment",
    "lnu04073413":"native-born unemployment rate | unemployment rate for native born workers | native born unemployment",
    "lnu04049526":"veteran unemployment rate | unemployment rate for veterans | veterans unemployment rate",
    "family_lfpr_mothers":"labor force participation of mothers | LFPR of mothers | participation rate for mothers with children under 18 | mothers' labor force participation rate",
    "jtsldr":"layoffs rate | JOLTS layoffs rate | layoffs and discharges rate | layoff rate",
    "jtsldl":"layoffs level | number of layoffs | JOLTS layoffs and discharges level | JOLTS layoffs level | total layoffs | layoffs count | layoffs and discharges level",
    "vacancy_unemployment":"vacancies per unemployed | V/U | job openings per unemployed person | vacancy-to-unemployment ratio | openings to unemployed ratio | vacancies per unemployed worker | job openings per unemployed worker | vacancy to unemployment ratio",
    "ahetpi":"average hourly earnings of production and nonsupervisory workers | AHE production and nonsupervisory | hourly earnings for production workers | production and nonsupervisory AHE | average hourly earnings for production and nonsupervisory employees",
    "eciwag":"ECI wages and salaries | employment cost index wages | ECI private wages | ECI wages and salaries private industry | ECI wages | employment cost index wages and salaries",
    "ecicom":"ECI total compensation | employment cost index compensation | ECI compensation | employment cost index total compensation | ECI",
    "real_ces0500000003":"real average hourly earnings | real AHE | inflation-adjusted hourly earnings | real hourly earnings | real wages",
    "ulcnfb":"unit labor costs | ULC | nonfarm business unit labor costs | nonfarm unit labor costs",
    "compnfb":"compensation per hour | hourly compensation nonfarm business | nonfarm business hourly compensation | nonfarm compensation per hour",
    "leu0252881500q":"median usual weekly earnings | median weekly earnings | median weekly earnings of full-time workers | usual weekly earnings",
    "awhaetp":"average weekly hours | the workweek | average weekly hours of all private employees | average workweek | workweek",
    "awhman":"manufacturing workweek | average weekly hours in manufacturing | factory workweek | manufacturing average weekly hours",
    "awhi":"aggregate weekly hours index | aggregate hours | index of aggregate weekly hours | aggregate weekly hours",
    "sahmrealtime":"Sahm rule | Sahm rule indicator | real-time Sahm rule | Sahm rule recession indicator | real time Sahm rule | Sahm recession indicator",
    "uempmean":"average duration of unemployment | mean weeks unemployed | average weeks unemployed | mean duration of unemployment | average unemployment duration",
    "uemp27ov":"number unemployed 27 weeks or more | long-term unemployment level | number of long-term unemployed | unemployed 27 weeks and over",
    "lns12032194":"part time for economic reasons | involuntary part-time employment | PTER | involuntary part-time workers | involuntary part time | part-time for economic reasons",
    "clf16ov":"civilian labor force | labor force level | size of the labor force | the labor force",
    "lns17100000_rate":"job finding rate | job-finding rate | unemployment to employment transition rate | U to E rate | UE rate | U-to-E transition rate",
    "lns17400000_rate":"job separation rate from CPS flows | employment to unemployment transition rate | E to U rate | EU rate | E-to-U transition rate",
    "nrou":"CBO full employment jobless rate | natural rate of unemployment | NAIRU | CBO natural rate of unemployment | noncyclical rate of unemployment | CBO NAIRU | u-star",
    "unemployment_gap":"unemployment gap | unemployment rate minus NAIRU | unemployment gap versus CBO natural rate | unemployment rate minus the natural rate",
    "job_postings_indeed":"Indeed job postings | Indeed job postings index | Indeed postings | Indeed postings index",
    "prs85006173":"labor share | nonfarm business labor share | labor's share of income | labor share of income",
    "nominal_gdp":"nominal GDP | current-dollar GDP | nominal GDP growth | GDP in current dollars | current dollar GDP | nominal gross domestic product | NGDP | nom gdp",
    "real_gdi":"real GDI | gross domestic income | real gross domestic income | GDI | inflation adjusted GDI | gross domestic income in real terms",
    "real_private_final":"final sales to private domestic purchasers | real final sales to private domestic purchasers | private domestic final purchases | PDFP | real PDFP | real private domestic final purchases",
    "real_final_sales":"real final sales of domestic product | final sales of domestic product | real final sales",
    "output_gap":"output gap | CBO output gap | GDP gap",
    "gdpnow_atlanta":"GDPNow | Atlanta Fed GDPNow | Atlanta Fed GDP nowcast | Atlanta Fed nowcast",
    "gdpnow_ny":"NY Fed nowcast | New York Fed staff nowcast | NY Fed GDP nowcast | New York Fed nowcast | NY Fed staff nowcast",
    "cfnai":"CFNAI | Chicago Fed national activity index",
    "nominal_pce":"nominal consumer spending | nominal PCE | consumer spending in current dollars | nominal personal consumption expenditures | current-dollar consumer spending",
    "real_goods":"real goods spending | real PCE goods | real consumer spending on goods | real goods consumption",
    "real_services":"real services spending | real PCE services | real consumer spending on services | real services consumption",
    "real_durables":"real durable goods spending | real PCE durables | real consumer spending on durable goods | real durables spending | real PCE durable goods",
    "real_retail":"real retail sales | inflation-adjusted retail sales | inflation adjusted retail sales | real retail and food services sales | real retail spending | retail sales in real terms | real retail",
    "nominal_retail":"nominal retail sales | retail and food services sales | advance retail sales | retail sales in current dollars | retail sales nominal | current dollar retail sales",
    "real_income":"real personal income | inflation-adjusted personal income",
    "real_income_ex_transfers":"real personal income ex transfers | real personal income excluding transfer receipts | real income less transfers | real personal income less transfers | real personal income excluding transfers | real personal income less transfer payments",
    "personal_saving_rate":"personal saving rate | saving rate | household saving rate | savings rate | personal savings rate",
    "real_residential":"real residential investment | residential fixed investment | real residential fixed investment | residential investment | real housing investment | real private residential investment | residential investment in real terms | real residential construction investment",
    "housing_completions":"housing completions | completed housing units",
    "redfin_existing_home_sales":"existing home sales | sales of existing homes | existing-home sales",
    "fhfa_house_prices":"FHFA house price index | FHFA home prices | house prices | home prices | FHFA purchase-only index | FHFA house prices | FHFA home price index",
    "real_business":"business fixed investment | real nonresidential fixed investment | real business investment | capex | business investment | real business fixed investment | nonresidential fixed investment",
    "real_equipment":"equipment investment | real equipment investment | business equipment spending | real business equipment investment | equipment investment in real terms | real nonresidential equipment investment",
    "real_structures":"structures investment | real nonresidential structures investment | business structures investment | real structures investment | nonresidential structures investment",
    "real_intellectual":"intellectual property investment | real IPP investment | investment in intellectual property products | IPP investment | real intellectual property investment",
    "real_inventory_investment":"inventory investment | change in private inventories | real change in private inventories | real inventory investment",
    "capacity_utilization":"capacity utilization | capacity utilization rate | total capacity utilization | cap u | capacity utilisation | cap utilization | capacity use | industrial capacity utilization",
    "capacity_manufacturing":"manufacturing capacity utilization | capacity utilization in manufacturing | factory capacity utilization | manufacturing capacity use | capacity utilisation manufacturing",
    "nominal_durable_orders":"durable goods orders | new orders for durable goods | durables orders | durable orders",
    "nominal_core_capital_orders":"core capital goods orders | nondefense capital goods orders ex aircraft | core capex orders | core capital goods new orders",
    "nominal_core_capital_shipments":"core capital goods shipments | nondefense capital goods shipments ex aircraft",
    "productivity_nonfarm":"productivity | nonfarm business productivity | output per hour | nonfarm productivity growth | nonfarm productivity | productivity growth | nonfarm output per hour | OPHNFB | nonfarm labor productivity | nonfarm business output per hour | output per hr",
    "tfp":"total factor productivity | TFP",
    "real_government":"real government spending | government consumption and investment | real government purchases | government consumption expenditures and gross investment | real government consumption and investment",
    "real_federal":"real federal spending | real federal government purchases | federal consumption and investment | real federal purchases",
    "real_state_local":"real state and local spending | state and local government purchases | real state and local government purchases | real state and local purchases",
    "real_exports":"real exports | exports of goods and services | real exports of goods and services | exports",
    "real_imports":"real imports | imports of goods and services | real imports of goods and services",
    "real_net_exports":"real net exports | net exports | net exports of goods and services",
    "gscpi":"global supply chain pressure index | GSCPI | NY Fed supply chain pressure index | supply chain pressures | supply chain pressure index",
    "epu":"economic policy uncertainty | policy uncertainty index | EPU index | economic policy uncertainty index | EPU | policy uncertainty",
    "business_conditions":"Philly Fed manufacturing index | Philadelphia Fed current general activity | Philly Fed index | Philadelphia Fed manufacturing index | Philly Fed",
    "news_sentiment":"news sentiment index | SF Fed news sentiment | daily news sentiment | news sentiment",
    "effective_fed_funds":"fed funds rate | federal funds rate | effective fed funds rate | FFR | EFFR | policy rate | fed funds | funds rate | effective fed funds | effective federal funds rate",
    "fed_funds_upper":"fed funds target upper bound | upper bound of the fed funds target range | top of the fed funds target range | fed funds upper bound | upper bound of the target range",
    "sofr":"SOFR | secured overnight financing rate | overnight secured financing rate | SOFR rate",
    "treasury_3m":"3-month Treasury yield | 3-month T-bill rate | three-month Treasury bill yield | 3m Treasury | 3-month bill rate | 3-month T-bill yield | 3-month yield",
    "treasury_1y":"1-year Treasury yield | one-year Treasury yield | 1y Treasury | 1-year yield",
    "treasury_2y":"2-year Treasury yield | 2-year yield | two-year Treasury yield | 2y Treasury | 2-year note yield | 2y yield | two-year yield | 2 year treasury yield | 2-year Treasury rate | two year Treasury yield | 2 yr treasury | 2-year government bond yield",
    "treasury_5y":"5-year Treasury yield | five-year Treasury yield | 5y Treasury | 5-year yield | 5-year note yield | 5y yield | 5 year Treasury yield | 5y treasury | five year treasury rate | 5 yr government bond yield",
    "treasury_10y":"10-year Treasury yield | 10-year yield | ten-year Treasury yield | 10y Treasury | 10-year note yield | 10y yield | ten-year yield | 10-year Treasury | 10 year treasury yield | 10-year Treasury rate | ten year Treasury yield | 10 yr treasury | 10-year government bond yield",
    "treasury_30y":"30-year Treasury yield | 30-year bond yield | long bond yield | 30y Treasury | 30-year yield | 30y yield | 30 year Treasury yield | 30y treasury | thirty year treasury rate | 30 yr government bond yield",
    "treasury_real_10y":"10-year real yield | 10-year TIPS yield | ten-year real Treasury yield | 10y real yield | 10y TIPS yield | 10-year real rate",
    "treasury_real_5y":"5-year real yield | 5-year TIPS yield | five-year real Treasury yield | 5y real yield | 5y TIPS yield",
    "treasury_10y_2y":"2s10s | 10-year minus 2-year spread | 2s10s spread | 10y-2y spread | yield curve slope 10-year minus 2-year | 2-10 spread | 2s10s curve | 10-year minus 2-year | 10y minus 2y | 2y10y spread | yield curve",
    "treasury_10y_3m":"10-year minus 3-month spread | 3m10y spread | 10y-3m spread | yield curve 10-year minus 3-month | 3m10y | 10-year minus 3-month | 10y minus 3m",
    "treasury_term_premium_10y":"10-year term premium | ACM term premium | term premium on the 10-year Treasury | term premium | 10y term premium",
    "mortgage_rate_15y":"15-year mortgage rate | 15-year fixed mortgage rate | 15-year fixed | 15y mortgage rate",
    "rstar_ny_fed":"HLW r-star | Holston-Laubach-Williams r-star",
    "=r-star":"neutral rate of interest | natural rate of interest | neutral real rate | neutral rate | neutral real interest rate | rstar | r star | r*",
    "=labor productivity":"labor productivity",
    "sf_fed_proxy_funds_rate":"proxy funds rate | SF Fed proxy funds rate | proxy fed funds rate | proxy rate",
    "nfci":"NFCI | Chicago Fed financial conditions index | national financial conditions index | financial conditions | Chicago Fed NFCI | financial conditions index | Chicago Fed financial conditions | Chicago financial conditions | national financial conditions",
    "excess_bond_premium":"excess bond premium | EBP | Gilchrist-Zakrajsek excess bond premium | GZ excess bond premium | bond premium | bond risk premium | excess bond premia | bond premia | GZ premium | GZ EBP | Gilchrist Zakrajsek premium",
    "gz_credit_spread":"GZ credit spread | Gilchrist-Zakrajsek credit spread | corporate credit spread | GZ spread | credit spreads",
    "ofr_financial_stress":"OFR financial stress index | financial stress index | OFR FSI | financial stress",
    "fci_growth":"FCI-G | financial conditions impulse on growth | Fed financial conditions impulse | FCI G",
    "shiller_cape":"SandP 500 CAPE | Shiller CAPE | CAPE ratio | cyclically adjusted P/E | Shiller P/E | CAPE | cyclically adjusted price-earnings ratio | Shiller PE",
    "walcl":"Fed balance sheet | Federal Reserve total assets | size of the Fed's balance sheet | Fed total assets | Fed's balance sheet | Federal Reserve balance sheet",
    "wresbal":"reserve balances | bank reserves at the Fed | reserve balances with Federal Reserve Banks | bank reserves | reserves",
    "rrpontsyd":"ON RRP | overnight reverse repo | overnight reverse repo facility usage | ON RRP balances | ON RRP usage | reverse repo facility | overnight reverse repo facility",
    "wshotsl":"Fed Treasury holdings | Federal Reserve holdings of Treasuries | Fed holdings of Treasury securities | Fed holdings of Treasuries | Fed's Treasury holdings",
    "wshomcb":"Fed MBS holdings | Federal Reserve holdings of mortgage-backed securities | Fed holdings of MBS | Fed's MBS holdings | Fed holdings of mortgage-backed securities",
    "m2sl":"M2 | M2 money supply | M2 money stock | money supply | broad money M2 | M2 stock | M2 monetary aggregate | broad money stock",
    "bogmbase":"monetary base",
    "totalsl":"consumer credit | total consumer credit | consumer credit outstanding | consumer borrowing | household consumer credit | total outstanding consumer credit",
    "revolsl":"revolving consumer credit | revolving credit | credit card debt outstanding | credit card debt | revolving credit outstanding | revolving household credit | total revolving consumer credit",
    "busloans":"C&I loans | commercial and industrial loans | business loans at commercial banks | C and I loans | business loans | bank C and I loans | commercial industrial bank loans | commercial and industrial bank loans",
    "loaninv":"bank credit | bank credit at all commercial banks | total bank credit",
    "creacbm027sbog":"commercial real estate loans | CRE loans | CRE loans at commercial banks | commercial real estate loans at commercial banks | CRE lending",
    "credit_card_delinquency":"credit card delinquency rate | credit card delinquencies | delinquency rate on credit card loans | credit card loan delinquency | commercial bank credit card delinquency | delinquent credit card loans rate",
    "comprnfb":"real compensation | real hourly compensation | real compensation per hour",
    "lns14027662":"college graduate unemployment rate | college graduate unemployment | college grad unemployment | unemployment college graduates | unemployment rate for college graduates | unemployment for college graduates | unemployment of college graduates | college educated unemployment rate",
    "fl152090005":"household net worth | household and nonprofit net worth | household wealth | net worth of households",
    "dfa_top1_share":"top 1% wealth share | share of wealth held by the top 1% | wealth share of the top 1 percent | top 1 percent wealth share | top 1% share of wealth",
    "dfa_bottom50_share":"bottom 50% wealth share | share of wealth held by the bottom 50% | wealth share of the bottom half | bottom 50 percent wealth share | bottom half wealth share",
    "corporate_profits":"corporate profits | corporate profits from current production | economic profits | profits",
    "dtwexbgs":"the dollar | broad dollar index | trade-weighted dollar | nominal broad dollar index | dollar index | dollar | broad dollar | trade weighted dollar index",
    "rtwexbgs":"real broad dollar index | real trade-weighted dollar | real dollar index | real broad dollar | real dollar",
    "dexuseu":"euro exchange rate | EUR/USD | dollars per euro | euro-dollar exchange rate | EURUSD | euro | euro dollar exchange rate",
    "dexjpus":"yen exchange rate | USD/JPY | yen per dollar | dollar-yen | USDJPY | yen | dollar yen exchange rate",
    "dexchus":"yuan exchange rate | USD/CNY | yuan per dollar | renminbi exchange rate | USDCNY | yuan | renminbi",
    "commodity_wti":"WTI | oil prices | WTI crude | crude oil prices | WTI oil price | West Texas Intermediate | oil | crude oil | WTI crude oil price | price of oil | US crude prices | crude prices | WTI crude oil",
    "commodity_brent":"Brent | Brent crude | Brent oil price | Brent crude oil | Brent crude price",
    "commodity_natural_gas":"natural gas prices | Henry Hub | Henry Hub natural gas | nat gas prices | natural gas | nat gas | Henry Hub natural gas price",
    "commodity_gold":"gold | gold prices | price of gold | gold price",
    "commodity_copper":"copper | copper prices | price of copper | copper price",
    "commodity_silver":"silver | silver prices | price of silver | silver price",
    "commodity_wheat":"wheat prices | wheat | price of wheat | wheat price",
    "commodity_corn":"corn prices | corn | price of corn | corn price",
    "commodity_soybeans":"soybean prices | soybeans | soybean price | price of soybeans",
    "commodity_index_all":"commodity price index | commodity prices | overall commodity prices | commodities",
    "bopgstb":"trade balance | trade deficit | U.S. trade balance | goods and services trade balance | trade gap",
    "current_account":"current account balance | current account | current account deficit",
    "federal_receipts":"federal receipts | federal revenue | federal revenues | federal tax receipts | federal tax revenue | government revenue | tax revenue | tax revenues | tax receipts | tax collections",
    "federal_outlays":"federal outlays | federal spending | federal government outlays | federal government spending",
    "federal_deficit":"federal deficit | budget deficit | federal budget deficit | the deficit",
    "federal_tariffs":"customs duties | tariff revenue | tariff receipts | customs revenue | tariff revenues | customs duties receipts",
    "federal_net_interest":"net interest outlays | federal net interest | federal interest costs | net interest spending | net interest | interest costs | federal interest payments | interest payments on the debt | interest on the debt | interest on the national debt | interest payments on the national debt | interest payments on the federal debt",
    "federal_individual_tax":"individual income tax receipts | individual income taxes | personal income tax revenue | individual income tax revenue",
    "federal_corporate_tax":"corporate income tax receipts | corporate tax revenue | corporate income taxes | corporate tax receipts | corporate income tax revenue",
    "federal_defense_outlays":"defense outlays | national defense spending | defense spending | national defense outlays",
    "federal_social_security_outlays":"Social Security outlays | Social Security spending",
    "federal_medicare_outlays":"Medicare outlays | Medicare spending",
    "federal_debt_public":"debt held by the public | federal debt held by the public | publicly held federal debt | publicly held debt",
    "federal_debt_gross":"gross federal debt | total federal debt | national debt | federal debt",
    "federal_debt_public_gdp":"debt to GDP | debt-to-GDP ratio | federal debt held by the public as a share of GDP | debt held by the public as a percent of GDP | debt to GDP ratio | federal debt to GDP | debt as a share of GDP",
    "federal_receipts_gdp":"federal receipts as a share of GDP | revenue to GDP | federal revenue as a percent of GDP | federal revenue as a share of GDP | receipts to GDP",
    "federal_outlays_gdp":"federal outlays as a share of GDP | federal spending as a percent of GDP | outlays to GDP | federal spending as a share of GDP | spending to GDP",
    "federal_net_interest_gdp":"net interest as a share of GDP | federal net interest to GDP | interest costs as a percent of GDP | net interest to GDP | net interest as a percent of GDP",
    "federal_debt_limit":"debt limit | debt ceiling | statutory debt limit",
    "treasury_debt_bills_total":"Treasury bills outstanding | T-bills outstanding | outstanding Treasury bills | T-bills | bills outstanding",
    "household_income_gini":"gini coefficient | gini index | income gini | gini",
    "payems":"total nonfarm employment | payroll employment | payrolls level | total payroll jobs | nonfarm jobs | nonfarm payrolls level",
    "nonrevsl":"nonrevolving consumer credit | non revolving credit outstanding | nonrevolving household credit | total nonrevolving consumer credit",
    "realln":"real estate loans at commercial banks | bank real estate loans | commercial bank real estate lending | real estate bank loans",
    "rrptmtsyd":"term reverse repo | term reverse repurchase agreement",
    "federal_debt_historical":"historical national debt | historical federal debt",
  };
  // END generated analyst
  const numberWords={one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,twelve:12,fifteen:15,twenty:20,thirty:30};
  const numberWord=Object.keys(numberWords).join("|");
  // Match adjacent transpositions only in the relevant grammatical position.
  // An arbitrary series name is never rewritten as a command by index.correct.
  const spellings=new Map();
  function spelling(word) {
    if (spellings.has(word)) return spellings.get(word);
    const forms=new Set([word]);
    for (let i=0;i<word.length-1;i++)
      forms.add(word.slice(0,i)+word[i+1]+word[i]+word.slice(i+2));
    spellings.set(word,"(?:"+[...forms].join("|")+")");
    return spellings.get(word);
  }
  const framePattern=pattern=>new RegExp(pattern.source.replace(
    /\b(?:please|latest|history|lately|trending|evolved|include|starting|onward|change|compare|against|together)\b/g,spelling),pattern.flags);
  const expansions=[
    // Within series names these are units and nouns, never verbs.
    ...["percent","number","current"].map(word=>[new RegExp("\\b"+spelling(word)+"\\b","g"),word]),
    [/[’‘`]/g,"'"],[/[–—−]/g,"-"],[/'s\b/g,""],[/&/g," and "],[/%/g," percent "],[/\bper cent\b/g,"percent"],
    [/\bu\.? ?s\.?(?= |$)|\bunited states\b|\bamerican?\b/g," "],
    [/\bpersonal consumption expenditures?\b/g,"pce"],[/\bconsumer price index\b/g,"cpi"],[/\bproducer price index\b/g,"ppi"],
    [/\bgross domestic product\b/g,"gdp"],[/\bgross domestic income\b/g,"gdi"],
    [/\blfpr?\b/g,"labor force participation rate"],[/\blabou?r force participation(?! rate)\b/g,"labor force participation rate"],
    [/\bepop\b|\bemp-pop\b|\bemployment[- ]to[- ]population\b|\bemployment[- ]population\b/g,"employment population"],
    [/\b(?:unemployment|unemployed|u)[- ]to[- ](?:employment|employed|e)\b|\bue\b|\bu-e\b/g,"uetransition"],
    [/\b(?:employment|employed|e)[- ]to[- ](?:unemployment|unemployed|u)\b|\beu\b|\be-u\b/g,"eutransition"],
    [/\bjobless\b/g,"unemployment"],[/\bnfp\b/g,"nonfarm payrolls"],[/\bnon-farm\b/g,"nonfarm"],[/\bahe\b/g,"average hourly earnings"],
    [/\beci\b/g,"employment cost index"],[/\bffr\b|\beffr\b/g,"federal funds rate"],[/\bfed funds\b/g,"federal funds"],
    [/\bt-?bills?\b/g,"treasury bill"],[/\busts?\b|\btreasur(?:y|ies)\b/g,"treasury"],[/\bmbs\b/g,"mortgage backed securities"],
    [new RegExp("\\b("+numberWord+")(?=[- ](?:year|month|week|quarter)s?\\b)","g"),(_,word)=>String(numberWords[word])],
    [/\b(\d+)[- ]?(?:years?|yrs?|y)\b/g,"$1year"],[/\b(\d+)[- ]?(?:months?|mos?|mths?|m)\b/g,"$1month"],
    [/\b(\d+)[- ](\d+)\b/g,"$1 to $2"],
    [/\b(?:excluding|exclude|excl\.?|ex\.?|less|without|sans|net of)\b/g,"ex"],[/\bex-/g,"ex "],
    [/\binflation[- ]adjusted\b|\bconstant[- ]dollar\b|\bchained[- ]dollar\b/g,"real"],[/\bcurrent[- ]dollar\b/g,"nominal"],
    [/\b(?:percent|pct|share|percentage) of gdp\b|\bas a (?:share|percent|percentage|pct) of gdp\b|\bto gdp\b|\/ ?gdp\b|\bgdp share\b/g," gdpshare "],
    [/\blabou?r\b/g,"labor"],[/\bwomen\b|\bfemales?\b/g,"women"],[/\bmen\b|\bmales?\b/g,"men"],
    [/\bsavings?\b/g,"saving"],[/\bhouse prices?\b|\bhome prices?\b/g,"house price"],
    [/\b(?:vehicles?|cars?|autos?|automobiles?)\b/g,"vehicle"],[/\bpayrolls?\b/g,"payroll"],[/\bprices\b/g,"price"],
    [/\brates\b/g,"rate"],[/\byields\b/g,"yield"],[/\bexpectations?\b/g,"expectation"],[/\bfares\b/g,"fare"],
    [/\bloans\b/g,"loan"],[/\bclaims\b/g,"claim"],[/\bhours\b/g,"hour"],[/\bcosts\b/g,"cost"],[/\bwages\b/g,"wage"],
    [/\borders\b/g,"order"],[/\bshipments\b/g,"shipment"],[/\bsales\b/g,"sale"],[/\bopenings\b/g,"opening"],
    [/\bgoods\b/g,"good"],[/\bservices\b/g,"service"],[/\bworkers\b/g,"worker"],[/\bindexes\b|\bindices\b/g,"index"],
    [/\bnew york\b/g,"ny"],[/\bphiladelphia\b/g,"philly"],[/\buniversity of michigan\b|\bumich\b|\bu mich\b/g,"michigan"],
    [/\bfederal reserve\b|\bthe fed\b/g,"fed"],[/\bsan francisco\b/g,"sf"],
  ];
  const stopWords=new Set("the a an of for in on to at by from and with that is are as".split(" "));
  const softWords=new Set("inflation price growth change total overall rate index level series measure".split(" "));
  const commandWords=new Set(("show plot chart graph display draw compare comparison versus against alongside together include overlay " +
    "remove replace switch change instead since between through starting beginning going percent annualized annual month " +
    "months monthly year years yearly quarter quarterly over growth latest history trending happening please actually " +
    "quick where what which about lately recently evolved doing there would could should basis terms level levels " +
    "increase rate past last previous same also with from onward onwards forward percent versus bring pull give take " +
    "look looks looking track find check fetch grab open load view tell thoughts update news read reading current " +
    "recent newest story trend trends picture figure figures numbers number value series data these those their there " +
    "right today present moment historical historically across during within covering start beginning dating after " +
    "before until till earlier prior using expressed measured terms pace gain using being been have having does doing " +
    "done going stand stands standing sitting heading headed moving moved running tracking performing behaved " +
    "behaving changed changing evolving would could should might kindly hello okay thanks thank quickly brief closer " +
    "glance peek simple basic updated possible question drop delete hide lose strip ditch kill throw toss tack layer " +
    "append superimpose swap make only just both side single axis stack line plot plots charts graphs lines " +
    "compared compares relative next plus top into from that this them they what when which while").split(" "));
  // Many series share names and each name is read several times while indexing,
  // so remember each reading. Callers only read the returned list.
  const wordCache=new Map();
  function words(text) {
    text=String(text);
    const known=wordCache.get(text);
    if (known) return known;
    let value=" "+text.normalize("NFKD").replace(/[̀-ͯ]/g,"").toLowerCase()+" ";
    for (const [pattern,replacement] of expansions) value=value.replace(pattern,replacement);
    const result=value.replace(/[^a-z0-9*+/ ]+/g," ").split(/\s+/).filter(Boolean);
    if (wordCache.size>=200000) wordCache.clear();
    wordCache.set(text,result);
    return result;
  }
  // Order-free keys: "CPI shelter" and "shelter CPI" name the same series.
  function keys(text) {
    const all=words(text), firm=all.filter(word=>!stopWords.has(word));
    const strict=[...firm].sort().join(" "), loose=firm.filter(word=>!softWords.has(word)).sort().join(" ");
    return [...new Set([strict,loose].filter(Boolean))];
  }

  function createIndex(entries, incremental=false) {
    const build=buildIndex(entries);
    if (incremental) return build;
    let step;
    do { step=build.next(); } while (!step.done);
    return step.value;
  }
  function* buildIndex(entries) {
    const named=new Map(), namedLoose=new Map(), strict=new Map(), loose=new Map(), rawWords=new Set(), every=new Map();
    const note=(map,key,id,rank)=>{
      const current=map.get(key);
      if (!current || rank<current.rank) map.set(key,{rank,ids:new Set([id])});
      else if (rank===current.rank) current.ids.add(id);
    };
    const known=new Set(entries.map(entry=>entry.id));
    const documents=[], seen=new Map();
    const file=(id,name,rank)=>{
      const tokens=new Set(words(name).filter(word=>!stopWords.has(word)));
      if (!tokens.size) return;
      documents.push({id,rank,tokens});
      for (const token of tokens) {
        if (!seen.has(token)) seen.set(token,new Set());
        seen.get(token).add(id);
      }
    };
    for (const [id,list] of Object.entries(aliases)) if (known.has(id) || id[0]==="=")
      for (const name of list.split(" | ")) {
        const [exact,relaxed]=keys(name);
        yield;
        note(named,exact,id,0);
        note(namedLoose,relaxed || exact,id,0);
        if (known.has(id)) file(id,name,0);
        for (const word of name.toLowerCase().match(/[a-z]+/g) || []) rawWords.add(word);
      }
    const spoken=names=>names.flatMap(name=>name && / \([^)]+\)$/.test(name) ? [name,name.replace(/ \([^)]+\)$/,"")] : [name]);
    for (const {id,names,rank} of entries) for (const name of spoken(names)) if (name) {
      yield;
      const [exact,relaxed]=keys(name);
      if (exact) {
        note(strict,exact,id,rank);
        if (!every.has(exact)) every.set(exact,new Set());
        every.get(exact).add(id);
      }
      if (relaxed || exact) note(loose,relaxed || exact,id,rank);
      file(id,name,rank);
      for (const word of name.toLowerCase().match(/[a-z]+/g) || []) rawWords.add(word);
    }
    const one=entry=>entry?.ids.size===1 ? [...entry.ids][0] : undefined;
    // Spelling: a word that is not in any series name becomes the one catalog word a single slip away.
    const vocabulary=new Set([...commandWords,...rawWords]);
    for (const map of [named,strict]) for (const key of map.keys()) { yield; for (const word of key.split(" ")) vocabulary.add(word); }
    const deletions=word=>Array.from(word,(_,index)=>word.slice(0,index)+word.slice(index+1));
    const nearby=new Map();
    for (const word of vocabulary) if (word.length>=5 && /^[a-z]+$/.test(word) &&
        !commandWords.has(word) && !stopWords.has(word))
      for (const variant of [word,...deletions(word)]) {
        yield;
        if (!nearby.has(variant)) nearby.set(variant,new Set());
        nearby.get(variant).add(word);
      }
    const oneSlip=(a,b)=>{
      if (Math.abs(a.length-b.length)>1) return false;
      let start=0;
      while (start<a.length && a[start]===b[start]) start++;
      const rest=(x,y)=>a.slice(start+x)===b.slice(start+y);
      return rest(1,1) || rest(1,0) || rest(0,1) || (a[start]===b[start+1] && a[start+1]===b[start] && rest(2,2));
    };
    const familiar=word=>vocabulary.has(word) || words(word).every(part=>vocabulary.has(part) || stopWords.has(part) || softWords.has(part));
    return {curated(name) {
      const [exact]=keys(name);
      return exact ? one(named.get(exact)) : undefined;
    },named(name) {
      // A curated analyst name, or wording that matches one catalog name and no other.
      const [exact]=keys(name);
      return exact ? one(named.get(exact)) || (every.get(exact)?.size===1 ? [...every.get(exact)][0] : undefined) : undefined;
    },find(name,relax=true) {
      if (ambiguousNames.has(name.toLowerCase().replace(/['’]/g,"").trim())) return undefined;
      const [exact,relaxed]=keys(name);
      if (!exact) return undefined;
      return one(named.get(exact)) || one(strict.get(exact)) ||
        (relax ? one(namedLoose.get(relaxed || exact)) || one(loose.get(relaxed || exact)) : undefined);
    },closest(name,limit=5) {
      // The series whose names share the most, and the most telling, words with a name nobody recognized.
      const related={
        "cpi health care":["cpi_detail_sam","cpi_detail_sam2"],
        "semiconductor prices":["bea_qty_ib001105_q","bea_qty_ib001145_q"],
        "daycare prices":["cpi_detail_seeb03","pce_detail_price_296","pce_detail_price_316"],
        "misery index":["unrate","cpi"],
        "rental vacancy":["cpi_rent","zillow_zori"]
      }[name.trim().toLowerCase()];
      if (Array.isArray(related)) return related.slice(0,limit);
      const asked=[...new Set(words(name).filter(word=>!stopWords.has(word)))];
      if (!asked.length) return [];
      const weight=word=>(softWords.has(word) || word==="output" ? .3 : 1)*Math.log(1+known.size/(1+(seen.get(word)?.size || 30)));
      const total=asked.reduce((sum,word)=>sum+weight(word),0);
      const best=new Map();
      for (const {id,rank,tokens} of documents) {
        let score=0, used=0;
        for (const word of asked) {
          if (tokens.has(word)) { score+=weight(word); used++; continue; }
          if (word.length<4) continue;
          for (const token of tokens) if (token.length>=4 && (token.startsWith(word) || word.startsWith(token) || oneSlip(word,token))) {
            score+=.6*weight(word); used++; break;
          }
        }
        if (!used) continue;
        const value=score/total*(.8+.2*Math.min(1,used/tokens.size))-.01*rank;
        if (value>(best.get(id) ?? 0)) best.set(id,value);
      }
      return [...best].filter(([,value])=>value>=.42).sort((a,b)=>b[1]-a[1]).slice(0,limit).map(([id])=>id);
    },correct(text) {
      return text.replace(/[A-Za-z]{5,}/g,token=>{
        const word=token.toLowerCase();
        if (familiar(word)) return token;
        const options=new Set();
        for (const variant of [word,...deletions(word)])
          for (const candidate of nearby.get(variant) || []) if (oneSlip(word,candidate)) options.add(candidate);
        // Swapped or mistyped letters keep the word's length; prefer those over a dropped or extra letter.
        const swapped=[...options].filter(option=>option.length===word.length &&
          [...option].sort().join("")===[...word].sort().join(""));
        const sameLength=[...options].filter(option=>option.length===word.length);
        const choice=swapped.length===1 ? swapped : sameLength.length===1 ? sameLength : [...options];
        return choice.length===1 ? choice[0] : token;
      });
    }};
  }

  const month="jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
  const date="(?:(?:"+month+")\\.? )?(?:19|20)\\d\\d";
  const count="(\\d+|"+numberWord+"|a|an)";
  const tails=[
    [new RegExp(",? (?:(?:over|for|in|during|across|within|covering) )?(?:just )?(?:the )?(?:last|past|previous|most recent|latest) "+count+" ?(years?|yrs?|months?|mos?|decades?)$","i"),
      match=>{
        const raw=match[1].toLowerCase(), number=numberWords[raw] || (/^an?$/.test(raw) ? 1 : Number(raw));
        const unit=match[2].toLowerCase();
        return unit.startsWith("d") ? " for the past "+10*number+" years" :
          " for the past "+number+(unit.startsWith("y") ? " years" : " months");
      }],
    [new RegExp(",? (?:from |between |in |during |over |for |covering )?("+date+") ?(?:-|to|through|thru|until|till|and) ?("+date+")$","i"),
      match=>" from "+match[1]+" to "+match[2]],
    [new RegExp(",? (?:through|thru|until) ("+date+")$","i"),match=>" through "+match[1]],
    [framePattern(new RegExp(",? (?:since|starting(?: in| from| with)?|beginning(?: in| with)?|from|going back to|back to|dating back to|after|post) (?:the (?:start|beginning) of )?("+date+")(?: (?:onward(?:s)?|on|forward|to (?:now|today|date|present|the present)))?$","i")),
      match=>" since "+match[1]],
  ];
  const rates=[
    ["year","year[- ]over[- ]year|year[- ]on[- ]year|yoy|y\\/y|yr\\/yr|y-o-y|yr-over-yr|over the year|12[- ]?(?:month|mo|m)|twelve[- ]month|annual|4[- ]quarter|four[- ]quarter|from a year (?:ago|earlier)|(?:versus|vs\\.?|over|on) (?:a|one|the) year (?:ago|earlier)|(?:over|in|during) the (?:past|last) (?:year|12 months)"],
    ["month","month[- ]over[- ]month|month[- ]on[- ]month|mom|m\\/m|m-o-m|monthly|one[- ]month|1[- ]?(?:month|mo|m)|from (?:a|the) (?:month|prior month|previous month)(?: ago| earlier)?|(?:over|on) the (?:prior|previous) month"],
    ["three","(?:3|three)[- ]?(?:month|mo|m)s?(?:[- ]annuali[sz]ed| ann\\.?| saar| a\\.?r\\.?)?"],
    ["six","(?:6|six)[- ]?(?:month|mo|m)s?(?:[- ]annuali[sz]ed| ann\\.?| saar| a\\.?r\\.?)?"],
  ];
  const growthNoun="(?:(?:"+spelling("percent")+"(?:age)?|pct\\.?|%) ?)?(?:"+spelling("change")+"|chg|"+spelling("growth")+"|increase|gain|rate of change|inflation rate|pace)(?: rate)?";
  function growthRate(body) {
    const found=[];
    for (const [rate,phrase] of rates) {
      const annual=rate==="three" || rate==="six" ? "(?: "+spelling("annualized")+"| annualised| ann\\.?)?(?: (?:rate|pace|change|growth|basis|terms))*" : "";
      const patterns=[
        new RegExp("^(?:the )?(?:"+phrase+")"+annual+" (?:"+growthNoun+" )?(?:in|of|for|on) (?:the )?(.+)$","i"),
        new RegExp("^(?:the )?(?:"+phrase+")"+annual+" (?:"+growthNoun+" )(.+)$","i"),
        new RegExp("^(.+?),? (?:(?:on|in|at|as|using|expressed (?:as|in)|measured (?:as|in)) )?(?:an? |the )?\\(?(?:"+phrase+")\\)?"+annual+"(?: (?:"+growthNoun+"|basis|terms|rate|pace))*$","i"),
        new RegExp("^(.+?),? (?:"+growthNoun+") (?:"+phrase+")$","i"),
        new RegExp("^(?:"+growthNoun+") (?:in|of|for) (?:the )?(.+?),? (?:"+phrase+")$","i"),
        ...(rate==="three" || rate==="six" ? [new RegExp("^(?:the )?(?:"+phrase+")"+annual+" (.+)$","i")] : []),
      ];
      for (const pattern of patterns) {
        const match=body.match(pattern);
        if (match && match[1].trim()) found.push({rate,subject:match[1].trim()});
      }
    }
    return found;
  }

  const polite=framePattern(/^(?:(?:ok(?:ay)?|hey|hi|hello|so|now|then|and|actually|also|please|pls|plz|kindly|quick question)[,:]? +|(?:can|could|would|will|may|might) (?:you|u|we|i)(?: please| pls| kindly| just| quickly)* +|help me(?: to)? +|i(?:'d| would) (?:like|love)(?: you)? to +|i(?:'d| would) (?:like|love) +|i (?:want|need|wanna|would like)(?: you)?(?: to)? +|we (?:want|need)(?: to)? +|let(?:'s| us| me)(?: just| quickly)? +|just +)+/i);
  const ending=framePattern(/(?:,? +(?:please|pls|plz|thanks|thank you|thx|for me|for us|if you can|if possible|real quick))+$/i);
  // Accept transposed letters in a request frame only. Never turn a content word into a verb.
  const frames=[
    /^(?:what(?:'s| is| are| was)? (?:the )?(?:latest|newest|most recent|current|recent)(?: (?:reading|print|number|numbers|data|figure|figures|news|update|value|level|trend))?(?: (?:on|for|with|in|of))? )(.+)$/i,
    /^(?:what(?:'s| is| are)?|whats) (?:happening|going on|up|new|the story|the deal|the trend) (?:with|in|on|to|for) (.+)$/i,
    /^(?:where(?:'s| is| are| does| do| has| have)|how(?:'s| is| are| has| have| did| does| do)|what(?:'s| is| are| has| have| did| does| do)|whats|hows|wheres) (.+)$/i,
    /^(?:tell me about|what about|how about|any (?:update|news|read|word) on|update on|thoughts on) (.+)$/i,
    /^(?:(?:take |have |get |give me )?(?:a |an )?(?:quick |brief |fast |closer )?(?:look|peek|glance|check|read|view)(?: at| on| into)?) (.+)$/i,
    /^(?:show|plot|chart|graph|display|draw|visuali[sz]e|track|find|see|get|view|pull up|pull|bring up|put up|look at|look up|check|fetch|grab|open|load|give|looking for|search for|go to)(?: me| us)?(?: up)? (.+)$/i,
    /^(?:(?:an?|the|some|that|this) )?(?:(?:quick|simple|basic|updated|recent|historical|long-run|long-term) )?(?:chart|graph|plot|picture|history|time series|trend|view|data|numbers|figures)s? (?:of|for|on|showing|with|about) (.+)$/i,
    /^(?:the|a|an|some|that|this|me|us|current|latest|recent) (.+)$/i,
  ].map(framePattern);
  const trails=[
    / (?:chart|graph|plot|picture|series|data|history|trend|trends|numbers|figures|readings?|levels?)$/i,
    / (?:over time|through time|historically|across time|over the years|in recent years|in recent months)$/i,
    / (?:right )?now$/i, / (?:lately|recently|these days|currently|at the moment|so far|today|at present|of late|this year)$/i,
    / (?:been )?(?:doing|done|trending|evolved|evolving|changed|changing|moving|moved|behaving|behaved|looking|performing|performed|running|tracking|going|standing|sitting|heading|headed|at)$/i,
    / (?:look|looks|looked) like$/i, / (?:stand|stands|sit|sits|look|looks)$/i,
  ].map(framePattern);
  const connector=framePattern(/\s+(?:vs\.?|v\.?|versus|against|alongside|along with|together with|compared (?:to|with)|compare (?:to|with)|relative to|next to|on top of|and|with|to|plus|&)\s+|\s*,\s+(?:and\s+)?/gi);

  const standard={"=r-star":"rstar_ny_fed","=labor productivity":"productivity_nonfarm"};
  // Words that tell one concept from its neighbor. A series that carries the neighbor's word and not the
  // one asked for is a different series, however close the rest of its name.
  const rivals=[["cpi","pce","ppi"],["mean","median"],["export","import"],["men","women"],["real","nominal"],["good","service"]];
  const concept=text=>new Set(words(text).map(word=>word.length>5 ? word.replace(/s$/,"") : word));
  function conflict(asked,names) {
    const want=concept(asked), have=new Set(names.flatMap(name=>[...concept(name)]));
    for (const group of rivals) {
      const wanted=group.filter(word=>want.has(word));
      if (wanted.length===1 && !have.has(wanted[0]) && group.some(word=>have.has(word))) return wanted[0];
    }
    const span=/^\d+(?:year|month)$/, spans=[...want].filter(word=>span.test(word));
    if (spans.length===1 && !have.has(spans[0]) && [...have].some(word=>span.test(word))) return spans[0];
    return null;
  }
  function restate(text,lookup,correct,whole) {
    const first=read(text,lookup,whole);
    if (first.length || !correct) return first;
    const spelled=correct(String(text));
    return spelled===text ? first : read(spelled,lookup,whole);
  }
  // The date window a request ends with, for charts that take their dates outside the grammar.
  function window(text) {
    const body=String(text).trim().replace(/\s+/g," ").replace(/[?!.]+$/,"").replace(ending,"");
    for (const [pattern,format] of tails) {
      const match=body.match(pattern);
      if (!match || !match.index) continue;
      const tail=format(match), past=tail.match(/^ for the past (\d+) (years|months)$/), range=tail.match(/^ from (.+) to (.+)$/);
      // A malformed start must not turn a two-sided range into an end-only window.
      if (tail.startsWith(" through ") && /\b(?:from|between) \d+(?:\.\d+)?$/i.test(body.slice(0,match.index)))
        return {error:"Which start date should I use?",clarification:true,keepChart:true};
      return past ? {months:Number(past[1])*(past[2]==="years" ? 12 : 1)} :
        range ? {period:[range[1],range[2]]} : tail.startsWith(" through ") ? {period:[null,tail.slice(9)]} :
        {period:[tail.replace(/^ since /,""),null]};
    }
    return null;
  }
  function read(text,lookup,wholeOnly,gap) {
    let body=String(text).trim().replace(/\s+/g," ").replace(/[?!.]+$/,"");
    if (!body || /^\[[\w-]+\]$/.test(body)) return [];
    for (let previous;previous!==body;) {
      previous=body;
      body=body.replace(polite,"").replace(ending,"").trim();
    }
    const cite=id=>id[0]==="=" ? id.slice(1) : "["+id+"]";
    // Beside another series there is no room to ask, so a restated name takes its standard series.
    const beside=id=>"["+(standard[id] || id)+"]";
    const resolve=(name,relax=true)=>{
      const tried=new Set();
      const visit=value=>{
        value=value.trim().replace(/^[,:;]+|[,:;]+$/g,"").trim();
        if (!value || tried.has(value.toLowerCase())) return undefined;
        tried.add(value.toLowerCase());
        const id=lookup(value,relax);
        if (id) return id;
        for (const frame of frames) {
          const match=value.match(frame);
          if (match) { const found=visit(match[1]); if (found) return found; }
        }
        for (const trail of trails) if (trail.test(value)) {
          const found=visit(value.replace(trail,""));
          if (found) return found;
        }
        const qualified=unqualified(value);
        return qualified!==value ? visit(qualified) : undefined;
      };
      return visit(name);
    };
    let intent="show";
    const add=body.match(framePattern(/^(?:add(?: in| on)?|throw in|toss in|tack on|layer (?:in|on)|put in|include|overlay|superimpose|append|plus|also (?:add|show|plot|chart|graph|include|overlay)|and (?:also )?(?:add|show)?) +(.+?)(?: +(?:too|as well|also|on (?:there|it|top|here)|to (?:the|this|that|it|my) ?(?:chart|plot|graph|figure)?|in (?:there|the chart)|into the chart))*$/i)) ||
      body.match(/^put +(.+?) +(?:on|in) +(?:there|it|here|(?:the|this|that) (?:chart|plot|graph))(?: +(?:too|as well|also))?$/i) ||
      body.match(/^(.+?),? +(?:too|as well)$/i);
    const remove=body.match(/^(?:remove|drop|delete|hide|lose|take (?:out|off|away)|get rid of|strip out|pull out|ditch|kill) +(?:the +)?(.+?)(?: +(?:line|series|plot))?(?: +(?:from|off|out of) +(?:the|this|that|my) +(?:chart|plot|graph|figure))?$/i) ||
      body.match(/^take +(?:the +)?(.+?) +(?:off|out|away)(?: +(?:of )?(?:the|this) +(?:chart|plot|graph))?$/i);
    const replace=body.match(framePattern(/^(?:switch(?: it| this| over)? to|replace (?:it|this|that|the chart|the series|everything|what's there) with|change (?:it|this|that|the chart|the series) to|make (?:it|this|that)|swap (?:it |this |that )?(?:to|for|with|out for)|go to|just(?: show)?|only(?: show)?|instead(?:,)? (?:show|plot|chart)) +(.+)$/i)) ||
      body.match(/^(?:(?:show|plot|chart|graph|display|use|do) +)?(.+?),? +instead(?: of (?:that|this|it))?$/i);
    if (remove) { intent="remove"; body=remove[1]; }
    else if (add) { intent="add"; body=add[1]; }
    else if (replace) { body=replace[1]; }
    let period="";
    for (const [pattern,format] of tails) {
      const match=body.match(pattern);
      if (match && match.index>0) { period=format(match); body=body.slice(0,match.index).trim(); break; }
    }
    if (intent!=="show") {
      const id=resolve(body);
      if (!id && gap && intent==="add") Object.assign(gap,{name:bare(body),make:found=>"add ["+found+"]"});
      return id ? [(intent==="add" ? "add " : "remove ")+(standard[id] || intent==="add" ? beside(id) : cite(id))] : [];
    }
    const literal=resolve(body,false);
    if (literal) return ["show "+cite(literal)+period];
    for (const growth of growthRate(body.replace(/^(?:show|plot|chart|graph|display|give me|show me) +/i,""))) {
      const id=resolve(growth.subject);
      if (id) return ({
        year:["show "+cite(id)+" yoy"+period,"show "+cite(id)+" 12-month percent change"+period],
        month:["show "+cite(id)+" monthly"+period,"show "+cite(id)+" 1-month percent change"+period],
        three:["show "+cite(id)+" 3-month annualized"+period],
        six:["show "+cite(id)+" 6-month annualized"+period],
      })[growth.rate];
    }
    if (wholeOnly) {
      const whole=resolve(body,false);
      return whole ? ["show "+cite(whole)+period] : [];
    }
    const pair=body.replace(framePattern(/^(?:(?:show|plot|chart|graph|display|draw|see|put|give me|show me) +)?(?:a +)?(?:compare|comparison (?:of|between)|both|chart of|plot of|graph of|how (?:does|do|did)) +/i),"")
      .replace(/^(?:show|plot|chart|graph|display|draw|see|put|give me|show me) +/i,"")
      .replace(framePattern(/ +(?:together|side by side|on (?:the same|one|a single) (?:chart|plot|graph|axis)|in (?:the same|one) (?:chart|plot|graph)|on one|at once|stack up|line up)$/i),"")
      .replace(/ +compares?(?= +(?:to|with|against)\b)/i,"");
    for (const match of pair.matchAll(connector)) {
      const first=resolve(pair.slice(0,match.index)), second=first && resolve(pair.slice(match.index+match[0].length));
      if (first && second && first!==second) return ["show "+beside(first)+" vs "+beside(second)+period];
    }
    const whole=resolve(body);
    if (!whole && gap) {
      // What the request would be once its one unrecognized name is filled in.
      for (const match of pair.matchAll(connector)) {
        const left=pair.slice(0,match.index), right=pair.slice(match.index+match[0].length);
        const first=resolve(left), second=resolve(right);
        if (!first===!second) continue;
        return Object.assign(gap,{name:bare(first ? right : left),make:found=>
          "show "+(first ? beside(first) : "["+found+"]")+" vs "+(second ? beside(second) : "["+found+"]")+period}) && [];
      }
      const subject=body.replace(/^(?:show|plot|chart|graph|display|give me|show me) +/i,"");
      const [growth]=growthRate(subject);
      const suffix=growth ? {year:" yoy",month:" monthly",three:" 3-month annualized",six:" 6-month annualized"}[growth.rate] : "";
      Object.assign(gap,{name:bare(growth ? growth.subject : subject),make:found=>"show ["+found+"]"+suffix+period});
    }
    return whole ? ["show "+cite(whole)+period] : [];
  }
  // A name with the question around it taken away.
  function bare(name) {
    for (let previous;previous!==name;) {
      previous=name;
      name=name.trim().replace(/^[,:;]+|[,:;]+$/g,"").trim();
      for (const frame of frames) { const match=name.match(frame); if (match) { name=match[1]; break; } }
      for (const trail of trails) name=name.replace(trail,"");
      name=unqualified(name);
    }
    return name;
  }
  // The one name a request still needs, and the request it becomes once that name is chosen.
  function gap(text,lookup,correct) {
    const found={};
    read(correct ? correct(String(text)) : text,lookup,false,found);
    return found.name && found.name.length<=80 ? found : null;
  }

  const sources="bls|bureau of labor statistics|bea|bureau of economic analysis|census|census bureau|u\\.?s\\.? census bureau|fred|st\\.? louis fed|federal reserve|fed|the fed|board of governors|treasury|u\\.?s\\.? treasury|treasury department|new york fed|ny fed|chicago fed|atlanta fed|cleveland fed|dallas fed|philadelphia fed|philly fed|san francisco fed|sf fed|redfin|indeed|zillow|freddie mac|university of michigan|cbo|omb|jolts|chart genie|the data catalog|data catalog|the catalog|inflation|labor market|labour market|real activity|financial|fiscal|education|labor demographics|cpi detail|pce detail|stock indexes";
  const frequency="monthly|quarterly|annual|annually|yearly|weekly|daily";
  // Source, catalog and frequency qualifiers describe where a series lives; they are not part of its name.
  function unqualified(name) {
    // BEA quantity indexes carry their frequency in the series name.
    const periodic=/quantity index/i.test(name) ? /(?!)/ :
      new RegExp("^(?:"+frequency+") +|,? +(?:at|on an?|in) (?:"+frequency+") (?:frequency|basis)$|,? +(?:"+frequency+")(?: frequency| data)?$","i");
    return name
      .replace(new RegExp(",? +(?:from|as reported (?:in|by)|as published (?:in|by)|reported by|published by|according to|per|via|in|on|\\(?source:?) +(?:the +)?(?:"+sources+")\\)?(?: +(?:data|series|release|report|dashboard|tab|numbers|figures))?$","i"),"")
      .replace(new RegExp("^(?:the +)?(?:"+sources+")(?:'s)?(?: +(?:data|series|numbers|figures))?(?::| +(?:data|series) (?:on|for)| +on) +","i"),"")
      .replace(new RegExp(" +\\((?:"+sources+"|"+frequency+"|nsa|sa)\\)$","i"),"")
      .replace(periodic,"")
      .replace(/^(?:the )?(?:data|time series|historical (?:values|readings|series|data)|observations|past values|reported (?:readings|observations)|earlier readings|published (?:results|values|series|history|time series)|recorded values|available history|data history|history|record|indicator|data series covering|series data|series)(?: (?:of|for|on|covering))? +/i,"")
      .replace(/ +(?:in the (?:data catalog|historical data)|from the (?:published data|series database|historical series)|as a time series|across the available dates|observations(?: over time| from the catalog)?|data series)$/i,"")
      .trim();
  }

  const mentions=(word,names)=>names.some(name=>concept(name).has(word));
  return {unqualified,restate,gap,conflict,mentions,window,createIndex,keys,aliases};
})();
if (typeof module!=="undefined") module.exports=ChartAnalystRequests;
