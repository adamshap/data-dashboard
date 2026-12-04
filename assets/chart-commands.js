/* Local command grammar and statistical calculations for the economic dashboards. */
const ChartCommands = (() => {
  const examples = [
    "Add SERIES", "Remove SERIES", "Show y/y SERIES", "Show SERIES against SERIES", "Show the last N years", "Show the last N months",
    "Show data since 2020", "Show dates from START to END", "Show me the series between START and END", "Show SERIES between START and END",
    "Set SERIES to year-over-year", "Change to monthly", "Make SERIES m/m",
    "Change the color to green", "I want the SERIES series green", "Show SERIES as bars", "Put SERIES on the right axis",
    "Show the average of SERIES between START and END", "Compare SERIES against its pre-pandemic average", "Show SERIES relative to its START–END average",
    "Add a linear trend for SERIES", "Add a quadratic trend for SERIES", "Add a cubic trend for SERIES",
    "Add an exponential trend for SERIES", "Add a logarithmic trend for SERIES", "Add a power trend for SERIES",
    "Add a 12-month moving average of SERIES", "Add a 4-quarter moving median of SERIES",
    "Add a 12-period exponential moving average of SERIES", "Rebase SERIES to 100 in 2019",
    "Take the log of SERIES", "Detrend SERIES", "Detrend SERIES using the HP filter",
    "HP filter the SERIES series", "Show the HP trend for SERIES with lambda 14400",
    "Plot the HP cycle of SERIES", "Smooth SERIES with a 5-year trailing average",
    "Detrend SERIES using the 5-year trailing average", "Detrend SERIES using the 10-year trailing average",
    "Standardize SERIES", "Difference SERIES",
    "Multiply SERIES by SERIES", "Divide SERIES by SERIES", "Add SERIES to SERIES", "Subtract SERIES from SERIES",
    "What is the correlation between SERIES and SERIES?",
    "What is the standard deviation of SERIES?", "What is the average of SERIES?",
    "What is the variance of SERIES?", "What is the interquartile range of SERIES?",
    "What is the 90th percentile of SERIES?", "What is the covariance between SERIES and SERIES?",
    "What is the median of SERIES?", "What is the minimum of SERIES?", "What is the maximum of SERIES?",
    "Remove a trend line for SERIES", "Clear analysis",
  ];
  const commandColors = {
    blue:"#174f7c", burgundy:"#8b4857", teal:"#669c99", ochre:"#a88340",
    violet:"#6974a0", purple:"#6974a0", green:"#447457", red:"#ad4a48",
    orange:"#b56f4d", gray:"#647783", grey:"#647783", black:"#243640",
  };
  const commandColor = name => Object.hasOwn(commandColors,name) ? commandColors[name] : undefined;
  const yearOverYear = "(?:y/y|yo/y|yoy|y[ -]o[ -]y|y over y|yr/yr|yr(?:[ -]over[ -]|[ -]on[ -])yr|year(?:[ -]over[ -]|[ -]on[ -])year|yearly|annual|12[ -]?(?:months?|mos?|m)|(?:1|one)[ -]year)(?: (?:percent )?(?:change|growth|rate|inflation)(?: rate)?)?";
  const monthly = "(?:monthly|month(?:[ -]over[ -]|[ -]on[ -])month|m/m|mom|m[ -]o[ -]m)";
  const ratePhrase = "(1-month annualized|3-month annualized|6-month annualized|monthly change|"+yearOverYear+"|"+monthly+"|levels?)";
  function split(text) {
    return text.split(/\s*(?:;|\n|\b(?:and then|then)\b|\band (?=(?:add|remove|show|set|put|make|change|i want|rebase|detrend|hp filter|smooth|multiply|divide|subtract|standardize|difference|take|clear)\b))\s*/i)
      .map(part => part.trim()).filter(Boolean);
  }
  function parse(input) {
    let text = input.trim().replace(/[.!?]+$/, "").replace(/\s+/g, " ").replace(/^what[’']s\b/i, "What is");
    let period, lambda;
    const window = /\s+(?:between|from) (\d{4}(?:-\d{2})?|[a-z]+ \d{4}) (?:and|to|through) (\d{4}(?:-\d{2})?|[a-z]+ \d{4})$/i;
    const smoothing = /\s+(?:with|using) (?:lambda|λ)\s*=?\s*(\d+(?:\.\d+)?(?:e[+-]?\d+)?)$/i;
    for (let i=0;i<2;i++) {
      const dates = !period && text.match(window);
      const hpLambda = lambda===undefined && text.match(smoothing);
      if (dates) {period=dates.slice(1);text=text.slice(0,dates.index);}
      else if (hpLambda) {lambda=Number(hpLambda[1]);text=text.slice(0,hpLambda.index);}
      else break;
    }
    if (/^clear (?:all )?(?:analysis|overlays)$/i.test(text)) return {action:"clear"};
    if (/^show (?:all|full) (?:history|data)$/i.test(text)) return {action:"range", years:"all"};
    if (period && /^show(?: me)? (?:the |selected )?(?:dates|data|history|series|chart)$/i.test(text)) return {action:"range", period};
    const patterns = [
      [/^show(?: me)? (?:the )?last (\d+(?:\.\d+)?) years?$/i, m=>({action:"range", years:String(Number(m[1]))})],
      [/^show(?: me)? (?:the )?last (\d+) months?$/i,m=>({action:"range",months:Number(m[1])})],
      [/^show(?: data| history| dates)? since (\d{4}(?:-\d{2})?|[a-z]+ \d{4})$/i,m=>({action:"range",since:m[1]})],
      [/^(?:show(?: me)?|plot|compare) (.+?) relative to (?:its |the )?(?:(pre[- ]pandemic|(\d{4}(?:-\d{2})?)\s*(?:[–—-]|to|through)\s*(\d{4}(?:-\d{2})?)) )?(?:average|mean)(?: level)?$/i,
        m=>({action:"overlay",kind:"relative",series:m[1],period:period || (m[3]?[m[3],m[4]]:m[2]?["2016","2019"]:undefined)})],
      [/^compare (.+?) (?:against|to|with|versus|vs\.?) (?:its |the )?(?:(2016[–-]2019|pre[- ]pandemic) )?(?:average|mean)(?: level)?$/i,
        m=>({action:"overlay",kind:"benchmark",series:m[1],period:period || (m[2] ? ["2016","2019"] : undefined)})],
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
      [/^(?:apply (?:the )?)?(?:HP|Hodrick[–-]Prescott) filter (?:to )?(.+)$/i,
        m=>({action:"overlay",kind:"hpTrend",series:m[1],lambda,period})],
      [/^(?:show|plot|add) (?:the )?(?:HP|Hodrick[–-]Prescott) (trend|cycle) (?:for|of) (.+)$/i,
        m=>({action:"overlay",kind:m[1].toLowerCase()==="trend"?"hpTrend":"hpCycle",series:m[2],lambda,period})],
      [/^smooth (.+?) (?:using|with) (?:the |an? )?(\d{1,2})[ -]year trailing (?:average|mean)$/i,
        m=>({action:"overlay",kind:"trailingTrend",years:Number(m[2]),series:m[1],period})],
      [/^detrend (.+?) (?:using|with) (?:the |an? )?(?:HP|Hodrick[–-]Prescott) filter$/i,
        m=>({action:"overlay",kind:"hpCycle",series:m[1],lambda,period})],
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
      [/^(?:(?:what is|show|calculate) )?(?:the )?(correlation|covariance) (?:between|of) (.+?) (?:and|with) (.+)$/i,
        m=>({action:"stat",kind:m[1].toLowerCase(),series:m[2],other:m[3],period})],
      [/^correlate (.+?) with (.+)$/i,m=>({action:"stat",kind:"correlation",series:m[1],other:m[2],period})],
      [/^how volatile is (.+)$/i,m=>({action:"stat",kind:"standard deviation",series:m[1],period})],
      [/^(?:(?:what is|calculate) )?(?:the )?(\d{1,3})(?:st|nd|rd|th) percentile (?:of|for) (.+)$/i,
        m=>({action:"stat",kind:"percentile",percentile:Number(m[1]),series:m[2],period})],
      [/^(?:(?:what is|calculate) )?(?:the )?(standard deviation|std dev|variance|interquartile range|average|mean|median|minimum|maximum|count) (?:of|for) (.+)$/i,
        m=>({action:"stat",kind:m[1].toLowerCase(),series:m[2],period})],
      [/^show (.+?) as (bars?|lines?)$/i,m=>({action:"style",series:m[1],type:m[2].toLowerCase().replace(/s$/,"")})],
      [/^put (.+?) on (?:the )?(left|right) axis$/i,m=>({action:"axis",series:m[1],side:m[2].toLowerCase()})],
      [/^(?:change|set|make) (?:the )?colou?r (?:to )?([a-z]+)$/i,
        m=>({action:"color",colorName:m[1].toLowerCase(),color:commandColor(m[1].toLowerCase())})],
      [/^(?:change|set) (?:the )?colou?r of (.+?) to ([a-z]+)$/i,
        m=>({action:"color",series:m[1],colorName:m[2].toLowerCase(),color:commandColor(m[2].toLowerCase())})],
      [new RegExp("^(?:change|set|make) (?:(?:all |the )?(?:selected )?series )?(?:to )?"+ratePhrase+"$", "i"),
        m=>({action:"rateAll",rate:rateToken(m[1])})],
      [new RegExp("^(?:set|make|change|i want) (.+?) (?:to (?:be )?)?"+ratePhrase+"$", "i"),
        m=>({action:"rate",series:m[1],rate:rateToken(m[2])})],
      [/^(?:i want|make|set|change) (.+?) (?:to (?:be )?)?([a-z]+)$/i,
        m=>Object.hasOwn(commandColors,m[2].toLowerCase())?
          {action:"color",series:m[1],colorName:m[2].toLowerCase(),color:commandColor(m[2].toLowerCase())}:null],
      [/^(add|remove) (?:series )?(.+)$/i,m=>({action:m[1].toLowerCase()==="add"?"select":"deselect",series:m[2]})],
    ];
    for (const [pattern, read] of patterns) {
      const match = text.match(pattern);
      if (match) {
        const command=read(match);
        return lambda!==undefined && !["hpTrend","hpCycle"].includes(command?.kind) ? null : command;
      }
    }
    const namedRange=text.match(/^show(?: me)? (.+)$/i);
    return namedRange ? {action:"range",series:namedRange[1],period} : null;
  }
  function rateToken(text) {
    if (new RegExp("^"+yearOverYear+"$","i").test(text)) return "year";
    if (new RegExp("^"+monthly+"$","i").test(text)) return "monthly";
    return ({"1-month annualized":"annualized","3-month annualized":"three","6-month annualized":"six",
      level:"level",levels:"level","monthly change":"change"})[text.toLowerCase()];
  }
  function seriesQuery(text="") {
    text=text.replace(/^the\s+/i,"").replace(/\s+series$/i,"");
    const prefix=text.match(new RegExp("^"+ratePhrase+"\\s+(.+)$","i"));
    if (prefix) return {name:prefix[2],rate:rateToken(prefix[1])};
    const suffix=text.match(new RegExp("^(.+?)\\s+\\(?"+ratePhrase+"\\)?$","i"));
    return suffix ? {name:suffix[1],rate:rateToken(suffix[2])} : {name:text};
  }
  function bounds([start,end]) {
    const parseDate = text => {
      if (/^\d{4}(?:-(?:0[1-9]|1[0-2]))?$/.test(text)) return text;
      const named=text.match(/^([a-z]+) (\d{4})$/i);
      if (!named) return null;
      const months=["january","february","march","april","may","june","july","august","september","october","november","december"];
      const word=named[1].toLowerCase();
      const index=months.findIndex(month=>month===word || month.slice(0,3)===word || (month==="september" && word==="sept"));
      return index<0 ? null : named[2]+"-"+String(index+1).padStart(2,"0");
    };
    start=parseDate(start);end=parseDate(end);
    if (!start || !end) return null;
    const first = start.length===4 ? start+"-01" : start;
    const last = end.length===4 ? end+"-12" : end;
    return first <= last ? [first,last] : null;
  }
  const mean = values => values.reduce((sum,v)=>sum+v,0)/values.length;
  function quantile(values, fraction) {
    const sorted=[...values].sort((a,b)=>a-b);
    const position=(sorted.length-1)*fraction, index=Math.floor(position);
    return sorted[index]+(position-index)*(sorted[Math.min(index+1,sorted.length-1)]-sorted[index]);
  }
  const median = values => quantile(values,.5);
  function statistic(kind, values, other=[], percentile) {
    const paired=kind==="correlation" || kind==="covariance";
    const indices = values.flatMap((v,i)=>Number.isFinite(v) && (!paired || Number.isFinite(other[i])) ? [i] : []);
    const a = indices.map(i=>values[i]), n = a.length;
    if (!n || (n < 2 && ["standard deviation","std dev","variance","correlation","covariance"].includes(kind))) return {value:null,indices};
    const avg = mean(a);
    const variance = a.reduce((sum,v)=>sum+(v-avg)**2,0);
    let value;
    switch(kind) {
      case "correlation": case "covariance": {
        const b = indices.map(i=>other[i]), bMean = mean(b);
        const bVar = b.reduce((sum,v)=>sum+(v-bMean)**2,0);
        const cross = a.reduce((sum,v,i)=>sum+(v-avg)*(b[i]-bMean),0);
        value = kind==="covariance" ? cross/(n-1) : variance && bVar ? Math.max(-1,Math.min(1,cross/Math.sqrt(variance*bVar))) : null;
        break;
      }
      case "standard deviation": case "std dev": value=Math.sqrt(variance/(n-1)); break;
      case "variance": value=variance/(n-1); break;
      case "percentile": value=quantile(a,percentile/100); break;
      case "interquartile range": value=quantile(a,.75)-quantile(a,.25); break;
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
  function hpFilter(values, lambda, cycle) {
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
    return values.map((v,i)=>Number.isFinite(v)?(cycle?v-trend[i-start]:trend[i-start]):null);
  }
  function trailingAverage(values, length, cycle) {
    const first=values.findIndex(Number.isFinite);
    let sum=0,count=0;
    return values.map((value,i)=>{
      if (Number.isFinite(value)) {sum+=value;count++;}
      const expired=values[i-length];
      if (Number.isFinite(expired)) {sum-=expired;count--;}
      return i-first>=length-1 && count>=2 && Number.isFinite(value) ? (cycle?value-sum/count:sum/count) : null;
    });
  }
  function transform(command, values, sample, other, dates) {
    const {kind,trend,window}=command;
    if (kind==="hpCycle" || kind==="hpTrend")
      return hpFilter(sample,command.lambda ?? (command.quarterly?1600:129600),kind==="hpCycle");
    if (kind==="trailingCycle" || kind==="trailingTrend")
      return trailingAverage(sample,command.years*(command.quarterly?4:12),kind==="trailingCycle");
    const baseline=sample.filter(Number.isFinite);
    if (kind==="benchmark" || kind==="relative") {
      if (!baseline.length) return [];
      const level=mean(baseline);
      return kind==="benchmark" ? values.map(()=>level) : values.map(v=>Number.isFinite(v)?v-level:null);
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
