'use strict';
const $=id=>document.getElementById(id), horizons=['monthly','annualized','three','six','year'];
const colors=['#174f7c','#8b4857','#669c99','#a88340','#6974a0'];
let data,chart,version,activeFamily='PCE',selected=['headline','core','trimmed'];
function latest(){return activeFamily==='PCE'?data.bea_through:activeFamily==='CPI'?data.series.filter(s=>s.family==='CPI').map(s=>s.through).sort().at(-1):data.latest_month||data.bea_through}
const month=s=>new Date(s+'-15T12:00:00Z').toLocaleDateString('en-US',{month:'short',year:'numeric',timeZone:'UTC'});
const format=v=>v===null||v===undefined?'—':v.toFixed(2);
function visibleDates(){return data.dates.map((d,i)=>({d,i})).filter(x=>x.d>=$('start').value&&x.d<=$('end').value)}
function renderTable(){
 $('indicators').replaceChildren();
 for(const s of data.series){
  if(activeFamily!=='All'&&s.family!==activeFamily)continue;
  const row=document.createElement('tr');row.classList.toggle('selected',selected.includes(s.id));
  const td=document.createElement('td'),label=document.createElement('label'),check=document.createElement('input');
  check.type='checkbox';check.checked=selected.includes(s.id);check.setAttribute('aria-label','Compare '+s.name);
  check.addEventListener('change',()=>{if(check.checked&&selected.length===5){check.checked=false;$('selection-status').textContent='Choose up to five indicators.';return} selected=check.checked?[...selected,s.id]:selected.filter(x=>x!==s.id);$('selection-status').textContent='';renderTable();draw()});
  label.append(check,document.createTextNode(s.name+(activeFamily==='All'&&s.family==='PCE'&&!s.name.includes('PCE')?' · PCE':'')));
  if(s.through<latest()){const tag=document.createElement('span');tag.className='date-tag';tag.textContent=month(s.through);label.append(tag)}
  const info=document.createElement('button');info.className='info';info.textContent='ⓘ';info.title=s.definition;info.setAttribute('aria-label','Definition: '+s.name);info.onclick=()=>{const existing=row.nextElementSibling;if(existing?.classList.contains('definition-row')){existing.remove();info.setAttribute('aria-expanded','false');return}const detail=document.createElement('tr');detail.className='definition-row';const cell=document.createElement('td');cell.colSpan=6;cell.style.cssText='white-space:normal;font-size:13px;text-align:left;color:#60727d;padding:10px';cell.textContent=s.definition;detail.append(cell);row.after(detail);info.setAttribute('aria-expanded','true')};
  label.append(info);td.append(label);row.append(td);
  const i=data.dates.indexOf(s.through);
  for(const h of horizons){const cell=document.createElement('td');cell.textContent=format(s.rates[h][i]);row.append(cell)}
  $('indicators').append(row);
 }
}
function draw(){
 $('csv').disabled=selected.length===0;$('png').disabled=selected.length===0;
 const dates=visibleDates(),rate=$('rate').value;
 const datasets=selected.map((id,j)=>{const s=data.series.find(x=>x.id===id);return{label:s.name,data:dates.map(x=>s.rates[rate][x.i]),borderColor:colors[j],backgroundColor:colors[j],borderWidth:2,pointRadius:0,pointHitRadius:12,tension:0,spanGaps:false}});
 $('legend').replaceChildren();datasets.forEach(d=>{const span=document.createElement('span'),swatch=document.createElement('i');swatch.className='swatch';swatch.style.background=d.borderColor;span.append(swatch,document.createTextNode(d.label));$('legend').append(span)});
 $('chart-note').textContent=rate==='three'&&selected.includes('trimmed')?'Dallas Fed does not publish a three-month trimmed mean rate.':rate==='monthly'&&selected.includes('trimmed')?'Trimmed mean monthly change is derived from the published one-month annual rate.':'';
 if(selected.some(id=>['cpi','core_cpi'].includes(id))&&dates.some((x,i)=>datasets.some(d=>['Headline CPI','Core CPI'].includes(d.label)&&d.data[i]===null)&&x.d>='2025-10'&&x.d<='2026-10'))$('chart-note').textContent+=($('chart-note').textContent?' ':'')+'Headline/core CPI gaps reflect missing BLS October 2025 data.';
 const cfg={labels:dates.map(x=>x.d),datasets};
 if(chart){chart.data=cfg;chart.update('none');return}
 chart=new Chart($('chart'),{type:'line',data:cfg,options:{responsive:true,maintainAspectRatio:false,animation:false,interaction:{intersect:false,mode:'index'},plugins:{legend:{display:false},tooltip:{callbacks:{title:items=>month(items[0].label),label:c=>c.dataset.label+': '+format(c.raw)+'%'}}},scales:{x:{grid:{display:false},ticks:{maxTicksLimit:window.innerWidth<640?4:7,maxRotation:0,font:{family:'Source Sans',size:12},callback:function(value){const d=this.getLabelForValue(value);return month(d)}}},y:{title:{display:true,text:'Percent',font:{family:'Source Sans',size:12}},grid:{color:c=>c.tick.value===0?'#b1bdc4':'#edf0f2'},ticks:{font:{family:'Source Sans',size:12}}}}}});
}
function setRange(years){const end=latest();$('end').value=end;$('start').value=years==='all'?data.dates[12]:String(Number(end.slice(0,4))-Number(years))+end.slice(4);document.querySelectorAll('[data-years]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.years===String(years))));draw()}
async function load(initial=false){
 const m=await fetch('manifest.json?t='+Date.now(),{cache:'no-store'}).then(r=>{if(!r.ok)throw Error('Manifest unavailable');return r.json()});
 if(version===m.version)return;
 const next=await fetch('data.json?v='+m.version,{cache:'no-store'}).then(r=>{if(!r.ok)throw Error('Data unavailable');return r.json()});
 if(!next.series?.length||next.bea_through!==m.bea_through)throw Error('Incomplete data snapshot');
 const followLatest=!data||$('end').value===latest();data=next;version=m.version;
 $('status').textContent='PCE through '+month(data.bea_through)+(data.cpi_through?' · CPI through '+month(data.cpi_through):'')+' · BEA released '+new Date(data.bea_release_date+'T12:00:00Z').toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});
 $('excel').href='inflation.xlsx?v='+version;
 for(const id of ['start','end']){$(id).min=data.dates[12];$(id).max=data.latest_month||data.bea_through}
 renderTable();if(initial)setRange('5');else{if(followLatest)$('end').value=latest();draw()}
}
function save(blob,name){const a=document.createElement('a'),url=URL.createObjectURL(blob);a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000)}
for(const id of ['start','end','rate'])$(id).addEventListener('change',()=>{if($('start').value>$('end').value)$('start').value=$('end').value;document.querySelectorAll('[data-years]').forEach(b=>b.setAttribute('aria-pressed','false'));draw()});
document.querySelectorAll('[data-years]').forEach(b=>b.onclick=()=>setRange(b.dataset.years));
document.querySelectorAll('[data-family]').forEach(b=>b.onclick=()=>{activeFamily=b.dataset.family;if(activeFamily==='PCE')selected=['headline','core','trimmed'];if(activeFamily==='CPI')selected=['cpi','core_cpi','median_cpi'];document.querySelectorAll('[data-family]').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));$('table-heading').textContent=activeFamily==='All'?'Inflation indicators':activeFamily+' indicators';renderTable();setRange('5')});
$('csv').onclick=()=>{const series=selected.map(id=>data.series.find(s=>s.id===id));const rows=[['date',...series.map(s=>s.name+' ('+$('rate').selectedOptions[0].text+')')],...visibleDates().map(x=>[x.d,...series.map(s=>s.rates[$('rate').value][x.i]??'')])];save(new Blob([rows.map(r=>r.map(v=>'"'+String(v).replaceAll('"','""')+'"').join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}),'inflation-'+$('rate').value+'.csv')};
$('png').onclick=async()=>{await document.fonts.ready;const canvas=document.createElement('canvas');canvas.width=2400;canvas.height=1400;const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,2400,1400);ctx.fillStyle='#243640';ctx.font='500 52px "Source Sans"';ctx.fillText('Inflation',90,90);ctx.font='30px "Source Sans"';ctx.fillStyle='#60727d';ctx.fillText($('rate').selectedOptions[0].text+' · Through '+month($('end').value),90,140);const plot=document.createElement('canvas');plot.width=2200;plot.height=1000;const c=new Chart(plot,{type:'line',data:{labels:[...chart.data.labels],datasets:chart.data.datasets.filter(d=>d.data.some(v=>v!==null)).map(d=>({...d,data:[...d.data]}))},options:{responsive:false,animation:false,devicePixelRatio:1,plugins:{legend:{labels:{font:{size:26,family:'Source Sans'},boxWidth:30}},tooltip:{enabled:false}},scales:{x:{grid:{display:false},ticks:{maxTicksLimit:7,maxRotation:0,font:{size:24},callback:function(v){return month(this.getLabelForValue(v))}}},y:{ticks:{font:{size:24}},title:{display:true,text:'Percent',font:{size:24}}}}}});ctx.drawImage(plot,90,200,2200,1000);c.destroy();ctx.font='24px "Source Sans"';ctx.fillStyle='#687d87';if($('chart-note').textContent){ctx.font='22px "Source Sans"';ctx.fillText($('chart-note').textContent,90,1250)}ctx.font='24px "Source Sans"';ctx.fillText('Sources: '+[...new Set(data.series.filter(s=>selected.includes(s.id)).map(s=>s.source))].join(', ')+' · adam-hale-shapiro.com',90,1300);canvas.toBlob(b=>save(b,'inflation-'+$('end').value+'.png'),'image/png')};
load(true).catch(()=>{$('status').textContent='Unable to load the data. Please refresh to try again.'});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')load().catch(()=>{})});setInterval(()=>{if(document.visibilityState==='visible')load().catch(()=>{})},300000);
