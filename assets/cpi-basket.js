(function (root) {
  "use strict";

  const totalId="cpi_detail_sa0";
  const published={
    sa0l1:["saf1"],sa0le:["sa0e"],sa0l1e:["saf1","sa0e"],sa0l2:["sah1"],sa0l5:["sam"],
    sa0l12:["saf1","sah1"],sa0l12e:["saf1","sah1","sa0e"],sa0l12e4:["saf1","sah1","sa0e","seta02"]
  };
  const official=new Map(Object.entries(published).map(([id,parts])=>
    ["cpi_detail_"+id,parts.map(part=>"cpi_detail_"+part)]));
  const components=id=>official.get(id) || [id];
  const prefix=(a,b)=>a.length<=b.length && a.every((part,i)=>part===b[i]);
  const contains=(a,b)=>b.every(path=>a.some(root=>prefix(root,path)));
  const intersects=(a,b)=>a.some(x=>b.some(y=>prefix(x,y) || prefix(y,x)));

  function plan(catalog, ids) {
    const members=[...new Set(ids.flatMap(components))].map(id=>catalog.get(id) || {id});
    const rows=members.filter((row,i)=>!row.exclusion_paths || !members.some((other,j)=>
      i!==j && other.exclusion_paths && contains(other.exclusion_paths,row.exclusion_paths) &&
      (j<i || !contains(row.exclusion_paths,other.exclusion_paths))));
    const categoryIds=rows.map(row=>row.id);
    for (const [id,parts] of official) {
      if (parts.length===categoryIds.length && parts.every(part=>categoryIds.includes(part)) &&
          catalog.get(id)?.exclusion_official) return {categoryIds,ids:[id],official:true};
    }
    if (rows.length===1 && rows[0].exclusion_category) return {categoryIds,ids:categoryIds};
    if (!rows.every(row=>row.exclusion_paths && row.exclusion_weights))
      return {error:"The BLS data available here do not identify how these categories overlap. The current chart is unchanged."};
    if (rows.some((a,i)=>rows.slice(i+1).some(b=>intersects(a.exclusion_paths,b.exclusion_paths))))
      return {error:"These CPI categories partly overlap. Choose categories that do not overlap."};
    return {categoryIds,ids:[totalId,...categoryIds]};
  }

  // Missing calendar months must not shorten a requested horizon.
  function calendar(dates) {
    const months=dates.map(d=>Number(d.slice(0,4))*12+Number(d.slice(5)));
    const index=new Map(months.map((m,i)=>[m,i]));
    return (i,lag)=>index.get(months[i]-lag);
  }
  const positive=value=>Number.isFinite(value) && value>0;
  // A repeated selection counts once. Refuse conflicting histories for
  // the same category rather than letting their order decide its weight.
  function distinct(rows) {
    const unique=new Map();
    for (const row of rows) {
      const key=row?.id ?? row;
      const previous=unique.get(key);
      if (previous && previous!==row && JSON.stringify(previous)!==JSON.stringify(row)) return null;
      unique.set(key,row);
    }
    return [...unique.values()];
  }
  function rates(dates, total, rows, rate) {
    rows=distinct(rows);
    if (!rows) return null;
    const horizon={year:[12,1],monthly:[1,1],annualized:[1,12],three:[3,4],six:[6,2]}[rate];
    if (!horizon || !total || rows.some(row=>!row?.prices)) return null;
    const [lag,power]=horizon, levels=[], segments=[], prior=calendar(dates);
    let anchor, year, weights, remaining, link, segment=0;
    for (const [i,date] of dates.entries()) {
      const currentYear=Number(date.slice(0,4));
      if (currentYear!==year) {
        year=currentYear;
        anchor=dates[i-1]===String(year-1)+"-12" ? i-1 : undefined;
        weights=rows.map(row=>row.weights?.[year-1]);
        remaining=weights.every(positive) ? 1-weights.reduce((a,b)=>a+b,0) : 0;
        if (!levels[anchor]) segment++;
        link=levels[anchor] || 100;
        if (anchor!==undefined && positive(total[anchor]) && rows.every(row=>positive(row.prices[anchor])) && remaining>Number.EPSILON) {
          levels[anchor]=link;
          segments[anchor]=segment;
        } else anchor=undefined;
      }
      if (anchor===undefined || !positive(total[i]) || rows.some(row=>!positive(row.prices[i]))) continue;
      const excluded=rows.reduce((sum,row,j)=>sum+weights[j]*row.prices[i]/row.prices[anchor],0);
      const relative=(total[i]/total[anchor]-excluded)/remaining;
      if (positive(link*relative)) {
        levels[i]=link*relative;
        segments[i]=segment;
      }
    }
    return dates.map((_,i)=>{
      const base=prior(i,lag);
      if (!levels[i] || !levels[base] || segments[i]!==segments[base]) return null;
      const change=100*((levels[i]/levels[base])**power-1);
      return Number.isFinite(change) ? change : null;
    });
  }

  // The dashboard publishes an unadjusted all-items-less-core-goods
  // growth series. Rebase that residual before removing the other groups.
  // Use the same December weights as the other custom CPI baskets.
  const goods="cpi_detail_sacl1e";
  const separate=new Set(["cpi_detail_saf1","cpi_detail_sa0e","cpi_detail_sah1"]);
  function withGoods(ids) {
    return ids.length>1 && ids.includes(goods) && ids.every(id=>id===goods || separate.has(id));
  }
  // Only these broad categories have compatible weights with the core-goods residual.
  function goodsExclusions(text) {
    const ids=new Map([["core goods",goods],["food","cpi_detail_saf1"],
      ["energy","cpi_detail_sa0e"],["shelter","cpi_detail_sah1"]]);
    const labels=text.toLowerCase().trim().split(/\s*,\s*(?:and\s+)?|\s+(?:and|&)\s+/);
    const parts=[...new Set(labels.map(label=>ids.get(label)))];
    return withGoods(parts) ? parts : null;
  }
  function lessGoodsRates(dates,rows,weights,rate) {
    if (!weights || rows.some(row=>!row?.rates || (row.id!==goods && !row.exclusion_weights))) return null;
    rows=distinct(rows);
    if (!rows) return null;
    const inputs=rows.find(row=>row.id===goods)?.rates;
    if (!inputs) return null;
    const levels=[], prior=calendar(dates);
    // Overlapping published horizons can bridge a missing monthly release.
    // Keep the missing month's level blank.
    const links=[[1,"monthly",1],[3,"three",4],[6,"six",2],[12,"year",1]];
    for (let i=0;i<dates.length;i++) {
      for (const [lag,name,power] of links) {
        const value=inputs["exclusion_"+name]?.[i];
        const base=prior(i,lag);
        if (base===undefined || !Number.isFinite(value) || value<=-100) continue;
        if (levels[base]==null && !levels.length) levels[base]=100;
        if (!(levels[base]>0)) continue;
        levels[i]=levels[base]*(1+value/100)**(1/power);
        break;
      }
    }
    return rates(dates,levels,rows.filter(row=>row.id!==goods).map(row=>({
      prices:row.rates.exclusion_nsa,
      weights:Object.fromEntries(Object.entries(row.exclusion_weights).map(([year,w])=>
        [year,positive(w) && positive(weights[year]?.core_goods) && weights[year].core_goods<100
          ? w/(1-weights[year].core_goods/100) : null]))
    })),rate);
  }
  const api={totalId,official,components,plan,rates,withGoods,goodsExclusions,lessGoodsRates};
  if (typeof module==="object") module.exports=api;
  else root.CpiBasket=api;
})(globalThis);
