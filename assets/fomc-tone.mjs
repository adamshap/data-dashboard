import {comparisonControls,lineStyle} from "./comparison-series.mjs?v=1";

// Board documents share the Apel dictionary and the fitted tone model. See tools/fomc_tone.md.
const hawk="#ad4a48", dove="#205d91", ink="#193f5c";
const fmt=new Intl.DateTimeFormat("en-US",{month:"short",day:"numeric",year:"numeric",timeZone:"UTC"});
const date=d=>fmt.format(new Date(d));
const signed=(n,digits=1)=>(n>0?"+":n<0?"−":"")+Math.abs(n).toFixed(digits);
const direction=n=>n>0?"Hawkish":n<0?"Dovish":"Balanced";
const credit="Federal Reserve Board · Apel, Blix Grimaldi & Hull (2022)";
// Board service dates, not the next conference or minutes publication.
// https://www.federalreserve.gov/aboutthefed/bios/board/boardmembership.htm
const chairs=[
  ["1987-08-11","Greenspan"],["2006-02-01","Bernanke"],["2014-02-03","Yellen"],
  ["2018-02-05","Powell"],["2026-05-22","Warsh"]
].map(([start,name])=>({start,name}));

// These events fall between observations. Draw on the continuous date axis
// without adding synthetic scores or moving the hover targets.
function chairMarkers(changes,exporting) {
  return {id:"fomcChairs",beforeDatasetsDraw({ctx,chartArea:area,scales,width}) {
    const scale=exporting?2.5:1;
    const size=width<460?11:12;
    const font=weight=>weight+" "+size*scale+"px Source Sans, sans-serif";
    const gap=5*scale;
    ctx.save();
    ctx.textAlign="center";
    ctx.textBaseline="middle";
    const labels=changes.map(({name,start,position})=>{
      const x=scales.x.getPixelForValue(position ?? Date.parse(start));
      const when=date(start);
      ctx.font=font(600);
      const nameWidth=ctx.measureText(name).width;
      ctx.font=font(400);
      return {name,when,x,w:Math.max(nameWidth,ctx.measureText(when).width)};
    });
    // Keep adjacent names and dates readable even on the smallest phones.
    let right=width-gap;
    for(let i=labels.length-1;i>=0;i--) {
      const item=labels[i];
      item.center=Math.min(item.x,right-item.w/2);
      right=item.center-item.w/2-gap;
    }
    let left=gap;
    for(const item of labels) {
      item.center=Math.max(item.center,left+item.w/2);
      left=item.center+item.w/2+gap;
      ctx.fillStyle=ink;
      ctx.font=font(600);
      ctx.fillText(item.name,item.center,area.top-32*scale);
      ctx.fillStyle="#486681";
      ctx.font=font(400);
      ctx.fillText(item.when,item.center,area.top-18*scale);
      ctx.strokeStyle="#8ba5bb";
      ctx.lineWidth=scale;
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(item.center,area.top-10*scale);
      ctx.lineTo(item.x,area.top);
      ctx.stroke();
      ctx.setLineDash([4*scale,4*scale]);
      ctx.beginPath();
      ctx.moveTo(item.x,area.top);
      ctx.lineTo(item.x,area.bottom);
      ctx.stroke();
    }
    ctx.restore();
  }};
}

const institutions={
  "Board of Governors":"federalreserve.gov",Boston:"bostonfed.org","New York":"newyorkfed.org",
  Philadelphia:"philadelphiafed.org",Cleveland:"clevelandfed.org",Richmond:"richmondfed.org",
  Atlanta:"atlantafed.org",Chicago:"chicagofed.org","St. Louis":"stlouisfed.org",
  Minneapolis:"minneapolisfed.org","Kansas City":"kansascityfed.org",Dallas:"dallasfed.org","San Francisco":"frbsf.org"
};
function official(url,bank) {
  const domain=institutions[bank];
  return typeof domain==="string" && (url?.startsWith("https://www."+domain+"/") || url?.startsWith("https://"+domain+"/"));
}
function speechSource(r) {
  if (official(r.source,r.bank)) return true;
  if (!r.transcript) return false;
  return (r.speaker==="Neel Kashkari" && r.bank==="Minneapolis" && r.meeting==="2026-09-30" &&
    r.source==="https://www.cfr.org/event/c-peter-mccolough-series-on-international-economics-with-neel-kashkari") ||
    (r.speaker==="Beth Hammack" && r.bank==="Cleveland" && r.meeting==="2025-05-20" &&
    r.source==="https://www.atlantafed.org/news-and-events/events/2025/05/18/financial-markets-conference/transcripts/daly-hammack-keynote#:~:text=Beth%20M.%20Hammack");
}
const affiliation=r=>r.bank==="Board of Governors"?"Fed Board":r.bank+" Fed";
const keyOf=r=>r.comparisonKey ?? (r.speaker?r.source:r.release);
const eastern=new Intl.DateTimeFormat("en-CA",{year:"numeric",month:"2-digit",day:"2-digit",timeZone:"America/New_York"});
const clock=new Intl.DateTimeFormat("en-US",{hour:"numeric",minute:"2-digit",timeZone:"America/New_York"});
export function nextSpeaker(events,now=Date.now()) {
  const parts=Object.fromEntries(eastern.formatToParts(new Date(now)).map(p=>[p.type,p.value]));
  const today=parts.year+"-"+parts.month+"-"+parts.day;
  return events.filter(r=>r.speaker && r.title && official(r.source,r.bank) &&
    (r.start ? Date.parse(r.start)>now : r.day>today)).sort((a,b)=>
    a.day.localeCompare(b.day) || (a.start||"~").localeCompare(b.start||"~"))[0];
}

let agenda, agendaTime=0, updateTimer;
function speakerNotice(node) {
  clearTimeout(updateTimer);
  if (!agenda || Date.now()-agendaTime>15*60000) {
    agendaTime=Date.now();
    agenda=fetch("assets/fomc-agenda.json",{cache:"no-store"}).then(response=>{
      if(!response.ok) throw Error();
      return response.json();
    }).catch(()=>null);
  }
  const current=agenda;
  current.then(events=>{
    if (current!==agenda || node.parentElement.hidden) return;
    const event=Array.isArray(events) && nextSpeaker(events);
    node.hidden=false;
    if (event) {
      const a=document.createElement("a");
      a.href=event.source;
      a.target="_blank";
      a.rel="noopener";
      a.textContent=event.speaker+" · "+affiliation(event)+" ↗";
      a.title=event.title;
      const time=event.start?" · "+clock.format(new Date(event.start))+" ET":"";
      const when=document.createElement("span");
      when.textContent=date(event.day)+time;
      node.replaceChildren("Next listed speaker ",a," ",when);
    } else {
      node.textContent=events?"No upcoming Fed speaker listed.":"Speaker schedule unavailable.";
    }
    updateTimer=setTimeout(()=>speakerNotice(node),Math.max(2000,Math.min(15*60000,
      event?.start?Date.parse(event.start)-Date.now()+200:15*60000)));
  });
}

const board="Board of Governors";
function speechFilters(history) {
  const banks=Object.keys(institutions).filter(name=>name!==board).sort();
  const names=[...new Set(history.map(r=>r.speaker))];
  const family=name=>name.replace(/, Jr\.$/,"").split(" ").at(-1);
  names.sort((a,b)=>family(a).localeCompare(family(b)) || a.localeCompare(b));
  return [
    ["",[["","All speakers"],["presidents","Reserve Bank presidents"],[board,board]]],
    ["Reserve Banks",banks.map(bank=>[bank,bank+" Fed"])],
    ["Individual speakers",names.map(name=>[name,name])]
  ];
}

const documents={minutes:"Minutes",statement:"Statements",press:"Press conferences",speech:"All speeches"};
const seriesKey=(type,speaker)=>type==="speech" && speaker?"speech:"+speaker:type;
const sourceType=key=>key.split(":")[0];
export function toneKeys(command) {
  if (!Array.isArray(command.toneCompare)) return [];
  const keys=[...new Set(command.toneCompare)];
  if (keys.length<2 || keys.length>6 || keys.some(key=>typeof key!=="string" ||
      !(Object.hasOwn(documents,key) || /^speech:[^:]+$/.test(key))))
    throw Error("Choose two to six different FOMC series.");
  return keys;
}

function comparisonModel(command,histories,keys) {
  // Use one scoring method and one calendar. Minutes are dated by publication,
  // not the meeting day. Speeches may share a date but retain distinct records.
  const recent=command.years===-1 && keys.every(key=>sourceType(key)==="speech");
  const years=recent?-1:[1,5,10,20].includes(command.years)?command.years:0;
  const series=keys.map((key,i)=>{
    const toneSource=sourceType(key),speechFilter=key.startsWith("speech:")?key.slice(7):"";
    const part=fomcModel({toneSource,speechFilter,toneMethod:command.toneMethod,years:recent?-1:0},histories[toneSource]);
    const label=speechFilter && part.speech?part.filters.flatMap(([,opts])=>opts).find(([v])=>v===speechFilter)[1]:documents[toneSource];
    return {...part,label,key,...lineStyle(i)};
  });
  const end=series.map(s=>s.date).sort().at(-1);
  const start=new Date(end);
  start.setUTCFullYear(start.getUTCFullYear()-years);
  const rows=[];
  for (const [seriesIndex,s] of series.entries()) {
    s.rows=s.rows.filter(r=>years<=0 || Date.parse(r.release)>=start.getTime()).map(r=>({
      ...r,seriesIndex,comparisonKey:s.key+"|"+keyOf(r)
    }));
    if (!s.rows.length) throw Error("No "+s.label+" observations in this period. Choose a longer history.");
    for (const r of s.rows) rows.push(r);
  }
  rows.sort((a,b)=>a.release.localeCompare(b.release));
  rows.forEach((r,i)=>{r.rowIndex=i;});
  const selected=rows.findIndex(r=>keyOf(r)===command.release);
  const {ai,method}=series[0];
  const speeches=series.find(s=>s.speech);
  return {kind:"fomcTone",documentType:"comparison",series,rows,ai,method,years,date:end,
    filters:speeches?.filters || [],style:"line",index:selected<0?rows.length-1:selected,
    title:"FOMC Hawk/Dove",subtitle:(ai?"AI Generated":"Apel et al.")+" · Dovish (−) to hawkish (+)",
    source:(speeches?"Federal Reserve Board and Reserve Banks":"Federal Reserve Board")+" · "+
      (ai?"EconHeatmap AI model":"Apel, Blix Grimaldi & Hull (2022)"),
    note:"By release date."+(recent?" Latest 30 speeches per series.":"")+" Missing scores are left blank.",
    showChairChanges:command.showChairChanges!==false,
    chairChanges:chairs.filter(c=>c.start>=rows[0].release && c.start<=end)};
}

export function fomcModel(command,history) {
  const keys=toneKeys(command);
  if (keys.length) return comparisonModel(command,history,keys);
  const speech=command.toneSource==="speech";
  const press=command.toneSource==="press", statement=command.toneSource==="statement";
  const documentType=speech?"speech":press?"press":statement?"statement":"minutes";
  const ai=command.toneMethod==="auto";
  const method=ai?"auto":"apel";
  if (!Array.isArray(history) || !history.length) throw Error("FOMC history is unavailable. Try again shortly.");
  if (press || statement || speech) history=history.map(r=>({...r,release:r.meeting}));
  const recent=speech && (command.years==null || command.years===-1);
  const years=recent?-1:[5,10,20,...(speech?[1]:[])].includes(command.years)?command.years:0;
  const filters=speech?speechFilters(history):[];
  const speaker=speech && command.speechFilter || "";
  if (speaker) {
    const bank=Object.hasOwn(institutions,speaker);
    history=history.filter(r=>speaker==="presidents"?r.bank!==board:bank?r.bank===speaker:r.speaker===speaker);
    if (!history.length) throw Error("No verified speeches found for this selection.");
  }
  const speakerLabel=speaker?filters.flatMap(([,options])=>options).find(([v])=>v===speaker)?.[1]:"";
  if (recent) history=history.slice(-30);
  const dateKey=history.at(-1).release, start=new Date(dateKey);
  start.setUTCFullYear(start.getUTCFullYear()-years);
  const rows=history.filter(r=>recent || !years || Date.parse(r.release)>=start.getTime()).map(r=>{
    const stamp=r.meeting.replaceAll("-","");
    const validSource=speech ? r.speaker && r.title && speechSource(r) && (!r.pdf || official(r.pdf,r.bank))
      : press ? r.chair && r.source.toLowerCase()==="https://www.federalreserve.gov/mediacenter/files/fomcpresconf"+stamp+".pdf"
      : statement ? /^https:\/\/www\.federalreserve\.gov\/newsevents\/(?:pressreleases\/monetary|press\/monetary\/)\d{8}[a-z]\.htm$/.test(r.source)
        && r.source.slice(-13,-5)===(stamp==="20070628"?"20070618":stamp)
      : r.meeting<r.release && /^https:\/\/www\.federalreserve\.gov\//.test(r.source);
    if (!validSource || !Number.isFinite(Date.parse(r.release)) || !Number.isFinite(Date.parse(r.meeting)))
      throw Error("Could not verify this FOMC observation.");
    if (ai) {
      const missing=speech && r.value===null && r.focus==null && Array.isArray(r.parts) &&
        r.parts.length===3 && r.parts.every(n=>n===null);
      if (!Array.isArray(r.excerpts) || !r.excerpts.length || r.excerpts.length>5 ||
          r.excerpts.some(s=>typeof s!=="string" || s.length<35) ||
          (r.focus!=null && (!Number.isInteger(r.focus.index) || !r.excerpts[r.focus.index] ||
            !["rates","assets","noHike","noCut",...(speech?["hold"]:[])].includes(r.focus.topic))) ||
          (!missing && (!Number.isFinite(r.value) || Math.abs(r.value)>2 ||
          !Array.isArray(r.parts) || r.parts.length!==3 || !r.parts.every(Number.isFinite) ||
          Math.abs(r.value-Math.max(-2,Math.min(2,r.parts.reduce((a,b)=>a+b,0))))>1e-6)))
        throw Error("The model score is incomplete.");
      return r;
    }
    if (!Number.isInteger(r.h) || !Number.isInteger(r.d) || Math.min(r.h,r.d)<0 || !Array.isArray(r.pairs) ||
        r.h!==r.pairs.reduce((n,p)=>n+Math.max(p[2],0),0) || r.d!==r.pairs.reduce((n,p)=>n-Math.min(p[2],0),0) ||
        (!statement && !speech && !(r.h+r.d))) throw Error("Could not verify this FOMC observation.");
    return {...r,value:r.h+r.d?100*(r.h-r.d)/(r.h+r.d):null};
  });
  if (!rows.length || rows.some((r,i)=>i && (rows[i-1].release>r.release ||
      (!speech && rows[i-1].release===r.release))) || (speech && new Set(rows.map(keyOf)).size!==rows.length))
    throw Error("The FOMC release history is incomplete.");
  const selected=rows.findIndex(r=>keyOf(r)===command.release);
  return {kind:"fomcTone",speech,filters,speaker,press,statement,documentType,ai,method,style:command.toneStyle==="line"?"line":"bar",
    title:speech?(speakerLabel?speakerLabel+" · Speech Tone":"Fed Speech Tone"):press?"Press Conference Tone":statement?"FOMC Statement Tone":"FOMC Minutes Tone",
    subtitle:speech?(ai?"AI Generated":"Apel et al.")+" · Speeches by date · "+(recent?"Latest "+rows.length:date(rows[0].release)+" – "+date(dateKey)):ai?"AI Generated · −2 dovish to +2 hawkish":
      (press?"Chair’s remarks and answers":"Apel et al. · By release date")+" · Positive is hawkish, negative is dovish",
    source:speech?"Federal Reserve Board and Reserve Banks · "+(ai?"EconHeatmap AI model":"Apel et al. (2022)"):
      ai?"Federal Reserve Board · EconHeatmap AI model":credit,
    note:speech?"Published speech texts, in date order. Positive is hawkish, negative is dovish.":ai?"Policy outlook estimated from up to five excerpts. Trained on six AI readers’ ratings of the minutes.":
      "Hawkish minus dovish matches as a share of all matches, scaled from −100 to +100.",
    showChairChanges:command.showChairChanges!==false,
    chairChanges:chairs.filter(c=>c.start>=rows[0].release && c.start<=dateKey)
      .map(c=>speech?{...c,position:rows.findIndex(r=>r.release>=c.start)}:c),
    rows,date:dateKey,years,index:selected<0?rows.length-1:selected};
}

export function fomcRows(model) {
  if (model.series) return [
    ["Date","Series",model.ai?"AI Generated":"Hawk-dove index","Meeting date","Speaker","Institution","Speech",
      ...(model.ai?["Words","Policy guidance","Intercept"]:["Hawkish matches","Dovish matches"]),"Source"],
    ...model.rows.map(r=>[r.release,model.series[r.seriesIndex].label,r.value??"",
      r.speaker?"":r.meeting,r.speaker || r.chair || "",r.bank || "",r.title || "",
      ...(model.ai?r.parts.map(p=>p??""):[r.h,r.d]),r.source])];
  if (model.speech) return [["Date","Speaker","Institution","Speech",
      ...(model.ai?["AI Generated","Words","Policy guidance","Intercept"]:["Hawk-dove index","Hawkish matches","Dovish matches"]),"Source"],
    ...model.rows.map(r=>[r.release,r.speaker,r.bank,r.title,r.value??"",...(model.ai?r.parts.map(p=>p??""):[r.h,r.d]),r.source])];
  if (model.ai) return [[model.press?"Conference date":"Release date",model.press?"Chair":"Meeting date","AI Generated","Words","Policy guidance","Intercept","Source"],
    ...model.rows.map(r=>[r.release,r.chair || r.meeting,r.value,...r.parts,r.source])];
  if (model.statement) return [["Statement date","Hawk-dove index","Hawkish matches","Dovish matches","Statement"],
    ...model.rows.map(r=>[r.meeting,r.value===null?"":Number(r.value.toFixed(6)),r.h,r.d,r.source])];
  if (model.press) return [["Conference date","Chair","Hawk-dove index","Hawkish matches","Dovish matches","Transcript"],
    ...model.rows.map(r=>[r.meeting,r.chair,Number(r.value.toFixed(6)),r.h,r.d,r.source])];
  return [["Release date","Meeting date","Hawk-dove index","Hawkish matches","Dovish matches","Minutes"],
    ...model.rows.map(r=>[r.release,r.meeting,Number(r.value.toFixed(6)),r.h,r.d,r.source])];
}

function displayValue(model,r) {
  if (r.value===null) return model.ai?"No clear signal":"No matches";
  const digits=model.ai?2:1;
  const n=Number(r.value.toFixed(digits));
  return direction(n)+" "+signed(n,digits);
}

// Use actual dates, including the unscheduled meetings. A short gap should
// only narrow its two neighbors, not every bar in the history.
function toneBars(model,exporting) {
  return {id:"fomcBars",afterDatasetsUpdate(chart) {
    const bars=chart.getDatasetMeta(0).data;
    for (const [i,bar] of bars.entries()) {
      const space=Math.min(i?bar.x-bars[i-1].x:Infinity,bars[i+1]?bars[i+1].x-bar.x:Infinity);
      bar.width=Math.min(exporting?48:20,space*.85);
    }
  },afterDatasetsDraw(chart) {
    const bars=chart.getDatasetMeta(0).data, ctx=chart.ctx, scale=exporting?2.5:1;
    ctx.save();
    ctx.fillStyle="#738ca0";
    for (const [i,bar] of bars.entries()) {
      if (model.speech && model.rows[i].value===null && bar.width>=3*scale) {
        ctx.beginPath();
        ctx.arc(bar.x,chart.scales.y.getPixelForValue(0),Math.min(bar.width*.38,(i===model.index?4:3)*scale),0,Math.PI*2);
        ctx.fillStyle="#fff";
        ctx.fill();
        ctx.fillStyle="#738ca0";
        ctx.strokeStyle=i===model.index?ink:"#738ca0";
        ctx.lineWidth=(i===model.index?2:1.25)*scale;
        ctx.stroke();
      }
      if (model.style!=="line" && model.rows[i].value===0) ctx.fillRect(bar.x-bar.width/2,bar.y-scale,bar.width,2*scale);
    }
    const selected=bars[model.index];
    if (selected && model.rows[model.index].value!==null) {
      ctx.fillStyle=ink;
      ctx.strokeStyle="#fff";
      ctx.lineWidth=scale;
      ctx.beginPath();
      ctx.arc(selected.x,selected.y,3.5*scale,0,Math.PI*2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }};
}

export function fomcConfig(model,exporting=false) {
  const rows=model.rows, font={size:exporting?28:12,family:"Source Sans, sans-serif"};
  const points=rows.map((r,i)=>({x:model.speech?i:Date.parse(r.release),y:r.value}));
  const min=points[0].x,max=points.at(-1).x;
  const markChairs=model.showChairChanges && model.chairChanges.length>0;
  const bar=model.style!=="line", limit=model.ai?2:100;
  const margin=model.speech && points.length===1 ? .5 : model.series && min===max?86400000:0;
  const left=bar&&points.length>1?(points[1].x-min)*.55:margin, right=bar&&points.length>1?(max-points.at(-2).x)*.55:margin;
  const plugins=markChairs?[chairMarkers(model.chairChanges,exporting)]:[];
  if (bar || model.speech) plugins.push(toneBars(model,exporting));
  const grid={color:"#dce6ee",drawTicks:false};
  function shade({chart}) {
    const y=chart.scales.y;
    if(!y || !chart.chartArea) return dove;
    const gradient=chart.ctx.createLinearGradient(0,y.top,0,y.bottom);
    gradient.addColorStop(0,hawk);
    gradient.addColorStop(.5,hawk);
    gradient.addColorStop(.5,dove);
    gradient.addColorStop(1,dove);
    return gradient;
  }
  const label=model.ai?"AI Generated":"Hawk–dove tone";
  const colors=points.map(p=>p.y>0?hawk:p.y<0?dove:ink);
  const dataset=bar?{label,data:points,backgroundColor:colors,hoverBackgroundColor:colors,
    borderWidth:0,grouped:false,inflateAmount:0,clip:false}:{
    label,data:points,borderColor:shade,borderWidth:exporting?4:2,
    fill:{target:"origin",above:"#ad4a4817",below:"#205d9117"},
    pointHoverRadius:4,pointRadius:c=>c.dataIndex===model.index?(exporting?8:4):model.speech&&rows.length<=60?(exporting?5:2.5):0,
    pointBackgroundColor:c=>c.raw?.y>0?hawk:c.raw?.y<0?dove:ink,
    pointBorderColor:"#ffffff",pointBorderWidth:1,clip:false
  };
  const k=exporting?2.5:1;
  const datasets=model.series?model.series.map(s=>({
    label:s.label,data:s.rows.map(r=>({x:Date.parse(r.release),y:r.value,rowIndex:r.rowIndex})),
    borderColor:s.color,backgroundColor:s.color,borderDash:s.dash.map(n=>n*k),borderWidth:2*k,
    pointRadius:c=>c.raw?.rowIndex===model.index?4*k:s.rows.length<=60?2*k:0,
    pointHoverRadius:4*k,pointHitRadius:8*k,pointBorderWidth:0,clip:false,spanGaps:false
  })):[dataset];
  const point=p=>rows[model.series?p.raw.rowIndex:p.dataIndex];
  return {type:bar?"bar":"line",data:{datasets},plugins,
  options:{responsive:!exporting,maintainAspectRatio:false,animation:false,parsing:false,
    layout:{padding:{right:exporting?42:15,top:markChairs?(exporting?108:44):6}},interaction:{mode:"nearest",axis:model.series?"xy":"x",intersect:false},
    scales:{
      x:{type:"linear",min:min-left,max:max+right,offset:false,grid:{display:false},border:{display:false},
        afterBuildTicks(scale) {
          const first=new Date(min).getUTCFullYear(),last=new Date(max).getUTCFullYear();
          const slots=exporting?10:Math.max(3,Math.floor((scale.chart.width-48)/66));
          if (model.series && max-min<550*86400000) {
            const count=Math.min(slots,Math.max(1,Math.ceil((max-min)/(31*86400000))));
            scale.ticks=Array.from({length:count},(_,i)=>({value:min+(max-min)*i/Math.max(1,count-1)}));
            return;
          }
          if (model.speech) {
            const count=Math.min(slots,rows.length,9);
            scale.ticks=Array.from({length:count},(_,i)=>({value:Math.round((rows.length-1)*i/Math.max(1,count-1))}));
            scale.ticks=scale.ticks.filter((tick,i,a)=>!i || rows[tick.value].release!==rows[a[i-1].value].release);
            return;
          }
          const step=[1,2,5,10,20].find(k=>(last-first)/k<=slots) || 20;
          scale.ticks=[];
          for(let year=last;year>=first;year-=step) {
            const v=Date.UTC(year,0,1);
            if(v>=min) scale.ticks.unshift({value:v});
          }
        },
        ticks:{color:ink,font,maxRotation:0,autoSkip:false,callback:v=>model.speech?new Intl.DateTimeFormat("en-US",{
          month:"short",...(model.years===-1 && rows[0].release.slice(0,4)===rows.at(-1).release.slice(0,4)?{day:"numeric"}:{year:"2-digit"}),timeZone:"UTC"
        }).format(new Date(rows[v].release)):model.series && max-min<550*86400000?
          new Date(v).toLocaleString("en-US",{month:"short",year:"2-digit",timeZone:"UTC"}):new Date(v).getUTCFullYear()}},
      y:{min:-limit,max:limit,border:{display:false},grid:{...grid,color:c=>c.tick?.value===0?"#879fb1":grid.color},
        ticks:{color:ink,font,padding:8,stepSize:limit/2,callback:v=>(v>0?"+":"")+v}}
    },
    plugins:{briefingLabels:{enabled:false},legend:{display:Boolean(model.series && exporting),position:"bottom",
      labels:{color:ink,boxWidth:24*k,boxHeight:k,font,padding:12*k}},tooltip:{enabled:!exporting,displayColors:false,callbacks:{
      title:items=>{
        const r=point(items[0]);
        if (model.series) return date(r.release);
        if(model.speech) return [r.speaker+" · "+affiliation(r),date(r.release)];
        const chair=r.chair || (model.showChairChanges && chairs.findLast(c=>c.start<=r.meeting)?.name);
        return date(r.release)+(chair?" · "+chair:"");
      },
      label:p=>{
        const r=point(p);
        if (model.series) return (r.speaker || p.dataset.label)+" · "+displayValue(model,r);
        return r.value===null?[model.ai?"No clear signal":"No dictionary matches"]:[displayValue(model,r),
        model.ai?"AI Generated":r.h+" hawkish · "+r.d+" dovish"];}
    }}}}};
}

function explainTone(r) {
  if (r.value===null) return "The model found no clear policy direction in the speaker’s own remarks. The hollow dot has no score.";
  const topic=r.focus?.topic, guidance=r.parts[1];
  if (topic==="hold") return "The speaker favors keeping policy unchanged.";
  if (topic==="noHike") return "The model counts no hawkish guidance here because a rate hike isn’t expected.";
  if (topic==="noCut") return "The model counts no dovish guidance here because the speaker says a cut may not happen.";
  if (Math.abs(r.value)<.005) return "The model’s signals balance out at the precision shown.";
  const tilt=r.value>0?"hawkish":"dovish";
  if (topic) return "The model reads the "+(topic==="rates"?"rate outlook":"balance sheet outlook")+" as "+tilt+".";
  if (!guidance) return "With no net signal from policy guidance, the "+tilt+" tilt comes from wording and the model’s baseline.";
  if (guidance*r.value<0) return "Wording and the model’s baseline outweigh policy guidance, leaving a "+tilt+" score.";
  return "Policy guidance contributes to the "+tilt+" score alongside the wording and the model’s baseline.";
}

function renderQuotes(el,model,r) {
  const quote=text=>{
    const block=document.createElement("blockquote");
    block.cite=r.source;
    block.textContent="“"+text+"”";
    return block;
  };
  el("fomc-explanation").textContent=explainTone(r);
  el("fomc-attribution").textContent=model.speech?r.speaker+" · "+date(r.meeting)+" speech":model.press?"Chair "+r.chair+" · "+date(r.meeting)+" press conference":
    model.statement?"FOMC statement · "+date(r.meeting):"FOMC minutes · "+date(r.meeting)+" meeting";
  const i=r.focus?.index, more=el("fomc-more");
  el("fomc-featured").replaceChildren(...(i==null?[]:[quote(r.excerpts[i])]));
  const rest=r.excerpts.filter((_,j)=>j!==i);
  more.open=false;
  more.hidden=!rest.length;
  more.querySelector("summary").textContent=(i==null?"View ":"")+rest.length+(i==null?"":" more")+(rest.length===1?" quote":" quotes");
  more.querySelector("div").replaceChildren(...rest.map(quote));
}

export function toneControls(view,change,save,getChart) {
  const el=id=>document.getElementById(id);
  const {model,command}=view, rows=model.rows;
  const picker=el("fomc-release"),span=el("fomc-range");
  const documentType=el("fomc-document");
  const style=el("fomc-style"),measure=el("fomc-measure");
  const comparing=Boolean(model.series);
  el("tone-error").hidden=true;
  el("fomc-tools").toggleAttribute("data-comparing",comparing);
  documentType.parentElement.hidden=style.parentElement.hidden=comparing;
  const choices=[["",Object.entries(documents)]];
  for (const [name,options] of model.filters) {
    choices.push([name || "Speaker groups",options.filter(([key])=>key).map(([key,label])=>["speech:"+key,label])]);
  }
  const lines=model.series || [{key:seriesKey(model.documentType,model.speaker),
    label:documents[model.documentType],...lineStyle(0)}];
  comparisonControls(el("tone-series"),lines,choices,keys=>{
    const toneSource=sourceType(keys[0]);
    const speechFilter=keys[0].startsWith("speech:")?keys[0].slice(7):undefined;
    const allSpeeches=keys.every(key=>sourceType(key)==="speech");
    const years=model.years===-1 && !allSpeeches?5:
      keys.length===1 && toneSource!=="speech" && model.years===1?5:model.years;
    return change({...command,toneSource,speechFilter,years,release:undefined,
      toneCompare:keys.length===1?undefined:keys});
  });
  style.value=model.style;
  style.onchange=()=>change({...command,toneStyle:style.value});
  measure.value=model.method;
  measure.onchange=()=>change({...command,toneMethod:measure.value});
  const changes=el("fomc-chair-changes");
  changes.checked=model.showChairChanges;
  changes.onchange=()=>change({...command,showChairChanges:changes.checked});
  documentType.value=model.documentType;
  el("fomc-tools").toggleAttribute("data-speech",model.speech);
  el("fomc-speaker-label").hidden=!model.speech;
  if (model.speech) {
    const select=el("fomc-speaker");
    select.replaceChildren();
    for (const [label,options] of model.filters) {
      const group=label?document.createElement("optgroup"):select;
      if (label) {group.label=label;select.append(group);}
      group.append(...options.map(([v,name])=>new Option(name,v)));
    }
    select.value=model.speaker;
    select.onchange=()=>change({...command,speechFilter:select.value,release:undefined});
  }
  speakerNotice(el("fomc-next-speaker"));
  const periods=model.speech?[[-1,"Latest 30"],[1,"1 year"]]:comparing?
    [...(lines.every(s=>s.speech)?[[-1,"Last 30 each"]]:[]),[1,"1 year"]]:[];
  span.replaceChildren(...[...periods,[5,"5 years"],[10,"10 years"],[20,"20 years"],[0,"All years"]]
    .map(([value,label])=>new Option(label,value)));
  documentType.onchange=()=>change({...command,toneSource:documentType.value,
    years:documentType.value==="speech"?-1:model.speech?0:model.years,
    toneMethod:model.method,speechFilter:undefined,release:undefined});
  el("fomc-date-label").textContent=comparing?"Observation":model.speech?"Speech":model.press?"Conference date":model.statement?"Statement date":"Release date";
  for(const step of ["previous","next"])
    el("fomc-"+step).setAttribute("aria-label",(step==="previous"?"Previous":"Next")+(model.speech?" speech":model.press?" conference":model.statement?" statement":" release"));
  el("fomc-dictionary").hidden=model.ai;
  el("fomc-replication").hidden=!model.ai;
  el("fomc-excerpts").hidden=!model.ai;
  el("fomc-details-title").textContent=model.ai?"Score & quotes":"Dictionary matches";
  el("fomc-pairs").closest("table").hidden=model.ai;
  el("fomc-scope").textContent=model.ai?
    "A ridge regression trained on six AI readers’ ratings of FOMC minutes scores policy guidance and wording in up to five excerpts. Positive is hawkish, negative is dovish."+(model.press?" Only the Chair’s remarks and answers count.":""):
    model.press?
    "Only the Chair’s opening remarks and answers count. Reporters’ questions are excluded.":
    model.statement?"Statements with no matching phrases have no score.":"Scores use the policymakers’ discussion in the minutes.";
  if (comparing) el("fomc-scope").textContent=(model.ai?
    "Every series uses the same AI model.":"Every series uses the same Apel et al. dictionary.")+
    " Select a point to see the original document.";
  if (model.speech) el("fomc-scope").textContent=(model.ai?
    "The minutes model scores the speaker’s policy view. Hollow dots mean no clear signal. ":
    "A hollow dot means no dictionary matches. ")+
    "Includes prepared remarks and the speaker’s own words from published event transcripts. Coverage varies by bank and year.";
  const pickerLabels=new Map();
  const label=r=>{
    if (!model.speech && !comparing) return date(r.release);
    const part=comparing?lines[r.seriesIndex]:model;
    const name=part.speech?r.speaker.replace(/, Jr\.$/,"").split(" ").at(-1):
      part.press?"Press conf.":part.statement?"Statement":"Minutes";
    const key=date(r.release)+" · "+name;
    const n=(pickerLabels.get(key)||0)+1;
    pickerLabels.set(key,n);
    return key+(n>1?" ("+n+")":"");
  };
  picker.replaceChildren(...rows.slice().reverse().map(r=>new Option(label(r),keyOf(r))));
  span.value=String(model.years);
  span.onchange=()=>change({...command,years:Number(span.value),release:undefined});
  const render=()=>{
    const r=rows[model.index];
    const part=comparing?lines[r.seriesIndex]:model;
    picker.value=keyOf(r);
    const speech=el("fomc-speech-title");
    speech.hidden=!part.speech;
    speech.textContent=part.speech?r.speaker+" · "+affiliation(r)+" — "+r.title:"";
    el("fomc-previous").disabled=model.index===0;
    el("fomc-next").disabled=model.index===rows.length-1;
    const output=el("fomc-value");
    output.textContent=displayValue(model,r);
    output.style.color=output.textContent.startsWith("Hawkish")?hawk:output.textContent.startsWith("Dovish")?dove:ink;
    el("fomc-counts").textContent=model.ai?r.excerpts.length+(r.excerpts.length===1?" quote":" quotes"):r.h+" hawkish · "+r.d+" dovish";
    const link=el("fomc-source");
    link.href=r.pdf || r.source;
    link.textContent=part.speech?(r.pdf?"Speech PDF ↗":r.transcript?"Transcript ↗":"Speech ↗"):part.press?r.chair+(r.preliminary?" · Preliminary":"")+" PDF ↗":part.statement?"Statement ↗":date(r.meeting)+" meeting ↗";
    link.setAttribute("aria-label",part.speech?r.speaker+", "+r.title:part.press?"Chair "+r.chair+" transcript, "+date(r.meeting)+" (PDF)":date(r.meeting)+(part.statement?" FOMC statement":" meeting minutes"));
    const body=el("fomc-pairs");
    body.replaceChildren();
    if(model.ai) renderQuotes(el,part,r);
    el("fomc-pairs").closest("table").hidden=model.ai || r.value===null;
    for(const [term,modifier,count] of r.pairs || []) {
      const tr=body.insertRow();
      for(const v of [term,modifier,count>0?count:"",count<0?-count:""])tr.insertCell().textContent=v;
    }
    const dates=model.showChairChanges?model.chairChanges.map(c=>c.name+" took office "+date(c.start)):[];
    el("chart").setAttribute("aria-label",[model.title,...(comparing?[...lines.map(l=>l.label),"Selected "+part.label]:[]),
      ...(part.speech?[r.speaker,affiliation(r),r.title]:[]),...(part.press?["Chair "+r.chair]:[]),date(r.release),
      output.textContent,el("fomc-counts").textContent,...dates].join(". "));
  };
  function pick(i) {
    if(!rows[i] || i===model.index) return;
    model.index=i;
    command.release=i===rows.length-1?undefined:keyOf(rows[i]);
    render();
    getChart()?.update("none");
    save();
  }
  picker.onchange=()=>pick(rows.findIndex(r=>keyOf(r)===picker.value));
  el("fomc-previous").onclick=()=>pick(model.index-1);
  el("fomc-next").onclick=()=>pick(model.index+1);
  render();
  return pick;
}
