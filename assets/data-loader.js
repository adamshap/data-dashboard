/* Versioned initial snapshots; full histories are fetched only when selected. */
(() => {
  "use strict";
  const pending=new Map();
  async function download(url,cache="force-cache",decode=response=>response.json()) {
    // A connection can drop during the body read, after a successful HTTP status.
    // Pages can briefly serve HTML before its content-addressed JSON reaches
    // every edge. Retry a missing release asset with a fresh cache key.
    const versioned=/^assets\/data\/[a-f0-9]{24}\.json$/.test(url);
    // A new manifest or dial can reach an edge after the HTML that names it.
    const publication=/^(?:(?:[\w-]+-)?manifest|(?:[\w-]+-)?barometer(?:-[\w-]+)?|gdp-(?:year-)?forecast|assets\/dial-details)\.json(?:\?|$)/.test(url);
    // The CBO/OMB index and its versioned archives may arrive at different
    // times. Preserve the requested vintage when bypassing an edge cache.
    const projection=/(?:^|\/)projection-data\/(?:index\.json|(?:cbo|omb)-[\d-]+\.json\.gz)(?:\?|$)/.test(String(url));
    const attempts=versioned || projection || cache==="no-store" ? 3 : 2;
    let missing=false;
    for (let attempt=0;attempt<attempts;attempt++) {
      try {
        const refresh=missing || (attempt>0 && (projection || versioned || cache==="no-store"));
        const request=refresh ? url+(String(url).includes("?") ? "&" : "?")+"retry="+Date.now() : url;
        // A compressed 404 can be cached even across query strings. A full
        // byte range lets Chrome request the same release without compression.
        // Keep the last retry ordinary for servers that reject ranges.
        const fullRange=versioned && missing && attempt===1;
        const response=await fetch(request,{
          headers:fullRange ? {Range:"bytes=0-"} : undefined,
          cache:attempt && cache!=="no-store" ? "reload" : cache,
          signal:globalThis.AbortSignal?.timeout?.(20000)
        });
        if (response.status===206) {
          const range=/^bytes 0-(\d+)\/(\d+)$/i.exec(response.headers.get("Content-Range") || "");
          if (!fullRange || !range || Number(range[1])+1!==Number(range[2]) ||
              (await response.clone().arrayBuffer()).byteLength!==Number(range[2])) {
            throw new TypeError("Incomplete data response");
          }
        }
        if (response.ok) return await decode(response);
        const error=Error("Data unavailable (HTTP "+response.status+")");
        missing=(versioned || projection || publication) && response.status===404;
        error.status=response.status;
        error.retry=missing || (fullRange && response.status===416) || [304,408,429,500,502,503,504].includes(response.status);
        throw error;
      } catch (error) {
        if (attempt+1===attempts || !(error.retry || ["TypeError","TimeoutError","SyntaxError"].includes(error.name))) throw error;
        if (typeof setTimeout==="function") await new Promise(resolve=>setTimeout(resolve,attempt ? 1500 : 300));
      }
    }
  }
  async function read(url,decode) {
    if (!pending.has(url)) {
      const request=download(url,"force-cache",decode);
      pending.set(url,request);
      request.finally(()=>pending.delete(url)).catch(()=>{});
    }
    return pending.get(url);
  }
  function expand(packed,length) {
    if (!Number.isInteger(packed?.start) || packed.start<0 || !Array.isArray(packed.values) || packed.start+packed.values.length>length || packed.values.some(v=>v!==null && !Number.isFinite(v))) throw Error("Invalid series history");
    const values=Array(length).fill(null);
    for(let i=0;i<packed.values.length;i++) values[packed.start+i]=packed.values[i];
    return values;
  }
  function hydrate(series,packed,length) {
    const historyRateKeys=Object.keys(packed.rates).join();
    if (packed.id!==series.id || (series.historyRateKeys ?? Object.keys(series.rates).join())!==historyRateKeys) throw Error("Series history mismatch");
    const result={rates:Object.fromEntries(Object.entries(packed.rates).map(([k,v])=>[k,expand(v,length)]))};
    if (packed.levels) result.levels=expand(packed.levels,length);
    if (packed.quarterly) result.quarterly={...packed.quarterly,levels:expand(packed.quarterly.levels,length),rates:Object.fromEntries(Object.entries(packed.quarterly.rates).map(([k,v])=>[k,expand(v,length)]))};
    if (packed.stock_closes) result.stock_closes=packed.stock_closes;
    if (series.historyLoaded && series.loadedHistoryURL!==series.history_url) {
      for (const key of ["levels","quarterly","stock_closes"]) if (!(key in result)) delete series[key];
    }
    Object.assign(series,result,{historyLoaded:true,loadedHistoryURL:series.history_url,historyRateKeys});
    delete series.history;
  }
  function addCpiDetailRates(series,dates) {
    const levels=series.rates?.reported;
    if (series.measure_type!=="cpi_detail" || series.rates.year || !levels?.some(Number.isFinite)) return;
    if (series.id?.startsWith("local_cpi_") && /\bnot seasonally adjusted\b/i.test(series.definition))
      series.seasonal_adjustment ??= "NSA";
    const {exclusion_nsa:unadjusted}=series.rates;
    const index=new Map(dates.map((date,i)=>[Number(date.slice(0,4))*12+Number(date.slice(5)),i]));
    const growth=(values,i,j,power)=>Number.isFinite(values?.[i]) && values[j]>0
      ? 100*((values[i]/values[j])**power-1) : null;
    for (const [rate,lag,power] of [["monthly",1,1],["annualized",1,12],["three",3,4],["six",6,2],["year",12,1]]) {
      series.rates[rate]=dates.map((date,i)=>{
        const j=index.get(Number(date.slice(0,4))*12+Number(date.slice(5))-lag);
        return (rate==="year" ? growth(unadjusted,i,j,power) : null) ?? growth(levels,i,j,power);
      });
    }
    series.levels=levels;
  }
  // Earlier observations are independent of the model inputs and dashboard exports.
  // Never replace a published value, including zero, or fill a gap by interpolation.
  function extend(series,chunk,dates) {
    if (series.prefixLoaded) return;
    if (chunk.id!==series.id) throw Error("Mismatched history extension");
    // Validate the entire prefix before a failed column can poison a retry.
    const prior=[],updates=[];
    for (const [column,[start,stride,values]] of Object.entries(chunk.columns)) {
      const quarterly=column.startsWith("q.");
      const row=quarterly ? series.quarterly : series;
      const key=quarterly ? column.slice(2) : column;
      const dest=key==="levels" ? row?.levels : row?.rates?.[key];
      const index=dates.indexOf(start);
      if (!dest || index<0 || ![1,3].includes(stride) || index+(values.length-1)*stride>=dates.length)
        throw Error("Unaligned history extension for "+series.id);
      for (const [i,v] of values.entries()) {
        const t=index+i*stride;
        if (v===null || dest[t]!=null) continue;
        if (!Number.isFinite(v)) throw Error("Invalid historical value");
        updates.push([dest,t,v]);
        if (series.id==="SP500" && key==="reported" && dates[t]<series.stock_closes[0][0].slice(0,7))
          prior.push([dates[t],v]);
      }
    }
    for (const [dest,t,v] of updates) dest[t]=v;
    if (prior.length) series.stock_closes=prior.concat(series.stock_closes);
    series.prefixLoaded=true;
  }

  // A combined catalog has thousands of entries. Build the lookups once per
  // series array and renew them if a chart appends calculated series.
  const catalogs=new WeakMap();
  function lookup(series) {
    let catalog=catalogs.get(series);
    if (catalog?.length===series.length) return catalog;
    const byId=new Map(),indexes=new Map();
    for (const item of series) {
      const matches=byId.get(item.id);
      if (matches) matches.push(item); else byId.set(item.id,[item]);
      if (item.measure_type==="cpi_detail" && item.seasonal_adjustment==="SA") indexes.set(item.code,item);
    }
    catalog={byId,indexes,length:series.length};
    catalogs.set(series,catalog);
    return catalog;
  }
  async function ensure(snapshot,ids) {
    if (!ids.length) return;
    const {byId,indexes}=lookup(snapshot.series);
    const wanted=new Set(ids.flatMap(id=>byId.get(id) || []));
    const priceLinks=[...wanted].filter(s=>s.measure_type!=="cpi_detail" && !s.levels?.some(Number.isFinite))
      .flatMap(series=>{const index=indexes.get(series.code?.match(/^CUSR\w+/)?.[0]);return index ? [{series,index}] : [];});
    for (const {index} of priceLinks) wanted.add(index);
    const needsHistory=s=>s.history_url && (!s.historyLoaded || s.loadedHistoryURL!==s.history_url);
    const members=[...wanted].filter(needsHistory);
    const urls=members.map(s=>s.history_url);
    const extra=[...wanted].filter(s=>s.prefixURL && (!s.prefixLoaded || needsHistory(s)));
    const histories=await Promise.all([...urls.map(url=>read(url)),...extra.map(s=>read(s.prefixURL))]);
    // A release can change the requested history while the download is in flight.
    members.forEach((s,i)=>{
      if (s.history_url!==urls[i] || !needsHistory(s)) return;
      const dates=s.historyDates || snapshot.dates;
      hydrate(s,histories[i],dates.length);
      if (s.prefixURL) s.prefixLoaded=false;
      alignHistory(s,datePositions(dates,snapshot.dates),snapshot.dates.length);
    });
    extra.forEach((s,i)=>{
      if (!needsHistory(s)) extend(s,histories[members.length+i],snapshot.dates);
    });
    for (const series of wanted) addCpiDetailRates(series,snapshot.dates);
    for (const {series,index} of priceLinks) series.normalizationLevels=index.levels;
  }
  async function load(manifest,prefix,ids) {
    if (prefix==="assets/coverage/" && manifest.extensions && manifest.series?.length) return manifest;
    if (manifest.browser_schema!==1) return read(prefix+"data.json?v="+manifest.version);
    let snapshot;
    const hash=/^assets\/data\/([a-f0-9]{24})\.json$/.exec(manifest.browser_data)?.[1];
    try {
      snapshot=await read(manifest.browser_data,hash ? async response=>{
        const data=await response.json();
        if (data?.version!==manifest.version)
          throw Object.assign(Error("Snapshot version mismatch"),{retry:true});
        return data;
      } : undefined);
    } catch (error) {
      // During a Pages rollout the new hash path can be missing at one edge.
      // Only use a second path if its bytes match this exact release.
      if ((error.status!==404 && error.name!=="SyntaxError") || !hash || !["","labor-","spending-"].includes(prefix) ||
          !globalThis.crypto?.subtle) throw error;
      snapshot=await download("assets/"+prefix+"catalog.json?v="+hash,"no-store",async response=>{
        const bytes=await response.arrayBuffer();
        const digest=new Uint8Array(await crypto.subtle.digest("SHA-256",bytes));
        const actual=Array.from(digest.slice(0,12),b=>b.toString(16).padStart(2,"0")).join("");
        if (actual!==hash) {
          // A stale edge can answer the mirror URL even with no-store. Retry
          // with a new URL, still requiring the exact originally requested bytes.
          const mismatch=Error("Recovery catalog differs from the requested release");
          mismatch.retry=true;
          throw mismatch;
        }
        return JSON.parse(new TextDecoder().decode(bytes));
      });
    }
    if (snapshot.browser_schema!==1 || snapshot.version!==manifest.version || !snapshot.series?.length) throw Error("Snapshot version mismatch");
    for (const series of snapshot.series) if (series.history) hydrate(series,series.history,snapshot.dates.length);
    await ensure(snapshot,ids);
    return snapshot;
  }
  function datePositions(source,dates) {
    if (source===dates) return null;
    const indices=new Map(dates.map((date,index)=>[date,index]));
    return source.map(date=>indices.get(date));
  }
  function alignHistory(series,positions,length) {
    if (!positions) return;
    function align(values) {
      if (!values?.length) return values;
      const result=Array(length).fill(null);
      values.forEach((value,i)=>{result[positions[i]]=value;});
      return result;
    }
    function alignRates(rates) {
      // Most rates are still empty. Avoid allocating pairs and a mapped
      // array for every unselected series, but keep rate objects independent.
      const result={};
      for (const rate of Object.keys(rates)) result[rate]=align(rates[rate]);
      return result;
    }
    series.rates=alignRates(series.rates);
    if (series.levels) series.levels=align(series.levels);
    if (series.normalizationLevels) series.normalizationLevels=align(series.normalizationLevels);
    if (series.quarterly) series.quarterly={
      ...series.quarterly,levels:align(series.quarterly.levels),rates:alignRates(series.quarterly.rates)
    };
  }
  function combine(native,others) {
    if (!others.length) return native;
    const observed=[...new Set([...native.dates,...others.flatMap(({snapshot})=>snapshot.dates)])].sort();
    // Annual projections reach past the monthly data. Keep the months between them so a year is a year wide.
    const tail=native.dates.at(-1),dates=[];
    for (const date of observed) {
      const previous=dates.at(-1);
      if (previous>=tail && /^\d{4}-\d\d$/.test(previous) && /^\d{4}-\d\d$/.test(date)) {
        let year=+previous.slice(0,4),month=+previous.slice(5);
        for (;;) {
          if (++month>12) {month=1;year++;}
          const next=year+"-"+String(month).padStart(2,"0");
          if (next>=date) break;
          dates.push(next);
        }
      }
      dates.push(date);
    }
    const extensions=others.find(entry=>entry.snapshot.extensions)?.snapshot.extensions;
    const known=new Set();
    const series=[{snapshot:native},...others].flatMap(({snapshot,origin})=>{
      const positions=datePositions(snapshot.dates,dates);
      return snapshot.series.filter(s=>!known.has(s.id) && known.add(s.id)).map(s=>{
        // Predeclare the extra fields. Adding them after copying thousands
        // of differently shaped catalog entries forces a slow object reshape.
        const member=origin ? {historyDates:null,dashboardOrigin:null,...s} : {historyDates:null,...s};
        member.historyDates=snapshot.dates;
        if (origin) member.dashboardOrigin=origin;
        const earlier=extensions?.[member.id];
        if (earlier) {
          member.prefixURL="assets/coverage/"+member.id+".json?v="+earlier.version;
          member.definition=[member.definition,earlier.note].filter(Boolean).join(" ");
        }
        alignHistory(member,positions,dates.length);
        if (s.heatmap_preview) {
          const {latestIndex,points}=s.heatmap_preview;
          member.heatmap_preview={...s.heatmap_preview,latestIndex:positions[latestIndex] ?? -1,
            points:points.map(([index,value])=>[positions[index],value])};
        }
        return member;
      });
    });
    return {...native,dates,nativeDates:native.dates,series};
  }
  // Check the same dates before committing a release and before painting a dial.
  function validNowcast(estimate) {
    const month=/^\d{4}-(0[1-9]|1[0-2])$/;
    const rows=estimate?.history ?? [];
    return (!Number.isFinite(estimate?.monthly) || month.test(estimate.period)) &&
      Array.isArray(rows) && rows.every(row=>month.test(row?.date));
  }
  window.DashboardData={load,ensure,combine,download,validNowcast};
})();
