(function (root) {
  "use strict";

  const ink="#203942", muted="#49636d", grid="#e4ecee", dot="#216c83", fitColor="#9d4834";
  const format=value=>{
    const size=Math.abs(value);
    if (size && (size<0.0001 || size>=1e7)) return value.toExponential(2);
    return new Intl.NumberFormat("en",{maximumSignificantDigits:4}).format(value);
  };

  function fit(points) {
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
    return {slope,intercept,r2,endpoints:[min,max].map(x=>({x,y:my+slope*(x-mx)})),
      equation:"ŷ = "+format(intercept)+" "+(slope<0?"−":"+")+" "+format(Math.abs(slope))+" × x",
      statistic:r2===null ? "" : "R² = "+r2.toFixed(3)};
  }

  function configuration(model,{width=800,exporting=false}={}) {
    const narrow=width<480, font=exporting?32:narrow?11:13;
    const size=model.points.length;
    const radius=exporting ? (size>450?6:9) : size>450 ? 2.6 : narrow ? 3.3 : 4;
    const axisLines=text=>{
      const lines=[""];
      const limit=narrow?34:exporting?74:56;
      for (const word of text.split(" ")) {
        if (lines.at(-1) && lines.at(-1).length+word.length+1>limit) lines.push(word);
        else lines[lines.length-1]+=(lines.at(-1)?" ":"")+word;
      }
      return lines;
    };
    const datasets=[{label:"Observations",data:[...model.points].sort((a,b)=>a.x-b.x),backgroundColor:"rgba(33,108,131,.61)",
      pointBorderWidth:0,pointHoverBackgroundColor:dot,pointRadius:radius,pointHoverRadius:radius+3,
      pointHitRadius:7,order:2}];
    if (model.regression) datasets.push({label:"Linear regression",data:model.regression.endpoints,
      type:"line",showLine:true,borderColor:fitColor,borderWidth:exporting?6:2.4,
      borderDash:exporting?[18,11]:[7,5],pointRadius:0,pointHitRadius:0,order:1});
    const extent=axis=>{
      if (!model.points.length) return {};
      const points=model.regression ? [...model.points,...model.regression.endpoints] : model.points;
      const [low,high]=points.reduce(([lo,hi],point)=>[Math.min(lo,point[axis]),Math.max(hi,point[axis])],[Infinity,-Infinity]);
      const pad=(high-low)*.075 || Math.max(.01,Math.abs(low)*.065);
      return {min:low-pad,max:high+pad};
    };
    const scale=(text,axis)=>{
      const range=extent(axis), span=range.max-range.min;
      const spacing=span/(narrow && axis==="x" ? 4 : 6);
      const power=10**Math.floor(Math.log10(spacing));
      const step=[1,2,2.5,5,10].reduce((best,candidate)=>
        Math.abs(candidate-spacing/power)<Math.abs(best-spacing/power) ? candidate : best)*power;
      return {type:"linear",...range,title:{display:true,text:axisLines(text),color:ink,
        font:{family:"Source Sans",size:font+1,weight:"600"},padding:{top:axis==="x"?8:3,bottom:axis==="x"?0:7}},
        border:{color:"#a9bac0"},grid:{color:context=>context.tick?.value===0 ? "#ccdadd" : grid,drawTicks:false},
        ticks:{...(step>0?{stepSize:step}:{}),maxTicksLimit:narrow && axis==="x"?5:8,
          includeBounds:false,padding:7,color:muted,font:{family:"Source Sans",size:font},callback:value=>format(value)}};
    };
    return {type:"scatter",data:{datasets},options:{responsive:!exporting,maintainAspectRatio:false,
      ...(exporting?{devicePixelRatio:1}:{}),animation:false,parsing:false,
      layout:{padding:exporting?{top:9,right:21,bottom:4,left:0}:{top:5,right:8,bottom:1,left:0}},
      interaction:{mode:"nearest",intersect:true},
      scales:{x:scale(model.x.axis,"x"),y:scale(model.y.axis,"y")},
      plugins:{legend:{display:false},tooltip:{enabled:!exporting,displayColors:false,padding:9,
        backgroundColor:"#203942",titleColor:"#fff",bodyColor:"#fff",filter:item=>item.datasetIndex===0,
        titleFont:{family:"Source Sans",weight:"600"},bodyFont:{family:"Source Sans"},
        callbacks:{title:items=>items[0]?.raw.date || "",label:item=>[
          "X  "+format(item.raw.x)+(model.x.unit?" "+model.x.unit:""),
          "Y  "+format(item.raw.y)+(model.y.unit?" "+model.y.unit:"")]}}}}};
  }
  const api={fit,configuration};
  if (typeof module==="object") module.exports=api;
  else root.ScatterChart=api;
})(globalThis);
