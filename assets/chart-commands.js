/* Local command grammar and statistical calculations for the economic dashboards. */
const ChartCommands = (() => {
  const examples = [
    "Add SERIES", "Remove SERIES", "Show SERIES against SERIES", "Show the last 5 years", "Show dates from 2016 to 2024",
    "Set SERIES to year-over-year", "Show SERIES as bars", "Put SERIES on the right axis",
    "Show the average of SERIES between 2016 and 2019", "Compare SERIES against its pre-pandemic average",
    "Add a linear trend for SERIES", "Add a quadratic trend for SERIES", "Add a cubic trend for SERIES",
    "Add an exponential trend for SERIES", "Add a logarithmic trend for SERIES", "Add a power trend for SERIES",
    "Add a 12-month moving average of SERIES", "Add a 4-quarter moving median of SERIES",
    "Add a 12-period exponential moving average of SERIES", "Rebase SERIES to 100 in 2019",
    "Take the log of SERIES", "Detrend SERIES", "Detrend SERIES using the HP filter",
    "Detrend SERIES using the 5-year trailing average", "Detrend SERIES using the 10-year trailing average",
    "Standardize SERIES", "Difference SERIES",
    "Multiply SERIES by SERIES", "Divide SERIES by SERIES", "Add SERIES to SERIES", "Subtract SERIES from SERIES",
    "What is the correlation between SERIES and SERIES?",
    "What is the standard deviation of SERIES?", "What is the average of SERIES?",
    "What is the median of SERIES?", "What is the minimum of SERIES?", "What is the maximum of SERIES?",
    "Remove a trend line for SERIES", "Clear analysis",
  ];
  function split(text) {
    return text.split(/\s*(?:;|\n|\b(?:and then|then)\b|\band (?=(?:add|remove|show|set|put|rebase|detrend|multiply|divide|subtract|standardize|difference|take|clear)\b))\s*/i)
      .map(part => part.trim()).filter(Boolean);
  }
  function parse(input) {
    let text = input.trim().replace(/[.!?]+$/, "").replace(/\s+/g, " ");
    let period;
    const dates = text.match(/\s+(?:between|from) (\d{4}(?:-\d{2})?) (?:and|to|through) (\d{4}(?:-\d{2})?)$/i);
    if (dates) {
      period = dates.slice(1);
      text = text.slice(0, dates.index);
    }
    if (/^clear (?:all )?(?:analysis|overlays)$/i.test(text)) return {action:"clear"};
    if (/^show (?:all|full) (?:history|data)$/i.test(text)) return {action:"range", years:"all"};
    if (period && /^show (?:dates|data|history)$/i.test(text)) return {action:"range", period};
    const patterns = [
      [/^show (?:the )?last (\d{1,3}) years?$/i, m=>({action:"range", years:String(Number(m[1]))})],
      [/^compare (.+?) (?:against|to|with|versus|vs\.?) (?:its |the )?(?:2016[–-]2019 |pre[- ]pandemic )?(?:average|mean)(?: level)?(?: (?:between|from) (\d{4}) (?:and|to) (\d{4}))?$/i,
        m=>({action:"overlay", kind:"benchmark", series:m[1], period:period || (m[2] ? m.slice(2) : ["2016","2019"])})],
      [/^(?:show|plot|add) (?:the )?(?:average|mean)(?: level)? (?:of|for) (.+)$/i, m=>({action:"overlay", kind:"benchmark", series:m[1],period})],
      [/^(?:show(?: me)?|compare) (.+?) (?:against|versus|vs\.?|with) (.+)$/i,
        m=>({action:"compare",series:m[1],other:m[2],period})],
      [/^add (?:a |an |the )?(?:(linear|quadratic|cubic|exponential|logarithmic|power) )?trend(?: ?line)?(?: (?:for|of|to) (.+))?$/i,
        m=>({action:"overlay",kind:"trend",trend:m[1]?.toLowerCase() || "linear",series:m[2],period})],
      [/^remove (?:a |an |the )?(?:(linear|quadratic|cubic|exponential|logarithmic|power) )?trend(?: ?line)?(?: (?:for|of|from) (.+))?$/i,
        m=>({action:"removeTrend",trend:m[1]?.toLowerCase(),series:m[2]})],
      [/^(?:(?:show|plot|add) (?:a |an |the )?)?(\d{1,3})[ -]?(month|quarter|period)s? (exponential moving average|moving average|moving median)(?: (?:of|for) (.+))?$/i,
        m=>({action:"overlay",kind:{"moving average":"rolling","moving median":"rollingMedian","exponential moving average":"ema"}[m[3].toLowerCase()],window:Number(m[1]),frequency:m[2].toLowerCase(),series:m[4],period})],
      [/^rebase (.+?) to 100(?: (?:in|at|on) (\d{4}(?:-\d{2})?))?$/i, m=>({action:"overlay",kind:"rebase",series:m[1],base:m[2],period})],
      [/^(?:take (?:the )?(?:natural )?log of|log) (.+)$/i, m=>({action:"overlay",kind:"log",series:m[1],period})],
      [/^detrend (.+?) (?:using|with) (?:the |an? )?(?:HP|Hodrick[–-]Prescott) filter$/i,
        m=>({action:"overlay",kind:"hpCycle",series:m[1],period})],
      [/^detrend (.+?) (?:using|with) (?:the |an? )?(\d{1,2})[ -]year trailing (?:average|mean)$/i,
        m=>({action:"overlay",kind:"trailingCycle",years:Number(m[2]),series:m[1],period})],
      [/^detrend (.+?)(?: using (?:a )?(linear|quadratic|cubic|exponential|logarithmic|power) trend)?$/i,
        m=>({action:"overlay",kind:"detrend",series:m[1],trend:m[2]?.toLowerCase() || "linear",period})],
      [/^(standardize|difference) (.+)$/i, m=>({action:"overlay",kind:m[1].toLowerCase(),series:m[2],period})],
      [/^(multiply|divide|add|subtract) (.+?) (by|to|from) (.+)$/i, m=>{
        const kind=m[1].toLowerCase();
        if ({multiply:"by",divide:"by",add:"to",subtract:"from"}[kind] !== m[3].toLowerCase()) return null;
        return {action:"overlay",kind,series:kind==="subtract"?m[4]:m[2],other:kind==="subtract"?m[2]:m[4],period};
      }],
      [/^(?:(?:what is|show|calculate) )?(?:the )?correlation (?:between|of) (.+?) (?:and|with) (.+)$/i,
        m=>({action:"stat",kind:"correlation",series:m[1],other:m[2],period})],
      [/^(?:(?:what is|calculate) )?(?:the )?(standard deviation|std dev|average|mean|median|minimum|maximum|count) (?:of|for) (.+)$/i,
        m=>({action:"stat",kind:m[1].toLowerCase(),series:m[2],period})],
      [/^show (.+?) as (bars?|lines?)$/i,m=>({action:"style",series:m[1],type:m[2].toLowerCase().replace(/s$/,"")})],
      [/^put (.+?) on (?:the )?(left|right) axis$/i,m=>({action:"axis",series:m[1],side:m[2].toLowerCase()})],
      [/^set (.+?) to (year-over-year|y\/y|monthly|month-over-month|m\/m|1-month annualized|3-month annualized|6-month annualized|level|monthly change)$/i,
        m=>({action:"rate",series:m[1],rate:rateToken(m[2])})],
      [/^(add|remove) (?:series )?(.+)$/i,m=>({action:m[1].toLowerCase()==="add"?"select":"deselect",series:m[2]})],
    ];
    for (const [pattern, read] of patterns) {
      const match = text.match(pattern);
      if (match) return read(match);
    }
    return null;
  }
  function rateToken(text) {
    return ({"year-over-year":"year","y/y":"year",monthly:"monthly","month-over-month":"monthly","m/m":"monthly",
      "1-month annualized":"annualized","3-month annualized":"three","6-month annualized":"six",
      level:"level","monthly change":"change"})[text.toLowerCase()];
  }
  function seriesQuery(text="") {
    const prefix = text.match(/^(y\/y|year-over-year|m\/m|month-over-month|3-month annualized|6-month annualized)\s+(.+)$/i);
    return prefix ? {name:prefix[2],rate:rateToken(prefix[1])} : {name:text};
  }
  function bounds([start,end]) {
    const valid = text => /^\d{4}(?:-(?:0[1-9]|1[0-2]))?$/.test(text);
    if (!valid(start) || !valid(end)) return null;
    const first = start.length===4 ? start+"-01" : start;
    const last = end.length===4 ? end+"-12" : end;
    return first <= last ? [first,last] : null;
  }
  const mean = values => values.reduce((sum,v)=>sum+v,0)/values.length;
  function median(values) {
    const sorted = [...values].sort((a,b)=>a-b), middle = Math.floor(sorted.length/2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle-1]+sorted[middle])/2;
  }
  function statistic(kind, values, other=[]) {
    const indices = values.flatMap((v,i)=>Number.isFinite(v) && (kind!=="correlation" || Number.isFinite(other[i])) ? [i] : []);
    const a = indices.map(i=>values[i]), n = a.length;
    if (!n || (n < 2 && ["standard deviation","std dev","correlation"].includes(kind))) return {value:null,indices};
    const avg = mean(a);
    const variance = a.reduce((sum,v)=>sum+(v-avg)**2,0);
    let value;
    switch(kind) {
      case "correlation": {
        const b = indices.map(i=>other[i]), bMean = mean(b);
        const bVar = b.reduce((sum,v)=>sum+(v-bMean)**2,0);
        const cross = a.reduce((sum,v,i)=>sum+(v-avg)*(b[i]-bMean),0);
        value = variance && bVar ? Math.max(-1,Math.min(1,cross/Math.sqrt(variance*bVar))) : null;
        break;
      }
      case "standard deviation": case "std dev": value=Math.sqrt(variance/(n-1)); break;
      case "median": value=median(a); break;
      case "minimum": value=Math.min(...a); break;
      case "maximum": value=Math.max(...a); break;
      case "count": value=n; break;
      default: value=avg;
    }
    return {value,indices};
  }
  function fitTrend(values, type) {
    const degree = type==="cubic" ? 3 : type==="quadratic" ? 2 : 1;
    const logY = type==="exponential" || type==="power";
    const logX = type==="logarithmic" || type==="power";
    const points = values.flatMap((v,i)=>Number.isFinite(v) ? [{i,v}] : []);
    if (points.length <= degree || (logY && points.some(p=>p.v<=0))) return null;
    const first=points[0].i, last=points.at(-1).i;
    const rawX = i => logX ? Math.log(i-first+1) : i-first;
    const x = i => 2 * rawX(i)/rawX(last)-1;
    const bases=[];
    const y = points.map(p=>logY ? Math.log(p.v) : p.v);
    const dot = (a,b)=>a.reduce((sum,v,i)=>sum+v*b[i],0);
    // Orthogonalize the polynomial basis before fitting for numerical stability.
    for(let order=0; order<=degree; order++) {
      let basis = i => x(i)**order;
      let column = points.map(p=>basis(p.i));
      for(const previous of bases) {
        const projection=dot(column,previous.column), current=basis;
        basis=i=>current(i)-projection*previous.basis(i);
        column=points.map(p=>basis(p.i));
      }
      const length=Math.sqrt(dot(column,column));
      if(length < 1e-10) return null;
      const unscaled=basis;
      bases.push({basis:i=>unscaled(i)/length,column:column.map(v=>v/length)});
    }
    const coefficients=bases.map(base=>dot(base.column,y));
    return values.map((_,i)=>{
      if(i<first || i>last) return null;
      const fitted=bases.reduce((sum,base,j)=>sum+base.basis(i)*coefficients[j],0);
      const value=logY?Math.exp(fitted):fitted;
      return Number.isFinite(value)?value:null;
    });
  }
  function hpCycle(values, lambda) {
    const start=values.findIndex(Number.isFinite), end=values.findLastIndex(Number.isFinite);
    if (start<0 || values.filter(Number.isFinite).length<3) return [];
    const y=values.slice(start,end+1), n=y.length;
    const diagonal=y.map(v=>Number.isFinite(v)?1:0);
    const lower1=Array(n).fill(0), lower2=Array(n).fill(0);
    // Build W + lambda D'D, where D takes second differences and W masks missing data.
    for (let i=0;i<n-2;i++) {
      diagonal[i]+=lambda; diagonal[i+1]+=4*lambda; diagonal[i+2]+=lambda;
      lower1[i+1]-=2*lambda; lower1[i+2]-=2*lambda; lower2[i+2]+=lambda;
    }
    const d=[], a=[], b=[], trend=[];
    for (let i=0;i<n;i++) {
      b[i]=i>1?lower2[i]/d[i-2]:0;
      a[i]=i>0?(lower1[i]-(i>1?b[i]*a[i-1]:0))/d[i-1]:0;
      d[i]=Math.sqrt(diagonal[i]-a[i]**2-b[i]**2);
      trend[i]=((Number.isFinite(y[i])?y[i]:0)-(i>0?a[i]*trend[i-1]:0)-(i>1?b[i]*trend[i-2]:0))/d[i];
    }
    for (let i=n-1;i>=0;i--) {
      trend[i]=(trend[i]-(i+1<n?a[i+1]*trend[i+1]:0)-(i+2<n?b[i+2]*trend[i+2]:0))/d[i];
    }
    return values.map((v,i)=>Number.isFinite(v)?v-trend[i-start]:null);
  }
  function trailingCycle(values, length) {
    const first=values.findIndex(Number.isFinite);
    let sum=0,count=0;
    return values.map((value,i)=>{
      if (Number.isFinite(value)) {sum+=value;count++;}
      const expired=values[i-length];
      if (Number.isFinite(expired)) {sum-=expired;count--;}
      return i-first>=length-1 && count>=2 && Number.isFinite(value) ? value-sum/count : null;
    });
  }
  function transform(command, values, sample, other, dates) {
    const {kind,trend,window}=command;
    if (kind==="hpCycle") return hpCycle(sample,command.quarterly?1600:129600);
    if (kind==="trailingCycle") return trailingCycle(sample,command.years*(command.quarterly?4:12));
    const baseline=sample.filter(Number.isFinite);
    if (kind==="benchmark") {
      const level=mean(baseline);
      return baseline.length ? values.map(()=>level) : [];
    }
    if (kind==="trend" || kind==="detrend") {
      const fitted=fitTrend(sample,trend);
      if (!fitted) return [];
      return kind==="trend" ? fitted : values.map((v,i)=>Number.isFinite(v)&&Number.isFinite(fitted[i]) ? v-fitted[i] : null);
    }
    if (kind==="rebase") {
      const i=dates.findIndex((date,index)=>(!command.base || date.startsWith(command.base)) && Number.isFinite(sample[index]));
      const base=values[i];
      return Number.isFinite(base)&&base!==0 ? values.map(v=>Number.isFinite(v)?100*v/base:null) : [];
    }
    const avg=kind==="standardize" ? mean(baseline) : 0;
    const sd=kind==="standardize" ? statistic("standard deviation",sample).value : null;
    let smooth=null;
    return sample.map((v,i)=>{
      if (!Number.isFinite(v)) {smooth=null;return null;}
      const b=other?.[i];
      switch(kind) {
        case "log": return v>0?Math.log(v):null;
        case "standardize": return sd ? (v-avg)/sd : null;
        case "difference": return Number.isFinite(sample[i-1]) ? v-sample[i-1] : null;
        case "multiply": return Number.isFinite(b) ? v*b : null;
        case "divide": return Number.isFinite(b)&&b!==0 ? v/b : null;
        case "add": return Number.isFinite(b) ? v+b : null;
        case "subtract": return Number.isFinite(b) ? v-b : null;
        case "ema": {
          const alpha=2/(window+1);
          smooth=smooth===null?v:alpha*v+(1-alpha)*smooth;
          return smooth;
        }
        default: {
          const recent=sample.slice(Math.max(0,i-window+1),i+1);
          return recent.length===window && recent.every(Number.isFinite) ? (kind==="rollingMedian"?median(recent):mean(recent)) : null;
        }
      }
    });
  }
  return {examples,split,parse,seriesQuery,bounds,statistic,transform};
})();
if (typeof module !== "undefined") module.exports = ChartCommands;
