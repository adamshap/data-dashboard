/* Versioned initial snapshots; full histories are fetched only when selected. */
(() => {
  "use strict";
  const pending=new Map();
  async function read(url) {
    if (!pending.has(url)) {
      const request=fetch(url,{cache:"force-cache"}).then(r=>{
        if (!r.ok) throw Error("Data unavailable");
        return r.json();
      });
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
    if (packed.id!==series.id || Object.keys(series.rates).join()!==Object.keys(packed.rates).join()) throw Error("Series history mismatch");
    const result={rates:Object.fromEntries(Object.entries(packed.rates).map(([k,v])=>[k,expand(v,length)]))};
    if (packed.levels) result.levels=expand(packed.levels,length);
    if (packed.quarterly) result.quarterly={...packed.quarterly,levels:expand(packed.quarterly.levels,length),rates:Object.fromEntries(Object.entries(packed.quarterly.rates).map(([k,v])=>[k,expand(v,length)]))};
    Object.assign(series,result,{historyLoaded:true});
    delete series.history;
  }
  async function ensure(snapshot,ids) {
    if (snapshot.browser_schema!==1) return;
    const members=snapshot.series.filter(s=>ids.includes(s.id) && !s.historyLoaded);
    const histories=await Promise.all(members.map(s=>read(s.history_url)));
    members.forEach((s,i)=>hydrate(s,histories[i],snapshot.dates.length));
  }
  async function load(manifest,prefix,ids) {
    if (manifest.browser_schema!==1) return read(prefix+"data.json?v="+manifest.version);
    const snapshot=await read(manifest.browser_data);
    if (snapshot.browser_schema!==1 || snapshot.version!==manifest.version || !snapshot.series?.length) throw Error("Snapshot version mismatch");
    for (const series of snapshot.series) if (series.history) hydrate(series,series.history,snapshot.dates.length);
    await ensure(snapshot,ids);
    return snapshot;
  }
  window.DashboardData={load,ensure};
})();
