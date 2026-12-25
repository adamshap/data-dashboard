// US policy rules, December 2026 vintage. Annual percentage points. Round only for display.
// Inputs are a dated scenario. Changing the vintage also requires new starting values,
// lead periods, source notes, labels and independently verified reference paths.
const cbo = {"u": [4.55085031783, 4.54119988768, 4.53038665528, 4.51976178305, 4.50713989388, 4.49010462142, 4.46967707992, 4.44687487359, 4.42272871642, 4.39826690171, 4.37451530182, 4.35250080887], "x": [0.8989253510891969, 0.8098327313345254, 0.7393479575448003, 0.6710103482204355, 0.609252487698897, 0.5319071725120139, 0.4437480560312456, 0.3655791796542962, 0.3008753940064057, 0.2365831643207583, 0.1746318305106742, 0.1139328235274295], "core": [2.6101449327126103, 2.471965688521549, 2.378442769035738, 2.3197539101621256, 2.2693855966288368, 2.2261258766563152, 2.1889213423126774, 2.1569006340769636, 2.129335318165415, 2.1056062372630358, 2.0851814207193398, 2.067602595418361], "headline": [2.557749442252799, 2.441014875765646, 2.3497000053902983, 2.29244679888152, 2.245952808402296, 2.20590059864354, 2.1709067928672887, 2.1404641765115473, 2.1141466967649514, 2.092019723979699, 2.0733163148959566, 2.057574321989075], "qoq": [2.3706440646213967, 2.312858093923764, 2.2644943702558873, 2.221850768121447, 2.1846527869842314, 2.152638594732492, 2.1245108135487634, 2.10007402609107, 2.079378021835776, 2.0641261152327672, 2.0496939305356676, 2.0371041168376847]};
const lagU = [(4.3+4.4+4.3)/3,(4.3+4.3+4.2)/3,(4.1+4.1+4.2)/3,4.1];
const q4mid = (70*3.875+22*4.125)/92;
const sepDots=[null,null,null,4.6,null,null,null,4.1];
const dates=Array.from({length:12},(_,i)=>(2027+Math.floor(i/4))+" Q"+(i%4+1));
const lin=a=>dates.map((_,j)=>{const i=Math.floor(j/4);return +(a[i]+(a[i+1]-a[i])*(j%4+1)/4).toFixed(4)});
const sep={core:lin([3.3,2.7,2.3,2.0]),headline:lin([3.7,2.4,2.2,2.0]),u:lin([4.1,4.2,4.2,4.2]),
  qoq:dates.map((_,i)=>[2.4,2.2,2][Math.floor(i/4)])};
const baselines={sep,cbo};
const estimates={
  sep:['SEP implied',1.4,'Dec 2026','3.4% longer-run funds rate less the 2% PCE goal.'],
  lw:['Laubach–Williams',1.53691630198655,'2026 Q3','New York Fed estimate for the US.'],
  hlw:['Holston–Laubach–Williams',1.09393197686152,'2026 Q3','New York Fed estimate for the US.'],
  lm:['Lubik–Matthes',1.84979484122078,'2026 Q2','Richmond Fed median estimate.'],
  zaman:['Cleveland · Zaman',1.45566145249959,'Nov 2026','Smoothed mean from the Cleveland Fed policy rules workbook.'],
  atl:['Atlanta SEP',1.375,'2026 Q4','Atlanta Fed utility’s quarterly SEP-based real rate, carried forward from December 23.'],
  taylor:['Taylor benchmark',2,'1993','Fixed real rate in Taylor’s original rule.'],
  dsge:['NY Fed DSGE',[3.06400705,3.01314974,2.95425153,2.88930071,2.83196724,2.7683329,2.71166043,2.6518346],'Dec 2026','Short-run real natural rate forecast. This varies by quarter.'],
  custom:['Custom r*',null,'User input','Constant real rate over the two years.']
};
const rules={
  t99:['Taylor (1999)','B + x','Balanced approach. The weight on the output gap is twice that in Taylor (1993).'],
  t93:['Taylor (1993)','B + 0.5 x','Half the output-gap response of Taylor (1999). This version uses the selected PCE measure and r*. Taylor’s original used the GDP deflator and a 2% real rate.'],
  smooth:['Smoothed 1999','ρ i₋₁ + (1 − ρ) (B + x)','The Board’s inertial rule smooths Taylor (1999) with ρ = 0.85. The Cleveland Fed uses a smoothing weight of 0.80.'],
  fd:['First difference','i₋₁ + 0.5 (π − π*) − (u − u₋₄)','Fed Monetary Policy Report specification. The rate changes with inflation and the four-quarter change in unemployment, independently of r* and u*.'],
  short:['Shortfalls only','B + min(x, 0)','Balanced approach with no increase for employment above its longer-run level.'],
  elb:['ELB-adjusted Taylor','max(0.125, B + 0.5 x − Z)','Reifschneider–Williams adjustment with a weight of 1 on past shortfalls and the Fed’s 0.125% floor. Start with Z = 0. Add the adjusted rate less the raw Taylor (1993) rate each quarter, keeping Z nonnegative.'],
  smooth93:['Smoothed 1993','ρ i₋₁ + (1 − ρ) (B + 0.5 x)','Calculator variant applying the same partial adjustment to Taylor (1993).'],
  forward:['Forward-looking','r* + P₊₃ + 0.5 (P₊₃ − π*) + 0.5 x','Cleveland Fed implementation of Bernanke’s forward-looking rule. P₊₃ is four-quarter headline PCE inflation three quarters ahead.'],
  ow:['Orphanides–Williams','i₋₁ + 1.74 (P₊₃ − π*) − 1.19 (u₋₁ − u₋₂)','Cleveland Fed forward first difference. Uses future headline inflation and the previous quarter’s change in unemployment. Independent of r* and u*.'],
  cgg:['Low output weight','0.91 i₋₁ + 0.09 [r* + π* + 1.58 (q₊₁ − π*) + 0.14 x₊₁]','Cleveland Fed adaptation of Clarida–Galí–Gertler (2000), Table V. q₊₁ is next quarter’s annualized headline PCE inflation.'],
  custom:['Custom rule','ρ i₋₁ + (1 − ρ) [r* + π + α (π − π*) + β x]','Set the inflation-gap weight α, output-gap weight β and smoothing ρ in the assumptions.']
};
const colors={t99:'#135ab5',smooth:'#008273',fd:'#c35019',t93:'#984495',short:'#976400',elb:'#b62b68',smooth93:'#53647a',forward:'#007a9f',ow:'#8b4026',cgg:'#526d20',custom:'#4c55a2',
 sep:'#135ab5',lw:'#007d70',hlw:'#8753ae',lm:'#c35019',taylor:'#946000',dsge:'#b62b68',atl:'#526d20',zaman:'#9a4974'};
const initial=()=>({mode:'rules',outlook:'sep',measure:'core',gap:'okun',star:'sep',real:1.4,uStar:4.2,target:2,rho:.85,
 seed:'avg',rate:4.125,alpha:.5,beta:1,inertia:.5,rule:'t99',selected:['t99','t93','smooth','fd'],stars:['sep','lw','hlw','lm'],dots:true,edit:{},otherEdit:{}});
const per=(x,d=2)=>x.toFixed(d)+'%';
function neutral(s,k,i){const v=estimates[k][1];return v===null?s.real:Array.isArray(v)?v[i]:v}
function inputs(s){
 const b=baselines[s.outlook];
 const row=(key,fallback=b[key])=>fallback.map((v,i)=>s.edit[key]?.[i]??v);
 const u=row('u'),okun=u.map(v=>2*(s.uStar-v));
 return {core:row('core'),headline:row('headline'),u,x:s.gap==='okun'?okun:row('x',s.gap==='cbo'?cbo.x:okun),qoq:row('qoq')};
}
const seed=s=>s.seed==='avg'?q4mid:s.seed==='mid'?4.125:s.seed==='effr'?3.9437:s.rate;
function calculate(s,key,star=s.star,history=lagU){
 const d=inputs(s),U=history.concat(d.u),series=[];
 let last=seed(s),Z=0;
 for(let i=0;i<8;i++){
   const r=neutral(s,star,i),p=d[s.measure][i],g=p-s.target,x=d.x[i],B=r+p+.5*g,T=B+.5*x,F=d.headline[i+3];
   const blend=(v,rho)=>rho*last+(1-rho)*v;
   switch(key){
     case 't99': last=B+x;break;
     case 't93': last=T;break;
     case 'smooth': last=blend(B+x,s.rho);break;
     case 'smooth93': last=blend(T,s.rho);break;
     case 'short': last=B+Math.min(0,x);break;
     case 'fd': last+=.5*g-(d.u[i]-U[i]);break;
     case 'elb': last=Math.max(.125,T-Z); Z=Math.max(0,Z+last-T);break;
     case 'forward':last=r+F+.5*(F-s.target)+.5*x;break;
     case 'ow':last+=1.74*(F-s.target)-1.19*(U[i+3]-U[i+2]);break;
     case 'cgg':last=blend(r+s.target+1.58*(d.qoq[i+1]-s.target)+.14*d.x[i+1],.91);break;
     case 'custom':last=blend(r+p+s.alpha*g+s.beta*x,s.inertia);break;
     default: throw new Error('Unknown rule');
   }
   series.push(last);
 }
 return series;
}
function lines(s){
 const mode=s.mode==='rules';
 return (mode?s.selected:s.stars).map(k=>({k,name:(mode?rules:estimates)[k][0],color:colors[k],
   values:calculate(s,mode?k:s.rule,mode?s.star:k)}));
}
const bounds={real:[-10,15],uStar:[0,30],target:[-10,20],rho:[0,.99],rate:[-10,50],alpha:[-2,5],beta:[-2,5],inertia:[0,.99],
   core:[-30,50],headline:[-30,50],qoq:[-80,100],u:[0,40],x:[-50,50]};
const valid=(k,v)=>Number.isFinite(v)&&v>=bounds[k][0]&&v<=bounds[k][1];
const rKeys=Object.keys(rules),starKeys=Object.keys(estimates),realRules=rKeys.filter(k=>!['fd','ow'].includes(k));
function restore(saved){
 const s=initial(),o=saved?.state;
 if(!o)return s;
 for(const k in s)if(bounds[k]&&valid(k,o[k]))s[k]=o[k];
 for(const [k,choices] of Object.entries({mode:['rules','stars'],star:starKeys,rule:realRules,outlook:['sep','cbo'],gap:['okun','cbo'],measure:['core','headline'],seed:['avg','mid','effr','user'],dots:[true,false]}))
  if(choices.includes(o[k]))s[k]=o[k];
 for(const [k,choices] of [['selected',rKeys],['stars',starKeys]]){
  const a=Array.isArray(o[k])?[...new Set(o[k].filter(x=>choices.includes(x)))]:[];
  if(a.length)s[k]=a;
 }
 for(const set of ['edit','otherEdit'])for(const k of ['core','headline','u','qoq','x'])for(let i=0;i<8;i++)
   if(valid(k,o[set]?.[k]?.[i]))(s[set][k]??={})[i]=o[set][k][i];
 return s;
}
export {initial,calculate,lines,inputs,restore,neutral,seed};

const keyNames={hlw:'HLW',lw:'LW',lm:'Lubik–Matthes',sep:'SEP implied',smooth:'Smoothed ’99',fd:'First difference',t99:'Taylor (1999)',t93:'Taylor (1993)',elb:'ELB adjusted',forward:'Forward',short:'Shortfalls',ow:'O–W',cgg:'Low weight',taylor:'Taylor 2%',dsge:'NY Fed DSGE',atl:'Atlanta SEP',zaman:'Zaman',custom:'Custom',smooth93:'Smoothed ’93'};
const f2=new Intl.NumberFormat('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const p2=x=>f2.format(x)+'%';
const dash=k=>({t93:'6 8',short:'3 4',elb:'1 4',smooth93:'8 3',cgg:'3 3',custom:'8 4',taylor:'5 3',ow:'10 3'})[k]||'none';
function plot(s,series,w,{height=0,mini=false,focus=''}={}){
 const mobile=w<555,W=Math.max(w,235),L=mobile?32:44,R=W-(mobile?60:179),T=mini?13:24;
 const H=height||Math.max(mobile?274:362,series.length*24+79),D=H-(mini?41:54);
 const spacing=Math.min(mini?17:22,(D-T)/Math.max(1,series.length-1)),labelEnds=spacing>=13;
 const data=series.flatMap(l=>l.values).concat(s.dots?[4.1,4.6]:[]);
 let lo=Math.min(...data),hi=Math.max(...data);
 const step=[.1,.2,.25,.5,1,2,2.5,5,10,20,25,50,100,200,500].find(v=>(hi-lo)/v<=6)||1000;
 lo=Math.floor((lo-.20*step)/step)*step;hi=Math.ceil((hi+.20*step)/step)*step;
 if(hi-lo<step*3){lo-=step;hi+=step}
 const X=i=>L+(R-L)*i/7,Y=v=>T+(D-T)*(hi-v)/(hi-lo);
 const text=(x,y,str,style='',anchor='middle')=>`<text x="${x}" y="${y}" text-anchor="${anchor}" ${style}>${str}</text>`;
 const line=(a,b,c,d,style='stroke="#dce6ed"')=>`<line x1="${a}" y1="${b}" x2="${c}" y2="${d}" ${style}/>`;
 let out=`<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Eight quarterly federal funds rate prescriptions, in percent. Open Edit economic outlook for quarterly values." viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="Arial, sans-serif" font-size="${mobile||mini?12:15}" fill="#53697a" style="font-variant-numeric:tabular-nums"><rect x="0" y="0" width="100%" height="100%" fill="white"/>`;
 for(let v=lo;v<hi+.01*step;v+=step){
  out+=line(L,Y(v),R,Y(v))+text(L-8,Y(v)+4,Math.abs(v)<1e-8?'0':String(+v.toFixed(2)),'','end');
 }
 out+=line(X(3.5),T-5,X(3.5),D+23,'stroke="#ccdae5" stroke-dasharray="3 4"');
 for(let j=0;j<8;j++)out+=text(X(j),D+20,'Q'+(j%4+1));
 for(let j=0;j<2;j++)out+=text(X(1.5+4*j),D+(mini?36:43),2027+j,'font-weight="650" fill="#223e56"');
 const ends=series.map((l,j)=>({...l,y:Y(l.values[7]),j})).sort((a,b)=>a.y-b.y);
 let previous=0;
 for(const e of ends){e.label=Math.max(previous+spacing,e.y);previous=e.label}
 let ceiling=D+5;
 for(const e of [...ends].reverse()){e.label=Math.min(ceiling,e.label);ceiling=e.label-spacing;}
 // Draw the dashed path over the solid one when both rules prescribe the same rate.
 for(const {k,color,values} of [...series].sort((a,b)=>2*(Number(a.k===focus)-Number(b.k===focus))+Number(a.k==='t93')-Number(b.k==='t93'))){
  const pts=values.map((v,i)=>X(i)+','+Y(v)).join(' ');
  out+=`<g data-line="${k}" opacity="${focus&&focus!==k ? .21:1}"><polyline points="${pts}" stroke="${color}" fill="none" stroke-linejoin="round" stroke-linecap="round" stroke-width="${focus===k?4:mobile?2.5:3}" stroke-dasharray="${dash(k)}"/>`;
  out+=values.map((v,i)=>`<circle cx="${X(i)}" cy="${Y(v)}" r="${mobile?2.7:3.4}" fill="${color}" stroke="#fff" stroke-width="1"/>`).join('')+'</g>';
 }
 if(s.dots)sepDots.forEach((v,i)=>{if(v!==null)out+=`<path d="M${X(i)} ${Y(v)-6.5} l6.5,6.5 -6.5,6.5 -6.5,-6.5 z" fill="#1e3043" stroke="white" stroke-width="1.3"/>`});
 if(labelEnds)for(const e of ends){
   out+='<g opacity="'+(focus&&focus!==e.k ? .45:1)+'">';
   const st=`fill="${e.color}" font-weight="650"`;
   out+=line(R+4,e.y,R+13,e.label,`stroke="${e.color}" opacity=".65"`);
   if(!mobile)out+=text(R+17,e.label+4,keyNames[e.k],st+' font-size="14"','start');
   out+=text(W-1,e.label+4,p2(e.values[7]),st,'end')+'</g>';
 }
 out+=`<g class="tr-hair" visibility="hidden"><line x1="0" x2="0" y1="${T-4}" y2="${D}" stroke="#607688" stroke-width="1" stroke-dasharray="3 3"/></g></svg>`;
 return {out,L,R,W,H,X,Y};
}
const icon=(name)=>`<svg width="16" height="16" aria-hidden="true" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" fill="none"><path d="${({reset:'M3 11a9 9 0 1 1 2 7M3 4v7h7',down:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',back:'M20 12H4m6-6-6 6 6 6',edit:'m15 5 4 4M3 21l5-1L21 7l-4-4L4 16z',add:'M5 12h14M12 5v14',info:'M12 21a9 9 0 1 1 0-18 9 9 0 0 1 0 18M12 11v5M12 7.8v.2',settings:'M3 7h3m4 0h11M3 17h11m4 0h3M10 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0M18 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0',hide:'M3 5h18v14H3zM15 5v14M8 9l3 3-3 3'})[name]}"/></svg>`;
const link=(href,name)=>`<a target="_blank" rel="noopener noreferrer" href="${href}">${name} ↗</a>`;
const citations=`<div class="tr-notes"><h4>Equations</h4>
<p>Each row gives the nominal funds rate in percent. B = r* + π + 0.5 (π − π*). π is four-quarter inflation, π* is its target, u is quarterly unemployment, and u* is longer-run unemployment. The output gap x is 2(u* − u) by default. A positive gap indicates an economy above potential. Subscripts count quarters relative to the quarter being calculated. For example, u₋₄ is unemployment one year earlier. The rate i₋₁ is the previous quarter’s rate.</p>
${Object.values(rules).map(([name,formula,note])=>`<div class="tr-eqn"><strong>${name}</strong><div><b>${formula}</b><p>${note}</p></div></div>`).join('')}
<h4>How the paths work</h4>
<p>The lines show what each rule prescribes under your assumptions. They do not predict policy decisions or feed rate changes back into the outlook. Each recursive rule uses its own previous prescription at full precision. The default starting rate is the estimated 2026 Q4 average target midpoint, (70 × 3.875 + 22 × 4.125) / 92 = 3.935%, assuming no further change in December. You can also start with the December 10 target midpoint, Atlanta’s December 23 estimate of the Q4 average effective rate (3.9437%, assuming an unchanged target), or a custom rate. Only the ELB-adjusted rule enforces a floor.</p>
<p>The default Taylor rules follow the Federal Reserve Board’s unemployment-gap versions. The original rules used GDP-based slack, GDP deflator inflation and a fixed 2% real rate. Here you can choose the inflation measure, the output gap and r*. The default uses the December 2026 SEP for longer-run values. The Board’s July 2026 historical chart uses the New York Fed’s Survey of Market Expectations.</p>
<p>The first-difference rule uses 2026 unemployment of 4.333%, 4.267%, 4.133% and 4.100%. The first three quarters average monthly BLS data. Q4 uses the December SEP estimate. These lags and the starting rate stay the same when switching outlooks. The default first-difference equation follows the July 2026 report, which differs from the older output-growth version on the Board’s website.</p>
<p>The December 2026 Summary of Economic Projections (SEP) scenario linearly interpolates four-quarter PCE inflation and unemployment between Q4 medians. The alternative uses CBO’s February 2026 quarterly forecasts, including price-index growth over four quarters. Switching to the CBO output gap changes only the activity input. First-difference rules still use unemployment. The year-end diamonds mark separate FOMC rate medians from Table 1, rounded to tenths. The FOMC publishes no intervening quarterly dots.</p>
<p>The three forward-looking rules use headline PCE. For leads beyond 2028, the selected outlook supplies the 2029 values, including the SEP’s 2% year-end PCE and 4.2% unemployment. For the low-weight rule only, the SEP’s annual headline inflation is assigned as a constant annualized quarterly rate within each year. This approximation and the interpolation of four-quarter inflation need not imply the same quarterly price index. CBO quarterly rates use the fourth power of the quarterly price ratio. Quarterly edits change the indicated series only.</p>
<h4>Neutral real rate</h4>
<p>Each estimate stays fixed over eight quarters except the NY Fed DSGE short-run forecast. The longer-run SEP proxy subtracts the published 2% objective from the published 3.4% longer-run nominal rate. Changing your inflation target leaves that historical calculation intact. The New York Fed’s LW and HLW values are one-sided estimates from the November 2026 vintage. The models have different horizons and publication lags.</p>
${Object.entries(estimates).filter(([k])=>k!=='custom').map(([k,[name,v,date,desc]])=>`<div class="tr-eqn"><strong>${name}</strong><div>${date} · ${Array.isArray(v)?per(v[0])+' to '+per(v[7]):per(v,k==='atl'?3:2)}. ${desc}</div></div>`).join('')}
<h4>Literature and data</h4>
<p>${[
 ['https://web.stanford.edu/~johntayl/Papers/Discretion.PDF','Taylor (1993), Eq. 1'],
 ['https://web.stanford.edu/~johntayl/Onlinepaperscombinedbyyear/1999/An_Historical_Analysis_of_Monetary_Policy_Rules.pdf#page=19','Taylor (1999), Rule 2'],
 ['https://www.federalreserve.gov/pubs/feds/1999/199944/199944pap.pdf#page=35','Reifschneider and Williams, Eq. 4'],
 ['https://www.federalreserve.gov/newsevents/speech/bernanke20100103a.htm','Bernanke (2010)'],
 ['https://www.federalreserve.gov/monetarypolicy/files/20260710_mprfullreport.pdf#page=51','Fed, July 2026, Box 4'],
 ['https://www.federalreserve.gov/monetarypolicy/files/20250620_mprfullreport.pdf#page=54','Fed, June 2025, shortfalls'],
 ['https://www.federalreserve.gov/monetarypolicy/policy-rules-and-how-policymakers-use-them.htm','Fed, inertial rule'],
 ['https://www.clevelandfed.org/publications/economic-commentary/2016/ec-201607-federal-funds-rates-from-simple-policy-rules','Cleveland Fed, Table 1'],
 ['https://www.clevelandfed.org/our-research/indicators-and-data/simple-monetary-policy-rules','Cleveland Fed projections'],
 ['https://www.frbsf.org/economic-research/files/wp10-12bk.pdf#page=32','Orphanides and Williams, Eq. 16'],
 ['https://doi.org/10.1162/003355300554692','Clarida, Galí and Gertler, Table V'],
 ['https://www.atlantafed.org/research-and-data/data/taylor-rule','Atlanta Fed Taylor Rule Utility'],
 ['https://www.federalreserve.gov/monetarypolicy/fomcprojtabl20261209.htm','December 2026 SEP'],
 ['https://www.cbo.gov/data/budget-economic-data','CBO economic projections'],
 ['https://www.federalreserve.gov/newsevents/pressreleases/monetary20261028a.htm','October FOMC'],
 ['https://www.federalreserve.gov/newsevents/pressreleases/monetary20261209a1.htm','December FOMC'],
 ['https://fred.stlouisfed.org/series/UNRATE','BLS unemployment via FRED'],
 ['https://www.newyorkfed.org/research/policy/rstar','New York Fed LW and HLW'],
 ['https://www.richmondfed.org/research/national_economy/natural_rate_interest','Richmond Fed Lubik–Matthes'],
 ['https://libertystreeteconomics.newyorkfed.org/2026/12/the-new-york-fed-dsge-model-forecast-december-2026/','NY Fed DSGE'],
 ['https://www.newyorkfed.org/medialibrary/research/interactives/data/dsge/Percent_NaturalRate.csv','DSGE data']
 ].map(a=>link(...a)).join(' &nbsp; · &nbsp; ')}</p></div>`;


// The Atlanta chart uses the observed EFFR in each prior quarter. These are
// eight one-step checks, distinct from the recursive eight-quarter scenario.
const atlantaInputs={"RstarFOMCMedian":[1,1,1,1,1.083333,1.083333,1.1875,1.375],"U3gapFOMC":[-0.06666667,-0.1333333,-0.3666667,-0.6,-0.3666667,-0.2333333,0.03333333,0.2048121],"CorePCEInflation":[2.731998,2.762941,2.837052,2.766107,3.001169,3.095569,3.078563,3.369112],"LWRstar1side":[1.3562,1.5158,1.5894,1.4179,1.6212,1.5875,1.5369,1.5369],"CBOGDPgap":[0.6450391,1.06481,1.463814,0.9579622,1.013044,1.038287,1.548991,1.207813],"FedFundsRateLag1":[4.65,4.33,4.33,4.293334,3.896667,3.64,3.633333,3.67],"altSettings1U3gapFOMC":[-0.06666667,-0.1333333,-0.3666667,-0.6,-0.3666667,-0.2333333,0.03333334,0.2048121]};
const publishedATL=[
 [4.064663665,4.07774485,4.07224465,3.8491605,4.40175315,4.61001985,4.822011165,5.53107405],
 [4.03133033,4.0110782,3.8889113,3.5491605,4.2184198,4.4933532,4.83867784,5.6334801],
 [4.77671655,5.1926165,5.576885,5.0460416,5.6294755,5.749997,5.92924,6.1944745],
 [4.5571995495,4.28216173,4.263836695,4.181707975,3.94492992,3.76800298,3.814134726,3.964522015]
];
const atlantaRows=[
 ['Alternative 1','Taylor (1993) · SEP gap','t93','t93'],
 ['Alternative 2','Taylor (1999) · SEP gap','t99','t99'],
 ['Alternative 3','Taylor (1993) · CBO gap','t93','fd'],
 ['Smoothed Alt. 2','Taylor (1999) · ρ = 0.85','smooth','smooth']
];
export function atlantaCheck(){
 const a=atlantaInputs;
 return atlantaRows.map(([alt,name,rule,paint],j)=>{
   const values=publishedATL[j].map((_,i)=>{
     const gap=(j===2?a.CBOGDPgap:j===0?a.U3gapFOMC:a.altSettings1U3gapFOMC)[i];
     const state={...initial(),seed:'user',rate:a.FedFundsRateLag1[i],star:'custom',
       real:(j===2?a.LWRstar1side:a.RstarFOMCMedian)[i],gap:'cbo',edit:{x:{0:gap},core:{0:a.CorePCEInflation[i]}}};
     return calculate(state,rule)[0];
   });
   return {alt,name,color:colors[paint],values,source:publishedATL[j]};
 });
}
const clevelandInputs={"macro":{"headline":[2.5583430797710305,2.441632370475788,2.349398511181411,2.2926858913974835,2.2460539234196775,2.2054682396053016,2.1707637623584963,2.1403003252781216,2.113986881758567,2.0924867382775325,2.0734817976509667],"qoq":[2.372765216161743,2.312668467741563,2.2627154537390393,2.2226560815302276,2.186218931034678,2.150316662415319,2.1238905184830514,2.10079495901645,2.0809585232495653,2.0643126585238036,2.047868603186598],"core":[2.6098452445757703,2.471604728555876,2.3779388639588728,2.3199786528418365,2.2698679762933383,2.2266260775212654,2.1893380286966524,2.1563543156890796,2.1290786343661328,2.1051545327898324,2.0852427284125286],"x":[0.8989930786935689,0.8100590464726676,0.7394612612102378,0.6708195507480854,0.6088992974238817,0.531679749572864,0.44376295134059995,0.36582096847948925,0.30083740267890696,0.23651180217309284,0.17475456691934882],"u":[4.6,4.5,4.5,4.5,4.5,4.5,4.5,4.4,4.4,4.4,4.4]},"lags":[4.6,4.6],"target":2,"real":1.25,"alt":1.45566145249959,"rho":0.8,"path":[[4.804093734171525,4.537011159003329,4.317478078950016,4.143828397377235,4.024438612470268,3.9235305338414572,3.8240422341943843,3.7280271192080443,3.643360972156927],[5.453261307327874,5.063760945557225,4.767466139306482,4.556369557148547,4.40078753001084,4.263701261863889,4.121618865854762,3.9777699943855787,3.850352442013109],[4.024470443283754,4.232328543738448,4.339356062852055,4.3827587617113535,4.386364515371251,4.361831864669778,4.313789264906775,4.246585410802536,4.167338817044651],[4.065602733783672,4.306366666638301,4.439718851671855,4.504181283267111,4.5246348231157745,4.513580401365315,4.476320384763123,4.417742597187532,4.345396856652565],[4.273062025477274,4.13852537644301,4.02411040836585,3.9279329900130713,3.841555418911787,3.7649001366291235,3.6868201974242827,3.6106115830865986,3.5431331807161945],[4.275226136728379,4.78449958776,5.212633414510239,5.689148151423463,5.986277097927247,6.230399663911179,6.428736838171085,6.589663762773991,6.717522090686673],[3.6940527083479173,3.7087561646950107,3.7141434592854004,3.7124845690827386,3.7050134210059644,3.692136407355504,3.67555277560869,3.6561954131788883,3.634940679272631]]};
export function clevelandCheck(){
 const c=clevelandInputs;
 const labels=[['Taylor (1993)','Headline PCE','t93','t93'],['Taylor (1999)','Core PCE','t99','t99'],['Inertial','ρ = 0.80','smooth','smooth'],['Alternative r*','Zaman · ρ = 0.80','smooth','custom'],['Forward-looking','Three quarters ahead','forward','forward'],['First difference','Orphanides–Williams','ow','fd'],['Low output weight','Clarida–Galí–Gertler','cgg','cgg']];
 return labels.map(([alt,name,rule,paint],j)=>{
  const state={...initial(),star:'custom',real:j===3?c.alt:c.real,measure:j===0?'headline':'core',seed:'user',
    rate:c.path[j][0],outlook:'cbo',target:c.target,rho:c.rho,gap:'cbo',edit:c.macro};
  return {alt,name,color:colors[paint],values:calculate(state,rule,state.star,[0,0,...c.lags]),source:c.path[j].slice(1)};
 });
}
const clevelandLink='https://www.clevelandfed.org/our-research/indicators-and-data/simple-monetary-policy-rules';
function benchmarkHTML(){
 const future=clevelandCheck(),count=a=>a.reduce((n,row)=>n+row.values.filter((v,i)=>Math.abs(v-row.source[i])<.00001).length,0);
 const quarters=year=>dates.slice(0,8).map((q,i)=>`<option value="${i}" ${i===7?'selected':''}>${year+Math.floor(i/4)} Q${1+i%4}</option>`).join('');
 return `<details class="tr-method" id="tr-atl"><summary>Atlanta and Cleveland Fed comparisons</summary>
 <div class="tr-seg tr-reference"><button type="button" data-ref="atl" aria-pressed="true">Atlanta Fed</button><button type="button" data-ref="cle" aria-pressed="false">Cleveland Fed</button></div>
 <div class="tr-bench"><div data-bank="atl"><h4>${count(atlantaCheck())} of 32 rates match</h4>
 <p>We used the inputs from the ${link('https://www.atlantafed.org/research-and-data/data/taylor-rule','Atlanta Fed’s Taylor Rule Utility')} from 2025 Q1 through 2026 Q4. Circles show Atlanta’s chart values. Lines show Chart Genie’s calculations.</p></div>
 <div data-bank="cle" hidden><h4>${count(future)} of 56 rates match</h4>
 <p>We used the CBO forecasts in the ${link(clevelandLink,'Cleveland Fed’s November 2026 workbook')} from 2027 Q1 through 2028 Q4. Circles show Cleveland’s rates. Lines show Chart Genie’s calculations.</p></div>
 <label class="tr-field"><span>Compare a quarter</span><select id="tr-hist">${quarters(2025)}</select></label></div>
 <div class="tr-compare"><div id="tr-atl-plot"></div><div id="tr-match"></div></div>
 <div data-bank="atl"><p>Alternatives 1 and 2 use Atlanta’s SEP-based r* and twice the difference between the SEP central-tendency midpoint for longer-run unemployment and current unemployment. Alternative 3 uses Laubach–Williams and the CBO output gap. All three use four-quarter core PCE. We also ran Alternative 2 with 85% weight on the prior quarter’s average effective funds rate. The December 23, 2026 release includes nowcasts for Q4.</p>
 <p>Atlanta’s chart ends in 2026 Q4. The eight future quarters above use your assumptions and each recursive rule’s own previous rate. The Fed’s unemployment-based first-difference rule is separate from Atlanta’s Taylor rules.</p></div>
 <div data-bank="cle" hidden><p>This comparison uses Cleveland’s November 20 vintage, including its Q4 starting rates, output gaps, rounded unemployment series and forward inputs through 2029 Q3. The standard real rate is 1.25%. The alternative uses Zaman’s 1.456% estimate. Cleveland uses a forward-looking first-difference rule. The main chart defaults to the Board’s contemporaneous version.</p></div>
 <p>These checks use fixed inputs and a tolerance of 0.001 basis point. They stay unchanged when you edit your scenario.</p></details>`;
}
function drawBenchmark(root){
 const box=root.querySelector('#tr-atl-plot'),w=Math.floor(box.getBoundingClientRect().width);
 if(!w)return;
 const cle=root.querySelector('[data-ref="cle"]').getAttribute('aria-pressed')==='true';
 const a=cle?clevelandCheck():atlantaCheck(),i=Number(root.querySelector('#tr-hist').value);
 const x=j=>34+j*(w-47)/7,y=v=>16+((cle?7:6.5)-v)*(cle?50:58);
 let svg=`<svg viewBox="0 0 ${w} 232" width="100%" font-size="12" fill="#60666f" role="img" aria-label="Federal Reserve reference rates and calculated paths"><rect x="${x(i)-11}" y="10" width="22" height="194" rx="6" fill="#e8f2ff"/>`;
 for(let v=3.5;v<=(cle?7:6.5);v+=.5)svg+=`<text x="25" y="${y(v)+4}" text-anchor="end">${v}</text><path d="M32 ${y(v)}H${w-10}" stroke="#e3e6eb"/>`;
 for(let j=0;j<8;j++)svg+=`<text x="${x(j)}" y="210" text-anchor="middle">Q${j%4+1}</text>`;
 svg+=`<text x="${x(1.5)}" y="230" text-anchor="middle">${cle?2027:2025}</text><text x="${x(5.5)}" y="230" text-anchor="middle">${cle?2028:2026}</text>`;
 for(const l of a)svg+=`<polyline stroke="${l.color}" stroke-width="2" fill="none" points="${l.values.map((v,j)=>x(j)+','+y(v)).join(' ')}"/>${l.source.map((v,j)=>`<circle fill="white" stroke="${l.color}" stroke-width="2" cx="${x(j)}" cy="${y(v)}" r="${j===i?4.5:3}"/>`).join('')}`;
 box.innerHTML=svg+'</svg>';
 root.querySelector('#tr-match').innerHTML='<div><b>Rule</b><b>'+(cle?'Cleveland':'Atlanta')+'</b><b>Chart Genie</b></div>'+a.map(row=>`<div><span style="color:${row.color}"><b>${row.alt}</b><small>${row.name}</small></span><span>${per(row.source[i],3)}</span><span>${per(row.values[i],3)}</span></div>`).join('');
}
function worked(s,paths,i){
 const d=inputs(s),U=lagU.concat(d.u),num=v=>v<0?'('+Number(v.toFixed(5))+')':String(+v.toFixed(5));
 const p=num(d[s.measure][i]),t=num(s.target),g=num(d.x[i]),ahead=num(d.headline[i+3]);
 return paths.map(l=>{
  const k=s.mode==='rules'?l.k:s.rule,r=num(neutral(s,s.mode==='rules'?s.star:l.k,i)),lag=num(i===0?seed(s):l.values[i-1]);
  const raw=`${r} + ${p} + 0.5 × (${p} − ${t})`;
  const smooth=(str,w=s.rho)=>`${num(w)} × ${lag} + ${num(1-w)} × [${str}]`;
  let expr;
  switch(k){
   case 't99':expr=raw+' + '+g;break;
   case 't93':expr=raw+' + 0.5 × '+g;break;
   case 'smooth':expr=smooth(raw+' + '+g);break;
   case 'smooth93':expr=smooth(raw+' + 0.5 × '+g);break;
   case 'fd':expr=`${lag} + 0.5 × (${p} − ${t}) − (${num(d.u[i])} − ${num(U[i])})`;break;
   case 'short':expr=raw+' + min('+g+', 0)';break;
   case 'elb':{
    const free=calculate(s,'t93',s.mode==='rules'?s.star:l.k);
    const debt=l.values.slice(0,i).reduce((v,a,j)=>Math.max(0,v+a-free[j]),0);
    expr=`max(0.125, ${num(free[i])} − ${num(debt)})`;break;
   }
   case 'forward':expr=`${r} + ${ahead} + 0.5 × (${ahead} − ${t}) + 0.5 × ${g}`;break;
   case 'ow':expr=`${lag} + 1.74 × (${ahead} − ${t}) − 1.19 × (${num(U[i+3])} − ${num(U[i+2])})`;break;
   case 'cgg':expr=smooth(`${r} + ${t} + 1.58 × (${num(d.qoq[i+1])} − ${t}) + 0.14 × ${num(d.x[i+1])}`,.91);break;
   case 'custom':expr=smooth(`${r} + ${p} + ${num(s.alpha)} × (${p} − ${t}) + ${num(s.beta)} × ${g}`,s.inertia);break;
  }
  return `<div class="tr-eqn"><strong style="color:${l.color}">${l.name}</strong><div>${expr} ≈ <b>${per(l.values[i],4)}</b></div></div>`;
 }).join('');
}



const percent=v=>Math.round(v*100)+'%';
const bp=v=>{const n=+Math.abs(100*v).toFixed(1);return n===1?'1 basis point':(n||v===0?n:'less than 0.1')+' basis points'};
function ruleGuide(s,k){
 const b='r* + π + 0.5(π − π*)',gap=s.gap==='okun',x=gap?'2(u* − u)':'x',half=gap?'(u* − u)':'0.5x';
 const smooth=(formula,rho)=>`${+rho.toFixed(4)} iₜ₋₁ + ${+(1-rho).toFixed(4)} [${formula}]`;
 const partial=(year)=>`Each quarter the rate moves ${percent(1-s.rho)} of the way from the previous rate toward Taylor (${year}). The initial rate is ${per(seed(s),3)}.`;
 const spec={
  t99:[`${b} + ${x}`,'A one-point increase in the output gap raises the prescribed rate by one percentage point. Taylor (1993) responds half as much.'],
  t93:[`${b} + ${half}`,'A one-point increase in the output gap raises the rate by half a point. The original rule used the GDP deflator and a 2% neutral rate. This version uses your PCE and r* selections.'],
  smooth:[smooth(`${b} + ${x}`,s.rho),partial(1999)],
  smooth93:[smooth(`${b} + ${half}`,s.rho),partial(1993)],
  fd:['iₜ₋₁ + 0.5(π − π*) − (u − uₜ₋₄)','This rule adds to the previous rate when inflation exceeds target. A year-over-year rise in unemployment offsets that increase. The rule uses no r*.'],
  short:[`${b} + min(${x}, 0)`,'A negative output gap lowers the prescribed rate relative to the inflation-only calculation. A positive gap adds nothing.'],
  elb:[`max(0.125, ${b} + ${half} − Z)`,'The floor is 0.125%. Z tracks past cuts prevented by the floor. The rule makes up those cuts by keeping rates lower later.'],
  forward:[`r* + Pₜ₊₃ + 0.5(Pₜ₊₃ − π*) + ${half}`,'This variant of Taylor (1993) uses projected four-quarter headline PCE inflation three quarters ahead (Pₜ₊₃).'],
  ow:['iₜ₋₁ + 1.74(Pₜ₊₃ − π*) − 1.19(uₜ₋₁ − uₜ₋₂)','The rate responds to projected four-quarter headline PCE inflation three quarters ahead (Pₜ₊₃) and the prior quarterly change in unemployment. The rule uses no r*.'],
  cgg:[smooth('r* + π* + 1.58(qₜ₊₁ − π*) + 0.14xₜ₊₁',.91),'This rule moves 9% toward a target based on next quarter’s annualized headline PCE inflation (qₜ₊₁) and output gap (xₜ₊₁).'],
  custom:[smooth(`r* + π + (${s.alpha})(π − π*) + (${s.beta})x`,s.inertia),'Your weights determine how strongly the rate responds to inflation and the output gap. Each quarter closes '+percent(1-s.inertia)+' of the distance to the target.']
 };
 const [expr,why]=spec[k];
 const keys=[];
 if(expr.includes('r*'))keys.push('r* is the neutral real rate');
 if(expr.includes('π '))keys.push('π is four-quarter '+(s.measure==='core'?'core':'headline')+' PCE inflation');
 keys.push('π* is the '+per(s.target)+' target');
 if(expr.includes('u*'))keys.push('u* − u is long-run minus current unemployment');
 else if(expr.includes('u'))keys.push('u is unemployment');
 if(expr.includes('x'))keys.push(gap?'x = 2(u* − u)':'x is the output gap');
 if(expr.includes('iₜ₋₁'))keys.push('iₜ₋₁ is last quarter’s rate');
 return `<div class="tr-math">iₜ = ${expr}</div><p>${why}</p><small>${keys.join(' · ')}</small>`;
}
function insight(s,paths){
 const by=Object.fromEntries(paths.map(l=>[l.k,l.values]));
 const d=inputs(s),end=paths.map(l=>l.values[7]),parts=[];
 if(s.mode==='stars'){
   const sorted=[...paths].sort((a,b)=>a.values[7]-b.values[7]),low=sorted[0],high=sorted.at(-1);
   const diff=high.values[7]-low.values[7];
   if(paths.length===1)return `With ${low.name}, ${rules[s.rule][0]} implies ${p2(low.values[7])} in 2028 Q4. Select another r* estimate to compare.`;
   if(diff<1e-8)return `All selected estimates give the same ${p2(low.values[7])} rate in 2028 Q4 under ${rules[s.rule][0]}.`;
   return `With ${rules[s.rule][0]}, changing r* from ${low.name} to ${high.name} raises the 2028 Q4 rate by ${bp(diff)}, from ${p2(low.values[7])} to ${p2(high.values[7])}.`;
 }
 if(by.t99&&by.t93){
  const last=d.x.slice(0,8).findLastIndex(x=>Math.abs(x)>1e-9);
  if(last<0)parts.push('The Taylor rules agree throughout because the output gap is zero.');
  else if(last<7)parts.push(`Both Taylor rules reach ${p2(by.t99[last+1])} in ${dates[last+1]} and agree thereafter because the output gap is zero.`);
  else parts.push(`Taylor (1993) responds half as much to the output gap as Taylor (1999), so the two rates finish ${bp(by.t99[7]-by.t93[7])} apart.`);
 }
 if(by.fd){
   const cumulative=d[s.measure].slice(0,8).reduce((total,v)=>total+.5*(v-s.target),0);
   const u=by.fd[7]-seed(s)-cumulative;
   const effect=(val,subject)=>Math.abs(val)<1e-8?`${subject} has no net effect`:`${subject} ${val>0?'raises':'lowers'} the rate by ${bp(val)}`;
   if(d[s.measure].slice(0,8).every(v=>v>s.target)&&by.fd.every((v,i)=>v>(i?by.fd[i-1]:seed(s))))parts.push(`Above-target inflation pushes the first-difference rate up each quarter, reaching ${p2(by.fd[7])} by 2028 Q4.`);
   else parts.push(`Under first difference, ${effect(cumulative,'the inflation gap')} over eight quarters and ${effect(u,'unemployment')}.`);
 }
 if(!parts.length&&by.smooth&&by.t99)parts.push(`With ${percent(s.rho)} smoothing, the rate closes ${percent(1-s.rho)} of the gap to Taylor (1999) each quarter. The two rates finish ${bp(by.smooth[7]-by.t99[7])} apart.`);
 if(!parts.length&&paths.length>1){
  const high=paths[end.indexOf(Math.max(...end))],low=[...paths].reverse().find(l=>l.values[7]===Math.min(...end));
  parts.push(`The 2028 Q4 spread is ${bp(Math.max(...end)-Math.min(...end))}.`);
  for(const item of [high,low]){if(parts.length>2)break;parts.push(`${item.name} (${p2(item.values[7])}) uses ${reason(item.k,s)}.`)}
 }
 if(!parts.length)parts.push(`${paths[0].name} uses ${reason(paths[0].k,s)}. The implied rate ends at ${p2(end[0])} in 2028 Q4.`);
 return parts.join(' ');
}
function reason(k,s){
 return ({t99:'a full response to the output gap',t93:'half the output-gap response of Taylor (1999)',smooth:percent(s.rho)+' smoothing on Taylor (1999)',smooth93:percent(s.rho)+' smoothing on Taylor (1993)',short:'only negative output gaps',elb:'a 0.125% floor and makes up missed cuts later',forward:'inflation three quarters ahead',ow:'expected inflation and the previous change in unemployment',cgg:'a 91% weight on the prior rate',custom:'your chosen weights on inflation, slack and the prior rate'})[k];
}

function saveBlob(blob,ext){
 const url=URL.createObjectURL(blob),a=document.createElement('a');
 a.href=url;a.download='chart-genie-taylor-2027-2028.'+ext;
 document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),45000);
}
function exportSVG(s,paths,caption){
 const cols=s.mode==='rules'?Math.min(4,paths.length):Math.min(3,paths.length===4?2:paths.length);
 const rows=Math.ceil(paths.length/cols),y0=107+rows*27;
 const chart=plot(s,paths,1130,{height:425}),H=y0+chart.H+78;
 const text=(x,y,value,size=15,weight=500,color='#465566')=>`<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${color}">${value}</text>`;
 let body=text(40,50,'Implied federal funds rate',30,700,'#192330')+text(1042,47,'Chart Genie',20,650,'#0066cf');
 body+=text(41,81,'2027 Q1 – 2028 Q4   ·   '+caption,16);
 paths.forEach((l,j)=>{
   const x=42+j%cols*(1120/cols),y=117+Math.floor(j/cols)*27;
   const label=(s.mode==='stars'&&l.k==='hlw'&&cols===3?'HLW':l.name)+(s.mode==='stars'?' · '+(l.k==='dsge'?'variable':per(neutral(s,l.k,0)))+'':'');
   body+=`<path stroke="${l.color}" stroke-width="3.3" stroke-linecap="round" stroke-dasharray="${dash(l.k)}" d="M${x} ${y-5}h26"/>`+text(x+38,y,label,15,600,l.color);
 });
 body+=chart.out.replace('<svg ','<svg x="35" y="'+y0+'" ');
 body+=`<path stroke="#e4e8ee" d="M40 ${H-53}H1160"/>`;
 body+=text(40,H-24,'Conditional policy rule paths in percent. '+(s.dots?'Diamonds show FOMC year-end medians.':''),14);
 body+=text(930,H-24,'EconHeatmap   /   Chart Genie',14,600);
 return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="${H}" viewBox="0 0 1200 ${H}" font-family="Arial, sans-serif"><title>Chart Genie · Implied federal funds rate</title><rect width="100%" height="100%" fill="white"/>${body}</svg>`;
}
async function exportChart(s,paths,caption,format){
 const svg=new Blob([exportSVG(s,paths,caption)],{type:'image/svg+xml;charset=utf-8'});
 if(format==='svg')return saveBlob(svg,'svg');
 const url=URL.createObjectURL(svg);
 try{
  const img=new Image();img.src=url;await img.decode();
  const canvas=document.createElement('canvas');canvas.width=img.naturalWidth*2;canvas.height=img.naturalHeight*2;
  canvas.getContext('2d').drawImage(img,0,0,canvas.width,canvas.height);
  const png=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
  if(!png)throw Error('PNG encoding failed');
  saveBlob(png,'png');
 }finally{URL.revokeObjectURL(url)}
}

// The offline document embeds the same stylesheet. The dashboard loads it on demand.
export function prepareLayout(){
 const existing=document.getElementById('taylor-layout');
 if(existing)return existing.ready;
 const sheet=document.createElement('link');
 sheet.id='taylor-layout';
 sheet.rel='stylesheet';
 const url=new URL('./taylor.css',import.meta.url);
 url.search=new URL(import.meta.url).search;
 sheet.href=url.href;
 sheet.ready=new Promise((resolve,reject)=>{
  sheet.onload=()=>resolve();
  sheet.onerror=()=>{sheet.remove();reject(new Error('Unable to load the Taylor calculator layout.'))};
 });
 document.head.append(sheet);
 return sheet.ready;
}

export function mount(container,snapshot,request,onClose,{saved,onChange}={}){
 let s=restore(saved),paths=[],geometry,hover=-1,advanced=false,drawer=false,collapsed=false,focused='';
 const root=document.createElement('section');root.id='taylor';root.setAttribute('aria-label','Taylor rule calculator');
 const $=sel=>root.querySelector(sel);
 const rulesView=()=>s.mode==='rules';
 const active=()=>rulesView()?s.selected:[s.rule];
 const stars=()=>rulesView()?[s.star]:s.stars;
 const summary=(k,short=false)=>{const [name,v]=estimates[k];return (short&&k==='hlw'?'HLW':name)+'  ·  '+(Array.isArray(v)?'path':per(v??s.real,k==='atl'?3:2))};
 const outlookName=()=>s.outlook==='sep'?'Dec 2026 SEP':'Feb 2026 CBO';
 const selectedKey=()=>rulesView()?'selected':'stars';
 const edited=()=>Object.values(s.edit).some(obj=>Object.keys(obj).length);
 const field=(key,title,options)=>`<label class="tr-field"><span>${title}</span><select id="tr-${key}" data-key="${key}">${Object.entries(options).map(([v,t])=>`<option value="${v}" ${v===s[key]?'selected':''}>${t}</option>`).join('')}</select></label>`;
 const number=(k,label,step=.1,suffix='%')=>`<label class="tr-field"><span>${label}</span><span class="tr-num"><input data-key="${k}" id="tr-${k}" type="number" step="${step}" min="${bounds[k][0]}" max="${bounds[k][1]}" value="${s[k]}">${suffix}</span></label>`;

 root.innerHTML=`<div class="tr-head"><div class="tr-title"><h2>Taylor rule calculator</h2><p>2027 Q1 – 2028 Q4 <span>·</span> Dec 2026 data</p></div>
 <div class="tr-actions">${request?.portable?'':`<button type="button" data-do="back" aria-label="Back to chart" title="Back to chart">${icon('back')}<span>Back to chart</span></button>`}
 <button type="button" data-do="reset" aria-label="Reset" title="Reset all assumptions and edits for both outlooks">${icon('reset')}<span>Reset</span></button></div>
 <div class="tr-buttons"><button type="button" data-do="assumptions">${icon('settings')}Assumptions</button>
 <button type="button" data-do="edit" aria-haspopup="dialog">${icon('edit')}Edit economic outlook</button></div></div>
 <div class="tr-grid">
 <div class="tr-main">
 <div class="tr-chart-top"><h3>Implied federal funds rate</h3>
 <div class="tr-seg" role="group" aria-label="Comparison"><button type="button" data-do="rules">Compare rules</button><button type="button" data-do="stars">Compare r*</button></div></div>
 <p id="tr-scenario"></p>
 <div id="tr-toolbar"><div id="tr-chips"></div><div class="tr-choose"><button data-do="choose" type="button" aria-haspopup="true" aria-expanded="false" aria-controls="tr-pop"></button><div id="tr-pop" hidden></div></div></div>
 <div id="tr-plot" tabindex="0" role="group" aria-label="Quarterly rate paths. Use left and right arrow keys for values."><div id="tr-figure"></div><div hidden id="tr-tip" aria-live="polite"></div></div>
 <div id="tr-explain" hidden aria-live="polite"></div>
 <div class="tr-guide"><label><input type="checkbox" data-key="dots"><span class="tr-dia"></span>FOMC year-end median</label>
 <div class="tr-export" role="group" aria-label="Download chart or data">${icon('down')}<button type="button" data-do="png" title="Download a high-resolution PNG" aria-label="Download PNG">PNG</button><button type="button" data-do="svg" title="Download a vector chart" aria-label="Download SVG">SVG</button><button type="button" data-do="csv" title="Download inputs and rates" aria-label="Download CSV">CSV</button></div></div>
 <p id="tr-export-error" role="alert" hidden></p>
 <div class="tr-insight"><strong id="tr-why">Why the paths differ</strong><p id="tr-note"></p></div>
 </div>
 <aside class="tr-side" id="tr-side"><div id="tr-controls"></div><div id="tr-alert" role="alert" hidden></div></aside>
 </div>
 <dialog id="tr-dialog" aria-labelledby="tr-dialog-title">
 <div id="tr-dialog-header"><h3 id="tr-dialog-title">Edit economic outlook</h3><button type="button" data-do="finish" autofocus>Done</button></div>
 <div class="tr-live-wrap"><div id="tr-live"></div><div id="tr-live-names"></div></div>
 <div id="tr-panel-body"><section class="tr-sheet"><div class="tr-sheethead"><div><h3>Quarterly values</h3><p id="tr-quarter-hint"></p></div><button type="button" data-do="clear">Restore inputs</button></div>
 <div class="tr-years tr-seg" role="group" aria-label="Table year"><button data-do="y27" type="button" aria-pressed="true">2027</button><button data-do="y28" type="button" aria-pressed="false">2028</button></div>
 <div class="tr-scroll"><table id="tr-values"><thead><tr><th scope="col">Percent</th>${dates.slice(0,8).map(q=>`<th scope="col"><span>${q.slice(0,5)}</span>${q.slice(5)}</th>`).join('')}</tr></thead><tbody id="tr-inputs"></tbody><tbody id="tr-results"></tbody></table></div></section></div></dialog>
 ${benchmarkHTML()}
 <details class="tr-method"><summary>Formulas and sources</summary>
 <div class="tr-bench"><div><h4>Check the calculation</h4><p>Each line shows the inputs used for that quarter. The chart uses unrounded values.</p></div>
 <label class="tr-field"><span>Quarter</span><select id="tr-calc-q">${dates.slice(0,8).map((q,i)=>`<option value="${i}">${q}</option>`).join('')}</select></label></div>
 <div id="tr-worked"></div>${citations}</details>`;
 container.classList.add('show-taylor');container.append(root);
 const plotBox=$('#tr-plot'),tip=$('#tr-tip');

 const sheet=$('#tr-dialog'),panel=$('.tr-side'),controlsBox=$('#tr-controls'),alertBox=$('#tr-alert');
 const compact=matchMedia('(max-width: 850px)');
 function resizeSheet(){
   if(!sheet.open)return;
   const vv=window.visualViewport;
   sheet.style.setProperty('--screen',(vv?.height||window.innerHeight)+'px');
   sheet.style.setProperty('--offset',(vv?.offsetTop||0)+'px');
   previewChart();
 }
 function previewChart(shown=paths){
   if(!sheet.open)return;
   const box=$('#tr-live'),w=Math.floor(box.getBoundingClientRect().width);
   if(!w)return;
   const h=Math.round(Math.min(w<555?226:247,Math.max(126,(window.visualViewport?.height||window.innerHeight)*.29)));
   box.innerHTML=plot(s,shown,w,{height:h,mini:true,focus:focused}).out;
   $('#tr-live-names').innerHTML=shown.map(l=>`<span style="color:${l.color}"><i></i>${l.name}</span>`).join('');
 }
 function sideBar(){
   const open=compact.matches?sheet.open&&sheet.dataset.view==='settings':!collapsed;
   root.classList.toggle('tr-wide',collapsed);
   $('#tr-scenario').hidden=!collapsed&&!compact.matches&&!edited();
   const b=$('[data-do=assumptions]');
   b.setAttribute('aria-expanded',String(open));
   b.setAttribute('aria-controls',compact.matches?'tr-dialog':'tr-side');
   b.title=compact.matches?'Open assumptions':(open?'Hide assumptions':'Show assumptions');
 }
 function openSheet(which){
   showDrawer(false);hideTip();
   const settings=which==='settings';
   sheet.dataset.view=which;
   $('#tr-dialog-title').textContent=settings?'Assumptions':'Edit economic outlook';
   $('.tr-sheet').hidden=settings;
   if(settings)$('#tr-panel-body').append(controlsBox);
   $('#tr-dialog-header').after(alertBox);
   sheet.showModal();sideBar();resizeSheet();
   $('#tr-panel-body').scrollTop=0;
   $('[data-do=finish]').focus({preventScroll:true});
 }
 function endSheet(){
   if(!sheet.open)return;
   if(sheet.contains(document.activeElement))document.activeElement.blur();
   sheet.close();
   panel.append(controlsBox,alertBox);
   alertBox.hidden=true;sideBar();
 }
 sheet.addEventListener('cancel',e=>{e.preventDefault();endSheet()});
 sheet.addEventListener('click',e=>{if(e.target===sheet){
  const r=sheet.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)endSheet();
 }});
 compact.addEventListener('change',sideBar);
 window.visualViewport?.addEventListener('resize',resizeSheet);
 window.visualViewport?.addEventListener('scroll',resizeSheet);
 function describe(k){
   if(rulesView())return ruleGuide(s,k);
   const [name,v,date,details]=estimates[k];
   return `<p>${date} · ${Array.isArray(v)?per(v[0])+' to '+per(v[7]):per(v??s.real,k==='atl'?3:2)}. ${details}</p><b class="tr-caption">${rules[s.rule][0]}</b>`+ruleGuide(s,s.rule);
 }
 function explain(){
   const selected=paths.find(l=>l.k===focused),box=$('#tr-explain');
   box.hidden=!selected;
   if(!selected){focused='';box.innerHTML='';return}
   box.style.setProperty('--accent',selected.color);
   box.innerHTML=`<header><strong>${selected.name}</strong><span>2028 Q4 · ${p2(selected.values[7])}</span><button type="button" data-do="unfocus" aria-label="Close explanation">×</button></header>${describe(focused)}`;
 }
 function chooseFocus(key){
   focused=focused===key?'':key;
   root.querySelectorAll('[data-focus]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.focus===focused)));
   explain();draw();
   if(focused)$('#tr-explain').scrollIntoView({block:'nearest',behavior:motion()});
 }
 function motion(){return matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'}
 function labelSmoothing(){
   if(!$('#tr-rho'))return;
   $('#tr-weight').textContent=percent(s.rho);
   $('#tr-rho').setAttribute('aria-valuetext',percent(s.rho)+' smoothing');
   $('#tr-rho').style.setProperty('--pct',s.rho/.99*100+'%');
   $('#tr-speed').textContent=`The rate moves ${percent(1-s.rho)} toward the Taylor rate each quarter.`;
 }
 function scenario(){
  const keys=active(),items=[outlookName()+(edited()?' · Edited':'')];
  if(!rulesView())items.push(rules[s.rule][0]);
  else if(keys.some(k=>realRules.includes(k)))items.push(s.star==='sep'?'r* '+per(estimates.sep[1])+' (SEP)':'r* '+summary(s.star,true).replace(/ *· */g,' '));
  if(keys.some(k=>!['cgg','ow','forward'].includes(k)))items.push(s.measure==='core'?'Core PCE':'Headline PCE');
  if(keys.some(k=>['smooth','smooth93'].includes(k)))items.push(percent(s.rho)+' smoothing');
  return items.join('  ·  ');
 }

 function controls(){
  advanced=$('#tr-advanced')?.open??false;
  const r=rulesView(),f=active(),sm=f.some(k=>k==='smooth'||k==='smooth93'),hasRate=stars().includes('custom');
  const needsSeed=f.some(k=>['smooth','smooth93','fd','ow','cgg','custom'].includes(k));
  const anyReal=f.some(k=>realRules.includes(k)),pceOnly=f.every(k=>['cgg','ow','forward'].includes(k));
  const fixed=!r||!anyReal?null:estimates[s.star];
  $('#tr-controls').innerHTML=`<div class="tr-controls-top"><h3>Assumptions</h3><span id="tr-status"></span><button type="button" data-do="collapse" aria-label="Hide assumptions" title="Hide assumptions">${icon("hide")}</button></div>
  ${r?anyReal?field('star','Neutral real rate (r*)',Object.fromEntries(starKeys.map(k=>[k,k==='custom'?'Custom rate':summary(k,true)]))):'<p>These rate changes are independent of r*.</p>':field('rule','Policy rule',Object.fromEntries(realRules.map(k=>[k,rules[k][0]])))}
  ${fixed&&s.star!=='custom'?`<div class="tr-small">${s.star==='sep'?'3.4% longer-run rate less 2% inflation':fixed[2]+' · '+(s.star==='dsge'?'Short-run forecast':s.star==='hlw'?fixed[0]:'Held constant')}</div>`:''}
  ${hasRate&&anyReal?number('real','Custom real rate',.05):''}
  ${field('outlook','Economic outlook',{sep:'FOMC · December 2026',cbo:'CBO · February 2026'})}
  ${!pceOnly?field('measure','Inflation measure',{core:'Core PCE',headline:'Headline PCE'}):'<p>Uses headline PCE inflation.</p>'}
  ${sm?`<label class="tr-rho"><span>Smoothing <output id="tr-weight" for="tr-rho"></output></span><input data-key="rho" id="tr-rho" aria-label="Smoothing" aria-describedby="tr-speed" type="range" value="${s.rho}" min="0" max=".99" step=".01"><small id="tr-speed"></small></label>`:''}
  ${f.includes('custom')?`<div class="tr-pair">${number('alpha','Inflation α',.05,'')}${number('beta','Output β',.05,'')}</div>${number('inertia','Custom smoothing ρ',.01,'')}`:''}
  <details id="tr-advanced" ${advanced?'open':''}><summary>More settings</summary>
  <div class="tr-pair">${number('target','Target (π*)')}${anyReal&&s.gap==='okun'?number('uStar','Long-run u*'):''}</div>
  ${anyReal?field('gap','Output gap proxy',{okun:'2 × (u* − unemployment)',cbo:'CBO gap · February 2026'}):''}
  ${needsSeed?field('seed','Starting funds rate',{avg:'Q4 average · 3.935%',mid:'Dec 10 midpoint · 4.125%',effr:'Atlanta EFFR · 3.944%',user:'Custom starting rate'}):''}
  ${needsSeed&&s.seed==='user'?number('rate','Starting rate',.125):''}
  </details>`;

  labelSmoothing();sideBar();
  $('[data-key="dots"]').checked=s.dots;
  for(const k of ['rules','stars'])$('[data-do="'+k+'"]').setAttribute('aria-pressed',String(s.mode===k));
 }

 function chips(){
  const r=rulesView(),list=s[selectedKey()],all=r?rules:estimates;
  $('#tr-chips').innerHTML=list.map(k=>`<span class="tr-key" style="--line:${colors[k]}"><button type="button" data-focus="${k}" aria-pressed="${focused===k}" aria-controls="tr-explain" title="Explain ${all[k][0]}"><i></i>${r?all[k][0]:summary(k,true)}${icon('info')}</button>
   ${list.length>1?`<button type="button" data-toggle="${k}" title="Remove ${all[k][0]}" aria-label="Remove ${all[k][0]}">×</button>`:''}</span>`).join('');
  const button=$('[data-do="choose"]');button.innerHTML=icon('add')+(r?'Rules':'Estimates');
  $('#tr-pop').innerHTML=`<div class="tr-pophead">${r?'Policy rules':'Real rate estimates'}<button data-do="done" type="button">Done</button></div>`+
    Object.keys(all).map(k=>`<div class="tr-option"><label><input type="checkbox" data-toggle="${k}" ${list.includes(k)?'checked':''} ${list.includes(k)&&list.length===1?'disabled':''}><span>${r?all[k][0]:summary(k)}</span></label><button type="button" data-help="${k}" aria-label="About ${all[k][0]}" aria-expanded="false" aria-controls="tr-help-${k}">${icon('info')}</button></div><div id="tr-help-${k}" class="tr-help" hidden></div>`).join('')+
    (r?'':'<p>Both first-difference rules omit r*.</p>');
  showDrawer(drawer);
 }
 function showDrawer(v){
  drawer=v;
  const pop=$('#tr-pop');pop.hidden=!v;
  const button=$('[data-do="choose"]');
  button.setAttribute('aria-expanded',String(v));
  if(v){
   const box=pop.offsetParent.getBoundingClientRect(),anchor=button.getBoundingClientRect();
   pop.style.left=(window.innerWidth<=600?12:Math.max(0,Math.min(anchor.left-box.left,box.width-pop.offsetWidth)))+'px';
   pop.style.right='auto';
   pop.style.top=(anchor.bottom-box.top+6)+'px';
  }
 }
 const labels={core:'Core PCE · 4Q',headline:'Headline PCE · 4Q',x:'Output gap',u:'Unemployment',qoq:'PCE · Q/Q ann.'};
 function used(){
  const f=active(),keys=new Set();
  if(f.some(k=>!['forward','ow','cgg'].includes(k)))keys.add(s.measure);
  if(f.some(k=>['forward','ow'].includes(k)))keys.add('headline');
  if(f.includes('cgg'))keys.add('qoq');
  if(f.some(k=>!realRules.includes(k))||s.gap==='okun')keys.add('u');
  if(f.some(k=>realRules.includes(k))&&s.gap==='cbo')keys.add('x');
  return [...keys];
 }
 function grid(){
  const d=inputs(s);
  $('#tr-inputs').innerHTML=used().map(k=>`<tr><th scope="row">${labels[k]}</th>${d[k].slice(0,8).map((v,i)=>`<td><input type="number" min="${bounds[k][0]}" max="${bounds[k][1]}" step="any" aria-label="${dates[i]+' '+labels[k]}" value="${v.toFixed(3).replace(/(\.\d\d)0$/,'$1')}" data-idx="${i}" data-path="${k}" class="${s.edit[k]?.[i]!=null?'tr-changed':''}"></td>`).join('')}</tr>`).join('');
 }
 function draw(){
  const w=Math.floor(plotBox.getBoundingClientRect().width); if(!w)return;
  geometry=plot(s,paths,w,{focus:focused});$('#tr-figure').innerHTML=geometry.out; hideTip();previewChart();
 }
 function renderValues(shown){
  $('#tr-results').innerHTML=shown.map(l=>`<tr><th scope="row" style="color:${l.color}">${l.name}</th>${l.values.map(v=>`<td>${f2.format(v)}</td>`).join('')}</tr>`).join('')+
    (s.dots?`<tr><th scope="row">FOMC year-end</th>${sepDots.map(v=>`<td>${v===null?'—':f2.format(v)}</td>`).join('')}</tr>`:'');
 }
 function update(){
  paths=lines(s);renderValues(paths);
  $('#tr-worked').innerHTML=worked(s,paths,Number($('#tr-calc-q').value));
  $('#tr-status').textContent=edited()?'Edited inputs':'';
  $('[data-do="clear"]').hidden=!edited();
  $('#tr-quarter-hint').textContent=(s.outlook==='sep'?'December 2026 SEP medians, interpolated between fourth quarters.':'February 2026 CBO projections.')+' Edit the blue cells to try your own outlook.';
  $('#tr-why').textContent=paths.length===1?'Reading the chart':rulesView()?'Why the paths differ':'How r* affects the rate';
  $('#tr-note').textContent=insight(s,paths);
  $('#tr-scenario').textContent=scenario();
  $('#tr-scenario').hidden=!collapsed&&!compact.matches&&!edited();
  explain();
  draw();
 }
 function rebuild(){controls();chips();grid();update()}
 function hideTip(){hover=-1;tip.hidden=true;$('#tr-figure .tr-hair')?.setAttribute('visibility','hidden')}
 function inspect(i){
  if(!geometry)return;
  hover=i;
  const x=geometry.X(i);
  const hair=$('.tr-hair'); hair.setAttribute('visibility','visible');hair.setAttribute('transform','translate('+x+' 0)');
  tip.innerHTML=`<b>${dates[i]}</b>`+paths.map(l=>`<div><span style="color:${l.color}">${l.name}</span><b>${p2(l.values[i])}</b></div>`).join('')+
   (s.dots&&sepDots[i]!=null?`<div><span>FOMC median</span><b>${p2(sepDots[i])}</b></div>`:'');
  tip.hidden=false; tip.style.left=Math.max(0,Math.min(geometry.W-tip.offsetWidth,x<geometry.W/2?x+12:x-tip.offsetWidth-12))+'px';
 }
 function pointer(e){if(!geometry)return;const x=e.clientX-plotBox.getBoundingClientRect().left;
  const i=Math.max(0,Math.min(7,Math.round(7*(x-geometry.L)/(geometry.R-geometry.L))));if(i!==hover)inspect(i)}
 plotBox.onpointermove=pointer;plotBox.onpointerdown=pointer;plotBox.onpointerleave=hideTip;plotBox.onblur=hideTip;
 plotBox.onkeydown=e=>{if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();inspect(Math.min(7,Math.max(0,hover+(e.key==='ArrowLeft'?-1:1))))}};
 function csv(){
  const d=inputs(s),real=stars(),f=active(),lags=lagU.concat(d.u);
  const basis=[...(f.some(k=>!['ow','forward','cgg'].includes(k))?[s.measure+' 4Q']:[]),...(f.some(k=>['ow','forward'].includes(k))?['headline 4Q t+3']:[]),...(f.includes('cgg')?['headline QoQ annualized t+1']:[])].join(' / ');
  const rows=[['Quarter','Outlook','Inflation measures','Core PCE 4Q','Headline PCE 4Q','Headline PCE QoQ annualized','Unemployment','Unemployment lag 4','Output gap','Gap source','u*','Inflation target','Smoothing','Initial rate','Custom alpha','Custom beta','Custom inertia','Unemployment t-1','Unemployment t-2','Headline PCE 4Q t+3','Annualized headline PCE QoQ t+1','Output gap t+1',
    ...real.map(k=>'r* '+estimates[k][0]),...paths.map(l=>rulesView()?l.name:rules[s.rule][0]+' '+l.name),'SEP funds median']];
  for(let i=0;i<8;i++)rows.push([dates[i],outlookName()+(edited()?' edited':''),basis,d.core[i],d.headline[i],d.qoq[i],d.u[i],lagU.concat(d.u)[i],d.x[i],s.gap,s.uStar,s.target,s.rho,seed(s),s.alpha,s.beta,s.inertia,lags[i+3],lags[i+2],d.headline[i+3],d.qoq[i+1],d.x[i+1],...real.map(k=>neutral(s,k,i)),...paths.map(l=>l.values[i]),sepDots[i]]);
  saveBlob(new Blob(['\ufeff'+rows.map(r=>r.map(x=>typeof x==='number'?+x.toFixed(8):x).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}),'csv');
 }
 function toggle(k){
  const a=s[selectedKey()];if(a.includes(k)){if(a.length===1)return;a.splice(a.indexOf(k),1)}else a.push(k);
  if(k===focused)focused='';
  const y=$('#tr-pop').scrollTop;rebuild();$('#tr-pop').scrollTop=y;
  if(drawer)$('#tr-pop input[data-toggle="'+k+'"]').focus({preventScroll:true});
  onChange?.();
 }
 root.addEventListener('click',e=>{
  const b=e.target.closest('button');if(!b)return;
  if(b.dataset.ref){
   const bank=b.dataset.ref;
   root.querySelectorAll('[data-ref]').forEach(el=>el.setAttribute('aria-pressed',String(el.dataset.ref===bank)));
   root.querySelectorAll('[data-bank]').forEach(el=>el.hidden=el.dataset.bank!==bank);
   Array.from($('#tr-hist').options).forEach((el,i)=>el.textContent=((bank==='atl'?2025:2027)+Math.floor(i/4))+' Q'+(i%4+1));
   drawBenchmark(root);return;
  }
  if(b.dataset.focus)return chooseFocus(b.dataset.focus);
  if(b.dataset.help){
    const k=b.dataset.help,help=$('#tr-help-'+k);
    help.hidden=!help.hidden;b.setAttribute('aria-expanded',String(!help.hidden));
    if(!help.hidden){help.innerHTML=describe(k);help.scrollIntoView({block:'nearest'})}
    return;
  }
  if(b.dataset.toggle)return toggle(b.dataset.toggle);
  const a=b.dataset.do;
  if(a==='choose'||a==='done'){showDrawer(a==='choose'&&!drawer);if(!drawer)$('[data-do="choose"]').focus();return}
  if(a==='csv')return csv();
  if(a==='png'||a==='svg'){
    const err=$('#tr-export-error');err.hidden=true;
    exportChart(s,paths,scenario(),a).catch(()=>{err.textContent='Could not save the chart. Try another format.';err.hidden=false});return;
  }
  if(a==='edit')return openSheet('edit');
  if(a==='finish')return endSheet();
  if(a==='unfocus'){
    const key=focused;chooseFocus('');$('[data-focus="'+key+'"]')?.focus({preventScroll:true});return;
  }
  if(a==='collapse'||a==='assumptions'){
    if(compact.matches)return openSheet('settings');
    collapsed=!collapsed;sideBar();update();
    if(a==='collapse')$('[data-do=assumptions]').focus({preventScroll:true});return;
  }
  if(a==='back')return onClose(true);
  if(a==='y27'||a==='y28'||a==='reset'){
   root.classList.toggle('tr-year28',a==='y28');
   for(const b of root.querySelectorAll('.tr-years button'))b.setAttribute('aria-pressed',String(b.dataset.do===(a==='y28'?'y28':'y27')));
   if(a!=='reset')return;
   focused='';collapsed=false;s=initial();$('#tr-advanced').open=false;drawer=false;$('#tr-alert').hidden=true;
  }
  if(a==='rules'||a==='stars'){s.mode=a;focused='';drawer=false;$('#tr-alert').hidden=true}
  if(a==='clear')s.edit={};
  rebuild();onChange?.();
 });
 root.addEventListener('change',e=>{
  const el=e.target,k=el.dataset.key;
  if(el.dataset.toggle)return toggle(el.dataset.toggle);
  if(el.type==='number'){
   const key=el.dataset.path||k, v=el.valueAsNumber;
   if(!valid(key,v)){el.value=k?s[k]:+inputs(s)[key][+el.dataset.idx].toFixed(3);
    $('#tr-alert').textContent='Use a value between '+bounds[key][0]+' and '+bounds[key][1]+'. The previous value was restored.';$('#tr-alert').hidden=false;return}
   $('#tr-alert').hidden=true;
   if(k){s[k]=v;if(k==='real')chips()}else{
    (s.edit[key]??={})[el.dataset.idx]=v;el.classList.add('tr-changed');
   }
   update();onChange?.();return
  }
  if(!k||el.type==='range')return;
  // The two baselines keep separate edits, including during a saved-chart restore.
  if(k==='outlook'&&el.value!==s.outlook)[s.edit,s.otherEdit]=[s.otherEdit,s.edit];
  s[k]=el.type==='checkbox'?el.checked:el.value;
  rebuild();if(k!=='dots')$('#tr-'+k)?.focus({preventScroll:true});onChange?.();
 });
 root.addEventListener('input',e=>{
  const el=e.target;
  // Preview valid input immediately. Commit to the saved scenario only on change.
  if(el.type==='number'&&sheet.open){
    const k=el.dataset.key,key=el.dataset.path||k,v=el.valueAsNumber;
    let shown=paths;
    if(valid(key,v)){
      const draft=structuredClone(s);
      if(k)draft[k]=v;
      else (draft.edit[key]??={})[el.dataset.idx]=v;
      shown=lines(draft);
    }
    previewChart(shown);renderValues(shown);return;
  }
  if(e.target.dataset.key!=='rho')return;
  s.rho=e.target.valueAsNumber;labelSmoothing();update();onChange?.()
 });
 root.addEventListener('keydown',e=>{
  if(e.key==='Enter'&&e.target.type==='number'){e.preventDefault();e.target.blur()}
 });
 root.addEventListener('focusin',e=>{if(e.target.type==='number')e.target.select()});
 const outside=e=>{if(drawer&&!$('.tr-choose').contains(e.target))showDrawer(false);if(!plotBox.contains(e.target))hideTip()};
 const escape=e=>{if(e.key!=='Escape'||sheet.open)return;if(drawer){showDrawer(false);$('[data-do="choose"]').focus()}else if(hover>=0)hideTip();else if(focused)chooseFocus('');else if(!request?.portable&&root.contains(e.target))onClose(true)};
 document.addEventListener('pointerdown',outside);document.addEventListener('keydown',escape);
 $('#tr-calc-q').onchange=()=>{$('#tr-worked').innerHTML=worked(s,paths,Number($('#tr-calc-q').value))};
 $('#tr-hist').onchange=()=>drawBenchmark(root);
 $('#tr-atl').ontoggle=()=>drawBenchmark(root);
 rebuild();const observer=new ResizeObserver(()=>{draw();drawBenchmark(root)});observer.observe(plotBox);observer.observe($('#tr-dialog'));observer.observe($('#tr-atl-plot'));
 return {snapshot:()=>({type:'taylor',state:structuredClone(s)}),close(){
   observer.disconnect();compact.removeEventListener('change',sideBar);
   window.visualViewport?.removeEventListener('resize',resizeSheet);window.visualViewport?.removeEventListener('scroll',resizeSheet);
   if(sheet.open)sheet.close();
   if(!request?.portable && new URLSearchParams(location.search).get('calculator')==='taylor'){
    const url=new URL(location.href);url.searchParams.delete('calculator');
    history.replaceState(history.state,'',url);
   }
   document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',escape);root.remove();container.classList.remove('show-taylor')
 }};
}
