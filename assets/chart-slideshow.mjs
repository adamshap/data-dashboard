// Lazy, isolated player. Only static markup enters the template.
const markup=`<style>
#cg-measures {
  --paper:light-dark(#fff,#161619);--text:light-dark(#191b20,#f4f4f6);--sub:light-dark(#666b76,#aaaeb9);
  --rule:light-dark(#e8eaf0,#33353e);--zero:light-dark(#c0c6d0,#60616d);--track:light-dark(#e3e6eb,#383940);
  --tint:light-dark(#f3f4f7,#2b2c32);--active:light-dark(#006ee6,#086edc);--fill:light-dark(#0072ea,#5bacff);
  --trace:light-dark(#171717,#f2f6ff);
  container-type:inline-size;color:var(--text);background:var(--paper);border:1px solid var(--rule);
  border-radius:22px;box-sizing:border-box;width:100%;padding:clamp(12px,3.3%,26px);
  font:400 14px/1.35 -apple-system,BlinkMacSystemFont,"SF Pro Text","Helvetica Neue","Segoe UI",Arial,sans-serif;
  font-variant-numeric:tabular-nums;-webkit-font-smoothing:antialiased;user-select:none;
}
* {box-sizing:border-box}
.ic-player,.ic-trailing,.ic-transport,.cg-menu,.cg-key,.cg-key span,.ic-ahead {
  display:flex;align-items:center
}
header {display:grid;grid-template-columns:minmax(0,1fr) auto;column-gap:6px;align-items:center}
.cg-context {color:var(--sub);font-size:14px;line-height:1.3;font-weight:500;letter-spacing:-.015em;margin-bottom:3px}
.cg-metric {text-align:right;white-space:nowrap}
h2,#ic-total {color:var(--text);margin:0;font:600 clamp(22px,4.25cqw,30px)/1.2 -apple-system,BlinkMacSystemFont,"SF Pro Display","Helvetica Neue","Segoe UI",Arial,sans-serif;letter-spacing:-.045em;min-height:36px;display:flex;align-items:center}
#ic-total {font-weight:500;justify-content:flex-end;letter-spacing:-.04em;font-variant-numeric:tabular-nums}
.cg-menu {position:relative;width:max-content;gap:8px;max-width:100%}
.cg-menu svg {color:var(--sub);flex:none;transition:color .15s}
.cg-menu:hover svg {color:var(--fill)}
.cg-menu select {cursor:pointer;position:absolute;inset:0;opacity:0;width:100%;height:100%;font-size:16px}
.cg-menu:has(:focus-visible) {outline:2px solid var(--fill);outline-offset:3px;border-radius:8px}
.cg-key {margin:18px 0 4px;gap:18px;color:var(--sub);font-size:12px}
.cg-key span {gap:6px}
.ic-fit {position:relative;display:flex;align-items:center;gap:6px;cursor:pointer;justify-self:end;font-size:13px;white-space:nowrap}
.ic-fit input {margin:0;accent-color:var(--active);cursor:pointer}
#ic-scale {position:absolute;right:calc(100% + 16px);font-size:12px;font-weight:600;color:var(--fill);pointer-events:none;opacity:0}
#ic-grid {color:var(--sub)}
#ic-scale,#ic-grid {transition:opacity .22s,color .25s}
.ic-rescaling #ic-grid {color:var(--fill)}
.ic-rescaling #ic-scale {opacity:1}
#ic-line path {vector-effect:non-scaling-stroke}
@container (max-width:340px) {
  #ic-scale {font-size:10.5px;right:calc(100% + 9px)}
  #ic-exit span span {display:none}
}
@container (max-width:270px) {
  #ic-scale {display:none}
}
#ic-plot {position:relative;height:clamp(260px,48cqw,345px);width:100%}
#ic-view {display:block;width:100%;height:100%;overflow:visible;font:inherit;font-variant-numeric:tabular-nums}
#ic-view text {font-family:inherit;letter-spacing:-.01em}
#ic-hit {position:absolute;touch-action:pan-y;cursor:crosshair}
#ic-hit:focus-visible {outline:2px solid var(--fill);outline-offset:3px}
#ic-labels {display:contents}
.ic-compare #ic-total:empty {display:none}
.ic-compare #ic-month {margin:0;font-variant-numeric:tabular-nums}
#ic-compare {display:flex;gap:24px;margin:12px 0 4px;min-height:24px}
#ic-compare span {display:flex;align-items:center;gap:7px;font-size:13px;color:var(--sub)}
#ic-compare i {display:inline-block;flex:none;width:16px;height:3px;border-radius:3px}
#ic-compare b {font-size:15px;color:var(--text);font-weight:600;letter-spacing:-.02em}
@container (max-width:625px) {
  #ic-compare {gap:8px;margin:9px 0 2px}
  #ic-compare span {flex:1;display:grid;grid-template-columns:auto 1fr;gap:3px 5px;align-content:end;font-size:12px}
  #ic-compare i {width:10px;grid-area:2/1}
  #ic-compare b {grid-area:2/2}
  #ic-compare small {grid-column:1/-1}
}
#ic-compare small {font-size:inherit}
@container (max-width:365px) {
  #ic-compare span {font-size:11px}
}
#ic-mobile {display:none}
.ic-strip {display:flex;gap:4px;margin:20px 0 14px;height:4px}
.ic-strip i {flex:1;position:relative;background:var(--track);height:100%;border-radius:10px;overflow:hidden}
.ic-strip.pair i:nth-child(9){margin-left:5px}
.ic-strip i b {display:block;width:100%;height:100%;background:var(--fill);transform-origin:left;border-radius:10px}
.ic-strip i.ic-current {background:color-mix(in srgb,var(--fill) 28%,var(--track))}
.ic-player {justify-content:space-between;gap:12px;min-height:44px}
.ic-transport {margin-left:-9px;gap:3px}
.ic-trailing {gap:17px}
.ic-player button {display:flex;align-items:center;justify-content:center;border:0;border-radius:99px;padding:0;height:40px;width:40px;color:var(--text);background:transparent;transition:transform .16s ease,background-color .16s ease;font:inherit}
.ic-player button svg {fill:currentColor}
.ic-player #ic-play {width:151px;background:var(--active);color:#fff;gap:8px;font-size:14px;font-weight:600;letter-spacing:-.012em;box-shadow:0px 2px 5px color-mix(in srgb,var(--active) 14%,transparent)}
.ic-speed {height:33px;min-width:61px;background:var(--tint);padding:0 10px;border-radius:30px;gap:4px;justify-content:center;font-size:13px;font-weight:600;letter-spacing:-.02em}
.ic-ahead,#ic-count {color:var(--sub);white-space:nowrap;font-size:13px}
.ic-ahead {min-width:0;gap:7px;letter-spacing:-.01em}
#ic-up {color:var(--text);font-weight:500}
.ic-access {position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}
@media (hover:hover) {
  .ic-player button:hover {background:var(--tint)}
  .ic-player #ic-play:hover {background:color-mix(in srgb,var(--active) 91%,var(--trace))}
}
.ic-player button:active {transform:scale(.95)}
@media (pointer:coarse) {
  .ic-player button,.ic-speed {min-width:44px;min-height:44px}
  .ic-fit {min-height:44px}
  .cg-menu select {height:max(44px,100%);top:50%;transform:translateY(-50%)}
}
@container (max-width:594px) {
  .ic-ahead {display:none}
}
@container (max-width:525px) {
  header .cg-context {font-size:12px}
  h2,#ic-total {font-size:clamp(18px,5.8cqw,24px);min-height:31px}
  .cg-menu {gap:4px}
  .cg-key {margin-top:12px;gap:12px;font-size:11px}
  .cg-key span {gap:4px}
  /* Allow room for a wrapped legend and three pairs of readings on short phones. */
  #ic-plot {height:clamp(160px,100dvh - 360px,235px)}
  #ic-mobile {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:18px;grid-auto-rows:minmax(23px,auto);margin-top:10px;align-items:center}
  #ic-mobile .ic-pair {display:flex;justify-content:space-between;align-items:center;gap:6px;font-size:12px;letter-spacing:-.018em}
  #ic-mobile .ic-pair b {font-weight:600}
  .ic-strip {gap:3px;margin:12px 0}
  .ic-player {gap:2px}
  .ic-trailing {gap:9px}
  .ic-transport {gap:1px}
  .ic-player #ic-play {width:131px;gap:5px;font-size:13px}
  .ic-speed {min-width:52px;padding:0 6px;font-size:12px}
  #ic-count {font-size:12px}
}
@container (max-width:326px) {
  #ic-count {display:none}
  #ic-mobile {column-gap:12px}
  #ic-mobile .ic-pair {font-size:11px}
  .cg-key {gap:9px}
}
.ic-horizons #ic-mobile {
  display:grid; align-items:center; grid-auto-rows:19px; margin:0; gap:0;
  font-size:12px; font-weight:600; text-align:center;
}
.ic-horizons #ic-mobile i { justify-self:center; width:10px; height:9px; border-radius:2px; }
.ic-benchmark {flex-basis:100%;min-height:1lh}
@container (max-width:420px) {
  /* Keep the controls stable when a longer slide title wraps. */
  h2 {min-height:2.4em}
}
@container (max-width:350px) {
  .ic-horizons #ic-mobile {font-size:11px}
  .ic-horizons #ic-key {min-height:36px}
  .ic-horizons #ic-key:has(.ic-benchmark) {min-height:55px}
}
@media (prefers-reduced-motion:reduce) {
  * {transition:none!important}
}
dialog {padding:0;border:0;background:transparent;border-radius:22px;max-height:calc(100dvh - 20px);width: min(1000px, 96vw);max-width:none;overscroll-behavior:contain;box-shadow:0 18px 75px #06192d42}
dialog::backdrop {background:#06182c70;backdrop-filter:blur(6px)}
#ic-exit {display:inline-flex;align-items:center;justify-self:start;gap:4px;background:none;color:var(--fill);padding:0;border:0;font:inherit;font-weight:500;margin:0 0 3px -2px;min-height:22px}
button {cursor:pointer}
button:focus-visible,select:focus-visible {outline:2px solid var(--fill);outline-offset:3px}
.cg-heading {min-width:0}
#ic-title {display:block;overflow-wrap:anywhere}
#ic-month {font-size:13px}
#ic-up {text-overflow:ellipsis;overflow:hidden;white-space:nowrap}
.cg-key {flex-wrap:wrap;row-gap:5px;min-height:18px}
.cg-key i {width:11px;height:9px;border-radius:2px;display:inline-block}
.ic-transport, .ic-trailing {flex-shrink:0}
.ic-pair span {overflow-wrap:anywhere}
#ic-message {text-align:center;padding:44px 4px;color:var(--sub)}
#ic-message button {display:block;color:var(--fill);font:inherit;background:none;margin:20px auto 0;border:0;padding:10px 18px}
[hidden] {display:none!important}
@media (pointer:coarse) {#ic-exit {min-height:44px}}
@media(max-height:540px) {
  #cg-measures {padding:9px 16px}
  h2,#ic-total {font-size:19px;min-height:20px}
  .cg-key {margin:6px 0 0}
  #ic-player {display:flex;flex-direction:column;height:calc(100dvh - 44px)}
  #ic-plot {height:auto;flex:1;min-height:100px}
  #ic-player > :not(#ic-plot) {flex-shrink:0}
  .cg-menu select {max-height:100%}
  #ic-mobile {margin-top:2px}
  #ic-compare {margin:2px 0;gap:8px;min-height:16px}
  #ic-compare span {flex:none;display:flex;gap:4px;font-size:11px}
  #ic-compare b {flex-basis:auto;font-size:12px}
  .ic-strip {margin:6px 0}
  #ic-exit,.ic-fit {min-height:24px}
}
@media(max-height:540px) and (min-width:480px) {
  header {grid-template-columns:auto minmax(0,1fr) auto auto;column-gap:12px}
  .ic-fit {order:1;font-size:12px}
  #ic-scale {display:none}
  #ic-exit {margin-bottom:0}
  #ic-total:empty {display:none}
}
@media(max-height:340px) {
  .cg-key {margin-top:2px}
  .ic-strip {margin:3px 0}
}
@media(max-height:300px) and (min-width:480px) {
  /* Keep the transport visible and leave six side readings room to breathe. */
  #ic-exit span span {display:none}
  dialog {max-height:calc(100dvh - 10px)}
  #cg-measures {padding-block:6px}
  #ic-player {height:calc(100dvh - 24px)}
  header {column-gap:8px}
  .cg-metric {display:flex;align-items:center;gap:6px}
  #ic-month {margin:0}
  h2 {font-size:17px}
}
@media(max-height:370px) and (min-width:480px) {
  .ic-horizons #ic-month {line-height:26px;margin:0}
  .ic-horizons #ic-mobile {grid-auto-rows:15px;font-size:11px}
  .ic-horizons #ic-plot {min-height:74px}
}
</style>
<dialog id="chart-slideshow" aria-label="Chart slideshow">
<div id="cg-measures">
<div id="ic-message" role="status">Preparing slideshow…<button id="ic-cancel" type="button">Cancel</button></div>
<section id="ic-player" hidden>
  <header>
    <button type="button" id="ic-exit" aria-label="Exit slideshow"><svg width="12" height="15" viewBox="0 0 12 16" aria-hidden="true"><path d="M8.5 2.6 3 8l5.5 5.4" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg><span>Exit<span> slideshow</span></span></button>
    <label class="ic-fit" title="Fit the y-axis to each slide. Uncheck to use the same scale throughout."><span id="ic-scale" aria-hidden="true"></span><input id="ic-fit" type="checkbox" checked>Fit slide</label>
    <div class="cg-heading">
      <h2 class="cg-menu">
        <span id="ic-title"></span>
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="m3 6 5 5 5-5" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>
        <select id="ic-picker" aria-label="Choose slide"></select>
      </h2>
    </div>
    <div class="cg-metric">
      <div class="cg-context" id="ic-month"></div>
      <div id="ic-total"></div>
    </div>
  </header>
  <div class="cg-key" id="ic-key"><div id="ic-labels"></div></div>
  <div id="ic-compare" hidden></div>
  <div id="ic-plot">
    <svg id="ic-view" role="img" aria-label="Chart">
      <defs><clipPath id="ic-bounds"><rect id="ic-window"/></clipPath></defs>
      <g id="ic-grid"></g><g id="ic-columns"></g><g id="ic-line"></g><g id="ic-readout"></g>
    </svg>
    <div id="ic-hit" role="slider" tabindex="0" aria-label="Inspect readings" aria-valuemin="1"></div>
  </div>
  <div id="ic-mobile"></div>
  <div class="ic-strip" aria-hidden="true"></div>
  <div class="ic-player">
    <div class="ic-transport">
      <button type="button" id="ic-prev" aria-label="Previous slide">
        <svg width="19" height="19" viewBox="0 0 20 20" aria-hidden="true"><path d="M3 3.6c0-1.6 2.2-1.6 2.2 0v5l10.2-6c1-.6 2.1-.2 2.1 1.1v12.6c0 1.3-1.1 1.7-2.1 1.1l-10.2-6v5c0 1.6-2.2 1.6-2.2 0Z"/></svg>
      </button>
      <button type="button" id="ic-play">
        <svg width="16" height="16" viewBox="0 0 18 18" aria-hidden="true"><path id="ic-playicon" d="M3 2.7c0-1.3 1.2-2 2.3-1.3l10.5 6.3c1 .6 1 2 0 2.6L5.3 16.6c-1.1.7-2.3 0-2.3-1.3Z"/></svg>
        <span>Resume</span>
      </button>
      <button type="button" id="ic-next" aria-label="Next slide">
        <svg width="19" height="19" viewBox="0 0 20 20" aria-hidden="true"><path d="M17 3.6c0-1.6-2.2-1.6-2.2 0v5l-10.2-6c-1-.6-2.1-.2-2.1 1.1v12.6c0 1.3 1.1 1.7 2.1 1.1l10.2-6v5c0 1.6 2.2 1.6 2.2 0Z"/></svg>
      </button>
    </div>
    <div class="ic-ahead">Next<span id="ic-up"></span></div>
    <div class="ic-trailing">
      <span id="ic-count"></span>
      <label class="cg-menu ic-speed">
        <span id="ic-pace"></span>
        <svg viewBox="0 0 14 14" width="12" height="12" aria-hidden="true"><path d="m2.8 5.4 4.2 4 4.2-4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>
        <select id="ic-speed" aria-label="Playback speed">
          <option value="0.5">0.5×</option><option value="1">1×</option><option value="1.25" selected>1.25×</option><option value="1.5">1.5×</option><option value="2">2×</option>
        </select>
      </label>
    </div>
  </div>
  <div class="ic-access" aria-live="polite" aria-atomic="true" id="ic-description"></div>
</section>
</div>
</dialog>`;

const finite=Number.isFinite;
const clamp=x=>Math.max(0,Math.min(x,1));
const smooth=x=>{const t=clamp(x);return t*t*(3-2*t)};
const mix=(a,b,t)=>a+(b-a)*t;
const number=(v,digits=2)=>!finite(v)?"—":(v<-.5*10**-digits?"−":"")+
  Math.abs(v).toLocaleString("en-US",{minimumFractionDigits:digits,maximumFractionDigits:digits});
const esc=s=>String(s).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
// Limit the tint so even pale bar colors remain legible on white.
const ink=c=>"color-mix(in srgb,"+c+" 38%,var(--text))";
const fmt=x=>Math.round(x*100)/100;
const text=(x,y,label,color="var(--sub)",size=12,align="middle",weight=400)=>
  '<text x="'+fmt(x)+'" y="'+fmt(y)+'" dominant-baseline="middle" text-anchor="'+align+'" fill="'+color+
  '" font-size="'+size+'" font-weight="'+weight+'">'+esc(label)+'</text>';
const path=(d,color,w=1,opacity=1)=>'<path d="'+d+'" fill="none" stroke="'+color+
  '" stroke-width="'+w+'" opacity="'+opacity+'" stroke-linejoin="round" stroke-linecap="round"/>';
const bar=(x,w,a,b)=>"M"+fmt(x)+" "+fmt(a)+"h"+fmt(w)+"V"+fmt(b)+"h-"+fmt(w)+"Z";
const fill=(d,c)=>'<path d="'+d+'" fill="'+c+'"/>';
const dot=(x,y,c)=>'<circle cx="'+x+'" cy="'+y+'" r="3.1" fill="'+c+'"/>';

function tickSize(span){
  const raw=span/10,power=10**Math.floor(Math.log10(raw));
  return [1,2,2.5,5,10].find(n=>n*power>=raw)*power;
}
function tickDigits(tick){
  let digits=0;
  while(digits<5 && Math.abs(tick*10**digits-Math.round(tick*10**digits))>1e-8)digits++;
  return digits;
}
// Resolve each slide and the optional shared axis before playback. Include both sides of a
// diverging stack, floating waterfall bars and any independent total line.
export function fixedScale({kind,frames},fit=false) {
  // Fitting may crop a line's unused range. Bars need their zero baseline.
  const bounds=kind==="curve" || (fit && kind==="lines");
  let low=bounds?Infinity:0,high=bounds?-Infinity:0;
  const include=v=>{if(finite(v)){low=Math.min(low,v);high=Math.max(high,v)}};
  for (const frame of frames) {
    frame.values?.forEach(include);
    frame.bars?.forEach(b=>{include(b.low);include(b.high)});
    frame.groups?.forEach(group=>group.values.forEach(include));
    if(kind==="stack"){
      frame.values.forEach((_,i)=>{
        let positive=0,negative=0;
        for(const part of frame.series){
          const v=part.values[i]||0;
          if(v>=0)positive+=v;else negative+=v;
        }
        include(negative);include(positive);
      });
    }else frame.series?.forEach(s=>s.values.forEach(include));
  }
  if(!finite(low)||!finite(high))throw Error("No observations");
  if(low===high){low-=1;high+=1}
  const tick=tickSize(high-low);
  return {min:Math.floor(low/tick)*tick,max:Math.ceil(high/tick)*tick,tick};
}

const changed=(a,b)=>a.min!==b.min || a.max!==b.max;
export function transitionScale(a,b,t){
  if(t===1 || !changed(a,b))return b;
  if(t===0)return a;
  const min=mix(a.min,b.min,t),max=mix(a.max,b.max,t);
  return {min,max,tick:tickSize(max-min)};
}

// Describe the same month as the visible stack, including a published rate
// when the component breakdown is unavailable.
export function stackReading(frame,i) {
  const value=frame.values[i];
  const missing=finite(value) && frame.series.some(s=>!finite(s.values[i]));
  const note=missing?"Breakdown unavailable":frame.note;
  const total=finite(value)?number(value)+"%":"—";
  const context=[frame.name,frame.unit,frame.labels[i],total,note].filter(Boolean).join(" · ");
  const rows=frame.series.map(s=>s.label+" "+number(s.values[i]));
  if(frame.estimatedParts)rows.unshift("Estimated contributions (pp)");
  return {note,description:context+". "+rows.join(". ")};
}

// A 480px landscape viewport leaves about 427px inside the dialog.
// Below that, keep the two-column readout under the plot on narrow phones.
export function compactPlot(width,viewportHeight,side) {
  return width<=525 && !(side && width>=420 && viewportHeight<=540);
}

export async function present(button,load) {
  if(document.getElementById("slideshow-host"))return;
  const host=document.createElement("div");
  host.id="slideshow-host";
  const root=host.attachShadow({mode:"open"});
  root.innerHTML=markup;
  document.body.append(host);
  const $=id=>root.getElementById("ic-"+id);
  const dialog=root.querySelector("dialog");
  let dispose;
  const previous=document.documentElement.style.overflow;
  document.documentElement.style.overflow="hidden";
  dialog.addEventListener("close",()=>{
    dispose?.();
    host.remove();
    document.documentElement.style.overflow=previous;
    // Crossing the mobile breakpoint moves the launcher to a different toolbar.
    const launcher=button.isConnected?button:document.querySelector('.slideshow-launch[data-show="'+button.dataset.show+'"]');
    launcher?.focus({preventScroll:true});
  },{once:true});
  $("exit").onclick=$("cancel").onclick=()=>dialog.close();
  dialog.addEventListener("click",e=>{if(e.target===dialog)dialog.close()});
  dialog.showModal();
  try{
    // Release the launcher's busy state on Cancel even if the shared data load is still pending.
    const closed=new Promise(resolve=>dialog.addEventListener("close",resolve,{once:true}));
    const deck=await Promise.race([load(),closed]);
    if(!dialog.open)return;
    if(deck.frames.length<2)throw Error("Too few observations");
    $("message").hidden=true;
    $("player").hidden=false;
    dispose=playDeck(root,$,deck);
    $("exit").focus({preventScroll:true});
  }catch(error){
    if(!dialog.open)return;
    console.error("Chart slideshow",error);
    $("player").hidden=true;
    $("message").hidden=false;
    $("message").firstChild.textContent="Not enough data for this slideshow. Try a different date range.";
    $("cancel").textContent="Back to chart";
    $("cancel").focus();
  }
}

function playDeck(root,$,deck) {
  const {frames,kind,format,compare}=deck;
  const stack=kind==="stack",curve=kind==="curve",waterfall=kind==="waterfall",horizons=kind==="horizons";
  const columns=waterfall||horizons;
  $("player").classList.toggle("ic-horizons",horizons);
  $("player").classList.toggle("ic-compare",!!compare);
  $("compare").hidden=!compare;
  const maxGroups=horizons?Math.max(...frames.map(m=>m.groups.length)):0;
  const partialBenchmark=horizons && frames.some(m=>m.benchmark);
  const shared=fixedScale(deck);
  const scales=frames.map(frame=>fixedScale({kind,frames:[frame]},true));
  const fit=$("fit");
  fit.checked=true;
  const scaleAt=i=>fit.checked?scales[i]:shared;
  // Reserve the same gutter while labels, precision and ranges change.
  const gutter=Math.max(26,...[shared,...scales].map(s=>{
    const digits=tickDigits(s.tick);
    return 10+7*Math.max(number(s.min,digits).length,number(s.max,digits).length);
  }));
  const count=frames.length;
  const reduced=matchMedia("(prefers-reduced-motion: reduce)");
  const rail=root.querySelector(".ic-strip");
  if(count===15)rail.classList.add("pair");
  const tracks=frames.map((f,i)=>{
    $("picker").append(new Option(f.name,i));
    const track=document.createElement("i"),active=document.createElement("b");
    track.append(active);rail.append(track);
    return active;
  });
  const button=$("play"),icon=$("playicon"),playPath=icon.getAttribute("d");
  let index=Math.max(0,frames.findIndex(f=>f.key===deck.active)),prior=index;
  let progress=1,playing=true,speed=Number($("speed").value),elapsed=0,stamp=0,raf=0,inspect=-1,holding=false;
  let width,height,left,right,bottom,small,compactValues,top=15;
  const side=!columns&&!compare&&!curve&&frames.some(f=>f.series.length>1);
  let axis=scaleAt(index),cueTimer;
  const y=(value,s=axis)=>top+(s.max-value)*(bottom-top)/(s.max-s.min);
  const range=s=>"Y-axis "+[s.min,s.max].map(v=>number(v,tickDigits(s.tick))).join(" to ");
  function cueScale(from,to){
    clearTimeout(cueTimer);
    $("player").classList.toggle("ic-rescaling",changed(from,to));
    if(!changed(from,to))return;
    $("scale").textContent=range(to);
    cueTimer=setTimeout(()=>$("player").classList.remove("ic-rescaling"),1500);
  }
  const display=v=>!finite(v)?"—":format==="usd"?"$"+number(v):format==="count"?number(v,0):number(v)+"%";
  const interval=4600;
  function grid(){
    let svg="";
    const {min,max,tick}=axis,digits=tickDigits(tick);
    const stride=Math.max(1,Math.ceil(17*(max-min)/((bottom-top)*tick)));
    // Anchor ticks to real values. A label follows its gridline as the
    // scale expands or contracts, including the zero line on bar charts.
    for(let i=Math.ceil(min/tick-1e-8);i<=Math.floor(max/tick+1e-8);i++){
      if(i%stride)continue;
      const v=i*tick,py=fmt(y(v));
      svg+=path("M"+left+" "+py+"H"+right,i?"var(--rule)":"var(--zero)")+
        text(left-7,py,number(v,digits),"currentColor",small?11:12,"end");
    }
    $("grid").innerHTML=svg;
  }
  function layout(){
    width=$("plot").clientWidth;height=$("plot").clientHeight;
    if(!width)return;
    small=compactPlot(width,innerHeight,side);
    left=gutter;
    // Center month labels on the corresponding points, including the
    // last one. Leave space for half a month label at the right edge.
    const dated=!columns&&!curve&&frames[0].labels.length<=36;
    right=width-(!side||small?(dated?25:8):width<640?160:185);
    // Choose the same label layout for the entire deck, even on a one-series slide.
    compactValues=horizons && (right-left)*.75/frames[0].labels.length/maxGroups<31;
    bottom=height-(horizons&&compactValues&&!small?31:columns?47:31);
    $("view").setAttribute("viewBox","0 0 "+width+" "+height);
    for(const [key,v] of Object.entries({x:left-2,y:top-2,width:right-left+4,height:bottom-top+4}))
      $("window").setAttribute(key,v);
    Object.assign($("hit").style,{left:left+"px",width:(right-left)+"px",top:top+"px",height:(bottom-top)+"px"});
    $("hit").hidden=columns;
    $("mobile").hidden=!compactValues && (!side||!small);
    if(compactValues){
      const rows=$("mobile");
      rows.style.gridTemplateColumns=left+"px repeat("+frames[0].labels.length+",minmax(0,1fr))";
      rows.style.paddingRight=(width-right)+"px";
      rows.style.gridTemplateRows="repeat("+maxGroups+", "+getComputedStyle(rows).gridAutoRows+")";
    }
    if(side)$("mobile").style.minHeight=23*Math.ceil(Math.max(...frames.map(f=>f.series.length))/2)+"px";
    grid();draw();
  }
  function details(m){
    $("title").textContent=m.name;
    const context=[m.name,m.unit,m.note,m.benchmark].filter(Boolean).join(" · ");
    $("view").setAttribute("aria-label",context+" · "+range(scaleAt(m===frames[index]?index:prior)));
    const key=$("labels");
    key.replaceChildren();
    announcedFrame=null; // Restore the inspected month's status on the rebuilt legend.
    const label=(name,color)=>{
      const span=document.createElement("span");
      if(color){
        const dot=document.createElement("i");
        dot.style.backgroundColor=color;span.append(dot);
      }
      span.append(name);key.append(span);
    };
    if(stack){
      const colors=m.series.slice(0,3).map(b=>b.color);
      label(m.estimatedParts?"Est. contributions (pp)":"Contributions (pp)");
      const icon=document.createElement("i");
      icon.style.background="linear-gradient(90deg,"+colors.map((c,i)=>c+" "+i*100/colors.length+"% "+(i+1)*100/colors.length+"%").join(",")+")";
      key.lastChild.prepend(icon);
    }
    label(m.unit);
    if(stack){
      const mark=document.createElement("i");
      mark.style.cssText="height:2px;width:17px;background:var(--trace)";
      key.lastChild.prepend(mark);
    }
    if((m.note || m.estimatedParts)&&!horizons){
      label(m.note);
      if(stack)key.lastChild.id="ic-breakdown";
    }
    if(horizons)m.groups.forEach(g=>label(g.label,g.color));
    if(partialBenchmark){
      // Reserve a row across slides. One common count covers all groups
      // only when every group has exactly the same partial sample size.
      const counts=m.benchmark?.match(/\d+ of \d+ months/g) || [];
      const shared=counts.length===m.groups.length && new Set(counts).size===1;
      label(shared?"Partial benchmark · "+counts[0]:m.benchmark || "");
      key.lastChild.className="ic-benchmark";
    }
    if(!columns)return; // readout announces the inspected date and values.
    const info=m.bars?.map(b=>b.label+" "+number(b.total?b.high:b.delta)) ||
      m.groups.map(g=>g.label+" "+g.values.map((v,i)=>m.labels[i]+" "+number(v)+"%").join(", "));
    $("description").textContent=context+". "+info.join(". ");
  }
  function captions(m,x,n){
    const labels=m.labels;
    let out="";
    const limit=Math.max(2,Math.floor((right-left)/(small?65:76)));
    if(m.edges){
      const stride=limit>=10?1:limit>=5?2:5;
      m.edges.forEach((years,i)=>{
        if(years%stride===0)out+=text(x(i-.5),bottom+19,years?years+"y":"Now","var(--sub)",small?11:12);
      });
    }else if(curve){
      // Delivery months vary by futures vintage. Leave the same clearance
      // between endpoint labels and their neighbors as between inner ticks.
      const stride=Math.ceil(n/limit);
      const used=1+Math.floor((n-1)/stride);
      for(let i=0;i<used;i++){
        const j=Math.round(i*(n-1)/(used-1));
        const center=Math.max(30,Math.min(width-30,x(j)));
        out+=text(center,bottom+19,labels[j],"var(--sub)",small?11:12);
      }
    }else{
      const years=m.dates.filter(d=>d.endsWith("-01")).length;
      if(years>=3){
        const step=Math.ceil(years/limit);
        let nYear=0;
        m.dates.forEach((d,j)=>{
          if(d.endsWith("-01")&&nYear++%step===0)
            out+=text(x(j),bottom+19,d.slice(0,4),"var(--sub)",small?11:12,j===0?"start":j>=n-2?"end":"middle");
        });
      }else{
        // Slides share the same calendar even when one index is a month
        // behind. Label its last observation, not the empty slot after it.
        const count=Math.min(m.end+1,Math.max(1,Math.floor(limit*(m.end+1)/n)));
        for(let i=0;i<count;i++){
          const j=count===1?m.end:Math.round(i*m.end/(count-1));
          out+=text(x(j),bottom+19,labels[j],"var(--sub)",11);
        }
      }
    }
    return out;
  }

  // Keep a stable slot for each shared component as segments grow or shrink.
  const slot=s=>s.slot??s.color;
  const slots=stack?[...new Map(frames.flatMap(f=>f.series.map(s=>[slot(s),s]))).values()]:[];
  if(stack)for(const m of frames)m.layers=slots.map(layer=>m.series.find(s=>slot(s)===slot(layer)));
  // A point with no counterpart stays at its own height as it fades.
  function movingY(va,vb,t){
    if(!finite(va))return y(vb,scaleAt(index));
    if(!finite(vb))return y(va,scaleAt(prior));
    return y(mix(va,vb,t));
  }
  function stackPlot(a,b,n,x,step,t){
    const paths=slots.map(()=>""),w=step*(step<2?1:.84);
    const rescaling=changed(scaleAt(prior),scaleAt(index));
    let line="",gap=true;
    for(let j=0;j<n;j++){
      // Stagger only on equal axes. Otherwise the bar and its scale must
      // advance together, or a shrinking range can cut off the last bars.
      const r=rescaling||progress===1?t:smooth((progress-.14*j/n)/.86);
      let pos=0,neg=0;
      for(let k=0;k<slots.length;k++){
        const v=mix(a.layers[k]?.values[j]||0,b.layers[k]?.values[j]||0,r);
        if(Math.abs(v)<.000001)continue;
        const v0=v>=0?pos:neg;
        if(v>=0)pos+=v;else neg+=v;
        paths[k]+=bar(x(j)-w/2,w,y(v0),y(v0+v));
      }
      const va=a.values[j],vb=b.values[j];
      if(!finite(r<.5?va:vb)){gap=true;continue}
      line+=(gap?"M":"L")+fmt(x(j))+" "+fmt(movingY(va,vb,r));
      gap=false;
    }
    $("columns").innerHTML=paths.map((d,i)=>d?fill(d,slots[i].color):"").join("");
    const m=progress<.5?a:b;
    $("line").innerHTML=path(line,"var(--trace)",small?1.7:2.1)+
      (progress===1&&finite(m.values[m.end])?dot(x(m.end),y(m.values[m.end]),"var(--trace)"):"");
  }
  function linePaths(a,b,n,x,t,domain){
    let svg="";
    for(let k=0;k<Math.max(a.series.length,b.series.length);k++){
      const before=a.series[k],after=b.series[k],series=after||before;
      let d="",gap=true;
      for(let j=0;j<n;j++){
        const va=before?.values[j],vb=after?.values[j];
        if(!finite(t<.5?va:vb)){
          if(b.step&&!gap)d+="H"+fmt(x(j-.5));
          gap=true;continue;
        }
        const px=fmt(x(j)),py=fmt(domain?y(vb,domain):movingY(va,vb,t));
        if(b.step)d+=gap?"M"+fmt(x(j-.5))+" "+py+"H"+px:"H"+fmt(x(j-.5))+"V"+py+"H"+px;
        else d+=(gap?"M":"L")+px+" "+py;
        if(b.step&&j===n-1)d+="H"+fmt(x(j+.5));
        gap=false;
      }
      if(!d)continue;
      svg+=path(d,series.color,2.4);
      const end=curve ? (inspect<0?b.reference:inspect) : after?.values.findLastIndex(finite);
      if(progress===1 && end>=0 && finite(after?.values[end]))svg+=dot(x(end),y(after.values[end]),series.color);
    }
    return svg;
  }
  function frameScaleX(frame){
    // Use the same elapsed-time scale in transitions, settled frames and hit testing.
    const {edges,labels}=frame;
    const step=(right-left)/labels.length;
    if(!edges)return i=>left+step*(i+.5);
    return i=>{
      const j=Math.floor(i+.5);
      const years=i===j ? (edges[j]+edges[j+1])/2 : edges[j];
      return left+(right-left)*years/edges.at(-1);
    };
  }
  function linePlot(a,b,n,x,t){
    if(curve && progress<1){
      // Keep actual observations intact while switching date groups,
      // even if the two groups have the same number of maturities.
      const layer=(frame,opacity,domain)=>{
        const size=frame.labels.length;
        const at=frameScaleX(frame);
        // Reproject the entire curve into the moving axis without
        // interpolating prices between maturities or inventing readings.
        const scale=(domain.max-domain.min)/(axis.max-axis.min);
        const transform="translate(0 "+(y(domain.max)-top*scale)+") scale(1 "+scale+")";
        return '<g opacity="'+opacity+'" transform="'+transform+'">'+linePaths(frame,frame,size,at,1,domain)+'</g>';
      };
      $("line").innerHTML='<g clip-path="url(#ic-bounds)">'+layer(a,1-t,scaleAt(prior))+layer(b,t,scaleAt(index))+'</g>';
    }else $("line").innerHTML=linePaths(a,b,n,x,t);
  }

  let announcedFrame,announcedIndex;
  function readout(m,i,x,step,alpha){
    const rows=[];
    // The fading labels report actual readings from one slide, never a
    // transient value. Keep their anchors within that slide's own bounds.
    const domain=scaleAt(m===frames[index]?index:prior);
    let pos=0,neg=0,out="";
    const value=m.values[i];
    $("month").textContent=m.labels[i];
    $("total").textContent=(side||compare)&&!stack?"":display(value);
    if(announcedFrame!==m || announcedIndex!==i){
      let description;
      if(stack){
        const reading=stackReading(m,i);
        if($("breakdown")){
          $("breakdown").textContent=reading.note;
          $("breakdown").hidden=!reading.note;
        }
        description=reading.description;
      }else{
        const readings=m.series.map(s=>s.label+" "+display(s.values[i]));
        description=[m.name,m.unit,m.note,m.labels[i],...readings].filter(Boolean).join(" · ");
        if(compare){
          $("compare").replaceChildren(...m.series.map(s=>{
            const row=document.createElement("span"),swatch=document.createElement("i"),v=document.createElement("b");
            const label=document.createElement("small");
            label.textContent=s.label;
            swatch.style.backgroundColor=s.color;
            v.textContent=display(s.values[i]);
            row.append(swatch,label,v);
            return row;
          }));
        }
      }
      $("hit").setAttribute("aria-valuemax",m.end+1);
      $("hit").setAttribute("aria-valuenow",i+1);
      $("hit").setAttribute("aria-valuetext",description);
      $("description").textContent=description;
      announcedFrame=m;
      announcedIndex=i;
    }
    if(inspect>=0 || curve)out+=path("M"+x(i)+" "+top+"V"+bottom,"var(--trace)",1,.32);
    for(const part of stack?m.layers:m.series){
      if(!part)continue;
      const v=part.values[i],base=v>=0?pos:neg;
      if(v>=0)pos+=v||0;else neg+=v||0;
      const anchor=finite(v)?y(stack?base+v/2:v,domain):bottom;
      if(inspect>=0&&!curve&&!stack&&finite(v))out+=dot(x(i),anchor,part.color);
      rows.push({name:part.label,value:format==="count"?number(v,0):number(v),anchor,cy:anchor,color:ink(part.color)});
    }
    if(inspect>=0&&stack&&finite(value))out+=dot(x(i),y(value),"var(--trace)");
    if(side&&small){
      if(stack)rows.reverse();
      $("mobile").innerHTML=rows.map(r=>'<span class="ic-pair" style="color:'+r.color+'"><span>'+esc(r.name)+'</span><b>'+r.value+'</b></span>').join("");
      $("mobile").style.opacity=alpha;
    }else if(side){
      const spacing=Math.min(23,(bottom-top-6)/Math.max(1,rows.length-1));
      rows.sort((a,b)=>a.anchor-b.anchor);
      for(let n=1;n<rows.length;n++)rows[n].cy=Math.max(rows[n].cy,rows[n-1].cy+spacing);
      const shift=rows.reduce((s,r)=>s+r.anchor-r.cy,0)/rows.length;
      const move=Math.max(top-rows[0].cy,Math.min(shift,bottom-rows.at(-1).cy));
      const font=width<640?11.5:12.5;
      for(const row of rows){
        const py=row.cy+move;
        if(inspect<0&&row.value!=="—")out+=path("M"+(x(i)+(stack?step/2:0))+" "+row.anchor+"L"+(right+12)+" "+py,row.color,1,.7);
        out+=text(right+17,py,row.name,row.color,font,"start",500)+text(width-1,py,row.value,row.color,font,"end",600);
      }
    }
    return out;
  }
  function columnsPlot(a,b,m,t){
    const n=waterfall?m.bars.length:m.labels.length;
    const w=(right-left)/n,fs=small?11:12;
    let svg="",labels="";
    const split=(s,i)=>{
      const words=String(s).split(" ");
      const x=left+w*(i+.5);
      if(small&&words.length>1){
        if(!waterfall&&i===n-1)words[0]=words[0].slice(0,4)+"–"+words[0].slice(-2);
        return text(x,bottom+13,words[0],"var(--sub)",fs)+text(x,bottom+28,words.slice(1).join(" "),"var(--sub)",fs);
      }
      // Negative values sit below their bars, up to 10px past the axis.
      const offset=horizons&&!compactValues?30:17;
      return text(x,bottom+offset,s,"var(--sub)",fs);
    };
    if(waterfall){
      const palette={Energy:"#505050",Food:"#79c8e3","Core goods":"#ffc428",Shelter:"#8fad3c",Housing:"#8fad3c",Supercore:"#2d5c86"};
      const last=m.bars.at(-1);
      $("month").textContent=last.label;
      $("total").textContent=display(last.high);
      m.bars.forEach((item,i)=>{
        const base=left+w*i;
        const same=a.bars.length===b.bars.length;
        const old=same||m===a?a.bars[i]:{low:0,high:0};
        const next=same||m===b?b.bars[i]:{low:0,high:0};
        const v0=mix(old.low,next.low,t),v1=mix(old.high,next.high,t);
        const y0=y(v0),y1=y(v1);
        const h=Math.max(.85,Math.abs(y1-y0));
        svg+=fill(bar(base+w*.16,w*.68,Math.min(y0,y1),Math.min(y0,y1)+h),palette[item.label]||"#193653");
        if(item!==last)svg+=path("M"+(base+.84*w)+" "+y1+"h"+w*.32,"#94a1b3");
        const value=item.total?item.high:item.delta;
        const label=(!item.total&&value>=.005?"+":"")+number(value);
        labels+=text(base+w/2,Math.min(y0,y1)-10,label,"var(--text)",small&&n>6?10.5:fs,"middle",500);
        if(w<62){
          // Stagger adjacent labels on phones instead of squeezing the type.
          const value=item.total?item.label.replace(/ (\d\d)(\d\d)$/," ’$2"):item.label;
          labels+=text(base+w/2,bottom+(i%2?30:13),value,"var(--sub)",11);
        }else labels+=split(item.label,i);
      });
      if(a.bars.length!==b.bars.length)svg='<g opacity="'+Math.abs(1-2*t)+'">'+svg+'</g>';
    }else{
      $("month").textContent=m.note;
      $("total").textContent="";
      const count=m.groups.length;
      m.labels.forEach((label,j)=>{
        const barW=w*.75/count;
        m.groups.forEach((g,k)=>{
          const x=left+w*j+w*.125+barW*(k+.04);
          const v=g.values[j],va=a.groups[k]?.values[j]??0,vb=b.groups[k]?.values[j]??0;
          const py=y(mix(va,vb,t));
          svg+=fill(bar(x,barW*.92,y(0),py),g.color);
          if(!compactValues)labels+=text(x+barW*.46,py+(v>=0?-9:10),number(v,1),"var(--text)",fs);
        });
        labels+=split(label,j);
      });
      if(compactValues){
        // The first column is exactly the axis gutter. Each value sits under its own bar group.
        $("mobile").style.opacity=$("readout").style.opacity;
        $("mobile").innerHTML=m.groups.map(g=>'<i title="'+esc(g.label)+'" style="background:'+g.color+'"></i>'+
          g.values.map((v,j)=>'<span aria-label="'+esc(g.label+' '+m.labels[j]+' '+number(v,1))+
            '" style="color:'+ink(g.color)+'">'+number(v,1)+'</span>').join("")).join("");
      }
    }
    $("columns").innerHTML=svg;
    $("readout").innerHTML=labels;
  }
  function draw(){
    if(!width)return;
    const a=frames[prior],b=frames[index],m=progress<.5?a:b;
    const t=smooth(progress),alpha=smooth(Math.abs(progress*2-1));
    const next=transitionScale(scaleAt(prior),scaleAt(index),t);
    if(axis!==next){axis=next;grid()}
    if($("title").textContent!==m.name || !$("key").childElementCount)details(m);
    for(const id of ["title","month","total","readout","key","compare"])$(id).style.opacity=alpha;
    if(columns){columnsPlot(a,b,m,t);return}
    const n=m.labels.length,step=(right-left)/n;
    const x=frameScaleX(m);
    if(stack)stackPlot(a,b,n,x,step,t);else linePlot(a,b,n,x,t);
    const i=inspect<0?(m.reference??m.end):Math.min(inspect,m.end);
    $("readout").innerHTML=readout(m,i,x,step,alpha);
    const ticks=captions(m,x,n);
    $("line").insertAdjacentHTML("beforeend",curve && progress<1?'<g opacity="'+alpha+'">'+ticks+'</g>':ticks);
  }
  function controls(){
    $("picker").value=index;
    $("count").textContent=(index+1)+" of "+count;
    $("up").textContent=frames[(index+1)%count].name;
    $("pace").textContent=speed+"×";
    icon.setAttribute("d",playing?"M3 3Q3 2 4 2h2.5q1 0 1 1v12q0 1-1 1H4q-1 0-1-1ZM10.5 3q0-1 1-1H14q1 0 1 1v12q0 1-1 1h-2.5q-1 0-1-1Z":playPath);
    button.querySelector("span").textContent=playing?"Pause":"Resume";
    tracks.forEach((fill,i)=>{
      fill.parentNode.classList.toggle("ic-current",i===index);
      fill.style.transform="scaleX("+(i<index?1:i>index?0:.06+.94*clamp(elapsed/interval))+")";
      fill.style.opacity=i<index?".38":"1";
    });
  }
  // Keep the chosen mode during playback and when stepping through slides.
  fit.onchange=()=>{
    cueScale(axis,scaleAt(index));
    progress=1;
    details(frames[index]);draw();
  };
  function move(next,manual=false){
    if(manual)playing=false;
    prior=index;index=(next+count)%count;elapsed=0;inspect=-1;holding=false;
    progress=reduced.matches||prior===index?1:0;
    cueScale(scaleAt(prior),scaleAt(index));
    // A slide change can arrive before ResizeObserver delivers the new plot size.
    const plot=$("plot");
    if(plot.clientWidth!==width||plot.clientHeight!==height)layout();
    else draw();
    controls();schedule();
  }
  function schedule(){
    if(!raf&&(playing||progress<1)&&!document.hidden)raf=requestAnimationFrame(tickFrame);
  }
  function tickFrame(now){
    raf=0;
    const dt=stamp?Math.min(now-stamp,75):0;
    stamp=now;
    if(progress<1){
      progress=reduced.matches?1:clamp(progress+dt*Math.sqrt(speed)/950);
      draw();
    }
    if(playing){
      elapsed+=dt*speed;
      if(elapsed>=interval)move(index+1);
      tracks[index].style.transform="scaleX("+(.06+.94*clamp(elapsed/interval))+")";
    }
    if(!playing&&progress===1)stamp=0;
    schedule();
  }
  button.onclick=()=>{
    playing=!playing;inspect=-1;stamp=0;
    if(!playing)progress=1;
    draw();controls();schedule();
  };
  $("prev").onclick=()=>move(index-1,true);
  $("next").onclick=()=>move(index+1,true);
  $("picker").onchange=e=>move(+e.target.value,true);
  $("speed").onchange=e=>{speed=+e.target.value;controls()};
  root.addEventListener("keydown",e=>{
    if(e.target.tagName==="SELECT"||e.metaKey||e.altKey||e.ctrlKey)return;
    if(["ArrowLeft","ArrowRight"].includes(e.key)){
      e.preventDefault();move(index+(e.key==="ArrowRight"?1:-1),true);
    }
  });
  const hit=$("hit");
  let keyboardReading=false;
  hit.onkeydown=e=>{
    if(!["ArrowLeft","ArrowDown","ArrowRight","ArrowUp","Home","End"].includes(e.key))return;
    e.preventDefault();e.stopPropagation();
    const frame=frames[index],at=inspect<0?(frame.reference??frame.end):inspect;
    const next=at+(["ArrowLeft","ArrowDown"].includes(e.key)?-1:1);
    keyboardReading=true;
    inspect=e.key==="Home"?0:e.key==="End"?frame.end:Math.max(0,Math.min(frame.end,next));
    playing=false;progress=1;controls();draw();
  };
  function sample(e){
    keyboardReading=false;
    const rect=hit.getBoundingClientRect(),frame=frames[index];
    const fraction=(e.clientX-rect.left)/rect.width;
    const slot=frame.edges ? frame.edges.findLastIndex(v=>v<=fraction*frame.edges.at(-1)) : Math.floor(fraction*frame.labels.length);
    const i=Math.min(frame.end,Math.max(0,slot));
    if(i!==inspect){inspect=i;draw()}
  }
  hit.onpointermove=e=>{if(progress===1&&!playing&&(e.pointerType==="mouse"||holding))sample(e)};
  hit.onpointerdown=e=>{playing=false;progress=1;holding=true;controls();sample(e);draw()};
  // Reflow can move the plot out from under a stationary pointer.
  hit.onpointerleave=e=>{if(e.pointerType==="mouse"&&!keyboardReading){inspect=-1;holding=false;draw()}};
  hit.onpointerup=()=>{holding=false};
  hit.onpointercancel=()=>{holding=false;inspect=-1;draw()};
  const visible=()=>{stamp=0;schedule()};
  const resize=new ResizeObserver(layout);
  controls();layout();schedule();
  resize.observe($("plot"));
  document.addEventListener("visibilitychange",visible);
  return ()=>{
    cancelAnimationFrame(raf);clearTimeout(cueTimer);resize.disconnect();
    document.removeEventListener("visibilitychange",visible);
  };
}
