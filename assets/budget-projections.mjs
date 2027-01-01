const root = new URL("../projection-data/", import.meta.url);
const cache = new Map();
const months = ["january","february","march","april","may","june","july","august","september","october","november","december"];
const agencyPattern = /\b(cbo|omb|congressional budget office|office of management and budget|president'?s budget)\b/gi;
const idPattern = /^projection_(cbo_\d{4}_\d{2}|omb_\d{4}|sep|spf|dsge)_([a-f0-9]{16}|q4|gdp)$/;
const origin = "Budget projections";

const normalize = text => text.toLowerCase().replace(/['’]/g,"").replace(/[^a-z0-9]+/g," ").trim();
const agencyCode = word => /^(?:cbo|congressional)/i.test(word) ? "cbo" : "omb";
const releaseLabel = vintage => vintage.startsWith("cbo") ? "CBO " + vintage.slice(4) : "OMB FY" + vintage.slice(4);

async function readFile(file, version) {
  const url = new URL(file, root);
  if (version) url.searchParams.set("v", version);
  const cacheMode=version ? "force-cache" : "no-cache";
  if (globalThis.DashboardData?.download)
    return DashboardData.download(url,cacheMode,response=>decodeFile(response,version));
  return decodeFile(await fetch(url, {cache:cacheMode}),version);
}

async function decodeFile(response,version) {
  if (!response.ok) throw Error("Projection archive unavailable (HTTP " + response.status + ")");
  if (!version) {
    const index = await response.json();
    if (!index || !Object.keys(index).length || Object.values(index).some(r=>!r?.file || !r.version))
      throw new TypeError("Incomplete budget projection index");
    return index;
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  const body = bytes[0]===31 && bytes[1]===139
    ? new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))
    : new Blob([bytes]).stream();
  const decoded = await new Response(body).arrayBuffer();
  if (globalThis.crypto?.subtle) {
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256",decoded));
    const revision = Array.from(hash.slice(0,8),b=>b.toString(16).padStart(2,"0")).join("");
    if (revision !== version) throw new TypeError("Budget projection release mismatch");
  }
  const rows = JSON.parse(new TextDecoder().decode(decoded));
  if (!Array.isArray(rows) || !rows.length) throw new TypeError("Incomplete budget projection archive");
  return rows;
}

async function archive(index, vintage) {
  const info = index[vintage];
  if (!info) return [];
  const key = vintage + ":" + info.version;
  if (!cache.has(key)) {
    const request = readFile(info.file, info.version).catch(error=>{cache.delete(key);throw error;});
    cache.set(key, request);
    if (cache.size > 8) cache.delete(cache.keys().next().value);
  }
  return cache.get(key);
}

function vintageRequests(text, agency) {
  const pattern = new RegExp("\\b(?:" + months.join("|") + ")\\s+(?:19|20)\\d{2}\\b|\\b(?:fy\\s*)?(?:19|20)\\d{2}(?:-(?:0[1-9]|1[0-2]))?\\b","gi");
  return [...text.matchAll(pattern)].filter(match=>{
    const before=text.slice(0,match.index);
    return !/\b(?:through|until|to|ch|chained|base) $/i.test(before) && !/\([^)]*$/.test(before) &&
      (!/\bin $/i.test(before) || /\breleased in $/i.test(before) || /^fy/i.test(match[0]));
  })
    .map(match=>{
      const token = match[0].toLowerCase();
      const name = months.findIndex(m=>token.startsWith(m+" "));
      const year = token.match(/(?:19|20)\d{2}/)[0];
      if (agency==="omb") return year;
      return name>=0 ? year+"-"+String(name+1).padStart(2,"0") : token.replace(/^fy\s*/,"");
    });
}

// A release name, basis and frequency describe the archive entry. Keep them out of the subject.
function archiveQuery(text) {
  const descriptor=text.match(/\((?:annual|quarterly|monthly), (?:calendar|fiscal) year, .+?, ([^()]+)\)/i);
  const frequency=text.match(/\b(annual|quarterly|monthly)(?=,| frequency\b|\s)/i)?.[1];
  const basis=text.match(/\b(fiscal year|calendar year)\b/i)?.[1];
  const subject=normalize(text.replace(/^(?:looking for|give me|quick chart of|pull up|i want to see|let me see) /i,"")
    .replace(/^(?:(?:could|can|would) (?:u|you) |please |help me |i need )?(?:(?:find|show|draw|track|graph|chart|plot|display|visualize)(?: me)? )?/i,"")
    .replace(/\((?:annual|quarterly|monthly), [^)]+\)/ig," ")
    .replace(/\b(?:as projected by |from |in the )?(?:CBO|OMB|Congressional Budget Office|Office of Management and Budget),?\s+(?:FY\s*)?(?:19|20)\d{2}(?:-\d{2})?(?: (?:budget(?! authority)|projections?|release|vintage|forecast for))?/gi," ")
    .replace(/\b(?:(?:from|as reported in) )?(?:calendar|fiscal) year\b:?|\bat (?:annual|quarterly|monthly) frequency\b|^\s*(?:annual|quarterly|monthly)\s+/gi," "));
  return {frequency,basis,subject:subject.replace(/\blabour\b/g,"labor"),code:descriptor?.[1]};
}

// Allow one misspelling in a full title. Account codes, ages and years must match exactly.
function titleSlip(left,right) {
  if (Math.abs(left.length-right.length)>1) return false;
  let i=0;
  while (i<left.length && left[i]===right[i]) i++;
  if (i===left.length && i===right.length) return false;
  const tail=(a,b)=>left.slice(i+a)===right.slice(i+b);
  const letter=(s,j)=>/[a-z]/.test(s[j] || "");
  if (left.length>right.length) return letter(left,i) && tail(1,0);
  if (right.length>left.length) return letter(right,i) && tail(0,1);
  return letter(left,i) && letter(right,i) && (tail(1,1) ||
    left[i]===right[i+1] && right[i]===left[i+1] && tail(2,2));
}
function archiveMatches(items,query,vintage) {
  if (!query.subject) return [];
  const words=s=>s.split(" ").filter(w=>w!=="for").sort().join(" ");
  const key=words(query.subject);
  let best=0, hits=[];
  for (const item of items) {
    if (query.frequency && normalize(item.frequency)!==normalize(query.frequency) ||
        query.basis && normalize(item.basis || "")!==normalize(query.basis)) continue;
    const name=normalize(item.name);
    const rank=query.code && item.code===query.code ? 4 : name===query.subject ? 3 : item.aliases.some(a=>normalize(a)===query.subject) ||
      normalize(item.code || "")===query.subject ? 2 : words(name)===key ? 1 :
      query.subject.length>=12 && titleSlip(query.subject,name) ? .5 : 0;
    if (rank && rank>=best) {
      if (rank>best) hits=[];
      best=rank;
      hits.push({...item,vintage});
    }
  }
  // Exact account numbers are not globally unique. Never discard a matching agency.
  return hits;
}
function projectionSubject(text) {
  return normalize(text.replace(/^(?:(?:can|could|would) (?:u|you) |please |help me |i need )?(?:find|display|track|visualize|draw|plot|chart|show|graph) /i,"")
    .replace(agencyPattern," ")
    .replace(/\b(?:as projected by|release|calendar year|at (?:annual|quarterly|monthly) frequency)\b/ig," ")
    .replace(/^(?:what(?:['’]s| is| are| does| did)|how much (?:is|does)|where (?:is|does))\s+/i,"")
    .replace(/\b(?:from|as of|released in|vintage|fiscal year|say about|expect(?:s)?|predict(?:s)?|project(?:s)?)\b/gi," ")
    .replace(/\b(?:through|until|to|in)\s+(?:19|20)\d{2}\b/gi," ")
    .replace(new RegExp("\\b(?:" + months.join("|") + ")\\s+(?:19|20)\\d{2}\\b","gi")," ")
    .replace(/\b(?:fy\s*)?(?:19|20)\d{2}(?:-\d{2})?\b/gi," ")
    .replace(/\b(?:can you|please|show(?: me)?|plot|graph|chart|compare(?:d to)?|add|latest|current|old|older|prior|the|vs|versus|against|between|with|for|and|in|forecast(?:s|ed)?|projection(?:s)?|baseline|budget estimate(?:s)?)\b/gi," "));
}

const debtLevel = /^(?:public debt|debt held by (?:the )?public|federal debt|national debt)$/;

function score(item, subject) {
  const name = normalize(item.name);
  const aliases = item.aliases.map(normalize);
  const code = normalize(item.code || "");
  const searchable = [name, ...aliases, code].join(" ");
  const words = subject.split(" ");
  const percent = /percent/i.test(item.unit) && !/% of gdp/i.test(item.unit);
  // CBO labels nominal growth simply "GDP, percentage change (annual rate)".
  if (/^nominal (?:gdp|gross domestic product) growth$/.test(subject) && percent &&
      /^economic_projections_(calendar|fiscal)_gdp_pct_change$/.test(item.code))
    return 150 + (item.basis==="Calendar year" ? 5 : 0);
  const gdpGrowth = percent && /\bgdp\b|gross domestic product/.test(searchable) &&
    /\bgrowth\b|\bchange\b/.test(searchable) && !/\b(?:potential|nominal|price|deflator|per person|per capita)\b/.test(searchable);
  if (/^(?:real )?(?:gdp|gross domestic product)(?: growth)?$/.test(subject) && gdpGrowth)
    return 150 + (item.frequency==="Annual" ? 10 : 0) + (item.basis==="Calendar year" ? 5 : 0) +
      (/year year|calendar|annual cy/.test(searchable) ? 4 : 0) + (/economic projections/i.test(item.source) ? 2 : 0) +
      (/\breal gdp\b/.test(name) ? 4 : 0);
  if (/^(?:(?:real|nominal) )?gnp growth$/.test(subject) && /\bgnp\b/.test(name) && /change|growth/.test(name)) {
    const constantDollars=/\(\s*\$\s*\d{4}|\breal\b/i.test(item.name);
    return 140+(constantDollars!==subject.startsWith("nominal") ? 10 : 0);
  }
  if (/^(?:civilian )?unemployment(?: rate)?$/.test(subject) &&
      /^(?:civilian )?unemployment rate\b/.test(name) && percent &&
      !/natural|noncyclical|change|gap/.test(searchable)) {
    return 145+(item.frequency==="Annual" ? 8 : 0)+(item.basis==="Calendar year" ? 4 : 0)+
      (/economic projections|economic assumptions/i.test(item.source) ? 2 : 0)+
      (item.code==="economic_projections_calendar_unemployment_rate" ? 6 : 0);
  }
  if (/^(?:federal |budget )*deficit$/.test(subject) && /billions/i.test(item.unit)) {
    if (item.code.endsWith("_proj_deficit_total") || item.code==="summary_budget_deficit_0") return 165;
  }
  if (/^(?:debt to gdp|debt gdp ratio|debt(?: held by (?:the )?public)? as (?:a )?(?:share|percent|percentage) of gdp)$/.test(subject) &&
      /% of GDP/i.test(item.unit) && /debt held by the public/.test(name) && !/net of|beginning/.test(name)) {
    return 145+(/10-year budget/i.test(item.source) ? 8 : 0) +
      (item.code.endsWith("_proj_debt_held_by_public_gdp_share") ? 4 : 0);
  }
  if (debtLevel.test(subject)) {
    if (!/\bdebt held by (?:the )?public\b/.test(searchable) ||
        /change|gdp share|beginning|net of|gross/.test(searchable) || !/billions/i.test(item.unit)) return 0;
    return 148 + (/10-year budget/i.test(item.source) ? 12 : 0) + (/projected debt held/i.test(item.name) ? 6 : 0);
  }
  if (/^(?:cpi|inflation|cpi inflation)$/.test(subject)) {
    if (percent && /consumer price index|\bcpi\b|\bcpiu\b/.test(searchable) &&
        !/\b(?:chained|core|excluding|medical)\b/.test(searchable)) return 142 + (item.frequency==="Annual" ? 7 : 0);
  }
  if (name===subject || aliases.includes(subject)) return 130 + (item.frequency==="Annual" ? 3 : 0);
  if (!words.every(word=>searchable.split(" ").includes(word))) return 0;
  const take = name.includes(subject) ? 85 : 50;
  return take + Math.min(15, 2 * words.length) - Math.min(18, name.split(" ").length);
}

function candidates(items, vintage, subject) {
  const ranked = items.map(item=>({item, score:score(item,subject)})).filter(row=>row.score>0)
    .sort((a,b)=>b.score-a.score || a.item.name.localeCompare(b.item.name));
  if (!ranked.length) return [];
  if (ranked[0].score>=130 && (ranked.length===1 || ranked[0].score>ranked[1].score))
    return [{...ranked[0].item,vintage}];
  const matches=ranked.filter(row=>row.score>=ranked[0].score-8);
  const distinct=new Set();
  return matches.filter(({item})=>{
    const key=normalize(item.name)+"|"+item.unit+"|"+item.frequency+"|"+item.basis;
    if (distinct.has(key)) return false;
    distinct.add(key);
    return true;
  }).slice(0,6).map(({item})=>({...item,vintage}));
}

export function isProjectionRequest(text) {
  return [...text.matchAll(agencyPattern)].length>0 &&
    /\b(?:cbo|omb|budget office|management and budget|budget)\b/i.test(text);
}

// The public index has content revisions but no series metadata. Refresh these
// sets with node automation/tests/test_gdp_projections.mjs --print-index.
// New and revised releases are checked on demand until the next refresh.
const withGdp = new Set([
  "34b46d61a578ef21","b250ea44bdb6ba0f","50bb4bd0a98e5974","ce0b3366345f1d80","be0e5156b04de168",
  "5d464e509200bca7","df402acbfcedbdec","286c3de72cdd4bfc","c7562303fc326408","c63d1680248b4c75",
  "ef54697ad69c2843","e5e3a75919f133a6","65703b658db84c66","03b18b9f35f05aa8","e5c76a54b94fc9da",
  "a200190a0b291d45"
]);
const withoutGdp = new Set([
  "dc8739d26e268c93","d392af825f8d1582","4739d45f84ecfb70","f6af20ab3820dd55","48c13c39702d4f21",
  "2f7f3921209db1bc","60dbf10747485ebc","6c5b106b9dd58fd2","3b7be8df32dd6f9b","be4b96a60c2c6432",
  "83bee81249649565","ad52a9e141c73efc","1799f3ba06736970","f0564bfd5fe80eeb","c843f13752c7c2dc",
  "19c36e06ac24f5e5","88c94f5fb3fb21de","1eabdf53d2e332bf","97a37d044916bbb5","7ef74edc6bdace9c",
  "59241bf33fb1cb27","ccde032f6e2f2fd2","38f00eaf593c49bf","1789c69b1f3b83ce","f70a9060f86c996f",
  "3480056f3f209231","f950beb4eb913b41","b0c66609261c28c6","e15309a80f5df76f","d4c11a25f10623bf",
  "2c8f87c58611882d","6492dc2f45ed9ed7","4cae1a458eab90b0","88f6a3efc3aad3d3","a0e72d59ef40c025",
  "d8b04fc6e8ca2518","7647123281180b4f","cf4b723e641c73f8","0f0046f51c50039a","5b27667fa01529ca",
  "4ca1210aecd988ca","a51958446cb028b6","957f7d2a4573bdf0","d07b6ba965f81173","78fd4dd8ba4e3abc",
  "c821c7e5d56e70d8","eba76dd7018bbfef","255b8eb759f9c051","851827674eadf50e","746d8477e190e9b3"
]);

const gdpVintage = /^(?:cbo-\d{4}-(?:0[1-9]|1[0-2])|omb-\d{4})$/;

async function gdpItem(index,vintage) {
  if (!index[vintage] || withoutGdp.has(index[vintage].version)) return;
  const rows=await archive(index,vintage);
  // OMB also labels Q4/Q4 growth as annual, calendar-year data. Match the
  // year/year title explicitly. Prefer CBO's regular outlook when both exist.
  const annual=rows.filter(row=>row.frequency==="Annual" && row.basis==="Calendar year" && row.unit==="Percent");
  const item=vintage.startsWith("omb-")
    ? annual.find(row=>row.name==="Real GDP growth, year/year")
    : annual.find(row=>row.code==="economic_projections_calendar_real_gdp_pct_change") ??
      annual.find(row=>row.code==="long_term_economic_rates_real_gdp_growth");
  return item && {...item,vintage};
}

export async function gdpVintages(index) {
  index ??= await readFile("index.json");
  const releases=Object.keys(index).filter(key=>gdpVintage.test(key));
  for (const vintage of releases) {
    const {version}=index[vintage];
    if (withGdp.has(version) || withoutGdp.has(version)) continue;
    const item=await gdpItem(index,vintage);
    if (item && projectionYears(item)) withGdp.add(version);
    else withoutGdp.add(version);
  }
  return releases.filter(key=>withGdp.has(index[key].version))
    .sort((a,b)=>a.slice(0,3).localeCompare(b.slice(0,3)) || b.localeCompare(a));
}

// Use the same dated public SEP as the Okun calculator. The longer-run
// median has no calendar year, so it cannot extend the forecast path.
export function sepProjection(raw=globalThis.document?.getElementById("okun-sep")?.textContent) {
  if (!raw) return;
  let data;
  try {data=JSON.parse(raw);} catch {return;}
  const {date,years,growth}=data || {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) ||
      !Array.isArray(years) || !years.length || !Array.isArray(growth) || years.length!==growth.length ||
      !years.every((year,i)=>year===Number(date.slice(0,4))+i && Number.isFinite(growth[i]))) return;
  const release=new Date(date).toLocaleDateString("en-US",{month:"short",year:"numeric",timeZone:"UTC"});
  return {vintage:"sep",key:"gdp",code:"sep_real_gdp_median",releaseLabel:"Fed SEP "+release,
    name:"Real GDP growth, Q4/Q4",frequency:"Annual",basis:"Calendar year",unit:"Percent",q4:true,
    dates:years.map((year,i)=>[year+"-12",growth[i]]),source:"Federal Reserve · Summary of Economic Projections",
    url:"https://www.federalreserve.gov/monetarypolicy/fomcprojtabl"+date.replaceAll("-","")+".htm"};
}

// SPF publishes four annual-average growth rates. Load them only on demand,
// so an unavailable survey cannot interfere with the default SEP chart.
async function forecastFile(name) {
  const url=new URL("./"+name+"-gdp.json",import.meta.url);
  if (globalThis.DashboardData?.download) return DashboardData.download(url,"no-cache");
  const response=await fetch(url);
  if (!response.ok) throw Error("GDP forecast unavailable");
  return response.json();
}

async function spfProjection() {
  const {year,quarter,growth}=await forecastFile("spf") || {};
  if (!Number.isInteger(year) || year<2000 || year>2099 || ![1,2,3,4].includes(quarter) ||
      !Array.isArray(growth) || growth.length!==4 || !growth.every(n=>Number.isFinite(n) && Math.abs(n)<100))
    throw new RangeError("The Philadelphia Fed SPF forecast is unavailable.");
  return {vintage:"spf",key:"gdp",code:"spf_real_gdp_growth",releaseLabel:"SPF Q"+quarter+" "+year,
    name:"Real GDP growth, year/year",frequency:"Annual",basis:"Calendar year",unit:"Percent",
    dates:growth.map((v,i)=>[(year+i)+"-12",v]),source:"Philadelphia Fed · Survey of Professional Forecasters",
    url:"https://www.philadelphiafed.org/surveys-and-data/real-time-data-research/spf-q"+quarter+"-"+year};
}

async function dsgeProjection() {
  const {year,month,growth,path}=await forecastFile("dsge") || {};
  if (!Number.isInteger(year) || year<2000 || year>2099 || !Number.isInteger(month) || month<1 || month>12 ||
      path!=="/"+year+"/"+String(month).padStart(2,"0")+"/the-new-york-fed-dsge-model-forecast-"+months[month-1]+"-"+year+"/" ||
      !Array.isArray(growth) || growth.length!==4 || !growth.every(n=>Number.isFinite(n) && Math.abs(n)<100))
    throw new RangeError("The NY Fed DSGE forecast is unavailable.");
  const label=new Date(Date.UTC(year,month-1)).toLocaleDateString("en-US",{month:"short",year:"numeric",timeZone:"UTC"});
  return {vintage:"dsge",key:"gdp",code:"nyfed_dsge_real_gdp_mean",releaseLabel:"NY Fed DSGE "+label,
    name:"Real GDP growth, Q4/Q4",frequency:"Annual",basis:"Calendar year",unit:"Percent",q4:true,
    dates:growth.map((v,i)=>[(year+i)+"-12",v]),source:"New York Fed · DSGE model forecast",
    url:"https://libertystreeteconomics.newyorkfed.org"+path};
}

const q4Benchmark=key=>key==="sep" || key==="dsge";
const benchmark=key=>q4Benchmark(key) || key==="spf";

async function q4Item(index,vintage) {
  if (vintage==="dsge") return dsgeProjection();
  if (vintage==="sep") return sepProjection();
  if (!index[vintage]) return;
  const rows=(await archive(index,vintage)).filter(r=>r.basis==="Calendar year");
  const name="Real GDP growth, Q4/Q4";
  if (vintage.startsWith("omb-")) {
    const row=rows.find(r=>r.name===name && r.unit==="Percent" && r.frequency==="Annual");
    return row && {...row,vintage,q4:true,key:"q4"};
  }
  // CBO publishes quarterly real levels at annual rates. Compare like
  // quarters exactly one year apart, never adjacent available observations.
  const row=rows.find(r=>r.code==="economic_projections_quarterly_real_gdp" && r.frequency==="Quarterly");
  if (!row) return;
  const levels=new Map(),dates=[];
  for (const [d,v] of row.dates) {
    if (!/^\d{4}-12$/.test(d)) continue;
    if (levels.has(d) || !Number.isFinite(v) || v<=0) return;
    levels.set(d,v);
  }
  for (const [d,v] of levels) {
    const previous=levels.get((Number(d.slice(0,4))-1)+"-12");
    if (previous) dates.push([d,100*(v/previous-1)]);
  }
  return dates.length ? {...row,vintage,q4:true,key:"q4",code:"cbo_real_gdp_q4_growth",
    name,unit:"Percent",frequency:"Annual",dates} : undefined;
}

function checkGdpReleases(keys) {
  if (keys.some(q4Benchmark) && keys.includes("spf"))
    throw new RangeError("Fed SEP and NY Fed DSGE use Q4/Q4 growth. SPF uses annual averages. Choose one.");
  const four=keys.length===4 && keys.includes("sep") && keys.includes("dsge") &&
    ["cbo","omb"].every(agency=>keys.some(k=>typeof k==="string" && k.startsWith(agency+"-")));
  if (!(keys.length===1 || keys.length===2 || (keys.length===3 && keys.some(benchmark)) || four) ||
      !keys.every(k=>benchmark(k) || (typeof k==="string" && gdpVintage.test(k))))
    throw new TypeError("Choose valid GDP releases.");
  if (new Set(keys).size!==keys.length) throw new RangeError("Choose distinct GDP releases.");
}

export async function gdpComparison(...keys) {
  checkGdpReleases(keys);
  const index=await readFile("index.json");
  const q4=keys.some(q4Benchmark);
  const items=await Promise.all(keys.map(async vintage=>{
    if (vintage==="spf") return spfProjection();
    const item=await (q4?q4Item:gdpItem)(index,vintage);
    if (!item) {
      if (vintage==="sep") throw new RangeError("The Fed SEP is unavailable.");
      if (q4) throw new RangeError(releaseLabel(vintage)+" has no Q4/Q4 forecast. Choose another release for this comparison.");
      throw new RangeError("No annual calendar-year real GDP growth projection for "+releaseLabel(vintage)+".");
    }
    return item;
  }));
  sharedGdpYears(items);
  return {items};
}

// Keep the original archive items intact for snapshots, including their history.
function projectionYears({vintage,dates,frequency,basis,unit,name,q4}) {
  if (!Array.isArray(dates) || (frequency && frequency!=="Annual") || (basis && basis!=="Calendar year") ||
      (unit && unit!=="Percent") || Boolean(q4)!==/\bQ4\b/i.test(name)) return null;
  const start=benchmark(vintage)?0:Number(vintage.slice(4,8))-(vintage.startsWith("omb-") ? 1 : 0);
  const values=new Map();
  for (const point of dates) {
    if (!Array.isArray(point)) return null;
    const [date,value]=point;
    if (!/^\d{4}(?:-12)?$/.test(date)) return null;
    const year=Number(String(date).slice(0,4));
    if (year<start) continue;
    if (!Number.isFinite(value) || values.has(year)) return null;
    values.set(year,value);
  }
  if (!values.size) return null;
  const from=Math.min(...values.keys()), through=Math.max(...values.keys());
  return through-from+1===values.size ? {from,through,values} : null;
}

function sharedGdpYears(items) {
  const q4=items.some(i=>q4Benchmark(i.vintage));
  const spans=items.map(item=>{
    const years=projectionYears(item);
    if (Boolean(item.q4)!==q4 || !years)
      throw new RangeError("Missing, duplicate or invalid annual GDP projections for "+(item.releaseLabel || releaseLabel(item.vintage))+".");
    return years;
  });
  const from=Math.max(...spans.map(s=>s.from)),through=Math.min(...spans.map(s=>s.through));
  if (from>through) throw new RangeError("These releases have no overlapping calendar-year GDP projections.");
  return {from,through,spans};
}

export function gdpComparisonRows(items) {
  checkGdpReleases(items.map(i=>i?.vintage));
  const {from,through,spans}=sharedGdpYears(items);
  const years=Array.from({length:through-from+1},(_,i)=>from+i);
  const values=spans.map(s=>years.map(year=>s.values.get(year)));
  const indices=values.map(series=>{
    let level=100;
    return series.map(rate=>level*=1+rate/100);
  });
  return {years,values,indices};
}

// The interactive picker deals in sources. Explicit dated requests still use the archive.
// Annual-only outlooks must not displace the latest Q4/Q4 forecast on a Fed comparison.
export async function latestGdpComparison(sources) {
  const sep=sepProjection();
  const keys=sources ?? (sep ? ["cbo","omb","sep"] : ["cbo","omb"]);
  if (!keys.length || new Set(keys).size!==keys.length ||
      keys.some(k=>!benchmark(k) && k!=="cbo" && k!=="omb"))
    throw new RangeError("Choose distinct GDP forecast sources.");
  if (keys.includes("spf") && keys.some(q4Benchmark))
    throw new RangeError("SPF uses annual averages. Fed SEP and NY Fed DSGE use Q4/Q4 growth.");
  const index=keys.every(benchmark) ? null : await readFile("index.json");
  const available=index ? await gdpVintages(index) : [];
  async function compare(ids) {
    const q4=ids.some(q4Benchmark);
    const items=await Promise.all(ids.map(async id=>{
      if (id==="spf") return spfProjection();
      if (id==="dsge") return dsgeProjection();
      if (id==="sep") {
        if (!sep) throw new RangeError("The Fed SEP is unavailable.");
        return sep;
      }
      for (const vintage of available) {
        if (!vintage.startsWith(id+"-")) continue;
        const item=await (q4?q4Item:gdpItem)(index,vintage);
        if (item && projectionYears(item)) return item;
      }
      throw new RangeError("No matching GDP forecast is available for "+id.toUpperCase()+".");
    }));
    sharedGdpYears(items);
    return {items,add:false};
  }
  try {return await compare(keys);}
  catch (error) {
    // Only the initial view can fall back. Never silently drop a user's choice.
    if (sources || !sep || !(error instanceof RangeError)) throw error;
    return compare(["cbo","omb"]);
  }
}

export async function resolve(text, choices) {
  const agencies = [...new Set([...text.matchAll(agencyPattern)].map(match=>agencyCode(match[0])))];
  const subject = projectionSubject(text);
  const query=archiveQuery(text);
  const index = await readFile("index.json");
  const search=await import("./series-search.mjs"+new URL(import.meta.url).search);
  const explicit=agencies.length===1 && [...text.matchAll(agencyPattern)].length===1 && search.release(text);
  const requested = agencies.flatMap(agency=>{
    const available=Object.keys(index).filter(key=>key.startsWith(agency+"-")).sort().reverse();
    // A four-digit account number can also look like a year.
    const vintages=explicit ? [explicit.slice(4)] : vintageRequests(/^\d+$/.test(query.subject) ?
      text.replace(new RegExp("\\b"+query.subject+"\\b"),"") : text,agency);
    return (vintages.length ? [...new Set(vintages)] : [""]).map(vintage=>({
      label:(agency+" "+vintage).trim(), releases:vintage ? available.filter(key=>key.startsWith(agency+"-"+vintage)) : available
    }));
  });
  if (!explicit && !subject && !/^\d+$/.test(query.subject)) return {error:"Name a measure to chart, such as CBO debt held by the public or OMB GDP growth from FY2025.",keepChart:true};
  const selected = [];
  for (const request of requested) {
    if (!request.releases.length) return {error:"No archived release matches "+request.label.toUpperCase()+".",keepChart:true};
    let found = [];
    for (const vintage of request.releases.slice(0, request.label.includes(" ") ? 12 : 6)) {
      const items=await archive(index,vintage);
      if (request.label.includes(" ")) found=archiveMatches(items,query,vintage);
      if (!found.length && explicit) {
        const matches=search.lookup(text,items,vintage);
        if (matches?.length) found=matches.map(item=>({...item,vintage}));
      }
      // OMB can publish the same title in dollars and as a GDP share.
      if (request.label.startsWith("omb ") && !query.code && debtLevel.test(subject))
        found=found.filter(item=>score(item,subject)>0);
      if (!found.length && subject) found=candidates(items,vintage,subject);
      if (found.length) break;
    }
    if (!found.length) return {error:"I couldn’t find “"+subject+"” in "+request.label.toUpperCase()+" projections.",keepChart:true};
    if (found.length>1) {
      const choiceKey="projection:"+request.label+":"+(query.subject || subject);
      const options=found.map(seriesMetadata);
      const chosen=choices?.get(choiceKey);
      if (!options.some(item=>item.id===chosen)) return {error:"Which projection should I use?",choiceKey,candidates:options,
        choiceLabels:search.choiceLabels(options),filterChoices:search.matchingIndexes,keepChart:true};
      found=found.filter(item=>seriesMetadata(item).id===chosen);
    }
    selected.push(...found);
  }
  return {items:[...new Map(selected.map(item=>[seriesMetadata(item).id,item])).values()],add:/^\s*(?:please )?add\b/i.test(text)};
}

function seriesMetadata(item) {
  const vintage = item.releaseLabel || releaseLabel(item.vintage);
  const unit = item.unit.replace(/billions_of_dollars/gi,"Billions of dollars")
    .replace(/Billions of \$/gi,"Billions of dollars");
  return {
    id:"projection_"+item.vintage.replaceAll("-","_")+"_"+item.key,
    name:item.name+" · "+vintage,provider_name:item.name,code:item.code,group:origin,family:origin,
    source:item.source,source_url:item.url,definition:item.basis+" projection from "+vintage+".",
    frequency:item.frequency,unit:/^percent$/i.test(unit) ? "percent" : /^Billions of dollars$/i.test(unit) ? "usd_billions" : unit,
    horizon:unit,through:item.dates.at(-1)[0],measure_type:"published_finance",
    projection_vintage:vintage,chart_only:true,quarter_aggregation:"last"
  };
}

export function snapshot(items) {
  const dates = [...new Set(items.flatMap(item=>item.dates.map(([day])=>day)))].sort();
  const series = items.map(item=>{
    const values=new Map(item.dates);
    return {...seriesMetadata(item),rates:{reported:dates.map(day=>values.get(day) ?? null)}};
  });
  return {version:series.map(item=>item.id).join(","), origin,
    snapshot:{dates,series,groups:[[origin,series.map(item=>item.id),origin]]}};
}

export async function restore(ids) {
  const targets=ids.map(id=>id.match(idPattern)).filter(Boolean);
  if (!targets.length) return [];
  const index = await readFile("index.json");
  const restored = await Promise.all(targets.map(async ([,release,key])=>{
    const vintage=release.replaceAll("_","-");
    if (vintage==="sep") return key==="gdp"?sepProjection():undefined;
    if (vintage==="spf") return key==="gdp"?spfProjection():undefined;
    if (vintage==="dsge") return key==="gdp"?dsgeProjection():undefined;
    if (key==="q4") return q4Item(index,vintage);
    const item=(await archive(index,vintage)).find(item=>item.key===key);
    return item && {...item,vintage};
  }));
  return restored.filter(Boolean);
}
