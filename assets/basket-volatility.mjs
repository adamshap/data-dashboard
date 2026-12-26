// Rank the same granular prices used in the exclusion calculation. Each
// category gets one vote, irrespective of its expenditure share or start date.
export function monthlyDeviation(dates,prices) {
  let n=0,mean=0,sum=0;
  for (let i=1;i<prices.length;i++) {
    const a=prices[i-1],b=prices[i];
    if (!(a>0 && b>0 && Number.isFinite(a) && Number.isFinite(b))) continue;
    const prev=dates[i-1],now=dates[i];
    if ((+now.slice(0,4)-prev.slice(0,4))*12+(+now.slice(5)-prev.slice(5))!==1) continue;
    const rate=100*(b/a-1),delta=rate-mean;
    n++;
    mean+=delta/n;
    sum+=delta*(rate-mean);
  }
  return n>1 ? Math.sqrt(sum/(n-1)) : null;
}

function leafPrices(series,family) {
  if (family==="pce") {
    const rows=series.filter(s=>s.detail_kind==="nominal" && s.detail_line>1 && s.detail_line<369);
    const parents=new Set(rows.flatMap(s=>s.detail_ancestors));
    const leaves=new Set(rows.map(s=>s.detail_line).filter(line=>!parents.has(line)));
    return series.filter(s=>s.detail_kind==="price" && leaves.has(s.detail_line));
  }
  // CPI paths distinguish the expenditure tree from overlapping special
  // aggregates (energy, goods, etc.) and series with no individual weight.
  const rows=series.filter(s=>s.measure_type==="cpi_detail" && s.exclusion_category &&
    !s.exclusion_official && s.exclusion_paths?.length===1 && Object.keys(s.exclusion_weights || {}).length);
  const parents=new Set();
  for (const s of rows) {
    const path=s.exclusion_paths[0];
    for (let i=1;i<path.length;i++) parents.add(path.slice(0,i).join("/"));
  }
  return rows.filter(s=>!parents.has(s.exclusion_paths[0].join("/")));
}

export async function volatilityRanking(snapshot,family,ensure) {
  const rows=leafPrices(snapshot.series,family);
  await ensure(snapshot,rows.map(row=>row.id));
  const ranked=[];
  for (const row of rows) {
    const pce=family==="pce";
    const sd=monthlyDeviation(snapshot.dates,pce ? row.levels : row.rates.exclusion_nsa);
    if (sd!==null) ranked.push([pce ? row.detail_line : row.id,sd]);
  }
  // Break exact ties by stable category ID. Round only after sorting.
  ranked.sort(([a,x],[b,y])=>y-x || (a<b ? -1 : a>b ? 1 : 0));
  return ranked.map(([id,sd])=>[id,+sd.toFixed(4)]);
}
