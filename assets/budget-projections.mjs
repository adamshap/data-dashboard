const root = new URL("../projection-data/", import.meta.url);
const cache = new Map();
const months = ["january","february","march","april","may","june","july","august","september","october","november","december"];
const agencyPattern = /\b(cbo|omb|congressional budget office|office of management and budget|president'?s budget)\b/gi;
const idPattern = /^projection_(cbo_\d{4}_\d{2}|omb_\d{4})_([a-f0-9]{16})$/;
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

// Use the newest available GDP growth vintage for each agency independently.
export async function latestGdpComparison() {
  const index=await readFile("index.json");
  const items=await Promise.all(["cbo","omb"].map(async agency=>{
    const releases=Object.keys(index).filter(key=>key.startsWith(agency+"-")).sort().reverse();
    for (const vintage of releases.slice(0,6)) {
      const found=candidates(await archive(index,vintage),vintage,"gdp growth");
      if (found.length===1) return found[0];
      if (found.length) break;
    }
    throw Error("No unique GDP growth projection for "+agency);
  }));
  return {items,add:false};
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
  const vintage = releaseLabel(item.vintage);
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
    const item=(await archive(index,vintage)).find(item=>item.key===key);
    return item && {...item,vintage};
  }));
  return restored.filter(Boolean);
}
