// These three presets share controls but retain their own units and source calendars.
const modes={
  imports:{levels:"Levels",growth:"Growth",share:"Import share"},
  gdp:{broad:"Broad",detail:"Detailed",change:"Change"},
  budget:{growth:"Growth",index:"GDP index"}
};
const importNames={computers:"Computers",accessories:"Accessories",chips:"Chips",telecom:"Telecom",metals:"Metals"};
const gdpNames={consumption:"Consumption",business:"Business",housing:"Housing",inventories:"Inventories",trade:"Net exports",government:"Government"};
const colors=["#2d5b83","#8fad3c","#ffc428","#82cdec","#ad171a","#555555"];
const total=a=>a.reduce((s,v)=>s+v,0);
const number=(n,d=1)=>Math.abs(n)<.5*10**-d?(0).toFixed(d):n.toFixed(d).replace("-","−");
const signed=(n,d=2)=>(n>=.5*10**-d?"+":"")+number(n,d);
const quarter=d=>"Q"+Number(d.slice(5))/3+" "+d.slice(0,4);
const month=d=>new Date(d+"-01T00:00:00Z").toLocaleDateString("en-US",{month:"short",year:"numeric",timeZone:"UTC"});
const release=v=>v.startsWith("cbo-")?"CBO "+month(v.slice(4)):"OMB FY"+v.slice(4);
const entry=(id,label,i)=>({id,label,color:colors[i]});
const list=names=>Object.entries(names).map(([id,label],i)=>entry(id,label,i));

export function settings(tool,state={}) {
  if (!Object.hasOwn(modes,tool)) return;
  const mode=Object.hasOwn(modes[tool],state.mode)?state.mode:Object.keys(modes[tool])[0];
  if (tool==="imports") {
    const keep=Object.keys(importNames).filter(k=>Array.isArray(state.keep) && state.keep.includes(k));
    return {tool,mode,keep:keep.length?keep:Object.keys(importNames)};
  }
  if (tool==="gdp") return {tool,mode,from:state.from,to:state.to};
  return {tool,mode};
}
function makeStack({tool,mode,keep},feed,start,end) {
  const ai=tool==="imports",growth=ai && mode==="growth",share=mode==="share";
  const all=list(ai?importNames:gdpNames),parts=ai?all.filter(o=>keep.includes(o.id)):all;
  const rows=[];
  const dates=feed.dates;
  for (let i=growth?12:0;i<dates.length;i++) {
    const date=dates[i];
    if (date<start || date>end) continue;
    const raw=parts.map(p=>feed[p.id][i]);
    const prior=growth?parts.map(p=>feed[p.id][i-12]):[];
    if (!raw.every(Number.isFinite) || !prior.every(Number.isFinite)) continue;
    if (growth && (Number(date.slice(0,4))-Number(dates[i-12].slice(0,4))!==1 ||
        date.slice(5)!==dates[i-12].slice(5) || total(prior)<=0)) continue;
    if (share && !(feed.goods[i]>0)) continue;
    const values=growth?raw.map((v,j)=>100*(v-prior[j])/total(prior)):
      share?raw.map(v=>100*v/feed.goods[i]):raw;
    rows.push({date,label:ai?month(date):quarter(date),values,value:ai?total(values):feed.gdp[i]});
  }
  const unit=ai?(growth?"Growth · % y/y and contributions in pp":share?"Share of U.S. goods imports · %":"Monthly imports · $ billions"):
    "Real GDP growth · Annualized % and contributions in pp";
  const line=ai?(parts.length===all.length?"Total":"Selected"):"Real GDP";
  const unitPart=ai?(growth?"pp":share?"%":"$ billions"):"pp", unitLine=ai && !share && !growth?"$ billions":"%";
  const title=ai?"AI-sensitive imports · "+modes.imports[mode]:"Contributions to real GDP growth";
  const note=ai?"Seasonally adjusted. These categories include non-AI uses.":
    "Quarterly contributions. Totals may differ slightly due to rounding.";
  return {kind:"activity",type:"stack",tool,mode,parts,all,line,title,subtitle:unit,unitLine,unitPart,rows,
    note,source:ai?"U.S. Census Bureau and BEA":"BEA · NIPA Table 1.1.2",
    sourceUrl:ai?"https://www.bea.gov/international/detailed-trade-data":"https://www.bea.gov/itable/national-gdp-and-personal-income",
    csv:[["Period",line+" ("+unitLine+")",...parts.map(o=>o.label+" ("+unitPart+")")],
      ...rows.map(r=>[r.date,r.value,...r.values])]};
}
function changeModel(state,feed) {
  const dates=feed.dates;
  const b=dates.includes(state.to) && dates.indexOf(state.to)>0?dates.indexOf(state.to):dates.length-1;
  const a=dates.includes(state.from) && dates.indexOf(state.from)<b?dates.indexOf(state.from):b-1;
  const from=dates[a],to=dates[b],earlier=quarter(from),later=quarter(to);
  const rows=list(gdpNames).map(p=>({...p,before:feed[p.id][a],after:feed[p.id][b],
    value:Number((feed[p.id][b]-feed[p.id][a]).toFixed(2))})).sort((x,y)=>y.value-x.value);
  const diff=Number((feed.gdp[b]-feed.gdp[a]).toFixed(1));
  return {kind:"activity",tool:"gdp",mode:"change",type:"change",rows,from,to,
    title:"Change in contributions to real GDP growth",
    subtitle:earlier+" to "+later+" · Percentage points",
    summary:"GDP growth  "+number(feed.gdp[a])+"% → "+number(feed.gdp[b])+"%  ("+signed(diff,1)+" pp)",
    source:"BEA · NIPA Table 1.1.2",sourceUrl:"https://www.bea.gov/itable/national-gdp-and-personal-income",
    note:"Quarterly growth at annual rates. Totals may differ slightly due to rounding.",
    csv:[["Category",earlier+" (pp)",later+" (pp)","Change (pp)"],...rows.map(r=>[r.label,r.before,r.after,r.value]),
      ["Real GDP growth (%)",feed.gdp[a],feed.gdp[b],diff]]};
}
function projectionModel(state,pack,items) {
  const r=pack.engine.gdpComparisonRows(items);
  const columns=items.map(i=>i.releaseLabel || release(i.vintage));
  const q4=items[0].q4,base=(q4?"Q4 ":"")+(r.years[0]-1);
  const rows=r.years.map((y,i)=>({label:String(y),values:r.indices.map(series=>series[i])}));
  rows.unshift({label:String(r.years[0]-1),values:columns.map(()=>100)});
  const title="Projected real GDP",subtitle="GDP index · "+base+" = 100";
  return {kind:"activity",tool:"budget",mode:state.mode,type:state.mode,title,subtitle,rows,columns,
    source:[...new Set(items.map(i=>i.source))].join(", "),
    note:"Each path compounds "+(q4?"Q4/Q4":"annual average")+" growth from a common base.",
    csv:[[q4?"Year (Q4)":"Calendar year",...columns.map(c=>c+" ("+base+" = 100)")],...rows.map(r=>[r.label,...r.values])]};
}
export function model(state,pack,items,start,end) {
  if (state.tool==="budget") return state.mode==="growth"?null:projectionModel(state,pack,items);
  if (state.tool==="gdp" && state.mode==="broad") return null;
  return state.mode==="change"?changeModel(state,pack):makeStack(state,pack,start,end);
}
function readout(m,i) {
  const r=m.rows[i];
  if (!r) return "No observations in this period.";
  if (m.type==="change") return m.summary;
  if (m.type==="index") return "";
  const value=m.unitLine==="$ billions"?"$"+number(r.value)+"B":(m.mode==="share"?number(r.value):signed(r.value,1))+"%";
  return r.label+" · "+m.line+"  "+value;
}
function reading(m,v) {
  return m.unitPart==="pp"?signed(v):number(v)+(m.unitPart==="%"?"%":"");
}
export function controls(host,state,pack,items,m,update) {
  const doc=host.ownerDocument;
  const modesBar=host.querySelector(".activity-views"),fields=host.querySelector(".activity-fields");
  const focused=host.contains(doc.activeElement)?doc.activeElement.dataset.control:null;
  const key=host.querySelector(".activity-key"),info=host.querySelector(".activity-reading");
  const note=host.querySelector(".activity-unit");
  const tool=state.tool;
  host.dataset.tool=tool;
  host.dataset.mode=state.mode;
  for (const el of [modesBar,fields,key]) el.replaceChildren();
  for (const [mode,label] of Object.entries(modes[tool])) {
    const b=doc.createElement("button");
    b.type="button";b.textContent=label;b.dataset.control=mode;
    b.setAttribute("aria-pressed",String(mode===state.mode));
    b.onclick=()=>{if (state.mode!==mode) update({mode});};
    modesBar.append(b);
  }
  function field(name,label,options,current,format,disabled,pick) {
    const el=doc.createElement("label"),select=doc.createElement("select");
    el.textContent=label;select.dataset.control=name;
    for (const id of options) {
      const o=new Option(format(id),id);
      o.disabled=disabled(id);
      select.add(o);
    }
    select.value=current;
    select.onchange=()=>pick(select.value);
    el.append(select);
    fields.append(el);
    return select;
  }
  if (tool==="budget") {
    const pair=items.slice(0,2).map(item=>item.vintage);
    const extra=items[2]?.vintage || "none";
    const labels={sep:"Fed SEP",spf:"SPF",dsge:"NY Fed DSGE",none:"None"};
    const bench=pack.sep?["sep","spf","dsge"]:["spf","dsge"];
    const format=id=>labels[id] || release(id);
    // The two Q4/Q4 benchmarks can share a chart. SPF requires annual averages.
    function compatible(others) {
      const active=others.filter(id=>bench.includes(id));
      return bench.filter(id=>!active.includes(id) && (!active.length || (id!=="spf" && !active.includes("spf"))));
    }
    const choose=pair=>update({},extra==="none"?pair:[...pair,extra]);
    for (const i of [0,1]) {
      const other=pair[1-i];
      const options=[...pack.vintages,...compatible([other,extra])];
      field(i?"second":"first",i?"Second":"First",options,pair[i],format,d=>d===other,
        id=>choose(i?[other,id]:[id,other]));
    }
    const choices=compatible(pair);
    if (choices.length) {
      const compare=field("compare","Compare with",[...choices,"none"],extra,format,()=>false,
        id=>update({},id==="none"?pair:[...pair,id]));
      compare.parentNode.className="activity-compare";
    }
  }
  if (m?.type==="change") {
    const dates=pack.dates.slice().reverse();
    field("from","From",dates,m.from,quarter,d=>d>=m.to,from=>update({from,to:m.to}));
    field("to","To",dates,m.to,quarter,d=>d<=m.from,to=>update({from:m.from,to}));
  }
  const show=m?.type==="stack";
  info.hidden=!m || tool==="budget";
  note.hidden=!m && tool!=="budget";
  note.textContent=m?.subtitle || (tool==="budget"
    ? "Real GDP growth · "+(items[0].q4?"Q4 over previous Q4 (%)":"Annual average (%)"):"");
  key.hidden=!show;
  const values=[];
  if (show) for (const part of m.all) {
    const toggle=tool==="imports";
    const el=doc.createElement(toggle?"button":"span");
    const swatch=doc.createElement("i"),value=doc.createElement("b");
    el.className="activity-chip";
    el.style.setProperty("--activity-color",part.color);
    swatch.setAttribute("aria-hidden","true");
    const index=m.parts.findIndex(p=>p.id===part.id);
    if (toggle) {
      el.type="button";el.dataset.control=part.id;
      el.setAttribute("aria-pressed",String(index>=0));el.setAttribute("aria-label",part.label);
      el.disabled=index>=0 && m.parts.length===1;
      el.onclick=()=>update({keep:index>=0?state.keep.filter(id=>id!==part.id):[...state.keep,part.id]});
    }
    el.append(swatch,part.label,value);
    key.append(el);
    if (index>=0) values[index]=value;
    else value.textContent="—";
  }
  if (m) {
    m.inspect=i=>{
      info.textContent=readout(m,i);
      values.forEach((el,j)=>el.textContent=m.rows[i]?reading(m,m.rows[i].values[j]):"—");
    };
    m.inspect(m.rows.length-1);
  }
  if (focused) Array.from(host.querySelectorAll("[data-control]")).find(b=>b.dataset.control===focused)?.focus({preventScroll:true});
}

// Build the same datasets from the active selection for the screen and PNG.
export function configuration(m,exporting=false) {
  const scale=exporting?2.4:1,stack=m.type==="stack",change=m.type==="change",index=m.type==="index";
  const font={family:"Source Sans",size:12*scale};
  const axis={border:{display:false},ticks:{font,color:"#45617a",maxRotation:0,autoSkip:true}};
  const grid={color:ctx=>ctx.tick?.value===0?"#98acbb":"#dee7ef"};
  const rows=m.rows;
  const bars={type:"bar",borderWidth:0,categoryPercentage:1,barPercentage:.84,maxBarThickness:46*scale};
  const line={type:"line",borderWidth:2.3*scale,pointRadius:rows.length<=14?2.8*scale:0,order:-1,pointHitRadius:8,pointHoverRadius:4};
  const datasets=stack?[
    {...line,label:m.line,seriesId:m.tool==="imports"?"ai_sensitive_imports":"real_gdp",
      data:rows.map(r=>r.value),stack:"total",borderColor:"#172e41",backgroundColor:"#172e41"},
    ...m.parts.map((p,j)=>({...bars,label:p.label,stack:"components",componentId:p.id,
      componentOf:m.tool==="imports"?"ai_sensitive_imports":"real_gdp",data:rows.map(r=>r.values[j]),
      backgroundColor:p.color,borderColor:p.color}))
  ]:index?m.columns.map((label,j)=>{
    const color=["#19598f","#a14247","#087d72"][j];
    return {...line,label,borderColor:color,backgroundColor:color,borderDash:j?[(j===1?7:2)*scale,4*scale]:[],
      data:rows.map(r=>r.values[j])};
  }):[{...bars,label:"Change (pp)",backgroundColor:rows.map(r=>r.color),
    data:rows.map(r=>r.value)}];
  const category={...axis,stacked:stack,grid:{display:false},ticks:{...axis.ticks,autoSkip:!change,
    ...(change?{}:{maxTicksLimit:ctx=>exporting?12:Math.max(2,Math.floor(ctx.chart.width/(stack?85:55)))})}};
  const numeric={...axis,stacked:stack,grid,grace:change?"18%":"5%",
    ticks:{...axis.ticks,maxTicksLimit:6,callback:n=>Number(n.toFixed(2))}};
  const plugins=[];
  if (change) plugins.push({id:"activityChange",afterDatasetsDraw(chart){
    const {ctx,chartArea:a}=chart;
    ctx.save();
    ctx.font="600 "+12*scale+'px "Source Sans"';
    ctx.fillStyle="#153958";ctx.textBaseline="middle";
    chart.getDatasetMeta(0).data.forEach((bar,i)=>{
      const value=rows[i].value,txt=signed(value),width=ctx.measureText(txt).width;
      const x=value<0?bar.x-width-5*scale:bar.x+5*scale;
      ctx.fillText(txt,Math.max(a.left-width-6*scale,Math.min(a.right+6*scale,x)),bar.y);
    });
    ctx.restore();
  }});
  if (!exporting) plugins.push({id:"activityReadings",afterEvent(chart,{event}){
    const i=chart.getActiveElements()[0]?.index;
    if (event.type==="mouseout") m.inspect?.(rows.length-1);
    else if (i!=null) m.inspect?.(i);
  }});
  const unit=d=>d.datasetIndex===0?m.unitLine:m.unitPart;
  return {type:index?"line":"bar",plugins,data:{labels:rows.map(r=>r.label),datasets},
    options:{responsive:!exporting,maintainAspectRatio:false,animation:false,indexAxis:change?"y":"x",
      layout:{padding:{right:(change?35:12)*scale,top:7*scale}},
      interaction:{mode:"index",axis:change?"y":"x",intersect:false},
      scales:change?{x:{...numeric,grace:"30%"},y:category}:{x:category,y:numeric},
      plugins:{legend:{display:index || (stack && exporting),position:"bottom",onClick:()=>{},
        labels:{font,boxWidth:16*scale,boxHeight:6*scale,color:"#173958",padding:14*scale}},
        tooltip:{enabled:!exporting,displayColors:stack||index,callbacks:{
          title:items=>rows[items[0].dataIndex].label,
          label:d=>d.dataset.label+"  "+(stack?(unit(d)==="$ billions"?"$"+number(d.raw,2)+"B":
            unit(d)==="pp"?signed(d.raw)+" pp":number(d.raw,2)+"%"):index?number(d.raw):signed(d.raw)),
          afterLabel:d=>change?number(rows[d.dataIndex].before,2)+" → "+number(rows[d.dataIndex].after,2)+" pp":""
        }}
      }
    }};
}
