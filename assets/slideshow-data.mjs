// A slideshow is a read-only projection. Never run commands or click through
// the dashboard selectors to get the next slide.
const finite=Number.isFinite;
const lastValue=values=>values.findLastIndex(finite);
const shortMonth=iso=>new Date(iso.slice(0,7)+"-01T00:00:00Z").toLocaleDateString("en-US",{month:"short",year:"numeric",timeZone:"UTC"});
const lines=["#2d5c86","#ad171a","#087664","#8051a3","#a05215","#505050"];
const period={monthly:"Monthly",annualized:"1m annualized",three:"3m annualized",six:"6m annualized",year:"12-month",quarter:"Quarterly",quarterAnnualized:"Quarterly annualized"};
const selectOptions=el=>Array.from(el.options,o=>[o.value,o.text]);
const lastTwelve=rows=>rows.slice(-12);
const shortDate=iso=>new Date(iso+"T00:00:00Z").toLocaleDateString("en-US",{month:"short",day:"numeric",year:"numeric",timeZone:"UTC"});

// Keep the chart's chosen colors. Reserve them before assigning fallback
// colors so that a selected line can sit anywhere in a comparison.
function comparison(parts) {
  const rgb=color=>color.slice(1).match(/../g).map(x=>parseInt(x,16));
  const custom=parts.map(p=>p.color).filter(c=>/^#[a-f\d]{6}$/i.test(c)).map(rgb);
  const available=lines.filter(color=>{
    const candidate=rgb(color);
    return custom.every(c=>Math.hypot(...c.map((v,i)=>v-candidate[i]))>75);
  });
  return parts.map(p=>({...p,color:p.color || available.shift()}));
}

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
    // Compare the estimated category contributions with the BEA aggregate.
    const direct=key==="supercore"?"pce_nonhousing_services":null;
    const total=def.barsOnly?null:direct||def.total||key;
    const goods=key==="goods" || key==="cpiGoods";
    const groups=c.inflationStackOrder(key) || def.groups;
    const parts=groups.map((group,i)=>{
      const item=list.find(s=>c.contributionGroup(s)===group);
      if (!item) throw Error("Missing contribution: "+key+" "+group);
      const label=group==="housing" ? (def.family==="CPI"?"Shelter":"Housing") : c.contributionDirectLabel(item,key);
      const color=c.defaultColor(item,i+Number(Boolean(total && !direct)));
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
  const options=selectOptions($("band-index"));
  const index=$("band-index").value;
  if(!share){
    // Hidden share controls can still hold multiple thresholds and equal weights.
    const specs=options.map(([key,name])=>({key,name:name+" breadth",
      parts:c.inflationBandColors.map((color,i)=>({id:"bands_"+key+"_weighted_"+i,
        label:["Below 0%","0–<2%","2–<3%","3–4%",">4–6%","Above 6%"][i],color}))
    }));
    return history(c,{specs,active:index,rate:"reported",compare:false,kind:"stack",
      unit:"12-month rate (%)",note:"Expenditure weights"});
  }
  // Keep headline and core together for each selected threshold.
  const method=$("band-weight").value,monthly=$("inflation-bands").shareRate==="monthly";
  const cuts=$("band-cut").value.split(","),multiple=cuts.length>1;
  const frameKey=(key,cut)=>multiple?key+"_"+cut:key;
  const specs=options.filter(([key])=>!key.startsWith("core_")).flatMap(([key,name])=>{
    const pair=options.filter(([id])=>id===key || id==="core_"+key);
    return cuts.map(cut=>({
      key:frameKey(key,cut),name:name+(multiple?" above "+cut+"%":" breadth"),
      parts:pair.map(([id])=>({id:"above_"+id+"_"+method+"_"+cut,
        label:id===key?"Headline":"Core",color:lines[Number(id!==key)]}))
    }));
  });
  const active=frameKey(index.replace(/^core_/,""),cuts[0]);
  const unit=(multiple?"Share":"Share above "+cuts[0]+"%")+" · "+(monthly?"1m ann.":"12m")+" (%)";
  return history(c,{specs,active,rate:monthly?"monthly":"reported",compare:true,kind:"lines",unit,
    note:method==="equal"?"Equal weights":"Expenditure weights"});
}

function flows(c) {
  const panel=c.$("job-flows"),measure=panel.dataset.measure;
  // Separate the two very large persistence flows so they don't flatten
  // departures from employment and entries into the labor force.
  const sets=[
    ["Unchanged status",["EE","NN"]],
    ["Leaving employment",["EU","EN"]],
    ["From unemployment",["UE","UU","UN"]],
    ["Entering the labor force",["NE","NU"]]
  ];
  const status={E:"Employed",U:"Unemployed",N:"Out of labor force"};
  const specs=sets.map(([name,codes])=>({
    key:codes[0],name,parts:comparison(codes.map(code=>{
      const id=c.flowId(code,measure);
      return {id,label:status[code[1]],color:c.lineColor(id)};
    }))
  }));
  const active=sets.find(([,codes])=>codes.includes(panel.codes[0]))?.[1][0];
  const rate=measure==="rate";
  return history(c,{specs,active,rate:"reported",kind:"lines",compare:true,format:rate?"percent":"count",
    unit:rate?"% of each starting group":"People (thousands)"});
}

function outcomes(c) {
  const {$}=c,panel=$("labor-outcomes"),{measure,compare,within}=panel.dataset;
  // Counts and rates use different units and have different sets of groups.
  // Show population by dimension, preserving the visible groups on the opening slide.
  if(measure==="population"){
    const specs=Object.entries({sex:"Sex",age:"Age",race:"Race",ethnicity:"Ethnicity"}).map(([key,label])=>({
      key,name:"Civilian population, 16+ by "+label.toLowerCase(),
      parts:c.laborComparisonLines("population",key,"all")
        .filter(([id])=>key!==compare || c.selected.includes(id))
        .map(([id,group],i)=>({id,label:c.compactGroupLabel(group),color:c.lineColor(id) || lines[i%lines.length]}))
    }));
    return history(c,{specs,active:compare,rate:"reported",kind:"lines",format:"count",unadjusted:true,unit:"People (thousands)"});
  }
  const rows=m=>compare==="state"?c.laborStateLines(m,$("labor-states").codes):c.laborComparisonLines(m,compare,within);
  // Series IDs change across measures. Keep each visible group's color
  // from the selected chart, including any user styling.
  const visible=rows(measure).map(([id])=>c.selected.includes(id)?id:null);
  const colors=visible.filter(Boolean).map(id=>c.lineColor(id));
  const specs=selectOptions($("labor-measure")).filter(([key])=>key!=="population").map(([key,name])=>({
    key,name,parts:rows(key).filter((_,i)=>visible[i]).map(([id,label],i)=>({
      id,label:c.compactGroupLabel(label),color:colors[i] || lines[i%lines.length]
    }))
  }));
  const single=specs[0].parts.length===1;
  let active=measure;
  if(single){
    const participation=specs.find(s=>s.key==="lfp"),employment=specs.find(s=>s.key==="employment");
    if(participation && employment){
      participation.name="Participation & employment";
      participation.parts=comparison([participation,employment].map((s,i)=>({
        ...s.parts[0],label:i?"Employment/pop.":"Participation",color:s.key===measure?colors[0]:null
      })));
      specs.splice(specs.indexOf(employment),1);
      if(active==="employment")active="lfp";
    }
  }
  const unit=single?"Percent · "+rows(measure).find((_,i)=>visible[i])[1]:
    "Percent by "+$("labor-compare").selectedOptions[0].text.toLowerCase();
  const group=compare==="state"||within==="all"?"":$("labor-within").selectedOptions[0].text;
  const ages=c.laborEducationGroup(compare,within) && !/ages 25\+/i.test(unit);
  const note=[group,ages && "ages 25+"].filter(Boolean).join(" · ");
  return history(c,{specs,active,rate:"reported",kind:"lines",compare:single,unit,note});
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
    const reconcile=key==="supercore" && rate!=="reported";
    const sample=id=>{
      const item=c.find(id);
      if(reconcile){
        const source=quarterly?"three":rate;
        const rates=item?.rates?.[source];
        if(rate!=="quarter")return indexes.map(i=>rates?.[i]??null);
        // Use quarter-end changes and one conversion factor for all parts.
        const aggregate=c.find(total)?.rates?.three;
        return indexes.map(i=>{
          const v=rates?.[i],a=aggregate?.[i];
          if(!finite(v) || !finite(a) || a<-100)return null;
          const factor=(1+a/100)**.25;
          return v/(1+factor+factor**2+factor**3);
        });
      }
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
    if(reconcile){
      // Leave every category intact, including negative bars.
      const residual=values.map((v,i)=>finite(v) && series.every(s=>finite(s.values[i]))
        ? v-series.reduce((sum,s)=>sum+s.values[i],0) : null);
      series.push({id:"supercore_residual",label:"Residual",color:"#80629a",values:residual});
    }
    const end=Math.max(lastValue(values),...series.map(b=>lastValue(b.values)));
    const adjustment=(kind==="lines" || annual) && (options.unadjusted || series.some(s=>c.find(s.id)?.seasonal_adjustment==="NSA"))
      ? "Not seasonally adjusted" : "";
    // A missing breakdown replaces the stack note, so keep NSA with the rate.
    const rateUnit=key==="supercore"?"BEA "+unit:unit;
    return {key,name,series,values,end,labels,dates,unit:annual && adjustment?rateUnit+" · "+adjustment:rateUnit,
      estimatedParts:reconcile,note:[note,!annual && adjustment].filter(Boolean).join(" · ")};
  }).filter(f=>f.end>=0);
  return {kind,format,frames,active,compare:options.compare};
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
      frames.push({key,name,bars:model.bars,unit:"12-month inflation (%) · Contributions to change (pp)",note:model.dateLabels[model.from]+" – "+model.dateLabels[model.to]});
    } else {
      const groups=model.groups.map((g,i)=>({label:(Array.isArray(g.label)?g.label[0]:g.label).replace("Housing (shelter)","Shelter"),
        values:g.values,color:c.palette[i]}));
      // The horizon model reports each incomplete sample in its subtitle.
      const benchmark=model.subtitle.match(/Partial benchmark\b.*/)?.[0];
      frames.push({key,name,groups,labels:model.labels,unit:"Annualized inflation (%)",note:shortMonth(model.date),benchmark});
    }
  }
  if(waterfall)return {kind:"waterfall",frames,active:menu.value};
  // Keep a standalone horizon slide only when its readings aren't
  // represented by the paired chart, e.g. a different latest month.
  let active=menu.value;
  const unique=frames.filter(frame=>{
    const [family,only]=frame.key.split("-");
    if(!["headline","core"].includes(only))return true;
    const pair=frames.find(f=>f.key===family && f.note===frame.note);
    const item=frame.groups[0];
    if(!pair?.groups.some(g=>g.label===item.label && g.values.every((v,i)=>v===item.values[i])))return true;
    if(active===frame.key)active=family;
    return false;
  });
  return {kind:"horizons",frames:unique,active};
}

// Compare up to three observations at once. Balance short histories so
// a final group isn't left with one line when it can be paired.
function curveGroups(rows){
  const count=rows.length<4?rows.length:Math.ceil(rows.length/3);
  const edge=i=>Math.floor(i*rows.length/count);
  return Array.from({length:count},(_,i)=>rows.slice(edge(i),edge(i+1)));
}

function curveFrame(rows,oil) {
  const first=rows[0].id,last=rows.at(-1).id;
  const sameYear=first.slice(0,4)===last.slice(0,4);
  const name=rows.length===1?shortDate(first):
    (sameYear?shortMonth(first).split(" ")[0]:shortMonth(first))+" – "+shortMonth(last);
  const n=Math.max(...rows.map(row=>row.values.length));
  const series=rows.map(({id,values,estimated},i)=>({
    id,values:Array.from({length:n},(_,j)=>values[j]??null),
    label:(estimated?"≈ ":"")+shortDate(id),color:lines[i]
  }));
  // Start at a comparable tenor. Longer contracts remain inspectable.
  const edges=rows[0].edges;
  const labels=Array.from({length:n},(_,i)=>oil?(i+1)+"M":edges && edges[i]<1 ?
    (edges[i]*12)+"–"+(edges[i+1]*12)+"m" : (edges?.[i]??i)+"–"+(edges?.[i+1]??i+1)+"y");
  const common=labels.findLastIndex((_,i)=>series.every(s=>finite(s.values[i])));
  const values=series.at(-1).values;
  return {key:last,name,series,labels,values,edges,end:n-1,reference:common>=0?common:n-1,step:!oil,
    unit:oil?"WTI · USD per barrel":"Treasury-implied rate (%)",
    note:oil?"Months to delivery"+(rows.some(r=>r.estimated)?" · ≈ estimated":""):"Time ahead · Monthly snapshots"};
}

async function curves(c,oil) {
  let rows,focus;
  if(oil){
    const {history=[],...current}=await c.presetFile("wti-futures");
    const all=[current,...history].sort((a,b)=>a.asOf.localeCompare(b.asOf));
    focus=c.view.model.date;
    const end=all.findIndex(r=>r.asOf===focus);
    const month=date=>Number(date.slice(0,4))*12+Number(date.slice(5,7));
    rows=lastTwelve(all.slice(0,Math.max(12,end+1))).map(row=>{
      // A vintage can start at 2M. Align on the observed months to delivery,
      // just as the chart does when the user selects more than one curve.
      const values=[];
      for(const [date,price] of row.points)values[month(date)-month(row.asOf)-1]=price;
      return {id:row.asOf,values,estimated:row.estimated};
    });
  } else {
    const source=await c.presetFile("implied-path");
    const path=source.bills?.length ? c.impliedPathData(source) : null;
    const byMonth=new Map();
    for(const row of path?.daily??source.daily)if(!path || path.quotes.has(row[0]))byMonth.set(row[0].slice(0,7),row);
    rows=lastTwelve([...byMonth.values()]).map(row=>{
      if(!path)return {id:row[0],values:row.slice(1,11)};
      const points=path.points(row);
      return {id:row[0],values:points.slice(0,-1).map(p=>p.y),edges:points.map(p=>p.x)};
    });
    focus=rows.at(-1)?.id;
  }
  const frames=curveGroups(rows).map(group=>curveFrame(group,oil));
  const active=frames.find(frame=>frame.series.some(s=>s.id===focus))?.key;
  return {kind:"curve",frames,active,compare:true,format:oil?"usd":"percent"};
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
