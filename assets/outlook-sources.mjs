// Forecast sources in the active ten-year inflation chart. Consumer beliefs,
// unit costs and market compensation each have one reading per horizon.
// They are never duplicated as separate CPI and PCE forecasts.
const sources={
  ny:{label:"NY Fed",title:"NY Fed expectations",terms:{"1Y":"exp_ny_1","3Y":"exp_ny_3","5Y":"exp_ny_5"},
    note:"Median expected inflation during the first, third or fifth year ahead."},
  mich:{label:"Michigan",title:"Michigan expectations",terms:{"1Y":"exp_mich_1","5–10Y":"exp_mich_5_10"},
    note:"Consumer expectations for the next year or the next 5–10 years."},
  cleveland:{label:"Cleveland Fed",title:"Cleveland Fed",terms:{"1Y":"exp_cleveland_1","5Y":"exp_cleveland_5","10Y":"exp_cleveland_10"},
    note:"Model estimates of average annual CPI inflation."},
  market:{label:"Treasury",title:"Market pricing",terms:{"1Y":"exp_market_1","5Y":"exp_market_5","10Y":"exp_market_10","5y5y":"exp_market_5_5"},
    note:"Inflation compensation includes risk premiums. 5y5y covers years six through ten."},
  bie:{label:"Atlanta Fed BIE",title:"Business costs",terms:{"1Y":"exp_bie"},
    note:"Businesses’ expected change in their own unit costs over the next year."},
  next:{label:"SPF PCE",title:"SPF PCE",terms:{"Next Q":"exp_spf_pce_next"},note:"Next quarter’s PCE inflation at an annual rate."},
  nextCore:{label:"SPF core PCE",title:"SPF core PCE",terms:{"Next Q":"exp_spf_core_pce_next"},note:"Next quarter’s core PCE inflation at an annual rate."},
  model:{label:"EconHeatmap",title:"EconHeatmap",terms:{"3M":3,"12M":12},
    note:"Annualized 3-month or 12-month growth after each series’ latest release."},
  spf:{label:"SPF",title:"SPF expectations",terms:{"1Y":1,"5Y":5,"10Y":10}}
};
const forwardTerms = {
  "3y2y":/\b3\s*(?:y|yrs?|years?)?\s*(?:forward\s*)?2\s*(?:y|yrs?|years?)\b/,
  "3y7y":/\b3\s*(?:y|yrs?|years?)?\s*(?:forward\s*)?7\s*(?:y|yrs?|years?)\b/,
  "5y5y":/\b(?:5\s*(?:y|yrs?|years?)?\s*(?:forward\s*)?5\s*(?:y|yrs?|years?)|5\s*(?:by|forward)\s*5)\b/
};
const spfQuarterTerms=["q0","q1","q2","q3","q4"];
const spfAnnualTerms=["y0","y1","y2"];
const spfLongTerms=Object.keys(sources.spf.terms);
const spfAllTerms=[...spfQuarterTerms,...spfAnnualTerms,...spfLongTerms,...Object.keys(forwardTerms)];
const spfFamily={cpi:"cpi",headline:"pce",core_cpi:"core_cpi",core:"core_pce"};

const aliases=[
  ["mich",/\b(?:mich(?:igan)?|u ?(?:of )?mich(?:igan)?|u of m|umich|michgen|michgan|michig[a-z]n|michgian|umsc)\b/],
  ["ny",/\b(?:n ?y(?: ?fed)?|new york(?: fed)?|newyorkfed|nyfrb|frbny|sce|survey of consumer expectations)\b/],
  ["cleveland",/\b(?:clevel?and|clev(?:e)?(?: ?fed)?|clevelandfed|clevland|clevleand|frbc|frb cleveland)\b/],
  ["market",/\b(?:break ?evens?|beis?|bei rates?|tips|treasur(?:y|ies)|market(?: based| implied)?|inflation compensation)\b/],
  ["bie",/\b(?:bie|atlanta(?: ?fed)?|atl ?fed|business inflation expectations|business unit costs?|firm unit costs?|frba)\b/],
  ["model",/\b(?:econ ?heat ?map|dashboard|barometer|your (?:model|forecasts?|own)|our (?:model|forecasts?|own)|in house|site(?:'s)? forecasts?)\b/],
  ["spf",/\b(?:spf|s p f|phil(?:ly|adelphia) ?fed|professional forecasters?|pros|philly survey|survey of professional forecasters|forecasters survey)\b/]
];

function requestedTerms(text,source) {
  const available=Object.keys(sources[source].terms);
  if (/\b(?:all|every|both) (?:the )?(?:terms?|horizons?|maturities|years?|periods?|bars?)\b/.test(text)) return available;
  const terms=new Set();
  let q=text.replace(forwardTerms["5y5y"],()=>{terms.add("5y5y");return " ";});
  if (source==="mich") q=q.replace(/\b5(?:y| year)? (?:to )?10 ?(?:y|yr|year)s?\b/g,()=>{terms.add("5–10Y");return " ";});
  if (/\b(?:short (?:run|term)|near term|(?<!\d )year ahead|next year)\b/.test(q)) terms.add(available[0]);
  if (/\b(?:long (?:run|term)|longer (?:run|term)|long horizon)\b/.test(q)) terms.add(source==="market"?"10Y":available.at(-1));
  if (/\b(?:next q(?:uarter|tr)?|quarter ahead)\b/.test(q)) terms.add(source==="model"?"3M":"Next Q");
  for (const m of q.matchAll(/\b(\d{1,2}) *(?:(years?|yrs?|y|months?|mos?|m)\b|(?=(?:and |& )?\d{1,2} *(?:y|m)))/g)) {
    const monthly=m[2]?.startsWith("m");
    const n=Number(m[1]);
    terms.add(monthly ? (n===12 && source!=="model" ? "1Y" : n+"M") : (n===1 && source==="model" ? "12M" : n+"Y"));
  }
  if (!terms.size) return available;
  if ([...terms].some(term=>!available.includes(term))) return null;
  return available.filter(term=>terms.has(term));
}

function normalize(text) {
  return text.toLowerCase().trim().replace(/['’]s\b/g,"").replace(/[-–—_,./?!:]/g," ")
    .replace(/\bone\b/g,"1").replace(/\bthree\b/g,"3").replace(/\bfive\b/g,"5").replace(/\bten\b/g,"10")
    .replace(/\btwelve\b/g,"12").replace(/\s+/g," ").trim();
}

function sourceTarget(q) {
  return q.replace(/ for (?:the )?(?:forecast|bars|outlook|expectations)$/,"").split(/\b(?:instead of|rather than|in place of)\b/)[0]
    .replace(/^(?:please )?(?:swap|replace|substitute) .+? (?:with|for|by) /,"")
    .replace(/^.*\bfrom .+? to /,"").replace(/^(?:change|switch|move) (?!to ).+? to /,"");
}

function spfTerms(text,core) {
  const forward=Object.entries(forwardTerms).filter(([,pattern])=>pattern.test(text)).map(([term])=>term);
  const plain=Object.values(forwardTerms).reduce((value,pattern)=>value.replace(pattern," "),text);
  const next=/\b(?:next q(?:uarter|tr)?|quarter ahead)\b/.test(plain);
  const current=/\b(?:current|this) q(?:uarter|tr)?\b/.test(plain);
  const quarterPath=/\b(?:quarterly|quarter by quarter)\b/.test(plain);
  const annualPath=/\b(?:annual|calendar year|q4 q4)\b/.test(plain);
  const explicitLong=/\b(?:1|5|10) ?(?:y|yrs?|years?)\b/.test(plain);
  const long=requestedTerms(plain,"spf");
  if (core && (forward.length || explicitLong || /\blong (?:run|term)\b/.test(plain)))
    return {error:"The SPF publishes long-horizon and forward rates for headline CPI and PCE."};
  if (forward.length) return [...(explicitLong && long || []),...forward];
  if (/\bforward (?:rates?|forecasts?|inflation)\b/.test(plain)) return Object.keys(forwardTerms);
  if (explicitLong) return long;
  if (quarterPath) return spfQuarterTerms;
  if (annualPath) return spfAnnualTerms;
  if (next || current) return next?["q1"]:["q0"];
  if (/\b(?:all|every)\b/.test(plain)) return core?[...spfQuarterTerms,...spfAnnualTerms]:spfAllTerms;
  if (core) return spfQuarterTerms;
  return long;
}

export function spfInflationRequest(text) {
  const normalized=normalize(text);
  if (normalized==="spf") return {kind:"spfOutlook",source:"spf",terms:[...spfLongTerms,"5y5y"]};
  const shortcut=/^(?:(?:show(?: me)?|plot|chart|give me) )?spf (1|5|10)(?: ?(?:years?|yrs?|y))?(?: (?:average|ahead))?(?: forecasts?)?$/.exec(normalized);
  if (shortcut) return {kind:"spfOutlook",source:"spf",terms:[shortcut[1]+"Y"]};
  const q=sourceTarget(normalized);
  const pair=/\b([15])[\s-]*(?:years?|yrs?|y)\s*(?:minus\b|[-−–—])\s*([15])[\s-]*(?:years?|yrs?|y)\b/i.exec(text);
  if (!aliases.at(-1)[1].test(q) ||
      (!pair && !/\b(?:cpi|pce|inflation|quarterly|annual|forward|5y5y|3y2y|3y7y)\b/.test(q)) ||
      /\b(?:since|from \d{4}|between \d{4}|historical|history|over time|scatter|recession|add|versus|vs|against|compare|accuracy|revisions?|disagreement|uncertainty|dispersion|probabilit(?:y|ies)|error|breakevens?|market|treasury|nowcast|gdp|unemployment|payrolls?|rates? of interest|interest rates?)\b/.test(q))
    return null;
  const cpi=/\b(?:cpi|consumer price index)\b/.test(q);
  const pce=/\b(?:pce|personal consumption expenditures?)\b/.test(q);
  if (pair && pair[1]!==pair[2]) {
    if (/\bcore\b/.test(q))
      return {kind:"spfOutlook",error:"The 5-year SPF forecasts are available for headline CPI and PCE."};
    const measure=cpi===pce ? undefined : (cpi?"cpi":"headline");
    return {kind:"spfOutlook",source:"spf",difference:pair.slice(1).map(Number),...(measure?{measure}:{})};
  }
  const core=/\bcore\b/.test(q);
  if (pce && !cpi && /\bnext q(?:uarter|tr)?\b/.test(q)) {
    // An explicit request for the next-quarter forecast can open the outlook
    // directly. The shorter catalog name still identifies its historical series.
    if (/^(?:(?:show(?: me)?|plot|display|give me) )?(?:the )?(?:latest )?next q(?:uarter|tr)? (?:spf|phil(?:ly|adelphia) fed) (?:core )?pce(?: inflation)? forecast$/.test(q))
      return {kind:"spfOutlook",source:core?"nextCore":"next",terms:["Next Q"],measure:core?"core":"headline"};
    return null;
  }
  const terms=spfTerms(q,core);
  if (!terms || terms.error) return terms?.error ? {kind:"spfOutlook",...terms} : null;
  if (!core && cpi!==pce && terms.length===1 &&
      (terms[0]==="10Y" || cpi && terms[0]==="1Y")) return null;
  // Keep the existing headline chart command when no additional horizon was named.
  if (!core && !/\b(?:all|every|quarterly|annual|forward|current quarter|this quarter|next quarter)\b/.test(q) &&
      !Object.values(forwardTerms).some(pattern=>pattern.test(q)) &&
      terms.join()===spfLongTerms.join()) return null;
  const measure=cpi===pce ? undefined : cpi ? (core?"core_cpi":"cpi") : (core?"core":"headline");
  return {kind:"spfOutlook",source:"spf",terms,...(measure?{measure}:{}),...(core?{core:true}:{})};
}

export function switchOutlook(text,previous) {
  const q=normalize(text);
  if (!q || /\b(?:sentiment|confidence|manufacturing|wages?|unemployment|gdp(?:now)?|mortgages?|sales|bond yields?|treasury yields?|recessions?|volatility|detrend|scatter|color|labels?|axis|yields?|spreads?|real rates?|debt|payrolls?|oil|historical series|history of|trade|stock|equities|housing|labor|money market|bond market|oil|financial conditions|market cap|pay|retail|economic activity)\b/.test(q)) return null;
  const target=sourceTarget(q);
  const specific=/\b(?:next q(?:tr|uarter)?|quarter ahead)\b/.test(target);
  const matches=aliases.filter(([,pattern])=>pattern.test(target));
  const sourceOnly=matches.length===1 && /^(?:(?:the )?(?:inflation )?(?:forecasts?|expectations|projections|outlook|survey))?$/
    .test(target.replace(matches[0][1],"").replace(/\bplease$/,"").trim());
  const followup=/^(?:(?:can you|could you|please|now|let's) )*(?:use|using|replace|switch|change|swap|substitute|try|same|back to|what about|how about|go with|put in|make it|only|just|swtich|swith)\b|\b(?:instead|on this chart|on the forecast chart|for the (?:bars|outlook|forecast))\b/.test(q);
  if ((matches.length || forwardTerms["5y5y"].test(target)) && !sourceOnly && !followup) return null;
  if (matches.length>1) return {error:"Choose one forecast source at a time."};
  let source=matches[0]?.[0];
  if (!source && forwardTerms["5y5y"].test(target)) source="market";
  if (specific && (source==="spf" || (!source && /\bpce\b/.test(target)))) {
    if (/\bcpi\b/.test(target) || (!/\bpce\b/.test(target) && previous.measure!=="headline"))
      return {error:"The next-quarter SPF series here covers PCE or core PCE. Which would you like?"};
    source=/\bcore\b/.test(target)?"nextCore":"next";
  }
  if (!source) {
    if (/\b(?:different|other|another|change|switch|replace|swap|alternative|available)\b/.test(q) &&
        /\b(?:forecasts?|expectations?|sources?|surveys?|projections?)\b/.test(q) && !/\d/.test(q))
      return {error:"Which source? Try Michigan, NY Fed, Cleveland Fed, Treasury breakevens, Atlanta Fed BIE, EconHeatmap or SPF."};
    // A horizon by itself edits the last forecast, but a date-range command
    // such as "last 5 years" must remain a date-range command.
    const rest=q.replace(/^(?:(?:can you|please|now|show|use|keep|make it|switch to|change to|just|only|the|give me|do|what about|how about|go back to|let s see) )+/,"")
      .replace(/ (?:only|instead|please)$/,"").replace(/ (?:expectations?|forecasts?|horizons?|bars?)$/,"");
    if (!/^all (?:horizons|bars|forecasts|terms)$/.test(q.replace(/^.*\ball /,"all ")) &&
        !/^(?:\d{1,2}(?: *(?:years?|yrs?|y|m|months?|mos?))? (?:and |& )?)*\d{1,2} *(?:years?|yrs?|y|m|months?|mos?)(?: ahead)?$/.test(rest)) return null;
    if (previous.source==="sep") return {error:"The Fed’s projections are annual. Choose a calendar year for the last bar."};
    source=previous.source || "spf";
  }
  if (/\b(?:add|compare|versus|vs|against|subtract|remove)\b/.test(q) && !/\b(?:instead|replace|switch)\b/.test(q)) return null;
  const terms=source==="spf" ? spfTerms(target,Boolean(previous.core || ["core","core_cpi"].includes(previous.measure)))
    : requestedTerms(target,source);
  if (terms?.error) return terms;
  if (!terms) return {error:sources[source].label+" offers "+Object.keys(sources[source].terms).join(", ")+". Which horizon would you like?"};
  const {difference,endYear,...outlook}=previous;
  return {...outlook,source,terms};
}

export function referenceIds(command) {
  if (!command.source || command.source==="spf" || command.source==="sep") return [];
  const spec=sources[command.source || "spf"];
  return (command.terms || Object.keys(spec.terms)).map(t=>spec.terms[t]).filter(id=>typeof id==="string");
}

export function forecastDifference(spf,lines,[first,second]) {
  if (!spf) throw Error("The SPF survey is temporarily unavailable.");
  const terms=[first+"Y − "+second+"Y"];
  const bars=lines.map(({id,label})=>{
    const a=spf[spfFamily[id]]?.[first]?.estimate;
    const b=spf[spfFamily[id]]?.[second]?.estimate;
    if (!Number.isFinite(a) || !Number.isFinite(b)) throw Error("The SPF forecasts for "+label+" are unavailable.");
    return {id,label,forecasts:[{estimate:Number((a-b).toFixed(4)),components:[a,b]}]};
  });
  return {sourceKey:"spf",referenceIds:[],date:spf.survey,terms,bars,difference:[first,second],
    subtitle:spf.survey+" SPF · Percentage points",
    note:"Difference between the "+first+"-year and "+second+"-year forecasts from the same survey. The one-year rate compounds the next four quarterly medians.",
    source:"Philadelphia Fed Survey of Professional Forecasters"};
}

export function forecastBars(command,snapshot,lines,series,sep) {
  if (command.source==="sep") {
    // Only published annual medians. The Taylor calculator's interpolation
    // and carry-forward assumptions do not apply to this forecast chart.
    const years=Object.keys(sep?.years || {}).filter(y=>/^\d{4}$/.test(y)).sort();
    if (!years.length || !sep.date) throw Error("The Fed’s projections are temporarily unavailable.");
    const terms=years.filter(y=>Number(y)<=command.endYear);
    if (!terms.length) throw Error("The latest Fed projections start in "+years[0]+".");
    const bars=lines.map(({id,label})=>({id,label:label+" SEP",forecasts:terms.map(term=>{
      const estimate=sep.years[term][id];
      if (!["headline","core"].includes(id) || !Number.isFinite(estimate))
        throw Error("The Fed’s "+label+" projection for "+term+" is unavailable.");
      return {term,period:term,estimate};
    })}));
    const limit=command.endYear>Number(terms.at(-1)) ? " · Available through "+terms.at(-1) : "";
    return {sourceKey:"sep",barTitle:"Fed projections",sourceName:"FOMC Summary of Economic Projections",
      date:sep.date,terms,bars,referenceIds:[],subtitle:"Fed SEP · "+sep.date+" · Median Q4-over-Q4 inflation"+limit,
      note:"Each bar shows the median change in the price index from the prior fourth quarter."};
  }
  const key=command.source || "spf",spec=sources[key];
  const terms=command.terms || Object.keys(spec.terms);
  const info={sourceKey:key,barTitle:spec.title,sourceName:spec.label,terms,referenceIds:referenceIds(command)};
  if (key==="spf") {
    const spf=snapshot.spf_inflation;
    if (!spf) throw Error("The SPF survey is temporarily unavailable.");
    const year=Number(spf.survey.slice(0,4));
    const quarter=Number(spf.survey.at(-1));
    const bars=lines.map(l=>({label:l.label+" SPF",id:l.id,forecasts:terms.map(t=>{
      const term=spec.terms[t] ?? t;
      const point=spf[spfFamily[l.id]]?.[term];
      if (!Number.isFinite(point?.estimate)) throw Error("The SPF "+l.label+" "+t+" forecast is unavailable.");
      const offset=Number(t.slice(1));
      const period=t.startsWith("q") ? (year+Math.floor((quarter-1+offset)/4))+" Q"+((quarter-1+offset)%4+1)
        : t.startsWith("y") ? String(year+offset) : "";
      return {term,...(period?{period}:{}),...point};
    })}));
    const fiveYear=terms.length===1 && terms[0]==="5Y";
    const subtitle=fiveYear
      ? [spf.survey+" SPF 5-year median",...lines.map((line,index)=>line.label+" "+bars[index].forecasts[0].estimate.toFixed(1)+"%")].join(" · ")
      : spf.survey+" SPF · Whiskers show the 25th–75th percentiles of responses.";
    return {...info,bars,date:spf.survey,subtitle,
      note:fiveYear ? "The five-year average starts in "+year+". Whiskers show the 25th–75th percentiles of responses." :
        terms.some(t=>t.startsWith("q") || t.startsWith("y"))?
        "Quarterly forecasts are annualized. Calendar-year forecasts are Q4/Q4.":
        "1Y compounds the next four quarterly medians. 5Y and 10Y start in "+year+
        ". Forward rates are the Philadelphia Fed’s published medians.",
      sourceName:"Philadelphia Fed Survey of Professional Forecasters"};
  }
  if (key==="model") {
    const bars=lines.map(l=>({label:l.label+" forecast",id:l.id,forecasts:terms.map(t=>{
      const value=snapshot.outlook_models?.[l.id]?.[spec.terms[t]];
      if (!Number.isFinite(value?.value)) throw Error("The dashboard forecasts are temporarily unavailable.");
      return {term:t,estimate:value.value,period:value.target_end};
    })}));
    return {...info,bars,date:spec.label,note:spec.note,subtitle:"EconHeatmap forecasts · "+spec.note};
  }
  const forecasts=terms.map(t=>{
    const item=series(spec.terms[t]),period=item?.through;
    const estimate=item?.rates?.reported?.[snapshot.dates.indexOf(period)];
    if (!Number.isFinite(estimate)) throw Error(spec.label+" "+t+" is unavailable. The chart is unchanged.");
    return {term:t,estimate,period};
  });
  const date=[...new Set(forecasts.map(f=>f.period))].sort().map(period=>{
    const [year,m]=period.split("-");
    return "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ")[Number(m)-1]+" "+year;
  }).join(" / ");
  return {...info,bars:[{label:spec.label,forecasts}],date,note:spec.note,subtitle:spec.label+" · "+date+" · "+spec.note};
}
