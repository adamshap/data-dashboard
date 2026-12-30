(function (root) {
  "use strict";

  const ink="#203942", muted="#49636d", grid="#e4ecee", fitColor="#9d4834";
  const colors=["#216c83","#a94726"];
  const format=value=>{
    const size=Math.abs(value);
    if (size && (size<0.0001 || size>=1e7)) return value.toExponential(2);
    return new Intl.NumberFormat("en",{maximumSignificantDigits:4}).format(value);
  };

  // Give fitted coefficients more precision than tick and tooltip values.
  const coefficient=value=>String(Number(value.toPrecision(6)));
  const maxDegree=10;
  const validDegree=degree=>Number.isInteger(degree) && degree>=1 && degree<=maxDegree;

  function fit(points,degree=1) {
    if (!validDegree(degree)) return null;
    points=points.filter(p=>Number.isFinite(p?.x) && Number.isFinite(p?.y));
    if (degree>1) return fitPolynomial(points,degree);
    if (points.length<3) return null;
    let n=0,mx=0,my=0,xx=0,yy=0,xy=0;
    for (const {x,y} of points) {
      n++;
      const dx=x-mx,dy=y-my;
      mx+=dx/n;
      my+=dy/n;
      xx+=dx*(x-mx);
      yy+=dy*(y-my);
      xy+=dx*(y-my);
    }
    if (!(xx>0)) return null;
    const slope=xy/xx,intercept=my-slope*mx;
    if (!Number.isFinite(slope) || !Number.isFinite(intercept)) return null;
    const r2=yy>0 ? Math.max(0,Math.min(1,xy/xx*(xy/yy))) : null;
    const [min,max]=points.reduce(([lo,hi],point)=>[Math.min(lo,point.x),Math.max(hi,point.x)],[Infinity,-Infinity]);
    // Avoid subtracting two rounded, large terms for tightly spaced x values.
    const centered=Math.abs(mx)>10*(max-min) && slope!==0;
    const predictor=centered ? "(x "+(mx<0?"+":"−")+" "+Math.abs(mx)+")" : "x";
    return {slope,intercept,r2,endpoints:[min,max].map(x=>({x,y:my+slope*(x-mx)})),
      equation:"ŷ = "+coefficient(centered ? my : intercept)+" "+(slope<0?"−":"+")+" "+coefficient(Math.abs(slope))+" × "+predictor,
      statistic:r2===null ? "" : "R² = "+r2.toFixed(3)};
  }

  function fitPolynomial(points,degree) {
    if (new Set(points.map(point=>point.x)).size<=degree) return null;
    const [min,max]=points.reduce(([lo,hi],point)=>[Math.min(lo,point.x),Math.max(hi,point.x)],[Infinity,-Infinity]);
    const scale=(max-min)/2, center=min+scale;
    const t=points.map(point=>(point.x-center)/scale);
    const y=points.map(point=>point.y);
    const dot=(a,b)=>a.reduce((sum,value,index)=>sum+value*b[index],0);
    const basis=[], upper=Array.from({length:degree+1},()=>Array(degree+1).fill(0));

    // Fit in a scaled X coordinate using QR so the powers stay well conditioned.
    for (let power=0;power<=degree;power++) {
      const column=t.map(value=>value**power);
      for (let order=0;order<power;order++) {
        const project=dot(basis[order],column);
        upper[order][power]=project;
        for (let row=0;row<column.length;row++) column[row]-=project*basis[order][row];
      }
      const length=Math.sqrt(dot(column,column));
      if (!(length>1e-10)) return null;
      upper[power][power]=length;
      basis.push(column.map(value=>value/length));
    }
    const coefficients=basis.map(column=>dot(column,y));
    for (let order=degree;order>=0;order--) {
      for (let power=order+1;power<=degree;power++) coefficients[order]-=upper[order][power]*coefficients[power];
      coefficients[order]/=upper[order][order];
    }
    if (!coefficients.every(Number.isFinite)) return null;
    const evaluate=value=>coefficients.reduceRight((sum,coefficient)=>sum*value+coefficient,0);
    const flat=y.every(value=>value===y[0]);
    if (flat) {
      coefficients.fill(0);
      coefficients[0]=y[0];
    }
    const mean=flat ? y[0] : y.reduce((sum,value)=>sum+value,0)/y.length;
    const total=y.reduce((sum,value)=>sum+(value-mean)**2,0);
    const residual=y.reduce((sum,value,index)=>sum+(value-evaluate(t[index]))**2,0);
    const r2=total>0 ? Math.max(0,Math.min(1,1-residual/total)) : null;
    const curve=Array.from({length:121},(_,i)=>{
      const value=i/60-1;
      return {x:i===120 ? max : min+(max-min)*i/120,y:evaluate(value)};
    });
    const superscript="⁰¹²³⁴⁵⁶⁷⁸⁹";
    const terms=coefficients.slice(1).map((coef,index)=>{
      const exponent=index ? String(index+1).replace(/\d/g,digit=>superscript[digit]) : "";
      return (coef<0 ? "−" : "+")+" "+coefficient(Math.abs(coef))+" × t"+exponent;
    });
    // Rounding a large center to six digits can shift the displayed curve
    // by an entire sample window. Preserve the coordinate transformation.
    const rounded=value=>Math.abs(Number(value.toPrecision(6))-value)>scale*1e-6
      ? value : Number(value.toPrecision(6));
    const coordinate="t = (x "+(center<0 ? "+" : "−")+" "+rounded(Math.abs(center))+") / "+rounded(scale);
    return {degree,curve,r2,equation:"ŷ = "+coefficient(coefficients[0])+" "+terms.join(" ")+" · "+coordinate,
      statistic:r2===null ? "" : "R² = "+r2.toFixed(3)};
  }

  function dateLabel(date,cadence) {
    if (!cadence || !/^\d{4}-\d{2}$/.test(date)) return date;
    const year=date.slice(0,4), month=Number(date.slice(5));
    if (cadence==="annual") return year;
    if (cadence==="quarterly") return "Q"+Math.ceil(month/3)+" "+year;
    return "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ")[month-1]+" "+year;
  }

  // Chart.js returns every coincident observation. Combine only identical
  // pairs in the same series, keeping the dates on the transient tooltip item.
  function pairedItem(item,index,items) {
    if (item.dataset.scatterIndex===undefined) return false;
    if (!index) return true;
    const first=items.find(other=>other.dataset===item.dataset &&
      other.raw.x===item.raw.x && other.raw.y===item.raw.y);
    if (first===item) return true;
    (first.dates ||= [first.raw.date]).push(item.raw.date);
    return false;
  }
  function tooltipDates(item) {
    const dates=(item.dates || [item.raw.date]).map(date=>dateLabel(date,item.dataset.cadence));
    if (dates.length>6) return [dates[0]+" – "+dates.at(-1)+" · "+dates.length+" dates"];
    const lines=[];
    for (let i=0;i<dates.length;i+=2) lines.push(dates.slice(i,i+2).join(" · "));
    return lines;
  }
  function wrap(text,limit,measure) {
    const lines=[];
    let line="";
    for (const word of text.split(" ")) {
      if (line && measure(line+" "+word)>limit) {
        lines.push(line);
        line="";
      }
      if (measure(word)>limit) {
        for (const char of word) {
          if (line && measure(line+char)>limit) {
            lines.push(line);
            line="";
          }
          line+=char;
        }
      } else line+=(line?" ":"")+word;
    }
    if (line) lines.push(line);
    return lines;
  }
  function reading(axis,key,value,limit,measure) {
    const full=axis.name || "";
    const name=axis.shortName?.includes("…") && measure(key+"  "+full)<=limit
      ? full : axis.shortName || full;
    const unit=axis.measure || axis.unit || "";
    const number=format(value)+(unit && !unit.startsWith("%")?" ":"")+unit;
    const prefix=key+(name?"  "+name:"");
    const line=prefix+"  "+number;
    if (measure(line)<=limit) return [line];
    return [...wrap(prefix,limit,measure),...wrap(number,limit,measure)];
  }

  const pointLabels={
    id:"scatterPointLabels",
    afterDatasetsDraw(chart) {
      const {ctx,chartArea:area}=chart;
      const size=chart.options.scales.x.ticks.font.size;
      const occupied=[];
      ctx.save();
      ctx.font="600 "+size+"px sans-serif";
      ctx.textBaseline="middle";
      for (const [index,set] of chart.data.datasets.entries()) {
        if (set.scatterIndex===undefined) continue;
        const elements=chart.getDatasetMeta(index).data;
        set.data.forEach((point,i)=>{
          if (!point.label) return;
          const {x,y}=elements[i], pad=size*.3, gap=size*.65;
          // Custom bounds can clip the dot. Don't pin its label to another point at the edge.
          if (!(x>=area.left && x<=area.right && y>=area.top && y<=area.bottom)) return;
          const text=point.label===point.date ? dateLabel(point.date,set.cadence) : point.label;
          const measure=line=>ctx.measureText(line).width;
          const lines=wrap(text,Math.min(size*25,area.width*.65),measure);
          const lineHeight=size*1.2, h=size+2*pad+(lines.length-1)*lineHeight;
          const w=Math.min(area.width,Math.max(...lines.map(measure))+2*pad);
          const places=[[x+gap,y-gap-h],[x+gap,y+gap],[x-gap-w,y-gap-h],[x-gap-w,y+gap]]
            .map(([a,b])=>({x:Math.max(area.left,Math.min(a,area.right-w)),y:Math.max(area.top,Math.min(b,area.bottom-h)),w,h}));
          const free=b=>occupied.every(o=>b.x+b.w<=o.x||o.x+o.w<=b.x||b.y+b.h<=o.y||o.y+o.h<=b.y);
          let box=places.find(free);
          // An outlier can crowd several labels against the same chart edge.
          if (!box) {
            for (const other of occupied) {
              box=[other.y-h-pad,other.y+other.h+pad]
                .filter(top=>top>=area.top && top+h<=area.bottom)
                .map(top=>({...places[0],y:top})).find(free);
              if (box) break;
            }
            box ||= places[0];
          }
          occupied.push(box);
          ctx.strokeStyle=ink;
          ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(Math.max(box.x,Math.min(x,box.x+w)),Math.max(box.y,Math.min(y,box.y+h)));ctx.stroke();
          ctx.fillStyle="rgba(255,255,255,.94)";ctx.fillRect(box.x,box.y,w,h);
          ctx.fillStyle=ink;
          lines.forEach((line,j)=>ctx.fillText(line,box.x+pad,box.y+pad+size/2+j*lineHeight));
        });
      }
      ctx.restore();
    }
  };
  function configuration(model,{width=800,exporting=false}={}) {
    const narrow=width<480, font=exporting?32:narrow?11:13;
    const multiple=model.plots.length>1;
    const measure=plot=>plot.axis.measure || plot.axis.unit || "";
    const separate=multiple && measure(model.plots[0])!==measure(model.plots[1]);
    const axisId=index=>separate && index===1 ? "yRight" : "y";
    const axisLines=text=>{
      const lines=[""];
      const limit=narrow?34:exporting?74:56;
      for (const word of text.split(" ")) {
        if (lines.at(-1) && lines.at(-1).length+word.length+1>limit) lines.push(word);
        else lines[lines.length-1]+=(lines.at(-1)?" ":"")+word;
      }
      return lines;
    };
    const datasets=[];
    for (const [index,plot] of model.plots.entries()) {
      const size=plot.points.length;
      const radius=plot.radius ? plot.radius*(exporting?2.25:1) : exporting ? (size>450?6:9) : size>450 ? 2.6 : narrow ? 3.3 : 4;
      const dotColor=plot.dotColor || plot.color;
      datasets.push({label:plot.axis.name,scatterIndex:index,cadence:model.cadence,yAxisID:axisId(index),
        data:[...plot.points].sort((a,b)=>a.x-b.x),backgroundColor:dotColor+"a3",
        pointBorderWidth:0,pointHoverBackgroundColor:dotColor,pointRadius:radius,pointHoverRadius:radius+3,
        pointHitRadius:7,order:2});
    }
    for (const [index,plot] of model.plots.entries()) {
      if (!plot.regression) continue;
      const color=multiple ? plot.color : fitColor;
      datasets.push({label:plot.axis.name+" regression",yAxisID:axisId(index),data:plot.regression.curve || plot.regression.endpoints,
        type:"line",showLine:true,borderColor:color,borderWidth:exporting?6:2.4,
        borderDash:exporting?[18,11]:[7,5],pointRadius:0,pointHitRadius:0,order:1});
    }
    const extent=axis=>{
      const points=datasets.filter(dataset=>axis==="x" || dataset.yAxisID===axis).flatMap(dataset=>dataset.data);
      if (!points.length) return {};
      const coordinate=axis==="x" ? "x" : "y";
      const [low,high]=points.reduce(([lo,hi],point)=>[Math.min(lo,point[coordinate]),Math.max(hi,point[coordinate])],[Infinity,-Infinity]);
      const pad=(high-low)*.075 || Math.max(.01,Math.abs(low)*.065);
      return {min:low-pad,max:high+pad};
    };
    if (model.equality && model.plots[0].points.length) {
      const x=extent("x"),y=extent("y");
      const endpoints=[Math.min(x.min,y.min),Math.max(x.max,y.max)].map(v=>({x:v,y:v}));
      datasets.push({label:"Equality (y = x)",type:"line",yAxisID:"y",data:endpoints,showLine:true,
        borderColor:muted,borderWidth:exporting?5:2,borderDash:exporting?[12,9]:[5,4],pointRadius:0,pointHitRadius:0,order:3});
    }
    const scale=(text,axis,color=ink)=>{
      const range=extent(axis), span=range.max-range.min;
      const spacing=span/(narrow && axis==="x" ? 4 : 6);
      const power=10**Math.floor(Math.log10(spacing));
      const step=[1,2,2.5,5,10].reduce((best,candidate)=>
        Math.abs(candidate-spacing/power)<Math.abs(best-spacing/power) ? candidate : best)*power;
      return {type:"linear",...range,position:axis==="yRight" ? "right" : axis==="y" ? "left" : "bottom",
        title:{display:Boolean(text),text:axisLines(text),color,
        font:{family:"Source Sans",size:font+1,weight:"600"},padding:{top:axis==="x"?8:3,bottom:axis==="x"?0:7}},
        border:{color:"#a9bac0"},grid:{color:context=>context.tick?.value===0 ? "#ccdadd" : grid,drawTicks:false,drawOnChartArea:axis!=="yRight"},
        ticks:{...(step>0?{stepSize:step}:{}),maxTicksLimit:narrow && axis==="x"?5:8,
          includeBounds:false,padding:7,color:color===ink?muted:color,font:{family:"Source Sans",size:font},callback:value=>format(value)}};
    };
    const [primary,secondary]=model.plots;
    const scales={x:scale(model.x.axis,"x"),y:scale(multiple ? measure(primary) : primary.axis.axis,"y",separate ? primary.color : ink)};
    if (separate) scales.yRight=scale(measure(secondary),"yRight",secondary.color);
    return {type:"scatter",plugins:[pointLabels],data:{datasets},options:{responsive:!exporting,maintainAspectRatio:false,
      ...(exporting?{devicePixelRatio:1}:{}),animation:false,parsing:false,
      layout:{padding:exporting?{top:9,right:21,bottom:4,left:0}:{top:5,right:8,bottom:1,left:0}},
      interaction:{mode:"nearest",intersect:true},
      scales,
      plugins:{legend:{display:false},tooltip:{enabled:!exporting,displayColors:false,padding:9,
        backgroundColor:"#203942",titleColor:"#fff",bodyColor:"#fff",filter:pairedItem,
        titleFont:{family:"Source Sans",weight:"600"},bodyFont:{family:"Source Sans"},
        callbacks:{title:items=>items.length===1 ? tooltipDates(items[0]) : "",label(item) {
          const available=(item.chart?.width || width)-32, ctx=item.chart?.ctx;
          const measure=ctx ? text=>ctx.measureText(text).width : text=>text.length*7;
          ctx?.save();
          if (ctx) ctx.font='12px "Source Sans"';
          const lines=[...(this?.dataPoints?.length>1 ? tooltipDates(item) : []),
            ...reading(model.x,"X",item.raw.x,available,measure),
            ...reading(model.plots[item.dataset.scatterIndex].axis,"Y",item.raw.y,available,measure)];
          ctx?.restore();
          return lines;
        }}}}}};
  }
  const api={fit,configuration,colors,fitColor,validDegree,maxDegree};
  if (typeof module==="object") module.exports=api;
  else root.ScatterChart=api;
})(globalThis);
