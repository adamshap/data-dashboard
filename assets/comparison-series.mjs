// The on-screen key doubles as the removal control. Exports draw the same key on canvas.
const colors=["#245d91","#a34147","#0a8078","#9a6416","#74559c","#47596b"];
const patterns=[[],[8,4],[3,3],[9,3,2,3],[12,4],[4,3,1,3]];
export function lineStyle(index) {
  return {color:colors[index],dash:patterns[index]};
}

export function comparisonControls(host,lines,groups,change) {
  const active=lines.map(line=>line.key);
  const add=host.querySelector("select"), chips=host.querySelector(".compare-lines");
  const focus=host.contains(document.activeElement);
  const choices=[];
  for (const [label,options] of groups) {
    const available=options.filter(([key])=>!active.includes(key)).map(([key,name])=>new Option(name,key));
    if (!available.length) continue;
    if (!label) choices.push(...available);
    else {
      const group=document.createElement("optgroup");
      group.label=label;
      group.append(...available);
      choices.push(group);
    }
  }
  // A bounded key keeps the plot readable on small screens.
  add.hidden=!choices.length || lines.length>=colors.length;
  const prompt=new Option("+ Compare","");
  prompt.disabled=true;
  add.replaceChildren(prompt,...choices);
  add.value="";
  async function update(keys) {
    host.setAttribute("aria-busy","true");
    try { await change(keys); }
    finally { host.removeAttribute("aria-busy"); }
  }
  add.onchange=()=>{
    const key=add.value;
    add.value="";
    if (key && !active.includes(key) && !host.hasAttribute("aria-busy")) update([...active,key]);
  };
  chips.replaceChildren(...lines.map(({label,key,color,dash,reading})=>{
    const remove=lines.length>1;
    const chip=document.createElement(remove?"button":"span");
    chip.className="compare-chip";
    const ns="http://www.w3.org/2000/svg";
    const sample=document.createElementNS(ns,"svg"), line=document.createElementNS(ns,"line");
    sample.setAttribute("width","21");
    sample.setAttribute("height","4");
    sample.setAttribute("aria-hidden","true");
    for (const [name,value] of Object.entries({x1:0,x2:21,y1:2,y2:2,stroke:color,
        "stroke-width":2.5,"stroke-dasharray":dash.join(" ") || "none"})) line.setAttribute(name,value);
    sample.append(line);
    const name=document.createElement("span");
    name.className="compare-name";
    name.textContent=label;
    chip.append(sample,name);
    if (reading) {
      const value=document.createElement("strong");
      value.textContent=reading;
      chip.append(value);
    }
    if (remove) {
      chip.type="button";
      chip.dataset.key=key;
      chip.setAttribute("aria-label","Remove "+label+(reading?", "+reading:""));
      const x=document.createElement("span");
      x.setAttribute("aria-hidden","true");
      x.textContent="×";
      chip.append(x);
      chip.onclick=()=>{
        if (!host.hasAttribute("aria-busy")) update(active.filter(k=>k!==key));
      };
    }
    return chip;
  }));
  if (focus && (add.hidden || !host.contains(document.activeElement)))
    (add.hidden?chips.lastElementChild:add)?.focus({preventScroll:true});
}
