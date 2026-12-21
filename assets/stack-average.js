// Stacked inflation comparisons share the plotted scale, but never add dates or
// fabricated observations to the chart datasets, trend calculations or CSV.
const StackAverage=(()=>{
  const defaults={from:"2016-01",to:"2019-12",enabled:false};
  const months="Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
  const dateLabel=d=>months[Number(d.slice(5))-1]+" "+d.slice(0,4);
  const shortDate=d=>months[Number(d.slice(5))-1]+" ’"+d.slice(2,4);
  const number=value=>Math.abs(value).toFixed(1)==="0.0" ? "0.0" : value.toFixed(1).replace("-","−");
  const get=id=>document.getElementById("stack-"+id);
  function valid(state) {
    const month=/^\d{4}-(0[1-9]|1[0-2])$/;
    return state && typeof state.enabled==="boolean" && month.test(state.from) && month.test(state.to) && state.from<=state.to;
  }

  // Average only common, complete observations at the active rate. Never include
  // the published aggregate line or an overlay in the sum of its components.
  function compare(dates,parts,range,visible,quarterly) {
    const indices=[];
    let first,last,expected=0;
    for (let i=0;i<dates.length;i++) {
      const date=dates[i];
      if (quarterly && Number(date.slice(5))%3) continue;
      const inRange=date>=range.from && date<=range.to;
      if (inRange) expected++;
      if (!parts.every(p=>Number.isFinite(p.history[i]))) continue;
      first??=date;
      last=date;
      if (inRange) indices.push(i);
    }
    const recent=visible.findLastIndex((_,i)=>parts.every(p=>Number.isFinite(p.data[i])));
    const count=indices.length;
    const result={first,last,expected,count};
    if (!count || recent<0) return result;
    result.comparison={
      // The picker can carry an earlier start over from a longer series.
      // Label the bar with the actual endpoints of the common sample.
      from:dates[indices[0]],to:dates[indices.at(-1)],date:visible[recent],count,axis:parts[0].yAxisID,
      rows:parts.map(p=>({
        id:p.seriesId,name:p.directLabel,color:p.color,ink:p.labelInk,
        latest:p.data[recent],
        average:indices.reduce((sum,i)=>sum+p.history[i],0)/count
      }))
    };
    return result;
  }

  function dismiss() {
    get("picker").hidden=true;
    for (const id of ["from","to"]) get(id).setAttribute("aria-expanded","false");
  }
  function controls(state,first,last,change) {
    const box=get("picker"),year=box.querySelector("select");
    const [prev,next]=box.querySelectorAll(".stack-year button");
    const close=side=>{dismiss();get(side).focus({preventScroll:true});};
    function select(side,value) {
      const range={...state,[side]:value};
      if (range.from>range.to) range[side==="from"?"to":"from"]=value;
      close(side);
      change(range);
    }
    function open(side,y) {
      const low=Number(first.slice(0,4)),high=Number(last.slice(0,4));
      y=Math.min(high,Math.max(low,y));
      const opener=get(side);
      dismiss();
      opener.setAttribute("aria-expanded","true");
      box.hidden=false;
      box.setAttribute("aria-label",side==="from"?"Start of average":"End of average");
      box.style.left="0px";
      const rect=box.getBoundingClientRect();
      box.style.left=Math.min(innerWidth-8-rect.right,Math.max(8-rect.left,opener.offsetLeft+opener.offsetWidth/2-rect.width/2))+"px";
      year.replaceChildren();
      for(let i=high;i>=low;i--) year.add(new Option(i,i,false,i===y));
      prev.disabled=y<=low;next.disabled=y>=high;
      prev.onclick=()=>open(side,y-1);
      next.onclick=()=>open(side,y+1);
      year.onchange=()=>open(side,Number(year.value));
      const group=box.querySelector(".stack-months");
      group.replaceChildren(...months.map((name,i)=>{
        const b=document.createElement("button"),date=y+"-"+String(i+1).padStart(2,"0");
        b.type="button";b.textContent=name;b.dataset.month=date;
        b.disabled=date<first || date>last;
        b.setAttribute("aria-pressed",date===state[side]);
        b.onclick=()=>select(side,date);
        return b;
      }));
      get("reset").onclick=()=>{close(side);change({...defaults,enabled:true});};
      box.onkeydown=e=>{
        if (e.key==="Escape") {e.preventDefault();e.stopPropagation();close(side);}
      };
    }
    for (const side of ["from","to"]) {
      const b=get(side);
      b.textContent=dateLabel(state[side]);
      b.setAttribute("aria-label",(side==="from"?"Average from ":"Average through ")+b.textContent);
      b.disabled=!first;
      b.onclick=()=>{
        if (b.getAttribute("aria-expanded")==="true") return dismiss();
        open(side,Number(state[side].slice(0,4)));
        year.focus({preventScroll:true});
      };
    }
  }

  function sync(host,preference,change,input) {
    const block=get("average"),toggle=get("show"),dates=get("dates"),notice=get("notice");
    get("readings").hidden=true;
    get("readings").replaceChildren();
    dismiss();
    block.hidden=!host;
    if (!host) return;
    if (block.parentNode!==host) host.append(block);
    if (!toggle.onchange) {
      document.addEventListener("pointerdown",e=>{if (!dates.contains(e.target)) dismiss();});
      dates.addEventListener("focusout",e=>{if (e.relatedTarget && !dates.contains(e.relatedTarget)) dismiss();});
    }
    const state=valid(preference)?preference:defaults;
    toggle.checked=state.enabled;
    dates.hidden=!state.enabled;
    toggle.onchange=()=>change({...state,enabled:toggle.checked});
    notice.hidden=true;
    if (!state.enabled) return;
    const {dates:all,parts,labels,quarterly,bounds}=input();
    const {first,last,count,expected,comparison}=compare(all,parts,state,labels,quarterly);
    controls(state,first,last,change);
    // A fixed chart scale is a deliberate zoom. Keep both sets of readings in range.
    if (comparison && bounds && ["latest","average"].some(key=>{
      const {min,max}=limits(comparison,key);
      return min<bounds.min || max>bounds.max;
    })) {
      notice.textContent="Widen the y-axis range to compare the latest values and the average.";
      notice.hidden=false;
      return;
    }
    const unit=quarterly?"quarters":"months";
    notice.textContent=!count ? "No complete "+unit+" in this period. Choose different dates." :
      !comparison ? "No complete stack in the displayed range." :
      count<expected ? "Average uses "+count+" of "+expected+" "+unit+" with complete data." : "";
    notice.hidden=!notice.textContent;
    return comparison;
  }

  // Fit adjacent labels to the closest ordered positions with enough space
  // between them. Zero, small and negative slices can all share the baseline.
  function spread(points,gap,top,bottom) {
    points.sort((a,b)=>a.y-b.y);
    const blocks=[];
    points.forEach((p,i)=>{
      blocks.push({sum:p.y-i*gap,n:1});
      while(blocks.length>1){
        const a=blocks.at(-2),b=blocks.at(-1);
        if(a.sum/a.n<=b.sum/b.n) break;
        a.sum+=b.sum;a.n+=b.n;blocks.pop();
      }
    });
    let i=0;
    for(const block of blocks){
      const start=Math.max(top,Math.min(bottom-(points.length-1)*gap,block.sum/block.n));
      for(let k=0;k<block.n;k++,i++) points[i].labelY=start+i*gap;
    }
    return points;
  }

  function limits(model,key) {
    let min=0,max=0;
    for(const row of model.rows) {
      if(row[key]<0) min+=row[key];else max+=row[key];
    }
    return {min,max};
  }
  const rowHeight=44;
  const labelFont='500 14px "Source Sans", sans-serif';
  const reading=row=>row.name+" "+number(row.latest);
  function dimensions(chart,model) {
    const k=chart.options.responsive===false?2.15:1;
    const w=chart.width/k,small=k===1 && w<640;
    if(small) {
      // Leave 32px of space after the plot and use the rest for history.
      return {k,small,bw:30,edge:30,width:77};
    }
    const {ctx}=chart;
    ctx.save();
    ctx.font=labelFont;
    // Breadth labels end in a percentage. Give their readings a separate
    // numeric column so even the longest label has room before the value.
    const bands=model.rows.every(r=>r.id.startsWith("bands_"));
    const widest=label=>Math.max(...model.rows.map(r=>ctx.measureText(label(r)).width));
    const names=Math.ceil(bands?widest(r=>r.name)+12+widest(r=>number(r.latest)):widest(reading));
    ctx.restore();
    // Only the average is an extra bar. Reserve its value labels on the far right.
    const bw=32,edge=52+bw/2;
    return {k,small,bw,edge,bands,names,width:Math.ceil((edge+bw/2+names+40)*k)};
  }

  function periodLabel(model,small) {
    const full=model.from.endsWith("-01") && model.to.endsWith("-12");
    const start=model.from.slice(0,4),end=model.to.slice(0,4);
    if(full || model.from===model.to) {
      const period=full?start+(start===end?"":"–"+end.slice(2)):shortDate(model.from);
      return small?[period,"avg."]:[period+" avg."];
    }
    return small?[shortDate(model.from)+"–",shortDate(model.to)+" avg."]:
      [shortDate(model.from)+"–"+shortDate(model.to),"avg."];
  }

  function drawComparison(chart,model) {
    const {ctx,chartArea}=chart,scale=chart.scales[model.axis];
    const {k,small,bw,edge,bands,names}=dimensions(chart,model);
    const w=chart.width/k,top=chartArea.top/k,bottom=chartArea.bottom/k;
    const right=chartArea.right/k,avg=w-edge;
    const pixel=v=>scale.getPixelForValue(v)/k;
    const focus=chart.$stackFocus;
    const boxes=[];
    const recent=chart.data.labels.indexOf(model.date);
    // Anchor to the actual bar elements, including reordered and negative slices.
    const bars=new Map();
    chart.data.datasets.forEach((d,i)=>{
      if(d.stack==="contributions") bars.set(d.seriesId,chart.getDatasetMeta(i).data);
    });
    const latest=[],average=[];
    let positive=0,negative=0;
    for (const [i,row] of model.rows.entries()) {
      const bar=bars.get(row.id)[recent];
      const v=row.average,start=v<0?negative:positive;
      if(v<0) negative+=v;else positive+=v;
      const part=(value,y)=>{
        const color=model.signColors ? value>0?"#1974b8":value<0?"#cb553b":"#8595a0" : row.color;
        const ink=(!model.signColors && row.ink) || SFFedFormat.labelColor(color);
        return {i,row,y,color,ink};
      };
      latest.push({...part(row.latest,(bar.base+bar.y)/(2*k)),x:(bar.x+bar.width/2)/k});
      const y1=pixel(start),y2=pixel(start+v);
      average.push({...part(v,(y1+y2)/2),height:Math.abs(y1-y2)});
    }
    ctx.save();
    ctx.scale(k,k);
    ctx.textBaseline="middle";
    const text=(label,x,y,size,color,align="center",max=200)=>{
      ctx.font=size===14?labelFont:"500 "+size+'px "Source Sans", sans-serif';
      ctx.textAlign=align;
      ctx.fillStyle=color;
      ctx.fillText(label,x,y,max);
    };
    const line=(x,y,x2,y2,color)=>{
      ctx.beginPath();ctx.strokeStyle=color;ctx.lineWidth=1;
      ctx.moveTo(x,y);ctx.lineTo(x2,y2);ctx.stroke();
    };
    const emphasis=i=>{ctx.globalAlpha=focus==null || focus===i?1:.26;};
    if (!model.hideGrid) line(avg-bw/2-4,pixel(0),avg+bw/2+4,pixel(0),"#b1bdc4");
    for (const p of average) {
      emphasis(p.i);
      ctx.fillStyle=p.color;
      ctx.fillRect(avg-bw/2,p.y-p.height/2,bw,p.height);
    }
    const color="#173952";
    const gap=Math.min(20,(bottom-top)/model.rows.length);
    if (small) {
      ctx.globalAlpha=1;
      const current=chart.scales.x.getPixelForValue(recent);
      // Keep the small total clear of adjacent, sometimes taller, monthly bars.
      let high=pixel(0);
      for(const data of bars.values()) {
        for(let j=recent;j>=0 && data[j].x>=current-36;j--) {
          if(!data[j].skip) high=Math.min(high,data[j].y);
        }
      }
      const total=key=>number(model.rows.reduce((sum,r)=>sum+r[key],0))+"%";
      text(total("latest"),current+4,Math.max(9,high-12),13,color,"right",40);
      text(total("average"),avg,Math.max(9,pixel(positive)-12),13,color,"center",44);
      // Align the two readings with the last date and the average tick. The
      // numbers live below the x axis, leaving the history its full height.
      const firstY=chart.height-rowHeight*(latest.length-.5);
      latest.sort((a,b)=>a.y-b.y).forEach((p,j)=>{
        const y=firstY+j*rowHeight;
        emphasis(p.i);
        ctx.fillStyle=p.color;
        ctx.fillRect(5,y-5,10,10);
        text(p.row.name,22,y,14,color,"left",Math.max(30,current-49));
        text(number(p.row.latest),current,y,14,color);
        text(number(p.row.average),avg,y,14,color);
        boxes.push({i:p.i,y,height:rowHeight,left:0,width:w});
      });
    } else {
      const labelX=right+16;
      for (const p of spread(latest,gap,top+gap/2,bottom-gap/2)) {
        emphasis(p.i);
        line(p.x,p.y,labelX-4,p.labelY,p.color);
        if (bands) {
          text(p.row.name,labelX,p.labelY,14,p.ink,"left");
          text(number(p.row.latest),labelX+names,p.labelY,14,p.ink,"right");
        } else {
          text(reading(p.row),labelX,p.labelY,14,p.ink,"left",avg-bw/2-labelX-10);
        }
        boxes.push({i:p.i,y:p.labelY,height:gap,left:right,width:avg-bw/2-right});
      }
      for (const p of spread(average,gap,top+gap/2,bottom-gap/2)) {
        emphasis(p.i);
        const label=number(p.row.average);
        ctx.font=labelFont;
        line(avg+bw/2,p.y,w-9-Math.min(38,ctx.measureText(label).width),p.labelY,p.color);
        text(label,w-4,p.labelY,14,p.ink,"right",38);
      }
    }
    ctx.globalAlpha=1;
    const labels=periodLabel(model,small);
    labels.forEach((label,i)=>text(label,avg,bottom+17+i*14,small?12:14,"#425a6e","center",edge*2-2));
    ctx.restore();
    if(k===1) renderButtons(chart,model,boxes);
  }

  function renderButtons(chart,model,boxes) {
    const root=get("readings");
    root.hidden=false;
    // The visual order changes when a contribution crosses zero. Keep DOM
    // controls indexed by the original row so every label has the right target.
    for(const box of boxes.sort((a,b)=>a.i-b.i)) {
      const row=model.rows[box.i];
      let button=root.children[box.i];
      if(!button) {
        button=document.createElement("button");
        button.type="button";
        button.title=row.name+" · "+dateLabel(model.date)+" "+number(row.latest)+
          " pp · "+dateLabel(model.from)+" – "+dateLabel(model.to)+" average "+number(row.average)+" pp";
        button.setAttribute("aria-label",button.title);
        button.onclick=()=>{
          chart.$stackFocus=chart.$stackFocus===box.i?null:box.i;
          chart.draw();
        };
        root.append(button);
      }
      button.setAttribute("aria-pressed",chart.$stackFocus===box.i);
      Object.assign(button.style,{left:box.left+"px",top:(box.y-box.height/2)+"px",height:box.height+"px",width:box.width+"px"});
    }
  }
  const plugin={
    id:"stackAverage",
    beforeLayout(chart) {
      const model=chart.data.stackAverage;
      if (!model) return;
      if (chart.$currentStack!==model) {
        chart.$stackFocus=null;
        chart.$currentStack=model;
      }
      const {k,small,width}=dimensions(chart,model);
      const rows=small?rowHeight*model.rows.length:0;
      if (k===1) chart.canvas.parentElement.style.setProperty("--stack-rows",rows+"px");
      chart.options.layout.padding={right:width,top:small?21:8*k,bottom:rows+(periodLabel(model,small).length===2?17:4)*k};
      const ticks=chart.options.scales.x.ticks;
      ticks.maxTicksLimit=Math.max(2,Math.min(8,Math.floor((chart.width-width-44*k)/(k*(small?61:83)))));
    },
    afterBuildTicks(chart,{scale}) {
      const model=chart.data.stackAverage;
      if(!model || scale.id!=="x") return;
      // Keep the last complete month visible, even when auto-skip would omit it.
      const last=chart.data.labels.indexOf(model.date);
      const count=Math.min(last+1,scale.options.ticks.maxTicksLimit);
      scale.ticks=Array.from({length:count},(_,i)=>({value:Math.round(i*last/Math.max(1,count-1))}));
    },
    afterDataLimits(chart,{scale}) {
      const model=chart.data.stackAverage;
      if (!model || model.axis!==scale.id) return;
      const a=limits(model,"average"),b=limits(model,"latest");
      if(scale.options.min==null) scale.min=Math.min(scale.min,a.min,b.min);
      if(scale.options.max==null) scale.max=Math.max(scale.max,a.max,b.max);
    },
    afterDatasetsDraw(chart) {
      const model=chart.data.stackAverage;
      if (!model) return;
      drawComparison(chart,model);
    }
  };
  return {valid,compare,sync,plugin};
})();
