// The scoring dictionary and source checks live in tools/update_fomc_tone.py.
const hawk="#ad4a48", dove="#205d91", ink="#193f5c";
const fmt=new Intl.DateTimeFormat("en-US",{month:"short",day:"numeric",year:"numeric",timeZone:"UTC"});
const date=d=>fmt.format(new Date(d));
const signed=n=>(n>0?"+":n<0?"−":"")+Math.abs(n).toFixed(1);
const reading=n=>n===null?"No matches":(n>0?"Hawkish":n<0?"Dovish":"Balanced")+" "+signed(n);
const credit="Federal Reserve Board · Apel, Blix Grimaldi & Hull (2022)";
const validDate=d=>/^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(Date.parse(d)) &&
  new Date(d).toISOString().slice(0,10)===d;

export function fomcModel(command,history) {
  const statements=command.document==="statements", document=statements?"statements":"minutes";
  if (!Array.isArray(history) || !history.length) throw Error("FOMC "+document+" are unavailable. Try again shortly.");
  const years=[5,10,20].includes(command.years)?command.years:0;
  const dateKey=history.at(-1).release, start=new Date(dateKey);
  start.setUTCFullYear(start.getUTCFullYear()-years);
  const rows=history.filter(r=>!years || Date.parse(r.release)>=start.getTime()).map(r=>{
    const total=r.h+r.d;
    if (!Number.isInteger(r.h) || !Number.isInteger(r.d) || Math.min(r.h,r.d)<0 || (!statements && !total) ||
        !/^https:\/\/www\.federalreserve\.gov\//.test(r.source) || !validDate(r.release) || !validDate(r.meeting) ||
        (statements ? r.meeting>r.release : r.meeting>=r.release) ||
        !Array.isArray(r.pairs) || r.pairs.some(p=>!Number.isInteger(p[2]) || !p[2]) ||
        r.h!==r.pairs.reduce((n,p)=>n+Math.max(p[2],0),0) || r.d!==r.pairs.reduce((n,p)=>n-Math.min(p[2],0),0))
      throw Error("Could not verify this FOMC "+(statements?"statement":"minutes")+" release.");
    return {...r,value:total?100*(r.h-r.d)/total:null};
  });
  if (!rows.length || rows.some((r,i)=>i && rows[i-1].release>=r.release))
    throw Error("The FOMC release history is incomplete.");
  // A statement and its minutes usually have different publication dates.
  const selected=command.meeting ? Math.max(0,rows.findLastIndex(r=>r.meeting<=command.meeting))
    : rows.findIndex(r=>r.release===command.release);
  return {kind:"fomcTone",document,title:statements?"FOMC Statement Tone":"FOMC Minutes Tone",
    subtitle:"By release date · Positive is hawkish, negative is dovish",
    source:credit,note:"Hawkish minus dovish matches as a share of all matches, scaled from −100 to +100."+
      (statements?" Short statements can reach ±100 with very few matches. Gaps indicate no matches.":""),
    rows,date:dateKey,years,index:selected<0?rows.length-1:selected};
}

export function fomcRows(model) {
  return [["Release date","Meeting date","Hawk-dove index","Hawkish matches","Dovish matches",model.document==="statements"?"Statement":"Minutes"],
    ...model.rows.map(r=>[r.release,r.meeting,r.value===null?"":Number(r.value.toFixed(6)),r.h,r.d,r.source])];
}

export function fomcConfig(model,exporting=false) {
  const rows=model.rows, font={size:exporting?28:12,family:"Source Sans, sans-serif"};
  const points=rows.map(r=>({x:Date.parse(r.release),y:r.value}));
  const min=points[0].x,max=points.at(-1).x;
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
    spanGaps:false,pointHoverRadius:4,pointRadius:({dataIndex:i})=>{
      if (i===model.index) return exporting?8:4;
      // Keep a scored statement visible even between two unscored releases.
      return rows[i-1]?.value==null && rows[i+1]?.value==null ? (exporting?4:2) : 0;
    },
    pointBackgroundColor:c=>c.raw?.y>0?hawk:c.raw?.y<0?dove:ink,
    pointBorderColor:"#ffffff",pointBorderWidth:1,clip:false
  }]},plugins:[],options:{responsive:!exporting,maintainAspectRatio:false,animation:false,parsing:false,
    layout:{padding:{right:exporting?42:15,top:6}},interaction:{mode:"nearest",axis:"x",intersect:false},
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
      title:items=>date(rows[items[0].dataIndex].release),
      label:({dataIndex:i})=>{const r=rows[i];return [reading(r.value),r.h+" hawkish · "+r.d+" dovish"];}
    }}}}};
}

export function toneControls(view,change,save,getChart) {
  const el=id=>document.getElementById(id);
  const {model,command}=view, rows=model.rows;
  const picker=el("fomc-release"),span=el("fomc-range");
  const statements=model.document==="statements";
  for(const button of el("fomc-tools").querySelectorAll("[data-fomc-document]")) {
    const document=button.dataset.fomcDocument;
    button.setAttribute("aria-pressed",String(document===model.document));
    button.onclick=()=>{
      if (document===model.document) return;
      // Keep an explicit selection across missing releases. The default follows the latest of each type.
      const meeting=command.meeting || (command.release ? rows[model.index].meeting : undefined);
      change({...command,document,release:undefined,meeting});
    };
  }
  el("fomc-date-label").textContent=statements?"Statement date":"Release date";
  el("fomc-caution").hidden=!statements;
  el("fomc-scope").textContent=statements
    ?"The same dictionary is applied to the policy statement, excluding voting records."
    :"The minutes score covers the policymakers’ discussion.";
  picker.replaceChildren(...rows.slice().reverse().map(r=>new Option(date(r.release),r.release)));
  span.value=String(model.years);
  span.onchange=()=>change({...command,years:Number(span.value),release:undefined,meeting:undefined});
  const render=()=>{
    const r=rows[model.index];
    picker.value=r.release;
    el("fomc-previous").disabled=model.index===0;
    el("fomc-next").disabled=model.index===rows.length-1;
    const output=el("fomc-value");
    output.textContent=reading(r.value);
    output.style.color=r.value>0?hawk:r.value<0?dove:ink;
    el("fomc-counts").textContent=r.h+" hawkish · "+r.d+" dovish";
    const link=el("fomc-source");
    link.href=r.source;
    link.textContent=date(r.meeting)+(statements?" statement ↗":" meeting ↗");
    if (statements && r.meeting!==r.release) link.textContent=date(r.meeting)+" meeting ↗";
    const notice=el("fomc-unavailable");
    notice.hidden=!command.meeting || command.meeting===r.meeting;
    notice.textContent=notice.hidden?"":"No matching release in this range. Showing the "+date(r.meeting)+" meeting.";
    const body=el("fomc-pairs");
    body.replaceChildren();
    body.closest("table").hidden=r.value===null;
    el("fomc-no-matches").hidden=r.value!==null;
    for(const [term,modifier,count] of r.pairs) {
      const tr=body.insertRow();
      for(const v of [term,modifier,count>0?count:"",count<0?-count:""])tr.insertCell().textContent=v;
    }
    el("chart").setAttribute("aria-label",model.title+". "+date(r.release)+". "+output.textContent+". "+el("fomc-counts").textContent);
  };
  function pick(i) {
    if(!rows[i] || i===model.index) return;
    model.index=i;
    command.meeting=undefined;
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
