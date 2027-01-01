import {lineStyle} from "./comparison-series.mjs?v=1";

// Column order also identifies the source across horizons. Leave gaps in the survey
// history intact, including before the NY Fed started asking about year five.
const marketLabel="Market-based";
const sources=["Michigan","NY Fed","Cleveland Fed","SPF CPI","SPF PCE",marketLabel];
// Two household surveys, a model, two SPF estimates and market pricing.
// The SPF bars share a color but can still be highlighted independently.
const barColors=["#234663","#7399b7","#9e8c76","#648e88","#648e88","#4e5a66"];
const horizons=[
  ["mich_1","ny_1","cleveland_1","spf_cpi_1","spf_pce_1","market_1"],
  [null,"ny_5","cleveland_5","spf_cpi_5","spf_pce_5","market_5"],
  ["mich_5_10",null,"cleveland_10","spf_cpi_10","spf_pce_10","market_10"]
];
const other={
  ny_3:"NY Fed · Year 3 only",market_5_5:marketLabel+" · Years 6–10",
  spf_cpi_5_5:"SPF CPI · Years 6–10",spf_pce_5_5:"SPF PCE · Years 6–10",
  bie:"Atlanta Fed · Firms’ own costs, 1 year"
};
const history=horizons.flat().filter(Boolean);
export const expectationIds=[...history,...Object.keys(other)].map(id=>"exp_"+id);
const terms=["1 year","5 years","10 years"];
const formatMonth=date=>new Date(date+"-01T00:00:00Z").toLocaleString("en-US",{timeZone:"UTC",month:"short",year:"numeric"});
const rate=n=>Number.isFinite(n)?n.toFixed(2):"—";
const signed=n=>!Number.isFinite(n)?"—":Math.abs(n)<.005?"0.00":(n>0?"+":"−")+Math.abs(n).toFixed(2);
const sourceNote="University of Michigan, New York Fed, Cleveland Fed, Philadelphia Fed SPF and U.S. Treasury";
// A display group is not always the survey's exact horizon. Keep the
// qualifier attached to its series when switching views or exporting.
const surveyTerms={mich_5_10:"Next 5–10 years",ny_5:"Fifth year only"};
const sourceLabel=(id,index)=>sources[index]+(surveyTerms[id]?"*":"");
const exportLabel=({id,index})=>sources[index]+(surveyTerms[id]?" ("+surveyTerms[id].toLowerCase()+")":"");
const spfNotes=[
  "SPF covers the next four quarters.",
  "SPF includes the survey year.",
  "SPF covers the survey year plus nine calendar years."
];
function comparisonNotes(items,horizon) {
  const notes=[];
  if (items.some(o=>o.id==="mich_5_10")) notes.push("* Michigan covers 5–10 years.");
  if (items.some(o=>o.id==="ny_5")) notes.push("* NY Fed covers year five only.");
  if (items.some(o=>o.index===3 || o.index===4)) notes.push(spfNotes[horizon]);
  return notes;
}

function rangeModel(command,survey) {
  const index=command.expectIndex==="CPI"?"CPI":"PCE";
  const match=/^(\d{4}) Q([1-4])$/.exec(survey?.survey);
  if (!match) throw Error("The SPF range is unavailable for this survey.");
  const date=match[1]+"-"+["02","05","08","11"][Number(match[2])-1];
  const rows=["1","5","10","5y5y"].map((key,i)=>{
    const entry=survey[index.toLowerCase()]?.[key];
    if (!entry || ![entry.p25,entry.estimate,entry.p75].every(Number.isFinite) || entry.p25>entry.p75)
      throw Error("The SPF range is unavailable for this survey.");
    return {label:terms[i] || "Years 6–10",...entry};
  });
  return {kind:"expectations",view:"range",title:"Inflation expectations",index,date,rows,
    subtitle:"SPF range · "+index+" · Annual rate (%)",source:"Philadelphia Fed Survey of Professional Forecasters",
    note:"Bands show the middle 50% of forecasts. Lines mark SPF estimates.",
    referenceIds:[]};
}

// Survey months are newest first. Keep the saved shortcut relative to the
// latest complete survey, but always label and export its actual start month.
function comparisonShortcuts(dates,january) {
  const year=Number(dates[0].slice(0,4)),month=dates[0].slice(4);
  return [{key:"ytd",label:"YTD",date:january},...[1,2,3,4,5,10,15,20].map(n=>{
    const target=(year-n)+month;
    return {key:n+"y",label:n+(n===1?" yr ago":" yrs ago"),date:dates.includes(target)?target:null};
  })];
}

function comparisonModel(command,snapshot,values,dates) {
  const date=dates[0], horizon=[1,2].includes(command.expectHorizon)?command.expectHorizon:0;
  const options=horizons[horizon].flatMap((id,index)=>id?[{id,index,
    label:sourceLabel(id,index)}]:[]);
  const read=(id,t)=>Number.isFinite(values(id)?.[t])?values(id)[t]:null;
  const model={kind:"expectations",title:"Inflation expectations",date,horizon,options,
    referenceIds:expectationIds,source:sourceNote};
  if (command.expectView==="change") {
    // Require a matched pair for this horizon, keeping individual source gaps.
    const positions=new Map(snapshot.dates.map((d,i)=>[d,i]));
    const end=positions.get(date);
    const comparable=t=>t<end && options.some(o=>read(o.id,t)!==null && read(o.id,end)!==null);
    dates=dates.filter(d=>d===date || comparable(positions.get(d)));
    if (dates.length<2) throw Error("Two comparable surveys are needed to compare expectations.");
    // January is on the monthly timeline, outside the quarterly SPF survey dates.
    const january=date.slice(0,4)+"-01";
    const hasJanuary=comparable(positions.get(january));
    const shortcuts=comparisonShortcuts(dates,hasJanuary?january:null);
    const choice=shortcuts.find(s=>s.key===command.expectFrom);
    if (choice && !choice.date) throw Error("That comparison is unavailable. Choose another period.");
    // Retired custom dates in saved views return to the default comparison.
    const from=choice?.date || dates[1];
    const start=snapshot.dates.indexOf(from);
    const rows=options.map(o=>{
      const before=read(o.id,start),after=read(o.id,end);
      const delta=before===null || after===null?null:Number((after-before).toFixed(10));
      return {...o,before,after,delta};
    });
    return {...model,view:"change",dates,from,rows,shortcuts,compareWith:choice?.key || from,
      subtitle:"Change · "+terms[horizon]+" · Annual rate (%)",
      note:comparisonNotes(rows,horizon).join(" ")+" Changes use unrounded rates. pp = percentage points."+
        (rows.some(r=>r.delta===null)?" — = unavailable.":"")};
  }
  // Preserve saved two-source views, including their household-survey fallback.
  // After an explicit edit, keep only requested sources available at this horizon.
  const wanted=Array.isArray(command.expectSources)?[...new Set(command.expectSources)]
    .filter(i=>Number.isInteger(i) && i>=0 && i<sources.length):[];
  const chosen=wanted.map(i=>options.find(o=>o.index===i)).filter(Boolean);
  if (!wanted.length) {
    const pair=command.expectPair || [0,4];
    const right=options.find(o=>o.index===pair[1]) || options.find(o=>o.index===(pair[0]===4?3:4));
    const left=options.find(o=>o.index===pair[0] && o!==right) || options.find(o=>o!==right);
    chosen.push(left,right);
  }
  if (!chosen.length) throw Error("That source is unavailable at this horizon. Add another source first.");
  // History uses the union of the selected series. A monthly survey can start
  // before SPF and continue between quarterly releases without filling SPF gaps.
  const observed=(_,i)=>chosen.some(o=>read(o.id,i)!==null);
  const first=snapshot.dates.findIndex(observed), last=snapshot.dates.findLastIndex(observed);
  if (first<0) throw Error("No history is available for those sources.");
  const calendar=snapshot.dates.slice(first,last+1);
  const years=["1","2","3","5","10","15","20","all"].includes(command.expectYears)?command.expectYears:"5";
  const end=command.expectEnd || calendar.at(-1);
  const start=command.expectStart || (years==="all"?calendar[0]:(Number(end.slice(0,4))-Number(years))+end.slice(4));
  if (start>end) throw Error("Choose a start month before the end month.");
  const a=calendar.findIndex(d=>d>=start), b=calendar.findLastIndex(d=>d<=end);
  if (a<0 || b<a) throw Error("No history is available in those months. Choose a different period.");
  const months=calendar.slice(a,b+1);
  const lines=chosen.map(o=>{
    const readings=months.map((_,i)=>read(o.id,first+a+i));
    const latest=readings.findLastIndex(Number.isFinite);
    const lag=latest<0?"":months[latest]===months.at(-1)?"":" · "+formatMonth(months[latest]).split(" ")[0];
    const reading=latest<0?"—":rate(readings[latest])+"%"+lag;
    return {...o,...lineStyle(o.index),values:readings,latest,reading};
  });
  const selected=lines.map(l=>l.index);
  const notes=comparisonNotes(lines,horizon);
  if (selected.includes(3) || selected.includes(4)) notes.unshift("SPF is quarterly.");
  if (lines.every(l=>l.latest<0)) notes.unshift("No readings in this period. Try a wider date range.");
  for (const i of wanted) if (!selected.includes(i)) notes.push(sources[i]+" is unavailable at this horizon.");
  if (selected.includes(5)) notes.push("Market-based readings use Treasury breakevens.");
  const sourceNames=["University of Michigan","New York Fed","Cleveland Fed","Philadelphia Fed SPF","Philadelphia Fed SPF","U.S. Treasury"];
  return {...model,view:"history",window:command.expectStart || command.expectEnd ? null : years,
    calendar,date:months.at(-1),lines,months,subtitle:"History · "+terms[horizon]+" · Annual rate (%)",
    source:[...new Set(selected.map(i=>sourceNames[i]))].join(", "),note:notes.join(" ")};
}

export function expectationModel(command,snapshot) {
  if (command.expectView==="range") return rangeModel(command,snapshot.spf_inflation);
  const series=new Map(snapshot.series.map(s=>[s.id,s]));
  const values=id=>series.get("exp_"+id)?.rates?.reported;
  if (command.expectView==="history") return comparisonModel(command,snapshot,values,[]);
  // Use SPF survey months and wait for all monthly sources to reach a
  // survey month before offering it. Never carry a quote across months.
  const through=history.map(id=>values(id)?.findLastIndex(Number.isFinite) ?? -1);
  const dates=snapshot.dates.slice(0,Math.min(...through)+1)
    .filter((_,i)=>Number.isFinite(values("spf_cpi_1")[i])).reverse();
  if (!dates.length) throw Error("No survey months are available for comparison yet.");
  if (command.expectView==="change") return comparisonModel(command,snapshot,values,dates);
  const date=command.end || dates[0], t=snapshot.dates.indexOf(date);
  if (!dates.includes(date)) throw Error("Choose an available survey month for inflation expectations.");
  const read=id=>Number.isFinite(values(id)?.[t]) ? values(id)[t] : null;
  const groups=horizons.map((row,g)=>({
    label:terms[g],
    bars:row.flatMap((id,index)=>{
      if (!id) return [];
      const horizon=surveyTerms[id] || (index===3 || index===4 ?
        ["Next 4 quarters","Current and next 4 calendar years","Current and next 9 calendar years"][g] :
        ["Next year","Next 5 years","Next 10 years"][g]);
      return [{index,label:sourceLabel(id,index),horizon,value:read(id)}];
    })
  }));
  const extra=Object.entries(other).map(([id,label])=>({label,value:read(id)}));
  const missing=extra.some(e=>e.value===null) || groups.some(g=>g.bars.some(b=>b.value===null));
  return {kind:"expectations",view:"bars",title:"Inflation expectations",subtitle:"Annual rate (%)",
    referenceIds:expectationIds,date,dates,groups,extra,
    focusedSource:sources[command.focusedSource] && Number.isInteger(command.focusedSource) ? command.focusedSource : null,
    note:"* Michigan asks about the next 5–10 years. NY Fed asks about the fifth year alone."+
      (missing?" A dash means no reading is available.":""),
    source:sourceNote};
}

export function expectationRows(model) {
  if (model.view==="change") return [
    ["Source","Horizon",model.from+" (%)",model.date+" (%)","Change (pp)"],
    ...model.rows.map(r=>[exportLabel(r),terms[model.horizon],r.before??"",r.after??"",r.delta??""])];
  if (model.view==="history") return [
    ["Month","Horizon",...model.lines.map(l=>exportLabel(l)+" (%)")],
    ...model.months.map((d,i)=>[d,terms[model.horizon],...model.lines.map(l=>l.values[i]??"")])];
  if (model.view==="range") return [
    ["Survey month","Index","Horizon","25th percentile (%)","Estimate (%)","75th percentile (%)","Forecasters"],
    ...model.rows.map(r=>[model.date,model.index,r.label,r.p25,r.estimate,r.p75,r.n])];
  return [["Survey month","Group","Source","Horizon","Annual rate (%)"],
    ...model.groups.flatMap(g=>g.bars.map(b=>[model.date,g.label,sources[b.index],b.horizon,b.value??""]))];
}

function trendConfig(model,exporting) {
  const k=exporting?2:1;
  const datasets=model.lines.map(line=>({
    label:line.label,data:line.values,borderColor:line.color,backgroundColor:line.color,
    borderDash:line.dash.map(n=>n*k),borderWidth:2.4*k,
    // Connect consecutive survey releases without inventing monthly values.
    spanGaps:line.id.startsWith("spf_"),
    ...(line.id.startsWith("spf_")?{segment:{borderColor:ctx=>
      ctx.p1DataIndex-ctx.p0DataIndex>3?"transparent":line.color}}:{}),
    pointRadius:p=>p.dataIndex===line.latest?3*k:0,
    pointHoverRadius:4*k,pointHitRadius:10*k
  }));
  return {type:"line",data:{labels:model.months,datasets},options:{
    responsive:!exporting,maintainAspectRatio:false,animation:false,
    interaction:{mode:"index",axis:"x",intersect:false},
    layout:{padding:{right:10*k,top:4*k}},
    scales:{
      x:{grid:{display:false},ticks:{font:{size:12*k},maxRotation:0,autoSkip:false,callback(i){
        const last=model.months.length-1;
        // Round the minimum gap up to whole survey intervals before distributing
        // labels. Rounding just the tick positions can crowd adjacent quarters.
        const stride=Math.max(1,Math.ceil(last*74*k/this.width));
        const steps=Math.max(1,Math.floor(last/stride));
        const show=!last || Math.round(Math.round(i*steps/last)*last/steps)===i;
        return show?formatMonth(model.months[i]):"";
      }}},
      y:{grace:"5%",ticks:{font:{size:12*k},maxTicksLimit:7,callback:v=>v+"%"},grid:{color:"#dee7ef"}}
    },
    plugins:{briefingLabels:{enabled:false},
      legend:{display:exporting,onClick:()=>{},labels:{boxWidth:22*k,boxHeight:1,font:{size:13*k},padding:12*k,
        generateLabels:()=>datasets.map((d,i)=>({datasetIndex:i,text:d.label+"  "+model.lines[i].reading,
          strokeStyle:d.borderColor,fillStyle:"transparent",lineDash:d.borderDash,lineWidth:d.borderWidth,fontColor:"#183b56"}))}},
      tooltip:{displayColors:false,callbacks:{title:items=>formatMonth(items[0].label),
        label:p=>p.dataset.label+"  "+rate(p.parsed.y)+"%"}}
    }
  }};
}

// The same row layout is used on the chart and in its high-resolution PNG.
// Chart.js owns the rows and hit-testing, including touch near either endpoint.
function comparisonConfig(model,exporting,palette) {
  const range=model.view==="range", {rows}=model, k=exporting?2:1;
  const values=rows.flatMap(r=>range?[r.p25,r.estimate,r.p75]:[r.before,r.after]).filter(Number.isFinite);
  const lo=Math.min(...values),hi=Math.max(...values);
  const step=[.1,.2,.25,.5,1,2,3,5,10].find(d=>Math.ceil(hi/d)-Math.floor(lo/d)<=5) || 10;
  const min=Math.floor(lo/step)*step,max=Math.max(min+step,Math.ceil(hi/step)*step);
  const ink="#14344e",muted="#526b82",blue="#1166aa",band="#cee5f7";
  const plugin={id:"expectationComparison",afterDatasetsDraw(chart){
    const {ctx}=chart,w=chart.width/k,h=chart.height/k,small=w<500,compact=w<400;
    if (w<=0 || h<=0) return;
    const size=compact?12:small?13:15, col=compact?41:small?51:70;
    const left=range?(compact?73:100):(compact?91:small?106:127);
    const count=range || !compact?3:2;
    const right=Math.max(left+1,w-count*col-(compact?12:26));
    const x=v=>left+(v-min)*(right-left)/(max-min);
    const column=j=>w-4-j*col;
    ctx.save();
    ctx.scale(k,k);
    ctx.textBaseline="middle";
    function text(str,x,y,align="left",color=ink,bold=false,width=w,font=size){
      ctx.font=(bold?"600 ":"")+font+'px "Source Sans", sans-serif';
      ctx.fillStyle=color;ctx.textAlign=align;ctx.fillText(str,x,y,width);
    }
    function dot(x,y,color,open=false,r=5) {
      ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);
      ctx.fillStyle=open?"#fff":color;ctx.fill();
      if(open){ctx.strokeStyle=color;ctx.lineWidth=1.8;ctx.stroke();}
    }
    // Keep direction legible even when the two rates plot less than a pixel apart.
    function changeArrow(mid,y,delta,color) {
      const dir=Math.sign(delta), half=small?6:7, wing=small?3.2:3.7;
      const tip=mid+dir*half, back=tip-dir*(wing+.5), top=y-(small?12:13);
      ctx.save();
      ctx.strokeStyle=color;ctx.lineWidth=small?1.7:1.9;
      ctx.lineJoin="round";ctx.lineCap="round";
      ctx.beginPath();
      ctx.moveTo(mid-dir*half,top);ctx.lineTo(tip,top);
      ctx.moveTo(back,top-wing);ctx.lineTo(tip,top);ctx.lineTo(back,top+wing);
      ctx.stroke();
      ctx.restore();
    }
    if (range) {
      ctx.fillStyle=band;ctx.fillRect(3,9,18,12);
      text("Middle 50%",27,15);
      ctx.fillStyle=blue;ctx.fillRect(110,6,3,18);
      text("Estimate",120,15);
      text(formatMonth(model.date),column(0),15,"right",muted);
    } else {
      dot(10,15,ink,true);text(formatMonth(model.from),21,15);
      dot(110,15,ink);text(formatMonth(model.date),121,15,"left",ink,true);
    }
    const headers=range?["75th","Est.","25th"]:["Δ pp",formatMonth(model.date),formatMonth(model.from)];
    text(range?"Horizon":"Source",3,47,"left",muted);
    headers.slice(0,count).forEach((str,i)=>text(compact?str.replace(/ (19|20)/," ’"):str,column(i),47,"right",muted,false,col-2,size-1));
    const ticks=Math.round((max-min)/step);
    for(let i=0;i<=ticks;i++){
      if (i>0 && i<ticks && (right-left)/ticks<47 && (right-left<145 || i!==Math.floor(ticks/2))) continue;
      const v=min+i*step;
      ctx.fillStyle="#dee7ef";ctx.fillRect(x(v),63,1,h-72);
      text(+v.toFixed(2)+"%",x(v),47,"center",muted,false,42,size-1);
    }
    rows.forEach((r,i)=>{
      const y=chart.scales.y.getPixelForValue(i)/k;
      const color=range?blue:palette[r.index];
      if (!range) {ctx.fillStyle=color;ctx.fillRect(2,y-7,4,14);}
      if (model.showLabels!==false) text(r.label,range?2:11,y,"left",ink,false,left-(range?14:24));
      const a=range?r.p25:r.before,b=range?r.p75:r.after;
      if (a!==null && b!==null) {
        ctx.fillStyle=range?band:color;
        ctx.fillRect(x(Math.min(a,b)),y-(range?7:1.5),Math.max(1,Math.abs(x(a)-x(b))),range?14:3);
      }
      if (range) {
        ctx.fillStyle=blue;ctx.fillRect(x(r.estimate)-1.5,y-11,3,22);
      } else {
        if(r.delta) changeArrow((x(a)+x(b))/2,y,r.delta,color);
        if(a!==null) dot(x(a),y,color,true);
        if(b!==null) dot(x(b),y,color,false,a!==null && Math.abs(x(a)-x(b))<5?2.7:5);
      }
      const numbers=range?[rate(b),rate(r.estimate),rate(a)]:[signed(r.delta),rate(b),rate(a)];
      if (model.showValues!==false) numbers.slice(0,count).forEach((s,j)=>text(s,column(j),y,"right",j===1?ink:muted,j===1,col-2));
    });
    ctx.restore();
  }};
  return {type:"bar",plugins:[plugin],
    data:{labels:rows.map(r=>r.label),datasets:[{data:rows.map(r=>range?r.estimate:r.after),backgroundColor:"transparent",hoverBackgroundColor:"transparent"}]},
    options:{indexAxis:"y",responsive:!exporting,maintainAspectRatio:false,animation:false,
      layout:{padding:{top:64*k,bottom:10*k}},interaction:{mode:"nearest",axis:"y",intersect:false},
      scales:{x:{display:false,min,max},y:{display:false,offset:true}},
      plugins:{legend:{display:false},briefingLabels:{enabled:false},tooltip:{displayColors:false,callbacks:{
        title:([p])=>range ? model.index+" · "+rows[p.dataIndex].label+" · "+formatMonth(model.date)
          : rows[p.dataIndex].label+" · "+terms[model.horizon],
        label:({dataIndex:i})=>{
          const r=rows[i];
          if (range) return ["Estimate  "+rate(r.estimate)+"%","Middle 50%  "+rate(r.p25)+"% – "+rate(r.p75)+"%",r.n+" forecasters"];
          const reading=v=>Number.isFinite(v)?rate(v)+"%":"—";
          return [formatMonth(model.from)+"  "+reading(r.before),formatMonth(model.date)+"  "+reading(r.after),
            "Change  "+(Number.isFinite(r.delta)?signed(r.delta)+" pp":"—")];
        }
      }}}
    }};
}

// Keep real Chart.js bars for touch, hover and exports. On small screens
// each horizon gets its own row, with a common scale across all three.
export function expectationConfig(model,exporting,palette) {
  if (model.view==="history") return trendConfig(model,exporting);
  if (model.view==="change" || model.view==="range") return comparisonConfig(model,exporting,palette);
  const bars=model.groups.flatMap(g=>g.bars);
  const values=bars.map(b=>b.value);
  const colors=()=>bars.map(b=>model.focusedSource==null || b.index===model.focusedSource ? barColors[b.index] : "#dce6ec");
  const floor=Math.min(0,Math.floor(Math.min(...values.filter(Number.isFinite))));
  const ceiling=Math.max(1,Math.ceil(Math.max(...values.filter(Number.isFinite))));
  const step=Math.max(1,Math.ceil((ceiling-floor)/5));
  const k=exporting?2:1, ink="#17344e", rule="#e4ebf0";
  let layout;
  const panels={
    id:"expectationPanels",
    afterDatasetsUpdate(chart) {
      const w=chart.width/k, h=chart.height/k;
      const phone=!exporting && matchMedia("(max-width: 700px)").matches;
      const left=phone?0:36, gap=phone?0:Math.min(w*.031,36);
      const pitch=(w-left-gap*2)/bars.length;
      const height=phone?h/3:h;
      const objects=chart.getDatasetMeta(0).data;
      let j=0;
      const groups=model.groups.map(({label,bars},i)=>{
        const top=phone?height*i:0;
        const bottom=top+height-(phone?35:46);
        // Keep negative value labels clear of the source names below them.
        const low=bottom-(floor<0?(phone?15:20):0);
        const y=v=>low-(low-top-(phone?39:55))*(v-floor)/(ceiling-floor);
        const dx=phone?w/bars.length:pitch;
        const start=phone?0:left+j*dx+i*gap;
        const points=bars.map((b,column)=>{
          const x=start+(column+.5)*dx;
          const bar=objects[j++];
          const v=y(b.value??0);
          const width=phone?Math.min(43,dx*.62):dx*.62;
          Object.assign(bar,{x:x*k,y:v*k,base:y(0)*k,width:width*k,height:Math.abs(y(0)-v)*k});
          return {b,x,v,dx};
        });
        return {label,top,bottom,y,center:start+bars.length*dx/2,points};
      });
      layout={phone,w,h,left,groups};
    },
    beforeDestroy(chart) {
      chart.canvas.style.cursor="";
    },
    beforeDatasetsDraw({ctx}) {
      const {phone,w,left,groups}=layout;
      ctx.save();
      ctx.scale(k,k);
      ctx.textAlign="center";
      for (const [i,g] of groups.entries()) {
        ctx.fillStyle=ink;
        ctx.font='600 '+(phone?14:16)+'px "Source Sans", sans-serif';
        ctx.fillText(g.label,g.center,g.top+(phone?14:20));
        if (!phone && i) continue;
        ctx.font='12px "Source Sans", sans-serif';
        ctx.fillStyle="#536c85";
        for (let v=phone?0:Math.ceil(floor/step)*step;v<=ceiling;v+=step) {
          const y=g.y(v);
          ctx.strokeStyle=v===0?"#b8c8d5":rule;
          ctx.beginPath();ctx.moveTo(left,y);ctx.lineTo(w,y);ctx.stroke();
          if (phone) break;
          ctx.fillText(v+"%",left/2,y+4);
        }
      }
      ctx.restore();
    },
    afterDatasetsDraw({ctx}) {
      const {phone,groups}=layout;
      ctx.save();
      ctx.scale(k,k);
      ctx.fillStyle=ink;
      ctx.textAlign="center";
      for (const g of groups) for (const {b,x,v,dx} of g.points) {
        const size=dx<51?11:phone || dx<64?12:13;
        const focused=model.focusedSource===b.index;
        ctx.font=(focused?"600 ":"500 ")+(phone?13:15)+'px "Source Sans", sans-serif';
        const value=b.value===null?"—":b.value.toFixed(1).replace(/^-0\.0$/,"0.0");
        const baseline=v+(b.value<0?(phone?13:16):-6);
        const width=Math.min(dx-2,ctx.measureText(value).width+5);
        ctx.fillStyle="#fff";
        ctx.fillRect(x-width/2,baseline-(phone?11:13),width,phone?14:16);
        ctx.fillStyle=focused?"#154974":ink;
        if (model.showValues!==false) ctx.fillText(value,x,baseline,dx-2);
        ctx.font=(focused?"600 ":"")+size+'px "Source Sans", sans-serif';
        ctx.fillStyle=focused?"#154974":"#405c73";
        const name=b.label.replace("-","- ");
        const label=dx<51 ? name.replace("Michigan","Mich.").replace("Cleveland","Cleve.") : name;
        if (model.showLabels!==false) label.split(" ").forEach((line,j)=>ctx.fillText(line,x,g.bottom+(phone?14:19)+j*(size+1),dx-2));
      }
      ctx.restore();
    }
  };
  function sourceAt({x,y},elements) {
    if (elements.length) return bars[elements[0].index].index;
    for (const g of layout.groups) {
      if (y<g.bottom || y>=g.top+layout.h/(layout.phone?3:1)) continue;
      const hit=g.points.find(p=>Math.abs(p.x-x)<p.dx/2);
      if (hit) return hit.b.index;
    }
  }
  return {
    type:"bar",plugins:[panels],
    data:{labels:bars.map(b=>b.label),datasets:[{data:values,backgroundColor:colors(),hoverBackgroundColor:colors(),
      borderWidth:0,borderRadius:2.5*k,borderSkipped:"start"}]},
    options:{responsive:!exporting,maintainAspectRatio:false,animation:false,
      scales:{x:{display:false},y:{display:false,min:floor,max:ceiling}},
      interaction:{mode:"nearest",intersect:true},
      onHover:(event,elements,chart)=>{chart.canvas.style.cursor=sourceAt(event,elements)!=null?"pointer":"";},
      onClick(event,elements,chart) {
        const index=sourceAt(event,elements);
        if (index==null) return;
        model.focusedSource=model.focusedSource===index?null:index;
        model.onSourceChange?.(model.focusedSource);
        const set=chart.data.datasets[0];
        set.backgroundColor=set.hoverBackgroundColor=colors();
        chart.update("none");
      },
      plugins:{legend:{display:false},briefingLabels:{enabled:false},
        tooltip:{displayColors:false,callbacks:{
          title:([p])=>sources[bars[p.dataIndex].index]+" · "+(Number.isFinite(p.parsed.y)?rate(p.parsed.y)+"%":"—")+" · "+formatMonth(model.date),
          label:p=>bars[p.dataIndex].horizon
        }}}
    }
  };
}
