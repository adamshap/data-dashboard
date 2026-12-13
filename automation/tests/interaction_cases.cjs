"use strict";
// Independent analyst vocabulary and intended edits. Never derive expectations from parser output.
const catalog=[
 ['core','core PCE','core PCE inflation','PCE ex food and energy','core personal consumption expenditures inflation','core personal consumption prices','core pce'],
 ['headline','headline PCE','PCE inflation','headline consumption inflation','PCE price index','personal consumption prices','headline pce'],
 ['cpi','CPI','headline CPI','consumer price index','headline consumer prices','all items CPI','all urban consumer price index'],
 ['core_cpi','core CPI','CPI ex food and energy','core consumer price index','underlying CPI','CPI less food and energy','core cpi inflation'],
 ['unrate','unemployment rate','jobless rate','UR','u rate','joblessness rate','headline unemployment'],
 ['civpart','labor force participation','LFPR','LFP rate','participation rate','labour force participation','civilian participation rate'],
 ['payems','nonfarm payrolls level','total nonfarm employment','payroll employment','payrolls level','total payroll jobs','nonfarm jobs'],
 ['payems_change','payroll growth','monthly payroll change','nonfarm payroll growth','jobs added','monthly job gains','payroll gains'],
 ['ces0500000003','average hourly earnings','AHE','private hourly pay','average hourly pay','private sector hourly earnings','hourly earnings all employees'],
 ['jtsjol','job openings','open jobs','JOLTS openings','vacancies','unfilled job count','job opening level'],
 ['jtsqur','quit rate','quits rate','JOLTS quits rate','rate of quits','quits share','worker quit rate'],
 ['icsa','initial claims','jobless claims','initial jobless claims','new unemployment claims','first time jobless claims','weekly initial claims'],
 ['ccsa','continuing claims','continued claims','continuing jobless claims','insured unemployment claims','ongoing unemployment claims','continued unemployment claims'],
 ['real_gdp','real GDP','inflation adjusted GDP','real gross domestic product','GDP volume','real output GDP','real gdp'],
 ['nominal_gdp','nominal GDP','current dollar GDP','GDP in current dollars','NGDP','nominal gross domestic product','nom gdp'],
 ['real_pce','real PCE','real consumer spending','inflation adjusted consumption','real personal consumption','real household consumption','real consumption spending'],
 ['real_retail','real retail sales','inflation adjusted retail sales','real retail and food services sales','real retail spending','retail sales in real terms','real retail'],
 ['real_residential','real residential investment','real housing investment','real residential fixed investment','real private residential investment','residential investment in real terms','real residential construction investment'],
 ['housing_starts','housing starts','house starts','home starts','new housing starts','residential starts','new home starts'],
 ['housing_permits','building permits','housing permits','home permits','residential building permits','new home permits','house building permits'],
 ['mortgage_rate_30y','30 year mortgage rate','30yr mortgage','30y fixed mortgage','30-year fixed mortgage rate','thirty year mortgage rate','30 yr home loan rate'],
 ['industrial_production','industrial production','IP index','ind prod','industrial output','total industrial output','total industrial production'],
 ['capacity_utilization','capacity utilization','capacity utilisation','cap utilization','capacity use','industrial capacity utilization','total capacity utilization'],
 ['effective_fed_funds','fed funds rate','effective fed funds','EFFR','federal funds rate','effective federal funds rate','fed funds'],
 ['treasury_10y','10 year treasury yield','10y yield','10-year Treasury rate','ten year Treasury yield','10 yr treasury','10-year government bond yield'],
 ['treasury_2y','2 year treasury yield','2y yield','2-year Treasury rate','two year Treasury yield','2 yr treasury','2-year government bond yield'],
 ['commodity_wti','WTI','oil prices','crude oil','WTI crude','West Texas Intermediate','US crude prices'],
 ['consumer_sentiment','consumer sentiment','Michigan sentiment','Michigan consumer sentiment','U Michigan sentiment','UMich sentiment','Michigan confidence'],
 ['nfci','NFCI','Chicago Fed financial conditions','national financial conditions index','Chicago financial conditions','financial conditions index','national financial conditions'],
 ['m2sl','M2','M2 money stock','M2 money supply','broad money M2','M2 stock','M2 monetary aggregate'],
 ['productivity_nonfarm','nonfarm business productivity','nonfarm output per hour','OPHNFB','nonfarm labor productivity','nonfarm business output per hour','output per hr'],
 ['totalsl','consumer credit','total consumer credit','consumer borrowing','household consumer credit','total outstanding consumer credit','consumer credit outstanding'],
];
const leads=['show','plot','graph','chart','show me','pull up','can you show','could u plot','shwo','plt','gimme','let me see'];
const wrappers=[['',''],['please ',''],['',' please'],['','?'],['',' pls'],['pls ',''],['now ',''],['','!']];
const addForms=['add S','include S','overlay S','S too','and S','throw in S','also S','put S on this chart','but add S','but include S','can you add S','ad S','add S to this chart','include S on the same chart','plus S','S as well','overlay S too','but S too'];
const types=['make it bars','show as bars','but as bars','as columns','bars instead','use bars','make this a bar chart','shwo as bars','show as a bar chart','but show as columns','make it lines','show as lines','but as a line','lines instead','back to lines','use lines','show as a line chart','shwo as lines','but use lines','make this a line chart'];
const fragments=['but','show as','but what','show as a','but show','make it','add','include','versus','vs','but as','and','what about','plot as','shwo as','but add','but include','but versus','show it as','make this a'];
const fitWindows=[['2010-2015',['2010-01','2015-12']],['2012-2019',['2012-01','2019-12']],['2015-19',['2015-01','2019-12']],['2013 to 2019',['2013-01','2019-12']],['2014 through 2019',['2014-01','2019-12']],['2010Q1-2019Q4',['2010-01','2019-12']],['Jan 2015 to Dec 2019',['2015-01','2019-12']],['2016-2019',['2016-01','2019-12']]];
const families=['detrend/add/style','pretrend/add/style','scatter/add/columns','columns/add/scatter','vague follow-up','detrended pretrend','cumulative/add/rebase','preset/add/scatter','normalized/add/window','scatter/line/add'];
const dims=[32,6,12,8,14,8,31,6,18,8,20,8];
const space=dims.reduce((a,b)=>a*BigInt(b),1n);
let step=space*61803398875n/100000000000n;
function gcd(a,b){while(b)[a,b]=[b,a%b];return a;}
while(gcd(space,step)!==1n)step++;
const key=s=>String(s||'').toLowerCase().replace(/[\[\]]/g,'').replace(/\s+/g,' ').trim();
const aliases=new Map(catalog.flatMap(row=>row.map(name=>[key(name),row[0]])));
function decorate(text,index){const [a,b]=wrappers[index];return a+text+b;}
function conversation(n){
 const family=n%10,ordinal=Math.floor(n/10);let value=(BigInt(ordinal)*step+185963713n)%space;
 const d=dims.map(size=>{const digit=Number(value%BigInt(size));value/=BigInt(size);return digit;});
 let a=catalog[d[0]];if(family===7)a=catalog[0];
 // Percentage growth needs a positive base; a zero-centered financial-conditions index has no meaningful growth rate.
 if(family===6 && a[0]==='nfci')a=catalog.find(r=>r[0]==='consumer_sentiment');
 const b=catalog.filter(row=>row!==a && (family!==7 || row[0]!=='headline'))[d[6]%(family===7?30:31)],c=catalog.filter(row=>row!==a&&row!==b)[(d[0]+d[4])%30];
 const A=a[1+d[1]],B=b[1+d[7]],C=c[1+(d[1]+d[7])%6];
 const [window,period]=fitWindows[d[5]];
 const paired=[2,3,9].includes(family);
 const start=family===7?'show PCE frequency bar chart':leads[d[2]]+' '+A+(paired?' versus '+B:'');
 const opening={text:decorate(start+(family===5?' since 2010':''),d[3]),expect:{kind:family===7?'preset':'plot',ids:family===7?['headline','core']:paired?[a[0],b[0]]:[a[0]]}};
 const detrends=['detrend this using a linear trend','linear detrend this','remove the linear trend','detrend it linearly','strip the linear trend from this series','linearly detrend the current series','dtrnd this using a linear trend'];
 const pretrends=['add a linear pretrend from W and extend it forward','project the W linear trend forward','add the W linear pre-trend','show the W linear trend extended to today','overlay the W linear pretrend','extend the linear trend from W through today','add a W linear pretrnd going forward'];
 const second=family===0||family===5?{text:detrends[d[4]%7],expect:{kind:'detrend',id:a[0]}}:
 family===1?{text:pretrends[d[4]%7].replace('W',window),expect:{kind:'pretrend',id:a[0],period}}:
 family===2||family===9?{text:['make this a scatter','show as scatter','scatter this','but as a scatter','make it a scater','plot as scatter','as scatter'][d[4]%7],expect:{kind:'scatter',ids:[a[0],b[0]]}}:
 family===3?{text:types[d[4]%10],expect:{kind:'style',type:'bar'}}:
 family===6?{text:['show cumulative growth since 2016','cum growth since 2016','cumulative change since 2016','show cum growth since 2016','plot cumulative growth since 2016','cummulative growth since 2016','show compounded growth since 2016'][d[4]%7],expect:{kind:'cumulative',id:a[0],base:'2016'}}:
 family===7?{text:types[10+d[4]%10],expect:{kind:'style',type:'line'}}:
 family===8?{text:['normalize to 100 in Jan 2015','rebase to 100 in Jan 2015','index to 100 in Jan 2015','normalise to Jan 2015','normalize this to Jan 2015','rebase this to January 2015','normalize the series to January 2015'][d[4]%7],expect:{kind:'normalize',id:a[0],base:'2015-01'}}:
 {text:types[d[4]%20],expect:{kind:'style',type:d[4]<10?'bar':'line'}};
 second.text=decorate(second.text,d[3]);
 const add=family===9?{text:types[10+d[4]%10],expect:{kind:'style',type:'line'}}:
 {text:addForms[d[8]].replace('S',paired?C:B),expect:{kind:'add',id:paired?c[0]:b[0]}};
 add.text=decorate(add.text,d[9]);
 const last=family===2?{text:types[d[10]%10],expect:{kind:'style',type:'bar'}}:
 family===3?{text:['make this a scatter','scatter this','but as scatter','show as a scatter'][d[10]%4],expect:{kind:'scatterClarification'}}:
 family===4?{text:fragments[d[10]],expect:{kind:'clarification'}}:
 family===5?{text:pretrends[d[10]%7].replace('W',window)+' for detrended '+A,expect:{kind:'pretrend',id:a[0],period,derived:true}}:
 family===6?{text:['show since 2014','since 2014 instead','start in 2014 instead','use 2014 instead','change the cumulative start to 2014'][d[10]%5],expect:{kind:'rebase',base:'2014'}}:
 family===7?{text:['make this a scatter','show as scatter','scatter this','but as a scatter'][d[10]%4],expect:{kind:'scatterClarification'}}:
 family===8?{text:['last 5 years','show last 5 years','just the last 5 years','zoom to the last 5 years'][d[10]%4],expect:{kind:'window',years:5}}:
 family===9?{text:addForms[d[8]].replace('S',C),expect:{kind:'add',id:c[0]}}:
 {text:types[d[10]],expect:{kind:'style',type:d[10]<10?'bar':'line'}};
 last.text=decorate(last.text,d[11]);
 return {n,family:families[family],turns:[opening,second,add,last]};
}
module.exports={catalog,aliases,key,conversation,families,space:String(space),version:4};
