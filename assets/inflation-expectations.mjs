// Column order is also the SF Fed palette index. Leave gaps in the survey
// history intact, including before the NY Fed started asking about year five.
const sources=["Michigan","NY Fed","Cleveland Fed","SPF CPI","SPF PCE","Treasury"];
const horizons=[
  ["mich_1","ny_1","cleveland_1","spf_cpi_1",null,"market_1"],
  ["mich_5_10","ny_5","cleveland_5","spf_cpi_5","spf_pce_5","market_5"],
  [null,null,"cleveland_10","spf_cpi_10","spf_pce_10","market_10"]
];
const other={
  ny_3:"NY Fed · Year 3 only",market_5_5:"Treasury · Years 6–10",
  spf_cpi_5_5:"SPF CPI · Years 6–10",spf_pce_5_5:"SPF PCE · Years 6–10",
  bie:"Atlanta Fed · Firms’ own costs, 1 year"
};
const history=horizons.flat().filter(Boolean);
export const expectationIds=[...history,...Object.keys(other)].map(id=>"exp_"+id);

export function expectationModel(command,snapshot) {
  const series=new Map(snapshot.series.map(s=>[s.id,s]));
  const values=id=>series.get("exp_"+id)?.rates?.reported;
  // Use SPF survey months and wait for all monthly sources to reach a
  // survey month before offering it. Never carry a quote across months.
  const through=history.map(id=>values(id)?.findLastIndex(Number.isFinite) ?? -1);
  const dates=snapshot.dates.slice(0,Math.min(...through)+1)
    .filter((_,i)=>Number.isFinite(values("spf_cpi_1")[i])).reverse();
  if (!dates.length) throw Error("No survey months are available for comparison yet.");
  const date=command.end || dates[0], t=snapshot.dates.indexOf(date);
  if (!dates.includes(date)) throw Error("Choose an available survey month for inflation expectations.");
  const read=id=>Number.isFinite(values(id)?.[t]) ? values(id)[t] : null;
  // Only the current SPF summary has the median over the next four quarters.
  // exp_spf_pce_next is a single quarter annualized and cannot fill this slot.
  const survey=snapshot.spf_inflation;
  const surveyDate=survey?.survey?.replace(/^(\d{4}) Q([1-4])$/,(_,year,q)=>year+"-"+["","02","05","08","11"][q]);
  const pce=surveyDate===date ? survey.pce?.[1]?.estimate : null;
  const groups=horizons.map((row,g)=>({
    label:["1 year","5 years","10 years"][g],
    bars:row.flatMap((id,index)=>{
      if (!id && g===2) return [];
      const exception=g===1 && index<2;
      const horizon=id==="mich_5_10" ? "Next 5–10 years" : id==="ny_5" ? "Fifth year only" :
        index===3 || index===4 ? ["Next 4 quarters","Current and next 4 calendar years","Current and next 9 calendar years"][g] :
        ["Next year","Next 5 years","Next 10 years"][g];
      return [{index,label:sources[index]+(exception?"*":""),horizon,
        value:id ? read(id) : Number.isFinite(pce) ? pce : null}];
    })
  }));
  const extra=Object.entries(other).map(([id,label])=>({label,value:read(id)}));
  const missing=groups.some(g=>g.bars.some(b=>b.value===null));
  return {kind:"expectations",title:"Inflation expectations",subtitle:"Annual rate (%)",
    referenceIds:expectationIds,date,dates,groups,extra,
    note:"* Michigan asks about the next 5–10 years. NY Fed asks about the fifth year alone."+
      (missing?" A dash means no reading is available.":""),
    source:"University of Michigan, New York Fed, Cleveland Fed, Philadelphia Fed SPF and U.S. Treasury"};
}

export function expectationRows(model) {
  return [["Survey month","Group","Source","Horizon","Annual rate (%)"],
    ...model.groups.flatMap(g=>g.bars.map(b=>[model.date,g.label,sources[b.index],b.horizon,b.value??""]))];
}

// Keep real Chart.js bars for touch, hover and exports. On small screens
// each horizon gets its own row, with a common scale across all three.
export function expectationConfig(model,exporting,palette) {
  const bars=model.groups.flatMap(g=>g.bars);
  const values=bars.map(b=>b.value), colors=bars.map(b=>palette[b.index]);
  const floor=Math.min(0,Math.floor(Math.min(...values.filter(Number.isFinite))));
  const ceiling=Math.max(1,Math.ceil(Math.max(...values.filter(Number.isFinite))));
  const step=Math.max(1,Math.ceil((ceiling-floor)/6));
  const k=exporting?2:1, ink="#122f49", rule="#d7e4f0";
  let focus=null, layout;
  const panels={
    id:"expectationPanels",
    afterDatasetsUpdate(chart) {
      const w=chart.width/k, h=chart.height/k;
      const phone=!exporting && matchMedia("(max-width: 700px)").matches;
      const angle=!phone && w<1000;
      const left=phone?0:36, gap=phone?0:Math.min(w*.032,40);
      const pitch=(w-left-gap*2)/bars.length;
      const height=phone?h/3:h;
      const objects=chart.getDatasetMeta(0).data;
      let j=0;
      const groups=model.groups.map(({label,bars},i)=>{
        const top=phone?height*i:0;
        const bottom=top+height-(phone?42:angle?84:50);
        // Keep negative value labels clear of the source names below them.
        const low=bottom-(floor<0?(phone?15:20):0);
        const y=v=>low-(low-top-(phone?38:54))*(v-floor)/(ceiling-floor);
        const dx=phone?w/bars.length:pitch;
        const start=phone?0:left+j*dx+i*gap;
        const points=bars.map((b,column)=>{
          const x=start+(column+.5)*dx;
          const bar=objects[j++];
          const v=y(b.value??0);
          Object.assign(bar,{x:x*k,y:v*k,base:y(0)*k,width:dx*.79*k,height:Math.abs(y(0)-v)*k});
          return {b,x,v,dx};
        });
        return {label,top,bottom,y,start,center:start+bars.length*dx/2,points};
      });
      layout={phone,angle,w,h,left,gap,groups};
    },
    beforeDestroy(chart) {
      chart.canvas.style.cursor="";
    },
    beforeDatasetsDraw({ctx}) {
      const {phone,w,left,gap,groups}=layout;
      ctx.save();
      ctx.scale(k,k);
      ctx.textAlign="center";
      for (const [i,g] of groups.entries()) {
        ctx.fillStyle=ink;
        ctx.font='600 '+(phone?15:18)+'px "Source Sans", sans-serif';
        ctx.fillText(g.label,g.center,g.top+(phone?17:23));
        if (!phone && i) {
          const edge=g.start-gap/2;
          ctx.setLineDash([2,4]);ctx.strokeStyle="#c6d7e9";
          ctx.beginPath();ctx.moveTo(edge,7);ctx.lineTo(edge,g.bottom);ctx.stroke();
          ctx.setLineDash([]);
          continue;
        }
        ctx.font='12px "Source Sans", sans-serif';
        ctx.fillStyle="#536c85";
        for (let v=phone?0:Math.ceil(floor/step)*step;v<=ceiling;v+=step) {
          const y=g.y(v);
          ctx.strokeStyle=v===0?"#afc3d9":rule;
          ctx.beginPath();ctx.moveTo(left,y);ctx.lineTo(w,y);ctx.stroke();
          if (phone) break;
          ctx.fillText(v+"%",left/2,y+4);
        }
      }
      ctx.restore();
    },
    afterDatasetsDraw({ctx}) {
      const {phone,angle,groups}=layout;
      ctx.save();
      ctx.scale(k,k);
      ctx.fillStyle=ink;
      ctx.textAlign="center";
      for (const g of groups) for (const {b,x,v,dx} of g.points) {
        const size=phone ? (dx<51?11:12) : angle?13:Math.min(16,dx*.235);
        ctx.font='600 '+(phone?13:angle?14:17)+'px "Source Sans", sans-serif';
        const value=b.value===null?"—":b.value.toFixed(1).replace(/^-0\.0$/,"0.0");
        ctx.fillText(value,x,v+(b.value<0?(phone?12:16):-6),dx-2);
        ctx.save();
        ctx.translate(x,g.bottom+(angle?16:phone?15:20));
        ctx.font=(focus===b.index?"600 ":"")+size+'px "Source Sans", sans-serif';
        if (angle) {
          ctx.rotate(-Math.PI/4);
          ctx.textAlign="right";
          ctx.fillText(b.label,0,0);
        } else {
          const label=dx<50 ? b.label.replace("Michigan","Mich.").replace("Cleveland","Cleve.").replace("Treasury","Treas.") : b.label;
          label.split(" ").forEach((line,j)=>ctx.fillText(line,0,j*(size+1),dx-2));
        }
        ctx.restore();
      }
      ctx.restore();
    }
  };
  function labelAt({x,y}) {
    for (const g of layout.groups) {
      if (y<g.bottom || y>=g.top+layout.h/(layout.phone?3:1)) continue;
      const hitX=layout.angle ? x+Math.max(0,y-g.bottom-16) : x;
      const hit=g.points.find(p=>Math.abs(p.x-hitX)<p.dx/2);
      if (hit) return hit.b.index;
    }
  }
  return {
    type:"bar",plugins:[panels],
    data:{labels:bars.map(b=>b.label),datasets:[{data:values,backgroundColor:colors,hoverBackgroundColor:colors,borderWidth:0}]},
    options:{responsive:!exporting,maintainAspectRatio:false,animation:false,
      scales:{x:{display:false},y:{display:false,min:floor,max:ceiling}},
      interaction:{mode:"nearest",intersect:true},
      onHover:(event,_,chart)=>{chart.canvas.style.cursor=labelAt(event)!=null?"pointer":"";},
      onClick(event,_,chart) {
        const index=labelAt(event);
        if (index==null) return;
        focus=focus===index?null:index;
        chart.data.datasets[0].backgroundColor=colors.map((c,i)=>focus==null || bars[i].index===focus ? c : c+"48");
        chart.update("none");
      },
      plugins:{legend:{display:false},briefingLabels:{enabled:false},
        tooltip:{displayColors:false,callbacks:{
          title:([p])=>sources[bars[p.dataIndex].index]+" · "+p.parsed.y.toFixed(2)+"%",
          label:p=>bars[p.dataIndex].horizon
        }}}
    }
  };
}
