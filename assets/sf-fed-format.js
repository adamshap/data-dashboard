/* Chart Genie presentation preset. Use plotted values, never substitute a different series or frequency. */
const SFFedFormat = (() => {
  const blue="#2d5c86", green="#8fad3c", red="#880000", ink="#222222";
  const palette=[blue,green,"#ffc428","#82cdec","#ad171a","#555555","#6d5398"];
  const heading="#007eb5";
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
      axis.border={...axis.border,display:true,color:"#555",width:size};
      axis.ticks={...axis.ticks,color:ink};
      axis.grid={...axis.grid,color:c=>c.tick?.value===0?"#666":"transparent",tickColor:"#777",tickLength:3*size};
    }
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
      const fmt=v=>v.toFixed(2)+(percent?"%":"");
      const label=d.chartLabel || (d.stack==="contributions" ? d.label.split(" · ")[0] : d.directLabel) || d.label.split(" · ")[0];
      const cells=[label,fmt(d.data[last])];
      if (benchmark || prev!==undefined) {
        const base=benchmark ? d.sfBenchmark : d.data[prev];
        const diff=d.data[last]-base;
        cells.push(fmt(base),(diff>0?"+":"")+diff.toFixed(2)+(percent || d.unit==="pp"?" pp":""));
      }
      const color=(d.type==="bar" ? d.backgroundColor : d.borderColor);
      return {cells,color:Array.isArray(color)?color[last]:color};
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
    datasets.forEach((d,i)=>{
      if (bars) {
        if (panel) {
          const n=briefing.groups.findIndex(g=>[g.label].flat().join(" ")===d.label);
          d.backgroundColor=d.data.map((_,j)=>j===d.data.length-1?red:palette[Math.max(n,0)%palette.length]);
        } else d.backgroundColor=d.data.map((_,j)=>i===datasets.length-1?red:palette[j%palette.length]);
        d.borderColor="#171717";d.borderWidth=k;d.borderSkipped=false;
      } else if ((d.type || config.type)==="bar") {
        d.borderColor=stacked?"#fff":"#171717";d.borderWidth=k*(stacked ? .4 : 1);d.borderSkipped=false;
      } else if (!d.isAnalysis) {
        if (stacked) d.borderColor="#171717";
        else if (briefing && !d.borderDash) d.borderColor=palette[i%palette.length];
        d.borderWidth=k*(stacked?2:1.45);
      }
    });
    if (briefing) {
      if (o.plugins.title) o.plugins.title.color=heading;
      if (bars && !panel) {
        o.plugins.briefingLabels.enabled=false;
        config.plugins.push({id:"sfBarLabels",afterDatasetsDraw(c){
          const ctx=c.ctx;ctx.save();ctx.textAlign="center";ctx.font='600 '+11*k+'px "Source Sans",sans-serif';
          datasets.forEach((d,i)=>c.getDatasetMeta(i).data.forEach((bar,j)=>{
            const v=d.data[j];if (!Number.isFinite(v)) return;
            const y=bar.y+(v<0?13:-16)*k;
            ctx.fillStyle=d.backgroundColor[j];
            ctx.fillText(d.label,bar.x,y,bar.width-1);
            ctx.fillText(v.toFixed(1)+"%",bar.x,y+11*k,bar.width-1);
          }));
          ctx.restore();
        }});
      }
      return config;
    }
    const table=summary(datasets,labels);
    const tableHeight=table?(table.rows.length+1)*14+5:0;
    if (!exporting) o.plugins.title={display:false};
    if (exporting && table) config.plugins=config.plugins.filter(p=>p.id!=="exportInsetLegend");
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
    o.layout={padding:{top:Math.round(k*((exporting?0:25)+Math.max(19,tableHeight))),bottom:source?19:0}};
    config.plugins.push({id:"sfFedLayout",afterDraw(c){
      const {ctx,chartArea:a}=c;
      ctx.save();ctx.textBaseline="top";ctx.fillStyle=heading;
      if (!exporting) {
        ctx.font='700 18px "Source Sans",sans-serif';
        ctx.fillText(title,a.left,1,a.width);
      }
      const top=exporting?0:25;
      const span=Math.min(a.width*.73,Math.max(300*k,a.width*.46));
      ctx.font='400 '+13*k+'px "Source Sans",sans-serif';ctx.fillStyle=ink;
      if (unit) ctx.fillText(unit,a.left,top,table?a.width-span-4*k:a.width);
      if (source) {
        ctx.font='12px "Source Sans",sans-serif';
        ctx.fillText(source,a.left,c.height-16,a.width);
      }
      if (table) {
        const col=span/(table.header.length+1);
        ctx.font='600 '+12*k+'px "Source Sans",sans-serif';
        [ {cells:table.header,color:ink},...table.rows ].forEach(({cells,color},i)=>{
          ctx.fillStyle=color;
          cells.forEach((v,j)=>{
            ctx.textAlign=j?"right":"left";
            ctx.fillText(v,a.right-span+(j?col*(j+2):0),top+i*14*k,(j?col:col*2)-3*k);
          });
        });
      }
      ctx.restore();
    }});
    return config;
  }
  return {request,apply,palette,heading,inflation};
})();
