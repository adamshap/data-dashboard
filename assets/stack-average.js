// Stacked inflation comparisons share the plotted scale, but never add dates or
// fabricated observations to the chart datasets, trend calculations or CSV.
const StackAverage=(()=>{
  const defaults={from:"2016-01",to:"2019-12",enabled:false};
  const months="Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
  const dateLabel=(d,quarterly=false)=>(quarterly?"Q"+Math.ceil(Number(d.slice(5))/3):months[Number(d.slice(5))-1])+" "+d.slice(0,4);
  const quarterStart=d=>d.slice(0,5)+String(Number(d.slice(5))-2).padStart(2,"0");
  const shortDate=d=>months[Number(d.slice(5))-1]+" ’"+d.slice(2,4);
  const number=(value,row)=>row.monthlyGrowth ? format(value,"monthly").replace("-","−") :
    Math.abs(value).toFixed(1)==="0.0" ? "0.0" : value.toFixed(1).replace("-","−");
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
      from:dates[indices[0]],to:dates[indices.at(-1)],date:visible[recent],count,quarterly,axis:parts[0].yAxisID,
      rows:parts.map(p=>({
        id:p.seriesId,name:p.directLabel,color:p.color,ink:p.labelInk,monthlyGrowth:p.monthlyGrowth,
        latest:p.data[recent],
        average:indices.reduce((sum,i)=>sum+p.history[i],0)/count
      }))
    };
    return result;
  }

  function controls(state,first,last,change,dates,quarterly) {
    const panel=get("picker");
    // Only quarter ends enter the average. Keep the underlying range in months
    // so a switch back to monthly data covers the whole selected quarter.
    if (quarterly) dates=dates.filter(date=>Number(date.slice(5))%3===0);
    // A monthly selection can end before its first quarter end. Show the
    // actual months until the user chooses a quarter, without changing the sample.
    const partial=quarterly && !dates.some(d=>d>=state.from && d<=state.to);
    get("reset").onclick=()=>{
      closeDateRange(true);
      change({...defaults,enabled:true});
    };
    for (const side of ["from","to"]) {
      const b=get(side),start=side==="from";
      const current=quarterly && !partial ? (start ? dates.find(d=>d>=state.from) : dates.findLast(d=>d<=state.to)) : state[side];
      b.textContent=dateLabel(current,quarterly && !partial);
      b.setAttribute("aria-label",(start?"Average from ":"Average through ")+b.textContent);
      // Switching indexes can leave the other endpoint outside this history.
      const available=dates.filter(date=>date>=first && date<=last &&
        (start ? (partial ? quarterStart(date) : date)<=state.to : date>=state.from));
      b.disabled=!available.length;
      b.onclick=()=>{
        // Allow either picker to complete a partial quarter explicitly. A
        // clipped history should open at the nearest available year.
        const focus=current<available[0] ? available[0].slice(0,4) :
          current>available.at(-1) ? available.at(-1).slice(0,4) : current;
        // A highlighted quarter can hide an exact monthly bound. Only an
        // explicit selection should move that bound to the quarter boundary.
        const allowReselect=quarterly && !partial && (start ? quarterStart(current) : current)!==state[side];
        openMonthPicker(b,start?"start":"end",available,focus,date=>{
          if (quarterly && start)
            change({...state,from:quarterStart(date),to:date>state.to ? date : state.to});
          else change({...state,[side]:date});
        },panel,quarterly,allowReselect);
        panel.setAttribute("aria-label",start?"Start of average":"End of average");
      };
    }
  }

  function sync(eligible,preference,change,input) {
    const block=get("average"),toggle=get("show"),dates=get("dates"),notice=get("notice");
    get("readings").hidden=true;
    get("readings").replaceChildren();
    if (!get("picker").hidden) closeDateRange();
    block.hidden=!eligible;
    if (!eligible) {
      toggle.checked=false;
      return;
    }
    const state=valid(preference)?preference:defaults;
    toggle.checked=state.enabled;
    dates.hidden=!state.enabled;
    toggle.onchange=()=>change({...state,enabled:toggle.checked});
    notice.hidden=true;
    if (!state.enabled) return;
    const {dates:all,parts,labels,quarterly,bounds,coverageNotice,subtotal}=input();
    const {first,last,count,expected,comparison}=compare(all,parts,state,labels,quarterly);
    controls(state,first,last,change,all,quarterly);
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
    notice.textContent=state.to<first ? "Average data start in "+dateLabel(first,quarterly)+". Choose a later end date." :
      state.from>last ? "Average data end in "+dateLabel(last,quarterly)+". Choose an earlier start date." :
      !count ? "No complete "+unit+" in this period. Choose different dates." :
      !comparison && !coverageNotice ? "No complete stack in the displayed range." :
      count<expected ? "Average uses "+count+" of "+expected+" "+unit+" with complete data." : "";
    if (comparison && subtotal) {
      comparison.subtotal=true;
      notice.textContent=("Totals cover the selected categories only. "+notice.textContent).trim();
    }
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
  const rowHeight=44, totalHeight=28;
  const labelFont=size=>'500 '+size+'px "Source Sans", sans-serif';
  const reading=row=>row.name+" "+number(row.latest,row);
  function dimensions(chart,model) {
    const k=chart.options.responsive===false?2.15:1;
    const w=chart.width/k,small=k===1 && w<640;
    const size=chartText.seriesLabelSize || 14;
    if(small) {
      // Leave 32px of space after the plot and use the rest for history.
      return {k,small,size,bw:30,edge:30,width:77};
    }
    const {ctx}=chart;
    ctx.save();
    ctx.font=labelFont(size);
    // Breadth labels end in a percentage. Give their readings a separate
    // numeric column so even the longest label has room before the value.
    const bands=model.rows.every(r=>r.id.startsWith("bands_"));
    const widest=label=>Math.max(...model.rows.map(r=>ctx.measureText(label(r)).width));
    const values=bands ? Math.ceil(widest(r=>number(r.latest,r))) : 0;
    const names=Math.min(Math.floor(w/2),Math.ceil(bands?widest(r=>r.name)+12+values:widest(reading)));
    const valueWidth=Math.max(38,Math.ceil(widest(r=>number(r.average,r))));
    ctx.restore();
    // Only the average is an extra bar. Reserve its value labels on the far right.
    const bw=32,edge=valueWidth+14+bw/2;
    return {k,small,size,bw,edge,bands,names,values,valueWidth,width:Math.ceil((edge+bw/2+names+40)*k)};
  }

  function periodLabel(model,small) {
    const full=model.from.endsWith(model.quarterly?"-03":"-01") && model.to.endsWith("-12");
    const compact=d=>model.quarterly ? "Q"+Number(d.slice(5))/3+" ’"+d.slice(2,4) : shortDate(d);
    const start=model.from.slice(0,4),end=model.to.slice(0,4);
    if(full || model.from===model.to) {
      const period=full?start+(start===end?"":"–"+end.slice(2)):compact(model.from);
      return small?[period,"avg."]:[period+" avg."];
    }
    return small?[compact(model.from)+"–",compact(model.to)+" avg."]:
      [compact(model.from)+"–"+compact(model.to),"avg."];
  }

  function drawComparison(chart,model) {
    const {ctx,chartArea}=chart,scale=chart.scales[model.axis];
    const {k,small,size,bw,edge,bands,names,values,valueWidth}=dimensions(chart,model);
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
      ctx.font=labelFont(size);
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
    const gap=Math.min(Math.max(20,size+6),(bottom-top)/model.rows.length);
    if (small) {
      ctx.globalAlpha=1;
      const current=chart.scales.x.getPixelForValue(recent);
      // A total over a nearby peak looks like that month's value. Put both
      // totals in the same columns as their dates and component readings.
      const firstY=chart.height-rowHeight*(latest.length-.5);
      const totalY=firstY-(rowHeight+totalHeight)/2;
      const total=key=>number(model.rows.reduce((sum,r)=>sum+r[key],0),model.rows[0])+(model.subtotal?" pp":"%");
      text(model.subtotal?"Subtotal":"Total",22,totalY,14,color,"left");
      text(total("latest"),current,totalY,14,color,"center",44);
      text(total("average"),avg,totalY,14,color,"center",44);
      latest.sort((a,b)=>a.y-b.y).forEach((p,j)=>{
        const y=firstY+j*rowHeight;
        emphasis(p.i);
        ctx.fillStyle=p.color;
        ctx.fillRect(5,y-5,10,10);
        text(p.row.name,22,y,size,color,"left",Math.max(30,current-49));
        text(number(p.row.latest,p.row),current,y,size,color,"center",44);
        text(number(p.row.average,p.row),avg,y,size,color,"center",44);
        boxes.push({i:p.i,y,height:rowHeight,left:0,width:w});
      });
    } else {
      const labelX=right+16;
      for (const p of spread(latest,gap,top+gap/2,bottom-gap/2)) {
        emphasis(p.i);
        line(p.x,p.y,labelX-4,p.labelY,p.color);
        if (bands) {
          text(p.row.name,labelX,p.labelY,size,p.ink,"left",names-values-12);
          text(number(p.row.latest,p.row),labelX+names,p.labelY,size,p.ink,"right");
        } else {
          text(reading(p.row),labelX,p.labelY,size,p.ink,"left",avg-bw/2-labelX-10);
        }
        boxes.push({i:p.i,y:p.labelY,height:gap,left:right,width:avg-bw/2-right});
      }
      for (const p of spread(average,gap,top+gap/2,bottom-gap/2)) {
        emphasis(p.i);
        const label=number(p.row.average,p.row);
        ctx.font=labelFont(size);
        line(avg+bw/2,p.y,w-9-ctx.measureText(label).width,p.labelY,p.color);
        text(label,w-4,p.labelY,size,p.ink,"right",valueWidth);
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
        button.title=row.name+" · "+dateLabel(model.date,model.quarterly)+" "+number(row.latest,row)+
          " pp · "+dateLabel(model.from,model.quarterly)+" – "+dateLabel(model.to,model.quarterly)+" average "+number(row.average,row)+" pp";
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
      const rows=small?rowHeight*model.rows.length+totalHeight:0;
      if (k===1) chart.canvas.parentElement.style.setProperty("--stack-rows",rows+"px");
      chart.options.layout.padding={right:width,top:(chart.data.legendHeight || 0)+8*k,bottom:rows+(periodLabel(model,small).length===2?17:4)*k};
      const ticks=chart.options.scales.x.ticks;
      ticks.maxTicksLimit=Math.max(2,Math.min(8,Math.floor((chart.width-width-44*k)/(k*(small?61:83)))));
    },
    afterBuildTicks(chart,{scale}) {
      const model=chart.data.stackAverage;
      if(!model || scale.id!=="x") return;
      // Keep the last complete month visible, even when auto-skip would omit it.
      const last=chart.data.labels.indexOf(model.date);
      // Rounded tick indices can leave a one-month gap in a yearly view.
      // Require enough room for the widest label even in that shortest gap.
      const font=scale.options.ticks.font;
      const {ctx}=chart;
      ctx.save();
      ctx.font=font.size+"px "+font.family;
      const spacing=ctx.measureText("Sep 2026").width+font.size*.65;
      ctx.restore();
      const step=Math.max(1,Math.ceil(spacing*(last+1)/Math.max(1,scale.width)));
      const count=Math.min(last+1,scale.options.ticks.maxTicksLimit,Math.max(2,Math.floor(last/step)+1));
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
