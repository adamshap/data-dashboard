(function(root) {
  "use strict";
  const months="january february march april may june july august september october november december".split(" ");
  const positions={
    latest:["latest","last","newest","most recent","final"], earliest:["earliest","first","oldest"],
    high:["highest","top","topmost","highest y","max y"], low:["lowest","bottom","bottommost","lowest y","min y"],
    left:["leftmost","furthest left","farthest left","lowest x","min x"],right:["rightmost","furthest right","farthest right","highest x","max x"]
  };
  function target(text) {
    const key=text.toLowerCase().replace(/\b(?:the|my|scatter|plot|data|dot|point|observation|marker|for|at|from|in|on)\b/g," ").replace(/\s+/g," ").trim();
    for(const [kind,terms] of Object.entries(positions)) if(terms.includes(key))return {kind};
    if(/^\d{4}(?:-(?:0[1-9]|1[0-2])(?:-(?:0[1-9]|[12]\d|3[01]))?)?$/.test(key))return {kind:"date",date:key};
    const month=/^([a-z]+)\.? (\d{4})$/.exec(key);
    if(month){
      const i=months.findIndex(m=>m===month[1] || m.slice(0,3)===month[1] || m==="september" && month[1]==="sept");
      if(i>=0)return {kind:"date",date:month[2]+"-"+String(i+1).padStart(2,"0")};
    }
    const quarter=/^q([1-4])\s*(\d{4})$|^(\d{4})\s*q([1-4])$/.exec(key);
    if(quarter)return {kind:"quarter",year:quarter[2]||quarter[3],quarter:Number(quarter[1]||quarter[4])};
    const coords=/^(?:x\s*=\s*)?(-?\d*\.?\d+)\s*,\s*(?:y\s*=\s*)?(-?\d*\.?\d+)$/.exec(key.replace(/^\((.*)\)$/,"$1"));
    if(coords)return {kind:"coords",x:Number(coords[1]),y:Number(coords[2])};
    const axis=/^([xy])\s*=\s*(-?\d*\.?\d+)$/.exec(key);
    if(axis)return {kind:"coords",[axis[1]]:Number(axis[2])};
    return null;
  }
  function parse(input) {
    let body=input.trim().replace(/^(?:(?:could|can|would) you (?:please )?|please |pls )/i,"").replace(/[?]$/,"").trim();
    if (/^(?:label|tag|annotate|name) (?:a|this|that|one|the) (?:scatter )?(?:dot|point|observation)$/i.test(body)) return {action:"scatterLabel",pick:true};
    let match=/^(remove|clear|delete|erase) (?:the )?label (?:from|on|for) (.+)$/i.exec(body);
    if(match){const point=target(match[2]);return point && {action:"scatterLabel",point,remove:true};}
    match=/^(?:label|lable|tag|annotate|anotate|name|mark|caption|call|identify|highlight|add a label (?:to|for)|put a label on|add a tag to|put a caption on|stick a label on)\s+(.+)$/i.exec(body);
    if(!match)return null;
    body=match[1];
    const parts=/^(.+?)\s+(?:as|with(?: the text)?|saying|called|reading|named)\s+(.+)$/i.exec(body) ||
      /^(.+?)\s*:\s*(.+)$/.exec(body) || /^(.+?)\s+["“](.+)["”]$/.exec(body);
    const point=target((parts?parts[1]:body).replace(/[.!]$/,""));
    if(!point)return null;
    const label=parts?.[2].trim().replace(/^(["“])(.*)["”]$/,"$2").replace(/^'(.*)'$/,"$1");
    return {action:"scatterLabel",point,...(label?{label}:{})};
  }
  function matches(plots,t) {
    const rows=plots.flatMap((plot,index)=>plot.points.map(p=>({index,...p})));
    if(t.kind==="date")return rows.filter(p=>p.date===t.date||p.date.startsWith(t.date+"-"));
    if(t.kind==="quarter")return rows.filter(p=>p.date.startsWith(t.year+"-") && Math.ceil(Number(p.date.slice(5,7))/3)===t.quarter);
    if(t.kind==="coords")return rows.filter(p=>["x","y"].every(axis=>t[axis]===undefined||Math.abs(p[axis]-t[axis])<=1e-9*Math.max(1,Math.abs(t[axis]))));
    const axis=["latest","earliest"].includes(t.kind)?"date":["high","low"].includes(t.kind)?"y":"x";
    const max=["latest","high","right"].includes(t.kind);
    const best=rows.reduce((v,p)=>v===undefined||(max?p[axis]>v:p[axis]<v)?p[axis]:v,undefined);
    return rows.filter(p=>p[axis]===best);
  }
  const api={parse,matches};
  if(typeof module==="object")module.exports=api;else root.ScatterLabels=api;
})(globalThis);
