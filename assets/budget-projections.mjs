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
  const response = await fetch(url, {cache:version ? "force-cache" : "no-cache"});
  if (!response.ok) throw Error("Projection archive unavailable (HTTP " + response.status + ")");
  if (!version) return response.json();
  const bytes = new Uint8Array(await response.arrayBuffer());
  const body = bytes[0]===31 && bytes[1]===139
    ? new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))
    : new Blob([bytes]).stream();
  return new Response(body).json();
}

async function archive(index, vintage) {
  const info = index[vintage];
  if (!info) return [];
  if (!cache.has(vintage)) {
    const request = readFile(info.file, info.version).catch(error=>{cache.delete(vintage);throw error;});
    cache.set(vintage, request);
    if (cache.size > 8) cache.delete(cache.keys().next().value);
  }
  return cache.get(vintage);
}

function vintageRequests(text, agency) {
  const pattern = new RegExp("\\b(?:" + months.join("|") + ")\\s+(?:19|20)\\d{2}\\b|\\b(?:fy\\s*)?(?:19|20)\\d{2}(?:-(?:0[1-9]|1[0-2]))?\\b","gi");
  return [...text.matchAll(pattern)].filter(match=>{
    const before=text.slice(0,match.index);
    return !/\b(?:through|until|to) $/i.test(before) &&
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

function projectionSubject(text) {
  return normalize(text.replace(agencyPattern," ")
    .replace(/^(?:what(?:['’]s| is| are| does| did)|how much (?:is|does)|where (?:is|does))\s+/i,"")
    .replace(/\b(?:from|as of|released in|vintage|fiscal year|say about|expect(?:s)?|predict(?:s)?|project(?:s)?)\b/gi," ")
    .replace(/\b(?:through|until|to|in)\s+(?:19|20)\d{2}\b/gi," ")
    .replace(new RegExp("\\b(?:" + months.join("|") + ")\\s+(?:19|20)\\d{2}\\b","gi")," ")
    .replace(/\b(?:fy\s*)?(?:19|20)\d{2}(?:-\d{2})?\b/gi," ")
    .replace(/\b(?:can you|please|show(?: me)?|plot|graph|chart|compare(?:d to)?|add|latest|current|old|older|prior|the|vs|versus|against|between|with|for|and|in|forecast(?:s|ed)?|projection(?:s)?|baseline|budget estimate(?:s)?)\b/gi," "));
}

function score(item, subject) {
  const name = normalize(item.name);
  const aliases = item.aliases.map(normalize);
  const code = normalize(item.code || "");
  const searchable = [name, ...aliases, code].join(" ");
  const words = subject.split(" ");
  const percent = /percent/i.test(item.unit) && !/% of gdp/i.test(item.unit);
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
  if (/^(?:debt to gdp|debt gdp ratio|debt as (?:a )?share of gdp)$/.test(subject) &&
      /% of GDP/i.test(item.unit) && /debt held by the public/.test(name) && !/net of|beginning/.test(name)) {
    return 145+(/10-year budget/i.test(item.source) ? 8 : 0) +
      (item.code.endsWith("_proj_debt_held_by_public_gdp_share") ? 4 : 0);
  }
  if (/^(?:public debt|debt held by (?:the )?public|federal debt|national debt)$/.test(subject)) {
    if (!searchable.includes("debt held by") || !searchable.includes("public") ||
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

export async function resolve(text, choices) {
  const agencies = [...new Set([...text.matchAll(agencyPattern)].map(match=>agencyCode(match[0])))];
  const subject = projectionSubject(text);
  const index = await readFile("index.json");
  const requested = agencies.flatMap(agency=>{
    const available=Object.keys(index).filter(key=>key.startsWith(agency+"-")).sort().reverse();
    const vintages=vintageRequests(text,agency);
    return (vintages.length ? [...new Set(vintages)] : [""]).map(vintage=>({
      label:(agency+" "+vintage).trim(), releases:vintage ? available.filter(key=>key.startsWith(agency+"-"+vintage)) : available
    }));
  });
  if (!subject) return {error:"Name a measure to chart, such as CBO debt held by the public or OMB GDP growth from FY2025.",keepChart:true};
  const selected = [];
  for (const request of requested) {
    if (!request.releases.length) return {error:"No archived release matches "+request.label.toUpperCase()+".",keepChart:true};
    let found = [];
    for (const vintage of request.releases.slice(0, request.label.includes(" ") ? 12 : 6)) {
      found = candidates(await archive(index,vintage),vintage,subject);
      if (found.length) break;
    }
    if (!found.length) return {error:"I couldn’t find “"+subject+"” in "+request.label.toUpperCase()+" projections.",keepChart:true};
    if (found.length>1) {
      const choiceKey="projection:"+request.label+":"+subject;
      const options=found.map(seriesMetadata);
      const chosen=choices?.get(choiceKey);
      if (!options.some(item=>item.id===chosen)) return {error:"Which projection should I use?",choiceKey,candidates:options,
        choiceLabels:options.map(item=>item.name+" · "+item.horizon+" · "+item.frequency),keepChart:true};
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
    name:item.name+" · "+vintage,provider_name:item.name,group:origin,family:origin,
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
