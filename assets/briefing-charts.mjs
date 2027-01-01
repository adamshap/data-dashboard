import {switchOutlook,forecastBars,forecastDifference,referenceIds,spfInflationRequest} from "./outlook-sources.mjs";
import {expectationIds,expectationModel,expectationRows,expectationConfig} from "./inflation-expectations.mjs?v=14";
import {fomcModel,fomcRows,fomcConfig,toneControls} from "./fomc-tone.mjs?v=10";
export {comparisonControls} from "./comparison-series.mjs?v=1";
export {toneKeys} from "./fomc-tone.mjs?v=10";
export {switchOutlook,referenceIds,toneControls};

const palette=["#29567c","#53802c","#a66813"];
const linePalette=["#29567c","#b94f41","#00849a"];
const benchmark="#a22925";
const horizons=[["y/y","year"],["6m ann.","six"],["3m ann.","three"],["1m ann.","annualized"]];
const monthNames="january february march april may june july august september october november december".split(" ");
const dateText="(?:\\d{4}-(?:0[1-9]|1[0-2])|(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?) +\\d{4}|\\d{4})";
const monthWord="(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const yearRange="('?(?:19\\d{2}|20\\d{2}|\\d{2}))\\s*(?:-|to|through)\\s*('?(?:19\\d{2}|20\\d{2}|\\d{2}))";
const number=Number.isFinite;
const pct=(now,then,power=1)=>number(now)&&then>0 ? 100*((now/then)**power-1) : null;
const mean=values=>values.length ? values.reduce((a,b)=>a+b,0)/values.length : null;

function dateKey(text,last=false) {
  if (/^\d{4}-\d{2}$/.test(text)) return text;
  if (/^\d{4}$/.test(text)) return text+(last?"-12":"-01");
  const [name,year]=text.split(/ +/);
  const month=monthNames.findIndex(item=>item.startsWith(name.slice(0,3)));
  return year+"-"+String(month+1).padStart(2,"0");
}
function monthLabel(date) {
  const month=monthNames[Number(date.slice(5))-1];
  return month[0].toUpperCase()+month.slice(1)+" "+date.slice(0,4);
}
function fullYear(value) {
  const year=value.replace(/^'/,"");
  return year.length===4 ? year : (Number(year)>=70?"19":"20")+year;
}
function normalizedRequest(text) {
  return text.trim().toLowerCase().replace(/[–—]/g,"-").replace(/[’‘]/g,"'").replace(/[.!?]+$/,"")
    .replace(new RegExp("\\b("+monthWord+")[ .'-]*('?(?:19\\d{2}|20\\d{2}|\\d{2}))\\b","g"),(_,month,year)=>month+" "+fullYear(year))
    .replace(/\b(19\d{2}|20\d{2})m(0?[1-9]|1[0-2])\b/g,(_,year,month)=>year+"-"+month.padStart(2,"0"))
    .replace(/(?<![\d/])(0?[1-9]|1[0-2])\/('?(?:19\d{2}|20\d{2}|\d{2}))(?![\d/])/g,(_,month,year)=>fullYear(year)+"-"+month.padStart(2,"0"))
    .replace(/\b(since|from|through|thru) +'(\d{2})\b/g,(_,word,year)=>word+" "+fullYear(year))
    .replace(/\bthru\b/g,"through");
}
function benchmarkMatch(q) {
  const suffix=q.match(new RegExp(yearRange+"\\s+(?:average|avg|mean|baseline|benchmark)\\b"));
  const prefix=q.match(new RegExp("\\b(?:baseline|benchmark|average|avg|vs\\.?|v\\.)\\s+(?:(?:of|to|is)\\s+)?"+yearRange+"(?![\\d-])"));
  // In "2020-04 benchmark 2016-2019" the ISO month belongs to the chart.
  if (prefix && suffix && /^\d{4}-(?:0[1-9]|1[0-2])\s/.test(suffix[0]) &&
      prefix.index===suffix.index+suffix[0].search(/[a-z]/)) return prefix;
  return suffix || prefix;
}

const explicitMonthPattern=new RegExp("^(?:\\d{4}-\\d{2}|"+monthWord+" +\\d{4})$");
export function comparisonMonth(text) {
  const q=normalizedRequest(text);
  return explicitMonthPattern.test(q)?dateKey(q):null;
}
export function resolveOilMonth(text,available,benchmark="WTI") {
  const month=comparisonMonth(text);
  if (!month) return null;
  const date=available.find(day=>day?.startsWith(month+"-"));
  return date ? {date} : {error:"Choose a month available in the "+benchmark+" dropdown."};
}

export function parse(text, previous) {
  const q=normalizedRequest(text);
  // Let the series parser handle ISMI. Bare "CPI momentum" still opens the horizon chart.
  if (/\b(?:ismi|inflation (?:shock )?momentum(?: index)?)\b/.test(q)) return null;
  const oil=q.replace(/^(?:please |(?:can|could) you |(?:show|plot|graph|chart)(?: me)? |the |a |latest )+/,"");
  const curve=oil.match(/^(?:(?:ice )?(?:wti|brent)(?: (?:crude(?: oil)?|oil))?|(?:crude )?oil) (?:futures?(?: prices?)?(?: (?:yield )?curve| chart)?|forward curve|yield curve)(?: (?:(?:for|as of|in) )?(.+))?$/);
  if (curve && (!curve[1] || explicitMonthPattern.test(curve[1]))) {
    const request={kind:"oilCurve",benchmark:/\bwti\b/.test(oil)?"wti":"brent"};
    if (curve[1]) request.oilMonth=curve[1];
    return request;
  }
  // A calendar cutoff asks for dated projections, not a fixed-horizon expectation.
  const annual=q.match(/^(?:(?:chart|show|plot|graph|display)(?: me)? )?(?:the )?(?:(?:fed|fomc|sep) )?(?:(headline|core) )?(?:pce(?: price)? (?:inflation )?|inflation )(?:forecasts?|projections?) (?:out )?(?:to|through|until) (20\d\d)$/);
  if (annual) return {kind:"spfOutlook",source:"sep",measure:annual[1]==="core"?"core":"headline",endYear:Number(annual[2])};
  const spf=spfInflationRequest(q);
  if (spf) return spf;
  const ownsCpi=/\b(?:cpi|consumer price index)\b/.test(q);
  const mentionsPce=/\b(?:pce|personal consumption expenditures?)\b/.test(q);
  if ((ownsCpi || mentionsPce) &&
      /\b(?:for?e?casts?|fcsts?|projections?|outlook|spf|survey of professional forecasters)\b/.test(q) &&
      !/\b(?:core|excluding|nowcasts?|forecast errors?|accuracy|revisions?|no forecasts?|without forecasts?)\b/.test(q)) {
    if (ownsCpi && mentionsPce) return {kind:"spfOutlook"};
    // Preserve standalone SPF time series and other providers' forecasts. The
    // composite view is for requests that pair the actuals with an outlook.
    const measure=q.replace(/\b(?:consumer price index|personal consumption expenditures?|cpi|pce)\b/,"measure");
    const join=measure.match(/\bmeasure\b(?:\s+(?:price index|inflation|deflator|yoy|y\/y|history|historical|actuals?))*\s*(?:,|with\b|w\/|w\b|and\b|plus\b|including\b|incl\b|&|\+)\s*(.*)$/);
    if (join && !/\b(?:real|nominal|trimmed|median|ex|less|food|energy|shelter|goods|services|spending|contributions?|cbo|omb|cleveland|fomc)\b/.test(q) &&
        /^(?:(?:the|its|latest|annual|spf|philly fed|philadelphia fed|survey of professional forecasters|1,? 5,? (?:and )?10[ -]?(?:yr|year))\s+)*(?:for?e?casts?|fcsts?|projections?|outlook|spf)\b/.test(join[1]))
      return {kind:"spfOutlook",measure:ownsCpi?"cpi":"headline"};
  }
  if (/^(?:(?:show(?: me)?|plot|display|give me) )?(?:the |a )?(?:frequency bar chart|bar chart by frequency)(?: please)?$/.test(q)) {
    return previous?.kind==="headline" ? {...previous} :
      {kind:"headline",family:"pce",end:null,years:["2016","2019"],only:null};
  }
  if (/^(?:back to (?:the )?(?:chart|time series)|(?:exit|close) (?:the )?briefing chart|exit snapshot)$/.test(q)) return {kind:"exit"};
  const ownsPce=/\b(?:pce|personal consumption expenditures? price index)\b/.test(q);
  const labor=(/\b(?:real (?:labor|labour) (?:income|earnings|comp(?:ensation)?|pay)|real (?:aggregate payrolls|payroll income|wage bill|aggregate compensation)|(?:labor|labour) income(?: growth)?[, ]+real|pce.deflated (?:ces|compensation|aggregate payrolls)|(?:payrolls|compensation).*adjusted (?:for|by) (?:the )?pce)\b/.test(q) ||
    new Set(q.match(/\b(?:ces|eci|nipa)\b/g)).size>=2) &&
    !/\b(?:tabulate|table|definition|what does)\b/.test(q);
  const trio=/\b(?:super[ -]?core|nonhousing services)\b/.test(q)&&/\b(?:housing|shelter)\b/.test(q)&&/\b(?:core )?goods\b/.test(q);
  const group=trio||/\b(?:key (?:spending )?categories|(?:category|component|sector) (?:breakdown|trends|bars|snapshot)|(?:core|cpi) (?:categories|components|breakout|buckets|pieces|split)|core cpi (?:mix|comps)|inflation breakdown)\b/.test(q);
  const horizonCount=new Set([...q.matchAll(/\b(12|6|3|1)[ -]*(?:months?|mos?|m)\b/g)].map(match=>match[1])).size;
  const trendBars=/\b(?:trend(?:s|ing)?[ -]+(?:bar(?:s| charts?| plots?| graphs?)|columns?)|(?:bar(?:s| charts?| plots?| graphs?)|columns?) (?:of|for|showing) (?:[^,.]+ )?trends?)\b/.test(q);
  const barsByHorizon=/\b(?:bars?|columns?|grouped|side.by.side)\b/.test(q) &&
    /\b(?:by|across|at|for|over) (?:the )?(?:(?:different|multiple|several|each|four|growth|inflation|annualized|annualised) )*(?:frequenc(?:y|ies)|horizons?|(?:lookback |time )?windows?|tenors?|intervals?|period lengths?|time spans?|time[ -]?frames?)\b/.test(q);
  const frequencyChart=/\b(?:frequency (?:bar )?(?:chart|plot|graph)|(?:cpi|pce)(?: inflation)? (?:by|across) (?:frequency|(?:time |lookback )?windows?|time[ -]?frames?)|(?:cpi|pce)(?: inflation)? pace)\b/.test(q);
  const horizonsRequest=trendBars || barsByHorizon || frequencyChart ||
    /\b(?:(?:inflation|cpi|pce) trends|momentum|horizons?|snap(?:shot)?|scorecard|report card|quick[ -]?look|grouped bars|run rates?|rates? at a glance|pulse|dashboard bars|1m\/3m\/6m\/12m|2016\s*-\s*19 average)\b/.test(q)
    || horizonCount>=2 || /\b(?:(?:1\s*[,/]\s*3\s*[,/]\s*6\s*(?:[,/&]|and)\s*12)|(?:12\s*[,/]\s*6\s*[,/]\s*3\s*(?:[,/&]|and)\s*1))\b/.test(q);
  const benchmark=benchmarkMatch(q);
  // A benchmark such as "2009-12 average" is not a December 2009 reading.
  const dated=labor||!benchmark?q:q.replace(benchmark[0]," ");
  const allDates=[...dated.matchAll(new RegExp("\\b"+dateText+"\\b","g"))].map(m=>m[0]);
  const comparisonSnapshot=/\bheadline\s*[/+&]\s*core\s+(?:cpi|pce)\b/.test(q)&&allDates.some(d=>!/^\d{4}$/.test(d));
  const years=benchmark?.slice(1,3).map(fullYear)||(labor?["2018","2019"]:["2016","2019"]);
  if (!labor && !(ownsCpi&&(group||horizonsRequest||comparisonSnapshot) ||
                  ownsPce&&(horizonsRequest||comparisonSnapshot||/\bcore pce by category\b/.test(q)) || trio&&!ownsPce)) return null;
  const family=ownsPce&&!ownsCpi ? "pce" : "cpi";
  const start=q.match(new RegExp("(?:since|from|starting in) ("+dateText+")"))?.[1] || q.match(/\b((?:19|20)\d{2})(?:\+|\s*-\s*(?:now|today|present))/)?.[1];
  const end=dated.match(new RegExp("(?:as of|as-of|through|ending(?: in)?|(?:snapshot|bars|trends) (?:for|in)|for) ("+dateText+")"))?.[1]
    || dated.match(new RegExp("from "+dateText+" to ("+dateText+")"))?.[1];
  const names=Object.entries({ces:/\bces\b|\bpayroll earnings\b/,eci:/\beci\b|employment cost index/,nipa:/\bnipa\b|\bbea compensation\b/}).filter(([,re])=>re.test(q)).map(([name])=>name);
  if (labor) return {kind:"labor",start:start?dateKey(start):"2018-01",end:end?dateKey(end,true):null,years,names:names.length?names:null};
  const snapshotEnd=end || allDates.find(d=>!/^\d{4}$/.test(d));
  const byCategory=group || /\bcore pce by category\b/.test(q) ||
    horizonsRequest && /\b(?:by (?:category|component|sector)|pce (?:categories|components))\b/.test(q);
  const headline=/\bheadline\b/.test(q), core=/\bcore\b/.test(q);
  return {kind:byCategory?"components":"headline",family,
    end:snapshotEnd?dateKey(snapshotEnd,true):null,years,only:byCategory||headline===core?null:core?"core":"headline"};
}

// Only a measure substitution is contextual. Explicit transformations,
// comparisons with other data and requests for a new plot retain normal routing.
export function switchMeasure(text,previous) {
  if (previous.kind!=="headline" && previous.kind!=="spfOutlook") return null;
  const request=normalizedRequest(text).replace(/[,;:]/g," ").replace(/\s+/g," ").trim()
    .replace(/\bconsumer price index\b/g,"cpi")
    .replace(/\bpersonal consumption expenditures?(?: price index)?\b/g,"pce")
    .replace(/^(?:(?:now|please|pls|ok|but|and|then|can you|could you|would you|let's|i meant|i wanted) )+/,"");
  // Require a reference to the open chart before substituting its measure.
  const reference=/\b(?:same|instead|just|only|it|this|that|both|version)\b/;
  const substitution=/^(?:(?:show(?: me| us)?|plot|graph|give me|display|run) )?(?:for|using|with|in)\b|^(?:do|make|use|try|repeat|redo|switch|swap|change|convert|replace|what about|how about)\b/;
  if (!reference.test(request) && !substitution.test(request)) return null;
  const q=request
    .replace(/^(?:show(?: me| us)?|plot|graph|give me|display|run|do|make|use|try|repeat|redo|switch|swap|change|convert|replace|what about|how about) /,"")
    .replace(/^(?:the exact same|this same|that same|the same|this exact|this|that|it|these|those|one|the|same|my|current)(?: (?:thing|one|chart|graph|plot|bars|snapshot|view|version|format|analysis|measure|series|trend bar chart|forecast chart|inflation chart))?(?: but)? /,"")
    .replace(/^(?:for|in|with|using|to|on|as|but|instead use|instead of (?:cpi|pce) use|from (?:cpi|pce) to|(?:cpi|pce) (?:with|for|to)) /,"")
    .replace(/^(?:for|using|the) /,"")
    .replace(/(?: (?:please|pls|instead|only|now|too|as well|rather|instead of (?:cpi|pce)))+$/,"");
  const match=/^(?:(?:just|only) )?(?:(core|headline) )?(cpi|pce|both(?: measures)?|cpi (?:and|&|vs) pce|pce (?:and|&|vs) cpi)(?: inflation| price index)?(?: version)?$/.exec(q);
  if (!match) return null;
  const [,scope,family]=match;
  const both=family!=="pce" && family!=="cpi";
  if (previous.kind==="headline") {
    if (both) return null;
    return {...previous,family,only:scope || previous.only};
  }
  if (previous.source==="sep" && family!=="pce")
    return {error:"The Fed’s projections cover PCE and core PCE. Try annual SPF forecasts for CPI."};
  const nextQuarter=["next","nextCore"].includes(previous.source);
  if (nextQuarter && family!=="pce")
    return {error:"This next-quarter SPF series is specific to PCE. Try “CPI with forecasts” for the CPI outlook."};
  const result={...previous};
  const core=scope ? scope==="core" : Boolean(previous.core || ["core_cpi","core"].includes(previous.measure));
  if (nextQuarter) result.source=core?"nextCore":"next";
  if (core) {
    result.core=true;
    if (scope==="core" && (!previous.source || previous.source==="spf")) {
      result.terms=previous.terms?.filter(term=>/^[qy]\d$/.test(term));
      if (!result.terms?.length) result.terms=["q0","q1","q2","q3","q4"];
    }
  } else delete result.core;
  if (both) delete result.measure;
  else result.measure=family==="cpi" ? (core?"core_cpi":"cpi") : (core?"core":"headline");
  return result;
}

export function edit(text,previous) {
  const q=normalizedRequest(text);
  const measure=switchMeasure(text,previous);
  if (measure) return measure;
  if (previous.kind==="oilCurve" || previous.kind==="fomcTone") return null;
  if (previous.kind==="spfOutlook") return switchOutlook(q,previous);
  if (previous.kind==="expectations" && previous.expectView==="history") {
    const period=q.match(/^(?:show )?(?:(?:the )?(?:past|last) )?(1|2|3|5|10|15|20)[ -]?(?:years?|yrs?|y)$/);
    if (period || /^(?:show )?(?:all(?: history)?|full history)$/.test(q))
      return {...previous,expectYears:period?.[1] || "all",expectStart:undefined,expectEnd:undefined};
    const range=q.match(new RegExp("^(?:from|since) ("+dateText+")(?: (?:to|through) ("+dateText+"|latest))?$"));
    if (range) return {...previous,expectStart:dateKey(range[1]),
      expectEnd:range[2] && range[2]!=="latest"?dateKey(range[2],true):undefined};
  }
  if (previous.kind==="waterfall") {
    const range=q.match(new RegExp("^(?:from|since) ("+dateText+")(?: (?:to|through) ("+dateText+"|latest))?$"));
    if (range) {
      const next={...previous,from:dateKey(range[1]),
        to:!range[2]?previous.to:range[2]==="latest"?null:dateKey(range[2],true)};
      if (range[2]) delete next.followLatest;
      return next;
    }
  }
  const date=q.match(new RegExp("^(?:(?:use|same|set (?:the )?month to|switch to|as of|through) )?("+dateText+")$"));
  if (previous.kind!=="labor" && (date || /^(?:use )?(?:latest|last print|latest month)$/.test(q))) {
    // The saved bar month is independent of History's calendar.
    if (previous.kind==="expectations" && previous.expectView==="history") {
      if (date && q.startsWith("as of "))
        return {error:"Choose Bar chart to select a survey month. To end History at that month, say “through "+date[1]+"”."};
      return {...previous,expectEnd:date?dateKey(date[1],true):undefined};
    }
    if (previous.kind==="expectations" && ["change","range"].includes(previous.expectView))
      return date ? {error:"This view ends at the latest survey. Choose Bar chart to select a survey month."} : {...previous};
    const end=date?dateKey(date[1],true):null;
    if (previous.kind==="waterfall") {
      const next={...previous,to:end};
      delete next.followLatest;
      return next;
    }
    return {...previous,end};
  }
  if (previous.kind==="expectations") return null;
  const window=q.match(new RegExp("^(since|from|through|as of) ("+dateText+")$"));
  if (window && previous.kind==="labor") {
    return /^(?:since|from)$/.test(window[1]) ? {...previous,start:dateKey(window[2])} : {...previous,end:dateKey(window[2],true)};
  }
  if (!/^(?:(?:use|change|set) (?:the )?)?(?:baseline|benchmark|average|avg|vs\.?|v\.)\s+/.test(q)
      && !new RegExp("^"+yearRange+" (?:average|avg|mean|baseline|benchmark)$").test(q)) return null;
  const years=benchmarkMatch(q)?.slice(1,3).map(fullYear);
  if (years && previous.kind==="waterfall")
    return {error:"This chart compares two months. Use Inflation rates by horizon for a benchmark average."};
  return years ? {...previous,years} : null;
}

const pceComponentIds=["pce_nonhousing_services","housing","core_goods"];
const pceSpendingIds=[1,153,375,376].map(line=>"pce_detail_nominal_"+line);
const componentIds=["cpi_services_ex_energy","cpi_shelter","cpi_core_goods"];
const laborIds=["awhaetp","ces0500000011","ecicom","headline"];
const outlookMeasures={
  cpi:{label:"CPI",source:"BLS",color:"#195c91"},
  headline:{label:"PCE",source:"BEA",color:"#c05a34"},
  core_cpi:{label:"Core CPI",source:"BLS",color:"#195c91"},
  core:{label:"Core PCE",source:"BEA",color:"#c05a34"}
};
export function seriesIds(command) {
  if (command.kind==="fomcTone" || command.kind==="unemploymentHistogram") return [];
  if (command.kind==="expectations") return expectationIds;
  if (command.kind==="waterfall") {
    const core=command.only==="core", cpi=command.family==="cpi";
    const total=cpi ? (core?"core_cpi":"cpi") : (core?"core":"headline");
    const groups=[...(core?[]:["energy","food"]),"core_goods","housing","supercore"];
    const spending=cpi?[]:[...(core?[]:[371,73]),375,153,376].map(line=>"pce_detail_nominal_"+line);
    return [total,...groups.map(group=>command.family+"_contrib_"+command.only+"_"+group),...spending];
  }
  if (command.kind==="oilCurve") return [];
  if (command.kind==="spfOutlook") return command.measure ? [command.measure] :
    command.core ? ["core_cpi","core"] : ["cpi","headline"];
  if (command.kind==="components") return command.family==="pce" ? [...pceComponentIds,...pceSpendingIds] : componentIds;
  if (command.kind==="labor") return laborIds;
  const ids=command.family==="pce" ? ["headline","core"] : ["cpi","core_cpi"];
  return command.only ? [ids[command.only==="core" ? 1 : 0]] : ids;
}

function supercoreRows(snapshot,weights,series) {
  const service=series("cpi_services_ex_energy").rates;
  const housing=series("cpi_shelter").rates;
  return Object.fromEntries(horizons.map(([,key],h)=>{
    const power=[1,2,4,12][h];
    return [key,snapshot.dates.map((date,i)=>{
      const w=weights[String(Number(date.slice(0,4))-1)];
      const s=service[key]?.[i],r=housing[key]?.[i];
      if(!w||!number(s)||!number(r))return null;
      const gross=(w.services*(1+s/100)**(1/power)-w.housing*(1+r/100)**(1/power))/(w.services-w.housing);
      return gross>0 ? pct(gross,1,power) : null;
    })];
  }));
}

function inflationWaterfall(command,snapshot,cpiWeights) {
  const {family,only}=command;
  let {from,to}=command;
  if (command.followLatest) to=null;
  const core=only==="core", cpi=family==="cpi";
  const names=[...(core?[]:["Energy","Food"]),"Core goods",cpi?"Shelter":"Housing","Supercore"];
  const items=seriesIds(command).map(id=>snapshot.series.find(s=>s.id===id));
  const rows=items.slice(0,names.length+1).map(s=>s?.rates?.year);
  const spending=items.slice(names.length+1);
  const month=d=>Number(d.slice(0,4))*12+Number(d.slice(5));
  // Reconcile each month independently so the same date always has the same
  // contributions, including when it is used in a different comparison.
  function contributions(i) {
    if (!rows.every(row=>Number.isFinite(row?.[i]))) return null;
    const date=snapshot.dates[i];
    let amounts;
    if (cpi) {
      const w=cpiWeights?.[Number(date.slice(0,4))-1];
      if (!w) return null;
      amounts=[...(core?[]:[w.energy,w.food]),w.core_goods,w.housing,w.services-w.housing];
    } else {
      if (!i || month(date)-month(snapshot.dates[i-1])!==1) return null;
      amounts=spending.map(s=>s?.levels?.[i-1]);
      // BEA services excluding energy includes housing.
      amounts[amounts.length-1]-=amounts.at(-2);
    }
    if (!amounts.every(x=>Number.isFinite(x) && x>0)) return null;
    const total=amounts.reduce((a,b)=>a+b,0);
    const raw=rows.slice(1).map(row=>row[i]);
    const gap=rows[0][i]-raw.reduce((a,b)=>a+b,0);
    return raw.map((value,k)=>value+gap*amounts[k]/total);
  }
  const values=snapshot.dates.map((_,i)=>contributions(i));
  const dates=snapshot.dates.filter((_,i)=>values[i]);
  // Menu and relative shortcuts count calendar months across release gaps.
  const rolling=from===null && to===null;
  if (rolling) {
    const lag=command.waterfallMonths ?? 12;
    const earlier=d=>{
      const index=month(d)-lag-1;
      return Math.floor(index/12)+"-"+String(index%12+1).padStart(2,"0");
    };
    const available=new Set(dates);
    to=dates.findLast(d=>available.has(earlier(d)));
    if (!to) throw Error(lag===12 ? "A full year of comparable inflation data is unavailable." :
      "That comparison is unavailable. Choose another period.");
    from=earlier(to);
  } else if (to===null) to=dates.at(-1);
  if (command.adjustDates && dates.length>=2 && from<to) {
    // Preserve available endpoints. Prefer the earlier month on an equal-distance tie.
    const nearest=(target,choices)=>choices.reduce((best,d)=>
      Math.abs(month(d)-month(target))<Math.abs(month(best)-month(target))?d:best);
    if (!dates.includes(from) || from===dates.at(-1)) {
      const limit=dates.includes(to) && to!==dates[0]?to:dates.at(-1);
      from=nearest(from,dates.filter(d=>d<limit));
    }
    if (!dates.includes(to) || to<=from) to=nearest(to,dates.filter(d=>d>from));
  }
  if (!dates.includes(from) || !dates.includes(to) || from>=to)
    throw Error("Those months are unavailable for this measure. Choose two different months first.");
  const short=date=>monthLabel(date).slice(0,3)+" "+date.slice(0,4);
  const dateLabels=Object.fromEntries(dates.map(d=>[d,short(d)]));
  const i=snapshot.dates.indexOf(from), j=snapshot.dates.indexOf(to);
  const start=rows[0][i], end=rows[0][j], change=end-start;
  const index=(core?"Core ":"")+family.toUpperCase();
  const bars=[{label:short(from),low:0,high:start,total:true}];
  let level=start;
  names.forEach((label,k)=>{
    const first=values[i][k], last=values[j][k];
    const delta=last-first;
    bars.push({label,first,last,delta,low:level,high:level+delta});
    level+=delta;
  });
  const lead=bars.slice(1).reduce((a,b)=>Math.abs(a.delta)>=Math.abs(b.delta)?a:b);
  bars.push({label:short(to),low:0,high:end,total:true});
  const movement=Math.abs(change)<.005?"was little changed":
    (change>0?"rose ":"fell ")+Math.abs(change).toFixed(2)+" percentage points";
  const notice=rolling ? (to===dates.at(-1) ? "" : "Using the latest available "+(command.waterfallMonths && command.waterfallMonths!==12 ? command.waterfallMonths+"-month" : "one-year")+" comparison. ") :
    from!==command.from || (!command.followLatest && command.to!==null && to!==command.to)
    ? "Dates adjusted to available data: "+short(from)+" to "+short(to)+". " : "";
  const summary=notice+index+" inflation "+movement+"."+(Math.abs(lead.delta)<.005?"":
    " "+lead.label+" had the largest shift ("+signedPoints(lead.delta)+" pp).");
  return {kind:"waterfall",title:"Inflation change by category · "+index+" · "+short(from)+" to "+short(to),
    subtitle:"12-month inflation (%) · Contributions to the change in percentage points",
    measure:index,from,to,dates,dateLabels,bars,summary,change,
    note:"Supercore excludes "+(cpi?"shelter":"housing")+" from core services. "+
      "We allocate gaps from published inflation using "+(cpi?"prior December CPI weights":"prior-month spending shares")+".",
    source:cpi?"Bureau of Labor Statistics":"Bureau of Economic Analysis"};
}
function signedPoints(value) {
  return (Math.abs(value)<.005?"":value>0?"+":"−")+Math.abs(value).toFixed(2);
}
// The workbook's bins vary by month. In particular, October 2025 has one
// interval spanning zero. Never split that probability across outcomes.
function directionBins(bins) {
  const zero=bins.findIndex(([label])=>label==="No change");
  if (zero<=0 || zero>=bins.length-1) return null;
  const totals=[0,0,0];
  for (const [i,[label,value]] of bins.entries()) {
    const numbers=label.replaceAll("−","-").match(/[+-]?\d+(?:\.\d+)?/g)?.map(Number);
    if (i!==zero && (!numbers || numbers.some(x=>i<zero?x>=0:x<=0))) return null;
    totals[i<zero?0:i===zero?1:2]+=value;
  }
  return ["Lower","No change","Higher"].map((label,i)=>[label,Number(totals[i].toFixed(1))]);
}
function unemploymentProbabilities(command,history) {
  const dates=Object.keys(history).filter(d=>/^\d{4}-\d\d$/.test(d)).sort().reverse();
  const date=command.date || dates.find(d=>(!command.monthNumber || d.endsWith("-"+command.monthNumber)) &&
    (!command.edition || history[d][command.edition]?.length));
  const releases=history[date] || {};
  const choices=["advance","final","revised"].filter(key=>releases[key]?.length);
  const edition=command.edition || (choices.includes("final")?"final":choices[0]);
  const comparable=choices.includes("advance") && choices.includes("final") &&
    releases.advance.length===releases.final.length &&
    releases.advance.every(([label],i)=>releases.final[i][0]===label);
  if (comparable) choices.push("compare");
  if (!choices.includes(edition)) throw new RangeError("No published "+(edition || "unemployment")+
    " probability histogram is available"+(date?" for "+monthLabel(date):command.bareMonth?" for "+command.bareMonth:"")+".");
  const keys=edition==="compare"?["advance","final"]:[edition];
  const groups=keys.map(key=>directionBins(releases[key]));
  const canGroup=groups.every(Boolean), direction=!!command.direction && canGroup;
  const series=keys.map((key,i)=>({key,label:key[0].toUpperCase()+key.slice(1),bins:direction?groups[i]:releases[key]}));
  const release=series.map(s=>s.label).join(" vs. ");
  return {kind:"unemploymentHistogram",history,dates,date,choices,edition,series,canGroup,direction,bins:series[0].bins,
    title:"Chicago Fed unemployment forecast",
    subtitle:monthLabel(date)+" · "+release+" · "+(direction?"Probability by direction":"Probability by change in percentage points"),
    note:"Changes are relative to the last reported BLS unemployment rate."+
      (direction?" EconHeatmap sums the published probabilities by direction.":""),
    source:"Federal Reserve Bank of Chicago · Chicago Fed Labor Market Indicators · Real-Time Unemployment Rate Forecast, sheet 4",
    workbook:"https://api.data.chicagofed.org/CFLMI/chi-labor-market-indicators.xlsx"};
}

export function makeModel(command,snapshot,extra,recessions) {
  if (command.kind==="unemploymentHistogram") return unemploymentProbabilities(command,extra);
  if (command.kind==="fomcTone") return fomcModel(command,extra);
  if (command.kind==="expectations") return expectationModel(command,snapshot);
  if (command.kind==="waterfall") return inflationWaterfall(command,snapshot,extra);
  if (command.kind==="oilCurve" && command.oilHistory) return oilHistoryModel(command,extra);
  if (command.kind==="oilCurve") {
    const brent=command.benchmark==="brent";
    const benchmark=brent?"Brent":"WTI";
    const {history=[],...latest}=extra || {};
    const available=[latest,...history];
    const days=available.map(r=>r.asOf);
    // Both feeds list the newest snapshot first. An explicit month or edited
    // comparison must stay intact, including a single remaining curve.
    const directLabels=command.directLabels!==false;
    // The monthly picker saves the settlement day. A later publication can
    // replace that day within the same month, particularly for Brent.
    let dates=command.oilDates?.map(day=>{
      if (!/^\d{4}-\d\d-\d\d$/.test(day) || !Number.isFinite(Date.parse(day)) ||
          new Date(day).toISOString().slice(0,10)!==day) throw Error("Invalid "+benchmark+" price date.");
      return days.includes(day) ? day : days.find(d=>d?.slice(0,7)===day.slice(0,7));
    });
    if (!dates && command.oilMonth) {
      const selected=resolveOilMonth(command.oilMonth,days,benchmark);
      if (!selected || selected.error) throw Error(selected?.error || "Invalid "+benchmark+" month.");
      dates=[selected.date];
    }
    if (!dates) {
      const months=new Map();
      for (const day of days) {
        const month=day?.slice(0,7);
        if (!months.has(month)) months.set(month,day);
        if (months.size===3) break;
      }
      dates=[...months.values()];
    }
    if (dates.some(day=>!day)) throw Error("That "+benchmark+" curve is unavailable.");
    const colors=["#115c92","#a13850","#087664","#8353a1","#aa5a00","#506278"];
    if (!dates.length || dates.length>colors.length || new Set(dates).size!==dates.length)
      throw Error("Choose distinct "+benchmark+" months.");
    const curves=dates.map((day,i)=>{
      const row=available.find(r=>r.asOf===day);
      if (!row || !day) throw Error("That "+benchmark+" curve is unavailable.");
      const date=new Date(day+"T00:00:00Z");
      const delivery=n=>new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+n,1)).toISOString().slice(0,7);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0,10)!==day)
        throw Error("Invalid "+benchmark+" price date.");
      const through=date.toLocaleDateString("en-US",{month:"short",day:"numeric",year:"numeric",timeZone:"UTC"});
      if (brent) {
        const {offset,count,low,high,image}=row;
        if (![2,3].includes(offset) || ![17,18].includes(count) || !Number.isFinite(low) ||
            !Number.isFinite(high) || low>=high || !image?.startsWith("iVBOR"))
          throw Error("This Brent curve is unavailable.");
        return {asOf:day,through,offset,low,high,image,color:colors[i],
          months:Array.from({length:count},(_,i)=>delivery(i+offset))};
      }
      if (!Array.isArray(row.points) || row.points.length<6)
        throw Error("The EIA oil futures curve is unavailable for that month.");
      const offset=(row.estimated || row.workbook) && row.points[0][0]===delivery(2)?2:1;
      if (row.points.some(([month,value],j)=>!Number.isFinite(value) || month!==delivery(j+offset)))
        throw Error("The EIA delivery months are incomplete.");
      return {...row,through,offset,color:colors[i]};
    });
    const first=curves[0],multi=curves.length>1;
    if (brent) return {kind:"oilCurve",benchmark,displayOnly:true,title:"Brent crude oil futures curve",
      date:first.asOf,curves,directLabels,available:days,limit:colors.length,
      subtitle:"USD per barrel · "+(multi?"Settlement dates shown below":"As of "+first.through),
      note:"Brent futures settlements by delivery month.",source:"Intercontinental Exchange (ICE)"};
    const approximate=curves.some(c=>c.estimated);
    return {kind:"oilCurve",benchmark,title:"WTI crude oil futures curve",date:first.asOf,points:first.points,
      curves,directLabels,available:days,limit:colors.length,
      subtitle:"USD per barrel · Five trading days ending "+(multi?"on each date shown":first.through)+
        (approximate?" · ≈ estimated from EIA charts":""),
      note:"Average NYMEX settlement prices by delivery month.",
      source:"EIA Short-Term Energy Outlook"};
  }
  const series=id=>snapshot.series.find(item=>item.id===id);
  const ids=seriesIds(command);
  if (!ids.every(id=>series(id))) throw Error("Some inputs for this chart are unavailable.");
  if (command.kind==="spfOutlook") return inflationOutlook(snapshot,series,recessions,ids,command,extra?.sep);
  if (command.kind==="labor") return laborModel(command,snapshot,series,extra,recessions);
  const weights=extra;
  const component=command.kind==="components";
  const pceCategories=component && command.family==="pce";
  const measures=pceCategories ? pceComponentIds.map((id,i)=>({
    label:["Supercore","Housing","Core goods"][i],rates:series(id).rates
  })) : component ? [
    {label:"Supercore",rates:supercoreRows(snapshot,weights,series),share:w=>w.services-w.housing},
    {label:"Housing (shelter)",rates:series("cpi_shelter").rates,share:w=>w.housing},
    {label:"Core goods",rates:series("cpi_core_goods").rates,share:w=>w.core_goods},
  ] : ids.map(id=>({label:(id==="core" || id==="core_cpi" ? "Core " : "Headline ")+command.family.toUpperCase(),
    rates:series(id).rates}));
  const index=command.end?snapshot.dates.indexOf(command.end):snapshot.dates.findLastIndex((_,i)=>measures.every(m=>horizons.every(([,key])=>number(m.rates[key]?.[i]))));
  if(index<0||measures.some(m=>!horizons.every(([,key])=>number(m.rates[key]?.[index])))) throw Error("The four inflation horizons are unavailable for that month.");
  const date=snapshot.dates[index], weightYear=String(Number(date.slice(0,4))-1), weight=weights?.[weightYear];
  const avgLabel=command.years.join("–")+" avg";
  let shares;
  if (pceCategories) {
    const [total,housing,goods,services]=pceSpendingIds.map(id=>series(id).levels?.[index]);
    if ([total,housing,goods,services].every(v=>number(v)&&v>0) && services>housing)
      shares=[services-housing,housing,goods].map(value=>100*value/total);
  }
  const months=12*(command.years[1]-command.years[0]+1), partial=[], coverage=[];
  const averages=measures.map(m=>{
    const sample=m.rates.year.filter((v,i)=>number(v)&&snapshot.dates[i]>=command.years[0]+"-01"&&snapshot.dates[i]<=command.years[1]+"-12");
    const count=sample.length+" of "+months+" months";
    coverage.push(count);
    if (sample.length<months) partial.push(m.label+" "+count);
    return mean(sample);
  });
  const groups=measures.map((m,i)=>({
    label:shares ? [m.label,"("+shares[i].toFixed(1)+"% share)"] : m.share&&weight ? [m.label,"("+m.share(weight).toFixed(1)+"% share)"] : m.label,
    values:[...horizons.map(([,key])=>m.rates[key][index]),averages[i]]
  }));
  if(groups.some(g=>g.values.at(-1)===null)) throw Error("No observations are available for that benchmark.");
  const family=command.family.toUpperCase();
  const measure=component ? "Core "+family : command.only ? measures[0].label : family;
  return {kind:"bars",measure,title:measure+(component?" categories":"")+" by horizon",
    // The spending inputs calculate weights. CPI supercore is estimated here, without its own time series.
    rateSeriesIds:pceCategories ? pceComponentIds : component ? [] : ids,
    subtitle:"Percent, annualized · "+monthLabel(date)+(partial.length?" · Partial benchmark · "+partial.join(", "):""),
    date,groups,labels:[...horizons.map(([label])=>label),avgLabel],
    benchmarkCoverage:partial.length ? coverage : undefined,
    source:command.family==="cpi"?"Bureau of Labor Statistics · CPI-U":"Bureau of Economic Analysis · PCE price indexes",
    note:(pceCategories ? "Supercore excludes housing and energy services. "+
      (shares?"Shares use that month’s total nominal PCE. ":"") :
      component?"Supercore estimates exclude shelter from core services. "+
      (weight?"Shares use December "+weightYear+" CPI relative importance. ":""):"")+
      "The benchmark averages monthly 12-month rates."};
}

function laborModel(command,{dates},series,{compensation,payrolls},recessions) {
  const price=series("headline").levels, jobs=dates.map(date=>payrolls[date]), hours=series("awhaetp").levels;
  const earnings=series("ces0500000011").levels, eci=series("ecicom").levels;
  const real=(nominal,deflator)=>number(nominal)&&deflator>0 ? nominal/deflator : null;
  const market=dates.map((_,i)=>number(jobs[i])&&number(hours[i])?jobs[i]*hours[i]:null);
  const avg3=(values,i)=>i>=2&&[values[i],values[i-1],values[i-2]].every(number)?mean(values.slice(i-2,i+1)):null;
  const annual=levels=>levels.map((v,i)=>pct(v,levels[i-12]));
  const lines=[
    {key:"ces",label:"CES earnings",values:annual(dates.map((_,i)=>number(jobs[i])&&number(earnings[i])?real(jobs[i]*earnings[i],price[i]):null))},
    {key:"eci",label:"ECI-based compensation",values:annual(dates.map((_,i)=>number(eci[i])&&avg3(market,i)>0?real(eci[i]*avg3(market,i),avg3(price,i)):null))},
    {key:"nipa",label:"NIPA compensation",values:annual(dates.map((date,i)=>real(compensation[date],price[i])))},
  ].filter(line=>!command.names||command.names.includes(line.key));
  const baseline=mean(lines.map(line=>mean(line.values.filter((v,i)=>number(v)&&dates[i]>=command.years[0]+"-01"&&dates[i]<=command.years[1]+"-12"))).filter(number));
  const last=dates.findLastIndex((_,i)=>lines.some(line=>number(line.values[i])));
  const indices=dates.flatMap((date,i)=>i<=last&&date>=command.start&&(!command.end||date<=command.end)?[i]:[]);
  if(!indices.length||!lines.every(line=>indices.some(i=>number(line.values[i])))) throw Error("Real labor income is unavailable for that date range.");
  // An annual tick alone cannot identify a historical cutoff. Quarterly ECI
  // can also end earlier than the monthly series in the same selection.
  const month=i=>monthLabel(dates[i]).replace(/^([A-Z][a-z]{2})[a-z]+ /,"$1 ");
  const through=indices.at(-1);
  const period=indices.length===1?month(through):month(indices[0])+"–"+month(through);
  const cutoffs=lines.flatMap(line=>{
    const end=indices.findLast(i=>number(line.values[i]));
    return end===through?[]:[line.key.toUpperCase()+" through "+month(end)];
  });
  return {kind:"line",title:"Real labor income growth",
    subtitle:["Year-over-year %","PCE deflator",period,...cutoffs].join(" · "),
    date:dates[through],dates:indices.map(i=>dates[i]),recessions:indices.map(i=>recessions(dates[i])),
    lines:lines.map(line=>({...line,values:indices.map(i=>line.values[i])})),baseline,baselineLabel:command.years.join("–")+" average",
    source:"BLS (CES and ECI) · BEA (NIPA and PCE) · FRED",
    note:[lines.some(l=>l.key==="ces") && "CES uses private jobs × weekly earnings.",
      lines.some(l=>l.key==="eci") && "ECI uses quarterly mean private hours × the compensation index.",
      number(baseline) && lines.length>1 && "Benchmark weights are equal.",
      lines.every(l=>l.key==="nipa") && "NIPA compensation is deflated by the PCE price index."].filter(Boolean).join(" ")};
}

export function csvRows(model) {
  if (model.kind==="fomcTone") return fomcRows(model);
  if (model.kind==="expectations") return expectationRows(model);
  if (model.displayOnly) return [];
  if (model.kind==="waterfall") return [["Category",model.from,model.to,"Change (percentage points)"],
    [model.title,model.bars[0].high,model.bars.at(-1).high,model.change],
    ...model.bars.slice(1,-1).map(b=>[b.label,b.first,b.last,b.delta])];
  if (model.oilHistory) return [
    ["Period ending",...model.lines.map(l=>l.name+" WTI five-day average (USD/barrel)"),"Method","Source"],
    ...model.rows.filter(r=>r.reported).map(r=>[r.day,...model.lines.map(l=>r.values[l.col]??""),
      r.estimated?"Estimated from archived chart":"Published workbook",model.source])
  ];
  if (model.kind==="oilCurve") return [["Delivery month","WTI five-day average (USD/barrel)","Period ending","Method","Source"],
    ...model.curves.flatMap(c=>c.points.map(([month,price])=>[month,price,c.asOf,
      c.estimated?"Estimated from archived chart":"Published workbook",model.source]))];
  if (model.kind==="spfOutlook") return outlookCSV(model);
  if(model.kind==="unemploymentHistogram")
    return [["Forecast month","Release",model.direction?"Direction":"Change in unemployment rate","Probability (%)","Source","Workbook"],
      ...model.series.flatMap(s=>s.bins.map(([label,value])=>[model.date,s.key,label,value,model.source,model.workbook]))];
  if(model.kind==="bars") {
    const coverage=model.benchmarkCoverage;
    return [["Measure","Observation month","Category",...model.labels,
      ...(coverage ? ["Benchmark coverage (monthly y/y rates)"] : [])],
      ...model.groups.map((g,i)=>[model.measure,model.date,Array.isArray(g.label)?g.label.join(" "):g.label,
        ...g.values,...(coverage ? [coverage[i]] : [])])];
  }
  return [["Month",...model.lines.map(line=>line.label),...(number(model.baseline)?[model.baselineLabel]:[])],
    ...model.dates.map((date,i)=>[date,...model.lines.map(line=>line.values[i]??""),...(number(model.baseline)?[model.baseline]:[])])];
}

const groupedBarWidth=720;
const briefingLabels={
  id:"briefingLabels",
  afterDatasetsDraw(chart,_,opts) {
    if(!opts.enabled || (!opts.panel && chart.width<groupedBarWidth))return;
    const ctx=chart.ctx, size=opts.exporting?25:11;
    ctx.save();
    ctx.font=opts.panel ? "600 "+(opts.exporting?28:13)+"px Source Sans, sans-serif" : size+"px Source Sans, sans-serif";
    ctx.textAlign="center";
    ctx.fillStyle="#263b4a";
    if (opts.panel) ctx.textBaseline="middle";
    chart.data.datasets.forEach((dataset,i)=>chart.getDatasetMeta(i).data.forEach((bar,j)=>{
      const value=dataset.data[j];
      if(!number(value))return;
      const sign=value<0?1:-1;
      const label=value.toFixed(opts.decimals??1)+(opts.unit??"%");
      // Changing bar thickness leaves the distance between centers intact.
      const neighbor=chart.data.datasets.length>1
        ? chart.getDatasetMeta(i===0?1:i-1).data[j]
        : chart.getDatasetMeta(i).data[j===0?1:j-1];
      const slot=neighbor ? Math.abs(neighbor.x-bar.x) : chart.chartArea.width;
      const width=Math.max(1,slot-size*.4);
      if (opts.panel) {
        ctx.fillText(label,bar.x,bar.y+sign*(opts.exporting?23:10),width);
        return;
      }
      ctx.fillText(dataset.shortLabel,bar.x,bar.y+sign*(size+6),width);
      ctx.fillText(label,bar.x,bar.y+sign*5+(value<0?size*2+3:0),width);
    }));
    ctx.restore();
  }
};
const briefingRecessions={
  id:"briefingRecessions",
  beforeDatasetsDraw(chart,_,opts) {
    if(!opts.flags?.length)return;
    const {ctx,chartArea:{top,bottom,left,right},scales:{x}}=chart;
    const gap=(x.getPixelForValue(1)-x.getPixelForValue(0))/2;
    ctx.save();ctx.fillStyle="#e8edf0";
    opts.flags.forEach((flag,i)=>{
      if(!flag)return;
      const a=Math.max(left,x.getPixelForValue(i)-gap),b=Math.min(right,x.getPixelForValue(i)+gap);
      if(b>a)ctx.fillRect(a,top,b-a,bottom-top);
    });
    ctx.restore();
  }
};

// Keep the primary canvas as the owner so changing charts also removes sibling plots.
export function mount(canvas,model,redraw,plot) {
  if (model.kind!=="bars") return plot(canvas,configuration(model));
  const wrap=canvas.parentElement;
  const narrow=()=>wrap.clientWidth<Math.max(groupedBarWidth,model.groups.length*model.labels.length*60);
  const split=narrow();
  const siblings=[];
  function panel(target,i) {
    const config=horizonPanel(model,i);
    const values=model.groups[i].values;
    const readings=model.labels.map((label,j)=>label+" "+values[j].toFixed(1)+"%");
    target.setAttribute("aria-label",config.data.datasets[0].label+". "+model.subtitle+". "+readings.join(", "));
    return config;
  }
  const config=split ? panel(canvas,0) : configuration(model);
  // Reuse Chart.js's resize listener. Replacing canvases mid-resize can loop in WebKit.
  let pending;
  config.options.onResize=()=>{
    cancelAnimationFrame(pending);
    if (wrap.clientWidth && narrow()!==split) pending=requestAnimationFrame(redraw);
  };
  config.plugins.push({id:"briefingPanels",afterDestroy(){
    cancelAnimationFrame(pending);
    for (const {instance,container} of siblings) {
      instance.destroy();
      container.remove();
    }
    wrap.classList.remove("briefing-panel");
  }});
  wrap.classList.toggle("briefing-panel",split);
  const main=plot(canvas,config);
  if (split) {
    let previous=wrap;
    for (let i=1;i<model.groups.length;i++) {
      const container=document.createElement("div"), target=document.createElement("canvas");
      container.className="canvas-wrap briefing-panel";
      target.setAttribute("role","img");
      container.append(target);
      previous.after(container);
      siblings.push({container,instance:plot(target,panel(target,i))});
      previous=container;
    }
  }
  return main;
}

// Each narrow-screen plot gets all five periods and the same scale as its siblings.
export function horizonPanel(model,index) {
  const group=model.groups[index], values=model.groups.flatMap(g=>g.values);
  const title=[group.label].flat().join(" ");
  const labels=model.labels.map(label=>label.endsWith(" avg")
    ? [label.slice(0,-4).replace(/^(\d\d)(\d\d)–\1(\d\d)$/, "$1$2–$3"),"avg"]
    : label);
  const low=Math.min(0,...values), high=Math.max(0,...values);
  const gap=(high-low)*.15;
  return {type:"bar",plugins:[briefingLabels],data:{labels,datasets:[{
    label:title,data:group.values.slice(),
    backgroundColor:labels.map((_,i)=>i===labels.length-1 ? benchmark : palette[index]),
    categoryPercentage:.84,barPercentage:.96
  }]},options:{
    responsive:true,maintainAspectRatio:false,animation:false,
    layout:{padding:{left:4,right:4}},
    interaction:{mode:"nearest",intersect:false},
    plugins:{
      title:{display:true,text:title,align:"start",color:"#203942",
        font:{family:"Source Sans, sans-serif",weight:600,size:16},padding:{top:6,bottom:14}},
      legend:{display:false},briefingLabels:{enabled:true,panel:true},
      tooltip:{callbacks:{title:([point])=>model.labels[point.dataIndex],
        label:({parsed})=>parsed.y.toFixed(1)+"%"}}
    },
    scales:{
      x:{grid:{display:false},ticks:{autoSkip:false,maxRotation:0,padding:3,color:"#49636d",
        font:{family:"Source Sans, sans-serif",size:12}}},
      y:{beginAtZero:true,suggestedMin:low<0 ? low-gap : 0,suggestedMax:high>0 ? high+gap : 0,
        ticks:{maxTicksLimit:5,callback:v=>v+"%",font:{size:11}},
        grid:{color:tick=>tick.tick.value===0?"#8698a2":"#e4eaef"}}
    }
  }};
}

// Leave the full monthly history intact. The trailing category slots are
// discrete survey horizons, separated from the time axis by a divider.
function inflationOutlook(snapshot,series,recessions,ids,command,sep) {
  const lines=ids.map(id=>({label:outlookMeasures[id].label,id}));
  if (command.difference) {
    const spread=forecastDifference(snapshot.spf_inflation,lines,command.difference);
    return {kind:"spfOutlook",title:"SPF "+spread.terms[0]+" inflation forecast spread",
      dates:[],lines:[],recessions:[],...spread};
  }
  const measures=lines.map(line=>line.label).join(" and ");
  const last=Math.max(...ids.map(id=>snapshot.dates.indexOf(series(id).through)));
  if (last<119) throw Error("Ten years of "+measures+" history are required.");
  const dates=snapshot.dates.slice(last-119,last+1);
  for (const line of lines) line.values=series(line.id).rates.year.slice(last-119,last+1);
  const outlook=forecastBars(command,snapshot,lines,series,sep);
  // The subtitle is visible on screen and in the PNG. When it already
  // explains the forecast, use the export footnote for the history cutoffs.
  if (outlook.subtitle.endsWith(" · "+outlook.note)) {
    const cutoffs=lines.flatMap(line=>{
      const end=line.values.findLastIndex(number);
      return end<0?[]:[line.label+" through "+monthLabel(dates[end])];
    });
    outlook.note=cutoffs.length?cutoffs.join(" · ")+".":"";
  }
  return {kind:"spfOutlook",title:measures+" inflation",...outlook,
    source:ids.map(id=>outlookMeasures[id].source).join(", ")+" and "+outlook.sourceName,
    dates,lines,recessions:dates.map(recessions)};
}

function outlookCSV(model) {
  if (model.difference) {
    const [first,second]=model.difference;
    return [["SPF survey","Measure",first+"-year forecast (%)",second+"-year forecast (%)","Difference (pp)"],
      ...model.bars.map(bar=>{
        const {components,estimate}=bar.forecasts[0];
        return [model.date,bar.label,...components,estimate];
      })];
  }
  if (model.sourceKey!=="spf") {
    const rows=[["Period","Measure","Year-over-year (%)","Source","Horizon","Forecast or expectation (%)","Period type"]];
    for (const line of model.lines)
      model.dates.forEach((date,i)=>rows.push([date,line.label,line.values[i]??"","","","","Observation"]));
    for (const bar of model.bars) for (const f of bar.forecasts)
      rows.push([f.period,bar.label,"",model.sourceName,f.term,f.estimate,model.sourceKey==="sep"?"Q4/Q4 projection":model.sourceKey==="model"?"Target end":"Reading"]);
    return rows;
  }
  const rows=[["Period","Measure","Year-over-year (%)","SPF survey","Horizon","Forecast (%)","25th percentile (%)","75th percentile (%)","Responses"]];
  for (const [index,line] of model.lines.entries()) {
    model.dates.forEach((date,i)=>rows.push([date,line.label,line.values[i]??"","","","","","",""]));
    for (const f of model.bars[index].forecasts) {
      const horizon=f.period ? (f.term.startsWith("q") ? "Quarterly, annualized" : "Calendar year, Q4/Q4") : f.term;
      rows.push([f.period??"",line.label,"",model.date,horizon,f.estimate,f.p25,f.p75,f.n]);
    }
  }
  return rows;
}

function outlookConfig(model,exporting) {
  const count=model.lines.length,scale=exporting?2.45:1;
  const colors=model.lines.map(line=>outlookMeasures[line.id].color);
  const barColors=model.bars.map(bar=>bar.id ? outlookMeasures[bar.id].color : "#16796f");
  const paired=model.bars.length>1;
  const boundary=model.dates.length;
  const centers=model.terms.map((_,i)=>boundary+Math.round(100*(i+.5)/model.terms.length));
  const length=boundary+101,labels=[...model.dates,...Array(length-boundary).fill("")];
  centers.forEach((x,i)=>labels[x]=model.sourceKey==="spf" && model.bars[0].forecasts[i].period ||
    model.terms[i]);
  // Forecast dates occupy only the last 100 slots. Keep the full period in
  // the model and tooltip even when the axis needs two rows or fewer ticks.
  const quarters=model.terms.every(term=>term.startsWith("q"));
  function forecastSlot(axis){
    const font=axis.options.ticks.font.size;
    return Math.max(1,axis.chart.width-5*font)*100/length/model.terms.length/font;
  }
  const pairOffset=Math.min(6,Math.floor(25/model.terms.length));
  const slot=(i,j)=>centers[j]+(!paired ? 0 : i?pairOffset:-pairOffset);
  const lines=model.lines.map(({label,id,values},i)=>({
    label,seriesId:id,type:"line",data:values,borderColor:colors[i],backgroundColor:colors[i],
    borderWidth:2*scale,pointRadius:({dataIndex:k})=>number(values[k]) &&
      (!number(values[k-1])&&!number(values[k+1]) || k===values.findLastIndex(number)) ? 2.6*scale : 0,
    pointHoverRadius:4,spanGaps:false,tension:0
  }));
  const bars=model.bars.map(({label,forecasts},i)=>{
    const values=Array(length).fill(null);
    forecasts.forEach((f,j)=>values[slot(i,j)]=f.estimate);
    return {type:"bar",label,data:values,backgroundColor:barColors[i],
      grouped:false,barThickness:ctx=>Math.max(2,Math.floor((ctx.chart.chartArea?.width || ctx.chart.width)*
        Math.min(paired ? .042 : .072,(paired ? .12 : .27)/model.terms.length))),
      borderRadius:2*scale};
  });
  const distribution={
    id:"spfIntervals",
    afterDatasetsUpdate(chart) {
      // Null bars otherwise participate in Chart.js index hit tests, including
      // over the other measure's bar and over the historical lines.
      for (let i=count;i<count+bars.length;i++) {
        const values=chart.data.datasets[i].data;
        chart.getDatasetMeta(i).data.forEach((bar,k)=>{bar.skip=!number(values[k]);});
      }
    },
    beforeDatasetsDraw({ctx,chartArea:a,scales:{x}}) {
      const split=x.getPixelForValue(boundary+1);
      ctx.save();
      ctx.fillStyle="#f1f6fb";
      ctx.fillRect(split,a.top,a.right-split,a.height);
      ctx.strokeStyle="#cad9e4";
      ctx.beginPath();ctx.moveTo(split,a.top);ctx.lineTo(split,a.bottom);ctx.stroke();
      ctx.restore();
    },
    afterDatasetsDraw(chart) {
      const {ctx,scales:{x,y},chartArea:a}=chart;
      const split=x.getPixelForValue(boundary+1);
      const compact=model.terms.length>6 || !exporting && (paired && chart.width<560 || model.terms.length>3 && chart.width<365);
      ctx.save();
      ctx.textAlign="center";ctx.fillStyle="#405e73";
      ctx.font='600 '+(compact&&!exporting?11:13*scale)+'px "Source Sans", sans-serif';
      ctx.fillText("Year-over-year",(a.left+split)/2,a.top-10*scale);
      ctx.fillText(model.barTitle,(split+a.right)/2,a.top-10*scale,a.right-split-6);
      model.bars.forEach((line,i)=>line.forecasts.forEach((f,j)=>{
        const k=slot(i,j),bar=chart.getDatasetMeta(count+i).data[k];
        const top=y.getPixelForValue(f.p75??f.estimate);
        if (number(f.p75) && number(f.p25)) {
          const bottom=y.getPixelForValue(f.p25),cap=Math.min(7*scale,bar.width*.32);
          ctx.beginPath();
          ctx.moveTo(bar.x,top);ctx.lineTo(bar.x,bottom);
          for (const y of [top,bottom]) {ctx.moveTo(bar.x-cap,y);ctx.lineTo(bar.x+cap,y);}
          ctx.lineWidth=3.2*scale;ctx.strokeStyle="white";ctx.stroke();
          ctx.lineWidth=1.4*scale;ctx.strokeStyle="#132f46";ctx.stroke();
        }
        if (!compact) {
          ctx.font='600 '+(chart.width<700?10:12*scale)+'px "Source Sans", sans-serif';
          ctx.fillStyle=barColors[i];
          ctx.fillText(f.estimate.toFixed(1),bar.x,Math.min(top,bar.y)-7*scale);
        }
      }));
      ctx.restore();
    }
  };
  const bandLimits=model.bars.flatMap(l=>l.forecasts.flatMap(f=>[f.p25??f.estimate,f.p75??f.estimate]));
  return {type:"line",data:{labels,datasets:[...lines,...bars]},plugins:[distribution,briefingRecessions],
    options:{responsive:!exporting,maintainAspectRatio:false,animation:false,devicePixelRatio:exporting?1:undefined,
      layout:{padding:{left:3,right:6,top:26*scale,bottom:2}},interaction:{mode:"index",axis:"x",intersect:false},
      plugins:{briefingLabels:{enabled:false},briefingRecessions:{flags:model.showRecessions?model.recessions:null},
        legend:{position:"bottom",onClick:()=>{},labels:{filter:item=>item.datasetIndex<count || !model.bars[item.datasetIndex-count]?.id,
          boxWidth:12*scale,boxHeight:9*scale,padding:13*scale,font:{size:13*scale}}},
        tooltip:{filter:p=>number(p.raw),callbacks:{
          title:([p])=>p.dataIndex<boundary?monthLabel(model.dates[p.dataIndex]):model.sourceKey==="spf"?model.date+" SPF":model.barTitle,
          label:p=>{
            if (p.datasetIndex<count) return p.dataset.label+"  "+p.parsed.y.toFixed(1)+"%";
            const n=p.datasetIndex-count,bar=model.bars[n],j=model.terms.findIndex((_,j)=>slot(n,j)===p.dataIndex);
            const f=bar.forecasts[j];
            const value=bar.label+" · "+(model.sourceKey==="spf" && f.period || model.terms[j])+"  "+f.estimate.toFixed(1)+"%";
            if (model.sourceKey==="sep") return [value,"Q4 over Q4 · "+model.date+" SEP"];
            if (model.sourceKey!=="spf") return [value,(model.sourceKey==="model"?"Through ":"")+monthLabel(f.period)];
            return [value,
              "25th–75th  "+f.p25.toFixed(1)+"–"+f.p75.toFixed(1)+"%","Responses  "+f.n];
          }
        }}},
      scales:{x:{offset:true,grid:{display:false},afterBuildTicks(s) {
        const stride=s.chart.width<500?4:s.chart.width<950?2:1;
        const horizonStride=model.terms.length<=4 ? 1 : Math.ceil((quarters?1.85:2.45)/forecastSlot(s));
        const shown=centers.filter((_,i)=>i%horizonStride===0);
        s.ticks=s.ticks.filter(({value:v})=>shown.includes(v) || v<boundary-6 && v>3 &&
          labels[v].endsWith("-01") && Number(labels[v].slice(0,4))%stride===0);
      },ticks:{autoSkip:false,maxRotation:0,font:{size:11*scale},
        callback(v){
          if(v<boundary)return labels[v].slice(0,4);
          const slot=forecastSlot(this),quarter=labels[v].match(/^(\d{4}) (Q\d)$/);
          // Stagger short sets on narrow phones. Dropping alternate ticks
          // loses the distinction between the 5Y and 5y5y rates.
          if (model.terms.length<=4 && slot<2.45 && centers.indexOf(v)%2===1) return ["",labels[v]];
          if(!quarter || slot>=4.2)return labels[v];
          return [quarter[2],slot<2.5?"’"+quarter[1].slice(2):quarter[1]];
        }}},
        y:{beginAtZero:true,suggestedMax:Math.max(...bandLimits)+1,suggestedMin:Math.min(...bandLimits),
          ticks:{font:{size:11*scale},callback:v=>v+"%"},
          grid:{color:tick=>tick.tick.value===0?"#8197a6":"#e1e9ef"}}}}};
}

function spfDifferenceConfig(model,exporting) {
  const [first,second]=model.difference;
  const font={size:exporting?28:12};
  return {type:"bar",plugins:[briefingLabels],data:{
    labels:model.bars.map(bar=>bar.label),datasets:[{label:model.terms[0],
      data:model.bars.map(bar=>bar.forecasts[0].estimate),
      backgroundColor:model.bars.map(bar=>outlookMeasures[bar.id].color),
      maxBarThickness:exporting?300:100,borderRadius:3}]},
    options:{responsive:!exporting,maintainAspectRatio:false,animation:false,devicePixelRatio:exporting?1:undefined,
      layout:{padding:{top:exporting?24:12,bottom:5,left:8,right:12}},
      plugins:{legend:{display:false},briefingLabels:{enabled:true,exporting,panel:true,decimals:1,unit:" pp"},
        tooltip:{callbacks:{label:({parsed,dataIndex})=>{
          const [a,b]=model.bars[dataIndex].forecasts[0].components;
          return [parsed.y.toFixed(1)+" pp",first+"Y "+a.toFixed(1)+"% · "+second+"Y "+b.toFixed(1)+"%"];
        }}}},
      scales:{x:{grid:{display:false},ticks:{font}},y:{beginAtZero:true,grace:"22%",
        ticks:{callback:value=>value+" pp",font},
        grid:{color:tick=>tick.tick.value===0?"#8197ae":"#e4eaef"}}}}
  };
}

function waterfallConfig(model,exporting) {
  const bars=model.bars, size=exporting?28:12;
  const directions=bars.slice(1,-1).map(b=>Math.abs(b.delta)<.005?"flat":b.delta<0?"down":"up");
  const palette={total:"#171717",down:"#2d5c86",up:"#ad171a",flat:"#555555"};
  const colors=bars.map((b,i)=>b.total?palette.total:palette[directions[i-1]]);
  const reading=b=>b.total?b.high.toFixed(1)+"%":signedPoints(b.delta);
  const steps={id:"waterfallSteps",afterDatasetsDraw(chart){
    const {ctx,scales:{y}}=chart, rects=chart.getDatasetMeta(0).data;
    ctx.save();
    ctx.textAlign="center";
    const slot=chart.chartArea.width/bars.length;
    // Adjacent changes can sit at the same height. Leave a visible gap
    // even when the available slots are barely wider than the readings.
    const labelWidth=Math.min(slot*.96,Math.max(slot*.78,slot-5));
    const font=Math.max(12,Math.min(size*1.35,slot/3));
    ctx.font="700 "+font+"px Source Sans, sans-serif";
    ctx.textBaseline="middle";
    bars.forEach((b,i)=>{
      const rect=rects[i],next=rects[i+1],height=y.getPixelForValue(b.high);
      if (next) {
        ctx.beginPath();ctx.setLineDash([4,3]);ctx.strokeStyle="#7391a7";ctx.lineWidth=exporting?2:1;
        ctx.moveTo(rect.x+rect.width/2,height);ctx.lineTo(next.x-next.width/2,height);ctx.stroke();
      }
      ctx.fillStyle=colors[i];
      const direction=directions[i-1];
      let labelY=Math.min(height,y.getPixelForValue(b.low))-font;
      if (direction==="up" || direction==="down") {
        const sign=direction==="up"?-1:1;
        const length=Math.min(size*1.8,slot*.48);
        // A filled arrow starts at the outgoing edge, even on very thin bars.
        ctx.save();
        ctx.translate(rect.x,height+sign*size*.25);
        ctx.scale(length,sign*length);
        ctx.beginPath();
        ctx.moveTo(-.16,0);ctx.lineTo(.16,0);ctx.lineTo(.16,.48);
        ctx.lineTo(.44,.48);ctx.lineTo(0,1);ctx.lineTo(-.44,.48);ctx.lineTo(-.16,.48);
        ctx.closePath();ctx.fill();ctx.restore();
        labelY=height+sign*(size*.25+length+font*.75);
      }
      ctx.strokeStyle="#fff";ctx.lineWidth=size*.29;ctx.setLineDash([]);
      ctx.strokeText(reading(b),rect.x,labelY,labelWidth);
      ctx.fillText(reading(b),rect.x,labelY,labelWidth);
    });
    ctx.restore();
  }};
  return {type:"bar",plugins:[steps],data:{labels:bars.map(b=>b.label),datasets:[{
    directions,data:bars.map(b=>[b.low,b.high]),backgroundColor:colors,barPercentage:.85,categoryPercentage:.96
  }]},options:{responsive:!exporting,maintainAspectRatio:false,animation:false,
    layout:{padding:{top:size*3.8}},plugins:{legend:{display:true,position:"bottom",onClick:()=>{},
      labels:{boxWidth:size,boxHeight:size,font:{size},padding:size,generateLabels:()=>[
        {text:"Inflation",fillStyle:palette.total},{text:"Lowered inflation",fillStyle:palette.down},
        {text:"Raised inflation",fillStyle:palette.up},
        ...(directions.includes("flat")?[{text:"Under 0.005 pp",fillStyle:palette.flat}]:[])
      ].map(item=>({...item,lineWidth:0,fontColor:"#244660"}))}},briefingLabels:{enabled:false},
      // A near-zero contribution may be thinner than a pixel. Use its category slot for hover and tap.
      tooltip:{mode:"index",intersect:false,callbacks:{label:ctx=>reading(bars[ctx.dataIndex])+(bars[ctx.dataIndex].total?"":" pp")}}},
    scales:{x:{grid:{display:false},ticks:{padding:size*3.6,autoSkip:false,maxRotation:90,font:{size:exporting?37:ctx=>ctx.chart.width<groupedBarWidth?12:16}}},y:{beginAtZero:true,ticks:{font:{size},maxTicksLimit:7},grid:{color:"#dce7ef"}}}}};
}
// ICE quotes are display-only. The client receives the plotted line and
// hover captions as pixels, with a calendar and rounded scale boundaries.
const brentImages=new WeakMap();
export async function prepareBrent(model) {
  if (model.oilHistory) return prepareBrentHistory(model);
  await Promise.all(model.curves.map(async curve=>{
    const img=new Image();
    img.src="data:image/png;base64,"+curve.image;
    await img.decode();
    if (img.naturalWidth!==2304 || img.naturalHeight!==1088) throw Error("Invalid Brent display.");
    const layer=document.createElement("canvas");
    layer.width=img.naturalWidth; layer.height=img.naturalHeight;
    const ctx=layer.getContext("2d");
    ctx.drawImage(img,0,0);
    ctx.globalCompositeOperation="source-in";
    ctx.fillStyle=curve.color;
    ctx.fillRect(0,0,layer.width,layer.height);
    // Anchor the date to the last marker in this display layer. Only use
    // transparency in the marker column, leaving the chart in pixel space.
    const column=ctx.getImageData(layer.width-12,0,1,1024).data;
    let first=0,last=1023;
    while (first<1024 && !column[first*4+3]) first++;
    while (last>=0 && !column[last*4+3]) last--;
    brentImages.set(curve,{layer,marker:(first+last+1)/2048});
    delete curve.image;
  }));
}

export function oilHistoryFile(view) {
  if (view==="brent") return "brent-history";
  if (view==="monthly") return "wti-futures";
  throw Error("Choose an available oil history.");
}

function oilDate(day) {
  return new Date(day).toLocaleDateString("en-US",{timeZone:"UTC",month:"short",day:"numeric",year:"numeric"});
}
const oilPrice=value=>!number(value)?"—":"$"+value.toFixed(2);

// Compare the same delivery horizon across releases, even when the first
// listed contract changes. Missing delivery months and reports stay blank.
function wtiSnapshots(extra) {
  const {history=[],...latest}=extra;
  const releases=new Map();
  for (const row of [latest,...history]) {
    const month=row.asOf.slice(0,7);
    if (releases.has(month)) continue;
    const prices=new Map(row.points);
    const values=[3,6,12].map(n=>{
      const delivery=new Date(month+"-01");
      delivery.setUTCMonth(delivery.getUTCMonth()+n);
      const price=prices.get(delivery.toISOString().slice(0,7));
      return number(price)?price:null;
    });
    releases.set(month,{day:row.asOf,values,estimated:!!row.estimated,reported:true});
  }
  const months=[...releases.keys()].sort(), rows=[];
  const t=new Date(months[0]+"-01");
  for (let month=months[0];month<=months.at(-1);) {
    rows.push(releases.get(month) || {day:month+"-01",values:[null,null,null],reported:false});
    t.setUTCMonth(t.getUTCMonth()+1);
    month=t.toISOString().slice(0,7);
  }
  return rows;
}

function brentSessions(extra) {
  const rows=[],offsets=[];
  for (const {dates,low,high,image} of extra.blocks) {
    if (!Array.isArray(dates) || !dates.length || dates.length>6 || !Number.isInteger(low) ||
        !Number.isInteger(high) || high<=low || !image?.startsWith("iVBOR")) throw Error("Invalid Brent history.");
    // Original weekly images overlap by one session. Newly verified days
    // can also arrive on their own without changing a neighbor's image.
    const shared=rows.at(-1)?.day===dates[0]?1:0;
    if (shared===dates.length) throw Error("Duplicate Brent session.");
    offsets.push(rows.length-shared);
    for (const day of dates.slice(shared)) {
      if (!/^\d{4}-\d\d-\d\d$/.test(day) || day<=rows.at(-1)?.day) throw Error("Invalid Brent session.");
      rows.push({day});
    }
  }
  if (!rows.length || rows.at(-1).day!==extra.asOf) throw Error("Incomplete Brent history.");
  return {rows,offsets};
}

function oilHistoryModel(command,extra) {
  const {oilHistory}=command,brent=oilHistory==="brent",benchmark=brent?"Brent":"WTI";
  if (command.benchmark!==benchmark.toLowerCase() || (!brent && oilHistory!=="monthly"))
    throw Error("Choose an available oil history.");
  const calendar=brent?brentSessions(extra):null;
  const all=brent?calendar.rows:wtiSnapshots(extra);
  const date=all.at(-1).day;
  function start(months) {
    const end=new Date(date),d=new Date(Date.UTC(end.getUTCFullYear(),end.getUTCMonth()-months+(brent?0:1),1));
    if (brent) {
      const limit=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0));
      d.setUTCDate(Math.min(end.getUTCDate(),limit.getUTCDate()));
    }
    return d.toISOString().slice(0,10);
  }
  const ranges=(brent?[1,3,6,12,24,60,120]:[6,12,24,60]).filter(n=>start(n)>all[0].day);
  ranges.push(0);
  const selected=command.oilRanges?.[oilHistory];
  const months=ranges.includes(selected)?selected:brent || !ranges.includes(12)?0:12;
  const rows=months?all.filter(r=>r.day>=start(months)):all;
  if (!brent) while (rows.length && !rows[0].reported) rows.shift();
  const blocks=[];
  if (brent) {
    for (const [i,b] of extra.blocks.entries()) {
      const index=calendar.offsets[i]+rows.length-all.length;
      if (index+b.dates.length<1) continue;
      const gap=index>0 && Date.parse(b.dates[0])-Date.parse(rows[index-1].day)>4*86400000;
      blocks.push({...b,index,gap});
    }
  }
  const colors=["#125eb5","#008174","#bd531c"];
  const lines=[3,6,12].map((n,col)=>({name:n+" mo",col,color:colors[col]}));
  return {kind:"oilCurve",oilHistory,benchmark,displayOnly:brent,lines,rows,blocks,ranges,months,date,
    directLabels:command.directLabels!==false,title:benchmark+" futures by delivery horizon",
    note:"Each line tracks delivery 3, 6 or 12 calendar months after the price date."+
      (brent?" Only verified daily settlements are shown.":" Gaps mark missing releases. ≈ marks estimates from archived charts."),
    source:brent?"ICE Clear Europe":"EIA Short-Term Energy Outlook",url:brent?null:"https://www.eia.gov/outlooks/steo/",
    subtitle:(brent?"Daily settlements":"Monthly snapshots · Five-day averages")+" · USD per barrel · "+
      oilDate(rows[0].day)+" – "+oilDate(date)};
}

// Trace each weekly mask once in image coordinates. A Path2D keeps the
// drawing opaque. No settlements are created or stored in the chart.
function traceBrentInk(mask,band,block,layer,y0,height) {
  function center(x) {
    const offset=(band*384*mask.width+x)*4+3,stride=mask.width*4;
    let top=0,bottom=383;
    while (top<384 && mask.data[offset+top*stride]<128) top++;
    while (bottom>=0 && mask.data[offset+bottom*stride]<128) bottom--;
    if (top>bottom) throw Error("Incomplete Brent display.");
    return (top+bottom+1)/768;
  }
  function point(index,position) {
    const y=y0+height*position;
    if (layer.last===index) {
      // Each shared endpoint is drawn once, including at week boundaries.
      layer.end=(layer.end+y)/2;
      return;
    }
    if (layer.last!=null) layer.path.lineTo(layer.last,layer.end);
    if (layer.last==null || (index===block.index && block.gap)) layer.path.moveTo(index,y);
    layer.last=index;
    layer.end=y;
  }
  if (block.dates.length===1) point(block.index,center(1));
  for (let i=0;i<block.dates.length-1;i++) {
    // Sessions are 24 pixels apart. Sample inside each straight segment
    // to avoid the thicker joins, then extend to its two ends.
    const a=center(1+i*24+6),b=center(1+i*24+18);
    point(block.index+i,a+(a-b)/2);
    point(block.index+i+1,b+(b-a)/2);
  }
}

async function prepareBrentHistory(model) {
  const low=Math.min(...model.blocks.map(b=>b.low)),high=Math.max(...model.blocks.map(b=>b.high));
  const layers=model.lines.map(()=>({path:new Path2D()}));
  // Decode one week at a time to limit peak memory on phones.
  for (const block of model.blocks) {
    const picture=new Image();
    picture.src="data:image/png;base64,"+block.image;
    await picture.decode();
    if (picture.naturalWidth!==block.dates.length*128 || picture.naturalHeight!==1344)
      throw Error("Invalid Brent display.");
    const tile=document.createElement("canvas");
    tile.width=block.dates.length*24;tile.height=1152;
    const pen=tile.getContext("2d");
    pen.drawImage(picture,0,0);
    const mask=pen.getImageData(0,0,tile.width,tile.height);
    const top=(high-block.high)/(high-low),height=(block.high-block.low)/(high-low);
    layers.forEach((layer,i)=>traceBrentInk(mask,i,block,layer,top,height));
    // Keep at most the active tooltip image decoded, even for many years.
    picture.removeAttribute("src");
  }
  for (const {path,end} of layers) path.lineTo(model.rows.length-1,end);
  brentImages.set(model.blocks,{layers,low,high});
}

// The settlement lines and price readouts stay in image space, including
// when clipping a week to a date range or producing a high-resolution PNG.
function brentHistoryLayer(model,exporting) {
  let hover=null,activeBlock,caption;
  const curves=model.lines.map(l=>({caption:l.name,color:l.color}));
  return {id:"brentHistory",afterEvent(chart,args) {
    const {x,type}=args.event;
    const index=args.inChartArea && type!=="mouseout"?chart.scales.x.getValueForPixel(x):null;
    if (index!==hover) {hover=index;args.changed=true;}
  },afterDatasetsDraw(chart) {
    const {ctx,chartArea:area,scales:{x,y}}=chart,points=[];
    ctx.save();
    ctx.beginPath();ctx.rect(area.left,area.top,area.width,area.height);ctx.clip();
    // Transform the geometry before stroking. Scaling a painted mask (or
    // the pen) makes the line weight depend on the slope and the viewport.
    const {layers,low,high}=brentImages.get(model.blocks);
    const y0=y.getPixelForValue(high),height=y.getPixelForValue(low)-y0;
    const x0=x.getPixelForValue(0),right=x.getPixelForValue(model.rows.length-1);
    const transform=new DOMMatrix([(right-x0)/(model.rows.length-1),0,0,height,x0,y0]);
    ctx.lineCap=ctx.lineJoin="round";
    layers.forEach(({path,end},i)=>{
      const line=new Path2D();
      line.addPath(path,transform);
      ctx.strokeStyle=model.lines[i].color;
      ctx.lineWidth=chart.data.datasets[i].borderWidth;
      ctx.stroke(line);
      points.push({x:right,y:y0+height*end});
    });
    ctx.restore();
    drawOilDates(chart,{directLabels:model.directLabels,curves},exporting,points);
    if (exporting || hover==null || !model.rows[hover]) return;
    const block=model.blocks.find(b=>b.dates[hover-b.index]);
    if (activeBlock!==block) {
      activeBlock=block;
      caption=new Image();
      caption.onload=()=>{if (activeBlock===block && chart.ctx) chart.draw();};
      caption.src="data:image/png;base64,"+block.image;
    }
    if (!caption.complete || !caption.naturalWidth) return;
    const px=x.getPixelForValue(hover),width=136,top=area.top+5;
    const left=Math.max(area.left,px+width+10<area.right?px+8:px-width-8);
    ctx.save();
    ctx.strokeStyle="#8aa0b4";ctx.beginPath();ctx.moveTo(px,area.top);ctx.lineTo(px,area.bottom);ctx.stroke();
    ctx.fillStyle="rgba(255,255,255,.97)";ctx.strokeStyle="#d3deea";
    ctx.beginPath();ctx.roundRect(left,top,width,101,9);ctx.fill();ctx.stroke();
    ctx.font='600 14px "Source Sans",sans-serif';ctx.fillStyle="#1f354d";
    ctx.fillText(oilDate(model.rows[hover].day),left+11,top+20);
    model.lines.forEach((l,i)=>{
      const cy=top+38+24*i;
      ctx.fillStyle=l.color;ctx.fillText(l.name,left+11,cy+4);
      ctx.drawImage(caption,(hover-block.index)*128,1152+64*i,128,64,left+65,cy-16,64,32);
    });
    ctx.restore();
  }};
}

function oilHistoryConfig(model,exporting) {
  const {rows,lines,displayOnly}=model,size=exporting?28:12;
  const labels=rows.map(row=>row.day);
  const datasets=lines.map(l=>({label:l.name,data:displayOnly?[]:rows.map(row=>row.values[l.col]),
    backgroundColor:l.color,borderColor:l.color,borderWidth:exporting?4:2,
    spanGaps:false,pointRadius:exporting?6:2.5,pointHitRadius:6}));
  const ends={id:"oilHistoryEnds",afterDatasetsDraw(chart) {
    if (!model.directLabels) return;
    const points=[],curves=[];
    for (const [i,line] of lines.entries()) {
      const point=chart.getDatasetMeta(i).data.findLast(p=>!p.skip);
      if (point) {
        points.push(point);
        curves.push({caption:line.name,color:chart.data.datasets[i].borderColor});
      }
    }
    drawOilDates(chart,{directLabels:true,curves},exporting,points);
  }};
  return {type:"line",plugins:displayOnly?[brentHistoryLayer(model,exporting)]:[briefingLabels,ends],data:{labels,datasets},
    options:{responsive:!exporting,maintainAspectRatio:false,animation:false,
      layout:{padding:{right:model.directLabels?(exporting?143:64):0}},
      interaction:{mode:"index",axis:"x",intersect:false},
      plugins:{briefingLabels:{enabled:false},legend:{display:!model.directLabels,labels:{font:{size},boxWidth:size*1.5},onClick:()=>{}},
        tooltip:{enabled:!displayOnly,callbacks:{
          title:([p])=>oilDate(p.label),
          label:p=>p.dataset.label+" · "+(rows[p.dataIndex].estimated?"≈ ":"")+oilPrice(p.parsed.y)
        }}},
      scales:{x:{grid:{display:false},ticks:{font:{size},maxRotation:0,autoSkipPadding:14,maxTicksLimit:9,callback:i=>{
        const day=labels[i];
        const m=monthLabel(day.slice(0,7)).slice(0,3);
        if (displayOnly && rows.length>1900) return day.slice(0,4);
        return displayOnly && rows.length<=175?m+" "+Number(day.slice(8)):m+" ’"+day.slice(2,4);
      }}},y:{...(displayOnly?{suggestedMin:Math.min(...model.blocks.map(b=>b.low)),
        suggestedMax:Math.max(...model.blocks.map(b=>b.high))}:{grace:"10%"}),
        ticks:{font:{size},callback:v=>"$"+Number(v.toFixed(2))}}}}};
}

function oilLayout(model,exporting) {
  const compact=typeof window!=="undefined" && window.innerWidth<560;
  return {padding:{right:model.directLabels?(exporting?236:compact?65:100):0}};
}

function drawOilDates(chart,model,exporting,points) {
  if (!model.directLabels) return;
  const {ctx,chartArea:area,width}=chart, size=exporting?28:12;
  const rows=points.map(({x,y},i)=>({x,y,anchor:y,curve:model.curves[i]})).sort((a,b)=>a.y-b.y);
  const gap=Math.min(size*1.5,(area.height-size)/Math.max(1,rows.length-1));
  let edge=area.top+size/2;
  for (const row of rows) {
    row.y=Math.max(edge,row.y);
    edge=row.y+gap;
  }
  edge=area.bottom-size/2;
  for (let i=rows.length-1;i>=0;i--) {
    rows[i].y=Math.min(edge,rows[i].y);
    edge=rows[i].y-gap;
  }
  ctx.save();
  ctx.font='600 '+size+'px "Source Sans",sans-serif';
  ctx.textAlign="left";
  ctx.textBaseline="middle";
  ctx.lineWidth=size/10;
  const left=area.right+size;
  for (const {x,y,anchor,curve} of rows) {
    ctx.fillStyle=ctx.strokeStyle=curve.color;
    // Shorter contracts can end several ticks before the rightmost point.
    // A dotted leader keeps that gap distinct from observed prices.
    ctx.setLineDash(x<area.right-1?[size/6,size/4]:[]);
    ctx.beginPath();
    ctx.moveTo(x,anchor);
    ctx.lineTo(left-size/4,y);
    ctx.stroke();
    const date=curve.caption || (!exporting && width<560 ? curve.through.slice(0,3)+" ’"+curve.asOf.slice(2,4) : curve.through);
    ctx.fillText((curve.estimated?"≈ ":"")+date,left,y,width-left-2);
  }
  ctx.restore();
}

function brentConfig(model,exporting) {
  const rows=model.curves,multi=rows.length>1,size=exporting?28:12;
  const origin=multi?Math.min(...rows.map(c=>c.offset)):rows[0].offset;
  const count=Math.max(...rows.map(c=>c.offset+c.months.length-origin));
  const labels=Array.from({length:count},(_,i)=>multi?(i+origin)+"M":monthLabel(rows[0].months[i]));
  const masks=new WeakMap();
  let hover=null;
  const layer={
    id:"brentDisplay",
    afterEvent(chart,args) {
      const {x,type}=args.event;
      const i=args.inChartArea && type!=="mouseout"?chart.scales.x.getValueForPixel(x):null;
      if (hover!==i) {hover=i;args.changed=true;}
    },
    afterDatasetsDraw(chart) {
      const {ctx,chartArea:area,scales:{x,y}}=chart;
      const captions=[],ends=[];
      ctx.save();
      ctx.beginPath();
      ctx.rect(area.left-4,area.top,area.width+8,area.height);
      ctx.clip();
      ctx.imageSmoothingQuality="high";
      for (const c of rows) {
        const {layer:picture,marker}=brentImages.get(c),start=c.offset-origin;
        const a=x.getPixelForValue(start),b=x.getPixelForValue(start+c.months.length-1);
        const top=y.getPixelForValue(c.high),bottom=y.getPixelForValue(c.low);
        // A 12px inset at each end keeps the endpoint markers intact.
        const margin=(b-a)*12/(2304-24);
        // A narrow price range can shrink the 9px mask stroke below one pixel.
        // Widen only the display mask before resampling, keeping its center and
        // price scale fixed. The hover text strip starts at row 1024.
        const height=bottom-top,stroke=exporting?4:1.8;
        const pad=height>0 ? Math.min(512,Math.max(0,Math.ceil((stroke*1024/height-9)/2))) : 0;
        if (pad) {
          let mask=masks.get(picture);
          if (!mask || mask.height!==1024+2*pad) {
            mask=document.createElement("canvas");
            mask.width=2304;
            mask.height=1024+2*pad;
            const pen=mask.getContext("2d");
            pen.drawImage(picture,0,0,2304,1024,0,pad,2304,1024);
            // Grow both sides symmetrically in overlapping passes.
            for (let radius=0;radius<pad;) {
              const step=Math.min(pad-radius,8+2*radius);
              pen.drawImage(mask,0,-step);
              pen.drawImage(mask,0,step);
              radius+=step;
            }
            masks.set(picture,mask);
          }
          const extra=pad*height/1024;
          ctx.drawImage(mask,a-margin,top-extra,b-a+2*margin,height+2*extra);
        } else ctx.drawImage(picture,0,0,2304,1024,a-margin,top,b-a+2*margin,height);
        ends.push({x:b,y:top+marker*(bottom-top)});
        const index=hover-start;
        if (hover!=null && c.months[index]) captions.push({picture,index,c});
      }
      ctx.restore();
      drawOilDates(chart,model,exporting,ends);
      if (!captions.length || exporting) return;
      const px=x.getPixelForValue(hover),width=multi?211:104;
      const left=Math.max(area.left,Math.min(px+width+12<area.right?px+10:px-width-10,area.right-width));
      const top=area.top+6;
      ctx.save();
      ctx.strokeStyle="#8aa0b4";
      ctx.beginPath();ctx.moveTo(px,area.top);ctx.lineTo(px,area.bottom);ctx.stroke();
      ctx.fillStyle="rgba(255,255,255,.97)";
      ctx.beginPath();ctx.roundRect(left,top,width,30+captions.length*25,6);ctx.fill();ctx.stroke();
      ctx.font='600 14px "Source Sans", sans-serif';
      ctx.fillStyle="#1f354d";
      ctx.fillText(labels[hover],left+10,top+19);
      captions.forEach(({picture,index,c},i)=>{
        const cy=top+39+i*25;
        if (multi) {
          ctx.fillStyle=c.color;ctx.font='14px "Source Sans", sans-serif';
          ctx.fillText(c.through+" · "+monthLabel(c.months[index]),left+9,cy+4,width-80);
        }
        ctx.drawImage(picture,index*128,1024,128,64,left+(multi?width-69:4),cy-16,64,32);
      });
      ctx.restore();
    }
  };
  return {type:"line",plugins:[layer],data:{labels,datasets:rows.map(c=>({
    label:c.through,data:[],borderColor:c.color,backgroundColor:c.color
  }))},options:{responsive:!exporting,maintainAspectRatio:false,animation:false,
    layout:oilLayout(model,exporting),
    // drawBriefing uses this option to dispose of a briefing chart before
    // reusing its canvas for a time series, including when labels are off.
    plugins:{briefingLabels:{enabled:false},tooltip:{enabled:false},
      legend:{display:multi && !model.directLabels,onClick:()=>{},labels:{font:{size},boxWidth:size*1.4}}},
    scales:{x:{grid:{display:false},ticks:{font:{size},maxRotation:45,callback:i=>multi?labels[i]:
      labels[i].slice(0,3)+" ’"+rows[0].months[i].slice(2,4)},
      title:{display:true,text:multi?"Months from price date to delivery":"Delivery month",font:{size}}},
      y:{suggestedMin:Math.min(...rows.map(c=>c.low)),suggestedMax:Math.max(...rows.map(c=>c.high)),
        ticks:{font:{size},callback:v=>"$"+Number(v.toFixed(2))}}}}};
}

export function configuration(model,exporting=false) {
  if (model.kind==="fomcTone") return fomcConfig(model,exporting);
  if (model.kind==="expectations") return expectationConfig(model,exporting,SFFedFormat.palette);
  if (model.oilHistory) return oilHistoryConfig(model,exporting);
  if (model.displayOnly) return brentConfig(model,exporting);
  if (model.kind==="waterfall") return waterfallConfig(model,exporting);
  if (model.kind==="oilCurve") {
    const size=exporting?28:12;
    const multi=model.curves.length>1;
    const count=Math.max(...model.curves.map(c=>c.offset+c.points.length-1));
    const labels=multi?Array.from({length:count},(_,i)=>(i+1)+"M"):model.points.map(([m])=>monthLabel(m));
    const datasets=model.curves.map(c=>({
      label:(c.estimated?"≈ ":"")+c.through,
      data:[...Array(multi?c.offset-1:0).fill(null),...c.points.map(([,price])=>price)],
      borderColor:c.color,backgroundColor:c.color,borderWidth:exporting?5:2.5,
      pointRadius:exporting?6:2.5,pointHoverRadius:5
    }));
    const dates={id:"oilDates",afterDatasetsDraw(chart){
      if (model.directLabels) drawOilDates(chart,model,exporting,
        model.curves.map((_,i)=>chart.getDatasetMeta(i).data.at(-1)));
    }};
    return {type:"line",plugins:[briefingLabels,dates],data:{labels,datasets},
      options:{responsive:!exporting,maintainAspectRatio:false,animation:false,
      layout:oilLayout(model,exporting),
      interaction:{mode:"index",intersect:false},
      plugins:{briefingLabels:{enabled:false},legend:{display:multi && !model.directLabels,labels:{font:{size},boxWidth:size*1.4},onClick:()=>{}},
        tooltip:{callbacks:{label:p=>{
          const c=model.curves[p.datasetIndex],j=p.dataIndex-(multi?c.offset-1:0);
          return (multi?c.through+" · "+monthLabel(c.points[j][0])+" · ":"WTI: ")+
            (c.estimated?"≈ $":"$")+p.parsed.y.toFixed(1);
        }}}},
      scales:{x:{grid:{display:false},ticks:{font:{size},maxRotation:45,callback(i){
        if (multi) return labels[i];
        const month=model.points[i][0];
        return monthLabel(month).slice(0,3)+" ’"+month.slice(2,4);
      }},title:{display:true,text:multi?"Months from price date to delivery":"Delivery month",font:{size}}},
        y:{grace:"5%",ticks:{font:{size},callback:value=>"$"+Number(value.toFixed(2))}}}}};
  }
  if (model.kind==="spfOutlook") return model.difference ? spfDifferenceConfig(model,exporting) : outlookConfig(model,exporting);
  if(model.kind==="unemploymentHistogram") {
    const compare=model.series.length>1;
    return {type:"bar",plugins:[briefingLabels],data:{
      labels:model.bins.map(([label])=>model.direction?label:label.replace(/ pp/g,"").replace("No change","0.0").replace(/-/g,"−").replace(" to ","…")),
      datasets:model.series.map(s=>({label:s.label,shortLabel:"",data:s.bins.map(([,value])=>value),
        backgroundColor:compare && s.key==="advance"?"#91b8ce":"#25587f",borderRadius:2,
        maxBarThickness:exporting?206:86,categoryPercentage:.84,barPercentage:.91}))
    },options:{responsive:!exporting,maintainAspectRatio:false,animation:false,devicePixelRatio:exporting?1:undefined,
      interaction:{mode:"index",axis:"x",intersect:false},
      layout:{padding:{top:exporting?55:22,left:4,right:10}},
      plugins:{legend:{display:compare,onClick:()=>{},labels:{boxWidth:exporting?30:14,boxHeight:exporting?18:9,font:{size:exporting?28:13}}},
        briefingLabels:{enabled:true,exporting,panel:model.direction,unit:"%"},tooltip:{callbacks:{
        title:([point])=>model.bins[point.dataIndex][0],
        label:({dataset,parsed})=>dataset.label+"  "+parsed.y.toFixed(1)+"%",
        footer:points=>{
          if (points.length!==2) return "";
          const gap=Number((points[1].parsed.y-points[0].parsed.y).toFixed(1));
          return "Revision  "+(gap>0?"+":"")+gap.toFixed(1)+" pp";
        }
      }}},
      scales:{x:{grid:{display:false},ticks:{maxRotation:0,autoSkip:true,font:{size:exporting?29:11}},
        title:{display:!model.direction,text:exporting?"Change in unemployment rate (percentage points)":"Unemployment rate change (pp)",font:{size:exporting?28:12}}},
        y:{beginAtZero:true,grace:"15%",ticks:{callback:value=>value+"%",font:{size:exporting?28:12}},
          grid:{color:"#e4eaef"}}}
    }};
  }
  const bar=model.kind==="bars";
  const single=!bar && model.dates.length===1;
  const marker=exporting?8:3.5;
  const datasets=bar ? model.labels.map((label,i)=>({
    label,shortLabel:i===4?label.replace(/–(\d{2})(\d{2})/,"–$2"):label.replace("-month","m"),data:model.groups.map(group=>group.values[i]),
    backgroundColor:model.groups.map((_,j)=>i===4?benchmark:palette[j]),borderColor:"#253942",borderWidth:1,
    categoryPercentage:.92,barPercentage:.99
  })) : model.lines.map((line,i)=>{
    // A single quarter in a monthly window has no line segment to draw.
    const isolated=line.values.filter(number).length===1;
    return {label:line.label,data:line.values,borderColor:linePalette[i],borderWidth:exporting?5:2.6,
      pointRadius:isolated?marker:0,pointStyle:isolated?"circle":"line",
      pointBackgroundColor:ctx=>ctx.dataset.borderColor,spanGaps:line.key==="eci"};
  });
  if(!bar&&number(model.baseline))datasets.push({label:model.baselineLabel,data:model.dates.map(()=>model.baseline),
    borderColor:"#626b72",borderDash:[8,6],pointRadius:single?marker:0,pointStyle:single?"circle":"line",
    pointBackgroundColor:"#626b72",borderWidth:exporting?4:2});
  const multiYear=!bar&&model.dates.length>24;
  // Negative horizon readings have two lines below the bar, above the x ticks.
  const negativeBars=bar && model.groups.some(group=>group.values.some(value=>value<0));
  return {type:bar?"bar":"line",plugins:[briefingLabels,briefingRecessions],data:{labels:bar?model.groups.map(g=>g.label):model.dates,datasets},options:{
    responsive:!exporting,maintainAspectRatio:false,devicePixelRatio:exporting?1:undefined,animation:false,
    layout:{padding:{top:bar?(exporting?75:34):8,bottom:bar&&!negativeBars?20:0,left:8,right:12}},
    interaction:{mode:single?"index":"nearest",intersect:false},
    plugins:{legend:{display:!bar,labels:{usePointStyle:true,boxWidth:exporting?38:24,font:{size:exporting?29:13}}},
      briefingLabels:{enabled:bar,exporting},briefingRecessions:{flags:bar?null:model.recessions},
      tooltip:{callbacks:{label:({dataset,parsed})=>dataset.label+": "+parsed.y.toFixed(1)+"%"}}},
    scales:{x:{offset:bar||single,grid:{display:false},afterBuildTicks(scale){
      if(multiYear) {
        const years=scale.ticks.filter(({value})=>model.dates[value].endsWith("-01"));
        const font=scale.options.ticks.font.size;
        const capacity=Math.max(1,Math.floor((scale.chart.width-5*font)/(3*font)));
        const stride=Math.ceil(years.length/capacity);
        scale.ticks=years.filter((_,i)=>i%stride===0);
      }
    },ticks:{autoSkip:!bar&&!multiYear,autoSkipPadding:exporting?40:10,maxTicksLimit:10,maxRotation:0,font:{size:exporting?29:12},
      padding:negativeBars?(exporting?50:22):3,
      callback(value){
        const label=this.getLabelForValue(value);
        return bar?label:multiYear?label.slice(0,4):label;
      }}},
      y:{beginAtZero:bar,grace:bar?"14%":"3%",ticks:{callback:v=>v+"%",font:{size:exporting?28:12}},grid:{color:tick=>tick.tick.value===0?"#8698a2":"#e4eaef"}}}
  }};
}
