"use strict";
// A separate cohort: different indicators and edit sequences from round one.
const catalog=[
 ['ppi','PPI final demand','final demand PPI','producer prices final demand','headline PPI'],
 ['ppi_core','PPI ex food energy and trade services','core PPI excluding trade services','PPI less food energy and trade services','producer prices ex food energy and trade'],
 ['real_disposable_income','real disposable income','inflation adjusted disposable income','real DPI','real disposable personal income'],
 ['real_gdi','real GDI','real gross domestic income','inflation adjusted GDI','gross domestic income in real terms'],
 ['real_equipment','real equipment investment','real business equipment investment','equipment investment in real terms','real nonresidential equipment investment'],
 ['nominal_retail','nominal retail sales','retail sales in current dollars','retail sales nominal','current dollar retail sales'],
 ['manufacturing_production','manufacturing output','manufacturing production','factory production','manufacturing industrial production'],
 ['capacity_manufacturing','manufacturing capacity utilization','factory capacity utilization','manufacturing capacity use','capacity utilisation manufacturing'],
 ['jtshir','hires rate','JOLTS hires rate','hiring rate','rate of hires'],
 ['jtshil','number of hires','JOLTS hires level','hires count','total nonfarm hires level'],
 ['jtsqul','number of quits','JOLTS quits level','quits count','total nonfarm quits level'],
 ['jtsldl','number of layoffs','JOLTS layoffs level','layoffs count','layoffs and discharges level'],
 ['jtsjor','job openings rate','JOLTS openings rate','vacancy rate JOLTS','job opening rate'],
 ['sahmrealtime','Sahm rule','real time Sahm rule','Sahm recession indicator','Sahm rule indicator'],
 ['iorb','IORB','interest on reserve balances','interest rate on reserve balances','reserve balance interest rate'],
 ['credit_card_delinquency','credit card delinquency rate','credit card loan delinquency','commercial bank credit card delinquency','delinquent credit card loans rate'],
 ['treasury_5y','5 year Treasury yield','5y treasury','five year treasury rate','5 yr government bond yield'],
 ['treasury_30y','30 year Treasury yield','30y treasury','thirty year treasury rate','30 yr government bond yield'],
 ['sofr','SOFR','secured overnight financing rate','overnight secured financing rate','SOFR rate'],
 ['dprime','prime lending rate','bank prime loan rate','prime loan rate','US prime rate'],
 ['revolsl','revolving consumer credit','revolving credit outstanding','revolving household credit','total revolving consumer credit'],
 ['nonrevsl','nonrevolving consumer credit','non revolving credit outstanding','nonrevolving household credit','total nonrevolving consumer credit'],
 ['busloans','commercial and industrial loans','C&I loans','bank C and I loans','commercial industrial bank loans'],
 ['realln','real estate loans at commercial banks','bank real estate loans','commercial bank real estate lending','real estate bank loans'],
 ['core','core PCE','core PCE inflation','PCE excluding food and energy','core consumption inflation'],
 ['headline','headline PCE','PCE inflation','personal consumption prices','headline PCE inflation'],
 ['cpi','headline CPI','CPI','all items CPI','consumer price index'],
 ['core_cpi','core CPI','core consumer prices','CPI less food and energy','core CPI inflation'],
 ['unrate','jobless rate','unemployment rate','UR','headline unemployment rate'],
 ['effective_fed_funds','fed funds','EFFR','effective federal funds rate','federal funds rate'],
 ['commodity_wti','WTI crude oil','WTI','West Texas Intermediate','oil prices'],
 ['housing_starts','house starts','new housing starts','home starts','housing starts'],
];
const leads=['show','plot','graph','chart','shwo','plt','show me','please plot'];
const wrappers=[['',''],['pls ',''],['can you ',''],['',' please'],['','?'],['now ',''],['could u ',''],['','!']];
const titleNames=['Credit cycle','Income and demand','Labor flows','Rate outlook','Factory activity','Housing conditions','Price pressure','Market conditions'];
const families=['long-window growth/toggle','smooth/add/title','residualize/add/label','bounds/fonts/reset','scatter/swap/regression','inflation/target/grid','title/new chart/add','scatter/polynomial/dots','relative/smooth/add','three-series/remove/undo'];
const dims=[32,4,8,8,31,4,8,8,12,8,8,8,8];
const space=dims.reduce((a,b)=>a*BigInt(b),1n);let step=space*41421356237n/100000000000n;
function gcd(a,b){while(b)[a,b]=[b,a%b];return a;}
while(gcd(step,space)!==1n)step++;
const key=s=>String(s||'').toLowerCase().replace(/[\[\]]/g,'').replace(/(\d+)[ -](?:yr|year)\b/g,'$1 year').replace(/\s+/g,' ').trim();
const aliases=new Map(catalog.flatMap(row=>row.map(x=>[key(x),row[0]])));
const pick=(xs,d)=>xs[d%xs.length];
function conversation(n){
 const family=n%10;let v=(BigInt(Math.floor(n/10))*step+981725449n)%space;
 const d=dims.map(size=>{const x=Number(v%BigInt(size));v/=BigInt(size);return x;});
 let a=catalog[d[0]];
 if(family===5)a=catalog[24+d[0]%4];
 if([0,1,8].includes(family)&&['real_gdi','real_equipment','credit_card_delinquency'].includes(a[0]))a=catalog[2];
 if(family===8&&['iorb','sofr'].includes(a[0]))a=catalog[19];
 if(family===2&&['unrate','effective_fed_funds'].includes(a[0]))a=catalog[0];
 const b=catalog.filter(x=>x!==a)[d[4]],c=catalog.filter(x=>x!==a&&x!==b)[(d[4]+11)%30];
 const A=a[1+d[1]],B=b[1+d[5]],C=c[1+(d[1]+d[5])%4];
 const wrap=(t,i)=>wrappers[i][0]+t+wrappers[i][1];
 const row=(text,expect)=>({text,expect});
 const opening=row(wrap(leads[d[2]]+' '+A+([4,7].includes(family)?' vs '+B:''),d[3]),{kind:'plot',ids:[4,7].includes(family)?[a[0],b[0]]:[a[0]]});
 const add=(name,id)=>row(wrap(pick(['add S','include S','overlay S','plus S','S too','and S','also S','put S on this chart'],d[6]).replace('S',name),d[7]),{kind:'add',id});
 const size=3+d[8],window=13+d[8]*3;
 const label=titleNames[d[9]],title=row(wrap(pick(['title this chart "T"','name this chart "T"','set the chart title to "T"','chart title: "T"'],d[10]).replace('T',label),d[11]),{kind:'text',key:'title',text:label});
 const smooth=row(wrap(pick(['add a W month centered moving average','overlay a Wm centred moving avg','add W month centered MA','show a W-month centered moving average'],d[10]).replace('W',size),d[11]),{kind:'overlay',analysis:'centered',window:size,frequency:'month',id:a[0]});
 const grid=row(wrap(pick(['remove all gridlines','gridlines off','hide the grid','turn off gridlines','remove gridlines but keep the zero axis','ditch the gridlines','no gridlines','take out the gridlines'],d[12]),d[11]),{kind:'grid',hidden:true});
 let turns;
 if(family===0)turns=[opening,row(wrap(pick(['take Wm ar','show W-month change annualized','make this a W month annualized change','W month annualized percent change'],d[10]).replace('W',window),d[7]),{kind:'growth',window,frequency:'month',annualize:true,id:a[0]}),row(wrap(pick(['make it non annualized','not annualized','unannualize this','remove annualization','show the unannualized change','use the nonannualized rate','without annualizing','make that not annualized'],d[12]),d[11]),{kind:'annualize',annualize:false,window,id:a[0]}),row(wrap(pick(['annualize it','make it annualized','annualise this','show it at an annual rate','use annualized','annualize the change','turn annualization back on','make that annualized'],d[9]),d[3]),{kind:'annualize',annualize:true,window,id:a[0]})];
 if(family===1)turns=[opening,smooth,add(B,b[0]),title];
 if(family===2)turns=[opening,row(wrap(pick(['res S wrt unemployment and fed funds','rez S on unemployment and fed funds','residualize S against unemployment and fed funds','partial out unemployment and fed funds from S'],d[10]).replace('S',A),d[7]),{kind:'residualize',id:a[0],controls:['unrate','effective_fed_funds']}),add(B,b[0]),row(wrap('label the y axis "Adjusted value"',d[11]),{kind:'text',key:'y',text:'Adjusted value'})];
 if(family===3)turns=[opening,row(wrap(pick(['have the left axis go from L to H','set the left y-axis range to L to H','left axis: L to H','make the left axis go from L to H'],d[10]).replace('L',-d[8]-1).replace('H',d[8]+5),d[7]),{kind:'bounds',min:-d[8]-1,max:d[8]+5}),row(wrap(pick(['set y-axis numbers to F px','make the y-axis numbers F px','y axis tick font size F','set the vertical tick labels to F px'],d[12]).replace('F',10+d[9]),d[11]),{kind:'font',key:'y',size:10+d[9]}),row(wrap(pick(['reset axis limits','reset the left axis','use automatic y-axis limits','restore default y-axis bounds'],d[10]),d[3]),{kind:'boundsReset'})];
 if(family===4)turns=[opening,row(wrap(pick(['scatter this','make it a scatter','as a scatter','show as scatter'],d[6]),d[7]),{kind:'scatter',ids:[a[0],b[0]]}),row(wrap(pick(['put S on the x axis','use S as the x axis','change the x axis to S','x axis: S'],d[10]).replace('S',A),d[11]),{kind:'scatterX',id:a[0]}),row(wrap(pick(['show regression line','add the regression line','show a linear regression','add a linear fit'],d[12]),d[3]),{kind:'regression',degree:1})];
 if(family===5)turns=[opening,row(wrap(pick(['add a N% target','put a target at N%','add target N%','add an inflation target at N%'],d[10]).replace('N',1+d[8]/2),d[7]),{kind:'target',level:1+d[8]/2}),row(wrap(pick(['change the target to N%','set target to N%','move the target to N%','make the target N%'],d[12]).replace('N',2+d[9]/2),d[11]),{kind:'target',level:2+d[9]/2,edit:true}),grid];
 if(family===6)turns=[opening,title,row(wrap(leads[d[2]]+' '+B,d[7]),{kind:'plot',ids:[b[0]],clearTitle:true}),add(C,c[0])];
 if(family===7)turns=[opening,row(wrap('make this a scatter',d[7]),{kind:'scatter',ids:[a[0],b[0]]}),row(wrap(pick(['add a polynomial regression line of order D','set regression order to D','fit a degree D polynomial','add an order D polynomial regression'],d[10]).replace('D',2+d[9]%4),d[11]),{kind:'regression',degree:2+d[9]%4}),row(wrap(pick(['lighten the dots','make dots lighter','darken the scatter dots','make the points darker'],d[12]),d[3]),{kind:'dotTone',direction:d[12]%4<2?'lighter':'darker'})];
 if(family===8)turns=[opening,row(wrap(pick(['take relative to its 2015-16 average','subtract the 2015-16 mean','relative to the 2015-2016 avg','take this relative to the 2015-16 average'],d[6]),d[7]),{kind:'relative',id:a[0],period:['2015-01','2016-12']}),smooth,add(B,b[0])];
 if(family===9)turns=[opening,add(B,b[0]),row(wrap(pick(['remove S','drop S','take out S','delete S'],d[10]).replace('S',A),d[11]),{kind:'remove',id:a[0],remaining:[b[0]]}),row(wrap(pick(['undo','undo that','go back one step','undo last change'],d[12]),d[3]),{kind:'undo',ids:[a[0],b[0]]})];
 return {n,family:families[family],turns};
}
module.exports={conversation,catalog,aliases,key,version:1};
