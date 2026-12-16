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
  spf:{label:"SPF",title:"SPF forecasts",terms:{"1Y":1,"5Y":5,"10Y":10}}
};

const aliases=[
  ["mich",/\b(?:mich(?:igan)?|u ?(?:of )?mich(?:igan)?|u of m|umich|michgen|michgan|michig[a-z]n|michgian|umsc)\b/],
  ["ny",/\b(?:n ?y(?: ?fed)?|new york(?: fed)?|newyorkfed|nyfrb|frbny|sce|survey of consumer expectations)\b/],
  ["cleveland",/\b(?:clevel?and|clev(?:e)?(?: ?fed)?|clevelandfed|clevland|clevleand|frbc|frb cleveland)\b/],
  ["market",/\b(?:break ?evens?|beis?|bei rates?|tips|treasur(?:y|ies)|market(?: based| implied)?|inflation compensation|5y ?5y|5 ?yr ?5 ?yr|5 ?year 5 ?year|5 ?by ?5|5 ?forward ?5)\b/],
  ["bie",/\b(?:bie|atlanta(?: ?fed)?|atl ?fed|business inflation expectations|business unit costs?|firm unit costs?|frba)\b/],
  ["model",/\b(?:econ ?heat ?map|dashboard|barometer|your (?:model|forecasts?|own)|our (?:model|forecasts?|own)|in house|site(?:'s)? forecasts?)\b/],
  ["spf",/\b(?:spf|s p f|phil(?:ly|adelphia) ?fed|professional forecasters?|pros|philly survey|survey of professional forecasters|forecasters survey)\b/]
];

function requestedTerms(text,source) {
  const available=Object.keys(sources[source].terms);
  if (/\b(?:all|every|both) (?:the )?(?:terms?|horizons?|maturities|years?|periods?|bars?)\b/.test(text)) return available;
  const terms=new Set();
  let q=text.replace(/\b(?:5y ?5y|5 ?yr ?5 ?yr|5 ?year 5 ?year|5 ?by ?5|5 ?forward ?5)\b/g,()=>{terms.add("5y5y");return " ";});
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

export function switchOutlook(text,previous) {
  const q=text.toLowerCase().trim().replace(/['’]s\b/g,"").replace(/[-–—_,./?!:]/g," ")
    .replace(/\bone\b/g,"1").replace(/\bthree\b/g,"3").replace(/\bfive\b/g,"5").replace(/\bten\b/g,"10")
    .replace(/\btwelve\b/g,"12").replace(/\s+/g," ").trim();
  if (!q || /\b(?:sentiment|confidence|manufacturing|wages?|unemployment|gdp(?:now)?|mortgages?|sales|bond yields?|treasury yields?|recessions?|volatility|detrend|scatter|color|labels?|axis|yields?|spreads?|real rates?|debt|payrolls?|oil|historical series|history of|trade|stock|equities|housing|labor|money market|bond market|oil|financial conditions|market cap|pay|retail|economic activity)\b/.test(q)) return null;
  // Only treat a short source name or a request about the forecast bars as an edit.
  const intent=/\b(?:expectations?|expecations?|expectatons?|on this chart|exps?|expctns?|fore?ca?sts?|forcasts?|fcsts?|outlook|projections?|predictions?|estimates?|bars?|survey|instead|use|using|replace|switch|change|swap|substitute|try|same chart|back to|what about|how about|go with|same with|show|plot|put|give me|make|lets do|only|just|horizons?|swtich|swith)\b/;
  const target=q.replace(/ for (?:the )?(?:forecast|bars|outlook|expectations)$/,"").split(/\b(?:instead of|rather than|in place of)\b/)[0]
    .replace(/^(?:please )?(?:swap|replace|substitute) .+? (?:with|for|by) /,"")
    .replace(/^.*\bfrom .+? to /,"").replace(/^(?:change|switch|move) (?!to ).+? to /,"");
  const specific=/\b(?:next q(?:tr|uarter)?|quarter ahead)\b/.test(target);
  const matches=aliases.filter(([,pattern])=>pattern.test(target)).map(([key])=>key);
  if (matches.length>1) return {error:"Choose one forecast source at a time."};
  let source=matches[0];
  if (source==="spf" && /\bcore\b/.test(target) && !specific)
    return {error:"Core PCE has a next-quarter SPF forecast here. Try “next quarter core PCE SPF”."};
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
    source=previous.source || "spf";
  } else if (!intent.test(q) && q.split(" ").length>7) return null;
  if (/\b(?:add|compare|versus|vs|against|subtract|remove)\b/.test(q) && !/\b(?:instead|replace|switch)\b/.test(q)) return null;
  const terms=requestedTerms(target,source);
  if (!terms) return {error:sources[source].label+" offers "+Object.keys(sources[source].terms).join(", ")+". Which horizon would you like?"};
  return {...previous,source,terms};
}

export function referenceIds(command) {
  const spec=sources[command.source || "spf"];
  return (command.terms || Object.keys(spec.terms)).map(t=>spec.terms[t]).filter(id=>typeof id==="string");
}

export function forecastBars(command,snapshot,lines,series) {
  const key=command.source || "spf",spec=sources[key];
  const terms=command.terms || Object.keys(spec.terms);
  const info={sourceKey:key,barTitle:spec.title,sourceName:spec.label,terms,referenceIds:referenceIds(command)};
  if (key==="spf") {
    const spf=snapshot.spf_inflation;
    if (!spf) throw Error("The SPF survey is temporarily unavailable.");
    const year=Number(spf.survey.slice(0,4));
    const bars=lines.map(l=>({label:l.label+" SPF",id:l.id,forecasts:terms.map(t=>{
      const term=spec.terms[t];
      return {term,...spf[l.id==="cpi"?"cpi":"pce"][term]};
    })}));
    return {...info,bars,date:spf.survey,subtitle:spf.survey+" SPF · Whiskers show the 25th–75th percentiles of forecasts.",
      note:"1Y compounds the next four quarterly medians. 5Y and 10Y are median annual averages for "+
        year+"–"+(year+4)+" and "+year+"–"+(year+9)+". Ranges use individual responses.",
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
