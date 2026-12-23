// A slideshow is a read-only projection. Never run commands or click through
// the dashboard selectors to get the next slide.
const finite=Number.isFinite;
const lastValue=values=>values.findLastIndex(finite);
const shortMonth=iso=>new Date(iso.slice(0,7)+"-01T00:00:00Z").toLocaleDateString("en-US",{month:"short",year:"numeric",timeZone:"UTC"});
const lines=["#2d5c86","#ad171a","#087664","#8051a3","#a05215","#505050"];
const period={monthly:"Monthly",annualized:"1m annualized",three:"3m annualized",six:"6m annualized",year:"12-month",quarter:"Quarterly",quarterAnnualized:"Quarterly annualized"};
const selectOptions=el=>Array.from(el.options,o=>[o.value,o.text]);
const lastTwelve=rows=>rows.slice(-12);

function contributions(c,timing) {
  const {definitions,scopes,$,snapshot}=c;
  const active=scopes[$("contribution-index").value][$("contribution-basket").selectedIndex];
  const rate=timing?"reported":$("contribution-rate").value;
  const specs=[...scopes.PCE,...scopes.CPI].map(key=>{
    const def=definitions[key],name=def.label;
    const list=snapshot.series.filter(s=>s.contribution_scope===key);
    if (timing) {
      const [total,...ids]=c.timingSeriesIds(key);
      // A missing three-month boundary need not erase the annual CPI rate.
      // Only use the same non-overlapping groups as the contributions chart.
      const annual=def.family!=="CPI"?[]:def.total?[def.total]:
        def.groups.map(group=>list.find(s=>c.contributionGroup(s)===group)?.id);
      return {key,name,total,annual,parts:ids.map((id,i)=>({id,label:"Months "+(3*i+1)+"–"+(3*i+3),color:c.timingColors[i]}))};
    }
    const total=def.barsOnly || key==="supercore"?null:def.total||key;
    const goods=key==="goods" || key==="cpiGoods";
    const groups=goods?[...def.groups].reverse():["headline","market","cpiHeadline"].includes(key)?
      ["supercore","housing","core_goods","food","energy"]:def.groups;
    const parts=groups.map((group,i)=>{
      const item=list.find(s=>c.contributionGroup(s)===group);
      if (!item) throw Error("Missing contribution: "+key+" "+group);
      const label=group==="housing" ? (def.family==="CPI"?"Shelter":"Housing") : c.contributionDirectLabel(item,key);
      const color=c.defaultColor(item,i+Number(Boolean(total)));
      // The goods slides reuse headline colors in a different stacking order.
      return {id:item.id,label,color,slot:goods?"goods:"+color:color};
    });
    return {key,name,total,parts};
  });
  const note=[c.partial && "Full breakdown",timing && $("timing-key").textContent.trim()].filter(Boolean).join(" · ");
  return history(c,{specs,active,rate,kind:"stack",note,unit:(timing?"12-month":period[rate])+" rate (%)"});
}

function breadth(c) {
  const {$}=c,share=$("band-view").value==="above";
  // The hidden weight picker remembers the share view's preference.
  const method=share?$("band-weight").value:"weighted";
  const monthly=share && $("inflation-bands").shareRate==="monthly";
  const cut=$("band-cut").value;
  const specs=selectOptions($("band-index")).map(([key,name])=>{
    const parts=share?[{id:"above_"+key+"_"+method+"_"+cut,label:"Above "+cut+"%",color:lines[0]}]:
      c.inflationBandColors.map((color,i)=>({id:"bands_"+key+"_"+method+"_"+i,label:["Below 0%","0–<2%","2–<3%","3–4%",">4–6%","Above 6%"][i],color}));
    return {name:name+" breadth",key,parts};
  });
  return history(c,{specs,active:$("band-index").value,rate:monthly?"monthly":"reported",
    kind:share?"lines":"stack",unit:share?"Share above "+cut+"% · "+(monthly?"1m ann.":"12m")+" (%)":"12-month rate (%)",
    note:method==="equal"?"Equal weights":"Expenditure weights"});
}

function flows(c) {
  const panel=c.$("job-flows"),measure=panel.dataset.measure;
  const status=k=>k==="N"?"Out of labor force":c.flowStatuses[k];
  const specs=Object.keys(c.flowSeries).map(key=>({
    key,name:status(key[0])+" → "+status(key[1]),
    parts:[{id:c.flowId(key,measure),label:key[0]+" → "+key[1],color:c.lineColor(c.flowId(key,measure)) || lines[0]}]
  }));
  const rate=measure==="rate";
  return history(c,{specs,active:panel.codes[0],rate:"reported",kind:"lines",canFit:true,format:rate?"percent":"count",
    unit:rate?"Transition rate (%)":"People (thousands)"});
}

function outcomes(c) {
  const {$}=c,panel=$("labor-outcomes"),{measure,compare,within}=panel.dataset;
  const rows=m=>compare==="state"?c.laborStateLines(m,$("labor-states").codes):c.laborComparisonLines(m,compare,within);
  // Series IDs change across measures. Keep each visible group's color
  // from the selected chart, including any user styling.
  const visible=rows(measure).map(([id])=>c.selected.includes(id)?id:null);
  const colors=visible.filter(Boolean).map(id=>c.lineColor(id));
  const specs=selectOptions($("labor-measure")).map(([key,name])=>({
    key,name,parts:rows(key).filter((_,i)=>visible[i]).map(([id,label],i)=>({
      id,label:c.compactGroupLabel(label),color:colors[i] || lines[i%lines.length]
    }))
  }));
  const single=specs[0].parts.length===1;
  const unit=single?"Percent · "+rows(measure).find((_,i)=>visible[i])[1]:
    "Percent by "+$("labor-compare").selectedOptions[0].text.toLowerCase();
  const group=compare==="state"||within==="all"?"":$("labor-within").selectedOptions[0].text;
  const note=[group,c.laborEducationGroup(compare,within) && "ages 25+"].filter(Boolean).join(" · ");
  return history(c,{specs,active:measure,rate:"reported",kind:"lines",canFit:true,unit,note});
}

// Use the same calendar on every frame. A missing release stays blank even
// if adjacent months and other measures are available.
async function history(c,options) {
  const {specs,rate,kind,unit,note,active,format="percent"}=options;
  const ids=specs.flatMap(s=>[s.total,...s.parts.map(p=>p.id),...(s.annual || [])]).filter(Boolean);
  await c.ensure([...new Set(ids)]);
  const {range,snapshot}=c;
  const quarterly=c.isQuarterGrowthRate(rate);
  const through=range.followLatest?ids.map(id=>c.find(id)?.through).filter(Boolean).sort().at(-1):range.end;
  const indexes=[];
  snapshot.dates.forEach((d,i)=>{
    if (d>=range.start && d<=through && (!quarterly || Number(d.slice(5))%3===0)) indexes.push(i);
  });
  const dates=indexes.map(i=>snapshot.dates[i]);
  const labels=dates.map(shortMonth);
  const frames=specs.map(({key,name,total,parts,annual})=>{
    const sample=id=>{
      const item=c.find(id);
      const series=quarterly?c.quarterGrowthValues(item,rate,ids):item?.rates?.[rate];
      return indexes.map(i=>series?.[i]??null);
    };
    const series=parts.map(p=>({...p,values:sample(p.id)}));
    const values=total?sample(total):dates.map((_,i)=>{
      if(kind!=="stack")return series.length===1?series[0].values[i]:null;
      if(!series.every(b=>finite(b.values[i])))return null;
      return series.reduce((sum,b)=>sum+b.values[i],0);
    });
    if(annual?.length && annual.every(Boolean)){
      const rates=annual.map(id=>c.find(id)?.rates?.year);
      indexes.forEach((i,j)=>{
        if(!finite(values[j]) && rates.every(row=>finite(row?.[i])))
          values[j]=rates.reduce((sum,row)=>sum+row[i],0);
      });
    }
    const end=Math.max(lastValue(values),...series.map(b=>lastValue(b.values)));
    const adjustment=kind==="lines" && series.some(s=>c.find(s.id)?.seasonal_adjustment==="NSA")
      ? "Not seasonally adjusted" : "";
    return {key,name,series,values,end,labels,dates,unit,note:[note,adjustment].filter(Boolean).join(" · ")};
  }).filter(f=>f.end>=0);
  return {kind,format,frames,active,canFit:Boolean(options.canFit)};
}

async function briefing(c,waterfall) {
  const {command,engine}=c.view;
  const menu=c.$(waterfall?"waterfall-measure":"trend-category");
  const requests=selectOptions(menu).map(([key,name])=>{
    const [family,only=null]=key.split("-");
    const components=family==="components"||only==="components";
    const next=waterfall?{...command,family,only,adjustDates:true}:
      {...command,family:family==="components"?"cpi":family,only:components?null:only,kind:components?"components":"headline"};
    return {key,name,next};
  });
  const [,weights]=await Promise.all([c.ensure([...new Set(requests.flatMap(r=>engine.seriesIds(r.next)))]),c.cpiWeights()]);
  const frames=[];
  for (const {key,name,next} of requests) {
    let model;
    try {
      model=key===menu.value?c.view.model:engine.makeModel(next,c.snapshot,weights);
    } catch (e) {
      if(/unavailable for that month|No observations are available|Those months are unavailable/.test(e.message))continue;
      throw e;
    }
    if (waterfall) {
      frames.push({key,name,bars:model.bars,unit:"Change in contributions (pp)",note:model.dateLabels[model.from]+" – "+model.dateLabels[model.to]});
    } else {
      const groups=model.groups.map((g,i)=>({label:(Array.isArray(g.label)?g.label[0]:g.label).replace("Housing (shelter)","Shelter"),
        values:g.values,color:c.palette[i]}));
      // The horizon model reports each incomplete sample in its subtitle.
      const benchmark=model.subtitle.match(/Partial benchmark\b.*/)?.[0];
      frames.push({key,name,groups,labels:model.labels,unit:"Annualized inflation (%)",note:shortMonth(model.date),benchmark});
    }
  }
  return {kind:waterfall?"waterfall":"horizons",frames,active:menu.value};
}

async function curves(c,oil) {
  let frames;
  if(oil){
    const {history=[],...current}=await c.presetFile("wti-futures");
    const rows=[current,...history].sort((a,b)=>a.asOf.localeCompare(b.asOf));
    const focus=c.view.model.date;
    const end=rows.findIndex(r=>r.asOf===focus);
    frames=lastTwelve(rows.slice(0,Math.max(12,end+1))).map(row=>{
      const values=row.points.map(p=>p[1]);
      return {key:row.asOf,name:shortMonth(row.asOf),labels:row.points.map(p=>shortMonth(p[0])),
        series:[{label:"WTI",values,color:lines[0]}],values,end:values.length-1,unit:"WTI · USD per barrel",
        note:row.estimated?"Estimated · Delivery month":"Delivery month"};
    });
  } else {
    const {daily}=await c.presetFile("implied-path");
    const byMonth=new Map();
    for(const row of daily)byMonth.set(row[0].slice(0,7),row);
    frames=lastTwelve([...byMonth.values()]).map(row=>{
      const values=row.slice(1,11);
      return {key:row[0],name:new Date(row[0]+"T00:00:00Z").toLocaleDateString("en-US",{month:"short",day:"numeric",year:"numeric",timeZone:"UTC"}),
        labels:values.map((_,i)=>i+"–"+(i+1)+"y"),series:[{label:"Implied rate",values,color:lines[0]}],
        values,end:values.length-1,unit:"Treasury-implied rate (%)",note:"Years ahead",step:true};
    });
  }
  return {kind:"curve",frames,active:oil?c.view.model.date:frames.at(-1).key,format:oil?"usd":"percent"};
}

export async function slides(kind,c) {
  switch (kind) {
    case "contributions": return contributions(c,false);
    case "timing": return contributions(c,true);
    case "breadth": return breadth(c);
    case "flows": return flows(c);
    case "labor": return outcomes(c);
    case "trend": return briefing(c,false);
    case "waterfall": return briefing(c,true);
    case "oil": return curves(c,true);
    case "path": return curves(c,false);
    default: throw Error("Unsupported chart");
  }
}
