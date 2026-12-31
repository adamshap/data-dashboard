// Both Board documents use the same dictionary. See tools/fomc_tone.md.
const hawk="#ad4a48", dove="#205d91", ink="#193f5c";
const fmt=new Intl.DateTimeFormat("en-US",{month:"short",day:"numeric",year:"numeric",timeZone:"UTC"});
const date=d=>fmt.format(new Date(d));
const signed=n=>(n>0?"+":n<0?"−":"")+Math.abs(n).toFixed(1);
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
    const labels=changes.map(({name,start})=>{
      const x=scales.x.getPixelForValue(Date.parse(start));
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

export function fomcModel(command,history) {
  const press=command.toneSource==="press";
  if (!Array.isArray(history) || !history.length) throw Error("FOMC history is unavailable. Try again shortly.");
  // Use the date of the conference, never the publication date of the related minutes.
  if (press) history=history.map(r=>({...r,release:r.meeting}));
  const years=[5,10,20].includes(command.years)?command.years:0;
  const dateKey=history.at(-1).release, start=new Date(dateKey);
  start.setUTCFullYear(start.getUTCFullYear()-years);
  const rows=history.filter(r=>!years || Date.parse(r.release)>=start.getTime()).map(r=>{
    if (!Number.isInteger(r.h) || !Number.isInteger(r.d) || Math.min(r.h,r.d)<0 || !r.pairs?.length ||
        !/^https:\/\/www\.federalreserve\.gov\//.test(r.source) || !Number.isFinite(Date.parse(r.release)) ||
        !Number.isFinite(Date.parse(r.meeting)) || (press
          ? !r.chair || r.source.toLowerCase()!=="https://www.federalreserve.gov/mediacenter/files/fomcpresconf"+r.meeting.replaceAll("-","")+".pdf"
          : r.meeting>=r.release) ||
        r.h!==r.pairs.reduce((n,p)=>n+Math.max(p[2],0),0) || r.d!==r.pairs.reduce((n,p)=>n-Math.min(p[2],0),0) ||
        !(r.h+r.d)) throw Error("Could not verify this FOMC observation.");
    return {...r,value:100*(r.h-r.d)/(r.h+r.d)};
  });
  if (!rows.length || rows.some((r,i)=>i && rows[i-1].release>=r.release))
    throw Error("The FOMC release history is incomplete.");
  const selected=rows.findIndex(r=>r.release===command.release);
  return {kind:"fomcTone",press,title:press?"Press Conference Tone":"FOMC Minutes Tone",
    subtitle:(press?"Chair’s remarks and answers":"By release date")+" · Positive is hawkish, negative is dovish",
    source:credit,note:"Hawkish minus dovish matches as a share of all matches, scaled from −100 to +100.",
    showChairChanges:command.showChairChanges!==false,
    chairChanges:chairs.filter(c=>c.start>=rows[0].release && c.start<=dateKey),
    rows,date:dateKey,years,index:selected<0?rows.length-1:selected};
}

export function fomcRows(model) {
  if (model.press) return [["Conference date","Chair","Hawk-dove index","Hawkish matches","Dovish matches","Transcript"],
    ...model.rows.map(r=>[r.meeting,r.chair,Number(r.value.toFixed(6)),r.h,r.d,r.source])];
  return [["Release date","Meeting date","Hawk-dove index","Hawkish matches","Dovish matches","Minutes"],
    ...model.rows.map(r=>[r.release,r.meeting,Number(r.value.toFixed(6)),r.h,r.d,r.source])];
}

export function fomcConfig(model,exporting=false) {
  const rows=model.rows, font={size:exporting?28:12,family:"Source Sans, sans-serif"};
  const points=rows.map(r=>({x:Date.parse(r.release),y:r.value}));
  const min=points[0].x,max=points.at(-1).x;
  const markChairs=model.showChairChanges && model.chairChanges.length>0;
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
  return {type:"line",data:{datasets:[{
    label:"Hawk–dove tone",data:points,borderColor:shade,borderWidth:exporting?4:2,
    fill:{target:"origin",above:"#ad4a4817",below:"#205d9117"},
    pointHoverRadius:4,pointRadius:c=>c.dataIndex===model.index?(exporting?8:4):0,
    pointBackgroundColor:c=>c.raw?.y>0?hawk:c.raw?.y<0?dove:ink,
    pointBorderColor:"#ffffff",pointBorderWidth:1,clip:false
  }]},plugins:markChairs?[chairMarkers(model.chairChanges,exporting)]:[],
  options:{responsive:!exporting,maintainAspectRatio:false,animation:false,parsing:false,
    layout:{padding:{right:exporting?42:15,top:markChairs?(exporting?108:44):6}},interaction:{mode:"nearest",axis:"x",intersect:false},
    scales:{
      x:{type:"linear",min,max,grid:{display:false},border:{display:false},
        afterBuildTicks(scale) {
          const first=new Date(min).getUTCFullYear(),last=new Date(max).getUTCFullYear();
          const slots=exporting?10:Math.max(3,Math.floor((scale.chart.width-48)/66));
          const step=[1,2,5,10,20].find(k=>(last-first)/k<=slots) || 20;
          scale.ticks=[];
          for(let year=last;year>=first;year-=step) {
            const v=Date.UTC(year,0,1);
            if(v>=min) scale.ticks.unshift({value:v});
          }
        },
        ticks:{color:ink,font,maxRotation:0,autoSkip:false,callback:v=>new Date(v).getUTCFullYear()}},
      y:{min:-100,max:100,border:{display:false},grid:{...grid,color:c=>c.tick?.value===0?"#879fb1":grid.color},
        ticks:{color:ink,font,padding:8,stepSize:50,callback:v=>(v>0?"+":"")+v}}
    },
    plugins:{briefingLabels:{enabled:false},legend:{display:false},tooltip:{enabled:!exporting,displayColors:false,callbacks:{
      title:items=>{
        const r=rows[items[0].dataIndex];
        const chair=r.chair || (model.showChairChanges && chairs.findLast(c=>c.start<=r.meeting)?.name);
        return date(r.release)+(chair?" · "+chair:"");
      },
      label:({dataIndex:i})=>{const r=rows[i];return [direction(r.value)+"  "+signed(r.value),r.h+" hawkish · "+r.d+" dovish"];}
    }}}}};
}

export function toneControls(view,change,save,getChart) {
  const el=id=>document.getElementById(id);
  const {model,command}=view, rows=model.rows;
  const picker=el("fomc-release"),span=el("fomc-range");
  const documentType=el("fomc-document");
  const changes=el("fomc-chair-changes");
  changes.checked=model.showChairChanges;
  changes.onchange=()=>change({...command,showChairChanges:changes.checked});
  documentType.value=model.press?"press":"minutes";
  documentType.onchange=()=>change({...command,toneSource:documentType.value,release:undefined});
  el("fomc-date-label").textContent=model.press?"Conference date":"Release date";
  for(const step of ["previous","next"])
    el("fomc-"+step).setAttribute("aria-label",(step==="previous"?"Previous":"Next")+(model.press?" conference":" release"));
  el("fomc-scope").textContent=model.press?
    "Only the Chair’s opening remarks and answers count. Reporters’ questions are excluded.":
    "Scores use the policymakers’ discussion in the minutes.";
  picker.replaceChildren(...rows.slice().reverse().map(r=>new Option(date(r.release),r.release)));
  span.value=String(model.years);
  span.onchange=()=>change({...command,years:Number(span.value),release:undefined});
  const render=()=>{
    const r=rows[model.index];
    picker.value=r.release;
    el("fomc-previous").disabled=model.index===0;
    el("fomc-next").disabled=model.index===rows.length-1;
    const output=el("fomc-value");
    output.textContent=direction(r.value)+" "+signed(r.value);
    output.style.color=r.value>0?hawk:r.value<0?dove:ink;
    el("fomc-counts").textContent=r.h+" hawkish · "+r.d+" dovish";
    const link=el("fomc-source");
    link.href=r.source;
    link.textContent=model.press?r.chair+(r.preliminary?" · Preliminary":"")+" PDF ↗":date(r.meeting)+" meeting ↗";
    link.setAttribute("aria-label",model.press?"Chair "+r.chair+" transcript, "+date(r.meeting)+" (PDF)":date(r.meeting)+" meeting minutes");
    const body=el("fomc-pairs");
    body.replaceChildren();
    for(const [term,modifier,count] of r.pairs) {
      const tr=body.insertRow();
      for(const v of [term,modifier,count>0?count:"",count<0?-count:""])tr.insertCell().textContent=v;
    }
    const dates=model.showChairChanges?model.chairChanges.map(c=>c.name+" took office "+date(c.start)):[];
    el("chart").setAttribute("aria-label",[model.title,...(model.press?["Chair "+r.chair]:[]),date(r.release),
      output.textContent,el("fomc-counts").textContent,...dates].join(". "));
  };
  function pick(i) {
    if(!rows[i] || i===model.index) return;
    model.index=i;
    command.release=i===rows.length-1?undefined:rows[i].release;
    render();
    getChart()?.update("none");
    save();
  }
  picker.onchange=()=>pick(rows.findIndex(r=>r.release===picker.value));
  el("fomc-previous").onclick=()=>pick(model.index-1);
  el("fomc-next").onclick=()=>pick(model.index+1);
  render();
  return pick;
}
