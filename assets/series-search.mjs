// Short, single-measure requests. Keep edits, comparisons and transformations
// in the command parser. A missing clue must not silently become a different series.
const catalogs = new WeakMap();
const articles = new Set("the an a and of on for by to from in at with series".split(" "));
const words = new Map();
for (const group of [
  "annual yearly", "monthly mthly", "quarterly qtrly qtr",
  "volume qty quantity quantities", "authority authorization authorized",
  "spending expenditures outlays payouts", "male men mens", "female women womens",
  "employment jobs employees workers", "unemployment jobless", "labor labour",
  "wage wages earnings pay", "prices costs price cost", "vehicle vehicles auto autos",
  "portion share", "percent pct percentage", "government govt", "federal fed",
  "national natl", "insurance ins", "medical healthcare", "construction building",
  "international intl", "investment investing", "education schooling", "depreciation wear", "equipment gear", "production output",
  "housing homes", "administration admin", "department dept", "business biz",
  "information info", "purchases buying", "transportation transport", "services svcs",
  "gasoline gas", "electricity power", "excluding ex", "industry sector",
  "development dev", "manufacturing mfg", "nonresidential nonres",
  "financial finance", "corporate corp", "contribution impact effect", "treasury treasuries ust"
]) {
  const variants=group.split(" ");
  for (const term of variants) words.set(term,variants[0]);
}
function normalize(text,separators=/[^a-z0-9]+/g) {
  return text.toLowerCase().replace(/['’]/g,"").replace(/≥/g," at least ").replace(/≤/g," at most ")
    .replace(/\b(?:united states|u\.?\s*s\.?)\b/g,"us")
    .replace(/\bc\s*&\s*i\b/g,"commercial and industrial")
    .replace(/\bfrns?\b/g,"floating rate notes")
    .replace(/\bin current dollars\b/g,"nominal")
    .replace(/\bposted wage growth\b/g,"wage tracker")
    .replace(/\bjob vacancies\b/g,"job openings")
    .replace(/>/g," above ").replace(/</g," below ").replace(/%/g," percent ")
    .replace(/\bgross domestic product\b/g,"gdp").replace(/\bpersonal consumption expenditures\b/g,"pce")
    .replace(/\bconsumer price index\b/g,"cpi")
    .replace(separators," ").trim();
}
const canonical = word => words.get(word) || word;
const aliasKey = phrase => phrase.split(" ").map(canonical).join(" ");
function descriptionKey(phrase) {
  const contribution=/\b(?:contribution|effect|impact)\b/.test(phrase);
  return phrase.split(" ").filter(w=>w && (!articles.has(w) ||
    !contribution && (w==="from" || w==="to"))).map(canonical).sort().join(" ");
}
const literalCache=new WeakMap();
function literalDescriptions(item) {
  if(literalCache.has(item))return literalCache.get(item);
  const names=[item.name,item.provider_name];
  if(!/contribution/i.test(item.measure_type || item.name) &&
      (item.family==="CPI" || item.family==="PCE" || item.measure_type==="cpi_detail"))
    names.push(item.name+" prices",item.name+" inflation");
  if(item.detail_kind==="price") names.push(item.detail_label+" inflation",item.detail_label+" PCE inflation");
  if(item.detail_kind==="real" || item.detail_kind==="nominal") names.push(item.detail_kind+" "+item.detail_label);
  const keys=new Set();
  for(const name of names) {
    if(typeof name!=="string")continue;
    for(const form of [name,name.replace(/\s*\((?:CPI|PCE)\)$/i,"").replace(/\((real|nominal) PCE\)$/i,"$1")])
      keys.add(descriptionKey(normalize(form)));
  }
  literalCache.set(item,keys);return keys;
}

// A repeated BEA code is one published measure, even when it appears in
// several table branches. Keep different baskets, adjustments and codes apart.
export function collapseSeriesChoices(items,phrase="") {
  if (items.length<2) return items;
  const wanted=descriptionKey(subject(phrase));
  const literal=items.filter(item=>literalDescriptions(item).has(wanted));
  if(literal.length)items=literal;
  const one=predicate=>{const matches=items.filter(predicate);return matches.length===1 ? matches : null;};
  if(items.every(s=>/^indeed_/.test(s.id)) && /\bmonthly\b/i.test(phrase) && !/3.month|three.month/i.test(phrase)) {
    const monthly=one(s=>!/_3ma$/.test(s.id));if(monthly)return monthly;
  }
  if(items.every(s=>/^jts/i.test(s.id) && s.name===items[0].name)) {
    const rate=/\b(?:rate|percent|share)\b/i.test(phrase);
    const measure=one(s=>(s.unit==="percent")===rate);if(measure)return measure;
  }
  if(items.every(s=>/^cps_unemployment_/.test(s.id) && s.id.replace('_count_','_')===items[0].id.replace('_count_','_'))) {
    const count=/\b(?:count|number|level|how many|thousands)\b/i.test(phrase);
    const measure=one(s=>(s.unit==="thousands")===count);if(measure)return measure;
  }
  const wageName=s=>s.name.replace(/ \((?:3|12)-month moving average\)/i,"");
  if(items.every(s=>/^wgt_/.test(s.id) && wageName(s)===wageName(items[0]))) {
    const months=/(?:12|twelve)[ -]?(?:m|month)s? (?:moving )?(?:average|ma)\b/i.test(phrase) ? "12-month moving average" : "3-month moving average";
    const measure=one(s=>s.horizon?.startsWith(months));if(measure)return measure;
  }
  if(items.every(s=>/^(?:real|nominal)_/.test(s.id) && /Census/.test(s.source || "") &&
      s.provider_name===items[0].provider_name) &&
      !/\breal\b|inflation.adjusted|ppi.adjusted|after inflation|constant dollars/i.test(phrase)) {
    const published=one(s=>s.measure_type==="nominal_activity");if(published)return published;
  }
  if(items.every(s=>s.measure_type==="published_finance" && s.code && s.code===items[0].code)) {
    const yoy=/\byoy\b|year.over.year|12.month|twelve.month/i.test(phrase);
    const measure=one(s=>/_yoy$/.test(s.id)===yoy);if(measure)return measure;
  }
  const primary=one(s=>s.family==="CPI" && s.code && !/contribution/i.test(s.measure_type || s.name));
  if(primary && items.every(s=>s.code && primary[0].code.split(/\s*\/\s*/).includes(s.code) || s===primary[0]) &&
      !/\bnsa\b|not seasonally adjusted/i.test(phrase)) {
    if(/\b(?:detail|price index|level)\b/i.test(phrase)) {
      const detail=one(s=>s.measure_type==="cpi_detail");if(detail)return detail;
    } else return primary;
  }
  const frequency=s=>(s.frequency || (s.family==="PCE" || s.family==="CPI" ? "Monthly" : "")).toLowerCase();
  const nsa=s=>s.seasonal_adjustment==="NSA" || /\bNSA\b|not seasonally adjusted/i.test(s.name);
  const key=s=>s.code && /^bea\b/i.test(s.source || "") ?
    [s.code.toUpperCase(),frequency(s),nsa(s)].join("|") : s.id || s;
  const groups=new Map();
  for(const item of items) {
    const id=key(item);
    if(!groups.has(id)) groups.set(id,[]);
    groups.get(id).push(item);
  }
  const score=s=>(/\b(?:price index|level)\b/i.test(phrase) && s.detail_kind==="price" ? -4 : 0)+
    (s.detail_kind ? 2 : 0)+(s.dashboardOrigin ? 1 : 0);
  let result=[...groups.values()].map(group=>group.reduce((best,s)=>score(s)<score(best) ? s : best));
  if(result.length>1 && result[0].code && result.every(s=>s.quantity_index && s.code===result[0].code) &&
      !/\b(?:monthly|mthly|quarterly|qtrly|annual|yearly|by month|by quarter|by year)\b/i.test(phrase)) {
    // Keep the usual default for a code or full index name. A fragment found
    // by keyword search may identify the subject but not the desired frequency.
    const code=normalize(result[0].code);
    if (!phrase.split(" ").includes(code) && !/\bindex\b/i.test(phrase) &&
        /\b(?:volume|qty|quantity)\b/i.test(phrase)) return result;
    const wantsNSA=/\bnsa\b|not seasonally adjusted/i.test(phrase);
    const adjusted=result.filter(s=>nsa(s)===wantsNSA);
    for(const freq of ["monthly","quarterly","annual"]) {
      const native=adjusted.filter(s=>frequency(s)===freq);
      if(native.length===1) return native;
      if(native.length>1) break;
    }
  }
  return result;
}
// Only use patterns with enough information to distinguish levels from
// rates. In particular, do not turn a question about counts into a percent.
export function everyday(text) {
  const s=text.replace(/^the /,"").replace(/\b30yr\b/g,"30 year").replace(/\b10yr\b|\bten year\b/g,"10 year");
  const openings=/^(?:how many )?(?:unfilled|open|vacant) (?:positions|jobs|vacancies)(?: are there)?$/;
  if (openings.test(s) || /^how many (?:jobs|positions) (?:are|remain) (?:vacant|open|unfilled)$/.test(s)) return "jtsjol";
  if (/^(?:how many (?:people |workers )?(?:were |got )?hired|number (?:of )?(?:new )?hires)$/.test(s)) return "jtshil";
  if (/^(?:how many (?:people |workers )?(?:were |got )?laid off|how many (?:people|workers) lost (?:their )?jobs to layoffs|number (?:of )?layoffs)$/.test(s)) return "jtsldl";
  if (/^(?:part timers|part time workers) (?:wanting|seeking|looking for) full time(?: jobs?| work)?$/.test(s)) return "lns12032194";
  const group=s.match(/^(?:unemployment rate|jobless(?:ness| rate)?) (?:among |for )?(women|men|youth 16 to 24|ages 16 to 24)$/)?.[1] ||
    s.match(/^(women|men|youth 16 to 24|ages 16 to 24) (?:out of work (?:percentage|share)|jobless rate|unemployment rate)$/)?.[1];
  if (group) return group==="women" ? "lns14000002" : group==="men" ? "lns14000001" : "lns14024887";
  if (/^(?:unemployed|out of work) (?:for )?(?:at least )?27 weeks(?: or more)?$/.test(s)) return "uemp27ov";
  if (/^(?:average|avg) (?:hourly (?:wage|pay|earnings)|(?:pay|wages) per hour)$/.test(s)) return "ces0500000003";
  if (/^(?:real hourly (?:pay|earnings|wages)|inflation adjusted hourly (?:pay|earnings|wages)|hourly (?:pay|earnings|wages) (?:after|adjusted for) inflation)$/.test(s)) return "real_ces0500000003";
  if (/^(?:how much|what (?:share|portion|percent)) of (?:income|pay) (?:(?:gets|is) saved|do (?:people|households|consumers) save)$/.test(s)) return "personal_saving_rate";
  if (/^(?:what|which) (?:share|percent) (?:of adults )?is in the (?:workforce|labor force)$/.test(s)) return "civpart";
  if (/^what (?:the )?10 year treasur(?:ies|y) (?:pay|yield)s?$/.test(s)) return "treasury_10y";
  if (/^(?:how many (?:people|workers) are unemployed|(?:number|count) (?:of (?:people )?(?:out of work|unemployed(?: people)?)|out of work)|(?:jobless|unemployment) (?:headcount|count))$/.test(s)) return "unemploy";
  if (/^(?:(?:share|percent|percentage) (?:of (?:people|workers) )?(?:out of work|looking for work|unemployed)|(?:jobless|unemployment) (?:pct|percentage|rate)|what (?:share|percent|fraction|percentage) (?:of (?:people|workers|the labor force) )?(?:are|is) (?:unemployed|jobless)|how bad is unemployment|how many are (?:out of work|jobless|unemployed) in percent)$/.test(s)) return "unrate";
  if (/^(?:broader (?:jobless|unemployment) rate|unemployment (?:including|counting) (?:underemployment|part timers))$/.test(s)) return "u6rate";
  if (/^(?:workforce participation|(?:working or looking for work share|share working or looking(?: for work)?)|(?:percent|share) in the workforce|how many are in the workforce in percent)$/.test(s)) return "civpart";
  if (/^(?:(?:what )?(?:share|fraction|percentage|percent) of (?:adults|people) (?:with|have) (?:jobs|a job)|adults with jobs as a share of the population|working share of the population|employment as (?:a )?percent of (?:the )?population)$/.test(s)) return "emratio";
  if (/^(?:cost of living index|consumer prices overall|inflation at the store|overall consumer inflation|consumer price gauge)$/.test(s)) return "cpi";
  if (/^(?:fed|feds) (?:preferred|favorite) (?:inflation|price) (?:gauge|measure|index)$|^(?:inflation from consumer spending|overall pce inflation)$/.test(s)) return "headline";
  if (s==="core consumer prices") return "core_cpi";
  if (s==="underlying pce inflation") return "core";
  const core=s.match(/^(consumer inflation|cpi|pce) (?:without|excluding|minus|stripping out|net of) (?:(?:groceries|food) (?:or|and) (?:energy|fuel|gas)|(?:energy|fuel|gas) (?:or|and) (?:food|groceries))$/);
  if (core) return core[1]==="pce" ? "core" : "core_cpi";
  if (/^(?:new payroll jobs|monthly jobs added|net new (?:payroll )?jobs|net jobs (?:added|gained)|payroll gains each month|how many jobs (?:got|were) added)$/.test(s)) return "payems_change";
  if (/^(?:total (?:nonfarm )?payroll jobs|how many jobs (?:are )?on (?:nonfarm )?payrolls|nonfarm jobs total)$/.test(s)) return "payems";
  if (/^(?:(?:weekly )?(?:new|first time|initial) (?:unemployment |jobless )?(?:filings|claims|applications)|(?:new|initial|first time) claims for unemployment (?:benefits|insurance)|people filing for unemployment)$/.test(s)) return "icsa";
  if (/^(?:still on unemployment benefits|(?:people )?still (?:collecting|claiming) unemployment(?: benefits)?|(?:ongoing|repeat|continuing) (?:jobless|unemployment) claims)$/.test(s)) return "ccsa";
  if (/^(?:how many (?:jobs are open|openings)|unfilled (?:jobs|positions)|jobs (?:still open|available)|open positions)$/.test(s)) return "jtsjol";
  if (/^(?:share (?:of workers )?quitting jobs|how often people quit|voluntary quit rate|percent leaving jobs voluntarily)$/.test(s)) return "jtsqur";
  if (/^(?:how many (?:people|workers) quit|(?:number|people) quitting jobs)$/.test(s)) return "jtsqul";
  if (/^(?:openings|open jobs|vacancies) (?:per|for each) (?:job seeker|(?:unemployed|jobless) (?:person|worker))$/.test(s)) return "vacancy_unemployment";
  if (/^(?:size of the economy adjusted for inflation|inflation adjusted output|output adjusted for inflation|real economic output|real size of (?:the )?economy)$/.test(s)) return "real_gdp";
  if (/^(?:(?:household|consumer) spending (?:after inflation|adjusted for (?:prices|inflation))|how much consumers buy in real terms|(?:household|consumer) (?:purchases|spending) in real terms)$/.test(s)) return "real_pce";
  if (/^(?:disposable (?:personal )?income (?:after|adjusted for) inflation|inflation adjusted disposable (?:personal )?income)$/.test(s)) return "real_disposable_income";
  if (/^(?:(?:building )?permits for new (?:homes|houses)|housing approvals|new home permits)$/.test(s)) return "housing_permits";
  if (/^(?:new (?:homes|houses) breaking ground|houses started|new home starts|housing construction starts)$/.test(s)) return "housing_starts";
  if (/^(?:(?:how many )?new (?:homes|houses) sold|sales of (?:brand )?new (?:homes|houses))$/.test(s)) return "new_home_sales";
  if (/^(?:(?:consumer|michigan|household) (?:confidence|mood|sentiment)|how (?:are (?:consumers|households) feeling|(?:consumers|households) feel))$/.test(s)) return "consumer_sentiment";
  if (/^(?:30 year (?:fixed )?(?:home loan (?:costs|rates?)|mortgage(?: rates?)?)|fixed mortgage rates 30 years)$/.test(s)) return "mortgage_rate_30y";
  if (/^10 year (?:govt yield|treasury(?: yield)?|bond yield)$/.test(s)) return "treasury_10y";
  if (/^(?:overnight fed funds|effective overnight fed rate)$/.test(s)) return "effective_fed_funds";
  if (/^(?:michigan|household) (?:inflation|price expectations) (?:next|one) year$/.test(s)) return "exp_mich_1";
  if (/^(?:what (?:tenants|renters) pay|cost to rent a home|renters actual rent|cpi rent paid by tenants)$/.test(s)) return "cpi_detail_seha";
  if (s==="egg inflation cpi") return "cpi_detail_sefh";
  if (/^(?:what (?:auto|car) insurance costs|car insurance premiums cpi|price of auto insurance)$/.test(s)) return "cpi_detail_sete";
  if (/^(?:(?:gas|price|prices) at the pump|cost to fill up|cpi gas prices|pump prices)$/.test(s)) return "cpi_detail_setb01";
  if (/^(?:us crude oil benchmark|west texas (?:crude|oil)|wti oil price)$/.test(s)) return "commodity_wti";
  if (/^(?:banana prices cpi|how much are bananas)$/.test(s)) return "cpi_detail_sefk02";
}

function laborDescription(phrase) {
  const benefits=/\b(?:unemployment|jobless)\b/.test(phrase);
  if (benefits && /\b(?:keep drawing|keep collecting|remain on|still receiving)\b/.test(phrase)) return "ccsa";
  if (benefits && /\b(?:newly|first time|first time applicants)\b/.test(phrase) &&
      /\b(?:applying|apply|claims|filings|applicants)\b/.test(phrase)) return "icsa";
  if (/\b(?:working fewer hours|part timers|part time workers)\b/.test(phrase) &&
      /\b(?:full time (?:isnt|is not) available|need (?:a )?full time (?:jobs?|work))\b/.test(phrase)) return "lns12032194";
  const jobless=/\b(?:out of work|without (?:jobs?|work)|unemployed|jobless)\b/.test(phrase);
  if (jobless && /\b(?:at least|longer than|or more|for) (?:half a year|six months?|6 months?|27 weeks?)\b|\b(?:half a year|six months?|6 months?|27 weeks?) or more\b/.test(phrase))
    return "uemp27ov";
  const share=/\b(?:fraction|share|percentage|percent|proportion)\b/.test(phrase);
  const laborForce=/\b(?:labou?r force|workforce)\b/.test(phrase);
  const seeking=/\b(?:looking|searching|seeking)\b/.test(phrase);
  if ((share || /^how much of/.test(phrase)) &&
      ((laborForce && (jobless || seeking)) || jobless && seeking)) return "unrate";
  if (/^how many (?:people|workers)\b/.test(phrase) && jobless && seeking) return "unemploy";
  if (share && /\b(?:adults|population)\b/.test(phrase) &&
      /\bworking or (?:looking|searching)\b/.test(phrase)) return "civpart";
  if (share && /\bcivilians active in the labou?r market\b/.test(phrase) ||
      laborForce && /\b(?:compared with|relative to|as a share of) (?:all )?adults\b/.test(phrase))
    return "civpart";
  if (share && /\b(?:the population with jobs|population in paid work|civilians employed)\b/.test(phrase)) return "emratio";
  if (/\bmonthly change\b/.test(phrase) && /\b(?:people|jobs|workers|employees) on (?:nonfarm )?payrolls\b/.test(phrase))
    return "payems_change";
  if (share && /\b(?:leave their jobs voluntarily|walking away from their jobs)\b/.test(phrase)) return "jtsqur";
  if (/\b(?:vacancies|open jobs|job openings) as a rate\b/.test(phrase)) return "jtsjor";
  if (/^(?:dollars )?workers earn per hour on average$|^what workers earn in a typical hour$/.test(phrase))
    return "ces0500000003";
  if (/^(?:employer compensation per hour on the job|(?:pay|wages) and benefits per hour in (?:the )?business(?: sector)?)$/.test(phrase))
    return "hcompbs";
  if (/^(?:pay|wages|compensation)(?: and benefits)? per unit of output$/.test(phrase)) return "ulcnfb";
}

function priceDescription(phrase) {
  const cpi=/\b(?:cpi|bls)\b/.test(phrase);
  const pce=/\b(?:pce|commerce department|household consumption|consumer spending|spending basket)\b/.test(phrase);
  if (/\b(?:without|excluding|taking out|stripping out|leaving out|less|net of) (?:food (?:and|or) energy|energy (?:and|or) food)$/.test(phrase)) {
    if (pce && !cpi) return "core";
    if (cpi && !pce) return "core_cpi";
  }
  if (/\b(?:broad consumer basket|entire cpi basket)\b/.test(phrase) &&
      /\b(?:prices?|index)\b/.test(phrase))
    return /\b(?:price level|index level)\b/.test(phrase) ? "cpi_detail_sa0" : "cpi";
  if ((cpi && /\bhousing occupancy prices\b/.test(phrase)) ||
      /\bconsumer prices? for shelter including (?:homeowners|owners)\b/.test(phrase)) return "cpi_shelter";
  if (cpi && /\b(?:rental value|equivalent rent)\b.*\b(?:owner occupied homes|homeowners)\b/.test(phrase))
    return "cpi_oer";
  if (/\bmiddle observation\b.*\bconsumer price inflation\b/.test(phrase)) return "median_cpi";
  if (/\bcleveland fed\b.*\bmiddle (?:item price|observation)\b/.test(phrase)) {
    if (cpi || pce) return cpi ? "median_cpi" : "median_pce";
    return ["median_cpi","median_pce"];
  }
  if (/\bspending inflation\b.*\b(?:removing|excluding|trimming) (?:extreme prices|outliers)\b/.test(phrase))
    return "trimmed";
}

// Recognize aggregate descriptions when they contain enough clues to
// distinguish nearby measures, such as counts and rates.
function describedSeries(phrase) {
  if (/\b(?:contributions?|difference|spreads?|forecasts?|projections?|vintage|add|remove|use|switch|convert|moving average|rolling|annualized|yoy|mom|qoq|\d{4})\b/.test(phrase)) return;
  const specific=laborDescription(phrase) || priceDescription(phrase);
  if (specific) return specific;

  if (/\b(?:can only get|can only find|can t find full time|cant find full time|involuntary)\b.*\bpart time\b/.test(phrase) ||
      /\b(?:unable|cant)\b.*\b(?:enough|more|full time) hours\b.*\b(?:economy|economic reasons)\b/.test(phrase))
    return "lns12032194";
  if (/\b(?:half a year|six months?|6 months?|27 weeks?)\b.*\b(?:without (?:a job|work)|unemployed|looking for (?:a job|work))\b/.test(phrase) ||
      /^(?:(?:number|count) of |how many )?(?:very long|long term) job searches$/.test(phrase))
    return "uemp27ov";
  if (/^(?:how many|(?:head ?count|number|count) of) (?:people|workers) (?:actively )?(?:trying to find|seeking|looking for) (?:work|a job)$/.test(phrase))
    return "unemploy";

  const populationShare=/^(?:what )?(?:share|fraction|percent(?:age)?|proportion) of (?:adults|americans|people|the population) (?:who )?(?:are )?(.+)$/.exec(phrase);
  if (populationShare) {
    const activity=populationShare[1];
    if (/^(?:participating in work or job search|(?:working|employed) or (?:looking|searching) for (?:work|a job))$/.test(activity))
      return "civpart";
    if (/^(?:(?:actually |currently )?working|(?:have|hold) (?:jobs|a job))$/.test(activity)) return "emratio";
  }
  const unfilled=/\b(?:jobs?|positions?|roles?)\b.*\b(?:sitting empty|waiting to be filled|employers (?:are )?trying to fill)\b|\bvacant roles\b|\bpositions? (?:are )?open as a rate\b|\badvertised openings\b.*\b(?:firms|employers|survey)\b/;
  if (unfilled.test(phrase) && !/\b(?:per|each|occupation|sector|industry)\b/.test(phrase))
    return /\b(?:share|fraction|percent(?:age)?|proportion|rate)\b/.test(phrase) ? "jtsjor" : "jtsjol";
  if (/\bhow (?:common|often)\b.*\b(?:resign from (?:a |their )?jobs?|(?:choose|decide) to leave (?:work|jobs?))\b/.test(phrase))
    return "jtsqur";

  if (/\b(?:wages?|earnings|pay|raises)\b/.test(phrase) && !/\b(?:hourly|weekly|levels?|indeed|adp|salary|manufacturing)\b/.test(phrase)) {
    if (/\b(?:changing employers|moving to (?:a )?new employer|taking another job|switching (?:jobs|employers))\b/.test(phrase))
      return "wgt_data_overall_job_switcher";
    if (/\b(?:(?:never left|sticking with) their (?:employer|company)|stayed at the same job|(?:didnt|did not) change jobs|at their (?:existing|current) employer)\b/.test(phrase))
      return "wgt_data_overall_job_stayer";
  }

  const consumers=/\b(?:shoppers|households|consumers)\b/;
  if (consumers.test(phrase) && /\b(?:economy|economic|outlook)\b/.test(phrase)) {
    if (/\bmichigan\b/.test(phrase) && /\b(?:future|ahead|economy will|expect for the economy|see the outlook)\b/.test(phrase) &&
        !/\b(?:inflation|prices?)\b/.test(phrase))
      return "consumer_expectations";
    if (/\b(?:upbeat|optimistic|pessimistic|feel good|feel bad|feel about economic conditions|mood)\b/.test(phrase) &&
        !/\b(?:future|ahead|will|prices|inflation)\b/.test(phrase)) return "consumer_sentiment";
  }
  if (/\b(?:pce|spending distribution)\b/.test(phrase) && /\btrim(?:med|ming)\b/.test(phrase) &&
      /\b(?:away|outliers?|out|distribution)\b/.test(phrase) && !/\bcpi\b/.test(phrase)) return "trimmed";
  if (/\bpersistent inflation (?:from|estimated by) (?:the )?(?:new york|ny) fed\b/.test(phrase))
    return "mct";

  const real=/\b(?:inflation adjusted|after inflation|adjusted for inflation|constant (?:dollars|prices)|in real terms|after (?:removing inflation|accounting for price growth)|after prices are taken out|price adjusted)\b/.test(phrase);
  const nominal=/\b(?:nominal|current prices|todays prices|before (?:removing )?inflation)\b/.test(phrase);
  if ((real || nominal) && /\b(?:gdp|everything produced|national (?:production|output)|overall economic output|output for the whole country|(?:total|all) goods and services produced)\b/.test(phrase))
    return real ? "real_gdp" : "nominal_gdp";
  if ((real || /\bvolume\b/.test(phrase)) && /\b(?:household consumption|spending by consumers|consumers actually bought)\b/.test(phrase) &&
      !/\b(?:retail|stores?|shops?|retailers)\b/.test(phrase)) return "real_pce";
  if (real && /\b(?:purchases|spending) by (?:households and businesses|businesses and households) (?:alone|only)\b/.test(phrase))
    return "real_private_final";
  if (real && /\bprivate domestic spending\b.*\bexcluding government and inventories\b/.test(phrase))
    return "real_private_final";
  if ((real || nominal) && /\b(?:retailers|shops|stores|retail)\b/.test(phrase) &&
      /\b(?:bought|buying|purchases|spending|sales|spent|rung up)\b/.test(phrase))
    return real ? "real_retail" : "nominal_retail";
  if (real || /^real\b/.test(phrase)) {
    if (/\b(?:sold abroad|sales abroad|exported|exports|shipments of (?:us )?goods and services overseas)\b/.test(phrase))
      return "real_exports";
    if (/\b(?:purchases from abroad|imports|imported)\b/.test(phrase)) return "real_imports";
  }
  if (/\b(?:industry|industrial)\b/.test(phrase) &&
      /\b(?:output limits|compared with what (?:it|they) can make|production capacity)\b/.test(phrase))
    return "capacity_utilization";
  if ((/\b(?:plants|factories) (?:and )?mines (?:and )?utilities\b/.test(phrase) &&
      /\b(?:put out|producing|produce|production|output)\b/.test(phrase)) ||
      /\b(?:broad|overall|total) (?:gauge|measure|index) of industr(?:y|ys|ial) output\b/.test(phrase) ||
      /^(?:national output from industry|factory output including utilities)$/.test(phrase))
    return "industrial_production";
  if (/\bgroundbreakings?\b/.test(phrase) && /\b(?:housing|new homes?|new houses?)\b/.test(phrase) ||
      /\bhousing units\b.*\b(?:began|started) construction\b/.test(phrase))
    return "housing_starts";
  if (/\b(?:homes?|housing projects?|houses?)\b/.test(phrase) &&
      /\b(?:approvals to build|government permission to start|cleared to be built)\b/.test(phrase))
    return "housing_permits";

  if (/\b(?:fifteen|15) years?\b/.test(phrase) && /\b(?:house loans?|home loans?|home financing|mortgages?)\b/.test(phrase) &&
      /\b(?:interest|rates?|costs? to borrow)\b/.test(phrase) && !/\b(?:adjustable|variable)\b/.test(phrase)) return "mortgage_rate_15y";
  if (/\bnorth sea\b/.test(phrase) && /\b(?:crude|oil)\b/.test(phrase) && /\b(?:benchmark|barrel|prices?|costs?)\b/.test(phrase))
    return "commodity_brent";
  if (/\b(?:us|american|domestic) (?:benchmark (?:crude|oil)|(?:crude|oil) benchmark)\b/.test(phrase))
    return "commodity_wti";
  if (/\b(?:crude|oil)\b.*\b(?:at|in|from) cushing\b/.test(phrase) && /\b(?:price|trade|traded|barrel)\b/.test(phrase))
    return "commodity_wti";
  if (/\b(?:domestic|us|american) benchmark\b/.test(phrase) && /\b(?:pipeline|natural) gas\b/.test(phrase))
    return "commodity_natural_gas";
  if (/\b(?:price|cost)\b.*\b(?:reddish|red) industrial metal\b/.test(phrase)) return "commodity_copper";
  if (/\b(?:held outside government|owned outside government|beyond government accounts|held by the public|in public hands)\b/.test(phrase)) {
    if (/\b(?:federal|treasury) bills\b/.test(phrase)) return "treasury_debt_bills_public";
    if (/\b(?:marketable|tradable)\b/.test(phrase) && /\bdebt\b/.test(phrase)) return "treasury_debt_total_marketable_public";
  }
  if (/\b(?:treasury|federal)\b/.test(phrase) && /\btax\b/.test(phrase) &&
      /\b(?:individual tax|personal income tax)\b/.test(phrase)) return "federal_individual_tax";
  const treasury=/\b(?:treasury|us government|government (?:debt|yield)|federal bond)\b/.test(phrase) ||
    /\b(?:us pays to borrow|lending to the us)\b/.test(phrase);
  if (treasury && /\b(?:borrow(?:ing)?|lending|yields?|rates?)\b/.test(phrase) &&
      !/\b(?:real|tips|corporate|mortgage)\b/.test(phrase)) {
    const two=/\b(?:(?:two|2) years?|(?:a )?couple (?:of )?years)\b/.test(phrase);
    const ten=/\b(?:(?:ten|10) years?|(?:a )?decade)\b/.test(phrase);
    if (real || /\binflation protected\b/.test(phrase)) return ten && !two ? "treasury_real_10y" : undefined;
    if (two!==ten) return two ? "treasury_2y" : "treasury_10y";
  }
}

const describedLevels=new Set(["real_gdp","real_pce","real_private_final","real_exports","real_imports","industrial_production",
  "housing_starts","housing_permits","ces0500000003"]);
export function describedLevel(text,id) {
  const phrase=subject(text);
  return (describedLevels.has(id) || id==="real_retail" && /\b(?:volume|constant dollars)\b/.test(phrase) ||
    id==="cpi_detail_sa0") && describedSeries(phrase)===id;
}

export function lookupDescription(text,items) {
  if (!text || text.length>300 || /[\[\];]|\b(?:vs|versus|compare|scatter|overlay|detrend|axis|instead|undo|against|since|through)\b/i.test(text)) return;
  const description=describedSeries(subject(text));
  if (!description) return;
  const ids=Array.isArray(description)?description:[description];
  const index=catalogs.get(items)?.byId;
  const matches=ids.map(id=>index ? index.get(id) : items.find(item=>item.id===id && !item.unavailable)).filter(Boolean);
  return matches.length ? matches : undefined;
}

// Parse the release separately. Numbers in a measure (age, maturity, account
// or base year) must never be corrected as spelling mistakes.
const months="jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
const releaseName=/\b(cbo|omb)\s+(?:(?:fy\s*)?(\d{4})(?:-(0[1-9]|1[0-2]))?|([a-z]{3})[a-z]*\s+(\d{4}))\b/i;
export function release(text) {
  const m=text.match(releaseName);
  if (!m) return;
  const agency=m[1].toLowerCase(), year=m[2] || m[5];
  const month=m[3] || (m[4] && months.indexOf(m[4].toLowerCase())+1);
  if (agency==="cbo" && !month) return;
  return agency+"-"+year+(agency==="cbo" ? "-"+String(month).padStart(2,"0") : "");
}

export function subject(text) {
  // Strip the conversational pronoun before case folding, preserving U.S./US
  // when it is part of a geographic series name.
  let clean=normalize(text.replace(/\bshow us /g,"show "));
  for (let i=0;i<10;i++) {
    const previous=clean;
    clean=clean.replace(/^(?:please |(?:can|could|would) (?:u|you) )/,"")
      .replace(/^(?:what is happening with|what is the latest|i want to see|show a graph of|plot a chart of|give me a chart of|a chart of|a graph of|historical data for|time series of|show historical|show trend for|show me|plot me|could you show me|show|plot|chart|graph|draw|display|track|find|look up|pull up|get me|get|give me|let me see|see|quick chart of|looking for|what about|how about|how is|can i see|i need|need|any data on|do (?:you|we) have|where is|history of|trend in|data for) /,"")
      .replace(/^the /,"")
      .replace(/^(?:(?:historical|published|recorded|reported|available) )?(?:data points|time series|observations|readings|figures|numbers|statistics|values|data|series|indicator) (?:of|for|on|covering) /,"")
      .replace(/ (?:historical (?:data|series|indicator)|time series|data points|over time|for me|thank you|chart|graph|plot|please|thanks|trend|history|numbers|figures|readings|values|observations|data|series)$/,"").trim();
    if (clean===previous) break;
  }
  return clean;
}

function indexCatalog(items) {
  const postings=new Map(), byId=new Map(), exact=new Map(), descriptions=new Map(), named=new Map();
  function add(word,i) {
    const key=canonical(word);
    if (!postings.has(key)) postings.set(key,new Set());
    postings.get(key).add(i);
  }
  for (let i=0;i<items.length;i++) {
    const item=items[i];
    if (item.unavailable || item.projection_vintage) continue;
    if (item.id) byId.set(item.id,item);
    for(const key of literalDescriptions(item)) {
      if(!named.has(key))named.set(key,[]);
      if(!named.get(key).includes(item))named.get(key).push(item);
    }
    for (const name of [item.name,item.provider_name,item.code,item.id,...item.aliases||[]]) {
      if (typeof name!=="string" || !name.trim()) continue;
      const key=aliasKey(normalize(name));
      if (!exact.has(key)) exact.set(key,[]);
      if (!exact.get(key).includes(item)) exact.get(key).push(item);
      const description=descriptionKey(normalize(name));
      if (!descriptions.has(description)) descriptions.set(description,[]);
      if (!descriptions.get(description).includes(item)) descriptions.get(description).push(item);
    }
    let title=item.name+" "+(item.frequency || "");
    if (item.dashboardOrigin==="CPI Detail") title+=" prices inflation index";
    if (item.dashboardOrigin==="PCE Detail") {
      if (/prices \(PCE\)/i.test(item.name)) title+=" inflation index";
      if (/nominal PCE/i.test(item.name)) title+=" current dollar";
      if (/\(real PCE\)/i.test(item.name)) title+=" purchases";
    }
    if (item.quantity_index) {
      // Normalization contracts "United States" to "us". Index the original
      // word as well, so partial descriptions can still find this title.
      if (/\bUnited States\b/i.test(item.name)) add("united",i);
      if (/^net stock/i.test(item.name)) title+=" capital assets";
      if (/^investment/i.test(item.name)) title+=" fixed";
      if (/^depreciation/i.test(item.name)) title+=" asset";
    }
    if (!item.dashboardOrigin && (item.family==="CPI" || item.family==="PCE"))
      title+=" "+item.family+" inflation prices";
    if (item.family==="Expectations" && /\b(cpi|pce)\b/i.test(item.name)) title+=" inflation prices";
    if (item.id==="unemploy") title+=" number unemployed";
    if (/^receipts\b/i.test(item.name)) title+=" money collected";
    // Retain the expanded words for fragments as well as the abbreviation.
    const terms=normalize(title).split(" ");
    if (terms.includes("gdp")) terms.push("gross","domestic","product");
    if (terms.includes("pce") && /personal consumption expenditures/i.test(title)) terms.push("personal","consumption","expenditures");
    for (const w of terms) if (w && !articles.has(w)) add(w,i);
  }
  return {postings,byId,exact,descriptions,named};
}

function posting(catalog, word, retry) {
  const exact=catalog.postings.get(canonical(word));
  if ((exact && !retry) || word.length<5 || !/^[a-z]+$/.test(word)) return exact;
  // Recover adjacent key transpositions. Only search the current release.
  let hits=exact;
  for (let i=0;i<word.length-1;i++) {
    const changed=word.slice(0,i)+word[i+1]+word[i]+word.slice(i+2);
    const found=catalog.postings.get(canonical(changed));
    if (found) hits=hits ? new Set([...hits,...found]) : found;
  }
  return hits;
}

function search(phrase,items,archive,retry=false) {
  let catalog=catalogs.get(items);
  if (!catalog) {
    catalog=indexCatalog(items);
    catalogs.set(items,catalog);
  }
  const named=catalog.named.get(descriptionKey(phrase));
  if (named?.length) return named;
  const exact=catalog.exact.get(aliasKey(phrase));
  if (exact?.length) return exact;
  const description=catalog.descriptions.get(descriptionKey(phrase));
  if (description?.length) return description;
  // Rank a common interpretation first. If the same description also
  // fits narrower series, keep them available in the clarification.
  const preferred=!archive && catalog.byId.get(everyday(phrase));
  const matches=preferred ? [preferred] : [];
  const lists=[];
  for (const word of phrase.split(" ")) {
    if (!word || articles.has(word)) continue;
    const list=posting(catalog,word,retry);
    if (!list) return preferred ? matches : undefined;
    if (!lists.includes(list)) lists.push(list);
  }
  if (!lists.length) return preferred ? matches : undefined;
  lists.sort((a,b)=>a.size-b.size);
  outer: for (const i of lists[0]) {
    for (let j=1;j<lists.length;j++) if (!lists[j].has(i)) continue outer;
    if (items[i]!==preferred) matches.push(items[i]);
  }
  if (matches.length) return matches;
  if (!retry && archive) return search(phrase,items,archive,true);
}

export function lookup(text,items,vintage) {
  if (!text || text.length>300 || /[\[\];]|\b(?:vs|versus|compare|scatter|overlay|detrend|axis|instead|undo)\b/i.test(text)) return;
  if (vintage && release(text)!==vintage) return;
  if (!vintage && /\b(?:against|since|through)\b/i.test(text)) return;
  const phrase=subject(vintage ? text.replace(releaseName," ") : text);
  if (!phrase) return;
  if (!vintage) {
    const prices=householdPrices(phrase,items);
    if (prices) return prices;
  }
  const matches=search(phrase,items,vintage);
  if (matches) return vintage ? matches : collapseSeriesChoices(matches,phrase);
  return vintage ? undefined : lookupDescription(text,items);
}

const choiceItems=new WeakMap();
export function choiceLabels(items) {
  const labels=items.map(item=>{
    const name=item.name;
    const frequency=item.frequency && !name.toLowerCase().includes(item.frequency.toLowerCase()) ? item.frequency : "";
    return [name,frequency,item.horizon || item.level_unit || item.unit?.replaceAll("_"," ")].filter(Boolean).join(" · ");
  });
  const counts=new Map();
  for (const label of labels) counts.set(label,(counts.get(label)||0)+1);
  const result=labels.map((label,i)=>{
    const item=items[i];
    if (counts.get(label)===1) return label;
    return [label,item.group,item.code || item.id].filter(Boolean).join(" · ");
  });
  choiceItems.set(result,{items,keys:[]});
  return result;
}

// Large matches stay searchable. Only render the current page of buttons.
export function matchingIndexes(labels,filter) {
  // Fold Latin accents without discarding other scripts or their vowel marks.
  const filterKey=value=>normalize(String(value ?? "").normalize("NFD")
    .replace(/(\p{Script=Latin})\p{M}+/gu,"$1").normalize("NFC"),/[^\p{L}\p{M}\p{N}]+/gu);
  const query=filterKey(filter), choices=choiceItems.get(labels);
  const terms=query.split(" ").filter(Boolean);
  const indexes=[];
  for (let i=0;i<labels.length;i++) {
    if (terms.length) {
      // Reuse normalized keys across keystrokes for this set of choices only.
      const item=choices?.items[i];
      const keys=choices && (choices.keys[i] ??= {text:filterKey(labels[i])+" "+filterKey(item?.code)});
      const text=keys?.text ?? filterKey(labels[i]);
      if (!terms.every(term=>text.includes(term))) {
        if (!item) continue;
        keys.exact ??= [item.id,...item.aliases||[]].filter(value=>typeof value==="string").map(filterKey);
        if (!keys.exact.includes(query)) continue;
      }
    }
    indexes.push(i);
  }
  return indexes;
}

// Everyday price questions can refer to different baskets. Don't silently
// substitute the PCE category for CPI (or vice versa).
const households=[
  [/^(?:groceries|grocery|supermarkets?|food at home)$/, "saf11",73],
  [/^(?:eating out|dining out|restaurant(?: meals?)?|food away from home)$/, "sefv",235],
  [/^(?:electricity|electric|power|electric bills?)$/, "sehf01",170],
  [/^milk$/, "sefj01",86],
  [/^(?:hospitals?|hospital care|hospital services)$/, "semd01",183],
  [/^(?:prescription (?:meds|medications?|drugs?)|prescriptions)$/, "semf01",123],
  [/^(?:airfares?|airline fares?|flights?|plane tickets?|airline tickets?)$/, "setg01",207],
  [/^(?:auto|car|vehicle) (?:repairs?|maintenance)$/, "setd",192],
  [/^(?:used|secondhand|second hand) (?:cars?|autos?|vehicles?)$/, "seta02",13],
  [/^new (?:cars?|autos?|vehicles?)$/, "seta01",6],
  [/^(?:college|university)(?: tuition| fees)?$/, "seeb01",291],
  [/^(?:day ?care|preschool)$/, "seeb03",296],
  [/^child ?care$/, "seeb03",316],
  [/^eggs?$/, "sefh",88],
  [/^(?:apartments? rents?|rent|residential rent)$/, "seha",154],
  [/^(?:auto|car|vehicle) insurance$/, "sete",279]
];

export function priceChoices(text,items) {
  if (text.length>110 || /\b(?:cpi|pce)\b/i.test(text)) return;
  return householdPrices(subject(text),items);
}

function householdPrices(phrase,items) {
  const q=phrase.replace(/ at the store$/,"");
  const product=(/^insuring (?:a |an )?(?:car|auto|vehicle)$/.test(q) && "car insurance") ||
    q.match(/^(?:the )?(?:prices?|costs?) (?:of|for|to) (.+)$/)?.[1] ||
    q.match(/^what (.+) (?:costs?|charge|charges)$/)?.[1] ||
    q.match(/^(.+) (?:prices?|costs?|fees)$/)?.[1] ||
    q.match(/^how much (?:is|are) (.+)$/)?.[1] ||
    (/^(?:airfares?|electric bills?|apartment rents?)$/.test(q) && q);
  if (!product) return;
  const name=product.replace(/^(?:the |a |household )/,"");
  const pair=households.find(([pattern])=>pattern.test(name));
  if (!pair) return;
  const cpi=items.find(s=>s.id==="cpi_detail_"+pair[1]);
  const pce=items.find(s=>s.id==="pce_detail_price_"+pair[2]);
  if (!cpi || !pce) return;
  // Broader categories can share the same words ("milk" and "milk,
  // dairy products, and eggs"). Put the closest price indexes first.
  const other=search(phrase,items,false) || [];
  return [cpi,pce,...other.filter(item=>item!==cpi && item!==pce)];
}
