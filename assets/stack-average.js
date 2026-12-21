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
        id:p.seriesId,name:p.directLabel,color:p.color,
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
    // A fixed chart scale is a deliberate zoom. The side stacks have their own
    // drawing area, so Chart.js cannot clip them to the historical plot for us.
    if (comparison && bounds && ["latest","average"].some(key=>{
      const {min,max}=limits(comparison,key);
      return min<bounds.min || max>bounds.max;
    })) {
      notice.textContent="Widen the y-axis range to show both comparison bars.";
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

  function ink(hex) {
    if(!/^#[0-9a-f]{6}$/i.test(hex)) return "#102e49";
    const [r,g,b]=hex.slice(1).match(/../g).map(s=>{
      const c=parseInt(s,16)/255;
      return c<=.04045?c/12.92:((c+.055)/1.055)**2.4;
    });
    return .2126*r+.7152*g+.0722*b<.22?"white":"#11283e";
  }
  function brief(name,small) {
    if(!small) return name;
    return name.replace("Above ",">").replace("Below ","<")
      .replace("Food and energy","Food & energy").replace("Motor vehicle","Vehicle")
      .replace("Core nondurables","Core nondur.").replace("Nondurables","Nondur.")
      .replace("Other services","Other svcs.").replace("Food & lodging","Food & lodg.");
  }
  function limits(model,key) {
    let min=0,max=0;
    for(const row of model.rows) {
      if(row[key]<0) min+=row[key];else max+=row[key];
    }
    return {min,max};
  }
  function dimensions(chart,model) {
    const k=chart.options.responsive===false?2.15:1;
    const w=chart.width/k,small=w<640,narrow=w<355;
    const font=small?11.5:14,bw=small?(narrow?23:28):52;
    const {ctx}=chart;
    ctx.save();
    ctx.font=font+'px "Source Sans", sans-serif';
    const widest=Math.max(...model.rows.map(row=>ctx.measureText(brief(row.name,small)).width));
    ctx.restore();
    const names=Math.min(small?67:127,Math.ceil(widest)+4);
    const gap=small?(narrow?55:62):106;
    const edge=names+(small?13:25)+bw/2;
    return {k,small,font,bw,names,gap,edge,width:Math.ceil((edge+gap+(small?(narrow?42:48):66))*k)};
  }
  function drawComparison(chart,model) {
    const {ctx,chartArea}=chart,scale=chart.scales[model.axis];
    const {k,small,font,bw,names,gap,edge,width}=dimensions(chart,model);
    const w=chart.width/k,top=chartArea.top/k,bottom=chartArea.bottom/k;
    const left=w-width/k,avg=w-edge,latest=avg-gap;
    const pixel=v=>scale.getPixelForValue(v)/k;
    const readingSize=small?11.4:13.5;
    const focus=chart.$stackFocus;
    ctx.save();
    ctx.scale(k,k);
    ctx.textBaseline="middle";
    const text=(label,x,y,size,color="#153451",weight=550,align="center",max=200,outline=false)=>{
      ctx.font=weight+" "+size+'px "Source Sans", sans-serif';
      ctx.textAlign=align;
      if(outline) {
        ctx.lineWidth=3;ctx.lineJoin="round";ctx.strokeStyle="#fff";
        ctx.strokeText(label,x,y,max);
      }
      ctx.fillStyle=color;
      ctx.fillText(label,x,y,max);
    };
    const line=(x,y,x2,y2,color,curve=false)=>{
      ctx.beginPath();ctx.strokeStyle=color;ctx.lineWidth=1;
      ctx.moveTo(x,y);
      const mid=(x+x2)/2;
      if(curve) ctx.bezierCurveTo(mid,y,mid,y2,x2,y2);
      else ctx.lineTo(x2,y2);
      ctx.stroke();
    };
    if (!model.hideGrid) for(const t of scale.ticks){
      const y=pixel(t.value);
      line(left,y,w,y,t.value===0?"#b1bdc4":"#e5ecf1");
    }
    ctx.setLineDash([3,5]);line(left,top,left,bottom,"#bacbd9");ctx.setLineDash([]);
    const boxes=[];
    for(const [key,x] of [["latest",latest],["average",avg]]) {
      let positive=0,negative=0;
      const points=model.rows.map((row,i)=>{
        const v=row[key],start=v<0?negative:positive;
        if(v<0) negative+=v;else positive+=v;
        const y1=pixel(start),y2=pixel(start+v);
        const color=model.signColors ? v>0?"#1974b8":v<0?"#cb553b":"#8595a0" : row.color;
        return {y:(y1+y2)/2,height:Math.abs(y1-y2),v,i,row,color};
      });
      const smallPieces=[];
      for(const p of points) {
        ctx.globalAlpha=focus==null || focus===p.i?1:.22;
        ctx.fillStyle=p.color;
        ctx.fillRect(x-bw/2,p.y-p.height/2,bw,p.height);
        if(p.height>=readingSize) {
          text(number(p.v),x,p.y,readingSize,ink(p.color),610,"center",bw-2);
        } else smallPieces.push(p);
      }
      ctx.globalAlpha=1;
      for(const p of spread(smallPieces,readingSize+2,top+7,bottom-6)){
        ctx.globalAlpha=focus==null || focus===p.i?1:.36;
        const right=x-bw/2;
        line(right,p.y,right-(small?4:7),p.labelY,p.color);
        text(number(p.v),right-(small?5:8),p.labelY,readingSize,"#112f48",530,"right",small?24:36,true);
      }
      ctx.globalAlpha=1;
      const total=focus==null?positive+negative:model.rows[focus][key];
      const netY=Math.max(top-(small?10:13),pixel(positive)-(small?12:17));
      text(number(total),x,netY,small?16:21,"#112f48",630,"center",gap-12,true);
      if(key==="average") {
        const space=small?16:20;
        for(const p of spread(points,space,top+space/2,bottom-space/2)){
          ctx.globalAlpha=focus==null || focus===p.i?1:.42;
          line(x+bw/2,p.y,w-names-3,p.labelY,p.color,true);
          text(brief(p.row.name,small),w-names,p.labelY,font,"#25445e",focus===p.i?650:460,"left",names-2,true);
          boxes.push({i:p.i,y:p.labelY*k,height:space*k,left:(x+bw/2)*k});
        }
        ctx.globalAlpha=1;
      }
    }
    const y=bottom+(small?15:18);
    const full=model.from.endsWith("-01") && model.to.endsWith("-12");
    const same=model.from===model.to;
    const years=model.from.slice(0,4)+(model.from.slice(0,4)===model.to.slice(0,4)?"":"–"+model.to.slice(2,4));
    const period=full?years:same?shortDate(model.from):shortDate(model.from)+"–"+shortDate(model.to);
    text((small?shortDate:dateLabel)(model.date),latest,y,font,"#23445f",550,"center",gap-3);
    if (small || (!full && !same)) {
      text(small&&!full&&!same?shortDate(model.from)+"–":period,avg,y,font,"#23445f",550,"center",gap+3);
      text((small&&!full&&!same?shortDate(model.to)+" ":"")+"avg.",avg,y+font+1,font-1,"#58718b",480,"center",gap+6);
    } else text(period+" avg.",avg,y,font,"#23445f",550,"center",gap);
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
      Object.assign(button.style,{left:box.left+"px",top:(box.y-box.height/2)+"px",height:box.height+"px"});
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
      chart.options.layout.padding={right:width,top:22*k,bottom:small?13:10*k};
      const ticks=chart.options.scales.x.ticks;
      ticks.maxTicksLimit=Math.max(2,Math.min(8,Math.floor((chart.width-width-44*k)/(k*(small?61:83)))));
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
