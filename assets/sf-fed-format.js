/* Chart Genie presentation preset. Use plotted values, never substitute a different series or frequency. */
const SFFedFormat = (() => {
  const blue="#2d5c86", green="#8fad3c", red="#880000", ink="#222222";
  const palette=[blue,green,"#ffc428","#82cdec","#ad171a","#555555","#6d5398"];
  const heading="#007eb5";
  // Keep the series hue, but darken light colors to at least 4.5:1 on white.
  function labelColor(color) {
    if (!/^#[0-9a-f]{6}$/i.test(color)) return ink;
    const rgb=color.slice(1).match(/../g).map(hex=>parseInt(hex,16));
    const linear=v=>v<=10 ? v/3294.6 : ((v/255+.055)/1.055)**2.4;
    const luminance=()=>.2126*linear(rgb[0])+.7152*linear(rgb[1])+.0722*linear(rgb[2]);
    while (luminance()>1.05/4.5-.05)
      for (let i=0;i<3;i++) rgb[i]=Math.floor(rgb[i]*.9);
    return "#"+rgb.map(v=>v.toString(16).padStart(2,"0")).join("");
  }
  const name="(?:sf[ .-]*fed|frbsf)";
  const standalone=new RegExp("^(?:(?:please|now|can you|make|change|switch|use|apply|format|show|put|do|it|this|that|the|my|current|chart|graph|plot|one|look|like|into|to|in|as|with|style|format|of) +)*"+name+"(?: +(style|format|formatting|theme|look))?(?: +please)?$","i");
  const suffix=new RegExp("^(.+?) +(?:in|using|with) +(?:the +)?"+name+"(?: +(format|style|formatting|theme))?$","i");
  function request(input) {
    const text=input.trim().replace(/[.!?]+$/,"").replace(/\s+/g," ");
    if (/^(?:(?:go back to|restore|use|switch to) (?:the )?(?:normal|default|original) (?:chart )?(?:format|style|formatting)|(?:remove|clear|turn off) (?:the )?(?:sf[ .-]*fed|frbsf)(?: format| style| formatting)?)$/i.test(text))
      return {action:"sfFormat",enabled:false};
    if (standalone.test(text)) return {action:"sfFormat",enabled:true};
    const match=text.match(suffix);
    if (match && !/^(?:title|label|rename|call|set .*title)\b/i.test(text))
      return {action:"sfFormat",enabled:true,subject:match[1].replace(/,? +(?:and )?(?:make|format) (?:it|this)$/i,"").replace(/,$/,"")};
    return null;
  }
  function inflation(datasets) {
    return datasets.length && datasets.every(d=>["cpi","core_cpi","headline","core"].includes(d.seriesId) &&
      d.unit==="percent" && /12-month/.test(d.label) && d.yAxisID==="y");
  }
  function axes(scales, size) {
    for (const axis of Object.values(scales)) {
      axis.border={...axis.border,display:true,color:ink,width:size};
      axis.ticks={...axis.ticks,color:ink};
      axis.grid={...axis.grid,color:c=>c.scale.axis==="y" && c.tick?.value===0?ink:"transparent",tickColor:"#777",tickLength:3*size};
    }
  }
  function reading(d,v) {
    const unit=d.unit || "";
    const n=d.monthlyGrowth ? format(v,"monthly") : v.toLocaleString("en-US",{maximumFractionDigits:2});
    if (unit==="percent") return n+"%";
    if (unit==="pp") return n+" pp";
    if (unit==="thousands") return n+"K";
    if (unit==="millions") return n+"M";
    if (/^(?:dollars?(?: per barrel)?|usd|usd_per_barrel)$/i.test(unit)) return "$"+n;
    return n;
  }
  function seriesKey(entries,k,top) {
    return {id:"sfSeriesKey",afterDraw(c) {
      const {ctx,chartArea:a}=c;
      ctx.save();
      ctx.font=12*k+'px "Source Sans",sans-serif';
      ctx.textBaseline="middle";
      const ends=[];
      entries.forEach((d,i)=>{
        const x=a.left,y=top+(i+.5)*16*k;
        const bar=d.type==="bar",color=bar?d.backgroundColor:d.borderColor;
        ctx.fillStyle=ctx.strokeStyle=color;
        ctx.setLineDash(d.borderDash || []);
        ctx.lineWidth=2*k;
        if (bar) ctx.fillRect(x,y-4*k,23*k,8*k);
        else {ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x+23*k,y);ctx.stroke();}
        ctx.fillStyle=ink;
        ctx.fillText(d.chartLabel || d.sfLegend || d.label,x+30*k,y,a.width-30*k);
        const j=d.data.findLastIndex(Number.isFinite);
        const scale=c.scales[d.yAxisID || "y"];
        if (j<0 || !scale || d.segment || d.referenceLabel) return;
        const pos=scale.getPixelForValue(d.data[j]);
        if (pos<a.top || pos>a.bottom) return;
        const date=c.data.labels[j];
        const stamp=/^\d{4}-\d{2}$/.test(date) ? new Date(date+"-01T00:00Z").toLocaleDateString("en-US",{month:"short",year:"numeric",timeZone:"UTC"}) : date;
        ends.push({pos,color:d.sfTextColor,stamp,value:reading(d,d.data[j])});
      });
      ends.sort((a,b)=>a.pos-b.pos);
      const gap=28*k;
      if (ends.length*gap<=a.height) {
        ctx.textAlign="center";
        ctx.font='600 '+11*k+'px "Source Sans",sans-serif';
        let floor=a.top+gap/2;
        ends.forEach(({pos,color,stamp,value},i)=>{
          const y=Math.max(floor,Math.min(pos,a.bottom-(ends.length-i-.5)*gap));
          floor=y+gap;
          ctx.fillStyle=color;
          ctx.fillText(stamp,a.right+37*k,y-6*k,68*k);
          ctx.fillText(value,a.right+37*k,y+6*k,68*k);
        });
      }
      ctx.restore();
    }};
  }
  function summary(datasets,labels) {
    const series=datasets.filter(d=>!d.isAnalysis && d.data.some(Number.isFinite));
    if (!series.length || series.length>9) return null;
    const valid=labels.map((_,i)=>i).filter(i=>series.every(d=>Number.isFinite(d.data[i])));
    if (!valid.length) return null;
    const last=valid.at(-1), prev=valid.at(-2);
    const date=i=>/^\d{4}-\d{2}$/.test(labels[i]) ? new Date(labels[i]+"-01T00:00:00Z").toLocaleDateString("en-US",{month:"short",year:"numeric",timeZone:"UTC"}) : labels[i];
    const monthly=prev!==undefined && /^\d{4}-\d{2}$/.test(labels[last]) &&
      (Date.parse(labels[last])-Date.parse(labels[prev]))/86400000<=31;
    const benchmark=series.every(d=>Number.isFinite(d.sfBenchmark));
    const header=benchmark ? ["",date(last),"2016–19 avg","Change"] : ["",date(last),...(prev===undefined?[]:[date(prev),monthly?"MoM Chg":"Change"])];
    const rows=series.map(d=>{
      const percent=d.unit==="percent" || d.pngUnit==="%";
      const fmt=v=>(d.monthlyGrowth ? format(v,"monthly") : v.toFixed(1))+(percent?"%":"");
      const label=d.chartLabel || d.directLabel || d.label.split(" · ")[0];
      const cells=[label,fmt(d.data[last])];
      if (benchmark || prev!==undefined) {
        const base=benchmark ? d.sfBenchmark : d.data[prev];
        const diff=d.data[last]-base;
        const change=d.monthlyGrowth || (monthly && !benchmark) ? format(diff,"monthly") : diff.toFixed(1);
        cells.push(fmt(base),(Number(change)>0?"+":"")+change+(percent || d.unit==="pp"?" pp":""));
      }
      return {cells,color:Array.isArray(d.backgroundColor) ? labelColor(d.backgroundColor[last]) : d.sfTextColor};
    });
    return {header,rows};
  }
  function apply(config, {exporting=false,source="",unit="",title="",briefing=null,guide=undefined}={}) {
    const {options:o,data:{datasets,labels}}=config;
    const k=exporting?2.5:1;
    axes(o.scales,k);
    const bars=briefing?.kind==="bars";
    const panel=o.plugins.briefingLabels?.panel;
    const stacked=datasets.some(d=>d.stack==="contributions");
    let projections=0;
    datasets.forEach((d,i)=>{
      if (d.segment?.borderDash && !d.isAnalysis && !briefing) {
        if (projections++===1 && d.borderColor===green) d.backgroundColor=d.borderColor=palette[3];
        if (exporting) {
          const dash=d.segment.borderDash;
          d.segment={...d.segment,borderDash:ctx=>dash(ctx)?.map(n=>n*k)};
        }
      }
      if (bars) {
        if (panel) {
          const n=briefing.groups.findIndex(g=>[g.label].flat().join(" ")===d.label);
          d.backgroundColor=d.data.map((_,j)=>j===d.data.length-1?red:palette[Math.max(n,0)%palette.length]);
        } else d.backgroundColor=d.data.map((_,j)=>i===datasets.length-1?red:palette[j%palette.length]);
        d.borderColor="#171717";d.borderWidth=k;d.borderSkipped=false;
      } else if ((d.type || config.type)==="bar") {
        if (d.sfCombo) {d.borderWidth=0;return;}
        // Scope the separator to the Chart.js bar element. The dataset color
        // also drives the color picker, tooltips and saved stack order.
        d.barBorderColor=stacked?"#fff":"#171717";d.borderWidth=k*(stacked ? .4 : 1);d.borderSkipped=false;
      } else if (!d.isAnalysis) {
        if (stacked) d.borderColor="#171717";
        // Oil dates and forecast bars share their colors with the plotted lines.
        else if (briefing && !d.borderDash && !["oilCurve","spfOutlook"].includes(briefing.kind))
          d.borderColor=palette[i%palette.length];
        d.borderWidth=k*(stacked?2:1.45);
      }
    });
    if (briefing) {
      if (o.plugins.title) o.plugins.title.color=heading;
      if (bars && !panel) {
        o.plugins.briefingLabels.enabled=false;
        // Negative readings need two lines above the solid bottom border.
        if (datasets.some(d=>d.data.some(v=>v<0))) o.scales.y.grace="36%";
        config.plugins.push({id:"sfBarLabels",afterDatasetsDraw(c){
          const ctx=c.ctx;ctx.save();ctx.textAlign="center";ctx.font='600 '+11*k+'px "Source Sans",sans-serif';
          datasets.forEach((d,i)=>c.getDatasetMeta(i).data.forEach((bar,j)=>{
            const v=d.data[j];if (!Number.isFinite(v)) return;
            const y=bar.y+(v<0?13:-16)*k;
            ctx.fillStyle=labelColor(d.backgroundColor[j]);
            const neighbor=c.getDatasetMeta(i?i-1:1).data[j];
            const width=Math.max(1,Math.abs(neighbor.x-bar.x)-3*k);
            ctx.fillText(d.shortLabel || d.label,bar.x,y,width);
            ctx.fillText(v.toFixed(1)+"%",bar.x,y+11*k,width);
          }));
          ctx.restore();
        }});
      }
      return config;
    }
    for (const d of datasets) d.sfTextColor=labelColor(d.borderColor);
    const entries=datasets.filter(d=>d.data.some(Number.isFinite));
    const key=!stacked && !inflation(datasets) && !guide && entries.length>0 && entries.length<=4 &&
      entries.every(d=>d.yAxisID==="y" && !Array.isArray(d.backgroundColor)) && !o.plugins.directSeriesLabels?.enabled;
    const table=key?null:summary(datasets,labels);
    if (key) config.plugins.push(seriesKey(entries,k,(exporting?0:25)+(unit?18*k:0)));
    const tableHeight=table?(table.rows.length+1)*14+5:0;
    if (!exporting) o.plugins.title={display:false};
    if (exporting && (table || key)) config.plugins=config.plugins.filter(p=>p.id!=="exportInsetLegend");
    if (labels.length>=48 && labels.every(d=>/^\d{4}-\d{2}$/.test(d))) {
      o.scales.x.afterBuildTicks=axis=>{
        const january=axis.ticks.filter(t=>labels[t.value].endsWith("-01"));
        const step=Math.ceil(january.length/(axis.chart.width<520?4:7));
        if (january.length) axis.ticks=january.filter((_,i)=>i%step===0);
      };
      o.scales.x.ticks.callback=i=>labels[i].slice(0,4);
    }
    if (guide ?? inflation(datasets)) config.plugins.push({id:"sfInflationGuide",beforeDatasetsDraw(c){
      const {ctx,chartArea:a,scales:{y}}=c;
      if (y.min>=2 || y.max<=2) return;
      const level=y.getPixelForValue(2);
      ctx.save();ctx.strokeStyle=ink;ctx.lineWidth=k;ctx.setLineDash([5*k,5*k]);
      ctx.beginPath();ctx.moveTo(a.left,level);ctx.lineTo(a.right,level);ctx.stroke();
      ctx.textAlign="right";ctx.fillStyle=ink;ctx.font='600 '+11*k+'px "Source Sans",sans-serif';
      ctx.fillText("2% inflation",a.right-4*k,level+(a.bottom-level<16*k?-4:12)*k);
      ctx.restore();
    }});
    const axis=o.scales.y;
    if (axis?.title?.display && unit) axis.title={...axis.title,display:false};
    const gutter=o.plugins.directSeriesLabels?.gutter || 0;
    o.layout={padding:{top:Math.round(k*((exporting?0:25)+(key?entries.length*16+(unit?18:0):Math.max(19,tableHeight)))),right:key?74*k:gutter,bottom:source?19:0}};
    config.plugins.push({id:"sfFedLayout",afterDraw(c){
      const {ctx,chartArea:a}=c;
      const width=a.width+gutter;
      ctx.save();ctx.textBaseline="top";ctx.fillStyle=heading;
      if (!exporting) {
        ctx.font='700 18px "Source Sans",sans-serif';
        ctx.fillText(title,a.left,1,width);
      }
      const top=exporting?0:25;
      const span=Math.min(width*.73,Math.max(300*k,width*.46));
      ctx.font='400 '+13*k+'px "Source Sans",sans-serif';ctx.fillStyle=ink;
      if (unit) ctx.fillText(unit,a.left,top,table?width-span-4*k:width);
      if (source) {
        ctx.font='12px "Source Sans",sans-serif';
        ctx.fillText(source,a.left,c.height-16,width);
      }
      if (table) {
        const col=span/(table.header.length+1);
        ctx.font='600 '+12*k+'px "Source Sans",sans-serif';
        [ {cells:table.header,color:ink},...table.rows ].forEach(({cells,color},i)=>{
          ctx.fillStyle=color;
          cells.forEach((v,j)=>{
            ctx.textAlign=j?"right":"left";
            ctx.fillText(v,a.right+gutter-span+(j?col*(j+2):0),top+i*14*k,(j?col:col*2)-3*k);
          });
        });
      }
      ctx.restore();
    }});
    return config;
  }
  return {request,apply,palette,heading,inflation,labelColor};
})();
