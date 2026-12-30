const fs=require("node:fs"),vm=require("node:vm"),assert=require("node:assert/strict");
const source=fs.readFileSync(__dirname+"/../../app.js","utf8");
const part=(a,b)=>source.slice(source.indexOf(a),source.indexOf(b,source.indexOf(a)));
const data={series:["headline","core","cpi","core_cpi","local_cpi_chicago","unrate"].map(id=>({id,name:id}))};
const sandbox=vm.createContext({data,chartText:{},chartAnalysis:[],seriesLabelInteractions:new WeakMap()});
vm.runInContext(part("function inflationBasketOf(","function inflationCategory(")+part("function hasReading(","function positionChartOptions(")+";this.plugin=chartReadingsPlugin",sandbox);
const {endpointText, inflationGuide,plugin}=sandbox;
const price={seriesId:"headline",unit:"percent",data:[3.8,null]};
assert.equal(endpointText(price,.0001),"1E-4%");
assert.equal(endpointText(price,-0),"0.0%");
assert.equal(inflationGuide([{...price,seriesId:"local_cpi_chicago"}]).periods,1);
assert.equal(inflationGuide([{...price,seriesId:"local_cpi_chicago",unit:"index_level"}]),undefined);
function draw(datasets,{width=640,height=300,hidden=[],positions={},size=14}={}) {
  const boxes=[],calls=[];
  const ctx=new Proxy({measureText:text=>({width:text.length*size*.55})},{
    get:(o,k)=>o[k] ?? ((...args)=>calls.push([k,...args]))
  });
  const chart={ctx,width,data:{datasets},options:{layout:{padding:{}}},isDatasetVisible:j=>!hidden.includes(j),
    chartArea:{left:20,right:width-80,top:0,bottom:height,width:width-100,height},
    getDatasetMeta:j=>({type:datasets[j].type||"line",data:datasets[j].data.map((v,i)=>({
      x:datasets[j].xs?.[i]??width-80,y:datasets[j].ys ? datasets[j].ys[i] : height/2,options:{backgroundColor:"blue"}
    }))})};
  sandbox.seriesLabelInteractions.set(chart,{boxes});
  sandbox.chartText.seriesLabelPositions=positions;
  const options={enabled:true,size};
  plugin.beforeLayout(chart,null,options);
  plugin.afterDatasetsDraw(chart,null,options);
  return {boxes,calls,chart};
}
assert.equal(draw([price]).boxes[0].text,"3.8%");
assert.equal(draw([price],{hidden:[0]}).boxes.length,0);
module.exports={draw,plugin,price,sandbox,data,endpointText,inflationGuide};
for (const [id,family] of [["food","PCE"],["cpi_energy","CPI"],["exp_ny_1","Expectations"]]) {
  data.series.push({id,family,measure_type:family==="Expectations" ? "expectation" : undefined});
  assert.equal(inflationGuide([{...price,seriesId:id}]).periods,1);
}
data.series.push({id:"share",name:"Share above 2% inflation",family:"PCE",measure_type:"inflation_share"});
assert.equal(inflationGuide([{...price,seriesId:"share"}]),undefined);
data.series.push({id:"diffusion",name:"Share of items with inflation above 2%"});
assert.equal(inflationGuide([{...price,seriesId:"diffusion"}]),undefined);
const twins=draw([price,{...price}]).boxes;
assert.notEqual(twins[0].key,twins[1].key);
assert.equal(draw([price,{...price}],{hidden:[0]}).boxes[0].key,twins[1].key);
assert.equal(draw([{...price,isAnalysis:true,analysisIndex:2}]).boxes[0].key,"value:analysis:2");
sandbox.growthMonths={year:12,quarter:3,month:1};
sandbox.chartAnalysis.push({kind:"reference"},{kind:"periodGrowth",frequency:"month",window:6});
assert.equal(inflationGuide([{...price,isAnalysis:true,analysisIndex:0}]),undefined);
assert.equal(inflationGuide([{...price,isAnalysis:true,analysisIndex:1}]).periods,2);
assert.equal(inflationGuide([{...price,inflationHistory:true,data:[null]}]),undefined);
assert.equal(inflationGuide([{...price,hidden:true}]),undefined);
const original=draw([price]).boxes[0];
const moved=draw([price],{positions:{"value:headline":[(original.x-4-20)/(640-20-original.right+original.x),0]}}).boxes[0];
assert.ok(Math.abs(moved.x-original.x+4)<1e-6);
const guide=inflationGuide([price]);
for(const manual of [true,false]) {
  const scale={id:"y",min:0,max:1,options:manual?{max:1}:{}};
  plugin.afterDataLimits(null,{scale},{guide});
  assert.equal(scale.max,manual?1:2);
}
function guideProbe(y,width=360,height=260,size=14) {
  const {chart,calls}=draw([price],{width,height,size});
  chart.scales={y:{getPixelForValue:v=>y}};
  calls.length=0;
  plugin.afterDraw(chart,null,{guide,size});
  return calls;
}
assert.equal(guideProbe(-5).length,0);
assert.ok(guideProbe(0).some(c=>c[0]==="fillText"));
module.exports.guideProbe=guideProbe;
assert.equal(guideProbe(120,80).length,0);
assert.ok(!guideProbe(120,130).some(c=>c[0]==="fillText"));
assert.ok(guideProbe(120,320).some(c=>c[0]==="fillText" && c[2]-c[4]>=20));
assert.equal(guideProbe(100).at(-2)[0],"beginPath");
assert.equal(draw([price]).calls.at(-2)[0],"beginPath");
assert.equal(draw([{...price,ys:[null]}]).boxes.length,0);
assert.equal(guideProbe(null).length,0);
