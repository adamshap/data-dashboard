"use strict";
// Expected operations are declared by the templates, independently of the parser.
module.exports=function axisCases(){
  const prefix=["","please ","pls ","can you ","could u ","would you please ","I want you to ","can u "];
  const suffix=[""," please",".","?"];
  const axes=[["axis","default"],["y-axis","default"],["y axis","default"],["yaxis","default"],
    ["vertical axis","default"],["vertical scale","default"],["y axix","default"],["veritcal axis","default"],
    ["left axis","left"],["left y-axis","left"],["primary axis","left"],["left-hand axis","left"],
    ["right axis","right"],["right y-axis","right"],["secondary axis","right"],["right-hand axis","right"]];
  const ranges=[[-5,5],[-2.5,7.5],[0,10],[1,6],[-10,20],[0,100],[2,8],[.5,4.5]];
  const all=[];
  const hash=s=>{let v=2166136261;for(const c of s)v=Math.imul(v^c.charCodeAt(0),16777619);return v>>>0;};
  function take(family,pool,count,must=[]){
    const unique=new Map(pool.map(c=>[c.text,{...c,family}]));
    const chosen=must.map(text=>{const c=unique.get(text);if(!c)throw Error(text);unique.delete(text);return c;});
    const rest=[...unique.values()].sort((a,b)=>hash(a.text)-hash(b.text)||a.text.localeCompare(b.text));
    if(rest.length+chosen.length<count)throw Error(family+" insufficient cases: "+rest.length);
    all.push(...chosen,...rest.slice(0,count-chosen.length));
  }
  function expand(pool,text,expected,context="line"){
    for(const p of prefix)for(const s of suffix)pool.push({text:p+text+s,expected,context});
  }
  let pool=[];
  for(const [name,axis] of axes)for(const [min,max] of ranges){
    for(const text of [
      `have the ${name} go from ${min} to ${max}`,`make the ${name} run from ${min} through ${max}`,
      `let the ${name} go between ${min} and ${max}`,`set the ${name} from ${min} to ${max}`,
      `I want the ${name} to go from ${min} to ${max}`,`change the ${name} limits to ${min} and ${max}`,
      `the ${name} should range from ${min} to ${max}`,`${name}: ${min} to ${max}`,
      `put the ${name} between ${min} and ${max}`,`show ${min} to ${max} on the ${name}`])
      expand(pool,text,{action:"yAxisBounds",axis,min,max});
    for(const text of [`have the ${name} start at ${min}`,`start the ${name} at ${min}`,
      `make the ${name} go down to ${min}`,`set the bottom of the ${name} to ${min}`])
      expand(pool,text,{action:"yAxisBounds",axis,min});
    for(const text of [`have the ${name} go up to ${max}`,`end the ${name} at ${max}`,
      `make the ${name} top out at ${max}`,`cap the ${name} at ${max}`])
      expand(pool,text,{action:"yAxisBounds",axis,max});
  }
  take("limits",pool,8000,["have the axis go from 0 to 10","have the y-axis go up to 10"]);
  pool=[];
  for(const [name,axis] of axes)for(const percent of [10,20,25,30,40,50]){
    for(const [words,factor] of [["shorter",1-percent/100],["narrower",1-percent/100],
      ["smaller",1-percent/100],["longer",1+percent/100],["wider",1+percent/100],["larger",1+percent/100]]){
      for(const text of [`make the ${name} range ${percent}% ${words}`,`make the range of the ${name} ${percent} percent ${words}`])
        expand(pool,text,{action:"axisRangeScale",axis,factor});
    }
    for(const [verb,factor] of [["increase",1+percent/100],["expand",1+percent/100],
      ["decrease",1-percent/100],["shrink",1-percent/100],["tighten",1-percent/100]])
      expand(pool,`${verb} the ${name} range by ${percent}%`,{action:"axisRangeScale",axis,factor});
  }
  take("relative range",pool,3000);
  pool=[];
  for(const [name,axis] of axes)for(const text of [`reset the ${name}`,`autoscale the ${name}`,
    `put the ${name} back to auto`,`restore automatic scaling on the ${name}`,
    `clear the ${name} limits`,`set the ${name} back to default`,`use automatic limits for the ${name}`])
    expand(pool,text,{action:"yAxisBounds",axis,reset:true});
  take("automatic limits",pool,2000);
  pool=[];
  const labelAxes=[["x-axis","x"],["horizontal axis","x"],["y-axis","y"],["vertical axis","y"],
    ["left axis","y"],["right axis","right"],["secondary axis","right"],["y axix","y"]];
  for(const [name,key] of labelAxes)for(const label of ["Inflation (%)","Growth","Rate","GDP","Unemployment"])
    for(const verb of ["label","rename","change","set","lable","call"])
      for(const join of [" to "," as ",": "])
        expand(pool,`${verb} the ${name} label${join}"${label}"`,{action:"chartText",key,text:label});
  take("axis titles",pool,2000);
  pool=[];
  for(const [name,key] of labelAxes)for(const size of [10,12,14,16,18,20,24]){
    for(const text of [`set the ${name} label font size to ${size}`,`change the font size of the ${name} label to ${size}`,
      `make the ${name} label font size ${size}`,`set the ${name} title size to ${size} px`])
      expand(pool,text,{action:"axisTitleFont",key,size});
    for(const text of [`set the ${name} numbers to ${size} px`,`change the ${name} tick font size to ${size}`,
      `set the font size of the ${name} numbers to ${size}`])
      expand(pool,text,{action:"axisTickFont",key,size});
  }
  take("axis fonts",pool,2000);
  const series=["core PCE","unemployment rate","real GDP","fed funds","CPI","WTI"];
  pool=[];
  for(const name of series)for(const [side,axis] of [["right axis","right"],["secondary axis","right"],
    ["left axis","left"],["primary axis","left"],["right-hand axis","right"],["left-hand axis","left"]])
    for(const verb of ["put","move","shift","plot","assign","place","send","show"])
      expand(pool,`${verb} ${name} on the ${side}`,{action:"axis",axis,series:name});
  take("series side",pool,1500);
  pool=[];
  for(const name of series)for(const axis of ["x axis","x-axis","horizontal axis"])
    for(const verb of ["put","move","place","plot","use","show"])
      expand(pool,`${verb} ${name} on the ${axis}`,{action:"scatterAxisEdit",axis:"x",series:name},"scatter");
  take("scatter axes",pool,500);
  pool=[];
  for(const [name,axis] of axes)for(const text of [`make the ${name} shorter`,`increase the ${name}`,
    `make the ${name} longer`,`reduce the ${name}`,`have the ${name} go`,
    `change the ${name} range`,`make the ${name} smaller`,`extend the ${name}`])
    expand(pool,text,{action:"axisClarification",axis});
  take("clarification",pool,1000,["make the axis shorter","increase the axis","have the axis go"]);
  if(all.length!==20000||new Set(all.map(c=>c.text)).size!==all.length)throw Error("Expected 20,000 distinct requests");
  return all.map((c,n)=>({n,...c}));
};
