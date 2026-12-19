"use strict";
const chartCommandParserVersion=document.currentScript?.src.match(/\?v=([a-f0-9]+)/)?.[1] || "";
const chartCommandParser=()=>import("./assets/chart-command-parser.mjs?v="+chartCommandParserVersion)
  .then(module=>module.default);
// Keep parser initialization and autocomplete off the rendering thread.
let parserWorker, parserSequence=0, parserUnavailable=false;
const parserPending=new Map();
function stopParserWorker() {
  parserUnavailable=true;
  parserWorker?.terminate();
  for (const reject of Array.from(parserPending.values(),entry=>entry.reject)) reject();
  parserPending.clear();
}
async function parserCall(method,...args) {
  if (!parserUnavailable && typeof Worker==="function") {
    try {
      if (!parserWorker) {
        parserWorker=new Worker("assets/parser-worker.mjs?v="+chartCommandParserVersion,{type:"module"});
        parserWorker.onerror=parserWorker.onmessageerror=stopParserWorker;
        parserWorker.onmessage=({data:{id,value,error}})=>{
          const pending=parserPending.get(id);
          parserPending.delete(id);
          if (error) pending?.reject();
          else pending?.resolve(value);
        };
      }
      return await new Promise((resolve,reject)=>{
        const id=++parserSequence;
        parserPending.set(id,{resolve,reject});
        parserWorker.postMessage({id,method,args});
      });
    } catch { stopParserWorker(); }
  }
  const parser=await chartCommandParser();
  if (method==="warm") return;
  if (method==="commands") return parser.split(args[0]).map(text=>({text,command:parser.parse(text)}));
  return parser[method](...args);
}
async function interpretChartGenie(text) {
  if (!text.trim()) return null;
  return parserCall("parse",text);
}
const $ = (id) => document.getElementById(id),
  horizons = ["monthly", "annualized", "three", "six", "year"];
const overviewPage = document.body?.dataset.overview !== undefined;
const chartGenie = document.body?.dataset.dashboard === "genie";
const spendingView = document.body?.dataset.dashboard === "spending";
const laborView = document.body?.dataset.dashboard === "labor";
const defaultSeries = laborView ? ["unrate", "vacancy_unemployment"] : spendingView ? ["real_pce"] : ["headline", "core"];
const dataPrefix = laborView ? "labor-" : spendingView ? "spending-" : "";
const dashboardSources = [
  {prefix:"",origin:"Inflation",page:"index.html"},
  {prefix:"spending-",origin:"Real Activity",page:"spending.html"},
  {prefix:"labor-",origin:"Labor Market",page:"labor.html"},
  {prefix:"education-",origin:"Education",genieOnly:true},
  {prefix:"demographics-",origin:"Labor demographics",genieOnly:true},
  {prefix:"pce-detail-",origin:"PCE Detail",genieOnly:true},
  {prefix:"bea-quantity-",origin:"BEA quantity indexes",genieOnly:true},
  {prefix:"cpi-detail-",origin:"CPI Detail",genieOnly:true},
  {prefix:"financial-",origin:"Financial",genieOnly:true},
  {prefix:"stock-",origin:"Stock indexes",genieOnly:true},
  {prefix:"fiscal-",origin:"Fiscal",genieOnly:true},
  {prefix:"assets/coverage/",origin:"Economic data",genieOnly:true}
];
const foreignCatalogs=new Map();
const budgetProjections=()=>import("./assets/budget-projections.mjs?v="+chartCommandParserVersion);
const projectionOrigin="Budget projections";
let projectionCatalog, projectionItems=[];
let chicagoLaborForecastEdition;
const chicagoLaborSource="https://www.chicagofed.org/research/data/chicago-fed-labor-market-indicators/latest-release";
let catalogRequest, includeCommandCatalogs=chartGenie, appliedCatalogs=[];
const downloadPrefix = chartGenie ? "chart-genie" : laborView ? "labor-market" : spendingView ? "real-activity" : "inflation";
const colors = ["#174f7c", "#8b4857", "#669c99", "#a88340", "#6974a0", "#536b85", "#9c6259"];
let data,
  chart,
  version,
  selected = [...defaultSeries];
const chartRates = {}, chartAxes = laborView ? {vacancy_unemployment:"right"} : {}, chartStyles = {};
const chartAnalysis = [];
const chartYBounds = {};
const chartText = {};
const chartEvents = [];
let lastChartPlot, recentEventLine, contributionStack, spendingRankingContext;
let scatterView, displayedScatter;
let briefingView, calculatorView;
const quarterlyIds=["headline","core","cpi","core_cpi"];
const quarterlyInflationModule=()=>import("./assets/quarterly-inflation.mjs?v="+chartCommandParserVersion);
const briefingModule=()=>import("./assets/briefing-charts.mjs?v="+chartCommandParserVersion);
let recessionChart, recessionQuery;
let treasuryCurveChart, treasuryCurveQuery, treasuryCurveData;
let treasuryCurveChecked=0;
let recessionComparisonSequence=0;
let previousRate = "year";
let seriesFamily = "All";
let manufacturingBasis = "real";
let activityChartStyle = laborView || chartGenie ? "line" : "bar";
let selectionRequest=0, loadRequest=0, pickerVersion=null, heatmapVisible=false, pendingSelection=null;
// Keep view preferences for this tab session only; source versions always load afresh.
const viewStorageKey="economic-dashboard:view:"+downloadPrefix+":v1";
try {localStorage.removeItem(viewStorageKey);} catch {} // Remove the previous persistent preference, leaving analytics and data caches intact.
let restoringView=true;
function readViewPreferences() {
  try {
    const raw=sessionStorage.getItem(viewStorageKey);
    if(!raw || raw.length>20000) return null;
    const saved=JSON.parse(raw);
    if(saved?.schema!==1 || !Array.isArray(saved.selected) || saved.selected.length>7 || saved.selected.some(id=>typeof id!=="string" || !/^[a-z0-9_]+$/.test(id))) return null;
    return saved;
  } catch {return null;}
}
const savedView=readViewPreferences();
if(savedView) {
  lastChartPlot=savedView.lastChartPlot;
  if (savedView.scatterView && scatterAxes(savedView.scatterView).every(axis=>
    axis && (typeof axis.id==="string" || typeof axis.analysis==="string")))
    scatterView=savedView.scatterView;
  if (/^pce_detail_nominal_\d+$/.test(savedView.spendingRankingContext?.id) &&
      typeof savedView.spendingRankingContext.growth==="boolean")
    spendingRankingContext=savedView.spendingRankingContext;
  if (typeof savedView.contributionStack?.key==="string" && typeof savedView.contributionStack.enabled==="boolean")
    contributionStack=savedView.contributionStack;
  selected=[...new Set(savedView.selected)];
  if (Array.isArray(savedView.analysis)) chartAnalysis.push(...savedView.analysis.slice(0,12).filter(entry=>
    entry && typeof entry.label==="string" && entry.label.length<=300 && Array.isArray(entry.ids) &&
    entry.ids.length>=1 && (entry.kind==="pceExclusion" ? entry.ids.length<=800 && entry.ids.length%2===0 :
      entry.kind==="exclusionEffect" ? entry.ids.length<=801 && isBasketLine(entry.basketInput || {}) &&
        Array.isArray(entry.basketInput.ids) && entry.basketInput.ids.every(id=>entry.ids.includes(id)) :
      entry.kind==="residualized" ? entry.ids.length>=2 && Array.isArray(entry.sourceRates) && entry.sourceRates.length===entry.ids.length :
      entry.ids.length<=2) && entry.ids.every(id=>typeof id==="string" && /^[a-z0-9_]+$/.test(id))));
  if (Array.isArray(savedView.events)) chartEvents.push(...savedView.events.slice(0,12).filter(event=>
    event && typeof event.label==="string" && event.label.length<=80 && Array.isArray(event.period) &&
    event.period.length===2 && event.period.every(date=>typeof date==="string" && /^\d{4}-(?:0[1-9]|1[0-2])$/.test(date))));
  if (Number.isInteger(savedView.eventLineIndex)) recentEventLine=chartEvents[savedView.eventLineIndex];
  for(const [id,rate] of Object.entries(savedView.rates || {})) if(/^[a-z0-9_]+$/.test(id) && [...horizons,"level","change","quarter","quarterAnnualized"].includes(rate)) chartRates[id]=rate;
  for (const [id,bounds] of Object.entries(savedView.yBounds || {})) {
    if (!["y","right","analysis","sentiment","sentimentLeft","ismi"].includes(id) || !bounds || typeof bounds!=="object") continue;
    const {min,max}=bounds;
    if ((min===undefined || Number.isFinite(min)) && (max===undefined || Number.isFinite(max)) &&
        (min===undefined || max===undefined || min<max)) chartYBounds[id]={min,max};
  }
  for (const key of ["title","x","y","right","seriesLabels"]) {
    if (typeof savedView.chartText?.[key]==="string") chartText[key]=savedView.chartText[key].slice(0,120);
  }
  if (savedView.chartText?.signColors===true) chartText.signColors=true;
  if (chartGenie && savedView.chartText?.sfFed===true && typeof SFFedFormat!=="undefined") {
    chartText.sfFed=true;
    if (typeof savedView.chartText.sfPreviousShading==="boolean") chartText.sfPreviousShading=savedView.chartText.sfPreviousShading;
  }
  if (savedView.chartText?.hideGridlines===true) chartText.hideGridlines=true;
  const presetWidth=savedView.chartText?.presetBarWidth;
  if (Number.isFinite(presetWidth) && presetWidth>=.15 && presetWidth<=1) chartText.presetBarWidth=presetWidth;
  const dateLabelSize=savedView.chartText?.dateLabelSize;
  if (Number.isInteger(dateLabelSize) && dateLabelSize>=10 && dateLabelSize<=28) chartText.dateLabelSize=dateLabelSize;
  const axisTitleSizes=Object.entries(savedView.chartText?.axisTitleSizes || {}).filter(([key,size])=>
    ["x","y","right"].includes(key) && Number.isInteger(size) && size>=10 && size<=32);
  if (axisTitleSizes.length) chartText.axisTitleSizes=Object.fromEntries(axisTitleSizes);
  const valueLabelSizes=Object.entries(savedView.chartText?.valueLabelSizes || {}).filter(([id,size])=>
    /^(?:y|right|analysis|sentiment|sentimentLeft|ismi|unit\d+|(?:scatter|briefing|path|treasury|recession):(?:x|y|yRight))$/.test(id) &&
    Number.isInteger(size) && size>=10 && size<=28);
  if (valueLabelSizes.length) chartText.valueLabelSizes=Object.fromEntries(valueLabelSizes);
  const extraTitles=Object.entries(savedView.chartText?.extraAxisTitles || {}).filter(([id,title])=>
    /^(?:y|right|analysis|sentiment|sentimentLeft|ismi|unit\d+|path:[xy]|(?:treasury|recession):y)$/.test(id) &&
    typeof title==="string" && title.trim().length && title.length<=120);
  if (extraTitles.length) chartText.extraAxisTitles=Object.fromEntries(extraTitles);
  const positions=Object.entries(savedView.chartText?.seriesLabelPositions || {}).filter(([key,position])=>
    /^(?:series|analysis):.{1,320}$/.test(key) && Array.isArray(position) && position.length===2 &&
    position.every(value=>Number.isFinite(value) && value>=0 && value<=1));
  if (positions.length) chartText.seriesLabelPositions=Object.fromEntries(positions);
  const labelText=Object.entries(savedView.chartText?.seriesLabelText || {}).filter(([key,text])=>
    /^(?:series|analysis):.{1,320}$/.test(key) && typeof text==="string" && text.trim() && text.length<=120);
  if (labelText.length) chartText.seriesLabelText=Object.fromEntries(labelText);
  const hiddenLabels=Object.entries(savedView.chartText?.hiddenSeriesLabels || {}).filter(([key,value])=>
    /^(?:series|analysis):.{1,320}$/.test(key) && value===true);
  if(hiddenLabels.length)chartText.hiddenSeriesLabels=Object.fromEntries(hiddenLabels);
  const hiddenTitles=Object.entries(savedView.chartText?.hiddenAxisTitles || {}).filter(([key,value])=>
    /^(?:x|y|right|sentiment|sentimentLeft|ismi|analysis|unit\d+|path:[xy]|(?:treasury|recession):y)$/.test(key) && value===true);
  if(hiddenTitles.length)chartText.hiddenAxisTitles=Object.fromEntries(hiddenTitles);
  for(const [id,axis] of Object.entries(savedView.axes || {})) if(/^[a-z0-9_]+$/.test(id) && /^(?:left|right|unit[3-9])$/.test(axis)) chartAxes[id]=axis;
  for(const [id,style] of Object.entries(savedView.styles || {})) if(/^[a-z0-9_]+$/.test(id) && style && typeof style==="object") chartStyles[id]={color:/^#[0-9a-f]{6}$/i.test(style.color)?style.color:undefined,line:["regular","bold","dashed","dotted"].includes(style.line)?style.line:undefined,width:Number.isFinite(style.width) && style.width>=1 && style.width<=10 ? style.width : undefined,barWidth:Number.isFinite(style.barWidth) && style.barWidth>=.15 && style.barWidth<=1 ? style.barWidth : undefined,type:["bar","line"].includes(style.type)?style.type:undefined,chartLabel:typeof style.chartLabel==="string" ? style.chartLabel.slice(0,120) : undefined};
  if(["bar","line"].includes(savedView.chartType)) activityChartStyle=savedView.chartType;
  if(["real","nominal"].includes(savedView.manufacturingBasis)) manufacturingBasis=savedView.manufacturingBasis;
}
function chartViewSnapshot() {
  const years=document.querySelector('[data-years][aria-pressed="true"]')?.dataset.years || null;
  return {schema:1,selected:[...selected],rates:chartRates,axes:chartAxes,yBounds:chartYBounds,styles:chartStyles,chartText,
    analysis:chartAnalysis,events:chartEvents,eventLineIndex:chartEvents.indexOf(recentEventLine),lastChartPlot,
    recessionQuery,treasuryCurveQuery,contributionStack,spendingRankingContext,scatterView,chartType:activityChartStyle,manufacturingBasis,recessions:$("recessions").checked,
    range:{years,start:$("start").value,end:$("end").value,followLatest:$("end").value===latest()}};
}
function rememberViewPreferences() {
  if(restoringView || !data) return;
  try {
    sessionStorage.setItem(viewStorageKey,JSON.stringify({...chartViewSnapshot(),
      briefing:briefingView?.command, calculator:calculatorView?.snapshot?.()}));
  } catch {} // Private browsing or full storage must never prevent the data from loading.
}
function restoreViewRange(saved) {
  $("recessions").checked=Boolean(saved?.recessions) && !$("recessions").disabled;
  const range=saved?.range,quick=range?.years;
  const hasPreset=["1","2","3","5","10","15","20","all"].includes(quick);
  const valid=value=>/^\d{4}-(0[1-9]|1[0-2])$/.test(value || "");
  const max=latest();
  if (range && valid(range.start) && valid(range.end) &&
      !(hasPreset && range.followLatest && range.end!==max)) {
    const min=$("start").min || data.dates[12],end=range.followLatest ? max : range.end<min ? min : range.end>max ? max : range.end;
    $("end").value=end;$("start").value=range.start<min ? min : range.start>end ? end : range.start;
    document.querySelectorAll('[data-years]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.years===quick)));
    draw();return;
  }
  setRange(hasPreset ? quick : spendingView || isLaborView() ? "5" : "10");
}
window.addEventListener("pagehide",rememberViewPreferences);
function saveHiddenChartView() {
  if (document.visibilityState==="hidden") rememberViewPreferences();
}
if (chartGenie) document.addEventListener("visibilitychange",saveHiddenChartView);
function hasReportedMeasures() {
  return data?.series.some(
    (s) =>
      selected.includes(s.id) &&
      ["expectation", "trend"].includes(s.measure_type),
  );
}
function isLaborView() { return typeof laborView !== "undefined" && laborView; }
function isQuarterGrowthRate(rate) {
  return rate==="quarter" || rate==="quarterAnnualized";
}
function isLaborSeries(s) { return isLaborView() || ["Labor Market","Education"].includes(s.dashboardOrigin); }
const housingLevelSeries=new Set(["real_residential","housing_starts","housing_permits","housing_under_construction","housing_completions","new_home_sales"]);
let spendingPricePairCache;
function spendingPricePairs() {
  if (spendingPricePairCache?.catalog===data.series) return spendingPricePairCache.pairs;
  const catalog=new Map(data.series.map(item=>[item.id,item]));
  const pairs=new Map();
  for (const nominal of catalog.values()) {
    if (nominal.price_basis!=="Nominal") continue;
    const realId=nominal.real_counterpart ||
      (nominal.detail_kind==="nominal" ? nominal.id.replace("pce_detail_nominal_","pce_detail_real_") : null);
    const real=catalog.get(realId);
    if (real) pairs.set(real.id,{real,nominal});
  }
  spendingPricePairCache={catalog:data.series,pairs};
  return pairs;
}
function supportsActivityLevels(s) {
  return s.quantity_index || (typeof chartGenie!=="undefined" && chartGenie && (s.id.startsWith("productivity_") || s.id==="industrial_production")) || housingLevelSeries.has(s.id) || (s.chart_only && ["nominal_activity","pce_detail"].includes(s.measure_type)) ||
    (s.measure_type==="real_activity" && ["Households","Businesses"].includes(s.family) && /dollars/.test(s.level_unit || "")) ||
    (typeof chartGenie!=="undefined" && chartGenie && s.id.startsWith("real_") && spendingPricePairs().has(s.id));
}
function hasCpiIndex(s) {
  return s.id==="cpi" && Boolean(s.normalizationLevels);
}
function supportsSeriesLevels(s) { return isLaborSeries(s) || supportsActivityLevels(s) || s.measure_type==="cpi_detail" || hasCpiIndex(s); }
function isActivityLevel(s) {
  return supportsActivityLevels(s) && (s.chart_only
    ? Boolean(s.rates.reported) || selectedSeriesRate(s,"series")==="level"
    : typeof chartRates!=="undefined" && chartRates[s.id]==="level");
}
function activityLevelUnits(s) {
  return housingLevelSeries.has(s.id) && s.id!=="real_residential" ? "housing units" : s.level_unit;
}
function isEmploymentCount(s) {
  return isLaborSeries(s) && s.measure_type === "labor_level" && s.unit === "thousands" && !s.id.endsWith("_change") &&
    ["Employment · Payroll levels","Employment · Household survey"].includes(s.group) && data.series.some(item=>item.id === s.id+"_change");
}
function employmentChangeValues(s) {
  const lag=s.frequency === "Quarterly" ? 3 : 1;
  return s.levels.map((value,i)=>Number.isFinite(value) && Number.isFinite(s.levels[i-lag]) ? value-s.levels[i-lag] : null);
}
function hasSeriesRates(s) {
  if (s.measure_type==="breadth") return Boolean(s.rates.monthly);
  return isEmploymentCount(s) || s.measure_type==="cpi_detail" && Boolean(s.rates.year) || (!s.rates.reported && s.measure_type !== "labor_level");
}
function selectedSeriesRate(s, rate) {
  if (s.measure_type==="breadth") {
    const selected=rate==="series" ? chartRates[s.id] : rate;
    return (selected==="monthly" || selected==="annualized") && s.rates.monthly ? "monthly" : "reported";
  }
  if (rate !== "series" && rate !== "heatmap") return rate;
  if (rate==="series" && isQuarterGrowthRate(chartRates[s.id])) return chartRates[s.id];
  if (isEmploymentCount(s)) return rate === "heatmap" ? "reported" : chartRates[s.id] === "change" ? "change" : "level";
  if (!hasSeriesRates(s)) return "reported";
  const defaultsToLevel=s.quantity_index || s.measure_type==="cpi_detail" || s.chart_only && (s.price_basis==="Nominal" || s.detail_kind==="real");
  const value = rate === "series" ? chartRates[s.id] || (defaultsToLevel ? "level" : "year") : "year";
  const resolved=s.frequency === "Quarterly" && ["monthly","annualized"].includes(value) ? "three" : value;
  if (supportsSeriesLevels(s) && resolved === "level" && (s.levels || s.normalizationLevels)?.some(Number.isFinite)) return resolved;
  if (s.rates[resolved]?.some(Number.isFinite)) return resolved;
  return ["year","three","six","annualized","monthly"].find(h=>s.rates[h]?.some(Number.isFinite)) || "year";
}
function compactSeriesSelect(select, text) {
  const control = document.createElement("label");
  control.className = "series-select";
  control.title = select.selectedOptions[0]?.textContent || select.title;
  if (select.disabled) control.title = select.title;
  const value = document.createElement("span");
  value.setAttribute("aria-hidden", "true");
  value.textContent = text;
  control.append(value, select);
  return control;
}
function seriesRateControl(s) {
  const select=document.createElement("select");select.className="series-rate";
  select.dataset.rateSeries=s.id;select.dataset.rateContext="series";
  select.setAttribute("aria-label","Chart rate: "+s.name);
  const item=quarterlyChart() ? {...s,frequency:"Quarterly"} : s;
  const choices=rateChoices(null,[item]).filter(([value])=>value === "change" ? employmentChangeValues(item).some(Number.isFinite) : value === "level" ? item.levels?.some(Number.isFinite) : item.rates[value]?.some(Number.isFinite));
  for (const [value,label] of choices) {
    const option=document.createElement("option");option.value=value;option.textContent=label;select.append(option);
  }
  const current=selectedSeriesRate(item,"series");
  if (isQuarterGrowthRate(current)) {
    const option=document.createElement("option");option.value=current;option.textContent=seriesRateLabel(item,current);select.append(option);
  }
  select.value=current;

  select.addEventListener("change",()=>{
    chartRates[s.id]=select.value;renderSources();draw();
    document.querySelector(`select[data-rate-series="${CSS.escape(s.id)}"]`)?.focus({preventScroll:true});
  });
  const quarterly = item.frequency === "Quarterly";
  const labels = {
    year: "YoY", monthly: "MoM", annualized: "1 mo. ann.",
    three: quarterly ? "QoQ ann." : "3 mo. ann.",
    six: quarterly ? "2 qtr. ann." : "6 mo. ann.",
    quarter:"QoQ", quarterAnnualized:"QoQ ann.",
    change: quarterly ? "Qtr. change" : "Mo. change", level: "Level",
  };
  if (s.measure_type==="breadth") return compactSeriesSelect(select, current==="monthly" ? "1 mo. ann." : "YoY");
  return compactSeriesSelect(select, labels[select.value] || select.selectedOptions[0]?.textContent || "Rate");
}
function laborUnit(s, rate) {
  rate=selectedSeriesRate(s,rate);
  return s.measure_type === "labor_level" ? s.unit : rate === "level" ? s.level_unit : "percent";
}
function laborNormalized(rate = $("rate").value, axis = null) {
  if (!isLaborView()) return false;
  const ids=chartInputIds();
  const items=data.series.filter(s=>ids.includes(s.id));
  const mixed=side=>new Set(items.filter(s=>seriesAxis(s) === side).map(s=>laborUnit(s,rate))).size > 1;
  return axis ? mixed(axis) : Array.from(new Set(items.map(seriesAxis))).some(mixed);
}
function laborDisplay(s, value, rate) {
  if (!Number.isFinite(value)) return "—";
  rate=selectedSeriesRate(s,rate);
  if (["icsa","ccsa"].includes(s.id)) return value.toFixed(1)+" thousand";
  if (rate === "level" && s.measure_type !== "labor_level") return format(value) + " " + s.level_unit;
  const suffix = {percent:"%",pp:" pp",thousands:" thousand",persons:" persons",weeks:" weeks",hours:" hours",ratio:"",per_1000:" per 1,000",index_level:" index"};
  return format(value) + (suffix[s.unit] ?? "");
}
function isIndexMeasure(s) {
  return ["sentiment", "index"].includes(s.measure_type);
}
function quantityChartDivisor(s) {
  if (s.measure_type!=="activity_level" || s.unit!=="thousands") return 1;
  const ids=chartInputIds();
  return data.series.some(other=>ids.includes(other.id) && other.measure_type==="activity_level" &&
    other.unit==="millions" && seriesAxis(other)===seriesAxis(s)) ? 1000 : 1;
}
function valuesFor(s, rate) {
  if (s.measure_type==="breadth") return s.rates[selectedSeriesRate(s,rate)];
  if (["series","heatmap"].includes(rate)) rate=selectedSeriesRate(s,rate);
  if (isQuarterGrowthRate(rate)) return quarterGrowthValues(s,rate,selected);
  if (rate === "change" && isEmploymentCount(s)) return employmentChangeValues(s);
  if (s.measure_type === "labor_level") return s.rates.reported;
  if (supportsSeriesLevels(s) && rate === "level") return s.levels || s.normalizationLevels;
  if (["momentum", "sentiment", "index", "gap", "real_flow", "activity_level", "probability"].includes(s.measure_type)) return s.rates.reported;
  return rate === "reported" ? s.rates.reported || s.rates.year : s.rates[rate];
}
function plottedUnit(s) {
  const rate=selectedSeriesRate(s,"series");
  if (s.measure_type==="published_finance") {
    if (s.unit==="usd_billions") return "Billions of current dollars";
    return s.horizon || s.unit;
  }
  if (s.unit==="pp") return "Percentage points";
  if (s.measure_type==="breadth") return "Share of categories (%)";
  if (rate==="level" || s.measure_type==="labor_level" || s.measure_type==="real_flow" || s.measure_type==="activity_level")
    return s.level_unit || s.horizon || s.unit || "Level";
  if (rate==="reported" && s.unit && s.unit!=="percent")
    return s.level_unit || s.horizon || s.unit;
  return "Percent";
}
let unitAxesCache;
function chartUnitAxes() {
  const key=JSON.stringify(selected.map(id=>[id,chartRates[id],chartAxes[id]]));
  if (unitAxesCache?.key===key && unitAxesCache.catalog===data.series) return unitAxesCache.axes;
  const items=selected.map(id=>data.series.find(s=>s.id===id)).filter(s=>s && !isIndexMeasure(s) && s.measure_type!=="momentum");
  const axes=new Map(), defaults=new Map(), used=new Set();
  for (const s of items) {
    const choice=chartAxes[s.id];
    if (!choice) continue;
    const axis=choice==="right" ? "right" : /^unit[3-9]$/.test(choice) ? choice : "y";
    axes.set(s.id,axis);
    // An explicit secondary axis belongs to that series. Shared units
    // alone should not move other lines to the secondary axis.
    if (choice==="left" && !defaults.has(plottedUnit(s))) defaults.set(plottedUnit(s),axis);
    used.add(axis);
  }
  for (const s of items) {
    if (axes.has(s.id)) continue;
    const unit=plottedUnit(s);
    if (!defaults.has(unit)) {
      const axis=!used.has("y") ? "y" : !used.has("right") ? "right" : "unit"+(used.size+1);
      defaults.set(unit,axis);
      used.add(axis);
    }
    axes.set(s.id,defaults.get(unit));
  }
  unitAxesCache={key,catalog:data.series,axes};
  return axes;
}
function seriesAxis(s) {
  if (s.measure_type === "momentum") return "ismi";
  const choice=typeof chartAxes !== "undefined" ? chartAxes[s.id] : null;
  if (isIndexMeasure(s)) return choice === "left" ? "sentimentLeft" : "sentiment";
  if (typeof chartGenie!=="undefined" && chartGenie) return chartUnitAxes().get(s.id) || (choice==="right" ? "right" : "y");
  if (!choice && isActivityLevel(s)) {
    const peers=chartInputIds().map(id=>data.series.find(series=>series.id===id))
      .filter(item=>item && !isIndexMeasure(item) && item.measure_type!=="momentum");
    if (peers.some(item=>!isActivityLevel(item))) return "right";
    if (peers.length && activityLevelUnits(peers[0])!==activityLevelUnits(s)) return "right";
  }
  const borrowedLaborUnits=s.dashboardOrigin==="Labor Market" && !isLaborView() &&
    ["ratio","thousands","persons","weeks","hours","per_1000","index_level"].includes(s.unit);
  const secondaryFinanceUnit=["published_finance","pce_detail","cpi_detail"].includes(s.measure_type) && ["usd_billions","index_level","usd_share","commodity_price","exchange_rate"].includes(s.unit);
  if (!choice && (borrowedLaborUnits || secondaryFinanceUnit || ["real_flow","activity_level","probability"].includes(s.measure_type))) {
    const ids=chartInputIds();
    const primary=data.series.find(other=>ids.includes(other.id) && !isIndexMeasure(other) && other.measure_type !== "momentum" &&
      (!secondaryFinanceUnit || (other.unit || "percent")!==s.unit) &&
      (!borrowedLaborUnits || other.dashboardOrigin!=="Labor Market" || other.unit==="percent"));
    if (primary && ((primary.unit || "percent") !== s.unit || (s.measure_type === "probability" && primary.measure_type !== "probability"))) return "right";
  }
  return choice === "right" ? "right" : "y";
}
function axisSide(s) { return ["y","sentimentLeft"].includes(seriesAxis(s)) ? "left" : "right"; }
function seriesAxisControl(s) {
  const select=document.createElement("select");select.className="series-axis";
  select.setAttribute("aria-label","Chart axis: "+s.name);select.dataset.axisSeries=s.id;
  for (const [value,label] of [["left","Left axis"],["right","Right axis"]]) {
    const option=document.createElement("option");option.value=value;option.textContent=label;select.append(option);
  }
  select.value=axisSide(s);select.disabled=s.measure_type === "momentum";
  select.title=select.disabled ? "ISMI always uses its separate share axis." : "Choose the left or right axis for this series.";
  select.addEventListener("change",()=>{
    chartAxes[s.id]=select.value;renderSources();draw();
    document.querySelector(`select[data-axis-series="${CSS.escape(s.id)}"]`)?.focus({preventScroll:true});
  });
  return compactSeriesSelect(select, select.value === "right" ? "Right axis" : "Left axis");
}
function selectedChartType() {
  return (typeof spendingView !== "undefined" && spendingView) || isLaborView() || (typeof chartGenie!=="undefined" && chartGenie)
    ? typeof activityChartStyle === "undefined" ? "bar" : activityChartStyle
    : "line";
}
function seriesColor(s, index) {
  const custom = typeof chartStyles !== "undefined" && chartStyles[s.id]?.color;
  if (/^#[0-9a-f]{6}$/i.test(custom)) return custom;
  if (typeof chartText!=="undefined" && chartText.sfFed) {
    const category=s.id.match(/_contrib_.*_(food|energy|core_goods|housing|supercore)$/)?.[1];
    const color={food:"#79c8e3",energy:"#505050",core_goods:"#ffc428",housing:"#8fad3c",supercore:"#2d5c86"}[category];
    return color || SFFedFormat.palette[index%SFFedFormat.palette.length];
  }
  if (spendingView && s.id === "real_gdp") return "#174f7c";
  if (spendingView && s.id === "real_pce") return "#b56f4d";
  return colors[index];
}
const chartStylePointerQuery = "(any-pointer: fine) and (any-hover: hover)";
let chartMouseSeen=false;
function desktopChartStyling() {
  return chartMouseSeen || typeof matchMedia === "function" && matchMedia(chartStylePointerQuery).matches;
}
function seriesChartType(id, defaultType = selectedChartType()) {
  const preferred=/^(?:pce|cpi)_contrib_/.test(id) ? "bar" : defaultType;
  return typeof chartStyles === "undefined" ? preferred : chartStyles[id]?.type || preferred;
}
function seriesLineStyle(s) {
  const style=typeof chartStyles!=="undefined" ? chartStyles[s.id] : undefined;
  return lineStyleFor(style?.line,style?.width);
}
function datasetLinePattern(dataset) {
  return dataset.borderDash?.[0] === 2 ? "dotted" : dataset.borderDash?.length ? "dashed" : "regular";
}

function lineStyleFor(style,width) {
  return { width: width ?? (style === "bold" ? 4 : 2.4), dash: style === "dashed" ? [8, 5] : style === "dotted" ? [2, 4] : [] };
}
function barWidthOptions(barWidth=.72) {
  return {barPercentage:barWidth,maxBarThickness:32*barWidth/.72};
}
function chartInputIds(ids=selected, catalog) {
  const hasAnalysis=typeof chartAnalysis!=="undefined" && chartAnalysis.length;
  const quarterParts=typeof chartRates==="undefined" ? [] : ids.filter(id=>chartRates[id]==="quarter");
  if (!catalog && !hasAnalysis && !quarterParts.length) return ids;
  const dependencies=hasAnalysis ? chartAnalysis.flatMap(item=>item.ids) : [];
  // With no quarterly-contribution series the scan below cannot find anything.
  const referenceIds=!quarterParts.length ? [] : (catalog || data?.series || []).flatMap(item=>
    quarterParts.includes(item.id) && contributionScope(item) ? [contributionTotalId(contributionScope(item))] : []);
  const listed=id=>catalog===data?.series ? seriesWithIds([id]).length>0 : catalog.some(series=>series.id===id);
  return [...new Set([...ids,...dependencies,...referenceIds])].filter(id=>id && (!catalog || listed(id)));
}
function quarterlyChart(ids=chartInputIds()) {
  if (ids.some(id=>isQuarterGrowthRate(chartRates[id])) ||
      typeof chartAnalysis!=="undefined" && chartAnalysis.some(item=>item.quickQuarterly)) return true;
  // Preserve native observations that cannot be represented by a quarterly
  // growth rate, including short CPI histories published only as index levels.
  // This runs for every date and axis label of every redraw, so the plotted
  // series are read from an index instead of a scan of the whole catalog.
  const plotted=seriesWithIds(ids);
  if (typeof chartGenie!=="undefined" && chartGenie && plotted.some(s=>
      s.frequency==="Annual" || s.measure_type==="forecast" ||
        s.measure_type==="cpi_detail" && s.rates.reported && !s.rates.year?.some(Number.isFinite))) return false;
  const crossDashboard=plotted.some(s=>s.dashboardOrigin);
  return (crossDashboard || (typeof chartGenie!=="undefined" && chartGenie) || (typeof spendingView!=="undefined" && spendingView) || isLaborView()) &&
    plotted.some(s=>s.frequency==="Quarterly" && s.measure_type!=="expectation");
}
// Every series carrying one of the ids. The index belongs to one catalog
// array, which is replaced rather than edited when data reloads.
function seriesWithIds(ids, catalogOrder=false) {
  const list=data.series,indexes=seriesWithIds.indexes ||= new WeakMap();
  let entry=indexes.get(list);
  if (!entry || entry.size!==list.length) {
    const byId=new Map(),position=new Map();
    for (const [index,item] of list.entries()) {
      const matches=byId.get(item.id);
      if (matches) matches.push(item); else byId.set(item.id,[item]);
      position.set(item,index);
    }
    indexes.set(list,entry={size:list.length,byId,position});
  }
  // In catalog order this returns what data.series.filter(s=>ids.includes(s.id)) returns.
  if (catalogOrder) return [...new Set(ids)].flatMap(id=>entry.byId.get(id) || []).sort((a,b)=>entry.position.get(a)-entry.position.get(b));
  return ids.flatMap(id=>entry.byId.get(id) || []);
}
function asQuarterlySeries(s, dates) {
  // An annual close can be paired with an observed quarter-end on the same date.
  if (s.frequency==="Annual") return s;
  if (s.frequency === "Quarterly") {
    // SPF observations are stamped with their survey month. A quarterly comparison
    // positions the published observation in its quarter without changing its source date.
    if (s.measure_type!=="expectation" || !s.rates?.reported) return s;
    const reported=dates.map((day,i)=>+day.slice(5)%3===0
      ? s.rates.reported.slice(Math.max(0,i-2),i+1).findLast(Number.isFinite) ?? null : null);
    return {...s,rates:{...s.rates,reported},through:dates[reported.findLastIndex(Number.isFinite)] || s.through};
  }
  let quarterly = s.quarterly;
  if (!quarterly) {
    const raw = s.rates.reported || s.levels,
      levels = dates.map(() => null), rates = Object.fromEntries(["monthly","annualized","three","six","year"].map(h => [h, dates.map(() => null)]));
    if (raw) dates.forEach((date, i) => {
      if (+date.slice(5) % 3 !== 0 || i < 2 || s.partial_month && date === s.through) return;
      const values = raw.slice(i - 2, i + 1);
      if (s.observation_schedule === "beige_book") {
        const releases=values.filter(Number.isFinite);
        if (date<=s.through && releases.length>=2) levels[i]=releases.reduce((a,b)=>a+b,0)/releases.length;
      } else if (s.quarter_aggregation==="last") levels[i]=values[2] ?? null;
      else if (values.length === 3 && values.every(Number.isFinite))
        levels[i]=values.reduce((a,b)=>a+b,0)/(s.quarter_aggregation==="sum" ? 1 : 3);
    });
    if (s.rates.reported && s.measure_type!=="cpi_detail" || s.measure_type === "labor_level") rates.reported = levels;
    else if (!raw) for (const h of ["three","six","year"])
      rates[h]=dates.map((date,i)=>+date.slice(5)%3===0 ? s.rates[h]?.[i] ?? null : null);
    else for (const [h, lag, power] of [["three",3,4],["six",6,2],["year",12,1]])
      rates[h] = levels.map((v,i) => Number.isFinite(v) && Number.isFinite(levels[i-lag]) && levels[i-lag] > 0 ? ((v/levels[i-lag])**power-1)*100 : null);
    const last = dates.findLastIndex((_,i)=>Number.isFinite(levels[i]) || Object.values(rates).some(values=>Number.isFinite(values[i])));
    const aggregation=s.observation_schedule === "beige_book" ? "Quarterly average of Beige Book releases" :
      s.quarter_aggregation==="last" ? "Quarter-end observation" :
      s.quarter_aggregation==="sum" ? "Sum of monthly amounts" : "Quarterly average of monthly levels";
    quarterly = {levels, rates, through:last < 0 ? "" : dates[last], aggregation};
  }
  return {...s, ...quarterly, frequency:"Quarterly", source_as_of:undefined,
    source_period:quarterly.through ? `${quarterly.through.slice(0,4)} Q${+quarterly.through.slice(5)/3}` : "Unavailable",
    horizon:s.measure_type==="published_finance" ? s.horizon : isIndexMeasure(s) ? "Quarterly average · index" : undefined};
}
function chartSeries(ids=selected) {
  const items = ids.map(id => seriesWithIds([id])[0]);
  return quarterlyChart() ? items.map(s => asQuarterlySeries(s, data.dates)) : items;
}
function chartDateLabel(date) {
  if (date?.length===10) return date;
  return quarterlyChart() ? `Q${+date.slice(5)/3} ${date.slice(0,4)}` : month(date);
}
function laborSeriesName(s, grouped = false) {
  const exact = {
    sf_fed_weather_payrolls:"Weather-adjusted payrolls (SF Fed)",
    awhi:"Aggregate weekly hours · Production & nonsupervisory",
    jtshir:"Hiring rate",ce16ov:"Household employment",lns12500000:"Household employment · Full-time",lns12600000:"Household employment · Part-time",
    ce16ov_change:"Household employment · Monthly change",lns12500000_change:"Household employment · Full-time · Monthly change",lns12600000_change:"Household employment · Part-time · Monthly change",
    eciwag:"Wages & salaries · Private industry",ecicom:"Total compensation · Private industry",
    cis1020000000000i:"Wages & salaries · Civilian workers",cis1030000000000i:"Benefits · Civilian workers",
    ecigvtcom:"Total compensation · State & local government",ecigvtwag:"Wages & salaries · State & local government",
    ecigvtben:"Benefits · State & local government",eciallciv:"Total compensation · Civilian workers",
    eciben:"Benefits · Private industry",cis202s000000000i:"Wages & salaries · Private services",
    leu0252881500q:"Median · Nominal",leu0252881600q:"Median · Real",
    leu0252911200q:"10th percentile",leu0252911300q:"25th percentile",
    leu0252911400q:"75th percentile",leu0252911500q:"90th percentile",
    u1rate:"Unemployed 15+ weeks (U-1)",u2rate:"Job losers & completed temporary jobs (U-2)",
    u4rate:"Unemployed + discouraged workers (U-4)",u5rate:"Unemployed + marginally attached (U-5)",
    uemp27ov:"Unemployed 27+ weeks",uemp15ov:"Unemployed 15+ weeks",
    uemplt5:"Unemployed less than 5 weeks",uemp5to14:"Unemployed 5–14 weeks"
  };
  if (exact[s.id]) {
    const prefix=s.group?.includes("Employment cost index") ? "ECI: " : s.group?.includes("Weekly earnings distribution") ? "Weekly earnings: " : "";
    return (grouped ? "" : prefix)+exact[s.id];
  }
  const name=s.name;
  const laborCost=name.match(/^(Nonfarm Business|Business|Manufacturing) Sector: (.+?) for All Workers$/i);
  if (laborCost) {
    const metric=laborCost[2].replace(/^./,c=>c.toUpperCase());
    return (grouped ? "" : laborCost[1]+" · ")+metric;
  }
  const earnings=name.match(/^Average (Hourly|Weekly) Earnings of (All Employees|Production and Nonsupervisory Employees), (.+)$/i);
  if (earnings) {
    const worker=earnings[2].toLowerCase().startsWith("production") ? " · Production & nonsupervisory" : "";
    return (grouped ? "" : earnings[1]+" earnings · ")+earnings[3]+worker;
  }
  if (name.startsWith("Real Average ")) {
    const real=laborSeriesName({...s,name:name.replace(/^Real /,"").replace(/ \(CPI-adjusted\)$/,""),id:""},false);
    return "Real "+real.charAt(0).toLowerCase()+real.slice(1);
  }
  const prefixes=[["Wage Growth Tracker: ","Atlanta tracker · "],["ADP Pay Insights: ","ADP · "],["Indeed Wage Tracker: ","Indeed · "]];
  for (const [prefix,context] of prefixes) if (name.startsWith(prefix)) return (grouped ? "" : context)+name.slice(prefix.length);
  if (s.group?.includes("Payroll levels") || s.group?.includes("Monthly job changes")) {
    const industry=name.replace(/^All Employees, /,"").replace(/ · Monthly change$/,"");
    return (grouped ? "" : s.id.endsWith("_change") ? "Job change · " : "Payrolls · ")+industry;
  }
  const demographics=name.match(/^(Unemployment Rate|Labor Force Participation Rate|Employment-Population Ratio) - (.+)$/);
  if (demographics) {
    const context={"Unemployment Rate":"Unemployment","Labor Force Participation Rate":"Participation","Employment-Population Ratio":"Employment/population"}[demographics[1]];
    return (grouped ? "" : context+" · ")+demographics[2].replace("25-54 Yrs.","Ages 25–54").replace("16-19 Yrs.","Ages 16–19");
  }
  return name;
}
function displaySeriesName(s, grouped = false) {
  if (s.detail_kind==="price" && s.detail_label) return s.detail_label+" (PCE price index)";
  if (isLaborSeries(s)) return laborSeriesName(s,grouped);
  if (s.measure_type === "breadth" && !grouped) {
    const threshold={ge3:">=3%",ge4:">=4%",lt0:"<0%"}[s.id.split("_").at(-1)];
    return "Share of "+s.family+" categories with inflation "+threshold+", "+(s.id.includes("_weighted_") ? "expenditure weighted" : "equally weighted");
  }
  const activity=displaySeriesName.activity ||= {
    census_idea:"Census index of economic activity (IDEA)",housing_permits:"Housing permits",housing_under_construction:"Units under construction",housing_completions:"Housing completions",housing_starts:"Housing starts",vehicle_assemblies:"U.S. vehicle assemblies",
    real_gdp_per_capita:"Real GDP per capita",real_gdi:"Real GDI",real_gdp_gdi_average:"Real GDP & GDI average",
    real_final_sales:"Real final sales of domestic product",real_income_ex_transfers:"Real personal income ex transfers",
    real_manufacturing_trade_sales:"Real manufacturing & trade sales",personal_saving_rate:"Personal saving rate",
    new_home_sales:"New single-family home sales",fhfa_house_prices:"Purchase-only house prices (FHFA)",
    mortgage_rate_30y:"30-year mortgage rate (Freddie Mac)",gdpnow_atlanta:"GDPNow (Atlanta Fed)",
    real_gdp:"Real GDP",real_private_final:"Real private domestic final sales",real_domestic_final:"Real final sales to domestic purchasers",
    output_gap:"Output gap (CBO)",real_pce:"Real consumer spending (PCE)",real_goods:"Real PCE · Goods",real_services:"Real PCE · Services",real_durables:"Real PCE · Durables",real_nondurables:"Real PCE · Nondurables",
    real_retail:"Real retail & food services sales",real_income:"Real Personal Income",real_disposable_income:"Real Disposable Personal Income",real_residential:"Real residential investment",real_business:"Real private nonresidential fixed investment",real_equipment:"Real equipment investment",real_structures:"Real business structures investment",real_intellectual:"Real intellectual property investment",
    real_data_centers:"Real data-center structures investment",real_net_exports:"Real net exports",real_inventory_investment:"Real inventory investment",
    real_services_housing:"Real PCE · Housing and utilities",real_services_health:"Real PCE · Health care",real_services_transport:"Real PCE · Transportation services",real_services_recreation:"Real PCE · Recreation services",real_services_food:"Real PCE · Food services and accommodations",real_services_finance:"Real PCE · Financial services and insurance",real_services_other:"Real PCE · Other services",real_services_nonprofit:"Real PCE · Nonprofit institutions",
    industrial_production:"Industrial production",manufacturing_production:"Manufacturing production",
    ip_durable:"Durable manufacturing",ip_nondurable:"Nondurable manufacturing",ip_mining:"Mining",ip_utilities:"Utilities",ip_motor_vehicles:"Motor vehicles & parts",
    ip_consumer_goods:"Consumer goods production",ip_business_equipment:"Business equipment production",ip_defense:"Defense & space equipment",ip_construction_supplies:"Construction supplies",ip_materials:"Materials production",
    capacity_utilization:"Capacity utilization · Total",capacity_manufacturing:"Capacity utilization · Manufacturing",capacity_mining:"Capacity utilization · Mining",capacity_utilities:"Capacity utilization · Utilities",
    productivity_nonfarm:"Labor productivity · Nonfarm business",productivity_business:"Labor productivity · Business",productivity_manufacturing:"Labor productivity · Manufacturing",
    tfp:"TFP",tfp_util:"TFP · Utilization-adjusted",real_government:"Real government purchases",real_federal:"Real federal purchases",real_defense:"Real federal purchases · Defense",real_nondefense:"Real federal purchases · Nondefense",real_state_local:"Real state & local purchases",
    real_exports:"Real exports",real_exports_goods:"Real goods exports",real_exports_services:"Real services exports",real_imports:"Real imports",real_imports_goods:"Real goods imports",real_imports_services:"Real services imports",
    bbscdi:"Beige Book · Supply chain disruptions",scb_sentiment:"Beige Book · Bottleneck sentiment",shortage:"Caldara et al. shortage index",gscpi:"Supply chain pressure (GSCPI)",epu:"Policy uncertainty · News-based",epu_categorical:"Policy uncertainty · Categorical",epu_fiscal:"Fiscal policy",epu_financial:"Financial regulation",epu_debt:"Sovereign debt & currency crises",
    consumer_sentiment:"Consumer sentiment (Michigan)",consumer_conditions:"Consumer current conditions (Michigan)",consumer_expectations:"Consumer expectations (Michigan)",business_conditions:"Business current activity",business_outlook:"Business activity outlook",business_capex_outlook:"Business capex outlook",news_sentiment:"News sentiment (SF Fed)"
  };
  const inflation=displaySeriesName.inflation ||= {stl_price_pressures:"Price Pressures Measure (St. Louis Fed)",cyclical_pce:"Cyclical core PCE (SF Fed)",acyclical_pce:"Acyclical core PCE (SF Fed)",zillow_zori:"Zillow rents (ZORI)",pce_nonhousing_services:"PCE services ex energy & housing",cpi_oer:"Owners’ equivalent rent CPI",domestic_purchases_prices:"Domestic purchases prices",mct:"NY Fed core inflation trend",exp_bie:"Atlanta Fed · Business costs"};
  let name=activity[s.id] || inflation[s.id] || s.name;
  if (grouped && ["real_gdp","real_gdi","real_gdp_gdi_average","real_gdp_per_capita","real_final_sales","real_private_final","real_domestic_final","real_pce","real_residential"].includes(s.id)) {
    return (s.id === "real_residential" ? "Residential" : name) + " (NIPA)";
  }
  if(grouped && /^(supply|demand|ambiguous)_(headline|core)_pce$/.test(s.id)) return ({supply:"Supply-driven",demand:"Demand-driven",ambiguous:"Ambiguous"})[s.id.split("_")[0]];
  if(grouped && s.id === "consumer_conditions") return "Current conditions";
  if(grouped && s.id === "consumer_expectations") return "Expectations";
  if(!grouped && ["sticky_cpi","flexible_cpi","core_sticky_cpi","core_flexible_cpi"].includes(s.id)) name+=" (Atlanta Fed)";
  if(!grouped && /^(supply|demand|ambiguous)_(headline|core)_pce$/.test(s.id)) name+=" (SF Fed)";
  if(grouped && s.measure_type === "utilization") return name.replace(/^Capacity utilization · /,"");
  if(grouped && s.id === "manufacturing_production") return "Manufacturing";
  if(grouped && s.id === "ip_durable") return "Durable goods";
  if(grouped && s.id === "ip_nondurable") return "Nondurable goods";
  if(grouped && /^ip_(consumer_goods|business_equipment|materials)$/.test(s.id)) return name.replace(/ production$/,"");
  if(grouped && s.id.startsWith('real_services_')) return ({real_services_housing:'Housing & utilities',real_services_health:'Health care',real_services_transport:'Transportation',real_services_recreation:'Recreation',real_services_food:'Food & accommodations',real_services_finance:'Finance & insurance',real_services_other:'Other',real_services_nonprofit:'Nonprofit institutions'})[s.id] || name.replace('Real PCE · ','');
  if(grouped && s.id === 'real_business') return 'Nonresidential fixed investment';
  if(grouped && s.id === 'real_data_centers') return 'Data centers';
  if (s.price_basis && s.measure_type!=="pce_detail") {
    const key=s.id.replace(/^(real|nominal)_/,"");
    const manufacturing={manufacturing_shipments:"Shipments · Total manufacturing",manufacturing_orders:"Orders · Total manufacturing",durable_shipments:"Shipments · Durable goods",durable_orders:"Orders · Durable goods",ex_transport_orders:"Orders · Durables ex transportation",core_capital_shipments:"Shipments · Nondefense capital ex aircraft",core_capital_orders:"Orders · Nondefense capital goods"};
    name=manufacturing[key] || name;
    return name+(grouped ? "" : s.price_basis === "Nominal" ? " (nominal)" : " (PPI-adjusted)");
  }
  if (s.id?.startsWith("epu_") && s.id !== "epu_categorical" && !grouped) name="EPU · "+name;
  if (s.id === "epu") name="News-based EPU";
  if (s.id === "epu_categorical") name="Categorical EPU";
  if (!grouped && s.family === "PCE" && ["goods","core_goods","services","core_services","durables","nondurables","food","energy","housing","health","market_core"].includes(s.id)) name="PCE · "+name;
  if (s.measure_type === "breadth" && grouped) return "Inflation "+({ge3:"≥3%",ge4:"≥4%",lt0:"<0%"}[s.id.split("_").at(-1)]);
  if (s.measure_type === "expectation") name=name.replace(/-year ahead/g,"y ahead").replace(/-year average/g,"y average").replace(/ years$/,"y").replace(/5–10 years/,"5–10y");
  if (grouped && s.family === "PCE") name=name.replace(/^Headline PCE$/,"Headline").replace(/ PCE$/," ").trim();
  if (grouped && s.family === "CPI") name=name.replace(/^Headline CPI$/,"Headline").replace(/^CPI /,"").replace(/ CPI$/,"");
  if (grouped && /^real_(goods|services|durables|nondurables)$/.test(s.id)) name=name.replace("Real PCE · ","");
  return name;
}
function briefSeriesDefinition(s, rate) {
  if (s.measure_type==="breadth" && rate==="monthly") {
    const weight=s.id.includes("_weighted_") ? "Expenditure-weighted" : "Equal-weighted";
    const coverage=s.family==="CPI"
      ? (s.monthly_omitted_categories?.[s.through] ? "63 of 64 CPI categories with comparable prices" : "64 CPI categories") + " (not seasonally adjusted)"
      : "128 PCE categories";
    return weight+" share of "+coverage+" meeting the threshold after compounding each monthly price change for 12 months."+
      (s.family==="PCE" && s.id.includes("_weighted_") ? " Weights use prior-month spending." : "");
  }
  if (s.unit==="commodity_price" && s.frequency==="Daily") return s.definition;
  if(s.id === 'census_idea') return 'Census composite of 15 seasonally adjusted economic indicators. Published index, not GDP growth.';
  if (housingLevelSeries.has(s.id)) return `Level: ${s.level_unit}. Heat map: year-over-year growth.`;
  if(s.id === 'vehicle_assemblies') return 'U.S. car and truck assemblies, in millions; seasonally adjusted annual rate. Does not cover all of North America.';
  if(s.id === 'stl_price_pressures') return 'Probability that PCE inflation over the next 12 months exceeds 2.5%. Not an inflation rate.';
  if(s.id === 'real_net_exports') return 'Exports minus imports of goods and services; BEA real dollar flow at an annual rate. May be negative.';
  if(s.id === 'real_inventory_investment') return 'Change in private inventories, not the inventory stock. BEA real dollar flow at an annual rate; may be negative.';
  if(s.id === 'real_data_centers') return 'Investment in data-center structures; excludes equipment. Starts in 2020, so no pre-pandemic average is available.';
  if(s.id?.startsWith('real_services_')) return s.id === 'real_services_nonprofit' ? 'Real final consumption by nonprofit institutions serving households; net expenses.' : 'Inflation-adjusted consumer spending on '+s.name.replace(/^Real Personal Consumption Expenditures: /,'').toLowerCase()+'.';
  if(s.measure_type === "utilization") return "Output as a percent of sustainable capacity; seasonally adjusted.";
  if(s.source === "Federal Reserve · Production") return "Industrial output volume; seasonally adjusted, 2022=100.";
  const code=s.code || "",id=s.id,name=s.name.toLowerCase();
  const exact={
    unrate:"Unemployed people divided by the civilian labor force (employed plus unemployed).",
    u1rate:"People unemployed 15+ weeks, as a share of the civilian labor force.",
    u2rate:"Job losers and people who completed temporary jobs, as a share of the civilian labor force.",
    u4rate:"Unemployed plus discouraged workers, divided by the labor force plus discouraged workers.",
    u5rate:"Unemployed plus marginally attached workers, divided by the labor force plus marginally attached workers.",
    u6rate:"Unemployed, marginally attached and involuntary part-time workers, divided by the labor force plus marginally attached workers.",
    longterm_share:"People unemployed 27+ weeks, as a share of all unemployed people.",
    icsa:"Monthly average of weekly initial unemployment claims, in thousands.",
    ccsa:"Monthly average of weekly continuing unemployment claims, in thousands.",
    vacancy_unemployment:"Job openings divided by unemployed people.",
    unemployment_gap:"Unemployment rate minus CBO’s estimated noncyclical rate, in percentage points.",
    nrou:"CBO’s estimate of the unemployment rate without cyclical fluctuations.",
    sahmrealtime:"The 3-month average unemployment rate minus its lowest 3-month average over the preceding year.",
    shortage_labor:"News-based labor shortage index; contributes to the overall Shortage Index, not a percentage.",
    census_labor_shortage:"Among manufacturers operating below full capacity, the share citing labor shortages.",
    census_materials:"Manufacturers citing materials shortages, among those reporting a reason for operating below capacity. Not seasonally adjusted.",
    census_orders:"Manufacturers citing insufficient orders, among those reporting a reason for operating below capacity. Not seasonally adjusted.",
    real_gdp:"Inflation-adjusted value of U.S. economic output; quarterly.",
    real_private_final:"Inflation-adjusted consumer spending and private fixed investment.",
    real_domestic_final:"Inflation-adjusted purchases by U.S. consumers, businesses and governments.",
    output_gap:"Real GDP minus CBO potential GDP, as a percentage of potential GDP.",
    real_income:"Inflation-adjusted personal income before personal taxes.",
    real_disposable_income:"Income after personal taxes, adjusted for inflation.",
    bbscdi:"Supply-chain word counts in the Beige Book (Kliesen & Werner). Higher means more mentions.",
    scb_sentiment:"Supply-chain bottleneck sentiment (Soto). Higher means more negative sentiment.",
    real_pce:"Inflation-adjusted consumer spending.",
    real_retail:"Retail and food services sales adjusted for consumer prices.",
    tfp:"Output growth not explained by measured capital and labor inputs.",
    tfp_util:"Total factor productivity adjusted for changes in input utilization.",
    gscpi:"Supply chain pressure combining transportation and manufacturing indicators.",
    news_sentiment:"Monthly average of the SF Fed’s daily news sentiment index.",
    headline:"Price changes across all personal consumption expenditures.",core:"PCE inflation excluding food and energy.",
    trimmed:"Dallas Fed PCE inflation excluding the largest price movements.",
    trimmed_cpi:"CPI inflation excluding the top and bottom 8% of weighted price changes.",
    median_pce:"Weighted median price change across PCE components.",median_cpi:"Weighted median price change across CPI components.",
    cyclical_pce:"Core PCE inflation in categories more sensitive to economic conditions.",
    acyclical_pce:"Core PCE inflation in categories less sensitive to economic conditions.",
    mct:"NY Fed model estimate of persistent core PCE inflation.",
    ismi:"Inflation shock momentum, expressed as a share; not an inflation rate.",
    zillow_zori:"Zillow’s index of asking rents, adjusted for changes in the mix of listings.",
    gdp_prices:"Prices of goods and services produced in the United States.",
    domestic_purchases_prices:"Prices paid by U.S. purchasers, including imports and excluding exports."
  };
  if (exact[id]) return exact[id];
  if (code.startsWith("JTS") && s.unit === "percent") return code.endsWith("JOR") ? "Job openings divided by filled jobs plus openings, times 100." : "Monthly hires or separations of the named type, divided by employment, times 100.";
  if (code.startsWith("LNS140")) return "Unemployed people as a share of the civilian labor force within the named group.";
  if (code.startsWith("LNS123") || code === "EMRATIO") return "Employed people as a share of the civilian noninstitutional population within the named group.";
  if (code.startsWith("LNS113") || code === "CIVPART") return "Employed plus unemployed people as a share of the civilian noninstitutional population within the named group.";
  if (id.startsWith("wgt_")) return name.includes("zero wage") ? "Share of matched workers with no wage change over 12 months." : "Individual 12-month hourly wage changes for matched workers; group and statistic are shown in the full name.";
  if (id.startsWith("adp_")) return "Median 12-month change in matched workers’ pay in ADP payroll records.";
  if (id.startsWith("indeed_")) return "Year-over-year posted-wage growth, adjusted for job mix.";
  if (s.group?.includes("Employment cost index")) return "Employer "+(name.includes("benefit") ? "benefit" : name.includes("wage") ? "wage and salary" : "total compensation")+" costs for the named worker group.";
  if (name.startsWith("real average")) return "Average earnings adjusted for consumer prices.";
  if (name.startsWith("average hourly earnings")) return "Average hourly pay for the named industry and worker group.";
  if (name.startsWith("average weekly earnings")) return "Average weekly pay for the named industry and worker group.";
  if (s.group?.includes("Weekly earnings distribution")) return "Usual weekly pay for full-time wage and salary workers; statistic shown in the name.";
  if (name.includes("unit labor costs")) return "Employee compensation per unit of real output in the named sector.";
  if (name.includes("real hourly compensation")) return "Hourly compensation adjusted for consumer prices.";
  if (name.includes("hourly compensation")) return "Total employee compensation per hour worked.";
  if (code === "HOANBS") return "Total hours worked in nonfarm business.";
  if (name.startsWith("average weekly hours")) return "Average weekly hours for the named worker group and industry.";
  if (id === "uempmean" || id === "uempmed") return (id === "uempmean" ? "Average" : "Median")+" duration of unemployment, in weeks.";
  if (/^uemp(27ov|15ov|lt5|5to14)$/.test(id)) return "Unemployed people in the stated duration group, in thousands.";
  if (id === "unemploy") return "Unemployed people in the civilian labor force, in thousands.";
  if (id === "clf16ov") return "Employed plus unemployed people, in thousands.";
  if (id === "nilfwjn") return "People outside the labor force who want a job, in thousands.";
  if (s.group?.includes("CPS transitions")) return "People moving between the named labor-force states from one month to the next, in thousands.";
  if (code.startsWith("JTS")) return "Number of job openings, hires or separations of the named type, in thousands.";
  if (id === "sf_fed_weather_payrolls") return "Monthly change in payroll jobs after adjusting for unusual weather, in thousands.";
  if (s.group?.includes("Monthly job changes")) return "Monthly change in payroll jobs, in thousands.";
  if (s.group?.includes("Payroll levels")) return "Number of payroll jobs in the named industry, in thousands.";
  if (s.group?.includes("Household survey")) return id.endsWith("_change") ? "Monthly change in employed people, in thousands; household survey." : "Employed people in the named group, in thousands; household survey.";
  if (s.measure_type==="breadth" && s.family==="CPI" && s.omitted_categories) {
    const partial=s.omitted_categories[s.through];
    return (s.id.includes("_weighted_") ? "Expenditure-weighted" : "Equal-weighted")+
      " share meeting the 12-month CPI threshold. "+
      (partial ? "Latest: 63 of 64 categories"+(partial==="SETE" ? ", excluding motor vehicle insurance" : "")+
        " (missing year-ago price)." : "Uses 64 categories, or 63 when one year-earlier price is missing.");
  }
  if (s.measure_type === "breadth") return (s.id.includes("_weighted_") ? "Expenditure-weighted" : "Equal-weighted")+" share of "+(s.family === "PCE" ? "128 PCE" : "64 CPI")+" categories with the stated 12-month inflation. Measured in percent.";
  if (s.measure_type === "expectation") return "Expected inflation: "+s.horizon+".";
  if (s.price_basis) return s.price_basis === "Nominal" ? "Published manufacturers’ shipments or orders, in current dollars." : "Shipments or orders deflated using PPI; a volume estimate, not an official real series.";
  if (id.startsWith("productivity_")) return "Real output per hour worked in the named sector.";
  if (id.startsWith("epu")) return "Published U.S. policy uncertainty index for the named category; not a percentage.";
  if (id.startsWith("shortage")) return "News-based shortage intensity for the named category.";
  if (id.startsWith("consumer_")) return "Survey index of household views on the economy.";
  if (id.startsWith("business_")) return "Survey balance: share reporting increases minus share reporting decreases; not a growth rate.";
  if (id.startsWith("real_") && s.family === "Government") return "Inflation-adjusted government consumption and investment; excludes transfers.";
  if (/^real_(exports|imports)/.test(id)) return "Inflation-adjusted "+(id.includes("exports") ? "exports" : "imports")+" for the named category.";
  let brief=s.definition.replace(/^Source:.*$/s,"");
  for (const prefix of [s.provider_name,s.name]) if (prefix && brief.startsWith(prefix+".")) brief=brief.slice(prefix.length+1).trim();
  brief=brief.split(/(?<=[.!?])\s/)[0].trim();
  return brief.length <= 180 && brief ? brief : "Published measure for the named category. Full name and source are available below.";
}
function closeDefinitions(restoreFocus=false) {
  const buttons=Array.from(document.querySelectorAll('.measure-name[aria-expanded="true"]'));
  document.querySelectorAll('.definition-row').forEach(node=>node.remove());
  buttons.forEach(button=>button.setAttribute('aria-expanded','false'));
  if(restoreFocus) buttons.at(-1)?.focus({preventScroll:true});
}
function dismissDefinitions(event) {
  if(event.type === 'keydown') {
    if(event.key === 'Escape') closeDefinitions(true);
  } else if(!event.target.closest?.('.measure-name, .definition-row')) closeDefinitions();
}
function definitionButton(s, text, row, columns, context, rate) {
  const button=document.createElement("button");button.className="measure-name";button.type="button";button.textContent=text;
  button.setAttribute("aria-label",(context === "heatmap" ? "Heat map definition: " : "Definition: ")+seriesLabel(s));
  const definition=context === "table" && isEmploymentCount(s) && selectedSeriesRate(s,"series") === "change"
    ? (s.frequency === "Quarterly" ? "Quarter-to-quarter change in average " : "Month-to-month change in ")+(s.group === "Employment · Household survey" ? "employed people" : "payroll jobs")+", in thousands."
    : briefSeriesDefinition(s, rate || (s.measure_type==="breadth" ? selectedSeriesRate(s,"series") : undefined));
  button.setAttribute("aria-expanded","false");button.title=definition;
  const detailId="definition-"+context+"-"+s.id;button.setAttribute("aria-controls",detailId);
  button.onclick=()=>{
    const existing=row.nextElementSibling;
    if (existing?.classList.contains("definition-row")) {closeDefinitions();return;}
    closeDefinitions();
    const detail=document.createElement("tr"),cell=document.createElement("td");detail.className="definition-row";detail.id=detailId;
    cell.colSpan=columns();cell.className="brief-definition";
    const brief=document.createElement("p");brief.textContent=definition;cell.append(brief);
    if (s.id.startsWith("cpi_breadth_")) {
      const weighting=s.definition.match(/The weighted series uses [^.]+\. The dashboard carries [^.]+\./)?.[0];
      if (weighting) {
        const note=document.createElement("p");note.textContent=weighting;cell.append(note);
      }
    }
    const meta=document.createElement("div");meta.className="definition-meta";
    const full=document.createElement("details"),summary=document.createElement("summary"),name=document.createElement("p");
    full.className="definition-fullname";summary.textContent="Full name";name.textContent=s.provider_name || s.name;full.append(summary,name);meta.append(full);
    const url=seriesSourceWebsite(s,data);
    if (url) {const a=document.createElement("a");a.textContent="Source ↗";a.href=url;a.target="_blank";a.rel="noopener noreferrer";meta.append(a);}
    cell.append(meta);detail.append(cell);row.after(detail);button.setAttribute("aria-expanded","true");
  };
  return button;
}
function fullSeriesDefinition(s) {
  if (isLaborView() && s.id === "u6rate") return s.definition;
  const full=s.provider_name || s.name;
  return s.definition.startsWith(full) ? s.definition : full+". "+s.definition;
}
function seriesLabel(s) {
  return displaySeriesName(s) + (isLaborView() && s.code?.startsWith("JTS") ? s.unit === "percent" ? /rate$/i.test(displaySeriesName(s)) ? "" : " (rate)" : " (level)" : "") + (axisSide(s) === "right" ? " (right axis)" : s.seasonal_adjustment === "NSA" ? " (NSA)" : "");
}
function manufacturingVariant(id, basis, series) {
  const candidate = id.replace(/^(real|nominal)_/, basis + "_");
  return series.some(s => s.id === candidate && s.price_basis) ? candidate : id;
}
function manufacturingGroups(groups, series, basis) {
  return groups.flatMap(([name, ids, family]) => {
    if (ids.length && ids.every(id => id.startsWith("nominal_"))) return [];
    const manufacturing = ids.length > 0 && ids.every(id => manufacturingVariant(id, "nominal", series) !== id);
    return [[manufacturing ? name.replace(" (PPI-adjusted)", "") : name,
      manufacturing ? ids.map(id => manufacturingVariant(id, basis, series)) : ids, family, manufacturing]];
  });
}
function visibleSeriesGroups() {
  return spendingView ? manufacturingGroups(seriesGroups, data.series, manufacturingBasis) : seriesGroups;
}
function manufacturingBasisSelect(context) {
  const select = document.createElement("select");
  select.className = overviewPage ? "manufacturing-basis dashboard-select" : "manufacturing-basis";
  select.setAttribute("aria-label", context);
  select.title = "PPI-adjusted volume estimate or original nominal data";
  for (const [value, name] of [["real", "PPI-adjusted"], ["nominal", "Nominal"]]) {
    const option = document.createElement("option");
    option.value = value; option.textContent = name; select.append(option);
  }
  select.value = manufacturingBasis;
  select.addEventListener("change", () => {
    const nextBasis=select.value;
    if (overviewPage) {
      manufacturingBasis=nextBasis;
      renderHeatmap();
      document.querySelector(`select[aria-label="${context}"]`)?.focus();
      return;
    }
    for (const s of data.series) {
      const next=manufacturingVariant(s.id,nextBasis,data.series);
      if (next !== s.id) {
        if (chartRates[s.id]) chartRates[next]=chartRates[s.id];
        if (chartAxes[s.id]) chartAxes[next]=chartAxes[s.id];
      }
    }
    manufacturingBasis = nextBasis;
    changeSelection(selected.map(id => manufacturingVariant(id, manufacturingBasis, data.series)));
    renderPicker();
    renderHeatmap();
    document.querySelector(`select[aria-label="${context}"]`)?.focus();
  });
  return select;
}
function displayValue(s, value) {
  if (isLaborView() || s.dashboardOrigin==="Labor Market") return laborDisplay(s,value,$("rate").value);
  if (value === null || value === undefined) return "—";
  if (s.unit === "billions") return format(value)+" bn";
  if (s.unit === "usd_billions") return format(value)+" $bn";
  if (s.unit === "usd_share" || s.unit === "commodity_price") return "$"+format(value);
  if (s.unit === "exchange_rate") return format(value);
  if (s.unit === "index_level") return format(value);
  if (s.unit === "ratio") return format(value);
  if (s.projection_vintage && !["percent","pp"].includes(s.unit))
    return format(value)+(/percent|%/i.test(s.unit) ? "%" : "");
  if (s.measure_type === "activity_level") return new Intl.NumberFormat("en-US",{maximumFractionDigits:s.unit === "thousands" ? 0 : 2}).format(value)+(s.unit === "thousands" ? " thousand" : " mn");
  if (s.unit === "index") return s.id === "scb_sentiment" ? value.toFixed(3) : format(value);
  return s.unit === "share"
    ? value.toFixed(3) + " share"
    : format(value) + (s.unit === "pp" ? " pp" : "%");
}
function barAxisBounds(datasets) {
  const grouped=new Map();
  for (const d of datasets) {
    const values=d.data.filter(Number.isFinite);if (!values.length) continue;
    const id=d.yAxisID || "y",old=grouped.get(id) || {min:0,max:0};
    for (const value of values) {old.min=Math.min(old.min,value);old.max=Math.max(old.max,value);}grouped.set(id,old);
  }
  if (grouped.size < 2) return {};
  const rows=Array.from(grouped.values()),negative=rows.some(r=>r.min < 0),positive=rows.some(r=>r.max > 0);
  if (!negative || !positive) return Object.fromEntries(Array.from(grouped.keys(),id=>[id,negative ? {max:0} : {min:0}]));
  const fractions=rows.filter(r=>r.max > r.min).map(r=>-r.min/(r.max-r.min));
  const intervals=6,below=Math.max(1,Math.min(intervals-1,Math.round(intervals*fractions.reduce((a,b)=>a+b,0)/fractions.length)));
  return Object.fromEntries(Array.from(grouped,([id,r])=>{
    const needed=Math.max(-r.min/below,r.max/(intervals-below),1e-9),power=10**Math.floor(Math.log10(needed));
    const step=[1,1.25,1.5,2,2.5,3,4,5,6,8,10].find(x=>x >= needed/power-1e-12)*power;
    return [id,{min:-below*step,max:(intervals-below)*step,ticks:{stepSize:step}}];
  }));
}
function chartManualYScales(scales,datasets,barAxes,preferences) {
  const requested=Object.fromEntries(Object.entries(preferences).filter(([axis])=>scales[axis]?.display));
  const bars=[...barAxes].filter(axis=>scales[axis]?.display);
  const anchors=bars.filter(axis=>requested[axis]);
  if (bars.length<2 || !anchors.length) return {bounds:requested};
  const error="Dual-axis bars need both axes to include zero and show it at the same height.";
  if (anchors.some(axis=>requested[axis].min>0 || requested[axis].max<0)) return {error};
  const extent=axis=>{
    const values=datasets.filter(dataset=>dataset.yAxisID===axis).flatMap(dataset=>dataset.data.filter(Number.isFinite));
    return {min:Math.min(0,...values),max:Math.max(0,...values)};
  };
  const anchor=anchors.find(axis=>Number.isFinite(requested[axis].min) && Number.isFinite(requested[axis].max)) || anchors[0];
  const current=extent(anchor),automatic=scales[anchor];
  const min=requested[anchor].min ?? automatic.min ?? current.min;
  const max=requested[anchor].max ?? automatic.max ?? current.max;
  const fraction=max>min ? -min/(max-min) : requested[anchor].min===0 ? 0 : requested[anchor].max===0 ? 1 : .5;
  const bounds={...requested};
  for (const axis of bars) {
    const fixed=requested[axis] || {},observed=extent(axis),scale=scales[axis];
    let min=fixed.min,max=fixed.max;
    if (fraction===0) {
      if (min!==undefined && min!==0 || max===0 || min===undefined && observed.min<0) return {error};
      min=0;
      max ??= Math.max(scale.max ?? observed.max,1e-9);
    } else if (fraction===1) {
      if (max!==undefined && max!==0 || min===0 || max===undefined && observed.max>0) return {error};
      min ??= Math.min(scale.min ?? observed.min,-1e-9);
      max=0;
    } else if (min!==undefined && max!==undefined) {
      if (Math.abs(-min/(max-min)-fraction)>1e-9) return {error};
    } else if (min!==undefined) {
      max=-min*(1-fraction)/fraction;
    } else if (max!==undefined) {
      min=-max*fraction/(1-fraction);
    } else {
      const span=Math.max(-(scale.min ?? observed.min)/fraction,(scale.max ?? observed.max)/(1-fraction),1e-9);
      min=-span*fraction;
      max=span*(1-fraction);
    }
    if (min>=max) return {error};
    bounds[axis]={min,max};
  }
  return {bounds};
}
function assignAnalysisUnits(series,overlays) {
  const axisUnits=new Map();
  for (const d of series) {
    const item=data.series.find(s=>s.id===d.seriesId);
    if (item) axisUnits.set(d.yAxisID,plottedUnit(item));
  }
  for (const d of overlays) {
    const line=chartAnalysis[d.analysisIndex];
    // A fitted line belongs to the same scale as its source even if the
    // export legend abbreviates that unit differently from the axis.
    if (line.preTrend && !line.axis && !line.seriesInput && !line.cumulativeTrend && axisUnits.has(d.yAxisID)) {
      d.axisUnitLabel=axisUnits.get(d.yAxisID);
      continue;
    }
    const measured=pngAnalysisUnits(line,d).unit;
    const units={"%":"Percent",pp:"Percentage points","std. dev.":"Standard deviations"};
    const label=units[measured] || measured || d.unit;
    d.axisUnitLabel=label;
    let axis=d.yAxisID;
    if (!line.axis && line.kind==="reference" && axisUnits.get(axis)!==label) {
      // Prefer an axis the reader did not set aside for another series ("move unemployment to the right axis").
      const matches=[...axisUnits].filter(([,unit])=>unit===label).map(([id])=>id);
      const setAside=selected.some(id=>chartAxes[id]==="right") ? "right" : null;
      axis=matches.find(id=>id!==setAside) || matches[0] || axis;
    }
    if (!line.axis && axisUnits.has(axis) && axisUnits.get(axis)!==label) {
      const match=[...axisUnits].find(([,unit])=>unit===label);
      axis=match?.[0] || ["y","right","analysis"].find(id=>!axisUnits.has(id));
      if (!axis) {
        let n=3;
        while(axisUnits.has("unit"+n)) n++;
        axis="unit"+n;
      }
    }
    d.yAxisID=axis;
    axisUnits.set(axis,label);
  }
}
function chartGridlineWidth({scale,tick}) {
  return !chartText.hideGridlines || (scale?.type!=="category" && tick?.value===0) ? 1 : 0;
}
function applyGridlineMode(scales) {
  for (const scale of Object.values(scales)) {
    (scale.grid ||= {}).lineWidth=chartGridlineWidth;
  }
  return scales;
}
function labeledAxes(scales,size) {
  applyGridlineMode(scales);
  if (!Object.keys(chartText).length) return scales;
  const vertical=Object.entries(scales).filter(([id,axis])=>id!=="x" && axis.display!==false);
  const left=vertical.find(([,axis])=>axis.position!=="right")?.[1];
  const right=vertical.find(([,axis])=>axis.position==="right")?.[1];
  for (const [key,axis] of [["x",scales.x],["y",left],["right",right]]) {
    if (!axis) continue;
    const customSize=chartText.axisTitleSizes?.[key];
    if (chartText[key])
      axis.title={...axis.title,display:true,text:chartText[key],font:{...axis.title?.font,family:"Source Sans",size}};
    if (customSize && axis.title?.display)
      axis.title={...axis.title,font:{...axis.title.font,size:Math.round(customSize*size/12)}};
    if(chartText.hiddenAxisTitles?.[key])axis.title={...axis.title,display:false};
  }
  for (const [id,axis] of vertical) {
    const title=chartText.extraAxisTitles?.[id];
    if (title) axis.title={...axis.title,display:true,text:title,font:{family:"Source Sans",size}};
    if(chartText.hiddenAxisTitles?.[id])axis.title={...axis.title,display:false};
  }
  return scales;
}
function chartHeading() {
  return {display:Boolean(chartText.title),text:chartText.title || "",font:{family:"Source Sans",size:20,weight:"500"}};
}
function valueScales(size, datasets = [], preferences = {}, labelSizes = {}) {
  const font={family:"Source Sans",size},items=seriesWithIds(selected,true);
  const gridColor=chartGenie ? "#dce5eb" : "#edf0f2";
  const scales={
    y:{display:items.some(s=>seriesAxis(s)==="y"),position:"left",title:{display:true,text:axisLabel("y"),font},
      grid:{color:c=>c.tick.value===0 ? "#b1bdc4" : gridColor,tickWidth:1},ticks:{font}},
    sentiment:{axis:"y",display:items.some(s=>seriesAxis(s)==="sentiment"),position:"right",title:{display:true,text:items.some(s=>s.measure_type === "index") ? "Indexes (std. dev.)" : "Sentiment (std. dev.)",font},grid:{drawOnChartArea:false},ticks:{font}},
    ismi:{axis:"y",display:items.some(s=>seriesAxis(s)==="ismi"),position:"right",title:{display:true,text:"ISMI (share)",font},grid:{drawOnChartArea:false},ticks:{font}}
  };
  scales.right={...scales.y,axis:"y",display:items.some(s=>seriesAxis(s)==="right"),position:"right",title:{display:true,text:axisLabel("right"),font},grid:{drawOnChartArea:false}};
  scales.sentimentLeft={...scales.sentiment,display:items.some(s=>seriesAxis(s)==="sentimentLeft"),position:"left"};
  for (const id of new Set(datasets.map(d=>d.yAxisID).filter(id=>/^unit\d+$/.test(id)))) {
    scales[id]={...scales.right,display:true,title:{display:true,text:axisLabel(id),font}};
  }
  if (datasets.some(d=>d.yAxisID==="analysis")) {
    const derivedUnits=new Set(datasets.filter(d=>d.yAxisID==="analysis").map(d=>d.unit));
    const derivedUnit=derivedUnits.size===1 ? {percent:"Percent",pp:"Percentage points"}[[...derivedUnits][0]] : undefined;
    scales.analysis={axis:"y",position:"right",title:{display:true,text:derivedUnit || "Derived values",font},
      grid:{drawOnChartArea:false},ticks:{font}};
  }
  for (const axis of new Set(datasets.filter(d=>d.stack==="contributions").map(d=>d.yAxisID)))
    scales[axis].stacked=true;
  const barAxes = new Set(datasets.filter(d => (d.type || selectedChartType()) === "bar").map(d => d.yAxisID));
  for (const [id, scale] of Object.entries(scales)) {
    const plotted=datasets.filter(dataset=>dataset.yAxisID===id && dataset.isAnalysis);
    if (plotted.length && !scale.display) {
      scale.display=true;
      if (plotted.every(dataset=>dataset.unit==="pp")) scale.title.text="Percentage points";
      if (plotted.every(dataset=>dataset.unit==="cumulative_percent")) scale.title.text="Cumulative change (%)";
      if (plotted.every(dataset=>dataset.unit==="normalized_index")) scale.title.text="Index (base = 100)";
      if (!items.length && id==="analysis") scale.position="left";
    }
    if (plotted.some(d=>d.axisUnitLabel)) {
      const units=items.filter(s=>seriesAxis(s)===id).map(plottedUnit);
      scale.title.text=[...new Set([...units,...plotted.map(d=>d.axisUnitLabel).filter(Boolean)])].join(" / ");
    }
    scale.beginAtZero=barAxes.has(id);
    const labelSize=labelSizes[id];
    if (labelSize) scale.ticks={...scale.ticks,font:{...font,size:Math.round(size*labelSize/12)}};
  }
  if (chartGenie && !scales.y.display) {
    // Draw one grid even when every series uses an auxiliary axis.
    const gridScale=Object.values(scales).find(scale=>scale.display);
    if (gridScale) gridScale.grid={...scales.y.grid};
  }
  for (const [id,bounds] of Object.entries(barAxisBounds(datasets.filter(d => barAxes.has(d.yAxisID))))) {
    const ticks={...scales[id].ticks,...bounds.ticks};Object.assign(scales[id],bounds);scales[id].ticks=ticks;
  }
  const manual=chartManualYScales(scales,datasets,barAxes,preferences);
  for (const [id,bounds] of Object.entries(manual.bounds || {})) {
    for (const bound of ["min","max"]) {
      if (bounds[bound]===undefined) delete scales[id][bound];
      else scales[id][bound]=bounds[bound];
    }
    delete scales[id].ticks.stepSize;
  }
  return scales;
}
function syncRateMode() {
  const select=$("rate");
  select.innerHTML='<option value="series">Per-series rates</option>';
  select.value="series";
  select.closest("label").hidden=true;
}
function rateChoices(forced, items = chartSeries()) {
  if (items.length && items.every(s=>s.measure_type==="breadth"))
    return [["reported","12-month inflation"],["monthly","1-month inflation (annualized)"]];
  if (isLaborView() || (items.length && items.every(isLaborSeries))) {
    if (items.length === 1 && isEmploymentCount(items[0])) return [["level","Level"],["change",items[0].frequency === "Quarterly" ? "Quarterly change" : "Monthly change"]];
    if (forced === "reported") return [["reported","Published values"]];
    const quarterly = items.some(s=>s.frequency === "Quarterly");
    return [["year","Year-over-year growth"],["six",quarterly ? "2-quarter growth (ann.)" : "6-month growth (ann.)"],["three",quarterly ? "Quarterly growth (ann.)" : "3-month growth (ann.)"],...(!quarterly ? [["annualized","1-month growth (ann.)"],["monthly","Monthly growth"]] : []),["level","Levels"]];
  }
  if (forced === "gap") return [["gap", "% of potential GDP"]];
  if (forced === "sentiment") return [["sentiment", data.series.some(s => selected.includes(s.id) && s.measure_type === "index") ? "Index level" : "Sentiment index"]];
  if (forced === "index") return [["index", "ISMI share"]];
  if (forced === "reported") return [["reported", "As reported"]];
  const activity = items.filter(s => !isIndexMeasure(s)),
    quarterly = activity.some(s => s.frequency === "Quarterly");
  const levels=activity.length && activity.every(s=>supportsActivityLevels(s) || s.measure_type==="cpi_detail" || hasCpiIndex(s)) ? [["level","Level"]] : [];
  if (quarterly) return [
    ["year", "Year-over-year"],
    ["six", "2-quarter (ann.)"],
    ["three", "Quarterly (ann.)"],
    ...levels,
  ];
  return [
    ["year", "Year-over-year"],
    ["six", "6-month annualized"],
    ["three", "3-month annualized"],
    ["annualized", "1-month annualized"],
    ["monthly", "Monthly change"],
    ...levels,
  ];
}
function seriesRateLabel(s, rate) {
  rate=selectedSeriesRate(s,rate);
  if (isQuarterGrowthRate(rate)) return rate==="quarter" ? "Quarter-over-quarter" : "Quarter-over-quarter annualized";
  if (isEmploymentCount(s)) return rate === "change" ? (s.frequency === "Quarterly" ? "Quarterly" : "Monthly")+" change (thousands)" : rate === "level" ? "Level (thousands)" : s.level_unit;
  if (rate==="level" && (supportsActivityLevels(s) || s.measure_type==="cpi_detail")) return s.level_unit;
  if (isLaborView() && (rate === "level" || s.measure_type === "labor_level")) return s.level_unit;
  if (!hasSeriesRates(s)) return s.horizon || (s.measure_type === "momentum" ? "Published share" : isIndexMeasure(s) ? "Published index" : "Published annual rate");
  if (s.frequency === "Quarterly" && ["three", "six"].includes(rate))
    return rate === "three" ? "Quarterly annualized" : "2-quarter annualized";
  return rateChoices(null, [s]).find(([value]) => value === rate)?.[1] || "Unavailable";
}
function compactTableNote(items, rate, dates) {
  if (rate === "series") return Array.from(new Set(items.flatMap(s=>compactTableNote([s],selectedSeriesRate(s,rate),dates).split(/(?<=\.) /)))).join(" ");
  if (isQuarterGrowthRate(rate))
    return "Quarter-over-quarter"+(rate==="quarterAnnualized" ? " annualized" : "")+" changes.";
  if (rate==="level" && items.every(s=>supportsActivityLevels(s))) return "";
  if (typeof laborView !== "undefined" && laborView) return "Units and observation dates are shown for each series. Wage growth is nominal unless labeled real. Rates and job counts are never shown as percentage growth.";
  const shown = items.filter(s => Number.isFinite(valuesFor(s, rate)?.[dates.indexOf(s.through)])),
    prices = shown.filter(s => !s.rates.reported && !["expectation", "trend", "momentum", "sentiment", "index", "gap", "breadth"].includes(s.measure_type)),
    percentages = prices.filter(s => s.unit !== "pp"),
    contributions = prices.some(s => s.unit === "pp"),
    horizon = rate === "reported" ? "year" : rate,
    quarterly = percentages.some(s => s.frequency === "Quarterly"),
    allQuarterly = quarterly && percentages.every(s => s.frequency === "Quarterly"),
    labels = {year:"Year-over-year",monthly:"Monthly",annualized:"1-month annualized",three:allQuarterly ? "Quarterly annualized" : quarterly ? "Quarterly / 3-month annualized" : "3-month annualized",six:allQuarterly ? "2-quarter annualized" : quarterly ? "2-quarter / 6-month annualized" : "6-month annualized"},
    notes = [];
  if (percentages.length) {
    notes.push((quarterly && !allQuarterly && ["three", "six"].includes(horizon) ? "Annualized" : horizon === "year" && !quarterly ? "12-month" : labels[horizon]) + " percentage changes.");
    if (horizon === "year") {
      const sources = [];
      if (percentages.some(s => s.source === "BLS via FRED")) sources.push("BLS CPI");
      if (percentages.some(s => s.source === "BLS · Producer prices")) sources.push("PPI");
      if (sources.length) notes.push(sources.join(" and ") + (sources.length === 1 ? " uses" : " use") + " unadjusted indexes.");
      if (percentages.some(s => s.seasonal_adjustment === "NSA")) notes.push("NSA series are not seasonally adjusted.");
    } else {
      const imports = percentages.some(s => s.seasonal_adjustment === "NSA"),
        adjusted = percentages.some(s => s.seasonal_adjustment !== "NSA");
      notes.push(imports
        ? adjusted ? "NSA series are unadjusted; other changes are seasonally adjusted." : "Not seasonally adjusted."
        : "Seasonally adjusted.");
    }
  }
  if (shown.some(s => s.measure_type === "gap")) notes.push("Output gap: % of CBO potential GDP, not a growth rate.");
  if (shown.some(s => s.measure_type === "activity_level")) notes.push("Physical quantities at seasonally adjusted annual rates, not percentage growth.");
  if (shown.some(s => s.measure_type === "probability")) notes.push("Probabilities are percentages, not inflation rates.");
  if (shown.some(s => s.measure_type === "real_flow")) notes.push("Real dollar flows at annual rates, not percentage growth.");
  if (shown.some(s => s.contribution_scope === "gdp")) notes.push("GDP contributions are in annualized percentage points.");
  if (contributions) {
    notes.push("Contributions are in percentage points.");
    if (horizon === "annualized" && prices.some(s=>s.unit==="pp" && !s.contribution_scope))
      notes.push("Annualized "+(prices.some(s=>s.contribution_scope) ? "supply/demand " : "")+"contributions use monthly values × 12.");
  }
  if (shown.some(s => s.measure_type === "expectation")) notes.push("Expectations use the horizons shown.");
  if (shown.some(s => s.measure_type === "breadth")) notes.push(rate==="monthly" ? "Shares use annualized one-month inflation." : "Shares use 12-month inflation.");
  if (shown.some(s => s.measure_type === "trend")) notes.push("Trend estimates use published annual rates.");
  if (shown.some(s => s.measure_type === "momentum")) notes.push("ISMI uses shares on the right axis.");
  if (shown.some(s => isIndexMeasure(s))) notes.push("Index values are published levels; the chart uses standard deviations on the right axis.");
  if (shown.length < items.length) notes.push("— = unavailable.");
  return notes.join(" ");
}
function desktopTableNote(items, rate, dates, singleRate) {
  if (singleRate) return compactTableNote(items, rate, dates);
  const available = (s, h) => Number.isFinite(s.rates[h]?.[dates.indexOf(s.through)]),
    prices = items.filter(s => horizons.some(h => available(s, h))),
    percentages = prices.filter(s => s.unit !== "pp"),
    contributions = prices.filter(s => s.unit === "pp"),
    notes = [];
  if (percentages.length) {
    notes.push("Percentage changes.");
    const imports = percentages.some(s => s.seasonal_adjustment === "NSA"),
      adjusted = percentages.some(s => s.seasonal_adjustment !== "NSA" && horizons.slice(0, 4).some(h => available(s, h)));
    if (adjusted) notes.push(imports
      ? "NSA series are unadjusted; other monthly and annualized rates are seasonally adjusted."
      : "Monthly and annualized rates are seasonally adjusted.");
    else if (imports) notes.push("Not seasonally adjusted.");
    const sources = [];
    if (percentages.some(s => s.source === "BLS via FRED" && available(s, "year"))) sources.push("BLS CPI");
    if (percentages.some(s => s.source === "BLS · Producer prices" && available(s, "year"))) sources.push("PPI");
    if (sources.length) notes.push(sources.join(" and ") + " 12-month rates use unadjusted indexes.");
  }
  if (contributions.length) {
    notes.push("Contributions are in percentage points.");
    if (contributions.some(s => !s.contribution_scope && available(s, "annualized")))
      notes.push("Annualized "+(contributions.some(s=>s.contribution_scope) ? "supply/demand " : "")+"contributions use monthly values × 12.");
  }
  if (items.some(s => horizons.some(h => !available(s, h)))) notes.push("— = unavailable.");
  return notes.join(" ");
}
function responsiveTickLimit(width) {
  return width < 380 ? 3 : width < 640 ? 4 : 7;
}
function observationLabel(s) {
  const months=observationLabel.months ||= new Intl.DateTimeFormat("en-US",{month:"short",year:"numeric",timeZone:"UTC"});
  if (s.source_period) return /^\d{4}-\d{2}$/.test(s.source_period) ? months.format(new Date(s.source_period+"-15T12:00:00Z")) : s.source_period;
  if (s.source_as_of?.length === 10)
    return (observationLabel.days ||= new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      timeZone: "UTC",
    })).format(new Date(s.source_as_of + "T12:00:00Z"));
  return months.format(new Date(s.through + "-15T12:00:00Z"));
}
function renderSourceDates() {
  const catalogs=[{snapshot:data},...(typeof chartGenie!=="undefined" && chartGenie ? appliedCatalogs : [])];
  const sources=new Map();
  for (const {snapshot,origin} of catalogs) {
    for (const item of snapshot.series) {
      if (!origin && item.dashboardOrigin) continue;
      const key=sourceReleaseKey(item);
      if (!sources.has(key)) sources.set(key,[]);
      sources.get(key).push({item,snapshot});
    }
  }
  if (data.recessions)
    sources.set("NBER recession dates / FRED",[{item:{through:data.recessions.through},snapshot:data}]);
  $("source-date-rows").replaceChildren();
  for (const [source, entries] of sources) {
    const row=document.createElement("tr"),name=document.createElement("td"),dates=document.createElement("td");
    const title=sourceDisplayName(source);
    const firstLink=entries.map(({item,snapshot})=>seriesSourceWebsite(item,snapshot)).find(Boolean);
    const provider=sourceWebsite(source,firstLink);
    if (provider) {
      const link=document.createElement("a");
      link.href=provider;link.textContent=title;link.target="_blank";link.rel="noopener noreferrer";
      name.append(link);
    } else name.textContent=title;
    dates.textContent=Array.from(new Set(entries.map(({item})=>observationLabel(item)))).join(" · ");
    const dated=entries.flatMap(({item,snapshot})=>{
      const release=snapshot.series_releases?.[item.id] || matchingRelease(source,[item],snapshot);
      return release?.period===(item.source_period || item.source_as_of || item.through) && release ? [release] : [];
    });
    const releases=Array.from(new Map(dated.map(r=>[r.kind+"/"+r.date,r])).values());
    for (const release of releases.length ? releases : [null]) {
      const url=release && sourceWebsite(source,release.url);
      const note=document.createElement(url ? "a" : "span");
      note.className="source-release-date";
      if (release) {
        note.textContent=release.kind + " " + observationLabel({source_as_of:release.date});
        if (url) {
          note.href=url;note.target="_blank";note.rel="noopener noreferrer";
          note.setAttribute("aria-label", title + ": " + note.textContent + ". View source");
        }
      } else {
        note.textContent = "Release date unavailable";
      }
      dates.append(note);
    }
    row.append(name, dates);
    $("source-date-rows").append(row);
  }
  $("recorded-release").textContent = "Dates link to the provider. “Updated” is the provider’s posting date; “FRED updated” is FRED’s posting date. Dates are verified for the data period shown.";
  if (isLaborView()) $("recorded-release").textContent = "Provider release dates are shown when verified. Posting dates and calculation-input updates are labeled separately; unavailable dates are never guessed.";
  if (spendingView) $("recorded-release").textContent += " ‘Inputs updated’ is the latest verified posting date of a manufacturing estimate’s Census and PPI inputs.";
}
const providerWebsites = new Map([
  ["Atlanta Fed", "https://www.atlantafed.org/en/research-and-data/data/sticky-price-cpi"],
  ["Atlanta Fed BIE", "https://www.atlantafed.org/research-and-data/surveys/business-inflation-expectations"],
  ["New York Fed MCT", "https://www.newyorkfed.org/research/policy/mct"],
  ["Michigan Surveys of Consumers", "https://www.sca.isr.umich.edu/"],
  ["Supply & demand dashboard", "https://adamshap.github.io/supply-demand-webapp/"],
  ["Lansing and Shapiro / SF Fed", "https://adamshap.github.io/ismi-webapp/"],
  ["Zillow", "https://www.zillow.com/research/data/"],
  ["NBER recession dates / FRED", "https://fred.stlouisfed.org/series/USREC"],
  ["U.S. Treasury · Breakeven inflation curve", "https://home.treasury.gov/data/treasury-coupon-issues-and-corporate-bond-yield-curves/treasury-coupon-issues/"],
  ["BEA · GDP release", "https://www.bea.gov/data/gdp/gross-domestic-product"],
  ["BEA · Real GDP", "https://www.bea.gov/data/gdp/gross-domestic-product"],
  ["BEA · Nominal GDP", "https://www.bea.gov/data/gdp/gross-domestic-product"],
  ["BEA · Nominal final sales", "https://www.bea.gov/itable/national-gdp-and-personal-income"],
  ["BEA · Household spending", "https://www.bea.gov/data/consumer-spending/main"],
  ["BEA · Nominal household spending", "https://www.bea.gov/data/consumer-spending/main"],
  ["BEA · Fixed investment", "https://www.bea.gov/itable/national-gdp-and-personal-income"],
  ["BEA · Nominal fixed investment", "https://www.bea.gov/itable/national-gdp-and-personal-income"],
  ["Chart Genie", "index.html#inflation-pressure-heading"],
]);
function sourceWebsite(source,url) {
  return providerWebsites.get(source) || (/^https:\/\/[^/\s]+/.test(url || "") ? url : null);
}
function seriesSourceWebsite(series,snapshot) {
  const key=sourceReleaseKey(series);
  const definitionURL=series.definition?.match(/https:\/\/[^\s<>]+/)?.[0].replace(/[.,;]+$/, "");
  const url=series.source_url || definitionURL || snapshot.series_releases?.[series.id]?.url ||
    snapshot.source_releases?.[key]?.url || snapshot.sources?.[key];
  return sourceWebsite(key,url);
}
function sourceReleaseKey(s) {
  return s.source === "Cleveland Fed"
    ? "Cleveland Fed · " + (s.id === "median_pce" ? "PCE" : "CPI")
    : s.source;
}
function sourceDisplayName(key) {
  return ({
    "Atlanta Fed": "Atlanta Fed · Sticky/flexible CPI",
    "Survey of Consumer Expectations, New York Fed": "NY Fed · Consumer expectations",
    "Michigan Surveys of Consumers": "Michigan · Consumer expectations",
    "St. Louis Fed / FRED": "Breakevens (5y, 10y) & 5y5y forward",
    "BEA · GDP release": "BEA · Broad economy prices",
    "Cleveland Fed expectations": "Cleveland Fed · Model expectations",
    "Philadelphia Fed SPF": "Philadelphia Fed · SPF",
    "Atlanta Fed BIE": "Atlanta Fed · Business expectations",
    "New York Fed MCT": "NY Fed · Core trend",
    "Lansing and Shapiro / SF Fed": "ISMI dashboard",
    "BLS · Producer prices": "Producer prices · PPI",
    "BLS · Import prices": "Import prices",
  })[key] || key;
}
function matchingRelease(key, members, snapshot=data) {
  const r = snapshot.source_releases?.[key];
  return r && members.every(s => r.period === (s.source_period || s.source_as_of || s.through)) ? r : null;
}
function recessionBands(labels, periods, quarterly = false) {
  return periods
    .map((period) => {
      const indexes = labels
        .map((date, i) => {
          const start = quarterly ? date.slice(0,5) + String(+date.slice(5)-2).padStart(2,"0") : date;
          return quarterly ? date >= period.start && start < period.end ? i : -1 : date >= period.start && date < period.end ? i : -1;
        })
        .filter((i) => i >= 0);
      return indexes.length ? [indexes[0] - 0.5, indexes.at(-1) + 0.5] : null;
    })
    .filter(Boolean);
}
function recessionFlag(date) {
  const r = data.recessions;
  return r && r.from <= date && date <= r.through
    ? Number(r.periods.some((p) => p.start <= date && (quarterlyChart() ? date.slice(0,5) + String(+date.slice(5)-2).padStart(2,"0") : date) < p.end))
    : null;
}
const recessionPlugin = {
  id: "recessionBands",
  beforeDraw(c, args, options) {
    if (!options.enabled || !c.chartArea) return;
    const {
      ctx,
      chartArea: a,
      scales: { x },
    } = c;
    ctx.save();
    ctx.fillStyle = options.sfFed ? "rgba(0,0,0,0.19)" : "rgba(111,125,137,0.14)";
    for (const [start, end] of recessionBands(
      c.data.labels,
      options.periods || [],
      options.quarterly || false,
    )) {
      const left =
          c.data.labels.length === 1
            ? a.left
            : Math.max(a.left, x.getPixelForValue(start)),
        right =
          c.data.labels.length === 1
            ? a.right
            : Math.min(a.right, x.getPixelForValue(end));
      if (right > left)
        ctx.fillRect(left, a.top, right - left, a.bottom - a.top);
    }
    ctx.restore();
  },
};
const chartReferencePlugin = {
  id:"chartReferenceLabels",
  afterDatasetsDraw(instance, _args, options) {
    const {ctx,chartArea}=instance;
    if (!chartArea) return;
    ctx.save();
    const size=options.fontSize || 13;
    ctx.font="600 "+size+"px Source Sans, sans-serif";
    ctx.textBaseline="bottom";
    for (const [index,dataset] of instance.data.datasets.entries()) {
      const label=dataset.referenceLabel || dataset.chartLabel;
      if (!label || !instance.isDatasetVisible(index)) continue;
      const last=dataset.data.findLastIndex(Number.isFinite);
      if (last<0) continue;
      const point=instance.getDatasetMeta(index).data[last];
      if (!point || !Number.isFinite(point.y) || point.y<chartArea.top || point.y>chartArea.bottom) continue;
      const baseline=point.y-size-4>=chartArea.top ? point.y-4 : Math.min(chartArea.bottom,point.y+size+4);
      const padding=7;
      const right=chartArea.right-padding;
      const start=Math.max(chartArea.left+padding,point.x+padding);
      const roomOnRight=right-start;
      const labelOnRight=!dataset.referenceLabel && ctx.measureText(label).width<=roomOnRight;
      ctx.textAlign=labelOnRight ? "left" : "right";
      const x=labelOnRight ? start : Math.min(right,Math.max(chartArea.left+2*padding,point.x));
      ctx.lineWidth=3;
      ctx.strokeStyle="#fff";
      ctx.fillStyle=dataset.borderColor;
      const maxWidth=Math.max(1,labelOnRight ? roomOnRight : x-chartArea.left-padding);
      ctx.strokeText(label,x,baseline,maxWidth);
      ctx.fillText(label,x,baseline,maxWidth);
    }
    ctx.restore();
  },
};
const chartEventPlugin = {
  id: "chartEvents",
  afterDatasetsDraw(instance, _args, options) {
    const {ctx,chartArea:area,scales}=instance;
    if (!area || !scales.x || !options.events?.length) return;
    const dates=instance.data.labels;
    const x=scales.x;
    const pixel=index=>x.getPixelForValue(index);
    const halfStep=dates.length>1 ? Math.abs(pixel(1)-pixel(0))/2 : area.width/2;
    const fontSize=options.fontSize;
    const rows=[-Infinity,-Infinity,-Infinity];
    ctx.save();
    ctx.beginPath();ctx.rect(area.left,area.top,area.width,area.height);ctx.clip();
    ctx.font="600 "+fontSize+"px Source Sans, sans-serif";
    ctx.textBaseline="middle";
    for (const event of [...options.events].sort((a,b)=>a.period[0].localeCompare(b.period[0]))) {
      const [start,end]=event.period;
      const marker=start===end && !event.shaded;
      const anchor=date=>options.quarterly
        ? date.slice(0,5)+String(Math.ceil(Number(date.slice(5))/3)*3).padStart(2,"0") : date;
      const firstDate=anchor(start),lastDate=anchor(end);
      const first=marker ? dates.indexOf(firstDate) : dates.findIndex(date=>date>=firstDate && date<=lastDate);
      if (first<0) continue;
      const last=marker ? first : dates.findLastIndex(date=>date>=firstDate && date<=lastDate);
      const px=pixel(first);
      if (marker) {
        ctx.strokeStyle="#866b48";
        ctx.lineWidth=options.fontSize>20 ? 2 : 1;
        ctx.setLineDash([4,4]);
        ctx.beginPath();ctx.moveTo(px,area.top);ctx.lineTo(px,area.bottom);ctx.stroke();
      } else {
        const left=Math.max(area.left,px-halfStep);
        const color=/^#[0-9a-f]{6}$/i.test(event.color) ? event.color : "#967041";
        const opacity={light:"16",dark:"4a"}[event.shadeTone] || (event.color ? "29" : "1c");
        ctx.fillStyle=color+opacity;
        ctx.fillRect(left,area.top,Math.min(area.right,pixel(last)+halfStep)-left,area.height);
      }
      const maxWidth=Math.min(area.width-12,options.fontSize>20 ? 420 : 165);
      if(maxWidth<=8) continue;
      let label=event.label;
      while(label.length>1 && ctx.measureText(label).width>maxWidth-8) label=label.slice(0,-2)+"…";
      const w=Math.min(maxWidth,ctx.measureText(label).width+8);
      const left=Math.max(area.left+2,Math.min(px+4,area.right-w-2));
      const row=rows.findIndex(right=>right+4<=left);
      if(row<0) continue;
      rows[row]=left+w;
      const top=fontSize>20 ? area.bottom-fontSize-9-(fontSize+7)*row : area.top+4+(fontSize+7)*row;
      ctx.fillStyle="rgba(255,255,255,.94)";ctx.fillRect(left,top,w,fontSize+5);
      ctx.fillStyle="#624d34";ctx.fillText(label,left+4,top+(fontSize+5)/2);
    }
    ctx.restore();
  },
};
function chartEventOptions(fontSize) {
  return {events:chartEvents,quarterly:quarterlyChart(),fontSize};
}
function recessionOptions() {
  return {
    enabled: $("recessions").checked,
    sfFed:typeof chartText!=="undefined" && chartText.sfFed,
    periods: data.recessions?.periods || [],
    quarterly: quarterlyChart(),
  };
}
function latest() {
  return (
    chartSeries(chartInputIds(selected,data.series))
      .map((s) => s.through)
      .sort()
      .at(-1) ||
    data.latest_month ||
    data.bea_through
  );
}
let seriesGroups = [
  ["PCE · Main", ["headline", "core", "headline_pce_nowcast"]],
  [
    "PCE · Underlying measures",
    [
      "trimmed",
      "median_pce",
      "cyclical_pce",
      "acyclical_pce",
      "market",
      "market_core",
      "mct",
    ],
  ],
  [
    "PCE · Components",
    [
      "goods",
      "core_goods",
      "services",
      "core_services",
      "pce_nonhousing_services",
      "pce_ex_food_energy_housing","pce_ex_food_energy_housing_used_vehicles",
      "durables",
      "nondurables",
      "food",
      "energy",
      "housing",
      "health",
    ],
  ],
  ["PCE · Supply & demand · Headline (SF Fed)", ["supply_headline_pce", "demand_headline_pce", "ambiguous_headline_pce"]],
  ["PCE · Supply & demand · Core (SF Fed)", ["supply_core_pce", "demand_core_pce", "ambiguous_core_pce"]],
  ["PCE · Inflation momentum", ["ismi"]],
  ["PCE · Inflation pressure", ["stl_price_pressures"]],
  ["PCE · Breadth — equal weight", ["pce_breadth_raw_ge3","pce_breadth_raw_ge4","pce_breadth_raw_lt0"]],
  ["PCE · Breadth — expenditure weight", ["pce_breadth_weighted_ge3","pce_breadth_weighted_ge4","pce_breadth_weighted_lt0"]],
  ["Housing · Market rents", ["zillow_zori"], "CPI"],
  ["CPI · Main", ["cpi", "core_cpi", "cpi_ex_shelter"]],
  ["CPI · Components", ["cpi_core_goods", "cpi_services_ex_energy", "cpi_food", "cpi_energy"]],
  ["CPI · Housing", ["cpi_shelter", "cpi_rent", "cpi_oer"]],
  ["CPI · Underlying measures", ["median_cpi", "trimmed_cpi"]],
  ["CPI · Sticky & flexible (Atlanta Fed)", ["sticky_cpi", "flexible_cpi", "core_sticky_cpi", "core_flexible_cpi"]],
  ["CPI · Breadth — equal weight", ["cpi_breadth_raw_ge3","cpi_breadth_raw_ge4","cpi_breadth_raw_lt0"]],
  ["CPI · Breadth — expenditure weight", ["cpi_breadth_weighted_ge3","cpi_breadth_weighted_ge4","cpi_breadth_weighted_lt0"]],
  [
    "PPI",
    ["ppi", "ppi_core"],
    "Producer & imports",
  ],
  ["PPI · Health care", ["ppi_health", "ppi_hospitals", "ppi_general_hospitals", "ppi_physicians", "ppi_nursing", "ppi_labs", "ppi_home_health"], "Producer & imports"],
  ["PPI · Air travel", ["ppi_air", "ppi_air_domestic"], "Producer & imports"],
  [
    "PPI · Other industries",
    ["ppi_manufacturing", "ppi_trade", "ppi_transport", "ppi_other_services"],
    "Producer & imports",
  ],
  [
    "Import prices",
    ["import_prices", "import_nonfuel"],
    "Producer & imports",
  ],
  ["Broad economy · Quarterly prices", ["gdp_prices", "domestic_purchases_prices"], "Broad economy"],
  [
    "Expectations · Consumer surveys",
    ["exp_ny_1", "exp_ny_3", "exp_ny_5", "exp_mich_1", "exp_mich_5_10"],
  ],
  [
    "Expectations · Professional forecasts",
    ["exp_spf_cpi_1", "exp_spf_pce_next", "exp_spf_core_pce_next", "exp_spf_cpi_10", "exp_spf_pce_10"],
  ],
  ["Expectations · Model estimates", ["exp_cleveland_1", "exp_cleveland_5", "exp_cleveland_10"]],
  ["Expectations · Business survey", ["exp_bie"]],
  [
    "Expectations · Markets",
    ["exp_market_1", "exp_market_5", "exp_market_10", "exp_market_5_5"],
  ],
];
const monthFormat = new Intl.DateTimeFormat("en-US", {
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const monthLabels = new Map();
const month = (s) => {
  let label = monthLabels.get(s);
  if (label === undefined) monthLabels.set(s, label = monthFormat.format(new Date(s + "-15T12:00:00Z")));
  return label;
};
function axisLabel(axis = "y") {
  const ids=chartInputIds();
  if (isLaborView()) {
    if (laborNormalized($("rate").value,axis)) return "Std. dev. (2016–2019)";
    const items=seriesWithIds(ids,true).filter(s=>seriesAxis(s) === axis),s=items[0];
    if (items.some(s=>selectedSeriesRate(s,$("rate").value) !== "level") && items.some(s=>s.measure_type === "labor_level") && items.some(s=>s.measure_type !== "labor_level")) return "Percent / percent change";
    return !s ? "Value" : selectedSeriesRate(s,$("rate").value) === "level" || s.measure_type === "labor_level" ? s.unit === "thousands" ? "Thousands" : s.level_unit : "Percent change";
  }
  const items=seriesWithIds(ids,true).filter(s=>seriesAxis(s) === axis);
  if (typeof chartGenie!=="undefined" && chartGenie) {
    const units=[...new Set(items.filter(s=>selected.includes(s.id)).map(plottedUnit))];
    if (units.length) return units.join(" / ");
  }
  if (items.some(s=>["commodity_price","exchange_rate"].includes(s.unit))) {
    const units=new Set(items.map(s=>s.horizon));
    return units.size===1 ? items[0].horizon : "Mixed units";
  }
  if (items.length && items.every(s=>s.measure_type==="cpi_detail"))
    return new Set(items.map(s=>s.level_unit)).size===1 ? items[0].level_unit : "Index";
  for (const [unit,label] of [["usd_billions","Billions of current dollars"],["index_level","Index"],["usd_share","Dollars per share"]]) {
    if (items.some(s=>["published_finance","pce_detail","cpi_detail"].includes(s.measure_type) && s.unit===unit))
      return items.every(s=>s.unit===unit) ? label : "Mixed units";
  }
  if (items.some(isActivityLevel)) {
    if (!items.every(isActivityLevel) || new Set(items.map(activityLevelUnits)).size>1) return "Mixed units";
    return items.every(s=>s.level_unit===items[0].level_unit) ? items[0].level_unit : "Thousands of units (SA or SAAR)";
  }
  if (items.length && items.every(s=>s.dashboardOrigin==="Labor Market" && s.unit===items[0].unit)) {
    const unit={ratio:"Ratio",thousands:"Thousands",persons:"People",weeks:"Weeks",hours:"Hours",per_1000:"Per 1,000",index_level:"Index"}[items[0].unit];
    if (unit) return unit;
  }
  if (items.length && items.every(s=>s.measure_type === "probability")) return "Probability (%)";
  if (items.length && items.every(s=>s.measure_type === "activity_level")) return items.some(s=>s.unit === "millions") ? (items.length>1 ? "Millions of units (SAAR)" : "Millions of vehicles (SAAR)") : "Thousands of housing units (SAAR)";
  if (items.some(s=>s.unit === "billions")) return items.every(s=>s.unit === "billions") ? "Billions of chained 2017 dollars" : "Percent / billions of 2017 dollars";
  if (items.length && items.every(s=>s.measure_type === "utilization")) return "Percent of capacity";
  if (items.length && items.every(s=>s.measure_type === "gap")) return "% of potential GDP";
  const units = items.map((s) => s.unit === "pp");
  return units.length && units.every(Boolean)
    ? "Percentage points"
    : units.some(Boolean)
      ? "Percent / percentage points"
      : "Percent";
}
const format = (v) => (v === null || v === undefined ? "—" : v.toFixed(2));
function visibleDates() {
  const items=chartSeries();
  if (items.length && items.every(s=>s.stock_closes) && !quarterlyChart() && !chartAnalysis.length) {
    const days=new Map(),start=$("start").value,end=$("end").value;
    for (const s of items) for (const [day,value] of s.stock_closes) {
      const period=day.slice(0,7);
      if (period<start || period>end) continue;
      if (!days.has(day)) days.set(day,{d:day,closes:{}});
      days.get(day).closes[s.id]=value;
    }
    return [...days.values()].sort((a,b)=>a.d.localeCompare(b.d));
  }
  const start=$("start").value,end=$("end").value,quarterly=quarterlyChart();
  return data.dates
    .map((d, i) => ({ d, i }))
    .filter((x) => x.d >= start && x.d <= end && (!quarterly || +x.d.slice(5) % 3 === 0));
}
function syncPicker() {
  const allChoices=pendingSelection || selected;
  const choice=chartGenie ? allChoices : allChoices.filter(id=>!data.series.find(s=>s.id===id)?.dashboardOrigin);
  $("series-count").textContent = "Choose series";
  $("series-badge").textContent = choice.length;
  $("series-picker")
    .querySelector("summary")
    .setAttribute(
      "aria-label",
      "Choose series, " + choice.length + " selected",
    );
  document.querySelectorAll("#series-menu input").forEach((input) => {
    input.checked = choice.includes(input.value);
    input.disabled = allChoices.length >= 5 && !input.checked;
  });
  const selectedHost=$("picker-selected-list");
  selectedHost.replaceChildren();
  $("picker-selected").hidden=choice.length===0;
  $("picker-selected").querySelector("p").textContent="Selected · "+choice.length+(choice.length>5 ? "" : " of 5");
  choice.forEach((id,index)=>{
    const series=data.series.find(s=>s.id===id);
    if (!series) return;
    const button=document.createElement("button"),check=document.createElement("span"),name=document.createElement("span"),remove=document.createElement("span");
    button.type="button";button.className="picker-selected-series";
    const title=seriesLabel(series);
    button.setAttribute("aria-label","Remove selected series: "+title);button.title=title;
    check.className="picker-selected-check";check.textContent="\u2713";check.setAttribute("aria-hidden","true");
    name.className="picker-selected-name";name.textContent=title;remove.textContent="\u00d7";remove.setAttribute("aria-hidden","true");button.append(check,name,remove);
    button.addEventListener("click",event=>{
      event.stopPropagation();
      changeSelection((pendingSelection || selected).filter(value=>value!==id));
      const buttons=Array.from(selectedHost.querySelectorAll("button"));
      (buttons[Math.min(index,buttons.length-1)] || $("series-search")).focus();
    });
    selectedHost.append(button);
  });
  $("selection-status").textContent =
    allChoices.length >= 5
      ? "Remove one from the chart to add another"
      : "Up to 5 series";
  positionPicker();
}
function filterPicker() {
  const terms = $("series-search")
    .value.trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  let shown = 0;
  document.querySelectorAll("#series-menu fieldset").forEach((group) => {
    let found = 0;
    group.querySelectorAll("label").forEach((label) => {
      const text = (
        (group.dataset.origin || "") + " " + group.querySelector("legend").textContent +
        " " +
        label.textContent +
        " " +
        label.dataset.definition
      ).toLowerCase();
      const show =
        (seriesFamily === "All" || group.dataset.origin === seriesFamily || group.dataset.family === seriesFamily || isLaborView() && (seriesFamily === "Pay" ? ["Wages","Compensation & unit labor costs"].includes(group.dataset.family) : seriesFamily === "Jobs" && !["Wages","Compensation & unit labor costs"].includes(group.dataset.family))) &&
        terms.every((term) => text.includes(term));
      label.hidden = !show;
      if (show) found++;
    });
    group.hidden = found === 0;
    shown += found;
  });
  document.querySelectorAll("#series-menu .picker-more").forEach(details=>{
    const found=Array.from(details.querySelectorAll("fieldset")).some(group=>!group.hidden);
    details.hidden=!found;
    if (terms.length) {
      if (!details.dataset.searching) details.dataset.wasOpen=String(details.open);
      details.dataset.searching="true";details.open=found;
    } else if (details.dataset.searching) {
      details.open=details.dataset.wasOpen === "true" || Boolean(details.querySelector("input:checked"));delete details.dataset.searching;delete details.dataset.wasOpen;
    }
  });
  document.querySelectorAll("#series-menu .picker-family, #series-menu .picker-subcategory, #series-menu .picker-dashboard").forEach(section=>{
    section.hidden=!Array.from(section.querySelectorAll("fieldset")).some(group=>!group.hidden);
  });
  $("series-empty").hidden = shown !== 0;
}
function changeSelection(next,options) {
  const request=++selectionRequest, snapshot=data;
  if (snapshot?.browser_schema===1 && next.some(id=>snapshot.series.some(s=>s.id===id && !s.historyLoaded))) {
    pendingSelection=next;
    syncPicker();
    $("chart-feedback").textContent="Loading series…";
    return DashboardData.ensure(snapshot,next).then(()=>{
      if (data===snapshot && request===selectionRequest) applySelection(next,options);
      return selected.join() === next.join();
    }).catch(async error=>{
      if (data===snapshot && request===selectionRequest) {
        // An open tab may reference an older chunk after a new deployment.
        // Fetch the current manifest before reporting a missing history.
        try {
          await load();
          if (data!==snapshot) {
            const applied=selected.join()===next.join();
            if (applied && options?.newChart && request===selectionRequest) applySelection(next,options);
            return applied;
          }
        } catch {}
        if (data===snapshot && request===selectionRequest) {pendingSelection=null;syncPicker();$("chart-feedback").textContent="Unable to load that series. Please try again.";}
      }
      console.error("Series load failed",error);
      return false;
    });
  }
  applySelection(next,options);
  return true;
}
function clearCustomChartText() {
  for (const key of Object.keys(chartText)) delete chartText[key];
}
function applySelection(next,{preserveDateRange=false,newChart=false,standalone=false,analysis=[],deferRender=false}={}) {
  if (newChart) {
    if (typeof presetLoading!=="undefined" && presetLoading && (treasuryCurveQuery || recessionQuery)) showPrimaryChart(false);
    clearCustomChartText();
    for(const id of Object.keys(chartAxes)) delete chartAxes[id];
    for(const id of Object.keys(chartYBounds)) delete chartYBounds[id];
  }
  if (standalone) {
    for (const settings of [chartRates,chartStyles])
      for (const key of Object.keys(settings)) delete settings[key];
    chartAnalysis.splice(0,chartAnalysis.length,...analysis);
    activityChartStyle="line";
    automaticRange=null;
  }
  pendingSelection=null;
  $("chart-feedback").textContent="";
  const followLatest = !preserveDateRange && $("end").value === latest();
  selected = next;
  if (spendingRankingContext && !selected.includes(spendingRankingContext.id)) spendingRankingContext=undefined;
  if (data.nativeDates) for (const side of ["start","end"]) {
    $(side).min=chartHistoryStart();
    $(side).max=chartHistoryEnd();
  }
  syncRateMode();
  if (standalone) {
    const defaultEnd=seriesWithIds(defaultSeries).map(item=>item.through).sort().at(-1) || latest();
    setRangeInputs("10",defaultEnd);
    $("end").value=latest();
  } else if (followLatest) $("end").value = latest();
  if ($("start").value > $("end").value) $("start").value = $("end").value;
  syncPicker();
  if (!deferRender) renderSources();
  if (!spendingView && !isLaborView()) $("status").textContent="PCE through "+month(data.bea_through)+(data.cpi_through ? " · CPI through "+month(data.cpi_through) : "");
  if (!deferRender) draw();
}
function laborPickerGroups(groups) {
  if (!isLaborView()) return groups;
  groups=groups.map(group=>[group[0],group[1].filter(id=>!id.endsWith("_change") || !data.series.some(s=>s.id===id.slice(0,-7) && isEmploymentCount(s))),...group.slice(2)]).filter(group=>group[1].length);
  const providers=[
    {prefix:"Wages · Atlanta tracker",key:"atlanta",title:"More Atlanta wage measures",main:["wgt_data_overall_overall","wgt_data_overall_job_stayer","wgt_data_overall_job_switcher"]},
    {prefix:"Wages · ADP:",key:"adp",title:"More ADP wage measures",main:["adp_worker_type_all_workers_gross","adp_worker_type_job_stayers_gross","adp_worker_type_job_changers_gross"]},
    {prefix:"Wages · Indeed posted wages",key:"indeed",title:"More Indeed wage measures",main:["indeed_overall_3ma"]}
  ];
  const result=[],seen=new Set(),available=new Set(groups.flatMap(g=>g[1]));
  for (const group of groups) {
    if (group[2] === "Compensation & unit labor costs") {
      const sectors=new Map();
      for (const id of group[1]) {
        const item=data.series.find(s=>s.id===id),sector=item.name.split(":")[0];
        if (!sectors.has(sector)) sectors.set(sector,[]);sectors.get(sector).push(id);
      }
      for (const [sector,ids] of sectors) result.push([group[2]+" · "+sector.charAt(0)+sector.slice(1).toLowerCase(),ids,group[2]]);
      continue;
    }
    if (group[0] === "Wages · Real earnings") {
      for (const [title,ids] of [["Hourly",["real_ces0500000003","real_ahetpi"]],["Weekly",["real_ces0500000011","real_ces0500000030"]]]) {
        const present=ids.filter(id=>group[1].includes(id));
        if (present.length) result.push(["Wages · "+title,present,"Wages",undefined,undefined,"Real earnings"]);
      }
      continue;
    }
    if (group[0] === "Employment · Payroll levels") {result.push(["Employment · Payrolls",group[1],group[2]]);continue;}
    if (group[0] === "Employment · Hours") {result.push(["Employment · Average weekly hours",group[1],group[2]]);continue;}
    if (group[0].includes("Employment cost index")) {
      for (const [title,ids] of [["Wages & salaries",["cis1020000000000i","eciwag","cis202s000000000i","ecigvtwag"]],["Total compensation",["eciallciv","ecicom","ecigvtcom"]],["Benefits",["cis1030000000000i","eciben","ecigvtben"]]]) {
        const present=ids.filter(id=>group[1].includes(id));
        if (present.length) result.push(["Wages · "+title,present,"Wages",undefined,undefined,"Employment cost index"]);
      }
      continue;
    }
    if (group[0] === "Vacancies · Job openings") {
      for (const [unit,title] of [["percent","Rates (%)"],["thousands","Levels (thousands)"]]) {
        const ids=group[1].filter(id=>data.series.find(s=>s.id===id)?.unit===unit);
        if (ids.length) result.push(["Vacancies · "+title,ids,"Vacancies",undefined,undefined,"Job openings"]);
      }
      continue;
    }
    if (group[0] === "Flows · JOLTS rates" || group[0] === "Flows · JOLTS levels") {
      result.push([group[0].endsWith("rates") ? "Flows · Rates (%)" : "Flows · Levels (thousands)",group[1],"Flows",undefined,undefined,"JOLTS · Total nonfarm"]);continue;
    }
    const provider=providers.find(p=>group[0].startsWith(p.prefix));
    if (!provider) {result.push(group);continue;}
    if (seen.has(provider.key)) continue;
    seen.add(provider.key);
    const main=provider.main.filter(id=>available.has(id));
    result.push([provider.key === "adp" ? "Wages · ADP gross pay" : provider.key === "indeed" ? "Wages · Indeed · 3-month average" : "Wages · Atlanta Fed wage tracker",main,"Wages"]);
    for (const member of groups.filter(g=>g[0].startsWith(provider.prefix))) {
      const other=member[1].filter(id=>!main.includes(id));
      if (!other.length) continue;
      if (provider.key === "adp") {
        const heading=member[0].split("ADP: ")[1].replace(/^./,c=>c.toUpperCase());
        for (const [suffix,pay] of [["_gross","Gross pay"],["_base","Base pay"]]) {
          const ids=other.filter(id=>id.endsWith(suffix));
          if (ids.length) result.push([heading+" · "+pay,ids,member[2],member[3],provider]);
        }
      } else if (provider.key === "indeed") {
        for (const [smooth,title] of [[true,"By sector · 3-month averages"],[false,"By sector · Monthly readings"]]) {
          const ids=other.filter(id=>id.endsWith("_3ma") === smooth);
          if (ids.length) result.push([title,ids,member[2],member[3],provider]);
        }
      } else {
        const title=member[0].split("Atlanta tracker: ")[1];
        if (title) {
          const short={"Overall 12ma":"12-month averages","Alternative WGT":"Alternative tracker","Full-Time or Part-Time":"Full-time / part-time","Census Divisions":"Regions","MSA or non-MSA":"MSA / non-MSA","Average Wage Quartile":"Wage groups","Paid Hourly":"Pay basis"}[title] || title;
          result.push([short,other,member[2],member[3],provider]);
        }
        else for (const [title,ids] of [
          ["Worker breakdowns",other.filter(id=>/^wgt_data_overall_(services|full_time|college_degree|age_25_54|female|male|paid_hourly)$/.test(id))],
          ["Distribution",other.filter(id=>id.startsWith("wgt_data_chart2_") || /_(lower|upper)_1_2_/.test(id))],
          ["Alternative calculations",other.filter(id=>/^wgt_data_overall_overall_/.test(id))]
        ]) if (ids.length) result.push([title,ids,member[2],member[3],provider]);
      }
    }
  }
  return result;
}
function pickerSeriesName(s) {
  if (s.contribution_scope) return s.name.split(" contribution to ")[0];
  let name=displaySeriesName(s,true);
  if (!isLaborView()) return name;
  if (s.group === "Wages · Real earnings") return /Production and Nonsupervisory/i.test(s.name) ? "Production & nonsupervisory" : "Total private";
  if (s.family === "Compensation & unit labor costs") {
    const metric=s.name.replace(/^[^:]+:\s*/,"").replace(/ for All Workers$/i,"");
    return metric.charAt(0)+metric.slice(1).toLowerCase();
  }
  const concise={
    shortage_labor:"Labor shortage index",awhaetp:"Total private",awhman:"Manufacturing · Production & nonsupervisory",hoanbs:"Nonfarm business sector",
    ce16ov:"Total employed",lns12500000:"Full-time",lns12600000:"Part-time",ce16ov_change:"Total employed",lns12500000_change:"Full-time",lns12600000_change:"Part-time",
    uempmean:"Average duration (weeks)",uempmed:"Median duration (weeks)",uemp27ov:"27+ weeks",uemp15ov:"15+ weeks",uemplt5:"Less than 5 weeks",uemp5to14:"5–14 weeks",
    lns13023621:"Job losers",lns13023557:"Reentrants to labor force",unemploy:"Unemployed",clf16ov:"Civilian labor force",nilfwjn:"Outside labor force · Want a job"
  };
  if (concise[s.id]) return concise[s.id];
  if (["ahetpi","ces0500000030","real_ahetpi","real_ces0500000030"].includes(s.id)) return "Production & nonsupervisory";
  if (s.group === "Vacancies · Job openings") return name.replace(/^Job Openings: /,"");
  if (s.group?.startsWith("Flows · JOLTS")) return name.replace(/: Total Nonfarm$/,"");
  if (s.group === "Flows · CPS transitions") return name.replace(/^Labor Force Flows /,"").replace(/Not in Labor Force/g,"Outside labor force").replace(/ to /," → ");
  if (s.group?.includes("Employment cost index")) name=name.replace(/^(Wages & salaries|Total compensation|Benefits) · /,"");
  if (s.id.startsWith("adp_")) name=name.replace(/ \((gross|base) pay\)$/i,"");
  if (s.id.startsWith("indeed_")) name=name.replace(/ \((3-month average|monthly)\)$/i,"");
  if (s.id.startsWith("wgt_")) name=name.replace(/^Overall:\s*/,"").replace(/ \((alternative|12-month moving average)\)$/i,"");
  return name;
}
function pickerSourceTag(ids) {
  const sources=ids.map(id=>data.series.find(s=>s.id===id)?.source || "");
  if (!sources.length) return "";
  if (sources.some(s=>s.includes("CBO"))) return sources.some(s=>s.includes("BLS")) ? "BLS/CBO" : "CBO";
  if (sources.every(s=>s.includes("BLS"))) return sources.every(s=>s.startsWith("Dashboard calculations")) ? "BLS data" : "BLS";
  if (sources.every(s=>s.includes("Department of Labor"))) return "DOL";
  if (sources.every(s=>s.startsWith("St. Louis Fed"))) return "St. Louis Fed";
  if (sources.every(s=>s.startsWith("Census"))) return "Census";
  if (sources.every(s=>s.startsWith("Caldara"))) return "Caldara et al.";
  return "";
}
function chartGenieGroups(contributionGroups) {
  const originGroups=new Map([["Inflation",[...seriesGroups,...contributionGroups]],
    ...appliedCatalogs.map(({origin,snapshot})=>[origin,snapshot.groups || []])]);
  const choices=[];
  for (const [origin,groups] of originGroups) {
    const available=new Map(data.series.filter(s=>(s.dashboardOrigin || "Inflation")===origin).map(s=>[s.id,s]));
    const append=(name,ids,family)=>{
      const members=ids.filter(id=>available.delete(id));
      if (members.length) choices.push([name,members,family,undefined,undefined,undefined,origin]);
    };
    for (const [name,ids,family] of groups) append(name,ids,family);
    const remainder=new Map();
    for (const {id,group} of available.values()) {
      const label=group || "Other measures";
      if (!remainder.has(label)) remainder.set(label,[]);
      remainder.get(label).push(id);
    }
    for (const [name,ids] of remainder) append(name,ids);
  }
  return choices;
}
function pickerContributionGroups() {
  return Object.entries(contributionBreakdowns).flatMap(([scope,config])=>{
    const ids=data.series.filter(s=>!s.dashboardOrigin && s.contribution_scope===scope).map(s=>s.id);
    const family=config.family || "PCE";
    return ids.length && scope!=="gdp" ? [[family+" · Contributions to "+config.label,ids,family]] : [];
  });
}
function renderPicker() {
  $("series-menu").replaceChildren();
  const disclosures=new Map(),families=new Map(),subcategories=new Map(),sections=new Map();
  const contributionGroups=pickerContributionGroups();
  const groups=chartGenie ? chartGenieGroups(contributionGroups) : laborPickerGroups([...visibleSeriesGroups(),...contributionGroups]);
  for (const [name, ids, family, manufacturing, extra, subcategory, origin] of groups) {
    const fieldset = document.createElement("fieldset"),
      legend = document.createElement("legend");
    legend.textContent = isLaborView() && name.startsWith(family+" · ") ? name.slice(family.length+3) : name;
    if (isLaborView() && !extra && !subcategory && family !== "Compensation & unit labor costs" && !/ADP|Atlanta|Indeed|Census/.test(legend.textContent)) {
      const tag=pickerSourceTag(ids);if (tag) legend.textContent+=" ("+tag+")";
    }
    if (manufacturing) {
      legend.classList.add("manufacturing-heading");
      legend.append(manufacturingBasisSelect("Manufacturing values"));
    }
    fieldset.dataset.family = family || name.split(" · ")[0];
    if (origin) fieldset.dataset.origin=origin;
    fieldset.append(legend);
    const members=ids.map(id=>seriesWithIds([id])[0]).filter(Boolean);
    for (const {series:s,depth,parent} of heatmapHierarchy(members)) {
      const id=s.id;
      const label = document.createElement("label"),
        input = document.createElement("input");
      label.style.setProperty("--series-depth",depth);
      if (parent) label.dataset.parent=parent;
      label.dataset.definition =
        s.name + " " + seriesLabel(s) + " " + (s.group || "") + " " + s.definition +
        (parent ? " " + displaySeriesName(seriesWithIds([parent])[0]) : "") +
        (id === "pce_nonhousing_services" ? " supercore" : "") +
        (id === "cpi_oer" ? " OER" : "");
      input.type = "checkbox";
      input.value = id;
      input.setAttribute("aria-label", "Compare " + seriesLabel(s));
      label.append(input, document.createTextNode(pickerSeriesName(s)+(s.seasonal_adjustment === "NSA" ? " (NSA)" : "")));
      fieldset.append(label);
      input.addEventListener("change", async () => {
        const choice=pendingSelection || selected;
        if (input.checked && choice.length >= 5) {
          input.checked = false;
          return;
        }
        const before=(scatterView || briefingView || treasuryCurveQuery || recessionQuery) ? captureChartEdit() : null;
        const changed=await changeSelection(input.checked ? [...choice,id] : choice.filter(item=>item!==id));
        if (changed && before) {
          scatterView=undefined;
          briefingView=undefined;
          showPrimaryChart();
          draw();
          renderSources();
          rememberChartEdit(before);
        }
      });
    }
    let host=$("series-menu");
    if (origin) {
      if (!sections.has(origin)) {
        const section=document.createElement("section"),heading=document.createElement("h3");
        section.className="picker-dashboard";heading.textContent=origin;
        section.append(heading);host.append(section);sections.set(origin,section);
      }
      host=sections.get(origin);
    }
    if (isLaborView()) {
      if (!families.has(family)) {
        const section=document.createElement("section"),heading=document.createElement("h3");section.className="picker-family";heading.textContent=family === "Compensation & unit labor costs" ? "Labor costs (BLS)" : family === "Flows" ? "Hiring & separations" : family;
        section.append(heading);host.append(section);families.set(family,section);
      }
      host=families.get(family);
      if (subcategory) {
        const key=family+"/"+subcategory;
        if (!subcategories.has(key)) {
          const section=document.createElement("section"),heading=document.createElement("h4");section.className="picker-subcategory";const tag=pickerSourceTag(ids);heading.textContent=subcategory+(tag ? " ("+tag+")" : "");
          section.append(heading);host.append(section);subcategories.set(key,section);
        }
        host=subcategories.get(key);
      }
    }
    if (extra) {
      if (!disclosures.has(extra.key)) {
        const details=document.createElement("details"),summary=document.createElement("summary");
        details.className="picker-more";details.dataset.provider=extra.key;summary.textContent=extra.title;
        details.append(summary);host.append(details);disclosures.set(extra.key,details);
      }
      const details=disclosures.get(extra.key);details.append(fieldset);
      if (ids.some(id=>selected.includes(id))) details.open=true;
    } else host.append(fieldset);
  }
  syncPicker();
  filterPicker();
  pickerVersion=version;
}
function selectedSourceVisible(ids, selection) {
  return ids.split(/\s+/).some(id => id.endsWith("*")
    ? selection.some(selectedId=>selectedId.startsWith(id.slice(0,-1))) : selection.includes(id));
}
function chartContextNote(text) {
  // These definitions already appear in the selected source entries. Export notes stay complete.
  const repeated=[
    "Supply/demand series are contributions, in percentage points.",
    "Output gap: % of CBO potential GDP; not a growth rate.",
    "Dollar flows are in billions of chained 2017 dollars at annual rates, not percentage growth.",
    "SF Fed TFP uses log growth rates.",
    "News sentiment: monthly averages; latest month may be partial.",
    "Market measures are monthly averages and include risk/liquidity premiums.",
    "SPF: quarterly observations.",
    "Broad economy prices: quarterly; monthly rates unavailable.",
    "Cleveland expectations: model estimates, with labeled horizons.",
    "Business survey: expected own-firm unit-cost growth.",
    "NY Fed core trend: model estimate.",
    "ISMI uses the right axis (share); it is not an inflation rate.",
    "Import prices: not seasonally adjusted (NSA); exclude import duties.",
    "Price Pressures Measure: probability of PCE inflation exceeding 2.5% over the next 12 months, not an inflation rate.",
    "Shading: NBER recessions (FRED USREC)."
  ];
  return repeated.reduce((value,note)=>value.split(note).join(""),text).replace(/\s+/g," ").trim();
}
function renderSources() {
  const sources=[...new Set([...chartInputIds(),...(briefingView?.model.referenceIds || [])])];
  const staticCredits=sources.filter(id=>!["published_finance","pce_detail","cpi_detail"].includes(data.series.find(s=>s.id===id)?.measure_type));
  document.querySelectorAll("[data-source-series]").forEach(entry => {
    entry.hidden = !selectedSourceVisible(entry.dataset.sourceSeries, staticCredits);
  });
  if (isLaborView()) {
    const host=$("labor-source-summary");host.replaceChildren();
    const groups=new Map(),items=data.series.filter(s=>sources.includes(s.id));
    for(const s of items) {
      if(!groups.has(s.source)) groups.set(s.source,[]);
      groups.get(s.source).push(s);
    }
    for(const [source,members] of groups) {
      const p=document.createElement("p");
      members.forEach((s,index)=>{
        if(index) p.append(", ");
        const url=seriesSourceWebsite(s,data);
        if(url) {const link=document.createElement("a");link.href=url;link.textContent=displaySeriesName(s);link.target="_blank";link.rel="noopener noreferrer";p.append(link);}
        else p.append(displaySeriesName(s));
      });
      p.append(": "+source+".");host.append(p);
    }
    if(items.some(s=>s.id.startsWith("adp_"))) {const p=document.createElement("p");p.textContent="Data © ADP; noncommercial informational use.";host.append(p);}
  }
  if (!isLaborView() && data.nativeDates) {
    let host=$("borrowed-sources");
    if (!host) {
      host=document.createElement("div");host.id="borrowed-sources";
      $("source-help").after(host);
    }
    host.replaceChildren();
    const documented=new Set([...document.querySelectorAll("[data-source-series]")].flatMap(entry=>entry.dataset.sourceSeries.split(/\s+/)));
    const plotted=seriesWithIds(sources,true);
    for (const source of [...dashboardSources,{origin:projectionOrigin,genieOnly:true}]) {
      let members=plotted.filter(s=>s.dashboardOrigin===source.origin && (source.genieOnly || !documented.has(s.id)));
      if (source.origin==="PCE Detail" && chartAnalysis.some(item=>item.kind==="pceExclusion")) {
        const p=document.createElement("p"),link=document.createElement("a");
        link.href="https://www.bea.gov/itable/national-gdp-and-personal-income";
        link.textContent="BEA PCE detail tables";
        p.append("Custom PCE inflation estimates remove components using their average spending shares across adjacent periods. ",link);
        host.append(p);
        members=members.filter(s=>selected.includes(s.id));
      }
      if (source.origin==="CPI Detail" && chartAnalysis.some(item=>item.kind==="cpiExclusion")) {
        const p=document.createElement("p"),link=document.createElement("a");
        link.href="https://www.bls.gov/cpi/tables/relative-importance/";
        link.textContent="BLS CPI-U relative importance tables";
        p.append("Custom CPI exclusions use unadjusted indexes and BLS December weights. The remaining basket is linked across years. ",link);
        host.append(p);
        for (const entry of chartAnalysis.filter(item=>item.kind==="cpiExclusion" && item.exclusionOfficial)) {
          const series=members.find(item=>item.id===entry.ids[0]);
          if (!series) continue;
          const published=document.createElement("p"),sourceLink=document.createElement("a");
          sourceLink.href="https://data.bls.gov/timeseries/"+series.code.replace(/^CUSR/,"CUUR");
          sourceLink.textContent=series.price_category+" · published unadjusted CPI-U";
          published.append(sourceLink);
          host.append(published);
        }
        members=members.filter(s=>selected.includes(s.id));
      }
      if (!members.length) continue;
      const detailed=source.genieOnly ? members : members.filter(s=>["barnichon_hwi","job_postings_indeed"].includes(s.id));
      if (detailed.length) {
        for (const s of detailed) {
          const p=document.createElement("p");
          p.append(legendSeriesName(s)+": "+s.definition+" ");
          const url=seriesSourceWebsite(s,data);
          if (url) {
            const link=document.createElement("a");link.href=url;link.textContent=s.source;p.append(link);
          }
          if (s.source_license) {
            const license=document.createElement("a");
            license.href=s.source_license; license.textContent="Data licence"; p.append(" · ",license);
          }
          host.append(p);
        }
        members=members.filter(s=>!detailed.includes(s));
        if (!members.length) continue;
      }
      const p=document.createElement("p"),link=document.createElement("a");
      link.href=source.page;link.textContent=source.origin;
      p.append(members.map(s=>legendSeriesName(s)+" ("+s.source+")").join(", ")+". ",link);
      host.append(p);
    }
  }
  $("recession-source").hidden = !$("recessions").checked;
  if (chartGenie) $("adp-credit").hidden=!sources.some(id=>id.startsWith("adp_"));
  $("source-help").textContent = sources.length
    ? "Sources and brief definitions for the selected series."
    : "Choose a series to see its source and definition.";
}
function chartValuesFor(s, rate, projection = chartValueProjection(s,rate)) {
  const values = valuesFor(s, rate);
  if (projection.divisor !== 1) return values.map(v=>Number.isFinite(v) ? v/projection.divisor : null);
  if (projection.normalized) {
    if (s.benchmark_unavailable) return values.map(()=>null);
    const baseline=values.filter((v,i)=>data.dates[i]>="2016-01" && data.dates[i]<="2019-12" && Number.isFinite(v));
    const mean=baseline.reduce((a,b)=>a+b,0)/baseline.length, sd=Math.sqrt(baseline.reduce((a,b)=>a+(b-mean)**2,0)/(baseline.length-1));
    return values.map(v=>Number.isFinite(v) && baseline.length>=8 && sd>0 ? (v-mean)/sd : null);
  }
  if (!isIndexMeasure(s)) return values;
  const stats = heatmapSeries(s, data.dates);
  if (!Number.isFinite(stats.sd) || stats.sd <= 0) return values.map(() => null);
  return values.map(value => Number.isFinite(value) ? (value - stats.mean) / stats.sd : null);
}
function chartValueProjection(series, rate) {
  return {divisor:quantityChartDivisor(series), normalized:isLaborView() && laborNormalized(rate,seriesAxis(series))};
}
function contributionDirectLabel(series,scope) {
  const config=contributionBreakdowns[scope];
  if (series.id===contributionTotalId(scope))
    return ({gdp:"Real GDP",headline:"PCE",cpiHeadline:"CPI",cpiCoreGoods:"Core goods CPI",
      coreGoods:"Core goods PCE",coreServices:"Core services PCE",cpiCoreServices:"Core services CPI"})[scope] || config?.label;
  if (contributionScope(series)!==scope) return legendSeriesName(series);
  const group=contributionGroup(series);
  if (group==="other") return ({coreGoods:"Core nondurables",cpiGoods:"Core goods",
    cpiSupercore:"Other services",cpiCoreGoods:"Other goods"})[scope] || "Other";
  return ({consumption:"Consumption",investment:"Investment",supercore:"Supercore",
    durables:"Durables",nondurables:"Nondurables",hospitality:"Food & lodging",
    finance:"Finance & ins.",transport:"Transport",sam2:"Medical care",setd:"Auto repairs",
    seta01:"New vehicles",seta02:"Used vehicles"})[group] || contributionLabel(series);
}
function legendSeriesName(s) {
  if (s.measure_type === "breadth") {
    const threshold={ge3:"≥3%",ge4:"≥4%",lt0:"<0%"}[s.id.split("_").at(-1)];
    return s.family+" categories "+threshold+" inflation · "+(s.id.includes("_weighted_") ? "expenditure weighted" : "equal weight");
  }
  const names={real_pce:"Real PCE",real_income:"Real personal income",real_disposable_income:"Real disposable income",real_business:"Real nonresidential fixed investment",real_intellectual:"Real intellectual property investment",vacancy_unemployment:"Job openings / unemployed",unrate:"Unemployment",eciwag:"ECI wages · Private",ecicom:"ECI compensation · Private",census_labor_shortage:"Labor shortages · Census",shortage_labor:"Labor shortages · Caldara et al."};
  return (names[s.id] || displaySeriesName(s))
    .replace(/Hourly earnings/gi,"Hourly pay").replace(/Weekly earnings/gi,"Weekly pay")
    .replace(/Total Private/g,"Private").replace(/Nonfarm Business/g,"Nonfarm business")
    .replace(/Real PCE · /g,"Real PCE: ");
}
function legendRateLabel(s,rate) {
  if (s.measure_type === "breadth") return selectedSeriesRate(s,rate)==="monthly" ? "1-month annualized" : "12-month";
  if (s.measure_type === "real_flow") return "2017 $bn, SAAR";
  if (s.measure_type === "activity_level") return s.id === "housing_under_construction" ? (quantityChartDivisor(s) === 1 ? "thous., SA" : "mn, SA") : s.unit === "thousands" && quantityChartDivisor(s) === 1 ? "thous., SAAR" : "mn, SAAR";
  if (s.measure_type === "probability") return "probability (%)";
  if (s.id === "vacancy_unemployment") return ""; // The ratio's denominator is already in its name.
  const horizon=isLaborView() && !hasSeriesRates(s) && /12-month/.test(s.horizon || "") ? s.horizon : seriesRateLabel(s,rate);
  return horizon.replace(/Year-over-year/gi,"12-month").replace(/^Percent$/i,"%")
    .replace(/3-month moving average/g,"3-month average").replace(/12-month wage change/g,"12-month");
}
const contributionBreakdowns={
  coreServices:{label:"Core services PCE",total:"core_services",groups:["housing","supercore"]},
  cpiServices:{label:"Services CPI",family:"CPI",barsOnly:true,groups:["housing","energy","supercore"]},
  cpiCoreServices:{label:"Core services CPI",family:"CPI",total:"cpi_services_ex_energy",groups:["housing","supercore"]},
  coreGoods:{label:"Core goods PCE",total:"core_goods",groups:["durables","other"]},
  cpiGoods:{label:"Goods CPI",family:"CPI",barsOnly:true,groups:["saf1","sace","other"]},
  cpiCoreGoods:{label:"Core goods CPI",family:"CPI",total:"cpi_core_goods",groups:["seta01","seta02","saa","other"]},
  cpiSupercore:{label:"Supercore CPI",family:"CPI",barsOnly:true,groups:["sam2","setd","other"]},
  gdp:{label:"Real GDP",total:"real_gdp",groups:["consumption","investment","government","net_exports"]},
  cpiHeadline:{label:"Headline CPI",total:"cpi",family:"CPI",groups:["housing","supercore","core_goods","food_energy"]},
  cpiCore:{label:"Core CPI",total:"core_cpi",family:"CPI",groups:["housing","supercore","core_goods"]},
  headline:{label:"Headline PCE",groups:["food","energy","core_goods","supercore","housing"]},
  core:{label:"Core PCE",groups:["housing","supercore","core_goods"]},
  cyclicalCore:{label:"Core PCE · Cyclical & acyclical",total:"core",
    title:"Cyclical and Acyclical Contributions to Core PCE Inflation",
    rates:["year","annualized"],groups:["cyclical","acyclical"]},
  goods:{label:"PCE goods",groups:["durables","nondurables"]},
  services:{label:"PCE services",groups:["housing","supercore","energy"]},
  supercore:{label:"Supercore PCE",groups:["health","finance","hospitality","transport","other"]},
  supplyDemandHeadline:{label:"Supply and demand driven inflation",total:"headline",
    title:"Supply and Demand Contributions to Headline PCE Inflation",groups:["supply","demand","ambiguous"]},
  supplyDemandCore:{label:"Supply and demand driven core inflation",total:"core",
    title:"Supply and Demand Contributions to Core PCE Inflation",groups:["supply","demand","ambiguous"]},
};
const supplyDemandPart=/^(supply|demand|ambiguous)_(headline|core)_pce$/;
const contributionScope=s=>s.contribution_scope || ({headline:"supplyDemandHeadline",core:"supplyDemandCore"})[s.id.match(supplyDemandPart)?.[2]];
const contributionGroup=s=>s.contribution_group || s.id.match(supplyDemandPart)?.[1];
const contributionTotalId=scope=>contributionBreakdowns[scope]?.total || scope;
function quarterGrowthValues(series,rate,ids) {
  const scope=contributionScope(series);
  const total=scope ? data.series.find(item=>item.id===contributionTotalId(scope)) : null;
  const inflationTotal=!scope && data.series.some(item=>ids.includes(item.id) &&
    item.frequency==="Monthly" && contributionScope(item) && contributionTotalId(contributionScope(item))===series.id);
  const source=data.series.find(item=>item.id===series.id) || series;
  const native=series.measure_type==="gdp_contribution" ? source.rates.reported :
    scope || inflationTotal ? source.rates.three :
    hasSeriesRates(source) && asQuarterlySeries(source,data.dates).rates.three;
  if (!native) return [];
  return native.map((value,i)=>{
    if (!Number.isFinite(value) || +data.dates[i]?.slice(5)%3!==0) return null;
    if (rate==="quarterAnnualized") return value;
    const aggregate=scope ? total?.rates.three?.[i] : value;
    if (!Number.isFinite(aggregate) || aggregate<-100) return null;
    const factor=Math.exp(Math.log1p(aggregate/100)/4);
    // The contribution weights are additive, so all parts get the same conversion.
    return value/(1+factor+factor**2+factor**3);
  });
}
const contributionLabel=s=>({supply:"Supply-driven",demand:"Demand-driven",ambiguous:"Ambiguous"})[s.id.match(supplyDemandPart)?.[1]]
  || s.name.split(" contribution to ")[0];
function contributionStackKey(parts) {
  return parts.map(s=>s.id).sort().join(",");
}
function inflationCategoryStack(parts) {
  return parts.length>=2 && parts.every(s=>s.measure_type==="pce_contribution" || s.measure_type==="cpi_contribution");
}
function matchingContributionBars(parts) {
  if (parts.length<2) return false;
  const [first]=parts;
  const scope=contributionScope(first), axis=seriesAxis(first), rate=selectedSeriesRate(first,"series");
  return Boolean(scope) && parts.every(s=>contributionScope(s)===scope && seriesAxis(s)===axis &&
    selectedSeriesRate(s,"series")===rate);
}
function canStackContributions() {
  const parts=seriesWithIds(selected,true).filter(s=>contributionScope(s) && seriesChartType(s.id)==="bar");
  if (!matchingContributionBars(parts)) return false;
  if (typeof contributionStack!=="undefined" && contributionStack?.key===contributionStackKey(parts))
    return contributionStack.enabled;
  const scope=contributionScope(parts[0]);
  const expected=scope==="headline" && parts.some(s=>contributionGroup(s)==="food_energy") ?
    ["housing","supercore","core_goods","food_energy"] : contributionBreakdowns[scope]?.groups;
  return expected?.length===parts.length && parts.every(s=>expected.includes(contributionGroup(s)) && seriesAxis(s)==="y");
}
function plottedContributionParts() {
  return chartSeries().filter(s=>contributionScope(s));
}
function setContributionStack(enabled,{lines=false}={}) {
  const parts=plottedContributionParts();
  if (!matchingContributionBars(parts))
    return {error:"Choose at least two contributions to the same total, with the same rate and axis."};
  if (lines && !canStackContributions()) return {error:"The contribution bars aren’t stacked."};
  if (enabled || lines) for (const {id} of parts)
    chartStyles[id]={...chartStyles[id],type:lines?"line":"bar"};
  contributionStack={key:contributionStackKey(parts),enabled};
  draw();
  return {message:lines ? "Showing the former contribution stack as separate lines." :
    enabled ? "Stacked the contribution bars." : "Separated the contribution bars."};
}
async function addToContributionStack(requested) {
  const bars=chartSeries().filter(item=>seriesChartType(item.id)==="bar");
  const existing=bars.filter(item=>contributionScope(item));
  const cyclicalRates=existing.length ? [] : bars.filter(item=>/^(?:cyclical|acyclical)_pce$/.test(item.id));
  const source=existing[0] || cyclicalRates[0];
  if (!source) return {error:"Plot a contribution as bars before adding to the stack."};
  const scope=contributionScope(source) || "cyclicalCore";
  const basis=scope.endsWith("Core") ? "core" : "headline";
  if (existing.some(item=>contributionScope(item)!==scope)) return {error:"Choose one contribution breakdown to stack."};
  const catalog=data.series.filter(item=>contributionScope(item)===scope);
  const component=group=>catalog.find(item=>contributionGroup(item)===group);
  const extras=requested.map(part=>(!part.basis || part.basis===basis) && component(part.group));
  if (extras.some(item=>!item)) return {error:"Choose contributions from the breakdown already on the chart."};
  const converted=cyclicalRates.map(item=>[item,component(item.id.split("_")[0])]);
  if (converted.some(([,item])=>!item)) return {error:"The cyclical PCE contributions are unavailable."};
  const rate=selectedSeriesRate(source,"series"),axis=axisSide(source);
  if ([...existing,...cyclicalRates].some(item=>selectedSeriesRate(item,"series")!==rate || axisSide(item)!==axis))
    return {error:"Use the same rate and axis for the contributions you want to stack."};
  const replacements=new Map(converted.map(([before,after])=>[before.id,after.id]));
  const parts=[...new Set([...existing,...converted.map(([,item])=>item),...extras])];
  if (parts.length<2) return {error:"Choose another contribution to add to the stack."};
  const next=[...new Set([...selected.map(id=>replacements.get(id) || id),...parts.map(item=>item.id)])];
  if (next.length>7) return {error:"Remove a plotted series before adding more contributions."};
  if (!await changeSelection(next)) return {error:"Could not load the requested contributions."};
  for (const [before,after] of converted) chartStyles[after.id]={...chartStyles[after.id],...chartStyles[before.id]};
  for (const item of parts) {
    chartRates[item.id]=rate;
    chartAxes[item.id]=axis;
    chartStyles[item.id]={...chartStyles[item.id],type:"bar"};
  }
  contributionStack={key:contributionStackKey(parts),enabled:true};
  draw();renderSources();
  return {message:"Stacked "+new Intl.ListFormat("en").format(parts.map(contributionLabel))+" contributions."};
}
function linePointRadii(values, spanGaps) {
  const observed = values.map(Number.isFinite);
  if (spanGaps) return observed.filter(Boolean).length === 1 ? 3 : 0;
  // An isolated observation has no line segment to make it visible.
  const radii = observed.map((exists, i) => exists && !observed[i-1] && !observed[i+1] ? 3 : 0);
  return radii.includes(3) ? radii : 0;
}
function chartDataset(s,dates,rate,chartType,j) {
  const plottedValues = chartValuesFor(s, rate), rawValues = valuesFor(s, rate);
  const visibleValues=dates.map(x=>x.closes ? x.closes[s.id] ?? null : plottedValues[x.i]);
  const type = seriesChartType(s.id, chartType);
  const stacked=type==="bar" && contributionScope(s) && canStackContributions();
  const spanGaps = s.frequency === "Quarterly" || s.frequency === "Annual" || s.frequency==="Semiannual" || !!s.stock_closes || s.observation_schedule === "beige_book";
  const pointRadius = type==="line" ? linePointRadii(visibleValues, spanGaps) : 0;
  return {
    label: [stacked ? contributionLabel(s) : legendSeriesName(s),legendRateLabel(s,rate),s.seasonal_adjustment === "NSA" ? "NSA" : "",axisSide(s) === "right" ? "right axis" : ""].filter(Boolean).join(" · "),
    yAxisID: seriesAxis(s),
    isBls: s.source === "BLS via FRED",
    unit: isLaborView() && laborNormalized(rate,seriesAxis(s)) ? "labor_zscore" : (isActivityLevel(s) || (supportsSeriesLevels(s) && selectedSeriesRate(s,rate) === "level")) ? s.level_unit || "Index" : isIndexMeasure(s) ? "zscore" : s.measure_type==="cpi_detail" && hasSeriesRates(s) ? "percent" : s.unit || "percent",
    seriesId:s.id,economicRate:chartGenie ? selectedSeriesRate(s,rate) : undefined,
    chartLabel:typeof chartStyles==="undefined" ? undefined : chartStyles[s.id]?.chartLabel,
    type,
    ...(stacked ? {stack:"contributions"} : {}),
    order: type === "bar" ? 1 : 0,
    rawValues: dates.map(x => x.closes ? x.closes[s.id] ?? null : rawValues[x.i]),
    data: visibleValues,
    borderColor: seriesColor(s, j),
    backgroundColor: seriesColor(s, j),
    borderWidth: type === "bar" ? 0 : seriesLineStyle(s).width,
    borderDash: type === "bar" ? [] : seriesLineStyle(s).dash,
    ...(type==="line" && s.projection_base ? {segment:{borderDash:({p1DataIndex})=>
      data.dates[dates[p1DataIndex]?.i]>s.projection_base ? [6,4] : seriesLineStyle(s).dash}} : {}),
    pointRadius,
    pointHoverRadius: pointRadius,
    skipNull: false,
    ...barWidthOptions(typeof chartStyles==="undefined" ? undefined : chartStyles[s.id]?.barWidth),
    categoryPercentage: .9,
    pointHitRadius: 12,
    tension: 0,
    spanGaps,
  };
}
function chartDatasets(items,dates,rate,chartType) {
  const datasets=items.map((series,index)=>chartDataset(series,dates,rate,chartType,index));
  // Rank the visible PCE/CPI bars once per view. Keep colors tied to the original
  // series and leave totals, overlays and explicit stack orders in their slots.
  const parts=items.filter((_,i)=>datasets[i].stack==="contributions");
  if (!inflationCategoryStack(parts) || (contributionStack?.manualOrder && contributionStack.key===contributionStackKey(parts)))
    return datasets;
  const ranked=datasets.filter(d=>d.stack==="contributions").map(dataset=>{
    const values=dataset.data.filter(Number.isFinite);
    const mean=values.length ? values.reduce((sum,v)=>sum+v,0)/values.length : -Infinity;
    return {dataset,mean};
  }).sort((a,b)=>b.mean-a.mean);
  let position=0;
  return datasets.map(d=>d.stack==="contributions" ? ranked[position++].dataset : d);
}
function tooltipSeriesName(s) {
  const names={stl_price_pressures:"Price pressures · St. Louis Fed",cyclical_pce:"Cyclical core PCE · SF Fed",acyclical_pce:"Acyclical core PCE · SF Fed",sticky_cpi:"Sticky CPI · Atlanta Fed",flexible_cpi:"Flexible CPI · Atlanta Fed",core_sticky_cpi:"Core sticky CPI · Atlanta Fed",core_flexible_cpi:"Core flexible CPI · Atlanta Fed",vacancy_unemployment:"V/U",unrate:"Unemployment",real_pce:"Real PCE",real_retail:"Real retail sales",real_business:"Real nonresidential fixed investment",real_intellectual:"Real IP investment",pce_nonhousing_services:"PCE services ex housing/energy",cpi_oer:"CPI owners’ rent",gscpi:"GSCPI",shortage:"Caldara et al. shortages",shortage_labor:"Caldara et al. labor shortages",bbscdi:"Beige Book disruptions",scb_sentiment:"Beige Book bottlenecks",eciwag:"ECI wages · Private",ecicom:"ECI compensation · Private",ces0500000003:"Hourly pay · Private",wgt_data_overall_overall:"Atlanta wage tracker"};
  return names[s.id] || displaySeriesName(s)
    .replace(/Capacity utilization/gi,"Capacity use")
    .replace(/Average hourly earnings/gi,"Hourly pay").replace(/Average weekly earnings/gi,"Weekly pay")
    .replace(/Nonfarm business sector/gi,"Nonfarm business").replace(/Private industry/gi,"Private")
    .replace(/State & local government/gi,"State/local govt").replace(/Production & nonsupervisory/gi,"Production/nonsup.")
    .replace(/expenditure share/gi,"weighted share").replace(/-year ahead/gi,"y ahead");
}
function chartTooltipEntry(c,rate) {
  if (c.dataset.isAnalysis) return {name:c.dataset.label,reading:formatAnalysisValue(c.raw)};
  const s=data.series.find(s=>s.id===c.dataset.seriesId);
  const raw=c.dataset.rawValues?.[c.dataIndex] ?? c.raw;
  let value=isLaborView() ? (laborNormalized(rate,c.dataset.yAxisID) ? format(c.raw)+" SD · " : "")+laborDisplay(s,raw,rate)
    : s.dashboardOrigin==="Labor Market" ? laborDisplay(s,raw,rate)
    : s.measure_type==="published_finance" || s.measure_type==="pce_detail" && !hasSeriesRates(s) ? displayValue(s,raw)
    : c.dataset.unit === "zscore" ? format(c.raw)+" SD · index "+format(raw)
    : c.dataset.unit === "share" ? raw==null ? "—" : raw.toFixed(3)+" share"
    : isActivityLevel(s) ? raw==null ? "—" : format(raw)+" "+
      (activityLevelUnits(s)==="housing units" ? /SAAR$/.test(s.level_unit) ? "k units (SAAR)" : "k units (SA)"
        : s.level_unit.replace(/^Millions of /,"mn ").replace(/^Billions of /,"bn ").replace(/dollars/,"$"))
    : s.measure_type === "activity_level" ? displayValue(s,raw)
    : c.dataset.unit === "billions" ? raw==null ? "—" : format(raw)+" bn"
    : c.raw==null ? "—" : format(c.raw)+(c.dataset.unit === "pp" ? " pp" : "%");
  value=value.replace(/ thousand/g,"k").replace(/ persons/g,"").replace(/ weeks/g," wk").replace(/ hours/g," h");
  const rateName={year:"y/y",monthly:"m/m",annualized:"1m ann.",three:s.frequency === "Quarterly" ? "q/q ann." : "3m ann.",six:s.frequency === "Quarterly" ? "2q ann." : "6m ann."}[selectedSeriesRate(s,rate)];
  const monthlyNowcast=s.id==="headline_pce_nowcast" && Number.isFinite(raw)
    ? " ("+format(100*Math.expm1(Math.log1p(raw/100)/12))+"% m/m)" : "";
  const reading=value+monthlyNowcast+(hasSeriesRates(s) && rateName ? " · "+rateName : "");
  return {name:tooltipSeriesName(s),reading};
}
function chartTooltipLines(c,rate,width=window.innerWidth) {
  let {name,reading}=chartTooltipEntry(c,rate);
  if (c.dataset.isAnalysis) return name + ": " + reading;
  const limit=width<=640 ? Math.max(24,Math.min(30,Math.floor((width-80)/9))) : 46;
  if((name+": "+reading).length<=limit) return [name+": "+reading];
  if(name.length>limit) {
    const left=Math.floor((limit-1)/2),right=limit-1-left;
    name=name.slice(0,left).trimEnd()+"…"+name.slice(-right).trimStart();
  }
  return [name,reading];
}
function showGenieTooltip({chart,tooltip}) {
  const card=$("chart-tooltip");
  if (!tooltip.opacity || !tooltip.dataPoints?.length) {
    card.hidden=true;
    return;
  }
  const title=document.createElement("strong");
  title.className="chart-tooltip-date";
  title.textContent=chartDateLabel(tooltip.dataPoints[0].label);
  const rate=$("rate").value;
  const rows=tooltip.dataPoints.map(point=>{
    const {name,reading}=chartTooltipEntry(point,rate);
    const row=document.createElement("div");
    row.className="chart-tooltip-row";
    const swatch=document.createElement("span");
    swatch.className="chart-tooltip-swatch";
    swatch.style.backgroundColor=Array.isArray(point.dataset.backgroundColor)
      ? point.dataset.backgroundColor[point.dataIndex] : point.dataset.borderColor || point.dataset.backgroundColor;
    const label=document.createElement("span");
    label.textContent=name;
    const value=document.createElement("span");
    value.className="chart-tooltip-value";
    value.textContent=reading;
    row.append(swatch,label,value);
    return row;
  });
  card.replaceChildren(title,...rows);
  card.hidden=false;
  card.classList.toggle("chart-tooltip-scrollable",card.scrollHeight>card.clientHeight);
  const canvas=chart.canvas.getBoundingClientRect();
  const x=canvas.left+tooltip.caretX, y=canvas.top+tooltip.caretY;
  const gap=10, edge=8;
  const viewport=document.documentElement;
  const left=x+gap+card.offsetWidth<=viewport.clientWidth-edge ? x+gap : x-gap-card.offsetWidth;
  const top=y+gap+card.offsetHeight<=viewport.clientHeight-edge ? y+gap : y-gap-card.offsetHeight;
  card.style.left=Math.max(edge,Math.min(viewport.clientWidth-edge-card.offsetWidth,left))+"px";
  card.style.top=Math.max(edge,Math.min(viewport.clientHeight-edge-card.offsetHeight,top))+"px";
}
const genieTooltipInteraction={
  id:"genieTooltipInteraction",
  beforeEvent(_chart,{event}) {
    if (event.type==="mouseout" && $("chart-tooltip").contains(event.native?.relatedTarget)) return false;
  },
};
if (typeof chartGenie!=="undefined" && chartGenie) {
  const card=$("chart-tooltip");
  card.addEventListener("pointerleave",event=>{
    if (event.pointerType!=="touch" && event.relatedTarget!==$("chart")) card.hidden=true;
  });
  document.addEventListener("pointerdown",event=>{
    if (event.target!==$("chart") && !card.contains(event.target)) card.hidden=true;
  });
  window.addEventListener("scroll",()=>{card.hidden=true;},{passive:true});
}
function seriesAtChartClick(chart, event) {
  const target=dataset=>dataset.isAnalysis ? dataset.analysisIndex : dataset.seriesId;
  const visible=chart.getSortedVisibleDatasetMetas();
  let closestLine;
  let distance=8;
  for (const meta of visible) {
    if (meta.type !== "line") continue;
    const dataset = chart.data.datasets[meta.index];
    let previous;
    for (const point of meta.data) {
      if (point.skip || !Number.isFinite(point.y)) {
        if (!dataset.spanGaps) previous = undefined;
        continue;
      }
      const start = previous || point;
      previous = point;
      if (event.x < start.x - distance || event.x > point.x + distance) continue;
      const dx = point.x - start.x, dy = point.y - start.y;
      const lengthSquared = dx * dx + dy * dy;
      const fraction = lengthSquared ? Math.max(0, Math.min(1,
        ((event.x - start.x) * dx + (event.y - start.y) * dy) / lengthSquared)) : 0;
      const gap = Math.hypot(event.x - start.x - fraction * dx, event.y - start.y - fraction * dy);
      if (gap < distance) {
        distance = gap;
        closestLine = target(dataset);
      }
    }
  }
  if (distance<=4) return closestLine;

  for (const meta of visible) {
    if (meta.type!=="bar") continue;
    // Use the drawn rectangle so a click inside a stacked or narrow bar
    // resolves to that dataset instead of a nearby tooltip point.
    const bar=meta.data.find(element=>Number.isFinite(element.y) && element.y!==element.base &&
      element.inRange(event.x,event.y,false));
    if (bar) return target(chart.data.datasets[meta.index]);
  }
  return closestLine;
}
function hitsChartGridline(instance,{x,y}) {
  if (chartText.hideGridlines) return false;
  const scale=instance.scales.y, area=instance.chartArea;
  if (!scale?.options.display || x<area.left || x>area.right || y<area.top || y>area.bottom) return false;
  return scale.ticks.some((tick,i)=>tick.value!==0 && Math.abs(y-scale.getPixelForTick(i))<=4);
}
function hitsAxisTick(ctx,scale,x,y) {
  if (!scale?.options.ticks?.display || y<scale.top-4 || y>scale.bottom+4) return false;
  ctx.save();
  const hit=scale.getLabelItems().some(({label,font,textOffset,options})=>{
    const [labelX,labelY]=options.translation;
    const dx=x-labelX,dy=y-labelY,rotation=options.rotation || 0;
    const along=dx*Math.cos(rotation)+dy*Math.sin(rotation);
    const across=dy*Math.cos(rotation)-dx*Math.sin(rotation);
    ctx.font=font.string;
    return [label].flat().some((line,i)=>{
      const width=ctx.measureText(line).width;
      if (!width || Math.abs(across-textOffset-i*font.lineHeight)>font.lineHeight/2+4) return false;
      const left=options.textAlign==="right" ? -width : options.textAlign==="left" ? 0 : -width/2;
      return along>=left-4 && along<=left+width+4;
    });
  });
  ctx.restore();
  return hit;
}
function setValueTickSize(scale,size) {
  scale.ticks={...scale.ticks,font:{...scale.ticks?.font,size}};
}
function applyAxisTickSizes(scales,view,factor=1,defaultSize) {
  for (const [id,scale] of Object.entries(scales)) {
    const limits=chartYBounds[view+":"+id];
    if(limits) Object.assign(scale,limits);
    const size=chartText.valueLabelSizes?.[view+":"+id] ?? defaultSize;
    if (size!==undefined) setValueTickSize(scale,Math.round(size*factor));
  }
  return scales;
}
function applyAuxiliaryAxisStyles(scales,view,defaultSize) {
  if (view==="path") {
    const x=scales.x;
    x.editableTitle ||= {...x.title};
    const text=chartText.extraAxisTitles?.["path:x"];
    x.title=text ? {...x.editableTitle,text,display:true} : {...x.editableTitle};
    if (chartText.hiddenAxisTitles?.["path:x"]) x.title.display=false;
  }
  const axis=scales.y;
  axis.editableTitle ||= {...axis.title};
  const title=chartText.extraAxisTitles?.[view+":y"];
  axis.title=title ? {...axis.editableTitle,display:true,text:title} : {...axis.editableTitle};
  if(chartText.hiddenAxisTitles?.[view+":y"])axis.title={...axis.title,display:false};
  return applyAxisTickSizes(scales,view,1,defaultSize);
}
function chartAxisEditTarget(instance,{x,y},view) {
  const horizontal=instance.scales.x;
  if (hitsAxisTick(instance.ctx,horizontal,x,y))
    return view ? {kind:"value",id:"x",key:view+":x"} : {kind:"date"};
  const xTitle=horizontal?.options.title;
  if ((view==="scatter" || view==="path") && xTitle?.display && y>=horizontal.top && y<=horizontal.bottom) {
    const lines=[xTitle.text].flat();
    const font=Chart.helpers.toFont(xTitle.font);
    const bottom=horizontal.bottom-Chart.helpers.toPadding(xTitle.padding).bottom;
    if (y>=bottom-lines.length*font.lineHeight-3 && y<=bottom+3) {
      instance.ctx.save();
      instance.ctx.font=font.string;
      const width=Math.max(...lines.map(line=>instance.ctx.measureText(line).width));
      instance.ctx.restore();
      if (Math.abs(x-(horizontal.left+horizontal.right)/2)<=width/2+4)
        return view==="path" ? {kind:"title",id:"path:x",auxiliaryView:view,text:lines.join(" ")} :
          {kind:"title",id:"x",key:"x",text:lines.join(" ")};
    }
  }
  const vertical=Object.values(instance.scales).filter(scale=>scale.axis==="y" && scale.options.display!==false);
  for (const scale of vertical) {
    const {position,title}=scale.options;
    if (!["left","right"].includes(position) || scale.left>=scale.right ||
        x<scale.left || x>=scale.right || y<scale.top-4 || y>scale.bottom+4) continue;
    if (hitsAxisTick(instance.ctx,scale,x,y)) return {kind:"value",id:scale.id,key:view ? view+":"+scale.id : scale.id};
    if (view==="treasury" || view==="recession")
      return {kind:"title",id:view+":"+scale.id,auxiliaryView:view,text:[title?.text || ""].flat().join(" ")};
    const primary=vertical.find(axis=>axis.options.position===position);
    return {kind:"title",id:scale.id,key:scale===primary ? (position==="left" ? "y" : "right") : null,text:[title?.text || ""].flat().join(" ")};
  }
}
const chartAxisEditPlugin={
  id:"chartAxisEdit",
  beforeEvent(instance,{event},options) {
    if (!desktopChartStyling() || event.native?.pointerType==="touch" ||
        !["mousemove","click"].includes(event.type)) return;
    const target=chartAxisEditTarget(instance,event,options.view);
    if (target) instance.canvas.style.cursor="pointer";
    else if (instance.canvas.style.cursor==="pointer") instance.canvas.style.cursor="";
    if (!target || event.type!=="click") return;
    const rect=instance.canvas.getBoundingClientRect();
    openChartEditMenu(target,{left:rect.left+event.x,bottom:rect.top+event.y},instance);
    return false;
  }
};
function scatterAxis(ref,quarterly) {
  if (ref.analysis) {
    const index=chartAnalysis.findIndex(line=>line.label===ref.analysis);
    const entry=chartAnalysis[index];
    if (!entry) return null;
    const result=deriveChartValues(entry,chartSeries(chartInputIds()),$("rate").value);
    if (!result) return null;
    const {unit}=pngAnalysisUnits(entry,{unit:entry.sourceUnit,analysisIndex:index});
    return {name:entry.label,axis:[entry.label,unit].filter(Boolean).join(" · "),unit,
      ids:entry.ids,values:new Map(result.input.dates.map((date,i)=>[date,result.values[i]]))};
  }
  const source=data.series.find(item=>item.id===ref.id);
  if (!source) return null;
  const item=quarterly ? asQuarterlySeries(source,data.dates) : source;
  const rate=ref.rate || selectedSeriesRate(item,"series");
  const values=chartValuesFor(item,rate,{divisor:1,normalized:false});
  const unit=isIndexMeasure(item) ? "std. dev." : rate==="level" ? item.level_unit
    : rate==="change" ? "thousands" : pngUnitLabel(item.measure_type==="cpi_detail" && hasSeriesRates(item) ? "percent" : item.unit || "percent");
  const name=legendSeriesName(item);
  const horizon=pngHorizon(rate,quarterly);
  const measure=[unit,horizon].filter(Boolean).join(" ");
  return {name,unit,measure,frequency:source.frequency,axis:[name,measure].filter(Boolean).join(" · "),
    ids:[source.id],stock:source.stock_closes,values:new Map(data.dates.map((date,i)=>[date,values?.[i]]))};
}
function scatterSourceId(axis) {
  if (axis.id) return axis.id;
  const line=chartAnalysis.find(entry=>entry.label===axis.analysis);
  return line?.ids?.length===1 ? line.ids[0] : undefined;
}
function scatterAxes(view) {
  return view.secondY ? [view.y,view.x,view.secondY] : [view.y,view.x];
}
function scatterQuarterly(refs) {
  return refs.some(ref=>ref.id ? data.series.some(item=>item.id===ref.id && item.frequency==="Quarterly")
    : chartAnalysis.some(line=>line.label===ref.analysis && line.quarterly));
}
function scatterModel(view,start,end) {
  const refs=scatterAxes(view);
  const quarterly=scatterQuarterly(refs);
  const [y,x,secondY]=refs.map(ref=>scatterAxis(ref,quarterly));
  if (!x || !y || (view.secondY && !secondY)) return null;
  const daily=Boolean(x.stock && y.stock && (!secondY || secondY.stock) && !quarterly);
  const horizontal=daily ? new Map(x.stock) : x.values;
  const verticals=[y,secondY].filter(Boolean);
  const plots=verticals.map((axis,index)=>{
    const vertical=daily ? new Map(axis.stock) : axis.values;
    const points=[];
    for (const [date,value] of horizontal) {
      const month=date.slice(0,7), paired=vertical.get(date);
      if (month<start || month>end || (quarterly && +month.slice(5)%3) || !Number.isFinite(value) || !Number.isFinite(paired)) continue;
      points.push({x:value,y:paired,date,label:view.labels?.[index]?.[date]});
    }
    const style=view.styles?.[index];
    return {axis,points,color:style?.color || ScatterChart.colors[index],dotColor:style?.dotColor,radius:style?.radius,
      regression:view.regression ? ScatterChart.fit(points,view.regressionDegree || 1) : null};
  });
  const points=plots.flatMap(plot=>plot.points).sort((a,b)=>a.date.localeCompare(b.date));
  const sources=[...new Set([x,...verticals].flatMap(axis=>axis.ids).map(id=>data.series.find(item=>item.id===id)?.source).filter(Boolean))];
  const first=points[0]?.date,last=points.at(-1)?.date;
  const span=first ? (first===last ? chartDateLabel(first) : chartDateLabel(first)+" – "+chartDateLabel(last)) : "";
  const annual=x.frequency==="Annual" || verticals.every(axis=>axis.frequency==="Annual");
  const cadence=annual ? "annual" : daily ? "daily" : quarterly ? "quarterly" : "monthly";
  const summary=points.length ? (secondY ? cadence[0].toUpperCase()+cadence.slice(1) : points.length.toLocaleString("en")+" paired "+cadence+" observations")+
    "  ·  "+span : "No paired observations in this date range.";
  return {x,plots,points,sources,equality:view.equality,summary:summary+(view.equality?" · Equality line (y = x)":""),title:verticals.map(axis=>axis.name).join(" and ")+" vs. "+x.name};
}
function drawScatter() {
  const controls=$("scatter-heading");
  const canvas=$("chart"), shell=canvas.parentElement;
  if (scatterView && scatterAxes(scatterView).some(ref=>ref.id && !selected.includes(ref.id) ||
      ref.analysis && !chartAnalysis.some(entry=>entry.label===ref.analysis))) scatterView=undefined;
  displayedScatter=scatterView && scatterModel(scatterView,$("start").value,$("end").value);
  controls.hidden=!displayedScatter;
  shell.classList.toggle("scatter-active",Boolean(displayedScatter));
  $("legend").hidden=Boolean(displayedScatter);
  const recessionLabel=$("recessions").closest("label");
  if (recessionLabel) recessionLabel.hidden=Boolean(displayedScatter);
  if (!displayedScatter) {
    if (chart?.config.type==="scatter") {chart.destroy();chart=undefined;}
    canvas.setAttribute("aria-label",chartCSVRestricted(chartInputIds()) ? "Selected economic series over time." :
      "Selected economic series over time. Exact chart values are available in the CSV download.");
    return false;
  }
  const model=displayedScatter, hasPoints=Boolean(model.points.length);
  $("scatter-title").textContent=chartText.title || model.title;
  $("scatter-summary").textContent=model.summary;
  $("scatter-equality").checked=Boolean(scatterView.equality);
  $("scatter-regression").checked=Boolean(scatterView.regression);
  $("scatter-regression-order").closest("label").hidden=!scatterView.regression;
  $("scatter-regression-order").value=String(scatterView.regressionDegree || 1);
  $("scatter-edit-dots").hidden=model.plots.length>1;
  const equation=$("scatter-equation");
  equation.hidden=!scatterView.regression && model.plots.length===1;
  equation.classList.toggle("scatter-series-key",model.plots.length>1);
  equation.replaceChildren(...model.plots.map((plot,index)=>{
    const row=document.createElement("div");
    if (model.plots.length>1) {
      const button=document.createElement("button");
      button.type="button";button.className="scatter-key";
      button.style.setProperty("--dot-color",plot.dotColor || plot.color);
      button.textContent=plot.axis.name+" · "+plot.points.length.toLocaleString("en");
      button.setAttribute("aria-label","Edit dots for "+plot.axis.name);
      button.onclick=()=>openScatterStyle(index);
      row.append(button);
    }
    if (scatterView.regression) {
      if (plot.regression) {
        const fit=document.createElement("span");
        fit.className="scatter-fit-label";
        fit.textContent=[plot.regression.equation,plot.regression.statistic].filter(Boolean).join("   ·   ");
        row.append(fit);
      } else {
        const degree=scatterView.regressionDegree || 1;
        row.append(degree===1 ? "Regression needs three paired observations and at least two distinct X values." :
          "Order "+degree+" regression needs at least "+(degree+1)+" distinct paired X values.");
      }
    }
    return row;
  }));
  $("empty-chart").hidden=true;
  $("chart-tooltip").hidden=true;
  $("chart-style-hint").hidden=true;
  $("chart-note").textContent="";
  $("chart-context-note").hidden=true;
  renderChartAnalysis([]);
  syncDateSlider(true);
  updateDateRangeLabel();
  updateChartDownloadControls(hasPoints,scatterInputIds(model));
  canvas.setAttribute("aria-label",(chartText.title || model.title)+". "+model.summary+". Click a dot to label it or change its style.");
  const config=ScatterChart.configuration(model,{width:shell.clientWidth});
  labeledAxes(config.options.scales,12);
  applyAxisTickSizes(config.options.scales,"scatter");
  config.plugins.unshift(chartAxisEditPlugin);
  config.options.plugins.chartAxisEdit={view:"scatter"};
  if (chart?.config.type==="scatter") {
    chart.data=config.data;
    chart.options=config.options;
    chart.update("none");
  } else {
    chart?.destroy();
    chart=new Chart(canvas,config);
  }
  return true;
}
async function showScatter(command) {
  const snapshot=data;
  if (command.pairRequired) return {error:"Name a series for each axis, such as “Scatter CPI against unemployment.”",keepChart:true};
  const named=Boolean(command.series && command.other);
  let axes, addedAxis;
  if (named) {
    const matches=[command.series,command.other,command.secondY].filter(Boolean).map(name=>findCommandSeries(name,snapshot.series));
    const error=matches.find(match=>match.error);
    if (error) return {...error,keepChart:true};
    const ids=matches.map(match=>match.series.id);
    if (new Set(ids).size!==ids.length) return {error:"Choose a different series for each scatter plot variable.",keepChart:true};
    try {await DashboardData.ensure(snapshot,ids);}
    catch {return {error:"Could not load those series.",keepChart:true};}
    if (data!==snapshot) return {error:"The data changed while loading. Try again.",keepChart:true};
    const quarterly=matches.some(match=>match.series.frequency==="Quarterly");
    axes=matches.map((match,i)=>{
      const requested=command.scatterRates?.[i] || match.rate;
      const item=quarterly ? asQuarterlySeries(match.series,snapshot.dates) : match.series;
      return {id:item.id,rate:requested ? commandRateChoice(item,requested,quarterly) : undefined,requested};
    });
    if (axes.some(axis=>axis.requested && !axis.rate))
      return {error:"One series does not publish the requested rate at this frequency.",keepChart:true};
  } else if (scatterView) {
    axes=scatterAxes(scatterView);
  } else {
    const eligible=new Set(plottedAnalysisDatasets());
    axes=(chart?.data.datasets || []).flatMap((dataset,index)=>{
      if (!chart.isDatasetVisible(index)) return [];
      // Growth datasets retain the source ID, but their values live in the analysis.
      if (eligible.has(dataset)) return [{analysis:chartAnalysis[dataset.analysisIndex].label}];
      return dataset.seriesId && !dataset.isAnalysis ? [{id:dataset.seriesId}] : [];
    });
    if (!axes.length) return {message:"Name two series for the scatter plot, such as CPI and unemployment.",
      completion:"Scatter CPI against unemployment"};
    const choiceKey="scatter-horizontal:"+JSON.stringify(axes);
    if (axes.length===1) {
      const [vertical]=axes;
      const allowed=item=>item.id!==vertical.id && !item.unavailable;
      const horizontal=snapshot.series.find(item=>item.id===commandChoiceOverrides?.get(choiceKey) && allowed(item));
      if (!horizontal) {
        const candidates=["unrate","cpi","core","effective_fed_funds","real_gdp"].flatMap(id=>
          snapshot.series.filter(item=>item.id===id && allowed(item)));
        return {error:"Only one series is plotted. Choose or enter a series for the X axis.",keepChart:true,
          candidates,choiceKey,allowCatalogChoice:true,choiceLabels:candidates.map(legendSeriesName)};
      }
      try {await DashboardData.ensure(snapshot,[horizontal.id]);}
      catch {return {error:"Could not load the X-axis series. Try again or choose another series.",keepChart:true};}
      if (data!==snapshot) return {error:"The data changed while loading. Try again.",keepChart:true};
      addedAxis=horizontal.id;
      axes.push({id:addedAxis});
    } else if (axes.length>=3) {
      const entries=axes.map((axis,index)=>({axis,item:axis.id ? snapshot.series.find(series=>series.id===axis.id)
        : {id:"scatter_analysis_"+index,name:axis.analysis,sourceId:scatterSourceId(axis)}}));
      const choose=(key,options)=>options.find(entry=>entry.item.id===commandChoiceOverrides?.get(key));
      const prompt=(message,key,options)=>{
        const candidates=options.map(entry=>entry.item);
        return {error:message,keepChart:true,candidates,choiceKey:key,choiceLabels:candidates.map(legendSeriesName)};
      };
      const horizontal=choose(choiceKey,entries);
      if (!horizontal) return prompt("Which series should go on the X axis?",choiceKey,entries);
      const remaining=entries.filter(entry=>entry!==horizontal);
      if (remaining.length===2) axes=[remaining[0].axis,horizontal.axis,remaining[1].axis];
      else {
        const verticalKey=choiceKey+":vertical:"+horizontal.item.id;
        const vertical=choose(verticalKey,remaining);
        if (!vertical) return prompt("Which series should go on the Y axis?",verticalKey,remaining);
        axes=[vertical.axis,horizontal.axis];
      }
    }
  }
  const [y,x,secondY]=axes;
  if (command.regressionDegree!==undefined && !ScatterChart.validDegree(command.regressionDegree))
    return {error:"Choose a whole-number regression order from 1 to "+ScatterChart.maxDegree+".",keepChart:true};
  const view={x,y,secondY,styles:named ? undefined : scatterView?.styles,
    regression:Boolean(command.regression),regressionDegree:command.regressionDegree};
  const oldest=snapshot.dates[0],newest=snapshot.dates.at(-1);
  const months=command.months || (Number(command.years)>0 ? Number(command.years)*12 : 0);
  const explicit=command.period || command.fullHistory || months;
  const checkDates=chartGenie && (command.period || months);
  const period=command.period ? (checkDates ? chartDisplayBounds(command.period) :
    ChartCommands.bounds([command.period[0] || oldest,command.period[1] || newest]))
    : command.fullHistory ? [oldest,newest] : [$("start").value,$("end").value];
  if (!period) return {error:"Give a valid date range for the scatter plot.",keepChart:true};
  let model=scatterModel(view,...(months || checkDates ? [oldest,newest] : period));
  let notice="";
  if ((months || checkDates) && model?.points.length) {
    const last=model.points.at(-1).date.slice(0,7);
    if (months) period.splice(0,2,snapshot.dates[Math.max(0,snapshot.dates.indexOf(last)-months+1)],last);
    if (checkDates) {
      const result=resolveChartWindow(period,scatterHistory(view,model),command.period?.map(value=>!value));
      period.splice(0,2,...result.period);
      notice=result.notice;
    }
    model=scatterModel(view,...period);
  }
  let expanded=false;
  if (!explicit && model?.plots.some(plot=>!plot.points.length)) {
    const overlap=scatterModel(view,oldest,newest);
    if (overlap?.plots.every(plot=>plot.points.length)) {
      model=overlap;
      period.splice(0,2,model.points[0].date.slice(0,7),model.points.at(-1).date.slice(0,7));
      expanded=true;
    }
  }
  if (!model?.points.length || model.plots.some(plot=>!plot.points.length))
    return {error:"There are no matching dates for one or more series in this range. Try a different date range or X-axis series.",keepChart:true};
  if (named) {
    scatterView=undefined;
    chartAnalysis.length=0;
    for (const axis of axes) if (axis.rate) chartRates[axis.id]=axis.rate;
    applySelection(axes.map(axis=>axis.id),{newChart:true});
  }
  scatterView=view;
  if (addedAxis && !selected.includes(addedAxis)) applySelection([...selected,addedAxis],{preserveDateRange:true});
  setCommandDateRange(period);
  draw();renderSources();
  return {message:"Showing "+model.title+" as a scatter plot."+
    (notice ? " "+notice : expanded ? " The date range moved to where the series overlap." : "")+
    (view.regression && model.plots.some(plot=>!plot.regression) ? " A regression is unavailable for one or more series." : "")};
}
async function addScatterSeries(command) {
  const snapshot=data,previous=scatterView;
  const match=findCommandSeries(command.series,snapshot.series);
  if(match.error)return {...match,keepChart:true};
  const id=match.series.id;
  if(scatterAxes(previous).some(axis=>axis.id===id))return {message:"That series is already on the scatter plot.",keepChart:true,keepScatter:true};
  if(previous.secondY)return {error:"This scatter already has two Y variables. Which one should the new series replace?",clarification:true,keepChart:true,
    suggestions:["Put "+match.series.name+" on the Y axis","Put "+match.series.name+" on the second Y axis"]};
  try {await DashboardData.ensure(snapshot,[id]);}
  catch {return {error:"Could not load that series.",keepChart:true};}
  if(data!==snapshot || scatterView!==previous)return {error:"The scatter changed. Try the addition again.",keepChart:true};
  const view={...previous,secondY:{id}};
  const quarterly=scatterQuarterly(scatterAxes(view));
  const item=quarterly ? asQuarterlySeries(match.series,snapshot.dates) : match.series;
  const requested=command.rate || match.rate;
  if(requested) {
    const rate=commandRateChoice(item,requested,quarterly);
    if(!rate)return {error:"That series does not publish the requested rate.",keepChart:true};
    view.secondY={id,rate,requested};
  }
  const model=scatterModel(view,$("start").value,$("end").value);
  if(!model?.plots.every(plot=>plot.points.length))return {error:"The added series has no matching observations in this range.",keepChart:true};
  scatterView=view;
  applySelection([...new Set([...selected,id])],{preserveDateRange:true});
  draw();renderSources();
  return {message:"Added "+legendSeriesName(match.series)+" as a second Y variable.",keepChart:true,keepScatter:true};
}
async function setScatterAxis(command) {
  if (!scatterView) return {error:"Open a scatter plot before changing its X axis.",keepChart:true};
  const snapshot=data, previous=scatterView;
  const axes=scatterAxes(previous);
  let key=command.axis || "x";
  if (command.from) {
    const source=findCommandSeries(command.from,snapshot.series.filter(item=>axes.some(ref=>ref.id===item.id)));
    const idx=axes.findIndex(ref=>ref.analysis ? commandSeriesKey(ref.analysis)===commandSeriesKey(command.from) : ref.id===source.series?.id);
    if (idx<0) return {error:"Specify the axis to replace, such as “change the Y axis to core CPI”.",keepChart:true};
    key=["y","x","secondY"][idx];
  }
  const slot={y:0,x:1,secondY:2}[key], axisName={x:"X",y:"Y",secondY:"second Y"}[key];
  if (!axes[slot]) return {error:"This scatter has one Y series.",keepChart:true};
  if (!command.series) {
    const choiceKey="scatter-replace:"+key;
    const picked=commandChoiceOverrides?.get(choiceKey);
    if (!picked) return {error:"Which series should go on the "+axisName+" axis?",keepChart:true,choiceKey,allowCatalogChoice:true,
      candidates:snapshot.series.filter(item=>["cpi","core","unrate","real_gdp","effective_fed_funds"].includes(item.id) && item.id!==axes[slot].id)};
    command={...command,series:"["+picked+"]"};
  }
  const analysis=axes.find(ref=>ref.analysis && commandSeriesKey(ref.analysis)===commandSeriesKey(command.series));
  let name=command.series;
  if (!analysis && command.action==="scatterAxisEdit") {
    const lookupKey="scatter-axis-series:"+commandSeriesKey(name);
    const choice=commandChoiceOverrides?.get(lookupKey);
    if (choice) name="["+choice+"]";
    else {
      const parsed=await interpretChartGenie("plot "+name).catch(()=>null);
      if (data!==snapshot || scatterView!==previous) return {error:"The scatter changed. Try the edit again.",keepChart:true};
      if (parsed?.action==="catalogSeriesChoice") return {error:parsed.reason || "Which series?",keepChart:true,
        choiceKey:lookupKey,candidates:snapshot.series.filter(s=>parsed.candidates.includes(s.id))};
      if (parsed?.action==="range" && /^\[[\w-]+\]$/.test(parsed.series)) {
        name=parsed.series;
        command={...command,rate:command.rate || parsed.rate};
      }
    }
  }
  const match=analysis ? null : findCommandSeries(name,snapshot.series);
  if (match?.error) return {...match,keepChart:true};
  const id=match?.series.id;
  let existing=axes.findIndex(ref=>analysis ? ref===analysis : ref.id===id);
  if (existing<0 && id && !command.rate) {
    const choices=axes.filter(ref=>scatterSourceId(ref)===id);
    if (choices.length===1) existing=axes.indexOf(choices[0]);
  }
  const replacement=existing<0 ? {id} : {...axes[existing]};
  const oldAxis=axes[slot];
  axes[slot]=replacement;
  if (existing>=0 && existing!==slot) axes[existing]=oldAxis;
  const requested=command.rate || match?.rate;
  if (requested && match) {
    const quarterly=scatterQuarterly(axes);
    const item=quarterly ? asQuarterlySeries(match.series,snapshot.dates) : match.series;
    replacement.rate=commandRateChoice(item,requested,quarterly);
    if (!replacement.rate) return {error:"That series does not publish the requested rate at this frequency.",keepChart:true};
  }
  if (existing===slot && replacement.rate===oldAxis.rate) return {message:"That series is already on the "+axisName+" axis."};
  if (existing<0) {
    try {await DashboardData.ensure(snapshot,[id]);}
    catch {return {error:"Could not load that series.",keepChart:true};}
    if (data!==snapshot || scatterView!==previous)
      return {error:"The chart changed while loading the series. Try again.",keepChart:true};
  }
  const [y,x,secondY]=axes;
  const view={...previous,x,y,secondY};
  const model=scatterModel(view,$("start").value,$("end").value);
  const minimum=command.swap ? 1 : 2;
  if (!model || model.plots.some(plot=>plot.points.length<minimum))
    return {error:command.swap ? "The swapped axes have no paired observations for one or more series in this date range." :
      "That change leaves fewer than two paired observations for a series in this date range.",keepChart:true};
  scatterView=view;
  if (existing<0) {
    const keepOld=chartAnalysis.some(entry=>entry.ids?.includes(oldAxis.id));
    const next=keepOld ? selected : selected.filter(seriesId=>seriesId!==oldAxis.id);
    applySelection([...new Set([...next,id])],{preserveDateRange:true});
  } else {draw();renderSources();}
  return {message:"Put "+(slot===1?model.x:model.plots[slot===0?0:1].axis).name+" on the "+axisName+" axis."};
}
function swapScatterAxes() {
  if (!scatterView) return {error:"Open a scatter plot to swap its X and Y axes.",keepChart:true};
  let vertical=scatterView.y;
  if (scatterView.secondY) {
    const axes=[vertical,scatterView.secondY];
    const key="swap-scatter-axes:"+JSON.stringify(axes);
    const candidates=axes.map((axis,i)=>axis.id ? data.series.find(s=>s.id===axis.id) :
      {id:"scatter_analysis_"+i,name:axis.analysis});
    const index=candidates.findIndex(s=>s.id===commandChoiceOverrides?.get(key));
    if (index<0) return {error:"Which Y series should swap with the X axis?",keepChart:true,
      choiceKey:key,candidates,choiceLabels:candidates.map(legendSeriesName)};
    vertical=axes[index];
  }
  return setScatterAxis({series:vertical.analysis || "["+vertical.id+"]",swap:true});
}
function setScatterRegression(enabled,degree=enabled ? 1 : scatterView?.regressionDegree) {
  if (!scatterView) return {error:"Open a scatter plot before adding a regression.",keepChart:true};
  if (enabled && !ScatterChart.validDegree(degree))
    return {error:"Choose a whole-number regression order from 1 to "+ScatterChart.maxDegree+".",keepChart:true};
  scatterView={...scatterView,regression:enabled,regressionDegree:degree};
  draw();
  return {message:enabled ? displayedScatter?.plots.some(plot=>plot.regression) ? "Showing the regression line and equation."
    : "The paired observations do not support a regression." : "Hid the regression line and equation."};
}
function exitScatter() {
  if (!scatterView) return {message:"Showing the time series."};
  scatterView=undefined;
  draw();
  return {message:"Showing the same series over time."};
}
function initScatterControls() {
  $("chart").addEventListener("click",event=>{
    if (!displayedScatter || chart?.config.type!=="scatter") return;
    const position=Chart.helpers.getRelativePosition(event,chart);
    let closest, distance=Infinity;
    chart.data.datasets.forEach((dataset,index)=>{
      if (dataset.scatterIndex===undefined) return;
      for (const [i,point] of chart.getDatasetMeta(index).data.entries()) {
        if (!point.inRange(position.x,position.y,false)) continue;
        const gap=Math.hypot(position.x-point.x,position.y-point.y);
        if (gap<distance) { closest={index:dataset.scatterIndex,date:dataset.data[i].date};distance=gap; }
      }
    });
    if (closest!==undefined) openScatterStyle(closest.index,closest.date);
  });
  $("scatter-edit-dots").onclick=()=>openScatterStyle(0);
  $("scatter-style-cancel").onclick=()=>$("scatter-style").close();
  $("scatter-equality").onchange=event=>{
    const before=captureChartEdit();
    scatterView={...scatterView,equality:event.target.checked};
    draw();rememberChartEdit(before);
  };
  const order=$("scatter-regression-order");
  order.replaceChildren(...Array.from({length:ScatterChart.maxDegree},(_,i)=>new Option(String(i+1),String(i+1))));
  order.onchange=()=>{
    const before=captureChartEdit();
    setScatterRegression(true,Number(order.value));
    rememberChartEdit(before);
  };
  $("scatter-regression").onchange=event=>{
    const before=captureChartEdit();
    setScatterRegression(event.target.checked,Number(order.value));
    rememberChartEdit(before);
  };
  $("scatter-exit").onclick=()=>{
    const before=captureChartEdit();
    exitScatter();
    rememberChartEdit(before);
  };
}
function updateScatterLabel(index,date,text) {
  const labels={...scatterView.labels};
  const dates={...labels[index]};
  if (text) dates[date]=text;
  else delete dates[date];
  labels[index]=dates;
  scatterView={...scatterView,labels};
}
function labelScatterPoint(command) {
  if (!displayedScatter) return {error:"Open a scatter plot to label a point.",keepChart:true};
  if (command.pick) return {message:"Click the dot, enter its point label, and choose Apply.",keepChart:true};
  const points=ScatterLabels.matches(displayedScatter.plots,command.point);
  if (!points.length) return {error:"No visible dot matches. Try its plotted date or click the dot.",keepChart:true};
  if (points.length>1) return {error:"Several dots match. Click the one you want and enter its point label.",keepChart:true};
  const {index,date}=points[0];
  const label=command.remove ? "" : command.label || date;
  if (label.length>100) return {error:"Use up to 100 characters for a point label.",keepChart:true};
  updateScatterLabel(index,date,label);
  draw();
  return {message:label ? "Labeled "+date+" as “"+label+"”." : "Cleared the label for "+date+".",keepChart:true};
}
function openScatterStyle(index,date) {
  const plot=displayedScatter?.plots[index];
  if (!plot) return;
  const dialog=$("scatter-style");
  $("scatter-style-title").textContent=date ? plot.axis.name+" · "+chartDateLabel(date) : plot.axis.name;
  const label=$("scatter-dot-label");
  label.hidden=label.labels[0].hidden=!date;
  $("scatter-dot-label-help").hidden=Boolean(date);
  label.value=scatterView.labels?.[index]?.[date] || "";
  const defaultColor=plot.dotColor || plot.color, defaultSize=plot.radius || 4;
  $("scatter-dot-color").value=defaultColor;
  $("scatter-dot-size").value=defaultSize;
  $("scatter-style-form").onsubmit=event=>{
    event.preventDefault();
    const before=captureChartEdit();
    const styles=[...(scatterView.styles || [])];
    if (date) updateScatterLabel(index,date,label.value.trim());
    const color=$("scatter-dot-color").value, radius=Number($("scatter-dot-size").value);
    if (color!==defaultColor || radius!==defaultSize) {
      styles[index]={...styles[index],...(radius!==defaultSize ? {radius} : {}),
        ...(color!==defaultColor ? {color,dotColor:undefined} : {})};
      scatterView={...scatterView,styles};
    }
    dialog.close();
    draw();
    rememberChartEdit(before);
  };
  dialog.showModal();
  if (date) label.focus();
}
function oilMonthControls(model) {
  const host=document.createElement("span");
  host.id="oil-months";
  const dates=model.curves.map(c=>c.asOf);
  const change=async oilDates=>{
    const before=captureChartEdit();
    host.inert=true;
    try {
      const reply=await executeBriefing({kind:"oilCurve",oilDates},briefingView.engine);
      if (!reply.error) rememberChartEdit(before);
      else host.querySelectorAll("select").forEach((select,i)=>select.value=dates[i]);
      document.querySelector(".chart-commands .command-result").textContent=reply.error || reply.message;
    } finally {host.inert=false;}
  };
  for (const [i,c] of model.curves.entries()) {
    const item=document.createElement("span"), menu=document.createElement("select");
    menu.setAttribute("aria-label","WTI price month "+(i+1));
    menu.style.borderLeft="4px solid "+c.color;
    for (const day of model.available) {
      const option=new Option(new Date(day+"T00:00:00Z").toLocaleDateString("en-US",
        {year:"numeric",month:"short",timeZone:"UTC"}),day);
      option.disabled=day!==c.asOf && dates.includes(day);
      menu.add(option);
    }
    menu.value=c.asOf;
    menu.onchange=()=>change(dates.map((d,j)=>i===j?menu.value:d));
    item.append(menu);
    if (dates.length>1) {
      const remove=document.createElement("button");
      remove.type="button";remove.textContent="×";
      remove.setAttribute("aria-label","Remove "+c.through);
      remove.onclick=()=>change(dates.filter((_,j)=>i!==j));
      item.append(remove);
    }
    host.append(item);
  }
  if (dates.length<Math.min(model.limit,model.available.length)) {
    const add=document.createElement("button");
    add.type="button";add.textContent="+ Add month";
    add.onclick=()=>change([...dates,model.available.find(d=>!dates.includes(d))]);
    host.append(add);
  }
  return host;
}

function configurePresetBars(config,interactive) {
  const bars=config.data.datasets.filter(d=>(d.type || config.type)==="bar");
  if (!bars.length) return;
  const width=chartText.presetBarWidth;
  if (width!=null) for (const bar of bars) {
    // Forecast bars have explicit pixel widths so they stay over their dates.
    const thickness=bar.barThickness;
    if (typeof thickness==="function") bar.barThickness=ctx=>Math.max(1,thickness(ctx)*width/.9);
    else {
      bar.barPercentage=width;
      if (Number.isFinite(bar.maxBarThickness)) bar.maxBarThickness*=width/.9;
    }
  }
  if (!interactive) return;
  config.options.onClick=(event,_,instance)=>{
    if (!barAtClick(instance,event)) return;
    const rect=instance.canvas.getBoundingClientRect();
    openChartStyle({preset:true},{left:rect.left+event.x,bottom:rect.top+event.y},true);
  };
}
function barAtClick(instance,event) {
  for (const meta of instance.getSortedVisibleDatasetMetas()) {
    if (meta.type!=="bar") continue;
    const dataset=instance.data.datasets[meta.index];
    if (meta.data.some((bar,i)=>Number.isFinite(dataset.data[i]) && bar.y!==bar.base &&
        bar.inRange(event.x,event.y,false))) return dataset;
  }
}
function drawBriefing() {
  const header=$("briefing-heading");
  if (!header) return false;
  header.hidden=!briefingView;
  const trend=$("trend-category");
  if (trend) updateTrendMenu(trend);
  const outlook=briefingView?.model.kind==="spfOutlook";
  const difference=Boolean(briefingView?.model.difference);
  $("spf-outlook-source").hidden=!outlook || briefingView.model.sourceKey!=="spf" || difference;
  $("recessions").closest("label").hidden=difference;
  $("chart").parentElement.classList.toggle("spf-outlook",outlook);
  const presets=document.querySelector(".presets");
  if (presets) presets.hidden=Boolean(briefingView);
  if (!briefingView) {
    if (chart?.options?.plugins?.briefingLabels) {chart.destroy();chart=undefined;}
    return false;
  }
  const {model,engine}=briefingView;
  if (outlook) model.showRecessions=$("recessions").checked;
  $("briefing-title").style.color=chartText.sfFed?SFFedFormat.heading:"";
  $("briefing-title").textContent=chartText.sfFed ? chartTitle() : chartText.title || model.title;
  $("briefing-subtitle").textContent=model.subtitle;
  if (model.kind==="oilCurve") {
    const link=document.createElement("a");
    const c=model.curves[0],latest=model.curves.length===1 && c.asOf===model.available[0];
    const archive="https://www.eia.gov/outlooks/steo/";
    link.href=latest?archive+"xls/Fig1.xlsx":model.curves.length>1?archive+"outlook.php":
      c.capture?"https://web.archive.org/web/"+c.capture+"id_/"+archive+"xls/"+c.workbook+".xlsx":
      archive+"archives/"+c.through.slice(0,3).toLowerCase()+c.asOf.slice(2,4)+".pdf"+(c.page?"#page="+c.page:"");
    link.textContent=latest?"EIA · NYMEX settlements (XLSX)":model.curves.length===1 && c.capture?"EIA archive (XLSX)":"EIA archive";
    $("briefing-subtitle").append(" · ",link,oilMonthControls(model));
  }
  $("briefing-exit").onclick=()=>{briefingView=undefined;draw();renderSources();};
  $("scatter-heading").hidden=true;
  $("chart").parentElement.classList.remove("scatter-active");
  $("chart-style-hint").hidden=true;
  $("recessions").closest("label").hidden=model.kind==="unemploymentHistogram";
  $("legend").hidden=true;
  $("date-slider").hidden=true;
  $("empty-chart").hidden=true;
  $("chart-tooltip").hidden=true;
  $("chart-note").textContent=model.note+" Source: "+model.source+".";
  $("chart-context-note").hidden=true;
  updateChartDownloadControls(true,[]);
  const canvas=$("chart");
  canvas.setAttribute("aria-label",(chartText.title || model.title)+". "+model.subtitle+". Values are available in the CSV download.");
  chart?.destroy();
  chart=engine.mount(canvas,model,drawBriefing,(target,config)=>{
    labeledAxes(config.options.scales,12);
    applyAxisTickSizes(config.options.scales,"briefing");
    config.plugins.unshift(chartAxisEditPlugin);
    config.options.plugins.chartAxisEdit={view:"briefing"};
    configurePresetBars(config,true);
    if (chartText.sfFed) SFFedFormat.apply(config,{briefing:model});
    return new Chart(target,config);
  });
  return true;
}
async function executeBriefing(command,engine,{newChart=false}={}) {
  if (command.kind==="exit") {
    if (!briefingView) return {error:"There is no briefing chart open.",keepChart:true};
    briefingView=undefined;draw();renderSources();
    return {message:"Returned to the time series."};
  }
  const snapshot=data;
  try {
    if (command.error) return {error:command.error,keepChart:true,clarification:true};
    const references=command.kind==="spfOutlook" ? engine.referenceIds(command) : [];
    const source=command.kind==="oilCurve"?"wti-futures":command.kind==="components" && command.family==="cpi"?"briefing-cpi-weights":command.kind==="labor"?"briefing-labor":"";
    const [,extra]=await Promise.all([
      DashboardData.ensure(snapshot,[...engine.seriesIds(command),...references]),
      source ? presetFile(source) : null
    ]);
    if (snapshot!==data) return {error:"The data just updated. Try the chart again.",keepChart:true};
    const model=engine.makeModel(command,snapshot,extra,date=>Boolean(snapshot.recessions?.periods.some(p=>p.start<=date&&date<p.end)));
    scatterView=undefined;displayedScatter=undefined;
    if (treasuryCurveQuery || recessionQuery) showPrimaryChart(false);
    if (command.kind==="headline" || command.kind==="spfOutlook") {
      const ids=engine.seriesIds(command);
      if ((newChart || ids.join()!==selected.join()) && !await changeSelection(ids,{newChart,deferRender:true}))
        throw Error("Could not load those series.");
    } else if (newChart) clearCustomChartText();
    briefingView={model,engine,command};
    draw();
    if (command.kind==="spfOutlook" || command.kind==="headline") renderSources();
    if (command.kind==="oilCurve")
      return {message:"WTI futures · Five-day averages ending "+model.curves.map(c=>c.through).join(" · ")+".",keepChart:true};
    const reading=model.sourceKey && model.sourceKey!=="spf" ? model.barTitle : model.date;
    return {message:model.title+" · "+reading+".",keepChart:true};
  } catch(error) {return {error:error.message,keepChart:true};}
}
const seriesLabelInteractions=new WeakMap();
function seriesLabelHit(boxes,x,y) {
  return boxes.findLast(box=>x>=box.x-3 && x<=box.right+3 && y>=box.y-3 && y<=box.bottom+3);
}

function enableSeriesLabelDragging(instance) {
  const {canvas}=instance, events=new AbortController();
  const state={events,boxes:[],drag:null,suppressClick:false};
  seriesLabelInteractions.set(instance,state);
  const listen=(name,listener)=>canvas.addEventListener(name,listener,{signal:events.signal});
  const point=event=>{
    const bounds=canvas.getBoundingClientRect();
    return [(event.clientX-bounds.left)*instance.width/bounds.width,(event.clientY-bounds.top)*instance.height/bounds.height];
  };
  listen("pointerdown",event=>{
    cancelDrag();
    state.suppressClick=false;
    if (event.pointerType==="touch" || event.button!==0 || !desktopChartStyling()) return;
    const [x,y]=point(event), label=seriesLabelHit(state.boxes,x,y);
    if (!label) return;
    state.drag={key:label.key,label,offsetX:x-label.x,offsetY:y-label.y,startX:x,startY:y,pointer:event.pointerId};
    state.suppressClick=true;
    canvas.setPointerCapture(event.pointerId);
    canvas.style.cursor="grabbing";
    if (chartGenie) $("chart-tooltip").hidden=true;
    event.preventDefault();
  });
  listen("pointermove",event=>{
    if (event.pointerType==="touch") return;
    if (state.drag?.pointer===event.pointerId && !(event.buttons & 1)) cancelDrag();
    const [x,y]=point(event), drag=state.drag;
    if (!drag) {
      const label=desktopChartStyling() && seriesLabelHit(state.boxes,x,y);
      canvas.style.cursor=label ? "grab" : "";
      if (label && chartGenie) $("chart-tooltip").hidden=true;
      return;
    }
    if (drag.pointer!==event.pointerId || (!drag.position && Math.hypot(x-drag.startX,y-drag.startY)<3)) return;
    const {top,bottom,left,right}=instance.chartArea;
    drag.position=[(x-drag.offsetX-left)/(right-left),(y-drag.offsetY-top)/(bottom-top)]
      .map(value=>Math.min(1,Math.max(0,value)));
    instance.draw();
  });
  function finish(event,commit) {
    const drag=state.drag;
    if (!drag || drag.pointer!==event.pointerId) return;
    state.drag=null;
    canvas.style.cursor="";
    if (commit && drag.position && chartText.seriesLabels==="direct") {
      const before=captureChartEdit();
      (chartText.seriesLabelPositions ||= {})[drag.key]=drag.position;
      rememberChartEdit(before);
      rememberViewPreferences();
    }
    instance.draw();
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    if (commit && !drag.position && chartText.seriesLabels==="direct") {
      const bounds=canvas.getBoundingClientRect();
      const {key,text,x,bottom}=drag.label;
      openChartEditMenu({kind:"seriesLabel",key,text},{
        left:bounds.left+x*bounds.width/instance.width,
        bottom:bounds.top+bottom*bounds.height/instance.height
      },instance);
    }
  }
  function cancelDrag() {
    if (state.drag) finish({pointerId:state.drag.pointer},false);
    state.suppressClick=false;
  }
  listen("pointerup",event=>finish(event,true));
  listen("pointercancel",event=>finish(event,false));
  listen("lostpointercapture",event=>finish(event,false));
  listen("pointerleave",()=>{if (!state.drag) canvas.style.cursor="";});
  window.addEventListener("blur",cancelDrag,{signal:events.signal});
  document.addEventListener("visibilitychange",()=>{
    if (document.hidden) cancelDrag();
  },{signal:events.signal});
}

function stackLabelSpace(ctx,datasets,size) {
  if (chartText.seriesLabels!=="direct" || chartText.sfFed ||
      !datasets.some(d=>d.stack==="contributions") || datasets.some(d=>d.yAxisID==="right")) return 0;
  ctx.save();
  ctx.font="600 "+size+"px Source Sans, sans-serif";
  const width=Math.max(...datasets.map(d=>ctx.measureText(
    chartText.seriesLabelText?.["series:"+d.seriesId] || d.directLabel || d.label).width));
  ctx.restore();
  return Math.ceil(Math.min(width,size*10)+size*2);
}
const directSeriesLabelsPlugin={
  id:"directSeriesLabels",
  afterInit(instance,_,options) {
    if (options.interactive) enableSeriesLabelDragging(instance);
  },
  beforeDestroy(instance) {
    const state=seriesLabelInteractions.get(instance);
    if (!state) return;
    state.events.abort();
    instance.canvas.style.cursor="";
  },
  beforeEvent(instance,{event}) {
    const state=seriesLabelInteractions.get(instance);
    if (state && (state.drag || (event.type==="click" && state.suppressClick) ||
        (event.native?.pointerType!=="touch" && desktopChartStyling() && seriesLabelHit(state.boxes,event.x,event.y)))) return false;
  },
  afterDatasetsDraw(instance,_,options) {
    const state=seriesLabelInteractions.get(instance);
    if (state) state.boxes=[];
    if (!options.enabled) return;
    const {ctx,chartArea:{top,bottom,right,left}}=instance;
    const usePositions=options.fontSize || (state && desktopChartStyling());
    const labels=instance.data.datasets.flatMap((dataset,index)=>{
      if (!instance.isDatasetVisible(index)) return [];
      const points=instance.getDatasetMeta(index).data;
      const i=dataset.data.findLastIndex((v,i)=>Number.isFinite(v) && points[i] && points[i].x>=left && points[i].x<=right);
      if (i<0) return [];
      const key=dataset.isAnalysis ? "analysis:"+(chartAnalysis[dataset.analysisIndex]?.label || dataset.label) :
        "series:"+dataset.seriesId;
      if(chartText.hiddenSeriesLabels?.[key])return [];
      const position=usePositions && (state?.drag?.key===key && state.drag.position || chartText.seriesLabelPositions?.[key]);
      const y=dataset.stack==="contributions" ? (points[i].base+points[i].y)/2 : points[i].y;
      return [{key,position,x:points[i].x,y:Math.min(bottom,Math.max(top,y)),text:chartText.seriesLabelText?.[key] || dataset.directLabel || dataset.label,color:dataset.borderColor}];
    }).sort((a,b)=>a.y-b.y);
    if (!labels.length) return;
    let size=options.fontSize || 12;
    const inset=options.fontSize ? 8 : 4;
    const gutter=options.gutter || 0;
    const width=gutter ? gutter-size*1.5 : Math.min(right-left-2*inset,Math.max((right-left)*.3,11*size));
    if (width<10) return;
    const setLines=()=>{
      ctx.font="600 "+size+"px Source Sans, sans-serif";
      for (const label of labels) label.lines=canvasLines(ctx,label.text,width);
    };
    ctx.save();
    setLines();
    const height=()=>labels.reduce((sum,label)=>sum+label.lines.length*(size+2)+3,0);
    while (height()>bottom-top && size>8) {size--;setLines();}
    const step=size+2;
    let next=top;
    for (const label of labels) {
      label.h=label.lines.length*step+3;
      label.top=Math.max(next,Math.min(label.y-label.h/2,bottom-label.h));
      next=label.top+label.h;
    }
    next=bottom;
    for (const label of [...labels].reverse()) {
      label.top=Math.min(label.top,next-label.h);
      next=label.top;
    }
    ctx.textBaseline="middle";
    for (const label of [...labels.filter(label=>!label.position),...labels.filter(label=>label.position)]) {
      const textWidth=Math.min(width,Math.max(...label.lines.map(line=>ctx.measureText(line).width)));
      const labelHeight=label.lines.length*step;
      const gap=options.fontSize ? 16 : 8;
      const preferredX=label.position ? left+label.position[0]*(right-left) :
        label.x+textWidth+gap+inset<=right ? label.x+gap : label.x-textWidth-gap;
      const labelX=gutter && !label.position ? right+size :
        Math.max(left+inset,Math.min(right-textWidth-inset,preferredX));
      const preferredTop=label.position ? top+label.position[1]*(bottom-top) : label.top;
      const labelTop=Math.max(top,Math.min(bottom-labelHeight,preferredTop));
      const y=labelTop+step/2;
      ctx.strokeStyle=ctx.fillStyle=label.color;
      ctx.lineWidth=options.fontSize ? 2 : 1;
      if (!label.position) {
        const edge=Math.max(labelX,Math.min(labelX+textWidth,label.x));
        ctx.beginPath();ctx.moveTo(label.x,label.y);ctx.lineTo(edge,y);ctx.stroke();
      }
      label.lines.forEach((line,i)=>{
        ctx.strokeStyle="#fff";
        ctx.lineWidth=options.fontSize ? 5 : 3;
        ctx.strokeText(line,labelX,y+i*step,width);
        ctx.fillText(line,labelX,y+i*step,width);
      });
      state?.boxes.push({key:label.key,text:label.text,x:labelX,y:labelTop,right:labelX+textWidth,bottom:labelTop+labelHeight});
    }
    ctx.restore();
  }
};
function enableStackLegend(legend,datasets,items) {
  const bars=datasets.filter(d=>d.stack==="contributions");
  if (bars.length<2) return;
  const parts=bars.map(d=>items.find(s=>s.id===d.seriesId));
  const groups=contributionBreakdowns[contributionScope(parts[0])]?.groups;
  if (!groups) return;
  const current=parts.map(s=>s.id);
  const defaults=[...parts].sort((a,b)=>groups.indexOf(contributionGroup(a))-groups.indexOf(contributionGroup(b))).map(s=>s.id);
  const manual=inflationCategoryStack(parts)
    ? contributionStack?.key===contributionStackKey(parts) && contributionStack.manualOrder
    : defaults.some((id,i)=>id!==current[i]);
  // Chart.js builds positive stacks from the base. Read the legend from the top.
  const chips=[...legend.children].filter((_,i)=>datasets[i].stack==="contributions").reverse();
  const labels=chips.map(chip=>chip.querySelector(".series-name"));
  const commit=(next,reset=false)=>{
    if (!legend.contains(chips[0]) || pendingSelection) return;
    const before=captureChartEdit();
    applyStackOrder(bars,next,reset);
    rememberChartEdit(before);
  };
  function move(from,to,focus=false) {
    if (to===from || to<0 || to>=chips.length) return;
    const next=[...current].reverse();
    next.splice(to,0,next.splice(from,1)[0]);
    commit(next.reverse());
    if (focus) legend.querySelectorAll(".stack-handle")[to]?.focus({preventScroll:true});
  }
  for (const [i,chip] of chips.entries()) {
    const label=labels[i];
    chip.dataset.stackId=current[current.length-1-i];
    label.classList.add("stack-handle");
    label.tabIndex=0;
    label.title="Drag to reorder or use the arrow keys";
    label.setAttribute("aria-description","Stack position "+(i+1)+" of "+chips.length+" from the top. Use arrow keys to move.");
    label.onkeydown=e=>{
      const step={ArrowUp:-1,ArrowLeft:-1,ArrowDown:1,ArrowRight:1}[e.key];
      if (!step) return;
      e.preventDefault();
      e.stopPropagation();
      move(i,i+step,true);
    };
    label.onpointerdown=e=>{
      if (!e.isPrimary || e.button!==0) return;
      label.setPointerCapture(e.pointerId);
      let to=i, ghost;
      const clear=()=>chips.forEach(c=>c.removeAttribute("data-insert"));
      label.onpointermove=event=>{
        if (event.pointerId!==e.pointerId) return;
        const {clientX:x,clientY:y}=event;
        if (!ghost) {
          if (Math.hypot(x-e.clientX,y-e.clientY)<5) return;
          ghost=document.createElement("span");
          ghost.className="stack-ghost";
          ghost.textContent=label.textContent;
          ghost.setAttribute("aria-hidden","true");
          ghost.style.borderLeftColor=bars[bars.length-1-i].borderColor;
          legend.append(ghost);
          chip.classList.add("stack-moving");
        }
        ghost.style.left=x+"px";ghost.style.top=y+"px";
        clear();
        to=chips.findIndex(c=>{
          const r=c.getBoundingClientRect();
          return x>=r.left && x<=r.right && y>=r.top && y<=r.bottom;
        });
        if (to>=0 && to!==i) chips[to].dataset.insert=to<i?"before":"after";
      };
      const finish=event=>{
        if (event.pointerId!==e.pointerId) return;
        label.onpointermove=label.onpointerup=label.onpointercancel=label.onlostpointercapture=null;
        clear();
        ghost?.remove();
        chip.classList.remove("stack-moving");
        if (ghost && event.type==="pointerup") move(i,to);
      };
      label.onpointerup=label.onpointercancel=label.onlostpointercapture=finish;
    };
    legend.append(chip);
  }
  const actions=document.createElement("div");
  actions.className="stack-actions";
  actions.textContent="Drag labels to reorder";
  if (manual) {
    const reset=document.createElement("button");
    reset.type="button";
    reset.textContent="Reset order";
    reset.onclick=()=>commit(defaults,true);
    actions.append(reset);
  }
  if (datasets.length===bars.length+1) {
    actions.classList.add("beside-total");
    legend.insertBefore(actions,chips[0]);
  } else legend.append(actions);
}
function updateTrendMenu(menu) {
  const command=briefingView?.command;
  const visible=command?.kind==="headline" || command?.kind==="components";
  menu.parentElement.hidden=!visible;
  if (!visible) return;
  menu.value=command.kind==="components" ? (command.family==="pce" ? "pce-components" : "components") :
    command.family+(command.only ? "-"+command.only : "");
  menu.onchange=async ()=>{
    const before=captureChartEdit();
    const [category,only=null]=menu.value.split("-");
    const next=category==="components" || only==="components"
      ? {kind:"components",family:category==="pce"?"pce":"cpi",only:null} :
      {kind:"headline",family:category,only};
    menu.disabled=true;
    try {
      const reply=await executeBriefing({...command,...next},briefingView.engine);
      if (!reply.error) rememberChartEdit(before);
      document.querySelector(".chart-commands .command-result").textContent=reply.error || reply.message;
    } finally {
      menu.disabled=false;
      updateTrendMenu(menu);
    }
  };
}
function updateContributionMenu(menu) {
  const parts=chartSeries().filter(s=>s.contribution_scope);
  const scope=parts[0]?.contribution_scope;
  const family=contributionBreakdowns[scope]?.family || "PCE";
  const index=$("contribution-index");
  const baskets={
    CPI:["cpiHeadline","cpiCore","cpiSupercore","cpiGoods","cpiCoreGoods","cpiServices","cpiCoreServices"],
    PCE:["headline","core","supercore","goods","coreGoods","services","coreServices"]
  };
  const scopes=baskets[family] || [];
  const visible=scopes.includes(scope) && parts.length>=2 && parts.every(s=>s.contribution_scope===scope)
    && !scatterView && !briefingView && !treasuryCurveQuery && !recessionQuery;
  index.parentElement.hidden=menu.parentElement.hidden=!visible;
  if (!visible) return;
  index.value=family;
  $("basket-label").textContent=family+" measure";
  menu.selectedIndex=scopes.indexOf(scope);
  index.onchange=menu.onchange=async ()=>{
    const before=captureChartEdit();
    const target=baskets[index.value][menu.selectedIndex], rate=selectedSeriesRate(parts[0],"series");
    index.disabled=menu.disabled=true;
    try {
      const reply=await showContributions({target,rate},"replace");
      if (!reply.error) rememberChartEdit(before);
      document.querySelector(".chart-commands .command-result").textContent=reply.error || reply.message;
    } finally {
      index.disabled=menu.disabled=false;
      updateContributionMenu(menu);
    }
  };
}
function draw() {
  const builder=chartGenie && $("inflation-builder");
  if (builder && !builder.hidden && !builder.busy &&
      (briefingView || scatterView || treasuryCurveQuery || recessionQuery || !builder.matchesPlot()))
    builder.hidden=true;
  if (chartGenie && $("labor-outcomes") && !$("labor-outcomes").hidden &&
      (briefingView || scatterView || treasuryCurveQuery || recessionQuery ||
       selected.join()!==$("labor-outcomes").dataset.ids)) $("labor-outcomes").hidden=true;
  const menu=chartGenie && $("contribution-basket");
  if (menu) updateContributionMenu(menu);
  const labelToggle=$("series-label-toggle");
  if (chartGenie && (drawBriefing() || drawScatter())) {
    rememberViewPreferences();
    if (labelToggle) {
      labelToggle.hidden=!desktopChartStyling();
      labelToggle.disabled=true;
      labelToggle.title="Series labels are available on time-series line and bar charts.";
      labelToggle.setAttribute("aria-pressed","false");
    }
    return;
  }
  if (data.nativeDates && chartGenie) {
    const first=chartHistoryStart();
    $("start").min=$("end").min=first;
    if ($("start").value<first) $("start").value=first;
    if ($("end").value<first) $("end").value=latest();
  }
  rememberViewPreferences();
  updateDateRangeLabel();
  if (spendingView) $("status").textContent = (quarterlyChart() ? "Quarterly data through " : selected.some(id=>data.series.find(s=>s.id===id)?.observation_schedule === "beige_book") ? "Data through " : "Monthly data through ") + chartDateLabel(latest());
  if (isLaborView()) $("status").textContent = "Payrolls through " + month(data.bea_through) + " · JOLTS through " + month(data.series.find(s=>s.id==="jtsjor").through);
  const dates = visibleDates(), items = chartSeries(), chartType = selectedChartType(),
    rate = $("rate").value;
  const datasets=chartDatasets(items,dates,rate,chartType);
  const directLabels=chartText.seriesLabels==="direct";
  const stackItem=items.find((_,i)=>datasets[i]?.stack==="contributions");
  const stackScope=stackItem && contributionScope(stackItem);
  for (const dataset of datasets) {
    const series=items.find(item=>item.id===dataset.seriesId);
    if (series) dataset.directLabel=stackScope ? contributionDirectLabel(series,stackScope) : legendSeriesName(series);
    if (series && chartText.sfFed && datasets.some(d=>d.stack==="contributions")) {
      const history=chartValuesFor(series,rate).filter((v,i)=>data.dates[i]>="2016-01" && data.dates[i]<="2019-12" && Number.isFinite(v));
      if (history.length) dataset.sfBenchmark=history.reduce((sum,v)=>sum+v,0)/history.length;
    }
  }
  const overlays = chartAnalysisDatasets(datasets, dates, chartSeries(chartInputIds(selected,data.series)), rate);
  if (chartText.sfFed) {
    for (const d of [...datasets,...overlays]) d.sfLegend=d.label;
    const bar=datasets[0],avg=overlays[0];
    if (datasets.length===1 && overlays.length===1 && bar.type==="bar" && avg.sfAverage && !chartText.signColors) {
      const [blue,green]=SFFedFormat.palette;
      const style=chartAnalysis[avg.analysisIndex]?.style;
      bar.sfCombo=true;
      if (bar.borderColor===colors[0] || bar.borderColor===blue) bar.backgroundColor=bar.borderColor=green;
      avg.type="line";
      avg.order=-1;
      avg.borderWidth=style?.width || 2;
      if (!style?.line || style.type==="bar") avg.borderDash=[];
      if (!style?.color || style.color===colors[0]) avg.backgroundColor=avg.borderColor=blue;
    }
  }
  if (chartText.signColors) {
    for (const d of [...datasets,...overlays]) {
      if ((d.type || chartType)!=="bar") continue;
      d.backgroundColor=d.data.map(v=>v>0 ? "#1974b8" : v<0 ? "#cb553b" : "#8595a0");
    }
  }
  if (typeof chartGenie!=="undefined" && chartGenie) assignAnalysisUnits(datasets,overlays);
  const hasDatasets=Boolean(datasets.length || overlays.length);
  if (labelToggle) {
    labelToggle.hidden=!desktopChartStyling();
    labelToggle.disabled=!hasDatasets;
    labelToggle.removeAttribute("title");
    labelToggle.setAttribute("aria-pressed",String(directLabels));
  }
  syncDateSlider(hasDatasets);
  updateChartDownloadControls(hasDatasets,chartInputIds());
  renderChartAnalysis(overlays);
  renderChartEvents();
  const hasBars = [...datasets,...overlays].some(d => d.type === "bar");
  $("legend").replaceChildren();
  datasets.forEach(d => {
    const chip = document.createElement("span"),
      swatch = document.createElement(desktopChartStyling() ? "button" : "i"),
      remove = document.createElement("button");
    swatch.className = "swatch";
    if (desktopChartStyling()) {
      configureStyleTrigger(swatch,d,d.seriesId,displaySeriesName(items.find(s=>s.id===d.seriesId)));
    } else swatch.style.background = d.borderColor;
    remove.className = "remove-series";
    remove.textContent = "×";
    remove.setAttribute("aria-label", "Remove " + d.label);
    remove.title = "Remove " + d.label;
    remove.onclick = () =>
      changeSelection(selected.filter(id=>id!==d.seriesId));
    const s=items.find(s=>s.id===d.seriesId);
    const name=document.createElement("span");name.className="series-name";
    name.textContent=(d.stack==="contributions" ? pickerSeriesName(s) : legendSeriesName(s))+
      (s.seasonal_adjustment === "NSA" ? " (NSA)" : "");
    const laborPanel=chartGenie && $("labor-outcomes");
    const brief=laborPanel && !laborPanel.hidden && laborPanel.shortLabels?.get(s.id);
    if (brief && !chartStyles[s.id]?.chartLabel) {
      name.title=name.textContent;
      name.textContent=brief;
    }
    const heading=document.createElement("span");
    heading.className="series-heading";
    heading.append(name,remove);
    const controls=document.createElement("div");controls.className="series-controls";
    if (hasSeriesRates(s)) controls.append(seriesRateControl(s));
    controls.append(seriesAxisControl(s));
    if (brief) controls.dataset.axis=axisSide(s)==="right"?"R":"L";
    chip.className="series-choice";
    chip.append(swatch,heading,controls);
    $("legend").append(chip);
  });
  if (chartGenie) enableStackLegend($("legend"),datasets,items);
  const styleHint=$("chart-style-hint");
  $("legend").hidden=directLabels;
  styleHint.textContent=directLabels && chartGenie ? "Click a label to edit it or drag it to move it." : "Click a series to change its style.";
  styleHint.hidden = (directLabels && !chartGenie) || !desktopChartStyling() || !hasDatasets;
  $("empty-chart").hidden = hasDatasets;
  $("chart-note").textContent =
    selected.includes("trimmed") && selectedSeriesRate(data.series.find(s=>s.id==="trimmed"),rate) === "three"
      ? "Dallas Fed does not publish a three-month trimmed mean rate."
      : selected.includes("trimmed") && selectedSeriesRate(data.series.find(s=>s.id==="trimmed"),rate) === "monthly"
        ? "Trimmed mean monthly change is derived from the published one-month annual rate."
        : "";
  if (selected.some((id) => ["cyclical_pce", "acyclical_pce"].includes(id))) {
    const sfRates=items.filter(s=>["cyclical_pce","acyclical_pce"].includes(s.id)).map(s=>selectedSeriesRate(s,rate));
    const sfNote = sfRates.some(r=>["three", "six"].includes(r))
      ? "SF Fed publishes one-month annualized and 12-month cyclical/acyclical rates; this horizon is unavailable."
      : sfRates.includes("monthly")
        ? "SF Fed monthly changes are derived from the published, rounded annualized rates."
        : "";
    if (sfNote)
      $("chart-note").textContent +=
        ($("chart-note").textContent ? " " : "") + sfNote;
  }
  if (
    dates.some(
      (x, i) =>
        datasets.some((d) => d.isBls && d.data[i] === null) &&
        x.d >= "2025-10" &&
        x.d <= "2026-10",
    )
  )
    $("chart-note").textContent +=
      ($("chart-note").textContent ? " " : "") +
      "CPI gaps reflect missing BLS October 2025 data.";
  if (items.some(s=>s.measure_type==="cpi_contribution"))
    $("chart-note").textContent += " CPI contributions use seasonally adjusted indexes for monthly and annualized rates, and unadjusted indexes for year-over-year rates.";
  if (items.some(s=>["pce_contribution","cpi_contribution"].includes(s.measure_type)))
    $("chart-note").textContent += " Contributions are in percentage points and may differ slightly from the published total.";
  if (!isLaborView() && items.some(s=>s.unit==="pp" && !s.contribution_scope))
    $("chart-note").textContent +=
      ($("chart-note").textContent ? " " : "") +
      "Supply/demand series are contributions, in percentage points." +
      (items.some(s=>s.unit === "pp" && !s.contribution_scope && ["three","six"].includes(selectedSeriesRate(s,rate)))
        ? " Their 3- and 6-month views are unavailable."
        : "");
  if (items.some(s=>s.contribution_scope==="gdp"))
    $("chart-note").textContent += " GDP contributions are annualized percentage points from BEA Table 1.1.2.";
  if (quarterlyChart())
    $("chart-note").textContent += " Quarterly view; incomplete quarters omitted." +
      (items.some(s => s.aggregation === "BEA published quarterly levels") ? " PCE uses BEA quarterly data." : "") +
      (items.some(s => s.aggregation === "Quarterly average of monthly levels") ? " Other monthly measures use quarterly averages." : "");
  if (seriesWithIds(selected).some(s => isIndexMeasure(s)))
    $("chart-note").textContent += " Indexes use standard deviations from 2016–2019; the CSV uses published values.";
  if (selected.includes("real_retail") && ["year", "reported"].includes(selectedSeriesRate(items.find(s=>s.id==="real_retail"),rate)))
    $("chart-note").textContent += " Real retail gaps reflect missing October 2025 CPI used in the deflator.";
  if (seriesWithIds(selected).some(s => s.price_basis === "Nominal"))
    $("chart-note").textContent += " Nominal manufacturing series include price changes.";
  if (seriesWithIds(selected).some(s => s.price_basis === "PPI-adjusted estimate"))
    $("chart-note").textContent += " PPI-adjusted manufacturing series are volume estimates using broad price indexes.";
  if (selected.includes("output_gap")) $("chart-note").textContent += " Output gap: % of CBO potential GDP; not a growth rate.";
  if (items.some(s=>quantityChartDivisor(s) !== 1)) $("chart-note").textContent += " Housing quantities are converted to millions on this chart to match the vehicle-assembly scale.";
  if (items.some(s=>s.measure_type === "real_flow")) $("chart-note").textContent += " Dollar flows are in billions of chained 2017 dollars at annual rates, not percentage growth.";
  if (selected.some(id => ["tfp", "tfp_util"].includes(id))) $("chart-note").textContent += " SF Fed TFP uses log growth rates.";
  if (selected.some(id => id === "epu" || id.startsWith("epu_"))) $("chart-note").textContent += " EPU: latest month may be preliminary; categories are not additive.";
  if (seriesWithIds(selected).some(s=>s.observation_schedule === "beige_book"))
    $("chart-note").textContent += quarterlyChart() ? " Beige Book: averages of releases in completed quarters (at least two releases)." : " Beige Book: eight releases per year; non-release months are blank.";
  if (selected.includes("news_sentiment"))
    $("chart-note").textContent += " News sentiment: monthly averages; latest month may be partial.";
  const cfg = { labels: dates.map((x) => x.d), datasets: [...datasets, ...overlays] };
  if (
    seriesWithIds(selected).some((s) => s.measure_type === "expectation")
  )
    $("chart-note").textContent +=
      " Expectations retain their published horizons; observed inflation uses each series’ selected rate.";
  if (selected.some((id) => id.startsWith("exp_market")))
    $("chart-note").textContent +=
      " Market measures are monthly averages and include risk/liquidity premiums.";
  if (selected.some((id) => id.startsWith("exp_spf")))
    $("chart-note").textContent += " SPF: quarterly observations.";
  if (selected.some(id => ["gdp_prices", "domestic_purchases_prices"].includes(id)))
    $("chart-note").textContent += " Broad economy prices: quarterly; monthly rates unavailable.";
  if (selected.some(id => id.startsWith("exp_cleveland")))
    $("chart-note").textContent += " Cleveland expectations: model estimates, with labeled horizons.";
  if (selected.includes("exp_bie"))
    $("chart-note").textContent +=
      " Business survey: expected own-firm unit-cost growth.";
  if (selected.includes("mct"))
    $("chart-note").textContent += " NY Fed core trend: model estimate.";
  if (selected.includes("ismi"))
    $("chart-note").textContent +=
      " ISMI uses the right axis (share); it is not an inflation rate.";
  if (items.some(s=>s.id.startsWith("import_"))) $("chart-note").textContent += " Import prices: not seasonally adjusted (NSA); exclude import duties.";
  if (items.some(s=>s.seasonal_adjustment === "NSA" && !s.id.startsWith("import_") && s.family !== "Market rents")) $("chart-note").textContent += " NSA series are not seasonally adjusted.";
  if (selected.includes("stl_price_pressures")) $("chart-note").textContent += " Price Pressures Measure: probability of PCE inflation exceeding 2.5% over the next 12 months, not an inflation rate.";
  if (isLaborView()) {
    $("chart-note").textContent = (laborNormalized(rate) ? "Mixed units on the same axis: standardized to each series’ 2016–2019 average and standard deviation. CSV uses original units. " : "") +
      (items.some(s=>s.measure_type === "labor_level") ? items.some(s=>s.measure_type !== "labor_level") ? "Choose growth rates beside each series; rates and job counts keep published units. " : "Published values; no growth transformation. " : "") +
      (quarterlyChart() ? "Quarterly view; monthly levels are averaged over complete quarters. " : "") +
      (items.some(s=>s.seasonal_adjustment === "NSA") ? "NSA series are not seasonally adjusted. " : "");
    if (items.some(s=>isEmploymentCount(s) && selectedSeriesRate(s,rate) === "change")) $("chart-note").textContent = $("chart-note").textContent.replace("Published values; no growth transformation. ","")+" Employment changes are in thousands, not percent. ";
    if (items.some(s=>/^(LNS|CE16OV|UNRATE|U[1-6]RATE|UEMP)/.test(s.code || "") && dates.some(x=>x.d >= "2025-10" && x.d <= "2026-10" && valuesFor(s,rate)[x.i] == null)))
      $("chart-note").textContent += "Household-survey gaps reflect missing October 2025 observations.";
    if (items.some(s=>s.benchmark_unavailable && laborNormalized(rate,seriesAxis(s)))) $("chart-note").textContent += " Series without the full pre-pandemic history are available in the CSV only.";
  }
  if (selected.some(id => id.startsWith("import_")) && dates.some(x => x.d >= "2025-10" && x.d <= "2026-10" && selected.some(id => id.startsWith("import_") && valuesFor(data.series.find(s => s.id === id),rate)[x.i] === null)))
    $("chart-note").textContent += " Import-price gaps reflect missing BLS October 2025 data.";
  if ($("recessions").checked)
    $("chart-note").textContent += " Shading: NBER recessions (FRED USREC).";
  $("chart-context-note").textContent=chartContextNote($("chart-note").textContent);
  $("chart-context-note").hidden=!$("chart-context-note").textContent;
  if (chartText.title) $("chart").setAttribute("aria-label",chartText.title+". Exact chart values are available in the CSV download.");
  const hasContributionStack=cfg.datasets.some(d=>d.stack==="contributions");
  if (hasContributionStack) {
    // Keep overlays at their own values when the contribution scale stacks bars.
    cfg.datasets.forEach((dataset,i)=>{if (!dataset.stack) dataset.stack="overlay-"+i;});
  }
  const gutter=hasContributionStack && directLabels ? stackLabelSpace($("chart").getContext("2d"),cfg.datasets,12) : 0;
  if (chart && (chartText.sfFed || chart.config.plugins?.some(p=>p.id==="sfFedLayout"))) {
    chart.destroy();chart=undefined;
  }
  if (chart) {
    const scales = valueScales(12,cfg.datasets,chartYBounds,chartText.valueLabelSizes);
    for (const [id,scale] of Object.entries(scales)) chart.options.scales[id]=scale;
    if (!scales.analysis && chart.options.scales.analysis) delete chart.options.scales.analysis;
    for (const id of Object.keys(chart.options.scales))
      if (/^unit\d+$/.test(id) && !scales[id]) delete chart.options.scales[id];
    chart.options.scales.x.offset = hasBars;
    chart.options.scales.x.stacked = hasContributionStack;
    chart.options.scales.x.title = {display:false};
    chart.options.scales.x.ticks.font.size=chartText.dateLabelSize || 12;
    labeledAxes(chart.options.scales,12);
    chart.options.plugins.title=chartHeading();
    chart.config.type = chartType;
    chart.options.plugins.recessionBands = recessionOptions();
    chart.options.plugins.chartEvents = chartEventOptions(12);
    chart.options.layout.padding={right:gutter};
    chart.options.plugins.directSeriesLabels = {enabled:directLabels,interactive:chartGenie,gutter};
    chart.data = cfg;
    chart.update("none");
    return;
  }
  const plotConfig = {
    plugins: [recessionPlugin,chartEventPlugin,chartReferencePlugin,directSeriesLabelsPlugin,chartAxisEditPlugin,...(chartGenie ? [genieTooltipInteraction] : [])],
    type: chartType,
    data: cfg,
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      layout:{padding:{right:gutter}},
      onResize: (resizedChart) => {
        if (chartGenie) $("chart-tooltip").hidden=true;
        resizedChart.options.scales.x.ticks.maxTicksLimit = responsiveTickLimit(
          window.innerWidth,
        );
      },
      onClick: (event, elements, instance) => {
        const compact=!desktopChartStyling() || event.native?.pointerType==="touch";
        const bar=compact && barAtClick(instance,event);
        if (compact && !bar) return;
        const target=bar ? (bar.isAnalysis ? bar.analysisIndex : bar.seriesId) : seriesAtChartClick(instance,event);
        const box = instance.canvas.getBoundingClientRect();
        const anchor={left:box.left+event.x,top:box.top+event.y,bottom:box.top+event.y};
        if (target!==undefined) openChartStyle(target,anchor,compact);
        else if (chartGenie && hitsChartGridline(instance,event)) openGridlineMenu(anchor);
      },
      interaction: { intersect: false, mode: "index" },
      plugins: {
        recessionBands: recessionOptions(),
        chartEvents: chartEventOptions(12),
        directSeriesLabels: {enabled:directLabels,interactive:chartGenie,gutter},
        title: chartHeading(),
        legend: { display: false },
        tooltip: {
          enabled: !chartGenie,
          external: chartGenie ? showGenieTooltip : undefined,
          boxWidth:8,boxHeight:8,padding:6,bodySpacing:2,titleMarginBottom:4,
          callbacks: {
            title: (items) => chartDateLabel(items[0].label),
            label: (c) => chartTooltipLines(c,rate),
          },
        },
      },
      scales: labeledAxes({
        x: {
          offset: hasBars,
          stacked: hasContributionStack,
          grid: { display: false },
          ticks: {
            maxTicksLimit: responsiveTickLimit(window.innerWidth),
            maxRotation: 0,
            font: { family: "Source Sans", size: chartText.dateLabelSize || 12 },
            callback: function (value) {
              const d = this.getLabelForValue(value);
              return chartDateLabel(d);
            },
          },
        },
        ...valueScales(12,cfg.datasets,chartYBounds,chartText.valueLabelSizes),
      },12),
    },
  };
  if (chartText.sfFed) {
    const sources=[...new Set(seriesWithIds(chartInputIds(),true).map(s=>s.source).filter(Boolean))];
    const unit=plotConfig.options.scales.y?.title?.display ? plotConfig.options.scales.y.title.text : "";
    SFFedFormat.apply(plotConfig,{title:chartTitle(),unit,source:sources.length?"Source: "+sources.join(", "):""});
  }
  chart = new Chart($("chart"),plotConfig);
}
function chartHistoryStart() {
  const ids=chartInputIds();
  // The merged calendar includes centuries of unrelated fiscal history.
  // Keep the union of the plotted inputs, including zeroes and level-only history.
  let first=data.dates.length;
  for (const s of data.series) {
    if (!ids.includes(s.id)) continue;
    for (const values of [s.levels,...Object.values(s.rates || {})]) {
      if (!Array.isArray(values)) continue;
      const index=values.findIndex(Number.isFinite);
      if (index<0) continue;
      // Quarterly and annual observations are stamped at period end.
      const month=Number(data.dates[index].slice(5))-1;
      const offset=s.frequency==="Quarterly" ? month%3 : s.frequency==="Annual" ? month : 0;
      first=Math.min(first,Math.max(0,index-offset));
    }
  }
  return data.dates[first] || (data.nativeDates || data.dates)[0];
}
function chartHistoryEnd() {
  return data.nativeDates ? [data.latest_month || data.bea_through,latest()].sort().at(-1) : data.latest_month || data.bea_through;
}
function setRangeInputs(years,end=latest()) {
  $("end").value = end;
  $("start").value =
    years === "all"
      ? chartSeries(chartInputIds()).map(item=>data.dates[valuesFor(item,"series")?.findIndex(Number.isFinite)])
        .filter(Boolean).sort()[0] || chartHistoryStart()
      : String(Number(end.slice(0, 4)) - Number(years)) + end.slice(4);
  document
    .querySelectorAll("[data-years]")
    .forEach((b) =>
      b.setAttribute("aria-pressed", String(b.dataset.years === String(years))),
    );
}
function setRange(years) {
  setRangeInputs(years);
  draw();
}
// The slider uses the same date inputs, so presets, downloads and updates stay in sync.
function dateSliderState(dates,min,max,start,end,quarterly) {
  const months=dates.filter(d=>d>=min && d<=max && (!quarterly || +d.slice(5)%3===0));
  if(!months.length) return {months,start:0,end:0};
  let first=months.findIndex(d=>d>=start),last=months.findLastIndex(d=>d<=end);
  first=first<0 ? months.length-1 : first;last=Math.max(0,last);
  return {months,start:Math.min(first,last),end:last};
}
let sliderMonths=[],sliderDrawPending=false;
function syncDateSlider(hasDatasets) {
  const host=$("date-slider");
  if(!host) return;
  const state=dateSliderState(data.dates,chartHistoryStart(),latest(),$("start").value,$("end").value,quarterlyChart());
  host.hidden=!hasDatasets || state.months.length<2;
  sliderMonths=host.hidden ? [] : state.months;
  if (host.hidden) {closeDateRange();return;}
  for(const side of ["start","end"]) {
    const input=$("slider-"+side),label=chartDateLabel(state.months[state[side]]);
    input.max=String(state.months.length-1);input.value=String(state[side]);
    input.setAttribute("aria-valuetext",label);$("slider-"+side+"-label").textContent=label;
  }
  host.style.setProperty("--range-start",100*state.start/(state.months.length-1)+"%");
  host.style.setProperty("--range-end",100*state.end/(state.months.length-1)+"%");
}
function applyDateSlider(side) {
  if(!sliderMonths.length) return;
  let first=+$("slider-start").value,last=+$("slider-end").value;
  // Keep at least two observations in view.
  if(first>=last && sliderMonths.length>1) {
    if(side==="start") first=last-1; else last=first+1;
    if(first<0) {first=0;last=1;}
    if(last>sliderMonths.length-1) {last=sliderMonths.length-1;first=last-1;}
  }
  $("start").value=sliderMonths[first];$("end").value=sliderMonths[last];
  document.querySelectorAll("[data-years]").forEach(button=>button.setAttribute("aria-pressed","false"));
  syncDateSlider(true);updateDateRangeLabel();
  if(!sliderDrawPending) {sliderDrawPending=true;requestAnimationFrame(()=>{sliderDrawPending=false;draw();});}
}
for(const side of ["start","end"]) $("slider-"+side)?.addEventListener("input",()=>applyDateSlider(side));
const sliderTrack=$("date-slider")?.querySelector(".date-slider-track");
let sliderPointer=null;
function moveSliderPointer(event) {
  if(!sliderPointer || event.pointerId!==sliderPointer.id) return;
  const box=sliderTrack.getBoundingClientRect(),fraction=Math.max(0,Math.min(1,(event.clientX-box.left-7)/Math.max(1,box.width-14)));
  $("slider-"+sliderPointer.side).value=String(Math.round(fraction*(sliderMonths.length-1)));
  applyDateSlider(sliderPointer.side);
}
sliderTrack?.addEventListener("pointerdown",event=>{
  if(event.target.tagName==="INPUT" || event.button!==0 || !sliderMonths.length) return;
  const box=sliderTrack.getBoundingClientRect(),fraction=Math.max(0,Math.min(1,(event.clientX-box.left-7)/Math.max(1,box.width-14))),value=fraction*(sliderMonths.length-1);
  sliderPointer={id:event.pointerId,side:value<=(+$("slider-start").value + +$("slider-end").value)/2 ? "start" : "end"};
  sliderTrack.setPointerCapture(event.pointerId);event.preventDefault();moveSliderPointer(event);
});
sliderTrack?.addEventListener("pointermove",moveSliderPointer);
for(const event of ["pointerup","pointercancel","lostpointercapture"]) sliderTrack?.addEventListener(event,()=>{sliderPointer=null;});

function validRangeMonth(value, min, max) {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(value) && value >= min && value <= max;
}
function selectRangeMonth(draft, value, target, min, max) {
  if (!validRangeMonth(value, min, max) || (target === "end" && value < draft.start)) return draft;
  return target === "start"
    ? { start: value, end: value > draft.end ? value : draft.end }
    : { start: draft.start, end: value };
}
const rangePanel=$("date-range-picker"),
  rangeButtons={start:$("slider-start-button"),end:$("slider-end-button")};
let rangeDraft = null, rangeTarget = "start", rangeYear, rangeAnchor;
function dateRangeContains(target) {
  return rangePanel.contains(target) || Object.values(rangeButtons).some(button=>button.contains(target));
}
function updateDateRangeLabel() {
  const start = $("start").value, end = $("end").value;
  $("mobile-start").textContent = start ? month(start) : "Choose month";
  $("mobile-end").textContent = end ? month(end) : "Choose month";
}
function positionDateRange() {
  if (rangePanel.hidden) return;
  if (!rangeAnchor?.offsetWidth) {closeDateRange();return;}
  const row=$("date-slider").getBoundingClientRect(),
    box=rangeAnchor.getBoundingClientRect(),
    below=window.innerHeight-row.bottom-16,
    above=row.top-16,
    upward=below<340 && above>below;
  rangePanel.style.top=upward ? "auto" : "calc(100% + 6px)";
  rangePanel.style.bottom=upward ? "calc(100% + 6px)" : "auto";
  const start=rangeAnchor===rangeButtons.start ? box.left : box.right-rangePanel.offsetWidth;
  const left=Math.max(12,Math.min(start,window.innerWidth-12-rangePanel.offsetWidth));
  rangePanel.style.left=left-row.left+"px";
  rangePanel.style.maxHeight=Math.max(100,Math.min(420,upward ? above : below))+"px";
}
function renderDateRange() {
  if (!rangeDraft) return;
  const min = $("start").min, max = $("end").max,
    minYear = Number(min.slice(0, 4)), maxYear = Number(max.slice(0, 4));
  rangeYear = Math.max(minYear, Math.min(maxYear, rangeYear));
  $("range-start-label").textContent = month(rangeDraft.start);
  $("range-end-label").textContent = month(rangeDraft.end);
  for (const target of ["start", "end"])
    $("range-" + target + "-target").setAttribute("aria-pressed", String(rangeTarget === target));
  $("range-hint").textContent = "Choose the " + rangeTarget + " month.";
  $("range-year").replaceChildren();
  for (let year = minYear; year <= maxYear; year++) {
    const option = document.createElement("option");
    option.value = String(year);
    option.textContent = String(year);
    $("range-year").append(option);
  }
  $("range-year").value = String(rangeYear);
  $("range-year-prev").disabled = rangeYear === minYear;
  $("range-year-next").disabled = rangeYear === maxYear;
  $("range-months").replaceChildren();
  for (let m = 1; m <= 12; m++) {
    const value = String(rangeYear) + "-" + String(m).padStart(2, "0"),
      button = document.createElement("button"),
      edge = value === rangeDraft.start || value === rangeDraft.end;
    button.type = "button";
    button.dataset.month = value;
    button.textContent = month(value).split(" ")[0];
    button.disabled = !validRangeMonth(value, min, max) || (rangeTarget === "end" && value < rangeDraft.start);
    button.classList.toggle("in-range", value >= rangeDraft.start && value <= rangeDraft.end);
    button.classList.toggle("range-edge", edge);
    button.setAttribute("aria-pressed", String(edge));
    button.setAttribute("aria-label", month(value) + ", select " + rangeTarget + " month");
    $("range-months").append(button);
  }
  positionDateRange();
}
function closeDateRange(restoreFocus = false) {
  const button=rangeAnchor;
  rangePanel.hidden=true;
  rangeDraft=null;
  rangeAnchor=null;
  if (button) {
    button.setAttribute("aria-expanded","false");
    if (restoreFocus) button.focus();
  }
}
function initDateRangeControls() {
  for (const [side,button] of Object.entries(rangeButtons)) button.addEventListener("click",()=>{
    if (!data) return;
    if (rangeAnchor===button) {closeDateRange(true);return;}
    if (!rangeDraft) rangeDraft={start:$("start").value,end:$("end").value};
    $("source-dates").open=false;
    $("series-picker").open=false;
    rangeAnchor?.setAttribute("aria-expanded","false");
    rangeAnchor=button;
    button.setAttribute("aria-expanded","true");
    rangeTarget=side;
    rangeYear=Number(rangeDraft[side].slice(0,4));
    rangePanel.hidden=false;
    renderDateRange();
    $("range-"+side+"-target").focus({preventScroll:true});
  });
  for (const target of ["start", "end"])
    $("range-" + target + "-target").onclick = () => {
      rangeTarget = target;
      rangeYear = Number(rangeDraft[target].slice(0, 4));
      renderDateRange();
    };
  $("range-year").onchange = () => { rangeYear = Number($("range-year").value); renderDateRange(); };
  $("range-year-prev").onclick = () => { rangeYear--; renderDateRange(); };
  $("range-year-next").onclick = () => { rangeYear++; renderDateRange(); };
  $("range-months").onclick = (event) => {
    const button = event.target.closest("button[data-month]");
    if (!button || button.disabled || !rangeDraft) return;
    rangeDraft = selectRangeMonth(rangeDraft, button.dataset.month, rangeTarget, $("start").min, $("end").max);
    if (rangeTarget === "start") {
      rangeTarget = "end";
      rangeYear = Number(rangeDraft.end.slice(0, 4));
    }
    renderDateRange();
    $("range-" + rangeTarget + "-target").focus();
  };
  $("range-cancel").onclick = () => closeDateRange(true);
  $("range-apply").onclick = () => {
    if (!rangeDraft || !validRangeMonth(rangeDraft.start, $("start").min, $("end").max) ||
        !validRangeMonth(rangeDraft.end, rangeDraft.start, $("end").max)) return;
    $("start").value = rangeDraft.start;
    $("end").value = rangeDraft.end;
    closeDateRange(true);
    $("end").dispatchEvent(new Event("change", { bubbles: true }));
  };
  function dismissDateRange(event) {
    if (event.key==="Escape" && rangeDraft) {event.preventDefault();closeDateRange(true);}
  }
  // A year arrow that disables itself drops focus to the page; Escape must still close the panel.
  document.addEventListener("keydown",event=>{
    if (rangeDraft && !dateRangeContains(document.activeElement)) dismissDateRange(event);
  });
  for (const control of [rangePanel,...Object.values(rangeButtons)]) {
    control.addEventListener("keydown",dismissDateRange);
    control.addEventListener("focusout",event=>{
      if (rangeDraft && event.relatedTarget && !dateRangeContains(event.relatedTarget)) closeDateRange();
    });
  }
  document.addEventListener("pointerdown",event=>{
    if (rangeDraft && !dateRangeContains(event.target)) closeDateRange();
  });
  window.addEventListener("resize",positionDateRange);
}
if (!overviewPage) initDateRangeControls();
document.addEventListener("click",dismissDefinitions);
document.addEventListener("keydown",dismissDefinitions);
function heatmapEligible(s) {
  if (s.unit==="commodity_price" || s.observation_schedule==="weekly") return true;
  if (!s.rates.reported) return Boolean(s.rates[selectedSeriesRate(s, "heatmap")]);
  return ["percent","pp","ratio","share","per_1000"].includes(s.unit)
    || ["expectation","trend"].includes(s.measure_type)
    || ["cfnai","cfnai_ma3","cfnai_diffusion"].includes(s.id)
    || s.id.endsWith("_change") || s.id === "sf_fed_weather_payrolls";
}
function heatmapSeries(s, dates, rate = "year") {
  const preview=rate==="monthly" ? s.heatmap_monthly : rate==="heatmap" ? s.heatmap_preview : null;
  if (preview) {
    const values=Array(dates.length);
    for (const [index,value] of preview.points) values[index]=value;
    return {...preview,values};
  }
  if (rate === "heatmap") rate=selectedSeriesRate(s,rate);
  const values = (s.measure_type==="breadth" && rate==="monthly" ? s.rates.monthly : s.rates.reported) || s.rates[rate] || [],
    reference = s.benchmark_unavailable ? [] : dates.flatMap((date, i) => date >= "2016-01" && date <= "2019-12" && Number.isFinite(values[i]) ? [values[i]] : []),
    mean = reference.length >= 2 ? reference.reduce((sum, v) => sum + v, 0) / reference.length : null,
    sd = mean === null ? null : Math.sqrt(reference.reduce((sum, v) => sum + (v - mean) ** 2, 0) / (reference.length - 1));
  let latestIndex = -1;
  dates.forEach((date, i) => { if (Number.isFinite(values[i])) latestIndex = i; });
  return {values, mean, sd, n: reference.length, latestIndex};
}
function heatmapScore(value, mean, sd) {
  if (!Number.isFinite(value) || !Number.isFinite(mean) || !Number.isFinite(sd)) return null;
  if (sd === 0) return value === mean ? 0 : value > mean ? Infinity : -Infinity;
  return (value - mean) / sd;
}
function heatmapAtVerticalEdge(top, height, viewport, delta) {
  const end = Math.max(0, height - viewport);
  if (end <= 1) return false;
  return delta < 0 ? top <= 0 : delta > 0 ? top >= end - 1 : false;
}
function heatmapScaleMax() {
  return (typeof spendingView !== "undefined" && spendingView) || (typeof laborView !== "undefined" && laborView) ? 3 : 9;
}
function heatmapColor(score) {
  if (score === null) return "transparent";
  // Fixed scales across releases: activity saturates at +/-3 SD; inflation
  // retains its wider, smoothly deepening palette. Scores stay unmodified.
  const stops = score < 0
    ? [[247,248,247], [199,220,232], [126,171,201], [45,110,163]]
    : [[247,248,247], [244,214,199], [226,151,132], [177,66,68]],
    positions = [0,.35,.65,1], amount = heatmapScaleMax() === 3
      ? Math.min(1, Math.abs(score) / 3)
      : 1 - Math.exp(-((Math.abs(score) / 5) ** 1.5));
  const index = amount <= .35 ? 0 : amount <= .65 ? 1 : 2,
    fraction = (amount - positions[index]) / (positions[index + 1] - positions[index]);
  return `rgb(${stops[index].map((v, i) => Math.round(v + (stops[index + 1][i] - v) * fraction)).join(", ")})`;
}
function heatmapTextColor(background) {
  if (background === "transparent") return "#243640";
  const channels = background.match(/\d+/g).map(Number).map(v => {
    const c = v / 255;
    return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4;
  });
  const luminance = channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722;
  if ((luminance + .05) / .0849 >= 4.5) return "#243640";
  return (luminance + .05) / .05 >= 4.5 ? "#000000" : "#ffffff";
}
function heatmapLegendGradient() {
  const max = heatmapScaleMax();
  const stops = Array.from({length: 37}, (_, i) => `${heatmapColor(-max + i / 36 * max * 2)} ${i / 36 * 100}%`);
  return `linear-gradient(to right, ${stops.join(", ")})`;
}
function heatmapHierarchy(items) {
  // Explicit accounting relationships, never inferred from similar names.
  const parents = {
    ahetpi:"ces0500000003",ces0600000003:"ces0500000003",ces1000000003:"ces0600000003",ces2000000003:"ces0600000003",ces3000000003:"ces0600000003",
    ces4000000003:"ces0500000003",ces5000000003:"ces0500000003",ces5500000003:"ces0500000003",ces6000000003:"ces0500000003",ces6500000003:"ces0500000003",ces7000000003:"ces0500000003",ces8000000003:"ces0500000003",
    ces0500000030:"ces0500000011",real_ahetpi:"real_ces0500000003",real_ces0500000030:"real_ces0500000011",
    wgt_data_overall_job_stayer:"wgt_data_overall_overall",wgt_data_overall_job_switcher:"wgt_data_overall_overall",
    adp_worker_type_job_stayers_gross:"adp_worker_type_all_workers_gross",adp_worker_type_job_changers_gross:"adp_worker_type_all_workers_gross",
    uspriv:"payems",usgovt:"payems",manemp:"uspriv",uscons:"uspriv",ustpu:"uspriv",uspbs:"uspriv",usehs:"uspriv",uslah:"uspriv",usmine:"uspriv",usinfo:"uspriv",usfire:"uspriv",usserv:"uspriv",temphelps:"uspbs",
    dmanemp:"manemp",ndmanemp:"manemp",uswtrade:"ustpu",ustrade:"ustpu",ces6562000001:"usehs",ces6561000001:"usehs",ces9091000001:"usgovt",ces9092000001:"usgovt",ces9093000001:"usgovt",
    uspriv_change:"payems_change",usgovt_change:"payems_change",manemp_change:"uspriv_change",uscons_change:"uspriv_change",ustpu_change:"uspriv_change",uspbs_change:"uspriv_change",usehs_change:"uspriv_change",uslah_change:"uspriv_change",temphelps_change:"uspbs_change",dmanemp_change:"manemp_change",ndmanemp_change:"manemp_change",uswtrade_change:"ustpu_change",ustrade_change:"ustpu_change",
    core:"headline", market_core:"market", core_goods:"goods", durables:"goods", nondurables:"goods",
    core_services:"services", pce_nonhousing_services:"core_services", housing:"services", health:"services",
    core_cpi:"cpi", cpi_ex_shelter:"cpi", cpi_rent:"cpi_shelter", cpi_oer:"cpi_shelter",
    core_sticky_cpi:"sticky_cpi", core_flexible_cpi:"flexible_cpi", ppi_core:"ppi", import_nonfuel:"import_prices",
    real_domestic_final:"real_gdp", real_private_final:"real_domestic_final",
    manufacturing_production:"industrial_production",ip_mining:"industrial_production",ip_utilities:"industrial_production",ip_durable:"manufacturing_production",ip_nondurable:"manufacturing_production",ip_motor_vehicles:"ip_durable",
    capacity_manufacturing:"capacity_utilization",capacity_mining:"capacity_utilization",capacity_utilities:"capacity_utilization",
    real_goods:"real_pce", real_services:"real_pce", real_durables:"real_goods", real_nondurables:"real_goods",
    real_services_housing:"real_services",real_services_health:"real_services",real_services_transport:"real_services",real_services_recreation:"real_services",real_services_food:"real_services",real_services_finance:"real_services",real_services_other:"real_services",real_services_nonprofit:"real_services",
    real_equipment:"real_business", real_structures:"real_business", real_data_centers:"real_structures", real_intellectual:"real_business",
    real_federal:"real_government", real_state_local:"real_government", real_defense:"real_federal", real_nondefense:"real_federal",
    real_exports:"real_net_exports", real_imports:"real_net_exports",
    real_exports_goods:"real_exports", real_exports_services:"real_exports",
    real_imports_goods:"real_imports", real_imports_services:"real_imports",
    consumer_conditions:"consumer_sentiment", consumer_expectations:"consumer_sentiment",
    shortage_industry:"shortage", shortage_energy:"shortage", shortage_food:"shortage", shortage_labor:"shortage",
    epu_monetary:"epu", epu_fiscal:"epu", epu_taxes:"epu_fiscal", epu_spending:"epu_fiscal",
    epu_health:"epu_categorical", epu_security:"epu_categorical", epu_entitlements:"epu_categorical",
    epu_regulation:"epu_categorical", epu_financial:"epu_regulation", epu_trade:"epu_categorical", epu_debt:"epu_categorical",
  };
  for (const basis of ["real", "nominal"]) for (const [child,parent] of [
    ["durable_shipments","manufacturing_shipments"],["core_capital_shipments","durable_shipments"],
    ["durable_orders","manufacturing_orders"],["ex_transport_orders","durable_orders"],["core_capital_orders","durable_orders"],
  ]) parents[basis+"_"+child]=basis+"_"+parent;
  const present = new Set(items.map(s => s.id)), rows = [];
  function append(series, depth) {
    rows.push({series,depth,parent:present.has(parents[series.id]) ? parents[series.id] : null});
    for (const child of items.filter(s => parents[s.id] === series.id)) append(child,depth+1);
  }
  for (const series of items.filter(s => !present.has(parents[s.id]))) append(series,0);
  return rows;
}
function heatmapGroups(groups) {
  if (!isLaborView()) return groups.flatMap(group=>group[0] === "Businesses · Productivity"
    ? [["Businesses · Labor productivity (BLS)",group[1].filter(id=>id.startsWith('productivity_')),group[2]],
       ["Businesses · Total factor productivity (SF Fed)",group[1].filter(id=>['tfp','tfp_util'].includes(id)),group[2]]]
    : [group]);
  return groups.flatMap(group=>group[0] === "Compensation & unit labor costs"
    ? [["Labor costs · Nonfarm business (BLS)",["compnfb","comprnfb","ulcnfb"]],
       ["Labor costs · Business (BLS)",["hcompbs","ulcbs"]],
       ["Labor costs · Manufacturing (BLS)",["ulcmfg"]]]
       .map(([title,ids])=>[title,ids.filter(id=>group[1].includes(id)),group[2]])
    : [group]);
}
function heatmapSeriesName(s,parent) {
  const names={real_business:"Nonresidential fixed",real_residential:"Residential (NIPA)",real_equipment:"Equipment",real_structures:"Structures",real_intellectual:"Intellectual property",
    productivity_nonfarm:"Nonfarm business",productivity_business:"Business",productivity_manufacturing:"Manufacturing",tfp:"Unadjusted",tfp_util:"Utilization-adjusted",
    real_federal:"Federal",real_state_local:"State & local",real_defense:"Defense",real_nondefense:"Nondefense",
    real_exports_goods:"Goods",real_exports_services:"Services",real_imports_goods:"Goods",real_imports_services:"Services",
    consumer_conditions:"Current conditions",consumer_expectations:"Expectations",business_conditions:"Current activity",business_outlook:"Activity outlook",business_capex_outlook:"Capex outlook"};
  if(names[s.id] && (parent || ['real_business','real_residential','productivity_nonfarm','productivity_business','productivity_manufacturing','tfp','tfp_util','business_conditions','business_outlook','business_capex_outlook'].includes(s.id))) return names[s.id];
  if(s.price_basis) {
    const key=s.id.replace(/^(real|nominal)_/,'');
    if(key==='manufacturing_shipments')return 'Shipments · Total manufacturing';
    if(key==='manufacturing_orders')return 'Orders · Total manufacturing';
    const children={durable_shipments:'Durable goods',core_capital_shipments:'Nondefense capital ex aircraft',durable_orders:'Durable goods',ex_transport_orders:'Ex transportation',core_capital_orders:'Nondefense capital goods'};
    if(parent && children[key])return children[key];
  }
  return displaySeriesName(s,true);
}
function heatmapGroupLabels(group, grouped = false) {
  const parts=group.split(" · ");
  if (!grouped || parts.length<2) return {family:"",title:group};
  const family=parts.shift();
  return {family:family === "Flows" ? "Job flows" : family,title:parts.join(" · ")};
}
function oilRateLabel(s,rate,current,average,date) {
  const latest=current || (!average && date===s.through);
  const cutoff=latest ? " through "+observationLabel(s) : "";
  if (rate==="monthly") return "Month-over-month change in average price"+cutoff;
  if (current) return "Daily spot price (USD per barrel)";
  return "Monthly average (USD per barrel)"+cutoff;
}
function heatmapUnits(s,monthly) {
  if (s.unit==="commodity_price") return " ($/bbl)";
  if (monthly && !s.rates.reported && s.frequency==="Quarterly") return " (% y/y)";
  if (isLaborView()) {
    if (["longterm_share","initial_claims_per_1000"].includes(s.id)) return "";
    return " (" + (s.measure_type==="labor_level" ? s.level_unit : "% change") + ")";
  }
  if (s.measure_type==="activity_level") return s.unit==="thousands" ? " (thous., SAAR)" : " (mn, SAAR)";
  if (s.unit==="billions") return " (2017 $bn)";
  if (s.unit==="share") return " (share)";
  if (s.unit==="pp") return " (pp)";
  if (["index","index_level"].includes(s.unit))
    return s.id==="gscpi" || /standard deviations/i.test(s.horizon) ? " (std. dev.)" : " (index)";
  return " (%)";
}
function heatmapRowRate(s,monthly) {
  if (!monthly) return "heatmap";
  if (s.heatmap_monthly) return "monthly";
  return (!s.rates.reported || s.measure_type==="breadth") && s.frequency!=="Quarterly" && s.rates.monthly?.some(Number.isFinite) ? "monthly" : "heatmap";
}
function heatmapReleaseDate(s,snapshot) {
  const period=s.source_period || s.source_as_of || s.through;
  // CPS transition shares are computed from the corresponding published flow counts.
  const flow=/^lns1[78]\d+_rate$/.test(s.id) ? s.id.slice(0,-5) : null;
  const release=snapshot.series_releases?.[s.id] || (flow && snapshot.series_releases?.[flow]) ||
    matchingRelease(sourceReleaseKey(s),[s],snapshot);
  const date=s.source_release_date || (release?.period===period && release?.date);
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : "";
}
function heatmapByRelease(rows,snapshot) {
  const groups=new Map();
  for (const row of rows) {
    const date=heatmapReleaseDate(row.series,snapshot);
    if (!groups.has(date)) groups.set(date,[]);
    groups.get(date).push({...row,depth:0,parent:null});
  }
  return [...groups.keys()].sort().reverse().map(date=>({
    group:date ? observationLabel({source_as_of:date}) : "Release date unavailable",
    rows:groups.get(date)
  }));
}
function heatmapCurrent(stats) {
  // For daily oil, the current quote differs from the monthly history column.
  return "currentValue" in stats ? stats.currentValue : stats.values[stats.latestIndex];
}
function rankHeatmapRows(rows) {
  return rows.map(row => {
    const {mean, sd} = row.stats;
    const score = heatmapScore(heatmapCurrent(row.stats), mean, sd);
    return {...row, depth:0, parent:null, score};
  }).sort((a,b) => {
    if (a.score === b.score) return 0;
    if (a.score === null) return 1;
    if (b.score === null) return -1;
    return b.score - a.score;
  });
}
function averageImportance(models, inputs) {
  const totals = new Map();
  let count = 0;
  for (const weights of models) {
    const scores = [];
    for (const [id, alternate] of inputs) {
      const value = weights?.[id] ?? weights?.[alternate];
      if (Number.isFinite(value) && value>0) scores.push([id,value]);
    }
    const sum = scores.reduce((total,[,v])=>total+v,0);
    if (!sum) continue;
    count++;
    for (const [id,value] of scores) totals.set(id,(totals.get(id)||0)+value/sum);
  }
  for (const [id,value] of totals) totals.set(id,value/count);
  return {totals,count};
}

function heatmapImportance(rows) {
  const choice = $("heatmap-importance")?.value || "average";
  const embedded = $("inflation-nowcast-measures");
  let models;
  if (embedded) {
    const measure = $("inflation-measure")?.value || "headline";
    const selected = JSON.parse(embedded.textContent)[measure];
    models = [selected?.importance, selected?.forecast_importance?.["3"], selected?.forecast_importance?.["12"]];
  } else {
    models = Array.from(document.querySelectorAll(".inflation-barometer"), root=>root.indicatorWeights);
  }
  // Both manufacturing views represent the same release. Prefer the model's
  // score for the displayed basis if it uses that series directly.
  const inputs = new Map(rows.map(({series}) => [
    series.id,
    series.price_basis ? manufacturingVariant(series.id, manufacturingBasis==="real" ? "nominal" : "real", data.series) : series.id,
  ]));
  return averageImportance(choice==="average" ? models : [models[Number(choice)]],inputs);
}

function renderHeatmap() {
  if (!data || !$("heatmap-table")) return;
  if (typeof IntersectionObserver!=="undefined" && !heatmapVisible) return;
  $("heatmap-color-scale").style.background = heatmapLegendGradient();
  const months = (data.nativeDates || data.dates).slice(-12), head = document.createElement("tr");
  const sort=$("heatmap-sort")?.value || "category", ranked=sort!=="category";
  const choice=$("heatmap-importance");
  if (choice) choice.parentElement.hidden=sort!=="importance";
  const monthly=$("heatmap-rate")?.value==="monthly";
  for (const label of ["Measure", "Current", "2016–2019 pre-pandemic average", ...months.map(month)]) {
    const th = document.createElement("th");
    th.scope = "col";
    th.textContent = label;
    if (head.children.length >= 3) th.className = "heatmap-history-column";
    head.append(th);
  }
  $("heatmap-head").replaceChildren(head);
  $("heatmap-body").replaceChildren();
  $("heatmap-period").textContent = month(months[0]) + " – " + month(months.at(-1));
  $("heatmap-detail").textContent = "";
  let rowIndex = 0, previousFamily = "";
  const grouped = spendingView || isLaborView();
  $("heatmap-table").classList.toggle("heatmap-grouped",!ranked && grouped);
  const sections=heatmapGroups(visibleSeriesGroups());
  if (data.heatmap_oil?.length)
    sections.splice(sections.findIndex(([name])=>name==="Import prices")+1,0,["Crude oil",data.heatmap_oil.map(s=>s.id)]);
  const groups = sections.flatMap(([group, ids, , manufacturing]) => {
    const items = ids.map(id => data.series.find(s => s.id === id)).filter(s=>s && !s.picker_only && heatmapEligible(s) && laborHeatmapVisible(s));
    if (!items.length) return [];
    const rows = heatmapHierarchy(items).map(row=>{
      const rate=heatmapRowRate(row.series,monthly);
      return {...row,rate,stats:heatmapSeries(row.series,data.dates,rate)};
    });
    return [{group,manufacturing,rows}];
  });
  const rankedManufacturing = $("ranked-manufacturing-basis");
  if (rankedManufacturing) {
    rankedManufacturing.hidden = !ranked || !groups.some(group=>group.manufacturing);
    rankedManufacturing.querySelector("select")?.remove();
    if (!rankedManufacturing.hidden)
      rankedManufacturing.append(manufacturingBasisSelect("Heat map manufacturing values"));
  }
  const visibleRows = groups.flatMap(group=>group.rows);
  const importance = sort==="importance" ? heatmapImportance(visibleRows) : null;
  $("heatmap-rate-note").textContent =
    (monthly ? (data.series.some(s=>s.measure_type==="breadth") ? "Only breadth uses annualized monthly changes. Quarterly growth stays y/y." : "Monthly changes are not annualized. Quarterly growth stays y/y.") : "Year-over-year growth where applicable.") +
    (importance ? (importance.count ? " Most influential model inputs first." :
      " Barometer weights are currently unavailable.") :
      sort==="release" ? " Newest releases first. Cell dates show observation periods." :
      sort==="distance" ? " Sorted by standard deviations from the 2016–2019 average." : " Rates, shares and ratios keep their published units.");
  const displayed = importance ? [{rows:visibleRows.map(row=>({...row,depth:0,parent:null})).sort((a,b)=>
    (importance.totals.get(b.series.id)||0)-(importance.totals.get(a.series.id)||0))}] :
    sort==="release" ? heatmapByRelease(visibleRows,data) :
    ranked ? [{rows:rankHeatmapRows(visibleRows)}] : groups;
  for (const {group, manufacturing, rows} of displayed) {
    if (group) {
      const headings=heatmapGroupLabels(group,grouped);
      if (headings.family && headings.family!==previousFamily) {
        const familyRow=document.createElement("tr"),familyCell=document.createElement("th"),familyName=document.createElement("span");
        familyRow.className="heatmap-family";familyCell.colSpan=15;familyCell.scope="rowgroup";
        familyName.textContent=headings.family;familyName.setAttribute("role","heading");familyName.setAttribute("aria-level","4");
        familyCell.append(familyName);familyRow.append(familyCell);$("heatmap-body").append(familyRow);
        previousFamily=headings.family;
      }
      const groupRow = document.createElement("tr"), groupLabel = document.createElement("th");
      groupRow.className = "heatmap-group";
      if(headings.family) groupRow.classList.add("heatmap-subgroup");
      groupLabel.colSpan = 15;
      groupLabel.scope = "rowgroup";
      const groupName = document.createElement("span");
      groupName.textContent = headings.title;
      if (manufacturing) {
        groupName.classList.add("manufacturing-heading");
        groupName.append(manufacturingBasisSelect("Heat map manufacturing values"));
      }
      groupLabel.append(groupName);
      groupRow.append(groupLabel);
      $("heatmap-body").append(groupRow);
    }
    for (const {series,depth,parent,stats,rate} of rows) {
      const oil=series.unit==="commodity_price" && series.frequency==="Daily";
      const monthlyBreadth=series.measure_type==="breadth" && rate==="monthly";
      const s=oil && rate==="monthly" ? {...series,unit:"percent"} : series;
      const row = document.createElement("tr"), label = document.createElement("th");
      row.className = "heatmap-row";
      label.scope = "row";
      if (importance?.count) {
        const score=importance.totals.get(series.id);
        label.title=score ? "Model importance "+(100*score).toPrecision(3)+"%" : "No model weight";
      }
      label.style.setProperty("--heatmap-depth", depth);
      if (parent) label.dataset.parent = parent;
      const nameText=(ranked ? displaySeriesName(s) : heatmapSeriesName(s,parent))+
        (monthlyBreadth ? " (m/m ann.)" : heatmapUnits(s,monthly));
      label.append(definitionButton(series,nameText,row,()=>window.matchMedia("(max-width:640px)").matches && heatmapMobileView === "current" ? 3 : 15,"heatmap",rate));
      row.append(label);
      const indices = [stats.latestIndex, -2, ...months.map(date => data.dates.indexOf(date))];
      indices.forEach((index, column) => {
        const average = column === 1, current = column === 0,
          value = average ? stats.mean : current ? heatmapCurrent(stats) : stats.values[index],
          date = data.dates[index],
          period = current && (oil || s.observation_schedule === "weekly") ? observationLabel(s) : date ? month(date) : "no observation",
          cell = document.createElement("td"), button = document.createElement("button"),
          score = heatmapScore(value, stats.mean, stats.sd), shown = isLaborView() ? laborDisplay(s,value,rate) : displayValue(s, value),
          reference = stats.mean === null ? "2016–2019 pre-pandemic average unavailable" : `2016–2019 pre-pandemic average ${isLaborView() ? laborDisplay(s,stats.mean,rate) : displayValue(s, stats.mean)} (${stats.n} observations)`,
          direction = !Number.isFinite(value) || stats.mean === null ? "" : value > stats.mean ? "; above pre-pandemic average" : value < stats.mean ? "; below pre-pandemic average" : "; at pre-pandemic average",
          deviation = (ranked || spendingView) && Number.isFinite(score) ? `; ${score > 0 ? "+" : ""}${score.toFixed(2)} standard deviations` : "",
          rateLabel = monthlyBreadth ? "Share (%) based on annualized one-month inflation" :
            oil ? oilRateLabel(s,rate,current,average,date) :
            rate==="monthly" ? "Month-over-month change" : seriesRateLabel(s,rate),
          description = average ? `${displaySeriesName(s)}: ${reference}; ${rateLabel}.`
            : `${displaySeriesName(s)}, ${period}: ${shown}; ${rateLabel}; ${reference}${direction}${deviation}.`+
              ((monthlyBreadth ? s.monthly_omitted_categories : s.omitted_categories)?.[date] ? " Based on 63 of 64 categories." : "");
        button.type = "button";
        button.className = "heatmap-cell";
        button.style.backgroundColor = heatmapColor(score);
        button.style.color = heatmapTextColor(heatmapColor(score));
        button.textContent = Number.isFinite(value) ? value.toFixed(isLaborView() && ["icsa","ccsa"].includes(s.id) ? 1 : s.unit === "share" || s.id === "scb_sentiment" ? 3 : 2) : "—";
        button.dataset.row = rowIndex;
        button.dataset.column = column;
        button.dataset.description = description;
        button.tabIndex = rowIndex === 0 && column === 0 ? 0 : -1;
        button.title = description;
        button.setAttribute("aria-label", description);
        if (current && (date || oil)) {
          const asOf = document.createElement("span");
          asOf.className = "heatmap-asof";
          asOf.textContent = s.source_period || period;
          button.append(asOf);
        }
        cell.append(button);
        if (!average && !current) cell.className = "heatmap-history-column";
        row.append(cell);
      });
      $("heatmap-body").append(row);
      rowIndex++;
    }
  }
  syncHeatmapView();
}
$("heatmap-sort")?.addEventListener("change",()=>{
  const choice=$("heatmap-importance");
  if (choice) {
    choice.value="average";
    choice.parentElement.hidden=$("heatmap-sort").value!=="importance";
  }
  renderHeatmap();
});
$("heatmap-importance")?.addEventListener("change",renderHeatmap);
document.addEventListener("barometer-importance",()=>{
  if (data && $("heatmap-sort")?.value==="importance") renderHeatmap();
});
$("heatmap-rate")?.addEventListener("change",renderHeatmap);
let heatmapMobileView = "current";
function syncHeatmapView() {
  if (!$("heatmap-table")) return;
  const compact = window.matchMedia("(max-width: 640px)").matches,
    fullDesktop = window.matchMedia("(min-width: 1024px)").matches,
    currentOnly = compact && heatmapMobileView === "current";
  $("heatmap-table").classList.toggle("heatmap-current-view", currentOnly);
  $("heatmap-table").closest(".heatmap-scroll").classList.toggle("heatmap-current-scroll", currentOnly);
  $("heatmap-table").closest(".heatmap-scroll").setAttribute("aria-label", currentOnly
    ? "Current values and 2016–2019 pre-pandemic averages; scroll vertically for all measures"
    : fullDesktop ? "All measures heat map, full desktop view"
    : "All measures heat map; scroll horizontally for monthly values");
  const growth=$("heatmap-rate")?.value==="monthly" ? "month-over-month" : "year-over-year";
  $("heatmap-table").caption.textContent = currentOnly
    ? "Current values and 2016–2019 pre-pandemic averages for all measures. Choose Monthly history for the past 12 months. Use arrow keys to move between value cells."
    : "Current value and 2016–2019 pre-pandemic average, followed by 12 monthly observations for all measures, using "+growth+" growth where applicable. Use arrow keys to move between value cells.";
  if ($("heatmap-sort")?.value === "release")
    $("heatmap-table").caption.textContent += " Newest releases first, with unknown dates last.";
  if ($("heatmap-sort")?.value === "distance")
    $("heatmap-table").caption.textContent += " Sorted from most above to most below the pre-pandemic average, in standard deviations.";
  document.querySelectorAll("[data-heatmap-view]").forEach(button => {
    button.setAttribute("aria-pressed", String(button.dataset.heatmapView === heatmapMobileView));
  });
  document.querySelectorAll(".heatmap-group th").forEach(th => th.colSpan = currentOnly ? 3 : 15);
  document.querySelector(".heatmap-hint").textContent = currentOnly
    ? "Tap names for definitions; values for details."
    : fullDesktop ? ""
    : "Scroll for all measures and months. Select a cell for its pre-pandemic average.";
  if (isLaborView()) document.querySelector(".heatmap-hint").textContent = currentOnly ? "Tap names for definitions; values for details." : "Select names for definitions; values for details.";
  $("heatmap-body").querySelectorAll(".definition-row td").forEach(cell=>cell.colSpan=currentOnly ? 3 : 15);
  const active = $("heatmap-body").querySelector('.heatmap-cell[tabindex="0"]');
  if (currentOnly && active?.closest(".heatmap-history-column")) {
    active.tabIndex = -1;
    active.closest("tr").querySelector(".heatmap-cell").tabIndex = 0;
  }
}
document.querySelectorAll("[data-heatmap-view]").forEach(button => button.addEventListener("click", () => {
  heatmapMobileView = button.dataset.heatmapView;
  syncHeatmapView();
  $("heatmap-detail").textContent = "";
}));
window.matchMedia("(max-width: 640px)").addEventListener("change", syncHeatmapView);
window.matchMedia("(min-width: 1024px)").addEventListener("change", syncHeatmapView);
function focusHeatmapCell(button) {
  $("heatmap-body").querySelectorAll('.heatmap-cell[tabindex="0"]').forEach(cell => cell.tabIndex = -1);
  button.tabIndex = 0;
  $("heatmap-detail").textContent = button.dataset.description;
}
$("heatmap-body")?.addEventListener("click", event => {
  const button = event.target.closest(".heatmap-cell");
  if (button) focusHeatmapCell(button);
});
$("heatmap-body")?.addEventListener("focusin", event => {
  if (event.target.matches(".heatmap-cell")) focusHeatmapCell(event.target);
});
$("heatmap-body")?.addEventListener("keydown", event => {
  const button = event.target.closest(".heatmap-cell");
  if (!button) return;
  let row = Number(button.dataset.row), column = Number(button.dataset.column);
  const currentOnly = $("heatmap-table").classList.contains("heatmap-current-view");
  if (event.key === "ArrowRight") column = currentOnly ? column === 0 ? 1 : 14 : column + 1;
  else if (event.key === "ArrowLeft") column = currentOnly ? column === 1 ? 0 : -1 : column - 1;
  else if (event.key === "ArrowDown") row++;
  else if (event.key === "ArrowUp") row--;
  else if (event.key === "Home") column = 0;
  else if (event.key === "End") column = currentOnly ? 1 : 13;
  else return;
  event.preventDefault();
  const next = $("heatmap-body").querySelector(`[data-row="${row}"][data-column="${column}"]`);
  if (next) next.focus();
});
function laborHeatmapVisible(s) {
  if (!isLaborView()) return true;
  if (s.id === "uemp27ov") return false;
  const family=$("labor-heatmap-family").value;
  if (family === "All") return true;
  if (family !== "Overview") return s.family === family;
  if (s.id === "sf_fed_weather_payrolls") return true;
  return new Set(["unrate","u6rate","lns14000060","emratio","lns12300060","civpart","lns11300060","payems_change","ce16ov_change","uspriv_change","usgovt_change","manemp_change","uscons_change","usehs_change","temphelps_change","ces0500000003","ahetpi","eciwag","ecicom","cis1020000000000i","ecigvtwag","ulcnfb","compnfb","comprnfb","real_ces0500000003","wgt_data_overall_overall","wgt_data_overall_job_stayer","wgt_data_overall_job_switcher","adp_worker_type_job_stayers_gross","adp_worker_type_job_changers_gross","indeed_overall_3ma","jtsjor","vacancy_unemployment","jtshir","jtsqur","jtsldr","jtstsr","longterm_share","awhi","initial_claims_per_1000","unemployment_gap","census_labor_shortage","shortage_labor"]).has(s.id);
}
if (isLaborView()) $("labor-heatmap-family").addEventListener("change",()=>{renderHeatmap();syncHeatmapView();});
// Keep native momentum scrolling inside the table. The edge guard backs up
// overscroll containment on browsers that otherwise hand the gesture to the page.
const heatmapScroller = $("heatmap-table")?.closest(".heatmap-scroll");
let heatmapTouch = null;
heatmapScroller?.addEventListener("touchstart", event => {
  heatmapTouch = event.touches.length === 1
    ? {x: event.touches[0].clientX, y: event.touches[0].clientY, lastY: event.touches[0].clientY, axis: null}
    : null;
}, {passive: true});
heatmapScroller?.addEventListener("touchmove", event => {
  if (!heatmapTouch || event.touches.length !== 1) return;
  const touch = event.touches[0], dx = touch.clientX - heatmapTouch.x, dy = touch.clientY - heatmapTouch.y,
    delta = heatmapTouch.lastY - touch.clientY;
  heatmapTouch.lastY = touch.clientY;
  if (!heatmapTouch.axis && Math.max(Math.abs(dx), Math.abs(dy)) >= 3)
    heatmapTouch.axis = Math.abs(dy) >= Math.abs(dx) ? "vertical" : "horizontal";
  if (heatmapTouch.axis === "vertical" && event.cancelable &&
      heatmapAtVerticalEdge(heatmapScroller.scrollTop, heatmapScroller.scrollHeight, heatmapScroller.clientHeight, delta))
    event.preventDefault();
}, {passive: false});
for (const event of ["touchend", "touchcancel"])
  heatmapScroller?.addEventListener(event, () => heatmapTouch = null, {passive: true});
heatmapScroller?.addEventListener("wheel", event => {
  if (!event.ctrlKey && Math.abs(event.deltaY) >= Math.abs(event.deltaX) && event.cancelable &&
      heatmapAtVerticalEdge(heatmapScroller.scrollTop, heatmapScroller.scrollHeight, heatmapScroller.clientHeight, event.deltaY))
    event.preventDefault();
}, {passive: false});
function readDashboardManifest(prefix,initial=false) {
  if (initial && typeof document!=="undefined") {
    const embedded=document.getElementById?.("packaged-dashboard-manifests");
    if (embedded) {
      const manifest=JSON.parse(embedded.textContent)[prefix];
      if (manifest) return Promise.resolve(manifest);
    }
  }
  const url=prefix+"manifest.json?t="+Date.now();
  if (DashboardData.download) return DashboardData.download(url,"no-store");
  return fetch(url,{cache:"no-store"}).then(response=>{
    if (!response.ok) throw Error("Manifest unavailable");
    return response.json();
  });
}
async function loadDashboardSnapshot(manifest,prefix,ids,initial) {
  try {
    return {manifest,snapshot:await DashboardData.load(manifest,prefix,ids)};
  } catch (error) {
    if (!initial) throw error;
    // An older HTML page can outlive its asset files during a deployment.
    const latest=await readDashboardManifest(prefix);
    return {manifest:latest,snapshot:await DashboardData.load(latest,prefix,ids)};
  }
}
function missingChartCatalogs() {
  return dashboardSources.filter(source=>source.prefix!==dataPrefix && (!source.genieOnly || chartGenie) &&
    !appliedCatalogs.some(catalog=>catalog.prefix===source.prefix));
}
function refreshCommandCatalogs(initial=false) {
  if (!catalogRequest) {
    const sources=dashboardSources.filter(source=>source.prefix!==dataPrefix && (!source.genieOnly || chartGenie));
    catalogRequest=Promise.all(sources.map(async source=>{
      const current=foreignCatalogs.get(source.prefix);
      try {
        const manifest=await readDashboardManifest(source.prefix,initial);
        if (current?.version===manifest.version) return current;
        const loaded=await loadDashboardSnapshot(manifest,source.prefix,[],initial);
        const catalog={...source,version:loaded.manifest.version,snapshot:loaded.snapshot};
        foreignCatalogs.set(source.prefix,catalog);
        return catalog;
      } catch {
        return current;
      }
    })).then(catalogs=>catalogs.filter(Boolean)).finally(()=>{catalogRequest=null;});
  }
  return catalogRequest;
}
async function load(initial = false) {
  const request=++loadRequest;
  // A returning default chart can paint before unrelated catalogs arrive too.
  const defaultChart=initial && chartGenie && (!savedView ||
    (!chartAnalysis.length && !scatterView && !savedView.treasuryCurveQuery && !savedView.recessionQuery &&
     !savedView.briefing &&
     selected.length && selected.every(id=>defaultSeries.includes(id))));
  const manifest=readDashboardManifest(dataPrefix,initial);
  // Start the primary snapshot first, including when restoring a saved cross-catalog chart.
  const early=initial && chartGenie ? manifest.then(m=>
    loadDashboardSnapshot(m,dataPrefix,chartInputIds(pendingSelection || selected),true)) : null;
  early?.catch(()=>{}); // Awaited below after any saved projections have been restored.
  const catalogsReady=includeCommandCatalogs ? refreshCommandCatalogs(initial) : [];
  let [m,refreshed]=await Promise.all([manifest,defaultChart ? [] : catalogsReady]);
  if (initial && typeof chartGenie!=="undefined" && chartGenie && selected.some(id=>id.startsWith("projection_"))) {
    try {
      const engine=await budgetProjections();
      projectionItems=await engine.restore(selected);
      if (projectionItems.length) projectionCatalog=engine.snapshot(projectionItems);
    } catch (error) {console.error("Saved budget projections unavailable",error);}
  }
  if (typeof projectionCatalog!=="undefined" && projectionCatalog) refreshed=[...refreshed,projectionCatalog];
  if (version===m.version && refreshed.length===appliedCatalogs.length &&
      refreshed.every((catalog,i)=>catalog===appliedCatalogs[i])) return;
  const needed=chartInputIds(pendingSelection || selected);
  const loaded=await (early || loadDashboardSnapshot(m,dataPrefix,needed,initial));
  m=loaded.manifest;
  const native=loaded.snapshot;
  if (defaultChart) {
    if (request!==loadRequest) return;
    await displayChartSnapshot(request,m,native,[],true);
    const extra=await catalogsReady;
    if (request!==loadRequest || !extra.length) return;
    // Apply the rest as a refresh. Keep any range or series changes made meanwhile.
    return displayChartSnapshot(request,m,native,extra,false);
  }
  if (initial && savedView && needed.some(id=>!native.series.some(series=>series.id===id))) includeCommandCatalogs=true;
  const catalogs=includeCommandCatalogs && initial && !refreshed.length ? await refreshCommandCatalogs(initial) : refreshed;
  return displayChartSnapshot(request,m,native,catalogs,initial);
}
async function displayChartSnapshot(request,m,native,catalogs,initial) {
  // Prefer the direct Freddie Mac series when the Financial catalog is available.
  const financial=catalogs.find(catalog=>catalog.origin==="Financial");
  const joined=financial ? [financial,...catalogs.filter(catalog=>catalog!==financial)] : catalogs;
  const next=joined.length ? DashboardData.combine(native,joined) : native;
  if(initial) {
    const ids=new Set(next.series.map(s=>s.id)),hadSelection=selected.length>0;
    selected=selected.filter(id=>ids.has(id));
    if(hadSelection && !selected.length) selected=defaultSeries.filter(id=>ids.has(id));
  }
  // A selection can change while the new release is downloading.
  const required=()=>[...new Set([...chartInputIds(pendingSelection || selected,next.series),
    ...(chartGenie && briefingView?.model.referenceIds || []),
    ...(chartGenie && calculatorView?.refresh ? quarterlyIds : [])])];
  let selection;
  do {
    const needed=required();
    selection=needed.join("\n");
    // Hydrate an open calculator before committing the release version.
    // A transient history download failure then retries at the next poll.
    await DashboardData.ensure(next,needed);
  } while (selection!==required().join("\n"));
  if (request!==loadRequest) return;
  if (!next.series?.length || next.bea_through !== m.bea_through)
    throw Error("Incomplete data snapshot");
  const followLatest = !data || $("end").value === latest();
  if (chartGenie && briefingView?.command.kind==="spfOutlook") {
    const {engine,command}=briefingView;
    briefingView.model=engine.makeModel(command,next,null,date=>Boolean(next.recessions?.periods.some(
      p=>p.start<=date && date<p.end)));
  }
  data = next;
  appliedCatalogs=catalogs;
  selected=pendingSelection || selected;
  pendingSelection=null;
  selectionRequest++;
  const hadSelection = selected.length > 0;
  selected = selected.filter(id => data.series.some(s => s.id === id));
  if (hadSelection && !selected.length)
    selected = defaultSeries.filter(id => data.series.some(s => s.id === id));
  for (let i=chartAnalysis.length-1;i>=0;i--) {
    if (chartAnalysis[i].ids.some(id=>!data.series.some(series=>series.id===id))) chartAnalysis.splice(i,1);
  }
  if (spendingView || isLaborView()) seriesGroups = data.groups;
  version = m.version;
  $("chart-feedback").textContent="";
  $("status").textContent =
    "PCE through " +
    month(data.bea_through) +
    (data.cpi_through ? " · CPI through " + month(data.cpi_through) : "");
  const excel=$("excel");
  if (excel) excel.href = (isLaborView() ? "labor.xlsx?v=" : spendingView ? "spending.xlsx?v=" : "inflation.xlsx?v=") + version;
  $("recessions").disabled = !data.recessions;
  for (const id of ["start", "end"]) {
    $(id).min = chartHistoryStart();
    $(id).max = chartHistoryEnd();
  }
  syncRateMode();
  pickerVersion=null;
  syncPicker();
  renderSources();
  if (initial) {
    restoreViewRange(savedView);
    if (chartGenie && savedView) await restoreOpenChartGenieView(savedView);
    restoringView=false;
    rememberViewPreferences();
  } else {
    if (followLatest) $("end").value = latest();
    draw();
    if (chartGenie) calculatorView?.refresh?.(next);
  }
  // Reveal the restored chart as soon as it draws, before optional catalogs finish.
  if (chartGenie) document.body.removeAttribute("data-chart-loading");
  // A refreshed snapshot needs fresh request indexes; build them while idle.
  if (chartGenie && !initial) warmChartRequests();
  if (isLaborView()) window.dispatchEvent(new CustomEvent("labor-data-updated", {detail:{version}}));
  if (spendingView) window.dispatchEvent(new CustomEvent("activity-data-updated", {detail:{version}}));
  if (!spendingView && !isLaborView()) window.dispatchEvent(new CustomEvent("inflation-data-updated", {detail:{version,barometerVersion:m.barometer_version || version}}));
  // Let the main chart paint before building secondary UI.
  requestAnimationFrame(()=>setTimeout(()=>{
    if (data!==next) return;
    if ($("series-picker").open) renderPicker();
    if ($("source-dates").open) renderSourceDates();
    renderHeatmap();
  },0));
}
function save(blob, name) {
  const a = document.createElement("a"),
    url = URL.createObjectURL(blob);
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
for (const id of ["start", "end", "rate"])
  $(id)?.addEventListener("change", () => {
    if ($("start").value > $("end").value) $("start").value = $("end").value;
    if (id !== "rate")
      document
        .querySelectorAll("[data-years]")
        .forEach((b) => b.setAttribute("aria-pressed", "false"));
    if (id === "rate") renderSources();
    draw();
  });
document
  .querySelectorAll("[data-years]")
  .forEach((b) => (b.onclick = () => setRange(b.dataset.years)));
$("series-search")?.addEventListener("input", filterPicker);
$("source-dates").addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    $("source-dates").open = false;
    $("source-dates").querySelector("summary").focus();
  }
});
document.addEventListener("pointerdown", (event) => {
  if (!$("source-dates").contains(event.target)) $("source-dates").open = false;
});
$("recessions")?.addEventListener("change", () => {
  renderSources();
  draw();
});
$("series-label-toggle")?.addEventListener("click",()=>{
  setSeriesLabelMode(chartText.seriesLabels==="direct" ? "legend" : "direct");
});
function selectFamily(family) {
  seriesFamily = family;
  document.querySelectorAll("[data-family]").forEach((button) => {
    if (button.tagName === "BUTTON")
      button.setAttribute(
        "aria-pressed",
        String(button.dataset.family === family),
      );
  });
  filterPicker();
  document.querySelector(".picker-options").scrollTop = 0;
}
document.querySelectorAll("button[data-family]").forEach((button) => {
  button.addEventListener("click", () => selectFamily(button.dataset.family));
});
if (!overviewPage) $("series-reset").onclick = () => {
  $("series-search").value = "";
  if (spendingView && manufacturingBasis !== "real") {
    manufacturingBasis = "real";
    renderPicker();
    renderHeatmap();
  }
  selectFamily("All");
  changeSelection([...defaultSeries]);
};
if (!overviewPage) $("series-done").onclick = () => {
  $("series-picker").removeAttribute("open");
  $("series-picker").querySelector("summary").focus();
};
function positionPicker() {
  if (!$("series-picker")?.open) return;
  const box = $("series-picker").getBoundingClientRect();
  const top = window.visualViewport?.offsetTop || 0;
  const height = window.visualViewport?.height || window.innerHeight;
  const below = top + height - box.bottom - 16;
  const above = box.top - top - 16;
  const panel = $("series-picker").querySelector(".series-panel");
  const compact = window.innerWidth <= 640;
  const required=panel.querySelector(".picker-top").offsetHeight+panel.querySelector(".picker-footer").offsetHeight+220;
  const roomy = compact || Math.max(below,above) < required;
  if (roomy) {
    const available=Math.min(640,height-24);
    panel.style.position="fixed";
    panel.style.top=top+Math.max(12,(height-available)/2)+"px";
    panel.style.bottom="auto";
    panel.style.left=compact ? "12px" : Math.max(12,Math.min(box.left,window.innerWidth-452))+"px";
    panel.style.maxHeight=available+"px";
    return;
  }
  const upward=below < required && above > below;
  panel.style.position="absolute";
  panel.style.left="0";
  panel.style.top=upward ? "auto" : "calc(100% + 6px)";
  panel.style.bottom=upward ? "calc(100% + 6px)" : "auto";
  panel.style.maxHeight=Math.min(600,upward ? above : below)+"px";
}
$("series-picker")?.addEventListener("toggle", () => {
  if (!$("series-picker").open) {
    $("series-search").value = "";
    filterPicker();
  } else {
    $("source-dates").open=false;
    closeDateRange();
    if (data && pickerVersion!==version) renderPicker();
    positionPicker();
  }
});
$("source-dates").addEventListener("toggle",()=>{
  if ($("source-dates").open) {
    if (!overviewPage) { $("series-picker").open=false;closeDateRange(); }
    if(data) renderSourceDates();
  }
});
if (overviewPage && typeof IntersectionObserver!=="undefined") {
  const observer=new IntersectionObserver(entries=>{
    if (entries.some(entry=>entry.isIntersecting)) {heatmapVisible=true;renderHeatmap();observer.disconnect();}
  },{rootMargin:"200px"});
  observer.observe(document.querySelector(".heatmap-section"));
}
window.addEventListener("resize", positionPicker);
window.visualViewport?.addEventListener("resize", positionPicker);
document.addEventListener("click", (e) => {
  if ($("series-picker") && !$("series-picker").contains(e.target))
    $("series-picker").removeAttribute("open");
});
$("series-picker")?.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    $("series-picker").removeAttribute("open");
    $("series-picker").querySelector("summary").focus();
  }
});
function chartCSVRestricted(ids) {
  return data.series.some(series=>series.csv_download===false && ids.includes(series.id));
}
function scatterInputIds(model) {
  return [...model.x.ids,...model.plots.flatMap(plot=>plot.axis.ids)];
}
function updateChartDownloadControls(hasData,ids) {
  const restricted=typeof treasuryCurveQuery!=="undefined" && treasuryCurveQuery?.mode==="impliedPath" ? false : chartCSVRestricted(ids);
  $("csv").disabled=!hasData || restricted;
  $("csv").title=restricted ? "CSV is unavailable for charts that include Redfin existing home sales." : "";
  for (const id of ["png","share"]) $(id).disabled=!hasData;
}
function chartCSVRows(series,dates,rate,includeRecessions) {
  return [
    [
      quarterlyChart() ? "quarter" : "date",
      ...series.map(
        (s) =>
          displaySeriesName(s) +
          " (" +
          (isLaborSeries(s) ? (isEmploymentCount(s) ? seriesRateLabel(s,rate) : s.measure_type === "labor_level" || selectedSeriesRate(s,rate) === "level" ? s.level_unit : seriesRateLabel(s,rate)+"; percent") : s.unit === "index" ? "published index; chart uses standard deviations on "+axisSide(s)+" axis" : s.unit === "share"
            ? "share; right axis"
            : seriesRateLabel(s,rate)) +
          (s.unit === "pp" ? "; pp" : "") +
          (s.seasonal_adjustment === "NSA" ? "; NSA" : "") +
          ")",
      ),
      ...(includeRecessions ? ["USREC (NBER recession indicator)"] : []),
    ],
    ...dates.map((x) => [
      quarterlyChart() ? `${x.d.slice(0,4)} Q${+x.d.slice(5)/3}` : x.d,
      ...series.map((s) => (x.closes ? x.closes[s.id] : valuesFor(s, rate)[x.i]) ?? ""),
      ...(includeRecessions ? [recessionFlag(x.d) ?? ""] : []),
    ]),
  ];
}
function pathCSVRows(instance,history) {
  const rows=[history ? ["Series","Month","Percent"] : ["Series","Start (years ahead)","End (years ahead)","Percent"]];
  instance.data.datasets.forEach((dataset,i)=>{
    if (dataset.hidden) return;
    dataset.data.forEach((point,j)=>{
      if (history) rows.push([dataset.label,instance.data.labels[j],point ?? ""]);
      else if (!dataset.stepped || j<10) rows.push([dataset.label,point.x,dataset.stepped?j+1:point.x,point.y]);
    });
  });
  return rows;
}
if (!overviewPage) $("csv").onclick = () => {
  if (typeof treasuryCurveQuery!=="undefined" && treasuryCurveQuery?.mode==="impliedPath")
    return saveChartCSV(pathCSVRows(treasuryCurveChart,treasuryCurveQuery.history));
  const ids=briefingView ? [] : displayedScatter ? scatterInputIds(displayedScatter) : chartInputIds();
  if (chartCSVRestricted(ids)) return;
  let rows;
  if (briefingView) rows=briefingView.engine.csvRows(briefingView.model);
  else if (displayedScatter) {
    const {x,plots,points}=displayedScatter;
    const byDate=new Map(points.map(point=>[point.date,[point.date,point.x,...plots.map(()=>"")]]));
    plots.forEach((plot,index)=>plot.points.forEach(point=>{byDate.get(point.date)[index+2]=point.y;}));
    rows=[["Date",x.axis,...plots.map(plot=>plot.axis.axis)],...byDate.values()];
  } else rows=chartCSVRows(chartSeries(),visibleDates(),$("rate").value,$("recessions").checked);
  for (const dataset of displayedScatter || briefingView ? [] : chart.data.datasets.filter(item=>item.isAnalysis)) {
    rows[0].push(dataset.label);
    rows.slice(1).forEach((row,i)=>row.push(dataset.data[i] ?? ""));
  }
  saveChartCSV(rows);
};
function saveChartCSV(rows) {
  save(
    new Blob(
      [
        rows
          .map((r) =>
            r.map((v) => '"' + String(v).replaceAll('"', '""') + '"').join(","),
          )
          .join("\r\n"),
      ],
      { type: "text/csv;charset=utf-8" },
    ),
    downloadPrefix + "-chart.csv",
  );
};
function chartTitle() {
  if (chartText.title) return chartText.title;
  if (chartText.sfFed && briefingView?.model.kind==="bars") return briefingView.model.title.replace("trend bar chart","inflation trends");
  if (chartText.sfFed && !briefingView && !chartAnalysis.length && selected.length &&
      selected.every(id=>["cpi","core_cpi","headline","core"].includes(id) &&
        selectedSeriesRate(data.series.find(s=>s.id===id),$("rate").value)==="year")) {
    const family=selected.every(id=>id.includes("cpi"))?"CPI":selected.every(id=>!id.includes("cpi"))?"PCE":"CPI and PCE";
    return "12-month "+(selected.every(id=>id.startsWith("core"))?"core ":"")+family+" inflation";
  }
  if (typeof briefingView!=="undefined" && briefingView) return briefingView.model.title;
  if (displayedScatter) return displayedScatter.title;
  const items=selected.map(id=>data.series.find(s=>s.id===id));
  if (typeof chartGenie!=="undefined" && chartGenie && !chartAnalysis.length) {
    const ids=items.map(item=>item.id);
    const release=ids[0]?.match(/^cflmi_ur_(advance|final|revised)_/);
    if (release && ids.every(id=>id.startsWith("cflmi_ur_"+release[1]+"_")))
      return "Chicago Fed Unemployment Forecast · "+release[1][0].toUpperCase()+release[1].slice(1);
    if (ids.length>1 && ids.every(id=>id==="bopgstb" || id.startsWith("trade_balance_ex_"))) return "U.S. Trade Balance";
    if (ids.length===1 && ids[0]==="civpart") return "U.S. Labor Force Participation Rate";
    if (ids.length===2 && ids.includes("supply_headline_pce") && ids.includes("demand_headline_pce"))
      return "Supply and Demand Contributions to Headline PCE Inflation";
    if (ids.length===2 && ids.includes("cpi_contrib_headline_housing") && ids.includes("cpi_contrib_headline_energy"))
      return "Shelter and Energy Contributions to Headline CPI Inflation";
  }
  if (!items.length && typeof chartAnalysis!=="undefined" && chartAnalysis.length===1) return chartAnalysis[0].label;
  if (isLaborView()) return "Labor Market";
  if (spendingView) return items.some(s=>s.contribution_scope==="gdp") ? "Contributions to Real GDP Growth" : "Real Activity";
  if (!items.length) return "Inflation Indicators";
  if (items.length===1 && items[0].contribution_scope==="cyclicalCore")
    return contributionLabel(items[0])+" Contribution to Core PCE Inflation";
  const contributionScopes=new Set(items.filter(s=>s.contribution_scope).map(s=>s.contribution_scope));
  if (typeof chart!=="undefined" && chart?.data.datasets.some(d=>d.stack==="contributions")) {
    const breakdown=contributionBreakdowns[items.map(contributionScope).find(Boolean)];
    if (breakdown?.title) return breakdown.title;
  }
  if (typeof chartGenie!=="undefined" && chartGenie && items.some(s=>s.dashboardOrigin)) {
    if (items.every(s=>s.contribution_scope==="gdp")) return "Contributions to Real GDP Growth";
    if (items.length===1) return displaySeriesName(items[0]);
    const topics=[...dashboardSources.map(({origin})=>origin),projectionOrigin].filter(origin=>items.some(s=>(s.dashboardOrigin || "Inflation")===origin));
    return new Intl.ListFormat("en",{type:"conjunction"}).format(topics);
  }
  if (contributionScopes.size===1)
    return contributionBreakdowns[[...contributionScopes][0]].label+" Inflation Contributions";
  if (items.every(s=>s.measure_type === "probability")) return "Price Pressures Measure";
  if (items.every(s=>s.measure_type === "breadth")) return "Inflation Breadth";
  if (items.every(s=>s.measure_type === "expectation")) return "Inflation Expectations";
  if (items.every(s=>s.measure_type === "momentum")) return "Inflation Shock Momentum";
  if (items.every(s=>s.measure_type === "trend")) return "Underlying Inflation";
  if (items.every(s=>["PCE","CPI"].includes(s.family) && !s.measure_type)) {
    const families=new Set(items.map(s=>s.family));
    return families.size>1 ? "PCE and CPI Inflation" : items[0].family+" Inflation";
  }
  if (items.every(s=>s.family === "Producer & imports")) {
    const producer=items.some(s=>s.id.startsWith("ppi")),imports=items.some(s=>s.id.startsWith("import_"));
    return producer && imports ? "Producer and Import Price Inflation" : producer ? "Producer Price Inflation" : "Import Price Inflation";
  }
  if (items.every(s=>s.family === "Market rents")) return "Market Rent Inflation";
  if (items.every(s=>s.family === "Broad economy")) return "Broad Inflation Measures";
  return "Inflation Indicators";
}
function pngHorizon(rate,quarterly) {
  return {year:"y/y",monthly:"m/m",annualized:"1-mo. ann.",
    quarter:"q/q",quarterAnnualized:"q/q ann.",
    three:quarterly ? "q/q ann." : "3-mo. ann.",six:quarterly ? "2-qtr. ann." : "6-mo. ann."}[rate];
}
function pngUnitLabel(unit) {
  return {percent:"%",pp:"pp",share:"share",ratio:"ratio",zscore:"std. dev.",labor_zscore:"std. dev.",
    cumulative_percent:"% cumulative",normalized_index:"index (base 100)",index_level:"index",usd_billions:"$bn",usd_share:"$/share",
    per_1000:"per 1,000",thousands:"thousands",millions:"millions","percent change at annual rate":"% ann."}[unit?.toLowerCase()] || unit;
}
function pngAnalysisUnits(command,dataset) {
  // Nested transformations use the basis of their input, even after changing the original chart's rate.
  if (command.kind==="periodGrowth") return {unit:"%",horizon:command.window===undefined
    ? {year:"y/y",month:"m/m",quarter:"q/q"}[command.growth]
    : growthWindowLabel(command)+(command.annualize ? " ann." : "")};
  const origin=command.seriesInput || command.gapInput;
  const inherited=origin && pngAnalysisUnits(origin,dataset);
  const basket=command.kind==="exclusionEffect" ? command.basketInput : command;
  if (["pceExclusion","cpiExclusion","inflationOriginal"].includes(basket.kind)) return {unit:command.kind==="exclusionEffect"?"pp":"%",
    horizon:basket.quickQuarterly ? (basket.quarterUnannualized?"3-mo. at quarter-end":"3-mo. ann. at quarter-end") :
      pngHorizon(basket.exclusionRate,basket.quarterly)};
  const inputs=command.ids.map(id=>data.series.find(series=>series.id===id));
  const rates=inputs.map((series,i)=>{
    const rate=command.sourceRates?.[i] || (series && selectedSeriesRate(series,"series"));
    return pngHorizon(rate,series?.frequency==="Quarterly");
  });
  const horizon=inherited ? inherited.horizon : [...new Set(rates.filter(Boolean))].join(" / ");
  const inputUnit=(item,unit)=>item?.measure_type==="published_finance" && item.unit===unit
    ? plottedUnit(item) : pngUnitLabel(unit);
  const publishedUnit=command.sourceUnit || dataset.unit;
  if (command.kind==="residualized") return inherited || {unit:inputUnit(inputs[0],publishedUnit),horizon:rates[0]};
  const unit=inherited?.unit || (horizon && rates.every(Boolean) && !["pp","zscore","labor_zscore"].includes(publishedUnit) ? "%" : inputUnit(inputs[0],publishedUnit));
  if (command.kind==="rebase") return {unit:"index (base 100)"};
  if (!origin && ["cumulative_percent","normalized_index"].includes(publishedUnit)) return {unit:pngUnitLabel(publishedUnit)};
  if (command.kind==="standardize") return {unit:"std. dev.",horizon};
  if (command.kind==="log") return {unit:"log units",horizon};
  if (command.kind==="reference") return {unit:pngUnitLabel(command.sourceUnit || "percent")};
  if (["divide","multiply"].includes(command.kind)) {
    const [left,right]=inputs.map((series,i)=>rates[i] && series?.unit!=="pp" ? "%" : inputUnit(series,series?.unit));
    if (command.kind==="multiply") return {unit:left && right ? left+" × "+right : "product",horizon};
    return {unit:left && right && left!==right ? left+" per "+right : "ratio",horizon};
  }
  const deviation=["relative","relativeTrailing","detrend","hpCycle","trailingCycle","bandpass","difference","subtract"].includes(command.kind);
  const differenceUnit={"%":"pp","% cumulative":"pp","index (base 100)":"index points"}[unit];
  return {unit:deviation && differenceUnit ? differenceUnit : unit,horizon};
}
function pngDatasetUnits(dataset) {
  const analysis=dataset.isAnalysis && typeof chartAnalysis!=="undefined" && chartAnalysis[dataset.analysisIndex];
  if (analysis) return pngAnalysisUnits(analysis,dataset);
  const series=data.series.find(item=>item.id===dataset.seriesId);
  if (!series) return {unit:pngUnitLabel(dataset.unit)};
  const rate=selectedSeriesRate(series,"series");
  const horizon=pngHorizon(rate,series.frequency==="Quarterly");
  const displayed=legendRateLabel(series,"series");
  if (["real_flow","activity_level","probability"].includes(series.measure_type) || rate==="change")
    return {unit:displayed};
  if (series.measure_type==="breadth") return {unit:"% share",horizon:rate==="monthly" ? "annualized m/m inflation" : "12-month inflation",displayed};
  if (series.measure_type==="published_finance") return {unit:displayed};
  const unit=["zscore","labor_zscore","pp"].includes(dataset.unit) || !horizon ? pngUnitLabel(dataset.unit) : "%";
  return {unit,horizon: horizon || (rate==="reported" ? series.horizon : ""),displayed};
}
function pngDataset(dataset) {
  const {unit,horizon,displayed}=pngDatasetUnits(dataset);
  const label=unit==="pp" ? dataset.label.replace(/ \(pp\)$/i,"") : dataset.label;
  const parts=label.split(" · ");
  const index=displayed ? parts.lastIndexOf(displayed) : -1;
  if (index>0) parts.splice(index,1);
  const suffix=[unit,dataset.isAnalysis && horizon ? "("+horizon+" basis)" : horizon].filter(Boolean).join(" ");
  const normalized=unit==="index (base 100)" && label.match(/^(.+) · 100 in (.+)$/);
  let compact;
  if (normalized) {
    const [,name,base]=normalized;
    const primary=chartAnalysis[dataset.analysisIndex]?.ids?.[0];
    const shortened=primary==="pce_detail_real_115" ? "Gasoline & other motor fuel (PCE quantity index)" :
      primary==="pce_detail_price_115" ? "Gasoline & other motor fuel (PCE price index)" : name;
    compact={label:shortened+(dataset.yAxisID==="right" && !shortened.includes("(right axis)") ? " (right axis)" : ""),base};
  }
  if (!compact && suffix && !parts.includes(suffix)) parts.push(suffix);
  return {...dataset,label:compact ? compact.label+" · "+compact.base+" = 100" : parts.join(" · "),
    pngRebase:compact,pngUnit:unit,data:[...dataset.data],
    pointRadius:Array.isArray(dataset.pointRadius) ? dataset.pointRadius.map(radius=>radius*2) : dataset.pointRadius,
    borderWidth:dataset.borderWidth*1.75,borderDash:dataset.borderDash?.map(value=>value*1.75) || []};
}
function canvasLines(ctx, text, width) {
  const lines = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? line + " " + word : word;
    if (ctx.measureText(next).width <= width) {
      line = next;
      continue;
    }
    if (line) lines.push(line);
    line = "";
    for (const character of word) {
      if (line && ctx.measureText(line + character).width > width) {
        lines.push(line);
        line = "";
      }
      line += character;
    }
  }
  if (line) lines.push(line);
  return lines;
}
const exportInsetLegend = {
  id: "exportInsetLegend",
  afterDraw(instance) {
    const {ctx,chartArea:area}=instance;
    if (!area) return;
    const entries=instance.data.datasets.filter(d=>d.data.some(Number.isFinite));
    if (!entries.length) return;
    ctx.save();ctx.font='26px "Source Sans"';
    const maxWidth=Math.min(1040,area.width*.55),lineHeight=32,padding=12;
    const swatch=28,textOffset=padding+swatch+12,textWidth=maxWidth-textOffset-padding;
    const base=entries[0].pngRebase?.base;
    const sharedBase=base && entries.length>1 && entries.every(d=>d.pngRebase?.base===base) ? base+" = 100" : "";
    const rows=entries.map(d=>({d,lines:canvasLines(ctx,(sharedBase ? d.pngRebase.label : d.label)
      .replace(" (right axis)"," · right axis"),textWidth)}));
    const width=Math.min(maxWidth,Math.max(...rows.flatMap(row=>row.lines.map(line=>ctx.measureText(line).width)),
      sharedBase ? ctx.measureText(sharedBase).width : 0)+textOffset+padding);
    const height=rows.reduce((total,row)=>total+row.lines.length*lineHeight+4,0)+2*padding-4+(sharedBase ? 30 : 0);
    const x=area.left+14,y=area.top+12;
    ctx.fillStyle="rgba(255,255,255,.92)";ctx.fillRect(x,y,width,height);
    let top=y+padding;
    ctx.textBaseline="middle";
    for (const {d,lines} of rows) {
      ctx.strokeStyle=d.borderColor;ctx.fillStyle=d.backgroundColor;ctx.lineWidth=Math.min(d.borderWidth || 4,4);
      ctx.setLineDash(d.borderDash || []);
      if ((d.type || instance.config.type) === "bar") ctx.fillRect(x+padding,top+lineHeight/2-6,swatch,12);
      else {ctx.beginPath();ctx.moveTo(x+padding,top+lineHeight/2);ctx.lineTo(x+padding+swatch,top+lineHeight/2);ctx.stroke();}
      ctx.fillStyle="#344b58";
      lines.forEach((line,i)=>ctx.fillText(line,x+textOffset,top+lineHeight/2+i*lineHeight,textWidth));
      top+=lines.length*lineHeight+4;
    }
    if (sharedBase) {
      ctx.font='22px "Source Sans"';
      ctx.fillStyle="#526977";
      ctx.fillText(sharedBase,x+textOffset,top+11,textWidth);
    }
    ctx.restore();
  }
};
function createPathPNG(instance,title) {
  const canvas=document.createElement("canvas"), ctx=canvas.getContext("2d");
  const width=instance.width;
  ctx.font='12px "Source Sans"';
  const source=canvasLines(ctx,$("treasury-curve-source").textContent,width);
  ctx.font='600 18px "Source Sans"';
  const heading=title ? canvasLines(ctx,title,width) : [];
  const top=20+heading.length*24;
  canvas.width=(width+40)*2;
  canvas.height=(top+instance.height+source.length*16+30)*2;
  ctx.scale(2,2);
  ctx.fillStyle="#fff";ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.fillStyle="#243640";ctx.font='600 18px "Source Sans"';
  heading.forEach((line,i)=>ctx.fillText(line,20,34+i*24));
  ctx.drawImage(instance.canvas,20,top,width,instance.height);
  ctx.font='12px "Source Sans"';
  source.forEach((line,i)=>ctx.fillText(line,20,top+instance.height+20+i*16));
  return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(Error("PNG export failed")),"image/png"));
}
async function createChartPNG(title = chartTitle()) {
  await document.fonts.ready;
  if (typeof treasuryCurveQuery!=="undefined" && treasuryCurveQuery?.mode==="impliedPath")
    return createPathPNG(treasuryCurveChart,title);
  if (typeof briefingView!=="undefined" && briefingView) return createBriefingPNG(briefingView,title);
  if (displayedScatter) return createScatterPNG(displayedScatter,title);
  const canvas = document.createElement("canvas");
  canvas.width = 2400;
  canvas.height = 1400;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, 2400, 1400);
  ctx.fillStyle = "#243640";
  ctx.font = '500 44px "Source Sans"';
  if (chartText.sfFed) {ctx.fillStyle=SFFedFormat.heading;ctx.font='700 48px "Source Sans"';}
  const titleLines = canvasLines(ctx, title, 2200);
  titleLines.forEach((line, i) => ctx.fillText(line, 90, 80 + i * 52, 2200));
  ctx.font = '22px "Source Sans"';
  const noteLines = canvasLines(ctx, $("chart-note").textContent.trim().replace("Choose growth rates beside each series; rates and job counts keep published units.","Rates and job counts keep published units; growth rates are labeled in the legend."), 2180);
  const sourceText =
    "Sources: " +
    [
      ...new Set(
        seriesWithIds(chartInputIds(),true).map((s) => s.source),
      ),
      ...($("recessions").checked ? ["NBER dates / FRED USREC"] : []),
    ].join(", ");
  ctx.font = '24px "Source Sans"';
  const sourceLines = canvasLines(ctx, sourceText, 2180);
  const sourceY = 1345 - (sourceLines.length - 1) * 28;
  const noteY = sourceY - 40 - Math.max(0, noteLines.length - 1) * 26;
  const plotTop = titleLines.length ? 120 + (titleLines.length - 1) * 52 : 64;
  const plotHeight = (noteLines.length ? noteY - 35 : sourceY - 45) - plotTop;
  const plot = document.createElement("canvas");
  plot.width = 2200;
  plot.height = plotHeight;
  const datasets=chart.data.datasets.filter(d=>d.data.some(Number.isFinite)).map(pngDataset);
  const gutter=stackLabelSpace(ctx,datasets,30);
  const scales=valueScales(40,datasets,chartYBounds,chartText.valueLabelSizes);
  for (const [id,scale] of Object.entries(scales)) {
    const units=new Set(datasets.filter(d=>d.yAxisID===id).map(d=>d.pngUnit).filter(Boolean));
    if (units.size && [...units].every(unit=>unit==="pp" || unit==="%"))
      scale.title.text=units.size===2 ? "Percent / percentage points" : units.has("pp") ? "Percentage points" : "Percent";
    else if (units.size===1 && /^(?:Percent|Derived values|Value)$/.test(scale.title.text)) scale.title.text=[...units][0];
  }
  const plotConfig = {
    plugins: [recessionPlugin,...(chartText.seriesLabels==="direct" ? [directSeriesLabelsPlugin] : [exportInsetLegend]),chartEventPlugin,chartReferencePlugin],
    type: selectedChartType(),
    data: {
      labels: [...chart.data.labels],
      datasets,
    },
    options: {
      responsive: false,
      animation: false,
      devicePixelRatio: 1,
      layout:{padding:{right:gutter}},
      plugins: {
        recessionBands: recessionOptions(),
        chartEvents: chartEventOptions(30),
        chartReferenceLabels: {fontSize:30},
        directSeriesLabels: {enabled:chartText.seriesLabels==="direct",fontSize:30,gutter},
        legend: { display: false },
        tooltip: { enabled: false },
      },
      scales: labeledAxes({
        x: {
          offset: chart.data.datasets.some(d => d.type === "bar"),
          stacked: chart.data.datasets.some(d=>d.stack==="contributions"),
          grid: { display: false },
          ticks: {
            maxTicksLimit: 7,
            maxRotation: 0,
            font: { size: Math.round(40*(chartText.dateLabelSize || 12)/12), family: "Source Sans" },
            callback: function (v) {
              return chartDateLabel(this.getLabelForValue(v));
            },
          },
        },
        ...scales,
      },40),
    },
  };
  if (chartText.sfFed) SFFedFormat.apply(plotConfig,{exporting:true,unit:scales.y?.title?.text,guide:SFFedFormat.inflation(chart.data.datasets)});
  const c = new Chart(plot,plotConfig);
  ctx.drawImage(plot, 90, plotTop, 2200, plotHeight);
  c.destroy();
  ctx.font = '24px "Source Sans"';
  ctx.fillStyle = "#687d87";
  ctx.font = '22px "Source Sans"';
  noteLines.forEach((line, i) => ctx.fillText(line, 90, noteY + i * 26));
  ctx.font = '24px "Source Sans"';
  sourceLines.forEach((line, i) => ctx.fillText(line, 90, sourceY + i * 28));
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("PNG export failed"));
    }, "image/png"),
  );
}
async function createBriefingPNG({engine,model},title) {
  const canvas=document.createElement("canvas");
  canvas.width=2400;canvas.height=1400;
  const ctx=canvas.getContext("2d");
  ctx.fillStyle="#fff";ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.fillStyle="#243640";ctx.font='600 48px "Source Sans"';
  if (chartText.sfFed) {ctx.fillStyle=SFFedFormat.heading;ctx.font='700 48px "Source Sans"';}
  const headings=canvasLines(ctx,title,2220);
  headings.forEach((line,i)=>ctx.fillText(line,90,80+i*54));
  if (chartText.sfFed) ctx.fillStyle="#222222";
  const subtitleY=82+headings.length*54;
  ctx.font='30px "Source Sans"';ctx.fillText(model.subtitle,90,subtitleY);
  ctx.font='26px "Source Sans"';
  const notes=canvasLines(ctx,model.note+" Source: "+model.source+".",2220);
  const noteY=1350-(notes.length-1)*32;
  notes.forEach((line,i)=>ctx.fillText(line,90,noteY+i*32));
  const plot=document.createElement("canvas");
  plot.width=2220;plot.height=noteY-subtitleY-65;
  const config=engine.configuration(model,true);
  configurePresetBars(config,false);
  labeledAxes(config.options.scales,38);
  applyAxisTickSizes(config.options.scales,"briefing",28/12);
  if (chartText.sfFed) SFFedFormat.apply(config,{briefing:model,exporting:true});
  const renderer=new Chart(plot,config);
  ctx.drawImage(plot,90,subtitleY+24);
  renderer.destroy();
  return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(Error("PNG export failed")),"image/png"));
}
function createScatterPNG(model,title) {
  const canvas=document.createElement("canvas");
  canvas.width=2400;canvas.height=1400;
  const ctx=canvas.getContext("2d");
  ctx.fillStyle="#fff";
  ctx.fillRect(0,0,2400,1400);
  ctx.fillStyle="#203942";
  ctx.font='600 54px "Source Sans"';
  const lines=title ? canvasLines(ctx,title,2220) : [];
  lines.forEach((line,i)=>ctx.fillText(line,90,95+i*60));
  let detail=lines.length ? 145+(lines.length-1)*60 : 82;
  ctx.font='28px "Source Sans"';
  ctx.fillStyle="#49636d";
  ctx.fillText(model.summary,90,detail);
  for (const {axis,points,regression,color} of model.plots) {
    if (model.plots.length===1 && !regression) continue;
    ctx.fillStyle=model.plots.length===1 ? ScatterChart.fitColor : color;
    ctx.font='600 29px "Source Sans"';
    const fitName=regression?.degree>1 ? "Polynomial regression (order "+regression.degree+")" : "Linear regression";
    const label=model.plots.length===1 ? fitName : axis.name+" · "+points.length.toLocaleString("en")+" paired";
    for (const line of canvasLines(ctx,[label,regression?.equation,regression?.statistic].filter(Boolean).join("   ·   "),2220)) {
      detail+=41;
      ctx.fillText(line,90,detail);
    }
  }
  ctx.font='25px "Source Sans"';
  const sources=canvasLines(ctx,"Sources: "+model.sources.join(", "),2220);
  const sourceTop=1340-(sources.length-1)*29;
  ctx.fillStyle="#49636d";
  sources.forEach((source,i)=>ctx.fillText(source,90,sourceTop+i*29));
  ctx.strokeStyle="#d3e1e5";
  ctx.beginPath();ctx.moveTo(90,sourceTop-43);ctx.lineTo(2310,sourceTop-43);ctx.stroke();
  const top=detail+29;
  const plot=document.createElement("canvas");
  plot.width=2220;plot.height=sourceTop-60-top;
  const config=ScatterChart.configuration(model,{width:plot.width,exporting:true});
  labeledAxes(config.options.scales,38);
  applyAxisTickSizes(config.options.scales,"scatter",32/13);
  const renderer=new Chart(plot,config);
  ctx.drawImage(plot,90,top);
  renderer.destroy();
  return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob ? resolve(blob) : reject(Error("PNG export failed")),"image/png"));
}
async function exportChart(mode, title) {
  const button = $(mode === "share" ? "share" : "png"),
    status = $("share-status");
  if (button.disabled) return;
  button.disabled = true;
  status.hidden = true;
  const filename = downloadPrefix + "-" + (treasuryCurveQuery?.mode==="impliedPath"?"rate-path":$("end").value) + ".png";
  try {
    const blob = await createChartPNG(title);
    if (mode === "share") {
      const file = new File([blob], filename, { type: "image/png" });
      if (navigator.share && navigator.canShare?.({ files: [file] })) {
        try {
          await navigator.share({ files: [file] });
          return;
        } catch (error) {
          if (error.name === "AbortError") return;
        }
      }
    }
    save(blob, filename);
    if (mode === "share") {
      status.textContent =
        "Chart downloaded as a PNG. You can share it from your downloads.";
      status.hidden = false;
    }
  } catch {
    status.textContent = "Unable to prepare the chart. Please try again.";
    status.hidden = false;
  } finally {
    button.disabled = false;
  }
}
function createPngTitleDialog() {
  const dialog = document.createElement("dialog");
  dialog.className = "png-title-dialog";
  dialog.setAttribute("aria-labelledby", "png-title-heading");
  dialog.innerHTML = `
    <form>
      <h2 id="png-title-heading"></h2>
      <label for="png-title">Chart title <span>(optional)</span></label>
      <input id="png-title" type="text" maxlength="140" aria-describedby="png-title-help" autofocus>
      <p id="png-title-help"></p>
      <div class="png-title-actions">
        <button type="button">Cancel</button>
        <button type="submit"></button>
      </div>
    </form>`;
  const input = dialog.querySelector("input");
  dialog.querySelector('[type="button"]').onclick = () => dialog.close();
  dialog.querySelector("form").onsubmit = event => {
    event.preventDefault();
    const title = input.value.trim(), mode = dialog.dataset.exportMode;
    dialog.close();
    void exportChart(mode, title);
  };
  document.body.append(dialog);
  return dialog;
}
let pngTitleDialog;
function showExportTitleDialog(mode) {
  pngTitleDialog ||= createPngTitleDialog();
  pngTitleDialog.dataset.exportMode=mode;
  const sharing=mode==="share";
  pngTitleDialog.querySelector("#png-title-heading").textContent=sharing ? "Share chart" : "Save chart as PNG";
  pngTitleDialog.querySelector("#png-title-help").textContent=sharing ? "Leave blank to share without a title." : "Leave blank to save without a title.";
  pngTitleDialog.querySelector('[type="submit"]').textContent=sharing ? "Share chart" : "Save PNG";
  const input=pngTitleDialog.querySelector("input");
  input.value=treasuryCurveQuery?.mode==="impliedPath" ? $("treasury-curve-title").textContent : chartTitle();
  pngTitleDialog.showModal();
  input.select();
}
if (!overviewPage) $("png").onclick = () => showExportTitleDialog("download");
if (!overviewPage) $("share").onclick = () => showExportTitleDialog("share");
let overviewAsset, nowcastAsset;
async function loadOverview(initial) {
  const request=++loadRequest;
  // The first load reads the data named in the page itself, without waiting
  // for a manifest request; the published manifest is checked right after.
  initial=initial===true;
  const listed=await readDashboardManifest(dataPrefix,initial);
  if (version===listed.version && overviewAsset===listed.browser_data && nowcastAsset===listed.nowcasts) {
    if (listed.forecast_revisions) window.dispatchEvent(new CustomEvent("forecast-revisions",{detail:listed.forecast_revisions}));
    return;
  }
  const {manifest,snapshot}=await loadDashboardSnapshot(listed,dataPrefix,[],initial);
  const oil=snapshot.heatmap_oil || [];
  const next={...snapshot,series:[...snapshot.series.filter(series=>!series.chart_only),...oil]};
  if (oil.length) {
    next.series_releases={...snapshot.series_releases};
    for (const item of oil) if (item.source_release_date) {
      next.series_releases[item.id]={period:item.source_as_of,date:item.source_release_date,kind:"Released",url:item.source_url};
    }
  }
  if (request!==loadRequest) return;
  if (!next.series?.length || next.bea_through!==manifest.bea_through) throw Error("Incomplete data snapshot");
  const embedded=$("inflation-nowcast-measures");
  let nowcasts;
  if (embedded && manifest.nowcasts && manifest.nowcasts!==nowcastAsset &&
      !(initial && manifest.nowcasts===listed.nowcasts)) {
    nowcasts=await DashboardData.download(manifest.nowcasts);
    if (request!==loadRequest) return;
    if (!nowcasts.headline || !nowcasts.core) throw Error("Incomplete monthly nowcasts");
    embedded.textContent=JSON.stringify(nowcasts);
  }
  nowcastAsset=manifest.nowcasts;
  data=next;
  overviewAsset=manifest.browser_data;
  if (spendingView || laborView) seriesGroups=data.groups;
  version=manifest.version;
  const period=month(data.bea_through);
  $("status").textContent=laborView ? "Payrolls through "+period
    : spendingView ? "Data through "+month(data.latest_month || data.bea_through)
      : "PCE through "+period+(data.cpi_through ? " · CPI through "+month(data.cpi_through) : "");
  const topic=laborView ? "labor" : spendingView ? "activity" : "inflation";
  window.dispatchEvent(new CustomEvent(topic+"-data-updated",{detail:{version,barometerVersion:manifest.barometer_version || version,nowcasts}}));
  if ($("source-dates").open) renderSourceDates();
  renderHeatmap();
}
const refreshDashboard=overviewPage ? loadOverview : load;
const startup=refreshDashboard(true).catch((error) => {
  if (chartGenie) document.body.removeAttribute("data-chart-loading");
  console.error("Dashboard load failed",error);
  if ($("chart-feedback")) $("chart-feedback").textContent="Unable to load the data. Please refresh to try again.";
  $("status").textContent="Data unavailable";
});
if (overviewPage) startup.then(()=>refreshDashboard().catch(()=>{}));
else startup.then(warmChartRequests);
let initialReleaseCheck=startup;
if (chartGenie) {
  // The HTML (including its embedded manifest) may predate the release.
  const checkRelease=async()=>{
    if (document.visibilityState==="visible" &&
        (!data || missingChartCatalogs().length || version!==(await readDashboardManifest(dataPrefix)).version))
      await refreshDashboard();
  };
  initialReleaseCheck=startup.then(async()=>{
    await checkRelease().catch(()=>{});
    // A cold page may have reached an edge midway through a deployment.
    // Retry missing catalogs only, before interpreting the first request.
    if (!data || missingChartCatalogs().length) {
      await new Promise(resolve=>setTimeout(resolve,1500));
      await checkRelease().catch(error=>console.error("Catalog refresh failed",error));
    }
  });
  window.addEventListener("pageshow",event=>{if (event.persisted) checkRelease().catch(()=>{});});
}
function refreshVisibleDashboard() {
  if (document.visibilityState === "visible")
    void startup.then(()=>refreshDashboard()).catch(()=>{});
}
document.addEventListener("visibilitychange",refreshVisibleDashboard);
setInterval(refreshVisibleDashboard,300000);


let chartStyleMenu, styledSeries, styleColorPicker, gridlineMenu, axisEditMenu;
function openChartEditMenu(target,anchor,instance) {
  if (!axisEditMenu) {
    axisEditMenu=document.createElement("dialog");
    axisEditMenu.className="chart-style-menu chart-axis-edit-menu";
    axisEditMenu.addEventListener("click",event=>{
      if (event.target===axisEditMenu) axisEditMenu.close();
    });
    document.body.append(axisEditMenu);
  }
  if (target.kind==="date" || target.kind==="value") {
    const dates=target.kind==="date";
    const label=dates ? "date label" : target.id==="x" ? "x-axis tick label" : "y-axis number";
    const getSize=()=>(dates ? chartText.dateLabelSize :
      chartText.valueLabelSizes?.[target.key] ?? instance.scales[target.id].getLabelItems()[0]?.font.size) || 12;
    axisEditMenu.setAttribute("aria-label",label[0].toUpperCase()+label.slice(1)+" font size");
    axisEditMenu.innerHTML='<div class="chart-axis-font"><button type="button" aria-label="Decrease '+label+' size">−</button><output aria-live="polite"></output><button type="button" aria-label="Increase '+label+' size">+</button></div>';
    const [smaller,larger]=axisEditMenu.querySelectorAll("button");
    const showSize=()=>{
      const size=getSize();
      axisEditMenu.querySelector("output").textContent=size+" px";
      smaller.disabled=size<=10;
      larger.disabled=size>=28;
    };
    for (const [button,change] of [[smaller,-2],[larger,2]]) button.onclick=()=>{
      if (!dates && !instance.canvas) {axisEditMenu.close();return;}
      const before=captureChartEdit();
      const size=Math.max(10,Math.min(28,getSize()+change));
      if (dates) {chartText.dateLabelSize=size;draw();}
      else {
        (chartText.valueLabelSizes ||= {})[target.key]=size;
        setValueTickSize(instance.config.options.scales[target.id],size);
        instance.update("none");
        rememberViewPreferences();
      }
      showSize();
      rememberChartEdit(before);
    };
    showSize();
  } else {
    const seriesLabel=target.kind==="seriesLabel";
    const label=seriesLabel ? "Series label" : target.key==="x" || target.id==="path:x" ? "X-axis label" : "Y-axis label";
    axisEditMenu.setAttribute("aria-label","Edit "+label.toLowerCase());
    axisEditMenu.innerHTML='<form><label>'+label+'<input type="text" maxlength="120" autofocus></label><button type="submit">Apply</button><button type="button" class="style-remove">Delete label</button></form>';
    const form=axisEditMenu.querySelector("form"), input=form.querySelector("input");
    input.value=target.text;
    form.onsubmit=event=>{
      event.preventDefault();
      const before=captureChartEdit(), text=input.value.trim();
      if (seriesLabel) {
        delete chartText.hiddenSeriesLabels?.[target.key];
        const labels=chartText.seriesLabelText ||= {};
        if (text) labels[target.key]=text;
        else delete labels[target.key];
      } else if (target.key) {
        delete chartText.hiddenAxisTitles?.[target.key];
        if (text) chartText[target.key]=text;
        else delete chartText[target.key];
      } else {
        delete chartText.hiddenAxisTitles?.[target.id];
        const titles=chartText.extraAxisTitles ||= {};
        if (text) titles[target.id]=text;
        else delete titles[target.id];
      }
      axisEditMenu.close();
      if (target.auxiliaryView && instance.canvas) {
        applyAuxiliaryAxisStyles(instance.config.options.scales,target.auxiliaryView);
        instance.update("none");
        rememberViewPreferences();
      } else draw();
      rememberChartEdit(before);
    };
    form.querySelector('button[type="button"]').onclick=()=>{
      const before=captureChartEdit();
      if(seriesLabel)(chartText.hiddenSeriesLabels ||= {})[target.key]=true;
      else (chartText.hiddenAxisTitles ||= {})[target.key || target.id]=true;
      axisEditMenu.close();
      if(target.auxiliaryView && instance.canvas){
        applyAuxiliaryAxisStyles(instance.config.options.scales,target.auxiliaryView);
        instance.update("none");rememberViewPreferences();
      }else draw();
      rememberChartEdit(before);
    };
  }
  axisEditMenu.showModal();
  axisEditMenu.style.left=Math.max(12,Math.min(anchor.left,innerWidth-axisEditMenu.offsetWidth-12))+"px";
  axisEditMenu.style.top=Math.max(12,Math.min(anchor.bottom+8,innerHeight-axisEditMenu.offsetHeight-12))+"px";
  axisEditMenu.querySelector("input")?.select();
}
function openGridlineMenu(anchor) {
  if (!gridlineMenu) {
    gridlineMenu=document.createElement("dialog");
    gridlineMenu.className="chart-style-menu chart-gridline-menu";
    gridlineMenu.setAttribute("aria-label","Chart gridlines");
    gridlineMenu.innerHTML='<button type="button" class="style-remove">Remove gridlines</button>';
    gridlineMenu.firstElementChild.onclick=()=>{
      gridlineMenu.close();
      setChartGridlines(true);
    };
    gridlineMenu.addEventListener("click",event=>{
      if (event.target===gridlineMenu) gridlineMenu.close();
    });
    document.body.append(gridlineMenu);
  }
  gridlineMenu.showModal();
  gridlineMenu.style.left=Math.max(12,Math.min(anchor.left,innerWidth-gridlineMenu.offsetWidth-12))+"px";
  gridlineMenu.style.top=Math.max(12,Math.min(anchor.bottom+8,innerHeight-gridlineMenu.offsetHeight-12))+"px";
}
function spectrumColor(hue,saturation,brightness) {
  const channel=offset=>{
    const sector=(offset+hue/60)%6;
    const value=brightness*(1-saturation*Math.max(0,Math.min(sector,4-sector,1)));
    return Math.round(255*value).toString(16).padStart(2,"0");
  };
  return "#"+channel(5)+channel(3)+channel(1);
}
function bindStyleColorPicker(host) {
  const plane=host.querySelector(".style-color-plane"), marker=plane.firstElementChild;
  const hueInput=host.querySelector("input");
  let color, hue=0, saturation=1, brightness=1;
  function paint() {
    plane.style.setProperty("--spectrum-hue",hue);
    marker.style.left=saturation*100+"%";
    marker.style.top=(1-brightness)*100+"%";
    marker.style.background=color;
    plane.setAttribute("aria-label","Color saturation "+Math.round(saturation*100)+"%, brightness "+
      Math.round(brightness*100)+"%. Use the arrow keys to adjust.");
    hueInput.value=String(hue);
  }
  function choose() {
    const chosen=spectrumColor(hue,saturation,brightness);
    if (chosen===color) paint();
    else {
      color=chosen;
      paint();
      setChartStyle({color:chosen});
    }
  }
  hueInput.addEventListener("input",()=>{
    hue=Number(hueInput.value);
    choose();
  });
  plane.addEventListener("click",event=>{
    if (event.detail===0) return;
    const box=plane.getBoundingClientRect();
    saturation=Math.max(0,Math.min(1,(event.clientX-box.left)/box.width));
    brightness=Math.max(0,Math.min(1,(box.bottom-event.clientY)/box.height));
    choose();
  });
  plane.addEventListener("keydown",event=>{
    const direction={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,1],ArrowDown:[0,-1]}[event.key];
    if (!direction) return;
    event.preventDefault();
    const step=event.shiftKey ? .1 : .02;
    saturation=Math.max(0,Math.min(1,saturation+direction[0]*step));
    brightness=Math.max(0,Math.min(1,brightness+direction[1]*step));
    choose();
  });
  return {
    sync(value) {
      if (value===color) return;
      color=ChartCommands.commandColor(value) || "#000000";
      const [r,g,b]=[1,3,5].map(i=>parseInt(color.slice(i,i+2),16)/255);
      brightness=Math.max(r,g,b);
      const spread=brightness-Math.min(r,g,b);
      saturation=brightness ? spread/brightness : 0;
      if (spread) {
        const sector=brightness===r ? (g-b)/spread : brightness===g ? 2+(b-r)/spread : 4+(r-g)/spread;
        hue=Math.round((sector*60+360)%360);
      }
      paint();
    }
  };
}
function initBarWidthControl() {
  const control=document.createElement("div");
  control.className="style-bar-width";
  control.innerHTML='<label>Bar width <output></output><input aria-label="Bar width" type="range" min="15" max="100" step="1"></label><button type="button">Reset width</button>';
  chartStyleMenu.querySelector(".style-chart-types").after(control);
  const slider=control.querySelector("input");
  const update=width=>{
    if (styledSeries?.preset) {
      if (width==null) delete chartText.presetBarWidth;
      else chartText.presetBarWidth=width;
      drawBriefing();
      rememberViewPreferences();
    } else {
      const bars=stackedChartDatasets();
      if (bars.some(d=>d.seriesId===styledSeries))
        for (const {seriesId} of bars) chartStyles[seriesId]={...chartStyles[seriesId],barWidth:width};
      setChartStyle({barWidth:width});
    }
    syncBarWidthControl();
  };
  slider.oninput=()=>update(slider.valueAsNumber/100);
  control.querySelector("button").onclick=()=>update(undefined);
}
function syncBarWidthControl() {
  const control=chartStyleMenu.querySelector(".style-bar-width");
  if (styledSeries?.pathIndex!==undefined) {control.hidden=true;return;}
  const preset=styledSeries?.preset;
  const dataset=chart.data.datasets.find(d=>preset ? (d.type || chart.config.type)==="bar" :
    typeof styledSeries==="number" ? d.analysisIndex===styledSeries : d.seriesId===styledSeries);
  control.hidden=!preset && dataset?.type!=="bar";
  if (control.hidden) return;
  const width=preset ? chartText.presetBarWidth ?? dataset?.barPercentage ?? .9 : dataset.barPercentage ?? .9;
  const value=Math.round(width*100);
  control.querySelector("input").value=value;
  control.querySelector("output").textContent=value+"%";
}
function initChartStyleMenu() {
  const hint=document.createElement("p");hint.id="chart-style-hint";hint.className="chart-style-hint";hint.hidden=true;
  hint.textContent="Click a series to change its style.";
  $("chart").parentElement.before(hint);
  const onStyleCapabilityChange=()=>{
    if (chartMouseSeen) return;
    if (chartStyleMenu.open) chartStyleMenu.close();
    if (data && chart) draw();
  };
  // Some hybrid devices report touch-only media capabilities even while a mouse is in use.
  const detectMouse=event=>{
    if (event.pointerType!=="mouse") return;
    const wasEnabled=desktopChartStyling();
    chartMouseSeen=true;
    document.removeEventListener("pointermove",detectMouse,true);
    document.removeEventListener("pointerdown",detectMouse,true);
    if (!wasEnabled && data && chart) draw();
  };
  document.addEventListener("pointermove",detectMouse,true);
  document.addEventListener("pointerdown",detectMouse,true);
  matchMedia(chartStylePointerQuery).addEventListener("change",onStyleCapabilityChange);
  chartStyleMenu=document.createElement("dialog");
  chartStyleMenu.className="chart-style-menu";
  chartStyleMenu.setAttribute("aria-labelledby","chart-style-heading");
  chartStyleMenu.innerHTML='<div class="style-menu-heading"><h3 id="chart-style-heading"></h3><button type="button" aria-label="Close chart style">×</button></div><div class="style-chart-types" role="group" aria-label="Selected series chart type"><button type="button" data-chart-style="bar">Bars</button><button type="button" data-chart-style="line">Lines</button></div><div class="style-colors" role="group" aria-label="Preset series colors"></div><div class="style-custom-color" role="group" aria-label="Custom series color"><button type="button" class="style-color-plane" aria-label="Color saturation and brightness"><span aria-hidden="true"></span></button><input class="style-color-hue" type="range" min="0" max="360" step="1" aria-label="Color hue"></div><div class="style-lines" role="group" aria-label="Line style"></div><button type="button" class="style-stack style-remove" hidden>Stack contribution bars</button><button type="button" class="style-remove">Remove series</button>';
  initBarWidthControl();
  chartStyleMenu.querySelector("button").onclick=()=>chartStyleMenu.close();
  chartStyleMenu.querySelector(".style-stack").onclick=()=>{
    const enabled=!stackedChartDatasets().some(d=>d.seriesId===styledSeries);
    setContributionStack(enabled);
    refreshChartStyleMenu();
  };
  chartStyleMenu.querySelector(".style-remove:not(.style-stack)").onclick=async ()=>{
    const target=styledSeries;
    chartStyleMenu.close();
    if (target?.pathIndex!==undefined) {
      stylePathSeries([target.pathIndex],()=>({hidden:true}));
      return;
    }
    if (typeof target==="number") {
      removeChartAnalysis(target);
      draw();renderSources();
    } else {
      await changeSelection(selected.filter(id=>id!==target));
    }
    (document.querySelector(".series-style-trigger") || document.querySelector(".chart-commands > summary"))
      ?.focus({preventScroll:true});
  };
  chartStyleMenu.querySelectorAll("[data-chart-style]").forEach(button => {
    button.onclick = () => setChartStyle({type:button.dataset.chartStyle});
  });
  const colorNames=["Blue","Burgundy","Teal","Ochre","Violet","Slate","Clay","Green"];
  [...colors,"#447457"].forEach((color,i)=>{
    const button=document.createElement("button");button.type="button";
    button.setAttribute("aria-label",colorNames[i]);button.dataset.color=color;
    button.style.setProperty("--option-color",color);
    button.onclick=()=>setChartStyle({color});
    chartStyleMenu.querySelector(".style-colors").append(button);
  });
  styleColorPicker=bindStyleColorPicker(chartStyleMenu.querySelector(".style-custom-color"));
  for (const line of ["regular","bold","dashed","dotted"]) {
    const button=document.createElement("button");button.type="button";button.dataset.line=line;
    button.textContent=line[0].toUpperCase()+line.slice(1);button.onclick=()=>setChartStyle(["dashed","dotted"].includes(line) ? {line} : {line,width:undefined});
    chartStyleMenu.querySelector(".style-lines").append(button);
  }
  chartStyleMenu.addEventListener("click",event=>{
    if (event.target!==chartStyleMenu) return;
    const box=chartStyleMenu.getBoundingClientRect();
    if (event.clientX<box.left || event.clientX>box.right || event.clientY<box.top || event.clientY>box.bottom) chartStyleMenu.close();
  });
  // A style change redraws the legend, so the button that opened the menu is gone; return focus to its replacement.
  chartStyleMenu.addEventListener("close",()=>setTimeout(()=>{
    const focused=document.activeElement;
    if (!styleTriggerLabel || chartStyleMenu.open || (focused && focused!==document.body && !chartStyleMenu.contains(focused))) return;
    [...document.querySelectorAll(".series-style-trigger")].find(button=>button.getAttribute("aria-label")===styleTriggerLabel)?.focus();
  }));
  document.body.append(chartStyleMenu);
}
let styleTriggerLabel=null;
function configureStyleTrigger(button,dataset,target,label) {
  button.classList.add("series-style-trigger");
  button.type="button";
  button.style.setProperty("--series-color",dataset.borderColor);
  button.style.setProperty("--series-weight",dataset.borderWidth+"px");
  button.dataset.type=dataset.type;
  button.dataset.line=datasetLinePattern(dataset);
  button.setAttribute("aria-label","Style: "+label);
  button.title="Change series style";
  button.onclick=()=>openChartStyle(target,button.getBoundingClientRect());
}
function refreshChartStyleMenu() {
  syncBarWidthControl();
  const analysis=typeof styledSeries==="number";
  const path=styledSeries?.pathIndex!==undefined;
  const dataset=path ? treasuryCurveChart?.data.datasets[styledSeries.pathIndex] :
    chart.data.datasets.find(d=>analysis ? d.analysisIndex===styledSeries : !d.isAnalysis && d.seriesId===styledSeries);
  if (!dataset) return false;
  chartStyleMenu.classList.toggle("path-style",path);
  const remove=chartStyleMenu.querySelector(".style-remove:not(.style-stack)");
  remove.disabled=path && treasuryCurveChart.data.datasets.filter(d=>!d.hidden).length<2;
  const label=analysis || path ? dataset.label : displaySeriesName(data.series.find(s=>s.id===styledSeries));
  chartStyleMenu.querySelector("h3").textContent=label;
  styleColorPicker.sync(dataset.borderColor);
  chartStyleMenu.querySelectorAll("[data-color]").forEach(button=>button.setAttribute("aria-pressed",String(button.dataset.color===dataset.borderColor)));
  const style=path ? treasuryCurveQuery.styles?.[dataset.pathKey] : analysis ? chartAnalysis[styledSeries].style : chartStyles[styledSeries];
  const line=style?.line || (datasetLinePattern(dataset));
  chartStyleMenu.querySelectorAll("[data-line]").forEach(button=>button.setAttribute("aria-pressed",String(button.dataset.line===line)));
  chartStyleMenu.querySelectorAll("[data-chart-style]").forEach(button =>
    button.setAttribute("aria-pressed",String(button.dataset.chartStyle===dataset.type)));
  chartStyleMenu.querySelector(".style-lines").hidden=dataset.type!=="line" || path && dataset.pathMarker;
  const stackButton=chartStyleMenu.querySelector(".style-stack");
  const parts=dataset.type==="bar" && !analysis ? plottedContributionParts() : [];
  stackButton.hidden=!parts.some(s=>s.id===styledSeries) || !matchingContributionBars(parts);
  stackButton.textContent=dataset.stack==="contributions" ? "Separate contribution bars" : "Stack contribution bars";
  return true;
}
function openChartStyle(target,box,widthOnly=false) {
  if (!widthOnly && !desktopChartStyling() && target?.pathIndex===undefined) return;
  styledSeries=target;
  chartStyleMenu.classList.toggle("width-only",widthOnly);
  if (widthOnly) {
    chartStyleMenu.querySelector("h3").textContent="Bar style";
    syncBarWidthControl();
  } else if (!refreshChartStyleMenu()) return;
  styleTriggerLabel=document.activeElement?.classList.contains("series-style-trigger") ? document.activeElement.getAttribute("aria-label") : null;
  chartStyleMenu.style.left=Math.max(12,Math.min(box.left,innerWidth-312))+"px";
  chartStyleMenu.showModal();
  chartStyleMenu.style.top=Math.max(12,Math.min(box.bottom+8,innerHeight-chartStyleMenu.offsetHeight-12))+"px";
}
function setChartStyle(change) {
  if (styledSeries?.pathIndex!==undefined) {
    stylePathSeries([styledSeries.pathIndex],()=>change);
    refreshChartStyleMenu();
    return;
  }
  if (typeof styledSeries==="number") {
    const command=chartAnalysis[styledSeries];
    command.style={...command.style,...change};
  } else {
    chartStyles[styledSeries]={...chartStyles[styledSeries],...change};
  }
  draw();renderSources();refreshChartStyleMenu();
  const top = chartStyleMenu.getBoundingClientRect().top;
  chartStyleMenu.style.top = Math.max(12, Math.min(top, innerHeight - chartStyleMenu.offsetHeight - 12)) + "px";
}

if (!overviewPage) initChartStyleMenu();


// Browser-only analysis uses the chart's selected rates, units and frequency.
const normalizeCommandName = value => value.toLowerCase().normalize("NFKD")
  .replace(/[\u0300-\u036f]/g,"").replace(/\b(?:infaltoin|infaltion)\b/g,"inflation")
  .replace(/(?<=\d)\s*[- ]?\s*(?:yrs?\.?|years?)\b/g," year")
  .replace(/&/g," and ").replace(/['’]/g,"").replace(/[^a-z0-9]+/g," ").trim();
// Index builds read the same names many times; remember each reading key.
const commandSeriesKeys=new Map();
const commandSeriesKey = value => {
  const known=commandSeriesKeys.get(value);
  if (known!==undefined) return known;
  const key=readCommandSeriesKey(value);
  if (commandSeriesKeys.size>=200000) commandSeriesKeys.clear();
  if (typeof value==="string") commandSeriesKeys.set(value,key);
  return key;
};
const readCommandSeriesKey = value => normalizeCommandName(value)
  .replace(/^the /,"").replace(/\blabour\b/g,"labor")
  .replace(/\butilisation\b/g,"utilization").replace(/\bnon farm\b/g,"nonfarm")
  .replace(/\bunemployemnt\b|\bunemployement\b/g,"unemployment")
  .replace(/\bparticpation\b/g,"participation")
  .replace(/\b(unemployment|jobless) rates\b/g,"$1 rate");
const formatAnalysisValue = value => new Intl.NumberFormat("en-US", {maximumSignificantDigits:5}).format(value);
const analysisPeriod = (first, last) => {
  if (first===last) return chartDateLabel(first);
  if (first.slice(5)==="01" && last.slice(5)==="12")
    return first.slice(0,4)===last.slice(0,4) ? first.slice(0,4) : first.slice(0,4)+"–"+last.slice(0,4);
  return first+" to "+last;
};
const analysisObservationCount = count => count+(count===1?" observation":" observations");
const dallasCommandNames=["Trimmed mean","Trimmed mean inflation","Trimmed PCE inflation","PCE trimmed mean",
  "Dallas inflation","Dallas Fed inflation","Dallas Fed","Dallas trimmed mean","Dallas Fed trimmed mean inflation"];
const categoryPriceTerms={
  // BEGIN generated categoryPriceTerms
  "cpi_shelter":["CPI shelter"],
  "housing":["housing services","PCE housing services"],
  "food":["food","PCE food"],
  "services":["service","services","PCE service","PCE services"],
  "goods":["goods","PCE goods"],
  "core_goods":["core goods","core PCE goods","core goods PCE"],
  "core_services":["core service","core services","core PCE service","core PCE services","core services PCE"],
  "pce_nonhousing_services":["nonhousing core services","core services excluding housing","supercore","super core","non-housing services","non-housing core services"],
  "durables":["durable goods","PCE durable goods"],
  "nondurables":["nondurable goods","PCE nondurable goods","non-durable goods"],
  "energy":["energy","PCE energy"],
  "health":["health care","healthcare","PCE health care"],
  "cpi_food":["CPI food"],
  "cpi_energy":["CPI energy"],
  "cpi_core_goods":["CPI core goods","core goods CPI"],
  "cpi_services_ex_energy":["CPI services excluding energy","CPI services ex energy"],
  // END generated categoryPriceTerms
};
const priceCommandAliases={
  // BEGIN generated priceCommandAliases
  "cpi":["cpi prices","cpi price growth","headline cpi prices","headline cpi price growth","consumer price index"],
  "headline":["price","prices","price inflation","price growth","price changes","price change","price increases","price increases overall","inflation rate","consumer prices","consumer price inflation","growth in prices","headline prices","headline price growth","headline price inflation","pce prices","headline pce prices","pce price growth"],
  "core":["core prices","core price inflation","core price growth","core price changes","core consumer prices","core consumer price inflation","core pce prices","core pce price growth","core pce price inflation"],
  "core_cpi":["core cpi prices","core cpi price growth","core cpi price inflation"],
  "sticky_cpi":["sticky prices","sticky price inflation"],
  "flexible_cpi":["flexible prices","flexible price inflation"],
  // END generated priceCommandAliases
  ...Object.fromEntries(Object.entries(categoryPriceTerms).map(([id,terms])=>[
    id,terms.flatMap(term=>[term+" price",term+" prices",term+" price inflation",term+" price growth",
      term+" price changes","prices for "+term,"prices of "+term].map(normalizeCommandName)),
  ])),
};
const cyclicalRateAliases=new Map(["cyclical","acyclical"].flatMap(kind=>
  [kind,kind+" inflation",kind+" pce","core "+kind,"core "+kind+" inflation",kind+" core",
    kind+" core inflation",kind+" core pce",kind+" core pce inflation",kind+" pce inflation",
    kind+" pce core","core pce "+kind,"core pce "+kind+" inflation"].map(alias=>[alias,kind+"_pce"])));
const preferredCommandSeries=new Map([
  ...cyclicalRateAliases,
  ...Object.entries(priceCommandAliases).flatMap(([id,names])=>names.map(name=>[name,id])),
  ...dallasCommandNames.map(name=>[normalizeCommandName(name),"trimmed"]),
  // BEGIN generated defaults
  ["adp","ner_pulse"],
  ["adp jobs","ner_pulse"],
  ["adp employment","ner_pulse"],
  ["adp payrolls","ner_pulse"],
  ["adp private payrolls","ner_pulse"],
  ["adp payroll","ner_pulse"],
  ["adp private sector jobs","ner_pulse"],
  ["adp hiring","ner_pulse"],
  ["adp jobs report","ner_pulse"],
  ["adp employment report","ner_pulse"],
  ["adp national employment report","ner_pulse"],
  ["adp weekly","ner_pulse"],
  ["adp weekly jobs","ner_pulse"],
  ["adp weekly payrolls","ner_pulse"],
  ["adp weekly employment","ner_pulse"],
  ["adp ner","ner_pulse"],
  ["adp ner pulse","ner_pulse"],
  ["ner pulse","ner_pulse"],
  ["adp job change","ner_pulse"],
  ["adp job changes","ner_pulse"],
  ["adp job gains","ner_pulse"],
  ["adp job growth","ner_pulse"],
  ["adp jobs change","ner_pulse"],
  ["adp jobs changes","ner_pulse"],
  ["adp jobs gains","ner_pulse"],
  ["adp jobs growth","ner_pulse"],
  ["adp payroll change","ner_pulse"],
  ["adp payroll changes","ner_pulse"],
  ["adp payroll gains","ner_pulse"],
  ["adp payroll growth","ner_pulse"],
  ["adp payrolls change","ner_pulse"],
  ["adp payrolls changes","ner_pulse"],
  ["adp payrolls gains","ner_pulse"],
  ["adp payrolls growth","ner_pulse"],
  ["adp employment change","ner_pulse"],
  ["adp employment changes","ner_pulse"],
  ["adp employment gains","ner_pulse"],
  ["adp employment growth","ner_pulse"],
  ["adp private payroll change","ner_pulse"],
  ["adp private payroll changes","ner_pulse"],
  ["adp private payroll gains","ner_pulse"],
  ["adp private payroll growth","ner_pulse"],
  ["adp private employment change","ner_pulse"],
  ["adp private employment changes","ner_pulse"],
  ["adp private employment gains","ner_pulse"],
  ["adp private employment growth","ner_pulse"],
  ["adp weekly job change","ner_pulse"],
  ["adp weekly job changes","ner_pulse"],
  ["adp weekly job gains","ner_pulse"],
  ["adp weekly job growth","ner_pulse"],
  ["adp weekly payroll change","ner_pulse"],
  ["adp weekly payroll changes","ner_pulse"],
  ["adp weekly payroll gains","ner_pulse"],
  ["adp weekly payroll growth","ner_pulse"],
  ["adp weekly employment change","ner_pulse"],
  ["adp weekly employment changes","ner_pulse"],
  ["adp weekly employment gains","ner_pulse"],
  ["adp weekly employment growth","ner_pulse"],
  ["adp wages","adp_worker_type_all_workers_gross"],
  ["adp wage growth","adp_worker_type_all_workers_gross"],
  ["adp pay","adp_worker_type_all_workers_gross"],
  ["adp pay growth","adp_worker_type_all_workers_gross"],
  ["adp pay insights","adp_worker_type_all_workers_gross"],
  ["adp earnings","adp_worker_type_all_workers_gross"],
  ["job seekers","unemploy"],
  ["number of job seekers","unemploy"],
  ["unemployed workers","unemploy"],
  ["number of unemployed people","unemploy"],
  ["people looking for work","unemploy"],
  ["unemployment rate","unrate"],
  ["unemployment","unrate"],
  ["employment","payems_change"],
  ["nonfarm payrolls","payems_change"],
  ["non farm payrolls","payems_change"],
  ["payrolls","payems_change"],
  ["payroll gains","payems_change"],
  ["job gains","payems_change"],
  ["job growth","payems_change"],
  ["monthly job gains","payems_change"],
  ["monthly payroll changes","payems_change"],
  ["monthly payroll growth","payems_change"],
  ["payroll change","payems_change"],
  ["job openings","jtsjol"],
  ["vacancies","jtsjol"],
  ["number of job openings","jtsjol"],
  ["total vacancies","jtsjol"],
  ["job vacancies","jtsjol"],
  ["open jobs","jtsjol"],
  ["jolts openings","jtsjol"],
  ["job openings rate","jtsjor"],
  ["vacancy rate","jtsjor"],
  ["hiring rate","jtshir"],
  ["hire rate","jtshir"],
  ["hires rate","jtshir"],
  ["quit rate","jtsqur"],
  ["mortgage rates","mortgage_rate_30y"],
  ["cpi inflation","cpi"],
  ["headline","headline"],
  ["headline measure","headline"],
  ["inflation","headline"],
  ["pce inflation","headline"],
  ["pce","headline"],
  ["headline pce","headline"],
  ["headline pce inflation","headline"],
  ["core","core"],
  ["core measure","core"],
  ["core pce","core"],
  ["core pce inflation","core"],
  ["core inflation","core"],
  ["core cpi","core_cpi"],
  ["core cpi inflation","core_cpi"],
  ["federal deficit to gdp","federal_deficit_gdp"],
  ["housing services inflation","housing"],
  ["housing services","housing"],
  ["core goods inflation","core_goods"],
  ["core goods","core_goods"],
  ["core goods pce","core_goods"],
  ["core pce goods","core_goods"],
  ["pce core goods","core_goods"],
  ["core services","core_services"],
  ["core services pce","core_services"],
  ["core pce services","core_services"],
  ["pce core services","core_services"],
  ["supercore","pce_nonhousing_services"],
  ["super core","pce_nonhousing_services"],
  ["supercore PCE","pce_nonhousing_services"],
  ["super core PCE","pce_nonhousing_services"],
  ["supercore inflation","pce_nonhousing_services"],
  ["super core inflation","pce_nonhousing_services"],
  ["nonhousing services","pce_nonhousing_services"],
  ["non housing services","pce_nonhousing_services"],
  ["nonhousing service","pce_nonhousing_services"],
  ["non housing service","pce_nonhousing_services"],
  ["nonhousing services inflation","pce_nonhousing_services"],
  ["non housing services inflation","pce_nonhousing_services"],
  ["non housing core services","pce_nonhousing_services"],
  ["services excluding housing","pce_nonhousing_services"],
  ["services ex housing","pce_nonhousing_services"],
  ["core services excluding housing","pce_nonhousing_services"],
  ["core goods cpi","cpi_core_goods"],
  ["core cpi goods","cpi_core_goods"],
  ["cpi core goods","cpi_core_goods"],
  ["core services cpi","cpi_services_ex_energy"],
  ["core cpi services","cpi_services_ex_energy"],
  ["cpi core services","cpi_services_ex_energy"],
  ["cpi services excluding energy","cpi_services_ex_energy"],
  ["atlanta fed sticky measure","sticky_cpi"],
  ["sticky measure","sticky_cpi"],
  ["6-month treasury bill","treasury_6m"],
  ["6 month t bill","treasury_6m"],
  ["6 month treasury bill yield","treasury_6m"],
  ["producer prices","ppi"],
  ["layoff rate","jtsldr"],
  ["vacancy unemployment ratio","vacancy_unemployment"],
  ["real hourly earnings","real_ces0500000003"],
  ["cbo natural rate","nrou"],
  ["natural rate of unemployment","nrou"],
  ["cbo natural rate of unemployment","nrou"],
  ["cbo noncyclical unemployment rate","nrou"],
  ["job posting","job_postings_indeed"],
  ["job postings","job_postings_indeed"],
  ["online job postings","job_postings_indeed"],
  ["indeed job postings","job_postings_indeed"],
  ["private domestic final sales","real_private_final"],
  ["private domestic final purchases","real_private_final"],
  ["final sales to private domestic purchasers","real_private_final"],
  ["financial conditions","nfci"],
  ["fed balance sheet","walcl"],
  ["federal reserve balance sheet","walcl"],
  ["federal receipts","federal_receipts"],
  ["federal outlays","federal_outlays"],
  ["federal deficit","federal_deficit"],
  ["federal debt","federal_debt_gross"],
  ["public debt to gdp","federal_debt_public_gdp"],
  ["federal debt to gdp","federal_debt_public_gdp"],
  ["federal receipts to gdp","federal_receipts_gdp"],
  ["federal outlays to gdp","federal_outlays_gdp"],
  ["federal net interest to gdp","federal_net_interest_gdp"],
  ["private sector job openings","jts1000jol"],
  ["private sector job openings rate","jts1000jor"],
  ["hwi","barnichon_hwi"],
  ["barnichon hwi","barnichon_hwi"],
  ["barnichons hwi","barnichon_hwi"],
  ["help wanted index","barnichon_hwi"],
  ["composite help wanted index","barnichon_hwi"],
  ["barnichons help wanted index","barnichon_hwi"],
  ["residential investment quantity index","bea_qty_a011ra_q"],
  ["real residential investment quantity index","bea_qty_a011ra_q"],
  ["real residential fixed investment quantity index","bea_qty_a011ra_q"],
  ["housing investment quantity index","bea_qty_a011ra_q"],
  ["quantity index for residential investment","bea_qty_a011ra_q"],
  ["quantity index for real residential investment","bea_qty_a011ra_q"],
  ["budget balance","federal_budget_balance"],
  // END generated defaults
]);
const commonIndicatorNames={
  // BEGIN generated commonIndicatorNames
  "consumer_sentiment":["Michigan sentiment","UMich sentiment","Michigan consumer sentiment"],
  "consumer_conditions":["Michigan current conditions"],
  "consumer_expectations":["Michigan consumer expectations"],
  "exp_mich_1":["Michigan 1-year inflation expectations","Michigan one-year inflation expectations"],
  "exp_mich_5_10":["Michigan 5-to-10-year inflation expectations","Michigan long-term inflation expectations"],
  "unrate":["U3","U-3","jobless rate","headline jobless rate"],
  "civpart":["LFP","LFPR","LFP rate","participation rate"],
  "emratio":["EPOP","employment to population","employment ratio"],
  "icsa":["initial jobless claims","weekly initial jobless claims","weekly initial unemployment claims","new unemployment claims"],
  "ccsa":["continuing jobless claims","continued unemployment claims"],
  "jtsqur":["quit rate","resignation rate","worker quits rate"],
  "housing_starts":["residential construction starts","new housing starts","housing units started"],
  "new_home_sales":["new house sales","new homes sold"],
  "housing_permits":["building permits","residential permits","housing units authorized"],
  "industrial_production":["IP index","industrial output"],
  "real_disposable_income":["real DPI","real after tax income"],
  "cpi_shelter":["CPI shelter inflation","CPI housing shelter"],
  "cpi_rent":["rent of primary residence","tenant rent inflation"],
  "cpi_oer":["OER","owners equivalent rent","imputed homeowners rent"],
  "mortgage_rate_30y":["30 year mortgage rate","30y mortgage rate"],
  "cpi":["CPI-U","all items CPI","headline consumer prices"],
  "headline":["PCE price index","PCE deflator","overall PCE"],
  "median_cpi":["Cleveland Fed median CPI"],
  "core":["PCE excluding food and energy","core PCE deflator"],
  "core_cpi":["CPI excluding food and energy","core consumer price index"],
  "u6rate":["U6","U-6","underemployment rate","broad jobless rate","labor underutilization rate"],
  "median_pce":["Cleveland Fed median PCE"],
  "market_core":["market based core PCE"],
  "cpi_ex_shelter":["CPI without shelter","CPI excluding shelter"],
  "trimmed_cpi":["Cleveland Fed trimmed CPI","trimmed mean CPI"],
  "ppi":["producer prices","final demand PPI","producer inflation"],
  "ppi_core":["core PPI","PPI ex food energy and trade"],
  "import_prices":["import price index","import inflation"],
  "import_nonfuel":["nonfuel import prices","import prices without fuel"],
  "gdp_prices":["GDP deflator","GDP inflation"],
  "zillow_zori":["ZORI","Zillow observed rents","Zillow market rent"],
  "exp_market_5_5":["5y5y breakeven","five year five year forward inflation"],
  "exp_bie":["BIE","Atlanta Fed business inflation expectations"],
  "ce16ov_change":["household survey employment change","CPS employment change","household jobs change"],
  "jtsldr":["layoff rate","layoffs and discharges rate"],
  "eciwag":["private ECI wages","ECI private wages and salaries"],
  "ecicom":["private ECI compensation","ECI private compensation"],
  "sahmrealtime":["Sahm rule","Sahm recession indicator"],
  "nrou":["NAIRU","natural unemployment rate"],
  "unemployment_gap":["jobless gap","CBO unemployment gap"],
  "real_gdi":["GDI","gross domestic income"],
  "output_gap":["GDP gap","CBO output gap"],
  "gdpnow_atlanta":["Atlanta Fed GDPNow"],
  "gdpnow_ny":["NY Fed GDP nowcast"],
  "real_income":["inflation adjusted personal income"],
  "real_income_ex_transfers":["real income excluding transfers","real personal income less transfers"],
  "personal_saving_rate":["savings rate","personal savings rate"],
  "real_residential":["residential fixed investment","housing investment NIPA"],
  "housing_completions":["housing units completed"],
  "fhfa_house_prices":["FHFA HPI","FHFA home prices"],
  "real_business":["business fixed investment","nonresidential fixed investment","private nonresidential investment"],
  "real_intellectual":["IP investment","intellectual property investment"],
  "real_inventory_investment":["inventory accumulation","change in private inventories","inventory investment"],
  "tfp":["multifactor productivity","Solow residual"],
  "real_government":["government purchases","government spending"],
  "real_state_local":["state and local spending"],
  "real_exports":["exports","total real exports"],
  "real_imports":["imports","total real imports"],
  "real_net_exports":["net exports","real net trade","NX"],
  "gscpi":["NY Fed supply chain pressure index","global supply chain pressures"],
  "epu":["EPU","economic policy uncertainty","policy uncertainty index"],
  "news_sentiment":["SF Fed news sentiment","news sentiment index"],
  "domestic_purchases_prices":["domestic purchases deflator"],
  "ismi":["inflation shock momentum index","inflation momentum"],
  "stl_price_pressures":["STLPPM","St Louis Fed inflation pressure probability"],
  "real_gdp_per_capita":["GDP per person","per capita GDP"],
  "real_gdp_gdi_average":["GDP GDI average"],
  "housing_under_construction":["housing units under construction"],
  "real_data_centers":["data center investment","data centre investment","real data center investment","real data centers investment","investment in data centers","data centers","data center construction"],
  "census_idea":["Census IDEA","Census activity index"],
  "vehicle_assemblies":["auto production","car production","motor vehicle output"],
  "tfp_util":["utilization adjusted TFP","adjusted TFP"],
  "bbscdi":["Beige Book disruptions","Beige Book supply chains"],
  "scb_sentiment":["supply bottlenecks","supply chain bottlenecks"],
  "epu_monetary":["monetary policy uncertainty","monetary EPU"],
  "epu_fiscal":["fiscal policy uncertainty","fiscal EPU"],
  "shortage":["Caldara shortage index","shortage index Caldara et al"],
  "shortage_labor":["Caldara labor shortages","Caldara labor shortage index"],
  "census_labor_shortage":["Census labor shortages","QPC labor shortage"],
  "census_materials":["QPC materials shortages","insufficient materials"],
  "census_orders":["QPC insufficient orders","lack of orders"],
  "longterm_share":["long term unemployment share","long term unemployed share"],
  "sf_fed_weather_payrolls":["weather adjusted payrolls","weather adjusted jobs","SF Fed weather adjusted employment"],
  "wgt_data_overall_overall":["Atlanta Fed overall wage growth tracker","overall wage tracker"],
  "indeed_overall":["Indeed posted wage growth","Indeed overall wage growth"],
  "jtstsr":["separation rate","total separation rate"],
  // END generated commonIndicatorNames
};
function detailedIndicatorNames(series) {
  const aliases=commonIndicatorNames[series.id] || [];
  const demographic=series.name.match(/^(Unemployment Rate|Labor Force Participation Rate|Employment[–-]Population Ratio) [–-] (.+)$/i);
  const payroll=series.name.match(/^All Employees, (.+?) · Monthly change$/i);
  const hourly=series.name.match(/^Average Hourly Earnings of All Employees, (.+)$/i);
  const tracker=series.name.match(/^Wage Growth Tracker: (.+)$/i);
  const adp=series.name.match(/^ADP Pay Insights: (.+)$/i);
  const indeed=series.name.match(/^Indeed Wage Tracker: (.+)$/i);
  const main=[series.name,series.provider_name,displaySeriesName(series),legendSeriesName(series)]
    .filter((name,index,names)=>name && names.indexOf(name)===index);
  const variants=main.flatMap(ChartCommands.indicatorNameVariants);
  if (series.chart_only && series.real_counterpart) {
    const real=data.series.find(item=>item.id===series.real_counterpart);
    if (real) {
      for (const name of [displaySeriesName(real),...(commonIndicatorNames[real.id] || [])]) {
        const subject=name.replace(/^real /i,"");
        variants.push("nominal "+subject,subject+" in current dollars");
      }
    }
  }
  if (demographic) {
    const [,metric,group]=demographic;
    const population=group.match(/^25-54/i) ? ["prime age","prime aged","age 25-54","ages 25-54","25-54","25 to 54","ages 25 to 54"]
      : group.match(/^16-19/i) ? ["teen","teenage","teens","age 16-19","ages 16-19","16-19","16 to 19","ages 16 to 19"]
      : group==="Black or African American" ? ["Black","African American"]
      : group==="Hispanic or Latino" ? ["Hispanic","Latino"] : [group];
    const metrics=metric.startsWith("Unemployment") ? ["unemployment rate","unemployment","jobless rate"]
      : metric.startsWith("Labor") ? ["participation rate","labor force participation","LFP","LFPR"] : ["EPOP","employment population ratio"];
    variants.push(...population.flatMap(name=>metrics.flatMap(term=>[name+" "+term,term+" for "+name,term+" "+name])));
  }
  if (payroll) variants.push(payroll[1]+" payrolls",payroll[1]+" jobs",payroll[1]+" employment change");
  if (hourly) variants.push(hourly[1]+" hourly earnings",hourly[1]+" hourly pay","AHE "+hourly[1]);
  if (tracker) variants.push("Atlanta wage tracker "+tracker[1],"wage growth tracker "+tracker[1],"Atlanta Fed wage growth tracker "+tracker[1]);
  if (adp) variants.push("ADP pay growth "+adp[1],"ADP wages "+adp[1]);
  if (indeed) variants.push("Indeed posted wage growth "+indeed[1],"Indeed wages "+indeed[1]);
  if (series.contribution_scope) variants.push(series.name.replace(/ contribution to /i," effect on "));
  return [...aliases,...variants];
}
const sourceAwareAliases={
  // BEGIN generated sourceAwareAliases
  "ner_pulse":["adp","adp jobs","adp employment","adp payrolls","adp private payrolls","adp payroll","adp private sector jobs","adp hiring","adp jobs report","adp employment report","adp national employment report","adp weekly","adp weekly jobs","adp weekly payrolls","adp weekly employment","adp ner","adp ner pulse","ner pulse","adp job change","adp job changes","adp job gains","adp job growth","adp jobs change","adp jobs changes","adp jobs gains","adp jobs growth","adp payroll change","adp payroll changes","adp payroll gains","adp payroll growth","adp payrolls change","adp payrolls changes","adp payrolls gains","adp payrolls growth","adp employment change","adp employment changes","adp employment gains","adp employment growth","adp private payroll change","adp private payroll changes","adp private payroll gains","adp private payroll growth","adp private employment change","adp private employment changes","adp private employment gains","adp private employment growth","adp weekly job change","adp weekly job changes","adp weekly job gains","adp weekly job growth","adp weekly payroll change","adp weekly payroll changes","adp weekly payroll gains","adp weekly payroll growth","adp weekly employment change","adp weekly employment changes","adp weekly employment gains","adp weekly employment growth"],
  "adp_worker_type_all_workers_gross":["adp wages","adp wage growth","adp pay","adp pay growth","adp pay insights","adp earnings"],
  "exp_mich_1":["Michigan expected inflation next year","Michigan households inflation next year"],
  "unemploy":["people who are out of work","number of people with no job","number of people unemployed"],
  "icsa":["first time claims","first time jobless claims","new unemployment filings","DOL new jobless claims"],
  "ccsa":["still on unemployment insurance","DOL ongoing claims","ongoing unemployment claims"],
  "jtshir":["BLS hiring rate","share of jobs hired","JOLTS hiring share","employer hiring share"],
  "jtsqur":["JOLTS quit share","share of jobs quitting","BLS quits share","share of workers quitting"],
  "housing_starts":["new homes being built","new houses getting built","new houses started"],
  "real_pce":["households spending real","inflation adjusted household spending","consumer spending adjusted for prices"],
  "cpi_rent":["rent people pay","apartment rent inflation","rental price inflation"],
  "cpi":["overall cost of living","consumer costs","prices people pay"],
  "median_cpi":["Cleveland middle CPI reading","Cleveland Fed median consumer price growth","Cleveland center of CPI basket"],
  "trimmed":["Dallas Fed inflation without the extremes","Dallas Fed prices excluding extremes","Dallas trimmed PCE prices"],
  "median_pce":["Cleveland median PCE prices","Cleveland Fed middle PCE reading"],
  "pce_nonhousing_services":["core services prices outside housing","PCE services without housing or energy","underlying nonhousing services prices"],
  "mct":["New York Fed underlying price trend","NY Fed core inflation trend","underlying trend NY Fed","New York Fed trend estimate"],
  "cpi_food":["food prices at the store","CPI food prices","food price inflation"],
  "sticky_cpi":["sticky prices Atlanta Fed","Atlanta Fed slow moving prices","sticky inflation Atlanta","slow changing CPI"],
  "flexible_cpi":["Atlanta Fed fast moving prices","flexible prices Atlanta Fed","Atlanta flexible inflation"],
  "exp_ny_1":["NY Fed consumer inflation expectations next year","NY Fed households expected inflation next year"],
  "exp_bie":["Atlanta Fed business cost expectations","Atlanta firms unit cost expectations"],
  "lns11300060":["prime age share in labor force","prime age participation","prime age working or looking"],
  "lns12300060":["prime age share with a job","prime age employed share","employment share age 25 to 54"],
  "jtsldr":["JOLTS layoff share","firms laying people off rate","BLS share laid off"],
  "vacancy_unemployment":["vacancies per job seeker","job openings for every person unemployed","vacancies per unemployed worker","openings per jobless person","jobs per unemployed person"],
  "eciwag":["BLS private sector wage cost index","private wage ECI","wages in the private ECI","private sector wage costs from BLS","employment cost wages private"],
  "nrou":["CBO full employment unemployment rate","CBO equilibrium unemployment","CBO structural jobless rate"],
  "real_private_final":["private domestic final demand","domestic private sales excluding inventory"],
  "output_gap":["CBO potential gap","distance from CBO potential","output relative to CBO potential"],
  "gdpnow_atlanta":["Atlanta Fed tracking estimate for GDP","Atlanta GDP model","Atlanta Fed GDP nowcast"],
  "personal_saving_rate":["savings share of after tax income","share of income saved","saving out of income"],
  "gscpi":["New York Fed measure of global shipping pressure","NY Fed supply bottleneck measure","NY Fed global supply chain gauge"],
  "nfci":["Chicago Fed credit conditions","Chicago Fed financial conditions gauge"],
  "stl_price_pressures":["St Louis Fed chance inflation above 2.5","St Louis chance PCE exceeds 2.5","St Louis Fed inflation probability"],
  "longterm_share":["long term unemployment share","long term share of unemployment","six months unemployed share","share unemployed 27 weeks or longer"],
  "sf_fed_weather_payrolls":["SF Fed jobs adjusted for weather","SF Fed payrolls excluding weather","weather controlled job growth","weather adjusted job gains"],
  "wgt_data_overall_overall":["Atlanta wage tracker overall","Atlanta Fed median wage growth","Atlanta Fed pay tracker overall"],
  "wgt_data_overall_job_switcher":["Atlanta Fed pay for job changers","Atlanta Fed wage growth for people who change jobs","Atlanta pay switchers","wage tracker switchers","worker pay after switching jobs"],
  "wgt_data_overall_job_stayer":["Atlanta Fed pay for job stayers","Atlanta wage growth for people who keep their jobs","Atlanta pay stayers","wage tracker stayers","workers who stayed in jobs"],
  "lns17100000":["jobless to employed","unemployment to employment flow","unemployed finding jobs"],
  "lns17400000":["employed to jobless","employment to unemployment flow","workers going from jobs to unemployment"],
  // END generated sourceAwareAliases
};
function commandAliases(series) {
  if (series.quantity_index) return [series.name,series.code,series.id,...series.aliases];
  if (series.measure_type==="pce_detail") return [displaySeriesName(series),series.name,series.code,...series.aliases].filter(Boolean);
  if (series.measure_type==="cpi_detail") return [series.name,series.code,"CPI "+series.price_category,
    series.price_category+" CPI",series.provider_name];
  const treasuryHorizon=series.id.match(/^exp_market_(1|5|10)$/)?.[1];
  return [...new Set([legendSeriesName(series),displaySeriesName(series),series.contribution_scope ? "" : pickerSeriesName(series),
    series.name,series.provider_name,series.code,series.id,...(series.aliases || []),...(sourceAwareAliases[series.id] || []),
    ...detailedIndicatorNames(series),
    series.id==="headline" ? "inflation" : "",
    ...(series.measure_type==="breadth" ? commandBreadthAliases(series) : []),
    ...(priceCommandAliases[series.id] || []),
    ...[...cyclicalRateAliases].filter(([,id])=>id===series.id).map(([alias])=>alias),
    ...({industrial_production:["Total industrial production"],capacity_utilization:["Total capacity utilization"],
      ces0500000003:["Private sector hourly earnings","Total private average hourly earnings"],
      ces0500000011:["Total private average weekly earnings"],payems_change:["Total nonfarm payroll change"]}[series.id] || []),
    series.id==="core"?"core PCE inflation":series.id==="headline"?"headline PCE inflation":"",
    ...(series.id==="headline" ? ["headline inflation","headline measure","PCE"] : []),
    ...(series.id==="core" ? ["core measure","Core inflation"] : []),
    ...(series.id==="sticky_cpi" ? ["Atlanta Fed sticky measure","Atlanta Fed sticky CPI","Atlanta sticky measure","sticky measure","sticky price measure"] : []),
    ...(series.id==="real_gdp" ? ["GDP","GDP growth","real GDP growth"] : []),
    ...(series.id==="real_pce" ? ["PCE","real PCE","consumer spending","real consumer spending","real spending","consumption","real consumption"] : []),
    ...(series.id==="real_goods" ? ["PCE goods","real goods","real goods spending"] : []),
    ...(series.id==="real_services" ? ["PCE services","real services","real services spending"] : []),
    ...(treasuryHorizon ? [treasuryHorizon+"yr breakeven",treasuryHorizon+"yr breakevens",
      treasuryHorizon+"-year breakeven",treasuryHorizon+"-year Treasury breakeven"] : []),
    ...(series.id==="vacancy_unemployment" ? ["V/U ratio","VU ratio","VU"] : []),
    ...(series.id==="payems_change" ? ["Employment","Nonfarm payrolls","Non-farm payrolls","Payrolls","Payroll gains","Job gains","Job growth","Monthly job gains"] : []),
    ...(series.id==="jtsjol" ? ["Job openings","Vacancies","Number of job openings"] : []),
    ...(series.id==="jtsjor" ? ["Job openings rate","Vacancy rate"] : []),
    ...(series.id==="unemploy" ? ["Job seekers","Number of job seekers","Unemployed workers","People looking for work"] : []),
    ...(series.id==="nrou" ? ["CBO natural rate","Natural rate of unemployment","CBO noncyclical unemployment rate"] : []),
    ...(series.id==="pce_nonhousing_services" ? ["Supercore","Supercore inflation","Nonhousing core services inflation"] : []),
    ...(series.id==="housing" ? ["Housing services inflation"] : []),
    ...(series.id==="core_goods" ? ["Core goods inflation","Core goods PCE","Core PCE goods"] : []),
    ...(series.id==="core_services" ? ["Core services PCE","Core PCE services"] : []),
    ...(series.id==="pce_nonhousing_services" ? ["Supercore","Super core","Supercore inflation","Super core inflation",
      "Nonhousing services","Non-housing services","Non-housing services inflation","Non-housing core services","Services excluding housing"] : []),
    ...(series.id==="real_retail" ? ["Real retail sales","Inflation-adjusted retail sales"] : []),
    joltsFlowLabels[series.id],
    ...(series.id==="jtsqur" ? ["Quit rate","JOLTS quits rate"] : []),
    ...(series.id==="ulcnfb" ? ["Nonfarm business unit labor costs","Unit labor costs in nonfarm business"] : []),
    ...(series.id==="ces0500000003" ? ["Average hourly earnings","Hourly earnings","AHE"] : []),
    ...(series.id==="real_ces0500000003" ? ["Real hourly earnings"] : []),
    ...(series.id==="real_private_final" ? ["Private domestic final sales","Private domestic final purchases","Final sales to private domestic purchasers"] : []),
    ...(series.id==="trimmed" ? dallasCommandNames : []),
    ...(series.id==="mct" ? ["New York Fed core inflation trend","New York","NY Fed trend","New York Fed trend","New York Fed measure","New York Fed trend measure","NY Fed measure"] : []),
  ].filter(name=>typeof name==="string" && name.trim()))];
}
function commandBreadthAliases(series) {
  const family=series.family, threshold={ge3:"3 percent or higher",ge4:"4 percent or higher",lt0:"below zero"}[series.id.split("_").at(-1)];
  const weight=series.id.includes("_weighted_") ? "expenditure weighted" : "equal weight";
  return [family+" breadth "+threshold+" "+weight,weight+" "+family+" breadth "+threshold];
}
const unemploymentNames=["unemployment","unemployment rate","unemployment rates","jobless rate","jobless rates","joblessness"];
const participationNames=["participation","participation rate","participation rates","labor force participation","labor force participation rate","lfp","lfpr"];
const epopNames=["epop","employment population ratio","employment to population ratio","employment population ratios"];
const payrollNames=["payrolls","payroll growth","employment","jobs","job growth","payroll employment","nonfarm payrolls","nonfarm payroll employment"];
const householdDemographicRate=s=>/^lns(?:113|123|140)000\d{2}$/.test(s.id);
const cpsBreakdown=(s,measure,dimension)=>s.demographic_measure===measure &&
  (!dimension || s.demographic_dimension===dimension);
const wageTrackerNames=["wage tracker","wage growth tracker","atlanta tracker","atlanta wage tracker","atlanta fed wage tracker","atlanta fed wage growth tracker","wage growth tracker atlanta fed"];
const wageTrackerDimensions={
  age:"Age",sex:"Sex",race:"Race",education:"Education",occupation:"Occupation",industry:"Industry",
  region:"Census Divisions","pay quartile":"Average Wage Quartile","job switching":"Job Switcher",
  "work schedule":"Full-Time or Part-Time",
};
const adpDimensions={age:"age group",sex:"gender",industry:"sector","firm size":"firm size",
  "pay quartile":"pay quartile","worker type":"worker type"};
const indicatorBreakdowns=[
  [unemploymentNames,"age",s=>/^Unemployment Rate - \d/i.test(s.name) || cpsBreakdown(s,"unemployment","age")],
  [unemploymentNames,"sex",s=>/^Unemployment Rate - (Men|Women)$/i.test(s.name)],
  [unemploymentNames,"race",s=>/^Unemployment Rate - (White|Black|Hispanic)/i.test(s.name) || cpsBreakdown(s,"unemployment","race and ethnicity")],
  [unemploymentNames,"demographics",s=>/^Unemployment Rate - /i.test(s.name) || cpsBreakdown(s,"unemployment")],
  [participationNames,"age",s=>/^Labor Force Participation Rate - \d/i.test(s.name)],
  [epopNames,"age",s=>/^Employment[–-]Population Ratio - \d/i.test(s.name) || cpsBreakdown(s,"employment_ratio","age")],
  [epopNames,"race",s=>cpsBreakdown(s,"employment_ratio","race and ethnicity")],
  [unemploymentNames,"duration",s=>s.group==="Unemployment · Duration & reasons" && /weeks|long.term/i.test(s.name)],
  [participationNames,"sex",s=>/^Labor Force Participation Rate - (Men|Women)$/i.test(s.name)],
  [epopNames,"sex",s=>/^Employment[–-]Population Ratio - (Men|Women)$/i.test(s.name)],
  [epopNames,"demographics",s=>householdDemographicRate(s) && s.id.startsWith("lns123")],
  [participationNames,"demographics",s=>householdDemographicRate(s) && s.id.startsWith("lns113")],
  [payrollNames,"age",s=>cpsBreakdown(s,"employment","age")],
  [payrollNames,"sex",s=>cpsBreakdown(s,"employment","sex")],
  [payrollNames,"race",s=>cpsBreakdown(s,"employment","race and ethnicity")],
  [payrollNames,"demographics",s=>cpsBreakdown(s,"employment")],
  [payrollNames,"industry",
    s=>s.id.endsWith("_change") && s.group==="Employment · Monthly job changes" && !/^(?:payems|uspriv|usgovt)_change$/.test(s.id)],
  [["hourly earnings","hourly wages","average hourly earnings","hourly pay","ahe"],"industry",
    s=>/^Average Hourly Earnings of All Employees, (?!Total Private)/i.test(s.name)],
  ...Object.entries(wageTrackerDimensions).map(([dimension,group])=>
    [wageTrackerNames,dimension,s=>s.group==="Wages · Atlanta tracker: "+group]),
  ...Object.entries(adpDimensions)
    .map(([dimension,group])=>[["adp","adp wage growth","adp pay growth","adp wages"],dimension,s=>s.group==="Wages · ADP: "+group]),
  ...Object.keys({...wageTrackerDimensions,...adpDimensions}).map(dimension=>
    [["wage growth","wages","pay growth"],dimension,s=>s.group==="Wages · Atlanta tracker: "+wageTrackerDimensions[dimension] ||
      s.group==="Wages · ADP: "+adpDimensions[dimension] ||
      dimension==="industry" && (/^Average Hourly Earnings of All Employees, (?!Total Private)/i.test(s.name) ||
        s.id.startsWith("indeed_") && !s.id.startsWith("indeed_overall") && !s.id.endsWith("_3ma"))]),
  [["posted wages","indeed wages","indeed wage growth","indeed wage tracker"],"industry",
    s=>s.id.startsWith("indeed_") && !s.id.startsWith("indeed_overall") && !s.id.endsWith("_3ma")],
  [["consumer spending","consumption","real pce","real consumer spending","household spending"],"category",
    s=>s.family==="Households" && /^real_(?:goods|services|durables|nondurables)(?:_|$)/.test(s.id)],
  [["service spending","services spending","real pce services","pce services spending"],"category",
    s=>s.id.startsWith("real_services_")],
  [["industrial production","industrial output","ip"],"industry",
    s=>["manufacturing_production","ip_durable","ip_nondurable","ip_mining","ip_utilities","ip_motor_vehicles"].includes(s.id)],
  [["capacity utilization","utilization","factory utilization"],"industry",
    s=>/^capacity_(manufacturing|mining|utilities)$/.test(s.id)],
  [["business investment","fixed investment","nonresidential investment"],"category",
    s=>["real_equipment","real_structures","real_intellectual","real_data_centers"].includes(s.id)],
  [["exports","real exports"],"category",s=>/^real_exports_(goods|services)$/.test(s.id)],
  [["imports","real imports"],"category",s=>/^real_imports_(goods|services)$/.test(s.id)],
  [["inflation expectations","expected inflation"],"source",s=>s.measure_type==="expectation"],
  [["inflation expectations","expected inflation"],"horizon",s=>s.measure_type==="expectation"],
  [["breakevens","breakeven inflation","treasury breakevens"],"horizon",s=>/^exp_market_/.test(s.id)],
  [["inflation breadth","breadth"],"category",s=>s.measure_type==="breadth"],
];
const indicatorBreakdownQuestions={
  age:"Which age group?",sex:"Which series by sex?",race:"Which racial or ethnic group?",
  demographics:"Which demographic group?",
  industry:"Which industry or series?",category:"Which category?",horizon:"Which horizon or measure?",
  source:"Which source or measure?",duration:"Which duration measure?",education:"Which education group?",
  occupation:"Which occupation?",region:"Which region?","job switching":"Which worker group?",
  "firm size":"Which firm size?","pay quartile":"Which pay quartile?",
  "work schedule":"Which work schedule?","worker type":"Which worker type?",
};
const indicatorTopicQuestions={
  "total activity":"Which measure of economic activity?",
  "main job market indicators":"Which job market measure?",
  "main wage indicators":"Which wage measure?",
  "weekly earnings distribution":"Which weekly earnings percentile?",
  "main inflation readings":"Which inflation measure?",
  "supply conditions":"Which supply measure would you like to chart?",
  "job finding conditions":"Which measure of job-finding conditions?",
  "housing market":"Which housing measure would you like to chart?",
  "consumer activity choices":"Which measure of household activity?",
  "business activity choices":"Which measure of business activity?",
  "consumer mood":"Which measure of consumer sentiment?",
  "consumer purchases":"Which consumer spending measure?",
  "business mood":"Which measure of business sentiment?",
  "business investment choices":"Which business investment measure?",
  "business output choices":"Which measure of business activity?",
};
const indicatorTopicChoices={
  "consumer activity choices":{
    "Spending, income & saving":{real_pce:"Consumer spending (PCE)",real_disposable_income:"Disposable personal income",
      personal_saving_rate:"Personal saving rate"},
    "Sentiment":{consumer_sentiment:"Consumer sentiment (Michigan)",consumer_expectations:"Consumer expectations (Michigan)"},
  },
  "business activity choices":{
    "Production & investment":{industrial_production:"Industrial production",real_business:"Business fixed investment",
      real_manufacturing_orders:"Manufacturers' new orders"},
    "Sentiment":{business_conditions:"Current activity (Philadelphia Fed)",business_outlook:"Activity outlook (Philadelphia Fed)"},
  },
  "consumer mood":{
    "University of Michigan":{consumer_sentiment:"Overall sentiment",consumer_conditions:"Current conditions",
      consumer_expectations:"Expectations"},
  },
  "consumer purchases":{
    "Spending":{real_pce:"Total (PCE)",real_goods:"Goods",real_durables:"Durable goods",real_nondurables:"Nondurable goods"},
    "Services":{real_services:"All services",real_services_housing:"Housing & utilities",real_services_health:"Health care",
      real_services_transport:"Transportation",real_services_recreation:"Recreation",real_services_food:"Food services & accommodations",
      real_services_finance:"Finance & insurance",real_services_other:"Other services"},
  },
  "business mood":{
    "Philadelphia Fed":{business_conditions:"Current activity",business_outlook:"Activity outlook",business_capex_outlook:"Capital spending outlook"},
  },
  "business investment choices":{
    "Fixed investment":{real_business:"Total nonresidential",real_equipment:"Equipment",real_structures:"Structures",
      real_data_centers:"Data centers",real_intellectual:"Intellectual property"},
    "Inventories":{real_inventory_investment:"Inventory investment"},
  },
  "business output choices":{
    "Production":{industrial_production:"Industrial production",manufacturing_production:"Manufacturing output",
      capacity_utilization:"Capacity utilization"},
    "Sales & orders":{real_manufacturing_trade_sales:"Manufacturing & trade sales",real_manufacturing_orders:"New orders",
      real_manufacturing_shipments:"Shipments"},
  },
  "main wage indicators":{
    "Wage measures":{ces0500000003:"Average hourly earnings (BLS)",leu0252881500q:"Median weekly earnings (BLS)",
      eciwag:"Employment Cost Index wages (BLS)",wgt_data_overall_overall:"Wage Growth Tracker (Atlanta Fed)",
      adp_worker_type_all_workers_base:"Pay growth (ADP)"},
  },
  "weekly earnings distribution":{
    "Nominal weekly earnings (BLS)":{leu0252911200q:"10th percentile",leu0252911300q:"25th percentile",
      leu0252881500q:"50th percentile (median)",leu0252911400q:"75th percentile",leu0252911500q:"90th percentile"},
    "Real weekly earnings (BLS)":{leu0252881600q:"Median"},
  },
  "housing market":{
    "Construction":{housing_starts:"Starts",housing_permits:"Permits",housing_under_construction:"Under construction",
      housing_completions:"Completions",real_residential:"Residential investment"},
    "Sales, prices & financing":{new_home_sales:"New home sales",fhfa_house_prices:"House prices (FHFA)",
      mortgage_rate_30y:"30-year mortgage rate"},
  },
  "supply conditions":{
    "Supply constraints":{gscpi:"Global Supply Chain Pressure Index",bbscdi:"Beige Book supply chain disruptions",
      scb_sentiment:"Supply chain bottleneck sentiment",census_materials:"Insufficient supply of materials (Census)",
      shortage:"Shortage Index (Caldara et al.)"},
    "Supply-driven inflation":{supply_headline_pce:"Supply-driven PCE (SF Fed)",supply_core_pce:"Supply-driven core PCE (SF Fed)"},
  },
  "job finding conditions":{
    "Openings and hiring":{vacancy_unemployment:"Job openings per unemployed person",jtsjor:"Job openings rate",
      jtshir:"Hires rate",lns17100000:"Unemployed workers moving into jobs (count)"},
    "Unemployment":{unrate:"Unemployment rate",longterm_share:"Long-term unemployed (% of unemployed)"},
  },
};
const dropdownTopicAliases={
  "financial":["financial data","financial market indicators","markets","financial markets"],
  "fiscal":["fiscal data","fiscal indicators","federal budget","budget indicators"],
  "policy funding rates":["monetary policy rates","fed rates","overnight rates","policy rates"],
  "treasury yields":["treasury rates","government bond yields","treasury maturities","yield curve"],
  "stock funds":["equity funds","stock market measures","stock indicators"],
  "yield curve spreads":["curve spreads","treasury spreads"],
  "share of gdp":["fiscal ratios","fiscal shares of gdp","budget as share of gdp"],
  "underlying measures":["trend inflation","inflation trend","underlying inflation","underlying price pressures","core trend inflation",
    "persistent inflation","persistent price growth","trend price growth","underlying price growth","trend measures","inflation persistence",
    "underlying inflation measures","measures of trend inflation","trend in inflation","underlying trend in inflation"],
  main:["main indicators","headline and core","main inflation readings","major measures"],
  components:["components","subcomponents","breakdown","price categories","inflation components"],
  "supply and demand":["inflation drivers","sources of inflation","supply versus demand inflation","inflation decomposition","supply and demand pressures"],
  "inflation momentum":["momentum of inflation","price momentum","inflation shocks","inflation shock momentum"],
  "inflation pressure":["price pressure","price pressures","inflation pressures","inflation risk","inflation pressure probability"],
  "breadth equal weight":["equal weight breadth","unweighted breadth","share of categories","inflation breadth equal weight"],
  "breadth expenditure weight":["expenditure weighted breadth","spending weighted breadth","weighted inflation breadth"],
  "market rents":["market rent growth","asking rents","new lease rents","observed rents"],
  "sticky and flexible":["sticky and flexible prices","price stickiness","price flexibility","frequency of price changes","atlanta sticky price measures"],
  ppi:["producer price measures","producer price inflation","producer prices","wholesale prices","output prices"],
  "import prices":["import inflation","import price measures","prices of imports","import cost pressures"],
  "producer and imports":["upstream prices","upstream inflation","producer and import prices","producer and import inflation"],
  "quarterly prices":["quarterly inflation","national accounts prices","economy wide prices","quarterly price measures","price deflators"],
  expectations:["expected inflation","inflation outlook","inflation forecasts","inflation beliefs","expected prices","expected price growth"],
  "consumer surveys":["consumer inflation expectations","household inflation expectations","survey inflation expectations","consumer price expectations"],
  "professional forecasts":["professional inflation forecasts","forecaster expectations","spf inflation","economist forecasts"],
  "model estimates":["model based inflation expectations","model implied inflation expectations","cleveland fed inflation expectations"],
  "business survey":["business inflation expectations","firm inflation expectations","business price expectations"],
  markets:["market inflation expectations","market based inflation expectations","market implied inflation","treasury breakevens"],
  "total activity":["overall economic activity","aggregate output","aggregate activity","economy wide activity","broad activity","national output"],
  "gdp nowcasts":["gdp trackers","real time gdp estimates","gdp forecasts","current quarter gdp estimates","growth nowcasts"],
  "contributions to gdp":["gdp growth contributions","gdp components","sources of gdp growth","gdp contribution measures"],
  households:["household economy","consumer indicators","household indicators","household demand"],
  spending:["consumer spending components","consumption categories","household spending components","consumer outlays","consumer expenditures"],
  "income and saving":["household income","personal income measures","income and savings","consumer income and saving","income and savings"],
  "housing investment":["housing activity","residential construction","housing construction","housing indicators","residential investment measures"],
  "prices and financing":["home prices and mortgage rates","housing finance","housing prices","mortgage and housing prices"],
  businesses:["business activity","business indicators","firm activity","business conditions indicators"],
  investment:["capital spending","business capex","nonresidential investment components","private fixed investment categories","investment components"],
  "inventory investment":["change in inventories","inventory accumulation","stockbuilding","changes in private inventories"],
  sales:["business sales","manufacturing and trade sales","business turnover"],
  "shipments and orders":["factory orders","manufacturing orders and shipments","manufacturing orders","manufacturers shipments","new orders","factory shipments"],
  "shipments and orders ppi adjusted":["real shipments and orders","real factory orders","deflated orders and shipments","inflation adjusted orders"],
  "shipments and orders nominal":["nominal factory orders","nominal shipments and orders","unadjusted orders and shipments","current dollar orders"],
  "industrial production":["industrial output","industrial activity","factory output","manufacturing output measures","industrial production by industry"],
  "industrial production by market":["industrial output by market","production by market","industrial end use","production by end use"],
  "capacity utilization":["capacity usage","capacity use","utilization rates","factory capacity","industrial capacity use"],
  productivity:["output per hour measures","efficiency indicators","labor productivity","total factor productivity measures","productivity growth"],
  government:["public sector demand","government demand","government spending indicators","government purchases"],
  purchases:["government expenditures","government spending components","public purchases","government consumption and investment"],
  foreign:["international trade","external sector","trade indicators","foreign trade","trade flows"],
  "net exports":["net trade","exports and imports","trade balance measures","foreign balance"],
  conditions:["economic conditions","macro conditions","business constraints","operating conditions"],
  "supply chains":["supply chain pressure","supply disruptions","supply bottlenecks","supply chain indicators","supply chain stress"],
  "manufacturing constraints":["factory constraints","production constraints","capacity constraints","manufacturing bottlenecks","reasons for operating below capacity"],
  shortages:["scarcity indicators","supply shortages","shortage measures"],
  "policy uncertainty":["economic uncertainty","uncertainty about policy","epu","policy risk","economic policy uncertainty"],
  sentiment:["confidence","surveys of sentiment","confidence indicators","economic sentiment","survey sentiment"],
  "sentiment households":["household sentiment","household confidence","michigan sentiment measures","consumer mood","consumer attitudes","consumer sentiment measures"],
  "sentiment businesses":["business sentiment","business confidence","firm sentiment","business outlook measures","philly fed survey"],
  news:["news sentiment","news based sentiment","sf fed news sentiment"],
  wages:["wage measures","wage growth measures","pay measures","wage indicators","wage pressure measures","earnings indicators","pay growth measures"],
  "average hourly earnings":["hourly earnings measures","hourly wages","hourly pay measures","ahe indicators"],
  "average weekly earnings":["weekly pay","mean weekly pay","average weekly pay","weekly wages"],
  "employment cost index":["eci","employment costs","labor cost index","compensation cost index","eci components"],
  "weekly earnings distribution":["wage distribution","weekly pay percentiles","earnings percentiles","weekly wage percentiles","distribution of pay"],
  "atlanta tracker":["atlanta fed wage growth tracker","wage growth tracker","atlanta wage tracker","atlanta wage growth","atlanta fed pay tracker"],
  adp:["adp earnings","adp pay tracker","adp wage tracker","adp pay growth","adp wage growth"],
  "indeed posted wages":["posted wages","online job posting wages","advertised wages","indeed wage tracker","posted pay"],
  "real earnings":["real wages","inflation adjusted earnings","purchasing power of wages","real pay","inflation adjusted pay"],
  "compensation and unit labor costs":["labor costs","employer compensation","compensation and ulc","unit labor cost measures","labor compensation"],
  employment:["labor market employment indicators","employment measures","labor market jobs","job measures"],
  "payroll levels":["nonfarm payroll levels","employment counts by industry","payroll jobs by industry"],
  hours:["working hours","workweek measures","hours per week","average workweek","work hours"],
  "hours worked":["total hours worked","aggregate hours","hours input"],
  "employment population ratios":["employment population","employment to population","employment to population ratio","epop","employment ratio measures"],
  participation:["labor force participation","labor force participation rates","participation rates","lfp","lfpr","labor supply participation"],
  "household survey":["cps employment measures","household employment and labor force","current population survey","household labor survey"],
  "monthly job changes":["payroll changes by industry","jobs added by industry","employment growth by industry","monthly employment changes","job gains by industry"],
  unemployment:["unemployment measures","joblessness","unemployment indicators","jobless measures"],
  "main measures":["main unemployment measures","unemployment and underemployment","joblessness and underemployment","unemployment rate measures"],
  demographics:["demographic breakdown","demographic groups","unemployment demographics"],
  "duration and reasons":["duration of unemployment","length of unemployment","reasons for unemployment","unemployment spells","jobless duration"],
  levels:["unemployment counts","number unemployed","counts of jobless people","unemployed people by duration"],
  claims:["unemployment claims","jobless claims","unemployment insurance claims","claims for unemployment benefits"],
  "real time signals":["high frequency labor measures","real time unemployment measures","unemployment signals"],
  gap:["unemployment gaps","unemployment slack measures","natural rate and unemployment gap"],
  vacancies:["job vacancies","vacancy measures","labor demand indicators","open jobs"],
  "job openings":["jolts openings","vacancy rates and counts","job openings measures","open positions","jobs available"],
  tightness:["job market tightness","vacancy to unemployment","vacancies relative to unemployment","labor demand relative to supply"],
  flows:["labor flows","labor market flows","job flows","worker flows","labor turnover","worker movement","gross flows"],
  "jolts rates":["job turnover rates","labor flow rates","hiring and separation rates","jolts flow rates"],
  "jolts levels":["labor flow counts","jolts counts","hiring and separation counts","jolts flow levels"],
  "cps transitions":["worker transitions","employment transitions","flows between labor force states","household survey transitions"],
  "shortages census":["census labor shortages","census worker shortage","manufacturing labor shortages"],
  "news based":["news based labor shortages","caldara labor shortages","worker shortage news index"],
};
function pickerTopicAliases(title) {
  const parts=title.split("·").map(part=>part.trim());
  const leaf=parts.at(-1).replace(/\s*\([^)]*\)\s*$/,"");
  const family=parts.length>1 ? parts[0] : "";
  const leafKey=commandSeriesKey(leaf);
  const keys=[title,family+" "+leaf,parts.at(-1),leaf].map(commandSeriesKey);
  const aliases=new Set(keys.flatMap(key=>dropdownTopicAliases[key] || []));
  if (family) {
    for (const name of [leaf,...aliases]) {
      aliases.add(family+" "+name);
      aliases.add(name+" "+family);
    }
    if (["PCE","CPI"].includes(family) && leafKey==="underlying measures") {
      aliases.add("underlying "+family+" inflation");
      aliases.add("trend "+family+" inflation");
      aliases.add(family+" inflation trend");
    }
  }
  const provider=leaf.match(/^(Atlanta tracker|ADP): +(.+)$/i);
  if (provider) {
    const [,name,dimension]=provider;
    for (const subject of [name,...(dropdownTopicAliases[commandSeriesKey(name)] || [])]) {
      for (const wording of [dimension,ChartCommands.indicatorBreakdownKey(subject+" by "+dimension).split(" by ").at(-1)])
        aliases.add(subject+" by "+wording);
    }
  }
  return aliases;
}
function commandGroups(groups,entries) {
  const available=new Set(entries.map(entry=>entry.item.id));
  const topics=new Map();
  function include(name,ids) {
    const key=commandSeriesKey(name);
    if (!key) return;
    if (!topics.has(key)) topics.set(key,new Set());
    for (const id of ids) if (available.has(id)) topics.get(key).add(id);
  }
  for (const [title,ids,section,,,subsection,origin] of groups) {
    const parts=title.split("·").map(part=>part.trim());
    for (const name of [title,...parts,section,subsection,origin].filter(Boolean)) {
      include(name,ids);
      for (const alias of dropdownTopicAliases[commandSeriesKey(name)] || []) include(alias,ids);
      const simplified=name.replace(/\s*\([^)]*\)/g,"").trim();
      if (simplified!==name) include(simplified,ids);
      const root=simplified.split(/[:—]/)[0].trim();
      if (root!==simplified) include(root,ids);
    }
    for (const name of pickerTopicAliases(title)) include(name,ids);
  }
  for (const [subjects,dimension,belongs] of indicatorBreakdowns) {
    const ids=entries.filter(({item})=>belongs(item)).map(({item})=>item.id);
    if (!ids.length) continue;
    for (const subject of subjects) {
      const label=subject+" by "+dimension;
      include(label,ids);
    }
  }
  const breadth=entries.map(({item})=>item).filter(item=>item.measure_type==="breadth");
  const breadthIds=(family,weight)=>breadth.filter(item=>(!family || item.family===family) &&
    (!weight || item.id.includes("_"+weight+"_"))).map(item=>item.id);
  for (const family of ["","PCE","CPI"]) {
    const prefix=family ? family+" " : "";
    for (const name of [prefix+"breadth",prefix+"inflation breadth","breadth "+family]) include(name,breadthIds(family));
    for (const [weight,names] of [["raw",["equal weight","equal weighted","unweighted"]],["weighted",["weighted","expenditure weighted"]]])
      for (const label of names) for (const name of [prefix+label+" breadth",prefix+"breadth "+label,label+" "+prefix+"breadth"])
        include(name,breadthIds(family,weight));
  }
  const namedTopics={
    "inflation expectations":item=>item.measure_type==="expectation",
    "market inflation expectations":item=>item.id.startsWith("exp_market_"),
    "household inflation expectations":item=>/^exp_(?:mich|ny)_/.test(item.id),
    "breakeven":item=>/^exp_market_/.test(item.id),
    "treasury breakevens":item=>/^exp_market_/.test(item.id),
    "supply driven inflation":item=>/^supply_(headline|core)_pce$/.test(item.id),
    "demand driven inflation":item=>/^demand_(headline|core)_pce$/.test(item.id),
    "supply and demand":item=>/^(supply|demand|ambiguous)_(headline|core)_pce$/.test(item.id),
    "earnings":item=>/earnings|hourly pay|weekly pay/i.test(item.name),
    "average hourly earnings":item=>/^(?:real )?average hourly earnings/i.test(item.name),
    "hourly earnings":item=>/^(?:real )?average hourly earnings/i.test(item.name),
    "unit labor costs":item=>/unit labor costs/i.test(item.name),
    "payrolls by industry":item=>/payroll/i.test(item.name),
  };
  for (const [name,belongs] of Object.entries(namedTopics))
    include(name,entries.filter(({item})=>belongs(item)).map(({item})=>item.id));
  include("main job market indicators",["payems_change","unrate","jtsjor","vacancy_unemployment","emratio"]);
  for (const [topic,groups] of Object.entries(indicatorTopicChoices))
    include(topic,Object.values(groups).flatMap(group=>Object.keys(group)));
  const shortcuts={"ahe":"average hourly earnings","eci":"employment cost index","wage tracker":"atlanta tracker",
    "atlanta fed wage tracker":"atlanta tracker","adp":"adp wage measures","expectations":"inflation expectations",
    "spread of inflation":"breadth","price breadth":"breadth","breadth of price increases":"breadth",
    "price expectations":"inflation expectations","expected price growth":"inflation expectations",
    "treasury breakeven":"breakeven","breakevens":"breakeven",
    "supply":"supply conditions","supply constraints":"supply conditions","supply side conditions":"supply conditions",
    "job search conditions":"job finding conditions","job finding":"job finding conditions"};
  include("adp wage measures",entries.filter(({item})=>/^adp_/.test(item.id)).map(({item})=>item.id));
  for (const [name,topic] of Object.entries(shortcuts)) include(name,[...(topics.get(topic) || [])]);
  return new Map([...topics].filter(([,ids])=>ids.size));
}
const joltsFlowLabels={
  jtshir:"Hires rate",jtstsr:"Total separations rate",jtsqur:"Quits rate",jtsldr:"Layoffs rate",jtsosr:"Other separations rate",
  jtshil:"Hires count",jtstsl:"Total separations count",jtsqul:"Quits count",jtsldl:"Layoffs count",jtsosl:"Other separations count",
};
const laborTightnessChoices={
  vacancy_unemployment:{group:"Vacancies",label:"V/U ratio"},
  jtsjor:{group:"Vacancies",label:"Openings rate"},
  unrate:{group:"Unemployment",label:"Rate"},
  unemployment_gap:{group:"Unemployment",label:"Gap"},
  jtshir:{group:"Hiring & quits",label:"Hires rate"},
  jtsqur:{group:"Hiring & quits",label:"Quits rate"},
  census_labor_shortage:{group:"Shortages",label:"Census"},
  shortage_labor:{group:"Shortages",label:"Caldara et al."},
};
const laborTopicIndicators={
  "labor flow rates":["jtshir","jtsqur","jtsldr","jtstsr","jtsosr"],
  "labor flow counts":["jtshil","jtsqul","jtsldl","jtstsl","jtsosl"],
  "labor market tightness":Object.keys(laborTightnessChoices),
  "labor market slack":["unrate","unemployment_gap","u6rate","emratio","nrou"],
  "labor shortages":["census_labor_shortage","shortage_labor"],
};
function broadLaborChoices(topic,items) {
  const rates=laborTopicIndicators["labor flow rates"],counts=laborTopicIndicators["labor flow counts"];
  const transitions=items.filter(item=>item.group==="Flows · CPS transitions").map(item=>item.id);
  const ids=topic==="labor flows" ? [...rates,...counts,...transitions]
    : topic==="jolts flows" ? [...rates,...counts]
    : topic==="worker transitions" ? transitions : laborTopicIndicators[topic];
  return ids?.map(id=>items.find(item=>item.id===id)).filter(Boolean) || [];
}
const laborFlowChoiceGroups={
  "Flows · JOLTS rates":"Rates",
  "Flows · JOLTS levels":"Counts",
  "Flows · CPS transitions":"Worker transitions",
};
function laborChoiceLabel(item) {
  return joltsFlowLabels[item.id] || ({
    vacancy_unemployment:"Job openings per unemployed (V/U)",jtsjor:"Job openings rate",
    unrate:"Unemployment rate",unemployment_gap:"Unemployment gap",
    census_labor_shortage:"Labor shortages (Census)",shortage_labor:"Labor shortages (Caldara et al.)",
  })[item.id] || pickerSeriesName(item);
}
let commandCatalogSource, commandCatalogEntries, commandLookups, commandLookup, commandGroupNames, commandGroupHeadings, commandChoiceOverrides, financeSeriesNames;
let quantityCommandLookup, quantityCommandEntries, quantityCommandCodes;
// Resume idle work on demand. Only publish a complete index for the current snapshot.
let commandBuild;
function commandCatalog(keepGoing) {
  if (commandCatalogSource!==data.series) {
    if (commandBuild?.source!==data.series)
      commandBuild={source:data.series,steps:buildCommandCatalog(data.series)};
    try {
      while (!commandBuild.steps.next().done) if (keepGoing && !keepGoing()) return null;
      commandBuild=undefined;
    } catch (error) {
      // A generator that threw during idle warmup is closed. Its next step
      // would otherwise look complete even though no index was published.
      commandBuild=undefined;
      if (keepGoing) {
        console.warn("Search index warmup deferred until the next request",error);
        return null;
      }
      throw error;
    }
  }
  return commandCatalogEntries;
}
function* buildCommandCatalog(source) {
    const finance=new Map(), entries=[];
    for (const item of source) {
      yield;
      const aliases=commandAliases(item);
      const keys=[...new Set(aliases.map(commandSeriesKey))];
      for (const key of keys) {
        if (item.measure_type==="published_finance")
          finance.set(key,finance.has(key) ? null : item);
      }
      entries.push({item,aliases,keys});
    }
    const groups=typeof chartGenie!=="undefined" && chartGenie ? chartGenieGroups(pickerContributionGroups()) :
      [...seriesGroups,...(typeof appliedCatalogs==="undefined" ? [] : appliedCatalogs.flatMap(({snapshot})=>snapshot.groups || []))];
    const regularEntries=entries.filter(({item})=>!item.quantity_index);
    yield;
    const names=commandGroups(groups,regularEntries);
    yield;
    const lookup=yield* ChartCommands.createSeriesLookup(regularEntries,names,commandDefaults(),true);
    financeSeriesNames=finance;
    commandCatalogEntries=entries;
    quantityCommandEntries=entries.filter(({item})=>item.quantity_index);
    quantityCommandCodes=new Set(quantityCommandEntries.map(({item})=>item.code.toLowerCase()));
    quantityCommandLookup=undefined;
    commandGroupNames=names;
    commandGroupHeadings=new Map(groups.flatMap(([name,ids])=>ids.map(id=>[id,name])));
    commandLookups=new Map();
    commandLookup=lookup;
    commandCatalogSource=source;
}
function commandDefaults() {
  return typeof spendingView!=="undefined" && spendingView
    ? new Map([...preferredCommandSeries,["pce","real_pce"]])
    : preferredCommandSeries;
}
function commandSourceLookup(origin) {
  if (!commandLookups.has(origin)) {
    const entries=commandCatalogEntries.filter(({item})=>!item.quantity_index &&
      (item.dashboardOrigin || dashboardSources.find(source=>source.prefix===dataPrefix).origin)===origin);
    commandLookups.set(origin,ChartCommands.createSeriesLookup(entries,commandGroupNames,commandDefaults()));
  }
  return commandLookups.get(origin);
}
function matchingTopicKey(query) {
  return [false,true].map(strip=>ChartCommands.indicatorBreakdownKey(ChartCommands.indicatorTopicKey(query,strip)))
    .find(key=>commandGroupNames.has(key));
}
function plottedBreakdown(dimension) {
  commandCatalog();
  const subjects=new Set(chartSeries().flatMap(item=>{
    if (item.id==="unrate" || /^Unemployment Rate - /i.test(item.name)) return ["unemployment rate"];
    if (item.id==="emratio" || /^Employment[–-]Population Ratio - /i.test(item.name)) return ["employment population ratio"];
    if (item.id==="civpart" || /^Labor Force Participation Rate - /i.test(item.name)) return ["labor force participation rate"];
    if (item.id==="ce16ov_change" || item.group==="Employment · Monthly job changes") return ["employment"];
    if (item.id.startsWith("wgt_")) return ["wage tracker"];
    if (item.id.startsWith("adp_")) return ["adp"];
    return [];
  }));
  const ids=new Set([...subjects].flatMap(subject=>[...(commandGroupNames.get(subject+" by "+dimension) || [])]));
  const candidates=data.series.filter(item=>ids.has(item.id));
  if (!candidates.length) return {error:"There’s no "+dimension+" breakdown available for the plotted series."};
  const choiceKey="plotted-breakdown:"+dimension+":"+selected.join(",");
  const chosen=commandChoiceOverrides?.get(choiceKey);
  if (candidates.length===1 || ids.has(chosen)) return {series:"["+(chosen && ids.has(chosen) ? chosen : candidates[0].id)+"]"};
  return {error:indicatorBreakdownQuestions[dimension],candidates,choiceKey,
    choiceLabels:candidates.map(item=>item.demographic_group ? demographicLabels.get(item.demographic_group) || item.name :
      item.id.startsWith("lns") ? pickerSeriesName(item) : legendSeriesName(item))};
}
function plotRequestForTopic(text) {
  if (!text) return null;
  commandCatalog();
  const query=commandSeriesKey(text);
  const topic=matchingTopicKey(query);
  if (!topic || /^(?:level|levels)$/.test(query)) return null;
  const broad=/^(?:(?:what|which|list) |.*\b(?:measures|indicators|statistics|readings|metrics|gauges) (?:that |of |for |on |about |related |track |capture |measure |show |cover |gauge |monitor |describe ))/.test(query);
  if (commandDefaults().has(topic) && !broad) return null;
  return {action:"range",series:text};
}
function findCommandSeries(text,items,unchecked) {
  if (typeof text!=="string" || !text.trim()) return {error:"Series not found here."};
  if (!unchecked && typeof sameConceptSeries==="function") return sameConceptSeries(text,items,findCommandSeries(text,items,true));
  const exactId=text.match(/^\[([\w-]+)\]$/)?.[1];
  if (exactId) {
    const series=items.find(s=>s.id===exactId);
    if (series) return {series};
  }
  const source=text.match(/ (?:from|on) (?:the )?(inflation|real activity|labor market|labour market)(?: (?:dashboard|tab))?$/i);
  const origin=source && {"inflation":"Inflation","real activity":"Real Activity","labor market":"Labor Market","labour market":"Labor Market"}[source[1].toLowerCase()];
  if (origin) {
    const local=dashboardSources.find(source=>source.prefix===dataPrefix).origin;
    items=items.filter(s=>(s.dashboardOrigin || local)===origin);
  }
  const operand=source ? text.slice(0,source.index) : text;
  commandCatalog();
  const rawKey=commandSeriesKey(operand);
  if (quantityCommandEntries.length && (/\b(?:quantity|volume) index(?:es)?\b/.test(rawKey) || quantityCommandCodes.has(rawKey))) {
    quantityCommandLookup ||= ChartCommands.createSeriesLookup(quantityCommandEntries,new Map(),commandDefaults());
    const frequency=rawKey.match(/^(monthly|quarterly|annual)\b|\b(monthly|quarterly|annual)(?: nsa)?$/)?.slice(1).find(Boolean);
    const {name,rate,conflictingRates}=frequency ? {name:operand} : ChartCommands.seriesQuery(operand);
    if (conflictingRates) return {error:"Choose one rate per series."};
    const key=commandSeriesKey(name).replace(/\bvolume index\b/,"quantity index").replace(/\bquantity index of\b/,"quantity index for");
    const {ids=[]}=quantityCommandLookup.candidates(key);
    const allowed=new Set(ids);
    let candidates=items.filter(item=>allowed.has(item.id) && (!frequency || item.frequency.toLowerCase()===frequency));
    const picked=candidates.find(item=>item.id===commandChoiceOverrides?.get(rawKey));
    if (picked) return {series:picked,rate};
    if (typeof commandChoiceReducer==="function") candidates=commandChoiceReducer(candidates,operand);
    const industryConcept=item=>item.source_workbook?.includes("/industry/Release/XLS/") &&
      item.name.split(" · BEA quantity index",1)[0];
    const concept=candidates.length && industryConcept(candidates[0]);
    const sameConcept=candidates.length>1 &&
      candidates.every(item=>item.code===candidates[0].code || concept && industryConcept(item)===concept);
    const standard=sameConcept && candidates.find(item=>item.frequency==="Quarterly" && item.seasonal_adjustment!=="NSA");
    if (picked || standard || candidates.length===1) return {series:picked || standard || candidates[0],rate};
    if (candidates.length>1) return {error:"Which BEA quantity index?",candidates,choiceKey:rawKey};
  }
  let sameName=items.filter(item=>item.name?.toLowerCase()===operand.trim().toLowerCase());
  if (sameName.length>1) {
    const chosen=sameName.find(item=>item.id===commandChoiceOverrides?.get(rawKey));
    if (chosen) return {series:chosen};
    if (typeof commandChoiceReducer==="function") sameName=commandChoiceReducer(sameName,operand);
    if (sameName.length===1) return {series:sameName[0]};
    return {error:"Which series?",choiceKey:rawKey,candidates:sameName,
      choiceLabels:sameName.map(item=>[item.group,item.level_unit,item.code].filter(Boolean).join(" · "))};
  }
  // A Treasury maturity identifies the instrument, so leave it intact before parsing rates.
  const instrument=financeSeriesNames.get(rawKey);
  if (instrument && items.includes(instrument)) return {series:instrument};
  const exactAggregate={cpi:"cpi",ppi:"ppi","industrial production":"industrial_production"};
  const rawTopic=matchingTopicKey(rawKey);
  const {name,rate,conflictingRates}=rawTopic && !exactAggregate[rawKey] ? {name:operand} : ChartCommands.seriesQuery(operand);
  if (conflictingRates) return {error:"Choose one rate per series."};
  const query=commandSeriesKey(name);
  const aggregate=items.find(item=>item.id===exactAggregate[query]);
  if (aggregate) return {series:aggregate,rate};
  // A multiword name analysts use for one series wins over a near match on shared words.
  const analystId=/\S \S/.test(name) && !commandChoiceOverrides?.has(query) &&
    typeof analystSeriesIndex==="function" && analystSeriesIndex() &&
    (analystIndex.curated(name) || analystIndex.curated(analystIndex.correct(name)));
  const analystSeries=analystId && items.find(item=>item.id===analystId);
  if (analystSeries) return {series:analystSeries,rate};
  const horizon=ChartCommands.treasuryBreakeven.test(name) && ChartCommands.treasuryBreakevenHorizon(name);
  const id=name.match(/\[([a-z0-9_]+)\]$/i)?.[1]?.toLowerCase() || commandChoiceOverrides?.get(query) ||
    (horizon ? "exp_market_"+horizon : undefined);
  if (id) {
    const series=items.find(item=>item.id===id);
    return series ? {series,rate} : {error:"That series is unavailable in this selection."};
  }
  if (isLaborView() || items.some(s=>s.dashboardOrigin==="Labor Market")) {
    const topic=rawTopic==="shortages" && !isLaborView() ? null : ChartCommands.laborTopic(rawTopic || name);
    const candidates=topic ? broadLaborChoices(topic,items) : [];
    if (candidates.length===1) return {series:candidates[0],rate};
    if (candidates.length>1) {
      const subject=topic==="labor market tightness" ? "labor market tightness measure"
        : topic==="labor market slack" ? "labor market slack measure"
        : topic==="labor shortages" ? "labor shortage measure"
        : topic==="worker transitions" ? "worker transition" : "labor flow";
      const tightness=topic==="labor market tightness";
      return {error:"Which "+subject+"?",candidates,choiceKey:query,
        choiceLabels:candidates.map(laborChoiceLabel),
        choiceGroups:candidates.map(item=>tightness ? laborTightnessChoices[item.id].group : laborFlowChoiceGroups[item.group]),
        compactLabels:tightness ? candidates.map(item=>laborTightnessChoices[item.id].label) : undefined};
    }
  }
  const detailRate=series=>rate || (series.detail_kind==="price" && /\bprice index\b/i.test(name) ? "level" : undefined);
  const lookupKey=ChartCommands.indicatorBreakdownKey(query);
  const lookup=origin ? commandSourceLookup(origin) : commandLookup;
  const domestic=query.replace(/^(?:us of a|u s of a|us|u s|usa|u s a|united states(?: of america)?|american) +/,"");
  const topicKey=matchingTopicKey(domestic);
  const phrased=topicKey && topicKey!==lookupKey ? {ids:[...commandGroupNames.get(topicKey)],group:topicKey} : null;
  const unqualified=domestic!==query ? lookup.candidates(ChartCommands.indicatorBreakdownKey(domestic)) : null;
  const {ids=[],group}=phrased || (unqualified?.ids?.some(id=>items.some(item=>item.id===id)) ? unqualified :
    query ? lookup.candidates(lookupKey) : {ids:items.map(item=>item.id)});
  const allowed=new Set(ids);
  let candidates=items.filter(item=>allowed.has(item.id));
  if (!origin && !group && candidates.length>1) {
    const local=candidates.filter(s=>!s.dashboardOrigin);
    if (local.length) candidates=local;
  }
  if (candidates.length>1 && candidates.every(item=>item.detail_kind && item.detail_kind===candidates[0].detail_kind &&
      item.detail_label===candidates[0].detail_label)) candidates.sort((a,b)=>a.detail_line-b.detail_line).splice(1);
  if (typeof commandChoiceReducer==="function") candidates=commandChoiceReducer(candidates,name);
  if (candidates.length===1) return {series:candidates[0],rate:detailRate(candidates[0])};
  if (candidates.length>1) {
    const dimension=group?.match(/ by (.+)$/)?.[1];
    const topic=indicatorTopicChoices[group];
    if (topic) {
      const available=new Map(candidates.map(item=>[item.id,item]));
      const options=Object.entries(topic).flatMap(([heading,group])=>Object.entries(group)
        .filter(([id])=>available.has(id)).map(([id,label])=>({item:available.get(id),label,heading})));
      return {error:indicatorTopicQuestions[group],choiceKey:query,candidates:options.map(option=>option.item),
        choiceLabels:options.map(option=>option.label),choiceGroups:options.map(option=>option.heading)};
    }
    const headings=group && candidates.map(item=>commandGroupHeadings.get(item.id));
    const underlying=headings?.every(title=>title?.endsWith("Underlying measures"));
    const error=indicatorBreakdownQuestions[dimension] || indicatorTopicQuestions[group] || (underlying ? "Which underlying inflation measure?" :
      group?.includes("breadth") ? "Which breadth measure?" : "Which series?");
    const choiceLabels=dimension==="age" ? candidates.map(item=>{
      if (item.id==="lns14000060") return "Prime age (25–54)";
      if (item.id==="lns14000012") return "Teens (16–19)";
      return legendSeriesName(item);
    }) : undefined;
    return {error,candidates,choiceKey:query,choiceLabels,
      choiceGroups:headings && new Set(headings).size>1 ? headings : undefined};
  }
  return {error:ids?.length ? "That series is unavailable in this selection." :
    name ? "Series not found here: "+name+"." : "Choose a series first."};
}
function analysisLabel(command, names, period) {
  const [name, other] = names;
  const suffix = period ? " · "+analysisPeriod(...period) : "";
  const window = command.window+"-"+command.frequency;
  switch (command.kind) {
    case "benchmark": return name+" average"+suffix;
    case "reference": return formatAnalysisValue(command.level)+"% "+(command.target ? "target" : "reference");
    case "alternateRate": return name+" · "+command.rateLabel;
    case "relative": return name+" minus its "+(command.historicalAverage ? "historical" : analysisPeriod(...period))+" average";
    case "trend": return command.preTrend ? "Pre-trend"+suffix+(selected.length>1 ? " · "+name : "") :
      name+" · "+command.trend+" trend"+suffix;
    case "hpTrend": case "hpCycle": return name+" · HP "+(command.kind==="hpTrend"?"trend":"cycle")+
      (command.lambda===undefined?"":" (λ = "+formatAnalysisValue(command.lambda)+")")+suffix;
    case "relativeTrailing": case "trailingCycle": return name+" minus "+command.years+"-year trailing average"+suffix;
    case "trailingTrend": return name+" · "+command.years+"-year trailing average"+suffix;
    case "detrend": return name+" · detrended ("+command.trend+")"+suffix;
    case "rolling": return name+" · "+window+" moving average";
    case "rollingMedian": return name+" · "+window+" moving median";
    case "ema": return name+" · "+window+" exponential moving average";
    case "centered": return name+" · "+window+" centered moving average";
    case "gaussian": return name+" · Gaussian filter (σ = "+window+")";
    case "bandpass": return name+" · Baxter–King band-pass";
    case "rebase": return name+" · 100 at "+command.base;
    case "normalizedIndex": return name+" · 100 in "+month(command.base);
    case "cumulativeGrowth": return name+" · Cumulative growth since "+month(command.base);
    case "log": return "ln("+name+")";
    case "standardize": return name+" · z-score"+suffix;
    case "difference": return name+(command.points ? " · "+command.window+"-month change (pp)" : " · first difference");
    default: return name+" "+({add:"+",subtract:"−",multiply:"×",divide:"÷"})[command.kind]+" "+other;
  }
}
function analysisInput(command, items, rate) {
  const series=command.ids.map(id=>command.quarterly===false ? seriesWithIds([id])[0] || items.find(item=>item.id===id) : items.find(item=>item.id===id));
  if (series.some(item=>!item)) return null;
  const quarter=command.quarterly ?? quarterlyChart();
  if ((command.frequency==="month" && quarter) || (command.frequency==="quarter" && !quarter))
    return null;
  const points=data.dates.map((d,i)=>({d,i})).filter(point=>!quarter || +point.d.slice(5)%3===0);
  const dates=points.map(point=>point.d);
  const inputSeries=command.gapInput || command.seriesInput;
  const derived=inputSeries && deriveChartValues(inputSeries,items,rate);
  if (inputSeries && !derived) return null;
  const primary=derived ? null : command.logLevel && series[0].levels?.some(value=>value>0) ? series[0].levels :
    chartValuesFor(series[0],command.sourceRates?.[0] || rate,command.projections?.[0]);
  const secondary=!derived && series[1] && chartValuesFor(series[1],command.sourceRates?.[1] || rate,command.projections?.[1]);
  const inputValues=derived && new Map(derived.input.dates.map((date,i)=>[date,derived.values[i]]));
  const values=inputValues ? dates.map(date=>inputValues.get(date) ?? null) : points.map(point=>primary[point.i]);
  const other=secondary && points.map(point=>secondary[point.i]);
  const fullHistory=["rolling","rollingMedian","ema","centered","gaussian","bandpass","difference","log","add","subtract","multiply","divide","hpCycle","hpTrend","trailingCycle","trailingTrend","relativeTrailing"].includes(command.kind);
  const period=command.period || (fullHistory ? [dates[0],dates.at(-1)] : [$("start").value,$("end").value]);
  const selectPeriod = dataValues => dataValues.map((v,i)=>dates[i]>=period[0] && dates[i]<=period[1]?v:null);
  const sample=selectPeriod(values);
  if (command.kind==="rebase" && command.base) {
    const index=dates.indexOf(command.base);
    if (index>=0) sample[index]=values[index];
  }
  return {dates,values,sample,other:other && selectPeriod(other),period};
}
const growthMonths={month:1,quarter:3,year:12};
function growthWindowLabel({window,frequency}) {
  return window+"-"+frequency;
}
function compoundPublishedGrowth(rates,lag,annualize,quarterly) {
  const inputs=quarterly ? [["three",3,4],["six",6,2],["year",12,1]] :
    [["monthly",1,1],["annualized",1,12],["three",3,4],["six",6,2],["year",12,1]];
  let values;
  for (const [key,step,sourcePower] of inputs) {
    const observations=rates[key];
    if (lag%step || !observations?.some(Number.isFinite)) continue;
    const totals=[],gaps=[];
    const power=annualize ? 12/lag : 1;
    const candidate=observations.map((observation,i)=>{
      const available=Number.isFinite(observation) && observation>-100;
      totals[i]=(totals[i-step] ?? 0)+(available ? Math.log1p(observation/100)/sourcePower : 0);
      gaps[i]=(gaps[i-step] ?? 0)+Number(!available);
      if (i<lag || gaps[i]!==gaps[i-lag]) return null;
      const change=100*Math.expm1((totals[i]-totals[i-lag])*power);
      return Number.isFinite(change) ? change : null;
    });
    values=values ? values.map((value,i)=>value ?? candidate[i]) : candidate;
  }
  return values;
}
// A 12-month CPI change is the published y/y series. Compounding monthly
// rates instead would mix adjustment conventions and turn one gap into twelve.
function standardInflationRate(id,lag,annualize) {
  if (!["headline","core","cpi","core_cpi"].includes(id)) return;
  if (lag===12) return "year";
  if (lag===1) return annualize ? "annualized" : "monthly";
  if (annualize && lag===3) return "three";
  if (annualize && lag===6) return "six";
}
function periodGrowthValues(command) {
  const dates=data.dates, source=data.series.find(item=>item.id===command.ids[0]);
  if (!source) return null;
  const custom=command.window!==undefined;
  const lag=custom ? command.window*growthMonths[command.frequency] : growthMonths[command.growth];
  if (!Number.isSafeInteger(lag) || lag<1 || lag>=dates.length) return null;
  const quarterly=command.growth==="quarter" || command.sourceQuarterly;
  if ((quarterly && lag%3) || (custom && source.frequency==="Annual" && lag%12)) return null;
  const input={dates};
  const item=quarterly ? asQuarterlySeries(source,dates) : source;
  const published=custom && !quarterly && !command.seriesInput && standardInflationRate(source.id,lag,command.annualize);
  if (published && item.rates[published]?.some(Number.isFinite)) return {input,values:item.rates[published]};
  if (!quarterly && command.frequency==="month" && lag===3 && command.annualize &&
      !command.seriesInput && item.unit!=="pp" && item.rates.three?.some(Number.isFinite))
    return {input,values:item.rates.three};
  let levels;
  if (command.seriesInput) {
    const series=command.ids.map(id=>data.series.find(s=>s.id===id)).map(s=>
      command.sourceQuarterly ? asQuarterlySeries(s,dates) : s);
    const derived=deriveChartValues({...command.seriesInput,quarterly:command.sourceQuarterly},series,"series");
    if (!derived) return null;
    const lookup=new Map(derived.input.dates.map((date,i)=>[date,derived.values[i]]));
    levels=dates.map(date=>lookup.get(date) ?? null);
    if (quarterly && !command.sourceQuarterly) {
      levels=asQuarterlySeries({rates:{reported:levels}},dates).levels;
    }
  } else {
    const native=command.growth==="quarter" ? item.rates.three :
      item.rates[command.growth==="month" ? "monthly" : "year"];
    if (!custom && !item.rates.reported && native?.some(Number.isFinite)) {
      const values=command.growth==="quarter" ? native.map(v=>Number.isFinite(v) && v>=-100
        ? 100*Math.expm1(Math.log1p(v/100)/4) : null) : native;
      return {input,values};
    }
    levels=item.levels?.some(Number.isFinite) ? item.levels : item.rates.reported;
    if (custom && !levels?.some(Number.isFinite)) {
      const values=compoundPublishedGrowth(item.rates,lag,command.annualize,quarterly);
      return values && {input,values};
    }
  }
  if (!levels) return null;
  const values=levels.map((value,i)=>{
    const previous=levels[i-lag];
    if (!Number.isFinite(value) || !Number.isFinite(previous) || previous<=0) return null;
    const ratio=value/previous;
    const change=command.annualize ? Math.expm1(Math.log(ratio)*12/lag) : ratio-1;
    return Number.isFinite(change) ? 100*change : null;
  });
  return {input,values};
}

function quarterlyFrequencyNotice(items) {
  const quarterly=[...new Map(items.filter(item=>item?.frequency==="Quarterly").map(item=>[item.id,item])).values()];
  if (!quarterly.length) return null;
  const officialGDP=quarterly.every(item=>["real_gdp","nominal_gdp"].includes(item.id));
  const subject=officialGDP ? "Official U.S. GDP is available quarterly" :
    quarterly.length===1 ? legendSeriesName(quarterly[0])+" is available quarterly in Chart Genie" :
    "This request includes data available only quarterly in Chart Genie";
  return {message:subject+". A monthly rate requires monthly observations. Try a quarterly view.",keepChart:true};
}

const monthlyFrequencyWording=/\b(?:(?:(?:at|on|in|as|to|with) (?:an? )?)?(?:monthly|month[- ](?:over|to|by)[- ]month|m\s*\/\s*m|mom|(?:1[- ]month|1m) (?:ann\.?|annualized))(?: (?:basis|frequency|rates?|data|figures|readings|observations))?(?: (?:for|of|in|on)(?= [a-z]))?|(?:by|each|every|per) month)\b/i;
function monthlyFrequencyItems(command,subject) {
  if (command?.action==="demographics") {
    const ids=(command.measures || [command]).flatMap(measure=>{
      const source=demographicSeries(measure,command.groups).find(source=>command.groups.every(group=>source.has(group)));
      return source ? command.groups.map(group=>source.get(group)) : [];
    });
    return ids.map(id=>data.series.find(item=>item.id===id));
  }
  if (command?.broadTopics) return command.broadTopics.map(id=>data.series.find(item=>item.id===id));
  const names=[command?.series || subject,command?.other].filter(name=>typeof name==="string" && name);
  return names.flatMap(name=>{
    const match=findCommandSeries(name,data.series);
    if (match.series) return [match.series];
    return match.candidates?.every(item=>item.frequency==="Quarterly") ? match.candidates : [];
  });
}
async function requestedMonthlyFrequency(input,command) {
  if (!data) return null;
  if (command?.action==="quarterlyGDPOnly") {
    return quarterlyFrequencyNotice(data.series.filter(item=>item.id==="real_gdp"));
  }
  const monthlyRate=["monthly","annualized"].includes(command?.rate);
  const chartFrequencyEdit=/^(?:(?:pls|please) )?(?:change|switch|set|make|show) (?:that|this|it|the chart|the frequency)(?: to)? (?:monthly|month[- ]by[- ]month)[?.!]*$/i.test(input.trim());
  if ((command?.action==="rateAll" && monthlyRate) ||
      (command?.action==="periodGrowth" && command.growth==="month" && !command.series) || chartFrequencyEdit) {
    return quarterlyFrequencyNotice(chartInputIds(selected,data.series).map(id=>data.series.find(item=>item.id===id)));
  }
  if (monthlyRate) {
    const notice=quarterlyFrequencyNotice(monthlyFrequencyItems(command));
    if (notice) return notice;
  }
  if (!monthlyFrequencyWording.test(input)) return null;
  const text=(await parserCall("correctRelationSpelling",input)).trim().replace(/\s+/g," ");
  const join=command?.action==="compare" && /\bcompare\b/i.test(text)
    ? / +(?:vs\.?|versus|against|compared (?:with|to)|alongside|next to|and|with|to) +/i
    : / +(?:vs\.?|versus|against|compared (?:with|to)|alongside|next to|and|with) +/i;
  const parts=[command?.series,command?.other,text].flatMap(part=>typeof part==="string" ? part.split(join) : []);
  for (const part of parts) {
    if (!monthlyFrequencyWording.test(part)) continue;
    const subject=part.replace(monthlyFrequencyWording," ").replace(/\s+/g," ").trim()
      .replace(/^(?:(?:please|pls|can you|could you) )*(?:show|plot|chart|graph|display|compare|add|give)(?: me)? +/i,"")
      .replace(/^(?:(?:growth|change|levels?) (?:of|in|for) |the )+/i,"")
      .replace(/(?: (?:growth|change|levels?))?[?.!]*$/i,"").trim();
    if (!subject) continue;
    const candidate=await interpretChartGenie("show "+subject);
    const notice=quarterlyFrequencyNotice(monthlyFrequencyItems(candidate,subject));
    if (notice) return notice;
  }
  return null;
}
async function takePeriodGrowth(command) {
  const {growth,window,frequency,annualize,mode}=command;
  const custom=window!==undefined;
  const series=custom ? command.series?.replace(/ +(?:in|at|as|on|using)$/i,"").replace(/ +series$/i,"") : command.series;
  const add=mode==="add", newChart=mode==="new";
  if (!newChart && (treasuryCurveQuery || recessionQuery || custom && (scatterView || contributionStack)))
    return {error:"Choose a time-series chart to change its growth rate."};
  const lag=custom && window*growthMonths[frequency];
  if (custom && (!Number.isSafeInteger(lag) || lag<1)) return {error:"Choose a positive whole-number window in months, quarters, or years."};
  const unit=custom ? growthWindowLabel(command) : {year:"Y/Y",month:"M/M",quarter:"Q/Q"}[growth];
  const description=unit+(annualize ? " annualized percentage change" : " percentage change");
  const raw=selected.map(id=>data.series.find(s=>s.id===id));
  const original=chartAnalysis.filter(s=>!["reference","benchmark"].includes(s.kind));
  if (!series && !custom && !original.length && raw.length && growth!=="quarter") {
    const rate=growth==="year" ? "year" : "monthly";
    const items=chartSeries();
    if (items.every(s=>commandRateChoice(s,rate)===rate))
      return formatPlottedSeries({rate},items);
  }
  const next=[],replaced=new Set(),failed=[],incompatible=[];
  let sources=[...raw.map(item=>({item})),...original.map(line=>({line}))];
  if (series) {
    const line=!newChart && original.find(entry=>commandSeriesKey(entry.label)===commandSeriesKey(series));
    if (line) sources=[{line}];
    else {
      if (chartGenie && !includeCommandCatalogs) {
        includeCommandCatalogs=true;
        await load();
      }
      const resolved=await interpretChartGenie("show "+series);
      // The name an analyst uses for one series means the same series with or without a growth rate.
      const analystId=typeof analystSeriesIndex==="function" && analystSeriesIndex()?.curated(series);
      const operand=analystId && data.series.some(item=>item.id===analystId) ? "["+analystId+"]" :
        ["range","select"].includes(resolved?.action) ? resolved.series || series : series;
      const match=findCommandSeries(operand,data.series);
      if (!match.series) return {...match,keepChart:true};
      const snapshot=data, request=selectionRequest, id=match.series.id;
      try {await DashboardData.ensure(snapshot,[id]);}
      catch {return {error:"Could not load the history for "+legendSeriesName(match.series)+"."};}
      if (data!==snapshot || selectionRequest!==request) return {error:"The chart changed while loading the series. Try again."};
      const rate=newChart && standardInflationRate(id,lag,annualize);
      if (rate) return executeChartCommand("",{action:"range",series:"["+id+"]",rate});
      sources=[{item:data.series.find(item=>item.id===id)}];
    }
  }
  for (const {item,line} of sources) {
    const prior=line?.kind==="periodGrowth" ? line : null;
    const source=prior ? prior.seriesInput : line;
    const ids=item ? [item.id] : line.ids;
    const nativeQuarter=ids.some(id=>data.series.find(s=>s.id===id)?.frequency==="Quarterly");
    const sourceQuarterly=prior?.sourceQuarterly ?? (nativeQuarter || source?.quarterly===true);
    const name=prior?.sourceLabel || source?.label || legendSeriesName(item || data.series.find(s=>s.id===ids[0]));
    const step=data.series.find(s=>s.id===ids[0])?.frequency==="Annual" ? 12 : sourceQuarterly ? 3 : 1;
    if (custom && lag%step) {
      incompatible.push(name+" needs a window in whole "+(step===12 ? "years" : "quarters")+".");
      continue;
    }
    const entry={kind:"periodGrowth",growth,ids,sourceQuarterly,sourceLabel:name,sourceUnit:"percent",
      ...(custom ? {window,frequency,annualize} : {}),
      label:name+" · "+unit+(annualize ? " ann. % change" : " % change"),...(source ? {seriesInput:source} : {}),
      style:newChart ? undefined : line?.style || (item && chartStyles[item.id]),
      axis:newChart ? undefined : line?.axis || (item && chartAxes[item.id])};
    if (!periodGrowthValues(entry)?.values.some(Number.isFinite)) {failed.push(name);continue;}
    if (!custom || !next.some(existing=>existing.label===entry.label &&
      existing.ids.join()===entry.ids.join() && existing.seriesInput===entry.seriesInput)) next.push(entry);
    if (!add) replaced.add(item ? item.id : line);
  }
  const unavailable=[...incompatible];
  if (failed.length) unavailable.push("No comparable observations for "+description+" in "+failed.join(", ")+".");
  if (!next.length) return {error:unavailable.join(" ") || "Plot a series first or name a series."};
  const retained=newChart ? [] : chartAnalysis.filter(line=>!replaced.has(line) &&
    !(add && line.kind==="periodGrowth" && next.some(entry=>entry.label===line.label && entry.ids.join()===line.ids.join())));
  if (newChart && chartGenie) {
    await changeSelection([],{newChart,standalone:true,analysis:next});
  } else {
    chartAnalysis.splice(0,chartAnalysis.length,...retained,...next);
    await changeSelection(newChart ? [] : selected.filter(id=>!replaced.has(id)),{newChart});
  }
  return {message:["Showing "+description+".",...unavailable].join(" ")};
}
function deriveChartValues(command, items, rate) {
  if(command.quarterly===false) items=items.map(item=>seriesWithIds([item.id])[0] || item);
  if (command.cumulativeTrend) {
    const item=items.find(s=>s.id===command.ids[0]);
    return item ? cumulativeTrendValues(command,item) : null;
  }
  if (command.kind==="residualized") {
    const fitted=deriveResidualizedValues(command,items,rate,command.quarterly ?? quarterlyChart());
    return fitted.error ? null : fitted;
  }
  if (command.kind==="difference" && command.points) {
    const source=data.series.find(s=>s.id===command.ids[0])?.rates.reported;
    if (!source) return null;
    const values=source.map((value,i)=>Number.isFinite(value) && Number.isFinite(source[i-command.window])
      ? value-source[i-command.window] : null);
    return {input:{dates:data.dates},values};
  }
  if (command.kind==="periodGrowth") return periodGrowthValues(command);
  if ((isBasketLine(command) || command.kind==="inflationOriginal") && command.quickQuarterly) {
    const raw=items.map(item=>seriesWithIds([item.id])[0] || item);
    const result=deriveChartValues({...command,quickQuarterly:false,quarterly:false},raw,rate);
    if (!result) return null;
    const values=result.values.map((value,i)=>{
      if (!Number.isFinite(value) || +result.input.dates[i].slice(5)%3!==0) return null;
      return command.quarterUnannualized ? 100*Math.expm1(Math.log1p(value/100)/4) : value;
    });
    return {...result,values};
  }
  if (command.kind==="exclusionEffect") {
    const basket=deriveChartValues(command.basketInput,items,rate);
    const reference=(command.basketInput.quickQuarterly ? data.series : items).find(item=>item.id===command.referenceId);
    if (!basket || !reference) return null;
    const horizon={monthly:[1,1],annualized:[1,12],three:[3,4],six:[6,2],year:[12,1]}[command.basketInput.exclusionRate];
    if (!horizon) return null;
    const [months,annualization]=horizon;
    const power=command.basketInput.quarterUnannualized ? 1 : annualization;
    const levels=command.basketInput.kind==="cpiExclusion" ? reference.rates.exclusion_nsa : reference.levels;
    const indices=new Map(data.dates.map((date,i)=>[date,i]));
    const values=basket.input.dates.map((date,i)=>{
      const index=indices.get(date), now=levels?.[index], then=levels?.[index-months];
      return now>0 && then>0 && Number.isFinite(basket.values[i])
        ? 100*((now/then)**power-1)-basket.values[i] : null;
    });
    return {input:basket.input,values};
  }
  if (command.kind==="inflationOriginal" && command.ids[0]==="headline") {
    const values=items.find(item=>item.id==="headline")?.rates[command.exclusionRate];
    return values ? {input:{dates:data.dates},values} : null;
  }
  if (command.kind==="cpiExclusion" || command.kind==="inflationOriginal") {
    if (command.ids.length>1 || command.ids[0]===CpiBasket.totalId) {
      const byId=new Map(items.map(item=>[item.id,item]));
      const [total,...parts]=command.ids.map(id=>byId.get(id));
      const values=CpiBasket.rates(data.dates,total?.rates.exclusion_nsa,
        parts.map(row=>({prices:row?.rates.exclusion_nsa,weights:row?.exclusion_weights})),command.exclusionRate);
      return values ? {input:{dates:data.dates},values} : null;
    }
    const series=items.find(item=>item.id===command.ids[0]);
    const values=series?.rates["exclusion_"+command.exclusionRate];
    return values?.length ? {input:{dates:data.dates},values} : null;
  }
  if (command.kind==="pceExclusion") {
    const quarterly=command.quarterly;
    const points=data.dates.map((day,i)=>({day,i})).filter(({day})=>!quarterly || +day.slice(5)%3===0);
    if (command.exclusionOfficialId) {
      const series=items.find(item=>item.id===command.ids[0]);
      const values=series?.rates[command.exclusionRate];
      return values ? {input:{dates:points.map(({day})=>day)},values:points.map(({i})=>values[i])} : null;
    }
    const histories=command.ids.map(id=>items.find(s=>s.id===id)?.levels);
    if (histories.some(history=>!history?.length)) return null;
    const [prices,spending,...rows]=histories.map(history=>points.map(({i})=>history[i]));
    const components=Array.from({length:rows.length/2},(_,i)=>[...rows.slice(2*i,2*i+2),command.exclusionSigns?.[i] || 1]);
    const values=ChartCommands.pceExclusionRates(prices,spending,components,command.exclusionRate,quarterly);
    return {input:{dates:points.map(({day})=>day)},values};
  }
  if (["cumulativeGrowth","normalizedIndex"].includes(command.kind)) {
    if (command.seriesInput) {
      const source=deriveChartValues(command.seriesInput,items,rate);
      const base=source?.values[source.input.dates.indexOf(command.base)];
      if (!Number.isFinite(base) || base===0) return null;
      return {input:source.input,values:source.values.map(value=>Number.isFinite(value)
        ? 100*(value/base-(command.kind==="cumulativeGrowth" ? 1 : 0)) : null)};
    }
    const series=seriesWithIds([command.ids[0]])[0] || items.find(s=>s.id===command.ids[0]);
    if (!series) return null;
    const values=levelPathFor(series,data.dates.indexOf(command.base),command.kind,command.sourceRates?.[0]);
    return values.length ? {input:{dates:data.dates},values} : null;
  }
  const input=analysisInput(command,items,rate);
  if (!input) return null;
  const quarterly=command.quarterly ?? quarterlyChart();
  const fitted=ChartCommands.transform({...command,quarterly,
    window:command.frequency==="year" ? command.window*(quarterly?4:12) : command.window},input.values,input.sample,input.other,input.dates);
  const slope=command.preTrend ? extendPreTrend(fitted,input.values,command.trend==="exponential") : undefined;
  const values=fitted.map((value,i)=>Number.isFinite(value) &&
    (!command.displayStart || input.dates[i]>=command.displayStart) &&
    (!command.displayEnd || input.dates[i]<=command.displayEnd) ? value : null);
  return {input,values,slope};
}
const removedComponentKinds={
  relative:"benchmark",relativeTrailing:"trailingTrend",trailingCycle:"trailingTrend",
  detrend:"trend",hpCycle:"hpTrend",subtract:"alternateRate",
};
function adjustedSeriesName(source) {
  const series=data.series.find(item=>item.id===source.ids[0]);
  return source.gapInput?.label || source.seriesInput?.label || (series ? legendSeriesName(series) : "");
}
function removedComponentSuggestions(typed) {
  const lead=typed.match(/^(?:(?:please|(?:can|could|would|will) you) +)*(?:add(?: back| in)?|show(?: me)?|overlay|plot|include|draw|put(?: in| back)?) +/i)?.[0];
  if (!lead) return [];
  const stem=typed.toLowerCase();
  const choices=new Set();
  for (let index=chartAnalysis.length-1;index>=0;index--) {
    const source=chartAnalysis[index];
    const kind=removedComponentKinds[source.kind];
    let names=[];
    if (kind==="benchmark" && source.period) {
      const [start,end]=source.period;
      const wholeYears=start.endsWith("-01") && end.endsWith("-12");
      const window=wholeYears ? (start.slice(0,4)===end.slice(0,4) ? start.slice(0,4) : start.slice(0,4)+"–"+end.slice(0,4))
        : month(start)+" to "+month(end);
      if (start==="2016-01" && end==="2019-12") names.push("pre-pandemic average");
      names.push(window+" average");
    } else if (kind==="trailingTrend") {
      names=[source.years+"-year trailing average"];
    } else if (kind==="trend" && source.trend) {
      names=[source.trend+" trend"];
    } else if (kind==="hpTrend") {
      names=["HP trend"];
    } else if (kind==="alternateRate") {
      const item=data.series.find(series=>series.id===source.ids[1]);
      if (item) names=["subtracted series ("+legendSeriesName(item)+")"];
    }
    const seriesName=kind==="alternateRate" ? "" : adjustedSeriesName(source);
    const choice=names.flatMap(name=>["the ",""].map(article=>
      lead+article+name+(seriesName ? " ("+seriesName+")" : "")))
      .find(option=>option.toLowerCase().startsWith(stem));
    if (choice) choices.add(choice);
  }
  return [...choices].slice(0,5);
}
function preserveAdjustmentFit(command,input,items,rate) {
  if (!removedComponentKinds[command.kind]) return;
  command.period ||= input.period;
  command.quarterly ??= quarterlyChart();
  command.sourceRates ||= command.ids.map(id=>selectedSeriesRate(items.find(item=>item.id===id),rate));
  command.projections ||= command.ids.map(id=>chartValueProjection(items.find(item=>item.id===id),rate));
}
function showRemovedComponent(command) {
  const rate=$("rate").value;
  const items=chartSeries(chartInputIds());
  const period=command.period && ChartCommands.bounds(command.period);
  if (command.period && !period) return {error:"Choose a valid benchmark date range."};
  const requested=command.adjustedSeries && findCommandSeries(command.adjustedSeries,data.series).series;
  const adjustment=chartAnalysis.findLast(source=>{
    const kind=removedComponentKinds[source.kind];
    if (!kind || (kind==="alternateRate" && source.ids.length!==2)) return false;
    if (command.component==="average" && !(kind==="benchmark" || (!period && kind==="trailingTrend"))) return false;
    if (command.component==="trend" && !(kind==="trend" || (!command.trend && ["hpTrend","trailingTrend"].includes(kind)))) return false;
    if (["hpTrend","trailingTrend"].includes(command.component) && kind!==command.component) return false;
    if (command.subtractedSeries) {
      const operand=kind==="alternateRate" && items.find(item=>item.id===source.ids[1]);
      if (!operand || commandSeriesKey(ChartCommands.normalize(legendSeriesName(operand)))!==commandSeriesKey(command.subtractedSeries)) return false;
    }
    if (command.adjustedSeries) {
      const sameName=commandSeriesKey(ChartCommands.normalize(adjustedSeriesName(source)))===commandSeriesKey(command.adjustedSeries);
      const sameSeries=!source.gapInput && !source.seriesInput && requested?.id===source.ids[0];
      if (!sameName && !sameSeries) return false;
    }
    if (command.years!==undefined && command.years!==source.years) return false;
    if (command.trend && command.trend!==source.trend) return false;
    if (!period) return true;
    const fittedPeriod=source.period || analysisInput(source,items,rate)?.period;
    return fittedPeriod?.[0]===period[0] && fittedPeriod?.[1]===period[1];
  });
  if (!adjustment && command.namedAverage) return showHistoricalAverage({series:command.adjustedSeries,period});
  if (!adjustment && command.component==="average" && period && !command.adjustedSeries && selected.length) {
    const choiceKey="plotted average:"+period.join("/");
    const plotted=chartSeries();
    const chosen=plotted.length===1 ? plotted[0] : plotted.find(series=>series.id===commandChoiceOverrides?.get(choiceKey));
    if (chosen) return showHistoricalAverage({series:"["+chosen.id+"]",period});
    return {error:"Which plotted series should I average?",candidates:plotted,choiceKey};
  }
  if (!adjustment)
    return {error:period ? "No plotted series uses that benchmark window." : "Plot a series relative to an average or detrend a series first."};
  const kind=removedComponentKinds[adjustment.kind];
  const input=analysisInput(adjustment,items,rate);
  if (!input) return {error:"The benchmark inputs are unavailable."};
  preserveAdjustmentFit(adjustment,input,items,rate);
  const key=JSON.stringify([adjustment.label,adjustment.ids,kind,input.period,adjustment.sourceRates]);
  if (chartAnalysis.some(line=>line.removedComponentFor===key))
    return {message:"That benchmark is already on the chart."};
  if (chartAnalysis.length>=5) return {error:"Remove an analysis line to make room for the benchmark."};
  const fit={...adjustment,kind,style:{line:"dashed"},removedComponentFor:key};
  if (kind==="alternateRate") {
    fit.ids=adjustment.ids.slice(1);
    fit.sourceRates=fit.sourceRates.slice(1);
    fit.projections=fit.projections.slice(1);
    delete fit.sourceUnit;
  }
  const sourceName=fit.gapInput ? "Gap" : fit.seriesInput?.label || legendSeriesName(items.find(item=>item.id===fit.ids[0]));
  fit.label=kind==="trailingTrend" ? sourceName+" · "+fit.years+"-year trailing average" :
    kind==="alternateRate" ? sourceName+" · subtracted series" : analysisLabel(fit,[sourceName],fit.period);
  fit.selectedGap=false;
  const derived=deriveChartValues(fit,items,rate);
  if (!derived?.values.some(Number.isFinite)) return {error:"The benchmark has no usable values."};
  chartAnalysis.push(fit);
  draw();renderSources();
  return {message:"Added "+fit.label+"."};
}
function chartAnalysisDatasets(datasets, visible, items, rate) {
  // A basket is a percent change even when its inputs include dollar amounts
  // or price index levels. Reuse the axis of other plotted percentage rates.
  const percentAxis=datasets.find(d=>d.unit==="percent" && d.yAxisID==="y")?.yAxisID ||
    datasets.find(d=>d.unit==="percent")?.yAxisID;
  const colorsByOperation=["#526b79","#856746","#5d6598","#5b7864","#856271"];
  return chartAnalysis.flatMap((command,i)=>{
    const primary=items.find(item=>item.id===command.ids[0]);
    if (!primary) return [];
    const original=datasets.find(dataset=>dataset.seriesId===primary.id)
      || chartDataset(primary,visible,rate,selectedChartType(),command.colorIndex || 0);
    const derived=deriveChartValues(command,items,rate);
    if (!derived) return [];
    const byDate=new Map(derived.input.dates.map((date,j)=>[date,derived.values[j]]));
    const values=visible.map(point=>byDate.get(point.d) ?? null);
    if (!values.some(Number.isFinite)) return [];
    const sameUnits=!command.cumulativeTrend && !command.gapInput && !command.seriesInput && ["reference","alternateRate","benchmark","relative","trend","rolling","rollingMedian","ema","centered","gaussian","bandpass","detrend","difference","hpCycle","hpTrend","trailingCycle","trailingTrend","relativeTrailing","residualized"].includes(command.kind);
    const basketAxis=(isBasketLine(command) || command.kind==="inflationOriginal") && percentAxis;
    const style=command.style;
    const type=style?.type==="bar" ? "bar" : "line";
    const color=/^#[0-9a-f]{6}$/i.test(style?.color) ? style.color : sameUnits ? original.borderColor : colorsByOperation[i];
    const isGap=!command.gapBenchmark && (command.selectedGap || command.gapInput);
    const line=["regular","bold","dashed","dotted"].includes(style?.line) ? lineStyleFor(style.line,style.width)
      : isGap ? lineStyleFor("regular",style?.width) : {width:style?.width ?? 1.8,dash:[5,4]};
    const unit=command.sourceUnit || original.unit;
    const relativePercent=["relative","relativeTrailing"].includes(command.kind) && unit==="percent";
    const name=primary.detail_kind==="price" ? command.label.replace(primary.name,displaySeriesName(primary)) : command.label;
    const label=name+(relativePercent?" (pp)":"");
    const spanGaps=command.kind==="periodGrowth" && command.window!==undefined && (primary.frequency==="Annual" || command.sourceQuarterly && !quarterlyChart());
    const pointRadius=type==="line" ? linePointRadii(values,spanGaps) : 0;
    return [{
      ...original,label,type,
      sfAverage:["rolling","centered","ema","rollingMedian"].includes(command.kind),
      order:isBasketLine(command) && type==="line" && style?.line==="dashed" ? -1 : Number(type==="bar"),isAnalysis:true,analysisIndex:i,isBls:false,unit:relativePercent?"pp":unit,
      ...(command.kind==="residualized" ? {directLabel:label} : {}),
      stack:undefined,referenceLabel:command.referenceLabel,chartLabel:command.chartLabel,
      yAxisID:command.axis==="left" ? "y" : command.axis==="right" ? "right" : /^(?:unit[3-9]|analysis|ismi|sentiment(?:Left)?)$/.test(command.axis) ? command.axis : basketAxis || (sameUnits ? original.yAxisID : "analysis"),data:values,rawValues:values,
      spanGaps,pointRadius,pointHoverRadius:pointRadius,
      ...(style?.barWidth===undefined ? {} : barWidthOptions(style.barWidth)),
      borderColor:color,backgroundColor:color,borderWidth:type==="bar" ? 0 : line.width,borderDash:type==="bar" ? [] : line.dash,
    }];
  });
}
function renderChartAnalysis(overlays) {
  const legend=$("chart-analysis-legend");
  if (!legend) return;
  legend.replaceChildren();
  legend.hidden=!chartAnalysis.length;
  for (const [i,command] of chartAnalysis.entries()) {
    const item=document.createElement("li");
    const overlay=overlays.find(d=>d.analysisIndex===i);
    const editable=overlay && desktopChartStyling();
    const line=document.createElement(editable ? "button" : "span");
    if (editable) {
      configureStyleTrigger(line,overlay,i,overlay.label);
    } else {
      line.className="analysis-swatch";
      line.style.color=overlay?.borderColor || "#647783";
      if (overlay) {
        line.dataset.type=overlay.type;
        line.style.borderBottomStyle=overlay.borderDash[0] === 2 ? "dotted" : overlay.borderDash.length ? "dashed" : "solid";
      }
    }
    const label=document.createElement("span");
    label.textContent=overlay?.label || command.label+" · outside view or unavailable";
    const remove=document.createElement("button");
    remove.type="button";
    remove.textContent="×";
    remove.setAttribute("aria-label","Remove "+command.label);
    remove.onclick=()=>{
      removeChartAnalysis(i);
      renderSources();
      draw();
      (legend.querySelector("button[aria-label^=Remove]") || document.querySelector(".chart-commands > summary")).focus({preventScroll:true});
    };
    item.append(line,label,remove);
    legend.append(item);
  }
}
const eventPeriodLabel = ([first,last]) => first===last ? month(first)
  : first.slice(0,4)===last.slice(0,4) && first.endsWith("-01") && last.endsWith("-12")
    ? first.slice(0,4) : month(first)+"–"+month(last);
function renderChartEvents() {
  const list=$("chart-event-legend");
  if (!list) return;
  list.replaceChildren();
  list.hidden=!chartEvents.length;
  for (const [i,event] of chartEvents.entries()) {
    const item=document.createElement("li");
    const label=document.createElement("span");
    label.textContent=event.label+" · "+eventPeriodLabel(event.period);
    const remove=document.createElement("button");
    remove.type="button";
    remove.textContent="×";
    remove.setAttribute("aria-label","Remove event "+event.label);
    remove.onclick=()=>{
      chartEvents.splice(i,1);
      draw();
      (list.querySelector("button") || document.querySelector(".chart-commands > summary")).focus({preventScroll:true});
    };
    item.append(label,remove);
    list.append(item);
  }
}
function commandRateChoice(series, rate, quarterly=quarterlyChart()) {
  if (series.measure_type==="breadth" && ["year","monthly","annualized"].includes(rate))
    return selectedSeriesRate(series,rate);
  if(rate==="level" && series.rates.reported?.some(Number.isFinite) &&
      /^jts.*(?:hil|qul|ldl|jol|tsl|osl)$/.test(series.id))return "reported";
  if (!hasSeriesRates(series)) return undefined;
  const desired=rate==="monthly" && isEmploymentCount(series) && !quarterly ? "change" : rate;
  if (!rateChoices(null,[series]).some(([value])=>value===desired)) return undefined;
  if (desired==="change") return employmentChangeValues(series).some(Number.isFinite)?desired:undefined;
  if (desired==="level") return (series.levels || series.normalizationLevels)?.some(Number.isFinite)?desired:undefined;
  return series.rates[desired]?.some(Number.isFinite)?desired:undefined;
}
// Date limits depend on the displayed rate. An index can have observations
// before the first year-over-year change, even within the same data series.
function chartWindowLine(name,dates,quarterly,annual=false) {
  if (!dates.length) return null;
  const stamp=dates[0],m=Number(stamp.slice(5))-1;
  // Quarterly and annual dates are stamped at the end of the period.
  const offset=annual ? m : quarterly ? m%3 : 0;
  const start=stamp.slice(0,5)+String(m+1-offset).padStart(2,"0");
  return {name,start,end:dates.at(-1),dates,annual,quarterly:quarterly && !annual};
}
function scatterHistory(view,model) {
  const quarterly=scatterQuarterly(scatterAxes(view));
  return (model?.plots || []).map(({axis,points})=>chartWindowLine(axis.name+" vs. "+model.x.name,
    points.map(p=>p.date.slice(0,7)),quarterly,axis.frequency==="Annual" || model.x.frequency==="Annual")).filter(Boolean);
}
function availableChartHistory(command) {
  if (scatterView && command.action==="range" && !command.series)
    return scatterHistory(scatterView,scatterModel(scatterView,data.dates[0],data.dates.at(-1)));
  const quarterly=quarterlyChart(),rate=$("rate").value;
  const lines=[];
  function include(name,dates,values,annual,id) {
    const observed=dates.filter((date,i)=>Number.isFinite(values?.[i]) && (!quarterly || +date.slice(5)%3===0));
    const line=chartWindowLine(name,observed,quarterly,annual);
    if (line) lines.push({...line,id});
  }
  for (const item of chartSeries())
    include(legendSeriesName(item),data.dates,chartValuesFor(item,rate),item.frequency==="Annual",item.id);
  if (!lines.length && chartAnalysis.length) {
    const items=chartSeries(chartInputIds());
    for (const line of chartAnalysis) {
      if (["reference","benchmark","trend"].includes(line.kind)) continue;
      const result=deriveChartValues(line,items,rate);
      if (result) include(line.label,result.input.dates,result.values);
    }
  }
  return lines;
}
function chartWindowLabel(start,end,frequency) {
  const label=date=>frequency.annual ? date.slice(0,4) :
    frequency.quarterly ? "Q"+Math.ceil(+date.slice(5)/3)+" "+date.slice(0,4) : month(date);
  const a=label(start),b=label(end);
  return a===b ? a : a+" – "+b;
}
// Keep unspecified endpoints open until we know which observations can be shown.
function chartDisplayBounds([from,to]) {
  return ChartCommands.bounds([from || "0001-01",to || "9999-12"]);
}
function chartHistoryOverlaps(line,from,to) {
  return line.dates.some(date=>date>=from && date<=to);
}
function resolveChartWindow(period,lines,open=[]) {
  if (!lines.length) return {period,notice:""};
  const first=lines.map(line=>line.start).sort()[0],last=lines.map(line=>line.end).sort().at(-1);
  const [from,to]=period;
  const frequency={quarterly:lines.every(l=>l.quarterly),annual:lines.every(l=>l.annual)};
  const available=chartWindowLabel(first,last,frequency);
  const overlaps=line=>chartHistoryOverlaps(line,from,to);
  const outside=line=>(!open[0] && from<line.start) || (!open[1] && to>line.end);
  const clipped=[from<first ? first : from,to>last ? last : to];
  const affected=lines.filter(line=>outside(line) || !overlaps(line));
  if (!affected.length) return {period:clipped,notice:""};
  if (!lines.some(overlaps))
    return {period:[first,last],notice:"No data for the requested dates. Showing all available data ("+available+")."};
  const shown=chartWindowLabel(...clipped,frequency);
  if (lines.every(l=>l.start===first && l.end===last)) {
    const notice=shown===available
      ? "Only part of the requested period is available. Showing "+available+"."
      : "Data are only available for "+available+". Showing "+shown+".";
    return {period:clipped,notice};
  }
  // Keep the union for comparisons. A short series must not truncate a longer one.
  const details=affected.map(l=>l.name+" has data only for "+chartWindowLabel(l.start,l.end,l)+".");
  if (outside({start:first,end:last})) details.push("Showing "+shown+".");
  return {period:clipped,notice:details.join(" ")};
}
function applyChartWindow(command) {
  const requested=command.months ? recentCommandPeriod(command.months) : command.period;
  const lines=chartGenie ? availableChartHistory(command) : [];
  const result=resolveChartWindow(requested,lines,command.openDates);
  const displayed=setCommandDateRange(result.period);
  // Verify expected gaps from the source history for the window actually shown.
  const unavailableIds=displayed && result.notice
    ? lines.filter(line=>line.id && !chartHistoryOverlaps(line,...displayed)).map(line=>line.id)
    : [];
  return {displayed,notice:result.notice,unavailableIds};
}
function setCommandDateRange(period) {
  const start=period[0]<$("start").min?$("start").min:period[0];
  const end=period[1]>latest()?latest():period[1];
  if (start>end) return null;
  $("start").value=start;
  $("end").value=end;
  document.querySelectorAll("[data-years]").forEach(button=>button.setAttribute("aria-pressed","false"));
  return [start,end];
}
function recentCommandPeriod(months) {
  const end=latest();
  const last=data.dates.findLastIndex(date=>date<=end);
  return [data.dates[Math.max(0,last-months+1)],end];
}
function levelPathFor(series,base,kind,rate) {
  const growth=kind==="cumulativeGrowth";
  const levels=series.normalizationLevels?.some(Number.isFinite) ? series.normalizationLevels : series.levels?.some(Number.isFinite) ? series.levels : series.rates.reported;
  if (levels) return ChartCommands.anchoredPath(levels,null,base,growth);
  // A contribution is a published observation at the chosen horizon, not a growth factor.
  if (!growth && ["pce_contribution","cpi_contribution"].includes(series.measure_type))
    return ChartCommands.anchoredPath(valuesFor(series,rate || "series"),null,base,false);
  // Chain successive price changes if the source does not publish an index level.
  if (!series.measure_type && series.frequency==="Quarterly" && !growth && series.rates.three?.some(Number.isFinite)) {
    const quarters=data.dates.flatMap((date,i)=>+date.slice(5)%3===0 ? [i] : []);
    const changes=quarters.map(i=>{
      const annualized=series.rates.three[i];
      return Number.isFinite(annualized) && annualized>-100 ? 100*Math.expm1(Math.log1p(annualized/100)/4) : null;
    });
    const path=ChartCommands.anchoredPath(null,changes,quarters.indexOf(base),false);
    if (!path.length) return [];
    const byQuarter=new Map(quarters.map((i,j)=>[i,path[j]]));
    return data.dates.map((_,i)=>byQuarter.get(i) ?? null);
  }
  return ChartCommands.anchoredPath(null,!series.measure_type ? series.rates.monthly : null,base,growth);
}
function commandBaseBounds(text,quarterly) {
  const quarter=text.match(/^(\d{4})[ -]?q([1-4])$|^q([1-4]) (\d{4})$/i);
  if (quarter) {
    const year=quarter[1] || quarter[4], end=Number(quarter[2] || quarter[3])*3;
    return [year+"-"+String(quarterly ? end : end-2).padStart(2,"0"),year+"-"+String(end).padStart(2,"0")];
  }
  const range=ChartCommands.bounds([text,text]);
  if (quarterly && range && range[0]===range[1]) {
    const lastMonth=Math.ceil(Number(range[0].slice(5))/3)*3;
    const end=range[0].slice(0,5)+String(lastMonth).padStart(2,"0");
    return [end,end];
  }
  return range;
}
function cumulativeBaseRequest(input, hasCumulativeGrowth) {
  const text=input.toLowerCase().trim().replace(/\s+/g," ")
    .replace(/^(?:(?:and |ok(?:ay)?[,]? |now |actually[,]? |(?:please|pls|plz) |(?:can|could|would) (?:you|u) |i (?:want|need) (?:you )?to ))+/,"")
    .replace(/[.!?]+$/,"")
    .replace(/(?:,? (?:please|pls|plz|instead|this time|for this chart|for the same series|keep the (?:chart )?(?:range|window)|without (?:zooming(?: out)?|changing the (?:chart )?(?:range|window))))+$/,"");
  const match=text.match(/(?:^| )(['’]?\d{2}|\d{4}(?:-\d{2})?|\d{4}[ -]?q[1-4]|q[1-4] \d{4}|[a-z]{3,9}\.? \d{4})$/);
  if (!match) return null;
  // A month name can otherwise swallow the date connector (e.g. “since 2014”).
  const rawDate=match[1];
  const date=rawDate.replace(/^['’]|\.(?= )/g,"");
  const named=date.match(/^([a-z]+) (\d{4})$/);
  const fullDate=commandBaseBounds(date,false);
  const base=fullDate ? date : named?.[2];
  if (!base || !commandBaseBounds(base,false)) return null;
  const lead=text.slice(0,text.length-(fullDate ? rawDate.length : base.length)).trim().replace(/[,:]+$/,"");
  const shortBase=hasCumulativeGrowth && (/^(?:use|try)$/.test(lead) ||
    /^(?:(?:change|set|move|use) )?(?:the )?(?:cum|cumulative) (?:start|base|baseline)(?: (?:date|year))? (?:to|at|in)$/.test(lead));
  if(shortBase)return {action:"editCumulativeBase",base};
  const growth="(?:cumulative|cumm?ulative|cum\\.?|compounded|running total|total) (?:growth|change|increase|return|chg)";
  const startAt="since|from|starting(?: in| from| at)?|start(?: in| from| at)?|as of|back to|beginning in|sicne|sinc|form|frm";
  const connector="(?:"+startAt+"|to|at|in)";
  const explicit=new RegExp("^(?:(?:show|shwo|plot|graph|chart|display|calculate|compute|take|use|do|give me|show me|"+
    "(?:change|switch|set|make) (?:(?:it|this|the (?:plot|chart|calculation)) )?to) )?(?:the )?"+
    growth+" (?:(?:of|for|on) (?:both series|all series|the series|these series|this|it|them) )?"+connector+"$");
  if (explicit.test(lead)) return hasCumulativeGrowth ? {action:"editCumulativeBase",base} :
    {action:"anchoredPath",kind:"cumulativeGrowth",base,...(/\bboth series\b/.test(lead) ? {count:2} : {})};
  if (!hasCumulativeGrowth) return null;
  const implicit=new RegExp("^(?:(?:show(?: me)?|shwo|plot|plt|graph|display|use|do|try|make|calculate|compute|recalculate|redo|rerun|switch) "+
    "(?:(?:it|this|that|them|the same|same thing) )?)?(?:"+startAt+")$");
  const baseline=new RegExp("^(?:(?:change|move|shift|adjust|set|reset|update|switch|make|use|pick|start|begin|recalculate|redo) )?"+
    "(?:the |our |its )?(?:(?:"+growth+"|growth|calculation|calcs?) )?"+
    "(?:base(?: ?line| date| year| month| period)?|start(?:ing)?(?: date| year| month| point| period)|anchor(?: date| year| point| month)?|"+
    "reference (?:date|year|month|period)|reference point)(?: "+connector+")?$");
  const restart=new RegExp("^(?:(?:start|begin|anchor|reanchor|rebase|rabase|recalculate|redo) (?:(?:it|this|that|the growth|the calculation|the "+growth+") )?)"+
    "(?:"+connector+")?$");
  return !lead || implicit.test(lead) || baseline.test(lead) || restart.test(lead) ? {action:"editCumulativeBase",base} : null;
}
function editCumulativeBase(base) {
  const indices=chartAnalysis.flatMap((entry,index)=>entry.kind==="cumulativeGrowth" ? [index] : []);
  const lines=indices.map(index=>chartAnalysis[index]);
  const quarterly=lines.some(line=>line.quarterly ?? line.ids.some(id=>data.series.find(s=>s.id===id)?.frequency==="Quarterly"));
  const bounds=commandBaseBounds(base,quarterly);
  const sources=lines.map(line=>data.series.find(item=>item.id===line.ids[0]));
  const chosen=firstCommonGrowthBase(data.dates,sources,lines,bounds,quarterly,$("end").value);
  if (!chosen) return {error:"Choose a base date on or before the chart’s end with a positive observation for every cumulative series.",keepChart:true};
  const label=quarterly ? `Q${+chosen.slice(5)/3} ${chosen.slice(0,4)}` : month(chosen);
  const trends=chartAnalysis.filter(line=>line.cumulativeTrend && sources.some(s=>s.id===line.ids[0]));
  if (trends.some(line=>line.period[1]>=chosen))
    return {error:"The base date must follow the pre-trend fit period.",keepChart:true};
  for (const trend of trends) trend.base=chosen;
  indices.forEach((index,i)=>{
    const nextLabel=legendSeriesName(sources[i])+" · Cumulative growth since "+label;
    if (lastChartPlot?.kind==="analysis" && lastChartPlot.label===lines[i].label)
      lastChartPlot={...lastChartPlot,label:nextLabel};
    chartAnalysis[index]={...lines[i],base:chosen,label:nextLabel};
  });
  draw();renderSources();
  return {message:"Recalculated cumulative growth since "+label+"."};
}
function firstCommonGrowthBase(dates,sources,lines,bounds,quarterly,end) {
  if (!bounds || !lines.length || sources.some(source=>!source)) return undefined;
  return dates.find((date,index)=>date>=bounds[0] && date<=bounds[1] && date<=end &&
    (!quarterly || +date.slice(5)%3===0) &&
    sources.every((series,i)=>levelPathFor(series,index,"cumulativeGrowth",lines[i].sourceRates?.[0]).length));
}
// Fit the underlying index before the event. Cumulative changes themselves
// start at zero at the base date, so there is no pre-event sample on that line.
function cumulativeTrendValues(line,series) {
  const dates=data.dates,base=dates.indexOf(line.base);
  if (base<0) return null;
  const index=levelPathFor(series,base,"normalizedIndex");
  const actual=levelPathFor(series,base,"cumulativeGrowth");
  if (!index.length || !actual.length) return null;
  const sample=index.map((v,i)=>dates[i]>=line.period[0] && dates[i]<=line.period[1] && v>0 ? v : null);
  const fitted=ChartCommands.transform(line,index,sample);
  const log=line.trend==="exponential";
  const slope=extendPreTrend(fitted,actual,log);
  if (!Number.isFinite(slope) || !(fitted[base]>0)) return null;
  // An equal starting point isolates the growth difference from any initial level gap.
  const values=actual.map((v,i)=>!Number.isFinite(v) ? null :
    log ? 100*Math.expm1(slope*(i-base)) : 100*slope*(i-base)/fitted[base]);
  return {input:{dates,values:index,sample},values,slope,actual};
}
function cumulativePreTrend(request,entry,series) {
  const period=request.period || ["2012-01","2019-12"];
  if (period[1]>=entry.base)
    return {error:"Choose a trend period that ends before cumulative growth starts in "+month(entry.base)+"."};
  const line={kind:"trend",preTrend:true,cumulativeTrend:true,trend:request.method || "exponential",
    ids:entry.ids,base:entry.base,period,sourceUnit:"cumulative_percent",style:{line:"dashed",color:"#c5422d"}};
  const fit=cumulativeTrendValues(line,series);
  if (!fit) return {error:"There are too few index observations to fit the "+analysisPeriod(...period)+" pre-trend."};
  const history=chartWindowLine("",data.dates.filter((_,i)=>Number.isFinite(fit.input.sample[i])),
    series.frequency==="Quarterly",series.frequency==="Annual");
  line.period=[history.start,history.end];
  line.label="Pre-trend · "+analysisPeriod(...line.period);
  const i=fit.values.findLastIndex(Number.isFinite);
  const gap=fit.actual[i]-fit.values[i];
  const annual=line.trend==="exponential" ? " ("+(100*Math.expm1(12*fit.slope)).toFixed(2)+"% per year)" : "";
  const stamp=d=>series.frequency==="Quarterly" ? "Q"+Math.ceil(Number(d.slice(5))/3)+" "+d.slice(0,4) : month(d);
  const message="Both lines start at zero in "+stamp(line.base)+". "+line.label+annual+
    ". In "+stamp(data.dates[i])+", actual growth is "+fit.actual[i].toFixed(2)+"% versus "+fit.values[i].toFixed(2)+
    "% on trend ("+(gap>0 ? "+" : "")+gap.toFixed(2)+" percentage points).";
  return {line,message};
}
function indexPreTrend(request,entry,series) {
  const line={kind:"trend",trend:request.method || "exponential",preTrend:true,ids:entry.ids,period:request.period,
    sourceUnit:entry.sourceUnit,seriesInput:structuredClone(entry),style:{line:"dashed",color:"#c5422d"},
    label:"Pre-trend · "+analysisPeriod(...request.period)};
  const fit=deriveChartValues({...line,quarterly:false},[series],"series");
  if (!Number.isFinite(fit?.slope)) return {error:"Too few observations for the requested price index trend."};
  const growth=line.trend==="exponential" ? " ("+(100*Math.expm1(12*fit.slope)).toFixed(2)+"% per year)" : "";
  const last=data.dates[fit.values.findLastIndex(Number.isFinite)];
  return {line,message:"Price index set to 100 in "+month(entry.base)+". "+line.label+growth+", extended through "+month(last)+"."};
}
async function showAnchoredPath(command) {
  const snapshot=data;
  const requested=command.names || (command.series ? [command.series] : []);
  const matches=requested.map(name=>findCommandSeries(name,snapshot.series));
  const unavailable=matches.find(match=>match.error);
  if (unavailable) return unavailable;
  const ids=requested.length ? matches.map(match=>match.series.id)
    : selected.length ? [...selected] : chartInputIds(selected,snapshot.series);
  if (!ids.length) return {error:"Choose a series to normalize or calculate growth."};
  if (command.count && (selected.length || plottedAnalysisDatasets().length)!==command.count)
    return {error:"Plot exactly "+command.count+" series for that request."};
  if (ids.length>5) return {error:"Choose up to five series."};
  try { await DashboardData.ensure(snapshot,ids); }
  catch { return {error:"Could not load the requested series."}; }
  if (data!==snapshot) return {error:"The data just updated. Run the command again."};
  const series=ids.map(id=>snapshot.series.find(s=>s.id===id));
  const next=command.preTrendFit || command.standalone ? [] : command.addToChart ? [...selected] : ChartCommands.chartSelectionAfter("transform",selected,ids);
  const retained=command.preTrendFit || command.standalone ? [] : command.addToChart ? [...chartAnalysis] : analysisAfterTransform(ids);
  if (retained.length+ids.length>5) return {error:"Remove an analysis line before adding another."};
  const growth=command.kind==="cumulativeGrowth";
  const quarterly=growth ? series.some(s=>s.frequency==="Quarterly") :
    quarterlyChart([...next,...ids,...retained.flatMap(entry=>entry.ids)]);
  const inputs=quarterly ? series.map(s=>asQuarterlySeries(s,snapshot.dates)) : series;
  const rates=inputs.map(s=>selectedSeriesRate(s,"series"));
  const bounds=command.base ? commandBaseBounds(command.base,quarterly) : [$("start").value,$("end").value];
  const ending=command.end ? commandBaseBounds(command.end,quarterly) : null;
  if (!bounds || (command.end && !ending)) return {error:"Use a valid date such as March 2020 or 2020-03."};
  const base=snapshot.dates.findIndex((date,index)=>date>=bounds[0] && date<=bounds[1] &&
    (!quarterly || +date.slice(5)%3===0) && inputs.every((s,i)=>levelPathFor(s,index,command.kind,rates[i]).length));
  if (base<0) return {error:command.base ?
    (growth ? "Choose a date with a positive level or an available monthly price history for each series." :
      "Choose a base date with a nonzero observation or usable price changes for every series.") :
    "There is no usable starting observation in the chart’s date range."};
  const baseMonth=snapshot.dates[base];
  const end=ending?.[1] || (!command.base && $("end").value) || inputs.map(s=>s.through).sort().at(-1);
  if (end<baseMonth) return {error:"The end date must be on or after the base date."};
  let start=baseMonth;
  if (!growth) {
    const paths=inputs.map((s,i)=>levelPathFor(s,base,command.kind,rates[i]));
    const first=snapshot.dates.findIndex((date,i)=>(!quarterly || +date.slice(5)%3===0) &&
      paths.some(path=>Number.isFinite(path[i])));
    const historyStart=snapshot.dates[first] || baseMonth;
    const visibleStart=$("start").value;
    start=visibleStart<baseMonth && visibleStart>historyStart ? visibleStart : historyStart;
  }
  const label=quarterly ? `Q${+baseMonth.slice(5)/3} ${baseMonth.slice(0,4)}` : month(baseMonth);
  const entries=series.map((s,colorIndex)=>({kind:command.kind,base:baseMonth,ids:[s.id],quarterly,colorIndex,sourceRates:[rates[colorIndex]],
    sourceUnit:growth ? "cumulative_percent" : "normalized_index",
    label:legendSeriesName(s)+(growth ? " · Cumulative growth since " : " · 100 in ")+label}));
  const trend=command.preTrendFit && (growth ? cumulativePreTrend(command.preTrendFit,entries[0],inputs[0])
    : indexPreTrend(command.preTrendFit,entries[0],inputs[0]));
  if (trend?.error) return trend;
  if (trend) {
    entries[0].style={line:"regular",color:"#174f7c"};
    entries.push(trend.line);
  }
  const newChart=!command.addToChart && ids.some(id=>!chartInputIds().includes(id));
  chartAnalysis.splice(0,chartAnalysis.length,...retained,...entries);
  await changeSelection(next,{newChart});
  if (trend && !growth) start=command.preTrendFit.base ? commandBaseBounds(command.preTrendFit.base,quarterly)?.[0] || baseMonth : baseMonth;
  if (!command.addToChart || command.base || command.end) setCommandDateRange([start,end]);
  draw();renderSources();
  if (trend) return {message:trend.message};
  return {message:growth ? "Showing cumulative growth since "+label+"." : "Normalized to 100 in "+label+"."};
}
async function showHistoricalAverage(command,intent="add") {
  const snapshot=data;
  const match=findCommandSeries(command.series,snapshot.series);
  if (match.error) return match;
  const {series}=match;
  const [first,last]=command.period.map(date=>ChartCommands.bounds([date,date])?.[0]);
  if (!first || !last || first>last) return {error:"Choose a valid start and end date for the historical average."};
  const next=ChartCommands.chartSelectionAfter(intent,selected,[series.id]);
  if (next.length>Math.max(5,selected.length)) return {error:"Remove a series before adding the historical average."};
  try {await DashboardData.ensure(snapshot,[series.id]);}
  catch {return {error:"Could not load that series."};}
  if (data!==snapshot) return {error:"The data just updated. Run the command again."};
  const quarterly=chartInputIds(next).some(id=>snapshot.series.find(item=>item.id===id)?.frequency==="Quarterly");
  const item=quarterly ? asQuarterlySeries(series,snapshot.dates) : series;
  const rate=match.rate ? commandRateChoice(item,match.rate) : selectedSeriesRate(item,"series");
  if (!rate) return {error:legendSeriesName(series)+" does not offer the requested rate."};
  const label=legendSeriesName(series)+" · "+month(first)+"–"+month(last)+" average";
  const index=intent==="replace" ? -1 : chartAnalysis.findIndex(entry=>entry.historicalAverage && entry.label===label);
  if (intent!=="replace" && index<0 && chartAnalysis.length>=5) return {error:"Remove an analysis line before adding another."};
  const benchmark={kind:"benchmark",historicalAverage:true,ids:[series.id],period:[first,last],
    displayStart:first,sourceRates:[rate],quarterly,label,colorIndex:next.indexOf(series.id),
    sourceUnit:chartDataset(item,[],rate,selectedChartType(),next.indexOf(series.id)).unit};
  if (!deriveChartValues(benchmark,[item],rate)?.values.some(Number.isFinite))
    return {error:"There are no usable observations in that historical window."};
  if (!await changeSelection(next,{newChart:intent==="replace"})) return {error:"Could not select the requested series."};
  if (intent==="replace") chartAnalysis.length=0;
  if (match.rate) chartRates[series.id]=rate;
  if (index>=0) chartAnalysis.splice(index,1);
  chartAnalysis.push(benchmark);
  setCommandDateRange([first,latest()]);
  draw();renderSources();
  return {message:"Showing "+label+" through the latest observation."};
}
function editChartLineDate(command) {
  const date=ChartCommands.eventPeriod(command.date)?.[0];
  if (!date) return {error:"Use a valid year, month, or date."};
  const recent=chartEvents.includes(recentEventLine) && !recentEventLine.shaded ? recentEventLine : undefined;
  const event=command.type==="event" ?
    (command.label ? chartEvents.findLast(entry=>!entry.shaded && entry.label.toLowerCase()===command.label.toLowerCase())
      : recent || chartEvents.findLast(entry=>!entry.shaded)) : command.type==="auto" ? recent : undefined;
  if (event) {
    if (!showEventPeriod([date,date])) return {error:"That event is outside the available chart dates."};
    event.period=[date,date];
    draw();
    return {message:"Moved "+event.label+" to "+month(date)+".",eventLine:event};
  }
  if (command.type==="event") return {error:"No matching event line is on the chart."};
  if (command.edge==="move") return {error:"Say whether to move the start or end of the historical average line."};
  const average=chartAnalysis.findLast(entry=>entry.historicalAverage);
  if (!average) return {error:"Add a historical average line first."};
  const starting=command.edge==="start";
  if (starting && date>(average.displayEnd || latest())) return {error:"Choose a start date on or before the line ends."};
  if (!starting && date<average.displayStart) return {error:"Choose an end date on or after the line starts."};
  average[starting ? "displayStart" : "displayEnd"]=date;
  draw();renderSources();
  return {message:"The historical average line now "+(starting ? "starts" : "ends")+" in "+month(date)+"."};
}
function showSelectedAverages(command) {
  const items=chartSeries();
  if (!items.length) return {error:"Select at least one series to compare with its average."};
  if (command.size && command.size!==items.length)
    return {error:"There are "+items.length+" series selected. Choose "+command.size+" or ask for all selected series."};
  const rate=$("rate").value;
  const period=command.period || [data.dates[0],data.dates.at(-1)];
  const label=command.period ? analysisPeriod(...period)+" average" : "historical average";
  const overlays=[],missing=[];
  for (const [colorIndex,series] of items.entries()) {
    const name=legendSeriesName(series);
    const benchmark={kind:"benchmark",selectedAverage:true,ids:[series.id],period,colorIndex,label:name+" · "+label,
      projections:[chartValueProjection(series,rate)],sourceUnit:chartDataset(series,[],rate,selectedChartType(),colorIndex).unit};
    if (deriveChartValues(benchmark,items,rate)?.values.some(Number.isFinite)) overlays.push(benchmark);
    else missing.push(name);
  }
  if (!overlays.length) return {error:"There are no observations in that average window at the selected rates."};
  const kept=chartAnalysis.filter(overlay=>!overlay.selectedAverage);
  if (kept.length+overlays.length>5) return {error:"Remove an existing analysis line to make room for the averages. The chart supports five overlays."};
  chartAnalysis.splice(0,chartAnalysis.length,...kept,...overlays);
  draw();renderSources();
  const unavailable=missing.length ? " No observations for "+missing.join(", ")+"." : "";
  return {message:"Showing "+overlays.length+" dashed "+(command.period ? analysisPeriod(...period) : "historical")+" average "+(overlays.length===1?"line.":"lines.")+unavailable};
}
function findChartOverlay(query,catalog,total,preferred) {
  const target=total && /^(?:the )?(?:total|overall)(?: line)?$/i.test(query) ? "["+total+"]" : query;
  const plotted=preferred?.length && findCommandSeries(target,preferred);
  return plotted?.series || plotted?.candidates?.length ? plotted : findCommandSeries(target,catalog);
}
function chartOverlayList(text,catalog,total,preferred,lookup=query=>findChartOverlay(query,catalog,total,preferred)) {
  // Prefer complete series names before treating a conjunction as a list separator.
  const separators=[...text.matchAll(/\s*,\s*(?:(?:and|plus)\s+)?|\s+(?:and|plus)\s+/gi)];
  const cache=new Map();
  function resolve(start,index) {
    if (cache.has(start)) return cache.get(start);
    const query=text.slice(start).trim();
    const full=lookup(query);
    if (full.series) return [full];
    let error=[{...full,query}];
    let ambiguous;
    for (let i=separators.length-1;i>=index;i--) {
      const separator=separators[i];
      const match=lookup(text.slice(start,separator.index).trim());
      if (match.error && !match.candidates?.length) continue;
      const rest=resolve(separator.index+separator[0].length,i+1);
      if (match.series && rest.every(item=>item.series)) {
        error=[match,...rest];
        ambiguous=undefined;
        break;
      }
      if (rest.every(item=>item.series || item.candidates?.length)) ambiguous ||= [match,...rest];
      else if (match.series) error=rest;
    }
    cache.set(start,ambiguous || error);
    return ambiguous || error;
  }
  return resolve(0,0);
}
function residualizationRequest(input) {
  if (/;|\band then\b/i.test(input)) return null;
  const text=input.trim().replace(/\s+/g," ").replace(/[?!.]+$/,"")
    .replace(/^(?:(?:please|pls|plz|now|also|(?:can|could|would|will) (?:you|u)) )+/i,"")
    .replace(/(?:,? (?:please|pls|plz|thanks|thx|for me))+$/i,"")
    .replace(/\b(?:contorlling|contolling|controling) (?=for\b)/gi,"controlling ");
  const lead=/^(?:(?:show|plot|graph|add|give|display|chart) (?:me )?(?:the )?)?(?:residuals? (?:from (?:regressing|a regression of)|of|for)|residuali[sz]ed(?: values)?(?: (?:of|for))?|residuali[sz](?:e|ing)|resid(?:s|ual|uals)?|residulize|residulise|residuaize|residulazed|residualzie|residialize|resiudalize|residalize|resd|res|rez)\b\.?/i.exec(text);
  const body=lead && text.slice(lead[0].length).trim();
  // "On" belongs to the published IORB name and cannot delimit its regression.
  const protectedBody=body?.replace(/\binterest(?: rate)? on reserve balances\b/gi,phrase=>phrase.replace(/ on /i," \u0001 "));
  const parts=protectedBody && (/^(.*?)(?:^| )(?:with respect to|w[./]?r[./]?t\.?|controlling for|conditional on|with controls? for|against) (.+)$/i.exec(protectedBody) ||
    /^(.*?)(?:\s*[~|]\s*|(?:^| )(?:using|on|by|vs\.?) )(.+)$/i.exec(protectedBody));
  if(parts){parts[1]=parts[1].replaceAll("\u0001","on");parts[2]=parts[2].replaceAll("\u0001","on");}
  const regression=!lead && /^regress (.+?) (?:on|against) (.+?) and (?:show|plot|add|give(?: me)?|return|keep) (?:the )?(?:mean-adjusted |recentered )?(?:residuals|resids|resid)$/i.exec(text);
  const partial=!lead && /^(?:(?:partial|net) out|remove the (?:linear )?effect of) (.+?) from (.+)$/i.exec(text);
  if (partial) return {action:"residualize",series:partial[2],controls:partial[1]};
  if (!lead && !regression) return null;
  const match=parts || regression;
  const series=match ? match[1].trim() : body || "";
  const controls=match?.[2]?.replace(/ (?:and )?(?:add(?: back)?|plus) (?:back )?(?:the |its )?(?:sample )?mean(?: back)?$/i,"");
  return {action:"residualize",series,controls};
}
function deriveResidualizedValues(command,items,rate,quarterly) {
  const [start,end]=command.period || [$("start").value,$("end").value];
  const points=data.dates.map((d,i)=>({d,i})).filter(({d})=>d>=start && d<=end && (!quarterly || +d.slice(5,7)%3===0));
  const columns=command.ids.slice(0,1+(command.residualControlCount ?? command.ids.length-1)).map((id,j)=>{
    if (j===0 && command.seriesInput) {
      const source=deriveChartValues(command.seriesInput,items,rate);
      const byDate=new Map(source?.input.dates.map((date,i)=>[date,source.values[i]]));
      return points.map(({d})=>byDate.get(d));
    }
    const item=items.find(series=>series.id===id);
    const values=item && chartValuesFor(item,command.sourceRates?.[j] || rate);
    return points.map(({i})=>values?.[i]);
  });
  const [values,...controls]=columns;
  const fitted=ChartCommands.residualize(values,controls);
  return fitted.error ? fitted : {...fitted,input:{dates:points.map(({d})=>d)}};
}
const residualSeriesAliases=new Map([
  ["headline","headline"],["core","core"],["infl","headline"],["oil","commodity_wti"],["crude","commodity_wti"],
  ["oil price","commodity_wti"],["oil prices","commodity_wti"],["crude oil","commodity_wti"],
  ["fed funds","effective_fed_funds"],["ffr","effective_fed_funds"],["effr","effective_fed_funds"],
  ["ur","unrate"],["unemp","unrate"],["ppi","ppi"],["nfp","payems_change"],["ahe","ces0500000003"],
  ["ui claims","icsa"],["cons sentiment","consumer_sentiment"],
  ...["2y","5y","10y","30y"].map(term=>[term,"treasury_"+term]),
]);
function findResidualSeries(text,catalog,plotted,parser) {
  const query=ChartCommands.seriesQuery(text);
  const name=commandSeriesKey(query.name);
  const id=residualSeriesAliases.get(name);
  if (id && !query.conflictingRates) {
    const series=catalog.find(item=>item.id===id);
    if (series) return {series,rate:query.rate};
  }
  if (name==="rates" || name==="interest rates") {
    const choiceKey="residualize:rates";
    const candidates=["effective_fed_funds","treasury_10y","mortgage_rate_30y"].flatMap(id=>catalog.filter(item=>item.id===id));
    const series=candidates.find(item=>item.id===commandChoiceOverrides?.get(choiceKey));
    if (series) return {series,rate:query.rate};
    if (candidates.length>1) return {error:"Which interest rate should I use?",choiceKey,candidates};
  }
  const found=findChartOverlay(text.replace(/^the /i,""),catalog,null,plotted);
  if (query.conflictingRates) return found;
  // Reuse explicit series matches from ordinary chart requests, including labor
  // flows and aliases such as LFPR and open jobs.
  const parsed=parser?.parse("show "+text);
  if (parsed?.action==="range" && /^\[[\w]+\]$/.test(parsed.series) && !parsed.broadTopics) {
    const match=findChartOverlay(parsed.series,catalog,null,plotted);
    if (match.series) return {...match,rate:query.rate || parsed.rate || match.rate};
  }
  return found;
}
async function addResidualizedSeries(command) {
  const error=message=>({error:message,keepChart:true});
  if (!command.controls) return error("Name the controls, for example “residualize CPI inflation on unemployment and the federal funds rate.”");
  const snapshot=data, request=selectionRequest;
  const catalog=snapshot.series.filter(series=>!series.unavailable);
  const plotted=selected.map(id=>catalog.find(series=>series.id===id)).filter(Boolean);
  const implicit=/^(?:it|(?:this|that)(?: series| line)?|(?:the )?(?:current|plotted) (?:series|line)|the series)?$/i.test(command.series);
  if (implicit && (scatterView || briefingView || treasuryCurveQuery || recessionQuery))
    return error("Name the time series you want to residualize.");
  const targetKey="residualize:outcome";
  const chosen=commandChoiceOverrides?.get(targetKey);
  if (implicit && plotted.length>1 && !chosen)
    return {error:"Which series should I residualize?",choiceKey:targetKey,candidates:plotted,keepChart:true};
  const parser=await chartCommandParser().catch(()=>null);
  const lookup=text=>findResidualSeries(text,catalog,plotted,parser);
  const scoped=!implicit && await plottedTransformTarget(command);
  if (scoped?.error) return {...scoped,keepChart:true};
  const analysisLine=scoped?.target?.analysis || (implicit ? (!plotted.length && chartAnalysis.length===1 ? chartAnalysis[0] : undefined) :
    chartAnalysis.find(line=>line.label.toLowerCase()===command.series.toLowerCase()));
  const primary=analysisLine ? {series:catalog.find(item=>item.id===analysisLine.ids[0])} :
    implicit ? {series:plotted.find(series=>series.id===chosen) || plotted[0]} :
    lookup(scoped?.target ? "["+scoped.target.id+"]" : command.series);
  if (primary.series && !analysisLine && ChartCommands.seriesQuery(command.series).rate)
    primary.rate=ChartCommands.seriesQuery(command.series).rate;
  if (primary.error) return {...primary,keepChart:true};
  if (!primary.series) return error("Plot or name the series you want to residualize.");
  const controls=chartOverlayList(command.controls.replace(/\s+\+\s+/g,", "),catalog,null,plotted,lookup);
  const unresolved=controls.find(control=>control.error);
  if (unresolved) return {...unresolved,keepChart:true};
  const matches=[primary,...controls];
  const primaryIds=matches.map(match=>match.series.id);
  const ids=[...primaryIds,...(analysisLine?.ids.filter(id=>!primaryIds.includes(id)) || [])];
  try {await DashboardData.ensure(snapshot,ids);}
  catch {return error("Could not load the series for the regression.");}
  if (data!==snapshot || request!==selectionRequest) return error("The chart changed while loading the series. Try the request again.");
  const quarterly=quarterlyChart(chartInputIds([...selected,...ids]));
  const inputs=ids.map(id=>{
    const series=snapshot.series.find(item=>item.id===id);
    return quarterly ? asQuarterlySeries(series,snapshot.dates) : series;
  });
  const rate=$("rate").value;
  const sourceRates=inputs.map((series,i)=>matches[i]?.rate ? commandRateChoice(series,matches[i].rate,quarterly) : selectedSeriesRate(series,rate));
  const unavailable=sourceRates.findIndex(value=>!value);
  if (unavailable>=0) return error(legendSeriesName(inputs[unavailable])+" does not offer that rate in this view.");
  if (!analysisLine && primaryIds.slice(1).some((id,i)=>id===ids[0] && sourceRates[i+1]===sourceRates[0]))
    return error("Choose controls other than the series being residualized.");
  const controlNames=inputs.slice(1,primaryIds.length).map(item=>legendSeriesName(item));
  const outcome=analysisLine?.label || legendSeriesName(inputs[0]);
  const original=analysisLine && chart.data.datasets.find(dataset=>dataset.analysisIndex===chartAnalysis.indexOf(analysisLine));
  const label=outcome+" · residualized on "+controlNames.slice(0,2).join(" and ")+
    (controlNames.length>2 ? " + "+(controlNames.length-2)+" more" : "");
  const entry={kind:"residualized",ids,sourceRates,quarterly,period:[$("start").value,$("end").value],label:label.slice(0,300),
    ...(analysisLine ? {seriesInput:structuredClone(analysisLine),residualControlCount:controls.length} : {}),
    sourceUnit:original?.unit || analysisLine?.sourceUnit || chartDataset(inputs[0],[],sourceRates[0],selectedChartType(),0).unit};
  const fitted=deriveResidualizedValues(entry,inputs,rate,quarterly);
  if (fitted.error) return error(fitted.error);
  const existing=chartAnalysis.findIndex(line=>line.kind===entry.kind && line.ids.join()===ids.join() &&
    line.sourceRates.join()===sourceRates.join() && JSON.stringify(line.seriesInput)===JSON.stringify(entry.seriesInput));
  if (existing<0 && chartAnalysis.length>=5) return error("Remove an analysis line before adding another.");
  if (existing>=0) Object.assign(chartAnalysis[existing],entry);
  else chartAnalysis.push(entry);
  scatterView=undefined;
  briefingView=undefined;
  if (treasuryCurveQuery || recessionQuery) showPrimaryChart();
  draw();renderSources();
  const redundant=fitted.rank<controls.length ? " Constant or redundant controls were dropped from the fit." : "";
  return {message:"Added "+entry.label+" using "+analysisObservationCount(fitted.observations)+
    " in the displayed period. Residuals are centered at the sample mean of "+formatAnalysisValue(fitted.mean)+"."+redundant};
}
function chartOverlayRate(match,stackRate,quarterly,snapshot) {
  const {series,rate}=match;
  const item=quarterly ? asQuarterlySeries(series,snapshot.dates) : series;
  const resolved=(rate || stackRate) && commandRateChoice(item,rate || stackRate);
  return rate && !resolved ? {error:legendSeriesName(series)+" does not offer that rate in this view."} : {resolved};
}
function applyChartOverlay(id,type,rate,total) {
  if (rate) chartRates[id]=rate;
  chartStyles[id]={...chartStyles[id],type};
  if (id===total) {
    chartAxes[id]="left";
    if (!chartStyles[id].color) chartStyles[id].color="#293640";
  }
}
function analysisAfterTransform(ids) {
  return ids.every(id=>selected.includes(id))
    ? chartAnalysis.filter(line=>line.ids.every(id=>!ids.includes(id)))
    : [];
}
function chartOverlayLimit(stackSize=0) {
  return Math.max(selected.length,5,stackSize+2);
}

async function addChartSeries(command,input) {
  const snapshot=data;
  const items=chartSeries();
  const stack=canStackContributions() ? items.filter(s=>contributionScope(s) && seriesChartType(s.id)==="bar") : [];
  const scope=stack.length ? contributionScope(stack[0]) : null;
  const summary=contributionBreakdowns[scope];
  const total=summary && (summary.total || scope);
  const requested=command.broadTopics ? command.broadTopics.map(id=>findCommandSeries("["+id+"]",snapshot.series)) :
    chartOverlayList(command.series,snapshot.series,total);
  const unknown=requested.find(match=>match.error);
  if (unknown) return repeatChoiceError(unknown,unknown.query,input);
  const ids=requested.map(({series})=>series.id);
  const next=ChartCommands.chartSelectionAfter("add",selected,ids);
  const limit=chartOverlayLimit(stack.length);
  if (next.length>limit) return {error:"Remove a series to make room for the overlay."};
  try {await DashboardData.ensure(snapshot,ids);}
  catch {return {error:"Could not load the requested series."};}
  if (data!==snapshot) return {error:"The data just updated. Run the command again."};
  const quarterly=requested.some(({series})=>series.frequency==="Quarterly") || quarterlyChart();
  const stackRate=scope==="gdp" ? "three" : scope ? selectedSeriesRate(stack[0],"series") : undefined;
  const rates=requested.map(match=>chartOverlayRate({...match,rate:command.seriesRates?.[match.series.id] || match.rate},
    stackRate,quarterly,snapshot));
  const unsupported=rates.find(choice=>choice.error);
  if (unsupported) return unsupported;
  const period=command.period || (command.months && recentCommandPeriod(command.months));
  const range=period ? (chartGenie ? chartDisplayBounds(period) :
    ChartCommands.bounds(period.map((value,index)=>value ?? $(index ? "end" : "start").value))) : [$("start").value,$("end").value];
  if (!range || (!chartGenie && (range[1]<snapshot.dates[0] || range[0]>snapshot.dates.at(-1))))
    return {error:"That range is outside the available chart dates."};
  if (!await changeSelection(next)) return {error:"Could not add the requested series."};
  for (const [i,id] of ids.entries()) {
    if (command.type) applyChartOverlay(id,command.type,rates[i].resolved,total);
    else if (rates[i].resolved) chartRates[id]=rates[i].resolved;
  }
  let expanded=false;
  if (!period) {
    const byQuarter=quarterlyChart();
    for (const series of chartSeries(ids)) {
      const values=chartValuesFor(series,$("rate").value);
      const observed=snapshot.dates.filter((day,i)=>Number.isFinite(values[i]) && (!byQuarter || +day.slice(5)%3===0));
      if (!observed.length || observed.some(day=>day>=range[0] && day<=range[1])) continue;
      const before=observed.filter(day=>day<range[0]);
      const after=observed.filter(day=>day>range[1]);
      // Include enough observations to draw the added line while retaining the original window.
      const count=byQuarter ? 4 : 12;
      if (before.length) range[0]=before[Math.max(0,before.length-count)];
      else range[1]=after[Math.min(count,after.length)-1];
      expanded=true;
    }
  }
  const notice=period ? applyChartWindow({...command,period:range,openDates:period.map(d=>!d)}).notice : "";
  if (!period && ($("start").value!==range[0] || $("end").value!==range[1])) setCommandDateRange(range);
  lastChartPlot={kind:"series",ids:[...new Set(ids)]};
  draw();renderSources();
  const names=requested.map(({series})=>legendSeriesName(series));
  if (command.action==="select") return {message:"Added "+names.join(", ")+"."+(expanded ? " Expanded the date range to show its history." : notice ? " "+notice : "")};
  return {message:"Overlaid "+names.join(", ")+(command.type==="line" ? names.length===1 ? " as a line." : " as lines." : " as bars.")+(notice ? " "+notice : "")};
}
function recessionWindow(value,quarterly,fallback) {
  const step=quarterly ? 3 : 1;
  if (!value) return fallback/step;
  const [count,unit]=value;
  const months=unit.startsWith("year") ? 12 : unit.startsWith("quarter") ? 3 : 1;
  return Math.floor(count*months/step);
}
function recessionPeakLabel(date,quarterly) {
  return quarterly ? date.slice(0,4)+" Q"+(+date.slice(5)/3) : month(date);
}
function recessionUnit(series,rate) {
  if (rate==="level") return series.level_unit || "Index level";
  if (hasSeriesRates(series)) return seriesRateLabel(series,rate)+(series.unit==="pp" ? " · pp" : "");
  return ({percent:"Percent",pp:"Percentage points",share:"Share",thousands:"Thousands",index:"Index"})[series.unit] ||
    series.level_unit || "Published values";
}
function clearRecessionComparison() {
  recessionComparisonSequence++;
  recessionChart?.destroy();
  recessionChart=undefined;
  recessionQuery=undefined;
  const panel=$("recession-comparison");
  if (panel) panel.hidden=true;
}
function renderRecessionComparison({name,source,unit,quarterly,offsets,paths}) {
  let panel=$("recession-comparison");
  if (!panel) {
    panel=document.createElement("section");
    panel.id="recession-comparison";
    panel.className="recession-comparison";
    panel.setAttribute("aria-labelledby","recession-comparison-title");
    panel.innerHTML='<div class="recession-comparison-header"><h3 id="recession-comparison-title"></h3><div><button type="button" id="recession-csv">Chart CSV</button><button type="button" id="recession-close">Close comparison</button></div></div>'+
      '<div class="recession-plot"><canvas id="recession-canvas" role="img" aria-describedby="recession-caption"></canvas></div>'+
      '<p class="note" id="recession-caption"><span></span> <a href="https://fred.stlouisfed.org/series/USREC">NBER recession dates via FRED</a></p>';
    document.querySelector(".chart-commands").after(panel);
    $("recession-close").onclick=()=>{
      const before=captureChartEdit();
      clearRecessionComparison();
      rememberChartEdit(before);
      rememberViewPreferences();
      document.querySelector(".chart-commands input")?.focus();
    };
  }
  panel.hidden=false;
  const title=name+" across recessions";
  $("recession-comparison-title").textContent=title;
  $("recession-canvas").setAttribute("aria-label",title);
  $("recession-caption").querySelector("span").textContent=source ? "Series source: "+source+"." : "";
  const interval=quarterly ? "Quarter" : "Month";
  const datasets=paths.map((path,i)=>({
    label:recessionPeakLabel(path.anchor,quarterly),data:path.points,
    borderColor:colors[i],backgroundColor:colors[i],borderWidth:2.4,borderDash:i ? [6,3] : [],
    pointRadius:0,pointHoverRadius:0,spanGaps:false,
  }));
  const peakLine={
    id:"recessionComparisonPeak",
    beforeDatasetsDraw(instance) {
      const {ctx,chartArea,scales}=instance;
      const x=scales.x.getPixelForValue(offsets.indexOf(0));
      ctx.save();
      ctx.strokeStyle="#a6b3ba";
      ctx.setLineDash([3,3]);
      ctx.beginPath();ctx.moveTo(x,chartArea.top);ctx.lineTo(x,chartArea.bottom);ctx.stroke();
      ctx.restore();
    },
  };
  recessionChart?.destroy();
  recessionChart=new Chart($("recession-canvas"),{
    type:"line",data:{labels:offsets,datasets},plugins:[chartAxisEditPlugin,peakLine],
    options:{responsive:true,maintainAspectRatio:false,animation:false,interaction:{mode:"index",intersect:false},
      plugins:{chartAxisEdit:{view:"recession"},legend:{position:"top",align:"start",labels:{boxWidth:20,usePointStyle:true,pointStyle:"line"}},
        tooltip:{callbacks:{title:([point])=>point.label==="0" ? "Recession peak" : interval+" "+point.label+" from peak",
          label:point=>recessionPeakLabel(paths[point.datasetIndex].calendar[point.dataIndex],quarterly)+" · "+formatAnalysisValue(point.raw)}}},
      scales:applyAuxiliaryAxisStyles(applyGridlineMode({x:{title:{display:true,text:interval+"s from peak"},grid:{display:false},
        ticks:{maxRotation:0,maxTicksLimit:9,callback:function(value){
          const offset=Number(this.getLabelForValue(value));
          return offset===0 ? "Peak" : offset>0 ? "+"+offset : String(offset);
        }}},y:{title:{display:true,text:unit},grid:{color:"#edf0f2"}}}),"recession")},
  });
  $("recession-csv").onclick=()=>{
    const rows=[[interval+"s from peak",...datasets.flatMap(({label})=>[label+" date",label+" ("+unit+")"])],
      ...offsets.map((offset,i)=>[offset,...paths.flatMap(path=>[path.calendar[i],path.points[i] ?? ""])])];
    const csv=rows.map(row=>row.map(value=>'"'+String(value).replaceAll('"','""')+'"').join(",")).join("\r\n");
    save(new Blob([csv],{type:"text/csv;charset=utf-8"}),downloadPrefix+"-recession-comparison.csv");
  };
}
async function showRecessionComparison(command,input) {
  const snapshot=data, request=++recessionComparisonSequence;
  if (!snapshot.recessions?.periods?.length) return {error:"Recession dates are temporarily unavailable."};
  const query=ChartCommands.seriesQuery(command.series);
  const current=isContextualSeries(query.name);
  if (current && selected.length!==1) return {error:"Name one series for this recession comparison."};
  const match=findCommandSeries(current ? "["+selected[0]+"]" : command.series,snapshot.series);
  if (match.error) return match;
  const {series}=match;
  const requestedRate=current ? query.rate : match.rate;
  const quarterly=series.frequency==="Quarterly";
  const episodes=command.episodes.map(year=>ChartCommands.findRecession(year,snapshot.recessions.periods,quarterly));
  const missing=episodes.findIndex(episode=>!episode?.anchor);
  if (missing>=0) return {error:"No dated "+(quarterly ? "quarterly " : "")+"recession peak found for "+command.episodes[missing]+"."};
  if (episodes[0].peak===episodes[1].peak) return {error:"Choose two different recessions."};
  const before=recessionWindow(command.before,quarterly,12),after=recessionWindow(command.after,quarterly,24);
  if (!Number.isSafeInteger(before+after) || before+after<1 || before+after>snapshot.dates.length)
    return {error:"Choose a window around the peaks within the available history."};
  try {await DashboardData.ensure(snapshot,[series.id]);}
  catch {return {error:"Could not load that series."};}
  if (data!==snapshot || request!==recessionComparisonSequence) return {error:"The chart changed while loading. Run the command again."};
  const useLevels=requestedRate==="level" || (!requestedRate && ["index","percent"].includes(command.mode) && hasSeriesRates(series));
  const rate=useLevels ? "level" : requestedRate ? commandRateChoice(series,requestedRate) : selectedSeriesRate(series,"series");
  const values=rate && (useLevels ? series.levels || series.rates.reported : valuesFor(series,rate));
  if (!values?.some(Number.isFinite)) return {error:"That series does not offer the requested rate or levels."};
  const {offsets,paths}=ChartCommands.alignRecessionPaths(snapshot.dates,values,episodes,{before,after,quarterly,mode:command.mode});
  const unavailable=paths.findIndex(path=>!path || !path.points.some(Number.isFinite));
  if (unavailable>=0) return {error:legendSeriesName(series)+" has no usable "+(command.mode==="values" ? "data near" : "baseline at")+" the "+
    recessionPeakLabel(episodes[unavailable].anchor,quarterly)+" peak for this request."};
  const unit=command.mode==="index" ? "Peak = 100" : command.mode==="percent" ? "Percent change from peak"
    : recessionUnit(series,rate);
  renderRecessionComparison({name:legendSeriesName(series),source:series.source,
    unit:command.mode==="change" ? "Change from peak · "+unit : unit,quarterly,offsets,paths});
  recessionQuery=input;
  rememberViewPreferences();
  return {message:"Showing "+legendSeriesName(series)+" aligned at the "+
    paths.map(path=>recessionPeakLabel(path.anchor,quarterly)).join(" and ")+" peaks."};
}
function relationshipSeries(command,catalog) {
  const find=name=>{
    const id=ChartCommands.macroTopicId(name) || (commandSeriesKey(name)==="cpi" ? "cpi" : undefined);
    return findCommandSeries(id ? "["+id+"]" : name,catalog);
  };
  if (command.other) return [find(command.series),find(command.other)];
  const text=command.series;
  const separators=[...text.matchAll(/\s*,\s*(?:and\s+)?|\s*&\s*|\s+(?:and|with|against|versus|vs\.?)\s+/gi)];
  let incomplete;
  for (const join of separators) {
    const pair=[find(text.slice(0,join.index)),find(text.slice(join.index+join[0].length))];
    if (pair.every(match=>match.series)) return pair;
    if (!incomplete && pair.some(match=>match.series)) incomplete=pair;
  }
  return incomplete || [{error:"Name two indicators to compare."}];
}
function industrySelection(catalog,key,command) {
  const {measure,rate}=command;
  const provider=command.provider || (measure==="posted" ? "indeed" : ["base","gross"].includes(measure) ? "adp" : undefined);
  const items=catalog.get(key) || [];
  const measures=measure==="both" ? ["wages","employment"] : [measure];
  return measures.map(measure=>{
    // These published Atlanta Fed categories combine multiple industries.
    const atlantaFallback={construction:"construction and mining","mining and logging":"construction and mining",
      "leisure and hospitality":"leisure and hospitality and other services","other services":"leisure and hospitality and other services"};
    const eligible=items.filter(item=>!provider || item.provider===provider);
    const options=eligible.length || provider!=="atlanta" ? eligible :
      (catalog.get(atlantaFallback[key]) || []).filter(item=>item.provider==="atlanta");
    const item=measure==="employment" ? items.find(item=>item.measure==="employment" && (!provider || provider==="bls" || measures.length>1)) :
      measure==="posted" ? options.find(item=>item.provider==="indeed") :
      measure!=="wages" ? options.find(item=>item.measure===measure) :
      rate==="level" ? options.find(item=>item.provider==="bls" && item.measure==="hourly") :
      options.find(item=>item.measure==="hourly") || options.find(item=>item.provider==="eci") ||
      options.find(item=>item.provider==="atlanta") || options.find(item=>item.provider==="indeed") || options.find(item=>item.measure==="base");
    return {measure,item};
  });
}
function listedComparisonGroups(sector,available,keyFor=ChartCommands.industryKey,joiner=ChartCommands.industryJoin) {
  function resolve(text) {
    const key=keyFor(text);
    if (available.has(key)) return {keys:[key],aliases:Number(commandSeriesKey(text)!==key)};
    let best;
    for (const join of [...text.matchAll(joiner)].reverse()) {
      const first=text.slice(0,join.index);
      const key=keyFor(first);
      if (!available.has(key)) continue;
      const rest=resolve(text.slice(join.index+join[0].length));
      if (!rest || rest.keys.includes(key)) continue;
      const aliases=rest.aliases+Number(commandSeriesKey(first)!==key);
      if (!best || aliases<best.aliases) best={keys:[key,...rest.keys],aliases};
    }
    return best;
  }
  return resolve(sector)?.keys || [];
}
const commandDemographics=typeof ChartCommands==="undefined" ? [] : ChartCommands.demographicGroups;
const demographicLabels=new Map(commandDemographics.map(([key,label])=>[key,label]));
const earningsPercentiles=new Map([["leu0252911200q","10th percentile"],["leu0252911300q","25th percentile"],
  ["leu0252881500q","median"],["leu0252881600q","median"],["leu0252911400q","75th percentile"],["leu0252911500q","90th percentile"]]);
function demographicSeries({measure,source,pay,ratioOnly,countOnly,changesOnly,real},groups) {
  const bySource=new Map();
  const legacyRatios=["women","men","prime age"];
  const kind=measure==="employment" && (ratioOnly || !countOnly && groups.every(group=>legacyRatios.includes(group)))
    ? "employment_ratio" : measure==="unemployment" && countOnly ? "unemployment_count" : measure;
  const blsPrefix={unemployment:"lns140",employment_ratio:"lns123",participation:"lns113"}[kind];
  const educationMeasure=measure==="wages" ? "weekly earnings" : kind;
  for (const item of data.series) {
    let provider, name, seriesGroup;
    if (item.education_group && item.education_measure===educationMeasure && !changesOnly && !real) {
      provider="bls";
      name=item.education_group;
    } else if (item.demographic_group && item.demographic_measure===kind && !changesOnly && !real) {
      provider="bls";
      name=item.demographic_group;
    } else if (blsPrefix && !changesOnly && item.id.startsWith(blsPrefix) && householdDemographicRate(item)) {
      provider="bls";
      name=item.name.split(" - ").at(-1);
    } else if (measure==="employment" && !ratioOnly && /^lns12[56]00000_change$/.test(item.id)) {
      provider="bls";
      seriesGroup="bls employment changes";
      name=item.id.startsWith("lns125") ? "full-time workers" : "part-time workers";
    } else if (["weekly earnings","wages"].includes(measure) && earningsPercentiles.has(item.id) &&
      Boolean(real)===(item.id==="leu0252881600q")) {
      provider="bls";
      seriesGroup="bls earnings percentiles";
      name=earningsPercentiles.get(item.id);
    } else if (measure==="wages" && /^wgt_(?:age_|sex_|race_|education_|full_time_or_part_time_|job_switcher_|average_wage_quartile_|occupation_|census_divisions_|msa_or_non_msa_|paid_hourly_)/.test(item.id)) {
      provider="atlanta";
      name=item.name.replace(/^Wage Growth Tracker: /i,"");
    } else if (measure==="wages" && /^adp_(?:age_group_|gender_|pay_quartile_|worker_type_|firm_size_)/.test(item.id) && item.id.endsWith("_"+pay)) {
      provider="adp";
      name=item.name.replace(/^ADP Pay Insights: /i,"").replace(/ \((?:base|gross) pay\)$/i,"");
    }
    if (!name || (source && source!==provider)) continue;
    const key=item.education_group || item.demographic_group || ChartCommands.demographicKey(name);
    if (!key) continue;
    const group=seriesGroup || provider;
    if (!bySource.has(group)) bySource.set(group,new Map());
    bySource.get(group).set(key,item.id);
  }
  return ["bls","bls employment changes","bls earnings percentiles","atlanta","adp"].filter(group=>bySource.has(group)).map(group=>bySource.get(group));
}
function participationFollowupGroup(text) {
  const group=ChartCommands.demographicKey(text);
  const current=selected.length===1 && data.series.find(item=>item.id===selected[0])?.demographic_group;
  const sexSpecificEducation=typeof current==="string" && current.match(/^(?:women|men)( with .+)$/);
  return sexSpecificEducation && ["men","women"].includes(group) ? group+sexSpecificEducation[1] : group;
}
function educationEarningsFollowup(input) {
  const text=normalizeCatalogEdit(input);
  const addition=followupLabel(text);
  const replacement=text.match(/^(?:what about|how about|same for|switch to) (?:the )?(.*)$/i)?.[1];
  const group=(addition || replacement)?.toLowerCase();
  if (!group || !/^(?:men|women|males|females)$/.test(group) || !selected.length) return null;
  const items=chartSeries();
  const cohorts=items.map(item=>item.education_measure==="weekly earnings" &&
    item.education_group?.match(/^(?:men|women) with (.+)$/)?.[1]);
  if (!cohorts[0] || !cohorts.every(cohort=>cohort===cohorts[0])) return null;
  const rates=items.map(item=>selectedSeriesRate(item,$("rate").value));
  if (!rates.every(rate=>rate===rates[0])) return null;
  const targetGroup=ChartCommands.demographicKey(group)+" with "+cohorts[0];
  const target=data.series.find(item=>item.education_measure==="weekly earnings" && item.education_group===targetGroup);
  if (!target) return null;
  const seriesRates={[target.id]:rates[0]};
  return addition ? {action:"select",series:"["+target.id+"]",seriesRates,addToChart:true} :
    {action:"briefingChart",broadTopics:[target.id],seriesRates,period:[$("start").value,$("end").value],
      laborContext:{groups:[targetGroup]}};
}
function demographicConversationEdit(input,context,demographicKey) {
  const text=normalizeCatalogEdit(input).toLowerCase().replace(/\s+/g," ")
    .replace(/^(?:(?:now|then|please|pls|(?:can|could|would) (?:you|u)) )+/,"");
  if (!context.length || context.some(({group,kind})=>!group || !kind)) return null;
  const words=text.replace(/^(?:what about|how about|show me|give me|just|as|use) +/,"")
    .replace(/^(?:the|a) /,"").replace(/ instead$/,"");
  const groupNames=[...new Set(context.map(item=>item.group))];
  const oldKind=context[0].kind;
  const specify=(kind,groups,addToChart=false)=>({action:"demographics",groups,addToChart,fromDemographicFollowup:true,
    measure:kind.startsWith("employment") ? "employment" : kind.startsWith("unemployment") ? "unemployment" : kind,
    ...(kind==="employment_ratio" ? {ratioOnly:true} : {}),
    ...(["employment","unemployment_count"].includes(kind) ? {countOnly:true} : {})});
  if (/^(?:not working|out of work|without jobs|without a job|those not working|those out of work)$/.test(words))
    return {action:"clarifyDemographicMeasure",groups:groupNames,reason:"workStatus"};
  if (/^(?:share|percentage|percent|fraction|rate|employment rate|share of them working)$/.test(words) &&
      context.every(item=>["employment","employment_ratio"].includes(item.kind)))
    return specify("employment_ratio",groupNames);
  if (/^(?:count|number|how many|headcount|number of people)$/.test(words) &&
      context.every(item=>item.kind===oldKind) && /^(?:un)?employment/.test(oldKind))
    return specify(oldKind.startsWith("unemployment") ? "unemployment_count" : "employment",groupNames);
  const status=/^(?:(?:those|ones|people) )?(working|employed|with (?:a job|jobs)|unemployed|jobless|looking for (?:a job|jobs|work)|in the (?:labor|labour) force)$/.exec(words)?.[1];
  if (status) return specify(/force$/.test(status) ? "participation" :
    /^(?:unemployed|jobless|looking)/.test(status) ? "unemployment_count" : "employment",groupNames);
  if (!context.every(item=>item.kind===oldKind)) return null;
  const addition=followupLabel(text) || text.match(/^(?:also (men|women)|(men|women) (?:too|as well))$/)?.slice(1).find(Boolean);
  const replacement=text.match(/^(?:what about|how about|same for|switch to|for) (.+?)(?: instead)?$/)?.[1];
  const requested=addition || replacement || "";
  const target=demographicKey(requested);
  if (!target) return null;
  const qualified=groupNames.map(group=>group.match(/^(men|women) with (.+)$/));
  let groups;
  if (["men","women"].includes(target) && qualified.every(item=>item && item[2]===qualified[0][2])) {
    groups=[/^all /.test(requested) ? target : target+" with "+qualified[0][2]];
  } else if (qualified.every(Boolean) && demographicKey("women with "+target)==="women with "+target) {
    groups=[...new Set(qualified.map(item=>item[1]+" with "+target))];
  } else if (qualified.every(Boolean) && /^(?:women|men) with /.test(target)) {
    groups=[target];
  }
  return groups ? specify(oldKind,groups,Boolean(addition)) : null;
}
async function plottedDemographicConversation(input) {
  if (!data || !selected.length) return null;
  const supported=["employment","employment_ratio","unemployment","unemployment_count","participation"];
  const context=selected.map(id=>data.series.find(item=>item.id===id)).map(item=>({
    group:item?.demographic_group || item?.education_group,
    kind:item?.demographic_measure || item?.education_measure
  }));
  if (!context.length || !context.every(item=>supported.includes(item.kind))) return null;
  const {demographicKey}=await chartCommandParser();
  const command=demographicConversationEdit(input,context,demographicKey);
  return command?.action==="demographics" && !command.addToChart ?
    {...command,period:[$("start").value,$("end").value]} : command;
}
async function showDemographicChart(command,intent,input) {
  const {groups}=command;
  const ids=new Set(),seriesRates={};
  for (const measure of command.measures || [command]) {
    const sources=demographicSeries(measure,groups);
    const sameSource=sources.find(source=>groups.every(group=>source.has(group)));
    if (!sameSource) {
      const missing=groups.find(group=>!sources.some(source=>source.has(group)));
      const name={wages:"Wage growth","weekly earnings":"Weekly earnings",unemployment:"Unemployment",employment:"Employment",
        participation:"Labor force participation"}[measure.measure] || "That measure";
      if (missing) return {error:name+" is unavailable for "+(demographicLabels.get(missing) || missing)+".",
        keepChart:command.fromDemographicFollowup || intent==="add"};
      return {error:"There is no comparable series for every requested group from one source. Try a different group or choose a source."};
    }
    for (const group of groups) {
      const id=sameSource.get(group);
      ids.add(id);
      if (earningsPercentiles.has(id) || data.series.find(item=>item.id===id)?.education_measure==="weekly earnings")
        seriesRates[id]=measure.growth ? "year" : "level";
    }
  }
  const chartCommand={...command,broadTopics:[...ids],seriesRates,type:"line",laborContext:{groups:[...groups]}};
  if (intent==="add") return addChartSeries({...chartCommand,action:"select"},input);
  const item=ids.size===1 && data.series.find(series=>ids.has(series.id));
  const current=(item?.education_group || item?.demographic_group) && !command.period && !command.months &&
    /^(?:what|how)\b/i.test(input.trim());
  if (!current) return showBriefingChart(chartCommand);
  const outcome=await showBriefingChart({...chartCommand,months:60});
  if (outcome.error) return outcome;
  const series=chartSeries()[0];
  const value=valuesFor(series,"series").findLast(Number.isFinite);
  if (!Number.isFinite(value)) return outcome;
  return {message:series.name+" was "+laborDisplay(series,value,"series")+" in "+observationLabel(series)+"."};
}
function showIndustryChart(command) {
  const catalog=ChartCommands.laborIndustryCatalog(data.series);
  const {measure,rate}=command;
  const employment=measure==="employment";
  if (employment && rate==="level") return {error:"Industry payrolls are available as monthly changes. Try ‘jobs added in "+command.sector+"’."};
  if (employment && rate && !["monthly","change"].includes(rate)) return {error:"Industry payrolls are available as monthly job changes in thousands."};
  const keys=command.sectors?.length ? command.sectors : listedComparisonGroups(command.sector,catalog);
  const matches=(keys.length ? keys : [ChartCommands.industryKey(command.sector)])
    .flatMap(key=>industrySelection(catalog,key,command).map(match=>({...match,key})));
  const missing=matches.find(match=>!match.item);
  if (missing) {
    const label=missing.measure==="employment" ? "payroll change" : missing.measure==="wages" ? "wage" : missing.measure+" wage";
    return {error:"No matching "+label+" series is available for "+(keys.length>1 ? missing.key : command.sector)+"."};
  }
  return showBriefingChart({...command,broadTopics:[...new Set(matches.map(({item})=>item.id))],
    rate:employment ? undefined : rate,type:employment ? "bar" : "line",laborContext:{sector:command.sector,sectors:keys}});
}
async function switchLaborMeasure(command,input) {
  const prior=lastChartPlot?.kind==="series" && lastChartPlot.ids.length===selected.length &&
    lastChartPlot.ids.every(id=>selected.includes(id)) ? lastChartPlot.laborContext : undefined;
  const items=chartSeries();
  const labels=items.map(item=>item.education_group || item.demographic_group);
  const groups=prior?.groups || (labels.length && labels.every(Boolean) ? [...new Set(labels)] : undefined);
  const period=[$("start").value,$("end").value];
  let result;
  if (groups) result=await showDemographicChart({...command,groups,period},"replace",input);
  else if (prior?.sector && ["employment","wages","weekly earnings"].includes(command.measure)) {
    const measure=command.measure==="weekly earnings" ? "weekly" : command.measure;
    result=await showIndustryChart({...command,measure,sector:prior.sector,sectors:prior.sectors,period});
  } else return {error:"Name the groups or industries to compare, such as ‘employment for college vs high school.’",keepChart:true};
  return result.error ? {...result,keepChart:true} : result;
}
function catalogQuestionSeries(text) {
  const scope=text.match(/^(.+) (?:in|within|from|under) (?:the )?(.+?) (?:group|category|section)$/i);
  const subject=scope ? scope[1] : text;
  const key=commandSeriesKey(subject);
  const group=scope && commandSeriesKey(scope[2]);
  const catalog=group ? data.series.filter(series=>series.group && commandSeriesKey(series.group)===group) : data.series;
  const exact=catalog.filter(series=>commandSeriesKey(series.name)===key);
  if (exact.length<=1) return exact.length===1 ? {series:exact[0]} : findCommandSeries(subject,catalog);
  const choiceKey="catalog question:"+key+":"+(group || "");
  const selected=exact.find(series=>series.id===commandChoiceOverrides?.get(choiceKey));
  return selected ? {series:selected} : {error:"Which series?",candidates:exact,choiceKey};
}
function showCatalogQuestion(command) {
  const match=catalogQuestionSeries(command.series);
  if (match.error) return command.unavailableActivity ? {...match,
    error:"No separate series for "+command.unavailableActivity+". "+match.error} : match;
  return showBriefingChart({...command,broadTopics:[match.series.id],rate:command.rate || match.rate,type:"line"});
}
function followUpPeriod(command) {
  if (command.period) return command.period;
  const today=new Date(), year=today.getFullYear(), month=today.getMonth();
  if (command.relative==="year") return [(year-1)+"-01",(year-1)+"-12"];
  const date=offset=>{
    const point=new Date(year,month+offset,1);
    return point.getFullYear()+"-"+String(point.getMonth()+1).padStart(2,"0");
  };
  if (command.relative==="quarter") return [date(-(month%3)-3),date(-(month%3)-1)];
  return [date(-1),date(-1)];
}
async function showSpendingRanking(command,previous) {
  const snapshot=data;
  const ids=[1,4,23,38,62,73,104,113,120,152,172,190,209,234,252,280,342]
    .map(line=>"pce_detail_nominal_"+line);
  const inputs=ids.map(id=>snapshot.series.find(item=>item.id===id));
  if (inputs.some(item=>!item)) return {error:"BEA’s detailed spending categories are unavailable.",keepChart:true};
  try {await DashboardData.ensure(snapshot,ids);}
  catch {return {error:"Could not load BEA’s detailed spending categories. Try again.",keepChart:true};}
  if (data!==snapshot) return {error:"The data just updated. Run the command again.",keepChart:true};
  if (previous && (previous!==spendingRankingContext || !selected.includes(previous.id)))
    return {error:"The spending chart changed while loading data. Run the command again.",keepChart:true};
  const [total,...parts]=inputs;
  const dates=snapshot.dates;
  const index=dates.findLastIndex((_,i)=>inputs.every(item=>Number.isFinite(item.levels?.[i])));
  if (index<0) return {error:"There are no common BEA spending observations.",keepChart:true};
  const period=command.period ? ChartCommands.bounds([command.period[0] || dates[0],command.period[1] || dates[index]])
    : [dates[index],dates[index]];
  const included=period && dates.flatMap((day,i)=>day>=period[0] && day<=period[1] ? [i] : []);
  if (!included?.length || included.some(i=>!inputs.every(item=>Number.isFinite(item.levels[i]))))
    return {error:"BEA spending data are incomplete for that period. The latest complete month is "+chartDateLabel(dates[index])+".",keepChart:true};
  const first=included[0],last=included.at(-1);
  const baseline=first-1;
  if (command.growth && !inputs.every(item=>Number.isFinite(item.levels[baseline])))
    return {error:"BEA spending data are unavailable for the month before that period.",keepChart:true};
  const measure=item=>command.growth ? item.levels[last]-item.levels[baseline]
    : included.reduce((sum,i)=>sum+item.levels[i],0);
  const denominator=command.growth ? total.levels[baseline] : measure(total);
  const ordered=parts.map(item=>({item,value:measure(item)})).sort((a,b)=>b.value-a.value);
  const {item,value}=ordered[0];
  const percent=(100*value/denominator).toFixed(2);
  const when=analysisPeriod(dates[first],dates[last]);
  const description=command.growth
    ? item.detail_label+" contributed the most to nominal consumer spending growth in "+when+" ("+percent+" percentage points)."
    : item.detail_label+" was the largest category in "+when+" ("+percent+"% of nominal consumer spending).";
  if (previous) {
    if (previous.id!==item.id) {
      const next=[...new Set(selected.map(id=>id===previous.id ? item.id : id))];
      if (!selected.includes(item.id)) {
        if (chartStyles[previous.id]) chartStyles[item.id]={...chartStyles[previous.id]};
        if (chartAxes[previous.id]) chartAxes[item.id]=chartAxes[previous.id];
      }
      const kept=chartAnalysis.filter(line=>!line.ids.includes(previous.id));
      chartAnalysis.splice(0,chartAnalysis.length,...kept);
      applySelection(next);
    }
    chartRates[item.id]="level";
    setCommandDateRange([dates[first],dates[last]]);
    draw();renderSources();
  } else {
    const plotted=await showBriefingChart({broadTopics:[item.id],rate:"level",type:"line"});
    if (plotted.error) return {...plotted,keepChart:true};
  }
  spendingRankingContext={id:item.id,growth:command.growth};
  lastChartPlot={kind:"series",ids:[item.id]};
  rememberViewPreferences();
  return {message:description};
}
// State histories are sparse. Only materialize requested series in this snapshot.
async function stateEducationSeries(snapshot,ids) {
  const missing=ids.filter(id=>!snapshot.series.some(s=>s.id===id));
  if (!missing.length) return;
  const rows=stateEducationSeries.rows ||= await fetch("assets/state-education.json",{cache:"no-cache"}).then(r=>{
    if (!r.ok) throw Error("ACS data unavailable");
    return r.json();
  });
  const items=[];
  for (const id of missing) {
    const [,key,sex,age,race,state]=id.match(/^attain_(.+?)(?:_(men|women))?(?:_age_(\d+_(?:\d+|plus)))?(?:_race_(white|nh_white|black|asian|hispanic))?_state_([a-z]{2})$/);
    const base=snapshot.series.find(s=>s.id==="attain_"+key);
    const place=usStateNames()[state];
    const origin={white:"White alone",nh_white:"Non-Hispanic White alone",asian:"Asian alone",black:"Black alone",hispanic:"Hispanic (any race)"}[race];
    const band=age?age.replace("_plus","+").replace("_","–"):"25+";
    const name=base.name.split(" · ")[0]+" · "+[origin,sex||"adults",band].filter(Boolean).join(" ")+", "+place;
    const observations={};
    for (const [year,record] of Object.entries(rows[state])) {
      const pair=record[age||race||"all"];
      if (!pair) continue;
      const counts=sex?pair[sex==="men"?0:1]:pair[0].map((v,i)=>v+pair[1][i]);
      const total=counts.reduce((a,b)=>a+b,0);
      const index=["no_hs","hs_only","some_college","associate_only","bachelor_only","master_only","professional","doctorate"].indexOf(key);
      const start={hs_plus:1,associate_plus:3,bachelor_plus:4,graduate_plus:5}[key];
      const n=index>=0?counts[index]:counts.slice(start).reduce((a,b)=>a+b,0);
      if (total && Number.isFinite(n)) observations[year+"-12"]=Math.round(n/total*100000)/1000;
    }
    const levels=snapshot.dates.map(date=>observations[date]??null);
    if (!levels.some(Number.isFinite)) return "Census doesn’t publish that state breakdown.";
    const source="U.S. Census Bureau · ACS 1-year estimates";
    items.push({id,code:id,name,provider_name:name,source,
      source_url:"https://www.census.gov/programs-surveys/acs/data/summary-file.html",
      definition:name+". Percent within this group. ACS "+(age?"B15001":"B15002")+". No standard 2020 estimate. Gaps indicate unavailable estimates.",
      dashboardOrigin:"Education",family:"Educational attainment",group:"Education · "+place,
      frequency:"Annual",unit:"percent",level_unit:"Percent",horizon:"Percent",seasonal_adjustment:"NSA",
      measure_type:"labor_level",chart_only:true,through:Object.keys(observations).sort().at(-1),
      levels,rates:{reported:levels},historyLoaded:true});
  }
  snapshot.series.push(...items);
}
async function showBriefingChart(command,beforeDraw) {
  const snapshot=data;
  if (command.stateEducation) {
    try {
      const error=await stateEducationSeries(snapshot,command.broadTopics);
      if (error) return {error,keepChart:true,noSuggestions:true};
      if (snapshot!==data) return {error:"The data just updated. Run the command again."};
    } catch {return {error:"Could not load state education data.",keepChart:true,noSuggestions:true};}
  }
  const combined=command.series && ChartCommands.seriesQuery(command.series);
  const requested=command.relationship ? relationshipSeries(command,snapshot.series) :
    command.broadTopics ? command.broadTopics.map(id=>findCommandSeries("["+id+"]",snapshot.series)) :
    chartOverlayList(command.series,snapshot.series);
  const unknown=requested.find(match=>match.error);
  if (unknown) return unknown;
  const ids=[...new Set(requested.map(match=>match.series.id))];
  if (command.relationship && ids.length!==2) return {error:"Choose two different indicators to compare."};
  if (ids.length>5) return {error:"Choose up to five series."};
  const analysis=command.analysis;
  const quarterly=requested.some(({series})=>series.frequency==="Quarterly");
  if (analysis?.kind==="rolling" && (ids.length!==1 || analysis.window<2 ||
      (analysis.frequency==="month" && quarterly) || (analysis.frequency==="quarter" && !quarterly)))
    return {error:"Choose one series and a moving average that matches its chart frequency."};
  try {await DashboardData.ensure(snapshot,ids);}
  catch {return {error:"Could not load those series."};}
  if (data!==snapshot) return {error:"The data just updated. Run the command again."};
  const targetRate=analysis?.target && !spendingView && !isLaborView() ? "year" : undefined;
  if (analysis?.kind==="alternateRate" && ids.length!==1)
    return {error:"Choose one series to chart at two rates."};
  const freshDefaults=command.broadTopics || command.relationship;
  const defaultRate=freshDefaults ? "year" : combined?.rate || targetRate;
  const rates=requested.map(match=>chartOverlayRate({...match,rate:command.rate || command.seriesRates?.[match.series.id] || match.rate},defaultRate,quarterly,snapshot));
  const alternate=analysis?.kind==="alternateRate"
    ? chartOverlayRate({...requested[0],rate:analysis.rate},undefined,quarterly,snapshot) : undefined;
  if (alternate?.error) return alternate;
  const unsupported=rates.find(choice=>choice.error);
  if (unsupported) return unsupported;
  const percentIndex=requested.findIndex(({series})=>(series.unit || "percent")==="percent" && !isIndexMeasure(series));
  if (analysis?.kind==="reference" && percentIndex<0) return {error:"Choose a percentage series for a percent reference line."};
  const last=requested.map(({series})=>series.through).sort().at(-1);
  if (!chartGenie && command.period && (command.period[0]>last || command.period[1]<data.dates[0]))
    return {error:"That range is outside the available chart dates."};
  if (!await changeSelection(ids,{newChart:true,standalone:chartGenie,deferRender:true})) return {error:"Could not load those series."};
  chartAnalysis.length=0;
  const mixedLevels=command.seriesRates && rates.some(rate=>rate.resolved==="level") && rates.some(rate=>rate.resolved!=="level");
  for (const [i,{series}] of requested.entries()) {
    if (freshDefaults) {
      delete chartRates[series.id];
      delete chartAxes[series.id];
    }
    if (rates[i].resolved) chartRates[series.id]=rates[i].resolved;
    if (mixedLevels && rates[i].resolved==="level") chartAxes[series.id]="right";
    if (command.type) chartStyles[series.id]={...chartStyles[series.id],type:command.type};
  }
  if (analysis) {
    const primary=chartSeries()[analysis.kind==="reference" ? ids.indexOf(requested[percentIndex].series.id) : 0];
    const alternateStyle=alternate && {type:analysis.type,line:"regular",color:"#243640"};
    const rateLabel=alternate && seriesRateLabel(primary,alternate.resolved);
    chartAnalysis.push({...analysis,ids:[primary.id],label:analysisLabel({...analysis,rateLabel},[legendSeriesName(primary)]),
      colorIndex:ids.indexOf(primary.id),
      ...(alternate ? {sourceRates:[alternate.resolved],style:alternateStyle} : {}),
      ...(analysis.kind==="reference" ? {style:{line:"dashed",color:"#687987"}} : {})});
  }
  const dateWindow=command.months || command.period ? applyChartWindow(command) : null;
  beforeDraw?.();
  draw();renderSources();
  lastChartPlot=analysis ? {kind:"analysis",label:chartAnalysis[0].label} : {kind:"series",ids,...(command.laborContext ? {laborContext:command.laborContext} : {})};
  if (chartGenie && !analysis && !command.relationship) {
    const verified=checkChartResult({},command,{ids,rates:rates.map(r=>r.resolved),
      window:dateWindow?.displayed,unavailableIds:dateWindow?.unavailableIds});
    if (verified.error) return verified;
  }
  const relationship=command.relationship && showPlottedStatistic({kind:command.kind});
  const shown=requested.filter(({series})=>!dateWindow?.unavailableIds.includes(series.id));
  return {message:"Showing "+shown.map(({series})=>legendSeriesName(series)).join(", ")+
    (analysis ? " with "+chartAnalysis[0].label+"." : ".")+
    (dateWindow?.notice ? " "+dateWindow.notice : "")+(relationship ? " "+(relationship.message || relationship.error) : ""),
    ...(dateWindow ? {dateWindow} : {}),
    ...(analysis?.kind==="reference" ? {referencePrompt:{line:chartAnalysis[0],label:String(analysis.level)+"%"}} : {})};
}
async function showContributions(command,intent) {
  const snapshot=data, scope=command.target, config=contributionBreakdowns[scope];
  const candidates=snapshot.series.filter(s=>contributionScope(s)===scope);
  if (!candidates.length) return {error:scope==="gdp"
    ? "GDP contributions are available on the Real Activity tab."
    : (config.family || "PCE")+" contribution breakdowns are available on the Inflation tab."};
  if (scope==="gdp" && command.rate && command.rate!=="three")
    return {error:"BEA publishes these GDP contributions at quarterly annualized rates."};
  if (config.rates && command.rate && !config.rates.includes(command.rate))
    return {error:"The SF Fed publishes cyclical contributions year-over-year and at a one-month annualized rate."};
  let pickedPart;
  if (scope==="gdp" && !command.component && !command.barsOnly && !command.overlaySeries && !command.allSubcategories) {
    const parts=config.groups.map(group=>candidates.find(s=>contributionGroup(s)===group)).filter(Boolean);
    const choiceKey="gdp-contributions:"+intent+":"+(command.period || command.months || "");
    const choice=commandChoiceOverrides?.get(choiceKey);
    if (!choice && parts.length>1) return {error:"Which GDP contributions?",choiceKey,
      candidates:[{id:"all-gdp-contributions"},...parts],
      choiceLabels:["All subcategories",...parts.map(contributionLabel)]};
    pickedPart=parts.find(part=>part.id===choice);
  }
  const aliases={
    cyclical:"cyclical", acyclical:"acyclical",
    consumption:"consumption", "consumer spending":"consumption", pce:"consumption",
    investment:"investment", "private investment":"investment", "gross private domestic investment":"investment",
    government:"government", "government spending":"government", "net exports":"net_exports",
    supply:"supply", "supply driven":"supply", demand:"demand", "demand driven":"demand", ambiguous:"ambiguous",
    shelter:"housing", housing:"housing", "core goods":"core_goods", "core services":"services",
    "core services ex housing":"supercore", "core services excluding housing":"supercore",
    "core services ex shelter":"supercore", "core services excluding shelter":"supercore",
    "services ex shelter":"supercore", "non shelter services":"supercore",
    "services ex housing":"supercore", supercore:"supercore", "food and energy":"food_energy", "food energy":"food_energy",
    food:"food", energy:"energy", "energy services":"energy", goods:"goods", services:"services",
    "durable goods":"durables", durables:"durables", "nondurable goods":"nondurables", nondurables:"nondurables",
    "health care":"health", healthcare:"health", "finance insurance":"finance", "financial services and insurance":"finance",
    "food services and accommodations":"hospitality", "food accommodations":"hospitality",
    "transportation services":"transport", transportation:"transport", "other services":"other",
  };
  const componentGroup=part=>{
    const name=normalizeCommandName(part).replace(/^the /,"");
    return Object.hasOwn(aliases,name) ? aliases[name] : undefined;
  };
  function resolveComponents(part) {
    const exact=componentGroup(part);
    if (exact) return [exact];
    const parts=part.split(/,\s*(?:and\s+)?|\s+(?:and|plus|&)\s+/i);
    if (parts.length===1) return [];
    for (let split=parts.length-1;split>0;split--) {
      const group=componentGroup(parts.slice(0,split).join(" and "));
      if (!group) continue;
      const rest=resolveComponents(parts.slice(split).join(" and "));
      if (rest.length) return [...new Set([group,...rest])];
    }
    return [];
  }
  const groups=command.component ? resolveComponents(command.component) : config.groups;
  const parts=pickedPart ? [pickedPart] : groups.map(group=>candidates.find(s=>contributionGroup(s)===group));
  if (!parts.length || parts.some(s=>!s)) return {error:"Choose the categories listed under Contributions to "+config.label+"."};
  const total=config.total || scope;
  const defaultLines=config.barsOnly || scope==="supercore" || command.component || pickedPart || command.barsOnly ? [] : [total];
  const partIds=parts.map(s=>s.id);
  const rate=scope==="gdp" ? "three" : horizons.includes(command.rate) ? command.rate : "year";
  const requested=command.overlaySeries ? chartOverlayList(command.overlaySeries,snapshot.series,total) : [];
  const unknown=requested.find(match=>match.error);
  if (unknown) return unknown;
  const lineIds=[...new Set(requested.map(({series})=>series.id))];
  if (lineIds.some(id=>partIds.includes(id))) return {error:"That series is already one of the stacked bars. Choose another series for the line."};
  const ids=[...defaultLines,...partIds,...lineIds];
  const next=ChartCommands.chartSelectionAfter(intent,selected,ids);
  if (next.length>7) return {error:"Choose fewer lines for this contribution chart."};
  const period=command.period || (command.months && recentCommandPeriod(command.months));
  const range=period && ChartCommands.bounds(period);
  if (period) {
    const last=snapshot.series.filter(s=>ids.includes(s.id)).map(s=>s.through).sort().at(-1);
    if (!range || range[1]<snapshot.dates[0] || range[0]>last) return {error:"That range is outside the available chart dates."};
  }
  try {await DashboardData.ensure(snapshot,ids);}
  catch {return {error:"Could not load the requested contributions or lines."};}
  if (data!==snapshot) return {error:"The data just updated. Run the command again."};
  const quarterly=scope==="gdp";
  const rates=requested.map(match=>chartOverlayRate(match,rate,quarterly,snapshot));
  const unsupported=rates.find(choice=>choice.error);
  if (unsupported) return unsupported;
  if (!await changeSelection(next,{newChart:intent==="replace",deferRender:true})) return {error:"Could not load the requested contributions."};
  if (intent==="replace") chartAnalysis.length=0;
  for (const id of [...defaultLines,...partIds]) {
    chartRates[id]=rate;
    chartAxes[id]="left";
    chartStyles[id]={...chartStyles[id],type:partIds.includes(id) && command.type!=="line"?"bar":"line"};
  }
  for (const [i,{series}] of requested.entries()) applyChartOverlay(series.id,"line",rates[i].resolved,total);
  if (intent==="replace" && inflationCategoryStack(parts) && contributionStack?.key===contributionStackKey(parts))
    contributionStack=undefined;
  if (command.component && command.barsOnly && parts.length>1)
    contributionStack={key:contributionStackKey(parts),enabled:true};
  if (range) setCommandDateRange(range);
  if (lineIds.length) lastChartPlot={kind:"series",ids:lineIds};
  draw();renderSources();
  const label=(command.component || pickedPart) && parts.length===1 ? parts[0].name : scope==="cyclicalCore"
    ? "cyclical and acyclical contributions to core PCE" : config.label+" contributions";
  return {message:"Showing "+label+(requested.length ? " with "+lineIds.map(id=>legendSeriesName(snapshot.series.find(s=>s.id===id))).join(", ")+" overlaid." : ".")};
}
const gapName=/^(?:(?:the|this|plotted|current) )?(?:gap|difference|spread|differential|wedge|divergence|delta|distance)$/i;
const collectivePlotScope=/^(?:both|all|everything|(?:both|all|each|every)(?: (?:of|the|these|those|selected|plotted|current|shown|displayed))* (?:series|lines|bars|them))$/i;
const contextualSeries=/^(?:(?:the|this|these|those|selected|plotted|current) )?series$/i;
const isContextualSeries=value=>contextualSeries.test(value) || collectivePlotScope.test(value);
function removeChartAnalysis(index) {
  if (chartAnalysis[index]?.kind==="inflationOriginal" && $("basket-original")) $("basket-original").checked=false;
  const isGap=index===gapIndex();
  chartAnalysis.splice(index,1);
  if (isGap) {
    const benchmark=chartAnalysis.findIndex(overlay=>overlay.gapBenchmark);
    if (benchmark>=0) chartAnalysis.splice(benchmark,1);
  }
}
const stackCategoryAliases={
  consumption:["consumer spending","real consumer spending","household spending","personal consumption","PCE","C"],
  investment:["business investment","domestic investment","gross private domestic investment","I"],
  government:["government spending","government purchases","government consumption","public spending","G"],
  net_exports:["net trade","exports minus imports","exports less imports","NX"],housing:["housing services","shelter"],
  supercore:["nonhousing services","non-housing services","core services excluding housing","nonhousing core services","core services excluding shelter"],
  core_goods:["goods excluding food and energy"],food_energy:["food and energy","food energy","food plus energy","food and energy combined"],
  durables:["durable goods","durable"],nondurables:["nondurable goods","non-durable goods","nondurable","non-durable"],
  health:["healthcare","health care"],hospitality:["food services","food services and accommodations"],
  transport:["transportation","transportation services"],finance:["financial services","finance and insurance"],
  supply:["supply","supply driven inflation"],demand:["demand","demand driven inflation"],
  ambiguous:["ambiguous","unclear","unclassified"],
  cyclical:["cyclical inflation","cyclical core"],acyclical:["acyclical inflation","acyclical core","noncyclical"],
};
function stackComponentAliases(item) {
  const group=contributionGroup(item);
  if (!group) return [];
  const scope=contributionScope(item);
  const label=contributionLabel(item);
  const coreStack=["core","cpiCore"].includes(scope);
  const coreShort=coreStack && group==="core_goods" ? ["goods","goods inflation"] :
    coreStack && group==="supercore" ? ["services","services ex housing","services ex shelter"] : [];
  const base=[group.replace(/_/g," "),label,...(scope==="gdp" && item.provider_name ? [item.provider_name] : []),
    ...(stackCategoryAliases[group] || []),...coreShort];
  const family=scope?.startsWith("cpi") ? "CPI" : scope==="gdp" ? "GDP" : "PCE";
  return [...new Set([...base,...base.flatMap(name=>[family+" "+name,name+" "+family])])];
}
function stackedChartDatasets() {
  return (chart?.data.datasets || []).filter(dataset=>dataset.stack==="contributions");
}
function stackCategoryResolver(datasets,allowTypos=true) {
  const items=datasets.map(dataset=>data.series.find(series=>series.id===dataset.seriesId));
  const aliases=items.map(item=>[...stackComponentAliases(item),legendSeriesName(item)].map(commandSeriesKey));
  return name=>{
    const key=commandSeriesKey(name.replace(/ (?:first|second|third|fourth|fifth|last)$/i,"").trim());
    const ordinal=key.match(/^(first|second|third|fourth|fifth|last|[1-9])(?: (?:bar|segment|component|layer))?$/)?.[1];
    if (ordinal) {
      const index=({first:0,second:1,third:2,fourth:3,fifth:4,last:items.length-1})[ordinal] ?? Number(ordinal)-1;
      return datasets[index]?.seriesId;
    }
    const short=key.replace(/ (?:bars?|segments?|components?|layers?|parts?|pieces?|contributions?)$/i,"");
    const exact=aliases.flatMap((keys,i)=>keys.includes(key) || keys.includes(short) ? [i] : []);
    if (exact.length) return exact.length===1 ? datasets[exact[0]].seriesId : undefined;
    if (!allowTypos) return undefined;
    const nearby=aliases.flatMap((keys,i)=>keys.some(alias=>short.length>=4 && ChartCommands.distance(short,alias)===1) ? [i] : []);
    return nearby.length===1 ? datasets[nearby[0]].seriesId : undefined;
  };
}
const stackListDelimiter=/\s*(?:,\s*(?:(?:and )?then |and )?|->|→|>)\s*|\s+(?:and then|then)\s+/gi;
function stackOrderList(text,resolve,swapping=false) {
  function resolvePart(part) {
    const id=resolve(part);
    if (id) return [id];
    const separators=part.matchAll(swapping ? / (?:and|with|for) /gi : / and /gi);
    for (const separator of separators) {
      const first=resolve(part.slice(0,separator.index));
      if (!first) continue;
      const rest=resolvePart(part.slice(separator.index+separator[0].length));
      if (rest.length) return [first,...rest];
    }
    return [];
  }
  const parts=text.split(stackListDelimiter).filter(Boolean);
  const groups=parts.map(resolvePart);
  return groups.every(group=>group.length) ? groups.flat() : [];
}
function reorderStack(command) {
  const datasets=stackedChartDatasets();
  if (datasets.length<2) return {error:"Plot a stacked bar chart first."};
  if (command.operation==="askOrder") return {message:"What order should the components go in?",
    completion:"Rearrange the bars from bottom to top: "};
  const labels=datasets.map(dataset=>contributionLabel(data.series.find(item=>item.id===dataset.seriesId)));
  const invalid=()=>({error:"Choose components from the stack: "+labels.join(", ")+". Use each name once."});
  const resolve=stackCategoryResolver(datasets);
  const current=datasets.map(dataset=>dataset.seriesId);
  let next=[...current];
  if (command.operation==="reverse") next.reverse();
  else if (command.operation==="sort") {
    const alphabetic=["alphabetical","reverseAlphabetical"].includes(command.by);
    const index=chart.data.labels.findLastIndex((_,i)=>datasets.every(dataset=>Number.isFinite(dataset.data[i])));
    if (!alphabetic && index<0) return {error:"The visible dates have no period with values for every component."};
    const ordered=datasets.map((d,i)=>({id:d.seriesId,label:labels[i],value:d.data[index]}));
    const magnitude=["magnitude","magnitudeAscending"].includes(command.by);
    const sign=["ascending","alphabetical","magnitudeAscending"].includes(command.by) ? 1 : -1;
    ordered.sort((a,b)=>sign*(alphabetic ? a.label.localeCompare(b.label) :
      (magnitude ? Math.abs(a.value)-Math.abs(b.value) : a.value-b.value)));
    next=ordered.map(item=>item.id);
  } else if (command.operation==="list") {
    const listed=stackOrderList(command.names,resolve);
    if (!listed.length || new Set(listed).size!==listed.length) return invalid();
    const rest=current.filter(id=>!listed.includes(id));
    next=command.topFirst ? [...rest,...listed.reverse()] : [...listed,...rest];
  } else if (command.operation==="positions") {
    const moves=command.moves.map(move=>({id:resolve(move.series),index:move.position<0 ? current.length-1 : move.position}));
    const ids=new Set(moves.map(move=>move.id));
    const positions=new Set(moves.map(move=>move.index));
    if (moves.some(move=>!move.id || move.index>=current.length) || ids.size!==moves.length || positions.size!==moves.length)
      return invalid();
    const rest=current.filter(id=>!ids.has(id));
    const slots=new Map(moves.map(move=>[move.index,move.id]));
    next=current.map((_,index)=>slots.get(index) || rest.shift());
  } else if (command.operation==="swap") {
    const pair=stackOrderList(command.names,resolve,true);
    if (pair.length!==2 || pair[0]===pair[1]) return invalid();
    const [first,second]=pair.map(id=>next.indexOf(id));
    [next[first],next[second]]=[next[second],next[first]];
  } else {
    const id=resolve(command.series), other=command.other && resolve(command.other);
    if (!id || (command.other && (!other || id===other))) return invalid();
    next=next.filter(item=>item!==id);
    const index=command.operation==="move" ? next.indexOf(other)+Number(command.after) :
      command.operation==="step" ? Math.max(0,Math.min(next.length,current.indexOf(id)+command.direction)) :
      command.position<0 ? current.length+command.position : command.position;
    if (index<0 || index>next.length) return {error:"That stack has "+current.length+" components. Choose a position within the stack."};
    next.splice(index,0,id);
  }
  const same=next.every((id,index)=>id===current[index]);
  const parts=current.map(id=>data.series.find(s=>s.id===id));
  const key=contributionStackKey(parts);
  if (same && (!inflationCategoryStack(parts) || (contributionStack?.key===key && contributionStack.manualOrder)))
    return {message:"The stack already uses that order."};
  applyStackOrder(datasets,next);
  const names=next.map(id=>labels[current.indexOf(id)]);
  return {message:"Stack order from the base: "+names.join(", ")+
    (["ascending","descending","magnitude","magnitudeAscending"].includes(command.by) ? " (latest visible values)." : ".")};
}
function applyStackOrder(datasets,next,reset=false) {
  const parts=datasets.map(d=>data.series.find(s=>s.id===d.seriesId));
  if (inflationCategoryStack(parts))
    contributionStack={key:contributionStackKey(parts),enabled:true,manualOrder:!reset};
  for (const dataset of datasets)
    if (!chartStyles[dataset.seriesId]?.color)
      chartStyles[dataset.seriesId]={...chartStyles[dataset.seriesId],color:dataset.borderColor};
  const stacked=new Set(next);
  let cursor=0;
  applySelection(selected.map(id=>stacked.has(id) ? next[cursor++] : id),{preserveDateRange:true});
}
function gapIndex() {
  return chartAnalysis.findLastIndex(overlay=>!overlay.gapBenchmark && (overlay.selectedGap || overlay.gapInput));
}
const expectationsPairs=[
  ["market",10,1,"exp_market_10","exp_market_1","Treasury 10-year minus 1-year breakeven"],
  ["market",5,1,"exp_market_5","exp_market_1","Treasury 5-year minus 1-year breakeven"],
  ["market",10,5,"exp_market_10","exp_market_5","Treasury 10-year minus 5-year breakeven"],
  ["market",55,1,"exp_market_5_5","exp_market_1","Treasury 5y5y forward minus 1-year breakeven"],
  ["market",55,5,"exp_market_5_5","exp_market_5","Treasury 5y5y forward minus 5-year breakeven"],
  ["market",55,10,"exp_market_5_5","exp_market_10","Treasury 5y5y forward minus 10-year breakeven"],
  ["ny",5,1,"exp_ny_5","exp_ny_1","New York Fed 5-year minus 1-year survey"],
  ["ny",3,1,"exp_ny_3","exp_ny_1","New York Fed 3-year minus 1-year survey"],
  ["ny",5,3,"exp_ny_5","exp_ny_3","New York Fed 5-year minus 3-year survey"],
  ["michigan",510,1,"exp_mich_5_10","exp_mich_1","Michigan 5–10-year minus 1-year survey"],
  ["cleveland",10,1,"exp_cleveland_10","exp_cleveland_1","Cleveland Fed 10-year minus 1-year model"],
  ["cleveland",5,1,"exp_cleveland_5","exp_cleveland_1","Cleveland Fed 5-year minus 1-year model"],
  ["cleveland",10,5,"exp_cleveland_10","exp_cleveland_5","Cleveland Fed 10-year minus 5-year model"],
  ["spf",10,1,"exp_spf_cpi_10","exp_spf_cpi_1","SPF CPI 10-year minus 1-year"],
  ["spf",10,.25,"exp_spf_pce_10","exp_spf_pce_next","SPF PCE 10-year minus next quarter"],
];
function showExpectationsSpread(command) {
  const matches=expectationsPairs.filter(([source,long,short,a,b])=>
    (!command.source || source===command.source) &&
    (!command.longYears || long===command.longYears || long===510 && [5,10].includes(command.longYears)) &&
    (!command.shortYears || short===command.shortYears) && data.series.some(s=>s.id===a) && data.series.some(s=>s.id===b));
  if (!matches.length) return {error:"No matching inflation-expectations pair. Try a different source or horizon."};
  const choiceKey=["expectations-spread",command.source,command.longYears,command.shortYears,command.reverse].join(":");
  const choice=matches.length===1 ? matches[0] : matches.find(([, , ,a,b])=>(a+"_"+b)===commandChoiceOverrides?.get(choiceKey));
  const labelFor=([,,,,,label])=>command.reverse ? label.split(" minus ").reverse().join(" minus ") : label;
  if (!choice) return {error:"Which inflation expectations should I compare?",choiceKey,
    candidates:matches.map(pair=>({id:pair[3]+"_"+pair[4],name:labelFor(pair)})),choiceLabels:matches.map(labelFor)};
  const [ , , ,long,short]=choice, [a,b]=command.reverse ? [short,long] : [long,short];
  return showGap({...command,action:"namedGap",series:"["+a+"]",other:"["+b+"]"});
}

let pceBasketCatalog,findPceCategories;
function pceBasketIndex(snapshot) {
  if (pceBasketCatalog!==snapshot) {
    const prices=new Map(snapshot.series.filter(s=>s.detail_kind==="price").map(s=>[s.detail_line,s]));
    const rows=snapshot.series.filter(s=>s.detail_kind==="nominal").map(s=>prices.get(s.detail_line) || s);
    pceBasketCatalog=snapshot;
    findPceCategories={rows,search:ChartCommands.pceCategoryLookup(rows)};
  }
  return findPceCategories;
}
function pceBasketCategories(text,snapshot) {
  const {rows,search}=pceBasketIndex(snapshot);
  return {rows,categories:search(text)};
}

function isBasketLine(entry) {
  return entry.kind==="pceExclusion" || entry.kind==="cpiExclusion";
}
const publishedPceExclusions={
  pce_detail_price_2:["headline",[150]],pce_detail_price_150:["headline",[2]],
  pce_detail_price_372:["headline",[73]],pce_detail_price_373:["headline",[371]],
  pce_detail_price_374:["headline",[370]],pce_detail_price_375:["core",[150]],
  pce_detail_price_376:["core",[2]],pce_detail_price_400:["market",[380]],pce_detail_price_402:["market",[399]]
};
async function showExclusionEffect(source,type) {
  const snapshot=data,cpi=source.kind==="cpiExclusion";
  const [base,label]=({
    headline:[1,"headline PCE"],core:[374,"core PCE"],market:[377,"market-based PCE"],marketCore:[402,"core market-based PCE"],
  })[source.basketBasis] || [1,"headline PCE"];
  const referenceId=cpi ? CpiBasket.totalId : "pce_detail_price_"+base;
  const ids=[...new Set([...source.ids,referenceId])];
  try {await DashboardData.ensure(snapshot,ids);}
  catch {return {error:"Could not load the comparable full inflation basket.",keepChart:true};}
  if (data!==snapshot) return {error:"The data just updated. Run the request again.",keepChart:true};
  const entry={kind:"exclusionEffect",ids,referenceId,basketInput:{...source},sourceUnit:"pp",
    label:"Effect of exclusions on "+(cpi?"headline CPI":label)+" (percentage points)",
    axis:"right",style:{type:type || "bar",line:"regular"}};
  const inputs=ids.map(id=>data.series.find(series=>series.id===id)).filter(Boolean);
  const result=deriveChartValues(entry,inputs,"series");
  const start=$("start").value,end=$("end").value;
  if (!result?.values.some((value,i)=>Number.isFinite(value) && result.input.dates[i]>=start && result.input.dates[i]<=end))
    return {error:"Comparable full-basket and exclusion data are unavailable for this date range.",keepChart:true};
  const previous=chartAnalysis.findIndex(item=>item.kind==="exclusionEffect" &&
    item.basketInput.ids.join()===source.ids.join() && item.basketInput.label===source.label);
  if (previous<0 && chartAnalysis.length>=5) return {error:"Remove an analysis line before adding another."};
  chartAnalysis.splice(previous<0?chartAnalysis.length:previous,previous<0?0:1,entry);
  draw();renderSources();
  return {message:"Showing the exclusion effect as full-basket inflation minus the plotted inflation excluding those categories."};
}
function showBasketPeriod(result,period,quarterly=false,followLatest=false) {
  if (period) {setCommandDateRange(period);return;}
  const dates=result.input.dates.filter((_,i)=>Number.isFinite(result.values[i]));
  const start=$("start").value,end=$("end").value;
  if (followLatest && dates.at(-1)>end) {
    setCommandDateRange([start,dates.at(-1)]);
    return;
  }
  if (dates.some(d=>d>=start && d<=end)) return;
  const before=dates.filter(d=>d<start), after=dates.filter(d=>d>end);
  const count=quarterly ? 4 : 12;
  if (before.length) setCommandDateRange([before[Math.max(0,before.length-count)],end]);
  else if (after.length) setCommandDateRange([start,after[Math.min(count,after.length)-1]]);
}
function basketLineStyle(command) {
  return {type:"line",line:command.addToChart && chartAnalysis.some(isBasketLine) ? "dashed" : "regular"};
}
function applyBasketEdit(entry,edit) {
  if (edit.entry) {
    const {style,axis,chartLabel}=edit.entry;
    Object.assign(edit.entry,entry,{style,axis,chartLabel});
    return;
  }
  entry.style={...entry.style,...chartStyles[edit.selectedId]};
  entry.chartLabel=chartStyles[edit.selectedId]?.chartLabel;
  entry.axis=chartAxes[edit.selectedId];
  chartAnalysis.push(entry);
  const start=$("start").value,end=$("end").value;
  applySelection(selected.filter(id=>id!==edit.selectedId));
  $("start").value=start;
  $("end").value=end;
}

async function showPceBasket(command,edit) {
  if (command.categoryUnavailable==="laundry equipment")
    return {error:"BEA publishes this component within major household appliances. Try PCE excluding major household appliances."};
  const snapshot=data;
  const category=Number.isInteger(command.categoryId) ? "BEA line "+command.categoryId : command.exclude;
  const {rows,categories:found}=pceBasketCategories(category,snapshot);
  const groups=command.categoryGroups || (command.categoryChoices?.length
    ? [{text:command.exclude,ids:command.categoryChoices}] : null);
  const categories=groups ? groups.map(({text,ids})=>({text,rows:rows.filter(row=>ids.includes(row.detail_line))})) : found;
  if (!rows.length) return {error:"Detailed BEA PCE data are temporarily unavailable."};
  const chosen=categories.map(({rows:choices,text},i)=>{
    const key="pce-basket:"+command.exclude+":"+i;
    if (choices.length===1) return {row:choices[0]};
    const row=choices.find(choice=>choice.id===commandChoiceOverrides?.get(key));
    return row ? {row} : choices.length ? {error:"Which PCE category should I exclude?",choiceKey:key,candidates:choices,
      choiceLabels:choices.map(choice=>{
        const parent=rows.find(row=>row.detail_line===choice.detail_ancestors.at(-1));
        return (parent ? parent.detail_label+" / " : "")+choice.detail_label+" (BEA line "+choice.detail_line+")";
      })}
      : {error:"No BEA PCE category matches \\u201c"+text+"\\u201d."};
  });
  const problem=chosen.find(option=>option.error);
  if (problem) return problem;
  const requested=chosen.map(({row})=>row.detail_line);
  const categoryIds=[...new Set([...(edit?.categoryIds || []),...requested])];
  if (edit && categoryIds.length===edit.categoryIds.length)
    return {message:"The requested category is already excluded."};
  const plan=ChartCommands.pceExclusionPlan(rows,categoryIds,command.basis);
  if (plan.error) return plan;
  if (plan.official && !edit) {
    const id="pce_detail_price_"+plan.official;
    const request={...command,broadTopics:[id],type:"line"};
    return command.addToChart ? addChartSeries({...request,action:"select",series:"["+id+"]"},"") : showBriefingChart(request);
  }
  const ids=(plan.official ? [plan.official] : [plan.base,...plan.components.map(({line})=>line)])
    .flatMap(line=>["pce_detail_price_"+line,"pce_detail_nominal_"+line]);
  if (ids.some(id=>!snapshot.series.some(s=>s.id===id))) return {error:"BEA does not publish both prices and spending for every requested category."};
  try {await DashboardData.ensure(snapshot,ids);}
  catch {return {error:"Could not load the BEA component histories. Try again."};}
  if (data!==snapshot) return {error:"The data just updated. Run the command again."};
  const quarterly=edit?.quarterly ?? (command.addToChart && quarterlyChart());
  const rate=command.rate || "year";
  if (!["monthly","annualized","three","six","year"].includes(rate) ||
      quarterly && ["monthly","annualized"].includes(rate)) return {error:"Choose a growth rate that matches the chart frequency."};
  const label=({core:"Core PCE",headline:"PCE",market:"Market-based PCE",marketCore:"Core market-based PCE"})[command.basis]+" excluding "+
    new Intl.ListFormat("en").format(categoryIds.map(id=>rows.find(row=>row.detail_line===id)?.detail_label ||
      chosen.find(({row})=>row.detail_line===id)?.row.detail_label));
  const entry={kind:"pceExclusion",ids,quarterly,exclusionRate:rate,sourceUnit:"percent",
    basketBasis:command.basis,basketCategories:categoryIds,exclusionOfficialId:plan.official,
    exclusionSigns:plan.components?.map(({sign})=>sign),
    label:label+" · "+({monthly:"m/m",annualized:"1-month annualized",three:"3-month annualized",six:"6-month annualized",year:"y/y"})[rate],
    style:basketLineStyle(command)};
  const inputs=ids.map(id=>snapshot.series.find(s=>s.id===id)).map(s=>quarterly ? asQuarterlySeries(s,data.dates) : s);
  const result=deriveChartValues(entry,inputs,"series");
  const period=edit ? [$("start").value,$("end").value] : command.period || (command.months ? recentCommandPeriod(command.months) : null);
  if (!result?.values.some((value,i)=>Number.isFinite(value) &&
      (!period?.[0] || result.input.dates[i]>=period[0]) && (!period?.[1] || result.input.dates[i]<=period[1])))
    return {error:"These exclusions have no usable BEA price and spending overlap for the requested dates."};
  if ((command.addToChart || edit) && !edit?.entry && chartAnalysis.length>=5) return {error:"Remove an analysis line before adding another."};
  const followLatest=$("end").value===latest();
  if (edit) applyBasketEdit(entry,edit);
  else if (!command.addToChart) {
    chartAnalysis.splice(0,chartAnalysis.length,entry);
    await changeSelection([],{newChart:true,deferRender:true});
  } else chartAnalysis.push(entry);
  if (!edit) showBasketPeriod(result,period,quarterly,followLatest);
  draw();renderSources();
  const description=edit ? "Updated the chart to "+entry.label : command.addToChart ? "Added "+entry.label+" to the chart" : "Showing "+entry.label;
  return {message:description+(plan.official ? " (published by BEA)." : " (Chart Genie estimate).")+
    ((command.broaderCategory || command.broaderCategories?.includes(30)) ?
      " The published category includes other major appliances." : "")};
}

function cpiCategoryKey(text) {
  return text.toLowerCase().replace(/&/g," and ").replace(/[^a-z0-9 ]/g,"").replace(/\s+/g," ").trim()
    .replace(/^the /,"").replace(/ (?:cpi|inflation|prices|price index)$/,"");
}

async function showCpiBasket(command,edit) {
  const snapshot=data, cpi= snapshot.series.filter(s=>s.measure_type==="cpi_detail");
  const available=cpi.filter(item=>item.exclusion_category);
  if (!available.length) return {error:"Weighted CPI category histories are temporarily unavailable."};
  const groups=command.categoryGroups || [{text:command.exclude,ids:command.categoryId ? [command.categoryId] : command.categoryChoices}];
  const chosen=[];
  for (const {text,ids} of groups) {
    const query=cpiCategoryKey(text);
    const matches=ids?.length ? available.filter(item=>ids.includes(item.id))
      : available.filter(item=>[item.exclusion_category,item.price_category,item.code,item.id].some(name=>cpiCategoryKey(name)===query));
    const key="cpi-basket:"+query;
    const row=matches.length===1 ? matches[0] : matches.find(item=>item.id===commandChoiceOverrides?.get(key));
    if (row) {chosen.push(row.id);continue;}
    if (matches.length>1) return {error:"Which CPI category should I exclude?",candidates:matches,choiceKey:key,
      choiceLabels:matches.map(item=>item.exclusion_category+" · "+item.code)};
    const unweighted=ids?.length===1 && cpi.find(item=>item.id===ids[0]);
    if (unweighted?.id==="cpi_detail_ss45011")
      return {error:"BLS does not publish a separate weight for its new-cars-only index. Try CPI excluding new vehicles."};
    if (unweighted?.id==="cpi_detail_ss30021")
      return {error:"BLS does not publish a separate weight for laundry equipment. Try CPI excluding major appliances."};
    return {error:unweighted ? "“"+unweighted.price_category+"” has no separate published weight for this calculation."
      : "No weighted BLS CPI category matches “"+text+"”. Try a published category name."};
  }
  const catalog=new Map(cpi.map(item=>[item.id,item]));
  // Use the same unadjusted CPI-U index before and after the first exclusion.
  const plan=command.customInflation && !chosen.length
    ? {ids:[CpiBasket.totalId],categoryIds:[],official:true}
    : CpiBasket.plan(catalog,[...(edit?.categoryIds || []),...chosen]);
  if (plan.error) return plan;
  const {ids,categoryIds,official}=plan;
  if (edit && categoryIds.length===edit.categoryIds.length && categoryIds.every(id=>edit.categoryIds.includes(id)))
    return {message:"The requested category is already excluded."};
  const rate=command.rate || "year";
  const horizons={year:"y/y",monthly:"m/m",annualized:"1-month annualized",three:"3-month annualized",six:"6-month annualized"};
  const quarterly=scatterView ? scatterQuarterly(scatterAxes(scatterView)) : quarterlyChart();
  // Published exclusions can use the same quarterly aggregation and scatter
  // axes as any other index. Calculated exclusions still use monthly weights.
  if (command.addToChart && !edit && official && (quarterly || scatterView) &&
      horizons[rate] && !(quarterly && ["monthly","annualized"].includes(rate))) {
    const id=ids[0];
    const overlay={...command,action:"select",series:"["+id+"]",rate,seriesRates:{[id]:rate}};
    return scatterView ? addScatterSeries(overlay) : addChartSeries(overlay,"");
  }
  if (!horizons[rate] || command.addToChart && quarterly)
    return {error:"Choose a monthly CPI chart or a rate based on monthly data."};
  try {await DashboardData.ensure(snapshot,ids);}
  catch {return {error:"Could not load the weighted CPI history. Try again."};}
  if (data!==snapshot) return {error:"The data just updated. Run the command again."};
  const label=official ? catalog.get(ids[0]).exclusion_category
    : new Intl.ListFormat("en").format(categoryIds.map(id=>catalog.get(id).exclusion_category || catalog.get(id).price_category));
  const entry={kind:"cpiExclusion",ids,basketCategories:categoryIds,exclusionRate:rate,exclusionOfficial:Boolean(official),
    sourceUnit:"percent",label:(categoryIds.length?"CPI excluding "+label:"CPI")+" · "+horizons[rate]+" (unadjusted)",
    style:basketLineStyle(command)};
  const result=deriveChartValues(entry,ids.map(id=>catalog.get(id)),"series");
  const period=edit ? [$("start").value,$("end").value] : command.period || (command.months ? recentCommandPeriod(command.months) : null);
  if (!result?.values.some((value,i)=>Number.isFinite(value) &&
      (!period?.[0] || result.input.dates[i]>=period[0]) && (!period?.[1] || result.input.dates[i]<=period[1])))
    return {error:"This exclusion has no weighted CPI data for the requested dates."};
  if ((command.addToChart || edit) && !edit?.entry && chartAnalysis.length>=5) return {error:"Remove an analysis line before adding another."};
  const followLatest=$("end").value===latest();
  if (edit) applyBasketEdit(entry,edit);
  else if (!command.addToChart) {
    chartAnalysis.splice(0,chartAnalysis.length,entry);
    await changeSelection([],{newChart:true,deferRender:true});
  } else chartAnalysis.push(entry);
  if (!edit) showBasketPeriod(result,period,false,followLatest);
  draw();renderSources();
  const description=edit ? "Updated the chart to "+entry.label : command.addToChart ? "Added "+entry.label+" to the chart" : "Showing "+entry.label;
  return {message:description+(entry.exclusionOfficial ? " (published by BLS)." : " (Chart Genie estimate).")+
    ((command.broaderCategory || command.broaderCategories?.includes("cpi_detail_sehk01")) ?
      " The published category includes other major appliances." : "")};
}

async function extendInflationExclusion(command) {
  const plotted=findCommandSeries(command.category,chartSeries());
  const isCategory=[command.pce,command.cpi].some(part=>part?.categoryId || part?.categoryGroups || part?.categoryChoices);
  const removePlotted=()=>removeContextualSeries({action:"deselect"},
    {id:plotted.series.id,label:legendSeriesName(plotted.series)});
  if (!isCategory && plotted.series)
    return removePlotted();
  const pceBaseIds={1:"headline",374:"core",377:"market",402:"marketCore"};
  const baskets=chartAnalysis.flatMap(entry=>{
    if (entry.kind==="pceExclusion") return [{
      kind:"pce",entry,basis:entry.basketBasis || pceBaseIds[entry.ids[0].split("_").at(-1)] || "headline",
      categoryIds:entry.basketCategories || entry.ids.filter((_,i)=>i>=2 && i%2===0)
        .map(id=>Number(id.split("_").at(-1))),rate:entry.exclusionRate,quarterly:entry.quarterly,label:entry.label
    }];
    if (entry.kind==="cpiExclusion") return [{
      kind:"cpi",entry,categoryIds:entry.basketCategories || CpiBasket.components(entry.ids[0]),
      rate:entry.exclusionRate,label:entry.label
    }];
    return [];
  });
  if (!baskets.length) {
    for (const series of chartSeries()) {
      const id=series.id, rate=selectedSeriesRate(series,$("rate").value);
      const pce=publishedPceExclusions[id] || (id==="headline" ? ["headline",[]] : id==="core" ? ["core",[]] : null);
      if (pce) baskets.push({kind:"pce",selectedId:id,basis:pce[0],categoryIds:pce[1],rate,
        quarterly:quarterlyChart(),label:legendSeriesName(series)});
      else if (id==="cpi" || id==="cpi_detail_sa0" || CpiBasket.official.has(id))
        baskets.push({kind:"cpi",selectedId:id,categoryIds:CpiBasket.official.get(id) || [],rate:rate==="reported" ? "year" : rate,
          label:legendSeriesName(series)});
    }
  }
  if (!baskets.length) {
    if (plotted.series) return removePlotted();
    return {error:"Plot a PCE or CPI inflation basket before excluding another category.",keepChart:true};
  }
  const key="exclusion-basket:"+command.category;
  const choices=baskets.map((basket,i)=>({id:"basket-"+i,name:basket.label}));
  const choice=choices.findIndex(item=>item.id===commandChoiceOverrides?.get(key));
  const current=baskets.length===1 ? baskets[0] : baskets[choice];
  if (!current) return {error:"Which plotted basket should I edit?",candidates:choices,choiceKey:key,keepChart:true};
  const request={...command[current.kind],rate:current.rate,basis:current.basis};
  const result=await (current.kind==="pce" ? showPceBasket(request,current) : showCpiBasket(request,current));
  return result.error ? {...result,keepChart:true} : result;
}

const inflationBasketMatches={headline:"cpi",core:"core_cpi",cpi:"headline",core_cpi:"core",
  cpi_detail_sa0:"pce_detail_price_1",cpi_detail_sa0l1e:"pce_detail_price_374"};
const relatedVehiclePrices={
  pce_detail_price_5:["cpi_detail_seta01","cpi_detail_ss4501a","cpi_detail_ss45011"],
  pce_detail_price_12:["cpi_detail_seta02","cpi_detail_seta"],
  cpi_detail_seta01:["pce_detail_price_5","pce_detail_price_6","pce_detail_price_9"],
  cpi_detail_ss4501a:["pce_detail_price_5","pce_detail_price_6","pce_detail_price_9"],
  cpi_detail_ss45011:["pce_detail_price_6","pce_detail_price_5"],
  cpi_detail_seta02:["pce_detail_price_12","pce_detail_price_13","pce_detail_price_17"],
  cpi_detail_ss45021:["pce_detail_price_9","pce_detail_price_5"]
};
function inflationBasketOf(item) {
  if (["cpi","core_cpi"].includes(item.id) || item.id.startsWith("cpi_detail_")) return "cpi";
  if (["headline","core","market","marketCore","trimmed","trimmed_mean","median_pce"].includes(item.id) ||
      item.id.startsWith("pce_detail_price_")) return "pce";
}
function inflationCategory(item) {
  return commandSeriesKey(item.price_category || item.detail_label || item.name)
    .replace(/\b(?:pce|cpi|prices?|index|inflation|the|and|of|for)\b/g," ").trim().replace(/\s+/g," ");
}
function inflationBasketAlternatives(item,options) {
  const preferred=relatedVehiclePrices[item.id];
  if (preferred) return preferred.map(id=>options.find(series=>series.id===id)).filter(Boolean);
  const terms=text=>new Set(text.split(" ").filter(word=>word.length>2).map(word=>word.replace(/s$/,"")));
  const original=terms(inflationCategory(item));
  return options.map(series=>{
    const words=terms(inflationCategory(series));
    const common=[...original].filter(word=>words.has(word)).length;
    return {series,score:common/(new Set([...words,...original]).size || 1)};
  }).filter(item=>item.score>0).sort((a,b)=>b.score-a.score).slice(0,5).map(item=>item.series);
}
async function switchInflationBasket(target) {
  const snapshot=data, current=selected, scatter=scatterView;
  const other=target==="cpi" ? "pce" : "cpi";
  const label=target.toUpperCase();
  const originals=chartSeries().filter(item=>inflationBasketOf(item)===other);
  chartAnalysis.forEach((entry,index)=>{
    if (entry.kind===other+"Exclusion") originals.push({id:"basket-analysis-"+index,name:entry.label,entry});
  });
  if (!originals.length) return {error:"There are no plotted "+other.toUpperCase()+" price series to switch to "+label+".",keepChart:true};
  const options=snapshot.series.filter(item=>inflationBasketOf(item)===target && !item.unavailable);
  const replacements=new Map();
  for (const item of originals) {
    const explicit=options.find(series=>series.id===inflationBasketMatches[item.id]);
    const sameCategory=options.filter(series=>inflationCategory(series)===inflationCategory(item));
    const exact=explicit || (!item.entry && sameCategory.length===1 && sameCategory[0]);
    if (exact) {replacements.set(item.id,exact);continue;}
    const choiceKey="inflation-basket:"+target+":"+item.id;
    const choice=options.find(series=>series.id===commandChoiceOverrides?.get(choiceKey));
    if (choice) {replacements.set(item.id,choice);continue;}
    const matching=item.entry ? options.filter(series=>/\b(?:less|excluding|without|ex)\b/i.test(series.name)) : options;
    const related=inflationBasketAlternatives(item,matching);
    const candidates=related.length ? related : options.filter(series=>["cpi","core_cpi","headline","core"].includes(series.id));
    return {error:"No exact "+label+" match for “"+legendSeriesName(item)+".” Choose a "+label+" series to use in its place.",
      keepChart:true,candidates,choiceKey,catalogChoices:options,choiceLabels:candidates.map(legendSeriesName)};
  }
  const converted=id=>replacements.get(id)?.id || id;
  const exclusions=originals.filter(item=>item.entry);
  const next=[...new Set([...current.map(converted),...exclusions.map(item=>converted(item.id))])];
  const convertAxis=axis=>{
    if (axis?.id) return {...axis,id:converted(axis.id)};
    const calculated=axis?.analysis && exclusions.find(item=>item.name===axis.analysis);
    return calculated ? {id:converted(calculated.id),rate:calculated.entry.exclusionRate} : axis;
  };
  const newScatter=scatter && {...scatter,x:convertAxis(scatter.x),y:convertAxis(scatter.y),secondY:convertAxis(scatter.secondY)};
  if (newScatter && new Set(scatterAxes(newScatter).map(axis=>axis.id || axis.analysis)).size!==scatterAxes(newScatter).length)
    return {error:"That choice would use the same series on two axes. Choose a different series.",keepChart:true};
  try {await DashboardData.ensure(snapshot,[...replacements.values()].map(series=>series.id));}
  catch {return {error:"Could not load the "+label+" series. Try again.",keepChart:true};}
  if (data!==snapshot || selected!==current || scatterView!==scatter)
    return {error:"The chart changed while the data were loading. Try again.",keepChart:true};
  if (newScatter) {
    const model=scatterModel(newScatter,$("start").value,$("end").value);
    if (!model || model.plots.some(plot=>!plot.points.length))
      return {error:"The selected "+label+" series have no paired observations in this date range. Try a different range.",keepChart:true};
  }
  for (const [id,item] of replacements) {
    const original=originals.find(series=>series.id===id);
    const rate=original.entry ? original.entry.exclusionRate : selectedSeriesRate(original,"series");
    const choice=commandRateChoice(item,rate);
    if (choice) chartRates[item.id]=choice;
    if (chartStyles[id]) chartStyles[item.id]={...chartStyles[id]};
    if (chartAxes[id]) chartAxes[item.id]=chartAxes[id];
  }
  if (scatter) scatterView=newScatter;
  let removedOverlay=false;
  for (let index=chartAnalysis.length-1;index>=0;index--) {
    const entry=chartAnalysis[index], replaced=exclusions.some(item=>item.entry===entry);
    const dependent=entry.ids?.some(id=>replacements.has(id));
    if (replaced || dependent) chartAnalysis.splice(index,1);
    if (dependent && !replaced) removedOverlay=true;
  }
  applySelection(next,{preserveDateRange:true});
  return {message:"Switched the plotted price series to "+label+"."+(removedOverlay ? " Cleared overlays that used the original series." : "")};
}

// The legend uses muted shades. Keep everyday names alongside the palette names.
function plottedColorNames(color) {
  const hex=String(color).toLowerCase();
  const palette={
    "#174f7c":"blue navy", "#8b4857":"red burgundy maroon", "#669c99":"teal green turquoise",
    "#a88340":"ochre gold orange brown yellow", "#6974a0":"violet purple", "#536b85":"slate blue gray",
    "#9c6259":"clay brown red", "#647783":"gray slate", "#243640":"black", "#173861":"navy blue",
    "#855c4a":"brown", "#b56f4d":"orange", "#b65b83":"pink"
  };
  if (palette[hex]) return palette[hex].split(" ");
  if (!/^#[0-9a-f]{6}$/.test(hex)) return [];
  // Custom picker colors use hue, except for near-neutral shades.
  const [r,g,b]=hex.slice(1).match(/../g).map(n=>parseInt(n,16));
  const max=Math.max(r,g,b),min=Math.min(r,g,b),span=max-min;
  if (max<32 || span<20) return [max<55?"black":min>225?"white":"gray"];
  const hue=(360+60*(max===r?(g-b)/span:max===g?2+(b-r)/span:4+(r-g)/span))%360;
  if (hue<14 || hue>=345) return min>140?["pink"]:["red"];
  if (hue<45) return max<170?["brown"]:["orange"];
  if (hue<70) return ["yellow","gold"];
  if (hue<160) return ["green"];
  if (hue<193) return ["teal","turquoise","cyan"];
  if (hue<255) return ["blue"];
  return hue<300?["purple","violet"]:["pink","magenta"];
}

function plottedSubtraction(text) {
  const q=text.toLowerCase().trim().replace(/[.!?]+$/,"").replace(/\s+/g," ")
    .replace(/^(?:can you |could you )?(?:(?:show|plot|graph|chart)(?: me)? )?/,"");
  const sub=q.match(/^subtract (.+?) from (.+)$/);
  const parts=sub ? [sub[2],sub[1]] : q.match(/^(.+?) (?:minus|[-−]) (.+)$/)?.slice(1);
  if (!parts) return;
  const operands=parts.map(part=>{
    const name=part.replace(/^the /,"").replace(/ (?:line|series|curve|bars?)$/,"").replace(/^grey$/,"gray");
    const flow=name.match(/^(u|e|n|nilf|employed|unemployed) *(?:\bto\b|->|→) *(u|e|n|nilf|employed|unemployed)(?: (rates?|counts?))?$/);
    if (flow) {
      const state=s=>({u:"unemployed",e:"employed",n:"not in labor force",nilf:"not in labor force"}[s]||s);
      return {name,flow:"labor force flows "+state(flow[1])+" to "+state(flow[2]),unit:flow[3]};
    }
    if (/^(?:(?:light|dark|deep|pale|bright) )?(?:blue|navy|red|burgundy|maroon|teal|green|turquoise|cyan|ochre|gold|orange|yellow|brown|violet|purple|slate|gray|clay|black|white|pink|magenta)$/.test(name))
      return {name,color:name.split(" ").at(-1)};
  });
  if (operands.every(Boolean)) return {action:"plottedSubtraction",operands};
}

async function subtractPlottedLines(operands) {
  const ask=error=>({error,clarification:true,keepChart:true,noSuggestions:true});
  if (scatterView || briefingView || treasuryCurveQuery || recessionQuery || calculatorView)
    return ask("Which two time series should I subtract?");
  const lines=chart.data.datasets.filter((d,i)=>chart.isDatasetVisible(i) && d.data.some(Number.isFinite));
  const pair=[];
  for (const {name,color,flow,unit} of operands) {
    const count=flow && data.series.find(s=>s.name?.toLowerCase()===flow);
    const matches=lines.filter(d=>{
      if (color) return plottedColorNames(d.borderColor).includes(color);
      if (!count || d.isAnalysis) return false;
      return (!unit?.startsWith("rate") && d.seriesId===count.id) ||
        (!unit?.startsWith("count") && d.seriesId===count.id+"_rate");
    });
    if (!matches.length) return ask("Which line do you mean by "+name+"?");
    if (matches.length>1) return ask("Which "+name+" line do you mean?");
    pair.push(matches[0]);
  }
  const [left,right]=pair;
  if (pair.some(d=>d.isAnalysis || !selected.includes(d.seriesId)) || left.seriesId===right.seriesId)
    return ask("Which two different original series should I subtract?");
  if (left.unit!==right.unit)
    return ask("These lines have different units. Which two comparable lines should I subtract?");
  if (!left.data.some((v,i)=>Number.isFinite(v) && Number.isFinite(right.data[i])))
    return ask("The lines have no overlapping values in this date range.");
  const before=captureChartEdit();
  const reply=await showGap({action:"namedGap",series:"["+left.seriesId+"]",other:"["+right.seriesId+"]"});
  if (reply.error) return {...reply,keepChart:true,noSuggestions:true};
  rememberChartEdit(before);
  return reply;
}

async function showGap(command) {
  const snapshot=data;
  const named=command.action==="namedGap";
  if (!named && selected.length!==2) {
    const current=chartAnalysis[gapIndex()];
    if (!selected.length && current) {
      if (command.period) setCommandDateRange(command.period);
      draw();
      return {message:"Showing "+current.label+"."};
    }
    return {error:"Select two series to show their difference."};
  }
  const inputs=named ? [command.series,command.other].map(query=>findCommandSeries(query,snapshot.series))
    : selected.map(id=>({series:snapshot.series.find(s=>s.id===id)}));
  const error=inputs.find(input=>input.error);
  if (error) return error;
  const ids=inputs.map(input=>input.series.id);
  if (ids[0]===ids[1]) return {error:"Choose two different series."};
  try {await DashboardData.ensure(snapshot,ids);}
  catch {return {error:"Could not load both series. Try again."};}
  if (snapshot!==data) return {error:"The data just updated. Run the command again."};
  const quarterly=inputs.some(input=>input.series.frequency==="Quarterly");
  const items=inputs.map(({series})=>quarterly ? asQuarterlySeries(series,snapshot.dates) : series);
  const sourceRates=[];
  for (const [i,item] of items.entries()) {
    const desired=inputs[i].rate;
    const rate=desired ? commandRateChoice(item,desired) : selectedSeriesRate(item,"series");
    if (!rate) return {error:legendSeriesName(item)+" does not offer that rate in this view."};
    sourceRates.push(rate);
  }
  const units=items.map((item,i)=>chartDataset(item,[],sourceRates[i],selectedChartType(),i).unit);
  const commonEnd=items.map(s=>s.through).sort()[0];
  const endIndex=snapshot.dates.indexOf(commonEnd);
  const period=command.months
    ? [snapshot.dates[Math.max(0,endIndex-command.months+1)],commonEnd] : command.period;
  const gap={kind:"subtract",ids,quarterly,sourceRates,period,selectedGap:true,
    sourceUnit:units[0]!==units[1] ? "difference" : units[0]==="percent" ? "pp" : units[0],
    projections:items.map(item=>chartValueProjection(item,"series"))};
  const derived=deriveChartValues(gap,items,"series");
  if (!derived?.values.some(Number.isFinite)) return {error:"The two series have no overlapping values in that range."};
  gap.label=analysisLabel(gap,items.map(legendSeriesName),period);
  if (command.addToChart) {
    if (chartAnalysis.length>=5) return {error:"Remove an analysis line before adding another."};
    chartAnalysis.push(gap);
  } else {
    const newChart=named && ids.some(id=>!chartInputIds().includes(id));
    chartAnalysis.splice(0,chartAnalysis.length,gap);
    await changeSelection([],{newChart});
  }
  if (period) setCommandDateRange(period);
  draw();renderSources();
  return {message:"Showing "+gap.label+"."};
}
function flipGap(overlay) {
  if (overlay.gapInput) return {...overlay,gapInput:flipGap(overlay.gapInput)};
  const ids=[...overlay.ids].reverse();
  const next={...overlay,ids,projections:overlay.projections && [...overlay.projections].reverse(),
    sourceRates:overlay.sourceRates && [...overlay.sourceRates].reverse()};
  const names=ids.map(id=>legendSeriesName(data.series.find(s=>s.id===id)));
  next.label=analysisLabel(next,names,next.period);
  return next;
}
function applyAnalysisSeriesCommand(command,index) {
  const series=chartAnalysis[index];
  if (!series) return {error:"Show a gap first."};
  const gap=series.selectedGap || series.gapInput;
  const name=gap ? "Gap" : series.label;
  if (command.action==="deselect") {
    removeChartAnalysis(index);
    draw();renderSources();
    return {message:gap ? "Removed the gap." : "Removed "+name+"."};
  }
  if (command.action==="color" || command.action==="style") {
    if (command.action==="color" && !command.color) return {error:"Enter a color name, hex code, or RGB value."};
    series.style={...series.style,...(command.action==="color" ? {color:command.color} : {type:command.type})};
    draw();
    return {message:"Updated "+name+"."};
  }
  if (command.other) return {error:"This command needs a single chart series."};
  if (command.window!==undefined && (!Number.isSafeInteger(command.window) || command.window<1))
    return {error:"Choose a positive window."};
  if (command.years!==undefined && (!Number.isSafeInteger(command.years) || command.years<1))
    return {error:"Choose a positive number of trailing years."};
  if (command.lambda!==undefined && (!Number.isFinite(command.lambda) || command.lambda<=0 || command.lambda>1e8))
    return {error:"Use an HP smoothing parameter greater than zero and at most 100,000,000."};
  const next={...command,ids:series.ids,quarterly:series.quarterly,sourceUnit:series.sourceUnit,style:series.style,
    ...(gap ? {gapInput:series} : {seriesInput:series})};
  delete next.removedComponentFor;
  if (next.kind==="benchmark") {
    next.period ||= [data.dates[0],data.dates.at(-1)];
    if (gap) next.gapBenchmark=true;
    delete next.style;
  }
  const items=chartSeries(series.ids);
  const input=analysisInput(next,items,"series");
  if (!input) return {error:"Choose a window that matches the series’ observation frequency."};
  if (command.action==="stat") {
    const {value,indices}=ChartCommands.statistic(next.kind,input.sample,undefined,next.percentile);
    if (!Number.isFinite(value)) return {error:"The series has too few usable observations in that period."};
    const measure=next.kind==="percentile" ? "Percentile "+next.percentile : next.kind[0].toUpperCase()+next.kind.slice(1);
    return {message:measure+" of "+(gap ? "the gap" : name)+" = "+formatAnalysisValue(value)+" · "+analysisObservationCount(indices.length)+"."};
  }
  if (["benchmark","relative","standardize"].includes(next.kind)) next.period ||= input.period;
  if (next.kind==="rebase") {
    const basePeriod=next.base ? ChartCommands.bounds([next.base,next.base]) : input.period;
    const base=basePeriod && input.dates.find((date,i)=>date>=basePeriod[0] && date<=basePeriod[1] && Number.isFinite(input.values[i]));
    if (!base) return {error:"There is no observation at the requested base date."};
    next.base=base;
  }
  const derived=deriveChartValues(next,items,"series");
  if (!derived?.values.some(Number.isFinite)) return {error:"The series has no usable values for that calculation."};
  preserveAdjustmentFit(next,derived.input,items,"series");
  const benchmark=chartAnalysis.findIndex(overlay=>overlay.gapBenchmark);
  if (next.gapBenchmark) {
    next.label="Gap · "+(command.period ? analysisPeriod(...next.period) : "Historical")+" average";
    if (benchmark>=0) chartAnalysis[benchmark]=next;
    else if (chartAnalysis.length>=5) return {error:"Remove an analysis line to make room for the gap average."};
    else chartAnalysis.push(next);
  } else {
    next.label=analysisLabel(next,[name],next.period);
    if (next.kind==="benchmark" || command.addToChart) {
      if (chartAnalysis.length>=5) return {error:"Remove an analysis line to make room for this calculation."};
      chartAnalysis.push(next);
    } else {
      chartAnalysis[index]=next;
      if (gap && benchmark>=0) chartAnalysis.splice(benchmark,1);
    }
  }
  draw();renderSources();
  return {message:next.label+"."};
}
function comparePlottedMovement(items) {
  const rate=$("rate").value;
  const units=items.map(item=>chart.data.datasets.find(dataset=>dataset.seriesId===item.id)?.unit);
  if (units[0]!==units[1]) return " The series use different units. Normalize them to compare their moves.";
  const values=items.map(item=>chartValuesFor(item,rate));
  const start=$("start").value, end=$("end").value, quarterly=quarterlyChart();
  const available=(date,i)=>date>=start && date<=end &&
    (!quarterly || Number(date.slice(5))%3===0) && values.every(series=>Number.isFinite(series[i]));
  const first=data.dates.findIndex(available), last=data.dates.findLastIndex(available);
  if (first>=last) return " The series need at least two observations in common to compare their moves.";
  const changes=values.map(series=>Math.abs(series[last]-series[first]));
  const amounts=changes.map(change=>formatAnalysisValue(change));
  const unit=units[0]==="percent" ? " percentage points" : "";
  const names=items.map(legendSeriesName);
  const summary=amounts[0]===amounts[1] ? "Both moved "+amounts[0]+unit :
    names[changes[0]>changes[1] ? 0 : 1]+" moved more ("+names[0]+" "+amounts[0]+", "+names[1]+" "+amounts[1]+unit+")";
  return " "+summary+" in absolute change over "+analysisPeriod(data.dates[first],data.dates[last])+".";
}
function showPlottedStatistic(command) {
  const plotted=chart.data.datasets.filter(dataset=>!dataset.isAnalysis || chartAnalysis[dataset.analysisIndex].kind!=="benchmark");
  if (plotted.length!==2) return {error:"Plot exactly two series or name the two series to compare."};
  const period=command.period || (command.months ? recentCommandPeriod(command.months) : [$("start").value,$("end").value]);
  const quarterly=quarterlyChart();
  const points=data.dates.map((date,i)=>({date,i})).filter(({date})=>
    date>=period[0] && date<=period[1] && (!quarterly || Number(date.slice(5))%3===0));
  const rate=$("rate").value,items=chartSeries(chartInputIds());
  const samples=plotted.map(dataset=>{
    if (!dataset.isAnalysis) {
      const values=chartValuesFor(items.find(series=>series.id===dataset.seriesId),rate);
      return points.map(point=>values[point.i]);
    }
    const derived=deriveChartValues(chartAnalysis[dataset.analysisIndex],items,rate);
    const lookup=new Map(derived?.input.dates.map((date,i)=>[date,derived.values[i]]));
    return points.map(point=>lookup.get(point.date));
  });
  const {value,indices}=ChartCommands.statistic(command.kind,...samples);
  if (!Number.isFinite(value)) return {error:"There are too few overlapping observations or one series is constant."};
  const [first,last]=[points[indices[0]].date,points[indices.at(-1)].date];
  const title=command.kind==="correlation" ? "Correlation" : "Covariance";
  return {message:title+" = "+formatAnalysisValue(value)+" · "+analysisPeriod(first,last)+" · "+analysisObservationCount(indices.length)+"."};
}
function plottedAnalysisDatasets() {
  return (chart?.data.datasets || []).filter(dataset=>{
    if (!dataset.isAnalysis) return false;
    const line=chartAnalysis[dataset.analysisIndex];
    return !line.removedComponentFor && !["benchmark","reference","trend","hpTrend","trailingTrend"].includes(line.kind);
  });
}
function plottedFormatContext() {
  const items=chartSeries();
  const analysis=plottedAnalysisDatasets();
  const rates=items.length && !analysis.length
    ? ["monthly","year","annualized","three","six","level"].filter(rate=>items.every(item=>commandRateChoice(item,rate)))
    : [];
  return {total:items.length+analysis.length,rates};
}
function formatPlottedSeries(command,items) {
  if (scatterView && command.type) exitScatter();
  const analysis=plottedAnalysisDatasets();
  const total=items.length+analysis.length;
  if (!total) return {error:"Plot at least one series first."};
  if (command.count && command.count!==total)
    return {error:"There are "+total+" plotted series. Name the series to change or say all series."};
  const rates=command.rate ? items.map(series=>[series,commandRateChoice(series,command.rate)]).filter(([,rate])=>rate) : [];
  if (command.rate && !rates.length && !command.type)
    return {error:"The plotted series do not offer that rate."};
  if (command.period && !setCommandDateRange(command.period))
    return {error:"That range is outside the available chart dates."};
  for (const [series,rate] of rates) chartRates[series.id]=rate;
  if (command.type || command.line) {
    const style=command.line ? {type:"line",line:command.line,width:undefined} : {type:command.type};
    for (const item of items) chartStyles[item.id]={...chartStyles[item.id],...style};
    for (const {analysisIndex} of analysis) {
      const line=chartAnalysis[analysisIndex];
      line.style={...line.style,...style};
    }
  }
  draw();renderSources();
  const message=command.line ? "Showing "+total+" "+(command.line==="regular" ? "solid" : command.line)+" "+(total===1 ? "line" : "lines")+"." : command.type ? "Showing "+total+" "+(command.type==="line" ? (total===1 ? "line" : "lines") : "bar series")+"." :
    "Updated "+rates.map(([series])=>legendSeriesName(series)).join(" and ")+".";
  const skipped=command.rate && total-rates.length;
  return {message:message+(skipped ? " "+skipped+" "+(skipped===1 ? "series does" : "series do")+" not offer that rate." : "")};
}
// A logarithm describes the series itself. When a growth rate is plotted, take the log of the underlying level.
function logUsesLevel(item,rate) {
  return hasSeriesRates(item) && !["level","reported","change"].includes(selectedSeriesRate(item,rate)) &&
    Boolean(item.levels?.some(value=>value>0));
}
async function plottedTransformTarget(command,input="") {
  const query=(input && await parserCall("sourceOperand",input)) || command.series;
  if (!query || isContextualSeries(query)) return null;
  const profiles=plottedStyleTargets().filter(target=>!["reference","benchmark","trend","hpTrend","trailingTrend"].includes(target.analysis?.kind))
    .map(target=>{
      const source=target.item || (target.analysis?.ids.length===1 && data.series.find(item=>item.id===target.analysis.ids[0]));
      const concept=source && ({headline:["inflation","headline inflation"],cpi:["inflation","headline inflation"],
        core:["core inflation"],core_cpi:["core inflation"]})[source.id] || [];
      return {...target,label:target.dataset.chartLabel || target.label,id:target.id || source?.id,aliases:[...target.aliases,target.dataset.chartLabel,...(source ? commandAliases(source) : []),...concept].filter(Boolean)};
    });
  let matches=matchPlottedStyleTarget(query,profiles);
  const originals=matches.filter(target=>!target.analysis);
  if (originals.length) matches=originals;
  if (!matches.length) return null;
  const choiceKey="transform-target:"+commandSeriesKey(query);
  const identifier=target=>target.analysis ? "analysis-"+chartAnalysis.indexOf(target.analysis) : target.id;
  const chosen=commandChoiceOverrides?.get(choiceKey);
  const target=matches.length===1 ? matches[0] : matches.find(item=>identifier(item)===chosen);
  return target ? {target,query} : {error:"Which plotted series should I change?",choiceKey,
    candidates:matches.map(item=>({id:identifier(item),name:item.label}))};
}
function preservePlottedAppearance() {
  for (const dataset of chart.data.datasets) {
    const axis=dataset.yAxisID==="y" ? "left" : dataset.yAxisID;
    if (dataset.isAnalysis) {
      const source=chartAnalysis[dataset.analysisIndex];
      if (source) {source.style={...source.style,color:dataset.borderColor};source.axis=axis;}
    } else if (dataset.seriesId) {
      chartStyles[dataset.seriesId]={...chartStyles[dataset.seriesId],color:dataset.borderColor};
      if (/^(?:left|right|unit[3-9])$/.test(axis)) chartAxes[dataset.seriesId]=axis;
    }
  }
}
async function normalizePlottedSeries(command,target) {
  const source=target.analysis;
  const ids=source?.ids || [target.id];
  const items=chartSeries(ids),rate=$("rate").value;
  const bounds=command.base ? commandBaseBounds(command.base,quarterlyChart()) : [$("start").value,$("end").value];
  if (!bounds) return {error:"Use a valid date such as January 2015.",keepChart:true};
  const base=data.dates.find(date=>date>=bounds[0] && date<=bounds[1] &&
    deriveChartValues({...command,ids,base:date,sourceRates:[selectedSeriesRate(items[0],rate)],
      ...(source ? {seriesInput:source} : {})},items,rate)?.values.some(Number.isFinite));
  if (!base) return {error:"Choose a base date with a nonzero observation for that series.",keepChart:true};
  return transformPlottedSeries({...command,base},[target.dataset]);
}
function sharedTransform(command) {
  return command?.series && !command.other && !command.names && !command.preTrendFit &&
    (command.action==="anchoredPath" || command.action==="overlay" &&
      ["relative","relativeTrailing","detrend","hpCycle","trailingCycle","rolling","rollingMedian","centered","ema","log","difference"].includes(command.kind)) &&
    /,|\s+(?:and|plus|&|\+|vs\.?|versus)\s+/i.test(command.series);
}
async function transformNamedSeries(command,input,intent) {
  // Resolve complete names first so "food and energy" stays together.
  const names=command.series
    .replace(/^(headline|core) (?:and|&|plus|vs\.?) (?!\1\b)(?:core|headline) (CPI|PCE)$/i,
      (_,first,measure)=>first+" "+measure+" and "+(/^core$/i.test(first)?"headline":"core")+" "+measure)
    .replace(/\s+(?:&|\+|vs\.?|versus)\s+/gi," and ");
  const matches=chartOverlayList(names,data.series);
  const missing=matches.find(match=>match.error);
  if (missing) return missing;
  if (matches.length>1) {
    const ids=matches.map(match=>match.series.id);
    if (new Set(ids).size!==ids.length) return {error:"Choose different series for this comparison."};
    if (ids.length>5) return {error:"Choose up to five series for this comparison."};
    if (command.action==="anchoredPath") return showAnchoredPath({...command,names:ids.map(id=>"["+id+"]")});
    const current=ids.every(id=>selected.includes(id)) && !/^(?:show|plot|graph|chart|display|compare)\b/i.test(input.trim());
    if (intent==="add" && !current) {
      if (chartAnalysis.length+ids.length>5) return {error:"Remove an analysis line before adding another calculation.",keepChart:true};
      const original=[...selected], overlays=[...chartAnalysis], messages=[];
      for (const {series,rate} of matches) {
        const result=await executeChartCommand("",{...command,series:"["+series.id+"]",rate:rate || command.rate,addToChart:true});
        if (result.error) {
          chartAnalysis.splice(0,chartAnalysis.length,...overlays);
          await changeSelection(original);
          return result;
        }
        await changeSelection(original);
        messages.push(result.message);
      }
      return {message:messages.join(" ")};
    }
    if (!current) {
      if (!await changeSelection(ids,{newChart:true})) return {error:"Could not load the requested series."};
      chartAnalysis.length=0;
    }
    for (const {series,rate} of matches) {
      const desired=rate || command.rate || (!current && "year");
      const resolved=desired && commandRateChoice(series,desired);
      if (resolved) chartRates[series.id]=resolved;
    }
    draw();
    return transformPlottedSeries({...command,series:undefined,addToChart:intent==="add",count:ids.length},
      chart.data.datasets.filter(d=>!d.isAnalysis && ids.includes(d.seriesId)));
  }
}
async function transformPlottedSeries(command,targets) {
  const eligible=new Set(plottedAnalysisDatasets());
  const datasets=chart.data.datasets.filter((dataset,i)=>chart.isDatasetVisible(i) && (!dataset.isAnalysis || eligible.has(dataset)) && (!targets || targets.includes(dataset)));
  if (!datasets.length) return {error:"Plot at least one series first.",keepChart:true};
  if (command.count && datasets.length!==command.count)
    return {error:"There are "+datasets.length+" plotted data series. Name a series or say “all series.”",keepChart:true};
  if (command.years!==undefined && command.years<1) return {error:"Choose a positive number of trailing years.",keepChart:true};
  const items=chartSeries(chartInputIds());
  const rate=$("rate").value;
  const adjusted=[],replacedIds=new Set(),replacedAnalysis=new Set(),missing=[];
  const benchmark=command.kind==="benchmark",keepSource=benchmark || command.addToChart;
  const anchored=["normalizedIndex","cumulativeGrowth"].includes(command.kind);
  for (const dataset of datasets) {
    const source=dataset.isAnalysis ? chartAnalysis[dataset.analysisIndex] : null;
    const item=items.find(series=>series.id===dataset.seriesId);
    if (!source && !item) continue;
    const name=source?.label || legendSeriesName(item);
    const sharedAxis=chart.data.datasets.some(other=>other!==dataset && other.yAxisID===dataset.yAxisID && other.data.some(Number.isFinite));
    const next={...command,kind:command.kind,trend:command.trend,period:command.period,years:command.years,ids:source?.ids || [item.id],
      quarterly:quarterlyChart(),sourceUnit:anchored ? (command.kind==="normalizedIndex" ? "normalized_index" : "cumulative_percent") : command.kind==="log" ? "log units" : command.points ? "pp" : dataset.unit,
      style:{type:benchmark ? "line" : dataset.type,color:dataset.borderColor,line:keepSource ? "dashed" : datasetLinePattern(dataset),
        width:dataset.type==="line" ? dataset.borderWidth : undefined},
      chartLabel:benchmark ? undefined : dataset.chartLabel,
      axis:anchored && dataset.unit!=="normalized_index" && sharedAxis ? undefined : dataset.yAxisID==="y" ? "left" : dataset.yAxisID,
      ...(source ? {seriesInput:source} : {
        sourceRates:[selectedSeriesRate(item,rate)],projections:[chartValueProjection(item,rate)]
      })};
    if (command.kind==="log" && !source && logUsesLevel(item,rate)) next.logLevel=true;
    const result=deriveChartValues(next,items,rate);
    if (!result?.values.some(Number.isFinite)) {missing.push(name);continue;}
    if (["relative","benchmark"].includes(next.kind)) next.period=result.input.period;
    preserveAdjustmentFit(next,result.input,items,rate);
    next.label=analysisLabel(next,[name],next.period);
    adjusted.push(next);
    if (!keepSource) {
      if (source) replacedAnalysis.add(source); else replacedIds.add(item.id);
    }
  }
  if (!adjusted.length) return {error:"No plotted series has usable observations for that calculation.",keepChart:true};
  const retained=chartAnalysis.filter(entry=>!replacedAnalysis.has(entry));
  if (retained.length+adjusted.length>5)
    return {error:"Remove an analysis line before adding another calculation.",keepChart:true};
  preservePlottedAppearance();
  chartAnalysis.splice(0,chartAnalysis.length,...retained,...adjusted);
  if (replacedIds.size) {
    await changeSelection(selected.filter(id=>!replacedIds.has(id)));
  } else {draw();renderSources();}
  const basis=command.historicalAverage ? "the historical average" : command.period ? "the "+analysisPeriod(...command.period)+" average" :
    command.years ? "the "+command.years+"-year trailing average" : "its own average";
  const count=adjusted.length+" plotted series";
  const message=anchored ? (command.kind==="normalizedIndex" ? "Normalized to 100 in " : "Showing cumulative growth since ")+month(command.base)+"." :
    ["rolling","rollingMedian","ema","centered"].includes(command.kind) ? "Showing "+adjusted.map(entry=>entry.label).join(" and ")+"." :
    benchmark ? "Added "+basis+" for "+count+"." :
    command.kind==="log" ? "Took the natural log of "+count+"." :
    command.kind==="difference" ? "Took the first difference of "+count+"." :
    command.kind==="detrend" || command.kind==="hpCycle" || command.kind==="trailingCycle" ? "Detrended "+count+"." :
    "Subtracted "+basis+" from "+count+".";
  return {message:message+(missing.length ? " No usable observations for "+missing.join(", ")+ "." : "")};
}
async function applyToPlottedSeries(command) {
  if (command.other) return {error:"Name the series you want to compare."};
  const ids=[...selected];
  const analysis=chart.data.datasets.filter(d=>d.isAnalysis && !["benchmark","reference"].includes(chartAnalysis[d.analysisIndex]?.kind));
  if (!ids.length && !analysis.length) return {error:"Plot at least one series first."};
  const collective=collectivePlotScope.test(command.series || "");
  if (collective && /^both\b/i.test(command.series) && ids.length+analysis.length!==2)
    return {error:"Plot exactly 2 series for that request."};
  const originalAnalysis=analysis.map(dataset=>chartAnalysis[dataset.analysisIndex]);
  if (command.action==="range") {
    if (command.rate) return applyToPlottedSeries({...command,action:"rate"});
    if (command.type) return applyToPlottedSeries({...command,action:"style"});
    if (command.period || command.months || command.years) return runChartCommand("",{...command,series:undefined});
    return {message:"Showing "+(ids.length || analysis.length)+" plotted series."};
  }
  if (command.action==="select") return {message:"The plotted series are already selected."};
  const outcomes=[];
  if (ids.length) {
    const replaceSource=!command.addToChart && command.action==="overlay" &&
      ["relative","relativeTrailing","detrend","hpCycle","trailingCycle"].includes(command.kind);
    const replaced=new Set();
    for (const id of ids) {
      const result=await runChartCommand("",{...command,series:"["+id+"]",keepPlottedRate:true,replaceSource});
      outcomes.push(result);
      if (replaceSource && !result.error) replaced.add(id);
    }
    if (replaced.size) await changeSelection(selected.filter(id=>!replaced.has(id)));
  }
  if (!ids.length || collective) {
    if (!["overlay","stat","color","style","deselect"].includes(command.action)) {
      if (!ids.length) return {error:"That operation requires an original data series."};
    } else {
      for (const entry of originalAnalysis) {
        const index=chartAnalysis.indexOf(entry);
        if (index>=0) outcomes.push(applyAnalysisSeriesCommand(command,index));
      }
    }
  }
  if (outcomes.every(result=>result.error)) return {error:outcomes.map(result=>result.error).join(" ")};
  return {message:outcomes.map(result=>result.message || result.error).join(" ")};
}
function repeatSource(gap=false) {
  if (gap) return chartAnalysis[gapIndex()] ||
    chartAnalysis.findLast(item=>["relative","relativeTrailing"].includes(item.kind));
  if (lastChartPlot?.kind==="series" && selected.includes(lastChartPlot.ids?.[0]))
    return {ids:lastChartPlot.ids.filter(id=>selected.includes(id))};
  const entry=chartAnalysis.findLast(item=>item.label===lastChartPlot?.label && !item.gapBenchmark)
    || chartAnalysis.findLast(item=>!item.gapBenchmark);
  return entry || (selected.length ? {ids:[...selected]} : null);
}
function repeatRate(source,target,rate,override) {
  if (override) {
    const matched=commandRateChoice(target,override);
    if (matched) return {rate:matched};
    const label=rateChoices(null,[target]).find(([value])=>value===override)?.[1] || override;
    return {error:legendSeriesName(target)+" does not offer the requested rate ("+label+")."};
  }
  if (source.id===target.id || (rate==="reported" && !hasSeriesRates(target))) return {rate};
  // Keep the published NY Fed trend intact and compare it with year-over-year observed inflation.
  if (rate==="year" && target.id==="mct") return {rate:"reported"};
  const requested=source.id==="mct" && rate==="reported" ? "year" : rate;
  const matched=commandRateChoice(target,requested);
  if (matched) return {rate:matched};
  const label=rateChoices(null,[source]).find(([value])=>value===requested)?.[1] || seriesRateLabel(source,rate);
  return {error:legendSeriesName(target)+" does not offer the original rate ("+label+")."};
}
function repeatedCalculation(source,replacements,items,colorIndex) {
  const ids=source.ids.map(id=>replacements.get(id)?.id || id);
  const rate=$("rate").value;
  const inputs=ids.map(id=>items.find(item=>item.id===id));
  const anchored=["cumulativeGrowth","normalizedIndex"].includes(source.kind);
  const overrides=source.ids.map(id=>replacements.get(id)?.rate);
  if (anchored && overrides.some(Boolean))
    return {error:"Repeat this cumulative or indexed calculation with a series name alone. It uses the original base date and the underlying levels."};
  const gapInput=source.gapInput && repeatedCalculation(source.gapInput,replacements,items,colorIndex);
  if (gapInput?.error) return gapInput;
  const seriesInput=source.seriesInput && repeatedCalculation(source.seriesInput,replacements,items,colorIndex);
  if (seriesInput?.error) return seriesInput;
  const choices=inputs.map((item,i)=>{
    if (anchored || gapInput || seriesInput) return {rate:selectedSeriesRate(item,rate)};
    const original=items.find(s=>s.id===source.ids[i]);
    return repeatRate(original,item,source.sourceRates?.[i] || selectedSeriesRate(original,rate),overrides[i]);
  });
  const unavailable=choices.find(choice=>choice.error);
  if (unavailable) return unavailable;
  const rates=choices.map(choice=>choice.rate);
  const units=inputs.map((item,i)=>chartDataset(item,[],rates[i],selectedChartType(),colorIndex).unit);
  const sourceUnit=anchored ? source.sourceUnit : (gapInput || seriesInput)?.sourceUnit ||
    (source.selectedGap ? units[0]!==units[1] ? "difference" : units[0]==="percent" ? "pp" : units[0] : units[0]);
  const names=gapInput ? ["Gap"] : seriesInput ? [seriesInput.label] : inputs.map(legendSeriesName);
  const base=quarterlyChart() && source.base ? `Q${+source.base.slice(5)/3} ${source.base.slice(0,4)}` : source.base && month(source.base);
  const label=anchored ? names[0]+(source.kind==="cumulativeGrowth" ? " · Cumulative growth since " : " · 100 in ")+base
    : analysisLabel(source,names,source.period);
  const rateLabel=overrides.flatMap((override,i)=>override ? [seriesRateLabel(inputs[i],rates[i])] : []).join(" / ");
  return {...source,ids,label:rateLabel && !gapInput && !seriesInput ? label+" · "+rateLabel : label,
    colorIndex,sourceUnit,sourceRates:rates,gapInput,seriesInput,
    projections:inputs.map((item,i)=>chartValueProjection(item,rates[i])),
    ...(source.style ? {style:{...source.style,color:undefined}} : {})};
}
function repeatChoiceError(result,query,input) {
  if (!result.candidates?.length) return result;
  const name=ChartCommands.seriesQuery(query).name;
  const position=input.toLowerCase().lastIndexOf(name.toLowerCase());
  if (position<0) return {...result,suggestions:[]};
  const end=position+name.length;
  return {...result,suggestions:result.candidates.slice(0,5).map(item=>
    input.slice(0,position)+legendSeriesName(item)+" ["+item.id+"]"+input.slice(end))};
}
async function repeatChart(command,input) {
  const snapshot=data;
  const replacing=command.replace && findCommandSeries(command.replace,
    snapshot.series.filter(item=>chartInputIds().includes(item.id)));
  if (replacing?.error) return repeatChoiceError(replacing,command.replace,input);
  const oldId=replacing?.series.id;
  let replaceIndex=-1;
  if (oldId) {
    const includesOld=item=>item.ids.includes(oldId);
    replaceIndex=chartAnalysis.findLastIndex(item=>item.kind!=="benchmark" && includesOld(item));
    if (replaceIndex<0) replaceIndex=chartAnalysis.findLastIndex(includesOld);
  }
  const source=oldId ? chartAnalysis[replaceIndex] || {ids:[oldId]} : repeatSource(command.gap);
  if (!source) return {error:command.gap ? "Plot a gap first." : "Plot or calculate a series first, then ask to do the same for another series."};
  const originalPlot=source.kind ? {kind:"analysis",label:source.label} : {kind:"series",ids:source.ids};
  const single=findCommandSeries(command.series,snapshot.series);
  const together=single.error && !single.candidates?.length && command.series.split(/\s+(?:and|against|versus|vs\.?|with|alongside)\s+/i);
  const matches=together?.length>1 ? together.map(name=>findCommandSeries(name,snapshot.series)) : [single];
  const failedIndex=matches.findIndex(match=>match.error);
  if (failedIndex>=0) return repeatChoiceError(matches[failedIndex],together?.length>1 ? together[failedIndex] : command.series,input);
  const targetsById=new Map(matches.map(({series,rate})=>[series.id,{id:series.id,rate}]));
  const ids=[...targetsById.keys()];
  if (oldId && ids.length!==1) return {error:"Choose one replacement series."};
  const next=[...new Set(oldId ? selected.flatMap(id=>id===oldId ? ids : [id]) : [...selected,...ids])];
  const dependencies=[...new Set([...source.ids,...ids])];
  const range=[$("start").value,$("end").value];
  if (!source.kind && next.length>5) return {error:"The chart supports up to five selected series."};
  try {await DashboardData.ensure(snapshot,dependencies);}
  catch {return {error:"Could not load the requested series."};}
  if (data!==snapshot) return {error:"The data just updated. Run the command again."};
  if (!source.kind) {
    const originals=chartSeries(source.ids);
    const quarterly=(spendingView || isLaborView()) &&
      chartInputIds(next).some(id=>snapshot.series.find(s=>s.id===id).frequency==="Quarterly");
    const edits=ids.flatMap((id,i)=>{
      const original=originals[i] || originals[0];
      const override=targetsById.get(id).rate;
      if (original.id===id && !override) return [];
      const target=snapshot.series.find(s=>s.id===id);
      const item=quarterly ? asQuarterlySeries(target,snapshot.dates) : target;
      const inherited=repeatRate(original,item,selectedSeriesRate(original,"series"),override);
      if (inherited.error && command.useDestinationDefault && !override)
        return [{id,original,rate:selectedSeriesRate(item,"series")}];
      return [{id,original,...inherited}];
    });
    const unavailable=edits.find(edit=>edit.error);
    if (unavailable) return unavailable;
    if (!await changeSelection(next)) return {error:"Could not add the requested series."};
    for (const {id,original,rate} of edits) {
      if (rate==="reported") delete chartRates[id];
      else chartRates[id]=rate;
      if (chartAxes[original.id]) chartAxes[id]=chartAxes[original.id];
      if (id!==original.id && chartStyles[original.id])
        chartStyles[id]=oldId ? {...chartStyles[original.id]} : {...chartStyles[original.id],color:undefined};
    }
    if ($("start").value!==range[0] || $("end").value!==range[1]) setCommandDateRange(range);
    draw();renderSources();
    lastChartPlot=oldId ? {kind:"series",ids} : originalPlot;
    return {message:oldId ? "Replaced "+legendSeriesName(replacing.series)+" with "+legendSeriesName(matches[0].series)+"."
      : "Added "+matches.map(match=>legendSeriesName(match.series)).join(" and ")+" to the chart."};
  }
  const paired=source.ids.length===2;
  if (paired && ids.length>2) return {error:"Name up to two series for this comparison."};
  const groups=paired ? [ids] : ids.map(id=>[id]);
  const items=dependencies.map(id=>snapshot.series.find(s=>s.id===id));
  const quarterly=quarterlyChart();
  if (!quarterly && items.some(s=>s.frequency==="Quarterly"))
    return {error:"Switch the chart to quarterly data before combining it with a quarterly series."};
  const inputs=quarterly ? items.map(s=>asQuarterlySeries(s,snapshot.dates)) : items;
  const additions=[];
  for (const targets of groups) {
    const replacements=new Map(targets.map((id,i)=>[oldId || source.ids[i],targetsById.get(id)]));
    const candidate=repeatedCalculation(source,replacements,inputs,
      oldId ? source.colorIndex : chartAnalysis.length+additions.length);
    if (candidate.error) return candidate;
    if (candidate.ids.length===2 && candidate.ids[0]===candidate.ids[1])
      return {error:"Choose two different series for the calculation."};
    const counterpart=chartAnalysis.find((item,index)=>index!==replaceIndex && item.label===candidate.label &&
      item.ids.join()===candidate.ids.join() && item.sourceRates?.join()===candidate.sourceRates?.join());
    if (counterpart) {
      if (oldId) additions.push(counterpart);
      continue;
    }
    if (oldId && source.style) candidate.style={...source.style};
    const derived=deriveChartValues(candidate,inputs,$("rate").value);
    const drawable=derived?.values.some((value,i)=>{
      const date=derived.input.dates[i];
      return Number.isFinite(value) && date>=range[0] && date<=range[1] && (!quarterly || +date.slice(5)%3===0);
    });
    if (!drawable) return {error:"The requested series has no usable observations for the same calculation and dates."};
    additions.push(candidate);
  }
  if (!additions.length) return {message:"That calculation is already on the chart."};
  if (oldId) {
    const [replacement]=additions;
    if (chartAnalysis.includes(replacement)) chartAnalysis.splice(replaceIndex,1);
    else chartAnalysis.splice(replaceIndex,1,replacement);
    for (const item of chartAnalysis) {
      if (item.kind!=="benchmark") continue;
      for (const key of ["gapInput","seriesInput"]) {
        if (item[key]?.label!==source.label) continue;
        item[key]=replacement;
        item.ids=replacement.ids;
      }
    }
    if (selected.includes(oldId)) {
      if (source.kind==="benchmark") {
        chartRates[ids[0]]=replacement.sourceRates[0];
        await changeSelection(next);
      } else await changeSelection(selected.filter(id=>id!==oldId));
    }
  } else {
    if (chartAnalysis.length+additions.length>5) return {error:"The chart supports up to five analysis series."};
    chartAnalysis.push(...additions);
  }
  if (!oldId && ["relative","relativeTrailing"].includes(source.kind) && !source.gapInput && !source.seriesInput)
    await changeSelection(selected.filter(id=>!source.ids.includes(id) && !ids.includes(id)));
  if ($("start").value!==range[0] || $("end").value!==range[1]) setCommandDateRange(range);
  draw();renderSources();
  lastChartPlot=oldId ? {kind:"analysis",label:additions[0].label} : originalPlot;
  return {message:oldId ? "Replaced "+legendSeriesName(replacing.series)+" with "+additions[0].label+"."
    : "Added "+additions.map(item=>item.label).join(" and ")+"."};
}
function showEventPeriod([from,to]) {
  if (to<$("start").min || from>latest()) return false;
  const start=$("start").value,end=$("end").value;
  if (to<start || from>end) setCommandDateRange([from<start ? from : start,to>end ? to : end]);
  return true;
}
const cyclicalPceChoiceKey="cyclical-pce-mode";

function categoryPriceChoice(command) {
  const key=commandSeriesKey(command.category);
  const choiceKey="price-index:"+key;
  const kind=command.kind || commandChoiceOverrides?.get(choiceKey);
  if (!kind) return {error:"Which price index should I show for "+command.category+"?",choiceKey,
    candidates:[{id:"CPI",name:"CPI"},{id:"PCE",name:"PCE"}],choiceLabels:["CPI","PCE"]};
  const categoryKey=choiceKey+":"+kind;
  let matches;
  if (kind==="PCE") {
    const {categories}=pceBasketCategories(command.category,data);
    matches=categories.length===1 ? categories[0].rows.filter(row=>row.detail_kind==="price") : [];
  } else {
    const series=data.series.filter(row=>row.measure_type==="cpi_detail");
    const aliases={gasoline:"setb01",gas:"setb01",healthcare:"sam","health care":"sam","rent":"seha",
      groceries:"saf11","food at home":"saf11","food away from home":"sefv",headline:"sa0","all items":"sa0"};
    const direct=series.find(row=>row.id==="cpi_detail_"+aliases[key]);
    if (direct) matches=[direct];
    else {
      const lookup=ChartCommands.createSeriesLookup(series.map(row=>({item:row,
        keys:[commandSeriesKey(row.price_category),commandSeriesKey(row.price_category.replace(/\([^()]*\)/g,""))]})),
        new Map(),new Map());
      const ids=lookup.candidates(key).ids || [];
      matches=series.filter(row=>ids.includes(row.id));
    }
  }
  const chosen=matches.length===1 ? matches[0] : matches.find(row=>row.id===commandChoiceOverrides?.get(categoryKey));
  if (!chosen) return matches.length ?
    {error:"Which "+kind+" category should I show?",choiceKey:categoryKey,candidates:matches,
      choiceLabels:matches.map(row=>row.price_category || row.detail_label)} :
    {error:"There is no standalone "+kind+" price index for "+command.category+" in the published catalog."};
  const period=command.period && ChartCommands.bounds([command.period[0] || data.dates[0],command.period[1] || latest()]);
  if (command.period && !period) return {error:"Choose a valid date range."};
  if (command.months!==undefined && (!Number.isSafeInteger(command.months) || command.months<1))
    return {error:"Choose at least one month."};
  return showBriefingChart({...command,period,broadTopics:[chosen.id],type:"line",rate:"level"});
}

function clearTreasuryCurve(redraw=true) {
  treasuryCurveChart?.destroy();
  treasuryCurveChart=undefined;
  treasuryCurveQuery=undefined;
  if ($("treasury-curve")) $("treasury-curve").hidden=true;
  if (redraw && chart && $("treasury-curve")?.classList.contains("implied-path")) draw();
}

function treasuryCurveRow(rows,reference) {
  if (reference==="latest") return rows.at(-1);
  if (reference==="previous") return rows.at(-2);
  if (reference==="year-ago") {
    const last=rows.at(-1)[0];
    reference=String(Number(last.slice(0,4))-1)+last.slice(4);
  }
  if (reference.length<=7) return rows.findLast(([day])=>day.startsWith(reference));
  const row=rows.findLast(([day])=>day<=reference);
  return row && Date.parse(reference)-Date.parse(row[0])<=7*86400000 ? row : undefined;
}

function treasuryTenor(value) {
  const number=Number(value.split(" ")[0]);
  return value.endsWith("mo") ? number/12 : number;
}

// Slots survive removal and reordering. Legacy saved views use slots 2 and 3 for the rate and SEP dots.
const comparisonKeys=[1,4,5,6,7];
function pathDates(query) {
  return query.comparisons || [{months:query.months,days:query.days,asOf:query.asOf,key:1}];
}
function withPathDates(base,dates) {
  const used=new Set(dates.map(d=>d.key).filter(Boolean));
  const comparisons=dates.map(d=>{
    const key=d.key ?? comparisonKeys.find(k=>!used.has(k));
    used.add(key);
    return {...d,key};
  });
  const {months,days,asOf}=comparisons[0];
  const styles={...base.styles};
  for (const key of comparisonKeys) if (!used.has(key)) delete styles[key];
  return {...base,mode:"impliedPath",history:false,futures:false,months:months??1,days,asOf,comparisons,styles};
}
async function pathCommand(input,prepared) {
  const active=treasuryCurveQuery?.mode==="impliedPath";
  const comparison=prepared?.action==="pathComparison" ? prepared :
    (active || /\bpaths?\b/i.test(input)) && await parserCall("pathComparison",input,active);
  if (comparison) {
    const base=active && !treasuryCurveQuery.history ? treasuryCurveQuery : {};
    const {months,days,asOf}=comparison;
    const requested=comparison.comparisons || [{months,days,asOf}];
    const current=base.mode ? pathDates(base) : [];
    return withPathDates(base,comparison.append ? [...current,...requested] :
      requested.map((date,i)=>({...date,key:current[i]?.key})));
  }
  const q=input.toLowerCase().trim().replace(/[?!.]+$/,"").replace(/[-‐‑–—]/g," ")
    .replace(/^(?:please |(?:can|could) you |(?:show|plot|graph|chart)(?: me)? |the )+/,"").trim();
  if (/^(?:treasury implied rate path|market implied (?:(?:fed|policy|fed funds|interest rate) )?path|(?:fed |federal )?funds path|implied policy path|where do markets expect rates to go|market rate expectations|fed funds futures|what are futures pricing|how many cuts are priced in|expected fed funds rate)$/.test(q))
    return {mode:"impliedPath",months:1,futures:/futures|priced in/.test(q)};
  if (treasuryCurveQuery?.mode!=="impliedPath") return;
  const base={...treasuryCurveQuery,futures:false,history:false};
  if (Boolean(treasuryCurveQuery.history) !== /^(?:over time|history)$/.test(q)) {
    delete base.styles;delete base.title;delete base.bounds;delete base.titleSizes;
  }
  const labels=directSeriesLabelRequest(input) ||
    (/^(?:label|show labels for) (?:the |all )?(?:paths|lines|series)$/.test(q) ? "direct" :
     /^(?:hide|remove|turn off) (?:the )?(?:(?:series|path|line|direct|on chart) )?labels$/.test(q) ? "legend" : null);
  if (labels) return {...treasuryCurveQuery,directLabels:labels==="direct"};
  if (/^(?:over time|history)$/.test(q)) return {...base,history:true};
  if (/^add (?:the )?(?:fomc projections|sep dots)$/.test(q)) return {...base,sep:true};

}

function pathSeriesStyle(dataset,style={}) {
  const {width,dash}=lineStyleFor(style.line,style.width);
  if (style.color) dataset.backgroundColor=dataset.borderColor=style.color;
  if (style.line || style.width) Object.assign(dataset,{borderWidth:width,borderDash:dash});
  dataset.hidden=!!style.hidden;
}
function pathStyleButtons() {
  const panel=$("path-styles");
  panel.replaceChildren();
  treasuryCurveChart.data.datasets.forEach((line,i)=>{
    const button=document.createElement("button");
    button.type="button";
    button.textContent=line.label;
    button.style.setProperty("--path-color",line.backgroundColor);
    button.className="series-style-trigger";
    button.setAttribute("aria-label",(line.hidden?"Restore: ":"Style: ")+line.label);
    button.classList.toggle("muted",!!line.hidden);
    button.onclick=()=>line.hidden ? stylePathSeries([i],()=>({hidden:false})) :
      openChartStyle({pathIndex:i},button.getBoundingClientRect());
    panel.append(button);
  });
}
function stylePathSeries(indices,change) {
  const before=captureChartEdit(), datasets=treasuryCurveChart.data.datasets;
  const styles=treasuryCurveQuery.styles ||= {};
  for (const i of indices) {
    const key=datasets[i].pathKey;
    styles[key]={...styles[key],...change(datasets[i])};
    pathSeriesStyle(datasets[i],styles[key]);
  }
  treasuryCurveChart.update("none");
  pathStyleButtons();
  rememberChartEdit(before);
  rememberViewPreferences();
  return {message:"Updated "+indices.map(i=>datasets[i].label).join(" and ")+".",keepChart:true};
}
function editImpliedPath(command) {
  const query=treasuryCurveQuery, instance=treasuryCurveChart;
  const fail=error=>({error,keepChart:true,noSuggestions:true});
  if (!command || !instance) return;
  if (command.action==="chartGridlines") return setChartGridlines(command.hidden);
  if (command.action==="axisRangeScale") {
    const {min,max}=instance.scales.y, mid=(min+max)/2, half=(max-min)*command.factor/2;
    if (!(half>0 && Number.isFinite(half))) return fail("Choose a positive axis range.");
    return editImpliedPath({action:"yAxisBounds",axis:command.axis,min:mid-half,max:mid+half});
  }
  if (command.action==="axisTitleFont" || command.action==="axisTickFont") {
    const key=command.key==="x"?"x":"y", axis=instance.scales[key];
    if (command.key==="right") return fail("The path has one left axis.");
    const before=captureChartEdit();
    if (command.action==="axisTitleFont") {
      if (!axis.options.title?.display) return fail("Add an axis title first.");
      const size=command.reset ? 12 : command.size ?? (axis.options.title.font?.size || 12)+command.step;
      if (!Number.isFinite(size)) return fail("Specify a font size.");
      (query.titleSizes ||= {})[key]=Math.max(10,Math.min(32,size));
      instance.options.scales[key].title.font={size:query.titleSizes[key]};
    } else {
      if (!Number.isFinite(command.size)) return fail("Specify a font size.");
      const size=Math.max(10,Math.min(28,command.size));
      (chartText.valueLabelSizes ||= {})["path:"+key]=size;
      setValueTickSize(instance.config.options.scales[key],size);
    }
    instance.update("none");
    rememberChartEdit(before);rememberViewPreferences();
    return {message:"Updated the axis font.",keepChart:true};
  }
  if (command.action==="chartText" || command.action==="yAxisBounds") {
    const before=captureChartEdit(), {key,text,clear}=command;
    if (command.action==="yAxisBounds") {
      if (command.axis==="right") return fail("The path has one left axis.");
      const bounds=command.reset ? {} : {...query.bounds};
      for (const k of ["min","max"]) if (!command.reset && Number.isFinite(command[k])) bounds[k]=command[k];
      if (bounds.min>=bounds.max) return fail("Choose a maximum above the minimum.");
      query.bounds=bounds;
      for (const k of ["min","max"]) instance.options.scales.y[k]=bounds[k];
    } else if (key==="title") {
      query.title=clear ? undefined : text;
      instance.canvas.setAttribute("aria-label",query.title || instance.pathTitle);
      $("treasury-curve-title").textContent=query.title || instance.pathTitle;
    } else if (key==="x" || key==="y") {
      const id="path:"+key;
      (chartText.hiddenAxisTitles ||= {})[id]=!!clear;
      (chartText.extraAxisTitles ||= {})[id]=clear ? "" : text;
      applyAuxiliaryAxisStyles(instance.config.options.scales,"path");
    } else return fail("The path has one left axis.");
    instance.update("none");
    rememberChartEdit(before);rememberViewPreferences();
    return {message:"Updated the path.",keepChart:true};
  }
  if (command.action==="styleAll" || command.action==="style" && !command.series)
    return fail("The rate path uses lines for yearly averages.");
  if (!["color","linePattern","deselect"].includes(command.action)) return;
  const aliases=query.history ? [["1 year ahead"],["2 years ahead"]] :
    [["latest","current","today"],...pathDates(query).map(d=>["prior","previous","comparison",
      ...(d.months===1&&!d.days&&!d.asOf?["month ago","last month"]:[])]),
     ["fed funds","fed funds rate","effr","dot"],["fomc","sep","dots"]];
  const targets=instance.data.datasets.map((dataset,i)=>({dataset,label:dataset.label,aliases:aliases[i],i}))
    .filter(t=>!t.dataset.hidden);
  const name=command.series || "";
  const matches=collectivePlotScope.test(name) || command.allTargets ? targets.filter(t=>!t.dataset.pathMarker) :
    name ? matchPlottedStyleTarget(name,targets) : targets.length===1 ? targets : [];
  if (!matches.length || matches.length>1 && !command.allTargets && !collectivePlotScope.test(name))
    return fail("Specify a plotted date or line number.");
  const ids=matches.map(t=>t.i);
  if (command.action==="deselect") {
    if (ids.length===targets.length) return fail("Keep at least one series on the chart.");
    return stylePathSeries(ids,()=>({hidden:true}));
  }
  if (command.line || command.adjustment?.widthFactor) {
    if (ids.some(i=>instance.data.datasets[i].pathMarker)) return fail("Choose a line to change its pattern or width.");
    return stylePathSeries(ids,d=>command.line ? {line:command.line,width:undefined} :
      {width:Math.max(1,Math.min(10,d.borderWidth*command.adjustment.widthFactor))});
  }
  if (command.color) return stylePathSeries(ids,()=>({color:command.color}));
  if (command.adjustment) return stylePathSeries(ids,d=>({color:ChartCommands.blendColor(d.backgroundColor,
    command.adjustment.color,command.adjustment.factor)}));
  return fail("Specify a color for the selected series.");
}

function pathCutoff(spec,day) {
  if (spec.asOf) {
    if (spec.asOf.length===7) return spec.asOf+"-31";
    return Number.isFinite(Date.parse(spec.asOf)) && new Date(spec.asOf).toISOString().slice(0,10)===spec.asOf ?
      spec.asOf : null;
  }
  const target=new Date(day);
  if (spec.days) target.setUTCDate(target.getUTCDate()-spec.days);
  else {
    target.setUTCDate(1);
    target.setUTCMonth(target.getUTCMonth()-spec.months+1);
    target.setUTCDate(0);
    target.setUTCDate(Math.min(target.getUTCDate(),Number(day.slice(-2))));
  }
  return target.toISOString().slice(0,10);
}
function pathDateControls(query,daily,previous) {
  const host=$("path-dates");
  host.replaceChildren();
  if (query.history) return;
  const dates=pathDates(query);
  const update=async next=>{
    const before=captureChartEdit();
    host.inert=true;
    try {
      const result=await showImpliedPath(withPathDates(query,next));
      document.querySelector(".chart-commands .command-result").textContent=result.error || result.message;
      if (!result.error) rememberChartEdit(before);
      else pathDateControls(query,daily,previous);
    } finally {host.inert=false;}
  };
  const picker=i=>{
    const input=document.createElement("input");
    input.type="date";
    input.id=i?"path-date-"+i:"path-date";
    input.setAttribute("aria-label","Comparison date "+(i+1));
    input.min=daily[0][0];input.max=daily.at(-2)[0];
    input.value=previous[i]?.[0] || "";
    input.onchange=()=>{
      if (!input.value || !input.validity.valid) {input.reportValidity();return;}
      const next=dates.slice();
      next[i]={asOf:input.value,key:dates[i]?.key};
      return update(next);
    };
    return input;
  };
  host.append("Compare with");
  previous.forEach(([day],i)=>{
    const item=document.createElement("span");
    item.append(picker(i));
    if (dates.length>1) {
      const remove=document.createElement("button");
      remove.type="button";remove.textContent="×";
      remove.setAttribute("aria-label","Remove path "+day);
      remove.onclick=()=>update(dates.filter((_,index)=>index!==i));
      item.append(remove);
    }
    host.append(item);
  });
  if (dates.length<comparisonKeys.length) {
    const add=document.createElement("button");
    add.type="button";add.textContent="+ Add date";add.id="path-add-date";
    add.onclick=()=>{
      const input=picker(dates.length);
      add.replaceWith(input);
      input.focus();
      input.onblur=()=>{if (!input.value) input.replaceWith(add);};
      try {input.showPicker?.();} catch { /* The date field remains usable. */ }
    };
    host.append(add);
  }
}

// Share in-flight requests with the menu. Expire unversioned assets after
// two minutes and discard failed requests so the next click can retry.
const presetFileCaches=new WeakMap();
function presetFile(name) {
  if (!presetFileCaches.has(data)) presetFileCaches.set(data,new Map());
  const presetFiles=presetFileCaches.get(data);
  const cached=presetFiles.get(name);
  if (cached && Date.now()-cached.time<120000) return cached.request;
  const request=DashboardData.download("assets/"+name+".json","no-store");
  presetFiles.set(name,{time:Date.now(),request});
  request.catch(()=>{if (presetFiles.get(name)?.request===request) presetFiles.delete(name);});
  return request;
}
async function showImpliedPath(query) {
  if (pathDates(query).some(d=>d.months===0)) return {error:"Choose a comparison at least one month before the latest observation.",keepChart:true,noSuggestions:true};
  let source,sep;
  try {
    source=await presetFile("implied-path");
    if (query.sep && !query.history) sep=await DashboardData.download("assets/sep-dots.json","no-store");
  } catch { return {error:"I couldn't load the New York Fed path or requested comparison.",keepChart:true}; }
  const {daily,monthly,effr}=source, latest=daily.at(-1), day=latest[0];
  const dates=pathDates(query), previous=[];
  if (dates.length>comparisonKeys.length)
    return {error:"Choose up to five earlier paths.",keepChart:true,noSuggestions:true};
  for (const spec of dates) {
    if (query.history) break;
    const cutoff=pathCutoff(spec,day);
    if (!cutoff) return {error:"Choose a valid comparison date.",keepChart:true,noSuggestions:true};
    const row=daily.findLast(r=>r[0]<=cutoff);
    if (!row || cutoff>=day)
      return {error:"Choose a comparison between "+daily[0][0]+" and "+daily.at(-2)[0]+".",keepChart:true};
    if (previous.includes(row))
      return {error:"Two dates select the same path ("+row[0]+"). Choose another date.",keepChart:true,noSuggestions:true};
    previous.push(row);
  }
  const history=Boolean(query.history), direct=query.directLabels ?? !history;
  const title=history?"Expected short-term rates over time":"Treasury-implied rate path";
  const lines=history?[1,2].map(i=>({label:i+" year"+(i===1?"":"s")+" ahead",data:monthly.map(r=>r[i])})):
    [latest,...previous].map(row=>({label:row[0],stepped:"before",data:[...row.slice(1),row[10]]}));
  const pathColors=history ? colors : [colors[0],...dates.map(d=>{
    const slot=comparisonKeys.indexOf(d.key);
    return colors[slot===0?1:slot+2];
  })];
  const datasets=lines.map((line,i)=>({...line,
    data:history?line.data:line.data.map((y,x)=>({x,y})),borderColor:pathColors[i],backgroundColor:pathColors[i],
    borderWidth:history?1.6:2.6,pointRadius:0,pointHitRadius:6}));
  if (!history) {
    datasets.push({label:"Fed funds "+effr[0],data:[{x:0,y:effr[1]}],backgroundColor:"#171717",pointRadius:4,clip:false});
    if (sep) datasets.push({label:"FOMC median, year-end",showLine:false,pointRadius:4,backgroundColor:colors[2],
      data:sep.map(([year,y])=>({x:(Date.UTC(year,11,31)-Date.parse(day))/31557600000,y,year})).filter(p=>p.x>=0 && p.x<=10)});
  }
  datasets.forEach((d,i)=>{
    d.type="line";
    d.borderColor ||= d.backgroundColor;
    d.pathMarker=i>=lines.length;
    d.pathKey=history || !i ? i : d.pathMarker ? 2+i-lines.length : dates[i-1].key;
    pathSeriesStyle(d,query.styles?.[d.pathKey]);
  });
  const labels=history?monthly.map(r=>r[0].slice(0,7)):undefined;
  const annotations={id:"pathLabels",beforeDatasetsDraw(c) {
    if (!history) return;
    const {ctx,chartArea:a,scales:{x}}=c;
    ctx.save();ctx.fillStyle="rgba(115,120,130,.19)";
    for (const p of data.recessions?.periods||[]) {
      const start=labels.findIndex(d=>d>=p.start),end=labels.findIndex(d=>d>=p.end);
      if (start<0 || p.end<=labels[0]) continue;
      const left=x.getPixelForValue(start);
      ctx.fillRect(left,a.top,(end<0?a.right:x.getPixelForValue(end))-left,a.height);
    }
    ctx.restore();
  },afterDraw(c) {
    if (!direct) return;
    const {ctx,chartArea:a,scales:{y}}=c;
    ctx.save();ctx.font="12px sans-serif";ctx.fillStyle="#222";ctx.textBaseline="middle";
    const ends=lines.map((l,i)=>({i,y:y.getPixelForValue(l.data.at(-1))}))
      .filter(p=>!datasets[p.i].hidden && p.y>=a.top-4 && p.y<=a.bottom+4).sort((a,b)=>a.y-b.y);
    // Stack close labels within the plot, including coincident long-run rates.
    const gap=Math.min(17,(a.height-12)/Math.max(1,ends.length-1));
    let next=a.top+6;
    for (const p of ends) {p.y=Math.max(next,p.y);next=p.y+gap;}
    next=a.bottom-6;
    for (let i=ends.length-1;i>=0;i--) {ends[i].y=Math.min(next,ends[i].y);next=ends[i].y-gap;}
    for (const p of ends) {
      const label=lines[p.i].label;
      const prefix=p.i?(lines.length===2 && query.months===1&&!query.days&&!query.asOf?"Month ago":"Prior"):"Latest";
      const date=history ? label : new Date(label).toLocaleDateString("en-US",{month:"short",day:"numeric",year:"2-digit",timeZone:"UTC"});
      ctx.strokeStyle=ctx.fillStyle=datasets[p.i].borderColor;
      ctx.beginPath();
      ctx.moveTo(a.right,y.getPixelForValue(lines[p.i].data.at(-1)));
      ctx.lineTo(a.right+10,p.y);
      ctx.stroke();
      ctx.fillText(history || c.width<560 ? label : prefix+" ("+date+")",a.right+13,p.y);
    }
    if (history) {ctx.restore();return;}
    const dot=y.getPixelForValue(effr[1]);
    if (datasets[lines.length].hidden || dot<a.top || dot>a.bottom) {ctx.restore();return;}
    ctx.fillStyle=datasets[lines.length].backgroundColor;
    ctx.fillText("Fed funds today "+effr[1].toFixed(2)+"%",a.left+6,dot+(dot>a.bottom-20?-16:17));
    ctx.restore();
  }};
  if (recessionQuery) showPrimaryChart();
  const panel=curvePanel(true);
  if (!$("path-styles")) {
    const controls=document.createElement("div");
    controls.id="path-styles";
    const row=document.createElement("div");
    row.className="path-controls";
    const pickers=document.createElement("div");
    pickers.id="path-dates";
    const label=document.createElement("label");
    const toggle=document.createElement("input");
    toggle.id="path-labels";toggle.type="checkbox";
    toggle.onchange=async()=>{
      toggle.disabled=true;
      try {
        const reply=await runChartCommand(toggle.checked?"label the lines":"hide line labels");
        if (reply.error) {
          toggle.checked=!toggle.checked;
          document.querySelector(".command-result").textContent=reply.error;
        }
      } finally {toggle.disabled=false;}
    };
    label.append(toggle,"Label lines");
    row.append(controls,label,pickers);
    panel.querySelector(".recession-plot").before(row);
  }
  $("path-labels").checked=direct;
  pathDateControls(query,daily,previous);
  $("treasury-curve-title").textContent=query.title || title;
  $("treasury-curve-source").innerHTML='Expected average short-term rates from Treasury yields, with the term premium removed. '+
    '<a href="https://www.newyorkfed.org/research/data_indicators/term-premia-tabs" target="_blank" rel="noopener">New York Fed ACM model</a>'+
    (history?"":' · <a href="https://www.newyorkfed.org/markets/reference-rates/effr" target="_blank" rel="noopener">Effective fed funds rate</a>')+
    (sep?' · <a href="https://fred.stlouisfed.org/series/FEDTARMD" target="_blank" rel="noopener">FOMC year-end medians</a>':"");
  const canvas=$("treasury-curve-canvas");
  canvas.setAttribute("aria-label",(query.title || title)+" · "+lines.map(l=>l.label).join(", "));
  treasuryCurveChart?.destroy();
  treasuryCurveChart=new Chart(canvas,{type:"line",plugins:[annotations,chartAxisEditPlugin],data:{labels,datasets},
    options:{animation:false,responsive:true,maintainAspectRatio:false,
      layout:{padding:{right:!direct?0:history?100:panel.clientWidth<560?84:166}},
      interaction:{intersect:false,mode:"nearest"},
      onClick:(event,items)=>{
        if (!items.length) return;
        const i=items[0].datasetIndex, rect=canvas.getBoundingClientRect();
        openChartStyle({pathIndex:i},{left:rect.left+event.x,bottom:rect.top+event.y});
      },
      plugins:{chartAxisEdit:{view:"path"},legend:{display:!direct,onClick:(_,item)=>
        $("path-styles").children[item.datasetIndex].click()},tooltip:{callbacks:{
        title:([p])=>history?p.label:p.raw.year|| (p.datasetIndex<lines.length?"Year "+Math.min(10,p.dataIndex+1):"Now"),
        label:p=>p.dataset.label+" · "+p.parsed.y.toFixed(2)+"%"}}},
      scales:applyAuxiliaryAxisStyles(applyGridlineMode({x:history?{ticks:{maxTicksLimit:9,maxRotation:0,callback:i=>labels[i].slice(0,4)}}:
        {type:"linear",grid:{display:false},min:0,max:10,title:{display:true,text:"Years ahead"},ticks:{
          stepSize:1,autoSkip:false,maxRotation:0,font:ctx=>({size:ctx.chart.width<420?10:12}),
          callback:v=>v?v+"y":"Now"}},
        y:{title:{display:true,text:"Percent"},grace:"30%",...query.bounds}}),"path")}});
  treasuryCurveChart.pathTitle=title;
  if (query.titleSizes) {
    for (const key of ["x","y"]) if (query.titleSizes[key])
      treasuryCurveChart.options.scales[key].title.font={size:query.titleSizes[key]};
    treasuryCurveChart.update("none");
  }
  pathStyleButtons();
  treasuryCurveQuery=query;
  updateChartDownloadControls(true,[]);
  rememberViewPreferences();
  return {message:(query.futures?"Futures data is licensed. This path uses Treasury yields with the term premium removed. ":"")+
    (history?"Showing annual expected rates since "+labels[0]+".":"Showing "+lines.map(l=>l.label).join(", ")+". Effective fed funds on "+effr[0]+": "+effr[1].toFixed(2)+"%.")};
}


function curvePanel(impliedPath=false) {
  let panel=$("treasury-curve");
  if (!panel) {
    panel=document.createElement("section");
    panel.id="treasury-curve";
    panel.className="recession-comparison";
    panel.setAttribute("aria-labelledby","treasury-curve-title");
    panel.innerHTML='<div class="recession-comparison-header"><h3 id="treasury-curve-title"></h3>'+
      '<button type="button" id="treasury-curve-close">Close curve</button></div>'+
      '<div class="recession-plot"><canvas id="treasury-curve-canvas" role="img" aria-describedby="treasury-curve-source"></canvas></div>'+
      '<p class="note" id="treasury-curve-source"><a href="https://home.treasury.gov/policy-issues/financing-the-government/interest-rate-statistics">U.S. Treasury par yield curves</a></p>';
    document.querySelector(".chart-commands").after(panel);
    $("treasury-curve-close").onclick=()=>{
      const before=captureChartEdit();
      clearTreasuryCurve();rememberChartEdit(before);rememberViewPreferences();
      $("chart-command")?.focus();
    };
  }
  panel.hidden=false;
  panel.classList.toggle("implied-path",impliedPath);
  $("treasury-curve-source").innerHTML='<a href="https://home.treasury.gov/policy-issues/financing-the-government/interest-rate-statistics">U.S. Treasury par yield curves</a>';
  return panel;
}

async function showTreasuryCurve(command) {
  if (command.mode==="impliedPath") return showImpliedPath(command);
  if (!treasuryCurveData || Date.now()-treasuryCurveChecked>120000) {
    treasuryCurveChecked=Date.now();
    treasuryCurveData=DashboardData.download("treasury-curves.json","no-store")
      .catch(error=>{treasuryCurveData=undefined;throw error;});
  }
  let history;
  try {history=await treasuryCurveData;}
  catch {return {error:"The Treasury curve data could not be loaded. Try again.",keepChart:true,downloadFailed:true};}
  const mode=command.mode;
  const keys=mode==="both" || mode==="breakeven" ? ["nominal","real"] : [mode];
  const common=keys.length===2 ? new Set(history.real.rows.map(([day])=>day)) : null;
  const calendar=keys.length===1 ? history[mode].rows : history.nominal.rows.filter(([day])=>common.has(day));
  const observed=command.dates.map(reference=>treasuryCurveRow(calendar,reference)?.[0]);
  const missing=observed.findIndex(day=>!day);
  if (missing>=0) return {error:"No "+(mode==="real" || mode==="breakeven" ? "real " : "")+
    "Treasury curve is available for "+command.dates[missing]+"."};
  const curves=[];
  for (const day of new Set(observed)) {
    const term=Object.fromEntries(keys.map(key=>{
      const points=history[key].rows.find(row=>row[0]===day);
      return [key,history[key].tenors.map((tenor,i)=>({tenor,x:treasuryTenor(tenor),y:points?.[i+1] ?? null}))];
    }));
    if (mode==="breakeven") {
      const nominal=new Map(term.nominal.map(point=>[point.x,point.y]));
      curves.push({label:day,points:term.real.map(point=>({...point,
        y:Number.isFinite(point.y) && Number.isFinite(nominal.get(point.x)) ?
          Math.round((nominal.get(point.x)-point.y)*100)/100 : null}))});
    } else {
      for (const key of keys) curves.push({label:keys.length===1 ? day : (key==="real" ? "Real " : "Nominal ")+day,points:term[key]});
    }
  }
  const title={nominal:"Treasury yield curve",real:"Real Treasury yield curve (TIPS)",
    both:"Nominal and real Treasury yield curves",breakeven:"Treasury breakeven inflation curve"}[mode];
  curvePanel();
  $("treasury-curve-title").textContent=title;
  $("treasury-curve-canvas").setAttribute("aria-label",title+" at "+[...new Set(observed)].join(", "));
  treasuryCurveChart?.destroy();
  const realOnly=mode==="real" || mode==="breakeven";
  treasuryCurveChart=new Chart($("treasury-curve-canvas"),{
    plugins:[chartAxisEditPlugin],
    type:"line",data:{datasets:curves.map(({label,points},i)=>({
      label,data:points.filter(point=>Number.isFinite(point.y)),borderColor:colors[i%colors.length],
      backgroundColor:colors[i%colors.length],borderWidth:2.2,pointRadius:0,pointHoverRadius:0,
    }))},
    options:{responsive:true,maintainAspectRatio:false,animation:false,interaction:{mode:"nearest",axis:"xy",intersect:false},
      plugins:{chartAxisEdit:{view:"treasury"},legend:{display:curves.length>1},tooltip:{callbacks:{
        title:([item])=>item.raw.tenor.replace(" yr","-year").replace(" mo","-month"),
        label:item=>item.dataset.label+" · "+format(item.raw.y)+"%",
      }}},
      scales:applyAuxiliaryAxisStyles(applyGridlineMode({x:{type:"linear",min:realOnly ? 5 : 0,max:30,grid:{display:false},
        title:{display:true,text:"Maturity"},ticks:{stepSize:5,callback:value=>value===0 ? "" : value+"y"}},
        y:{title:{display:true,text:"Percent"}}}),"treasury")},
  });
  treasuryCurveQuery={mode,dates:[...command.dates]};
  rememberViewPreferences();
  return {message:"Showing "+title+" · "+[...new Set(observed)].join(", ")+"."};
}

const chartUndoHistory=[];
let chartEditDepth=0, correctableEdit;
function isTargetCorrection(text) {
  return /^(?:(?:no|nope|sorry|actually|wait)[,!.]?\s*)*(?:(?:i meant|i mean|make that)\s+)?the (?:other|othre|ohter|opposite) (?:one|line|series)(?: instead)?[.!?]*$/i.test(text.trim());
}
function correctionTargets(before,target) {
  return before.selected.filter(id=>id!==target);
}
function correctedSeriesView(before,command,id) {
  const view={...before};
  if (command.action==="select") view.selected=[...before.selected,id];
  else if (command.action==="deselect") view.selected=before.selected.filter(item=>item!==id);
  else if (command.action==="axis") view.axes={...before.axes,[id]:command.axis};
  else if (command.action==="style") view.styles={...before.styles,[id]:{...before.styles[id],type:command.type}};
  else return;
  view.lastChartPlot=command.action==="deselect" ? undefined : {kind:"series",ids:[id]};
  return view;
}
async function correctLastSeriesEdit(input) {
  const edit=correctableEdit;
  if (!edit && !chartAnalysis.length && !scatterView && selected.length>1) {
    const focus=lastChartPlot?.kind==="series" && lastChartPlot.ids.length===1 ? lastChartPlot.ids[0] : undefined;
    const options=selected.filter(id=>id!==focus), key="other-plotted:"+input.toLowerCase();
    const choice=options.length===1 ? options[0] : commandChoiceOverrides?.get(key);
    if (!options.includes(choice)) return {error:"Which plotted line do you mean?",choiceKey:key,keepChart:true,
      candidates:options.map(id=>data.series.find(s=>s.id===id))};
    lastChartPlot={kind:"series",ids:[choice]};
    return {message:"Using "+legendSeriesName(data.series.find(s=>s.id===choice))+" for the next edit."};
  }
  if (!edit || edit.after!==JSON.stringify(chartViewSnapshot()))
    return {error:"Which line and edit did you mean? The chart is unchanged.",keepChart:true};
  const replacing=edit.command.action==="select";
  const options=replacing ? edit.replacements || [] : correctionTargets(edit.before,edit.target);
  if (replacing && !options.length) {
    edit.awaitingName=input;
    return {error:"Which series did you want to add instead? Type its name.",keepChart:true};
  }
  const key="correct-target:"+input.toLowerCase();
  const choice=options.length===1 ? options[0] : commandChoiceOverrides?.get(key);
  if (!options.includes(choice)) return {error:edit.command.action==="catalogSwitch" ? "Which original line should I replace instead?" : "Which line did you mean instead?",choiceKey:key,keepChart:true,
    candidates:options.map(id=>data.series.find(item=>item.id===id))};
  const item=data.series.find(row=>row.id===choice);
  if (!item) return {error:"That series is no longer available.",keepChart:true};
  if (edit.command.action==="axis" && item.measure_type==="momentum")
    return {error:"ISMI uses a separate share axis.",keepChart:true};
  const switching=edit.command.action==="catalogSwitch";
  const prior=switching ? captureChartEdit() : null;
  const corrected=switching ? edit.before : correctedSeriesView(edit.before,edit.command,choice);
  const restored=await restoreChartEdit(corrected);
  if (restored.error) return restored;
  if (switching) {
    const outcome=await repeatChart({replace:"["+choice+"]",series:"["+edit.command.replacement+"]",useDestinationDefault:true},input);
    if (outcome.error) {
      const rollback=await restoreChartEdit(prior);
      return rollback.error ? rollback : outcome;
    }
  }
  if (chartUndoHistory.at(-1)!==edit.before) {
    chartUndoHistory.push(edit.before);
    if (chartUndoHistory.length>30) chartUndoHistory.shift();
  }
  correctableEdit={before:edit.before,command:edit.command,target:choice,after:JSON.stringify(chartViewSnapshot())};
  return {message:"Applied the correction to "+legendSeriesName(item)+"."};
}
function captureChartEdit() {
  return data && (chart || treasuryCurveChart || recessionChart) ? structuredClone(chartViewSnapshot()) : null;
}
function rememberChartEdit(before,command,chosen) {
  if (!before) return;
  const visual=({lastChartPlot,eventLineIndex,...view})=>JSON.stringify(view);
  // Keep the original view so undo skips the edit the user disavowed.
  correctableEdit=undefined;
  const after=chartViewSnapshot();
  if (["axis","style","deselect"].includes(command?.action) && !command.period && !command.rate &&
      before.selected.length>1 && !before.analysis.length && !before.treasuryCurveQuery && !before.recessionQuery) {
    const target=chosen || before.selected[ChartCommands.plottedPosition((command.series || "").replace(/^(this|that) /i,""),before.selected.length)] ||
      (command.action==="deselect" ? before.selected.find(id=>!after.selected.includes(id)) :
        findCommandSeries(command.series || "",chartSeries()).series?.id);
    if (before.selected.includes(target) && (command.action==="deselect" ?
        after.selected.join()===before.selected.filter(id=>id!==target).join() : after.selected.join()===before.selected.join()))
      correctableEdit={before,command,target,after:JSON.stringify(after)};
  }
  if (command?.action==="catalogSwitch" && !before.analysis.length && before.selected.includes(command.source)) {
    const replacement=after.lastChartPlot?.kind==="series" && after.lastChartPlot.ids.length===1 && after.lastChartPlot.ids[0];
    const expected=[...new Set(before.selected.map(id=>id===command.source ? replacement : id))];
    if (command.candidates.includes(replacement) && expected.join()===after.selected.join())
      correctableEdit={before,command:{...command,replacement},target:command.source,after:JSON.stringify(after)};
  }
  if (command?.action==="select" && !command.type && !command.rate && !command.period && !before.analysis.length &&
      !before.treasuryCurveQuery && !before.recessionQuery && after.selected.length===before.selected.length+1 &&
      before.selected.every((id,i)=>after.selected[i]===id))
    correctableEdit={before,command,target:after.selected.at(-1),after:JSON.stringify(after)};
  if (visual(before)===visual(after)) return;
  chartUndoHistory.push(before);
  if (chartUndoHistory.length>30) chartUndoHistory.shift();
}
async function resetChartView() {
  const outcome=await restoreChartEdit({selected:[...defaultSeries],rates:{},axes:{},styles:{},yBounds:{},chartText:{},
    analysis:[],events:[],eventLineIndex:-1,chartType:"line",manufacturingBasis:"real",recessions:false,
    range:{years:"10",start:"",end:""}});
  return outcome.error ? outcome : {message:"Reset the chart."};
}
async function undoChartEdit() {
  const previous=chartUndoHistory.at(-1);
  if (!previous) return {error:"There is no chart change to undo."};
  const outcome=await restoreChartEdit(previous);
  if (!outcome.error) {chartUndoHistory.pop();correctableEdit=undefined}
  return outcome;
}
async function restoreChartEdit(previous) {
  if (pendingSelection) return {error:"Wait for the chart to finish loading before undoing."};
  const snapshot=data, request=selectionRequest;
  const ids=[...new Set([...previous.selected,...previous.analysis.flatMap(entry=>entry.ids)])];
  try {await DashboardData.ensure(snapshot,ids);}
  catch {return {error:"Could not reload the series for the previous chart."};}
  if (data!==snapshot || selectionRequest!==request)
    return {error:"The chart changed while undoing. Try again."};
  if (ids.some(id=>!snapshot.series.some(series=>series.id===id)))
    return {error:"A series from the previous chart is unavailable."};
  for (const [target,source] of [[chartRates,previous.rates],[chartAxes,previous.axes],
      [chartStyles,previous.styles],[chartYBounds,previous.yBounds],[chartText,previous.chartText]]) {
    for (const key of Object.keys(target)) delete target[key];
    Object.assign(target,source);
  }
  chartAnalysis.splice(0,chartAnalysis.length,...previous.analysis);
  chartEvents.splice(0,chartEvents.length,...previous.events);
  recentEventLine=chartEvents[previous.eventLineIndex];
  lastChartPlot=previous.lastChartPlot;
  spendingRankingContext=previous.spendingRankingContext;
  contributionStack=previous.contributionStack;
  scatterView=previous.scatterView;
  activityChartStyle=previous.chartType;
  manufacturingBasis=previous.manufacturingBasis;
  $("recessions").checked=previous.recessions && !$("recessions").disabled;
  applySelection(previous.selected);
  const {start,end,years}=previous.range;
  const savedMonth=value=>/^\d{4}-(0[1-9]|1[0-2])$/.test(value || "");
  if (savedMonth(start) && savedMonth(end) && start<=end) {
    $("start").value=start;$("end").value=end;
  } else setRange(years || "all");
  document.querySelectorAll("[data-years]").forEach(button=>
    button.setAttribute("aria-pressed",String(button.dataset.years===years)));
  draw();
  if (JSON.stringify(treasuryCurveQuery)!==JSON.stringify(previous.treasuryCurveQuery)) {
    clearTreasuryCurve();
    if (previous.treasuryCurveQuery) {
      const restored=await showTreasuryCurve(previous.treasuryCurveQuery);
      if (restored.error) return {message:"Undid the last chart change. The Treasury curve is unavailable."};
    }
  }
  if (recessionQuery!==previous.recessionQuery) {
    clearRecessionComparison();
    const command=previous.recessionQuery && await interpretChartGenie(previous.recessionQuery);
    if (command?.action==="recessionCompare") {
      const restored=await showRecessionComparison(command,previous.recessionQuery);
      if (restored.error) return {message:"Undid the last chart change. The recession comparison is unavailable."};
    }
  }
  for (const [view,auxiliary] of [[treasuryCurveQuery?.mode==="impliedPath"?"path":"treasury",treasuryCurveChart],["recession",recessionChart]]) {
    if (!auxiliary) continue;
    if (view!=="path") applyAuxiliaryAxisStyles(auxiliary.config.options.scales,view,12);
    else applyAuxiliaryAxisStyles(auxiliary.config.options.scales,view);
    auxiliary.update("none");
  }
  rememberViewPreferences();
  return {message:"Undid the last chart change."};
}
const primaryPlotCommands=new Set([
  "range","compare","briefingChart","catalogQuestion","categoryPriceIndex","contributions","pceBasket","cpiBasket",
  "expectationsSpread","cyclicalPceChoice","cyclicalComponentOnly","addChartSeries","select","repeatChart","anchoredPath","spendingRanking","scatterPlot",
]);
function showPrimaryChart(redraw=true) {
  if (treasuryCurveQuery) clearTreasuryCurve(redraw);
  if (recessionQuery) clearRecessionComparison();
  rememberViewPreferences();
}
function primaryChartView({treasuryCurveQuery,recessionQuery,lastChartPlot,eventLineIndex,...view}) {
  return JSON.stringify(view);
}
// Resolve short follow-ups against the measures already on the chart.
function breadthFollowup(label, plotted) {
  const bases=plotted.map(id=>/^(pce|cpi)_breadth_(weighted|raw)_(ge3|ge4|lt0)$/.exec(id)).filter(Boolean);
  if (!bases.length) return null;
  const options=breadthOptions(label);
  if (!options) return null;
  return [...new Set(bases.map(([,f,w,c])=>[options.family||f,"breadth",options.weight||w,options.cut||c].join("_")))];
}
function breadthOptions(label) {
  const options={};
  let conflict=false;
  function take(key,value) {
    if (options[key] && options[key]!==value) conflict=true;
    options[key]=value;
    return " ";
  }
  const remainder=label.toLowerCase().replace(/[(),‐‑–—-]/g," ").replace(/≥/g,">=").replace(/%|percent(?:age)?\b/g," ").replace(/\s+/g," ")
    .replace(/\b(pce|cpi)\b/g,(_,v)=>take("family",v))
    .replace(/\b(?:equal(?:ly)? (?:weight(?:ed|ing|s)?|wtd)|unweighted|unweighted by spending|raw|count weighted)\b/g,()=>take("weight","raw"))
    .replace(/\b(?:(?:expenditure|spending|expense|outlay|budget share|consumption)(?: share)? (?:weight(?:ed|ing|s)?|wtd)|weighted by (?:expenditures?|spending|outlays)|weighted)\b/g,()=>take("weight","weighted"))
    .replace(/<\s*(?:0|zero)\b|\b(?:(?:below|under|less than) (?:0|zero)|negative(?: inflation)?|deflation)\b/g,()=>take("cut","lt0"))
    .replace(/(?:>=\s*|\b(?:at least|greater than or equal to) )(3|4|three|four)\b|\b(3|4|three|four)\s*(?:\+|or (?:more|higher|above)|and (?:up|above))/g,(_,a,b)=>take("cut",["3","three"].includes(a||b)?"ge3":"ge4"))
    .replace(/\b(?:the|a|an|with|for|where|and|of|using|at|threshold|cutoff|categories|inflation|price|changes|breadth|measure|version|series|one|line|share|weighting)\b/g," ").trim();
  return conflict || remainder || !Object.keys(options).length ? null : options;
}

// Only carry context across an explicit follow-up on a single, identifiable line.
// "Core PCE 3m ar" can be a calculated growth line, not a series with a rate menu.
function inflationFollowup(text) {
  if (scatterView || briefingView) return null;
  const match=text.match(/^(?:what about|how about|now (?:use|show)|switch to|same (?:thing )?(?:for|with)) (?:the )?(?:(core|headline)(?: (pce|cpi))?|(pce|cpi))(?: instead)?$/);
  if (!match) return null;
  const growth=chartAnalysis.length===1 && !selected.length && chartAnalysis[0];
  let id, rate;
  if (growth && growth.kind==="periodGrowth" && growth.frequency==="month" && growth.ids.length===1) {
    id=growth.ids[0];
    if (!growth.seriesInput) rate=standardInflationRate(id,growth.window,growth.annualize);
  } else if (!chartAnalysis.length && selected.length===1) {
    id=selected[0];
    rate=selectedSeriesRate(chartSeries()[0],"series");
  }
  if (!rate || !["core","headline","cpi","core_cpi"].includes(id)) return null;
  const core=match[1] ? match[1]==="core" : id.startsWith("core");
  const basket=match[2] || match[3];
  const cpi=basket ? basket==="cpi" : id.endsWith("cpi");
  const target=cpi ? (core?"core_cpi":"cpi") : (core?"core":"headline");
  return {action:"range",series:"["+target+"]",rate,keepAxisLabels:true,keepDateRange:true};
}

function inflationMeasureRequest(input) {
  const text=input.toLowerCase().trim().replace(/[?!.]+$/,"").replace(/\s+/g," ")
    .replace(/^(?:(?:please|can you|could you|show(?: me)?|plot|chart|graph|give me) )+/,"");
  const followup=inflationFollowup(text);
  if (followup) return followup;
  const pace=text.match(/^(?:is|has) (?:(core|headline) )?(?:(cpi|pce) )?inflation (?:picking up|picked up|accelerating|accelerated|slowing(?: down)?|slowed(?: down)?|cooling|heating up)$/);
  if (pace) {
    const ids=["headline","core","cpi","core_cpi"].filter(id=>
      (!pace[1] || id.startsWith("core")===(pace[1]==="core")) &&
      (!pace[2] || id.endsWith("cpi")===(pace[2]==="cpi")));
    return {action:"catalogSeriesChoice",candidates:ids,reason:"Which three-month annualized inflation rate?",
      choiceLabels:Object.fromEntries(ids.map(id=>[id,data.series.find(s=>s.id===id).name])),rate:"three"};
  }
  if (!/\b(?:breadth|categories|components|widespread|broad)\b/.test(text)) return null;
  const broad=text.match(/^how (?:broad(?:[ -]based)?|widespread) (?:is|are) (?:(cpi|pce) )?(?:inflation|price increases)$/);
  const {family,weight,cut,rate}=broad ? {family:broad[1]} : parseBreadthRequest(text) || {};
  if (!broad && !family && !cut) return null;
  const candidates=[], choiceLabels={};
  for (const series of data.series) {
    if (series.measure_type!=="breadth") continue;
    const [index,,basis,threshold]=series.id.split("_");
    if (family && family!==index || weight && weight!==basis || cut && cut!==threshold) continue;
    const label={ge3:"≥3%",ge4:"≥4%",lt0:"<0%"}[threshold];
    candidates.push(series.id);
    choiceLabels[series.id]=[index.toUpperCase(),label,basis==="raw"?"Equal weight":"Spending weight"].join(" · ");
  }
  if (!candidates.length) return null;
  if (candidates.length===1) return {action:"range",series:"["+candidates[0]+"]",rate:rate || "year"};
  return {action:"catalogSeriesChoice",candidates,choiceLabels,
    reason:"Which inflation breadth measure?",rate:rate || "year"};
}

function parseBreadthRequest(text) {
  // Reject leftover terms so an edit, comparison, date or unsupported cutoff
  // cannot be silently discarded by a partial match.
  const monthly=/\b(?:m\s*\/\s*m|mom|month[ -](?:over|on)[ -]month|monthly)\b/;
  const yearly=/\b(?:y\s*\/\s*y|yoy|year[ -](?:over|on)[ -]year|annual|12[ -]month)\b/;
  const rate=monthly.test(text)?"monthly":yearly.test(text)?"year":null;
  const subject=text.replace(rate==="monthly"?monthly:yearly," ")
    .replace(/\b(?:annualized|annualised)\b/g," ")
    .replace(/\b(?:how many|(?:number|count|no\.?) of)\b/g,"share of")
    .replace(/\bcomponents\b/g,"categories")
    .replace(/\bpct\b\.?/g,"%")
    .replace(/\b(?:increasing|increased|rising|rose|up|have risen|are rising|are increasing|in)\b/g," ")
    .replace(/\b(?:at or above|above|over|more than|greater than) (?=(?:3|4|three|four)\b)/g,"at least ")
    .replace(/\b(?:fraction|proportion|percent) of\b/,"share of")
    .replace(/\s+/g," ").trim();
  const options=breadthOptions(subject);
  if (!options) return null;
  if (!options.weight && options.cut && /\bcategories\b/.test(subject)) options.weight="raw";
  return {...options,rate};
}

function followupLabel(input) {
  const text=input.toLowerCase().trim().replace(/[?.!]+$/,"").replace(/\s+/g," ");
  const lead=/^(?:(?:please|pls|plz|also|then|now|could you|can you|can u|could u|would you|will you) )*(?:add(?: in)?|include|overlay|put in|plot alongside|throw in|show me also|show me|show|plot) +/;
  if (!lead.test(text)) return null;
  const explicitAdd=/\b(?:add|include|overlay|put in|alongside|throw in|also)\b/.test(text);
  let label=text.replace(lead,"").replace(/^(?:also |the |a |an )+/,"");
  const tail=/ (?:as well|too|also|please|pls|plz|on (?:this|the|my) (?:chart|graph|plot)|to (?:this|the|my) (?:chart|graph|plot)|alongside (?:it|that)|next to (?:it|that))$/;
  let previous;
  do {previous=label;label=label.replace(tail,"");} while(previous!==label);
  if (!explicitAdd && !/\b(?:as well|too|also|alongside|next to)\b/.test(text)) return null;
  return label;
}

function catalogFollowupKey(text) {
  return text.toLowerCase().replace(/[‐‑–—-]/g," ").replace(/\s+/g," ").trim();
}

function catalogFollowupIds(label,groups,globalNames,preferGroup=false) {
  const key=catalogFollowupKey(label).replace(/ (?:measure|version|series|one|line)$/,"");
  const exact=groups.flatMap(group=>group.filter(s=>s.key===key));
  if (exact.length) return [...new Set(exact.map(s=>s.id))];
  if ((!preferGroup && globalNames.has(key)) || key.length<2) return null;
  const found=groups.flatMap(group=>group.filter(s=>(" "+s.key+" ").includes(" "+key+" ") ||
    s.parts.includes(key)));
  return found.length ? [...new Set(found.map(s=>s.id))] : null;
}

let followupCatalog;
function chartFollowupCatalog() {
  if (followupCatalog?.series!==data.series || followupCatalog.count!==data.series.length) {
    const byId=new Map(data.series.map(s=>[s.id,s]));
    const names=new Set(),byGroup=new Map(),exact=new Map();
    for (const [,members] of chartGenieGroups(pickerContributionGroups())) {
      const group=members.map(id=>{
        const key=catalogFollowupKey(byId.get(id).name);
        names.add(key);
        if (!exact.has(key)) exact.set(key,[]);
        exact.get(key).push(id);
        return {id,key,parts:key.split(/\s*[·,:()]\s*/).filter(Boolean)};
      });
      for (const id of members) byGroup.set(id,group);
    }
    followupCatalog={series:data.series,count:data.series.length,names,byGroup,exact};
  }
  return followupCatalog;
}
function normalizeCatalogEdit(input) {
  return input.trim().replace(/[?!.]+$/,"")
    .replace(/ (?:please|pls|plz|for me|thanks|thx|if you can)$/i,"")
    .replace(/ (meausre|versoin|lien)$/i,(_,word)=>" "+({meausre:"measure",versoin:"version",lien:"line"})[word.toLowerCase()])
    .replace(/^(?:(?:please|pls|plz|can you|could u|now|also) )*(ad|incldue|swich|replce|remvoe)\b/i,
      (_,verb)=>({ad:"add",incldue:"include",swich:"switch",replce:"replace",remvoe:"remove"})[verb.toLowerCase()]);
}
function catalogDestinationKey(label) {
  return catalogFollowupKey(label).replace(/ (?:measure|version|series|one|line)$/,"");
}
function catalogEditMatches(label,groups,catalog) {
  const exact=catalog.exact.get(catalogDestinationKey(label)) || [];
  const matches=catalogFollowupIds(label,groups,catalog.names,/ (?:one|measure|version)$/i.test(label)) || [];
  return [...new Set([...matches,...exact])];
}
function recentCatalogEdit(input,chosen) {
  if (!/\b(?:switch|swap|replace|change|remove|drop|rm|take|get rid)\b/i.test(input)) return null;
  const text=input.toLowerCase().replace(/^(?:(?:please|pls|plz|can you|could u|now|also) )+/,"");
  const swap=catalogSwitchRequest.exec(text);
  const remove=!swap && catalogRemoveRequest.test(text);
  if (!swap && !remove) return null;
  if (lastChartPlot?.kind==="analysis" || scatterView) return null;
  const focus=chosen || (lastChartPlot?.kind==="series" && lastChartPlot.ids.length===1 && selected.includes(lastChartPlot.ids[0])
    ? lastChartPlot.ids[0] : selected.length===1 ? selected[0] : null);
  if (!focus) {
    if (swap) {
      const label=swap[1].replace(/^the /,""),catalog=chartFollowupCatalog();
      const groups=[...new Set(selected.map(id=>catalog.byGroup.get(id)).filter(Boolean))];
      if (!breadthFollowup(label,selected) && !catalogEditMatches(label,groups,catalog).length) return null;
    }
    return {action:"catalogEditSource",input};
  }
  if (remove) return {action:"deselect",series:"["+focus+"]"};
  const label=swap[1].replace(/^the /,"");
  const catalog=chartFollowupCatalog(),group=catalog.byGroup.get(focus);
  const ids=breadthFollowup(label,[focus]) || catalogEditMatches(label,group ? [group] : [],catalog);
  if (!ids?.length) return null;
  return {action:"catalogSwitch",source:focus,candidates:ids};
}
const catalogEditReference="(?:it|that(?: one| line| measure)?|the (?:one (?:i just added|we just switched to)|most recent line))";
const catalogSwitchRequest=new RegExp("^(?:switch|swap|replace|change) "+catalogEditReference+" (?:to|for|with) (.+)$");
const catalogRemoveRequest=new RegExp("^(?:(?:remove|drop|rm|get rid of) "+catalogEditReference+"|take "+catalogEditReference+" off)$");
const earningsOptions={
  ces0500000003:"Average hourly earnings",
  ces0500000011:"Average weekly earnings",
  leu0252881500q:"Median weekly earnings",
  ahetpi:"Hourly earnings, production and nonsupervisory workers",
  real_ces0500000003:"Real average hourly earnings",
  real_ces0500000011:"Real average weekly earnings",
  leu0252881600q:"Real median weekly earnings",
  real_ahetpi:"Real hourly earnings, production and nonsupervisory workers",
};
// A catalog shortcut can drop the date suffix while replacing a name with an ID.
const explicitChartDates=/\b(?:(?:since|between|from|through|until) +(?:[a-z]+ +)?\d{4}|(?:last|past) +\d+ +(?:years?|yrs?|months?))\b/i;
function contextualAddition(input) {
  if (!chartGenie || explicitChartDates.test(input)) return null;
  input=normalizeCatalogEdit(input);
  const label=followupLabel(input);
  const earnings=label?.match(/^(?:(?:another|different|more|one more|additional) )(?:(hourly|weekly) )?earnings(?: (?:series|measure|line|indicator))?$/);
  if (earnings) {
    const available=new Set(data.series.map(series=>series.id));
    const candidates=Object.keys(earningsOptions).filter(id=>available.has(id) && !selected.includes(id) &&
      (!earnings[1] || earningsOptions[id].toLowerCase().includes(earnings[1])));
    if (candidates.length)
      return {action:"catalogSeriesChoice",reason:"Which earnings series would you like to add?",candidates,
        choiceLabels:earningsOptions,addToChart:true};
  }
  if (!selected.length) return null;
  const edit=recentCatalogEdit(input);
  if (edit) return edit;
  const fragment=input.trim().replace(/[?.!]+$/,"");
  const bare=!label && /weight|wtd|<|≥|>=|below|under|at least|negative|deflation|or higher|or more/i.test(fragment);
  if (!label && !bare) return null;
  let ids=breadthFollowup(label || fragment,selected);
  if (!label && !ids) return null;
  if (!ids) {
    const catalog=chartFollowupCatalog();
    const groups=[...new Set(selected.map(id=>catalog.byGroup.get(id)).filter(Boolean))];
    ids=catalogEditMatches(label,groups,catalog);
    // A specific default such as the Fed balance sheet takes precedence over
    // a partial match on a group label attached to a different series.
    const preferred=ids.length===1 && commandDefaults().get(commandSeriesKey(label));
    if (preferred && !catalog.names.has(catalogFollowupKey(label)) &&
        data.series.some(item=>item.id===preferred)) ids=[preferred];
  }
  if (!ids?.length) return null;
  return ids.length===1 ? {action:"select",series:"["+ids[0]+"]",addToChart:true} :
    {action:"catalogSeriesChoice",reason:"Which measure would you like to add?",candidates:ids,addToChart:true};
}


const seriesLabelObjects=/(?:(?:the|a|my|our|all|all the) )?(?:(?:series|variable|line|bar|dataset|trace|indicator) )?(?:names?|labels?)/;
const seriesLabelMarks=/(?:(?:the|each|every|all|all the|both) )?(?:series|variables?|lines?|bars?|datasets?|traces?|indicators?)/;
const seriesLabelPosition=/(?:(?:right |directly )?(?:on|onto|inside|within) (?:(?:the|this|my) )?(?:current )?(?:chart|plot|graph)|(?:right )?(?:next to|beside|alongside|by) (?:the |their |its |each )?(?:lines?|bars?|series|traces?|endpoints?)|at (?:the |their |each )?(?:ends?|endpoints?)|directly|in[- ]?line)/;
const seriesLabelPlacementRequest=new RegExp(
  "^(?:(?:show|put|place|display|print|write|add|move|attach|draw|give me|i (?:want|need)) )?(?:"+
  seriesLabelObjects.source+"|(?:the )?(?:names?|labels?) (?:for|of) "+seriesLabelMarks.source+
  ") "+seriesLabelPosition.source+"(?: (?:instead|rather than in the legend|instead of (?:the )?legend))?$"
);
const seriesLabelMarkRequest=new RegExp(
  "^(?:label|name|annotate|tag) "+seriesLabelMarks.source+"(?: "+seriesLabelPosition.source+"| with (?:its|their) (?:own )?names?)?$"
);

function directSeriesLabelRequest(input) {
  if (/;|\band then\b/i.test(input)) return null;
  const text=input.toLowerCase().trim().replace(/\s+/g," ").replace(/[?.!]+$/,"")
    .replace(/^(?:(?:please|pls|plz|kindly|can (?:you|u)|could (?:you|u)|would you|will you|now|also) +)+/,"")
    .replace(/(?:,? (?:please|pls|plz|thanks|thx|for me))+$/,"")
    .replace(/\b(lable|lables|labesl|serise|seires|vairable|chrat|grpha|lablel)\b/g,word=>({
      lable:"label",lables:"labels",labesl:"labels",serise:"series",seires:"series",
      vairable:"variable",chrat:"chart",grpha:"graph",lablel:"label",
    })[word]);
  if (/^(?:show|restore|bring back|use|turn on) (?:the )?(?:chart )?legend(?: again)?$/.test(text)) return "legend";
  if (/^(?:(?:enable|use|show|add|turn on) )?(?:direct|in[- ]?line|on[- ]chart|end(?:point)?)[- ](?:series )?labels?$/.test(text)) return "direct";
  if (seriesLabelPlacementRequest.test(text) || seriesLabelMarkRequest.test(text)) return "direct";
  const subject=/\b(?:(?:series|variable|line|bar|dataset) (?:names?|labels?)|(?:each|every|all(?: the)?) (?:series|variable|lines?|bars?|datasets?))\b/;
  const placement=/\b(?:next to|beside|alongside|by each|on (?:the |each )?(?:chart|plot|graph|lines?|bars?)|at (?:the |each )?(?:end|endpoint)|in place of (?:the )?legend|instead of (?:the )?legend|without (?:a |the )?legend|directly|inline)\b/;
  const verb=/\b(?:label|name|show|put|place|write|display|print|annotate|add|draw|move|replace|use|attach|mark)\b/;
  if (subject.test(text) && placement.test(text) && verb.test(text)) return "direct";
  if (/^replace (?:the )?legend with (?:direct |inline |on[- ]chart )?(?:series|variable|line|bar) (?:names|labels)$/.test(text)) return "direct";
  return null;
}
const axisTitleName=String.raw`(?:(?:left|right)(?:[- ]hand)?(?:[ -]y)?[ -]|(?:primary|secondary|vertical|horizontal)[ -]|[xy][ -]?)?axis(?: [xy])?`;
const axisTitleFontTarget=String.raw`(?:${axisTitleName} (?:label|title)|(?:label|title) (?:on|of|for) (?:the )?${axisTitleName})`;
const axisTitleFontMeasure=String.raw`(?:font(?: size)?|(?:font )?size|text size)`;
const axisTitleFontRequest=new RegExp(
  String.raw`^(increase|enlarge|raise|decrease|reduce|shrink|lower|change|set|reset) (?:the )?(?:${axisTitleFontMeasure} (?:of|for|on) (?:the )?(${axisTitleFontTarget})|(${axisTitleFontTarget}) ${axisTitleFontMeasure})(?: (to|by) (-?\d+)(?: *px| pixels?)?)?$`, "i");
const axisTitleFontAdjective=new RegExp(
  String.raw`^make (?:the )?(${axisTitleFontTarget}) (bigger|larger|smaller)$`, "i");
function chartAxisFontRequest(input) {
  const text=input.trim().toLowerCase().replace(/^(?:(?:please|pls|plz|(?:can|could|would) (?:you|u)) +)+/,"")
    .replace(/[?.!]+$/,"").replace(/,? please$/,"").replace(/[–—]/g,"-").replace(/\s+/g," ");
  const match=axisTitleFontRequest.exec(text), adjective=axisTitleFontAdjective.exec(text);
  if (!match && !adjective) return null;
  const target=match?.[2] || match?.[3] || adjective[1];
  const key=/\b(?:right|secondary)\b/.test(target) ? "right" :
    /\b(?:x[ -]?axis|axis x|horizontal)\b/.test(target) ? "x" : "y";
  const verb=match?.[1] || adjective[2];
  const direction=/^(?:decrease|reduce|shrink|lower|smaller)$/.test(verb) ? -1 : 1;
  const value=match?.[5]===undefined ? undefined : Number(match[5]);
  return {action:"axisTitleFont",key,reset:verb==="reset",size:match?.[4]==="to" ? value : undefined,
    step:["set","change"].includes(verb) && value===undefined ? undefined : direction*(value ?? 2)};
}
function setAxisTitleFont(command) {
  const {key,reset,size,step}=command;
  const axis=key==="x" ? chart?.scales.x : Object.values(chart?.scales || {}).find(scale=>scale.axis==="y" &&
    scale.options.display!==false && scale.options.position===(key==="right" ? "right" : "left"));
  const label=key==="x" ? "X-axis label" : key==="right" ? "Right Y-axis label" : "Y-axis label";
  if (!axis?.options.title?.display || treasuryCurveQuery || recessionQuery)
    return {error:"There is no "+label.toLowerCase()+" on this chart.",keepChart:true};
  if (!reset && size===undefined && step===undefined)
    return {error:"Give a font size, such as 18 px.",keepChart:true};
  const before=captureChartEdit();
  const current=chartText.axisTitleSizes?.[key] ?? axis.options.title.font?.size ?? 12;
  const next=Math.max(10,Math.min(32,size ?? current+step));
  const sizes=chartText.axisTitleSizes ||= {};
  if (reset) delete sizes[key];
  else sizes[key]=next;
  draw();
  rememberViewPreferences();
  rememberChartEdit(before);
  return {message:reset ? label+" returned to its default size." : label+" font size is "+next+" px."};
}
function setAxisTickFont(command) {
  const view=scatterView ? "scatter" : briefingView ? "briefing" : null;
  const axis=command.key==="x" ? chart?.scales.x : Object.values(chart?.scales || {}).find(scale=>
    scale.axis==="y" && scale.options.display!==false && scale.position===(command.key==="right"?"right":"left"));
  if(!axis)return {error:"Plot a series on that axis first.",keepChart:true};
  if(!Number.isFinite(command.size))return {error:"Give a font size, such as 16 px.",keepChart:true};
  const before=captureChartEdit(),size=Math.max(10,Math.min(28,command.size));
  if(!view && command.key==="x")chartText.dateLabelSize=size;
  else (chartText.valueLabelSizes ||= {})[view ? view+":"+axis.id : axis.id]=size;
  draw();rememberViewPreferences();rememberChartEdit(before);
  return {message:"Set the axis numbers to "+size+" px.",keepChart:true};
}
function scaleAxisRange(command) {
  const side=command.axis==="right"?"right":"left";
  const axes=Object.values(chart?.scales || {}).filter(s=>s.axis==="y" && s.options.display!==false && s.position===side);
  if(axes.length!==1)return {error:"Choose the left or right axis with one visible scale.",clarification:true,keepChart:true};
  if(!Number.isFinite(command.factor) || command.factor<=0)return {error:"Choose a range change that leaves a positive width.",keepChart:true};
  const axis=axes[0],center=(axis.min+axis.max)/2,half=(axis.max-axis.min)*command.factor/2;
  return setChartYAxisBounds({action:"yAxisBounds",axis:command.axis,min:center-half,max:center+half});
}

const gridlineObject="(?:(?:all (?:of )?)?(?:the )?(?:(?:both )?horizontal and vertical |background |plot |chart )?grid(?:s|[- ]?l(?:ines?|iens?))?)";
const hideGridlineRequest=new RegExp("^(?:"+
  "(?:remove|hide|turn off|disable|erase|drop|clear|delete|get rid of|take out|switch off|ditch|lose|kill|strip out|suppress|no|without|i don['’]t want) "+gridlineObject+
  "|(?:turn|switch) "+gridlineObject+" off|make "+gridlineObject+" disappear)$","i");
const showGridlineRequest=new RegExp("^(?:"+
  "(?:show|restore|turn on|enable|add|bring back|put back|switch on|re-enable|reinstate|return|redraw|redisplay|unhide|display|draw|include|i want) "+gridlineObject+
  "|(?:turn|switch) "+gridlineObject+" on|make "+gridlineObject+" visible(?: again)?)$","i");
function chartGridlineRequest(input) {
  const text=input.trim().replace(/\s+/g," ")
    .replace(/^(?:(?:now|please|pls|plz|kindly|(?:can|could|would) (?:you|u)) )+/i,"")
    .replace(/[?.!]+$/,"").replace(/,? (?:please|pls|plz)$/i,"")
    .replace(/ (?:from|on|in) (?:the |this |my |our )?(?:current )?(?:chart|graph|plot|scatter(?: plot)?)$/i,"");
  const hideText=text.replace(/(?:,? (?:but )?keep| except(?: for)?) (?:the )?(?:(?:zero|0)[- ](?:line|axis)|y\s*=\s*0)$/i,"");
  if (hideGridlineRequest.test(hideText) || /^(?:grid|grid ?lines) off$/i.test(hideText)) return {action:"chartGridlines",hidden:true};
  if (showGridlineRequest.test(text.replace(/ again$/i,"")) || /^(?:grid|grid ?lines) (?:on|back)$/i.test(text)) return {action:"chartGridlines",hidden:false};
  return null;
}
function setChartGridlines(hidden) {
  const secondary=treasuryCurveQuery ? treasuryCurveChart : recessionQuery ? recessionChart : null;
  if (!secondary && !chart?.data.datasets.length) return {error:"Open a chart to change its gridlines.",keepChart:true};
  const before=captureChartEdit();
  if (hidden) chartText.hideGridlines=true;
  else delete chartText.hideGridlines;
  if (secondary) secondary.update("none");
  else draw();
  rememberViewPreferences();
  rememberChartEdit(before);
  return {message:hidden ? "Removed chart gridlines." : "Restored chart gridlines.",keepChart:true};
}

function setSeriesLabelMode(mode) {
  if (briefingView || scatterView || treasuryCurveQuery || recessionQuery || !chart?.data.datasets.length)
    return {error:"Open a time-series line or bar chart to change its series labels.",keepChart:true};
  const before=captureChartEdit();
  if (mode==="direct") chartText.seriesLabels="direct";
  else delete chartText.seriesLabels;
  draw();
  rememberChartEdit(before);
  return {message:mode==="direct" ? "Labeled each series directly on the chart." : "Restored the legend."};
}
function catalogTopicPeriod(window, through) {
  if (!window || !through) return {};
  if (window.months) return {months:window.months};
  if (window.since) return {period:[window.since,through]};
  if ("calendarYear" in window) {
    const year=window.calendarYear || new Date().getFullYear()-Number(window.previousYear);
    return {period:[year+"-01",year+"-12"]};
  }
  const year=Number(through.slice(0,4));
  if (window.fall) {
    const fallYear=year-Number(through.slice(5)<"09");
    const end=fallYear+"-11";
    return {period:[fallYear+"-09",through<end ? through : end]};
  }
  const period=yr=>ChartCommands.bounds([window.month+" "+yr,window.month+" "+yr]);
  const current=period(window.year || year);
  return {period:window.year || !current || current[0]<=through ? current : period(year-1)};
}
function shorthandGDPGrowth(input) {
  const text=input.trim().replace(/[.!?]+$/,"")
    .replace(/^(?:please )?(?:show(?: me)?|plot|chart|graph|give me) /i,"").toLowerCase();
  const gdp="(?:(real|nominal) )?(?:gdp|gross domestic product)";
  const annual="(?:(?:quarterly|q[ /-]?q) )?annuali[sz]ed";
  const growth="(?:growth|change)(?: rate)?";
  const match=text.match(new RegExp("^(?:"+gdp+" (?:"+annual+"(?: "+growth+")?|"+growth+" "+annual+")|"+
    annual+" "+gdp+"(?: "+growth+")?)$"));
  return match ? {action:"range",series:match.includes("nominal")?"[nominal_gdp]":"[real_gdp]",rate:"three"} : null;
}
function quickChartGrowth(input) {
  let phrase=input.toLowerCase().replace(/[–—-]/g," ").replace(/[^a-z/ ]+/g," ")
    .replace(/\s*\/\s*/g,"/").replace(/\s+/g," ").trim();
  phrase=phrase.replace(/^(?:(?:please|pls|plz|can you|could you|would you|now|okay|ok|just) )+/, "")
    .replace(/(?: (?:please|pls|plz|instead|now|this time|on this chart|for this chart|for the current chart|for all series|for the contributions|for these series))+$/, "");
  const transition=phrase.match(/^(?:(?:switch|change|convert|move|go) )?from (.+?) to (.+)$/);
  if (transition && quickChartGrowth(transition[1])) return quickChartGrowth(transition[2]);
  const objects="(?:this chart|the current chart|the chart|this|it|them|everything|all series|the series|(?:the )?(?:growth )?rate|(?:the )?contributions|the bars)";
  const switchVerb="(?:switch|change|convert|set|adjust|update|flip|move|turn|transform)";
  const introduction=new RegExp("^(?:"+switchVerb+" (?:"+objects+" )?(?:to|into|over to)|"+
    "(?:(?:make|do|render|show|plot|display) "+objects+"(?: (?:as|in))?|put "+objects+" in)|"+
    "show me|use|take|show|plot|display|do|give me|make) ");
  phrase=phrase.replace(introduction,"");
  phrase=phrase.replace(/^(?:the |a )/, "").replace(/(?<!annual) (?:growth(?: rates?)?|percent(?:age)? changes?|rates?|numbers|figures)$/, "");
  const nonAnnual=/\b(?:not annuali[sz]ed|non annuali[sz]ed|unannuali[sz]ed|without annuali[sz](?:ing|ation)|nonannual(?:i[sz]ed)?|unannual(?:i[sz]ed)?|no annuali[sz](?:ation|ing)|non ann|not ann|no ann|actual|plain|simple|raw)\b/;
  const annual=/\b(?:annuali[sz](?:ed|e)|annua[l]?i[sz]d|annua[l]?l?zi[sz]ed|annualised|annlzd|ann|saar|at (?:an|the) annual rate)\b/;
  const raw=nonAnnual.test(phrase), annualized=!raw && annual.test(phrase);
  phrase=phrase.replace(nonAnnual," ").replace(annual," ").replace(/\s+/g," ").trim()
    .replace(/ (?:growth(?: rates?)?|percent(?:age)? changes?|rates?|numbers|figures)$/, "");
  if (/^(?:q\/?q|qoq|q on q|q over q|qtr\/?qtr|quarter\/quarter|quarter (?:over|on|to) quarter|quarterly|qtrly|quaterly|qarterly|quartrly)$/.test(phrase))
    return {action:"quickChartGrowth",rate:annualized?"quarterAnnualized":"quarter"};
  if (/^(?:m\/?m|mom|m on m|m over m|mo\/?mo|month\/month|month (?:over|on|to) month|monthly|mthly|montly|monthy)$/.test(phrase))
    return {action:"quickChartGrowth",rate:annualized?"annualized":"monthly"};
  return null;
}
async function setGrowthAnnualization(annualize) {
  const lines=chartAnalysis.filter(line=>!["reference","benchmark"].includes(line.kind));
  if (!lines.length) return switchChartGrowth(quarterlyChart() ? (annualize?"quarterAnnualized":"quarter") : (annualize?"annualized":"monthly"));
  if (selected.length || lines.some(line=>line.kind!=="periodGrowth" || line.window===undefined))
    return {error:"Which growth window should be annualized?",clarification:true,keepChart:true,
      suggestions:["Show 12-month change annualized","Show 3-month change annualized"]};
  const updates=chartAnalysis.map(line=>lines.includes(line) ? {...line,annualize,
    label:line.sourceLabel+" · "+growthWindowLabel(line)+(annualize?" ann. % change":" % change")} : line);
  if(updates.some(line=>line.kind==="periodGrowth" && !periodGrowthValues(line)?.values.some(Number.isFinite)))
    return {error:"This growth rate cannot be calculated from the published levels.",keepChart:true};
  chartAnalysis.splice(0,chartAnalysis.length,...updates);draw();renderSources();
  return {message:annualize?"Annualized the current growth windows.":"Showing the current growth windows without annualization.",keepChart:true};
}
async function switchChartGrowth(rate) {
  const ids=[...selected],snapshot=data;
  const quarterly=isQuarterGrowthRate(rate);
  const growth=quarterly ? "quarter" : "month";
  const annualize=rate==="quarterAnnualized" || rate==="annualized";
  const calculateGrowth=()=>takePeriodGrowth({growth,...(annualize ? {window:1,frequency:growth,annualize} : {})});
  if (!ids.length && chartAnalysis.some(isBasketLine) && !scatterView && !briefingView && !treasuryCurveQuery && !recessionQuery) {
    const updates=chartAnalysis.map(entry=>{
      if (!isBasketLine(entry) && entry.kind!=="exclusionEffect" && entry.kind!=="inflationOriginal") return entry;
      const next={...(entry.basketInput || entry),exclusionRate:quarterly?"three":rate,
        quickQuarterly:quarterly,quarterUnannualized:rate==="quarter"};
      return entry.basketInput ? {...entry,basketInput:next} : next;
    });
    const start=$("start").value,end=$("end").value;
    const sourceIds=chartInputIds();
    const items=snapshot.series.filter(item=>sourceIds.includes(item.id));
    if (updates.some((entry,index)=>{
      if (entry===chartAnalysis[index]) return false;
      const result=deriveChartValues(entry,items,"series");
      return !result?.values.some((value,i)=>Number.isFinite(value) && result.input.dates[i]>=start && result.input.dates[i]<=end);
    })) return {error:"The adjusted basket does not offer this rate in the selected date range.",keepChart:true};
    chartAnalysis.splice(0,chartAnalysis.length,...updates);
    draw();renderSources();
    return {message:quarterly ? "Showing the adjusted basket at quarter-end using three-month changes"+(rate==="quarterAnnualized"?" at an annual rate.":".") :
      "Showing the adjusted basket using "+(rate==="annualized"?"annualized ":"")+"month-over-month changes."};
  }
  if (briefingView || scatterView || treasuryCurveQuery || recessionQuery || (!ids.length && !chartAnalysis.length))
    return {error:"Choose a time-series chart with published levels or contribution rates.",keepChart:true};
  if (!ids.length) return calculateGrowth();
  const items=ids.map(id=>snapshot.series.find(item=>item.id===id));
  if (!quarterly && items.some(item=>item.frequency==="Quarterly"))
    return quarterlyFrequencyNotice(items);
  if (rate==="quarter") {
    const referenceIds=items.filter(contributionScope).map(item=>contributionTotalId(contributionScope(item)));
    try {await DashboardData.ensure(snapshot,[...new Set(referenceIds)].filter(id=>snapshot.series.some(item=>item.id===id)));}
    catch {return {error:"Could not load the growth totals needed to convert contributions.",keepChart:true};}
    if (data!==snapshot || selected.join()!==ids.join()) return {error:"The chart changed while loading the data. Try again.",keepChart:true};
  }
  const range=$("start").value,end=$("end").value;
  const available=items.filter(item=>quarterly
    ? quarterGrowthValues(item,rate,ids).some((value,i)=>Number.isFinite(value) && data.dates[i]>=range && data.dates[i]<=end)
    : commandRateChoice(item,rate,false));
  // A native rate on just one series must not leave its neighbors in levels.
  if (!quarterly && !items.some(contributionScope) &&
      (available.length!==items.length || chartAnalysis.some(line=>line.kind==="periodGrowth")))
    return calculateGrowth();
  if (!available.length) return items.some(contributionScope)
    ? {error:"The plotted contributions do not offer this growth rate in the selected date range.",keepChart:true}
    : calculateGrowth();
  if (available.length!==items.length && items.some(contributionScope))
    return {error:"That growth rate is unavailable for the full contribution chart.",keepChart:true};
  for(const item of available) chartRates[item.id]=rate;
  if (!quarterly) for(const item of items) {
    if (isQuarterGrowthRate(chartRates[item.id]) && !available.includes(item)) delete chartRates[item.id];
  }
  draw();renderSources();
  const label={quarter:"quarter-over-quarter growth",quarterAnnualized:"annualized quarter-over-quarter growth",
    monthly:"month-over-month growth",annualized:"annualized month-over-month growth"}[rate];
  const quarterEnd=quarterly && available.some(item=>item.frequency==="Monthly" && contributionScope(item));
  return {message:"Showing "+label+"."+(quarterEnd?" Inflation contributions use three-month changes ending at each quarter-end.":"")+
    (available.length<items.length?" Some series do not offer that rate.":"")};
}
function contributionFollowup(input,parsed) {
  if (!data || parsed?.action==="contributions" ||
      /^(?:please\s+)?(?:unstack|stack|reorder|remove|hide|change|label|rename|color|format)\b/i.test(input.trim())) return null;
  if (parsed && !["range","catalogQuestion","select","briefingChart"].includes(parsed.action)) return null;
  const type=/\b(?:as|in) (?:separate )?lines?\b/i.test(input) ? "line" : undefined;
  const plotted=briefingView ? [] : chartSeries();
  const baskets=briefingView ? [] : chartAnalysis.filter(isBasketLine);
  const aggregateScope={real_gdp:"gdp",nominal_gdp:"gdp",cpi:"cpiHeadline",core_cpi:"cpiCore",
    headline:"headline",core:"core",goods:"goods",services:"services",pce_nonhousing_services:"supercore"};
  const inputIds=new Set(briefingView ? [] :
    chartAnalysis.filter(item=>!isBasketLine(item) && item.kind!=="exclusionEffect").flatMap(item=>item.ids));
  const inputs=[...plotted,...data.series.filter(item=>inputIds.has(item.id) && !plotted.includes(item))];
  const scopes=new Set(inputs.map(item=>contributionScope(item) || aggregateScope[item.id] ||
    (item.family==="CPI" || item.measure_type==="cpi_detail" ? "cpiHeadline" :
     item.family==="PCE" || item.detail_kind==="price" ? "headline" : null)).filter(Boolean));
  const displayRate=$("rate").value;
  for (const item of plotted) {
    const pce=publishedPceExclusions[item.id], cpi=CpiBasket.official.has(item.id);
    const exclusionRate=selectedSeriesRate(item,displayRate);
    if (pce || cpi) baskets.push({kind:pce?"pceExclusion":"cpiExclusion",ids:[item.id],
      label:legendSeriesName(item),basketBasis:pce?.[0],exclusionOfficialId:Boolean(pce),
      exclusionRate:horizons.includes(exclusionRate)?exclusionRate:"year"});
  }
  if (baskets.length===1) return {action:"exclusionEffect",source:baskets[0],type};
  const briefing=briefingView?.command;
  if (briefing?.family) scopes.add(briefing.family==="cpi" ?
    (briefing.only==="core" || briefing.kind==="components" ? "cpiCore" : "cpiHeadline") :
    briefing.only==="core" || briefing.kind==="components" ? "core" : "headline");
  if (baskets.length || scopes.size!==1) return {action:"clarifyContributionScope"};
  const [target]=scopes;
  const rate=plotted.length===1 ? selectedSeriesRate(plotted[0],displayRate) : undefined;
  const supported=contributionBreakdowns[target]?.rates || horizons;
  return {action:"contributions",target,type,allSubcategories:true,
    ...(target!=="gdp" && supported.includes(rate) ? {rate} : {}),
    ...(briefingView ? {} : {period:parsed?.period || [$("start").value,$("end").value]})};
}
function catalogTopicCommand(input, parsed) {
  if (typeof ChartTopicRequests==="undefined" || !data) return null;
  const request=!/\[[\w-]+\]/.test(input) && ChartTopicRequests.match(input);
  if (!request) return null;
  if (parsed?.action==="demographics" && parsed.groups?.length) return parsed;
  if (request.ids[0]==="@market") {
    if (parsed===undefined) return parsed;
    const index=data.series.find(item=>item.id==="SP500");
    return {...(parsed?.action==="stockIndex" ? parsed : {action:"stockIndex",indexes:["SP500"],add:request.add}),
      ...catalogTopicPeriod(request.period,index?.through)};
  }
  const items=data.series.filter(item=>request.ids.includes(item.id));
  if (!items.length) return null;
  if (request.base)
    return {action:"anchoredPath",kind:"cumulativeGrowth",series:"[cpi]",base:request.base,addToChart:request.add};
  const choiceKey="catalog:"+input.toLowerCase();
  if (request.compare && items.length===2 && !request.add) {
    const [first,second]=request.ids;
    const through=items.map(item=>item.through).sort().at(-1);
    return {action:"compare",series:"["+first+"]",other:"["+second+"]",...catalogTopicPeriod(request.period,through)};
  }
  const picked=items.find(item=>item.id===commandChoiceOverrides?.get(choiceKey));
  const question=request.question || (request.compare && request.add ? "Which employment flow would you like to add?" : undefined);
  if (question && !picked && (items.length>1 || request.ids.length===1))
    return {action:"catalogSeriesChoice",candidates:request.ids.filter(id=>items.some(item=>item.id===id)),
      reason:question,addToChart:request.add};
  const item=picked || items[0];
  const window=item.projection_range ? {period:item.projection_range}
    : item.historical_start && !request.period && !request.add ? {period:[item.historical_start,item.through]}
    : request.period?.month && ["Annual","Quarterly"].includes(item.frequency)
      ? {period:[(request.period.year || item.through.slice(0,4))+"-01",
                 (request.period.year || item.through.slice(0,4))+"-12"]}
      : catalogTopicPeriod(request.period,item.through);
  return {action:request.add ? "select" : "range",series:"["+item.id+"]",rate:request.rate,
    ...window};
}
// Resolve literal chart operands before treating words inside their names as operators.
function resolveCatalogComparison(input,parsed,resolve=name=>findCommandSeries(name,data.series)) {
  if (!data || parsed?.action==="comparePriceBasis" ||
      parsed?.action==="basketOrComparison" || parsed?.action==="scatterPlot") return null;
  const compare=parsed?.action==="compare";
  const stock=parsed?.action==="stockIndex";
  const exactName=/^(?:(?:non)?marketable debt held by the public|real personal consumption expenditures|pce price index|shelter inflation)$/i;
  if (stock && (parsed.indexes.includes("NASDAQ100") || parsed.indexes.length>1)) return null;
  let phrase=input.trim().replace(/[?.!]+$/,"").replace(/\s+/g," ");
  if (/^(?:add|include|overlay|remove|change|label|normalize|residualize|scatter|take|shade|set|make)\b/i.test(phrase))
    return null;
  phrase=phrase.replace(/^(?:(?:please|can you|could you|could u|would you) )*(?:(?:show|shwo|plot|graph|chart|display)(?: me)?|quick chart|pull up|give me(?: a chart (?:of|showing))?|i want to see|compare) /i,"");
  const trailing=phrase.match(/ (?:since ((?:[a-z]{3,9} )?\d{4}(?:-\d{2})?)|(?:(?:over|for) (?:the )?)?(?:last|past) (\d+) (months?|years?))$/i);
  const period=trailing?.[1] ? {period:[trailing[1],null]} : trailing?.[2] ?
    {months:Number(trailing[2])*(trailing[3].toLowerCase().startsWith("year")?12:1)} : {};
  if (trailing) phrase=phrase.slice(0,trailing.index);
  const comparisonSeparator=/ (?:v\.?|vs\.?|versus|verssu|verus|against|alongside) /i;
  const sides=phrase.split(comparisonSeparator);
  const education=/\bless than (?:a )?high school\b/i;
  const resolveOperand=side=>{
    if (/^(?:u\.?s\.?|national) unemployment rate$/i.test(side)) return resolve("unemployment rate");
    if (/^real personal consumption expenditures$/i.test(side)) return resolve("[real_pce]");
    const hit=resolve(side);
    if (hit?.series || !education.test(side)) return hit;
    const name=side.match(/^(labor force participation(?: rate)?|lfpr|lfp|unemployment rate|employment[ -]to[ -]population ratio|epop)(?: of| for)?(?: people| workers| adults)?(?: with)? less than (?:a )?high school(?: diploma| education)?$/i)?.[1]?.toLowerCase();
    if (!name) return hit;
    const measure=name.includes("unemployment") ? "unemployment" :
      name.startsWith("employment") || name==="epop" ? "employment_ratio" : "participation";
    const series=data.series.find(item=>item.education_group==="less than high school" && item.education_measure===measure);
    return series ? {series} : hit;
  };
  if (sides.length===1 && parsed?.action==="namedGap" && education.test(phrase)) {
    const item=resolveOperand(phrase);
    return item?.series ? {action:"range",series:"["+item.series.id+"]",...period} : null;
  }
  if (sides.length!==2 || sides.some(side=>!side)) return null;
  const existingPair=compare || stock && parsed.macro?.length;
  const splitInsideName=compare && [parsed.series,parsed.other].some(side=>side && comparisonSeparator.test(side));
  if (existingPair && !sides.some(side=>exactName.test(side)) &&
      !splitInsideName && !(compare && /^give me /i.test(parsed.series))) return null;
  const hits=sides.map(resolveOperand);
  const [first,second]=hits.map(hit=>hit?.series);
  if (!first || !second) {
    if (existingPair) return null;
    const stockSide=stock && hits.findIndex(hit=>parsed.indexes.includes(hit?.series?.id));
    if (stockSide===0 || stockSide===1) {
      const operands=sides.map((label,index)=>({label,series:index===stockSide ?
        "["+hits[index].series.id+"]" : label}));
      return {action:"compare",comparisonOperands:operands,...period};
    }
    if (hits.every(hit=>hit?.series || hit?.candidates?.length))
      return {action:"compare",comparisonOperands:sides.map(series=>({label:series,series})),...period};
    return null;
  }
  const pair=[first,second];
  const indexes=pair.filter(item=>item.stock_closes || stock && parsed.indexes.includes(item.id));
  if (indexes.some(item=>item.id==="NASDAQ100")) return null;
  if (indexes.length)
    return {action:"stockIndex",indexes:indexes.map(item=>item.id),
      macro:pair.filter(item=>!indexes.includes(item)).map(item=>item.id),...period};
  const operands=pair.map((item,index)=>hits[index].rate ? sides[index] : "["+item.id+"]");
  return {action:"compare",series:operands[0],other:operands[1],...period};
}
// A request the grammar cannot place gets a second reading in analyst wording (assets/chart-analyst-requests.js).
let analystIndex, analystIndexSource, analystNames=new Map();
let analystBuild;
function analystSeriesIndex(keepGoing) {
  if (typeof ChartAnalystRequests==="undefined" || typeof chartGenie==="undefined" || !chartGenie || !data) return null;
  if (!commandCatalog(keepGoing)) return null;
  if (analystIndexSource!==data.series) {
    if (analystBuild?.source!==data.series) {
      analystBuild={source:data.series,steps:buildAnalystIndex()};
    }
    let step;
    do {
      step=analystBuild.steps.next();
      if (!step.done && keepGoing && !keepGoing()) return null;
    } while (!step.done);
    analystIndex=step.value;
    analystIndexSource=data.series;
    analystBuild=undefined;
  }
  return analystIndex;
}
function* buildAnalystIndex() {
    analystNames=new Map(commandCatalogEntries.map(({item,aliases})=>
      [item.id,[item.name,item.provider_name,...aliases].filter(name=>typeof name==="string")]));
    const rank=item=>item.measure_type==="pce_detail" ? 4 : item.measure_type==="cpi_detail" ? 3 :
      ["Education","Labor demographics"].includes(item.dashboardOrigin) ? 2 : 1;
    return yield* ChartAnalystRequests.createIndex(commandCatalogEntries
      .filter(({item})=>!item.quantity_index && !item.projection_vintage)
      .map(({item,aliases})=>({id:item.id,names:aliases.filter(name=>typeof name==="string"),rank:rank(item)})),true);
}
function analystRestatements(input,namedOnly) {
  if (!input?.trim() || !analystSeriesIndex()) return [];
  const lookup=(name,relax)=>{
    const named=analystIndex.named(name);
    if (named || namedOnly) return named;
    const found=/\[|\b(?:vs\.?|versus|against)\b/i.test(name) ? {} : findCommandSeries(name,data.series);
    return found.series && !found.rate ? found.series.id : analystIndex.find(name,relax);
  };
  return ChartAnalystRequests.restate(input,lookup,analystIndex.correct);
}
// Readings that must come first: a name that itself contains "and" or "to" is one series, not a comparison,
// and "quick look at" a specific series asks for that series.
function analystDirectRequest(input) {
  if (!input?.trim() || !analystSeriesIndex()) return null;
  const addition=input.match(/^\s*(?:(?:please|now|then|also) +)*(?:add|throw in|include|overlay) (GDP|real goods spending)[.!?]*$/i);
  if (addition) return /^gdp$/i.test(addition[1]) ? "add [real_gdp]" : "add [real_goods]";
  // A known name can itself contain "versus", as in the published unemployment gap.
  if (/\b(?:versus|vs\.?)\s/i.test(input)) {
    const [single]=ChartAnalystRequests.restate(input,name=>analystIndex.curated(name),analystIndex.correct,true);
    if (single) return single;
  }
  if (/^(?:(?:plot|show|chart) )?6[ -]month treasury bill(?: yield)?[.!?]*$/i.test(input.trim())) return "show [treasury_6m]";
  // Two named series "on the same chart" ask for a chart of those two, not additions to what is plotted.
  if (/^\s*(?:(?:please|pls|plz|can you|could you) )*put .+ on (?:the same|one|a single) (?:chart|plot|graph|axis)\b/i.test(input)) {
    const [pair]=analystRestatements(input);
    return /^show \[[\w-]+\] vs \[[\w-]+\]/.test(pair || "") ? pair : null;
  }
  // "Now add X" is still an addition to the chart.
  const added=input.match(/^\s*(?:now|then|next|also|and|ok(?:ay)?|so),? +((?:add|overlay|include|throw in|toss in|tack on|layer (?:in|on)|superimpose|append|plus) .+)$/i);
  if (added) return added[1].replace(/^(\S+(?: in| on)?) the /i,"$1 ");
  // A misspelling that hides a whole-subject rule is read as the corrected request.
  if (typeof ChartTopicRequests!=="undefined" && !ChartTopicRequests.match(input)) {
    const spelled=analystIndex.correct(input);
    if (spelled!==input && ChartTopicRequests.match(spelled)) return spelled;
  }
  // Taking a line off the chart: the name is matched against what is plotted, never the whole catalog.
  if (/^\s*(?:(?:please|pls|now|then|ok(?:ay)?),? +)*(?:remove|drop|delete|hide|lose|take|get rid of|strip out|pull out|ditch|kill)\b/i.test(input) && selected.length>1) {
    const plotted=data.series.filter(item=>selected.includes(item.id));
    const [removal]=ChartAnalystRequests.restate(input,name=>{
      const found=/\[/.test(name) ? {} : findCommandSeries(name,plotted);
      const id=found.series?.id || analystIndex.find(name);
      return selected.includes(id) ? id : undefined;
    },analystIndex.correct);
    if (/^remove \[/.test(removal || "")) return removal;
  }
  const quick=input.match(/^\s*(?:(?:please|pls|plz) )?(?:(?:take |have |give me )?a )?quick (?:look|peek) at (.+?)[?.!]*\s*$/i);
  if (!quick && !/\S (?:and|to|with|&) \S/i.test(input)) return null;
  const [request]=quick ? analystRestatements("show "+quick[1]).filter(text=>/^show \[[\w-]+\]$/.test(text)) :
    ChartAnalystRequests.restate(input,name=>analystIndex.curated(name),null,true);
  return request && !(quick && /^show \[(?:headline|core|cpi|core_cpi)\]/.test(request)) ? request : null;
}
// A near match that names a different concept (CPI for PPI, median for mean, imports for exports) is not an
// answer: take the series analysts mean by that name, or ask, rather than show the wrong one.
function sameConceptSeries(text,items,found) {
  if (!found?.series || /\[[\w-]+\]/.test(text) || !analystSeriesIndex()) return found;
  const names=item=>analystNames.get(item.id) || [item.name];
  const asked=ChartAnalystRequests.conflict(text,names(found.series));
  if (!asked) return found;
  const fits=item=>item && ChartAnalystRequests.mentions(asked,names(item)) && !ChartAnalystRequests.conflict(text,names(item));
  const key="same-concept:"+text.trim().toLowerCase();
  const pick=id=>id && items.find(item=>item.id===id);
  const meant=pick(commandChoiceOverrides?.get(key)) || [analystIndex.find(text)].map(pick).find(fits);
  if (meant) return {...found,series:meant};
  const candidates=analystIndex.closest(text).map(pick).filter(fits);
  return candidates.length ? {error:"Which series?",candidates,choiceKey:key,choiceLabels:candidates.map(legendSeriesName)} :
    {error:"Series not found here: "+text.trim()+"."};
}
// When nothing reads a request, offer the series whose names come closest instead of stopping at an error.
const closestChoiceKey=input=>"closest-series:"+input.trim().toLowerCase();
function analystGap(input) {
  if (!input?.trim() || !analystSeriesIndex()) return null;
  input=input.replace(/\s+\((?:monthly|quarterly|annual|annually|yearly|weekly|daily)\)/gi,"");
  const lookup=(name,relax)=>{
    const named=analystIndex.named(name);
    if (named) return named;
    const found=/\[|\b(?:vs\.?|versus|against)\b/i.test(name) ? {} : findCommandSeries(name,data.series);
    return found.series && !found.rate ? found.series.id : analystIndex.find(name,relax);
  };
  return ChartAnalystRequests.gap(input,lookup);
}
function closestSeriesChoices(input,outcome,matches) {
  if (!/^(?:Series not found here: |I didn’t recognize that request\.|For “[^”]*”: Series not found here: )/.test(outcome.error || "")) return null;
  const gap=analystGap(input);
  if (!gap) return null;
  const items=matches ? null : new Map(commandCatalogEntries.map(({item})=>[item.id,item]));
  const candidates=matches || analystIndex.closest(gap.name).map(id=>items.get(id)).filter(Boolean);
  const labels=candidates.map(legendSeriesName);
  return candidates.length ? {error:"I couldn’t find “"+gap.name+"”. Did you mean one of these?",candidates,
    choiceKey:closestChoiceKey(input),choiceLabels:candidates.map((item,index)=>
      labels.filter(label=>label===labels[index]).length>1
        ? labels[index]+" · "+(item.unit?.replaceAll("_"," ") || item.code || item.id) : labels[index]),keepChart:Boolean(matches) || outcome.keepChart,
    suggestions:outcome.suggestions} : null;
}
async function semanticSeriesChoices(input,outcome) {
  if (!outcome?.error || outcome.choiceKey ||
      !/^(?:Series not found here: |I didn’t recognize that request\.)/.test(outcome.error) ||
      /\b(?:ism|forecast|nowcast|projection|target|scatter|trend|compare|minus|versus|vs|add|remove)\b/i.test(input)) return null;
  const gap=analystGap(input);
  if (!gap || !/^show \[candidate\](?:$| (?!vs\b))/.test(gap.make("candidate"))) return null;
  try {
    const {relatedSeries}=await import("./assets/series-semantic-search.mjs?v="+chartCommandParserVersion);
    const ranked=await relatedSeries(gap.name,commandCatalogEntries,ChartAnalystRequests.aliases);
    const cutoff=Math.max(0.73,(ranked[0]?.score || 0)-0.13);
    const options=ranked.filter(({score})=>score>=cutoff).slice(0,5).map(({item})=>item);
    const candidates=commandChoiceReducer(options,gap.name).slice(0,3);
    return closestSeriesChoices(input,outcome,candidates);
  } catch {return null;}
}
// Optional last resort, off while this address is empty: a language model restates a request the rules
// cannot read. Turning it on sends that request's text to the model-fallback Worker in chart-genie-engine.
const chartGenieRestateURL="";
async function modelRestatement(input) {
  if (!chartGenieRestateURL || navigator.globalPrivacyControl || navigator.doNotTrack==="1") return null;
  try {if (localStorage.getItem("skipgc")==="t") return null;} catch {}
  try {
    const reply=await fetch(chartGenieRestateURL,{method:"POST",credentials:"omit",referrerPolicy:"no-referrer",
      signal:AbortSignal.timeout(12000),headers:{"Content-Type":"application/json"},
      body:JSON.stringify({text:input.slice(0,600),plotted:selected.filter(id=>/^[a-z0-9_-]{1,90}$/i.test(id)).slice(0,8)})});
    const command=reply.ok && (await reply.json()).command;
    return typeof command==="string" && /^(?:show|add|remove) \[[\w-]+\][\w\[\] -]*$/.test(command) ? command : null;
  } catch { return null; }
}
// A first reading can succeed while leaving part of the request out: one of two compared series dropped,
// two series turned into their difference, or only the dates applied. The analyst reading names what was asked.
function analystFullerReading(input,outcome) {
  if (typeof selected==="undefined" || !chartGenie || !analystSeriesIndex()) return null;
  const message=outcome.message || "";
  // An edit of the current chart ("keep the last 4 years", "just 3 yrs") names no series.
  const edit=/^\s*(?:keep|just|only|make|zoom|limit|narrow|restrict|change|set|extend|shorten|go|now|then|and|ok(?:ay)?|show (?:me )?(?:just |only )?(?:the )?(?:last|past|since|from))\b/i.test(input);
  const datesOnly=!edit && /^Showing (?:\d{4}-\d\d to \d{4}-\d\d|\d{4}[–-]\d{4})\.$/.test(message);
  const paired=/\S +(?:and|vs\.?|versus|against|with|to|alongside|&) +\S/i.test(input);
  if (!datesOnly && !paired) return null;
  const named=text=>[...(text || "").matchAll(/\[([\w-]+)\]/g)].map(match=>match[1]);
  // Two names analysts use for exactly one series each, where the chart shows only one of them.
  const [certain]=ChartAnalystRequests.restate(input,name=>analystIndex.curated(name),analystIndex.correct);
  if (/^show \[[\w-]+\] vs \[[\w-]+\]/.test(certain || "") && selected.length===2 &&
      named(certain).filter(id=>selected.includes(id)).length===1) return certain;
  const [request]=analystRestatements(input);
  const ids=named(request);
  if (!/^show \[/.test(request || "")) return null;
  if (ids.length===1) {
    // Only a name that means exactly one series may replace a chart whose dates were just changed.
    const [sure]=datesOnly ? analystRestatements(input,true) : [];
    return sure===request && !selected.includes(ids[0]) ? request : null;
  }
  if (ids.length!==2) return null;
  const difference=!selected.length && / − /.test(message) && !/\b(?:minus|less|spread|gap|differen\w*|subtract\w*|net of|over)\b|\S-\s|\s-\S/i.test(input);
  const dropped=selected.length===1 && ids.includes(selected[0]);
  return difference || dropped ? request : null;
}
// Resolve catalog metadata before dates, units or frequency words become chart edits.
let qualifiedNameSource, qualifiedNames, qualifiedTypos, qualifiedBuild;
// Index every catalog name by its reading key. The first request needs the
// whole index; before that it is built in idle moments, a batch at a time.
// Expects commandCatalog() to have run for the current data.
function buildQualifiedNames(keepGoing) {
  if (qualifiedNameSource===data.series) return true;
  if (qualifiedBuild?.source!==data.series)
    qualifiedBuild={source:data.series,names:new Map(),aliasKeys:new Map(),at:0,
      entries:commandCatalogEntries.filter(({item})=>!item.quantity_index && !item.projection_vintage)};
  const build=qualifiedBuild;
  for(;build.at<build.entries.length;build.at++) {
    if (keepGoing && !keepGoing()) return false;
    const {item,aliases}=build.entries[build.at];
    for(const alias of [item.name,item.provider_name,item.code,...aliases,...[item.name,item.provider_name,item.code,...aliases].filter(Boolean).map(name=>item.group+": "+name)]) {
      if(typeof alias!=="string") continue;
      // Many series share a name, so each distinct name is keyed once.
      let key=build.aliasKeys.get(alias);
      if(key===undefined) build.aliasKeys.set(alias,key=catalogReadKey(alias));
      const old=build.names.get(key);
      if(!old) build.names.set(key,new Set([item.id]));
      else old.add(item.id);
    }
  }
  qualifiedNameSource=build.source; qualifiedNames=build.names; qualifiedBuild=undefined;
  return true;
}
// Advance the request indexes for the current data while more() allows.
// True once they are complete, or when they cannot be built ahead of a request.
function chartRequestIndexesReady(more) {
  if (!data) return true;
  if (!commandCatalog(more)) return !commandBuild;
  if (typeof ChartAnalystRequests==="undefined") return true;
  if (!analystSeriesIndex(more)) return !analystBuild;
  return buildQualifiedNames(more);
}
// Finish any index the request needs in short slices, so a request made while
// the indexes are still being built (after startup or a data refresh) keeps the
// page responsive. The request then reads the completed indexes as before.
async function prepareChartRequests() {
  if (!chartGenie) return;
  try {
    for (;;) {
      const end=performance.now()+12;
      if (chartRequestIndexesReady(()=>performance.now()<end)) return;
      await new Promise(resolve=>setTimeout(resolve));
    }
  } catch (error) {
    // The request's own lookup reports any failure as before.
    console.warn("Search index preparation deferred to the request",error);
  }
}
// After the first chart is up, and again after each data refresh, use idle time
// to load the request parser and build the name index, so a request does not
// wait for them.
let chartRequestWarmup=false, chartParserWarm=false, presetLoading=false;
function warmChartRequests() {
  if (!chartGenie || typeof requestIdleCallback!=="function" || chartRequestWarmup) return;
  if (!chartParserWarm) {chartParserWarm=true;parserCall("warm").catch(()=>{});}
  chartRequestWarmup=true;
  const schedule=()=>typeof scheduler!=="undefined" && scheduler.postTask
    ? scheduler.postTask(()=>step(),{priority:"background"})
    : requestIdleCallback(step,{timeout:250});
  function step(deadline) {
    if (presetLoading) {setTimeout(schedule,80);return;}
    // Idle deadlines may be long on a still page. Bound each slice independently.
    const end=performance.now()+Math.min(6,Math.max(1,(deadline?.timeRemaining() ?? 7)-1));
    let done=true;
    try {done=chartRequestIndexesReady(()=>performance.now()<end);}
    catch (error) {console.warn("Search index warmup deferred until the next request",error);}
    if (done) chartRequestWarmup=false;
    else schedule();
  }
  schedule();
}
function catalogReadKey(value) {
  value=value.replace(/\bmthly\b|\bby month\b/gi,"monthly")
    .replace(/\bages? (\d+) to (\d+)\b/gi,"ages $1–$2");
  value=ChartAnalystRequests.unqualified(value)
    .replace(/\bnodnurable\b/gi,"nondurable").replace(/\bserivces\b/gi,"services")
    .replace(/(\d+)mo\b/gi,"$1-month");
  value=value.replace(/\bage (\d+) and older\b/gi,"age $1+");
  value=value.replace(/(?:,? (?:in|for) U\.?S\.? city average,? all urban consumers)(?:,? (?:SA|NSA|seasonally adjusted|not seasonally adjusted))?$/i,"")
    .replace(/,? +(?:SA|NSA)$/i,"").replace(/\bpecrentile\b/gi,"percentile");
  return commandSeriesKey(value).replace(/\bfor\b/g," ").replace(/\s+/g," ").trim();
}
function qualifiedCatalogCommand(input) {
  // Published quantity codes identify the series before fuzzy catalog matching
  // can mistake an RA quantity index for the similarly named RX dollar series.
  if (!/\b(?:label|title|rename|name|call)\b/i.test(input)) {
    commandCatalog();
    // A BEA hierarchy separator can distinguish two otherwise identical catalog keys.
    // Only accept a unique, complete label before punctuation is stripped.
    if (/\bBEA quantity index\s*·\s*(?:annual|quarterly|monthly)[.!?]?$/i.test(input)) {
      const label=input.trim().replace(/^(?:show|chart|plot|graph)(?: me)?\s+/i,"")
        .replace(/[.!?]$/,"").toLowerCase();
      const matches=quantityCommandEntries.filter(({item})=>item.name.toLowerCase()===label);
      if (matches.length===1) return {action:"range",series:"["+matches[0].item.id+"]",catalogExact:true};
    }
    const edits=[];
    const frequencies={monthly:"monthly",mthly:"monthly",quarterly:"quarterly",qtrly:"quarterly",annual:"annual",yearly:"annual"};
    for(const match of input.matchAll(/\b[a-z][a-z0-9]{3,}\b/gi)) {
      if(!quantityCommandCodes.has(match[0].toLowerCase()))continue;
      const before=input.slice(0,match.index).match(/\b(monthly|mthly|quarterly|qtrly|annual|yearly)\s+$/i);
      const after=input.slice(match.index+match[0].length).match(/^\s+(monthly|mthly|quarterly|qtrly|annual|yearly)\b(?=\s*(?:$|[.!?,;]|\b(?:since|from|through|between|vs|versus|against)\b))/i);
      const frequency=frequencies[(before?.[1] || after?.[1] || "").toLowerCase()];
      let candidates=quantityCommandEntries.map(entry=>entry.item).filter(item=>item.code.toLowerCase()===match[0].toLowerCase() &&
        (!frequency || item.frequency.toLowerCase()===frequency));
      const picked=candidates.find(item=>item.id===commandChoiceOverrides?.get(match[0].toLowerCase()));
      if(typeof commandChoiceReducer==="function")candidates=commandChoiceReducer(candidates,frequency || match[0]);
      const item=picked || (candidates.length===1 && candidates[0]);
      if(item)edits.push({start:before ? match.index-before[0].length : match.index,
        end:match.index+match[0].length+(after?.[0].length || 0),id:item.id});
    }
    if(edits.length) {
      let rewritten=input;
      for(const edit of edits.reverse())rewritten=rewritten.slice(0,edit.start)+"["+edit.id+"]"+rewritten.slice(edit.end);
      return rewritten;
    }
  }
  if(/^(?:(?:can|could|would) (?:u|you) |please |help me |i need |i want to see |give me |quick chart of )*(?:(?:show|plot|chart|find|draw|graph|display|track) )?(?:the )?(?:u\.?s\.? )?trade (?:balance|deficit) (?:ex|excluding|less|without) (?:nonmonetary )?gold[.!?]*$/i.test(input.trim()))
    return {action:"range",series:"[trade_balance_ex_gold]",catalogExact:true};
  if(typeof ChartTopicRequests!=="undefined" && ChartTopicRequests.match(input)) return null;
  if(/\btrade balance\b/i.test(input) && !/\b(?:as reported|measured in)\b/i.test(input)) return null;
  if(explicitChartDates.test(input) || /\b(?:since|between)\b/i.test(input)) return null;
  if (!/\b(?:CBO|OMB)\b/i.test(input)) {
    const breadth=input.match(/\b(cpi|pce) categories\s*(≥\s*[34]%|<\s*0%) inflation/i);
    if(breadth && /\b(?:equal|expenditure) weight/i.test(input) && !/\b(?:vs|versus|against|add|remove)\b/i.test(input)) {
      const weight=/expenditure weight/i.test(input) ? "weighted" : "raw";
      const tail= breadth[2].includes("<") ? "lt0" : breadth[2].includes("4") ? "ge4" : "ge3";
      return "show ["+breadth[1].toLowerCase()+"_breadth_"+weight+"_"+tail+"]";
    }
    let text=input.replace(/^(?:(?:can|could|would) (?:u|you) |please |help me |i need |i want to see |give me |let me see |quick chart of |looking for |pull up )*/i,"")
      .replace(/^(?:visualize|display|track|draw|show|plot|chart|find|graph)(?: me)? /i,"")
      .replace(/^(?:the )?data catalog: */i,"")
      // "From" can be part of an economic series name. Keep the rest of the
      // request, including a comparison or growth rate, in those cases.
      .replace(/ +(?:as reported in|as reported by|from(?! +(?:current production|home)\b)|measured in) +.+$/i,"").trim();
    text=text.replace(/\bjob vacancies\b/gi,"Job Openings").replace(/^Indeed wages /i,"Indeed Wage Tracker: ")
      .replace(/\bmthly\b|\bby month\b/gi,"monthly");
    if (typeof ChartAnalystRequests!=="undefined") {
      for(let n=0;n<3;n++) text=ChartAnalystRequests.unqualified(text);
    }
    text=text.replace(/(?:,? (?:in|for) U\.?S\.? city average,? all urban consumers)(?:,? (?:SA|NSA|seasonally adjusted|not seasonally adjusted))?$/i,"")
      .replace(/ +without inflation adjustment$/i,"").replace(/,? +(?:SA|NSA)$/i,"").trim();
    text=text.replace(/ \(CPI Detail\)$/i,"");
    text=text.replace(/^(?:household|consumer) spending: (.+) \((nominal|real)\)$/i,(_,name,basis)=>basis+" Personal Consumption Expenditures: "+name);
    const suffix=text.match(/ \(([^)]+)\)$/);
    if(suffix && data.series.some(item=>item.group?.toLowerCase()===suffix[1].toLowerCase() || item.dashboardOrigin?.toLowerCase()===suffix[1].toLowerCase()))
      text=text.slice(0,-suffix[0].length).trim();
    if (!/^(?:add|remove|drop|change|compare|overlay|include|replace|switch|make|take)\b/i.test(text)) {
      const curated=analystSeriesIndex()?.curated(text);
      if(curated && !/(?:CPI Detail|PCE Detail|Chart Genie|data catalog|as reported|measured in|\b(?:NSA|SA)\b|seasonally adjusted|\((?:(?:real|nominal|price) )?(?:PCE|CPI)\))/i.test(input) && data.series.some(s=>s.id===curated)) return "show ["+curated+"]";
      commandCatalog();
      buildQualifiedNames();
      let ids=qualifiedNames.get(catalogReadKey(text));
      if(!ids) {
        if(!qualifiedTypos || qualifiedTypos.source!==data.series) {
          const words=new Set([...qualifiedNames.keys()].flatMap(k=>k.split(" ")));
          const variants=new Map();
          for(const word of words) {
            if(!/^[a-z]{4,}$/.test(word)) continue;
            for(let i=0;i<word.length-1;i++) {
              const typo=word.slice(0,i)+word[i+1]+word[i]+word.slice(i+2);
              if(words.has(typo)) continue;
              variants.set(typo,variants.has(typo) && variants.get(typo)!==word ? null : word);
            }
          }
          qualifiedTypos={source:data.series,variants};
        }
        const corrected=catalogReadKey(text).split(" ").map(w=>qualifiedTypos.variants.get(w) || w).join(" ");
        ids=qualifiedNames.get(corrected);
      }
      const origin=input.match(/\b(CPI Detail|PCE Detail|Labor demographics|Education)\b/i)?.[1];
      if(ids?.size>1) {
        // Source/frequency wording must not erase an explicit adjustment choice.
        const wantsNSA=/\bNSA\b|not seasonally adjusted/i.test(input);
        const wantsSA=!wantsNSA && /\bSA\b|seasonally adjusted/i.test(input);
        const items=[...ids].map(id=>data.series.find(s=>s.id===id)).filter(Boolean);
        if(/\b(?:monthly|mthly|by month)\b/i.test(input) && items.some(s=>/3.month average/i.test(s.name))) {
          const monthly=items.filter(s=>/\(monthly\)/i.test(s.name));
          if(monthly.length===1) ids=new Set([monthly[0].id]);
        }
        const isNSA=s=>/\bNSA\b|not seasonally adjusted/i.test(s.name);
        const filtered=items.filter(s=>wantsNSA ? isNSA(s) : wantsSA ? !isNSA(s) : true);
        if((wantsNSA || wantsSA) && filtered.length) ids=new Set(filtered.map(s=>s.id));
        else if(!wantsNSA && !wantsSA && new Set(items.map(s=>commandSeriesKey(s.name.replace(/\s*\(NSA\)/gi,"")))).size===1) {
          const adjusted=items.filter(s=>!isNSA(s));
          if(adjusted.length===1) ids=new Set([adjusted[0].id]);
        }
      }
      if(ids && origin) {
        const filtered=[...ids].filter(id=>data.series.some(s=>s.id===id && s.dashboardOrigin?.toLowerCase()===origin.toLowerCase()));
        if(filtered.length) ids=new Set(filtered);
      }
      if(ids?.size>1 && !origin) {
        const native=[...ids].filter(id=>data.series.some(s=>s.id===id && !s.dashboardOrigin));
        if(native.length===1) ids=new Set(native);
      }
      if(ids?.size>1 && typeof commandChoiceReducer==="function")
        ids=new Set(commandChoiceReducer([...ids].map(id=>data.series.find(s=>s.id===id)).filter(Boolean),input).map(s=>s.id));
      if(ids?.size===1) return "show ["+[...ids][0]+"]";
      if(ids?.size>1 && !/[(:]|\b(?:from|as reported|measured in)\b/i.test(input)) return null;
      if(ids?.size>1 && text.split(/\s+/).length>=4)
        return {action:"catalogSeriesChoice",candidates:[...ids],reason:"Which series did you mean?",addToChart:false};
    }
  }

  if (/\b(?:CBO|OMB|congressional budget office|office of management and budget)\b/i.test(input)) return null;
  const quantity=/\b(?:quantity|quatnity|volume) index(?:es)?\b/i.test(input);
  const code=/\b(?=[a-z0-9]*\d)[a-z][a-z0-9]{4,}\b/i.test(input) && /\b(?:BEA|Bureau of Economic Analysis|Fixed assets|GDP by industry)\b/i.test(input);
  const units=/\s+(?:measured in (?:percent(?:age points)?|(?:usd )?(?:millions|billions|trillions)(?: of (?:current |chained )?(?:\(?\d{4}\)? )?dollars)?(?:,? saar)?|index(?: \([^)]*\))?)|in usd (?:millions|billions|trillions)(?: saar)?|(?:in )?index \([^()]*=\s*100\))\s*$/i;
  if (!quantity && !code && !units.test(input)) return null;
  const plain=input.replace(units,"").trim();
  const request=plain.replace(/^(?:quick chart of|give me|let me see|looking for|pull up|i want to see) /i,"")
    .replace(/^(?:(?:can|could|would) (?:u|you) |please |help me |i need )?(?:(?:visualize|display|track|draw|show|plot|chart|find|graph)(?: me)? )?/i,"");
  if (/^(?:add|remove|drop|change|compare|overlay|include|replace|switch)\b/i.test(request)) return plain;
  if (!quantity && !code) return "show "+request;
  if (/\b(?:since|between|past|last|vs|versus|against)\b/i.test(request)) return plain;
  const normalized=request.replace(/\b(?:yearly|by year)\b/ig,"annual")
    .replace(/\b(?:qtrly|by quarter)\b/ig,"quarterly").replace(/\bby month\b/ig,"monthly")
    .replace(/\bquatnity\b/ig,"quantity").replace(/\bvolume index\b/ig,"quantity index");
  const freq=normalized.match(/\b(monthly|annual|quarterly)\b/gi)?.at(-1)?.toLowerCase();
  if(quantity && !freq && !/\b(?:from|reported|measured|bea:)\b/i.test(input)) return null;
  let name=normalized.replace(/^(?:BEA(?: quantity indexes)?|Bureau of Economic Analysis):\s*/i,"")
    .replace(/ +\((?:monthly|annual|quarterly)\)$/i,"")
    .replace(/ +(?:from |as reported in |\()BEA quantity indexes\)?$/i,"")
    .replace(/ +at (?:annual|quarterly|monthly) frequency$/i,"");
  if (typeof ChartAnalystRequests!=="undefined") name=ChartAnalystRequests.unqualified(name);
  commandCatalog();
  const key=commandSeriesKey(name);
  const candidates=quantityCommandEntries.filter(({item})=>!freq || item.frequency.toLowerCase()===freq);
  const exact=candidates.filter(({item,keys})=>item.code.toLowerCase()===key || keys.includes(key));
  if (exact.length===1) return "show ["+exact[0].item.id+"]";
  // Match a reordered category and description only after accounting for the source group and frequency.
  // Require every substantive word and disallow any automatic choice between duplicate names.
  const signature=s=>commandSeriesKey(s).replace(/\b(?:bea|quantity index|for|monthly|quarterly|annual)\b/g," ")
    .trim().split(/\s+/).sort().join(" ");
  const clean=new Map();
  const matches=candidates.filter(({item})=>{
    const group=item.group || "";
    if (!clean.has(group)) {
      let subject=name.toLowerCase();
      const label=group.toLowerCase();
      if (label && subject.startsWith(label+": ")) subject=subject.slice(label.length+2);
      if (label) for (const suffix of [" from "+label," as reported in "+label," ("+label+")"])
        if (subject.endsWith(suffix)) subject=subject.slice(0,-suffix.length);
      clean.set(group,signature(subject));
    }
    const wanted=clean.get(group);
    return wanted && (wanted===item.code.toLowerCase() || wanted===signature(item.name));
  });
  if (matches.length===1) return "show ["+matches[0].item.id+"]";
  // If frequencies differ, keep the original subject so the industry lookup can
  // apply its quarterly default. Never select a frequency by catalog order.
  if (matches.length>1 && matches.every(({item})=>item.name===matches[0].item.name))
    return "show "+matches[0].item.name;
  if (!quantity) return plain;
  return "show "+(freq==="monthly" ? "monthly " : "")+name;
}
// A range the chart chose by itself (projection horizons, the overlap of two short series) belongs to that chart.
let automaticRange=null;
function setAutomaticDateRange(period) {
  const held=automaticRange && $("start").value===automaticRange.start && $("end").value===automaticRange.end;
  const previous=held ? automaticRange.previous : {start:$("start").value,end:$("end").value,followLatest:$("end").value===latest(),
    years:document.querySelector('[data-years][aria-pressed="true"]')?.dataset.years || null};
  const range=setCommandDateRange(period);
  if (range) automaticRange={start:range[0],end:range[1],previous};
  return range;
}
// A new chart requested without dates does not inherit an end date or an automatic range left by the previous chart.
function releaseInheritedDateRange(input,outcome,before) {
  if (!outcome || outcome.error || outcome.keepDateRange || scatterView || !chart?.data.datasets.length) return;
  if (/\b(?:19|20)\d{2}\b|\b(?:last|past|since|from|through|thru|until|till|during|before|after|ytd|to date|recent|history|years?|months?|quarters?|weeks?|decades?|recessions?|covid|pandemic|crisis|range|period|dates?)\b/i.test(input)) return;
  const plotted=[...selected,...chartAnalysis.flatMap(entry=>entry.ids)];
  if (!plotted.length || !before.plotted.length || plotted.some(id=>before.plotted.includes(id))) return;
  const start=$("start").value,end=$("end").value;
  const automatic=before.automatic && automaticRange===before.automatic &&
    before.start===before.automatic.start && before.end===before.automatic.end;
  if (automatic && start===before.start) {
    const {previous}=automaticRange;
    automaticRange=null;
    if (previous.years) return setRange(previous.years);
    if (setCommandDateRange([previous.start,previous.followLatest ? latest() : previous.end])) draw();
    return;
  }
  if (start===before.start && end===before.end && before.end!==before.latest && end<latest()) {
    $("end").value=latest();
    draw();
  }
}
// A pre-trend has a fixed estimation window and a longer display window.
function preTrendRequest(input) {
  // Keep ordinary trends, detrending, forecasts and trend bar charts separate.
  if (!/\b(?:pre[- ]?(?:tr|pan|cov)|trend|pace)/i.test(input)) return null;
  let text=input.toLowerCase().replace(/[–—−]/g,"-").replace(/["“”]/g,"").replace(/[’'](?=\d{2}\b)/g,"")
    .replace(/\s+/g," ").trim().replace(/[.!?]+$/,"")
    .replace(/(?:,? (?:please|pls|plz))$/,"")
    .replace(/\bgoing forwards?\b/g,"forward")
    .replace(/^(?:(?:can|could|would) (?:you|u) |please |pls |now |but[,]? )+/,"")
    .replace(/\bplto\b/g,"plot").replace(/\bshwo\b/g,"show").replace(/\bproejct\b/g,"project")
    .replace(/\bpre[ -]?(?:trnd|tredn|tre nd|treand|trned|trent|tred|trand|trend)(?=line\b|\b)/g,"pre-trend");
  const pandemic=/\bpre[ -]?(?:pandemic|covid(?:-19)?)[ -]trend/.test(text);
  const relative=/\b(?:relative to|compared (?:with|to)|versus|vs\.?|against|alongside|in relation to|next to|with)\b/.test(text);
  const cumulative=/\b(?:cum(?:ulative(?:ly)?)?|cumul|cummulative)\b/.test(text);
  const explicit=pandemic || /\bpre-trend(?:line)?\b/.test(text) ||
    (relative && /\btrend(?:line)?\b/.test(text) && (cumulative || /\d{4}/.test(text)));
  const pace=/\bkept growing at (?:the |its )?.+ pace\b/.test(text);
  const projected=/\b(?:extend(?:ed)?|project(?:ed)?|extrapolate[ds]?|carried|continue[ds]?)\b/.test(text) ||
    (/\b(?:carry|roll|run|push)\b/.test(text) && /\b(?:forward|through|to|out)\b/.test(text)) ||
    /\bstayed on (?:the |its )?/.test(text);
  if (!explicit && !pace && !(projected && /\btrend(?:line)?\b/.test(text) && /\d{2}/.test(text))) return null;
  if (/\b(?:detrend|trend bar|time trend controls?)\b/.test(text)) return null;
  if (/^(?:remove|delete|drop|hide|clear|take off) (?:the |that |my )?pre[ -]?(?:(?:covid|pandemic)[ -])?trend(?: ?lines?)?$/.test(text))
    return {remove:true};
  if (/^(?:remove|delete|hide|style|rename|color|label)\b/.test(text)) return null;
  const method=pace || /\b(?:log[ -]?linear|exponential|compound growth)\b/.test(text) ? "exponential" :
    /\b(?:linear|straight[ -]line)\b/.test(text) ? "linear" : null;
  const date=String.raw`(?:\d{4}(?:-\d{2}|[ -]?q[1-4])?|q[1-4] \d{4}|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* \d{4})`;
  // "Since 2020" anchors the comparison. It is not a date in the fitting sample.
  let base;
  if (cumulative || pandemic && /\bsince\b/.test(text)) {
    const anchor=text.match(new RegExp(String.raw`\b(?:since|starting (?:in |from )?|from) *(${date})\b`));
    if (anchor) {
      base=anchor[1];
      text=text.replace(anchor[0]," ");
    }
    if (cumulative) text=text.replace(/\b(?:cumulative(?:ly)?|cummulative|cumul|cum)\b/," ")
      .replace(/\b(?:growth|changes?|increase|price growth)(?: (?:of|in|for))?\b/," ");
  }
  text=text.replace(/\b(?:relative to|in relation to|next to|compared (?:with|to))\b/g," ");
  const range=new RegExp(String.raw`\b(${date}|\d{2})\s*(?:-|:|to|through|thru|and|until)\s*(${date}|\d{2})\b`);
  const match=text.match(range);
  const period=match && ChartCommands.bounds(match.slice(1,3));
  if (!period && (match || !pandemic || /\b\d{4}\b/.test(text)))
    return {error:"Give the start and end of the fit, for example “add the 2005–2010 pre-trend”."};

  // Strip the operation on either side of the subject. Preserve words inside
  // series names, such as "in" in "output per hour in the business sector".
  text=text.replace(range," ")
    .replace(/\b(?:log[ -]?linear|exponential|compound growth|linear|straight[ -]line)\b/," ")
    .replace(/\b(?:pre[ -]?(?:(?:covid(?:-19)?|pandemic)[ -])?)?trend(?: ?line)?\b/," ")
    .replace(/\b(?:where would|what if|kept growing at|stayed on|based on|fitted to|this (?:series|line|chart)|current series)\b/g," ")
    .replace(/\b(?:out )?(?:to|through) (?:the )?(?:present|today|now|end of (?:the )?chart|latest(?: data| observation)?)\b/g," ")
    .replace(/\b(?:show me|plot me|give me|let me see|stick in|throw in|lay in|put (?:in|on)|add in)\b/g," ");
  const words=text.replace(/[,+:]/g," ").trim().split(/\s+/);
  const wrapper=/^(?:compare|show|plot|draw|chart|add|overlay|fit|include|display|graph|trace|gimme|superimpose|put|projected|project|extend|extended|extrapolate[ds]?|carry|carried|continue[ds]?|run|roll|push|out|forward|be|if|pace|the|a|an|it|its|that|this|for|on|of|to|with|including|plus|and|from|using|between|during|over|alongside|vs\.?|versus|against)$/;
  while (words.length && wrapper.test(words[0])) words.shift();
  while (words.length && wrapper.test(words.at(-1))) words.pop();
  return {period,method,series:words.join(" "),cumulative,base,pandemic};
}
function outputPerHourId(input) {
  const name=input.toLowerCase().replace(/^(?:show(?: me)?|plot|graph|chart|display) (?:the )?/,"")
    .replace(/[.:,?!]/g,"").replace(/\bbuisness\b/,"business")
    .replace(/\boutput(?:\s*\/\s*| per )(?:hr|hour)\b/,"output per hour")
    .replace(/\b(?:real|sector|of all persons|for all workers|in the|in levels?|index|worked)\b/g," ")
    .replace(/\s+/g," ").trim();
  const code={ophpbs:"productivity_business",ophnfb:"productivity_nonfarm",ophmfg:"productivity_manufacturing"};
  if (Object.hasOwn(code,name)) return code[name];
  if (!/\b(?:output per hour|productivity)\b/.test(name)) return null;
  const sector=name.replace(/output per hour|productivity/,"").trim().replace(/non[- ]farm/,"nonfarm");
  if (!sector && name==="productivity") return null;
  const map={"":"productivity_nonfarm","business":"productivity_business","nonfarm business":"productivity_nonfarm",
    "nonfarm":"productivity_nonfarm","manufacturing":"productivity_manufacturing"};
  return Object.hasOwn(map,sector) ? map[sector] : null;
}
// Reuse the ordinary least-squares fit. Extend its slope in levels or log levels.
// Later observations determine the endpoint only, never the fitted slope.
function extendPreTrend(fitted,values,log) {
  const first=fitted.findIndex(Number.isFinite),last=fitted.findLastIndex(Number.isFinite);
  if (first<0 || first===last) return;
  const slope=(log ? Math.log(fitted[last]/fitted[first]) : fitted[last]-fitted[first])/(last-first);
  const end=values.findLastIndex(Number.isFinite);
  for (let i=last+1;i<=end;i++) {
    const value=log ? fitted[last]*Math.exp(slope*(i-last)) : fitted[last]+slope*(i-last);
    if (Number.isFinite(value)) fitted[i]=value;
  }
  return slope;
}
async function showPreTrend(request,input) {
  if (!data || pendingSelection) return {error:"Wait for chart data to finish loading."};
  if (request.error) return request;
  if (request.remove) {
    const count=chartAnalysis.length;
    for (let i=count-1;i>=0;i--) if (chartAnalysis[i].preTrend) chartAnalysis.splice(i,1);
    if (count===chartAnalysis.length) return {error:"There is no pre-trend on this chart."};
    draw();renderSources();
    return {message:"Removed the pre-trend."};
  }
  if (scatterView || briefingView || treasuryCurveQuery || recessionQuery)
    return {error:"Open a time-series chart first."};
  const snapshot=data;
  const key="pretrend:"+input.toLowerCase();
  const choice=commandChoiceOverrides?.get(key);
  let target,rate;
  if (request.series) {
    const plotted=plottedStyleTargets().filter(t=>t.analysis && !["reference","benchmark","trend"].includes(t.analysis.kind));
    const derived=request.series.match(/^(?:the )?(?:detrended|detrend of) (.+)$/i);
    let matches=matchPlottedStyleTarget(request.series,plotted);
    if (derived) {
      const curated=analystSeriesIndex() && analystIndex.curated(derived[1]);
      const source=findCommandSeries(typeof curated==="string" && snapshot.series.some(s=>s.id===curated) ? "["+curated+"]" : derived[1],snapshot.series);
      if (source.error) return {...source,choiceKey:key};
      const equivalent={pce_detail_price_1:"headline",pce_detail_price_374:"core",cpi_detail_sa0:"cpi",cpi_detail_sa0l1e:"core_cpi"};
      const logical=id=>equivalent[id] || id;
      const specific=/\b(?:sa|nsa|seasonally|unadjusted|adjusted)\b/i.test(derived[1]);
      matches=plotted.filter(t=>t.analysis.kind==="detrend" && t.analysis.ids.some(id=>specific ? id===source.series.id : logical(id)===logical(source.series.id)));
    }
    if(matches.length) {
      const candidates=matches.map((t,i)=>({id:"derived-"+i,name:t.label}));
      target=matches.length===1 ? matches[0] : matches[candidates.findIndex(c=>c.id===choice)];
      if(!target)return {error:"Which plotted series should get the pre-trend?",choiceKey:key,candidates};
    }
    if(!target) {
    const payrolls=/^(?:(?:total |nonfarm |non-farm |us )*(?:payrolls?|payroll employment|employment|jobs))$/.test(request.series);
    const id=choice || (payrolls ? "payems" : outputPerHourId(request.series));
    const match=findCommandSeries(id ? "["+id+"]" : request.series,snapshot.series);
    if (match.error) return {...match,choiceKey:key};
    target={id:match.series.id,item:match.series};
    rate=payrolls ? "level" : match.rate;
    }
  } else {
    const targets=plottedStyleTargets().filter(t=>!["reference","benchmark","trend"].includes(t.analysis?.kind));
    if (!targets.length) return {error:"Plot a series before adding a pre-trend."};
    const candidates=targets.map((t,i)=>({id:t.id || "derived-"+i,name:t.label}));
    target=targets.length===1 ? targets[0] : targets[candidates.findIndex(c=>c.id===choice)];
    if (!target) return {error:"Which series should get the pre-trend?",choiceKey:key,candidates};
  }
  const {id,item,analysis}=target;
  if (request.cumulative || analysis?.kind==="cumulativeGrowth") {
    const base=request.base || analysis?.base;
    if (!base) return {error:"When should cumulative growth start? Try “since January 2020”."};
    if (!id && analysis?.kind!=="cumulativeGrowth") return {error:"Choose the underlying series for cumulative growth."};
    return showAnchoredPath({kind:"cumulativeGrowth",base,series:"["+(id || analysis.ids[0])+"]",preTrendFit:request});
  }
  // Named price indexes use an index path. Explicit inflation rates stay in percent.
  if (request.series && ["core","headline","cpi","core_cpi"].includes(id) &&
      !/\b(?:inflation|growth|change|rate|yoy|y\/y|mom|m\/m)\b/.test(request.series)) {
    const period=request.period || ["2012-01","2019-12"];
    return showAnchoredPath({kind:"normalizedIndex",series:"["+id+"]",base:period[0],preTrendFit:{...request,period}});
  }
  const fresh=id && (!selected.includes(id) || (selected.length>1 && /^(show|plot|compare|chart|graph|display)\b/i.test(input.trim())));
  const ids=analysis ? analysis.ids : [id];
  try {await DashboardData.ensure(snapshot,ids);}
  catch {return {error:"Could not load the series for the pre-trend."};}
  if (data!==snapshot) return {error:"The data just updated. Run the command again."};
  const quarterly=fresh ? item.frequency==="Quarterly" : quarterlyChart();
  const items=fresh ? [item] : chartSeries(chartInputIds());
  const name=analysis ? analysis.label : legendSeriesName(item);
  // Output per hour is an index. Use its level for the productivity comparison.
  if (!rate && request.series && (id?.startsWith("productivity_") ||
      (item && supportsActivityLevels(item) && !/growth|change|rate|inflation|yoy|y\/y/i.test(request.series)))) rate="level";
  if (rate && !commandRateChoice(item,rate,quarterly)) return {error:name+" does not offer that rate."};
  const displayRate=rate || (fresh ? (hasSeriesRates(item) ? "year" : "reported") : $("rate").value);
  const period=request.period || ["2012-01","2019-12"];
  const line={kind:"trend",preTrend:true,ids,period,quarterly,style:{line:"dashed",color:"#c5422d"},
    ...(analysis ? {seriesInput:structuredClone(analysis),sourceUnit:target.dataset.unit} : {})};
  const source=analysisInput({...line,quarterly},items,displayRate);
  const observed=source?.dates.filter((_,i)=>Number.isFinite(source.values[i])) || [];
  if (!observed.length) return {error:"No observations are available for this series."};
  const history=chartWindowLine(name,observed,quarterly,item?.frequency==="Annual");
  const fitWindow=resolveChartWindow(period,[history]);
  const sample=source.sample.filter(Number.isFinite);
  if (sample.length<2) return {error:"A pre-trend needs at least two observations in the fit period. "+name+
    " is available for "+chartWindowLabel(history.start,history.end,history)+".",keepChart:true,
    ...(analysis ? {clarification:true,suggestions:["Choose a pre-trend window within "+chartWindowLabel(history.start,history.end,history)]} : {})};
  line.period=fitWindow.period;
  const level=item && selectedSeriesRate(item,displayRate)==="level";
  line.trend=request.method || (level && sample.every(v=>v>0) ? "exponential" : "linear");
  if (line.trend==="exponential" && sample.some(v=>v<=0))
    return {error:"A log-linear pre-trend needs positive values. Try a linear pre-trend."};
  const existing=chartAnalysis.findIndex(x=>x.preTrend && x.ids[0]===ids[0] && x.seriesInput?.label===analysis?.label);
  if (!fresh && existing<0 && chartAnalysis.length>=5) return {error:"Remove an analysis line before adding another."};
  if (fresh) {
    const result=await showBriefingChart({broadTopics:[id],rate});
    if (result.error) return result;
  } else if (rate) chartRates[id]=rate;
  line.label=analysisLabel(line,[name],line.period);
  if (!fresh && existing>=0) chartAnalysis[existing]=line;
  else chartAnalysis.push(line);
  const end=history.end;
  const start=request.base ? commandBaseBounds(request.base,quarterly)?.[0] || line.period[0] :
    !fresh && $("start").value<line.period[0] ? $("start").value : line.period[0];
  setCommandDateRange([start,!fresh && $("end").value>end ? $("end").value : end]);
  lastChartPlot={kind:"analysis",label:line.label};
  draw();renderSources();
  const log=line.trend==="exponential";
  const fit=deriveChartValues(line,chartSeries(chartInputIds()),$("rate").value);
  const growth=log && Number.isFinite(fit?.slope) ? " ("+(100*Math.expm1(fit.slope*(quarterly?4:12))).toFixed(1)+"% per year)" : "";
  const extended=end>line.period[1] ? " and extended through "+chartDateLabel(end) : "";
  const notice=fitWindow.notice ? "Available dates are "+chartWindowLabel(history.start,history.end,history)+". " : "";
  return {message:notice+(log ? "Log-linear" : "Linear")+" pre-trend fitted over "+
    analysisPeriod(...line.period)+growth+extended+"."};
}
function ismDataUnavailable() {
  return {message:"ISM is privately owned, licensed data from the Institute for Supply Management. It is not available in Chart Genie without permission or a suitable licence.",
    links:[["ISM data terms","https://www.ismworld.org/footer/terms-of-use/"]],keepChart:true};
}
// Specific everyday descriptions (e.g. a price with more than one basket)
// can be more informative than a partial alias match. Use the broader keyword
// search only after the command interpreter could not identify a series.
async function shortSeriesRequest(input, outcome, prepared) {
  if (!input || input.length>300 || !data?.series ||
      /\b(?:omb|cbo|ism|add|remove|swap|change to|set|rename|compare|versus|vs|scatter|correlation|detrend|average of)\b/i.test(input)) return;
  const search=await import("./assets/series-search.mjs?v="+chartCommandParserVersion);
  const key="description:"+input.toLowerCase();
  const selectedId=commandChoiceOverrides?.get(key);

  const datedPrice=prepared?.action==="range" && prepared.period && prepared.series;
  const prices=outcome ? null : search.priceChoices(datedPrice || input,data.series);
  let matches=prices;
  if (outcome) {
    if (outcome.clarification || outcome.stylePrompt || outcome.completion || outcome.tradeGoldPrompt) return;
    matches=search.lookupDescription(input,data.series);
    if (!matches && outcome.choiceKey && !/couldn.t find|not found|did you mean/i.test(outcome.error)) return;
    matches ||= search.lookup(input,data.series);
  } else if (!matches && /\bbea\b/i.test(input) && /\b(?:qty|volume)\b/i.test(input)) {
    // An explicit BEA quantity search must not be reinterpreted as a
    // similarly spelled financial series.
    const results=search.lookup(input,data.series);
    if (results?.length && results.every(item=>item.quantity_index)) matches=results;
  } else if (!matches) {
    const phrase=search.subject(input);
    const id=search.everyday(phrase);
    if (id) matches=data.series.filter(item=>item.id===id && !item.unavailable);
    // "Groceries and gas" is narrower than the official core exclusion.
    // Keep the basket command available for a literal interpretation.
    if (matches?.length && (id==="core" || id==="core_cpi") && /\b(?:groceries|gas|fuel)\b/.test(phrase)) {
      const basket=id==="core" ? "PCE" : "CPI";
      if (selectedId==="custom-exclusions") {
        const food=phrase.match(/\b(groceries|food)\b/)[1];
        const energy=phrase.match(/\b(gas|fuel|energy)\b/)[1];
        const groups=basket==="CPI" ? {
          groceries:["saf11"],food:["saf1"],energy:["sa0e"],
          gas:["setb01","sehf02"],fuel:["setb01","sehe","sehf02"]
        } : {
          groceries:[73,74,75],food:[73],energy:[371],gas:[115,171],fuel:[115,117,171]
        };
        const categoryGroups=[food,energy].map(text=>({text,ids:basket==="CPI" ?
          groups[text].map(code=>"cpi_detail_"+code) : groups[text]}));
        return runChartCommandOnce("",{action:basket==="CPI" ? "cpiBasket" : "pceBasket",
          basis:"headline",exclude:food+" and "+energy,categoryGroups});
      }
      if (!selectedId) return {error:"Which categories should I exclude?",choiceKey:key,keepChart:true,
        candidates:[matches[0],{id:"custom-exclusions",name:"Custom exclusions"}],
        choiceLabels:["All food and energy (core "+basket+")","Choose individual "+basket+" categories"]};
    }
    if (id==="headline" && /\b(?:preferred|favorite)\b/.test(phrase)) {
      matches=data.series.filter(item=>item.id==="headline" || item.id==="core");
    }
  }
  if (!matches?.length) return;
  const match=matches.length===1 ? matches[0] : matches.find(item=>item.id===selectedId);
  if (match) {
    const level=prices || (outcome && search.describedLevel(input,match.id));
    return runChartCommandOnce("",{action:"range",series:"["+match.id+"]",
      ...(level ? {rate:"level"} : {}),...(prices && datedPrice ? {period:[...prepared.period]} : {})});
  }
  const frequency=matches[0].code && matches.every(item=>item.quantity_index && item.code===matches[0].code) &&
    new Set(matches.map(item=>item.frequency)).size===matches.length;
  if (frequency) return {error:"Which frequency?",choiceKey:key,candidates:matches,choiceLabels:matches.map(s=>s.name),keepChart:true};
  return {error:prices ? "Which price index?" : "Which series did you mean?",choiceKey:key,candidates:matches,
    choiceLabels:search.choiceLabels(matches),filterChoices:search.matchingIndexes,keepChart:true};
}

// Keep the chart and its editing history intact behind the calculator.
async function mountCalculator({engine,ids,request},saved) {
  const snapshot=data;
  await DashboardData.ensure(snapshot,ids);
  if (snapshot!==data) throw Error("Data just refreshed.");
  closeCalculator();
  calculatorView=engine.mount(document.querySelector(".chart-section"),snapshot,request,closeCalculator,
    {saved,onChange:rememberViewPreferences});
  rememberViewPreferences();
}
async function restoreOpenChartGenieView(saved) {
  try {
    const {briefing,treasuryCurveQuery:curve,recessionQuery:recession}=saved;
    if (briefing?.kind==="unemploymentHistogram") {
      await chicagoLaborRequest("Chicago Fed unemployment histogram "+briefing.edition+" "+briefing.date,
        {restoreStyle:true});
    } else if (["headline","components","labor","spfOutlook"].includes(briefing?.kind)) {
      await executeBriefing(briefing,await briefingModule());
    } else if (curve?.mode==="impliedPath" || ["nominal","real","both","breakeven"].includes(curve?.mode) && Array.isArray(curve.dates)) {
      await showTreasuryCurve(curve);
    } else if (typeof recession==="string" && recession.length<=600) {
      const command=await interpretChartGenie(recession);
      if (command?.action==="recessionCompare") await showRecessionComparison(command,recession);
    }
  } catch (error) {console.error("Unable to restore the open chart",error);}
  if (saved.calculator?.measure) {
    try {
      await mountCalculator({engine:await quarterlyInflationModule(),ids:quarterlyIds,
        request:{measure:"headline",target:null,annualized:true}},saved.calculator);
    } catch (error) {console.error("Unable to restore the inflation calculator",error);}
  }
}
function closeCalculator(focus=false) {
  if (!calculatorView) return;
  calculatorView.close();
  calculatorView=undefined;
  rememberViewPreferences();
  chart?.resize();
  if (focus) $("chart-command")?.focus({preventScroll:true});
}
async function calculatorRequest(input) {
  if (!chartGenie) return null;
  if (calculatorView && /^(?:back(?: to (?:the )?(?:chart|time series))?|(?:exit|close)(?: the)? (?:calculator|calibrator))[.!]?$/i.test(input.trim()))
    return {action:"closeCalculator"};
  if (/^(?:(?:open|show|launch|run) (?:the )?)?okun(?:['’]?s)?(?: law)?(?: (?:calc(?:ulator)?|calibrator|calibration))?[.!?]*$/i.test(input.trim().replace(/\s+/g," "))) {
    const engine=await import("./assets/okun.mjs?v="+chartCommandParserVersion);
    return {action:"openCalculator",request:{},engine,ids:["real_gdp","unrate","output_gap"]};
  }
  if (!/\b(?:calc(?:ulator)?|quarter(?:ly)?|qtr|qoq|q\/q)\b/i.test(input)) return null;
  const engine=await quarterlyInflationModule();
  const request=engine.parse(input);
  return request && {action:"openCalculator",request,engine,ids:quarterlyIds};
}
let commandChoiceReducer;
// Separate the quarterly series from the latest survey's forecast bars.
// Bounded economic vocabulary. Use official aggregates, never average component rates.
function economicChartRequest(input) {
  if (typeof input==="string" && /unemployment rate/i.test(input) &&
      /^(?:(?:show|plot|chart|graph) (?:me )?)?(?:the )?(?:us |national |civilian )?unemployment rate[?.!]?$/i.test(input.trim()))
    return {action:"briefingChart",broadTopics:["unrate"],type:"line"};
  if (typeof input!=="string") return;
  let q=input.toLowerCase().replace(/[‐‑–—-]/g," ").replace(/[().,?!]/g," ").replace(/\s+/g," ").trim()
    .replace(/^(?:please )?(?:i want to see|show|plot|graph|chart|compare|give)(?: me)? /,"");
  if (!/^\s*compare\b/i.test(input)) {
    if (/^(?:real )?gdp relative to (?:its )?potential(?: gdp| output)?$/.test(q))
      return {action:"briefingChart",broadTopics:["output_gap"],type:"line"};
    if (/^(?:federal )?tax (?:revenue|receipts) from (?:businesses|corporations)(?: at the federal level)?$/.test(q))
      return {action:"briefingChart",broadTopics:["federal_corporate_tax"],type:"line"};
    if (/^housing occupancy prices in (?:the )?bls price index$/.test(q))
      return {action:"briefingChart",broadTopics:["cpi_shelter"],rate:"year",type:"line"};
  }
  if (!/\b(?:cpi|pce|healthcare|health care|medical care)\b/.test(q)) return;
  const since=q.match(/ since ((?:19|20)\d\d)$/);
  if (since) q=q.slice(0,since.index);
  const leading=!since && q.match(/^([a-z]+ (?:19|20)\d{2}) /);
  const trailing=!since && !leading && q.match(/ (?:for|in) ([a-z]+ (?:19|20)\d{2})$/);
  const date=leading?.[1] || trailing?.[1];
  const monthPeriod=date && ChartCommands.bounds([date,date]);
  if (monthPeriod) q=leading ? q.slice(leading[0].length) : q.slice(0,trailing.index);
  const transformations=[
    ["year",/\b(?:year over year|yoy|12 month|year on year|annual(?= (?:inflation|(?:headline |core )?(?:cpi|pce) inflation)))\b/g],
    ["monthly",/\b(?:month over month|m\/m|mom|one month|1 month)\b/g],
    ["three",/\b3 month annualized\b/g],["six",/\b6 month annualized\b/g]
  ];
  let rate;
  for (const [name,pattern] of transformations) {
    const rest=q.replace(pattern," ");
    if (rest!==q) {
      if (rate) return;
      rate=name;q=rest;
    }
  }
  const prices=/\b(?:inflation|prices|growth|change)\b/.test(q);
  if (!prices && !rate) return;
  q=q.replace(/\b(?:excluding|excluding both|ex|less|without|net of) food and energy\b/g,"core")
    .replace(/\b(?:health care|healthcare|medical care)\b/g,"health")
    .replace(/\b(?:the|a|of|in|for|overall|all|total|combined|aggregate|inflation|prices|growth|rate|rates|change)\b/g," ")
    .replace(/\s+/g," ").trim();
  const parts=q.split(/ (?:and|vs|versus|with) /);
  if (parts.length>3 || /^(?:cpi|pce) (?:and|vs|versus|with) (?:cpi|pce) ./i.test(q)) return;
  const families=[...new Set(q.match(/\b(?:cpi|pce)\b/g))];
  const topics={headline:["headline","cpi"],core:["core","core_cpi"],health:["health","cpi_detail_sam"],
    food:["food","cpi_food"],energy:["energy","cpi_energy"],"ex shelter":[null,"cpi_ex_shelter"],
    "excluding shelter":[null,"cpi_ex_shelter"],shelter:[null,"cpi_shelter"],rent:[null,"cpi_rent"],
    housing:["housing",null],"core goods":["core_goods","cpi_core_goods"]};
  const ids=[];
  for (const part of parts) {
    const basket=part.match(/\b(?:cpi|pce)\b/g) || [];
    if (!part || basket.length>1) return;
    const topic=part.replace(/\b(?:pce|cpi)\b/,"").trim() || "headline";
    const family=basket[0] || (families.length===1 ? families[0] : !families.length && topic==="health" ? "pce" : null);
    if (!family || !Object.hasOwn(topics,topic)) return;
    const id=topics[topic][Number(family==="cpi")];
    if (!id || ids.includes(id)) return;
    ids.push(id);
  }
  // Let the explicit growth-window command keep its analysis and follow-up controls.
  if (!since && !monthPeriod && ids.length===1 && ids[0]==="cpi_shelter" && rate==="six") return;
  return {action:"briefingChart",broadTopics:ids,rate:rate||"year",type:"line",
    ...(monthPeriod?{period:monthPeriod}:since?{period:[since[1],null]}:{})};
}

// Verify the rendered datasets separately from the parser's success message.
function chartMismatch(plan,datasets,start,dateWindow,end) {
  const ids=plan.broadTopics;
  if (!ids) return;
  if (datasets.length!==ids.length) return "series";
  for (const id of ids) {
    const line=datasets.find(d=>d.seriesId===id);
    if (!line) return "series";
    if (plan.rate && line.economicRate!==plan.rate) return "rate";
    if (!line.data.some(Number.isFinite) && !dateWindow?.unavailableIds.includes(id)) return "observations";
  }
  const bounds=dateWindow?.displayed || plan.period;
  if (bounds && bounds.some((bound,i)=>bound && !(i?end:start)?.startsWith(String(bound)))) return "dates";
}

const genieMissKey="genie-regressions-v1";
// Only rewrite command language. Labels, formulas and quoted strings must survive verbatim.
function requestWording(text) {
  // "title it Labor market tightness" means the same as the quoted form.
  const titled=typeof text==="string" && text.trim().replace(/^(?:(?:now|ok|okay|please|pls|plz)[,.!]?\s+)+/i,"")
    .match(/^(?:title it|call it|name it|(?:set|change) the (?:chart )?title to)\s+([^"“”=]+?)[.!]?$/i);
  if (titled && !/^(?:font|size|bigger|smaller|bold|colou?r|left|right|cent(?:er|re)|off|nothing|blank)\b/i.test(titled[1]))
    return 'set title to "'+titled[1].trim()+'"';
  if (typeof text!=="string" || text.length>600 || /["“”=]|\b(?:title|label|rename|called|caption|annotate|named)\b/i.test(text)) return text;
  // Remove conversational wrappers before matching dates, frequencies and local chart commands.
  const normalized=text.trim().replace(/\s+/g," ").replace(/^(?:(?:now|ok|okay|alright|all right|great|thanks|thank you|please|pls|plz)[,.!]?\s+)+(?=\S)/i,"")
    .replace(/[?!]+$/,"").replace(/(?:(?:,\s*|\s+)(?:please|pls|plz))+[.]?$/i,"").trim()
    .replace(/^(?:would you mind|(?:could|can|would|will) you(?: please)?|i(?:'d| would) like you to|is it possible to)\s+(?=plot|chart|show|graph|compare|add|remove|hide|move)/i,"")
    .replace(/^show (?:me )?(?:the )?available /i,"list available ")
    .replace(/^(?:index(?:ed)?|normali[sz]ed?|rebased?) (?:it |this |them )?to (?!100\b)((?:[a-z]+ )?(?:19|20)\d\d)$/i,"index to 100 in $1")
    .replace(/\b(?:change|difference) (?:from|vs\.?|versus|over|compared (?:with|to)) (?:a|one|the (?:past|last|previous|prior)) year(?: ago| earlier)?$/i,"12 month change")
    .replace(/^(.*\b(?:vs\.?|versus|against|compared (?:with|to))\b.*)$/i,whole=>
      /\b(?:inflation|expect\w*|breakeven|spf|michigan|tips|real|forward|average|ahead|swap|bund|gilt)\b/i.test(whole) ? whole :
      // Only a bare maturity that is a whole side of the comparison ("10 year vs 2 year").
      whole.split(/(\s+(?:vs\.?|versus|against|compared (?:with|to))\s+)/i).map(side=>
        side.replace(/^((?:show |plot |chart |compare )?(?:me )?(?:the )?)(\d{1,2})[- ]?(?:year|yr)s?$/i,"$1$2-year Treasury")).join(""))
    .replace(/^(?:showing|pulling up|plotting|graphing|bring up|draw me|let me see|give me a graph of)\s+/i,"show ")
    .replace(/^(?:compair|comapre|comparre|comparing)\s+/i,"compare ")
    .replace(/^(?:plto|plt|polt|chrat|shwo)\s+/i,"plot ")
    .replace(/\b(?:inflaton|infaltion|inflaiton|infltaion|infaltionary)\b/gi,"inflation")
    .replace(/\b(?:unemployement|unemplyment|unempolyment|unemployemnt|jobless rate)\b/gi,w=>/rate/i.test(w)?"unemployment rate":"unemployment")
    .replace(/\b(?:yr[- ]on[- ]yr|y\/y|y-o-y)\b/gi,"year over year")
    .replace(/\b(?:m\/m|m-o-m)\b/gi,"month over month")
    .replace(/\b(?:cost of living index for urban consumers|consumer price index for all urban consumers)\b/gi,"CPI")
    .replace(/\b(?:personal consumption expenditures price index|pce deflator)\b/gi,"PCE")
    .replace(/\b(?:net of|stripping out|excluding both) food (?:and|&) energy\b/gi,"excluding food and energy")
    .replace(/\b(CPI|PCE) (?:price increases|price growth)\b/gi,"$1 inflation")
    .replace(/(?:,\s*|\s+)(?:and (?:after that|next)|after that|followed by|and finally|next up),?\s+(?=(?:add|plot|show|hide|remove|make|move|set|change|switch|shade|start|end|zoom)\b)/gi,"; ");
  return correctChartCommand(normalized);
}

// Only correct the command position. Never fuzzy-match a chart operand here.
function correctChartCommand(text) {
  const lead=/^((?:can you |could you |could you please )?)([a-z]+)(?=\s)/i;
  text=text.replace(lead,(whole,prefix,word)=>{
    const token=word.toLowerCase();
    for (const verb of ["show","plot","graph","chart","compare","remove","change","divide","multiply","normalize","detrend"]) {
      if (token===verb) return whole;
      if (token.replace(/(.)\1/,"$1")===verb) return prefix+verb;
      for (let i=1;i<verb.length;i++)
        if (token===verb.slice(0,i-1)+verb[i]+verb[i-1]+verb.slice(i+1)) return prefix+verb;
    }
    return whole;
  });
  // "from" fixes the order and makes a single missing, extra, swapped or wrong letter safe.
  text=text.replace(/^((?:(?:can|could) you (?:please )?)?(?:(?:show|plot|graph|chart)(?: me)? )?)([a-z]{7,9})\s+(.+?)\s+(?:from|form|frm|frmo|fom)\s+(.+)$/i,
    (whole,prefix,word,right,left)=>{
      const token=word.toLowerCase(),verb="subtract";
      let i=0;
      while (i<verb.length && token[i]===verb[i]) i++;
      const matches=token.length<verb.length ? token.slice(i)===verb.slice(i+1) :
        token.length>verb.length ? token.slice(i+1)===verb.slice(i) :
        token.slice(i+1)===verb.slice(i+1) ||
          (i+1<verb.length && token.slice(i)===verb[i+1]+verb[i]+verb.slice(i+2));
      return matches ? prefix+"subtract "+right+" from "+left : whole;
    });
  return text.replace(/(\S+)\s+(miuns|minsu|mnius|minuss|minnus|mins|minu|mnus|mimus)\s+/i,
    (whole,previous,word)=>/^mins$/i.test(word) && /\d$/.test(previous) ? whole : previous+" minus ");
}
// Refuse to guess between incompatible instructions before changing the active chart.
function chartConflict(text) {
  if (!text || /["“”=]|\b(?:title|label|rename|caption|annotate|called|name)\b/i.test(text)) return;
  const span=text.match(/\b(?:from|between)\s+((?:18|19|20)\d\d(?:-\d\d)?)\s+(?:and|to|through|until)\s+((?:18|19|20)\d\d(?:-\d\d)?)\b/i);
  if (span && (span[1].length===4?span[1]+"-01":span[1])>(span[2].length===4?span[2]+"-12":span[2]))
    return "The start date is after the end date. Which date range should I use?";
  if (!/\bor\b/i.test(text)) return;
  const q=text.toLowerCase().replace(/[‐‑–—-]/g," ").replace(/\s+/g," ");
  if (/\b(?:line|bar)(?: chart| graph)? or (?:a )?(?:bar|line)(?: chart| graph)?\b/.test(q) &&
      /\bline\b/.test(q) && /\bbar\b/.test(q)) return "Which chart type do you want? Choose a line or bar chart.";
  if (/\b(?:monthly|month over month|mom|m\/m) or (?:annual|year over year|yoy|12 month)\b|\b(?:annual|year over year|yoy|12 month) or (?:monthly|month over month|mom|m\/m)\b/.test(q))
    return "Which change do you want? Choose month over month or year over year.";
}
function economicChoice(text) {
  if (!/expectation|expected inflation|underlying|excluding food|core price|\bor\b/i.test(text)) return;
  const subject=text.trim().replace(/^(?:show|plot|chart|graph)(?: me)? (?:the )?/i,"").replace(/[.?!]$/,"");
  if (/^(?:cpi or pce|pce or cpi)(?: inflation)?$/i.test(subject))
    return {action:"catalogSeriesChoice",reason:"Which inflation measure?",candidates:["cpi","headline"],
      choiceLabels:{cpi:"CPI",headline:"PCE"}};
  if (/^spf (?:five|5)[ -]?(?:year|yr|y)(?:[ -]ahead)? (?:cpi or pce|pce or cpi)(?: inflation)? expectations?$/i.test(subject))
    return {action:"catalogSeriesChoice",reason:"Which five-year SPF measure?",candidates:["exp_spf_cpi_5","exp_spf_pce_5"],
      choiceLabels:{exp_spf_cpi_5:"SPF CPI",exp_spf_pce_5:"SPF PCE"}};
  if (/^(?:five|5)[ -]?(?:y|yr|year)s?(?: ahead)? (?:expected inflation|inflation expectations?) from a survey$/i.test(subject))
    return {action:"catalogSeriesChoice",reason:"Which five-year inflation expectation?",
      candidates:["exp_ny_5","exp_spf_cpi_5","exp_spf_pce_5"],choiceLabels:{exp_ny_5:"New York Fed",exp_spf_cpi_5:"SPF CPI",exp_spf_pce_5:"SPF PCE"}};
  if (/^(?:inflation excluding food and energy|core price growth|core inflation rate excluding food and energy|underlying inflation rate)$/i.test(subject))
    return {action:"catalogSeriesChoice",reason:"Which core inflation measure?",
      candidates:["core_cpi","core"],choiceLabels:{core_cpi:"Core CPI",core:"Core PCE"}};
}
// A known, non-sensitive reproducer is required before a failure becomes a test.
// Never assign an expected result from the chart that just failed.
function additionalRegression(request) {
  const group="Local chart regressions";
  const chart={series:["cpi"]};
  if (/^(?:hide|remove|turn off) (?:all )?grid ?lines$/.test(request))
    return {group,setup:["show [treasury_10y_2y]"],request,result:{series:["treasury_10y_2y"]},checkGridlines:"zeroOnly"};
  if (/^(?:show|restore|turn on) (?:all )?grid ?lines$/.test(request))
    return {group,setup:["show CPI","hide gridlines"],request,result:chart,checkGridlines:"restored"};
  if (/^(?:put|move) (?:the )?cpi (?:on|to) (?:the )?right axis$/.test(request))
    return {group,setup:["compare CPI and unemployment rate"],request,result:{series:["cpi","unrate"],seriesAxes:{cpi:"right"}}};
  if (/^(?:drop|remove) (?:the )?unemployment rate$/.test(request))
    return {group,setup:["compare CPI and unemployment rate"],request,result:chart};
  if (/^scatter cpi (?:vs|against) unemployment(?: rate)?$/.test(request))
    return {group,request,result:{scatterX:"unrate"}};
  const choice=economicChoice(request);
  if (choice) return {group,request,clarification:{question:choice.reason,choices:Object.values(choice.choiceLabels)}};
  const match=request.match(/^(?:show|plot|chart|graph) (?:the )?(real gdp|job openings|unemployment rate|headline cpi|core cpi|core pce|headline pce|cpi|pce)$/);
  if (match) return {group,request,result:{series:[{"real gdp":"real_gdp","job openings":"jtsjol","unemployment rate":"unrate",
    "headline cpi":"cpi","core cpi":"core_cpi","core pce":"core","headline pce":"headline",cpi:"cpi",pce:"headline"}[match[1]]]}};
}

function regressionExample(input) {
  // Only retain requests made entirely of known economic terms; discard names, numbers and free text.
  const request=input.toLowerCase().replace(/[‐‑–—-]/g," ").replace(/[().,?!]/g," ").replace(/\s+/g," ").trim();
  if (request.length>160) return;
  const conflict=chartConflict(request);
  if (conflict && /^(?:show |plot )?(?:monthly or year over year (?:cpi|pce) inflation|(?:cpi|pce) as a line or a bar chart)$/.test(request))
    return {group:"Local chart regressions",request,clarification:{question:conflict,choices:[]}};
  // Store only canonical public identifiers for exact, unique catalog requests.
  // User-defined names, arbitrary prose and the failed chart output never become an oracle.
  if (typeof data!=="undefined" && data?.series && /^(?:show |plot |chart |graph )?[a-z][a-z_0-9]{2,38}$/.test(request)) {
    const code=request.replace(/^(?:show|plot|chart|graph) /,"");
    const matches=data.series.filter(s=>s.code?.toLowerCase()===code && /^[A-Z][A-Z0-9_]{2,38}$/.test(s.code));
    if (matches.length===1 && !["cpi","pce","gdp"].includes(code))
      return {group:"Local public code regressions",request:matches[0].code,result:{series:[matches[0].id]}};
  }
  const additional=additionalRegression(request);
  if (additional) return additional;
  if (!request.split(" ").every(word=>
    /^(?:plto|polt|chrat|shwo|comapre|inflaton|infaltion|inflaiton|infltaion|unemployement|unemplyment|unempolyment|jobless|unemployment|us|national|civilian|show|plot|graph|chart|compare|me|please|a|the|i|want|to|see|all|overall|total|combined|aggregate|cpi|pce|health|care|healthcare|medical|core|headline|food|energy|goods|rent|shelter|housing|ex|excluding|without|less|inflation|expectations|rates?|growth|change|prices|year|years|annualized|over|on|month|yoy|mom|and|vs|versus|with|both|of|in|for|spf|ahead|forward|historical|history|5y5y|5y|5|1|3|6|12)$/.test(word))) return;
  const normalized=requestWording(request);
  const plan=economicChartRequest(normalized)||spfHistoryRequest(normalized);
  if (!plan?.broadTopics) return;
  const series=plan.broadTopics;
  const result={series};
  if (plan.rate) result.rates=Object.fromEntries(series.map(id=>[id,plan.rate]));
  return {group:"Local economic regressions",request,result};
}
function localRegressions() {
  try {
    const rows=JSON.parse(localStorage.getItem(genieMissKey)||"[]");
    return rows.slice(0,50).flatMap(({request,count})=>{
      const test=typeof request==="string" && regressionExample(request);
      return test && Number.isSafeInteger(count) && count>0 ? [{...test,count}] : [];
    });
  } catch {return [];}
}
function queueRegression(text) {
  const record=()=>{
    try {
      const test=regressionExample(text);
      if (!test) return;
      const rows=localRegressions(),prior=rows.find(row=>row.request===test.request);
      if (prior) prior.count++;
      else rows.unshift({...test,count:1});
      localStorage.setItem(genieMissKey,JSON.stringify(rows.sort((a,b)=>b.count-a.count).slice(0,50)));
    } catch {} // Storage is optional.
  };
  if (window.requestIdleCallback) window.requestIdleCallback(record,{timeout:2000});
  else setTimeout(record,0);
}

function spfHistoryRequest(input) {
  let q=input.toLowerCase().replace(/[‐‑–—-]/g," ").replace(/[,.?!()]/g," ").replace(/\s+/g," ").trim()
    .replace(/\bsurvey of professional forecasters\b/g,"spf")
    .replace(/\bfive\b/g,"5").replace(/\b5\s*(?:years?|yrs?|y)(?=\b|5)/g,"5y");
  const code=q.match(/^(?:(?:show|plot|chart|add) )?(cpi|pce)(5yr|05yf05)$/);
  if (code) q=(q.startsWith("add ")?"add ":"")+"spf "+code[1]+(code[2]==="5yr"?" 5y":" 5y5y");
  if (!/\bspf\b/.test(q) || !/5y/.test(q)) return null;
  const history=/\b(?:history|historical|historically|time series|over time|since|from|chart|plot|graph|line|trend)\b/.test(q);
  // A bare five-year request uses the latest survey. An explicit
  // history, series code or expectations request opens the time series.
  if (!code && !history &&
      /^(?:show(?: me)? )?(?:spf (?:5y (?:cpi|pce)|(?:cpi|pce) 5y)|(?:cpi|pce) spf 5y)(?: inflation)?$/.test(q)) return null;
  if (/\b(?:latest|current|outlook|bars?|whiskers?|spread|minus|difference|core|today)\b/.test(q) ||
      (!history && /\bforecasts?\b/.test(q))) return null;
  const cpi=/\bcpi\b/.test(q),pce=/\bpce\b/.test(q);
  if (!history && !cpi && !pce && !/\b(?:expectations?|ahead)\b/.test(q)) return null;
  const since=q.match(/\b(?:since|from) ((?:19|20)\d\d)$/);
  if (since) q=q.slice(0,since.index);
  q=q.replace(/\b5y\s*(?:forward\s*)?5y(?: forward)?\b|\b5 by 5 forward\b/g,"forward5");
  const forward=/\bforward5\b/.test(q),five=/\b5y\b/.test(q);
  if ((!five && !forward) || q.replace(/\b(?:5y|forward5|spf|cpi|pce|inflation|price|expectations?|expected|forecasts?|rates?|average|annual|median|quarterly|headline|ahead|add|overlay|show|chart|plot|graph|compare|historical|history|historically|time series|over time|line|trend|both|the|for|of|to|me|please|and|vs|versus|with|in|philadelphia|philly|fed)\b|[&/+\s]/g,"")) return null;
  const families=cpi===pce?["cpi","pce"]:[cpi?"cpi":"pce"];
  const ids=families.flatMap(f=>[...(five?["exp_spf_"+f+"_5"]:[]),...(forward?["exp_spf_"+f+"_5_5"]:[])]);
  if (/^(add|overlay) /.test(q) && ids.length===1) return {action:"select",series:"["+ids[0]+"]",addToChart:true};
  return {action:"briefingChart",broadTopics:ids,type:"line",...(since?{period:[since[1],null]}:{})};
}
function outlookEdit(text) {
  if (!briefingView || /\b(?:label|title|axis|colou?r)\b/i.test(text)) return null;
  const {engine,command}=briefingView;
  const measure=engine.switchMeasure?.(text,command);
  if (measure) return measure;
  return command.kind==="spfOutlook" && !engine.parse(text) ? engine.switchOutlook(text,command) : null;
}
function inconclusiveChart(detail) {
  return {error:"I couldn't verify "+detail+". Please check the chart before using it.",verificationFailed:true};
}
function checkChartResult(reply,command,proof) {
  if (!reply || reply.error || reply.clarification || reply.candidates?.length || reply.completion ||
      reply.stylePrompt || reply.missingOperand || reply.showHelp || reply.referencePrompt) return reply;
  const action=command?.action;
  if (action==="openCalculator" && !calculatorView) return inconclusiveChart("the calculator");
  if (action==="closeCalculator" && calculatorView) return inconclusiveChart("closing the calculator");
  if (calculatorView) return reply;
  if (action==="chartGridlines" && !!chartText.hideGridlines!==command.hidden) return inconclusiveChart("the gridlines");
  if (action==="seriesLabelMode" && (chartText.seriesLabels==="direct")!==(command.mode==="direct")) return inconclusiveChart("the series labels");
  if (action==="chartText" && chartText[command.key]!== (command.clear?undefined:command.text)) return inconclusiveChart("the chart text");
  if (action==="recessions" && $("recessions").checked!==command.enabled) return inconclusiveChart("recession shading");
  if (action==="clearEvents" && chartEvents.length) return inconclusiveChart("removing events");
  if ((action==="event" || action==="shade") && command.label && !chartEvents.some(e=>e.label===command.label && !!e.shaded===(action==="shade")))
    return inconclusiveChart("the requested annotation");
  if (action==="scatterPlot" && !scatterView) return inconclusiveChart("the scatter plot");
  if (action==="scatterRegression" && !!scatterView?.regression!==!!command.regression) return inconclusiveChart("the fitted line");
  if (action==="scatterExit" && scatterView) return inconclusiveChart("leaving the scatter plot");
  if (briefingView) return briefingView.model ? reply : inconclusiveChart("the forecast display");
  const active=treasuryCurveQuery ? treasuryCurveChart : recessionQuery ? recessionChart : chart;
  const sets=active?.data?.datasets;
  if (!sets) return proof?.ids?.length ? inconclusiveChart("the chart display") : reply;
  if (sets.some(d=>!d || !d.data || typeof d.data.length!=="number")) return inconclusiveChart("the plotted data");
  if (active!==chart || scatterView) {
    if (!sets.some(set=>set.data.some(point=>Number.isFinite(point) ||
        (Number.isFinite(point?.y) && point.x!=null)))) return inconclusiveChart("the plotted observations");
    return reply;
  }
  if (action==="clear" && chartAnalysis.length) return inconclusiveChart("removing overlays");
  if (action==="overlay" && command.kind && chartAnalysis.some(a=>a.kind===command.kind) &&
      !sets.some(d=>d.isAnalysis && chartAnalysis[d.analysisIndex]?.kind===command.kind && d.data.some(Number.isFinite)))
    return inconclusiveChart("the requested analysis");
  if (proof?.window && ($("start").value!==proof.window[0] || $("end").value!==proof.window[1]))
    return inconclusiveChart("the requested dates");
  if ($("start").value>$("end").value && $("end").value) return inconclusiveChart("the date range");
  if (proof?.removed?.some(id=>selected.includes(id))) return inconclusiveChart("removing the series");
  if (proof?.ids?.length) {
    if (proof.ids.every(id=>proof.unavailableIds?.includes(id)))
      return inconclusiveChart("observations in the requested date range");
    for (const [i,id] of proof.ids.entries()) {
      const line=sets.find(d=>d.seriesId===id && !d.isAnalysis);
      if (!selected.includes(id) || !line) return inconclusiveChart("the requested series");
      if (!line.data.some(Number.isFinite) && !proof.unavailableIds?.includes(id))
        return inconclusiveChart("observations in the requested date range");
      if (line.rawValues && line.rawValues.length!==line.data.length)
        return inconclusiveChart("the observation alignment");
      if (proof.rates?.[i] && line.economicRate!==proof.rates[i]) return inconclusiveChart("the requested transformation");
      if (proof.types?.[i] && line.type!==proof.types[i]) return inconclusiveChart("the chart type");
    }
  }
  return reply;
}
// Each row names a comparison line, the overall BLS suffix and its sex-specific pair.
const laborComparisons={
  age:[
    ["16-24","16–24","24887","24885","24886"],
    ["25-34","25–34","00089","00164","00327"],
    ["35-44","35–44","00091","00173","00334"],
    ["45-54","45–54","00093","00182","00341"],
    ["55+","55+","24230","24231","24232"]
  ],
  race:[
    ["white","White","00003","00004","00005"],
    ["black","Black","00006","00007","00008"],
    ["asian","Asian","32183","32301","32342"],
    ["hispanic","Hispanic or Latino","00009","00010","00011"]
  ],
  education:[
    ["less_hs","Less than high school","27659"],
    ["high_school","High school only","27660"],
    ["some_college","Some college or associate degree","27689"],
    ["college","Bachelor’s or higher","27662"]
  ]
};
function laborWithinOptions(compare,within,choice) {
  within.replaceChildren(new Option("Everyone","all"));
  if (compare==="sex") {
    for (const [group,title] of [["age","Age"],["race","Race and ethnicity"],["education","Education (ages 25+)"]]) {
      const section=document.createElement("optgroup");
      section.label=title;
      for (const [value,label] of laborComparisons[group])
        section.append(new Option(group==="age"?"Ages "+label:label,value));
      if (group==="age") section.append(new Option("Ages 25–54","25-54"));
      within.append(section);
    }
  } else within.append(new Option("Men","men"),new Option("Women","women"));
  within.value=Array.from(within.options).some(o=>o.value===choice)?choice:"all";
}
function laborComparisonLines(measure,compare,within) {
  const {rate,education}={
    lfp:{rate:"13",education:"participation"},
    employment:{rate:"23",education:"employment_ratio"},
    unemployment:{rate:"40",education:"unemployment"}
  }[measure];
  const series=(group,row,sex)=>{
    if (!sex) return "lns1"+rate+row[2];
    if (group==="education")
      return "cps_"+education+"_"+sex+"_"+row[0];
    return (group==="race"?"lnu0":"lns1")+rate+row[sex==="men"?3:4];
  };
  if (compare==="sex") {
    let group="age", row=["all","",null,"00001","00002"];
    if (within==="25-54") row=[within,"",null,"00061","00062"];
    else if (within!=="all") {
      group=Object.keys(laborComparisons).find(g=>laborComparisons[g].some(r=>r[0]===within));
      row=laborComparisons[group].find(r=>r[0]===within);
    }
    return [[series(group,row,"men"),"Men"],[series(group,row,"women"),"Women"]];
  }
  return laborComparisons[compare].map(row=>[series(compare,row,within==="all"?null:within),row[1]]);
}
function laborStateLines(measure,codes) {
  const names=usStateNames();
  // State FIPS codes in the BLS LAUS series IDs.
  const fips={al:"01",ak:"02",az:"04",ar:"05",ca:"06",co:"08",ct:"09",de:"10",dc:"11",fl:"12",
    ga:"13",hi:"15",id:"16",il:"17",in:"18",ia:"19",ks:"20",ky:"21",la:"22",me:"23",md:"24",
    ma:"25",mi:"26",mn:"27",ms:"28",mo:"29",mt:"30",ne:"31",nv:"32",nh:"33",nj:"34",nm:"35",
    ny:"36",nc:"37",nd:"38",oh:"39",ok:"40",or:"41",pa:"42",ri:"44",sc:"45",sd:"46",tn:"47",
    tx:"48",ut:"49",vt:"50",va:"51",wa:"53",wv:"54",wi:"55",wy:"56"};
  return codes.map(code=>[measure==="unemployment"?"laus_"+code:
    "lasst"+fips[code]+"00000000000"+(measure==="lfp"?"08":"07"),names[code]]);
}
function laborStatePicker() {
  const picker=$("labor-states"), details=picker.querySelector("details");
  if (picker.sync) return picker;
  const search=picker.querySelector("input"), list=picker.querySelector("fieldset");
  const boxes=[];
  for (const [code,name] of Object.entries(usStateNames())) {
    const option=document.createElement("label"), box=document.createElement("input");
    box.type="checkbox";
    box.value=code;
    option.append(box,name);
    list.append(option);
    boxes.push(box);
  }
  search.oninput=()=>{
    const query=search.value.trim().toLowerCase();
    for (const box of boxes) box.parentElement.hidden=box.value!==query &&
      !box.parentElement.textContent.toLowerCase().includes(query);
  };
  search.onchange=event=>event.stopPropagation();
  details.ontoggle=()=>{
    if (details.open) {
      // Keep rows stationary while the user checks and unchecks states.
      const ordered=[...boxes].sort((a,b)=>Number(b.checked)-Number(a.checked));
      list.replaceChildren(...ordered.map(box=>box.parentElement));
      list.scrollTop=0;
    } else {
      search.value="";
      search.oninput();
      list.scrollTop=0;
    }
  };
  details.onkeydown=event=>{
    if (event.key==="Escape") {
      details.open=false;
      details.querySelector("summary").focus();
    }
  };
  document.addEventListener("pointerdown",event=>{
    if (details.open && !details.contains(event.target)) details.open=false;
  });
  picker.sync=codes=>{
    picker.codes=codes;
    const summary=details.querySelector("summary");
    summary.textContent=codes.join(", ").toUpperCase();
    summary.title=codes.map(code=>usStateNames()[code]).join(", ");
    for (const box of boxes) {
      box.checked=codes.includes(box.value);
      box.disabled=box.checked?codes.length===1:codes.length>=5;
    }
  };
  picker.sync(["ca","tx"]);
  return picker;
}
async function laborOutcomesPreset(reset=false,changedState) {
  const panel=$("labor-outcomes"), measure=$("labor-measure"), compare=$("labor-compare"), within=$("labor-within");
  if (reset) {
    measure.value="lfp";
    compare.value="sex";
  }
  if (reset || panel.dataset.compare!==compare.value)
    laborWithinOptions(compare.value,within,reset?"all":within.value);
  const picker=laborStatePicker(), byState=compare.value==="state";
  const codes=!changedState?picker.codes:changedState.checked?[...picker.codes,changedState.value]:
    picker.codes.filter(code=>code!==changedState.value);
  const lines=byState?laborStateLines(measure.value,codes):laborComparisonLines(measure.value,compare.value,within.value);
  const ids=lines.map(([id])=>id);
  return showBriefingChart({action:"briefingChart",broadTopics:ids,type:"line"},()=>{
    panel.dataset.ids=ids.join();
    panel.hidden=false;
    panel.dataset.measure=measure.value;
    panel.dataset.compare=compare.value;
    panel.dataset.within=within.value;
    picker.hidden=!byState;
    within.parentElement.hidden=byState;
    if (!byState) picker.querySelector("details").open=false;
    picker.sync(codes);
    panel.classList.toggle("long-filter",!byState && within.selectedOptions[0].text.length>16);
    panel.shortLabels=new Map(lines);
    $("labor-adjustment").hidden=!seriesWithIds(ids).some(s=>s.seasonal_adjustment==="NSA");
    panel.onchange=async event=>{
      const list=picker.querySelector("fieldset");
      measure.disabled=compare.disabled=within.disabled=list.disabled=true;
      try {
        const reply=await laborOutcomesPreset(false,event.target.type==="checkbox"?event.target:null);
        if (reply.error) {
          measure.value=panel.dataset.measure;
          compare.value=panel.dataset.compare;
          laborWithinOptions(compare.value,within,panel.dataset.within);
          picker.sync(picker.codes);
        }
        document.querySelector(".chart-commands .command-result").textContent=reply.error || reply.message || "";
      } finally {measure.disabled=compare.disabled=within.disabled=list.disabled=false;}
    };
  });
}
// Use the same BEA line numbers and BLS category paths as typed exclusions.
function inflationChoices(snapshot,index) {
  const cache=inflationChoices.cache ||= new WeakMap();
  if (!cache.has(snapshot)) cache.set(snapshot,new Map());
  const choices=cache.get(snapshot);
  if (!choices.has(index)) choices.set(index,buildInflationChoices(snapshot,index));
  return choices.get(index);
}
function buildInflationChoices(snapshot,index) {
  const pce=index==="pce", nodes=new Map(), paths=new Map();
  const add=(id,label,ancestors,alias="",single=false)=>{
    const node={id,label,ancestors,alias,single,children:[]};
    nodes.set(id,node);
  };
  if (pce) {
    const labels={12:"Used cars and trucks",13:"Used cars only",73:"Food at home",
      151:"Services purchased by households",342:"Nonprofit institutions",371:"Energy",375:"Core goods",376:"Core services"};
    const {rows}=pceBasketIndex(snapshot);
    // Derive each aggregate from its leaf categories, including branches
    // without a separate price index, just as the PCE basket planner does.
    const main=rows.filter(r=>r.detail_line>1 && r.detail_line<369);
    const parents=new Set(main.flatMap(r=>r.detail_ancestors));
    for (const leaf of main.filter(r=>!parents.has(r.detail_line))) {
      const branch=[...leaf.detail_ancestors,leaf.detail_line];
      const energy=branch.includes(113) || branch.includes(169);
      if (energy) branch.push(371);
      else if (branch.includes(2) && !branch.includes(73)) branch.push(375);
      else if (branch.includes(150)) branch.push(376);
      for (const line of branch) {
        if (!paths.has(line)) paths.set(line,new Set());
        paths.get(line).add(leaf.detail_line);
      }
    }
    for (const row of rows) {
      const line=row.detail_line;
      if (row.detail_kind!=="price" || line<2 || line>=369 && ![371,375,376].includes(line)) continue;
      add(line,labels[line] || row.detail_label,row.detail_ancestors,
        row.detail_label+(line===172?" healthcare medical care":""));
    }
  } else {
    const labels={sacl1e:"Core goods",sasle:"Core services"};
    for (const row of snapshot.series) {
      if (row.measure_type!=="cpi_detail" || !row.exclusion_category || row.exclusion_official) continue;
      const code=row.id.slice("cpi_detail_".length);
      if (row.exclusion_paths) paths.set(row.id,row.exclusion_paths);
      const ancestors=row.exclusion_paths?.length===1
        ? row.exclusion_paths[0].slice(0,-1).map(k=>"cpi_detail_"+k.toLowerCase()) : [];
      add(row.id,labels[code] || row.exclusion_category,ancestors,
        row.exclusion_category+(code==="sam"?" health care healthcare":""),!row.exclusion_paths);
    }
  }
  const roots=[];
  for (const node of nodes.values()) {
    node.ancestors=node.ancestors.filter(id=>nodes.has(id));
    const parent=nodes.get(node.ancestors.at(-1));
    (parent?parent.children:roots).push(node);
    node.path=node.ancestors.map(id=>nodes.get(id).label).join(" › ");
    node.search=(node.label+" "+node.alias).toLowerCase();
  }
  const common=(pce?[375,376,73,371,153,12,172]:["sacl1e","sasle","saf1","sa0e","sah1","seta02","sam"]
    .map(code=>"cpi_detail_"+code)).map(id=>nodes.get(id)).filter(Boolean);
  const tree=roots.filter(node=>!common.includes(node) || node.children.length);
  const groups=[["Common exclusions",common],["Browse categories",tree.filter(n=>!n.single)]];
  if (!pce) groups.push(["Other groups · choose separately",tree.filter(n=>n.single)]);
  // Some cross-cutting aggregates sit outside the published parent hierarchy.
  function covers(parent,node) {
    if (parent===node.id) return false;
    if (node.ancestors.includes(parent)) return true;
    const outer=paths.get(parent), inner=paths.get(node.id);
    if (!outer || !inner) return false;
    if (pce) return [...inner].every(leaf=>outer.has(leaf));
    return inner.every(parts=>outer.some(prefix=>prefix.every((part,i)=>part===parts[i])));
  }
  return {nodes,groups,covers};
}

async function customInflationPreset() {
  const panel=$("inflation-builder"), index=$("basket-index"), rate=$("basket-rate"),
    picker=$("basket-choices"), search=$("basket-search"), tree=$("basket-tree"),
    chips=$("basket-chips"), done=$("basket-done");
  const original=$("basket-original");
  original.checked=false;
  const sets={pce:[],cpi:[]}, expanded=new Set();
  let family="pce", change="year", model=inflationChoices(data,family);
  const button=(label,action)=>{
    const b=document.createElement("button");
    b.type="button"; b.textContent=label; b.onclick=action;
    return b;
  };
  const message=text=>{document.querySelector(".chart-commands .command-result").textContent=text;};
  function render() {
    const current=sets[family], query=search.value.trim().toLowerCase();
    const active=tree.contains(document.activeElement)?document.activeElement.value:null;
    const fragment=document.createDocumentFragment(), scroll=tree.scrollTop;
    const addRow=(node,depth,flat,host=fragment)=>{
      const row=document.createElement("div"), label=document.createElement("label");
      row.className="basket-option";
      row.style.setProperty("--depth",Math.min(depth,4));
      if (node.children.length && !flat) {
        const open=expanded.has(node.id);
        const toggle=button(open?"▾":"▸",()=>{
          if (open) expanded.delete(node.id); else expanded.add(node.id);
          render();
          tree.querySelector('[data-branch="'+node.id+'"]')?.focus({preventScroll:true});
        });
        toggle.dataset.branch=node.id;
        toggle.setAttribute("aria-expanded",String(open));
        toggle.setAttribute("aria-label",node.label+" subcategories");
        row.append(toggle);
      }
      const box=document.createElement("input"), name=document.createElement("span");
      box.type="checkbox"; box.value=node.id; box.checked=current.includes(node.id);
      box.setAttribute("aria-label",node.label);
      const parent=current.find(id=>model.covers(id,node));
      if (parent!==undefined) box.checked=box.disabled=true;
      box.onchange=()=>toggleCategory(node);
      name.textContent=node.label;
      const note=parent!==undefined?"Included in "+model.nodes.get(parent).label:
        flat && query?node.path:node.single?"Choose separately":"";
      if (note) {
        const small=document.createElement("small");
        small.textContent=note;
        name.append(small);
      }
      label.append(box,name); row.append(label); host.append(row);
      if (!flat && expanded.has(node.id)) node.children.forEach(child=>addRow(child,depth+1,false));
    };
    if (query) {
      const matches=[...model.nodes.values()].filter(n=>query.split(/\s+/).every(w=>n.search.includes(w)));
      matches.sort((a,b)=>Number(b.label.toLowerCase().startsWith(query))-Number(a.label.toLowerCase().startsWith(query)));
      matches.forEach(node=>addRow(node,0,true));
      if (!matches.length) fragment.append("No matching categories.");
    } else {
      for (const [title,rows] of model.groups) {
        if (!rows.length) continue;
        const h=document.createElement("h4");
        h.textContent=title;
        fragment.append(h);
        if (rows===model.groups[0][1]) {
          const common=document.createElement("div");
          common.className="basket-common";
          rows.forEach(node=>addRow(node,0,true,common));
          fragment.append(common);
        } else rows.forEach(node=>addRow(node,0,false));
      }
    }
    tree.replaceChildren(fragment);
    tree.scrollTop=scroll;
    if (active) tree.querySelector('input[value="'+active+'"]')?.focus({preventScroll:true});
    chips.replaceChildren();
    for (const id of current) {
      const node=model.nodes.get(id);
      const b=button(node.label+" ×",()=>toggleCategory(node));
      b.setAttribute("aria-label","Restore "+node.label);
      chips.append(b);
    }
    if (current.length) chips.append(button("Clear all",()=>update(family,change,[])));
    $("basket-count").textContent=current.length+" excluded";
    picker.querySelector("summary").textContent=current.length?"Edit categories ("+current.length+")":"Choose categories";
  }
  function toggleCategory(node) {
    const old=sets[family];
    const next=old.includes(node.id)?old.filter(id=>id!==node.id):
      [...old.filter(id=>!model.covers(node.id,model.nodes.get(id))),node.id];
    return update(family,change,next);
  }
  function originalLine(target,frequency) {
    const cpi=target==="cpi";
    const horizon={year:"y/y",monthly:"m/m",annualized:"1-month annualized",three:"3-month annualized",six:"6-month annualized"};
    return {kind:"inflationOriginal",ids:[cpi?CpiBasket.totalId:"headline"],sourceUnit:"percent",
      exclusionRate:frequency, label:(cpi?"Headline CPI (unadjusted)":"Headline PCE")+" · "+horizon[frequency],
      style:{type:"line",line:"dashed",color:"#ba6527"}};
  }
  async function prepareOriginal(target,frequency) {
    const entry=originalLine(target,frequency), snapshot=data;
    await DashboardData.ensure(snapshot,entry.ids);
    if (data!==snapshot || !deriveChartValues(entry,seriesWithIds(entry.ids),"series")?.values.some(Number.isFinite))
      throw Error("Headline inflation unavailable");
    return entry;
  }
  original.onchange=async ()=>{
    if (!sets[family].length) return;
    panel.busy=true;
    panel.setAttribute("aria-busy","true");
    index.disabled=rate.disabled=original.disabled=tree.inert=chips.inert=true;
    try {
      if (original.checked) {
        const line=await prepareOriginal(family,change);
        if (!panel.matchesPlot()) return;
        chartAnalysis.push(line);
      } else {
        const i=chartAnalysis.findIndex(item=>item.kind==="inflationOriginal");
        if (i>=0) chartAnalysis.splice(i,1);
      }
      draw();renderSources();
    } catch {
      original.checked=false;
      message("Could not load the original inflation rate. Try again.");
    } finally {
      index.disabled=rate.disabled=original.disabled=tree.inert=chips.inert=panel.busy=false;
      panel.setAttribute("aria-busy","false");
    }
  };
  let basketBase;
  async function update(target,frequency,ids,initial=false) {
    if (panel.busy) return;
    panel.busy=true;
    panel.setAttribute("aria-busy","true");
    index.disabled=rate.disabled=original.disabled=tree.inert=chips.inert=true;
    let reply;
    try {
      // Basket commands rebuild the chart. Keep series added through Run.
      const extras=initial ? [] : selected.filter(id=>id!==basketBase);
      const settings=[chartRates,chartStyles,chartAxes].map(map=>
        [map,extras.filter(id=>Object.hasOwn(map,id)).map(id=>[id,map[id]])]);
      const reference=original.checked && ids.length ? await prepareOriginal(target,frequency) : null;
      const next=target===family?model:inflationChoices(data,target);
      const groups=ids.map(id=>({text:next.nodes.get(id).label,ids:[id]}));
      const command={customInflation:true,basis:"headline",rate:frequency,categoryGroups:groups,
        exclude:groups.map(group=>group.text).join(", ")};
      if (ids.length>1 && ids.some(id=>next.nodes.get(id).single))
        reply={error:"This CPI group has no published overlap detail. Clear other exclusions to use it alone."};
      else if (target==="cpi") reply=await showCpiBasket(command);
      else if (ids.length) reply=await showPceBasket(command);
      else reply=await showBriefingChart({action:"briefingChart",broadTopics:["headline"],rate:frequency,type:"line"});
      if (!reply.error) {
        if (target!==family || initial) {
          search.value=""; expanded.clear(); tree.scrollTop=0; picker.open=false;
        }
        family=target; change=frequency; model=next; sets[family]=ids;
        const entry=chartAnalysis[0], base=selected[0];
        basketBase=base;
        panel.matchesPlot=()=>entry ? chartAnalysis.includes(entry) : selected.includes(base);
        panel.hidden=false;
        if (reference) chartAnalysis.push(reference);
        if (extras.length) {
          for (const [map,entries] of settings)
            for (const [id,value] of entries) if (id!==base) map[id]=value;
          applySelection([...new Set([...selected,...extras])],{preserveDateRange:true});
        } else if (reference) {
          draw();renderSources();
        }
      }
    } catch {
      reply={error:"Could not load this inflation basket. Try again.",keepChart:true};
    } finally {
      index.value=family; rate.value=change;
      index.disabled=rate.disabled=original.disabled=tree.inert=chips.inert=panel.busy=false;
      panel.setAttribute("aria-busy","false");
      render();
    }
    $("basket-warning").textContent=reply.error || "";
    if (!initial) message(reply.error || reply.message);
    return reply;
  }
  index.onchange=()=>update(index.value,change,sets[index.value]);
  rate.onchange=()=>update(family,rate.value,sets[family]);
  search.oninput=()=>{tree.scrollTop=0;render();};
  done.onclick=()=>{picker.open=false;picker.querySelector("summary").focus({preventScroll:true});};
  picker.onkeydown=event=>{if (event.key==="Escape") done.click();};
  picker.ontoggle=()=>{if (!picker.open && search.value) {search.value="";tree.scrollTop=0;render();}};
  if (!panel.initialized) {
    document.addEventListener("pointerdown",event=>{
      if (picker.open && !picker.contains(event.target)) picker.open=false;
    });
    panel.initialized=true;
  }
  return update("pce","year",[],true);
}
// Presets have known operands. Keep them independent of the search indexes
// and parser, while sharing chart renderers, feedback and calculator handling.
async function runChartPreset(key) {
  if (!data) return {error:"Chart data is still loading. Try again.",keepChart:true};
  const before=captureChartEdit();
  let outcome;
  switch (key) {
    case "trend":
      return executeBriefing({kind:"headline",family:"cpi",end:null,years:["2016","2019"],only:null},
        await briefingModule(),{newChart:true});
    case "forecast":
      return executeBriefing({kind:"spfOutlook"},await briefingModule(),{newChart:true});
    case "oil":
      return executeBriefing({kind:"oilCurve"},await briefingModule(),{newChart:true});
    case "histogram":
      return showChicagoHistogram({requestedEdition:"final"});
    case "path":
      outcome=await showImpliedPath({mode:"impliedPath",months:1,futures:false});
      break;
    case "labor-outcomes":
    case "custom-inflation":
    case "gdp":
    case "inflation":
    case "budget":
    case "imports": {
      const previous=briefingView;
      briefingView=undefined;
      try {
        if (key==="labor-outcomes") outcome=await laborOutcomesPreset(true);
        if (key==="custom-inflation") outcome=await customInflationPreset();
        if (key==="gdp") outcome=await showContributions({action:"contributions",target:"gdp",allSubcategories:true},"replace");
        if (key==="inflation") outcome=await showContributions({action:"contributions",target:"cpiHeadline"},"replace");
        if (key==="budget") outcome=await plotBudgetProjection("",{gdpPreset:true});
        if (key==="imports") {
          const item=data.series.find(s=>s.id==="ai_sensitive_imports");
          if (item && await changeSelection([item.id],{newChart:true,standalone:true})) {
            outcome={message:"Showing "+legendSeriesName(item)+"."};
          } else outcome={error:"Could not load AI-sensitive imports.",keepChart:true};
        }
      } finally {
        if (!outcome || outcome.error) briefingView=previous;
      }
      if (!outcome.error) {
        if (scatterView) {scatterView=undefined;displayedScatter=undefined;draw();}
        if (treasuryCurveQuery || recessionQuery) showPrimaryChart();
      }
      break;
    }
    default: return {error:"Unknown preset chart.",keepChart:true};
  }
  if (!outcome.error) rememberChartEdit(before);
  return outcome;
}
async function runChartCommand(input,prepared) {
  const previousCalculator=calculatorView;
  const outcome=prepared?.action==="preset" ? await runChartPreset(prepared.key) : await runChartRequest(input,prepared);
  if (previousCalculator && calculatorView===previousCalculator && outcome &&
      !outcome.error && !outcome.clarification && !outcome.completion && !outcome.stylePrompt &&
      !outcome.showHelp && !outcome.links) closeCalculator();
  return outcome;
}
function latestChartReadings() {
  if (scatterView || briefingView || treasuryCurveQuery || recessionQuery)
    return {error:"Choose a time series first."};
  const dates=visibleDates(),readings=[];
  for (const [index,line] of chart.data.datasets.entries()) {
    if (!chart.isDatasetVisible(index) || chartAnalysis[line.analysisIndex]?.kind==="reference") continue;
    const last=line.data.findLastIndex(Number.isFinite);
    if (last<0 || !dates[last] || line.data.length!==dates.length) return {error:"No matching observation in this range."};
    const unit={percent:"%",pp:" pp",thousands:" thousand",ratio:"",normalized_index:""}[line.unit];
    if (unit===undefined) return {error:"I can't verify the units for this chart."};
    const date=dates[last].d;
    readings.push(line.label+" ("+(date.length===7 ? month(date) : date)+") "+Number(line.data[last].toFixed(3))+unit);
  }
  return readings.length ? {message:"Latest shown · "+readings.join(" · "),keepChart:true} : {error:"Choose a time series first."};
}
async function inflationReading(id,date) {
  const snapshot=data;
  await DashboardData.ensure(snapshot,[id]);
  if (snapshot!==data) return {error:"Data updated. Please retry."};
  const item=data.series.find(s=>s.id===id),values=item?.rates.year;
  if (!values) return {error:"No 12-month readings available."};
  const bounds=date && ChartCommands.bounds([date,date]);
  const i=date ? data.dates.indexOf(bounds?.[0]) :
    values.reduce((best,v,j)=>Number.isFinite(v) && (best<0 || v>values[best]) ? j : best,-1);
  if (i<0 || !Number.isFinite(values[i])) return {error:"No reading for that month."};
  const first=values.findIndex(Number.isFinite),last=values.findLastIndex(Number.isFinite);
  const period=[data.dates[date ? Math.max(first,i-12) : first],data.dates[date ? Math.min(last,i+12) : last]];
  const result=await showBriefingChart({broadTopics:[id],rate:"year",period});
  if (result.error) return result;
  return {message:legendSeriesName(item)+" · 12-month "+(date ? "change" : "peak since "+month(period[0]))+
    " · "+month(data.dates[i])+" · "+Number(values[i].toFixed(2))+"%"};
}
async function guidedChart(plan,input) {
  const {id,rate,operation}=plan;
  const refuse=error=>({error,keepChart:true});
  const ask=error=>({error,clarification:true,keepChart:true});
  const plain=!scatterView && !briefingView && !chartAnalysis.length;
  const pair=(a,b)=>plain && selected.length===2 && selected.includes(a) && selected.includes(b);
  const plot=(series,requestedRate,options={})=>showBriefingChart({broadTopics:[series],rate:requestedRate,...options});
  if (operation==="decline") return refuse(plan.reason);
  if (operation==="states") return ask("Which state or states? For example, try California and Texas unemployment rates.");
  if (operation==="source") return {message:plan.owner+" requires written permission for redistribution. View the charts on FRED.",
    links:plan.codes.map(code=>[plan.owner+" "+code,"https://fred.stlouisfed.org/series/"+code]),keepChart:true};
  if (operation==="coverageComparison") return showBriefingChart({broadTopics:plan.ids,
    ...(plan.period ? {period:chartDisplayBounds(plan.period),openDates:plan.period.map(d=>!d)} : {})});
  if (operation==="latest") return latestChartReadings();
  if (operation==="reading") return inflationReading(id,plan.date);
  if (operation==="index") return showAnchoredPath({kind:"normalizedIndex",series:"["+id+"]",base:plan.base,standalone:true});
  if (operation==="choice") {
    const choiceKey="measure-prompt:"+input.toLowerCase();
    const chosen=commandChoiceOverrides?.get(choiceKey);
    if (plan.ids.includes(chosen)) return plot(chosen);
    const candidates=plan.ids.map(key=>data.series.find(s=>s.id===key)).filter(Boolean);
    return {error:plan.reason,choiceKey,candidates,choiceLabels:candidates.map(legendSeriesName)};
  }
  if (operation==="levels") {
    if (!plain || selected.length!==1) return ask("Which series should I show in levels?");
    const series=selected[0];
    if (series.endsWith("_change")) {
      const base=series.slice(0,-7);
      if (data.series.some(s=>s.id===base && isEmploymentCount(s))) return plot(base,"level");
    }
    return plot(series,"level");
  }
  if (operation==="rates") {
    const rates={jtsjol:"jtsjor",jtshil:"jtshir",jtsqul:"jtsqur",jtsldl:"jtsldr",jtstsl:"jtstsr"};
    if (!plain || !selected.length || !selected.every(key=>Object.hasOwn(rates,key))) return ask("Which rate should I show?");
    return showBriefingChart({broadTopics:selected.map(key=>rates[key])});
  }
  if (operation==="real") {
    if (!plain || !selected.includes("ces0500000003") || !selected.every(key=>["ces0500000003","core_cpi","cpi"].includes(key)))
      return ask("Which series should I adjust for inflation?");
    return plot("real_ces0500000003",chartRates.ces0500000003 || "year");
  }
  if (operation==="points") {
    if (id) {
      const result=await plot(id);
      if (result.error) return result;
    }
    const changed=await transformPlottedSeries({kind:"difference",points:true,window:plan.window});
    return changed.error ? changed : {message:"Showing the "+plan.window+"-month change in unemployment in percentage points."};
  }
  if (operation==="addTen") {
    if (!plain || !selected.length || !selected.every(key=>/^(?:treasury_|mortgage_rate_|effective_fed_funds)/.test(key)))
      return ask("Do you mean the 10-year Treasury yield?");
    return addChartSeries({action:"select",series:"[treasury_10y]"},"add 10 year treasury yield");
  }
  if (operation==="gap") {
    for (const [left,right,spread] of [["treasury_10y","treasury_2y","treasury_10y_2y"],["treasury_10y","treasury_3m","treasury_10y_3m"],
        ["headline","core"],["cpi","core_cpi"]]) {
      if (!pair(left,right)) continue;
      if (spread) return plot(spread);
      if ((chartRates[left]||"year")!==(chartRates[right]||"year")) break;
      return showGap({action:"namedGap",series:"["+left+"]",other:"["+right+"]"});
    }
    return ask("Which two series should I subtract, and in what order?");
  }
  if (operation==="plot") {
    const period=plan.yearToDate ? [String(new Date().getFullYear()),null] : plan.period;
    return plot(id,rate,{analysis:plan.analysis,period:period && chartDisplayBounds(period),
      openDates:period?.map(date=>!date)});
  }
  return refuse("I couldn't verify that chart.");
}

// A request that is exactly one series' full published name charts that
// series. Only specific names qualify (three or more words, or a qualifier
// such as "·" or parentheses), so short topic words keep their usual handling.
let exactNameIndex;
// Chart edits that also work as a follow-up on their own.
const chartEditSuffix=["as (?:a )?(?:bar chart|bar graph|bars|line chart|line|levels?)","in levels?",
  "(?:a )?\\d+[- ](?:month|week|quarter|year)s? (?:moving |rolling )?average",
  "index(?:ed)? to (?:100 in )?(?:(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?) )?(?:19|20)\\d\\d",
  "(?:year over year|12[- ]month) (?:change|growth|percent change)","(?:\\d+[- ]month|monthly|quarterly) annualized",
  "with (?:nber )?recession (?:shading|bars|bands)"].join("|");
function exactSeriesName(text) {
  if (!data?.series || !text) return;
  const fold=s=>String(s).toLowerCase().replace(/[’']/g,"'").replace(/\s+/g," ").trim();
  if (exactNameIndex?.source!==data.series) {
    const map=new Map();
    for (const s of data.series) {
      if (!s?.name || !s.id) continue;
      const key=fold(s.name);
      if (!/[·(]/.test(key) && key.split(" ").length<3) continue;
      map.set(key,map.has(key) ? null : s.id);
    }
    exactNameIndex={source:data.series,map};
  }
  return exactNameIndex.map.get(fold(text).replace(/^(?:show|plot|chart|graph)(?: me)?(?: the)? /,"")) || undefined;
}
// BLS CPS age groups. Keep + intact until the age is resolved.
const participationAges = {
  "16-17":"lns11300086",
  "16-19":"lns11300012",
  "16-24":"lns11324887",
  "18-19":"lns11300088",
  "20+":"lns11300024",
  "20-24":"lns11300036",
  "25+":"lns11300048",
  "25-29":"lnu01324932",
  "25-34":"lns11300089",
  "25-54":"lns11300060",
  "30-34":"lnu01324933",
  "35-39":"lnu01324934",
  "35-44":"lns11300091",
  "40-44":"lnu01324935",
  "45+":"lnu01300092",
  "45-49":"lnu01324936",
  "45-54":"lns11300093",
  "50-54":"lnu01324937",
  "55+":"lns11324230",
  "55-59":"lnu01300094",
  "55-64":"lnu01300095",
  "60-64":"lnu01300096",
  "65+":"lnu01300097",
  "65-69":"lnu01324938",
  "70-74":"lnu01324941",
  "75+":"lnu01324942",
};
function attainmentShareRequest(text,current=[]) {
  if (typeof text!=="string" || text.length>240) return;
  let q=text.toLowerCase().replace(/[’',]/g,"").replace(/[?.!]+$/,"").trim()
    .replace(/^(?:(?:show|plot|graph|chart|compare|display|give)(?: me)? |what(?: is|s)? |the )+/,"")
    .replace(/\bu\.s\.(?= )/g,"us").replace(/\bvs\./g,"vs").replace(/\bph\.d\.?/g,"phd")
    .replace(/[–—‑]/g,"-").replace(/\s+/g," ").trim();
  const since=q.match(/ (?:since|from) ((?:19|20)\d\d)$/);
  if (since) q=q.slice(0,-since[0].length);
  const priorStates=current.map(id=>id.match(/_state_([a-z]{2})$/)?.[1]);
  const stateContext=priorStates.length && priorStates.every(Boolean);
  const stateCodes=[];
  const byState=/(?:^| )(?:split )?by state$/.test(q);
  const stateQuestion=message=>({action:"stateEducationQuestion",message});
  const stateNames=usStateNames();
  const lookupState=attainmentShareRequest.lookupState ||= new Map(Object.entries(stateNames)
    .flatMap(([code,name])=>[[name.toLowerCase(),code],[code,code]]));
  const statePattern=attainmentShareRequest.statePattern ||= new RegExp("\\b(?:"+
    [...lookupState.keys()].filter(name=>name.length>2).sort((a,b)=>b.length-a.length).join("|")+
    "|dc|(?<=in |vs |for |and |about )[a-z]{2})\\b","g");
  q=q.replace(/\bwashington d\.?c\.?/g,"district of columbia")
    .replace(/(?:^| )(?:split )?by state$/,"").replace(statePattern,(name,index,text)=>{
      if (!lookupState.has(name) || ["in","or","me","hi","ok"].includes(name) && !text.slice(0,index).endsWith("in ")) return name;
      stateCodes.push(lookupState.get(name));
      return "#state";
    });
  if (stateCodes.length) {
    q=q.replace(/#state(?: (?:vs|versus|and|&) #state)*/,"#state");
    if (q.indexOf("#state")!==q.lastIndexOf("#state")) return;
    q=q.replace(/(?:(?:in|for|from|of) )?#state/,"").replace(/\s+/g," ").trim();
  }
  const stateFollow=stateContext && /^(?:what about |how about |same for |split |by |for |just |women$|men$|aged? |ages? )/.test(q);
  if (!stateCodes.length && stateFollow) stateCodes.push(...new Set(priorStates));
  const local=stateCodes.length>0;
  const byAge=/(?:^| )(?:(?:split|broken down|break down) )?by age(?: groups?| bands?)?$/;
  const split=byAge.test(q);
  const standard=local?["18_24","25_34","35_44","45_64","65_plus"]:["25_34","35_44","45_54","55_64","65_plus"];
  const bands=[...standard,"18_24","65_74","75_plus","25_54","25_64","35_54","55_plus",
    ...Array.from({length:10},(_,i)=>(25+i*5)+"_"+(29+i*5))];
  const ages=split?standard:[];
  q=q.replace(byAge,"").replace(/\b(?:aged? |ages? )?(\d{2})(?:\s*(?:-|to|through)\s*(\d{2})|\+| (?:years? )?(?:and|or) (?:over|older|above|up))(?:[ -]years?(?:[ -]olds?)?)?(?= |$)/g,
    (_,lo,hi)=>{
      ages.push(lo+"_"+(hi||"plus"));
      return " #age ";
    }).replace(/\s+/g," ").trim();
  if (ages.some(a=>a!=="25_plus"&&!bands.includes(a)) || new Set(ages).size!==ages.length) return;
  if (ages.length>1 && !split && !q.includes("#age vs #age") && !q.includes("#age and #age")) return;
  q=q.replace(/#age(?: (?:vs|and|versus) #age)*/g,"").replace(/\s+/g," ").trim()
    .replace(/ (?:for|among|of)$/,"");
  // Race alone includes Hispanic respondents. Hispanic origin spans all races.
  const breakdown=q.match(/(?:^| )(?:(?:split|broken down|break down) )?by (race|ethnicity|race (?:and|&|or) (?:ethnicity|hispanic origin)|race\/ethnicity)$/);
  const races=breakdown ? (breakdown[1]==="race"?["white","black","asian"]:
    ["white","nh_white","black","asian","hispanic"]) : [];
  if (breakdown) q=q.slice(0,-breakdown[0].length);
  const raceTerm=/\b(non[ -]?hispanic whites?|white non[ -]?hispanic|whites?|blacks?|african[ -]americans?|asians?|hispanics?|latinos?|latinas?)(?: alone)?\b/g;
  if (/^(?:non[ -]?hispanic )?(?:white|black|asian|hispanic|latino|african[ -]american) (?:share|fraction|percentage|percent|proportion) of /.test(q)) return;
  q=q.replace(raceTerm,(_,word)=>{
    races.push(word.includes("non")?"nh_white":word.startsWith("white")?"white":
      /^(?:black|african)/.test(word)?"black":word.startsWith("asian")?"asian":"hispanic");
    return "#race";
  });
  if (new Set(races).size!==races.length || (breakdown && q.includes("#race"))) return;
  if (races.length && !breakdown) {
    q=q.replace(/#race(?: (?:vs|and|versus|&) #race)*/,"#race");
    if (q.indexOf("#race")!==q.lastIndexOf("#race") || /\b(?:who are|are|is) #race/.test(q)) return;
    q=q.replace(/ (?:among|of|for) #race(?: americans?| adults?| people)?$/,"")
      .replace(/#race(?: americans?\b)?/,"").replace(/\s+/g," ").trim();
  }
  const plan=(key,groups,ranges=ages,origins=races)=>{
    if (Math.max(1,ranges.length)*groups.length*Math.max(1,origins.length)>5) return;
    const broadTopics=(ranges.length?ranges:[""]).flatMap(age=>groups.flatMap(group=>
      (origins.length?origins:[""]).map(race=>"attain_"+key+(group?"_"+group:"")+
        (age&&age!=="25_plus"?"_age_"+age:"")+(race?"_race_"+race:""))));
    if (byState) return stateQuestion("Which state should I show?");
    if (local) {
      const limited=["professional","master_only","doctorate"].includes(key);
      const hasRace=origins.some(Boolean), hasAge=ranges.some(a=>a && a!=="25_plus");
      if (hasAge && hasRace) return stateQuestion("State data separate age and race. Which breakdown should I show?");
      if (hasAge && ranges.some(a=>!standard.includes(a))) return stateQuestion("Which age group should I show for that state? Choose 18–24, 25–34, 35–44, 45–64 or 65+.");
      if ((hasAge || hasRace) && limited) return stateQuestion("State data combine graduate and professional degrees for this group. Show that combined share?");
      if (stateCodes.length*broadTopics.length>5) return stateQuestion("Which five or fewer series should I compare?");
      const topics=stateCodes.flatMap(code=>broadTopics.map(id=>id+"_state_"+code));
      return {action:"briefingChart",broadTopics:topics,type:"line",stateEducation:true,
        period:[(since?.[1]||"2019")+"-01","9999-12"],openDates:[false,true]};
    }
    return {action:"briefingChart",broadTopics,type:"line",
      ...(since ? {period:[since[1]+"-01","9999-12"],openDates:[false,true]} : {})};
  };
  // A share within each sex has a different denominator from the sex mix of graduates.
  const group="(?:women|men|females?|males?|womens|mens)";
  const cohort=new RegExp("^("+group+")(?: (?:vs|versus|and|&|compared (?:with|to)) ("+group+"))?(?= |$)");
  const toSex=word=>/^(?:wom|fem)/.test(word)?"women":"men";
  const bySex=/\b(?:by (?:sex|gender)|broken down by (?:sex|gender))$/;
  const context=current.map(id=>id.replace(/_state_[a-z]{2}$/,"").match(/^attain_(.+?)(?:_(women|men))?(?:_age_(\d+_(?:\d+|plus)))?(?:_race_(nh_white|white|black|asian|hispanic))?$/));
  if (context[0] && context.every(m=>m?.[1]===context[0][1])) {
    const follow=q.replace(/^(?:(?:now|what about|about|how about|same for|for|just|only|switch to|split|break (?:it )?down)(?: |$))+/,"");
    const key=context[0][1], ranges=ages.length?ages:[...new Set(context.map(m=>m[3]||""))];
    const origins=races.length?races:[...new Set(context.map(m=>m[4]||""))];
    if (!follow && (ages.length || races.length || local || byState)) return plan(key,[...new Set(context.map(m=>m[2]||""))],ranges,origins);
    if (/^by (?:sex|gender)$/.test(follow)) return plan(key,["men","women"],ranges,origins);
    const match=follow.match(cohort);
    if (match?.[0]===follow) return plan(key,[...new Set(match.slice(1).filter(Boolean).map(toSex))],ranges,origins);
  }
  const share=/\b(?:share|fraction|percent|percentage|proportion|attainment|or higher|or more)\b|%/.test(q);
  let groups=[""];
  if (bySex.test(q)) {
    groups=["men","women"];
    q=q.replace(/(?:broken down )?by (?:sex|gender)$/,"").trim();
  }
  q=q.replace(/^(?:educational? attainment |(?:share|fraction|percent|percentage|proportion|%) (?:of |among )?)/,"")
    .replace(/^(?:the )?(?:us |american )?/,"");
  const prefix=q.match(cohort), suffix=q.match(new RegExp(" (?:for|among|of) (?:us |american )?("+group+"(?: (?:vs|and|versus|&) "+group+")?)$"));
  if (prefix || suffix) {
    if (groups[0] || prefix && suffix) return;
    if (prefix && /^ (?:share|percentage|fraction|proportion|percent) of /.test(q.slice(prefix[0].length))) return;
    const match=prefix || suffix[1].match(cohort);
    groups=match.slice(1).filter(Boolean).map(toSex);
    if (new Set(groups).size!==groups.length) return;
    q=(prefix?q.slice(prefix[0].length):q.slice(0,-suffix[0].length)).trim();
  }
  if (!share && !groups[0] && !ages.length && !races.length && !local && !byState) return;
  if (/^college attainment$/.test(q)) q="college degree";
  q=q.replace(/^(?:adults?|americans|people|population) /,"")
    .replace(/^(?:share|fraction|percent|percentage|proportion|%|educational attainment) (?:with |of )?/,"")
    .replace(/^(?:who )?(?:with|have|having|hold|holding|completed|are|earned) /,"")
    .replace(/^(?:an? |the )/,"").replace(/ (?:share|percentage|percent|attainment|proportion)$/,"")
    .replace(/\bhs\b/g,"high school").replace(/\bba\b/g,"bachelors degree");
  if (/\b(?:masters?|professional|some college|less than|only|no college|no high school)\b/.test(q) &&
      /\b(?:at least|or higher|or more|or above|and above)\b/.test(q)) return;
  q=q.replace(/^at least (?:an? )?/,"").replace(/ (?:or higher|or more|or above|and above)$/,"")
    .replace(/^(?:only|just) (?:an? )?(.+)$/,"$1 only");
  const categories=[
    [/^(?:less than high school|no high school (?:diploma|degree)|without (?:a )?high school diploma|no hs diploma|did not finish high school)$/,"no_hs"],
    [/^high school(?: diploma| degree| graduate)?(?: only| no college)$/,"hs_only"],
    [/^high school(?: diploma| degree| graduates?)?$/,"hs_plus"],
    [/^some college (?:but )?(?:no|without a) degree$/,"some_college"],
    [/^associates? degrees? only$/,"associate_only"],
    [/^associates? degrees?$/,"associate_plus"],
    [/^bachelors?(?: degrees?)? only$/,"bachelor_only"],
    [/^(?:bachelors?(?: degrees?)?|college degrees?|college graduates?|four[ -]year college degrees?)$/,"bachelor_plus"],
    [/^masters?(?: degrees?)?(?: only)?$/,"master_only"],
    [/^professional degrees?(?: only)?$/,"professional"],
    [/^(?:doctorates?|doctoral degrees?|phds?)(?: only)?$/,"doctorate"],
    [/^(?:graduate|advanced|postgraduate) degrees?$/,"graduate_plus"]
  ];
  const key=categories.find(([pattern])=>pattern.test(q))?.[1];
  if (key) return plan(key,groups);
}
function usStateNames() {
  return usStateNames.names ||= {
    al:"Alabama",ak:"Alaska",az:"Arizona",ar:"Arkansas",ca:"California",
    co:"Colorado",ct:"Connecticut",de:"Delaware",dc:"District of Columbia",fl:"Florida",
    ga:"Georgia",hi:"Hawaii",id:"Idaho",il:"Illinois",in:"Indiana",
    ia:"Iowa",ks:"Kansas",ky:"Kentucky",la:"Louisiana",me:"Maine",
    md:"Maryland",ma:"Massachusetts",mi:"Michigan",mn:"Minnesota",ms:"Mississippi",
    mo:"Missouri",mt:"Montana",ne:"Nebraska",nv:"Nevada",nh:"New Hampshire",
    nj:"New Jersey",nm:"New Mexico",ny:"New York",nc:"North Carolina",nd:"North Dakota",
    oh:"Ohio",ok:"Oklahoma",or:"Oregon",pa:"Pennsylvania",ri:"Rhode Island",
    sc:"South Carolina",sd:"South Dakota",tn:"Tennessee",tx:"Texas",ut:"Utah",
    vt:"Vermont",va:"Virginia",wa:"Washington",wv:"West Virginia",wi:"Wisconsin",
    wy:"Wyoming"
  };
}
function ageParticipationRequest(input, current=[]) {
  if (typeof input!=="string" || input.length>300) return;
  let q=input.toLowerCase().replace(/[–—‑]/g,"-").replace(/\s+/g," ").trim()
    .replace(/[?.!]+$/,"").replace(/^(?:show|plot|chart|graph|compare|display|give|pull up)(?: me)? /,"")
    .replace(/^(?:what is|what's|what about|how about|same for) /,"");
  const measure=/\b(?:lfpr?|labor force participation(?: rate)?s?|labour force participation(?: rate)?s?|participation(?: rates?)?)\b/g;
  const explicit=measure.test(q);
  if (!explicit && !(current.length && current.every(id=>id==="civpart" || /^lns113|^lnu013|^family_lfpr_/.test(id)))) return;
  const since=q.match(/ (?:since|from) ((?:19|20)\d\d)$/);
  if (since) q=q.slice(0,-since[0].length);
  q=q.replace(/(\d+) (?:years? )?(?:and|or) (?:older|over|above|up)/g,"$1+");
  const ids=[];
  for (let part of q.split(/\s+(?:vs\.?|versus|and|against|with)\s+|,\s*/)) {
    part=part.replace(measure," ").replace(/\s+/g," ").trim()
      .replace(/^(?:(?:the|of|for|among|in|people|persons|adults|those|aged?|ages|group|us) )+/,"")
      .replace(/(?:'s|’s|['’])$/,"").replace(/[- ](?:year[- ]olds?|years old|yrs old|age group)$/,"")
      .replace(/\s*(?:-| to | through )\s*/,"-").replace(/\s*(?:plus|\+)$/,"+");
    if (/^(?:teenagers?|teens?|teenage)$/.test(part)) part="16-19";
    if (/^(?:seniors?|senior citizens?)$/.test(part)) part="65+";
    if (/^prime[- ]age(?:d)?$/.test(part)) part="25-54";
    if (!Object.hasOwn(participationAges,part)) return;
    ids.push(participationAges[part]);
  }
  return {action:"briefingChart",broadTopics:[...new Set(ids)],type:"line",
    ...(since ? {period:[since[1]+"-01","9999-12"],openDates:[false,true]} : {})};
}

// Resolve only complete CPS requests. A rate, a count and a population
// denominator are separate BLS series even when their age labels coincide.
const cpsAgeMeasures=[
  ["50",/\b(?:not in (?:the )?(?:civilian )?labor force|outside (?:the )?labor force|nilf|nlf)\b/],
  ["10",/\b(?:(?:civilian )?labor force(?: size| level| count)?|lf level|clf)\b/],
  ["23",/\b(?:employment[- ](?:to[- ])?population(?: ratio)?|employment rate|epop|e-pop|emratio)\b/],
  ["00",/\b(?:(?:civilian )?(?:noninstitutional )?population(?: level)?|pop)\b/],
  ["30",/\b(?:unemployment (?:level|count)|unemployed(?: people| persons)?|number of unemployed)\b/],
  ["40",/\b(?:unemployment(?: rate)?|jobless rate|ur|u rate)\b/],
  ["20",/\b(?:employment(?: level| count)?|employed(?: people| persons)?)\b/]
];
const cpsRaces=new Map([
  ["white","lns11300003"],["black","lns11300006"],["african american","lns11300006"],
  ["black or african american","lns11300006"],["hispanic","lns11300009"],["latino","lns11300009"],
  ["hispanic or latino","lns11300009"],["asian","lns11332183"],
  ["american indian or alaska native","lnu01335243"],["aian","lnu01335243"],
  ["native hawaiian or other pacific islander","lnu01335553"],["nhpi","lnu01335553"],
  ["two or more races","lnu01392154"],["multiracial","lnu01392154"]
]);
function cpsLaborRequest(input,current,catalog) {
  if (!catalog || typeof input!=="string" || input.length>300) return;
  let q=input.toLowerCase().replace(/[–—‑]/g,"-").replace(/\s+/g," ").trim()
    .replace(/[?.!]+$/,"").replace(/^(?:show|plot|chart|graph|compare|display|give|pull up)(?: me)? /,"")
    .replace(/^(?:what is|what's|what about|how about|same for) /,"")
    .replace(/\blabour\b/g,"labor").replace(/^(?:the |us )+/,"");
  const since=q.match(/ (?:since|from) ((?:19|20)\d\d)$/);
  if (since) q=q.slice(0,-since[0].length);
  const plot=ids=>({action:"briefingChart",broadTopics:ids,type:"line",
    ...(since ? {period:[since[1]+"-01","9999-12"],openDates:[false,true]} : {})});
  q=q.replace(/^(?:how many|number of) (?:people|persons) (?:are )?(?:not in|outside) (?:the )?labor force$/,"nilf")
    .replace(/^(?:how many|number of) (.+?) (?:are |who are )?(not in|outside) (?:the )?labor force$/,"nilf $1")
    .replace(/^(?:how many|number of) (.+?) (?:are |who are )?in (?:the )?(?:civilian )?labor force$/,"labor force $1")
    .replace(/^how many (.+?) (?:are |who are )?(unemployed|employed)$/,"$2 $1");
  const count=/^(?:how many |number of |count of |total )/.test(q) || / (?:level|count)$/.test(q);
  const name=q.replace(/^(?:how many |number of |count of |total )/,"")
    .replace(/ (?:level|count)$/,"").replace(/^(?:people |persons )/,"");
  if (/^(?:unemployed )?job leavers?$/.test(name)) return plot(["lns13023705"]);
  if (/^(?:unemployed )?new entrants?(?: (?:to|into) (?:the )?labor force)?$/.test(name)) return plot(["lns13023569"]);
  if ((count && /^multiple[- ]job ?holders?$/.test(name)) || /^(?:people|workers) (?:with|holding|have|hold|who have|who hold) (?:multiple|two or more) jobs$/.test(q.replace(/^(?:how many |number of )/,"")))
    return plot(["lns12026619"]);
  if (/^(?:not in (?:the )?labor force|outside (?:the )?labor force|nilf|nlf)$/.test(name)) return plot(["lns15000000"]);
  const raceMeasure=/\b(?:lfpr?|labor force participation(?: rate)?|participation(?: rate)?)\b/g;
  const raceRequest=raceMeasure.test(q);
  if (raceRequest && /^(?:lfpr?|labor force participation(?: rate)?|participation(?: rate)?) by race$/.test(q))
    return plot(["lns11300003","lns11300006","lns11332183","lns11300009"]);
  if (raceRequest || current.length && current.every(id=>/^(?:civpart|lns113|lnu013)/.test(id))) {
    const races=q.split(/ (?:vs\.?|versus|and|against) /).map(part=>cpsRaces.get(part.replace(raceMeasure,"").trim()
      .replace(/^(?:of |for |among |the )+/,"").replace(/ (?:people|adults|workers)$/,"")));
    if (races.every(Boolean)) return plot(races);
    if (raceRequest) return;
  }
  if (!/\d\d|teen|senior|prime[- ]age/.test(q)) return;
  q=q.replace(/(\d+) (?:years? )?(?:and|or) (?:older|over|above|up)/g,"$1+");
  let digits;
  const ages=[];
  for (let part of q.split(/ (?:vs\.?|versus|and|against|with) |,\s*/)) {
    const match=cpsAgeMeasures.find(([,pattern])=>pattern.test(part));
    if (match) {
      if (digits && digits!==match[0]) return;
      digits=match[0];
      part=part.replace(match[1]," ");
    }
    part=part.replace(/\s+/g," ").trim().replace(/^(?:(?:how many|number of|count of|size of|the|of|for|among|in|people|persons|adults|those|aged?|ages|group|us) )+/,"")
      .replace(/ (?:are|in|are in|who are)$/,"").replace(/[- ](?:year[- ]olds?|years old|yrs old|age group)$/,"")
      .replace(/\s*(?:-| to | through )\s*/,"-").replace(/\s*(?:plus|\+)$/,"+");
    if (/^(?:teenagers?|teens?|teenage)$/.test(part)) part="16-19";
    if (/^(?:seniors?|senior citizens?)$/.test(part)) part="65+";
    if (/^prime[- ]age(?:d)?$/.test(part)) part="25-54";
    if (!Object.hasOwn(participationAges,part)) return;
    ages.push(part);
  }
  if (!digits && current.length===1 && Object.values(participationAges).some(id=>id.slice(-5)===current[0].slice(-5)))
    digits=current[0].match(/^ln[su][01](00|10|20|23|30|40|50)\d{5}$/)?.[1];
  if (!digits) return;
  const ids=ages.map(age=>{
    const suffix=digits+participationAges[age].slice(-5);
    return catalog.find(s=>s.id==="lns1"+suffix || s.id==="lnu0"+suffix)?.id;
  });
  if (ids.every(Boolean)) return plot(ids);
}

async function runChartRequest(input,prepared) {
  if (!chartGenie || typeof input!=="string") return dispatchChartRequest(input,prepared);
  const text=requestWording(input);
  const agePlan=attainmentShareRequest(text,selected) || ageParticipationRequest(text,selected) || cpsLaborRequest(text,selected,data?.series);
  if (agePlan && data && !prepared?.addToChart && !prepared?.analysis)
    return runChartCommandOnce("",agePlan);
  const exactId=!prepared && exactSeriesName(text);
  if (exactId) return checkChartResult(await dispatchChartRequest("show ["+exactId+"]"),undefined);
  const conflict=chartConflict(text);
  if (conflict) return {error:conflict,clarification:true,keepChart:true,noSuggestions:true};
  const subtraction=prepared?.action==="plottedSubtraction" ? prepared : plottedSubtraction(text);
  if (subtraction && data) return subtractPlottedLines(subtraction.operands);
  const choice=text && economicChoice(text);
  if (choice && data) return runChartCommandOnce("",{...choice,choiceInput:text});
  // A job-change series is already the monthly change; never take a percent
  // change of it.
  if (!prepared && /^(?:the )?(?:monthly|one[- ]month|1[- ]month|month[- ]over[- ]month) change$/i.test(text) &&
      selected.length && selected.every(id=>/_change$/.test(id)) && !chartAnalysis.length && !scatterView && !briefingView)
    return {message:"Already showing the 1-month change.",keepChart:true};
  // Indexing a job-change series is meaningless; index its level instead,
  // as "payrolls indexed to 2019" does.
  const level=!prepared && /^index to 100 in /i.test(text) && selected.length===1 && !chartAnalysis.length &&
    /_change$/.test(selected[0]) && data?.series.find(s=>s.id===selected[0].replace(/_change$/,""));
  if (level) {
    const shown=await runChartRequest("show ["+level.id+"]");
    if (shown?.error || shown?.clarification) return shown;
    return runChartRequest(text);
  }
  if (!prepared && selected.length && !scatterView && !briefingView) {
    // "index to 100" with no base date uses the first visible month.
    if (/^(?:(?:normali[sz]e|index|rebase)(?: it| this| them| the chart)?(?: to 100)?|(?:show (?:it |this |them )?)?as an? index)$/i.test(text))
      return runChartRequest("index to 100 in "+month($("start").value));
    // "add potential" next to GDP means potential GDP, not the output gap.
    if (/^(?:add|show|include|overlay|plot) (?:the )?(?:cbo )?potential(?: gdp| output)?$/i.test(text) &&
        selected.some(id=>/(?:^|_)gdp$/.test(id)))
      return runChartRequest("add real potential gdp");
  }
  if (!prepared && /^(?:export|download|save|get)(?: me)?(?: (?:the|this|chart|chart's|as|to|a|an|in|my))* (?:csv|data|spreadsheet|excel)(?: file)?$/i.test(text)) {
    const button=$("csv");
    if (!button || button.disabled || button.hidden) return {error:"CSV download is unavailable for this chart.",keepChart:true};
    button.click();
    return {message:"Downloaded the chart data as CSV.",keepChart:true};
  }
  const reply=checkChartResult(await dispatchChartRequest(text,prepared),prepared);
  // "show me X" must mean the same as "X". When only the display verb stops
  // a request from resolving, use the bare request; otherwise restore the
  // original reply (and any choice prompt it created).
  const bare=!prepared && text.replace(/^(?:show|plot|chart|graph|display)(?: me)?(?: the)?\s+/i,"");
  const failed=r=>!r || Boolean(r.error || r.clarification || r.candidates?.length || r.completion);
  // Retry lookup misses only, never a deliberate refusal.
  const missed=r=>r && (r.candidates?.length ||
    /^(?:I couldn['’]t find|Series not found|I didn['’]t recognize|Which series\?|For “)/.test(r.error||""));
  if (bare && bare!==text && missed(reply)) {
    const retry=await runChartRequest(bare);
    if (!failed(retry)) return retry;
    return checkChartResult(await dispatchChartRequest(text,prepared),prepared);
  }
  // "X <edit>" must mean the same as "X" followed by "<edit>". When the
  // combined request misses, chart X first and then apply the edit.
  const split=!prepared && missed(reply) && text.match(new RegExp("^(.+?)\\s+("+chartEditSuffix+")$","i"));
  if (split && !/^(?:show|plot|chart|graph|display)$/i.test(split[1])) {
    const first=await runChartRequest(split[1]);
    if (failed(first)) return checkChartResult(await dispatchChartRequest(text,prepared),prepared);
    const second=await runChartRequest(split[2].replace(/^with /i,"add "));
    if (failed(second)) return second;
    return {...second,message:second.message||first.message};
  }
  // Questions about a value ("what was unemployment in April 2020", "when was
  // unemployment lowest", "what was the peak in mortgage rates"): chart the
  // series, then read the answer from the plotted line.
  const question=!prepared && missed(reply) && chartValueQuestion(text);
  if (question) {
    const shown=await runChartRequest(question.series+(question.date ? " from "+(+question.date.slice(0,4)-2)+" to "+(+question.date.slice(0,4)+2) : " since 1900"));
    if (failed(shown)) return checkChartResult(await dispatchChartRequest(text,prepared),prepared);
    const answer=plottedReading(question);
    return answer ? {...shown,message:answer} : shown;
  }
  return reply;
}
const monthNumbers={jan:1,feb:2,mar:3,apr:4,may:5,jun:6,jul:7,aug:8,sep:9,oct:10,nov:11,dec:12};
function chartValueQuestion(text) {
  const t=text.replace(/[?.!]+$/,"").trim();
  const dated=t.match(/^(?:what|how high|how low|where) (?:was|were|is) (?:the )?(.+?) (?:in|during|at|for|back in) ([a-z]{3,9})\.? ((?:19|20)\d\d)$/i);
  if (dated) {
    const m=monthNumbers[dated[2].slice(0,3).toLowerCase()];
    if (m) return {series:dated[1],date:dated[3]+"-"+String(m).padStart(2,"0")};
  }
  const when=t.match(/^when (?:was|were|did) (?:the )?(.+?) (?:at (?:its|their) |hit (?:its|their|a) |reach (?:its|their|a) )?(lowest|highest|peak|bottom|low|high|max(?:imum)?|min(?:imum)?)(?: point| level| ever| on record)?$/i);
  if (when) return {series:when[1],extreme:/low|bottom|min/i.test(when[2]) ? "min" : "max"};
  const what=t.match(/^(?:what (?:was|is|were)|what's) the (?:all[- ]time |record )?(peak|high|highest|max(?:imum)?|low|lowest|bottom|min(?:imum)?)(?: level| value| reading| point)? (?:in|of|for|on) (?:the )?(.+)$/i);
  if (what) return {series:what[2],extreme:/low|bottom|min/i.test(what[1]) ? "min" : "max"};
}
function plottedReading({date,extreme}) {
  if (scatterView || briefingView || treasuryCurveQuery || recessionQuery || !chart?.data.datasets.length) return;
  const dates=visibleDates(),readings=[];
  for (const [index,line] of chart.data.datasets.entries()) {
    if (!chart.isDatasetVisible(index) || chartAnalysis[line.analysisIndex]?.kind==="reference") continue;
    if (line.data.length!==dates.length) return;
    const unit={percent:"%",pp:" pp",thousands:" thousand",ratio:"",normalized_index:""}[line.unit];
    if (unit===undefined) return;
    const values=line.data.map(v=>Number.isFinite(v) ? v : Number.isFinite(v?.y) ? v.y : NaN);
    let i=-1;
    if (date) {
      // Quarterly lines are dated by the quarter's last month.
      i=dates.findIndex(x=>x.d===date);
      if (i<0) i=dates.findIndex(x=>x.d>date && x.d.slice(0,4)===date.slice(0,4) && +x.d.slice(5)-+date.slice(5)<3);
    } else {
      for (let j=0;j<values.length;j++)
        if (Number.isFinite(values[j]) && (i<0 || (extreme==="min" ? values[j]<values[i] : values[j]>values[i]))) i=j;
    }
    if (i<0 || !Number.isFinite(values[i])) continue;
    readings.push(line.label+" · "+chartDateLabel(dates[i].d)+" · "+Number(values[i].toFixed(2))+unit);
  }
  if (!readings.length) return;
  const label=date ? "" : (extreme==="min" ? "Lowest shown" : "Highest shown")+" · ";
  return label+readings.join(" · ");
}

async function dispatchChartRequest(input,prepared) {
  if (chartGenie && data && typeof input==="string" && input && !prepared?.analysis && !prepared?.addToChart) {
    const plan=economicChartRequest(input) || (/spf|professional forecasters|05yf05|5yr/i.test(input) && spfHistoryRequest(input));
    if (plan?.broadTopics) {
      const expected={...plan,broadTopics:[...plan.broadTopics],period:plan.period?.slice(),rate:plan.rate||"reported"};
      const outcome=await runChartCommandOnce("",plan);
      if (outcome.error || outcome.clarification || outcome.candidates?.length) return outcome;
      const mismatch=chartMismatch(expected,chart?.data.datasets||[],$("start").value,outcome.dateWindow,$("end").value);
      if (mismatch) {
        const issue={series:"series",rate:"growth rate",dates:"date range",observations:"available observations"}[mismatch];
        return {error:"I couldn't verify the "+issue+" for this chart. Please check the measure or date range."};
      }
      return outcome;
    }
  }
  if (chartGenie) {
    if (!data) {
      await initialReleaseCheck;
      if (!data) return {error:"Chart data is temporarily unavailable. Please try again.",keepChart:true};
    }
    await prepareChartRequests();
    const path=typeof input==="string" && await pathCommand(input,prepared);
    if (!path && treasuryCurveQuery?.mode==="impliedPath") {
      const command=chartGridlineRequest(input) || chartAxisFontRequest(input) || ChartCommands.chartLabelRequest(input) || prepared || await interpretChartGenie(input);
      const edit=editImpliedPath(command);
      if (edit) return edit;
    }
    if (path) {
      const before=captureChartEdit();
      const result=await showImpliedPath(path);
      if (!result.error) rememberChartEdit(before);
      return result;
    }
    // Everyday wording ("since covid", "replace with core CPI") is rewritten before any local lookup reads it.
    if (!prepared && typeof input==="string" && input.trim()) {
      const rewritten=await parserCall("resolveWording",input).catch(()=>null);
      if (!rewritten) return {error:"Unable to interpret this request. Please try again.",keepChart:true};
      if (rewritten.action==="guidedChart") prepared=rewritten;
      if (typeof rewritten==="string" && rewritten.trim()) input=rewritten;
    }
    if (selected.length===1 && selected[0]==="unrate" && !chartAnalysis.length && !scatterView &&
        !briefingView && /^(?:1|12) month change$/i.test(input))
      prepared={action:"guidedChart",operation:"points",window:parseInt(input,10)};
    if (prepared?.action==="guidedChart") {
      const before=captureChartEdit();
      const reply=await guidedChart(prepared,input);
      if (!reply.error && !reply.keepChart && treasuryCurveQuery?.mode==="impliedPath" &&
          ["plot","coverageComparison"].includes(prepared.operation)) showPrimaryChart();
      if (reply.error) return {...reply,keepChart:true,noSuggestions:true};
      if (!reply.keepChart) rememberChartEdit(before);
      return reply;
    }
    const cutoff=/\b(?:pre[ -]?|before +|prior +to +)((?:18|19|20|21)\d{2})[.!?]*$/i.exec(input?.trim());
    if (cutoff && !/\b(?:from|between)\b.*\b(?:to|and)\s*$/i.test(input.trim().slice(0,cutoff.index))) {
      const revised=(input.trim().slice(0,cutoff.index).trim()+" through "+(Number(cutoff[1])-1)).trim();
      const command=await interpretChartGenie(revised);
      if (command?.period?.[1]) {
        input=revised;
        prepared=command;
      }
    }
    const format=prepared?.action==="sfFormat" ? prepared :
      typeof SFFedFormat!=="undefined" && typeof input==="string" && SFFedFormat.request(input);
    if (format) {
      if (format.subject) {
        const base=await runChartCommand(format.subject);
        if (base?.error || base?.clarification || base?.candidates || base?.choiceKey) return base;
      }
      if (scatterView || calculatorView || recessionQuery || treasuryCurveQuery || !chart?.data.datasets.length)
        return {error:"Open a line or bar chart to apply this format.",keepChart:true};
      const before=captureChartEdit();
      if (format.enabled) {
        if (!chartText.sfFed && !briefingView && !$("recessions").disabled) {
          chartText.sfPreviousShading=$("recessions").checked;
          $("recessions").checked=true;
        }
        chartText.sfFed=true;
      } else {
        if (typeof chartText.sfPreviousShading==="boolean") $("recessions").checked=chartText.sfPreviousShading;
        delete chartText.sfPreviousShading;
        delete chartText.sfFed;
      }
      draw();
      rememberViewPreferences();
      rememberChartEdit(before);
      return {message:format.enabled?"Applied SF Fed format.":"Restored default chart format.",keepChart:true};
    }
    const historyRequest=typeof input==="string" && spfHistoryRequest(input);
    if (historyRequest) return runChartCommandOnce("",historyRequest);
    // Browsing leaves the chart intact until the user chooses a measure.
    const menu=prepared?.discovery ? prepared : prepared===undefined && input && /\s/.test(input)
      ? await parserCall("discover",input) : null;
    if (menu) {
      if (menu.action==="chartHelp") return {message:"Chart examples and edit commands.",showHelp:true,keepChart:true};
      const choiceKey="available:"+input.toLowerCase();
      const candidates=menu.candidates.map(id=>data.series.find(s=>s.id===id)).filter(Boolean);
      const id=commandChoiceOverrides?.get(choiceKey);
      if (candidates.some(s=>s.id===id)) {
        const next=["SP500","NASDAQCOM","RUT"].includes(id)
          ? {action:"stockIndex",indexes:[id],add:menu.addToChart}
          : {action:menu.addToChart?"select":"range",series:"["+id+"]"};
        return runChartCommandOnce("",next);
      }
      if (candidates.length) return {error:menu.reason,keepChart:true,discovery:true,choiceKey,candidates,
        choiceLabels:candidates.map(s=>menu.choiceLabels[s.id])};
    }
    const change=outlookEdit(input);
    if (change) return executeBriefing(change,briefingView.engine);
    const calculator=prepared?.action==="openCalculator" || prepared?.action==="closeCalculator" ?
      prepared : await calculatorRequest(input);
    if (calculator?.request) {
      try {
        await mountCalculator(calculator);
        return {message:"",keepChart:true};
      } catch (error) {
        console.error("Calculator unavailable",error);
        return {error:"Unable to load the calculator. Please try again.",keepChart:true};
      }
    }
    if (calculator) {
      closeCalculator();
      return {message:"",keepChart:true};
    }
  }
  if (chartGenie && !commandChoiceReducer) {
    const search=await import("./assets/series-search.mjs?v="+chartCommandParserVersion);
    commandChoiceReducer=search.collapseSeriesChoices;
  }
  const restricted=prepared || (/\bism\b/i.test(input) && await interpretChartGenie(input));
  if(restricted?.action==="licensedSeriesUnavailable")return ismDataUnavailable();
  if (chartGenie && input && prepared?.action!=="chartText") {
    const request=preTrendRequest(input);
    if (request) {
      const before=captureChartEdit();
      const result=await showPreTrend(request,input);
      if (result.error) return {...result,keepChart:true};
      rememberChartEdit(before);
      return result;
    }
    const output=/output per hour/i.test(input) && outputPerHourId(input);
    if (output) {
      const add=["select","addChartSeries"].includes(prepared?.action) ||
        /^(?:(?:please|pls|now|but) )*(?:add|include|overlay|and|also|plus)\b/i.test(input.trim());
      return runChartCommandOnce((add?"add [":"show [")+output+"]",{action:add?"select":"range",series:"["+output+"]",rate:"level"});
    }
  }
  const before=chartGenie && data && typeof input==="string" ? {plotted:[...selected,...chartAnalysis.flatMap(entry=>entry.ids)],
    start:$("start").value,end:$("end").value,latest:latest(),automatic:automaticRange} : null;
  let outcome;
  if (chartGenie && prepared?.action!=="chartText" &&
      /\b(?:prices?|costs?|charges?|bills?|rents?|fees|insuring|airfares?|vacant|unfilled|open positions|how much|nonfarm|payrolls?|unemployed|unemployment|jobless|jobs|adults|spending|hourly|income|permits|bea|preferred|favorite|food|groceries|fuel|gas)\b/i.test(input)) {
    try { outcome=await shortSeriesRequest(input,null,prepared); }
    catch (error) { console.warn("Short description lookup unavailable",error); }
  }
  if (!outcome) {
    outcome=await readChartCommand(input,prepared);
    if (chartGenie && outcome?.error && !outcome.downloadFailed) {
      try { outcome=await shortSeriesRequest(input,outcome) || outcome; }
      catch (error) { console.warn("Series lookup unavailable",error); }
      outcome=await semanticSeriesChoices(input,outcome) || outcome;
    }
  }
  if (before) {
    releaseInheritedDateRange(input,outcome,before);
    // A wholly new chart forgets the axis and style chosen for series that left with the old one.
    const plotted=[...selected,...chartAnalysis.flatMap(entry=>entry.ids)];
    if (outcome && !outcome.error && plotted.length && !plotted.some(id=>before.plotted.includes(id)))
      for (const id of before.plotted) { delete chartAxes[id]; delete chartStyles[id]; }
  }
  return outcome;
}
function conversationalChartText(input) {
  // Treat "Clear. Chart ..." as a replacement, keeping the old chart if lookup fails.
  let text=input.replace(/^\s*(?:clear|reset)(?: the chart)?\s*[.;,]\s*(?=(?:chart|show|plot|graph|display)\s)/i,"")
    .replace(/\blabou?r[\s-]*market[\s-]*(?=participation\b)/gi,"labor force ");
  // An unqualified numeric axis on a time series means the value axis.
  if (!scatterView && /\baxis\b.*\b(?:from|between|at|to)\b/i.test(text)) {
    text=text.replace(/\bhave ((?:the )?(?:(?:left|right) )?(?:y[- ]?)?axis) (?:go|run|span) /i,"set $1 ")
      .replace(/^((?:please )?(?:(?:set|make|let|change|adjust|start|begin|end) )?(?:the )?)axis\b/i,"$1y-axis")
      .replace(/^(?:set|change|adjust) (?:the )?((?:(?:left|right) )?y[- ]?axis) from (zero|[+-]?\d+(?:\.\d+)?%?)[.!?]?$/i,"start the $1 at $2");
  }
  return text;
}
function participationBreakdown(input) {
  const text=input.toLowerCase().replace(/[’']s\b/g,"").replace(/[.!?]+$/,"").trim();
  const match=text.match(/^(?:(?:please )?(add|include|show|plot|graph|chart|display|compare) )?(?:(all (?:types|groups|categories|measures) of) )?(women|men|female|male) (?:labou?r(?: force)? participation(?: rates?)?|lfpr)( by education(?: level)?)?$/);
  if (!match || !(match[2] || match[4])) return null;
  const sex=["women","female"].includes(match[3]) ? "women" : "men";
  // These four groups partition ages 25+. The other education series are subsets.
  const groups=["less than high school","high school no college","some college or associate degree","bachelor's degree or higher"];
  return {action:"demographics",measure:"participation",sex,groups:groups.map(group=>sex+" with "+group),
    addToChart:match[1]==="add" || match[1]==="include"};
}
async function readChartCommand(input,prepared) {
  if(chartGenie && /\b(?:axis|scale|xaxis|yaxis|y1|y2|axix|aixs|axsi)\b/i.test(input)) {
    const axis=await parserCall("axisRequest",input,{scatter:Boolean(scatterView)});
    if(axis)return runChartCommandOnce(input,axis);
  }
  if (chartGenie && input && prepared?.action!=="chartText") {
    if (/\b(?:pce|cpi|core|headline|inflation|breadth|categories|components|widespread|broad)\b/i.test(input)) {
      const measure=inflationMeasureRequest(input);
      if (measure) return runChartCommandOnce("",measure);
    }
    const text=conversationalChartText(input);
    if (text!==input) {input=text;prepared=undefined;}
    const breakdown=participationBreakdown(input);
    if (breakdown) {
      const result=await runChartCommandOnce(input,breakdown);
      if (!result.error) result.message="Showing labor force participation by education for "+breakdown.sex+" age 25 and older.";
      return result;
    }
    const labor=input.match(/^(?:please )?(?:(?:show|plot|chart|graph|display|add) )?(women|men)(?:[’']s)? labou?r(?: market)?[.!?]*$/i);
    if (labor) {
      const group=labor[1].toLowerCase(), suffix=group==="women" ? "00002" : "00001";
      const choiceLabels={["lns113"+suffix]:"Labor force participation rate",
        ["lns123"+suffix]:"Employment-population ratio",["lns140"+suffix]:"Unemployment rate"};
      return runChartCommandOnce(input,{action:"catalogSeriesChoice",reason:"Which labor market measure for "+group+"?",
        candidates:Object.keys(choiceLabels),choiceLabels,addToChart:/\badd\b/i.test(input)});
    }
  }
  // "End in 2019" is the same request as "through 2019".
  const ending=chartGenie && typeof input==="string" && !prepared &&
    input.match(/^\s*(?:end|ending|stop|stopping)(?: (?:it|this|the chart|the graph))? (?:in|at|on|with) (.+)$/i);
  if (ending) input="through "+ending[1];
  if(chartGenie && (/\bmonthly\b/i.test(input) || /\b(?:by|each|every|per) month[.!?]*$/i.test(input.trim())) && !/\(monthly\)/i.test(input) && !/\b(?:quantity|quatnity|volume) index/i.test(input)) {
    const parsed=prepared || await interpretChartGenie(input);
    const notice=await requestedMonthlyFrequency(input,parsed);
    if(notice) return notice;
  }
  if (chartGenie && input && prepared?.action!=="chartText" && typeof ChartTopicRequests!=="undefined") {
    if(!scatterView && await plottedDemographicConversation(input))
      return runChartCommandOnce(input,prepared);
    const measure=ChartTopicRequests.measureChoice?.(input);
    if (measure && !measure.selected) {
      const choiceKey="measure:"+measure.phrase.toLowerCase();
      const id=commandChoiceOverrides?.get(choiceKey);
      if (measure.candidates.includes(id)) return readChartCommand(input.replace(measure.phrase,"["+id+"]"));
      const candidates=measure.candidates.map(id=>data.series.find(item=>item.id===id)).filter(Boolean);
      return {error:measure.question,choiceKey,candidates,choiceLabels:candidates.map(item=>item.name),keepChart:true};
    }
    if (/^\s*(?:what(?: is|['’]s)|how(?: is|['’]s)) (?:the )?weather\b/i.test(input) &&
        !/\b(?:payrolls?|employment|jobs?|adjusted)\b/i.test(input))
      return {error:"I didn’t recognize that request.",keepChart:true};
    if (measure?.selected) {input=measure.selected; prepared=undefined;}
    const normalized=qualifiedCatalogCommand(input);
    if (normalized && typeof normalized==="object") {
      const adding=prepared && ChartCommands.chartRequestIntent(prepared,input)==="add";
      return runChartCommandOnce(input,adding && normalized.action==="range" && normalized.series ? {...normalized,action:"select"} : normalized);
    }
    if (normalized && normalized!==input) {
      const original=prepared || await interpretChartGenie(input);
      // A catalog alias for one member must not collapse a requested group.
      if (original?.action==="briefingChart" && original.broadTopics?.length>1 &&
          original.broadTopics.some(id=>normalized==="show ["+id+"]"))
        return runChartCommandOnce(input,original);
      if(original?.action==="range" && /^\[pce_detail_price_\d+\]$/.test(original.series) &&
          !/[(:]|\b(?:from|as reported|measured in)\b/i.test(input))
        return runChartCommandOnce(input,original);
      if (["select","addChartSeries"].includes(original?.action) && /^show \[[\w-]+\]$/.test(normalized)) {
        const series=normalized.slice(5);
        return runChartCommandOnce("add "+series,{...original,series});
      }
      const reading=original?.action==="range" && original.series && findCommandSeries(original.series,data.series);
      prepared=reading?.rate && normalized==="show ["+reading.series?.id+"]"
        ? {...original,series:"["+reading.series.id+"]",rate:reading.rate} : undefined;
      input=normalized;
    }
  }
  const chosen=typeof commandChoiceOverrides!=="undefined" && commandChoiceOverrides?.get(closestChoiceKey(input));
  if (chosen) {
    const gap=analystGap(input);
    if (gap) return runChartCommandOnce(gap.make(chosen));
  }
  const rewrite=analystDirectRequest(input);
  const rewritten=rewrite && explicitChartDates.test(input) && !explicitChartDates.test(rewrite) ? null : rewrite;
  const adding=prepared && ChartCommands.chartRequestIntent(prepared,input)==="add";
  const direct=adding && /^show \[/.test(rewritten || "") ? rewritten.replace(/^show /,"add ") : rewritten;
  const outcome=direct ? await runChartCommandOnce(direct) : await runChartCommandOnce(input,prepared);
  if (outcome && !outcome.error && !direct) {
    const fuller=analystFullerReading(input,outcome);
    const retry=fuller && await runChartCommandOnce(fuller);
    if (retry && !retry.error) return retry;
  }
  // We already recognized the chart. A source outage must not trigger a different series.
  if (!outcome?.error || outcome.downloadFailed || outcome.stylePrompt || outcome.completion || outcome.referencePrompt ||
      outcome.clarification || outcome.tradeGoldPrompt) return outcome;
  // A question about which series is overridden only by a name analysts use for exactly one series.
  const asksWhich=(outcome.candidates?.length || outcome.choiceKey || outcome.missingOperand) && !/^For “/.test(outcome.error);
  for (const request of analystRestatements(input,asksWhich)) {
    const retry=await runChartCommandOnce(request);
    if (!retry.error || (!asksWhich && (retry.candidates?.length || retry.choiceKey))) return retry;
  }
  if (asksWhich) return outcome;
  const restated=/^(?:Series not found here: |I didn’t recognize that request\.)/.test(outcome.error) && await modelRestatement(input);
  if (restated) {
    const retry=await runChartCommandOnce(restated);
    if (!retry.error) return retry;
  }
  return closestSeriesChoices(input,outcome) || outcome;
}
async function runChartCommandOnce(input,prepared) {
  const editText=input.trim().toLowerCase().replace(/\s+/g," ").replace(/[.!?]+$/,"").replace(/^(?:please|pls|can you|could you) /,"");
  if (chartGenie && /^(?:make|change|turn|convert|set|show|plot) (?:the )?fci(?: series)? (?:in |as |to |into )?(?:a )?(?:bar|column)(?:s| chart| graph)?$/.test(editText)) {
    const plotted=selected.filter(id=>["nfci","anfci","fci_growth"].includes(id));
    if (plotted.length>1) return {error:"Which measure should use bars? Specify NFCI, ANFCI or FCI-G.",keepChart:true};
    const id=plotted[0] || "nfci";
    return runChartCommand((plotted.length ? "make " : "show ")+"["+id+"] as a bar chart");
  }
  const signPair=/\b(?:positive(?: bars?| values?)? (?:and|vs|versus|&) negative|negative(?: bars?| values?)? (?:and|vs|versus|&) positive)\b/;
  const resetColors=/^(?:reset|restore|remove) (?:the )?(?:bar colors?|sign colors?|colors? by sign)$/.test(editText);
  if (chartGenie && (resetColors || (signPair.test(editText) && /colou?r|different|distinguish/.test(editText)) ||
      /^(?:colou?r|shade) (?:the )?bars by sign$/.test(editText))) {
    if (scatterView || briefingView || treasuryCurveQuery || recessionQuery ||
        !chart?.data.datasets.some((d,i)=>chart.getDatasetMeta(i).type==="bar"))
      return {error:"Switch to a bar chart first.",keepChart:true};
    const before=captureChartEdit();
    if (resetColors) delete chartText.signColors;
    else chartText.signColors=true;
    draw();
    rememberChartEdit(before);
    return {message:resetColors ? "Restored bar colors." : "Positive bars are blue. Negative bars are orange.",keepChart:true};
  }
  const gridlines=prepared?.action==="chartGridlines" ? prepared : chartGridlineRequest(input);
  if (gridlines) return setChartGridlines(gridlines.hidden);
  if(prepared?.action==="axisTickFont")return setAxisTickFont(prepared);
  const axisFont=prepared?.action==="axisTitleFont" ? prepared : chartAxisFontRequest(input);
  if (axisFont) return setAxisTitleFont(axisFont);
  const chartLabel=prepared?.action==="chartText" ? prepared :
    ["yAxisBounds","axisRangeScale","axisClarification","axis","scatterAxisEdit"].includes(prepared?.action)
      ? null : ChartCommands.chartLabelRequest(input);
  const undo = prepared?.action==="undoChart" || /^undo(?: (?:that|the last)(?: change|switch|removal)?)?[.!?]*$/i.test(input.trim());
  if (undo) return undoChartEdit();
  if (chartGenie && /^(?:reset|clear|start over|start again)(?: (?:the |this |my )?(?:chart|graph|view))?[.!?]*$/i.test(input.trim()))
    return resetChartView();
  const residual=chartGenie && (prepared?.action==="residualize" ? prepared : residualizationRequest(input));
  if (residual) {
    const before=captureChartEdit();
    const result=await addResidualizedSeries(residual);
    if (!result.error) rememberChartEdit(before);
    return result;
  }
  const labels=prepared?.action==="seriesLabelMode" ? prepared.mode : !chartLabel && directSeriesLabelRequest(input);
  if (labels) return setSeriesLabelMode(labels);
  if (chartGenie && !chartLabel) {
    const chicago=await chicagoLaborRequest(input);
    if (chicago) return chicago;
  }
  if (chartGenie && !chartLabel) {
    const conventionalRate=input.replace(/\b3[ -]?m(?:o(?:nths?)?)? *(?:\/ *| +)3[ -]?m(?:o(?:nths?)?)?\b(?: +ann(?:uali[sz]ed)?\.?)?/gi,"3-month annualized");
    if (conventionalRate!==input) prepared=await interpretChartGenie(conventionalRate);
    const asksContributions=/\bcontributions?\b|\bwhat (?:drove|drives|is driving|made up|contributed to|contributes to|is contributing to) (?:this|that|it)\b/i.test(input);
    if (prepared===undefined && (asksContributions || /\b(?:v\.?|vs|versus|verssu|verus|against|alongside|less than (?:a )?high school)\b/i.test(input) ||
        typeof ChartTopicRequests!=="undefined" && ChartTopicRequests.match(input)))
      prepared=await interpretChartGenie(input);
    const unstack=/^\s*(?:please )?unstack[.!?]*\s*$/i.test(input);
    if (prepared===undefined && /,|\s(?:and|plus|&|\+)\s/i.test(input) &&
        /\b(?:detrend|smooth|normalize|rebase|filter|relative|average|avgs?|averages|mean|log|difference|growth)\b/i.test(input))
      prepared=await interpretChartGenie(input);
    const topic=sharedTransform(prepared) ? null : (unstack ? {action:"stackPlotted",enabled:false} : quickChartGrowth(input) || shorthandGDPGrowth(input)) ||
      catalogTopicCommand(input,prepared) || resolveCatalogComparison(input,prepared) ||
      (asksContributions && contributionFollowup(input,prepared));
    if (topic) prepared=topic;
  }
  if (typeof chartGenie!=="undefined" && chartGenie && !chartLabel && (prepared?.action==="quarterlyGDPOnly" || monthlyFrequencyWording.test(input) ||
      ["monthly","annualized"].includes(prepared?.rate))) {
    if (prepared===undefined) prepared=await interpretChartGenie(input);
    const notice=await requestedMonthlyFrequency(input,prepared);
    if (notice) return notice;
  }
  if (typeof chartGenie!=="undefined" && chartGenie && !chartLabel && !prepared?.catalogExact) {
    const engine=await briefingModule().catch(error=>{console.error("Briefing chart module unavailable",error);return null;});
    const newChart=engine?.parse(input,briefingView?.command);
    const request=newChart || (engine && briefingView && engine.edit(input,briefingView.command));
    if (request && (request.kind!=="exit" || briefingView || !scatterView))
      return executeBriefing(request,engine,{newChart:Boolean(newChart)});
    if (briefingView) {briefingView=undefined;draw();renderSources();}
  }
  if (isTargetCorrection(input)) return correctLastSeriesEdit(input);
  const participationGroup = input.trim().match(/^(?:(?:what about|same for|of|for) )?(women|men|mothers?|moms|fathers?|dads)[?.!]*$/i);
  const participationFollowup = participationGroup && selected.length > 0 &&
    selected.every(id => id === "civpart" || id.startsWith("lns113") || id.startsWith("family_lfpr_") ||
      data.series.find(item=>item.id===id)?.demographic_measure==="participation")
    ? {action:"demographics",measure:"participation",groups:[participationFollowupGroup(participationGroup[1])]} : null;
  const removeTradeGold=selected.includes("bopgstb") && !selected.includes("commodity_gold") &&
    /^(?:(?:please|pls|can you|could you) )?(?:remove|exclude|strip out|take out|leave out|without) (?:the )?(?:nonmonetary )?gold(?: (?:from|in) (?:the )?trade balance)?[?.!]*$/i.test(input.trim());
  const tradeFollowup=removeTradeGold ? {action:"select",series:"[trade_balance_ex_gold]",addToChart:true} : null;
  if (prepared===undefined && /\b(?:bopgstb|trade|imports?|improts|impots|importts)\b/i.test(input))
    prepared=await interpretChartGenie(input);
  const tradeAddition=prepared?.action==="select" &&
    /^\[(?:bopgstb|trade_balance_ex_gold(?:_oil)?|ai_sensitive_imports)\]$/.test(prepared.series) ? prepared : null;
  const cumulative=!scatterView && cumulativeBaseRequest(input,chartAnalysis.some(line=>line.kind==="cumulativeGrowth"));
  const command=chartLabel || (prepared?.action==="scatterAxisEdit" && prepared) ||
    (scatterView && (ScatterLabels.parse(input) || ScatterEdits.parse(input))) ||
    cumulative || (chartGenie && !scatterView && (educationEarningsFollowup(input) || await plottedDemographicConversation(input))) ||
    participationFollowup || tradeFollowup || tradeAddition || contextualAddition(input) ||
    (prepared!==undefined ? prepared : await interpretChartGenie(input));
  if (command?.action==="undoChart" || /^undo (?:that|the last) (?:change|switch|removal)[.!?]*$/i.test(input.trim())) return undoChartEdit();
  const before=chartEditDepth ? null : captureChartEdit();
  chartEditDepth++;
  let outcome;
  try {
    outcome=await executeSubmittedChartCommand(input,command);
    const namedPlot=command?.action==="periodGrowth" && command.mode==="new" ||
      command?.action==="style" && ChartCommands.chartRequestIntent(command,input)==="replace";
    if (!outcome.error && !outcome.keepScatter && scatterView && command && command.action!=="scatterPlot" &&
        (namedPlot || primaryPlotCommands.has(command.action) && (command.action!=="range" || command.series))) {
      scatterView=undefined;
      draw();
    }
    if (before && !outcome.error && !outcome.completion && !outcome.stylePrompt && !outcome.showHelp && !outcome.links) {
      if (command?.action==="treasuryCurve" && recessionQuery) {
        clearRecessionComparison();
        rememberViewPreferences();
      } else if (command?.action==="recessionCompare" && treasuryCurveQuery) {
        clearTreasuryCurve();
        rememberViewPreferences();
      } else if (!["treasuryCurve","recessionCompare"].includes(command?.action) &&
          (treasuryCurveQuery || recessionQuery) &&
          (!command || namedPlot || primaryPlotCommands.has(command.action) || primaryChartView(before)!==primaryChartView(chartViewSnapshot()))) {
        showPrimaryChart();
      }
    }
    return outcome;
  } finally {
    chartEditDepth--;
    rememberChartEdit(before,outcome && !outcome.error && !outcome.stylePrompt ? command : undefined);
  }
}
function resolvePriceBasisComparison(command) {
  const pairs=spendingPricePairs();
  const eligible=[...pairs.values()].map(({real})=>real);
  const aliases={gdp:"real_gdp","gross domestic product":"real_gdp",pce:"real_pce",
    "personal consumption expenditures":"real_pce","consumer spending":"real_pce","household spending":"real_pce",
    "retail sales":"real_retail","business investment":"real_business","government spending":"real_government",
    "government purchases":"real_government","equipment investment":"real_equipment","housing investment":"real_residential"};
  const name=command.series;
  const lookup=commandSeriesKey(name).replace(/^(?:us|u s|american) /,"");
  const choiceKey="price-basis:"+lookup;
  const preferred=commandChoiceOverrides?.get(choiceKey) || aliases[lookup];
  const match=preferred && pairs.has(preferred) ? {series:pairs.get(preferred).real} :
    findCommandSeries("real "+name,eligible);
  const result=match.error && !match.candidates?.length ? findCommandSeries(name,eligible) : match;
  if (!result.series) {
    const candidates=result.candidates;
    return {error:candidates?.length ? "Which measure should I compare in nominal and real terms?" :
      "I couldn’t find matching nominal and real series for “"+name+"”.",choiceKey,candidates,keepChart:true};
  }
  const {nominal,real}=pairs.get(result.series.id);
  if (["monthly","annualized"].includes(command.rate) && [real,nominal].some(series=>series.frequency==="Quarterly"))
    return quarterlyFrequencyNotice([real,nominal]);
  if (command.rate!=="level" && ![real,nominal].every(hasSeriesRates))
    return {error:"The matched nominal and real series are available as levels.",keepChart:true};
  const [first,second]=command.nominalFirst ? [nominal,real] : [real,nominal];
  return {...command,action:"compare",series:"["+first.id+"]",other:"["+second.id+"]"};
}
async function chicagoLaborRequest(input,{restoreStyle=false}={}) {
  input=input.replace(/\b(?:chi|chigaco|chicgao|chcago)[ .-]+fed\b/gi,"Chicago Fed")
    .replace(/\b(?:unememployment|unemployement|unemplyment|unemploymnt|unemp)\b/gi,"unemployment")
    .replace(/\b(?:hist|histgram|histogarm|histogra[mn]m|historgam)\b/gi,"histogram")
    .replace(/\b(?:probabilites|probablities|probablity|probablities|probs)\b/gi,"probabilities")
    .replace(/\b(?:advnace|adavnce|advanve)\b/gi,"advance")
    .replace(/\b(?:fianl|finl|fainal)\b/gi,"final")
    .replace(/\bnoveme?ber\b/gi,"November")
    .replace(/\boctber\b/gi,"October");
  const chicago=/\b(?:chicago fed|chicago federal reserve|cflmi)\b/i.test(input);
  const forecast=/\b(?:unemployment(?: rate)?|u\.?r\.?)\b/i.test(input);
  const explicitEdition=input.match(/\b(advance|final|revised)\b/i)?.[1].toLowerCase();
  const activeHistogram=briefingView?.model.kind==="unemploymentHistogram" ? briefingView.model : null;
  const monthName="jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
  const followup=activeHistogram && new RegExp(
    "^(?:please )?(?:(?:show(?: me)?|plot|use|switch to|change to|what about|how about|same|do|go back to)\\s+)?(?:it\\s+)?(?:(?:for|in)\\s+)?"+
    "((?:"+monthName+")(?:[ .,-]+['’]?(?:20)?\\d{2})?|20\\d{2}-(?:0[1-9]|1[0-2])|(?:the )?(?:previous|prior|last) month|advance|final|revised)"+
    "(?:\\s+(?:advance|final|revised))?(?: instead)?[?.!]*$","i").exec(input.trim());
  const histogram=Boolean(followup) || /\b(?:histogram|probabilit(?:y|ies)|odds)\b/i.test(input);
  if (!(followup || (chicago && (histogram || forecast && !/\bcontributions?\b/i.test(input) &&
        (explicitEdition || /\b(?:forecast|nowcast|real[- ]time)\b/i.test(input)))) ||
        (histogram && (forecast || chicagoLaborForecastEdition && /^\s*(?:(?:please|pls|could you|can i|can you)\s+)*(?:(?:show(?: me)?|plot|make|give me|see)\s+)?(?:a |the )?(?:histogram|probabilit(?:y|ies)|odds)\b/i.test(input))) ||
        (chicagoLaborForecastEdition && /^(?:use |show )?(?:advance|final|revised)(?: instead)?[?.!]*$/i.test(input.trim())))) return null;
  const m=input.match(/\b(20\d\d)-(0[1-9]|1[0-2])\b/);
  const named=input.match(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)[ .,-]+['’]?((?:20)?\d\d)\b/i);
  const period=m?.[0] || (named && (named[2].length===2?"20":"")+named[2]+"-"+String(["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"].indexOf(named[1].slice(0,3).toLowerCase())+1).padStart(2,"0"));
  if (histogram) {
    const requestedEdition=explicitEdition || activeHistogram?.edition || chicagoLaborForecastEdition;
    const bareMonth=(!period && input.match(new RegExp("\\b("+monthName+")\\b","i")))?.[1];
    const monthNumber=bareMonth && String(["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"]
        .indexOf(bareMonth.slice(0,3).toLowerCase())+1).padStart(2,"0");
    const prior=followup && /\b(?:previous|prior|last) month\b/i.test(followup[1])
        ? new Date(Date.UTC(Number(activeHistogram.date.slice(0,4)),Number(activeHistogram.date.slice(5))-2,1)).toISOString().slice(0,7)
        : null;
    const sameMonth=followup && /^(?:advance|final|revised)$/i.test(followup[1]) ? activeHistogram.date : null;
    return showChicagoHistogram({requestedEdition,period,prior,sameMonth,monthNumber,bareMonth,restoreStyle});
  }
  const editions=["advance","final","revised"];
  const edition=explicitEdition || editions.filter(type=>data.series.some(item=>item.id==="cflmi_ur_"+type+"_50"))
    .sort((a,b)=>data.series.find(item=>item.id==="cflmi_ur_"+b+"_50").through.localeCompare(
      data.series.find(item=>item.id==="cflmi_ur_"+a+"_50").through) || Number(b==="final")-Number(a==="final"))[0];
  const one=input.match(/\b(?:p(16|25|50|75|84)|(16|25|50|75|84)(?:th)? percentile)\b/i);
  const ids=(one ? [one[1] || one[2]] : [16,25,50,75,84]).map(p=>"cflmi_ur_"+edition+"_"+p);
  const add=/^\s*(?:please )?add\b/i.test(input);
  const next=add ? [...new Set([...selected,...ids])] : ids;
  if (!edition || !ids.every(id=>data.series.some(item=>item.id===id)))
    return {error:"The Chicago Fed "+(edition || "")+" unemployment forecast isn’t available.",keepChart:true};
  if (period) {
    await DashboardData.ensure(data,ids);
    const index=data.dates.indexOf(period);
    if (index<0 || !ids.every(id=>Number.isFinite(data.series.find(item=>item.id===id).rates.reported[index])))
      return {error:"No published "+edition+" forecast is available for "+month(period)+".",keepChart:true};
  }
  if (briefingView) briefingView=undefined;
  if (!await changeSelection(next,{newChart:!add})) return {error:"The Chicago Fed unemployment forecast couldn’t be loaded."};
  chicagoLaborForecastEdition=edition;
  if (!add) {
    chartAnalysis.length=0;
    setRange("all");
    if (period) setCommandDateRange([period,period]);
  }
  draw();renderSources();
  return {message:"Showing the Chicago Fed "+edition+" unemployment forecast"+(one?".":" at the 16th, 25th, 50th, 75th, and 84th percentiles.")};
}

async function showChicagoHistogram({requestedEdition,period,prior,sameMonth,monthNumber,bareMonth,restoreStyle}) {
  try {
    const history=await DashboardData.download("assets/chicago-fed-labor-probabilities.json","no-store");
    const date=period || prior || sameMonth || Object.keys(history).sort().reverse().find(date=>
      (!monthNumber || date.endsWith("-"+monthNumber)) && (!requestedEdition || history[date][requestedEdition]));
    const releases=history[date];
    const edition=requestedEdition || (releases?.final ? "final" : releases?.advance ? "advance" : "revised");
    const bins=releases?.[edition];
    if (!bins?.length) return {error:"No published "+edition+" probability histogram is available"+(date?" for "+month(date):bareMonth?" for "+bareMonth:"")+".",keepChart:true};
    const model={kind:"unemploymentHistogram",title:"Unemployment rate forecast probabilities",
      subtitle:month(date)+" · "+edition[0].toUpperCase()+edition.slice(1)+" release",date,edition,bins,
      note:"The bars show the published probabilities for changes from the last reported BLS unemployment rate.",
      source:"Federal Reserve Bank of Chicago · Labor Market Indicators"};
    const engine=await briefingModule();
    chicagoLaborForecastEdition=edition;
    displayBriefingHistogram(model,engine,restoreStyle);
    return {message:model.title+" · "+model.subtitle+".",links:[["Chicago Fed release",chicagoLaborSource]],keepChart:true};
  } catch (error) {
    console.error("Chicago Fed forecast probabilities unavailable",error);
    return {error:"The Chicago Fed forecast probabilities couldn’t be loaded.",keepChart:true,downloadFailed:true};
  }
}
function displayBriefingHistogram(model,engine,restoreStyle) {
  scatterView=undefined;displayedScatter=undefined;
  if (treasuryCurveQuery || recessionQuery) showPrimaryChart();
  if (!restoreStyle) clearCustomChartText();
  briefingView={model,engine,command:{kind:"unemploymentHistogram",edition:model.edition,date:model.date}};
  draw();
}

async function plotBudgetProjection(input,{gdpPreset=false}={}) {
  const engine=await budgetProjections();
  if (!gdpPreset && !engine.isProjectionRequest(input)) return null;
  try {
    const result=gdpPreset ? await engine.latestGdpComparison() : await engine.resolve(input,commandChoiceOverrides);
    if (result.error) return result;
    const incoming=engine.snapshot(result.items).snapshot.series;
    const next=result.add ? [...new Set([...selected,...incoming.map(item=>item.id)])] : incoming.map(item=>item.id);
    const known=new Map([...projectionItems,...result.items].map(item=>[item.vintage+"-"+item.key,item]));
    projectionItems=[...known.values()];
    projectionCatalog=engine.snapshot(projectionItems);
    await load();
    if (!await changeSelection(next,{newChart:!result.add})) return {error:"Could not load the budget projections."};
    const first=result.items.map(item=>item.dates[0][0]).sort()[0];
    const last=incoming.map(item=>item.through).sort().at(-1);
    if (result.add) setCommandDateRange([[$("start").value,first].sort()[0],[$("end").value,last].sort().at(-1)]);
    else {chartAnalysis.length=0;setAutomaticDateRange([first,last]);}
    draw();renderSources();
    return {message:"Showing "+incoming.map(item=>item.name).join(" and ")+"."};
  } catch (error) {
    console.error("Budget projection archive error",error);
    return {error:"The budget projection data couldn’t be loaded. Try again.",keepChart:true};
  }
}
async function executeSubmittedChartCommand(input,prepared) {
  if(prepared?.action==="licensedSeriesUnavailable")return ismDataUnavailable();
  if(prepared?.action==="annualizeChartGrowth")return setGrowthAnnualization(prepared.annualize);
  if (chartGenie && prepared?.action!=="chartText" &&
      !(/\boutput gap\b/i.test(input) && !/\b(?:forecast|projections?|vintage)\b/i.test(input)) &&
      /\b(?:cbo|omb|congressional budget office|office of management and budget|president'?s budget)\b/i.test(input)) {
    const projection=await plotBudgetProjection(input);
    if (projection) return projection;
  }
  if (chartGenie && prepared?.action!=="chartText" && /\b(?:vvix|ovx|vix|cboe (?:market )?volatility index)\b/i.test(input)) {
    return {message:"Cboe publishes VIX, VVIX, and OVX history. Public charting requires Cboe permission.",
      links:[["Cboe volatility index data","https://www.cboe.com/tradable-products/vix/vix-historical-data"]],keepChart:true};
  }
  const parsedCommand=prepared!==undefined ? prepared : await interpretChartGenie(input);
  if (parsedCommand?.action==="quickChartGrowth") return switchChartGrowth(parsedCommand.rate);
  if (parsedCommand?.action==="exclusionEffect") return showExclusionEffect(parsedCommand.source,parsedCommand.type);
  if (parsedCommand?.action==="clarifyContributionScope")
    return {error:"Contributions to which measure?",clarification:true,keepChart:true,
      suggestions:["Show contributions to GDP","Show contributions to core CPI","Show contributions to headline PCE"]};
  if (parsedCommand?.action==="clarifyDemographicMeasure") {
    const groups=parsedCommand.groups || [parsedCommand.group];
    const cohort=groups.join(" and ");
    return {error:parsedCommand.reason==="denominator" ?
      "Should the denominator be the labor force or everyone in the group?" :
      "Do you mean people who are unemployed and looking for work, or everyone who is not employed?",
      clarification:true,keepChart:true,suggestions:["Show unemployment count for "+cohort,"Show the unemployment rate for "+cohort,
        "Show employment rate for "+cohort]};
  }
  if (["clarifyChartType","clarifyChartSeries"].includes(parsedCommand?.action))
    return {error:parsedCommand.action==="clarifyChartType" ? "Which chart type would you like?" : "Which series would you like to add?",
      clarification:true,keepChart:true,suggestions:parsedCommand.action==="clarifyChartType" ?
        ["Show as lines","Show as bars","Make this a scatter"] : ["Add CPI","Add unemployment","Add oil"]};
  if (parsedCommand?.action==="clarifyChartEdit") return {error:"What would you like to change in the chart?",
    clarification:true,keepChart:true,suggestions:["Show the last 5 years","Make it bars","Remove gridlines"]};
  if (scatterView && ["select","addChartSeries"].includes(parsedCommand?.action)) return addScatterSeries(parsedCommand);
  if (scatterView && parsedCommand?.action==="scatterAxisEdit") return setScatterAxis(parsedCommand);
  if (scatterView && parsedCommand?.action==="scatterAxisInfo") {
    const axis=parsedCommand.axis;
    if (axis==="both") return {message:"X: "+displayedScatter.x.axis+"; Y: "+displayedScatter.plots.map(plot=>plot.axis.axis).join(" and "),keepChart:true};
    const item=axis==="x" ? displayedScatter.x : displayedScatter.plots[axis==="y"?0:1]?.axis;
    return {message:item ? (axis==="secondY"?"Second Y":axis.toUpperCase())+" axis: "+item.axis : "This scatter has one Y series.",keepChart:true};
  }
  if (scatterView && parsedCommand?.action==="scatterEquality") {
    scatterView={...scatterView,equality:parsedCommand.enabled};
    draw();
    return {message:parsedCommand.enabled?"Added the equality line (y = x).":"Removed the equality line.",keepChart:true};
  }
  if (scatterView && parsedCommand?.action==="scatterDotColor") {
    const styles=displayedScatter.plots.map((plot,index)=>({...scatterView.styles?.[index],
      dotColor:ChartCommands.commandColor(parsedCommand.shade+" "+(plot.dotColor || plot.color))}));
    scatterView={...scatterView,styles};
    draw();
    return {message:parsedCommand.direction==="darker" ? "Darkened the scatter dots." : "Lightened the scatter dots.",keepChart:true};
  }
  if (parsedCommand?.action==="scatterLabel") return labelScatterPoint(parsedCommand);
  if (parsedCommand?.action==="archiveRequired") {
    const messages={
      vintage:"That exhibit requires the original Tealbook vintage. Open the meeting’s Tealbook A in the Federal Reserve’s historical FOMC materials.",
      payroll:"That exhibit requires the staff pooled payroll estimate and its confidence band. See the June 2019 Tealbook A labor market exhibits.",
      intraday:"That event chart requires intraday Eurodollar futures and Treasury quotes. The dashboard Treasury history uses monthly yields."
    };
    return {error:messages[parsedCommand.reason],keepChart:true};
  }
  if (parsedCommand?.action==="stockIndex") {
    // Keep a date window the grammar did not attach to the index request.
    const dated=parsedCommand.period || parsedCommand.months || parsedCommand.years || parsedCommand.month ||
      parsedCommand.fullHistory || typeof ChartAnalystRequests==="undefined";
    const stockCommand=dated ? parsedCommand : {...parsedCommand,...ChartAnalystRequests.window(input)};
    const requested=stockCommand.macro || [];
    const items=stockCommand.add ? chartSeries() : requested.map(id=>data.series.find(s=>s.id===id)).filter(Boolean);
    const context=items.map(item=>({
      id:item.id, code:item.code, source:item.source, name:item.name, rate:selectedSeriesRate(item,$("rate").value)
    }));
    const shown=await StockIndexes.show(stockCommand,context);
    // Say so when a growth rate was asked for: stock indexes are drawn as index levels.
    const growth=/\b(?:year[- ]over[- ]year|year[- ]on[- ]year|yoy|y\/y|12[- ]month|month[- ]over[- ]month|mom|m\/m|annuali[sz]ed|percent(?:age)? change|growth rate)\b/i.test(input);
    return growth && shown?.message ? {...shown,message:shown.message+" Stock indexes are shown as index levels; growth rates are not available for them."} : shown;
  }
  let command=parsedCommand;
  if (command?.action==="comparePriceBasis") {
    command=resolvePriceBasisComparison(command);
    if (command.error || command.keepChart) return command;
  }
  if (command?.action==="catalogEditSource") {
    const key="catalog-edit-source:"+input.toLowerCase(),id=commandChoiceOverrides?.get(key);
    if (!selected.includes(id)) return {error:"Which plotted line do you mean?",choiceKey:key,candidates:chartSeries()};
    command=recentCatalogEdit(command.input,id);
    if (!command) return {error:"Which measure should replace that line?"};
  }
  if (command?.action==="catalogSwitch") {
    const key="catalog-switch:"+input.toLowerCase();
    const id=command.candidates.length===1 ? command.candidates[0] : commandChoiceOverrides?.get(key);
    if (!command.candidates.includes(id)) return {error:"Which replacement measure?",choiceKey:key,
      candidates:command.candidates.map(id=>data.series.find(s=>s.id===id)),choiceLabels:command.candidates.map(id=>{
        const s=data.series.find(item=>item.id===id);return s.name+" · "+(s.unit || id);
      })};
    command={action:"repeatChart",replace:"["+command.source+"]",series:"["+id+"]",useDestinationDefault:true};
  }
  if (command?.action==="basketOrComparison") {
    const key="basket-or-comparison:"+input.toLowerCase(), choice=commandChoiceOverrides?.get(key);
    if (!choice) return {error:"Did you want two series or one inflation basket?",choiceKey:key,
      candidates:[{id:"compare"},{id:"basket"}],choiceLabels:["Compare two series","Exclude all listed categories"]};
    command=choice==="compare" ? command.pair : command.basket;
  }
  if (command?.comparisonOperands) {
    const resolved=[];
    for (const [index,original] of command.comparisonOperands.entries()) {
      const key="comparison:"+index+":"+input.toLowerCase();
      const operand=commandChoiceOverrides?.get(key+":replacement") || original;
      const choice=commandChoiceOverrides?.get(key);
      if (operand.candidates) {
        const candidates=operand.candidates.map(id=>data.series.find(s=>s.id===id)).filter(Boolean);
        if (!choice || !candidates.some(s=>s.id===choice)) return {
          error:"For “"+operand.label+"”: "+operand.reason,candidates,choiceKey:key,
          choiceLabels:candidates.map(s=>s.name+" · "+[s.unit,s.code || s.id].filter(Boolean).join(" · "))
        };
        resolved.push("["+choice+"]");
      } else {
        const name=operand.series;
        if (operand.label && /^[a-z]$/i.test(name))
          return {error:"Which series do you mean by “"+operand.label+"”? Enter its name.",missingOperand:key};
        const match=findCommandSeries(choice ? "["+choice+"]" : name,data.series);
        if (match.error) return {...match,error:"For “"+(operand.label || name)+"”: "+match.error+
          (match.candidates?.length ? "" : " Enter another name for this series."),choiceKey:key,
          missingOperand:match.candidates?.length ? undefined : key};
        resolved.push(operand.label && match.rate && !choice ? name : "["+match.series.id+"]");
      }
    }
    command={...command,series:resolved[0],other:resolved[1],...(resolved[2] ? {secondY:resolved[2]} : {})};
  }
  if (command?.action==="scatterXAxis") return setScatterAxis(command);
  if (command?.action==="swapScatterAxes" || scatterView && command?.action==="reorderStack" &&
      /^(?:please )?reverse (?:the )?order[.!?]*$/i.test(input.trim())) return swapScatterAxes();
  if (command?.action==="switchInflationBasket") return switchInflationBasket(command.basket);
  if (command?.action==="switchLaborMeasure") return switchLaborMeasure(command,input);
  if (command?.action==="keepPlotted") {
    const items=chartSeries(), key="keep:"+input.toLowerCase();
    const chosen=commandChoiceOverrides?.get(key);
    const name=command.series.toLowerCase();
    const matches=items.filter(s=>s.name.toLowerCase().includes(name) || s.id.toLowerCase()===name);
    const match=chosen ? items.find(s=>s.id===chosen) : matches.length===1 ? matches[0] : undefined;
    if (!match) return {error:"Which plotted series would you like to keep?",candidates:matches.length ? matches : items,choiceKey:key};
    command={action:"range",series:"["+match.id+"]",keepAxisLabels:true};
    input="";
  }
  if (command?.action==="catalogSeriesChoice") {
    const key="catalog:"+(command.choiceInput || input).toLowerCase();
    let id=commandChoiceOverrides?.get(key);
    const all=command.candidates.map(id=>data.series.find(s=>s.id===id)).filter(Boolean);
    const candidates=!command.choiceInput && typeof commandChoiceReducer==="function" ? commandChoiceReducer(all,input) : all;
    if (!id && candidates.length===1) id=candidates[0].id;
    if (!id || !command.candidates.includes(id)) {
      return {error:command.reason,candidates,choiceKey:key,
        choiceLabels:candidates.map(s=>command.choiceLabels?.[s.id] ||
          s.name+" · "+[s.unit,s.code || s.id].filter(Boolean).join(" · "))};
    }
    command={...command,action:command.addToChart ? "select" : "range",series:"["+id+"]"};
    input="";
  }
  if (command?.action==="chartHelp") return {message:"Chart editing guide opened.",showHelp:true};
  if (command?.action==="categoryPriceIndex") return categoryPriceChoice(command);
  if (command?.action==="treasuryCurve") return showTreasuryCurve(command);
  if (command?.action==="cyclicalPceChoice") {
    const mode=commandChoiceOverrides?.get(cyclicalPceChoiceKey);
    if (!mode) return {error:"Show cyclical and acyclical PCE as inflation rates or contributions?",
      candidates:[{id:"rates"},{id:"contributions"}],choiceLabels:["Inflation rates","Contributions"],choiceKey:cyclicalPceChoiceKey};
    command=ChartCommands.cyclicalPceChart(command,mode);
    input="";
  }
  if (command?.action==="cyclicalComponentOnly") {
    const contributions=chartSeries().filter(item=>contributionScope(item)==="cyclicalCore");
    const useContribution=command.mode==="contributions" || (command.mode!=="rates" && contributions.length>0);
    const item=data.series.find(series=>useContribution ? contributionScope(series)==="cyclicalCore" && contributionGroup(series)===command.component
      : series.id===command.component+"_pce");
    if (!item) return {error:"That cyclical PCE series is unavailable."};
    const inherited=useContribution && !selected.includes(item.id) ? contributions[0] : undefined;
    command={...command,action:"range",series:"["+item.id+"]",
      rate:command.rate || (inherited && selectedSeriesRate(inherited,"series")),
      type:useContribution && !selected.includes(item.id) ? (inherited ? seriesChartType(inherited.id) : "bar") : undefined};
    input="";
  }
  const before=new Set(chartAnalysis);
  const proof={};
  const result=await executeChartCommand(input,command,proof);
  const outcome=chartGenie ? checkChartResult(result,proof.command || command,proof) : result;
  if (outcome.error && command?.datedTrend) outcome.keepChart=true;
  if (!outcome.error && !outcome.completion) {
    recentEventLine=outcome.eventLine;
    const latest=chartAnalysis.findLast(item=>!before.has(item) && !item.gapBenchmark);
    if (latest && !["repeatChart","showRemovedComponent"].includes(command?.action)) lastChartPlot={kind:"analysis",label:latest.label};
    else if (command?.action==="compare" || (command?.action==="range" && command.series) || (!command && selected.length))
      lastChartPlot={kind:"series",ids:[...selected]};
    else if (["select","style","rate","axis","color"].includes(command?.action) && command.series && selected.length) {
      const source=findCommandSeries(command.series,chartSeries());
      if (source.series) lastChartPlot={kind:"series",ids:[source.series.id]};
    }
    else if (["clear","clearSeries"].includes(command?.action)) lastChartPlot=undefined;
    if (command?.fullHistory) setRange("all");
    if (command?.tradeGoldPrompt && selected.length===1 && selected[0]==="bopgstb")
      outcome.tradeGoldPrompt="Would you like to compare the trade balance with and without nonmonetary gold?";
    if (command?.action==="compare" && command.compareMovement) outcome.message+=comparePlottedMovement(chartSeries());
    if (command?.action==="compare" && command.compareContributions) {
      const lines=chart.data.datasets.filter(line=>line.seriesId && !line.isAnalysis);
      if (lines.length===2) {
        const [a,b]=lines;
        const common=a.data.map((v,i)=>Number.isFinite(v) && Number.isFinite(b.data[i]) ? i : -1).filter(i=>i>=0);
        if (common.length) {
          const mean=line=>common.reduce((sum,i)=>sum+line.data[i],0)/common.length;
          const shelter=mean(lines.find(line=>line.seriesId==="cpi_contrib_headline_housing"));
          const energy=mean(lines.find(line=>line.seriesId==="cpi_contrib_headline_energy"));
          outcome.message+=" Average contributions to 12-month headline CPI inflation over "+common.length+
            " shared months were "+shelter.toFixed(2)+" percentage points for shelter and "+energy.toFixed(2)+
            " for energy. "+(shelter===energy ? "Their averages were equal." : (shelter>energy ? "Shelter" : "Energy")+" contributed more on average.");
        } else outcome.message+=" There are no shared observations in that period.";
      }
    }
    if (command?.recessionOverlay) {
      const recession=await executeChartCommand("",{action:"recessions",enabled:true});
      outcome.message+=" "+(recession.error || recession.message);
    }
    rememberViewPreferences();
  }
  return outcome;
}
const genericColorTarget=/^(?:(?:the|this|that|my|current|selected|plotted) )*(?:it|this|that|series|lines?|plot|graph|curve|bars?|columns?|chart)$/i;
function plottedStyleTargets() {
  const targets=new Map();
  for (const dataset of chart?.data.datasets || []) {
    if (dataset.isAnalysis) {
      const analysis=chartAnalysis[dataset.analysisIndex];
      if (analysis && analysis.kind!=="reference") targets.set(analysis,{analysis,label:dataset.label,dataset,
        aliases:analysis.selectedGap ? ["gap","spread","difference"] : []});
    } else if (dataset.seriesId) {
      const item=data.series.find(series=>series.id===dataset.seriesId);
      if (!item) continue;
      const label=contributionScope(item) ? contributionLabel(item) : displaySeriesName(item);
      const aliases=[...commandAliases(item),tooltipSeriesName(item),...stackComponentAliases(item)];
      targets.set(item.id,{id:item.id,item,label,dataset,aliases});
    }
  }
  const plotted=[...targets.values()];
  return plotted.map(target=>plotted.filter(other=>other.label===target.label).length>1 && target.item
    ? {...target,aliases:[target.label,...target.aliases],label:target.item.name}
    : target);
}
function matchPlottedStyleTarget(text,targets) {
  const position=ChartCommands.plottedPosition(text,targets.length);
  if (position!==undefined) return targets[position] ? [targets[position]] : [];
  const name=text.replace(/^(?:(?:the|this|that|plotted|selected) )+/i,"").trim();
  const explicit=name.match(/\[([a-z0-9_]+)\]$/i);
  if (explicit) return targets.filter(target=>target.id===explicit[1].toLowerCase());
  const keys=[...new Set([name,name.replace(/ (?:bars?|lines?|series|curve|plot|trace|component|segment|layer|part|piece|contribution)$/i,"")]
    .map(commandSeriesKey).filter(Boolean))];
  const entries=targets.map((target,index)=>({item:{id:index},keys:[target.label,target.dataset.label,...target.aliases]
    .filter(Boolean).map(commandSeriesKey)}));
  const lookup=ChartCommands.createSeriesLookup(entries,new Map(),new Map());
  for (const key of keys) {
    const matches=entries.filter(entry=>entry.keys.includes(key));
    if (matches.length) return matches.map(({item})=>targets[item.id]);
  }
  for (const key of keys) {
    const {ids=[]}=lookup.candidates(key);
    if (ids.length) return ids.map(index=>targets[index]);
  }
  return [];
}
function requestPlotLabel(command,target) {
  if (command.reference) {
    const {level,target:isTarget}=command.reference;
    const line=chartAnalysis.find(entry=>entry.kind==="reference" && entry.level===level);
    if (!line) return {error:"Add the "+level+"% line to the chart first."};
    const label=level+"%"+(isTarget ? " target" : "");
    line.referenceLabel=label;
    draw();
    return {message:"Labeled the line “"+label+"”."};
  }
  const targets=plottedStyleTargets();
  const labelAll=/^(?:all (?:of )?|each |every )(?:(?:the|plotted|selected) )*(?:series|lines?|bars?)$/i.test(command.series);
  const matches=target ? targets.filter(item=>target.id ? item.id===target.id : item.analysis===target.analysis)
    : labelAll || genericColorTarget.test(command.series) ? targets : matchPlottedStyleTarget(command.series,targets);
  if (!matches.length) return {error:"Choose a series already on the chart."};
  if (matches.length>1 && !labelAll)
    return {message:"Which series should I label?",stylePrompt:{command,targets:matches}};
  for (const match of matches) {
    const label=match.label.slice(0,120);
    if (match.analysis) match.analysis.chartLabel=label;
    else chartStyles[match.id]={...chartStyles[match.id],chartLabel:label};
  }
  draw();
  return {message:matches.length===1 ? "Labeled the series “"+matches[0].label+"”." : "Labeled "+matches.length+" plotted series."};
}
function applyPlotStyleRequest(command,target) {
  if (command.action==="axis") return assignChartAxis(command,target);
  if (command.action==="deselect") return removeContextualSeries(command,target);
  return command.action==="labelSeries" ? requestPlotLabel(command,target) : requestPlotAppearance(command,target);
}
async function removeContextualSeries(command,chosen) {
  const targets=plottedStyleTargets();
  const position=ChartCommands.plottedPosition(command.series,targets.length);
  const other=/^(?:the )?(?:other|remaining) (?:one|series|line|bar)$/i.test(command.series);
  const prior=other && lastChartPlot?.kind==="series" && lastChartPlot.ids.length===1 ? lastChartPlot.ids[0] : null;
  const remaining=prior && targets.length===2 && targets.some(target=>target.id===prior)
    ? targets.find(target=>target.id!==prior) : null;
  const match=chosen || (position!==undefined ? targets[position] : remaining || (targets.length===1 ? targets[0] : null));
  if (match?.analysis) return applyAnalysisSeriesCommand(command,chartAnalysis.indexOf(match.analysis));
  if (match?.id) {
    const applied=await changeSelection(selected.filter(id=>id!==match.id));
    return applied ? {message:"Removed "+match.label+"."} : {error:"Could not update the selected series."};
  }
  if (position!==undefined) return {error:"There is no plotted series at that position."};
  if (!targets.length) return {error:"There are no series to remove."};
  return {message:"Which plotted series should I remove?",stylePrompt:{command,targets}};
}
function requestPlotAppearance(command,target) {
  if (command.colorName && !command.color) return {error:"Enter a color name, hex code, or RGB value."};
  const targets=plottedStyleTargets().filter(option=>!command.targetType || option.dataset.type===command.targetType);
  if (!targets.length) return {error:command.targetType ? "There are no "+(command.targetType==="bar" ? "bars" : "lines")+" on the chart."
    : "Plot a series before styling it."};
  const group=collectivePlotScope.test(command.series || "");
  if (group && /^both\b/i.test(command.series) && targets.length!==2)
    return {error:"Plot exactly 2 series for that request."};
  const all=group || command.allTargets;
  if (!target && command.series && !group && !genericColorTarget.test(command.series)) {
    const matches=matchPlottedStyleTarget(command.series,targets);
    if (matches.length>1) return {message:"Which series should I change?",stylePrompt:{command,targets:matches}};
    [target]=matches;
    if (!target) {
      if (ChartCommands.plottedPosition(command.series,targets.length)!==undefined)
        return {error:"There is no plotted series at that position."};
      const match=findCommandSeries(command.series,chartSeries());
      if (match.error) return match;
      target=targets.find(option=>option.id===match.series.id);
      if (!target) return {error:"That series is no longer on the chart."};
    }
  }
  if (target) {
    target=targets.find(option=>target.id ? option.id===target.id : option.analysis===target.analysis);
    if (!target) return {error:"That series is no longer on the chart."};
  } else if (targets.length>1 && !all) {
    return {message:"Which series should I change?",stylePrompt:{command,targets}};
  } else target=targets[0];
  if (command.action==="linePattern") {
    const {line}=command;
    const style={line,type:"line",...(line==="bold" || line==="regular" ? {width:undefined} : {})};
    if (target.analysis) target.analysis.style={...target.analysis.style,...style};
    else chartStyles[target.id]={...chartStyles[target.id],...style};
    draw();
    if (command.period && setCommandDateRange(command.period)) draw();
    return {message:"Changed "+target.label+" to a "+(line==="regular" ? "solid" : line)+" line."};
  }
  if (command.adjustment) {
    const {widthFactor,color,factor}=command.adjustment;
    const matches=all ? targets : [target];
    for (const match of matches) {
      const {dataset}=match;
      const style=widthFactor===undefined ? {color:ChartCommands.blendColor(dataset.borderColor,color,factor)}
        : dataset.type==="bar" ? {barWidth:Math.max(.15,Math.min(1,dataset.barPercentage*widthFactor))}
        : {width:Math.max(1,Math.min(10,dataset.borderWidth*widthFactor))};
      if (match.analysis) match.analysis.style={...match.analysis.style,...style};
      else chartStyles[match.id]={...chartStyles[match.id],...style};
    }
    draw();
    const label=matches.length===1 ? matches[0].label : matches.length+" "+({line:"lines",bar:"bar series"}[command.targetType] || "series");
    return {message:"Made "+label+" "+command.styleLabel+"."};
  }
  if (!command.color)
    return {message:"What color should "+(all ? "the plotted series" : target.label)+" be?",stylePrompt:{command,target:all ? undefined : target}};
  if (all) {
    for (const match of targets) {
      if (match.analysis) match.analysis.style={...match.analysis.style,color:command.color};
      else chartStyles[match.id]={...chartStyles[match.id],color:command.color};
    }
    draw();
    return {message:"Changed "+targets.length+" series to "+command.colorName+"."};
  }
  if (target.analysis) return applyAnalysisSeriesCommand(command,chartAnalysis.indexOf(target.analysis));
  chartStyles[target.id]={...chartStyles[target.id],color:command.color};
  draw();
  return {message:"Changed "+target.label+" to "+command.colorName+"."};
}
function setChartYAxisBounds(command) {
  if (!chart?.data?.datasets.length) return {error:"Plot a series before setting axis limits."};
  const datasets=chart.data.datasets.map(dataset=>({...dataset,yAxisID:dataset.yAxisID || "y",
    data:dataset.data.map(point=>point!==null && typeof point==="object" ? point.y : point)}))
    .filter(dataset=>dataset.data.some(Number.isFinite));
  const axes=[...new Set(datasets.map(dataset=>dataset.yAxisID))].filter(id=>chart.scales[id]?.options.display);
  const side=command.axis==="right" ? "right" : "left";
  const matching=axes.filter(id=>chart.scales[id].position===side);
  const preferred=side==="right" ? "right" : "y";
  const id=matching.includes(preferred) ? preferred : matching.length===1 ? matching[0] :
    command.axis==="default" && axes.length===1 ? axes[0] : undefined;
  if (!id) return {error:matching.length ? "More than one scale is on that side. Move a series to the other side first."
    : "Plot a series on the "+side+" axis first."};
  const label=command.axis==="default" ? "y-axis" : side+" y-axis";
  const view=scatterView ? "scatter" : briefingView ? "briefing" : null;
  const boundsKey=axis=>view ? view+":"+axis : axis;
  if (command.reset) {
    delete chartYBounds[boundsKey(id)];
    draw();
    return {message:"Reset the "+label+" to automatic scaling."};
  }
  const {min,max}={...chartYBounds[boundsKey(id)],...(command.min===undefined ? {} : {min:command.min}),
    ...(command.max===undefined ? {} : {max:command.max})};
  if (min!==undefined && !Number.isFinite(min) || max!==undefined && !Number.isFinite(max))
    return {error:"Enter a finite number for each limit."};
  if (min!==undefined && max!==undefined && min>=max)
    return {error:"The minimum must be smaller than the maximum."};
  const settings={...Object.fromEntries(axes.map(axis=>[axis,chartYBounds[boundsKey(axis)]])),[id]:{min,max}};
  // Start from automatic extents when testing a replacement, so an earlier
  // manually aligned range does not dictate how the new range is aligned.
  const bars=new Set(datasets.filter(dataset=>(dataset.type || selectedChartType())==="bar").map(dataset=>dataset.yAxisID));
  const automaticBounds=barAxisBounds(datasets.filter(dataset=>bars.has(dataset.yAxisID)));
  const automatic=Object.fromEntries(axes.map(axis=>[axis,{display:true,...automaticBounds[axis]}]));
  const validation=chartManualYScales(automatic,datasets,bars,settings);
  if (validation.error) return validation;
  chartYBounds[boundsKey(id)]={min,max};
  draw();
  const format=value=>new Intl.NumberFormat("en-US",{maximumSignificantDigits:15}).format(value);
  return {message:min!==undefined && max!==undefined ? "Set the "+label+" from "+format(min)+" to "+format(max)+"."
    : "Set the "+label+(min!==undefined ? " minimum to "+format(min) : " maximum to "+format(max))+"."};
}
async function assignChartAxis(command,target) {
  const series=command.series.replace(/^(?:the|this|that) /i,"");
  const scope=/^(?:(?:all|both) (?:the |these |plotted |selected )?(?:series|lines|bars)|everything|these|them)$/i.test(series);
  const targets=plottedStyleTargets();
  const generic=genericColorTarget.test(series);
  const position=ChartCommands.plottedPosition(series,targets.length);
  if (position!==undefined && !targets[position]) return {error:"There is no plotted series at that position."};
  const chosen=target ? targets.filter(item=>target.id ? item.id===target.id : item.analysis===target.analysis)
    : scope ? targets : generic ? (targets.length===1 ? targets : []) : matchPlottedStyleTarget(series,targets);
  if (target && !chosen.length) return {error:"That series is no longer on the chart."};
  if (!chosen.length && (generic || scope) && !targets.length) return {error:"Choose a series to plot first."};
  if ((!chosen.length && generic) || (chosen.length>1 && !scope))
    return {message:"Which series should move to the "+command.axis+" axis?",stylePrompt:{command,targets:chosen.length ? chosen : targets}};
  const plotted=targets.flatMap(({item})=>item ? [item] : []);
  const inputs=chosen.length ? chosen : chartOverlayList(series,data.series,undefined,plotted);
  const error=inputs.find(match=>match.error);
  if (error) return error;
  const settings=inputs.map(input=>({
    ...input,series:input.series || (input.id && data.series.find(s=>s.id===input.id))
  }));
  if (settings.some(({series:s})=>s?.measure_type==="momentum"))
    return {error:"ISMI uses a separate share axis."};
  const ids=settings.flatMap(({series:s})=>s ? [s.id] : []);
  const next=[...new Set([...selected,...ids])];
  if (next.length>Math.max(5,selected.length)) return {error:"Remove a series to make room on the chart."};
  if (next.length!==selected.length && !await changeSelection(next))
    return {error:"Could not load the requested series."};
  for (const {series:s,analysis,rate} of settings) {
    if (analysis) analysis.axis=command.axis;
    else {
      chartAxes[s.id]=command.axis;
      if (rate) {
        const item=chartSeries().find(item=>item.id===s.id);
        const resolved=item && commandRateChoice(item,rate);
        if (resolved) chartRates[s.id]=resolved;
      }
    }
  }
  draw();renderSources();
  if (command.period && setCommandDateRange(command.period)) draw();
  if (target?.id && ids.length===1) lastChartPlot={kind:"series",ids};
  if (chartGenie && settings.some(({series,analysis})=>analysis ? analysis.axis!==command.axis :
      chartAxes[series.id]!==command.axis || !chart?.data.datasets.some(d=>d.seriesId===series.id &&
        (["y","sentimentLeft"].includes(d.yAxisID)?"left":"right")===command.axis)))
    return inconclusiveChart("the requested axis");
  const names=settings.map(({series:s,analysis})=>analysis?.label || legendSeriesName(s));
  return {message:"Put "+names.join(" and ")+" on the "+command.axis+" axis."};
}
function editTrendStart(command,input) {
  if (!command.start)
    return {error:"Enter a valid start date, such as January 2015.",keepChart:true};
  const trends=chartAnalysis.flatMap((line,i)=>line.kind==="trend" ? [{line,id:"trend-"+i,name:line.label}] : []);
  if (!trends.length) return {error:"Add a trend line before changing its start date.",keepChart:true};
  const choiceKey="trend-start:"+input.toLowerCase();
  const trend=trends.length===1 ? trends[0] : trends.find(item=>item.id===commandChoiceOverrides?.get(choiceKey));
  if (!trend) return {error:"Which trend line should I refit?",choiceKey,candidates:trends,keepChart:true};
  const {line}=trend;
  const period=ChartCommands.bounds([command.start,line.period?.[1] || $("end").value]);
  if (!period) return {error:"Choose a start date on or before the trend’s end date.",keepChart:true};
  const next={...line,period};
  const items=chartSeries(chartInputIds());
  const derived=deriveChartValues(next,items,$("rate").value);
  const first=derived?.values.findIndex(Number.isFinite) ?? -1;
  const second=derived?.values.findIndex((value,i)=>i>first && Number.isFinite(value)) ?? -1;
  if (first<0 || second<0) return {error:"There are too few observations to refit the trend from that date.",keepChart:true};
  const name=line.gapInput ? "Gap" : line.seriesInput?.label || legendSeriesName(items.find(item=>item.id===line.ids[0]));
  next.label=analysisLabel(next,[name],period);
  if (lastChartPlot?.kind==="analysis" && lastChartPlot.label===line.label)
    lastChartPlot={kind:"analysis",label:next.label};
  Object.assign(line,next);
  const shownStart=$("start").value,shownEnd=$("end").value;
  const firstDate=derived.input.dates[first],secondDate=derived.input.dates[second];
  if (firstDate<shownStart || secondDate>shownEnd)
    setCommandDateRange([firstDate<shownStart ? firstDate : shownStart,secondDate>shownEnd ? secondDate : shownEnd]);
  draw();renderSources();
  return {message:"Refit "+name+"’s "+line.trend+" trend starting in "+chartDateLabel(firstDate)+"."};
}
async function executeChartCommand(input,prepared,proof={}) {
  if (!data || pendingSelection) return {error:"Wait for chart data to finish loading."};
  // A rewritten request ("core CPI since covid") can arrive here as a guided
  // plan; run it as one instead of looking up a missing series name.
  if (prepared?.action==="guidedChart") return guidedChart(prepared,input);
  const explicitSeries=(prepared?.action==="range" && /^\[[\w-]+\]$/.test(prepared.series)) || prepared?.action==="compare";
  const dimension=!explicitSeries && ChartCommands.plottedBreakdownDimension(input);
  const breakdown=dimension && plottedBreakdown(dimension);
  if (breakdown?.error) return breakdown;
  const parsed=prepared!==undefined ? prepared : await interpretChartGenie(input);
  if (parsed?.action==="editCumulativeBase") return editCumulativeBase(parsed.base);
  if (parsed?.action==="periodGrowth") return takePeriodGrowth(parsed);
  if (parsed?.action==="alignDataStart") {
    const datasets=chart?.data.datasets.filter((line,index)=>chart.isDatasetVisible(index) &&
      !["benchmark","reference"].includes(chartAnalysis[line.analysisIndex]?.kind)) || [];
    const first=chart?.data.labels.find((date,index)=>/^\d{4}-\d{2}$/.test(date) &&
      datasets.some(line=>Number.isFinite(line.data[index])));
    if (!first) return {error:"No plotted observations in the selected date range."};
    if (first===$("start").value) return {message:"The chart already starts at the first plotted observation."};
    if (!setCommandDateRange([first,$("end").value])) return {error:"No applicable chart date range."};
    draw();
    return {message:"Moved the start date to "+first+", the first plotted observation."};
  }
  if (parsed?.action==="yAxisBounds") return setChartYAxisBounds(parsed);
  if (parsed?.action==="axisRangeScale") return scaleAxisRange(parsed);
  if (parsed?.action==="axisClarification") return {error:"Do you want to change the axis limits or the text size? For limits, give the start and end values.",
    clarification:true,keepChart:true,suggestions:["Set the y-axis from 0 to 10","Set the y-axis numbers to 16 px"]};
  // A breakdown can also match the catalog names of several individual contributions.
  const breakdownRequest=parsed?.action==="contributions";
  let command=breakdown ? {action:"range",series:breakdown.series} :
    explicitSeries || breakdownRequest || sharedTransform(parsed) || parsed?.activityQuestion || parsed?.broadTopics || parsed?.relationship || parsed?.allPlotted ||
      ["industry","demographics","spendingRanking","followUpPeriod","editTrendStart","chooseTrendStart","scatterPlot","scatterRegression","scatterExit"].includes(parsed?.action) || parsed?.datedTrend ?
      parsed : plotRequestForTopic(input) || parsed;
  if (!command) {
    const series=findCommandSeries(input,data.series);
    if (series.error) return series.candidates?.length ? series : {error:"I didn’t recognize that request.",suggestions:series.suggestions};
    command={action:"range",series:input};
  }
  proof.command=command;
  if (command.action==="style" && command.series) {
    const targets=plottedStyleTargets(), position=ChartCommands.plottedPosition(command.series.replace(/^(?:that|this) /i,""),targets.length);
    if (position!==undefined) {
      const target=targets[position];
      if (!target) return {error:"There is no plotted series at that position."};
      if (target.analysis) return applyAnalysisSeriesCommand(command,chartAnalysis.indexOf(target.analysis));
      command={...command,series:"["+target.id+"]"};
      input="make "+command.series+" a "+command.type;
    }
  }
  const intent=ChartCommands.chartRequestIntent(command,input);
  if (command.action==="axis" && !command.period) return assignChartAxis(command);
  if (command.action==="labelSeries") return requestPlotLabel(command);
  if (command.action==="color" || command.action==="linePattern") return requestPlotAppearance(command);
  if (command.action==="stackPlotted") return setContributionStack(command.enabled,
    {lines:!command.enabled && /\bunstack\b/i.test(input)});
  if (command.action==="stackContributionAdd") return addToContributionStack(command.parts);
  if (command.action==="reorderStack") return reorderStack(command);
  if (command.action==="repeatChart") return repeatChart(command,input);
  if (command.action==="recessionCompare") return showRecessionComparison(command,input);
  if (command.action==="historicalAverage") return showHistoricalAverage(command,intent);
  if (command.action==="showRemovedComponent") {
    if (command.component==="trend" && /^\s*add\b/i.test(input) &&
        !chartAnalysis.some(line=>removedComponentKinds[line.kind]))
      return executeChartCommand(input,{action:"overlay",kind:"trend",trend:command.trend || "linear"});
    return showRemovedComponent(command);
  }
  if (command.action==="editLineDate") return editChartLineDate(command);
  if (["recolorShading","renameShading"].includes(command.action)) {
    const target=commandSeriesKey(command.label);
    const matches=chartEvents.flatMap((event,index)=>event.shaded && (!target || commandSeriesKey(event.label)===target)
      ? [{event,id:String(index)}] : []);
    if (!matches.length) return {error:target ? "No shaded area is labeled "+command.label+"." : "Add shading to the chart first."};
    const choiceKey=["shade-edit",command.action,target,command.newLabel || command.shadeStyle].join(":");
    const choice=commandChoiceOverrides?.get(choiceKey);
    const event=matches.length===1 ? matches[0].event : matches.find(match=>match.id===choice)?.event;
    if (!event) return {error:"Which shaded area?",candidates:matches,choiceKey,
      choiceLabels:matches.map(({event},i)=>(i+1)+". "+event.label+" · "+eventPeriodLabel(event.period))};
    if (command.action==="renameShading") {
      if (!command.newLabel || command.newLabel.length>80) return {error:"Use a shading label of 1 to 80 characters."};
      const previous=event.label;
      event.label=command.newLabel;
      draw();
      return {message:"Renamed "+previous+" shading to "+event.label+"."};
    }
    if (command.color) event.color=command.color;
    if (command.shadeTone) event.shadeTone=command.shadeTone;
    draw();
    return {message:"Updated "+event.label+" shading to "+command.shadeStyle+"."};
  }
  if (["addChartSeries","select"].includes(command.action) && command.series && !isContextualSeries(command.series))
    return addChartSeries(command,input);
  if (command.action==="chooseDetrend") {
    const scoped=await plottedTransformTarget(command,input);
    if (scoped?.error) return scoped;
    if (scoped?.target) return {message:"Which trend for "+scoped.target.label+"?",
      detrend:{...command,series:scoped.target.analysis ? scoped.target.label : "["+scoped.target.id+"]"},completion:"Detrend "+scoped.target.label+" using "};
    if (isContextualSeries(command.series)) {
      if (!selected.length && !plottedAnalysisDatasets().length) return {error:"Plot at least one series first."};
      if (/^both\b/i.test(command.series) && plottedStyleTargets().length!==2)
        return {error:"Plot exactly 2 series for that request."};
      return {message:"Which trend should I remove from the plotted series?",detrend:command,
        completion:"Detrend "+command.series+" using "};
    }
    const match=findCommandSeries(command.series,data.series);
    if (match.error) return match;
    const name=match.series.id==="payems_change" ? "nonfarm payrolls" : legendSeriesName(match.series);
    return {message:"Which trend for "+name+"?",detrend:command,
      completion:"Detrend "+command.series+" using "};
  }
  if (command.action==="clearSeries") {
    chartAnalysis.length=0;
    await changeSelection([]);
    return {message:"Removed all series."};
  }
  if (command.action==="flipGap") {
    const index=gapIndex();
    if (index<0) return {error:"Show a gap first."};
    const next=flipGap(chartAnalysis[index]);
    chartAnalysis[index]=next;
    const benchmark=chartAnalysis.find(overlay=>overlay.gapBenchmark);
    if (benchmark) benchmark.gapInput=next;
    draw();renderSources();
    return {message:"Showing "+next.label+"."};
  }
  if (command.action==="recessions") {
    const option=$("recessions");
    if (option.disabled) return {error:"Recession dates are temporarily unavailable."};
    option.checked=command.enabled;
    renderSources();draw();
    return {message:command.enabled?"Added NBER recession shading.":"Removed recession shading."};
  }
  if (command.action==="clearEvents") {
    chartEvents.length=0;
    draw();
    return {message:"Cleared event markers."};
  }
  if (command.action==="removeEvent") {
    const index=chartEvents.findIndex(event=>event.label.toLowerCase()===command.label.toLowerCase());
    if(index<0) return {error:"No event has that label."};
    chartEvents.splice(index,1);
    draw();
    return {message:"Removed event "+command.label+"."};
  }
  if (command.action==="event" || command.action==="shade") {
    const shade=command.action==="shade";
    const period=shade ? ChartCommands.shadePeriod(command.dates) : ChartCommands.eventPeriod(command.date);
    if (!period) return {error:shade?"Give a start and end date, such as March 2020 to June 2020.":"Use a year, month, or date, such as 2016, May 2016, or 2001-09-11."};
    if (!command.label || command.label==="LABEL") return {
      message:shade?"What should the shaded range be called?":"What should the event be called?",
      completion:shade?"Shade "+command.dates+(command.shadeStyle?" in "+command.shadeStyle:"")+" and label it "
        :"Add an event "+(/^\d{2,4}$/.test(command.date)?"in ":"on ")+command.date+" labeled ",
    };
    if (command.label.length>80) return {error:"Use an event label of 80 characters or fewer."};
    if (chartEvents.length>=12) return {error:"Remove an event before adding another. The chart supports 12 events."};
    if (!showEventPeriod(period)) return {error:"That event is outside the available chart dates."};
    const event={period,label:command.label,...(shade ? {shaded:true,color:command.color,shadeTone:command.shadeTone} : {})};
    chartEvents.push(event);
    draw();
    return {message:"Added "+command.label+" · "+eventPeriodLabel(period)+".",eventLine:shade ? undefined : event};
  }
  if (command.action==="scatterPlot") return showScatter(command);
  if (command.action==="scatterRegression") return setScatterRegression(command.regression,command.regressionDegree);
  if (scatterView && command.action==="overlay" && command.kind==="trend" && command.trend==="linear" && !command.series)
    return setScatterRegression(true);
  if (command.action==="scatterExit") return exitScatter();
  if (command.action==="spendingRanking") return showSpendingRanking(command);
  if (command.action==="followUpPeriod") {
    const period=followUpPeriod(command);
    const context=spendingRankingContext;
    return context && selected.includes(context.id) ? showSpendingRanking({period,growth:context.growth},context)
      : runChartCommand("",{action:"range",period});
  }
  if (command.action==="editTrendStart") return editTrendStart(command,input);
  if (command.action==="chooseTrendStart")
    return {error:"Enter a valid trend start date, such as “Add a linear trend line starting in January 2020.”",keepChart:true};
  if (command.period) {
    const [first,last]=command.period;
    if (!first && !last && command.kind==="relative") command.historicalAverage=true;
    const replacingDatedSeries=first && !command.keepEnd && ["compare","range"].includes(command.action) && command.series;
    const end=last || (command.keepEnd || command.datedTrend ? $("end").value : first && !replacingDatedSeries ? latest() : data.dates.at(-1));
    const displayWindow=chartGenie && !command.keepEnd && !command.datedTrend &&
      ["range","compare","briefingChart","catalogQuestion"].includes(command.action);
    if (displayWindow) command.openDates=[!first,!last];
    command.period=displayWindow ? chartDisplayBounds(command.period) : ChartCommands.bounds([first || data.dates[0],end]);
    if (!command.period) return {error:command.keepEnd || command.datedTrend ? "Choose a start date on or before the chart's current end date."
      : "Use a valid date range, such as 2016 to 2019 or 2016-01 to 2019-12."};
  }
  if (command.action==="overlay" && command.kind==="trend" && !command.series) {
    const targets=plottedStyleTargets().filter(target=>!["trend","reference","benchmark"].includes(target.analysis?.kind));
    if (!targets.length) return {error:"Plot a series before adding a trend line.",keepChart:true};
    const key="trend-input:"+input.toLowerCase();
    const candidates=targets.map(target=>({id:target.id || "analysis-"+chartAnalysis.indexOf(target.analysis),name:target.label}));
    const target=targets.length===1 ? targets[0]
      : targets[candidates.findIndex(candidate=>candidate.id===commandChoiceOverrides?.get(key))];
    if (!target) return {error:"Which plotted series should get the trend line?",candidates,choiceKey:key,keepChart:true};
    if (target.analysis) return applyAnalysisSeriesCommand(command,chartAnalysis.indexOf(target.analysis));
    command.series="["+target.id+"]";
  }
  if (sharedTransform(command)) {
    const outcome=await transformNamedSeries(command,input,intent);
    if (outcome) return outcome;
  }
  const movingAverage=command.action==="overlay" && ["centered","rolling","rollingMedian","ema"].includes(command.kind);
  if (movingAverage) {
    if (scatterView || briefingView) return {error:"Open a time-series chart before adding a moving average.",keepChart:true};
    const scope=command.series || "";
    if (!scope || isContextualSeries(scope) || /^(?:it|(?:the|this|my|our|(?:the )?current) (?:chart|plot|graph|line))$/i.test(scope)) {
      const series=collectivePlotScope.test(scope) ? scope : "series";
      return applyToPlottedSeries({...command,series,filter:false,addToChart:true});
    }
    const scoped=await plottedTransformTarget(command,input);
    if (scoped?.error) return scoped;
    if (scoped?.target) return transformPlottedSeries({...command,addToChart:intent!=="transform"},[scoped.target.dataset]);
  }
  if (command.action==="axis") return assignChartAxis(command);
  if (command.months!==undefined && (!Number.isSafeInteger(command.months) || command.months<1))
    return {error:"Choose at least one month."};
  if (command.months && !["range","compare","namedGap"].includes(command.action))
    command.period=recentCommandPeriod(command.months);
  if (command.allPlotted) return transformPlottedSeries(command);
  if (command.action==="overlay" && intent==="transform" && command.series && !command.other) {
    const scoped=await plottedTransformTarget(command,input);
    if (scoped?.error) return scoped;
    if (scoped?.target) return transformPlottedSeries(command,[scoped.target.dataset]);
  }
  if (command.action==="plottedStatistic") return showPlottedStatistic(command);
  if (command.action==="selectedGap" || command.action==="namedGap") return showGap(command);
  if (command.action==="deselect" && (ChartCommands.plottedPosition(command.series,plottedStyleTargets().length)!==undefined ||
      /^(?:it|this(?: one)?|that(?: one)?|(?:the )?(?:other|remaining) (?:one|series|line|bar))$/i.test(command.series)))
    return removeContextualSeries(command);
  if (["overlay","stat","deselect"].includes(command.action) && gapName.test(command.series || ""))
    return applyAnalysisSeriesCommand(command,gapIndex());
  if (command.series) {
    const operand=ChartCommands.seriesQuery(command.series);
    if (isContextualSeries(command.series) || isContextualSeries(operand.name))
      return applyToPlottedSeries({...command,rate:command.rate || operand.rate,...(intent==="add" ? {addToChart:true} : {})});
  }
  if (command.action==="pceBasket") return showPceBasket(command);
  if (command.action==="cpiBasket") return showCpiBasket(command);
  if (command.action==="extendInflationExclusion") return extendInflationExclusion(command);
  if (command.action==="expectationsSpread") return showExpectationsSpread(command);
  if (command.action==="contributions") return showContributions(command,intent);
  if (command.action==="removeReference") {
    let references=chartAnalysis.filter(line=>line.kind==="reference" &&
      (command.level===undefined || line.level===command.level) && (!command.targetOnly || line.target));
    if (!command.targetOnly && command.level===2 && references.some(line=>line.target))
      references=references.filter(line=>line.target);
    if (!references.length) return {error:"No matching reference line is on the chart."};
    if (command.level===undefined && !command.all && new Set(references.map(line=>line.level)).size>1)
      return {error:"Which reference line? Include its percentage in the command."};
    const kept=chartAnalysis.filter(line=>!references.includes(line));
    chartAnalysis.splice(0,chartAnalysis.length,...kept);
    draw();renderSources();
    return {message:references.length===1 ? "Removed the "+references[0].label+" line." : "Removed "+references.length+" reference lines."};
  }
  if (command.action==="referenceLine") {
    const percentPlot=chart?.data.datasets.find(dataset=>
      !(dataset.isAnalysis && chartAnalysis[dataset.analysisIndex]?.kind==="reference") &&
      dataset.data.some(Number.isFinite) && ["%","% cumulative"].includes(pngDatasetUnits(dataset).unit));
    if (!percentPlot) return {error:"Select a series plotted in percent before adding a percent reference line."};
    const sourceUnit=pngDatasetUnits(percentPlot).unit==="% cumulative" ? "cumulative_percent" : "percent";
    const already=chartAnalysis.find(line=>line.kind==="reference" && line.level===command.level);
    if (already) {
      if (command.target) {
        already.target=true;
        already.label=String(command.level)+"% target";
        already.referenceLabel ||= already.label;
      }
      if (command.label) already.referenceLabel=command.label;
      draw();
      return {message:"The "+already.label+" line is already on the chart."};
    }
    if (chartAnalysis.length>=5) return {error:"Remove an analysis line before adding another."};
    const label=String(command.level)+"%";
    const line={kind:"reference",level:command.level,target:command.target,ids:[percentPlot.seriesId],
      label:label+(command.target ? " target" : " reference"),
      referenceLabel:command.label || (command.target ? label+" target" : undefined),sourceUnit,
      style:{line:"dashed",color:"#687987"}};
    chartAnalysis.push(line);
    draw();renderSources();
    return {message:"Added a "+(command.target ? line.label : label)+" line.",
      ...(line.referenceLabel ? {} : {referencePrompt:{line,label}})};
  }
  if (command.action==="changeReference") {
    const matches=chartAnalysis.filter(line=>line.kind==="reference" && (!command.targetOnly || line.target) &&
      (command.previousLevel===undefined || line.level===command.previousLevel));
    if (!matches.length) return {error:"There is no matching reference line on the current chart.",keepChart:true};
    const key="change-reference:"+command.level;
    const candidates=matches.map((line,i)=>({id:"reference-"+i,name:line.label}));
    const choice=candidates.findIndex(item=>item.id===commandChoiceOverrides?.get(key));
    const line=matches.length===1 ? matches[0] : matches[choice];
    if (!line) return {error:"Which reference line should I change?",candidates,choiceKey:key,keepChart:true};
    if (line.level===command.level) return {message:"The "+line.label+" line is already on the chart."};
    if (chartAnalysis.some(other=>other!==line && other.kind==="reference" && other.level===command.level))
      return {error:"A "+command.level+"% reference line is already on the chart.",keepChart:true};
    if (line.referenceLabel===line.label || line.referenceLabel===line.level+"%")
      line.referenceLabel=command.level+"%"+(line.referenceLabel===line.label && line.target ? " target" : "");
    line.level=command.level;
    line.label=command.level+"% "+(line.target ? "target" : "reference");
    draw();renderSources();
    return {message:"Changed the line to "+line.label+"."};
  }
  if (command.action==="chartText") {
    const name={title:"chart title",x:"X-axis label",y:"left-axis label",right:"right-axis label"}[command.key];
    if (!command.clear && !command.text) return {error:"Enter text for the "+name+".",keepChart:true};
    if (command.text.length>120) return {error:"Use 120 characters or fewer for the "+name+".",keepChart:true};
    if (command.clear) delete chartText[command.key];
    else chartText[command.key]=command.text;
    delete chartText.hiddenAxisTitles?.[command.key];
    draw();rememberViewPreferences();
    return {message:command.clear ? "Reset the "+name+"." : "Updated the "+name+".",keepChart:true};
  }
  if (command.action==="stateEducationQuestion")
    return {error:command.message,clarification:true,keepChart:true,noSuggestions:true};
  if (command.action==="briefingChart") return showBriefingChart(command);
  if (command.action==="industry") return showIndustryChart(command);
  if (command.action==="demographics") return showDemographicChart(command,intent,input);
  if (command.action==="catalogQuestion") return showCatalogQuestion(command);
  if (command.action==="anchoredPath") {
    if (command.kind==="normalizedIndex" && command.series && !command.names && !isContextualSeries(command.series) && !command.preTrendFit) {
      const scoped=await plottedTransformTarget(command,input);
      if (scoped?.error) return scoped;
      if (scoped?.target) return normalizePlottedSeries(command,scoped.target);
    }
    return showAnchoredPath(command);
  }
  if (command.action==="selectedAverages") return showSelectedAverages(command);
  if (command.action==="range") {
    if (command.series) {
      const match=findCommandSeries(command.series,data.series);
      if (match.error && !match.candidates?.length && /,| (?:and|plus) /i.test(command.series)) return showBriefingChart(command);
      if (match.error) return match;
      if (!chartGenie && command.period && (command.period[0]>match.series.through || command.period[1]<data.dates[0]))
        return {error:"That range is outside the available chart dates."};
      const snapshot=data;
      const explicitRate=command.rate || match.rate;
      const requestedRate=explicitRate || (match.series.id==="core"?"year":undefined);
      if (requestedRate) {
        try {await DashboardData.ensure(snapshot,[match.series.id]);}
        catch {return {error:"Could not load the requested series."};}
        if (data!==snapshot) return {error:"The data just updated. Run the command again."};
      }
      const rate=requestedRate && commandRateChoice(match.series,requestedRate,match.series.frequency==="Quarterly");
      if (explicitRate && !rate) return {error:legendSeriesName(match.series)+" does not offer that rate in this view."};
      const newChart=intent==="replace" && !command.keepAxisLabels;
      if (!await changeSelection([match.series.id],{newChart,standalone:chartGenie && newChart})) return {error:"Could not load the requested series."};
      if (intent==="replace") chartAnalysis.length=0;
      proof.ids=[match.series.id];
      proof.rates=[rate];
      proof.types=[command.type];
      if (rate) chartRates[match.series.id]=rate;
      if (command.type) chartStyles[match.series.id]={...chartStyles[match.series.id],type:command.type};
      if (!command.period && command.months===undefined) {
        draw();renderSources();
        return {message:"Showing "+legendSeriesName(match.series)+".",keepDateRange:command.keepDateRange};
      }
    }
    if (chartGenie && Number(command.years)>0 && !command.period && !command.months) command.months=Number(command.years)*12;
    if (!command.months && command.years && command.years!=="all" && !["1","2","5","10","20"].includes(command.years)) {
      const years=Number(command.years);
      if (!(years>0)) return {error:"Choose a positive number of years."};
      if (Number.isInteger(years) && years<=9999) {
        const end=latest();
        const year=Math.max(0,Number(end.slice(0,4))-years);
        command.period=[String(year).padStart(4,"0")+end.slice(4),end];
      } else command.months=Math.max(1,Math.round(years*12));
    }
    if (command.period || command.months) {
      // "Through 2019" names an end only; the chart keeps the start it has.
      if (command.period && !command.months && !command.series && /^\s*(?:through|thru|until|till|up to)\b/i.test(input) && !/\b(?:from|since|start|begin)/i.test(input) &&
          $("start").value<command.period[1]) command.period=[$("start").value,command.period[1]];
      const {displayed,notice}=applyChartWindow(command);
      if (!displayed) return {error:"That range is outside the available chart dates."};
      proof.window=displayed;
      draw();renderSources();
      return {message:notice || "Showing "+analysisPeriod(...displayed)+"."};
    }
    setRange(command.years);
    return {message:command.years==="all"?"Showing all available history.":"Updated the date range."};
  }
  if (command.action==="clear") {
    chartAnalysis.length=0;
    renderSources();
    draw();
    return {message:"Cleared analysis overlays."};
  }
  if (command.action==="compare") {
    const first=findCommandSeries(command.series,data.series);
    const second=findCommandSeries(command.other,data.series);
    if (first.error || second.error) return first.error ? first : second;
    if (first.series.id===second.series.id) return {error:"Choose two different series."};
    const results=[first,second];
    const next=results.map(item=>item.series.id);
    proof.ids=next;
    proof.types=command.types;
    proof.rates=[];
    const newChart=intent==="replace";
    if (!await changeSelection(next,{newChart,standalone:chartGenie && newChart})) return {error:"Could not load both series. Try again."};
    if (intent==="replace") chartAnalysis.length=0;
    const items=chartSeries();
    const sharedRate=command.rate || first.rate || second.rate || "year";
    for (const [i,item] of items.entries()) {
      const shortIndex=item.measure_type==="cpi_detail" && !item.rates.year?.some(Number.isFinite) && item.levels?.some(Number.isFinite);
      const desired=results[i].rate || command.rate || (shortIndex || item.id==="nominal_gdp" && !first.rate && !second.rate ? "level" : sharedRate);
      if (desired && hasSeriesRates(item) && rateChoices(null,[item]).some(([value])=>value===desired)) {
        chartRates[item.id]=desired;
        if (results[i].rate || command.rate) proof.rates[i]=desired;
      }
      const type=command.types?.[i];
      if (type) chartStyles[item.id]={...chartStyles[item.id],type};
    }
    const dateWindow=command.months || command.period ? applyChartWindow(command) : null;
    proof.window=dateWindow?.displayed;
    proof.unavailableIds=dateWindow?.unavailableIds;
    draw();renderSources();
    let note=dateWindow?.notice ? " "+dateWindow.notice : "";
    const shortLines=()=>next.filter(id=>{
      const line=chart.data.datasets.find(dataset=>dataset.seriesId===id);
      return !line || line.data.filter(Number.isFinite).length<2;
    });
    if (shortLines().length && !command.period && !command.months && !command.years && !command.fullHistory) {
      const values=items.map(item=>chartValuesFor(item,$("rate").value));
      const last=data.dates.findLastIndex((date,i)=>values.every(series=>Number.isFinite(series[i])));
      if (last>=0) {
        const span=Math.max(1,data.dates.indexOf($("end").value)-data.dates.indexOf($("start").value));
        let start=Math.max(0,last-span),end=last;
        for (const series of values) {
          const previous=series.findLastIndex((value,i)=>i<last && Number.isFinite(value));
          if (previous>=0) start=Math.min(start,previous);
          else {
            const following=series.findIndex((value,i)=>i>last && Number.isFinite(value));
            if (following>=0) end=Math.max(end,following);
          }
        }
        const range=setAutomaticDateRange([data.dates[start],data.dates[end]]);
        if (range) {
          draw();
          note=" Showing the available comparison through "+chartDateLabel(range[1])+".";
        }
      } else if (values.every(series=>series.some(Number.isFinite))) {
        // The series can have observations on different dates, e.g. a current
        // monthly nowcast and wealth measured at the end of the prior quarter.
        for (const series of values) showBasketPeriod({input:{dates:data.dates},values:series},null);
        draw();
        note=" The series have observations on different dates.";
      }
    }
    const missing=dateWindow?.notice ? [] : shortLines();
    if (missing.length) note+=" Fewer than two observations in the displayed period for "+items.filter(item=>missing.includes(item.id)).map(legendSeriesName).join(" or ")+".";
    const shown=items.filter(item=>!dateWindow?.unavailableIds.includes(item.id));
    return {message:"Showing "+shown.map(legendSeriesName).join(" and ")+"."+note};
  }
  if (command.action==="removeTrend" && !command.series &&
      !chartAnalysis.some(line=>line.kind==="trend" && (!command.trend || line.trend===command.trend)))
    return transformPlottedSeries({action:"overlay",kind:"detrend",trend:command.trend || "linear"});
  let items=chartSeries(command.action==="removeTrend" ? chartInputIds(selected,data.series) : selected);
  if (command.action==="rateAll" && !command.type && !command.period && !scatterView && !contributionStack) {
    const window={monthly:1,annualized:1,three:3,six:6,year:12}[command.rate];
    const growth=chartAnalysis.some(line=>line.kind==="periodGrowth");
    if (window && (growth || ([3,6].includes(window) && items.some(item=>!commandRateChoice(item,command.rate))))) {
      return takePeriodGrowth({action:"periodGrowth",window,frequency:"month",mode:"edit",
        annualize:["annualized","three","six"].includes(command.rate)});
    }
  }
  // Levels of a monthly-change series are its underlying count, e.g. payroll change -> payroll employment.
  if (command.action==="rateAll" && command.rate==="level" && !command.type && !command.period && !scatterView &&
      items.length===1 && !chartAnalysis.length && !commandRateChoice(items[0],"level") && items[0].id.endsWith("_change")) {
    const base=data.series.find(series=>series.id===items[0].id.slice(0,-7) && !series.unavailable);
    if (base) return runChartCommandOnce("",{action:"range",series:"["+base.id+"]"});
  }
  if (["rateAll","styleAll"].includes(command.action)) return formatPlottedSeries(command,items);
  const namedPlotOnEmptyChart=!chart?.data.datasets.length && command.series &&
    /^(?:show|plot|graph|chart|display)\b/i.test(input.trim());
  const replacingInputs=command.action==="overlay" && (intent==="transform" || namedPlotOnEmptyChart);
  const canAdd=replacingInputs || (command.action==="style" && intent==="replace") || command.filter ||
    movingAverage && intent==="add" || ["detrend","hpTrend","hpCycle","trailingTrend","trailingCycle","relative","relativeTrailing"].includes(command.kind);
  const available=canAdd ? data.series : items;
  if (command.action==="deselect" && /,| (?:and|plus) /i.test(command.series)) {
    const matches=chartOverlayList(command.series,items);
    const missing=matches.find(item=>item.error);
    if (missing) return missing;
    const ids=new Set(matches.map(item=>item.series.id));
    proof.removed=[...ids];
    if (!await changeSelection(selected.filter(id=>!ids.has(id)))) return {error:"Could not update the selected series."};
    return {message:"Removed "+matches.map(item=>legendSeriesName(item.series)).join(", ")+"."};
  }
  let primary=findCommandSeries(command.series,items);
  if (canAdd && command.series) primary=findCommandSeries(command.series,available);
  if (primary.error) return primary;
  const other=command.other && findCommandSeries(command.other,replacingInputs ? data.series : items);
  if (other?.error) return other;
  const id=primary.series.id, name=legendSeriesName(primary.series);
  const inputIds=other ? [id,other.series.id] : [id];
  const retained=replacingInputs ? analysisAfterTransform(inputIds) : null;
  const transformedSelection=replacingInputs ? ChartCommands.chartSelectionAfter("transform",selected,inputIds) : null;
  if (replacingInputs) {
    const snapshot=data;
    try {await DashboardData.ensure(snapshot,inputIds);}
    catch {return {error:"Could not load the inputs for the calculation."};}
    if (data!==snapshot) return {error:"The data just updated. Run the command again."};
    const raw=inputIds.map(key=>snapshot.series.find(item=>item.id===key));
    command.quarterly=(raw.some(s=>s.frequency==="Quarterly") ||
      (inputIds.every(key=>selected.includes(key)) && quarterlyChart()));
    items=command.quarterly ? raw.map(item=>asQuarterlySeries(item,snapshot.dates)) : raw;
    primary.series=items[0];
    if (other) other.series=items[1];
  }
  if (command.action==="style" && (intent==="replace" || !selected.includes(id))) {
    const newChart=intent==="replace";
    if (!await changeSelection([id],{newChart,standalone:chartGenie && newChart})) return {error:"Could not load "+name+"."};
    if (intent==="replace") chartAnalysis.length=0;
    items=chartSeries();
    primary.series=items[0];
  }
  if (command.lambda!==undefined && (!Number.isFinite(command.lambda) || command.lambda<=0 || command.lambda>1e8))
    return {error:"Use an HP smoothing parameter greater than zero and at most 100,000,000."};
  if (command.percentile!==undefined && command.percentile>100)
    return {error:"Choose a percentile from 0 to 100."};
  if (canAdd && !replacingInputs && command.action==="overlay" && !selected.includes(id)) {
    if (selected.length>=5) return {error:"The chart is full. Remove a series before adding another."};
    if (!await changeSelection([...selected,id])) return {error:"Could not load "+name+"."};
    items=chartSeries();
    primary.series=items.find(item=>item.id===id);
  }
  if (command.action==="deselect") {
    proof.removed=[id];
    const applied=await changeSelection(selected.filter(keep=>keep!==id));
    return applied ? {message:"Removed "+name+"."} : {error:"Could not update the selected series. Try again."};
  }

  const rate=$("rate").value;
  const changes=[];
  const defaultRate=!command.keepPlottedRate && ["relative","relativeTrailing"].includes(command.kind) && commandRateChoice(primary.series,"year") ? "year" : undefined;
  for(const [source,desired] of [[primary, command.rate || primary.rate || defaultRate],[other, other?.rate]]) {
    if(!source || !desired) continue;
    const availableRate=commandRateChoice(source.series,desired,command.quarterly ?? quarterlyChart());
    if (!availableRate) return {error:legendSeriesName(source.series)+" does not offer that rate in this view."};
    changes.push([source.series.id,availableRate]);
  }
  const previous=changes.map(([id])=>[id,chartRates[id]]);
  const restoreRates=()=>{for (const [id,value] of previous) {
    if (value===undefined) delete chartRates[id]; else chartRates[id]=value;
  }};
  if (["select","style","rate"].includes(command.action)) {
    proof.ids=[id];
    proof.rates=[changes.find(entry=>entry[0]===id)?.[1]];
    proof.types=[command.type];
  }
  for (const [id,value] of changes) chartRates[id]=value;

  if(command.action==="overlay" && command.quarterly===undefined)command.quarterly=quarterlyChart();

  if (["rate","style"].includes(command.action) && command.period && !setCommandDateRange(command.period)) {
    restoreRates();return {error:"That range is outside the available chart dates."};
  }
  if (command.action==="style") chartStyles[id]={...chartStyles[id],type:command.type};
  if (command.action==="removeTrend") {
    for (let i=chartAnalysis.length-1;i>=0;i--) {
      const overlay=chartAnalysis[i];
      if (overlay.kind==="trend" && overlay.ids[0]===id && (!command.trend || command.trend===overlay.trend)) chartAnalysis.splice(i,1);
    }
  }
  if (["overlay","stat"].includes(command.action)) {
    command.ids=other?[id,other.series.id]:[id];
    if (command.window!==undefined && (!Number.isSafeInteger(command.window) || command.window<(command.frequency==="year" || command.kind==="gaussian"?1:2))) {
      restoreRates();return {error:command.frequency==="year"?"Choose a positive number of years.":"Choose a window of at least two observations."};
    }
    if (command.years!==undefined && (!Number.isSafeInteger(command.years) || command.years<1)) {
      restoreRates();return {error:"Choose a positive number of trailing years."};
    }
    if (command.kind==="log" && command.action==="overlay" && !other && !command.rate && !primary.rate &&
        logUsesLevel(primary.series,rate)) command.logLevel=true;
    const inputs=analysisInput(command,items,rate);
    if (!inputs) {
      restoreRates();return {error:"This chart uses "+(quarterlyChart()?"quarters":"months")+". Choose a matching window or use periods."};
    }
    if (command.action==="stat") {
      const stats=ChartCommands.statistic(command.kind,inputs.sample,inputs.other,command.percentile);
      restoreRates();
      if (stats.value===null) return {error:"There are too few usable observations or one series is constant."};
      const [first,last]=[inputs.dates[stats.indices[0]],inputs.dates[stats.indices.at(-1)]];
      const measure=command.kind==="percentile"?"Percentile "+command.percentile:command.kind[0].toUpperCase()+command.kind.slice(1);
      const label=other?measure+" between "+name+" and "+legendSeriesName(other.series):measure+" of "+name;
      return {message:label+" = "+formatAnalysisValue(stats.value)+" · "+analysisPeriod(first,last)+" · "+analysisObservationCount(stats.indices.length)+"."};
    }
    if (["benchmark","relative","standardize"].includes(command.kind)) command.period ||= inputs.period;
    if (command.kind==="rebase") {
      const basePeriod=command.base ? ChartCommands.bounds([command.base,command.base]) : null;
      if (command.base && !basePeriod) {
        restoreRates();return {error:"Use a valid base date, such as 2019 or 2019-01."};
      }
      command.base=inputs.dates[inputs.dates.findIndex((date,i)=>basePeriod
        ? date>=basePeriod[0] && date<=basePeriod[1] && Number.isFinite(inputs.values[i])
        : Number.isFinite(inputs.sample[i]))];
      if (!command.base) {restoreRates();return {error:"There is no observation at the requested base date."};}
    }
    const derived=deriveChartValues(command,items,rate);
    if (!derived?.values.some(Number.isFinite)) {
      restoreRates();return {error:"The calculation has no usable values. Check the dates, window, or input values."};
    }
    preserveAdjustmentFit(command,derived.input,items,rate);
    command.colorIndex=selected.indexOf(id);
    command.projections=command.ids.map(key=>chartValueProjection(items.find(item=>item.id===key),rate));
    if (command.replaceSource || replacingInputs) command.sourceRates=items.map(item=>selectedSeriesRate(item,rate));
    command.sourceUnit=chartDataset(primary.series,[],rate,selectedChartType(),command.colorIndex).unit;
    command.label=analysisLabel(command,other?[name,legendSeriesName(other.series)]:[name],command.period);
    const overlays=retained || chartAnalysis;
    const existing=overlays.findIndex(item=>item.label===command.label);
    if (existing>=0) overlays[existing]=command;
    else if (overlays.length>=5) {
      restoreRates();return {error:"Remove an analysis line before adding another. The chart supports five overlays."};
    } else overlays.push(command);
    if (replacingInputs) {
      const newChart=inputIds.some(id=>!chartInputIds().includes(id));
      chartAnalysis.splice(0,chartAnalysis.length,...overlays);
      await changeSelection(transformedSelection,{newChart});
    }
    if (command.period && !["benchmark","relative"].includes(command.kind)) {
      const {dates}=derived.input;
      const first=dates[derived.values.findIndex(Number.isFinite)];
      const last=dates[derived.values.findLastIndex(Number.isFinite)];
      if (first>$("end").value || last<$("start").value) {
        $("start").value=first;
        $("end").value=last;
        document.querySelectorAll("[data-years]").forEach(button=>button.setAttribute("aria-pressed","false"));
      }
    }
    draw();renderSources();
    const value=command.kind==="benchmark" ? " = "+formatAnalysisValue(derived.values.find(Number.isFinite))+
      " · "+analysisObservationCount(derived.input.sample.filter(Number.isFinite).length) : "";
    const lambda=command.lambda ?? (quarterlyChart()?1600:129600);
    const basis=command.kind==="relative" ? " Subtracted "+formatAnalysisValue(ChartCommands.statistic("average",derived.input.sample).value)+
      " ("+legendRateLabel(primary.series,rate)+")." : "";
    const method=["hpCycle","hpTrend"].includes(command.kind)
      ? " Two-sided HP filter, λ = "+formatAnalysisValue(lambda)+"." : "";
    const filterNote=command.kind==="bandpass"
      ? " Uses the 6–32-quarter business-cycle band and drops three years from each end." : "";
    return {message:command.label+value+"."+basis+method+filterNote};
  }
  draw();renderSources();
  return {message:"Updated "+name+"."};
}

function reportChartSubmission(text,outcome,reason,failedStep) {
  if (!chartGenie || !text.trim() || navigator.globalPrivacyControl || navigator.doNotTrack==="1") return;
  try {if (localStorage.getItem("skipgc")==="t") return;} catch {}
  if (outcome==="failed") queueRegression(failedStep || text);
  const type=chart?.config.type;
  const row={text:text.slice(0,600),outcome,reason:reason.slice(0,600),chart:["scatter","bar","line"].includes(type)?type:"other",
    series:selected.filter(id=>/^[a-z0-9_-]{1,90}$/i.test(id)).slice(0,8)};
  void fetch("https://chart-genie-feedback.chart-genie-engine.workers.dev/v1/requests",{
    method:"POST",credentials:"omit",referrerPolicy:"no-referrer",keepalive:true,
    headers:{"Content-Type":"application/json"},body:JSON.stringify(row)
  }).catch(()=>{});
}
function initChartCommands() {
  // Bind the form already on screen so early typing survives initialization.
  const panel=document.querySelector(".chart-commands");
  const legend=document.createElement("ul");
  legend.id="chart-analysis-legend";
  legend.setAttribute("aria-label","Analysis overlays");
  legend.hidden=true;
  const eventLegend=document.createElement("ul");
  eventLegend.id="chart-event-legend";
  eventLegend.setAttribute("aria-label","Chart events");
  eventLegend.hidden=true;
  $("chart").parentElement.before(legend,eventLegend);
  const input=panel.querySelector("input");
  const followupHint=panel.querySelector(".command-followup-hint");
  const form=panel.querySelector("form");
  const result=panel.querySelector(".command-result");
  const unanswered=$("unanswered-chart");
  function markUnanswered(value) {
    if (!unanswered) return;
    unanswered.hidden=!value;
    document.body.classList.toggle("unanswered-chart",value);
  }
  unanswered?.querySelector("button").addEventListener("click",()=>markUnanswered(false));
  const suggestions=panel.querySelector(".command-examples");
  const guide=panel.querySelector(".command-guide");
  const exportCases=$("genie-export-cases");
  if (exportCases) {
    guide.addEventListener("toggle",()=>{
      if (!guide.open) return;
      const rows=localRegressions();
      exportCases.hidden=!rows.length;
      exportCases.textContent="Download local regression cases ("+rows.length+")";
    });
    exportCases.onclick=()=>{
      const link=document.createElement("a");
      link.href=URL.createObjectURL(new Blob([JSON.stringify(localRegressions(),null,2)],{type:"application/json"}));
      link.download="chart-genie-cases.json";
      link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),1000);
    };
  }
  const guideToggle=guide.querySelector("summary");
  const completeButton=panel.querySelector(".command-complete");
  const keyboardHint=panel.querySelector("#command-help");
  const ghost=panel.querySelector(".command-ghost");
  const ghostText=ghost.querySelector(".command-ghost-text");
  const ghostPrefix=ghost.querySelector(".command-ghost-prefix");
  const ghostSuffix=ghost.querySelector(".command-ghost-suffix");
  let prediction="",pendingDetrend,pendingReference,pendingTradeGold,pendingStyle,pendingSeries,pendingOperand;
  function resumeSeries(prompt,id) {
    if (input.readOnly || pendingSeries!==prompt) return;
    pendingSeries=undefined;
    return submitCommands(prompt.parts,new Map(prompt.choices).set(prompt.key,id));
  }
  function showSeriesPrompt(outcome,parts,choices) {
    const prompt={parts,choices,key:outcome.choiceKey,items:outcome.candidates,labels:outcome.choiceLabels,compactLabels:outcome.compactLabels,
      allowCatalogChoice:outcome.allowCatalogChoice,catalogChoices:outcome.catalogChoices};
    pendingSeries=prompt;
    const list=document.createElement("div");
    list.className="command-series-choices";
    if (outcome.discovery) list.classList.add("command-topic-options");
    if (prompt.compactLabels) list.classList.add("command-series-choices-grid");
    list.setAttribute("role","group");
    list.setAttribute("aria-label",outcome.error);
    const labels=prompt.labels || prompt.items.map(legendSeriesName);
    if (outcome.filterChoices && labels.length>12) {
      const filter=document.createElement("input"), status=document.createElement("span");
      filter.type="search";
      filter.placeholder="Filter series";
      filter.setAttribute("aria-label",filter.placeholder);
      status.setAttribute("role","status");
      const matches=document.createElement("div");
      matches.className="command-series-choice-group";
      let page=0;
      function renderMatches() {
        const indices=outcome.filterChoices(labels,filter.value);
        const first=page*12, last=Math.min(indices.length,first+12);
        status.textContent=indices.length ? (first+1)+"–"+last+" of "+indices.length : "No matches";
        matches.replaceChildren();
        function addButton(label,action,id) {
          const button=document.createElement("button");
          button.type="button";
          button.textContent=label;
          button.className="command-choice";
          if (id) button.dataset.seriesId=id;
          button.onclick=action;
          matches.append(button);
        }
        const move=step=>{page+=step;renderMatches();filter.focus();};
        if (first) addButton("Previous",()=>move(-1));
        for (const i of indices.slice(first,last)) {
          const item=prompt.items[i];
          addButton(labels[i],()=>resumeSeries(prompt,item.id),item.id);
        }
        if (last<indices.length) addButton("Next",()=>move(1));
        list.scrollTop=0;
      }
      filter.oninput=()=>{page=0;renderMatches();};
      list.append(filter,status,matches);
      suggestions.replaceChildren(list);
      renderMatches();
      filter.focus();
      return;
    }
    const groups=new Map();
    for (const [index,item] of prompt.items.entries()) {
      const button=document.createElement("button");
      button.type="button";
      button.className="command-choice";
      const label=labels[index];
      button.textContent=labels.indexOf(label)===labels.lastIndexOf(label) ? label :
        (item.provider_name || item.name)+ " ("+(item.code || item.id)+")";
      button.dataset.seriesId=item.id;
      button.onclick=()=>resumeSeries(prompt,item.id);
      const group=outcome.choiceGroups?.[index];
      if (!group) {
        list.append(button);
        continue;
      }
      const compactLabel=prompt.compactLabels?.[index] ||
        (group==="Rates" || group==="Counts" ? label.replace(/ (?:rate|count)$/,"") : "");
      if (compactLabel) {
        button.textContent=compactLabel;
        button.setAttribute("aria-label",label);
      }
      if (!groups.has(group)) {
        const section=document.createElement("div"), heading=document.createElement("div");
        section.className="command-series-choice-group";
        section.setAttribute("role","group");
        section.setAttribute("aria-label",group);
        heading.className="command-series-choice-heading";
        heading.textContent=group;
        section.append(heading);
        list.append(section);
        groups.set(group,section);
      }
      groups.get(group).append(button);
    }
    suggestions.replaceChildren(list);
    list.querySelector("button")?.focus();
  }
  function showStylePrompt(outcome) {
    pendingStyle=outcome.stylePrompt;
    result.textContent=outcome.message || outcome.error;
    for (const target of pendingStyle?.targets || []) {
      const button=document.createElement("button");
      button.type="button";
      button.textContent=target.label;
      button.className="command-choice";
      const command=pendingStyle.command;
      button.onclick=async()=>{
        const before=captureChartEdit();
        const response=await applyPlotStyleRequest(command,target);
        rememberChartEdit(before,!response.error && command,target.id);
        showStylePrompt(response);
        if (!response.error && !response.stylePrompt) rememberViewPreferences();
      };
      result.append(" ",button);
    }
  }
  function typedChoice(text,count) {
    const name=text.trim().replace(/[.!?]+$/,"").replace(/,?\s+please$/i,"")
      .replace(/^(?:I (?:meant|mean)|go with|let['’]s go with)\s+/i,"")
      .replace(/^the\s+/i,"").trim();
    const key=name.toLowerCase().replace(/^(?:option|choice|number)\s+/,"")
      .replace(/\s+(?:one|line|option|choice|series)$/,"");
    const words=["one","two","three","four","five"];
    let index=ChartCommands.plottedPosition(key,count);
    if (index===undefined && words.includes(key)) index=words.indexOf(key);
    if (/^\d+$/.test(key)) index=Number(key)-1;
    if (key==="former" || key==="latter") index=count===2 ? Number(key==="latter") : -1;
    const retry=/^(?:neither(?: of (?:those|these|them))?|none of (?:those|these|them))$/i.test(name) ||
      (index!==undefined && (index<0 || index>=count));
    return {name,index,retry};
  }
  async function answerStylePrompt(text) {
    const prompt=pendingStyle;
    if (prompt.targets) {
      const reply=typedChoice(text,prompt.targets.length);
      if (reply.retry) return {message:"Choose one of the plotted series, or enter a new chart request.",stylePrompt:prompt};
      const matches=matchPlottedStyleTarget(reply.name,prompt.targets);
      const target=reply.index!==undefined ? prompt.targets[reply.index] : matches.length===1 ? matches[0] : undefined;
      if (target) return {...await applyPlotStyleRequest(prompt.command,target),chosenId:target.id};
      return;
    }
    const colorName=text.trim().toLowerCase().replace(/^(?:to|as|in|make it) /,"").replace(/[.!?]+$/,"");
    const color=ChartCommands.commandColor(colorName);
    return color && requestPlotAppearance({...prompt.command,colorName,color},prompt.target);
  }
  const labelReference=(prompt,show)=>{
    pendingReference=undefined;
    if (!chartAnalysis.includes(prompt.line)) {
      result.textContent="That line is no longer on the chart.";
      return;
    }
    if (show) {
      const before=captureChartEdit();
      prompt.line.referenceLabel=prompt.label;
      draw();
      rememberChartEdit(before);
    }
    result.textContent=show ? "Added the "+prompt.label+" label." : "Kept the line without a label.";
  };
  const askReferenceLabel=prompt=>{
    pendingReference=prompt;
    result.append(" Add a "+prompt.label+" label next to the line? ");
    for (const show of [true,false]) {
      const button=document.createElement("button");
      button.type="button";
      button.textContent=show ? "Yes" : "No";
      button.className="command-choice";
      button.addEventListener("click",()=>labelReference(prompt,show));
      result.append(button);
    }
  };
  async function answerTradeGold(show) {
    pendingTradeGold=undefined;
    if (show && selected.includes("bopgstb"))
      return submitCommands(["Add trade balance excluding gold"]);
    result.textContent="Kept the headline trade balance.";
    return {status:"worked",reason:result.textContent};
  }
  function askTradeGold(question) {
    pendingTradeGold=question;
    result.append(" "+question+" ");
    for (const show of [true,false]) {
      const button=document.createElement("button");
      button.type="button";
      button.className="command-choice";
      button.textContent=show ? "Yes" : "No";
      button.addEventListener("click",()=>answerTradeGold(show));
      result.append(button);
    }
  }
  function atEnd() {
    return input.selectionStart===input.value.length && input.selectionEnd===input.value.length;
  }
  function syncPrediction() {
    const available=Boolean(prediction) && atEnd() && !input.readOnly;
    completeButton.hidden=!available;
    ghost.hidden=!(available && document.activeElement===input);
    keyboardHint.hidden=ghost.hidden;
    if (ghost.hidden) return;
    ghostPrefix.textContent=input.value;
    ghostSuffix.textContent=prediction;
    ghostText.style.transform="translateX("+(-input.scrollLeft)+"px)";
  }
  function acceptPrediction() {
    if (!prediction || !atEnd() || input.readOnly) return false;
    input.value+=prediction;
    if (!/\s$/.test(input.value)) input.value+=" ";
    input.focus();
    input.setSelectionRange(input.value.length,input.value.length);
    updateSuggestions();
    return true;
  }
  completeButton.addEventListener("click",acceptPrediction);
  function complete(value, prior="") {
    guide.open=false;
    input.value=prior+value;
    input.focus();
    const blank=/\b(?:SERIES|START|END|DATE|LABEL|YEAR|N)\b/.exec(value);
    if(blank) input.setSelectionRange(prior.length+blank.index,prior.length+blank.index+blank[0].length);
    updateSuggestions();
  }
  function buttonFor(value,prior,label) {
    const button=document.createElement("button");
    button.type="button";
    button.textContent=label || (/(?: labeled| and label it) $/.test(value) ? value+"…" : value);
    // Keep the completion hint in place until the click selects a suggestion.
    button.addEventListener("pointerdown",event=>{
      if (document.activeElement===input) event.preventDefault();
    });
    button.onclick=()=>complete(value,prior);
    return button;
  }
  const helpExamples=guide.querySelector(".command-help-examples");
  function helpSection(title,buttons) {
    const heading=document.createElement("h3");
    heading.textContent=title;
    const section=document.createElement("section");
    section.className="command-help-section";
    section.append(heading);
    if (buttons) {
      const list=document.createElement("div");
      list.className="command-examples";
      list.append(...buttons);
      section.append(list);
    }
    helpExamples.append(section);
    return section;
  }
  helpSection("Example chart requests",[
    buttonFor("PCE less used cars",""),
    buttonFor("CPI vs unemployment since 2019",""),
    buttonFor("Real GDP since 2000",""),
    buttonFor("Payrolls indexed to February 2020",""),
    buttonFor("Show gas prices",""),
    buttonFor("Texas vs California unemployment",""),
    buttonFor("30-year mortgage rate vs. 10-year Treasury yield",""),
    buttonFor("Job openings per unemployed worker",""),
    buttonFor("Real wages since 2019",""),
    buttonFor("Core CPI vs. core PCE",""),
  ]);
  const tools=panel.querySelector(".command-tools");
  // Prepare only the option the user is pointing at. Avoid fetching the
  // large path history while merely moving across the menu.
  let hoverTimer;
  function warmPreset(button) {
    if (!data || !tools.open || !button || presetLoading || navigator.connection?.saveData) return;
    const key=button.dataset.preset;
    if (key==="path" || key==="oil") {
      presetFile(key==="path"?"implied-path":"wti-futures");
      return;
    }
    const ids=key==="labor-outcomes" ? laborComparisonLines("lfp","sex","all").map(([id])=>id) :
      key==="inflation" ? ["cpi",...contributionBreakdowns.cpiHeadline.groups.map(g=>"cpi_contrib_headline_"+g)] :
      key==="trend" ? ["cpi","core_cpi"] : null;
    if (ids) DashboardData.ensure(data,ids).catch(()=>{});
  }
  tools?.addEventListener("toggle",()=>{
    if (tools.open && !navigator.connection?.saveData) briefingModule().catch(()=>{});
  });
  tools?.addEventListener("pointerover",event=>{
    const button=event.target.closest("[data-preset]");
    if (button) hoverTimer=setTimeout(()=>warmPreset(button),button.dataset.preset==="path"?150:60);
  });
  tools?.addEventListener("pointerout",()=>clearTimeout(hoverTimer));
  tools?.addEventListener("focusin",event=>warmPreset(event.target.closest("[data-preset]")));
  tools?.addEventListener("click",async event=>{
    const button=event.target.closest("button");
    if (!button || input.readOnly) return;
    const request=button.dataset.request || button.textContent;
    tools.open=false;
    tools.querySelector("summary").focus({preventScroll:true});
    pendingOperand=pendingSeries=pendingTradeGold=pendingReference=pendingStyle=pendingDetrend=undefined;
    correctableEdit=undefined;
    const draft=input.value;
    const preset=button.dataset.preset;
    const commands=preset ? new Map([[request,{action:"preset",key:preset}]]) : undefined;
    presetLoading=Boolean(preset);
    try {await submitCommands([request],undefined,commands);}
    finally {presetLoading=false;}
    input.value=draft;
    syncPrediction();
  });
  const edits=helpSection("Edit the current chart");
  for (const [topic,buttons] of [
    ["Dates and annotations",[
      buttonFor("Show the last 5 years","","Last 5 years"),
      buttonFor("Go back to January 2020","","Start"),
      buttonFor("Add recession bars","","Recession bars"),
      buttonFor("Add an event in March 2020 labeled Early pandemic","","Add an event"),
      buttonFor("Shade from March 2020 to June 2020 and label it Early pandemic","","Shade"),
    ]],
    ["Chart style",[
      buttonFor("Make this a bar chart","","Use bars"),
      ...(chartGenie ? [buttonFor("Make this a scatter","","Scatter plot")] : []),
      buttonFor("Change the color to green","","Change color"),
      buttonFor("Show series names directly on the chart","","Label series on chart"),
    ]],
    ["Series analysis",[
      buttonFor("Normalize Core PCE to 100 in January 2020","","Normalize"),
      buttonFor("Add a 4-period moving average of this series","","Moving average"),
      ...(chartGenie ? [buttonFor("36m ar","","36-month annualized change")] : []),
      ...(chartGenie ? [buttonFor("Show blue minus red","","Blue minus red")] : []),
      buttonFor("Show the correlation between these two series","","Correlation (2 series)"),
      ...(chartGenie ? [buttonFor("Add the 2005–2010 pre-trend","","Pre-trend")] : []),
      buttonFor("Detrend this series using a linear trend","","Detrend"),
      buttonFor("Add the HP trend of this series","","HP Filter"),
      ...(chartGenie ? [buttonFor("Residualize CPI inflation on unemployment and the federal funds rate","","Residualize")] : []),
      buttonFor("Show this series relative to its 2016–2019 average","","Relative to avg"),
    ]],
  ]) {
    const examples=document.createElement("div");
    examples.className="command-examples";
    examples.append(...buttons);
    const group=document.createElement("section");
    const heading=document.createElement("h4");
    heading.textContent=topic;
    group.append(heading,examples);
    edits.append(group);
  }

  let suggestionTimer, suggestionRequest;
  let declinedInput;
  function updateSuggestions(failed, alternatives) {
    const current=input.value;
    clearTimeout(suggestionTimer);
    suggestionRequest?.abort();
    if (pendingSeries && current.trim()===pendingSeries.parts[0]) return;
    prediction="";
    syncPrediction();
    suggestions.replaceChildren();
    if (!current.trim() || current===declinedInput) return;
    const spfShortcut=chartGenie && /^spf(?:\s+(1|5|10)(?:[ -]*(?:years?|yrs?|y))?)?[.!?]*$/i.exec(current.trim());
    if (spfShortcut) {
      const years=spfShortcut[1];
      const options=years ? [[years,"SPF · "+years+"-year CPI and PCE"]] :
        [["","SPF · CPI and PCE forecasts"],["5","SPF · 5-year CPI and PCE"]];
      for (const [term,label] of options) {
        const value=term ? "spf "+term+" year" : "spf";
        const button=buttonFor(value,"",label);
        button.onclick=()=>{
          input.value=value;
          form.requestSubmit();
        };
        suggestions.append(button);
      }
      if (years) return;
    }
    const request=new AbortController();
    suggestionRequest=request;
    suggestionTimer=setTimeout(async()=>{
      try {
        const plotted=data ? plottedFormatContext() : {};
        const stack=data ? stackedChartDatasets().map(dataset=>contributionLabel(data.series.find(item=>item.id===dataset.seriesId))) : [];
        const removed=data ? removedComponentSuggestions("Add the").map(value=>value.slice(8)) : [];
        const reply=await parserCall("complete",current,{...plotted,stack,removed,hasGap:gapIndex()>=0,
          canAverage:!scatterView&&!briefingView&&chartSeries().length>0,
          canAddSeries:selected.length<chartOverlayLimit(stack.length),
          shades:chartEvents.filter(event=>event.shaded).map(event=>event.label).filter(Boolean)});
        if (request.signal.aborted || input.readOnly || input.value!==current) return;
        prediction=failed || spfShortcut ? "" : reply.suffix;
        syncPrediction();
        const choices=[...new Set([...(alternatives || []),...reply.choices])];
        if (spfShortcut) suggestions.append(...choices.slice(0,6).map(choice=>buttonFor(choice,reply.prefix)));
        else suggestions.replaceChildren(...choices.map(choice=>buttonFor(choice,reply.prefix)));
      } catch {
        if (!request.signal.aborted && !spfShortcut) suggestions.replaceChildren();
      }
    },150);
  }
  let catalogWarmup;
  function prepareCatalogs() {
    if (!catalogWarmup) {
      catalogWarmup=initialReleaseCheck.then(async()=>{
        includeCommandCatalogs=true;
        if (!data || missingChartCatalogs().length) await load();
      }).catch(error=>console.error("Chart series catalog unavailable",error)).finally(()=>{
        // Never retain a failed warmup for the rest of the tab's lifetime.
        if (!data || missingChartCatalogs().length) catalogWarmup=undefined;
      });
    }
    return catalogWarmup;
  }
  function suggestWithCatalogs() {
    updateSuggestions();
    if (!catalogWarmup) void prepareCatalogs().then(()=>{if (!input.readOnly) updateSuggestions();});
  }
  for (const menu of [guide,tools].filter(Boolean)) {
    for (const event of ["pointerdown","focusin"]) document.addEventListener(event,({target})=>{
      if (menu.open && !menu.contains(target)) menu.open=false;
    });
    menu.addEventListener("keydown",event=>{
      if (!menu.open || event.key!=="Escape") return;
      event.preventDefault();
      menu.open=false;
      menu.querySelector("summary").focus();
    });
  }
  input.addEventListener("input",()=>{declinedInput=undefined;});
  input.addEventListener("input",suggestWithCatalogs);
  input.addEventListener("focus",suggestWithCatalogs);
  input.addEventListener("blur",syncPrediction);
  for (const event of ["click","keyup","select","scroll"]) input.addEventListener(event,syncPrediction);
  input.addEventListener("keydown",event=>{
    if (event.key==="Escape" && !ghost.hidden) {
      event.preventDefault();
      prediction="";
      syncPrediction();
      return;
    }
    if (!event.isComposing && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey &&
        (event.key==="Tab" || event.key==="ArrowRight") && acceptPrediction()) {
      event.preventDefault();
      return;
    }
    if (event.key==="ArrowDown" && suggestions.firstElementChild) {
      event.preventDefault();
      suggestions.firstElementChild.focus();
    }
  });
  form.onsubmit=async event=>{
    event.preventDefault();
    const submitted=input.value;
    if (!submitted.trim() || input.readOnly) return;
    try {
      const response=await handleSubmission(submitted);
      if (response) reportChartSubmission(submitted,response.status,response.reason,response.failedStep);
    } catch (error) {
      reportChartSubmission(submitted,"failed","Unable to run that command.");
      throw error;
    }
  };
  async function localLaborFlow(submitted) {
    const match=/^(?:plot|show|graph|chart)\s+(u|e|n|nilf|employed|unemployed)\s*(?:\bto\b|->|\u2192)\s*(u|e|n|nilf|employed|unemployed)(?:\s+(count|rate))?[.!?]?$/i.exec(submitted.trim());
    if (!match) return null;
    const states={u:"unemployed",e:"employed",n:"not in labor force",nilf:"not in labor force"};
    const state=word=>states[word.toLowerCase()] || word.toLowerCase();
    const name="labor force flows "+state(match[1])+" to "+state(match[2]);
    await prepareCatalogs();
    const count=data?.series.find(item=>item.name?.toLowerCase()===name && !item.unavailable);
    if (!count) return null;
    const id=match[3]?.toLowerCase()==="rate" ? count.id+"_rate" : count.id;
    if (!data.series.some(item=>item.id===id && !item.unavailable)) return null;
    return {action:"range",series:"["+id+"]"};
  }
  function localGrowthEdit(submitted) {
    const unit=submitted.trim().toLowerCase().replace(/[.!?]+$/,"").replace(/\s+/g," ")
      .replace(/^please /,"").replace(/(?:,? please| instead)$/,"")
      .replace(/^(?:take|use|change(?: to)?|convert to|switch to) /,"");
    if (/^(?:y\/?y|yoy|year\/year|year (?:over|on) year)$/.test(unit))
      return {action:"periodGrowth",growth:"year"};
    if (/^(?:m\/?m|mom|month\/month|month (?:over|on) month)$/.test(unit))
      return {action:"periodGrowth",growth:"month"};
    if (/^(?:q\/?q|qoq|quarter\/quarter|quarter (?:over|on) quarter)$/.test(unit))
      return {action:"periodGrowth",growth:"quarter"};
    return null;
  }
  async function handleSubmission(submitted) {
    if (input.readOnly) return;
    input.readOnly=true;
    try {await prepareCatalogs(); await prepareChartRequests();}
    finally {input.readOnly=false;}
    if (submitted!==input.value || input.readOnly) return;
    if (!data) {
      result.textContent="The data couldn’t load. Please try again.";
      return;
    }
    let calculator;
    try {calculator=await calculatorRequest(submitted);}
    catch (error) {
      result.textContent="Unable to load the calculator. Please refresh and try again.";
      return;
    }
    if (calculator) {
      if (submitted!==input.value || input.readOnly) return;
      pendingOperand=pendingSeries=pendingTradeGold=pendingReference=pendingStyle=pendingDetrend=undefined;
      await submitCommands([submitted],new Map(),new Map([[submitted,calculator]]));
      // Calculator requests can include internal forecast targets. Do not report them.
      return;
    }
    let interpretation;
    const scatterEdit=scatterView && ScatterEdits.parse(submitted);
    const scatterOperand=scatterEdit?.action==="scatterAxisEdit" && scatterEdit.series && await interpretChartGenie("show "+scatterEdit.series);
    const scatterId=scatterOperand?.action==="range" && scatterOperand.series?.match(/^\[([\w]+)\]$/)?.[1];
    const resolvedScatterAxis=scatterId && data.series.some(s=>s.id===scatterId) ? {...scatterEdit,series:"["+scatterId+"]"} :
      scatterEdit?.action==="scatterAxisEdit" && !findCommandSeries(scatterEdit.series,data.series).error ? scatterEdit : null;
    const chartLabel=resolvedScatterAxis ? null : ChartCommands.chartLabelRequest(submitted);
    const seriesLabelMode=!chartLabel && directSeriesLabelRequest(submitted);
    const normalized=requestWording(submitted);
    // Resolve contextual comparisons before splitting dates like "June 13, 2025".
    const pathEdit=treasuryCurveQuery?.mode==="impliedPath" &&
      await parserCall("pathComparison",normalized,true).catch(()=>null);
    const localCommand=pathEdit || (chartGenie && (attainmentShareRequest(normalized,selected) || ageParticipationRequest(normalized,selected) || cpsLaborRequest(normalized,selected,data?.series))) || (chartGenie && plottedSubtraction(normalized)) || economicChoice(normalized) || (chartGenie && typeof SFFedFormat!=="undefined" && SFFedFormat.request(submitted)) || economicChartRequest(submitted) || spfHistoryRequest(submitted) || (outlookEdit(submitted) && {action:"forecastSource"}) || resolvedScatterAxis || chartGridlineRequest(submitted) || chartAxisFontRequest(submitted) || chartLabel || (seriesLabelMode && {action:"seriesLabelMode",mode:seriesLabelMode}) ||
      (chartGenie && residualizationRequest(submitted)) ||
      (scatterView && (ScatterLabels.parse(submitted) || ScatterEdits.parse(submitted))) ||
      localGrowthEdit(submitted) || await localLaborFlow(submitted);
    try {
      if (localCommand) interpretation={commands:[{text:submitted,command:localCommand}]};
      else {
        interpretation={commands:await parserCall("commands",normalized)};
      }
    } catch (error) {
      console.error("Chart Genie parser failed",error);
      const reason="Chart Genie could not load its command parser. Refresh the page and try again.";
      if (input.value===submitted && !input.readOnly) {markUnanswered(false);result.textContent=reason;}
      return {status:"failed",reason};
    }
    if (submitted!==input.value || input.readOnly) return {status:"failed",reason:"Superseded before execution."};
    const parts=interpretation.commands.map(command=>command.text);
    if (!parts.length) {markUnanswered(true);result.textContent="Enter a chart question.";return {status:"clarification",reason:result.textContent};}
    if (localCommand?.action==="residualize") {
      pendingOperand=pendingSeries=pendingTradeGold=pendingReference=pendingStyle=pendingDetrend=undefined;
      return submitCommands(parts,new Map(),new Map([[submitted,localCommand]]));
    }
    if (correctableEdit?.awaitingName && parts.length===1 &&
        !/^(?:plot|show|compare|undo|scratch|remove|add|drop|make|put|change|graph|chart)\b/i.test(submitted)) {
      const edit=correctableEdit, answer=interpretation.commands[0]?.command;
      const match=findCommandSeries(answer?.action==="range" ? answer.series : submitted,data.series);
      const ids=answer?.candidates || (match.series ? [match.series.id] : (match.candidates || []).map(item=>item.id));
      edit.replacements=ids.filter(id=>id!==edit.target && !edit.before.selected.includes(id));
      if (!edit.replacements.length) {result.textContent="Enter a different series to add in its place.";return {status:"clarification",reason:result.textContent};}
      const request=edit.awaitingName;
      delete edit.awaitingName;
      return submitCommands([request]);
    }
    if (pendingOperand) {
      const prompt=pendingOperand;
      pendingOperand=undefined;
      const answer=interpretation.commands[0]?.command;
      if (parts.length===1 && !/^(?:show|plot|graph|compare|add|remove|chart)\s/i.test(submitted) &&
          (!answer || ["catalogSeriesChoice","range","catalogQuestion","stockIndex"].includes(answer.action))) {
        const operand=answer?.action==="catalogSeriesChoice" ? {...answer,label:submitted} :
          {label:submitted,series:answer?.series || (answer?.indexes?.length===1 ? "["+answer.indexes[0]+"]" : submitted)};
        return submitCommands(prompt.parts,new Map(prompt.choices).set(prompt.key+":replacement",operand));
      }
    }
    if (pendingSeries && parts.length===1 && parts[0]!==pendingSeries.parts[0]) {
      const prompt=pendingSeries;
      const reply=typedChoice(parts[0],prompt.items.length);
      if (reply.retry) {
        result.firstChild.textContent="Choose one of the listed options, or enter a new chart request. ";
        return {status:"clarification",reason:result.firstChild.textContent};
      }
      const answer=reply.name.replace(/ one$/i,"");
      const answerKey=commandSeriesKey(answer);
      const labelIndex=prompt.labels?.findIndex(label=>commandSeriesKey(label)===answerKey) ?? -1;
      const compactIndex=prompt.compactLabels?.findIndex(label=>commandSeriesKey(label)===answerKey) ?? -1;
      const request=interpretation.commands[0]?.command;
      if (prompt.key?.startsWith("scatter-horizontal:")) {
        const axisRequest=request?.action==="scatterXAxis" || (request?.action==="scatterAxisEdit" && request.axis==="x");
        const source=axisRequest ? request.series : request?.action==="range" ? request.series : answer;
        const id=source && findCommandSeries(source,data.series).series?.id;
        const matches=id && prompt.items.filter(item=>(item.sourceId || item.id)===id);
        if (matches?.length===1) return resumeSeries(prompt,matches[0].id);
      }
      const newQuestion=request?.addToChart || request?.keepEnd || ["catalogQuestion","chartHelp","axis","yAxisBounds","undoChart","chartText","categoryPriceIndex","treasuryCurve"].includes(request?.action) ||
        (request?.action==="demographics" && request.groups?.length>1);
      const unit=/^(?:the )?(rate|count|level)(?: one)?$/i.exec(answer)?.[1].toLowerCase();
      const byUnit=unit ? prompt.items.filter(item=>(unit==="rate" ? /percent|rate/i : /thousands|persons|number of/i).test(item.unit || "")) : [];
      const match=byUnit.length===1 ? byUnit[0] : reply.index!==undefined ? prompt.items[reply.index] :
        prompt.items[labelIndex] || prompt.items[compactIndex] || prompt.items.find(item=>item.id===answerKey) ||
        (!newQuestion && (findCommandSeries(answer,prompt.items).series ||
          ((prompt.catalogChoices || prompt.allowCatalogChoice) && findCommandSeries(answer,prompt.catalogChoices || data.series).series)));
      if (match) return resumeSeries(prompt,match.id);
    }
    pendingSeries=undefined;
    if (pendingTradeGold && parts.length===1 && /^(?:yes|no)[.!?]*$/i.test(parts[0]))
      return answerTradeGold(/^yes/i.test(parts[0]));
    pendingTradeGold=undefined;
    if (pendingReference && parts.length===1 && /^(?:yes|no)[.!]?$/i.test(parts[0])) {
      labelReference(pendingReference,/^yes/i.test(parts[0]));
      return {status:"worked",reason:"Applied reference-label choice."};
    }
    pendingReference=undefined;
    if (pendingStyle && parts.length===1) {
      const before=captureChartEdit();
      const outcome=await answerStylePrompt(parts[0]);
      if (outcome) {
        rememberChartEdit(before,!outcome.error && !outcome.stylePrompt && pendingStyle.command,outcome.chosenId);
        showStylePrompt(outcome);
        if (!outcome.error && !outcome.stylePrompt) rememberViewPreferences();
        return {status:outcome.stylePrompt?"clarification":outcome.error?"failed":"worked",reason:outcome.error || outcome.message || "Applied style choice."};
      }
      if (!interpretation.commands[0]?.command) {
        showStylePrompt({message:pendingStyle.targets ? "Which plotted series should I change?" : "Enter a color name, hex code, or RGB value.",
          stylePrompt:pendingStyle});
        return {status:"clarification",reason:result.textContent};
      }
    }
    pendingStyle=undefined;
    return submitCommands(parts,new Map(),new Map(interpretation.commands.map(command=>[command.text,command.command])));
  }
  async function submitCommands(parts,choices=new Map(),interpreted=new Map()) {
    if (parts.length>12) {result.textContent="Run up to 12 commands at a time.";return {status:"failed",reason:result.textContent};}
    const submit=form.querySelector("button");
    if (submit.disabled) return {status:"failed",reason:"Another command is running."};
    clearTimeout(suggestionTimer);
    suggestionRequest?.abort();
    guide.open=false;
    input.readOnly=true;
    syncPrediction();
    submit.disabled=true;
    suggestions.replaceChildren();
    prediction="";
    result.textContent="";
    const messages=[];
    let completion,referencePrompt,tradeGoldPrompt,styleOutcome,seriesOutcome,completedChart,showHelp;
    let status="worked", reason="Command completed.",failedStep;
    const links=[];
    commandChoiceOverrides=choices;
    try {
      await prepareCatalogs();
      let lastDetrendedSeries;
      for (const [index,part] of parts.entries()) {
        const followUp=part.match(/^(?:\.\.\.)?using (.+)$/i);
        const full=followUp && lastDetrendedSeries ? "Detrend "+lastDetrendedSeries+" using "+followUp[1] : part;
        let parsed=interpreted.has(full) ? interpreted.get(full) : await interpretChartGenie(full);
        if (pendingDetrend) {
          const method=ChartCommands.detrendMethod(full);
          if (method) parsed={...pendingDetrend,action:"overlay",...method};
          else if (parsed?.series===pendingDetrend.series && (parsed.action==="chooseDetrend" ||
              ["detrend","hpCycle","trailingCycle"].includes(parsed.kind))) parsed.period ||= pendingDetrend.period;
          else if (!parsed) parsed=pendingDetrend;
          pendingDetrend=undefined;
        }
        const outcome=await runChartCommand(full,parsed);
        // A failed edit of the chart on screen ("undo", "make …", "remove …") leaves that chart in view.
        const failedEdit=outcome.error && chart?.data.datasets.length &&
          /^\s*(?:please\s+)?(?:undo|redo|make|change|set|remove|delete|drop|move|put|colou?r|label|rename|shade|mark|zoom|keep|hide|switch|turn)\b/i.test(full);
        if (outcome.keepChart || parsed?.action==="scatterPlot" || failedEdit) markUnanswered(false);
        else if (outcome.error) markUnanswered(true);
        showHelp=outcome.showHelp;
        if (["detrend","hpCycle","trailingCycle"].includes(parsed?.kind)) lastDetrendedSeries=parsed.series;
        if (outcome.error && parts.length>1 && !outcome.clarification && !outcome.choiceKey && !outcome.missingOperand)
          messages.push("Stopped at step "+(index+1)+" of "+parts.length+".");
        messages.push(outcome.error || outcome.message);
        reason=outcome.error || outcome.message || "Command completed.";
        if (outcome.stylePrompt || outcome.completion || outcome.referencePrompt || outcome.missingOperand ||
            outcome.clarification || (outcome.candidates?.length && outcome.choiceKey) || correctableEdit?.awaitingName) status="clarification";
        else if (outcome.error) {status="failed";failedStep=parts.length>1 ? full : undefined;}
        if (outcome.links) links.push(...outcome.links);
        if (outcome.referencePrompt) referencePrompt=outcome.referencePrompt;
        if (outcome.tradeGoldPrompt) tradeGoldPrompt=outcome.tradeGoldPrompt;
        if (outcome.stylePrompt) {styleOutcome=outcome;break;}
        if (outcome.completion) {
          completion=outcome.completion;
          pendingDetrend=outcome.detrend;
          break;
        }
        if (outcome.candidates?.length && outcome.choiceKey) {
          seriesOutcome={outcome,parts:[full,...parts.slice(index+1)]};
          break;
        }
        if (outcome.error) {
          if (outcome.missingOperand) {
            pendingOperand={key:outcome.missingOperand,choices:new Map(choices),parts:[full,...parts.slice(index+1)]};
            input.value="";
            break;
          }
          if (outcome.noSuggestions) {
            declinedInput=input.value;
            updateSuggestions();
            break;
          }
          if (parsed?.action!=="scatterPlot") messages.push("Closest suggestions below.");
          updateSuggestions(full,outcome.suggestions);
          break;
        }
        if (index===parts.length-1 && parsed?.action!=="chartHelp" && chart?.data.datasets.length) completedChart=true;
      }
      result.textContent=messages.join(" ");
      for (const [label,url] of links) {
        const link=document.createElement("a");
        link.href=url;
        link.textContent=label;
        result.append(" ",link);
      }
      if (seriesOutcome) showSeriesPrompt(seriesOutcome.outcome,seriesOutcome.parts,commandChoiceOverrides);
      else if (styleOutcome) showStylePrompt(styleOutcome);
      else if (referencePrompt && chartAnalysis.includes(referencePrompt.line)) askReferenceLabel(referencePrompt);
      else if (tradeGoldPrompt && selected.length===1 && selected[0]==="bopgstb") askTradeGold(tradeGoldPrompt);
      else if (showHelp) {
        guide.open=true;
        guideToggle.focus();
      }
    } catch (error) {
      markUnanswered(true);
      status="failed";reason="Unable to run that command.";
      console.error("Chart command failed",error);
      result.textContent=[...messages,"Unable to run that command."].join(" ");
    } finally {
      commandChoiceOverrides=undefined;
      input.readOnly=false;
      submit.disabled=false;
      if (completion) complete(completion);
      else if (completedChart && !referencePrompt && status==="worked") {
        markUnanswered(false);
        input.placeholder="Add a series, edit this chart, or request a new one.";
        followupHint.textContent=input.placeholder;
        input.dataset.followup="";
        input.value="";
        syncPrediction();
      }
    }
    return {status,reason,failedStep};
  }
  form.querySelector('button[type="submit"]').disabled=false;
  updateSuggestions();
}
if (!overviewPage) initChartCommands();
if (chartGenie) initScatterControls();
for (const event of ["inflation-data-updated","activity-data-updated","labor-data-updated"]) {
  window.addEventListener(event,()=>{
    const query=recessionQuery;
    if (!query) return;
    requestAnimationFrame(async()=>{
      if (query!==recessionQuery) return;
      const command=await interpretChartGenie(query).catch(()=>null);
      if (command?.action==="recessionCompare") void showRecessionComparison(command,query);
    });
  });
}
