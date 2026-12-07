/* Local command grammar and statistical calculations for the economic dashboards. */
const ChartCommands = (() => {
  const examples = [
    "Add SERIES", "Remove SERIES", "Remove the SERIES plot", "Take SERIES off the chart",
    "Remove the 2% target line", "Remove all series and show SERIES", "Remove all series and plot SERIES",
    "Show y/y SERIES", "Show SERIES against SERIES", "Show the last N years", "Show the last N months",
    "Show data since 2020", "Show dates from START to END", "Show me the series between START and END", "Show SERIES between START and END",
    "Set SERIES to year-over-year", "Change to monthly", "Make SERIES m/m",
    "Show me these series in m/m", "Show these series in 3m annualized", "Show these series in 6m annualized",
    "Change the color to green", "Change the color of the line to green", "Paint SERIES green",
    "Use blue for SERIES", "I want the SERIES series green", "Show SERIES as bars", "Put SERIES on the right axis",
    "Show the average of SERIES between START and END", "Compare SERIES against its pre-pandemic average", "Show SERIES relative to its START–END average", "Show SERIES relative to its 10-year trailing avg", "Show SERIES minus its 10-year trailing avg",
    "Add a linear trend for SERIES", "Add a quadratic trend for SERIES", "Add a cubic trend for SERIES",
    "Add an exponential trend for SERIES", "Add a logarithmic trend for SERIES", "Add a power trend for SERIES",
    "Add a 12-month moving average of SERIES", "Add a 4-quarter moving median of SERIES",
    "Add a 12-period exponential moving average of SERIES", "Rebase SERIES to 100 in 2019",
    "Show cumulative Dallas Fed inflation since January 2021",
    "Show the cumulative change of SERIES since START", "Normalize the series to START", "Normalize SERIES to START",
    "Take the log of SERIES", "Detrend SERIES", "Detrend SERIES using the HP filter",
    "HP filter the SERIES series", "Show the HP trend for SERIES with lambda 14400",
    "Plot the HP cycle of SERIES", "Smooth SERIES with a 5-year trailing average",
    "Detrend SERIES using the 5-year trailing average", "Detrend SERIES using the 10-year trailing average",
    "Standardize SERIES", "Difference SERIES",
    "Multiply SERIES by SERIES", "Divide SERIES by SERIES", "Add SERIES to SERIES", "Subtract SERIES from SERIES",
    "What is the correlation between SERIES and SERIES?", "What is the correlation between these two series?",
    "What is the standard deviation of SERIES?", "What is the average of SERIES?",
    "What is the variance of SERIES?", "What is the interquartile range of SERIES?",
    "What is the 90th percentile of SERIES?", "What is the covariance between SERIES and SERIES?",
    "What is the median of SERIES?", "What is the minimum of SERIES?", "What is the maximum of SERIES?",
    "Remove a trend line for SERIES", "Clear analysis",
    "Add recession bars", "Remove recession shading",
    "Add an event on DATE", "Put an event line at DATE", "Draw a vertical marker at DATE",
    "Remove event LABEL", "Clear events", "Shade from START to END and label it LABEL",
    "Filter SERIES using the HP filter", "Filter SERIES using a moving median",
    "Compare job openings and job seekers", "Show payroll gains as bars with a 3-month moving average",
    "Show headline and core PCE with a dashed 2% target line",
    "Show core goods, housing services, and supercore inflation year over year",
    "Show unemployment against the CBO natural rate",
    "Make the COVID shading dark blue", "Show GDP with quarterly annualized bars and a four-quarter line",
    "Plot core PCE with 1-month annualized bars and a 3-month annualized line",
    "Compare real spending in the 2007 and 2020 recessions",
    "Compare unemployment during the Great Recession and COVID, aligned at each peak",
    "Overlay real GDP around the 2001 and 2007 recession peaks",
    "Show the historical average of core PCE between 1990 and 2000",
    "End the historical average line at 2000", "Start the historical average line at 1995",
    "Move the event line to March 2020",
    "Make a line chart of SERIES", "Give me a bar chart of monthly core",
    "Put together a bar chart comparing SERIES and SERIES",
    "From START to END, draw a line chart of SERIES",
    "How do SERIES and SERIES compare over time?",
  ];
  const commandColors = {
    blue:"#174f7c", brown:"#855c4a", burgundy:"#8b4857", teal:"#669c99", ochre:"#a88340",
    violet:"#6974a0", purple:"#6974a0", green:"#447457", red:"#ad4a48",
    orange:"#b56f4d", pink:"#b65b83", navy:"#173861", gray:"#647783", grey:"#647783", black:"#243640",
  };
  const colorTone="(?:light(?:er)?|dark(?:er)?|pale(?:r)?|deep(?:er)?|soft(?:er)?|bright(?:er)?)";
  const colorStrength="(?:slightly|somewhat|a bit|a little|much|even)";
  function blendColor(from,to,weight) {
    const parts=color=>color.slice(1).match(/../g).map(channel=>parseInt(channel,16));
    const target=parts(to);
    return "#"+parts(from).map((channel,i)=>Math.round(channel+(target[i]-channel)*weight).toString(16).padStart(2,"0")).join("");
  }
  function commandColor(value) {
    const name=value.trim().toLowerCase().replace(/^(?:an? |the )?(?:colou?r )?/,"");
    if (Object.hasOwn(commandColors,name)) return commandColors[name];
    if (/^#[0-9a-f]{6}$/.test(name)) return name;
    if (/^#[0-9a-f]{3}$/.test(name)) return name.replace(/[0-9a-f]/g,digit=>digit+digit);
    const rgb=name.match(/^rgb\(\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*\)$/);
    if (rgb && rgb.slice(1).every(channel=>Number(channel)<=255))
      return "#"+rgb.slice(1).map(channel=>Number(channel).toString(16).padStart(2,"0")).join("");
    const shade=name.match(new RegExp("^(?:("+colorStrength+") )?("+colorTone+") (?:shade of )?(.+)$"));
    if (shade) {
      const base=commandColor(shade[3]);
      const weight=shade[1]==="much" ? .45 : shade[1] && shade[1]!=="even" ? .14 : .28;
      if (base) return blendColor(base,/^(?:dark|deep)/.test(shade[2]) ? "#000000" : "#ffffff",weight);
    }
    if (typeof Chart==="undefined") return;
    const hex=Chart.helpers?.color(/^[a-z ]+$/.test(name) ? name.replace(/ /g,"") : name)?.hexString?.()?.toLowerCase();
    if (/^#[0-9a-f]{3}(?:[0-9a-f]{3})?$/.test(hex)) return commandColor(hex);
  }
  const yearOverYear = "(?:(?:4|four)[ -]quarter(?:s)?|y/y|yo/y|yoy|y[ -]o[ -]y|y over y|yr/yr|yr(?:[ -]over[ -]|[ -]on[ -])yr|year(?:[ -]over[ -]|[ -]on[ -])year|yearly|annual|12[ -]?(?:months?|mos?|m)|(?:1|one)[ -]year)(?: (?:percent )?(?:change|growth|rate|inflation)(?: rate)?)?";
  const annualSuffix = "(?:ann\\.?|annualized|annualised|at an annual rate)";
  const monthUnit = "(?:months?|mos?\\.?|m)";
  const interval = number => "(?:"+number[0]+"|"+number[1]+")[ -]?"+monthUnit;
  const monthly = "(?:monthly|month(?:[ -]over[ -]|[ -]on[ -])month|m/m|mom|m[ -]o[ -]m|m over m|"+interval([1,"one"])+")(?: (?:rate|growth|change))?";
  const monthlyAnnualized = monthly+" "+annualSuffix+"|"+annualSuffix+"(?: "+monthly+")?|an annual rate";
  const annualizedHorizon = number => interval(number)+"(?: (?:growth|change|rate))?(?: "+annualSuffix+")?|"+annualSuffix+" "+interval(number);
  const rates = [
    ["year",yearOverYear],
    ["annualized",monthlyAnnualized],
    ["monthly",monthly],
    ["three",annualizedHorizon([3,"three"])+"|(?:q/q|quarterly|quarter[ -]over[ -]quarter) ann(?:ualized|ualised|\\.?)"],
    ["six",annualizedHorizon([6,"six"])],
    ["level","levels?"],
  ];
  const ratePhrase = "("+rates.map(([,pattern])=>"(?:"+pattern+")").join("|")+")";
  const showOpeners = [
    "show me", "show", "show us", "plot", "plot me", "plot us", "plot for me", "plot for us", "chart", "graph", "draw", "display", "view", "visualize", "visualise",
    "pull up", "bring up", "give me", "get me", "find me", "look at", "take a look at",
    "let me see", "let me look at", "let's look at", "let's see", "let's plot",
    "i want to see", "i want see", "i want to view", "i want view", "i want to look at", "i want to plot", "i want plot", "i want to get",
    "i would like to see", "i would like to view", "i would like to look at", "i would like to get",
    "i'd like to see", "i'd like to view", "i'd like to plot", "i'd like to look at", "i'd like to get",
    "i wanna see", "can i see", "could i see", "may i see", "could i get", "can i get",
    "make a chart of", "make a chart for", "create a chart of", "draw a chart of", "plot the history of",
    "show a chart of", "show me a chart of", "show a graph of", "show me a graph of", "give me a chart of",
    "can i see a chart of", "draw a graph of",
    "look up", "give me the history of", "how has",
    "put on the chart", "bring onto the screen", "draw the series for", "let's graph",
    "let's chart", "let's pull up", "let's track", "i need to see", "i need a chart of",
    "i'd like to graph", "i'd like to chart", "i would like to plot", "i want a chart of",
    "allow me to see", "let us plot", "show the trajectory of", "plot the evolution of",
    "show the path of", "plot the path of", "see the trend in", "show the movement in",
    "can we see", "can we plot", "could we chart", "could we look at",
    "pull up the history of", "chart the history of", "track", "show the data for",
    "put together a chart of", "give me a time series of", "show a time series of",
    "i'm looking for a chart of", "i am looking for a chart of", "i'm trying to see", "i want to visualize",
    "i'd love to see", "i'd like to look up", "i need to plot", "i need to look at",
    "could i look at", "could i have a look at", "can i take a look at", "could we pull up",
    "sketch", "graph for me", "put on screen", "bring up the chart for", "pull up the data for",
    "show how things evolved for", "chart the course of", "let's take a look at",
  ];
  const politeLead = "(?:(?:please|(?:can|could|would|will) you|kindly)\\s+)*";
  const chartFrame=new RegExp("^"+politeLead+
    "(?:(?:show(?: me| us)?|make(?: me)?|draw(?: me)?|create|build|produce|put together|generate|give me|chart|plot(?: for (?:me|us))?|display|render|prepare|get me|pull up|i want(?: to (?:see|view|get|look at))?|i need|i'd like(?: to (?:see|view|get))?|i would like(?: to (?:see|view|get))?|can we (?:get|see)|could we see|can i see|let me see|let's make)\\s+)?"+
    "(?:(?:a|an|the)\\s+)?(line|bar|column|time[ -]series)\\s+(?:chart|graph|plot)\\s+"+
    "(?:of|for|with|showing|comparing|displaying|plotting|tracking|covering|featuring|that shows|that plots|that compares|that tracks|that displays)(?=\\s|$)\\s*", "i");
  const firstRequestWord = new RegExp("^("+politeLead+")([a-z]+)(?=\\s|$)","i");
  const showLead = new RegExp("^"+politeLead+"(?:"+showOpeners
    .slice().sort((a,b)=>b.length-a.length).join("|")+")(?=\\s|$)\\s*", "i");
  const removalVerb="(?:remove|delete|drop|hide|erase|clear|unselect|deselect|unplot|omit|exclude|take (?:off|out)|get rid of|leave out)";
  const clearSeries = removalVerb+" (?:all|every)(?: (?:the|current|selected|plotted))? (?:series|selections)";
  const clearSeriesOnly = new RegExp("^"+clearSeries+"$","i");
  const replaceSeriesLead = new RegExp("^(?:(?:please|(?:can|could|would|will) you|kindly)\\s+)*"+clearSeries+
    "\\s+(?:and(?: then)?|then)\\s+","i");
  function replacementPrefix(text) {
    return text.match(replaceSeriesLead)?.[0] || "";
  }
  const recentCount = "(\\d+(?:\\.\\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)";
  const recentPeriod = recentCount+"\\s*(months?|mos?|m|quarters?|qtrs?|q|years?|yrs?|y)";
  const past = "(?:last|past|previous|most recent|trailing)";
  const recentSuffix = new RegExp(" (?:for |over |during |in )?(?:the )?"+past+" "+recentPeriod+"$","i");
  const recentOnly = new RegExp("^show (?:the )?"+past+" "+recentPeriod+"$","i");
  const recentFirst = new RegExp("^(?:show )?(?:the )?"+past+" "+recentPeriod+" (?:of|for) (.+)$","i");
  const countWords=["one","two","three","four","five","six","seven","eight","nine","ten","eleven","twelve"];
  const averageAliases = ["average","averages","avg","avgs","av","avs","ave","aves","avrg","avrgs","avge","avges","averg","avergs","aver","avers","mean","means"];
  const monthCount = (count, unit) => Math.round((Number(count) || (countWords.indexOf(count.toLowerCase())+1)) *
    (/^y/i.test(unit) ? 12 : /^q/i.test(unit) ? 3 : 1));
  const seriesContinuations = ["in y/y","in year-over-year","in m/m","in monthly terms","in 3m annualized",
    "in 6m annualized","as bars","as lines","as a line chart","as a bar chart","as a column chart",
    "over the past N months","for the last N years","between START and END","since START","through END",
    "against SERIES","alongside SERIES","along with SERIES","with SERIES","versus SERIES","relative to its START–END average"];
  const prePandemic = ["2016","2019"];
  const vocabulary = ("later please show plot display visualize graph compare compared against relative series average mean median annual monthly " +
    "shown percentile standard deviation covariance correlation variance filter overlay superimpose superpose layer detrend detrended detrending removed trailing smooth rebase " +
    "trend between through since year years month months quarter quarters period periods change remove clear divide multiply subtract " +
    "logarithmic exponential quadratic linear cubic right left axis green blue burgundy orange inflation").split(" ");
  const shorthand = {
    realitve:"relative",realtive:"relative",relaitve:"relative",
    serise:"series",sereis:"series",sreis:"series",serries:"series",
    ...Object.fromEntries(averageAliases.slice(2,-2).map(alias=>[alias,alias.endsWith("s")?"averages":"average"])),
    stddev:"standard deviation", stdev:"standard deviation",
    sdev:"standard deviation", sd:"standard deviation", corr:"correlation", cov:"covariance",
    pctile:"percentile", yr:"year", yrs:"years", mo:"month", mos:"months", qtr:"quarter", qtrs:"quarters",
    ann:"annualized", rel:"relative", prepan:"pre-pandemic",
    cylical:"cyclical", acyliclal:"acyclical", acycical:"acyclical", acylical:"acyclical",
    shwo:"show", agst:"against", agnst:"against", aganist:"against", agianst:"against",
    teh:"the", hte:"the", thhe:"the", tge:"the", thw:"the", tne:"the",
    comapr:"compare", compair:"compare", infaltoin:"inflation", infaltion:"inflation",
  };
  function distance(a, b) {
    const rows=Array.from({length:a.length+1},()=>Array(b.length+1).fill(0));
    for (let i=0;i<=a.length;i++) rows[i][0]=i;
    for (let j=0;j<=b.length;j++) rows[0][j]=j;
    for (let i=1;i<=a.length;i++) {
      for (let j=1;j<=b.length;j++) {
        rows[i][j]=Math.min(rows[i-1][j]+1, rows[i][j-1]+1, rows[i-1][j-1]+(a[i-1]===b[j-1]?0:1));
        if (i>1 && j>1 && a[i-1]===b[j-2] && a[i-2]===b[j-1]) rows[i][j]=Math.min(rows[i][j],rows[i-2][j-2]+1);
      }
    }
    return rows[a.length][b.length];
  }
  function correctRequestVerb(text) {
    return text.replace(firstRequestWord,(matched,polite,word)=>{
      const token=word.toLowerCase();
      const known={sho:"show",shw:"show",sow:"show",shwo:"show",hsow:"show",compair:"compare",comapr:"compare"}[token];
      if (known) return polite+known;
      if (token.length<4 || vocabulary.includes(token) || /^(?:slow|flow|glow|snow|shop|shot|shoe|shoo)$/.test(token)) return matched;
      const corrected=["show","compare"].find(verb=>Math.abs(token.length-verb.length)<=1 &&
        (token[0]===verb[0] || token.length===verb.length || token===verb.slice(1)) && distance(token,verb)===1);
      return corrected ? polite+corrected : matched;
    });
  }
  const indicatorTerms=[
    [/\bpersonal consumption expenditures\b/i,["PCE","consumer spending"]],
    [/\bgross domestic product\b/i,["GDP"]],
    [/\bgross domestic income\b/i,["GDI"]],
    [/\bconsumer price index\b/i,["CPI"]],
    [/\bproducer price index\b/i,["PPI"]],
    [/\bemployment cost index\b/i,["ECI"]],
    [/\baverage hourly earnings\b/i,["AHE","hourly pay"]],
    [/\baverage weekly earnings\b/i,["AWE","weekly pay"]],
    [/\blabor force participation rate\b/i,["LFPR","participation rate"]],
    [/\bemployment[ -–]population ratio\b/i,["EPOP","employment to population ratio"]],
    [/\btotal factor productivity\b/i,["TFP"]],
    [/\bunit labor costs?\b/i,["ULC"]],
    [/\bpersonal consumption expenditures\b/i,["PCE","consumer spending","household spending"]],
    [/\bcapital expenditures\b/i,["capex","capital spending"]],
    [/\bprivate nonresidential fixed investment\b/i,["business fixed investment","business investment"]],
    [/\bcurrent economic conditions\b/i,["current conditions"]],
    [/\bconsumer sentiment\b/i,["consumer confidence","household sentiment"]],
    [/\bjob openings\b/i,["vacancies","open jobs"]],
    [/\byear over year\b/i,["year-over-year","y/y"]],
    [/\bindustrial production\b/i,["IP","industrial output"]],
    [/\bunemployment rate\b/i,["jobless rate","unemployment"]],
    [/\bexcluding\b/i,["ex","without"]],
  ];
  function indicatorNameVariants(name) {
    const clean=name.replace(/\s*\((?:SA|NSA|CPI-adjusted|NAICS[^)]*)\)/gi,"").trim();
    const choices=new Set([clean]);
    for (const [pattern,replacements] of indicatorTerms) {
      if (pattern.test(clean)) for (const replacement of replacements) choices.add(clean.replace(pattern,replacement));
    }
    return [...choices].filter(choice=>choice && choice!==name);
  }
  const indicatorDimensions=[
    ["age",/^(?:age(?:s| groups?| bands?| brackets?| cohorts?)?|age demographics|different ages|younger and older workers)$/],
    ["sex",/^(?:sex(?:es)?|gender(?: groups?)?|male and female|men and women|women and men)$/],
    ["race",/^(?:race|ethnicity|race and ethnicity|racial groups?|ethnic groups?|racial and ethnic groups?)$/],
    ["demographics",/^(?:demographics?|demographic groups?)$/],
    ["industry",/^(?:industry|industries|sectors?|lines of business)$/],
    ["category",/^(?:categor(?:y|ies)|components?|types?|products?|groups?)$/],
    ["horizon",/^(?:horizons?|forecast horizons?|maturit(?:y|ies)|terms?|time horizons?)$/],
    ["source",/^(?:sources?|providers?|surveys?)$/],
    ["duration",/^(?:duration|weeks|time unemployed|length of unemployment)$/],
    ["education",/^(?:education(?: levels?)?|schooling|degree)$/],
    ["occupation",/^(?:occupations?|job types?)$/],
    ["region",/^(?:regions?|census divisions?|geography)$/],
    ["firm size",/^(?:firm size|business size|employer size|company size)$/],
    ["pay quartile",/^(?:pay quartiles?|wage quartiles?|earnings quartiles?)$/],
    ["job switching",/^(?:job switch(?:ing|ers?)|switchers and stayers|job tenure)$/],
    ["work schedule",/^(?:work schedule|full time and part time|full or part time|full time status)$/],
    ["worker type",/^(?:worker types?|employment types?)$/],
  ];
  function indicatorBreakdownKey(key) {
    const wording=key.replace(/^(?:(?:what is|what are|which are) )?(?:the )?(?:breakdown|split) (?:of|for) /,"")
      .replace(/^how (?:do|does|did|has|have) (.+?) (?:vary|varied|differ|differed|compare|compared) (?=by |across )/,"$1 ");
    const reverse=wording.match(/^(?:the )?(.+?) (?:breakdown|split) (?:of|for) (.+)$/);
    const forward=wording.match(/^(?:break down |split )?(.+?) (?:(?:broken down|breakdown|split|grouped|disaggregated) )?(?:by|across) (.+)$/);
    if (!reverse && !forward) return key;
    const [,subject,part]=reverse ? [null,reverse[2],reverse[1]] : forward;
    const dimension=indicatorDimensions.find(([,aliases])=>aliases.test(part))?.[0];
    return dimension ? subject.replace(/^the /,"")+" by "+dimension : key;
  }
  const chartBreakdownSubject="(?:(?:(?:this|that|these|those|the|my|our|current|existing|plotted|selected|displayed|same) )*(?:charts?|plots?|graphs?|series|data|indicators?|measures?|numbers)|it|this|that|them|these|those)";
  const chartSubjectOnly=new RegExp("^"+chartBreakdownSubject+"$","i");
  const chartBreakdownForward=new RegExp("^(?:(?:show|display|plot|split|group|break down|break|compare|disaggregate|give me|look at|see|how (?:does|do|would)|what (?:does|do)|lets (?:split|break down|compare)) )?(?:"+
    chartBreakdownSubject+"(?: (?:vary|differ|look|split|broken down|grouped|break down|down))? )?(?:by|across|for) (.+)$");
  const chartBreakdownReverse=new RegExp("^(?:(?:what is|what are|show|show me|give me|can i see) )?(?:the )?(.+?) (?:breakdown|split|comparison|groups) (?:for|of|on) "+chartBreakdownSubject+"$");
  function plottedBreakdownDimension(text) {
    if (!/\b(?:by|across|for|breakdown|split)\b/i.test(text)) return null;
    const key=normalize(text).toLowerCase().replace(/['’]/g,"").replace(/[^a-z0-9]+/g," ").trim()
      .replace(/ (?:please|thanks|thank you)$/,"");
    const part=(key.match(chartBreakdownForward) || key.match(chartBreakdownReverse))?.[1];
    return indicatorDimensions.find(([dimension,pattern])=>["age","sex","race","demographics","education","occupation","industry","region","firm size","pay quartile","job switching","work schedule","worker type"].includes(dimension) &&
      pattern.test(part?.replace(/^(?:the |different )/,"")))?.[0] || null;
  }
  const economySubject="(?:(?:the )?(?:(?:overall|broader|domestic|national|us|u s|usa|u s a|united states|american) )*"+
    "(?:economy|economic activity|economic growth|growth|economic output|economic conditions))";
  const economyQuestions=[
    new RegExp("^how (?:is|are|has|have) "+economySubject+"(?: (?:doing(?: overall)?|looking|performing|faring|holding up|held up|been doing|been performing|been faring|changed|tracking|shaping up))?$"),
    new RegExp("^(?:what is (?:the )?(?:state|condition|health|status|outlook) (?:of|for)|where (?:does|is)|what is (?:going on|happening) (?:with|in|to)) "+economySubject+"(?: (?:stand|at))?$"),
    new RegExp("^(?:what (?:shape|condition) is "+economySubject+" in|how (?:strong|weak|healthy) is "+economySubject+
      "|is "+economySubject+" (?:growing|improving|getting (?:better|worse)|picking up|slowing(?: down)?|shrinking|weakening|strengthening|accelerating|losing momentum))$"),
    /^(?:how (?:are things (?:going|looking)|are we (?:doing|faring)) economically|are we (?:growing|slowing down|growing or slowing down) economically)$/,
  ];
  const everydayTopics=[
    [/^how (?:is|are) (?:the )?(?:job market|jobs market|labor market|labour market|employment)(?: (?:doing|looking|holding up))?$/, "main job market indicators"],
    [/^(?:are (?:prices|consumer prices|costs) (?:rising|falling|going (?:up|down)|still going up)|how (?:fast|much) are (?:prices|consumer prices|costs) (?:rising|falling|going (?:up|down)|increasing))$/, "main inflation readings"],
    [/^(?:are (?:wages|pay|salaries) (?:rising|falling|going (?:up|down)|growing)|how (?:fast|much) are (?:wages|pay|salaries) (?:rising|falling|growing)|what is happening to (?:wages|pay|salaries))$/, "main wage indicators"],
    [/^(?:are (?:consumers|households|people|americans) spending (?:more|less)|how much are (?:consumers|households|people|americans) spending)$/, "consumer spending components"],
    [/^(?:are (?:businesses|companies|firms) investing (?:more|less)|how much are (?:businesses|companies|firms) investing)$/, "business capex"],
    [/^how (?:is|are) (?:the )?(?:housing market|homebuilding|residential construction)(?: (?:doing|looking|holding up))?$|^are (?:people|builders) building (?:more|fewer) (?:homes|houses)$/, "housing activity"],
    [/^(?:are (?:businesses|companies|employers|firms) (?:hiring|laying (?:people|workers) off)(?: (?:more|less))?|are (?:workers|people) quitting (?:more|less)|are people (?:losing|finding) (?:their )?jobs)$/, "labor flow rates"],
    [/^(?:how many (?:jobs|open positions|job openings) are (?:there|available)|are there (?:enough|many|more|fewer) (?:jobs|job openings))$/, "job openings measures"],
    [/^how long (?:are people (?:unemployed|out of work)|do people stay (?:unemployed|out of work))$/, "length of unemployment"],
    [/^how (?:are|do) (?:people|households|consumers|americans) feel(?:ing)? about (?:the )?economy$/, "household confidence"],
    [/^how (?:are|do) (?:businesses|companies|firms) feel(?:ing)? about (?:the )?economy$/, "business confidence"],
    [/^(?:are (?:factories|manufacturers) producing (?:more|less)|how (?:are|is) (?:factories|manufacturing) (?:doing|holding up))$/, "industrial output"],
  ];
  const supplySubject="(?:supply(?: side)?(?: of the economy| chains?(?: pressure| delays?| disruptions?| bottlenecks?| constraints?| problems?)?| conditions?| constraints?| bottlenecks?| shortages?| disruptions?| issues?| problems?| crunch)?|supplies|(?:material|product|goods) shortages?|shortages|(?:manufacturing |production )?(?:bottlenecks|constraints)|shipping(?: costs?| delays?| bottlenecks?| constraints?| disruptions?| problems?)?|shipments|freight(?: costs?| delays?| bottlenecks?)?)";
  const supplyDriver="(?:(?:the|a|an) )?(?:(?:negative|positive|adverse|recent|ongoing|new|constrained|limited|tight|tighter|easing|improving|higher|lower|global|domestic) )?(?:supply(?: side)? shocks?|"+supplySubject+")";
  const supplyOutcome="(?:the )?(?:(?:us|u s|american|overall) )?(?:economy|economic growth|growth|real activity|output|production|gdp|inflation|prices)";
  const pricePressure="(?:the )?(?:(?:today s|todays|current|recent|high|elevated|rising|higher|persistently high) )?(?:inflation|price pressures?|prices|price increases?|inflation surge|rise in prices)";
  const supplyAttribution="(?:because of|due to|coming from|driven by|caused by|explained by|attributed to|attributable to|tied to|from|linked to|the result of)";
  const supplyPriceLead="(?:(?:how much|to what extent) )?(?:are|is|were|was|have|has|do|does|did|could|can|will|would) ";
  const supplyPriceEffect="(?:increas(?:e|es|ed|ing)|decreas(?:e|es|ed|ing)|rais(?:e|es|ed|ing)|lower(?:s|ed|ing)?|"+
    "boost(?:s|ed|ing)?|lift(?:s|ed|ing)?|fuel(?:s|ed|ing)?|caus(?:e|es|ed|ing)|worsen(?:s|ed|ing)?|eas(?:e|es|ed|ing)|"+
    "reduc(?:e|es|ed|ing)|add(?:s|ed|ing)? to|driv(?:e|es|en|ing) up|push(?:es|ed|ing)? (?:up|down)|tak(?:e|es|en|ing) pressure off)";
  const supplyQuestions=[
    new RegExp("^(?:how (?:is|are)|what is (?:(?:happening|going on) (?:with|to)|causing|behind)|what about) (?:the )?"+supplySubject+
      "(?: (?:doing|looking|holding up|changing|evolving))?$"),
    new RegExp("^(?:(?:is|are|do|does|have|has) (?:the )?"+supplySubject+
      " (?:still )?(?:tight|tightening|constrained|restricted|backed up|delayed|easing|improving|worsening|rising|falling|going (?:up|down)|higher|lower|back to normal|getting (?:better|worse|tighter|looser|more constrained|less constrained)|getting in the way|(?:drive|driving|push up|pushing up|raise|raising|affect|affecting|contribute to|contributing to|keeping up) (?:prices|inflation)|(?:limit|limiting|hold back|holding back|affect|affecting|hurt|hurting) (?:production|output))|are there (?:any |still )?"+supplySubject+")$"),
    /^(?:is (?:the )?(?:economy|production|output|manufacturing) (?:still )?constrained by (?:supply|shipping(?: delays)?|(?:material )?shortages)|how constrained (?:is|are) (?:the )?(?:supply|shipping|supply chains?|production)|are (?:materials|goods|inputs) (?:still )?in short supply)$/,
    /^(?:is inflation (?:coming from|driven by|due to) (?:the )?supply(?: side| problems| constraints)?|how much (?:is supply (?:driving|affecting|contributing to) inflation|of inflation (?:is|comes) from (?:the )?supply(?: side| constraints)?))$/,
    new RegExp("^(?:(?:are|is|have|has|do|does|did|could|can|how (?:are|is|have|has|do|does|did)) "+supplyDriver+
      " (?:(?:still|really|already) )?(?:hit|hitting|hurt|hurting|affect|affected|affecting|weigh on|weighing on|slow|slowing|holding back|disrupt|disrupting|spill over into|spilling over into|drive|driving|raise|raising|push up|pushing up) "+supplyOutcome+")$"),
    new RegExp("^(?:what(?:s| is) the (?:effect|impact) of "+supplyDriver+" on "+supplyOutcome+
      "|(?:is|are|was|were) "+supplyOutcome+" (?:being )?(?:hit|hurt|slowed|affected|held back) by "+supplyDriver+")$"),
    new RegExp("^(?:(?:how much|how much of|what (?:share|part|portion|fraction|percentage) of) "+pricePressure+
      " (?:(?:is|are|was|were|can be) "+supplyAttribution+"|comes? from|stems? from) "+supplyDriver+")$"),
    new RegExp("^(?:(?:why|how much) )?(?:is|are|was|were) "+pricePressure+
      "(?: (?:so |still )?(?:high|higher|elevated|rising|up|sticky))? "+supplyAttribution+" "+supplyDriver+"$"),
    new RegExp("^(?:how much )?(?:has|have|did) "+pricePressure+" (?:risen|rise|increased|increase|gone up|go up) "+supplyAttribution+" "+supplyDriver+"$"),
    new RegExp("^(?:how much (?:do|does|did|is|are|has|have)|to what extent (?:do|does|did|is|are)) "+supplyDriver+
      " (?:drive|driven|driving|affect|affected|affecting|explain|explained|explaining|raise|raised|raising|push up|pushed up|pushing up|contribute to|contributing to|add to|adding to) "+pricePressure+"$"),
    new RegExp("^"+supplyPriceLead+supplyDriver+" (?:(?:still|really|already|currently) )?(?:be )?(?:"+supplyPriceEffect+" "+pricePressure+
      "|(?:mak(?:e|es|ing)|made|keep(?:s|ing)?|kept|leav(?:e|es|ing)|left) "+pricePressure+" (?:higher|high|lower|low|worse|elevated|sticky)"+
      "|(?:caus(?:e|es|ed|ing)|forc(?:e|es|ed|ing)) "+pricePressure+" to (?:rise|increase|go up|fall|decline|go down))$"),
    new RegExp("^(?:what role (?:do|does|did|are|is|has|have) "+supplyDriver+" (?:play|played|playing) in "+pricePressure+
      "|what (?:does|do) "+supplyDriver+" have to do with "+pricePressure+"|(?:can|could|do|does|did) "+supplyDriver+
      " explain why "+pricePressure+" (?:is|are|was|were|remain|remains) (?:still )?(?:high|higher|elevated|rising|low|lower|falling))$"),
  ];
  const jobSearchQuestions=[
    /^(?:(?:is it|has it|did it) (?:(?:getting|becoming|gotten|become|get|now|any|still) )*(?:hard(?:er)?|tough(?:er)?|more difficult|less easy|eas(?:y|ier))|how (?:hard|tough|difficult|easy) is it) to (?:find|get|land|secure) (?:a job|jobs|work|employment)$/,
    /^(?:is|has) (?:finding|getting|landing|looking for) (?:a job|jobs|work|employment) (?:(?:getting|becoming|gotten|become|now|still) )*(?:harder|tougher|more difficult|less easy|easier|hard|difficult)$/,
    /^(?:are|have) jobs (?:(?:getting|becoming|gotten|become|now) )*(?:harder|tougher|more difficult|less easy|easier) to (?:find|get|land)$/,
    /^(?:are|have) (?:people|workers|job seekers|the unemployed) (?:struggling to (?:find|get|land)|(?:having|had) (?:a (?:harder|tougher|easier) time|(?:more|less) trouble|more difficulty) (?:finding|getting|landing)) (?:a job|jobs|work)$/,
    /^(?:how (?:hard|tough|difficult|easy) is (?:finding|getting|landing) (?:a job|jobs|work)|are (?:jobs|job openings|open jobs) (?:getting|becoming) (?:scarce|scarcer|harder to come by)|how (?:hard|tough|difficult) is (?:the )?job search)$/,
  ];
  const expectationAudiences={
    "consumer inflation expectations":["consumers","households","people","americans","families","consumer","household"],
    "business inflation expectations":["businesses","firms","companies","employers","business","firm"],
    "market inflation expectations":["markets","investors","traders","bond traders","market","financial markets","financial market participants","bond market","market based","market implied"],
    "professional inflation forecasts":["professional forecasters","economists","forecasters","professional","professional forecasts"],
  };
  const expectationAudienceNames=new Map(Object.entries(expectationAudiences).flatMap(([topic,names])=>names.map(name=>[name,topic])));
  const expectationAudiencePattern="("+[...expectationAudienceNames.keys()].sort((a,b)=>b.length-a.length).join("|")+")";
  const expectationMeasure="(?:inflation expectations|price expectations|expected inflation|anticipated inflation|expected price growth|inflation forecasts?|inflation outlook|expectations(?: (?:for|of|about) (?:inflation|prices))?)";
  const expectationQuestionStart="(?:how (?:high|low|strong|elevated|firm|well anchored|far (?:above|below) target) (?:are|is|were|was)|where (?:are|is|were|was|do|does)|"+
    "what (?:is|are) (?:the )?(?:level|rate|range) of|"+
    "what (?:are|is|were|was|(?:is )?(?:happening|going on) (?:with|to))|how (?:are|is|have|has)|(?:are|is|have|has|did|do|does))";
  const expectationQuestionEnd="(?:headed|heading|going|looking|looking like|at|sit|stand|sitting|standing|holding up|changed|changing|"+
    "(?:still )?(?:anchored|well anchored|unanchored|high|low|elevated|stable|steady|rising|falling|increasing|decreasing|risen|fallen|increased|decreased|going (?:up or down|up|down)|moving (?:up|down|higher or lower|higher|lower)|picking up|coming down|ticking up|ticking down))";
  const generalExpectationQuestion=new RegExp("^"+expectationQuestionStart+" (?:the )?(?:"+expectationAudiencePattern+" )?"+expectationMeasure+
    "(?: "+expectationQuestionEnd+")?$");
  const expectationAudienceQuestions=[
    new RegExp("^(?:what|how much|where) (?:do|does|are|did) "+expectationAudiencePattern+
      " (?:currently )?(?:expect|expecting|forecast|forecasting|project|projecting|think|thinking|see|seeing|believe|believing|anticipate|anticipating|pricing in|price in) .*\\b(?:inflation|prices|price growth)\\b"),
    new RegExp("^(?:what|how much) (?:inflation|price growth|price increases) (?:do|does|are|did) "+expectationAudiencePattern+
      " (?:currently )?(?:expect|expecting|forecast|forecasting|project|projecting|anticipate|anticipating|price in|pricing in)(?: .*)?$"),
    new RegExp("^(?:are|do|does|did) "+expectationAudiencePattern+
      " (?:currently )?(?:expect|expecting|forecast|forecasting|anticipate|anticipating) (?:inflation|prices) (?:to )?(?:rise|fall|increase|decrease|go up|go down|stay high|stay low|come down|pick up)$"),
  ];
  const housingMarketSubject="(?:(?:the )?(?:(?:overall|current|national|domestic|us|u s|usa|american|united states) )*(?:(?:housing|home sales|residential (?:real estate|property)|real estate|property) market|market for (?:homes|housing)|housing))";
  const housingMarketQuestion=new RegExp("^(?:(?:how (?:is|was|has|did)|is|was|has|did) "+housingMarketSubject+
    "(?: (?:been )?(?:doing|performing|looking|trending|changing|evolving|holding up|developing|shaping up|faring|moving|improving|deteriorating|recovering|rebounding|slowing(?: down)?|cooling(?: off)?|heating up|picking up|softening|strengthening|weakening|getting stronger|getting weaker|getting better|getting worse|picking back up|turned around|cooled|slowed|improved|weakened|held up))?"+
    "|(?:what is (?:happening|going on|new)|what happened) (?:with|in|to) "+housingMarketSubject+
    "|what (?:does|did) "+housingMarketSubject+" look like"+
    "|what (?:do|does) (?:the )?(?:latest )?(?:data|numbers|figures) (?:say|show|tell us) about "+housingMarketSubject+
    "|(?:how (?:strong|weak|hot|cold|active|healthy|sluggish|resilient) is|what is the state of) "+housingMarketSubject+
    "|(?:give me (?:an overview|an update)|an overview|an update|look) (?:on|of|at|about) "+housingMarketSubject+
    "|(?:about )?"+housingMarketSubject+"(?: (?:activity|conditions|outlook|trends|overview|update|snapshot|indicators|data))?)$");
  const housingConstructionQuestion=/^(?:(?:are|were) (?:people|developers|builders|homebuilders|contractors) (?:building|starting|finishing|constructing) (?:more|fewer|less) (?:new )?(?:homes|houses|housing units)|(?:is|was) (?:homebuilding|home building|house building|residential construction|housing construction) (?:picking up|slowing(?: down)?|increasing|decreasing|cooling(?: off)?|heating up|accelerating|recovering|weakening|rebounding|improving)|how (?:busy are (?:homebuilders|builders)|much (?:new )?housing is being built))$/;
  const wageSubject="(?:(?:usual |full time |worker |employee )?(?:weekly (?:wages?|earnings?|pay|salar(?:y|ies))|wages?|earnings?|pay|salar(?:y|ies)))";
  const wageDistribution="(?:distribution|distributions|distrubution|spread|range|breakdown)";
  const wageRank="(?:percentiles?|percentils?|percentlie?s?|precentiles?|deciles?|quantiles?|quartiles?|percentile ranks?|pay brackets?|earnings brackets?|pay levels?)";
  const wageData="(?:data|data series|series|numbers|figures|stats|statistics|measures|indicators|readings|time series|history|trends)";
  const wageDistributionSubject="(?:(?:the )?"+wageDistribution+" (?:of|in|for|across) (?:the )?"+wageSubject+
    "|"+wageSubject+"(?: "+wageData+")? (?:by|across|for|at|split by|broken down by|grouped by) (?:the |different )?"+wageRank+
    "|"+wageSubject+" "+wageDistribution+"(?: (?:by|across) "+wageRank+")?"+
    "|"+wageSubject+" "+wageRank+
    "|"+wageRank+" (?:of|for|in|across) (?:the )?"+wageSubject+")";
  const wageDistributionQuestion=new RegExp("^(?:(?:what (?:does|did) (?:the )?"+wageDistributionSubject+" look like)"+
    "|(?:how (?:are|were) (?:the )?"+wageSubject+" (?:distributed|spread(?: out)?|split up|broken down))"+
    "|(?:how (?:do|did) (?:the )?"+wageSubject+" (?:vary|differ|compare) (?:by|across) (?:the |different )?"+wageRank+")"+
    "|(?:how (?:wide|large|big) is (?:the )?"+wageDistribution+" (?:of|in) "+wageSubject+")"+
    "|(?:(?:a |the )?(?:chart|graph|plot|breakdown|overview) (?:of|for|on) )?"+wageDistributionSubject+")$");
  const wageDataQuestion=new RegExp("^(?:(?:any |some |available )?"+wageData+" (?:about|on|for|of|related to|that track|that measure) (?:the )?)?"+
    wageSubject+"(?: (?:growth|changes?))?(?: "+wageData+")?$");
  const wageQuestionLead=/^(?:(?:can|could|would|will|may) (?:i|you|we) (?:see|get|have|find|access|show|provide|chart|plot|look at)|(?:do|did|don t) (?:you|we)(?: (?:have|track|cover|offer|publish|collect|include))?|(?:is|are) there|does (?:this|the) dashboard (?:have|track|cover|include)|i(?:d| would) like(?: to see)?|i (?:want|need)(?: to see)?|(?:show|tell|give|list|provide|plot|chart|graph|display|pull up|find|view|look up|let me see|what about|what data is there on|what data do you have on))(?= |$) *(?:(?:me|us) )?/;
  function topicQuestionText(text) {
    return text.toLowerCase().replace(/[’']/g,"").replace(/[^a-z0-9]+/g," ").trim();
  }
  const wageDistributionPlotLead=/^(?:show|plot|chart|graph|display|pull up|give me|let me see) /i;
  function wageQuestionTopic(text) {
    const subject=text.replace(wageQuestionLead,"")
      .replace(/^(?:which|what) (?=(?:wages?|earnings?|pay|salar(?:y|ies)|weekly) )/,"")
      .replace(/^(?:(?:any|some|the|available|latest|historical|u s|us|american) )+/,"")
      .replace(new RegExp("^"+wageData+" (?:on|about|for|of|related to) "),"")
      .replace(/^(?:the )?(?:u s|us|american|national) /,"")
      .replace(/ (?:are (?:there|available)|(?:do (?:you|we) have)|over time|historically|for workers)$/,"");
    if (wageDistributionQuestion.test(subject)) return "weekly earnings distribution";
    if (wageDataQuestion.test(subject)) return "main wage indicators";
  }
  function indicatorTopicKey(key,stripSuffix=true) {
    const plain=key
      .replace(/^(?:(?:please|kindly|(?:can|could|would|will) you(?: (?:please|kindly))?(?: (?:tell|show) (?:me|us))?|(?:id|we would|i would) like to know|(?:i|we) (?:want to know|was wondering|am curious|are curious)|tell me|show me|quick question|just wondering) )+/,"")
      .replace(/^(?:if|whether) /,"")
      .replace(/^hows /,"how is ").replace(/^whats /,"what is ")
      .replace(/^(?:it is|its) /,"is it ").replace(/^jobs are /,"are jobs ")
      .replace(/ (?:please|thanks|thank you|if you can|if possible)$/,"")
      .replace(/ (?:and )?(?:(?:can|could|would|will) (?:you|we) (?:show|make|draw|plot|graph|chart)(?: (?:me|us))?(?: (?:it|that|this|(?:a|the) chart))?|(?:id|i would) like (?:a chart|a graph|to see a chart|to see a graph))$/,"")
      .replace(/ (?:right now|as of (?:now|today)|these days|at (?:the moment|present|this point)|lately|recently|today|currently|now|this month|this quarter|over the past (?:few|several) months|in the latest (?:figures|data|numbers)|based on the latest (?:figures|data|numbers))$/,"");
    if (housingMarketQuestion.test(plain) || housingConstructionQuestion.test(plain)) return "housing market";
    const wages=wageQuestionTopic(plain);
    if (wages) return wages;
    if (supplyQuestions.some(pattern=>pattern.test(plain))) return "supply conditions";
    if (jobSearchQuestions.some(pattern=>pattern.test(plain))) return "job finding conditions";
    if (economyQuestions.some(pattern=>pattern.test(plain))) return "total activity";
    const everyday=everydayTopics.find(([pattern])=>pattern.test(plain));
    if (everyday) return everyday[1];
    const expectation=plain.match(generalExpectationQuestion);
    if (expectation) return expectationAudienceNames.get(expectation[1]) || "inflation expectations";
    for (const pattern of expectationAudienceQuestions) {
      const audience=plain.match(pattern)?.[1];
      if (audience) return expectationAudienceNames.get(audience);
    }
    const topic=key
      .replace(/^(?:(?:please|kindly|(?:can|could|would|will) you) )+/,"")
      .replace(/^(?:(?:what|which) (?:are |is )?|(?:list|find|display|give|show|tell|plot|view|graph|pull up|bring up) (?:me |us )?|(?:i am|im) (?:looking for|interested in) |(?:do you|does this dashboard) (?:have|track|cover) )/,"")
      .replace(/^(?:(?:the|some|any|all|available|relevant) )+/,"")
      .replace(/^(?:available )?(?:data series|data|series|indicators?|measures?|metrics?|stats|statistics|numbers|indexes|indices|gauges|readings)(?: (?:(?:do (?:you|we) have|are there|can i use) )?(?:of|for|on|about|related to)| (?:that |which )?(?:track|measure|capture|show|cover|gauge|reflect|describe|monitor|tell us about)) +/,"")
      .replace(/^(?:the |u s |us |usa |u s a |american |united states(?: of america)? )+/,"")
      .replace(/ (?:are available|do you have|do we have|can i use|are there|are on the dashboard)$/,"")
      .trim();
    if (housingMarketQuestion.test(topic)) return "housing market";
    if (/^(?:supply|supply constraints|supply side conditions)$/.test(topic)) return "supply conditions";
    if (/^(?:job finding|job search conditions)$/.test(topic)) return "job finding conditions";
    return stripSuffix ? topic.replace(/ (?:data series|data|series|indicators?|measures?|metrics?|stats|statistics|indexes|indices|gauges|readings)$/,"") : topic;
  }
  function createSeriesLookup(entries, groups, defaults) {
    const exact=new Map(), deletionIndex=new Map(), catalog=new Map(), reorderedIndex=new Map();
    const add=(map,key,id)=>{
      if (!key) return;
      if (!map.has(key)) map.set(key,new Set());
      map.get(key).add(id);
    };
    const signatures=word=>[word,...[...word].map((_,i)=>word.slice(0,i)+word.slice(i+1))];
    const numbers=word=>word.match(/\d+/g)?.join(" ") || "";
    for (const {item,keys} of entries) {
      catalog.set(item.id,item);
      for (const key of keys) add(exact,key,item.id);
    }
    for (const [key,id] of defaults) if (catalog.has(id)) exact.set(key,new Set([id]));
    const names=new Set([...exact.keys(),...groups.keys()]);
    const wordOrder=key=>key.split(" ").sort().join(" ");
    for (const key of names) if (key.includes(" ")) add(reorderedIndex,wordOrder(key),key);
    // Shared deletion signatures cover a missing, inserted, substituted or swapped letter.
    for (const key of names) if (key.length>=3) {
      for (const signature of signatures(key)) add(deletionIndex,signature,key);
    }
    const groupFor=key=>catalog.has(defaults.get(key)) ? undefined : groups.get(key);
    const idsFor=key=>groupFor(key) || exact.get(key) || [];
    const cache=new Map();
    function candidates(key) {
      const known=cache.get(key);
      if (known) return known;
      if (cache.size>=4096) cache.clear();
      const direct=groupFor(key) || exact.get(key);
      let result=direct ? {ids:[...direct],group:groupFor(key) ? key : undefined} : {};
      if (!direct && key) {
        const usable=alias=>numbers(alias)===numbers(key);
        const reordered=[...(reorderedIndex.get(wordOrder(key)) || [])].filter(usable);
        if (reordered.length) {
          const group=reordered.length===1 && groupFor(reordered[0]) ? reordered[0] : undefined;
          result={ids:[...new Set(reordered.flatMap(alias=>[...idsFor(alias)]))],group};
          cache.set(key,result);
          return result;
        }
        const nearby=new Set(signatures(key).flatMap(signature=>[...(deletionIndex.get(signature) || [])]));
        const closest=[...nearby].filter(alias=>usable(alias) && distance(key,alias)===1);
        if (closest.length) {
          const broad=closest.length===1 && groupFor(closest[0]);
          result=broad ? {ids:[...broad],group:closest[0]} :
            {ids:[...new Set(closest.flatMap(alias=>[...idsFor(alias)]))]};
        } else {
          const partial=[...exact].filter(([alias])=>(" "+alias+" ").includes(" "+key+" "));
          if (partial.length) result={ids:[...new Set(partial.flatMap(([,ids])=>[...ids]))]};
          else if (key.length>=8 && key.length<=160) {
            const edited=[...names].filter(alias=>Math.abs(alias.length-key.length)<=2 && usable(alias) &&
              distance(key,alias)===2);
            const broad=edited.length===1 && groupFor(edited[0]);
            result=broad ? {ids:[...broad],group:edited[0]} :
              {ids:[...new Set(edited.flatMap(alias=>[...idsFor(alias)]))]};
          }
        }
      }
      cache.set(key,result);
      return result;
    }
    return {candidates};
  }
  function againstToken(word) {
    const lower=word.toLowerCase();
    return lower==="against" || shorthand[lower]==="against" ||
      (lower.length>=6 && lower.length<=8 && distance("against",lower)===1);
  }
  const companionConnectors=["side by side with","compared against","compared with","compared to",
    "together with","along with","next to","paired with","paired against","side by side and",
    "on the same chart as","on the same plot as","on the same graph as",
    "in comparison with","in comparison to","juxtaposed with","stacked up against",
    "plotted against","shown alongside","side-by-side with","in the same chart as",
    "against","alongside","versus","vs.","vs","with","plus"];
  const companionPattern="(?:"+companionConnectors.map(value=>value.replace(".","\\.")).join("|")+")";
  const companionSeparator=new RegExp("\\s+"+companionPattern+"\\s+","i");
  const comparisonPattern=new RegExp("^(?:show(?: me)?|compare) (.+?) "+companionPattern+" (.+)$","i");
  const wantComparisonLead=new RegExp("^"+politeLead+"i want\\s+(?=.+? "+companionPattern+" )","i");
  const chartComparisonLead=new RegExp("^"+politeLead+"(?:(?:can|could|would|should) we )?(?:compare|contrast) (?:"+
    chartBreakdownSubject+" )?(?:to|"+companionPattern+") +","i");
  function chartComparisonOperand(text) {
    const corrected=correctRequestVerb(text);
    const lead=corrected.match(chartComparisonLead)?.[0];
    if (!lead) return null;
    const offset=lead.length+text.length-corrected.length;
    return [text.slice(0,offset),text.slice(offset)];
  }
  function comparisonOperand(text) {
    const current=chartComparisonOperand(text);
    if (current) return current;
    const view=viewOperand(text);
    const corrected=correctRequestVerb(text);
    const compared=corrected.match(new RegExp("^"+politeLead+"compare\\s+","i"))?.[0];
    const lead=view?.lead || (compared ? text.slice(0,compared.length+text.length-corrected.length) : "");
    if (!lead) return null;
    const operand=text.slice(lead.length);
    for (const candidate of operand.matchAll(new RegExp("\\s+("+companionPattern+"|[a-z]+\\.?)(?=\\s)","gi"))) {
      const connector=candidate[1].toLowerCase();
      const offset=candidate.index+candidate[0].length;
      if (companionConnectors.includes(connector) || againstToken(connector)) {
        const rest=operand.slice(offset);
        const right=rest.trimStart();
        return [lead+operand.slice(0,offset+rest.length-right.length),right];
      }
    }
    return null;
  }
  function isCumulativeWord(word) {
    const key=word.toLowerCase();
    return key==="cumulative" || (/^(?:cu|com)/.test(key) && Math.abs(key.length-10)<=2 && distance(key,"cumulative")<=2);
  }
  function informalLead(input) {
    return input.trim().replace(/^(?:pls|plz)\b\s*/i,"please ").replace(/^(can|could|would|will) u\b/i,"$1 you")
      .replace(/^(?:wat|wut|waht|wht)\b/i,"what")
      .replace(/^wha?t['\u2019]?s\b/i,"what is").replace(/^how['\u2019]?s\b/i,"how is")
      .replace(/^i(?:'d| would) like to (?!know\b|see\b|view\b|look\b|find out\b|hear\b|learn\b)/i,"");
  }
  function normalize(input) {
    const corrected=correctRequestVerb(informalLead(input).replace(/[.!?]+$/,"").replace(/\s+/g," ").replace(/[’‘ʼ]/g,"'"))
      .replace(/\b(\d{1,2})[ -]?(?:mo\.?|m) (?:ann\.?|annualized)\b/gi,"$1-month annualized")
      .replace(/\b(\d{1,3})[ -]?(?:yr|yrs)(?=\b)/gi,"$1-year")
      .replace(/^what'?s\b/i,"What is")
      .replace(/\b(?:growht|gorwth|groth|grwoth)\b/gi,"growth")
      .replace(/\bstd\.?\s*dev\b\.?/gi,"standard deviation")
      .replace(/\bpre[ -]?(?:covid(?:-19)?|([a-z]{6,10}))\b/gi,(phrase,word)=>
        !word || distance(word.toLowerCase(),"pandemic")<=2 ? "pre-pandemic" : phrase)
      .replace(/\bbefore (?:covid(?:-19)?|(?:the )?([a-z]{6,10}))\b/gi,(phrase,word)=>
        !word || distance(word.toLowerCase(),"pandemic")<=2 ? "pre-pandemic" : phrase)
      .replace(/\b(?:(\d{1,3})[ -]?)(m|y|q)\s+(?:ma|moving avg)\b/gi,(_,size,unit)=>
        size+"-"+({m:"month",y:"year",q:"quarter"})[unit.toLowerCase()]+" moving average")
      .replace(/(\[[a-z0-9_]+\])|\b([a-z]+)\b/gi,(token,id,word,offset,source)=>{
        if (id) return token;
        const lower=word.toLowerCase();
        if (isCumulativeWord(lower)) return "cumulative";
        if (Object.hasOwn(shorthand,lower)) {
          // Leave rate aliases such as yr/yr and yr-over-yr intact.
          if (lower==="yr" && (source[offset-1]==="/" || source[offset+token.length]==="/" ||
              source.slice(offset-6,offset).match(/(?:over|on)[ -]$/i) ||
              /^[ -](?:over|on)[ -]/i.test(source.slice(offset+token.length)))) return token;
          return shorthand[lower];
        }
        if (word.length<4 || vocabulary.includes(lower)) return token;
        if (againstToken(lower)) return "against";
        const matches=vocabulary.filter(candidate=>Math.abs(candidate.length-lower.length)<=1 &&
          candidate[0]===lower[0] && distance(lower,candidate)===1);
        return matches.length===1 ? matches[0] : token;
      });
    return corrected.replace(/^(?:please\s+|(?:could|can|would|will) you\s+|kindly\s+)+/i,"")
      .replace(/^how (?:has|have|did) (.+?) (?:change(?:d)?|evolve(?:d)?|move(?:d)?|behave(?:d)?|trend(?:ed)?)(?= |$)/i,"show $1")
      .replace(/^compare (?:the )?(?:paths?|trends?|trajectories|history|time series|evolution) of /i,"compare ")
      .replace(showLead, "show ")
      .replace(wantComparisonLead, "show ")
      .replace(/^(?:show(?: me)? )?how (?:far|much) (?:above|below) ((?:its |the )?.+? (?:average|mean)) is (.+)$/i,
        "show $2 relative to $1")
      .replace(/^(?:where is|what is) (?!(?:the )?(?:pearson )?(?:correlation|covariance)\b)(.+?) (?:relative to|against|versus|vs\.?) (.+?(?:average|mean)(?: .*)?)$/i,
        "show $1 relative to $2")
      .replace(/^(?:show(?: me)? )?how (?:far|high|low|much)\s+(?!apart\b)/i,"show ")
      .replace(/\b(?:is|sits|stands)\s+(?=(?:relative to|compared (?:with|to)|above|below|against|from)\b)/i,"")
      .replace(/\b(?:(?:compared (?:with|to))(?= (?:its |their |the )?(?:\d{2,4}|pre-pandemic|historical|(?:average|mean)\b(?=$| (?:level|between|from|over|during|for)\b)))|in relation to|with respect to|as a deviation from)\b/gi,"relative to")
      .replace(/^(?:what is |show (?:me )?)?(?:the )?(?:gap|difference|deviation) (?:of |for |between )?(.+?) (?:and|from|versus|vs\.?|against) (?=(?:its |the )?(?:pre-pandemic|\d{4}|average|mean)\b)/i,
        (whole,series,offset,source)=>dateOnlyRange.test(source.slice(offset+whole.length)) ? whole : "show "+series+" relative to ")
      .replace(/^(show(?: me)? .+?) (?:above|below|off|from) (?=(?:its |the )?(?:pre-pandemic|\d{4}|average|mean)\b.*\b(?:average|mean)\b|(?:its |the )?(?:average|mean)\b)/i,
        "$1 relative to ")
      .replace(/(relative to (?:its |the )?pre-pandemic)(?: levels?)?$/i,"$1 average")
      .replace(/[.!?]+$/,"");
  }
  function viewOperand(text) {
    const corrected=correctRequestVerb(text.replace(/[’‘ʼ]/g,"'"));
    const timed=leadingChartWindow(text);
    if (timed) {
      const view=viewOperand(timed.body);
      if (view) return {...view,lead:timed.prefix+view.lead};
    }
    const lead=(corrected.match(chartFrame) || corrected.match(showLead) || corrected.match(wantComparisonLead))?.[0];
    const offset=lead ? lead.length+text.length-corrected.length : 0;
    return lead ? {lead:text.slice(0,offset),operand:text.slice(offset)} : null;
  }
  const laborTopicLead=/^(?:(?:what|which) (?:are |is )?)?(?:(?:the|some|any) )?(?:(?:indicators?|measures?|metrics?|series|data|statistics|stats|proxies) (?:(?:of|for|on|about) )?(?:(?:that |which |to )?(?:measur(?:e|ing)|track(?:ing)?|captur(?:e|ing)|show(?:ing)?|describ(?:e|ing)|reflect(?:ing)?|indicat(?:e|ing)|tell(?:ing)? (?:me|us) about) )?|(?:measure|track|capture|show|describe|reflect|indicate)s? )?/i;
  const laborTopicTail=/ (?:indicators?|measures?|metrics?|series|data|statistics|stats|proxies)$/i;
  const laborTopics={
    "labor flows":/^(?:(?:(?:u s|us) )?(?:labor(?: market| force)?|employment|worker|job|workforce|job market|jobs market|jobs)(?: |$))?(?:gross |total )?flows?(?: (?:of workers|between labor market states))?$/,
    "jolts flows":/^jolts (?:labor |job |worker )?flows?$/,
    "labor flow rates":/^(?:(?:labor(?: market| force)?|worker|job|employment|jolts) )?flows? rates?$/,
    "labor flow counts":/^(?:(?:labor(?: market| force)?|worker|job|employment|jolts) )?flows? (?:counts?|levels?|numbers?)$/,
    "worker transitions":/^(?:(?:cps|household survey|labor(?: market| force)?) )?(?:worker transitions?|transitions?|flows? between (?:jobs|employment states)|cps flows?)$|^(?:cps|household survey) (?:labor )?flows?$/,
    "labor market tightness":/^(?:(?:(?:u s|us) )?(?:labor(?: market)?|job market|jobs market|employment|worker|workforce) )?tightness$|^how tight (?:is )?(?:the )?(?:labor|job|jobs) market(?: is)?$/,
    "labor market slack":/^(?:(?:labor(?: market)?|job market|employment) )?slack$/,
    "labor shortages":/^(?:(?:labor(?: market)?|worker|staffing|workforce) )?shortages?$/,
  };
  function laborTopic(input) {
    const phrase=(viewOperand(input)?.operand ?? input).toLowerCase().trim().replace(/labour/g,"labor")
      .replace(/[-–]/g," ").replace(/[,?.!]+$/,"").replace(/\s+/g," ")
      .replace(laborTopicLead,"").replace(/^the /,"").replace(/ please$/,"").replace(laborTopicTail,"")
      .replace(/\b(?:labro|laobr)\b/g,"labor").replace(/\b(?:tighness|tightnes|tigteness)\b/g,"tightness")
      .replace(/\b(?:flwos|folws)\b/g,"flows");
    return Object.keys(laborTopics).find(name=>laborTopics[name].test(phrase));
  }
  function laborTopicSuggestions(typed) {
    const view=viewOperand(typed);
    const operand=view?.operand ?? typed;
    const wrapper=operand.match(laborTopicLead)?.[0] || "";
    const partial=operand.slice(wrapper.length);
    if (partial.length<3) return [];
    const key=partial.toLowerCase().replace(/labour/g,"labor");
    const options=[...Object.keys(laborTopics),"labor market flows","labor force flows"];
    return options.filter(name=>name!==key && name.startsWith(key))
      .map(name=>(view?.lead || "")+wrapper+partial+name.slice(key.length));
  }
  const displayFormat = "(?:as(?: as)?|using|on|in) (?:an? )?(bars?|columns?|lines?)(?:[ -](?:chart|plot|graph))?";
  const styleSuffix = new RegExp("^(.+?) "+displayFormat+"$","i");
  const sharedStyleSuffix = new RegExp(",?\\s+(?:both|all) "+displayFormat+"$","i");
  const typeFor = value => /^line/i.test(value) ? "line" : "bar";
  function analyzeStyle(operand) {
    const styled=operand.match(styleSuffix);
    return styled ? {name:styled[1],type:typeFor(styled[2])} : {name:operand};
  }
  function comparisonCommand(match,period) {
    const shared=match[2].match(sharedStyleSuffix);
    const first=analyzeStyle(match[1]);
    const second=analyzeStyle(shared ? match[2].slice(0,shared.index) : match[2]);
    const fallback=shared ? typeFor(shared[1]) : undefined;
    const rightRate=seriesQuery(second.name).rate;
    const sharedRate=second.type && rightRate && !first.type && !seriesQuery(first.name).rate ? rightRate : undefined;
    const types=[first.type || fallback || (sharedRate && second.type),second.type || fallback];
    return {action:"compare",series:first.name,other:second.name,period,
      ...(sharedRate ? {rate:sharedRate} : {}),...(types.some(Boolean) ? {types} : {})};
  }
  const selectedSeries = "(?:(?:(?:all (?:of )?)?(?:these|those|the|my|our|currently selected|currently plotted|selected|plotted|current) )?(?:(two|three|four|five|2|3|4|5|both) )?series|(?:all of )?them|both|all selected)";
  const averageRelation = "(?:against|versus|vs\\.?|alongside|overlaid with|with)";
  const selectedAverageLead = new RegExp("^(?:(?:show|compare) )?"+selectedSeries+" "+averageRelation+" ","i");
  const gapWords = ["gap","difference","spread","differential","wedge","divergence","delta","distance"];
  const plottedPair = "(?:the two|these two|those two|the 2|these 2|both|the selected|the plotted|the current|the|these|those) (?:series|lines)|them|the two|the pair";
  const pairReference="(?:"+plottedPair+"|"+selectedSeries+"|(?:the |this )?(?:plotted |selected |current )?pair)";
  const plottedStatistic=new RegExp("^(?:(?:what is|show|calculate|compute|find) )?(?:the )?(?:(?:pearson )?(correlation|covariance)(?: (?:between|of|for|across|among|on) "+pairReference+")?|(?:how correlated are|correlate) "+pairReference+")$","i");
  const selectedGap = new RegExp("^(?:(?:show|what is|calculate|compute|find) )?(?:the )?(?:(?:"
    +gapWords.join("|")+")(?: (?:between|of|for|across|in) (?:"+plottedPair+"))?|how far apart (?:are )?(?:"+plottedPair+")|subtract (?:the )?second (?:series |line )?from (?:the )?first(?: series| line)?)$","i");
  const namedGap = new RegExp("^(?:(?:show|what is|calculate|compute|find) )?(?:the )?(?:"+gapWords.join("|")+
    ") between (.+?) (?:and|versus|vs\\.?|minus) (.+)$","i");
  const reverseGap = new RegExp("^(?:flip|reverse|swap|invert|switch|change the sign of|negate) (?:the |this |that )?(?:"+gapWords.join("|")+
    ")(?: (?:sign|order|around))?$|^(?:swap|reverse|switch) the order (?:of|in) (?:the )?(?:"+gapWords.join("|")+")$","i");
  const michiganSource=/^(?:the )?(?:(?:university of|u(?:\.? of)?\.?|u of) )?michigan(?:['’]s)?\s+/i;
  function michiganHorizon(text) {
    const horizon=text.replace(michiganSource,"").toLowerCase()
      .replace(/[–—]/g,"-").replace(/(?:inflation )?(?:expectations|ahead)$/,"").trim();
    if (/^(?:one|1)[ -]?(?:y|yr|year)s?$/.test(horizon)) return "exp_mich_1";
    if (/^(?:five|5)(?:\s*(?:to|-)\s*(?:ten|10))?[ -]?(?:y|yr|year)s?$/.test(horizon)) return "exp_mich_5_10";
  }
  const treasuryBreakeven=/\bbreak[ -]?evens?\b/i;
  function treasuryBreakevenHorizon(text) {
    const name=text.toLowerCase().replace(/[–—]/g,"-")
      .replace(/\b(?:the|treasury|break[ -]?evens?|inflation|rates?)\b/g," ").replace(/\s+/g," ").trim();
    const match=name.match(/^(1|5|10|one|five|ten)[ -]?(?:y|yr|yrs|year|years)$/);
    if (match) return ({one:1,five:5,ten:10})[match[1]] || Number(match[1]);
  }
  function namedGapCommand(match,period) {
    const [,left,right]=match;
    if (treasuryBreakeven.test(left) || treasuryBreakeven.test(right)) {
      const pair=[left,right].map(treasuryBreakevenHorizon);
      if (pair.every(Boolean)) return {action:"namedGap",series:"[exp_market_"+pair[0]+"]",other:"[exp_market_"+pair[1]+"]",period};
    }
    const first=michiganHorizon(left),second=michiganHorizon(right);
    if (first && second && (michiganSource.test(left) || michiganSource.test(right)))
      return {action:"namedGap",series:"["+first+"]",other:"["+second+"]",period};
    return {action:"namedGap",series:left,other:right,period};
  }
  function selectedGapSuggestions(text,hasGap=false) {
    const view=viewOperand(text);
    const prefix=view?.lead || "";
    const operand=view?.operand ?? text;
    if (!operand.trim()) return [];
    const matches=gapWords.flatMap(word=>[word+" between the two series","the "+word+" between the two series",
      word+" between them","the "+word+" between them","the "+word+" between Michigan's 5yr and 1yr"]);
    if (hasGap) matches.unshift(...["gap","the gap"].flatMap(name=>[
      name+" relative to its START–END average",name+" with its START–END average",name+" with its pre-pandemic average",
    ]));
    const named=operand.match(/^((?:the )?\w+ between (.+?) (?:and|versus|vs\.?)\s+)(.*)$/i);
    if (named && treasuryBreakeven.test(named[2])) {
      const left=treasuryBreakevenHorizon(named[2]);
      if (left) matches.unshift(...[1,5,10].filter(year=>year!==left)
        .flatMap(year=>[year+"yr breakeven",year+"-year breakeven"]).map(name=>named[1]+name));
    }
    if (named && michiganSource.test(named[2])) {
      const horizon=michiganHorizon(named[2]);
      if (horizon) {
        const other=horizon==="exp_mich_1" ? "5" : "1";
        matches.unshift(...[other+"yr",other+" yr",other+"-year",other+" year"].map(term=>named[1]+term));
      }
    }
    return matches.filter(choice=>choice.toLowerCase().replace(/’/g,"'").startsWith(operand.toLowerCase().replace(/’/g,"'")))
      .map(choice=>prefix+operand+choice.slice(operand.length));
  }
  function selectedAverages(text,period) {
    if (/^(?:(?:show|add|compare with|compare against) )?(?:the )?(?:historical|historic|full[- ]history|long[- ]run) (?:averages?|means?)\.?$/i.test(text))
      return {action:"selectedAverages",size:undefined,period};
    const lead=text.match(selectedAverageLead);
    if (!lead) return null;
    const subject=text.slice(lead[0].length).replace(/^(?:each series'?|their own|their|the) /i,"").replace(/\.$/,"");
    const goal=subject.match(/^(?:(.+?) )?(?:averages?|means?)$/i);
    if (!goal) return null;
    const reference=goal[1];
    const dates=reference?.match(/^(\d{4}(?:-\d{2})?|\d{2}|[a-z]+ \d{4})\s*(?:[–—-]|to|through)\s*(\d{4}(?:-\d{2})?|\d{2}|[a-z]+ \d{4})$/i);
    if (reference && !dates && !/^(?:historical|historic|long run|long-run|full history|full-history|pre-pandemic)$/i.test(reference))
      return null;
    const count=lead[1]?.toLowerCase();
    const size=count ? (count==="both" ? 2 : Number(count) || countWords.indexOf(count)+1) : undefined;
    return {action:"selectedAverages",size,period:dates ? dates.slice(1) : reference==="pre-pandemic" ? prePandemic : period};
  }
  function selectedAverageSuggestions(text) {
    const view=viewOperand(text);
    const lead=(view?.operand ?? text).match(new RegExp("^(?:compare )?"+selectedSeries+" "+averageRelation+" ","i"));
    const prefix=view?.lead || "";
    const raw=view?.operand ?? text;
    if (!lead) {
      if (!view) return /^hist/i.test(raw) && "historical averages".startsWith(raw.toLowerCase()) ? ["historical averages"] : [];
      const selections=["these series","these two series","these three series","these four series","these five series","selected series","them"];
      return ["historical averages",...selections.flatMap(series=>[series+" against their historical averages",series+" against their START–END averages"])]
        .map(choice=>prefix+choice).filter(choice=>choice.toLowerCase().startsWith(text.toLowerCase()));
    }
    const base=prefix+lead[0];
    const rest=raw.slice(lead[0].length);
    const partialDate=rest.match(/^((?:their |the )?(?:\d{2,4})\s*[–—-]\s*(?:\d{2,4}) )/);
    const choices=partialDate ? averageAliases.map(alias=>partialDate[1]+alias) :
      ["their historical averages","historical averages","their full-history averages","their pre-pandemic averages",
        "their START–END averages","their averages between START and END"];
    return choices.map(choice=>base+choice).filter(choice=>choice.toLowerCase().startsWith(text.toLowerCase()));
  }
  function allowedRateOption(option,available) {
    const request=option.match(/^in (.+?)(?: terms| basis)?$/i);
    return !request || available==null || available.includes(rateToken(request[1]));
  }
  function seriesRequestSuggestions(text, hasSeries, companion=false, ratesFor) {
    const view=viewOperand(text);
    if (!view) {
      const prefix=text.replace(/[’‘ʼ]/g,"'").toLowerCase();
      return prefix ? showOpeners.filter(lead=>lead.startsWith(prefix))
        .map(lead=>text+lead.slice(text.length)+" SERIES") : [];
    }
    const {lead,operand}=view;
    const pceSuggestions=["core and headline PCE","headline and core PCE"]
      .filter(choice=>operand.length>=3 && choice.startsWith(operand.toLowerCase())).map(choice=>lead+choice);
    const windows=operand.match(/^(.*?) ((?:for |over |during |in )?(?:the )?(?:last|past|previous|most recent|trailing) \d+(?:\.\d+)?)(?: (.*))?$/i);
    if (windows && hasSeries(windows[1])) return ["months","quarters","years"]
      .map(unit=>lead+windows[1]+" "+windows[2]+" "+unit)
      .filter(choice=>choice.toLowerCase().startsWith(text.toLowerCase()));
    const endings=new Set(pceSuggestions);
    const words=operand.trimEnd().split(" ");
    // Find the longest name that actually exists on the current dashboard.
    for (let i=words.length;i>0;i--) {
      const name=words.slice(0,i).join(" ");
      const styled=analyzeStyle(name);
      const operand=styled.name.replace(/,$/,"");
      if (!hasSeries(operand)) continue;
      const hasRate=Boolean(seriesQuery(operand).rate);
      const available=ratesFor?.(operand);
      const options=companion ? [...seriesContinuations,"both as bars","both as lines"]
        : seriesContinuations;
      for (const option of options) {
        if ((hasRate && option.startsWith("in ")) || (styled.type && /\bas /.test(option)) || !allowedRateOption(option,available)) continue;
        const choice=lead+name+" "+option;
        if (choice.toLowerCase().startsWith(text.toLowerCase())) endings.add(choice);
      }
      if (endings.size) break;
    }
    return [...endings];
  }
  function suggest(input) {
    const words=normalize(input).toLowerCase().match(/[a-z0-9]+/g) || [];
    const informative=words.filter(word=>!["what","is","the","a","of","for","to","its","me","and","from"].includes(word));
    if (!informative.length) return examples.slice(0,3);
    return examples.map(example=>{
      const target=example.toLowerCase().match(/[a-z0-9]+/g);
      const score=informative.reduce((sum,word)=>{
        if (target.includes(word)) return sum+2;
        if (word.length>=3 && target.some(token=>token.startsWith(word))) return sum+1;
        if (word.length>=4 && target.some(token=>Math.abs(word.length-token.length)<=1 && distance(word,token)===1)) return sum+1;
        return sum;
      },0);
      return {example,score:score-.012*target.length};
    }).sort((a,b)=>b.score-a.score).slice(0,3).map(item=>item.example);
  }
  function split(text) {
    const stack=!/;\n/.test(text) && stackOrderRequest(normalize(text));
    if (["list","positions"].includes(stack?.operation) && !/\bthen (?:show|plot|add|include|overlay|remove|change|set|make|switch|reorder|reverse|filter|detrend)\b/i.test(text))
      return [text.trim()];
    const parts=text.split(/\s*(?:;|\n|\b(?:and then|then)\b|\band (?=(?:add|remove|show|set|put|place|insert|mark|annotate|pin|flag|highlight|create|drop|draw|make|change|i want|rebase|normalize|normalise|detrend|hp filter|smooth|multiply|divide|subtract|standardize|difference|take|clear|over ?lay|super ?impose|superpose|layer|end|stop|shorten|trim|truncate|extend|clip|cap|start|begin|move|shift)\b))(?=(?:[^"]*"[^"]*")*[^"]*$)\s*/i)
      .map(part => part.trim()).filter(Boolean);
    const requests=[];
    for (const part of parts) {
      const prior=normalize(requests.at(-1) || "");
      if ((viewOperand(part) && clearSeriesOnly.test(prior)) ||
          (!repeatReplacement(prior) && repeatReplacement(prior+" and "+normalize(part))))
        requests[requests.length-1]+=" and "+part;
      else requests.push(part);
    }
    return requests;
  }
  const filterOptions=[
    "the HP filter", "the HP cycle", "a moving average", "a centered moving average",
    "an exponential moving average", "a moving median", "a Gaussian filter", "the Baxter–King band-pass filter",
  ];
  function parseFilter(method) {
    const text=method.replace(/^(?:the |an? )/i,"").toLowerCase();
    if (/^(?:hp|hodrick[–-]prescott)(?: filter| trend)?$/.test(text)) return {kind:"hpTrend"};
    if (/^(?:hp|hodrick[–-]prescott) cycle$/.test(text)) return {kind:"hpCycle"};
    if (/^(?:(?:baxter[–-]king|bk)(?: band[ -]pass)?|band[ -]pass)(?: filter)?$/.test(text)) return {kind:"bandpass"};
    const match=text.match(/^(?:(\d+)[ -]?(month|quarter|year|period)s? )?(?:(simple|trailing|centered|centred|exponential) )?(moving average|moving median|gaussian)(?: filter)?$/);
    if (!match) return null;
    const [,size,frequency="period",shape,methodName]=match;
    const kind=methodName==="gaussian" ? "gaussian" : methodName==="moving median" ? "rollingMedian"
      : shape==="exponential" ? "ema" : ["centered","centred"].includes(shape) ? "centered" : "rolling";
    return {kind,frequency,window:Number(size || (kind==="gaussian"?2:kind==="centered"?5:12))};
  }
  const dateRangePattern=/^([^;]+?) (?:and|to|through|thru|until|up to) (.+)$/i;
  function shadePeriod(text) {
    const clean=text.trim().replace(/\b(?:the )?(?:year|start of|end of) (?=\d{4}\b)/gi,"");
    const range=clean.match(dateRangePattern) || clean.match(new RegExp("^"+rangeDate+"\\s*[–—-]\\s*"+rangeDate+"$","i"));
    const endpoints=(range ? range.slice(1) : [clean,clean]).map(dateOnlyEndpoint);
    return endpoints.every(Boolean) ? bounds(endpoints) : null;
  }
  const shadeColors={...commandColors,yellow:"#b58a24",pink:"#b65b83",navy:"#173861",
    "sky blue":"#6fa4c8",brown:"#855c4a",gold:"#c39937",beige:"#c9b590",cream:"#e7d9ae",
    coral:"#d2796d",cyan:"#399eb1",lavender:"#a196c2",olive:"#7c834e",maroon:"#803c50",
    indigo:"#504f80",mint:"#87b6a4",magenta:"#a85092",salmon:"#d68677"};
  const shadeTones={light:"light",lightly:"light",pale:"light",soft:"light",subtle:"light",faint:"light",
    dark:"dark",darkly:"dark",deep:"dark",strong:"dark"};
  const shadeNames=Object.keys(shadeColors).sort((a,b)=>b.length-a.length).join("|");
  const shadeColorName="(?:"+shadeNames+"|#[a-f0-9]{6}|#[a-f0-9]{3}|[a-z]+)";
  const shadeToneWord="(?:"+Object.keys(shadeTones).join("|")+")";
  const shadeColorWords="(?:"+shadeToneWord+"(?: "+shadeColorName+")?|"+shadeColorName+")";
  const shadeDateIntro="(?:from|between|across|over|during|for|covering|in)";
  const shadeColorIntroducer="(?:in|as|using|with)";
  const shadeAreaTerm="(?:area|region|range|period|time window|time period|window|interval|span|band|dates?|months?|years?|section|background)";
  const shadeVerb="(?:shade|highlight|mark|color|colour|fill(?: in)?|tint)";
  const shadeNoun="(?:shading|highlight(?:ing)?|(?:shaded|highlighted|colored|coloured) "+shadeAreaTerm+"|band|background)";
  const shadePlacement="(?:put(?: in| on)?|add(?: in)?|insert|place|draw|create|apply|include|overlay|show|give me|make|i (?:want|would like)(?: to (?:add|put in|see))?)";
  const shadePlacementStart="(?:"+shadePlacement+")(?: (?:some|an?|the))?";
  const shadeArea="(?: (?:(?:the|a|this) )?"+shadeAreaTerm+")?";
  const shadeDirect=new RegExp("^(?:"+shadePlacementStart+" (?:(?<frontColor>"+shadeColorWords+") )?"+shadeNoun+
    "|"+shadeVerb+shadeArea+")(?= |$)","i");
  const shadeAnchor=new RegExp("^("+shadeDateIntro+") +","i");
  const shadeColorPattern=new RegExp(" "+shadeColorIntroducer+" (?:(?:the colou?r|an?) )?("+shadeColorWords+
    ")(?: shading)?(?= "+shadeDateIntro+" |$)","gi");
  function shadeStyleFor(value) {
    if (!value) return null;
    const phrase=value.toLowerCase();
    const tone=phrase.split(" ")[0];
    const shadeTone=shadeTones[tone];
    const name=shadeTone ? phrase.slice(tone.length).trimStart() : phrase;
    const chartColor=typeof Chart!=="undefined" && Chart.helpers?.color(name);
    let color=shadeColors[name] || (/^#[0-9a-f]{3}(?:[0-9a-f]{3})?$/.test(name) ? name : chartColor?.hexString?.());
    if (!shadeTone && !color || name && !color) return null;
    if (color?.length===4) color=color.replace(/[0-9a-f]/gi,digit=>digit+digit);
    return {shadeTone,color:color?.toLowerCase(),shadeStyle:[shadeTone,name].filter(Boolean).join(" ")};
  }
  function extractShadeColor(text) {
    for (const match of text.matchAll(shadeColorPattern)) {
      const style=shadeStyleFor(match[1]);
      if (style) return {text:text.slice(0,match.index)+text.slice(match.index+match[0].length),...style};
    }
    return {text};
  }
  function shadePrefixSuggestions(input) {
    const prefix=input.match(new RegExp("^("+politeLead+shadePlacementStart+") +","i"))?.[0];
    if (!prefix) return [];
    const tail=input.slice(prefix.length);
    if (!tail && !/\b(?:put in|add in)\b/i.test(prefix)) return [];
    const tones=["light","dark"];
    const candidates=["shading",...tones.map(tone=>tone+" shading"),
      ...Object.keys(shadeColors).flatMap(name=>[name+" shading",...tones.map(tone=>tone+" "+name+" shading")])];
    return candidates.filter(choice=>choice.toLowerCase().startsWith(tail.toLowerCase()) &&
      choice.length>tail.length).map(choice=>prefix+choice+" between START and END");
  }
  function shadeRequestParts(text) {
    const head=text.match(shadeDirect);
    if (!head) return null;
    const front=shadeStyleFor(head.groups?.frontColor);
    if (head.groups?.frontColor && !front) return null;
    const tail=extractShadeColor(text.slice(head[0].length));
    const remainder=tail.text.trimStart();
    const anchor=remainder.match(shadeAnchor);
    const dates=(anchor ? remainder.slice(anchor[0].length) : remainder).trim();
    return {head:head[0],anchor:anchor?.[1]?.toLowerCase(),dates,style:tail.shadeStyle ? tail : front};
  }
  function shadingRequest(text,label) {
    const request=shadeRequestParts(text);
    if (!request) return null;
    const {head,anchor,dates}=request;
    const range=dateRangePattern.test(dates) || new RegExp("^"+rangeDate+"\\s*[–—-]\\s*"+rangeDate+"$","i").test(dates);
    if (!anchor && (!shadePeriod(dates) || !range && /^(?:mark|highlight|color|colour)$/i.test(head))) return null;
    const named=extractShadeColor(label);
    const style=named.shadeStyle ? named : request.style;
    return {action:"shade",dates:!range && /^(?:from|between)$/.test(anchor) ? anchor+" "+dates : dates,label:cleanLabel(named.text),
      ...(style ? {shadeStyle:style.shadeStyle,color:style.color,shadeTone:style.shadeTone} : {})};
  }
  const shadingSubject="(?:shading|shaded (?:area|region|band|range|period|window))";
  const shadingObject="(?:(?:the|this|that|current|existing) )*(?:(?:.+? )?"+shadingSubject+
    "(?: (?:for|label(?:l)?ed|called|named) .+?)?)";
  const shadingRename=new RegExp("^(?:rename|relabel|label|call|name) ("+shadingObject+") (?:to|as) (.+)$","i");
  const shadingRenameShort=new RegExp("^(?:rename|relabel|label|call|name) ("+shadingObject+") ((?!(?:for|label(?:l)?ed|called|named) ).+)$","i");
  const shadingLabelChange=new RegExp("^(?:change|set|update|edit) (?:the )?(?:(?:label|name) (?:of|for|on) ("+shadingObject+")|("+
    shadingObject+") (?:label|name)) (?:to|as) (.+)$","i");
  const shadingRecolor=new RegExp("^(?:make|change|set|turn|recolou?r|colou?r|paint|update|adjust) (?:the )?(?:colou?r (?:of|for|on) )?("+
    shadingObject+")(?: colou?r)?(?: (?:to be|to|as|in|with))? ("+shadeColorWords+")$","i");
  function shadingTargetLabel(subject) {
    const name=subject.replace(/^(?:(?:the|this|that|current|existing) )+/i,"");
    const target=name.match(new RegExp("^(?:(.+?) )?"+shadingSubject+"(?: (?:for|label(?:l)?ed|called|named) (.+))?$","i"));
    return cleanLabel(target?.[2] || target?.[1] || "");
  }
  function editShading(input) {
    const rename=input.match(shadingLabelChange);
    const direct=input.match(shadingRename) || input.match(shadingRenameShort);
    if (rename || direct) {
      const label=shadingTargetLabel(rename ? rename[1] || rename[2] : direct[1]);
      const newLabel=cleanLabel(rename ? rename[3] : direct[2]);
      return {action:"renameShading",label,newLabel};
    }
    const recolor=input.match(shadingRecolor);
    const style=recolor && shadeStyleFor(recolor[2]);
    if (!style) return null;
    return {action:"recolorShading",label:shadingTargetLabel(recolor[1]),...style};
  }
  const eventVerb = "(?:add|put|place|insert|set|position|draw|drop|pin|flag|mark|highlight|annotate|make|create|show(?: me)?|i want|i would like)";
  const eventNoun = "(?:event(?: (?:bar|line|date|marker|annotation|band|flag|highlight))?|(?:vertical|reference|event|date|timeline) (?:line|marker|bar|band|annotation|flag)|marker|annotation|highlight|flag|tick)";
  const eventAnchor = "(?:on the date of|at the date of|for the date of|dated|as of|starting in|starting on|at|on|in|during|around|for)";
  const eventPattern = new RegExp("^"+eventVerb+" (?:an? |the )?"+eventNoun+" "+eventAnchor+" (.+)$","i");
  const eventReverse = new RegExp("^"+eventVerb+" (.+?) as (?:an? |the )?"+eventNoun+"$","i");
  function dateAnnotationIntent(input) {
    const text=normalize(input);
    return /\bevents?\b|^(?:annotate|shade|highlight)\b|\brecession (?:bars?|shading|bands?)\b/i.test(text) ||
      Boolean(shadeRequestParts(text)?.anchor) || shadePrefixSuggestions(input).length>0 ||
      new RegExp("^"+eventVerb+" (?:an? |the )?"+eventNoun+"\\b| as (?:an? |the )?"+eventNoun+"\\b","i").test(text);
  }
  const contributionTargets = {
    supplyDemandHeadline:/^(?:(?:headline|total) )?(?:pce )?(?:supply and demand(?: driven)?|supply demand(?: driven)?|supply driven and demand driven)(?: (?:headline|total))?(?: pce)?$/,
    supplyDemandCore:/^(?:core(?: pce)? (?:supply and demand(?: driven)?|supply demand(?: driven)?)|(?:supply and demand(?: driven)?|supply demand(?: driven)?) core(?: pce)?)$/,
    gdp:/^(?:real )?(?:gdp|gross domestic product)(?: growth)?$/,
    cpiHeadline:/^(?:(?:headline|overall|all items|total) )?(?:cpi(?: u)?|consumer price index)$/,
    cpiCore:/^(?:core (?:cpi(?: u)?|consumer price index)|cpi(?: u)? (?:core|(?:ex\.?|excluding|less|without) food and energy))$/,
    headline:/^(?:(?:headline|overall|total) (?:pce|inflation)|headline|overall|pce)$/,
    core:/^(?:core(?: pce)?|pce (?:core|(?:ex|excluding|without) food and energy))$/,
    services:/^(?:(?:pce |all )?services|services pce)$/,
    goods:/^(?:(?:pce |all )?goods|goods pce)$/,
    supercore:/^(?:(?:pce )?super ?core(?: pce)?|(?:pce )?(?:core )?(?:non ?housing services|services (?:ex\.?|excl\.?|excluding|without) housing(?: and energy)?)(?: pce)?)$/,
  };
  function cyclicalPart(name) {
    return name.toLowerCase().trim().replace(/\bnon[ -]?cyclical\b/g,"acyclical").replace(/-/g," ")
      .match(/^(?:(?:the|core|pce) )*(cyclical|acyclical)(?: (?:core|pce|inflation|components?|contributions?|rates?|series|parts?|bars?|lines?))*$/)?.[1];
  }
  function cyclicalPairParts(name) {
    const parts=name.replace(/ together$/i,"").split(/\s+(?:and|alongside|against|with|versus|vs\.?|on top of|over)\s+|\s*&\s*/i).map(cyclicalPart);
    return parts.length===2 && parts.includes("cyclical") && parts.includes("acyclical") ? parts : null;
  }
  const cyclicalPair=name=>Boolean(cyclicalPairParts(name));
  function cyclicalPceChart(request,mode) {
    const {series,other,rate,period,months,fullHistory,recessionOverlay}=request;
    const window={period,months,fullHistory,recessionOverlay};
    return mode==="contributions" ?
      {action:"contributions",target:"cyclicalCore",barsOnly:true,rate,...window} :
      {action:"compare",series:"["+series+"_pce]",other:"["+other+"_pce]",rate,types:["line","line"],...window};
  }
  function cyclicalPceRequest(text,period,months) {
    const only=text.match(/^(?:(?:show|plot|display|graph|chart|switch to|leave) (?:me )?)?(?:only|just|nothing but) (.+)$/i)
      || text.match(/^(?:keep|isolate) (?:(?:only|just) )?(.+)$/i)
      || text.match(/^(?:show|plot|display|graph|chart) (?:me )?(.+) (?:only|alone|by itself|on its own)$/i)
      || text.match(/^i (?:only|just) want (?:to (?:see|look at) )?(.+)$/i);
    if (only) {
      const target=only[1].replace(/^(?:show|plot|display|graph|chart|keep) (?:me )?/i,"")
        .replace(/ (?:only|alone|by itself|on its own)$/i,"");
      const {name,rate,conflictingRates}=seriesQuery(target);
      const component=cyclicalPart(name);
      if (component && !conflictingRates) return {action:"cyclicalComponentOnly",component,period,months,rate,
        mode:/\bcontributions?\b/i.test(name) ? "contributions" : /\brates?\b/i.test(name) ? "rates" : undefined};
    }
    const operand=text.replace(/^(?:show|compare|display|plot|graph|chart)(?: me)? /i,"");
    const {name,rate,conflictingRates}=seriesQuery(operand);
    if (conflictingRates) return null;
    const pair=cyclicalPairParts(name.replace(/ (?:as|in) (?:lines|(?:inflation )?rates)$/i,""));
    if (!pair) return null;
    const [series,other]=pair;
    const request={action:"cyclicalPceChoice",series,other,rate,period,months};
    if (/\bcontributions?\b/i.test(name)) return cyclicalPceChart(request,"contributions");
    if (/\b(?:rates?|lines)\b/i.test(name) || rate) return cyclicalPceChart(request,"rates");
    return request;
  }
  function cyclicalPceSuggestions(input) {
    const view=viewOperand(input);
    const operand=view?.operand ?? input;
    const match=operand.match(/^(?:(?:the|core|pce) )*(cyclical|acyclical)(?: (?:core|pce|inflation)\b)*/i);
    if (!match) return [];
    const complement=match[1].toLowerCase()==="cyclical" ? "acyclical" : "cyclical";
    const stem=(view?.lead || "")+match[0];
    const join=operand.slice(match[0].length).trimStart().startsWith("&") ? " & " : " and ";
    return [stem+join+complement,stem+join+complement+" PCE"]
      .filter(choice=>choice.length>input.length && choice.toLowerCase().startsWith(input.toLowerCase()));
  }
  function contributionTarget(name) {
    const cleaned=name.toLowerCase().trim().replace(/-/g," ").replace(/\s*&\s*/g," and ")
      .replace(/^(?:the|total) /,"").replace(/ (?:price )?(?:inflation|price index)(?: rate)?$/,"");
    if (cyclicalPair(cleaned)) return "cyclicalCore";
    return Object.keys(contributionTargets).find(key=>contributionTargets[key].test(cleaned));
  }
  const contributionStart = "(?:show(?: me)?|plot|compare|give me|make(?: me)?|create|build|draw|display|graph|chart|stack|break down|decompose|i (?:want|would like)|what (?:are the|are|drove|drives|is driving|contributes to|is contributing to|makes up))";
  const contributionLink = "(?:with|alongside|along with|together with|and)";
  const barFormat = "(?:(?:stacked[ -])?(?:(?:bar|column)[ -](?:chart|graph|plot)|bars?|columns?)|stacked chart)";
  function contributionRequest(text, period) {
    text=text.replace(/\s+/g," ");
    const overlay=/\s+(?:with|and|overlaying|alongside) (?:the )?(?:total|aggregate|overall inflation)(?: inflation)?(?: as a line| line)?$/i;
    const includeTotal=overlay.test(text);
    text=text.replace(overlay,"");
    const namedLines=text.match(/ (?:with|alongside|along with|together with|plus|overlaying|and overlay(?:ing)?) (.+?) (?:overlaid(?: as (?:an? )?lines?(?: (?:charts?|plots?|graphs?))?)?|(?:drawn |shown |plotted )?as (?:an? )?lines?(?: (?:charts?|plots?|graphs?))?|on top as (?:an? )?lines?)$/i)
      || text.match(/ (?:with|alongside|along with|together with|plus) (?:an? )?(?:overlaid lines?|lines?(?: overlays?| (?:chart|plot|graph))?) (?:of|for|showing) (.+)$/i)
      || text.match(/ (?:overlaying|and overlay(?:ing)?) (.+)$/i);
    if (namedLines) text=text.slice(0,namedLines.index);
    text=text.replace(/,\s*/g," ");
    const leadingBars=new RegExp("^(?:(?:show|make|create|build|give|i (?:want|would like)) )?(?:me )?(?:an? |the )?"+barFormat+" (?:of|for|showing|with) ","i");
    const trailingBars=new RegExp(" (?:both )?(?:as|in|on|using) (?:an? |the )?"+barFormat+"(?= |$)","i");
    const stack=/^(?:(?:show(?: me)? )?stack\b|(?:show(?: me)? )?(?:the )?stacked contributions?\b)/i;
    const stackedSuffix=/ (?:both )?stacked(?: (?:bars?|columns?|bar chart|column chart))?$/i;
    const stackedPair=/\bcyclical\b/i.test(text) && /\bacyclical\b/i.test(text) &&
      !trailingBars.test(text) && stackedSuffix.test(text);
    if (stackedPair) text=text.replace(stackedSuffix,"");
    const bars=leadingBars.test(text) || trailingBars.test(text) || stack.test(text) || stackedPair;
    text=text.replace(leadingBars,"").replace(trailingBars,"").replace(/^(?:show(?: me)? )?stack /i,"")
      .replace(/^(?:show(?: me)? )?(?:the )?stacked (contributions?)\b/i,"$1")
      .replace(/ (?:by (?:spending )?categor(?:y|ies)|by component|by sector)$/i,
        /^(?:break down|decompose)\b/i.test(text) ? "" : " breakdown");
    const allContributions=/\ball (?:(?:the )?(?:(?:category|component) )?contributions?|subcategor(?:y|ies) contributions?) (?=(?:to|for|in|of)\b)/i;
    const allSubcategoriesSuffix=/ (?:with|including|across) all (?:the )?(?:subcategories|components)$/i;
    const allSubcategories=allContributions.test(text) || allSubcategoriesSuffix.test(text);
    const rateQuery=seriesQuery(text.replace(allContributions,"contributions ").replace(allSubcategoriesSuffix,""));
    const lead=rateQuery.rate ? rateQuery.name.replace(/\s+(?:in|at|as)$/i,"") : rateQuery.name;
    const leading=lead.replace(/^show(?: me)? /i,"");
    const leadingRate=seriesQuery(leading);
    const input=leadingRate.name.replace(/^what (?:are|is) (?=(?:the )?(?:(?:category|component) )?contributions? (?:to|for|in|of))/i,"");
    const together=input.match(new RegExp("^(.+?) "+contributionLink+" (?:all )?(?:its |the |a )?(?:(?:category|component) )?(?:contributions?|breakdown)$","i"));
    const totals=input.match(/^(?:(?:the )?(?:(?:category|component|sector) )?contributions? (?:to|for|in|of)|(?:the |a )?(?:contribution )?breakdown (?:of|for)|break down|decompose|what (?:drove|drives|is driving|contributes to|is contributing to|makes up)) (.+)$/i)
      || input.match(/^(.+?) (?:contributions|breakdown)$/i);
    const contributionQuestion=input.match(/^(?:how much )?of (.+?) (?:came from|was due to|was driven by|can be attributed to) (.+)$/i);
    const component=(contributionQuestion && [input,contributionQuestion[2],contributionQuestion[1]])
      || input.match(/^(?:what is )?(?:the )?(.+?) contributions? to (.+)$/i)
      || input.match(/^(?:what is )?(?:the )?contributions? of (.+?) to (.+)$/i)
      || input.match(/^(?:what |how much )?(.+?) (?:contributed|added) to (.+)$/i);
    const splitCore=input.match(/^core(?: pce)?(?: inflation)? (?:broken down|split|decomposed) into (.+)$/i);
    const aggregateQuery=seriesQuery(together?.[1] || totals?.[1] || splitCore?.[1] || (bars ? input : ""));
    const aggregate=contributionTarget(aggregateQuery.name);
    const targetQuery=aggregate ? aggregateQuery : seriesQuery(component?.[2] || "");
    let target=aggregate || contributionTarget(targetQuery.name);
    let part=aggregate ? undefined : component?.[1];
    if (target==="core" && part) {
      const cyclical=cyclicalPart(part);
      if (cyclical || cyclicalPair(part)) {
        target="cyclicalCore";
        part=cyclical;
      }
    }
    if (!target) return null;
    const rate=rateQuery.rate || leadingRate.rate || targetQuery.rate;
    return {action:"contributions",target,component:part,rate,period,
      ...(target==="gdp" && (allSubcategories || together || includeTotal) ? {allSubcategories:true} : {}),
      ...(namedLines ? {overlaySeries:namedLines[1],barsOnly:true}
        : bars && !includeTotal && !together ? {barsOnly:true} : {})};
  }
  const baseDate = "(\\d{4}(?:-\\d{2})?|[a-z]+ \\d{4}|\\d{4}[ -]?q[1-4]|q[1-4] \\d{4}|\\d{2})";
  const averageReference="(?:(?:from )?"+baseDate+"\\s*(?:[–—-]|to|through|until)\\s*"+baseDate+
    " |(pre-pandemic|historical|historic|long[- ]run|full[- ]history) )?(?:averages?|means?)(?: level)?";
  function averagePeriod(first,last,reference,period) {
    return first ? [first,last] : reference?.toLowerCase()==="pre-pandemic" ? prePandemic
      : period || (reference ? [null,null] : undefined);
  }
  const namedBenchmark=new RegExp("^(?:show|add(?: back)?|plot|overlay|include|draw|put|insert) (?:(?:me|the) )*("+
    averageReference+") (?:(?:for|of|on) )?(.+?)(?: (?:on(?:to)?|to|in) (?:the |this |my |same )*(?:chart|graph|plot))?$","i");
  function removedComponentRequest(text) {
    const direct=parseRemovedComponent(text);
    if (direct) return direct;
    const named=text.match(/^(.+?) \((.+)\)$/);
    const component=named && parseRemovedComponent(named[1]);
    if (component) return {...component,adjustedSeries:named[2]};
    const compact=text.match(namedBenchmark);
    if (compact && (compact[2] || compact[4]?.toLowerCase()==="pre-pandemic")) {
      return {action:"showRemovedComponent",component:"average",adjustedSeries:compact[5],
        period:averagePeriod(compact[2],compact[3],compact[4]),namedAverage:true};
    }
    return null;
  }
  function parseRemovedComponent(text) {
    const action="showRemovedComponent";
    if (/^(?:what did you|what was (?:it |that )?)(?:\s+)(?:subtract|remove|take out|filter out|detrend(?: it| this| the series)? (?:by|with|against|using)|use (?:to detrend|as (?:the )?(?:baseline|benchmark)))(?: (?:from|out of) (?:it|this|the series))?$/i.test(text))
      return {action};
    const request=text.match(/^(?:show|add(?: back| in)?|include|put(?: back| in)?|bring (?:back|in)|plot|overlay|over lay|superimpose|superpose|insert|display|draw|layer(?: in)?|give|turn on|let me see|what (?:was|is)) (.+)$/i);
    if (!request) return null;
    const part=request[1]
      .replace(/^(?:me )?(?:both )?(?:(?:the |this |that )?(?:detrended |adjusted )(?:series|data|chart|plot|result)|it) (?:and|with|alongside) /i,"")
      .replace(/^(?:(?:me|a|an|the|that|this|its|their) )+/i,"")
      .replace(/ (?:on(?:to)?|to|in) (?:the |this |my |same )*(?:chart|graph|plot)$/i,"")
      .replace(/ (?:too|also|back|on top|as well)$/i,"")
      .replace(/ as (?:a |an |the )?(?:dashed |horizontal |reference |separate )*line$/i,"")
      .replace(/ (?:dashed )?line$/i,"");
    const subtractedSeries=part.match(/^subtracted series \((.+)\)$/i)?.[1];
    if (subtractedSeries) return {action,subtractedSeries};
    const dated=part.match(new RegExp("^"+averageReference+"$","i")) ||
      part.match(new RegExp("^(?:historical )?(?:average|mean|benchmark|baseline)(?: line)? (?:(?:from|between|over|for|of) )?"+baseDate+
        "\\s*(?:and|to|through|until|[–—-])\\s*"+baseDate+"$","i"));
    if (dated) return {action,component:"average",period:dated[1] || dated[3]==="pre-pandemic"
      ? averagePeriod(dated[1],dated[2],dated[3]?.toLowerCase()) : undefined};
    const singleYear=part.match(/^(\d{4}) (?:average|mean|benchmark|baseline)$/i) ||
      part.match(/^(?:average|mean|benchmark|baseline) (?:from|for|in|of) (\d{4})$/i);
    if (singleYear) return {action,component:"average",period:[singleYear[1],singleYear[1]]};
    if (/^(?:average|mean|baseline|benchmark) (?:from|for|over) pre-pandemic$/i.test(part))
      return {action,component:"average",period:prePandemic};
    const benchmark=part.match(new RegExp("^(pre-pandemic|"+baseDate+"\\s*(?:[–—-]|to|through|until)\\s*"+baseDate+") (?:baseline|benchmark)(?: line)?$","i"));
    if (benchmark) return {action,component:"average",period:benchmark[2] ? benchmark.slice(2,4) : prePandemic};
    const trailing=part.match(/^(\d+)[ -]?year (?:trailing|rolling) (?:average|mean)(?: line)?$/i);
    if (trailing) return {action,component:"trailingTrend",years:Number(trailing[1])};
    const trend=part.match(/^(?:(linear|quadratic|cubic|exponential|logarithmic|power) )?(?:fitted |estimated |underlying |original |removed |subtracted |detrending )?(?:trend(?: line)?|fit(?:ted line)?)$/i);
    if (trend) return {action,component:"trend",trend:trend[1]?.toLowerCase()};
    if (/^(?:hp|hodrick[–-]prescott)(?: filter| trend| fitted trend)(?: line)?$/i.test(part))
      return {action,component:"hpTrend"};
    if (/^(?:(?:historical|pre-pandemic|previous|original|subtracted|reference|fitted|removed|same) )*(?:average|mean)(?: line)?$/i.test(part))
      return {action,component:"average",period:/^pre-pandemic/i.test(part) ? prePandemic : undefined};
    if (/^(?:(?:original|underlying|removed|subtracted|same|previous|detrending|fitted|reference) )*(?:benchmark|baseline|filter|component|reference)(?: line| values)?$/i.test(part) ||
        /^(?:what|whatever|part|component|trend|average|mean|line|fit|benchmark|baseline) (?:that )?(?:you |we |was |got |the model |the filter )?(?:(?:just |had )*(?:subtracted|removed|took out|filtered out|stripped out|took away)|(?:(?:used|fit)(?: to (?:detrend|adjust)(?: (?:it|this|the series))?| as (?:the )?(?:baseline|benchmark))?)|detrended(?: (?:it|this|the series))? (?:by|with|against|using))(?: (?:from|out of) (?:it|this|the series))?$/i.test(part))
      return {action};
    return null;
  }
  const monthNames=["January","February","March","April","May","June","July","August","September","October","November","December"];
  const rangeDate="(\\d{4}-\\d{2}-\\d{2}|\\d{1,2}/(?:\\d{1,2}/)?\\d{4}|\\d{4}/\\d{1,2}|[a-z]+\\.? \\d{1,2}(?:st|nd|rd|th)?,? \\d{4}|"+
    "\\d{1,2}(?:st|nd|rd|th)? [a-z]+\\.? \\d{4}|[a-z]+\\. \\d{4}|"+baseDate.slice(1,-1)+")";
  const onwards="(?:on(?:ward(?:s)?)?|forwards?|and (?:on|onwards?|later|after)|(?:to|through|up to|until) (?:(?:the )?present|now|today|(?:the )?latest(?: (?:data|available))?)|to date)";
  const openStart="(?:from|since|as of|(?:starting|beginning) (?:in|at|on|from))";
  const openEndedDate=new RegExp("^(?:"+openStart+" )?"+rangeDate+
    "(?: +"+onwards+"| *[–—-] *(?:present|now|today|latest))$","i");
  const openStartDate=new RegExp("^"+openStart+" +"+rangeDate+"$","i");
  const namedSeriesOnwards=new RegExp("\\s+"+openStart+" +"+rangeDate+" +"+onwards+"$","i");
  const rangeConnector="(?:and|to|through|until|up to)";
  const dateOnlyRange=new RegExp("^(?:from |between |over |for )?"+rangeDate+"(?: +"+rangeConnector+" +| *[–—-] *)"+rangeDate+"$","i");
  const rangeOpeners={between:"and",from:"to"};
  const rangeOpener=new RegExp("^("+Object.keys(rangeOpeners).join("|")+")(?: +(.*))?$","i");
  const rangeStart=new RegExp("^"+rangeDate+"( *)(.*)$","i");
  const rangeEnd=new RegExp("^("+rangeConnector+")(?: +(.*))?$","i");
  const dateOnlyQualifier="(?:(?:me |just |only |everything |(?:all |the )?(?:(?:historical |available )?data|chart|history) )+)?";
  const dateOnlyEdges=["since","through","until","up to","up through","up until","to",
    "ending in","ending at","ending on","no later than"];
  const dateOnlyEdge=new RegExp("^("+dateOnlyEdges.join("|")+")(?: +(.*))?$","i");
  const endOf=/^(?:the )?end of +/i;
  const dateOnlyPoint=new RegExp("^(?:in |during |for )?"+rangeDate+"$","i");
  const dateOnlyCompletion=new RegExp("^("+dateOnlyQualifier+"(?:in |during |for )?"+baseDate+")( *)(.*)$","i");
  function dateOnlyEndpoint(date) {
    const monthText=value=>value.padStart(2,"0");
    const normalized=date.replace(/^([a-z]+)\./i,"$1")
      .replace(/^(\d{1,2}(?:st|nd|rd|th)?) ([a-z]+)\.? (\d{4})$/i,"$2 $1 $3")
      .replace(/^(\d{4})\/(\d{1,2})$/,(_,year,month)=>year+"-"+monthText(month))
      .replace(/^(\d{1,2})\/(?:(\d{1,2})\/)?(\d{4})$/,
        (_,month,day,year)=>year+"-"+monthText(month)+(day ? "-"+monthText(day) : ""));
    return bounds([normalized,normalized]) ? normalized : eventPeriod(normalized)?.[0];
  }
  const startChartSubject="(?:(?:the|this|my|our|current|existing) )?(?:(?:current|existing) )?(?:chart|plot|graph|series|data|history|view|(?:date|time) range|x[- ]axis)";
  const startChartEdge="(?:(?:the|this|current) )?(?:start(?:ing)?(?: date| point)?|beginning|left (?:edge|end|bound(?:ary)?|limit)|(?:first|earliest|initial) date|lower bound)(?: (?:of|for|on) "+startChartSubject+")?";
  const goBack="(?:(?:all the way|further|farther|right) )?(?:back|bak|bck|bcak|bakc)";
  const chartBackSubject="(?:(?:have|make|let|get|can|could|would|should|will|i want|i\x27d like|i would like) )?(?:"+startChartSubject+"|it|this)"+
    "(?: (?:should|can|could|to))?";
  const chartBackMotion="(?:(?:go(?:es|ing)?|run|extend|stretch|reach|date|pan|scroll) )?"+goBack+"(?: all the way)?";
  const chartBackDestinations=["to","as far as","as early as","until","through"];
  const chartBackCompletion=new RegExp("^"+politeLead+chartBackSubject+" "+chartBackMotion+"(?: ([a-z ]*))?$","i");
  const chartStartLead=new RegExp("^"+politeLead+"(?:(?:let's|lets|let us|i want to|i'd like to|i would like to) )?("+
    "(?:(?:go|scroll|pan|rewind|wind|roll|jump|look|reach|stretch) )?"+goBack+" (?:to|as far as|until|through|as early as)"+
    "|"+chartBackSubject+" "+chartBackMotion+"(?: (?:"+chartBackDestinations.join("|")+"))?"+
    "|"+chartBackSubject+" (?:starts?|begins?) (?:at|on|in|from|as of)"+
    "|(?:take|bring|move|push|pull|shift|wind|roll|rewind|extend|stretch|zoom)(?: (?:me|us|it|this|"+startChartSubject+"|"+startChartEdge+"))? "+goBack+" (?:to|as far as|until|through|as early as)"+
    "|(?:show(?: me| us)?|plot|display|give me|let me see)(?: (?:everything|it|this|(?:all )?"+startChartSubject+"))? (?:going |dating )?"+goBack+" (?:to|as far as|as early as)"+
    "|(?:set|change|move|adjust|shift|put|reset|make|use) (?:(?:"+startChartSubject+")'s )?"+startChartEdge+" (?:to|at|on|in|as|from)"+
    "|(?:start|begin|restart|resume)(?: (?:it|this|"+startChartSubject+"))? (?:at|on|in|from|with|as of|back in|back at)"+
    "|(?:go|take me|extend(?: "+startChartSubject+")?) (?:as far back as|as early as)"+
    "|zoom out(?: "+startChartSubject+")? to"+
    "|(?:show(?: me| us)?|display|plot) (?:everything|it|this|(?:all )?"+startChartSubject+") (?:starting|beginning) (?:at|on|in|from)"+
    "|(?:start(?:ing)?|beginning) (?:at|on|in|from)|start date(?: is| should be|:)"+
    ")(?= |$)( *)","i");
  const chartStartPhrases=["go back to","go further back to","go all the way back to","take me back to","extend the chart back to",
    "move the start date to","start the chart at","start from"];
  function chartStartRequest(text) {
    const lead=text.match(chartStartLead);
    if (!lead) return null;
    const date=text.slice(lead[0].length)
      .replace(/^(?:(?:the )?(?:beginning|start) of |(?:as )?early as )/i,"")
      .replace(/ (?:please|thanks|for me|on (?:the|this) chart)$/i,"");
    const start=dateOnlyEndpoint(date);
    return start ? {action:"range",period:[start,null],keepEnd:true} : null;
  }
  function dateOnlyRequest(text) {
    const request=viewOperand(text);
    const operand=(request?.operand ?? text).replace(new RegExp("^"+dateOnlyQualifier,"i"),"");
    const dates=operand.replace(/ +(?:only|alone|please)$/i,"");
    const opening=dates.match(openEndedDate) || dates.match(openStartDate);
    const start=opening && dateOnlyEndpoint(opening[1]);
    if (start) return {action:"range",period:[start,null]};
    const edge=dates.match(dateOnlyEdge);
    if (edge?.[2]) {
      const starts=/^since$/i.test(edge[1]);
      const date=starts ? edge[2] : edge[2].replace(endOf,"");
      const endpoint=dateOnlyEndpoint(date);
      if (endpoint) return {action:"range",period:starts ? [endpoint,null] : [null,endpoint]};
    }
    const point=dates.match(dateOnlyPoint)?.[1];
    const endpoint=point && dateOnlyEndpoint(point);
    if (endpoint && (request || dates!==operand || !/^\d{4}$/.test(dates)))
      return {action:"range",period:[endpoint,endpoint]};
    const range=dates.match(dateOnlyRange);
    const period=range?.slice(1).map(dateOnlyEndpoint);
    return period?.every(Boolean) ? {action:"range",period} : null;
  }
  function dateInputSuggestions(lead,partial,label) {
    if (!partial) return [{label,value:lead+(lead.endsWith(" ") ? "" : " ")+"DATE"}];
    return monthNames.filter(month=>month.toLowerCase().startsWith(partial.toLowerCase()))
      .map(month=>({label:month,value:lead+month+" "}));
  }
  function rangeDateSuggestions(window,prefix,opener) {
    const text=opener[2] || "";
    const start=text.match(rangeStart);
    if (!start || !dateOnlyEndpoint(start[1]) || (!start[2] && start[3]))
      return dateInputSuggestions(prefix+window.slice(0,window.length-text.length),text,"Start date");
    const [,date,space,tail]=start;
    const connector=rangeOpeners[opener[1].toLowerCase()];
    const lead=prefix+window.slice(0,window.length-text.length)+date+(space || " ");
    if (connector.startsWith(tail.toLowerCase()))
      return [{label:connector,value:lead+connector+" "}];
    if (connector==="to" && "onwards".startsWith(tail.toLowerCase()) && tail!=="onwards")
      return [{label:"onwards",value:lead+"onwards"}];
    const end=tail.match(rangeEnd);
    if (!end) return [];
    const partial=end[2] || "";
    return dateInputSuggestions(lead+tail.slice(0,tail.length-partial.length),partial,"End date");
  }
  function dateOnlySuggestions(typed) {
    const back=typed.match(chartBackCompletion);
    if (back) {
      const partial=back[1]?.toLowerCase() || "";
      const candidates=chartBackDestinations.filter(word=>word.startsWith(partial));
      if (candidates.length) return candidates.map(word=>({label:word,value:typed+
        (back[1]===undefined ? " " : "")+word.slice(partial.length)+" DATE"}));
    }
    const startLead=typed.match(chartStartLead)?.[0];
    if (startLead) return dateInputSuggestions(startLead,typed.slice(startLead.length),"Start date");
    const polite=typed.match(new RegExp("^"+politeLead,"i"))[0];
    const startPartial=typed.slice(polite.length).toLowerCase();
    if (startPartial.length>=4) {
      const starts=chartStartPhrases.filter(phrase=>phrase.startsWith(startPartial));
      if (starts.length) return starts.map(phrase=>({label:"Start date",value:typed+phrase.slice(startPartial.length)+" DATE"}));
    }
    const view=viewOperand(typed);
    const operand=view?.operand;
    if (operand) {
      const qualifier=operand.match(new RegExp("^"+dateOnlyQualifier,"i"))[0];
      const window=operand.slice(qualifier.length);
      const prefix=view.lead+qualifier;
      const opener=window.match(rangeOpener);
      if (opener) return rangeDateSuggestions(window,prefix,opener);
      const edge=window.match(dateOnlyEdge);
      if (edge) {
        const label=/^since$/i.test(edge[1]) ? "Start date" : "End date";
        const tail=edge[2] || "";
        const partial=label==="End date" ? tail.replace(endOf,"") : tail;
        const lead=prefix+window.slice(0,window.length-partial.length);
        return dateInputSuggestions(lead,partial,label);
      }
      if (window.length>=3 || /^up$/i.test(window)) {
        const aliases=[...dateOnlyEdges,...Object.keys(rangeOpeners)].filter(phrase=>phrase.startsWith(window.toLowerCase()));
        if (aliases.length) return aliases.map(phrase=>({
          label:aliases.length>1 ? phrase : phrase==="since" || Object.hasOwn(rangeOpeners,phrase) ? "Start date" : "End date",
          value:prefix+phrase+" DATE",
        }));
      }
    }
    const match=operand?.match(dateOnlyCompletion);
    if (!match) return null;
    const [,start,date,space,tail]=match;
    if (!bounds([date,date]) || (!space && tail)) return null;
    if (/^(?:only|to)(?: |$)/i.test(tail) && tail.toLowerCase()!=="to") return [];
    const lead=view.lead+start+(space || " ");
    const partial=tail.toLowerCase();
    const choices=["only","to"].filter(label=>label.startsWith(partial));
    return choices.length ? choices.map(label=>({label,value:lead+label+(label==="to" ? " " : "")})) : null;
  }
  const recentWindowCompletion=new RegExp("^((?:the +)?"+past+" +"+recentCount+")( *)([a-z]*)( *)$","i");
  function recentWindowSuggestions(typed) {
    const view=viewOperand(typed);
    if (!view) return null;
    if (new RegExp("^(?:the +)?"+past+" *$","i").test(view.operand)) return [];
    const match=view.operand.match(recentWindowCompletion);
    if (!match) return null;
    const [,start,count,space,tail,trailing]=match;
    if (Number(count)===0 || (tail && trailing)) return [];
    const lead=view.lead+start+(space || (tail ? "" : " "));
    const suffix=Number(count)===1 || count.toLowerCase()==="one" ? "" : "s";
    const partial=tail.toLowerCase();
    return ["month","quarter","year"].map(unit=>unit+suffix)
      .filter(label=>label.startsWith(partial) && label!==partial)
      .map(label=>({label,value:lead+label}));
  }
  const growthRequest = new RegExp("^(?:(?:show|compare|calculate|compute) )?(?:the )?(?:cumulative|compounded|total) (?:percent(?:age)? )?(?:change|growth|increase|decline|price change|inflation)(?: (?:of|in|for))? (.+?) (?:since|from|starting (?:in|from|at)) "+baseDate+"(?: (?:to|through|until) "+baseDate+")?$","i");
  const shortGrowthRequest = new RegExp("^(?:(?:show|compare|calculate|compute) )?(?:the )?cumulative (.+?) (?:since|from|starting (?:in|from|at)) "+baseDate+"(?: (?:to|through|until) "+baseDate+")?$","i");
  const currentRangeGrowth=new RegExp("^(?:(?:show|compare|calculate|compute) )?(?:the )?(?:cumulative|compounded|running total)" +
    "(?: (?:percent(?:age)? )?(?:change|growth|increase|decline|price change|inflation)(?: to date)?)?(?: (?:of|in|for))? (.+)$","i");
  const normalizeRequest = new RegExp("^(?:show )?(?:normali[sz]e|index|rebase) (.+?) (?:to(?: 100 (?:in|on|at))?|using|relative to) "+baseDate+"$","i");
  function sharedPce(text) {
    const pair=text.match(/^(?:the )?(core|headline)(?: (pce|cpi))? (?:and|&|versus|vs\.?|against) (core|headline)(?: (pce|cpi))?(?: inflation| prices| price (?:inflation|growth))?$/i);
    if (!pair || pair[1].toLowerCase()===pair[3].toLowerCase()) return null;
    const [,,firstFamily,,secondFamily]=pair;
    return [pair[1]+" "+(firstFamily || secondFamily || "PCE").toUpperCase(),pair[3]+" "+(secondFamily || firstFamily || "PCE").toUpperCase()];
  }
  const plainGrowthRequest=new RegExp("^(?:show (?:me )?)?how much (?:did|has|have) (.+?) (?:go up|go down|gone up|gone down|rise|risen|fall|fallen|drop|dropped|increase|increased|change|changed|grow|grown) (?:since|from) "+baseDate+"(?: (?:to|through|until) "+baseDate+")?$","i");
  function anchoredRequest(text) {
    const growth=text.match(growthRequest) || text.match(shortGrowthRequest) || text.match(currentRangeGrowth) || text.match(plainGrowthRequest);
    const match=growth || text.match(normalizeRequest);
    if (!match) return null;
    const series=/^(?:(?:the|this|these|those|all|both|of|selected|current|plotted|displayed|shown) )*(?:series|chart|them|it|all|both|everything)$/i.test(match[1])
      ? undefined : match[1];
    const pair=growth && series?.match(new RegExp("^(.+?) (?:"+companionPattern+"|and(?= cumulative )) (.+)$","i"));
    const names=series && (sharedPce(series) || pair?.slice(1).map(name=>name.replace(/^(?:the )?cumulative (?:(?:growth|change)(?: of| in| for)? )?/i,"")));
    return {action:"anchoredPath",kind:growth ? "cumulativeGrowth" : "normalizedIndex",series,base:match[2],end:match[3],
      ...(names ? {names} : {}),...(!series && /\bboth\b/i.test(match[1]) ? {count:2} : {})};
  }
  const repeatSubject="(?:(?:the |that )?same(?: (?:thing|calculation|analysis|chart|plot|method|transformation|comparison|gap|operation|request|measure|process|one|treatment|adjustment))?|(?:it|that|this)(?: again)?|(?:the )?(?:previous|last) (?:calculation|analysis|chart|plot|comparison|gap|operation|request))";
  const repeatPrefix=new RegExp("^((?:(?:and|now|then|also) )?(?:(?:show|plot|add|do|repeat|apply|run|calculate|compute|use|try|make|overlay|give|rerun) )?"+repeatSubject+
    " (?:but )?(?:for|with|on|using|to|of) |(?:(?:and|now|then|also) )?(?:repeat|rerun|again|likewise) (?:for|with|on|using) |(?:and|also) for )","i");
  const gapPlacement=[...companionConnectors,"to","overlaid with","on top of"];
  const gapVariants=gapWords.join("|");
  const existingGap="(?:(?:the|this|that|my|our) )?(?:(?:current|plotted|existing|original|first) )?(?:"+gapVariants+")";
  const equivalentGap="(?:(?:(?:the|a|an|another) )?(?:same|equivalent|matching|similar|comparable|analogous|identical) (?:one|"+gapVariants+
    ")|(?:another |a )(?:one|"+gapVariants+") (?:like this|like that|like it)|its counterpart)";
  const gapPlacements="(?:"+gapPlacement.join("|")+"|vs\\.?)";
  const gapBasis="(?:for|with|using|on|of|based on|built from)";
  const gapOpener="(?:(?:and|also|now|then) )?(?:(?:compare|overlay|add|put|place|do|repeat|rerun|reuse|recreate|replicate|mirror|draw) )?";
  const repeatGapLead=new RegExp("^"+gapOpener+"(?:"+existingGap+" "+gapPlacements+" "+equivalentGap+
    "|"+equivalentGap+"|(?:repeat|rerun|reuse|recreate|replicate|mirror|do) "+existingGap+") "+gapBasis+" ","i");
  const gapPlacementTail=new RegExp(" "+gapPlacements+" "+existingGap+"$","i");
  function repeatReplacementParts(text) {
    return text.match(/^(?:remove|drop|delete|unselect|deselect|take off) (.+?) (?:and then|and|then) (.+)$/i);
  }
  function repeatReplacement(text) {
    const parts=repeatReplacementParts(text);
    const followUp=parts && repeatRequest(parts[2]);
    return followUp ? {...followUp,replace:parts[1]} : null;
  }
  function repeatOperand(text) {
    const replacement=repeatReplacementParts(text);
    if (replacement) {
      const followUp=repeatOperand(replacement[2]);
      return followUp && [text.slice(0,-replacement[2].length)+followUp[0],followUp[1]];
    }
    const view=viewOperand(text);
    const operand=view?.operand ?? text;
    const match=operand.match(repeatGapLead) || operand.match(repeatPrefix);
    return match ? [(view?.lead || "")+match[0],operand.slice(match[0].length)] : null;
  }
  function repeatRequest(text) {
    const direct=repeatOperand(text)?.[1];
    const suffix=text.match(/^(?:show|plot|add|do|calculate|compute|apply) (.+?) (?:too|as well|also|the same way|like (?:that|before|the last one))$/i);
    const series=direct || suffix?.[1];
    const gap=repeatGapLead.test(viewOperand(text)?.operand ?? text);
    const counterpart=text.match(new RegExp("^(?:show|plot|do|add|calculate) (?:the )?(.+?) (?:version|equivalent|counterpart) of "+existingGap+"$","i"));
    if (counterpart) return {action:"repeatChart",series:counterpart[1],gap:true};
    const target=series?.replace(/ (?:too|as well|also)$/i,"");
    return target ? {action:"repeatChart",series:gap ? target.replace(gapPlacementTail,"") : target,...(gap ? {gap:true} : {})} : null;
  }
  function repeatSuggestions(typed,hasGap=false) {
    const view=viewOperand(typed);
    const prefix=view?.lead || "";
    const operand=view?.operand ?? typed;
    if (!operand.trim()) return [];
    const templates=["the same for SERIES","the same thing for SERIES","the same calculation for SERIES","the same gap for SERIES against SERIES",
      "same for SERIES","do the same for SERIES","do that for SERIES","repeat for SERIES","apply it to SERIES","likewise for SERIES","add SERIES the same way",
      "this gap against the same gap for SERIES","the gap alongside the same gap for SERIES"];
    if (hasGap && operand.trim().length>=5) {
      const lead=operand.match(/^(?:(?:compare|overlay|add|put|place|repeat|reuse|recreate|mirror|do) )/i)?.[0] || "";
      const subjects=["this gap","the current gap","the original gap","this spread","this difference","this differential"];
      const equivalents=["the same gap","the same spread","the same difference","an equivalent gap","an equivalent one",
        "a matching gap","a similar spread","a comparable gap","another gap like this","its counterpart"];
      const continuation=equivalents.flatMap(reference=>[reference+" for SERIES",reference+" using SERIES"]);
      templates.push(...continuation.map(choice=>lead+choice));
      for (const reference of subjects) {
        if (!operand.slice(lead.length).toLowerCase().startsWith(reference.split(" ")[0])) continue;
        for (const connector of gapPlacement) {
          const stem=lead+reference+" "+connector+" ";
          const typed=operand.toLowerCase(),start=stem.toLowerCase();
          if (start.startsWith(typed) || typed.startsWith(start))
            templates.push(...continuation.map(choice=>stem+choice));
        }
      }
    }
    return [...new Set(templates.filter(choice=>choice.toLowerCase().startsWith(operand.toLowerCase())).map(choice=>prefix+choice))];
  }
  const detrendMethods=["a linear trend","a quadratic trend","a cubic trend","the HP filter",
    "a 5-year trailing average","a 10-year trailing average","an exponential trend","a logarithmic trend","a power trend"];
  function detrendMethod(input) {
    const method=normalize(input).replace(/^(?:using|with|by|use|subtract) +/i,"").replace(/^(?:the|an?) +/i,"");
    if (/^(?:linear|quadratic|cubic|exponential|logarithmic|power)(?: trend)?$/i.test(method))
      return {kind:"detrend",trend:method.split(" ")[0].toLowerCase()};
    if (/^(?:HP|Hodrick[–-]Prescott)(?: filter| trend| cycle)?$/i.test(method)) return {kind:"hpCycle"};
    const trailing=method.match(/^(\d+)[ -]years?'? (?:trailing|moving) (?:average|mean)$/i);
    return trailing ? {kind:"trailingCycle",years:Number(trailing[1])} : null;
  }
  function detrendedRequest(text,period,lambda) {
    const view=(viewOperand(text)?.operand || text).replace(/ (?:please|thanks|thank you|for me)$/i,"");
    const method=view.match(/ (?:using|with|via|by subtracting)(?: (.*))?$/i);
    const hasMethod=method && !/^with (?:(?:its|their|the) )?trends? (?:removed|taken out|subtracted)$/i.test(method[0].trim());
    const subject=hasMethod ? view.slice(0,method.index) : view;
    const series=subject.match(/^(?:the )?(?:detrended (?:version|series|values|form) (?:of|for) |detrended )(.+)$/i)?.[1] ||
      subject.match(/^(?:what (?:does|would)|how (?:does|would)) (.+?) look(?: like)? (?:after detrending|detrended|without (?:its|their|the) trends?)$/i)?.[1] ||
      subject.match(/^(?:remove|strip|subtract|take|filter) (?:out )?(?:(?:the|its|their|a) )?trends? (?:from|out of|in|for) (.+)$/i)?.[1] ||
      subject.match(/^strip (.+?) of (?:(?:its|their|the) )?trends?$/i)?.[1] ||
      subject.match(/^(?:(?:the|make) )?(.+?) (?:detrended|de[- ]trended|trend[- ]free|after detrending|with (?:(?:its|their|the) )?trends? (?:removed|taken out|subtracted)|without (?:its|their|the) trends?)$/i)?.[1] ||
      subject.match(/^(?:detrend|de-trend|de trend|(?:perform|apply|run) detrending (?:on|to|for)|get the detrended values (?:for|of)) (.+)$/i)?.[1];
    if (!series) return null;
    const contextual=scopePattern.test(series) || chartSubjectOnly.test(series);
    if (!hasMethod && !contextual && /^detrend /i.test(subject)) return null;
    const target=contextual && !/^(?:both|all) (?:series|(?:the )?plotted series)$/i.test(series) ? "this series" : series;
    if (!hasMethod || !method[1]) return {action:"chooseDetrend",series:target,period};
    const choice=detrendMethod(method[1]);
    return choice ? {action:"overlay",series:target,period,...choice,...(lambda!==undefined ? {lambda} : {})}
      : {action:"chooseDetrend",series:target,period};
  }
  const overlayAction=/^(over ?lay|super ?impose|superpose|layer(?: in)?|add(?: in)?|put|place|insert|include|draw|plot|show|graph|chart|display)(?: me)? /i;
  const overlayFormat=/^(?:the |an? )?(lines?|bars?|columns?)(?:[ -](?:chart|graph|plot))? (?:of|for|showing|representing) /i;
  const explicitOverlay=/^(?:over ?lay|super ?impose|superpose|layer)/i;
  const overlayPosition=/(?: (?:on(?: top of)?|over|above|onto|across|alongside|with|in) (?:the |this |that |my )?(?:(?:same|current|existing|original) )?(?:chart|plot|graph|figure|(?:stacked |contribution )?(?:bars|columns|stacks))| on top| as an? overlay)(?= as (?:an? )?(?:bars?|columns?|lines?)\b|$)/i;
  function overlayOperand(text) {
    const lead=text.match(overlayAction);
    if (!lead) return null;
    const format=text.slice(lead[0].length).match(overlayFormat)?.[0] || "";
    if (!format && !explicitOverlay.test(lead[1])) return null;
    const length=lead[0].length+format.length;
    return [text.slice(0,length),text.slice(length)];
  }
  const additiveRequest=/^(?:add(?: in)?|include|insert|over ?lay|super ?impose|superpose|layer(?: in)?|append|put in|place on top)\b/i;
  const chartTransforms=new Set(["relative","relativeTrailing","detrend","hpCycle","trailingCycle",
    "standardize","difference","rebase","log","multiply","divide","add","subtract"]);
  function chartRequestIntent(command, input="") {
    if (!command) return "edit";
    const text=normalize(input);
    if (command.replaceSelection) return "replace";
    if (command.addToChart || (command.kind!=="add" && additiveRequest.test(text)) || ["select","addChartSeries","showRemovedComponent","repeatChart"].includes(command.action)) return "add";
    if (["selectedGap","namedGap","anchoredPath"].includes(command.action) ||
        (command.action==="overlay" && (command.filter || chartTransforms.has(command.kind)))) return "transform";
    if (["compare","briefingChart","contributions","historicalAverage"].includes(command.action) ||
        (command.action==="range" && command.series) ||
        (command.action==="style" && command.series && !/^(?:make|set|switch|change|turn|convert|format|adjust)\b/i.test(text))) return "replace";
    return "edit";
  }
  function chartSelectionAfter(intent,current,requested) {
    if (intent==="add") return [...new Set([...current,...requested])];
    if (intent==="replace") return [...new Set(requested)];
    if (intent==="transform") return requested.every(id=>current.includes(id)) ? current.filter(id=>!requested.includes(id)) : [];
    return current;
  }
  function additiveTransformation(text) {
    const lead=text.match(additiveRequest);
    if (!lead) return null;
    const subject=text.slice(lead[0].length).trim();
    if (!/^add\b/i.test(lead[0]) && /^(?:(?:a |the )?(?:linear |quadratic |cubic |exponential |logarithmic |power )?trend|(?:an? )?\d+[ -](?:month|quarter|year|period)s? (?:exponential )?moving (?:average|median))\b/i.test(subject)) {
      const overlay=parse("add "+subject);
      if (overlay?.action==="overlay") return {...overlay,addToChart:true};
    }
    const target=subject.replace(/^(?:the|an?) /i,"");
    if (!/^(?:filter(?:ed)? |detrend(?:ed)? |(?:gap|cumulative|compounded|running total|relative|normalized)\b)|\s(?:relative to|minus|less) /i.test(target)) return null;
    const filtered=target.match(/^filtered (?:version of )?(.+)$/i);
    const command=parse(filtered ? "filter "+filtered[1] : /^(?:filter|detrend) /i.test(target) ? target : "show "+subject);
    return chartRequestIntent(command)==="transform" ? {...command,addToChart:true} : null;
  }
  function overlayRequest(text,period) {
    const lead=text.match(overlayAction);
    if (!lead) return null;
    let operand=text.slice(lead[0].length);
    const position=overlayPosition.test(operand);
    const stackedPosition=position && /(?:on top|on (?:the |this )?(?:same|current|existing) (?:chart|plot|graph)|(?:over|above) (?:the |this )?(?:current |existing |stacked )?(?:chart|plot|graph|bars)|as an? overlay)/i.test(operand);
    operand=operand.replace(overlayPosition,"");
    const format=operand.match(overlayFormat);
    if (format) operand=operand.slice(format[0].length);
    const styled=analyzeStyle(operand);
    const nameType=styled.name.match(/^(?:the |an? )?(.+?) (line|bars|columns)$/i);
    const adding=/^(?:add|put|place|insert|include)\b/i.test(lead[1]);
    if (!explicitOverlay.test(lead[1]) && !stackedPosition && !(adding && (position || format || styled.type || nameType))) return null;
    const series=nameType?.[1] || styled.name;
    if (!series.trim()) return null;
    const type=styled.type || (format ? typeFor(format[1]) : nameType ? typeFor(nameType[2]) : "line");
    return {action:"addChartSeries",series,type,period};
  }
  function chartAtTwoRates(text,period,months) {
    const mixed=text.match(/^(?:show|compare) (.+?) as (?:an? )?(bars?|lines?) (?:and|with|alongside|plus) (.+?) as (?:an? )?(bars?|lines?)$/i);
    if (!mixed) return null;
    const first=seriesQuery(mixed[1]);
    const secondText=mixed[3].replace(/^(?:its|the) /i,"");
    const second=seriesQuery(secondText);
    const key=name=>name.toLowerCase().replace(/ (?:growth|inflation)$/i,"");
    const alternateRate=rateToken(secondText.replace(/ (?:growth|change|inflation)$/i,"")) ||
      (key(first.name)===key(second.name) ? second.rate : undefined);
    if (!first.rate || !alternateRate || first.rate===alternateRate || first.conflictingRates || second.conflictingRates) return null;
    return {action:"briefingChart",series:first.name,type:typeFor(mixed[2]),period,months,rate:first.rate,
      analysis:{kind:"alternateRate",rate:alternateRate,type:typeFor(mixed[4])}};
  }
  function briefingRequest(text,period,months) {
    const mixed=chartAtTwoRates(text,period,months);
    if (mixed) return mixed;
    const chart=text.match(comparisonPattern) ||
      text.match(/^(?:show|compare) (.+?) (?:including|and (?:include|add)) (.+)$/i);
    if (!chart) return null;
    const style=analyzeStyle(chart[1]);
    const detail=chart[2].replace(/^(?:an? |the |its |their )/i,"");
    const dual=detail.match(/^(.+?) (?:growth )?(bars?|lines?) (?:and|with|alongside|plus) (?:an? |the )?(.+?) (?:growth )?(bars?|lines?)$/i);
    if (dual) {
      const rate=rateToken(dual[1]), alternateRate=rateToken(dual[3]);
      if (rate && alternateRate && rate!==alternateRate) return {action:"briefingChart",series:style.name,
        type:typeFor(dual[2]),period,months,rate,
        analysis:{kind:"alternateRate",rate:alternateRate,type:typeFor(dual[4])}};
    }
    const average=detail.match(/^(\d+)[ -]?(months?|mos?|quarters?|qtrs?|years?|periods?) (?:trailing |rolling )?(?:(?:moving|rolling|trailing) )?(?:average|mean)(?: (?:as (?:a )?line|line|overlaid))?$/i);
    if (average) {
      const unit=average[2].toLowerCase();
      const frequency=unit.startsWith("mo") ? "month" : unit.startsWith("q") ? "quarter" : unit.startsWith("y") ? "year" : "period";
      return {action:"briefingChart",series:style.name,type:style.type,period,months,
        analysis:{kind:"rolling",window:Number(average[1]),frequency}};
    }
    const reference=percentReference(detail);
    if (!reference) return null;
    return {action:"briefingChart",series:style.name,type:style.type,period,months,
      analysis:{kind:"reference",...reference}};
  }
  const recessionAliases=[
    [/\b(?:the )?(?:great recession|global financial crisis|financial crisis|gfc|housing bust)\b/i,"2007"],
    [/\b(?:the )?(?:covid(?:[- ]?19)?|pandemic|coronavirus)(?: recession| downturn| slump)?\b/i,"2020"],
    [/\b(?:the )?(?:dot[- ]?com(?: bust| crash| recession| downturn)?|tech bust)\b/i,"2001"],
  ];
  // NBER dates quarterly peaks independently of monthly peaks.
  const quarterlyPeaks={
    "1945-02":"1945-03","1948-11":"1948-12","1953-07":"1953-06","1957-08":"1957-09",
    "1960-04":"1960-06","1969-12":"1969-12","1973-11":"1973-12","1980-01":"1980-03",
    "1981-07":"1981-09","1990-07":"1990-09","2001-03":"2001-03","2007-12":"2007-12","2020-02":"2019-12",
  };
  const namedRecessionYears=new Set(["1945","1948","1949","1953","1954","1957","1958","1960","1961","1969",
    "1970","1973","1974","1975","1980","1981","1982","1990","1991","2001","2007","2008","2009","2020"]);
  const recessionYear="(?:18|19|20)\\d{2}";
  const recessionMonth="(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)";
  const recessionEpisode="(?:"+recessionMonth+" )?("+recessionYear+")(?:\\s*[-–—/]\\s*(?:\\d{4}|\\d{2}))?(?: (?:recessions?|downturns?|slumps?|contractions?)(?: peaks?)?)?";
  const recessionPair=new RegExp("(?<!\\d)(?:the )?"+recessionEpisode+"\\s*(?:,?\\s*(?:and|versus|vs\\.?|against|with|compared (?:to|with|against)|to|or|&)\\s*|,\\s*)(?:(?:in|during|around) )?(?:the )?"+recessionEpisode+"(?!\\d)","i");
  function recessionRequest(input) {
    const initial=input.replace(/[.!?]+$/,"").replace(/[’‘]/g,"'").replace(/\s+/g," ").trim();
    if (/\bpre[ -]?(?:pandemic|covid)\b/i.test(initial)) return null;
    const cue=/\b(?:recessions?|downturns?|slumps?|contractions?|business cycle peaks?|peaks?|peak[- ]align(?:ed|ment)?)\b/i.test(initial.replace(/\brecession (?:indicator|index|probabilit(?:y|ies))\b/gi,""))
      || recessionAliases.some(([alias])=>alias.test(initial));
    let text=initial;
    for (const [alias,year] of recessionAliases) text=text.replace(new RegExp(alias.source,"gi"),year);
    const verb=text.match(/^(?:(?:please|can you|could you|would you) )*(?:(?:can i|could i|may i|let me) )?(?:(?:compare|overlay|overlap|superimpose|plot|graph|chart|display|show|line up|align|match up|put|look at|visuali[sz]e)(?: me| us)?|how did|what happened to|how was|how does|i want to (?:see|compare|plot)|i'd like to (?:see|compare|plot))\s+/i);
    if (!verb || (!cue && !/^compare\b/i.test(verb[0].trim()))) return null;
    text=text.slice(verb[0].length);
    let mode="values";
    text=text.replace(/(?:,? (?:and )?)?(?:(?:with |using )?(?:both |each )?(?:peaks? (?:set|indexed|normalized|normalised|rebased) to 100)|(?:indexed|normalized|normalised|rebased|index|normalize|normalise|rebase)(?: (?:both|them|each|the series))? to 100)(?: (?:at|on|from) (?:each |the |their )?(?:recession )?peaks?)?/i,()=>{
      mode="index"; return "";
    }).replace(/,? (?:as |in |using )?(?:cumulative )?(percent(?:age)? change|change|difference) (?:since|from|relative to) (?:each |the |their )?(?:recession )?peaks?/i,(_match,change)=>{
      mode=/^percent/i.test(change) ? "percent" : "change"; return "";
    });
    const window=/\b(\d+)\s*[- ]?(months?|quarters?|years?) (?:(?:on )?either side of|on both sides of|around) (?:each |the |their )?(?:recession )?peaks?\b/i;
    const both=text.match(window);
    const timings={};
    if (both) {
      timings.before=timings.after=[Number(both[1]),both[2].toLowerCase()];
      text=text.replace(window,"");
    }
    text=text.replace(/(?:,? (?:and |to |from |for )?)?(\d+)\s*[- ]?(months?|quarters?|years?) (before|after|leading up to|following)(?: (?:each |the |their )?(?:(?:recession |cycle )?peaks?|recessions?))?/gi,(_match,n,unit,direction)=>{
      timings[/^(?:after|following)$/i.test(direction)?"after":"before"]=[Number(n),unit.toLowerCase()];
      return "";
    });
    text=text.replace(/,? (?:and )?(?:(?:align(?:ed)?|lin(?:e|ed) up|start(?:ing)?|anchor(?:ed)?|center(?:ed)?|centre(?:d)?) (?:both |them |the series |the lines |the paths |each )?(?:at|on|to|around|from)|(?:with )?(?:month|quarter|time) (?:0|zero) (?:at|on|as)) (?:each |the |their |both )?(?:(?:business cycle|recession|cycle) )?peaks?(?: (?:aligned|lined up|at (?:month|quarter|time) (?:0|zero)))?/gi,"")
      .replace(/,? (?:and )?(?:align|line up|match) (?:their|the|both) (?:recession )?peaks?\b/gi,"")
      .replace(/,? (?:with )?(?:each|both|their|the) (?:recession )?peaks? (?:aligned|lined up|at (?:month|quarter|time) (?:0|zero))/gi,"");
    const pair=text.match(recessionPair);
    if (!pair || (!cue && (!namedRecessionYears.has(pair[1]) || !namedRecessionYears.has(pair[2])))) return null;
    const before=text.slice(0,pair.index).trim().replace(/[, ]+$/,"")
      .replace(/ (?:in|during|across|around|between|through|over|for|from|at|after|at the start of|in the wake of|before and after) (?:the )?(?:(?:two |different )?(?:nber )?(?:recessions?|downturns?|peaks?)(?: of| in)? )?$/i,"")
      .replace(/ (?:in|during|across|around|between|through|over|for|from|at|after|at the start of|in the wake of)(?: the)?$/i,"")
      .replace(/ (?:fare|perform(?:ed)?|behave(?:d)?|move(?:d)?|change(?:d)?|look(?:ed)?|do|evolve(?:d)?|recover(?:ed)?|fell|rose|declined|increased)$/i,"");
    const after=text.slice(pair.index+pair[0].length).trim().replace(/^, ?/,"");
    const afterSeries=after.match(/^(?:for|in|of|using|with|showing) (.+)$/i)?.[1];
    const series=(afterSeries && (!before || /^(?:(?:the )?(?:recessions?|downturns?|peaks?)(?: in| of)?|in|between)$/i.test(before)) ? afterSeries : before)
      .replace(/^(?:me |us )?(?:the )?(?:(?:path|history|trajectory|comparison) of |what happened to |how (?:much |far )?|peak[- ]aligned )?/i,"")
      .replace(/ (?:paths?|trajector(?:y|ies)|side by side|on (?:one|the same) chart)$/i,"").trim();
    if (after && !afterSeries && !/^(?:(?:recession |business cycle )?peaks?|on (?:one|the same) chart|side by side|around (?:each|the) peak)$/i.test(after))
      return null;
    if (!series || /^(?:the )?(?:recessions?|downturns?|peaks?)$/i.test(series) ||
        /\b(?:average|benchmark|correlation|volatility|standard deviation)\b/i.test(series) && !cue) return null;
    return {action:"recessionCompare",series,episodes:[pair[1],pair[2]],mode,...timings};
  }
  function recessionOffset(date,offset) {
    const [year,month]=date.split("-").map(Number);
    const index=year*12+month-1+offset;
    return Math.floor(index/12)+"-"+String(index%12+1).padStart(2,"0");
  }
  function findRecession(year,periods,quarterly) {
    const recessions=periods.map(({start,end})=>{
      const peak=recessionOffset(start,-1);
      return {peak,trough:recessionOffset(end,-1)};
    });
    const dates=recessions.find(item=>item.peak.slice(0,4)===year) ||
      recessions.find(item=>item.peak.slice(0,4)<=year && year<=item.trough.slice(0,4));
    return dates && {...dates,anchor:quarterly ? quarterlyPeaks[dates.peak] : dates.peak};
  }
  function alignRecessionPaths(dates,values,episodes,{before,after,quarterly,mode}) {
    const step=quarterly ? 3 : 1;
    const offsets=Array.from({length:before+after+1},(_,i)=>i-before);
    const observations=new Map(dates.map((date,i)=>[date,values[i]]));
    const paths=episodes.map(episode=>{
      const base=observations.get(episode.anchor);
      if (mode!=="values" && (!Number.isFinite(base) || (mode!=="change" && base<=0))) return null;
      const calendar=offsets.map(offset=>recessionOffset(episode.anchor,step*offset));
      const points=calendar.map(date=>{
        const value=observations.get(date);
        if (!Number.isFinite(value)) return null;
        if (mode==="index") return 100*value/base;
        if (mode==="percent") return 100*(value/base-1);
        if (mode==="change") return value-base;
        return value;
      });
      return {...episode,calendar,points};
    });
    return {offsets,paths};
  }
  function lineDateRequest(text) {
    const target="((?:(?:historical|historic|benchmark) )?(?:average|mean)(?: line)?|(?:historical|historic|benchmark) line|(?:.+? )?event (?:line|marker|bar)|event|vertical (?:line|marker)|line|it)";
    const anchor="(?:at|in|on|from|through|to|until|as of|on the date of)";
    const setting=text.match(new RegExp("^(?:set|change|move) (?:the )?(start|end)(?: date)? of (?:the )?"+target+" "+anchor+" (.+)$","i"));
    const changing=setting || text.match(new RegExp("^(start|begin|end|stop|shorten|truncate|trim|extend|cut(?: off)?|clip|cap|limit|finish|move|shift) (?:the )?"+target+" "+anchor+" (.+)$","i"));
    if (!changing) return null;
    const [,verb,line,date]=changing;
    const edge=/^(?:start|begin)$/i.test(verb) ? "start" : /^(?:move|shift)$/i.test(verb) ? "move" : "end";
    const named=line.match(/^(.+?) event (?:line|marker|bar)$/i);
    const type=/^(?:line|it)$/i.test(line) ? "auto" : named || /^(?:event|vertical)\b/i.test(line) ? "event" : "average";
    return {action:"editLineDate",edge,type,date,...(named ? {label:cleanLabel(named[1])} : {})};
  }
  const frontWindow=new RegExp("^(?:from|between|for|over) "+baseDate+" (?:and|to|through|until|up to) "+baseDate+"\\s*[:,]\\s*(.+)$","i");
  const frontSince=new RegExp("^(since|starting from|through|up to) "+baseDate+"\\s*[:,]\\s*(.+)$","i");
  const recentLead=new RegExp("^(?:for |over |during )?(?:the )?"+past+" "+recentPeriod+"\\s*[:,]\\s*(.+)$","i");
  function leadingChartWindow(text) {
    const windowFirst=text.match(frontWindow);
    const sinceFirst=!windowFirst && text.match(frontSince);
    const recent=!windowFirst && !sinceFirst && text.match(recentLead);
    const match=windowFirst || sinceFirst || recent;
    if (!match) return null;
    const body=match[3];
    const suffix=windowFirst ? " between "+match[1]+" and "+match[2]
      : sinceFirst ? " "+match[1]+" "+match[2] : " over the last "+match[1]+" "+match[2];
    return {body,prefix:text.slice(0,-body.length),suffix};
  }
  const directRemoval=new RegExp("^"+removalVerb+" (.+)$","i");
  const referenceValue="([+-]?(?:\\d+(?:\\.\\d+)?|\\.\\d+))(?:\\s*-?\\s*)(?:%|percent|per cent|pct\\.?)";
  const referenceIssuer="(?:(?:fed(?:eral reserve)?|fomc)(?:'s)? )?";
  const targetNoun="(?:(?:long(?:er)?[- ]run )?(?:inflation |price stability )?(?:target|goal|objective|aim)(?: (?:line|marker))?)";
  const referenceNoun="(?:(?:horizontal|flat|dashed) )*(?:"+targetNoun+
    "|(?:inflation(?: rate)? )?(?:(?:benchmark|reference|threshold)(?: (?:line|marker|level))?|line|like|marker))";
  const referenceAfterValue=new RegExp("^"+referenceIssuer+"(?:(?:horizontal|flat|dashed) )*"+referenceValue+"(?: "+referenceNoun+")?$","i");
  const referenceBeforeValue=new RegExp("^"+referenceIssuer+referenceNoun+"(?: (?:at|of|for|on|set at|drawn at|is))? "+referenceValue+"(?: inflation)?$","i");
  const referenceLabel=new RegExp("^(?:the )?"+referenceIssuer+targetNoun+"$","i");
  const targetWords=/\b(?:target|goal|objective|aim)\b/i;
  function percentReference(text) {
    const detail=text.trim().replace(/^(?:an? |the )/i,"")
      .replace(/\btwo[ -](?=(?:percent|per cent|pct)\b)/gi,"2 ")
      .replace(/ (?:as (?:an? )?(?:(?:horizontal|flat|dashed) )?line|overlaid)$/i,"");
    const match=detail.match(referenceAfterValue) || detail.match(referenceBeforeValue);
    if (match && Number.isFinite(Number(match[1]))) return {level:Number(match[1]),target:targetWords.test(detail)};
    if (referenceLabel.test(detail)) return {level:2,target:true};
    return null;
  }
  const chartPositionTail=/ (?:off|from|out of) (?:(?:of )?(?:the |this |my |current |plotted )*)(?:chart|plot|graph|display|view)$/i;
  const plotNoun="(?:plot|graph|line|bars?|columns?|series|curve|trace)";
  const plotHead=new RegExp("^(?:"+plotNoun+") (?:of|for|showing|representing|tracking) (?:the )?","i");
  const plotTail=new RegExp(" "+plotNoun+"$","i");
  function removalTarget(text) {
    const request=text.match(directRemoval)
      || text.match(/^(?:take|pull|knock) (.+?) (?:off|out)(?: (?:of |from )?(?:(?:the|this|current|my) )?(?:chart|graph|plot|view))?$/i)
      || text.match(/^(?:leave|keep) (.+?) (?:out|off)(?: (?:of |from )?(?:(?:the|this|current|my) )?(?:chart|graph|plot|view))?$/i)
      || text.match(/^(?:stop (?:showing|plotting|displaying)|don't (?:show|plot|display)|i (?:don't|do not) want to see) (.+?)(?: anymore)?$/i);
    return request?.[1].replace(chartPositionTail,"").replace(/^(?:the |this |that |my )+/i,"").trim();
  }
  function referenceRemoval(target) {
    const value=target.match(referenceAfterValue) || target.match(referenceBeforeValue);
    if (value && Number.isFinite(Number(value[1])))
      return {action:"removeReference",level:Number(value[1]),targetOnly:targetWords.test(target)};
    if (referenceLabel.test(target)) return {action:"removeReference",targetOnly:true};
    if (/^(?:(?:all |every )?)(?:horizontal|reference|benchmark) lines?$/i.test(target))
      return {action:"removeReference",all:/^(?:all |every )/i.test(target)};
    return null;
  }
  const plotBeforeNext=new RegExp(" "+plotNoun+"(?= (?:and|plus) |\\s*,)","gi");
  function plottedRemoval(target) {
    return target.replace(plotHead,"").replace(plotBeforeNext,"").replace(plotTail,"").trim() || target;
  }
  const colorValue="(?:(?:"+colorStrength+" )?"+colorTone+" (?:shade of )?)?(?:[a-z]+|#[0-9a-f]{3,6}|(?:rgb|hsl)\\([^)]*\\))";
  const colorChange=new RegExp("^(?:change|set|make|switch|update|adjust) (?:(?:the|its) )?(?:(?:plot|line|bar|series) )?colou?r(?: (?:of|for|on) (.+?))?(?: (?:to|as) (?:an? |the )?(?:colou?r )?("+colorValue+"))?$","i");
  const colorPossessive=new RegExp("^(?:change|set|make|switch|update|adjust) (?:the )?(.+?)(?:'s)? (?:line |bar )?colou?r(?: (?:to|as) (?:an? )?("+colorValue+"))?$","i");
  const paintColor=new RegExp("^(?:colou?r|recolou?r|paint|make|turn|set|change|switch|render|draw|show|display|i want|i'd like|i would like|let's make) (.+?) (?:to (?:be )?|in |as |with |look |be |the colou?r |an? shade of )*(?:an? )?("+colorValue+")$","i");
  const useColor=new RegExp("^(?:use|apply|give|pick|choose|switch to|go with) (?:an? |the )?(?:colou?r )?("+colorValue+")(?: (?:shade|tone|colou?r))?(?: (?:for|to|on) (.+))?$","i");
  const styleChange=/^(?:make|turn|set|change|adjust|render|give) (.+?) (?:(?:to|as|in) )?(?:a (?:bit|little) |slightly |much |an? )?(lighter|darker|brighter|paler|deeper|thicker|thinner|bolder|wider|narrower|heavier|slimmer|more .+?)(?: (?:colou?r|shade|tone|hue))?(?: by (\d+(?:\.\d+)?) ?%)?$/i;
  const widthTerms="(?:thicker|thinner|bolder|wider|narrower|heavier|slimmer|finer|skinnier|bold)";
  const widthChoice=new RegExp("^(?:(?:use|apply|give|pick|choose|draw|switch to|go with) )?(?:an? )?(?:(?:slightly|much|a little|a bit) )?("+widthTerms+") (lines?|bars?|columns?)(?: (?:for|on|to) (.+))?$","i");
  const widthNamed=new RegExp("^(?:give|draw|render) (.+?) (?:an? )?("+widthTerms+") (lines?|bars?|columns?)$","i");
  const widthChange=/^(increase|raise|reduce|decrease|lower|cut) (?:the )?(?:(line|bar|column) )?(?:width|weight|thickness)(?: (?:of|for|on) (.+?))?(?: by (\d+(?:\.\d+)?) ?%)?$/i;
  const styleTargetType=target=>/\b(?:bars?|columns?)\b/i.test(target) ? "bar" : /\blines?\b/i.test(target) ? "line" : undefined;
  function styleAdjustment(text) {
    text=text.replace(new RegExp(" (\\d+(?:\\.\\d+)?) ?% ("+widthTerms+"|lighter|darker)$","i")," $2 by $1%");
    const phrase=text.match(styleChange);
    const short=text.match(/^(lighten|darken|thicken|thin(?: out)?|widen|narrow|bolden) (.+)$/i);
    const named=text.match(widthNamed);
    const choice=text.match(widthChoice) || (named && [null,named[2],named[3],named[1]]);
    const change=text.match(widthChange);
    if (!phrase && !short && !choice && !change) return null;
    const [,target,term,percentage]=phrase || (short && [null,short[2],({lighten:"lighter",darken:"darker",thicken:"thicker",thin:"thinner","thin out":"thinner",widen:"wider",narrow:"narrower",bolden:"bolder"})[short[1].toLowerCase()]])
      || (choice && [null,choice[3] || choice[2],choice[1]])
      || [null,change[3] || change[2] || "it",/^(?:increase|raise)$/i.test(change[1]) ? "wider" : "narrower",change[4]];
    const intent=term.toLowerCase();
    const generic=/^(?:(?:all|both|every|the|this|these|those|that|its|plotted) )*(?:(?:line |bar )?colou?r|(?:line )?(?:weight|width|thickness)|lines?|bars?|columns?|series|curve|plot|chart|it|them)$/i;
    const series=generic.test(target) ? "it" : plottedRemoval(target
      .replace(/^(?:the )?(?:(?:line |bar )?colou?r|(?:line )?(?:weight|width|thickness)) (?:of|for) /i,"")
      .replace(/(?:'s)? (?:line colou?r|bar colou?r|colou?r|line width|line weight)$/i,""));
    const factor=percentage===undefined ? .25 : Math.max(.01,Math.min(1,Number(percentage)/100));
    const width=new RegExp("^"+widthTerms+"$").test(intent);
    const color=/^(?:lighter|brighter|paler)$/.test(intent) ? "#ffffff" : /^(?:darker|deeper)$/.test(intent) ? "#000000"
      : intent.startsWith("more ") ? commandColor(intent.slice(5)) : undefined;
    if (!width && !color) return null;
    const adjustment=width ? {widthFactor:/^(?:thinner|narrower|slimmer|finer|skinnier)$/.test(intent) ? 1-factor : 1+factor} : {color,factor};
    const targetType=width && styleTargetType(choice?.[2] || change?.[2] || target);
    const allTargets=width && generic.test(target) && /\b(?:all|both|every|lines|bars|columns|them)\b/i.test(choice?.[2] || target);
    return {action:"color",series,adjustment,styleLabel:intent,...(targetType ? {targetType} : {}),...(allTargets ? {allTargets} : {})};
  }
  function colorRequest(text) {
    const explicit=text.match(colorChange) || text.match(colorPossessive);
    const reversed=text.match(useColor);
    const give=text.match(new RegExp("^give (.+?) (?:an? )?("+colorValue+") (?:line|bars?|colou?r|shade|tone)$","i"));
    const passive=text.match(new RegExp("^(.+?) (?:should be|should look|needs? to be|would look better in) ("+colorValue+")$","i"));
    const paint=text.match(paintColor);
    const shade=text.match(new RegExp("^(?:an? )?((?:"+colorStrength+" )?"+colorTone+" (?:shade of )?.+)$","i"));
    const matched=explicit || (reversed && [reversed[0],reversed[2],reversed[1]]) || give || passive || paint || (shade && [shade[0],undefined,shade[1]]);
    if (!matched) return null;
    let [,series,name]=matched;
    if (explicit && series && !name) {
      const tail=series.match(new RegExp("^(.+?) ("+colorValue+")$","i"));
      if (tail && commandColor(tail[2].toLowerCase())) [,series,name]=tail;
    }
    name=name?.toLowerCase();
    const color=name && commandColor(name);
    if (!explicit && !color) return null;
    if (series && /^(?:(?:the|its) )?(?:(?:plot|line|bar|series) )?colou?r$/i.test(series)) series=undefined;
    series=series?.replace(/^(.+)'s$/i,"$1").replace(/^(.+?) (?:plot|graph|line|curve|bars?|columns?)$/i,
      (label,subject)=>/^(?:(?:the|this|that|my|current|selected|plotted) ?)+$/i.test(subject) ? label : subject);
    return {action:"color",...(series ? {series} : {}),...(name ? {colorName:name,color} : {})};
  }
  const stackObject="(?:stack(?:ed)?(?: bars?| bar chart| bar graph| bar plot| columns?| chart)?|bar stacks?|stack(?:ing)? order|stacked contributions?|contributions?|components?|segments?|layers?|bars?|pieces?|sections?)";
  const stackSubject="(?:(?:the|these|those|my|current|plotted) )?"+stackObject;
  const stackPlacement="(?:(?:in|of) (?:the )?stack|(?:on|of) (?:the |this )?(?:stacked )?(?:bar )?(?:chart|graph|plot))";
  const stackDirection="(?:(?:from )?(top|bottom|base)[ -](?:to|up to)[ -](top|bottom|base))";
  const stackArrangeVerb="(?:reorder|re-order|rearrange|re-arrange|arrange|order|organize|organise|reorganize|reorganise|sort|set|change|adjust|reshuffle|shuffle|move around|restack|re-stack|resequence|switch up|change up|use|put|stack)";
  const stackMoveVerb="(?:put|place|move|shift|bring|send|set|stack|position|make|keep|use|leave|have|raise|lower|elevate|drop|push|pull|order|re-?order|arrange|re-?arrange|organi[sz]e|restack|slot|bump)";
  const stackOrdinal="(?:first|second|third|fourth|fifth|sixth|seventh|1st|2nd|3rd|[4-7]th)";
  const stackPosition="("+stackOrdinal+"|last|bottom|top|base|front|back|highest|lowest)";
  const stackSlot="(?:layer|bar|segment|component|position|spot|place|slot)";
  const stackOrdinalDirection="(?: (?:from|counting from) (?:the )?(top|bottom|base))?$";
  const stackMove=new RegExp("^"+stackMoveVerb+" (.+?) (?:(?:so (?:that )?it (?:is|goes|sits|comes)|sit|go|be) )?(?:(?:to|at|on|in|as|into) (?:the )?|the )?(?:very )?(?:"+stackSlot+" )?"+stackPosition+
    "(?: "+stackSlot+")?"+stackOrdinalDirection,"i");
  const stackNumberedMove=new RegExp("^"+stackMoveVerb+" (.+?) (?:to|at|in|into) (?:the )?(?:"+stackSlot+"|number) ([1-7]|one|two|three|four|five|six|seven)"+stackOrdinalDirection,"i");
  const stackStatedPosition=new RegExp("^(.+?) (?:should (?:be|go|sit|come)|goes|belongs|sits|comes) (?:on |at |in )?(?:the )?"+stackPosition+stackOrdinalDirection,"i");
  const stackPositionFirst=new RegExp("^"+stackMoveVerb+" (?:the )?"+stackPosition+" (?:"+stackSlot+" )?(?:for|to|with) (.+)$","i");
  const stackReverse=new RegExp("^(?:(?:reverse|invert|flip|switch around|turn upside down) (?:(?:the )?(?:order (?:of|in) )?"+stackSubject+
    "|(?:the )?order)(?: order)?|(?:put|show|sort|display|reorder|arrange|rearrange) "+stackSubject+" (?:in reverse(?: order)?|in (?:the )?opposite order|backwards?|upside down))$","i");
  const stackArrangeLead="(?:(?:the )?order (?:of|in) )?"+stackSubject+
    "(?: order)?(?: (?:as follows|like this|in (?:this|the following) order|to read|with|as|to|in))?";
  const stackArrange=new RegExp("^"+stackArrangeVerb+" "+
    stackArrangeLead+"(?: *[:=] *| )(.+)$","i");
  const stackListPrefix=new RegExp("^"+politeLead+"(?:"+stackArrangeVerb+" "+
    stackArrangeLead+"|stack(?:ing)? order|"+stackDirection+")(?= |[:=]|$)","i");
  const stackOrderPrompt=new RegExp("^(?:"+stackArrangeVerb+" "+stackSubject+
    "|(?:change|set|adjust) (?:the )?order(?: of "+stackSubject+")?|(?:change|adjust) how (?:the |these )?bars are stacked|"+
    "(?:rearrange|reorder|restack)(?: them| it)?)$","i");
  function stackOrderOperand(typed) {
    const head=typed.match(stackListPrefix)?.[0];
    if (!head || /;|\bthen\s+(?:show|plot|add|include|overlay|remove|change|set|make|switch|reorder|reverse|filter|detrend)\b/i.test(typed)) return null;
    let tail=typed.slice(head.length);
    const direction=tail.match(new RegExp("^ +"+stackDirection+"(?= |[:=]|$)","i"))?.[0] || "";
    tail=tail.slice(direction.length);
    const delimiter=tail.match(/^(?: *[:=] *| +)/)?.[0];
    const names=delimiter ? tail.slice(delimiter.length) : "";
    const prefix=head+direction+(delimiter?.trim() && !delimiter.endsWith(" ") ? delimiter+" " : delimiter || ": ");
    return {prefix,names};
  }
  const stackListOnly=new RegExp("^(?:stack|(?:use|set|change to) (?:this|the following) (?:stack )?order(?: *:)?|"+
    stackObject+" (?:order|in (?:this|the following) order|from bottom to top|from top to bottom)(?: *:)?)(?: | *: *)(.+)$","i");
  const stackSort=new RegExp("^(?:(?:sort|rank|order|arrange|reorder|rearrange|organize|organise|show) "+stackSubject+" (?:in |by |from )?|(?:sort|rank|order) by )(alphabetically|alphabetical(?: order)?|a[- ]?(?:to[- ]?)?z|z[- ]?(?:to[- ]?)?a|"+
    "reverse alphabetical(?: order)?|largest to smallest|smallest to largest|highest to lowest|lowest to highest|"+
    "largest first|smallest first|biggest first|descending(?: order)?|ascending(?: order)?|"+
    "(?:by )?(?:absolute(?: contribution)?(?: size| value| magnitude)?|(?:contribution )?size|magnitude)(?: (?:largest|smallest) first)?)$","i");
  const plottedStackSubject="(?:(?:the|these|those|both|all|two|three|four|five|current|selected|plotted) )*(?:contribution (?:series|bars|components)|contributions?|series|bars|components|them)";
  const plottedStackPosition="(?:together|(?:on|over) top of (?:each other|one another)|one (?:on top of|above|over) the other|vertically|into (?:a|one) stack)";
  const stackPlotted=new RegExp("^(?:"+politeLead+")(?:stack "+plottedStackSubject+"(?: "+plottedStackPosition+")?|combine "+plottedStackSubject+" into (?:a|one) stack|"+
    "(?:lay|layer|put|place|pile|arrange|plot|draw) "+plottedStackSubject+" "+plottedStackPosition+"|"+
    "(?:show(?: me)?|make|plot|draw|display|switch) "+plottedStackSubject+" (?:as|to|in|into) (?:a )?stacked (?:bars?|bar chart|columns?))$","i");
  const unstackPlotted=new RegExp("^"+politeLead+"(?:(?:unstack|separate) "+plottedStackSubject+"|"+
    "(?:show(?: me)?|put|lay|plot|display) "+plottedStackSubject+" side[- ]by[- ]side)$","i");
  function stackContributionAdd(text) {
    const position="(?:on top(?: of (?:the )?(?:current |existing )?(?:bars?|stack|chart))?|onto (?:the )?(?:current |existing )?(?:bars?|stack|chart)|into (?:the )?(?:current |existing )?stack)";
    const match=text.match(new RegExp("^(?:stack (?:on|onto|in)|add to (?:the )?stack) (.+?)(?: "+position+")?$","i"))
      || text.match(new RegExp("^(?:stack|layer|add|include) (.+?) "+position+"$","i"));
    if (!match) return null;
    const parts=match[1].split(/\s*,\s*(?:and )?|\s+(?:and|plus|along with)\s+|\s*&\s*/i).map(name=>{
      const key=name.toLowerCase().replace(/\bnon[ -]?cyclical\b/g,"acyclical").replace(/-/g," ");
      const part=key.match(/^(?:(?:the|core|headline|pce) )*(supply|demand|ambiguous|cyclical|acyclical)(?: driven)?(?: (?:inflation|core|headline|pce|contributions?|series|components?|parts?|bars?))*$/);
      return part && {group:part[1],basis:key.match(/\b(?:core|headline)\b/)?.[0]};
    });
    return parts.every(Boolean) ? {action:"stackContributionAdd",parts} : null;
  }
  function plottedPosition(text,total) {
    const key=(text || "").replace(/^(?:the |number |series |line |bar )+/i,"")
      .replace(/ (?:one|series|lines?|bars?|curve|trace|plot)$/i,"").trim().toLowerCase();
    if (key==="last" || key==="final") return total-1;
    const order=["first","second","third","fourth","fifth"].indexOf(key);
    if (order>=0) return order;
    return /^(?:[1-5]|1st|2nd|3rd|4th|5th)$/.test(key) ? Number(key[0])-1 : undefined;
  }
  const axisDescription="(?:(?:(?:right|left)(?:[- ]hand(?:[- ]side)?|[- ]side)?|primary|secondary|first|second)(?:[- ](?:(?:y[- ]?)?axis|scale))?|[rl]hs|[rl]ha|y[12]|(?:y[- ]?)?axis [12])";
  const axisMove="(?:put|place|move|shift|send|switch|change|set|assign|map|plot|draw|display|show|add|use|keep|have|make)";
  function axisRequest(text) {
    const phrase=text.replace(/ (?:on|in) (?:the |this |my )?(?:chart|plot|graph)$/i,"");
    const generic=phrase.match(new RegExp("^(?:"+axisMove+" )?(?:(?:it |this |that )?(?:on|onto|to) )?(?:the )?("+axisDescription+")$","i"));
    const after=!generic && phrase.match(new RegExp("^(?:"+axisMove+" )?(.+?) (?:on|onto|to|over to|over on|on to|against|using|with|over onto|on the side of|→) (?:the |a |its )?("+axisDescription+")$","i"));
    const before=!generic && !after && phrase.match(new RegExp("^(?:(?:use|put|set|make|choose|select|assign|switch to|change to) )?(?:the )?("+axisDescription+") (?:for|to|with) (.+)$","i"));
    const side=after?.[2] || before?.[1] || generic?.[1];
    if (!side) return null;
    const axis=/^(?:right|secondary|second|rh[sa]|y2|(?:y[- ]?)?axis 2)/i.test(side) ? "right" : "left";
    const series=(after?.[1] || before?.[2] || "it")
      .replace(/^(?:the )?(?:y[- ]?)?axis (?:for|of) /i,"")
      .replace(/'s (?:y[- ]?)?axis$/i,"")
      .replace(/ (?:goes|belongs|should (?:go|be))$/i,"");
    return {action:"axis",axis,series};
  }
  function axisSuggestions(typed) {
    const direction=typed.match(new RegExp("^("+politeLead+"(?:put|place|move|shift|send|switch|assign|set) .+? (?:on|onto|to|over to|over on|using|with) (?:the )?)([a-z- ]*)$","i"));
    if (!direction) return [];
    return ["right axis","left axis","secondary axis","primary axis"].map(side=>direction[1]+side)
      .filter(choice=>choice.length>typed.length && choice.toLowerCase().startsWith(typed.toLowerCase()));
  }
  function stackOrderRequest(text) {
    const action="reorderStack";
    if (stackReverse.test(text)) return {action,operation:"reverse"};
    const sort=text.match(stackSort);
    if (sort) {
      const key=sort[1].toLowerCase();
      const by=key.startsWith("alphabet") || /^a[- ]?(?:to[- ]?)?z$/.test(key) ? "alphabetical" :
        /^(?:reverse alphabetical|z[- ]?(?:to[- ]?)?a)/.test(key) ? "reverseAlphabetical" :
        /magnitude|absolute|size/.test(key) ? key.endsWith("smallest first") ? "magnitudeAscending" : "magnitude" :
        /^(?:smallest|lowest|ascending)/.test(key) ? "ascending" : "descending";
      return {action,operation:"sort",by};
    }
    if (stackOrderPrompt.test(text)) return {action,operation:"askOrder"};
    const body=text.replace(new RegExp(" "+stackPlacement+"$","i"),"");
    const swap=body.match(/^(?:swap|switch|exchange|trade)(?: (?:the )?(?:places|positions) (?:of|for|between))? (?:(?:the )?order of |(?:the )?positions? of )?(.+ (?:and|with|for) .+)$/i);
    if (swap) return {action,operation:"swap",names:swap[1]};
    const positions={first:0,bottom:0,base:0,front:0,lowest:0,second:1,third:2,fourth:3,fifth:4,sixth:5,seventh:6,
      last:-1,top:-1,back:-1,highest:-1};
    const positionIndex=value=>positions[value.toLowerCase()] ??
      (/^[1-7]/.test(value) ? Number(value[0])-1 : ["one","two","three","four","five","six","seven"].indexOf(value.toLowerCase()));
    const positionList=body.match(/^(?:put|place|move|set|position) (.+)$/i)?.[1];
    if (positionList) {
      const marks=[...positionList.matchAll(/(.+?) (first|second|third|fourth|fifth|last|top|bottom)(?:\s*(?:,\s*(?:(?:and |then )+)?| and (?:then )?| then )|$)/gi)];
      if (marks.length>1 && marks.map(mark=>mark[0]).join("")===positionList) {
        return {action,operation:"positions",moves:marks.map(mark=>({
          series:mark[1].replace(/^(?:put|move|place) /i,""),position:positions[mark[2].toLowerCase()],
        }))};
      }
    }
    const move=body.match(stackMove) || body.match(stackNumberedMove)
      || (!viewOperand(body) && !/^(?:add|include|overlay|superimpose|superpose|layer) /i.test(body) &&
        (body.match(stackStatedPosition) || body.match(/^(.+?) (?:on|at) (?:the )?(?:very )?(top|bottom|base)$/i)))
      || body.match(new RegExp("^i(?: want| would like|'d like) (.+?) (?:to be |to go )?(?:on |at |in )?(?:the )?"+stackPosition+stackOrdinalDirection,"i"));
    if (move) {
      const position=positionIndex(move[2]);
      const series=move[1].replace(/^i (?:want|would like) |^i'd like /i,"");
      return {action,operation:"position",series,position:/^top$/i.test(move[3]) && position>=0 ? -1-position : position};
    }
    const positionFirst=body.match(stackPositionFirst);
    if (positionFirst) return {action,operation:"position",series:positionFirst[2],position:positionIndex(positionFirst[1])};
    const endPosition=body.match(/^(?:move|shift|send|bring|push|pull|raise|lower|bump) (.+?) all the way (up|down)$/i)
      || body.match(/^(?:keep|put|place|leave) (.+?) (above|below) (?:all the others|everything else|the rest)$/i);
    if (endPosition)
      return {action,operation:"position",series:endPosition[1],position:/up|above/i.test(endPosition[2]) ? -1 : 0};
    const topWith=body.match(/^top (?:(?:it|this|the stack) )?with (.+)$/i);
    if (topWith) return {action,operation:"position",series:topWith[1],position:-1};
    const step=body.match(/^(?:move|shift|bump|bring) (.+?) (?:(?:one|a) (?:place|spot|position|layer) (up|down)|(up|down) (?:one|a)(?: (?:place|spot|position|layer))?)$/i);
    if (step) return {action,operation:"step",series:step[1],direction:/up/i.test(step[2] || step[3]) ? 1 : -1};
    const end=body.match(/^(?:start|begin|end|finish|open|close) (?:(?:the )?(?:stack|bars|chart) )?with (.+)$/i);
    if (end) return {action,operation:"position",series:end[1],position:/^(?:start|begin|open)/i.test(body)?0:-1};
    const relative=body.match(new RegExp("^"+stackMoveVerb+" (.+?) (?:directly |right |just |immediately )?(above|over|on top of|after|below|under|underneath|beneath|before|ahead of|behind) (.+)$","i"));
    if (relative && !overlayPosition.test(body)) {
      const after=/^(?:above|over|on top of|after)$/i.test(relative[2]);
      return {action,operation:"move",series:relative[1],other:relative[3],after};
    }
    const qualified=body.match(new RegExp(" "+stackDirection+"$","i"));
    const ordered=qualified ? body.slice(0,qualified.index) : body;
    const prefix=ordered.match(stackArrange) || ordered.match(stackListOnly) ||
      ordered.match(/^(?:top[- ]to[- ](?:bottom|base)|(?:bottom|base)[- ]to[- ]top)\s*:\s*(.+)$/i);
    if (!prefix) return null;
    let names=prefix[1].replace(/^order\s*[:=]\s*/i,"");
    const leading=names.match(new RegExp("^"+stackDirection+"(?: *[:,] *)? ","i"));
    if (leading) names=names.slice(leading[0].length);
    if (!/(?:,|>|→|\b(?:and|then)\b)/i.test(names)) return null;
    const topFirst=/top[- ](?:to|up to)[- ](?:bottom|base)/i.test(text);
    return {action,operation:"list",names,topFirst};
  }
  const fullHistoryWindow="(?:all (?:time|(?:(?:available|historical|recorded) )?(?:data|history|years|months|dates|periods|observations))|(?:the )?(?:entire|full|whole) (?:data ?set|history|series|sample|period|time span)|every (?:available |recorded )?(?:observation|year|month|data point))";
  const fullHistoryOrigin="(?:from the (?:beginning|start)|from start to finish|since inception|since (?:the )?(?:series|data|records) (?:began|started)|as far back as (?:possible|it goes))";
  const fullHistoryTail=new RegExp(" (?:(?:(?:for|over|across|using|with) )?"+fullHistoryWindow+"|"+fullHistoryOrigin+")$","i");
  const fullHistoryOnly=new RegExp("^"+politeLead+"(?:(?:show(?: me)?|plot|display|view) )?(?:(?:(?:for|over|using) )?"+fullHistoryWindow+"|"+fullHistoryOrigin+")$","i");
  const recessionQuestions=[
    /^(?:are we|is (?:america|(?:the )?(?:(?:u\.?s\.?|united states)(?: economy)?|economy))) (?:(?:already|currently|now|really|officially|still) )*(?:in|entering|heading (?:into|for)|slipping into|going into) (?:a )?recession$/i,
    /^(?:have we|has (?:the )?(?:economy|u\.?s\.?)) (?:entered|slipped into|gone into) (?:a )?recession$/i,
    /^(?:has (?:a|the) recession (?:started|begun)|is there (?:a )?recession)$/i,
  ];
  const macroTopicAliases={
    headline:["inflation","headline inflation","overall inflation","price growth","rising prices","price increases","cost of living","inflation trends","price trends","inflation rate","prices"],
    unrate:["labor market","labour market","job market","jobs market","labor conditions","labour conditions","employment conditions","labor market conditions","unemployment","joblessness"],
    real_gdp:["economy","overall economy","real activity","economic activity","economic growth","output growth","economic output","growth in the economy","economic performance","aggregate growth","gdp","real gdp","gdp growth"],
    real_pce:["consumer spending","household spending","consumption","real consumer spending","household consumption","personal consumption","consumer demand","consumer outlays","household demand","personal spending"],
    ces0500000003:["wages","pay","wage growth","earnings growth","pay growth","workers pay","worker pay","hourly earnings","hourly wages","wage trends"],
    real_residential:["housing investment","residential investment","homebuilding","home building","housing construction","new home construction","residential construction","residential building","investment in housing","home construction"],
    real_business:["business investment","capital spending","business spending on capital","business capex","private nonresidential investment","nonresidential investment","corporate investment","investment by businesses","business capital spending","business fixed investment"],
    industrial_production:["industrial production","industrial output","factory output","manufacturing output","factory production","manufacturing production","industrial activity","industrial growth","factory activity","factory sector output"],
    jtsjor:["job openings","open jobs","job vacancies","vacancies","unfilled jobs","job opening rates","open positions","job openings rate","vacant jobs","unfilled positions"],
    payems_change:["employment","jobs","payrolls","payroll employment","job growth","employment growth","payroll growth","nonfarm jobs","job creation"],
    exp_mich_1:["inflation expectations","expected inflation","household inflation expectations","consumer inflation expectations","expectations for inflation","expectations about prices","inflation beliefs","expectations of inflation","inflation outlook","consumer price expectations"],
    gscpi:["supply chains","supply chain pressure","supply chain pressures","supply chain conditions","supply chain stress","supply bottlenecks","supply chain bottlenecks","supply chain disruptions","shipping bottlenecks","global supply chains"],
  };
  const macroTopicIds=new Map(Object.entries(macroTopicAliases).flatMap(([id,names])=>names.map(name=>[name,id])));
  function macroTopicId(topic) {
    return macroTopicIds.get(topic.toLowerCase().trim()
      .replace(/^(?:(?:the|u\.?s\.?|usa|united states|american|domestic) +)+/,"")
      .replace(/ (?:data|numbers|figures|indicators|statistics)$/,"")
      .replace(/\b(?:inflaiton|infaltion|inflaton|infaltoin)\b/g,"inflation")
      .replace(/\b(?:markte|makret)\b/g,"market"));
  }
  const macroJoin=/\s*,\s*(?:and\s+)?|\s*&\s*|\s+(?:and|annd|along with|alongside|as well as|together with|compared (?:with|to)|versus|vs\.?|against|plus|with)\s+/i;
  const macroLead=new RegExp("^(?:(?:(?:quick question|just curious|by the way)[:,]?|please|kindly|"+
    "(?:can|could|would|will) you|for the (?:u\\.?s\\.?|united states)) +)*(?:(?:"+
    "(?:show|give|tell|plot|graph|chart|display|compare|pull up|bring up|let me see|let me look at)(?: (?:me|us))?"+
    "(?: (?:a chart|the data|some numbers|a picture|an overview|an update|a quick look) (?:of|for|on|at|about))?|"+
    "what about|how about|what do we know about|what do the (?:numbers|data) say about|what are the latest (?:numbers|figures) on|"+
    "(?:what is|what's|whats)(?: (?:happening|going on|up) with)?|how are|how is|how's|hows|"+
    "(?:i want|i would like|i'd like|we want) (?:to see|to look at|to know about)|"+
    "(?:an overview|a quick look|an update|data|numbers|figures|indicators|a chart) (?:of|for|on|at|about)) +)?(?:both +)?","i");
  const macroTail=/\s+(?:doing|looking|shaping up|trending|holding up|moving|on (?:one|the same) chart|together|side by side|right now|as of today|at the moment|these days|in the latest data|using the latest data|recently|currently|today|lately|now|please|if possible|thanks|thank you)$/i;
  function broadMacroChart(text,period) {
    if (text.length>320 || !macroJoin.test(text)) return null;
    let request=text.toLowerCase().replace(/[’‘ʼ]/g,"'").replace(/\s+/g," ").replace(macroLead,"");
    let previous;
    do { previous=request; request=request.replace(macroTail,""); } while (request!==previous);
    const topics=request.split(macroJoin);
    if (topics.length<2 || topics.length>5) return null;
    const ids=topics.map(macroTopicId);
    if (ids.some(id=>!id) || new Set(ids).size!==ids.length) return null;
    return {action:"briefingChart",broadTopics:ids,type:"line",period};
  }
  const relationshipNoun="(?:relationship|link|connection|association|correlation|co[ -]?movement|(?:how )?closely related)";
  const relationshipBetween=new RegExp("^(?:(?:what is|show(?: me)?|tell me|explain|describe|plot|chart|is there|has there been|can i see) )?"+
    "(?:(?:an?|the|any|some|much of a) )?(?:(?:positive|negative|inverse|linear|strong|weak|historical|statistical) )?"+
    relationshipNoun+" (?:between|among|of|for|across|linking) (.+)$","i");
  const relationshipMove=/^(?:(?:how(?: closely| often)? (?:do|did|does|are|were|have|has)|do|did|does|are|were|have|has|whether) )?(.+?) (?:(?:tend|trend) to |usually |typically |generally |historically )?(?:mov(?:e|ed|ing) together(?: or (?:in )?opposite directions)?|move in (?:the (?:same|opposite)|opposite) directions?|co[ -]?move|track (?:each other|one another)|go together|go hand in hand|rise and fall together|go up and down together|rise together|fall together|move in sync|move in tandem|follow (?:each other|one another)|correlate(?:d)?(?: with (?:each other|one another))?|(?:related|linked|connected|associated)(?: (?:to )?(?:each other|one another))?)$/i;
  const relationshipTo=/^(?:(?:how(?: closely)? (?:is|are|was|were|does|do|did)|is|are|was|were|does|do|did|show(?: me)? how|tell me how) )?(.+?) (?:relate(?:s|d)? to|link(?:s|ed)? to|connected (?:to|with)|associated with|correlat(?:e|ed|es) with|tracks with|moves? with|tied to|inversely related to) (.+)$/i;
  const correlationQuestion=/^(?:how (?:closely )?correlated (?:are|were)|how (?:closely )?related are|what does the relationship look like for) (.+)$/i;
  const relationshipContext=new RegExp("^(?:"+pairReference+"|they|both of them)$","i");
  function relationshipRequest(text,period,months) {
    const phrase=text.replace(/^(?:(?:i(?:'d| would) like to know|i wonder|i(?:'m| am) curious|can you tell me)(?: whether| if)? )/i,"")
      .replace(/ (?:historically|over time|in the data|on average|in the same chart|in general|in recent years|right now|please)$/i,"");
    // Explicit statistical commands retain their existing behavior on the plotted series.
    if (/^(?:calculate|compute|find|report|work out) (?:the )?(?:pearson )?correlation (?:between|of|for|across|among) /i.test(phrase))
      return null;
    const pair=phrase.match(relationshipBetween)?.[1] || phrase.match(relationshipMove)?.[1] || phrase.match(correlationQuestion)?.[1];
    const direct=!pair && phrase.match(relationshipTo);
    const series=pair || direct?.[1];
    if (!series) return null;
    if (!direct && relationshipContext.test(series)) return {action:"plottedStatistic",kind:"correlation",period,
      ...(months===undefined ? {} : {months})};
    if (!direct && !/\s+(?:and|with|against|versus|vs\.?)\s+|\s*[,&]\s*/i.test(series)) return null;
    return {action:"briefingChart",series,other:direct?.[2],relationship:true,kind:"correlation",type:"line",period,months};
  }
  const industryAliases=[
    ["goods producing","goods producers","goods sector","goods production"],
    ["mining and logging","mining","mining logging","logging and mining","mines"],
    ["natural resources and mining","natural resources and mines","resources and mining"],
    ["construction","building construction","building trades","builders","building industry","constrution","constuction"],
    ["manufacturing","factories","factory workers","factory","manufacturers","manufacturing plants","manufaturing"],
    ["trade transportation and utilities","trade transport and utilities","trade transportation utilities","trade transport utilities","transportation trade and utilities","ttu"],
    ["information","information services","information industry","information sector"],
    ["financial activities","finance","financial sector","financial services","finance and insurance"],
    ["professional and business services","business and professional services","professional business services","professional services","business services"],
    ["private education and health services","education and health services","education and health","education and healthcare","education health and social services","private education and health","health and education"],
    ["leisure and hospitality","hospitality and leisure","leisure hospitality","hospitality","leisure"],
    ["other services","miscellaneous services"],
    ["temporary help services","temporary help","temp help","temp agencies","staffing agencies"],
    ["durable goods","durable manufacturing","durable goods manufacturing","durables"],
    ["nondurable goods","non durable goods","nondurable manufacturing","nondurable goods manufacturing","nondurables"],
    ["wholesale trade","wholesale","wholesalers"],
    ["retail trade","retail","retailers","retail stores"],
    ["health care and social assistance","healthcare and social assistance","health care","healthcare","health care sector"],
    ["private educational services","private education","private schooling","private education services"],
    ["federal","federal government","federal agencies","federal civilian government"],
    ["state government","state agencies","state public sector"],
    ["local government","municipal government","local public sector","municipalities"],
    ["government","public sector","government sector","public employment"],
    ["state and local government","state and local","state local government"],
    ["total private","private sector","private industry","private businesses","all private industry"],
    ["total nonfarm","all nonfarm","nonfarm","non farm","all industries","overall nonfarm"],
    ["service providing industries","service providing","service sector","services sector","private services"],
    ["construction and mining","mining and construction"],
    ["finance and business services","financial and business services"],
    ["leisure and hospitality and other services","leisure hospitality and other services"],
    ["public administration","public admin"],
    ["trade and transportation","trade and transport"],
    ["production and manufacturing","production manufacturing"],
    ["administrative assistance","admin assistants"],["childcare","child care"],["cleaning and sanitation","cleaning"],
    ["community and social service","community and social services"],["customer service","customer support"],
    ["dental","dentistry"],["education and instruction","teaching"],["food preparation and service","food service"],
    ["installation and maintenance","maintenance"],["loading and stocking","stocking"],["management","managers"],
    ["medical technician","medical technicians"],["nursing","nurses"],["personal care and home health","home health"],
    ["security and public safety","public safety"],["therapy","therapists"],["overall"],["all civilian","civilian workers"],
  ];
  const industryNames=new Map(industryAliases.flatMap(([canonical,...aliases])=>[canonical,...aliases].map(alias=>[alias,canonical])));
  const industrySearchNames=new Map(industryAliases.map(names=>[names[0],names]));
  const industryJoin=/\s*,\s*(?:and\s+)?|\s*&\s*|\s+(?:and|versus|vs\.?|against|alongside)\s+/gi;
  function industryKey(value) {
    const key=value.toLowerCase().replace(/’/g,"'").replace(/\s*&\s*/g," and ").replace(/['.]/g,"")
      .replace(/[^a-z0-9]+/g," ").trim().replace(/^(?:(?:the|for the|u s|us|usa|american|domestic) )+/,"");
    const short=key.replace(/ (?:industry|sector|workers|employees|firms|companies|businesses)$/,"");
    return industryNames.get(key) || industryNames.get(short) || short;
  }
  function laborIndustryCatalog(items) {
    const sectors=new Map();
    function add(s,sector,measure,provider) {
      const key=industryKey(sector);
      if (!sectors.has(key)) sectors.set(key,[]);
      sectors.get(key).push({id:s.id,sector,measure,provider});
    }
    for (const s of items) {
      const hourly=s.name.match(/^Average Hourly Earnings of All Employees, (.+)$/i);
      const weekly=s.name.match(/^Average Weekly Earnings of All Employees, (.+)$/i);
      const real=s.name.match(/^Real Average (Hourly|Weekly) Earnings of All Employees, (.+?) \(CPI-adjusted\)$/i);
      const jobs=s.name.match(/^All Employees, (.+?) · Monthly change$/i);
      const eci=s.name.match(/^Employment Cost Index: Wages and Salaries(?: for |: )(.+)$/i);
      const atlanta=s.id.startsWith("wgt_industry_") && s.name.match(/^Wage Growth Tracker: (.+)$/i);
      const adp=s.id.startsWith("adp_sector_") && s.name.match(/^ADP Pay Insights: (.+) \((base|gross) pay\)$/i);
      const indeed=s.id.startsWith("indeed_") && s.name.match(/^Indeed Wage Tracker: (.+) \(monthly\)$/i);
      if (hourly) add(s,hourly[1],"hourly","bls");
      if (weekly) add(s,weekly[1],"weekly","bls");
      if (real) add(s,real[2],"real "+real[1].toLowerCase(),"bls");
      if (jobs && s.id.endsWith("_change")) add(s,jobs[1],"employment","bls");
      if (eci) add(s,eci[1].replace(/^Private industry workers in /i,"").replace(/: All Workers$/i,"")
        .replace(/^Private Industry Workers$/i,"Total private").replace(/^All Civilian workers in All industries and occupations$/i,"All civilian"),"wages","eci");
      if (atlanta) add(s,atlanta[1],"wages","atlanta");
      if (adp) add(s,adp[1],adp[2].toLowerCase(),"adp");
      if (indeed) add(s,indeed[1],"wages","indeed");
    }
    return sectors;
  }
  const industryWageWords="(?:average hourly earnings|average weekly earnings|hourly (?:wages?|earnings|pay)|weekly (?:wages?|earnings|pay)|(?:wages?|pay|earnings|salar(?:y|ies)) (?:growth|levels?)|wages and salaries|wage growth tracker|wages?|earnings|pay|salar(?:y|ies))";
  const industryJobWords="(?:nonfarm payrolls|payroll jobs|payroll employment|employment growth|employment levels?|job growth|job gains?|job loss(?:es)?|job changes?|jobs added|jobs lost|jobs created|employment|payrolls?|jobs|headcount)";
  const industryJoint="(?:"+industryJobWords+" and "+industryWageWords+"|"+industryWageWords+" and "+industryJobWords+")";
  const industryMeasure="("+industryJoint+"|(?:(?:real|nominal|posted|base|gross) )?"+industryWageWords+"|"+industryJobWords+")";
  const industryFirst=new RegExp("^"+industryMeasure+" (?:in|for|within|across|among|of|at|from) (.+)$","i");
  const industryLast=new RegExp("^(.+?) "+industryMeasure+"$","i");
  const industryJobs=new RegExp("^"+industryJobWords+"$","i");
  const industryBoth=new RegExp("^"+industryJoint+"$","i");
  const industryProvider=/\b(?:adp(?: pay insights)?|atlanta(?: fed)?(?: wage growth tracker)?|indeed(?: wage tracker)?|bls|employment cost index|eci)\b/gi;
  function industryRequest(text,period,months) {
    let phrase=text.toLowerCase().replace(/^what(?:'s| is) /i,"what is ");
    const providerName=phrase.match(industryProvider)?.[0];
    const provider=providerName && ({employment:"eci",eci:"eci"}[providerName.split(" ")[0]] || providerName.split(" ")[0]);
    if (provider) phrase=phrase.replace(industryProvider,(word,offset,full)=>
      /^(?: |$)(?:in|for|within|of)\b/i.test(full.slice(offset+word.length)) ? "wages" : "").replace(/ +/g," ").trim()
      .replace(/ (?:according to|as measured by|from|using|via|data from)(?: the)?$/i,"");
    const payQuestion=phrase.match(/^(?:how much|show) (?:do|did|are|were) (?:people (?:working )?in (.+?)|(.+?) (?:workers|employees|staff)) (?:earn|make|paid|get paid)(?: per hour| per week)?$/i)
      || phrase.match(/^what (?:do|did|are) (.+?) (?:workers|employees) (?:earn|make|paid|get paid)$/i)
      || phrase.match(/^(?:what|show) (?:does|did) (.+?) pay(?: per hour| per week)?$/i);
    const jobsQuestion=phrase.match(/^how many jobs (?:did|has|have|does) (.+?) (?:add|lose|gain|shed|create)(?: last month)?$/i)
      || phrase.match(/^how many jobs (?:were|are) (?:added|lost|created) (?:in|by|across) (.+)$/i)
      || phrase.match(/^(?:is|was|are|were) (.+?) (?:adding|losing|shedding|creating|gaining) jobs$/i);
    const headcount=phrase.match(/^how many (?:people|workers|employees) (?:work|are employed) (?:in|for|across) (.+)$/i);
    const leading=phrase.replace(/^(?:what (?:is|are|were|was|about|do|did)|how (?:is|are|were|was)|(?:show|give|tell|plot|graph|chart|display|compare|pull up|bring up)(?: me| us)?|(?:i want|i'd like|i would like) to see|let me see)\s+/i,"")
      .replace(/^(?:(?:the |a |some )?(?:data|figures|numbers|trends|chart|graph) (?:on|for|of|about) |the )/i,"")
      .replace(/ (?:look like|like) (?=(?:in|for|within|across|among|at) )/i," ")
      .replace(/ (?:looking like|doing|looking|so far|these days|currently|recently|lately|right now|today|last month|please)$/i,"");
    const trend=leading.match(/^(?:are|is|have|has) (.+?) (?:up|down|growing|rising|falling|increasing|decreasing|gone up|gone down|changed)$/i);
    const query=seriesQuery(trend?.[1] || leading);
    const name=query.name.replace(/ (?:in|at|on|as)$/i,"");
    const first=name.match(industryFirst), last=!first && name.match(industryLast);
    const sector=payQuestion?.[1] || payQuestion?.[2] || jobsQuestion?.[1] || headcount?.[1] || first?.[2] || last?.[1];
    if (!sector || /^(?:what|which|how|is|are|by|compare|show)\b|\b(?:on the chart|per unemployed|and salaries)$|\b(?:the economy|the data|this chart|this series|these series|levels|its|their)\b/i.test(sector)) return null;
    if (/^(?:(?:the|different|various) )*(?:industry|industries|sectors?)$/i.test(sector)) return null;
    if (last && !industryNames.has(industryKey(sector)) && !sector.split(/\s+(?:and|versus|vs\.?)\s+|\s*,\s*/i)
      .every(part=>industryNames.has(industryKey(part)))) return null;
    const label=first?.[1] || last?.[2] || "";
    const employment=Boolean(jobsQuestion || headcount || industryJobs.test(label));
    const weekly=/\bweekly\b/.test(label) || /per week$/.test(phrase);
    const measure=industryBoth.test(label) ? "both" : employment ? "employment" : /^real\b/.test(label) ? "real "+(weekly ? "weekly" : "hourly") :
      weekly ? "weekly" : /\bhourly\b/.test(label) || payQuestion ? "hourly" : /\bposted\b/.test(label) ? "posted" :
        /\bbase\b/.test(label) ? "base" : /\bgross\b/.test(label) ? "gross" : "wages";
    const rate=payQuestion || headcount || /\blevels?\b/.test(label) ? "level" : query.rate;
    return {action:"industry",sector,measure,provider,rate,period,months};
  }
  function industryCompletionOperand(input) {
    const unfinished=/(?:\b(?:in|for|within|across|among|of|at|from|and|versus|against|alongside)|\bvs\.?|,)\s*$/i.test(input);
    const placeholder="industryplaceholder";
    const probe=unfinished ? input.trimEnd()+" "+placeholder : input.trimEnd();
    const command=industryRequest(probe.replace(new RegExp("^"+politeLead,"i"),""));
    if (!command) return null;
    const sector=command.sector;
    if (!probe.toLowerCase().endsWith(sector)) return null;
    const prefix=probe.slice(0,probe.length-sector.length);
    return {command,prefix,sector:unfinished ? probe.slice(prefix.length,-placeholder.length) : input.slice(prefix.length)};
  }
  const demographicGroups=[
    ["women","Women",["female","females","female workers"]],
    ["men","Men",["male","males","male workers"]],
    ["white","White",["white workers","white americans","white people","white workers and job seekers"]],
    ["black","Black or African American",["black workers","black people","black americans","african american","african americans","african american workers","african-american workers","black or african american"]],
    ["hispanic","Hispanic or Latino",["latino","latinos","latina","latino workers","hispanic workers","hispanic americans","hispanic or latino"]],
    ["non-white","Non-White",["non white","nonwhite","non-white workers"]],
    ["ages 16-19","Ages 16–19",["age 16-19","aged 16-19","16-19","teenagers","teens"]],
    ["ages 16-24","Ages 16–24",["age 16-24","aged 16-24","16-24","younger workers","young adults"]],
    ["prime age","Prime age (25–54)",["prime-age","prime aged","prime age workers","prime-age workers","age 25-54","aged 25-54","ages 25-54","25-54"]],
    ["ages 25-34","Ages 25–34",["age 25-34","25-34"]],
    ["ages 35-54","Ages 35–54",["age 35-54","35-54"]],
    ["ages 55-85","Ages 55–85",["age 55-85","55-85"]],
    ["age 55+","Age 55+",["ages 55+","55+","55 and older","age 55 and older","older workers"]],
    ["high school or less","High school or less",["high school of less","high school or below","high school or lower","high school education or less","high school diploma or less","high school graduates or less"]],
    ["associate degree","Associate degree",["associates degree","associate's degree","associate degree holders","two-year degree","two year college degree"]],
    ["bachelor's degree or higher","Bachelor’s degree or higher",["bachelors degree or higher","bachelor degree or higher","college degree or higher","bachelors degree","bachelor's degree","college graduates","four-year degree or higher","four year degree or higher"]],
    ["full-time workers","Usually full-time",["full time","full-time","full time workers","usually full-time","usually full time"]],
    ["part-time workers","Usually part-time",["part time","part-time","part time workers","usually part-time","usually part time"]],
    ["job stayers","Job stayers",["job stayer","job-stayers","stayers","workers who stayed","workers who stayed in the same job","workers who stayed in their jobs","people who kept the same job","people who stayed with their employer"]],
    ["job switchers","Job switchers",["job switcher","job changers","job changer","job-changers","switchers","job leavers","leavers","people who switched jobs","workers who switched jobs","workers who changed jobs","people who changed jobs","people who changed employers"]],
    ["bottom quartile","Bottom pay quartile",["bottom pay quartile","lowest quartile of wage distribution","lowest quartile","first quartile","1st quartile","bottom 25 percent","bottom 25%","lowest paid quarter"]],
    ["second quartile","Second pay quartile",["second pay quartile","2nd quartile","2nd quartile of wage distribution","25th to 50th percentile"]],
    ["third quartile","Third pay quartile",["third pay quartile","3rd quartile","3rd quartile of wage distribution","50th to 75th percentile"]],
    ["top quartile","Top pay quartile",["top pay quartile","highest quartile of wage distribution","highest quartile","fourth quartile","4th quartile","top 25 percent","top 25%","highest paid quarter"]],
    ["bottom half","Bottom half of wage distribution",["lowest half of wage distribution","lowest half","lower half","bottom 50 percent","bottom 50%"]],
    ["top half","Top half of wage distribution",["upper half of wage distribution","upper half","highest half","top 50 percent","top 50%"]],
    ["10th percentile","10th percentile",["10 percentile","p10","first decile","bottom decile cutoff"]],
    ["25th percentile","25th percentile",["25 percentile","p25","25th percentile cutoff"]],
    ["median","Median (50th percentile)",["50th percentile","50 percentile","p50","middle of the distribution","middle wage"]],
    ["75th percentile","75th percentile",["75 percentile","p75","75th percentile cutoff"]],
    ["90th percentile","90th percentile",["90 percentile","p90","ninth decile","top decile cutoff"]],
    ["professional and management","Professional and management",["professional and managerial occupations","managers and professionals"]],
    ["service occupations","Service occupations",["service","service jobs","service workers"]],
    ["optics","OPTICS occupation group",["optics occupations"]],
    ["paid hourly","Paid hourly",["hourly workers","hourly employees"]],
    ["not paid hourly","Not paid hourly",["non-hourly workers","non hourly workers"]],
    ["msa","Metropolitan areas",["metropolitan areas","metro areas","metropolitan workers"]],
    ["non-msa","Nonmetropolitan areas",["nonmetropolitan areas","non-metro areas","non metro workers"]],
    ["new england","New England",[]],["middle atlantic","Middle Atlantic",["mid-atlantic"]],
    ["east north central","East North Central",[]],["west north central","West North Central",[]],
    ["south atlantic","South Atlantic",[]],["east south central","East South Central",[]],
    ["west south central","West South Central",[]],["mountain","Mountain",["mountain states"]],["pacific","Pacific",["pacific states"]],
    ["1-19 employees","Firms with 1–19 employees",["companies with 1-19 employees","firms with 1-19 employees"]],
    ["20-49 employees","Firms with 20–49 employees",["companies with 20-49 employees","firms with 20-49 employees"]],
    ["50-249 employees","Firms with 50–249 employees",["companies with 50-249 employees","firms with 50-249 employees"]],
    ["250-499 employees","Firms with 250–499 employees",["companies with 250-499 employees","firms with 250-499 employees"]],
    ["500+ employees","Firms with 500+ employees",["500 + employees","firms with 500+ employees","companies with 500+ employees"]],
    ["all workers","All workers",["all employees"]],
  ];
  const canonicalDemographicName=text=>text.toLowerCase().replace(/[–—]/g,"-").replace(/[’']s$/,"").replace(/[’']/g,"")
    .replace(/(\d)\s+to\s+(?=\d)/g,"$1-").replace(/\s*-\s*/g,"-").replace(/^(?:the )/,"")
    .replace(/^(?:workers|people|adults) (?:(?:with (?:an? )?)|(?=ages? |aged |\d))/,"")
    .replace(/\s+yrs?\.?$/,"").replace(/(?:\s+years? old|-year-olds?)$/,"").trim();
  const demographicNames=new Map(demographicGroups.flatMap(([key,,aliases])=>[key,...aliases].map(name=>[canonicalDemographicName(name),key])));
  const demographicKey=text=>demographicNames.get(canonicalDemographicName(text));
  const demographicMeasure="(?:unemployment(?: rates?)?|jobless(?: rates?|ness)?|employment(?:[- ]to[- ]population ratios?|[- ]population ratios?| rates?| changes?)?|epop|(?:labor|labour) force participation(?: rates?)?|participation(?: rates?)?|lfpr|(?:(?:real |nominal )?(?:usual )?weekly (?:earnings|pay|wages)(?: growth)?|wage growth tracker|wage tracker|(?:wage|earnings|pay) growth|wages|earnings|(?:base|gross) pay|pay))";
  const demographicSource="bls|atlanta(?: fed)?|adp(?: pay insights)?";
  const demographicItem="(?:the )?(?:(?:"+demographicSource+") )?"+demographicMeasure;
  const demographicMeasureJoin=/\s*,\s*(?:and\s+)?|\s*&\s*|\s+(?:and|versus|vs\.?|against|alongside|with|plus|as well as)\s+/i;
  const demographicGroupJoin=new RegExp(demographicMeasureJoin.source,"gi");
  const housingSeries=[
    ["housing starts","housing_starts",["starts","new housing starts","housing units started"]],
    ["housing permits","housing_permits",["permits","building permits","residential permits","housing units authorized"]],
    ["housing completions","housing_completions",["completions","housing units completed"]],
    ["housing units under construction","housing_under_construction",["units under construction","housing under construction"]],
    ["new home sales","new_home_sales",["new homes sold","new house sales"]],
    ["real residential investment","real_residential",["residential investment","residential fixed investment","housing investment"]],
  ];
  const housingNames=new Map(housingSeries.flatMap(([name,,aliases])=>[name,...aliases].map(alias=>[alias,name])));
  const housingSeriesKey=text=>housingNames.get(text.trim().toLowerCase().replace(/^the /,""));
  function housingLevelsRequest(text,period,months) {
    const comparisonLead=text.match(/^compare +/i)?.[0];
    const view=viewOperand(text) || (comparisonLead && {operand:text.slice(comparisonLead.length)});
    if (!view) return null;
    const style=analyzeStyle(view.operand);
    const prefix=style.name.match(/^(?:the )?levels? (?:of|for) (.+)$/i);
    const combined=prefix ? {name:prefix[1],rate:"level"} : seriesQuery(style.name);
    if (combined.rate!=="level" || combined.conflictingRates) return null;
    const names=combined.name.split(demographicGroupJoin).map(part=>{
      const item=seriesQuery(part);
      return item.conflictingRates || (item.rate && item.rate!=="level") ? null : housingSeriesKey(item.name);
    });
    if (names.length<2 || names.some(name=>!name)) return null;
    const broadTopics=[...new Set(names)].map(name=>housingSeries.find(item=>item[0]===name)[1]);
    return {action:"briefingChart",broadTopics,rate:"level",period,months,...(style.type ? {type:style.type} : {})};
  }
  const demographicMeasures="("+demographicItem+"(?:(?:"+demographicMeasureJoin.source+")"+demographicItem+"){0,4})";
  const demographicItemParts=new RegExp("^(?:the )?(?:("+demographicSource+") )?("+demographicMeasure+")$","i");
  const demographicOpener="(?:show(?: me)?|plot|graph|chart|compare|display|give me|tell me|pull up|bring up|what (?:is|are|about)|how (?:is|are|do|does)|let me see|i (?:want|would like) to see|i'd like to see)";
  const demographicLead=new RegExp("^(?:"+politeLead+")(?:"+demographicOpener+" )?(?:(?:the )?(?:data|figures|numbers|chart|an overview) (?:on|of|for) )?(?:the )?"+
    demographicMeasures+"(?: (?:compare|stack up|together))? (?:in|for|among|of|across|by|at|between) +","i");
  const demographicReverse=new RegExp("^(?:"+politeLead+")(?:"+demographicOpener+" )?(.+?)(?:['’]s)? "+demographicMeasures+"$","i");
  const demographicTrend=new RegExp("^(?:is|are|has|have) (.+?)(?:['’]s)? ("+demographicMeasure+")"+
    " (?:rising|falling|growing|going up|going down|increasing|decreasing|changed|higher|lower)$","i");
  const earningsDistribution=new RegExp("^(?:"+politeLead+")(?:"+demographicOpener+" )?(?:the )?"+
    "(?:(?:weekly (?:earnings|wage|pay)|wage|earnings|pay) distribution|(?:weekly (?:earnings|pay|wages)|wages) (?:across|by|at(?: different| each)?) (?:the )?percentiles)$","i");
  const earningsCutoffs=new RegExp("^(?:"+politeLead+")(?:"+demographicOpener+" )?(?:the )?(.+?) (?:of|in) ((?:real |nominal )?(?:usual )?weekly (?:earnings|pay|wages)(?: growth)?)$","i");
  function demographicMeasureType(name) {
    return /^(?:unemployment|jobless)/.test(name) ? "unemployment" : /^(?:employment|epop)/.test(name) ? "employment" :
      /participation|lfpr/.test(name) ? "participation" : /\bweekly\b/.test(name) ? "weekly earnings" : "wages";
  }
  function demographicMeasureOptions(name) {
    const label=name.toLowerCase();
    return {measure:demographicMeasureType(label),pay:/^gross\b/.test(label) ? "gross" : "base",
      ratioOnly:/ratio|epop|\bemployment rates?/.test(label),changesOnly:/^employment changes?$/.test(label),
      ...(/\bweekly\b/.test(label) ? {real:/^real\b/.test(label),growth:/\bgrowth$/.test(label)} :
        /^(?:wage|earnings|pay) growth$/.test(label) ? {growth:true} : {})};
  }
  function demographicMeasureList(text) {
    const measures=text.split(demographicMeasureJoin).map(item=>{
      const [,source,name]=item.match(demographicItemParts);
      return {...demographicMeasureOptions(name),source:source?.toLowerCase().split(" ")[0]};
    });
    return measures.length===1 ? measures[0] : {measures};
  }
  function demographicOperand(text) {
    const probe=/(?:\b(?:in|for|among|of|across|by|at|between|and|versus|against|alongside|with|plus|as well as|vs)\.?|,)$/i.test(text) ? text+" " : text;
    const matching=probe.match(demographicLead);
    if (!matching) return null;
    return {prefix:matching[0],sector:probe.slice(matching[0].length),...demographicMeasureList(matching[1])};
  }
  function demographicList(text) {
    const single=demographicKey(text);
    if (single) return [single];
    for (const join of [...text.matchAll(demographicGroupJoin)].reverse()) {
      const first=demographicKey(text.slice(0,join.index));
      if (!first) continue;
      const rest=demographicList(text.slice(join.index+join[0].length));
      if (rest.length) return [first,...rest];
    }
    return [];
  }
  function demographicRequest(text,period,months) {
    const clean=text.trim().replace(/[.!?]+$/,"").replace(/ (?:currently|recently|lately|today|right now|these days|please|doing|looking)$/i,"");
    const request=clean.replace(new RegExp("^"+politeLead,"i"),"");
    if (earningsDistribution.test(clean) || (wageDistributionPlotLead.test(request) &&
        wageQuestionTopic(topicQuestionText(request))==="weekly earnings distribution"))
      return {action:"demographics",measure:"weekly earnings",groups:["10th percentile","25th percentile","median","75th percentile","90th percentile"],period,months};
    let operand=demographicOperand(clean);
    const additiveCutoffs=request.match(additiveRequest);
    const cutoffRequest=additiveCutoffs ? request.slice(additiveCutoffs[0].length).trimStart() : clean;
    const cutoffs=!operand && cutoffRequest.match(earningsCutoffs);
    if (!operand && cutoffs) {
      const sector=/\bpercentiles?$/i.test(cutoffs[1]) ? cutoffs[1].replace(/\b(\d{1,2}(?:st|nd|rd|th))\b(?! percentiles?)/gi,"$1 percentile")
        .replace(/\bpercentiles\b/gi,"percentile") : cutoffs[1];
      operand={sector,...demographicMeasureOptions(cutoffs[2])};
    }
    if (!operand) {
      const reverse=clean.match(demographicTrend) || clean.match(demographicReverse);
      const share=clean.match(/^what (?:percent(?:age)?|share|fraction) of (.+?) (?:are|is|were|was) (working|employed|in the (?:labor|labour) force)$/i);
      const growth=clean.match(/^how fast (?:are|were) wages (?:rising|growing|increasing) (?:for|among|in) (.+)$/i);
      if (reverse) operand={sector:reverse[1],...demographicMeasureList(reverse[2])};
      else if (share) operand={sector:share[1],measure:/force/i.test(share[2]) ? "participation" : "employment",ratioOnly:true};
      else if (growth) operand={sector:growth[1],measure:"wages"};
    }
    if (!operand?.sector.trim()) return null;
    const groups=demographicList(operand.sector);
    if (!groups.length) return null;
    if (operand.measures) return {action:"demographics",groups:[...new Set(groups)],measures:operand.measures,period,months};
    const {prefix,sector,...measure}=operand;
    return {action:"demographics",...measure,groups:[...new Set(groups)],pay:operand.pay || "base",period,months,
      ...(cutoffs && additiveCutoffs ? {addToChart:true} : {})};
  }
  const laborPlainQuestions=[
    [/^how (?:many|much) (?:people|workers|employees) (?:are|were|have been) (?:being )?laid off$/i,"jtsldl"],
    [/^(?:are|were) (?:layoffs|layoffs and discharges) (?:rising|falling|increasing|decreasing|going up|going down)$/i,"jtsldr"],
    [/^how many (?:people|workers|employees) (?:quit|are quitting|left voluntarily|have quit)(?: (?:their )?jobs)?$/i,"jtsqul"],
    [/^(?:are|were) (?:people|workers|employees) quitting(?: (?:their )?jobs)? (?:more|less|more often|less often)$/i,"jtsqur"],
    [/^how many (?:people|workers|employees) (?:are|were|got) hired$/i,"jtshil"],
    [/^how long (?:are|were|have) (?:people|workers) (?:been )?(?:unemployed|out of work)(?: on average)?$/i,"uempmean"],
    [/^what (?:share|percentage|percent) of (?:the )?unemployed (?:are|were) long[- ]term unemployed$/i,"longterm_share"],
    [/^how many (?:people|workers) (?:moved|went|transitioned) from (?:unemployment|being unemployed) (?:to|into) (?:employment|jobs|work)$/i,"lns17100000"],
    [/^how many (?:people|workers) (?:moved|went|transitioned) from (?:employment|jobs|work) (?:to|into) unemployment$/i,"lns17400000"],
  ];
  const consumerSubject="(?:consumers?|households?|famil(?:y|ies)|shoppers?|people|americans?|buyers?|customers?|the public)";
  const businessSubject="(?:business(?:es)?|firms?|compan(?:y|ies)|corporations?|enterprises?|employers?|manufacturers?|factories|commercial establishments?|retailers?)";
  const activityActor="(?:the |u s |us |american |domestic |private |ordinary |average )*";
  const consumerActor=activityActor+consumerSubject;
  const businessActor=activityActor+businessSubject;
  const questionAux="(?:do|does|did|are|is|were|was|have|has)";
  const activitySpending="(?:spend(?:s|ing)?|spent|buy(?:s|ing)?|bought|purchas(?:e|es|ed|ing)|pay(?:s|ing)?|paid|shell(?:s|ed|ing)? out|put(?:ting)?(?: their)? money)";
  const businessSpending="(?:"+activitySpending+"|invest(?:s|ed|ing)?)";
  const activityChange="(?:more or less|more|less|faster|slower|as much|again)";
  const activityMood="(?:feel(?:ing)?|faring|doing|hold(?:ing)? up|confident|optimistic|pessimistic|worried|upbeat|downbeat|optimism|confidence|sentiment)";
  const activityHorizon="(?:the economy|the outlook|the future|the current economy|business conditions|economic conditions|economic prospects|their finances|their prospects|sales|demand|economic growth|the job market)";
  const activityQuestionRules=[
    [new RegExp("^(?:(?:do you have|is there|can i see) (?:any )?(?:data|numbers|indicators) (?:on|for|about) "+consumerActor+
      "|how "+questionAux+" "+consumerActor+" (?:doing|faring|holding up))$"),"consumer activity choices"],
    [new RegExp("^(?:(?:do you have|is there|can i see) (?:any )?(?:data|numbers|indicators) (?:on|for|about) "+businessActor+
      "|how "+questionAux+" "+businessActor+" (?:doing|faring|holding up))$"),"business activity choices"],
    [new RegExp("^how "+questionAux+" "+consumerActor+" "+activityMood+"(?: (?:about|on|with) "+activityHorizon+")?$"),"consumer mood"],
    [new RegExp("^how "+questionAux+" "+businessActor+" "+activityMood+"(?: (?:about|on|with) "+activityHorizon+")?$"),"business mood"],
    [new RegExp("^"+questionAux+" "+consumerActor+" (?:feel(?:ing)? )?(?:confident|optimistic|pessimistic|worried|upbeat|downbeat)(?: about "+activityHorizon+")?$"),"consumer mood"],
    [new RegExp("^"+questionAux+" "+businessActor+" (?:feel(?:ing)? )?(?:confident|optimistic|pessimistic|worried|upbeat|downbeat)(?: about "+activityHorizon+")?$"),"business mood"],
    [new RegExp("^(?:how (?:confident|optimistic|pessimistic|worried|upbeat|downbeat) "+questionAux+"|how is(?: the)? sentiment among) "+consumerActor+"(?: about "+activityHorizon+")?$"),"consumer mood"],
    [new RegExp("^(?:how (?:confident|optimistic|pessimistic|worried|upbeat|downbeat) "+questionAux+"|how is(?: the)? sentiment among) "+businessActor+"(?: about "+activityHorizon+")?$"),"business mood"],
    [new RegExp("^what "+questionAux+" "+consumerActor+" (?:expect(?:ing)?|anticipat(?:e|ing)|think(?:ing)? will happen)(?: (?:about|for|in|to) "+activityHorizon+")?$"),"[consumer_expectations]"],
    [new RegExp("^what "+questionAux+" "+businessActor+" (?:expect(?:ing)?|anticipat(?:e|ing)|think(?:ing)? will happen)(?: (?:about|for|in|to) "+activityHorizon+")?$"),"[business_outlook]"],
    [new RegExp("^(?:what|where) "+questionAux+" "+consumerActor+" (?:(?:been|mostly|actually) )?(?:buy(?:ing)?|bought|purchas(?:e|ed|ing)|spend(?:ing)?(?: their money)?(?: on)?|spent(?: their money)? on|pay(?:ing)? for|shop(?:ping)? for)(?: (?:the )?most)?$"),"consumer purchases"],
    [new RegExp("^(?:what|where) "+questionAux+" "+businessActor+" (?:(?:been|mostly|actually) )?(?:buy(?:ing)?|bought|purchas(?:e|ed|ing)|spend(?:ing)?(?: their money)?(?: on)?|invest(?:ed|ing)? in|put(?:ting)? their money|pay(?:ing)? for)(?: (?:the )?most)?$"),"business investment choices"],
    [new RegExp("^"+questionAux+" "+consumerActor+" "+activitySpending+" "+activityChange+"$"),"[real_pce]"],
    [new RegExp("^"+questionAux+" "+businessActor+" "+businessSpending+" "+activityChange+"$"),"[real_business]"],
    [new RegExp("^how (?:much|fast) "+questionAux+" "+consumerActor+" sav(?:e|ing)$"),"[personal_saving_rate]"],
    [new RegExp("^"+questionAux+" "+consumerActor+" sav(?:e|ing) (?:more|less)$"),"[personal_saving_rate]"],
    [new RegExp("^how much "+questionAux+" "+consumerActor+" (?:earn(?:ing)?|mak(?:e|ing))$"),"[real_income]","level"],
    [new RegExp("^what "+questionAux+" "+businessActor+" (?:sell(?:ing)?|ship(?:ping)?|produc(?:e|ing)|mak(?:e|ing)|order(?:ing)?)$"),"business output choices"],
    [new RegExp("^how (?:is|are) (?:the )?(?:activity|production|output|sales|orders) (?:at|among|for) "+businessActor+" (?:doing|looking|holding up|trending)$"),"business output choices"],
    [new RegExp("^(?:how much "+questionAux+" "+businessActor+" (?:produc(?:e|ing)|mak(?:e|ing))|"+questionAux+" "+businessActor+" (?:produc(?:e|ing)|mak(?:e|ing)) (?:more|less))$"),"[industrial_production]"],
    [new RegExp("^(?:how much "+questionAux+" "+businessActor+" sell(?:ing)?|"+questionAux+" "+businessActor+" sell(?:ing)? (?:more|less))$"),"[real_manufacturing_trade_sales]"],
    [new RegExp("^"+questionAux+" "+businessActor+" (?:order(?:ing)?|ship(?:ping)?) (?:more|less)$"),"business output choices"],
  ];
  const spendingAmountQuestion=(actor,spending,nouns)=>new RegExp(
    "^(?:(how much(?: money)?|how fast|how quickly|what amount|what dollar amount) "+questionAux+" "+actor+
    " (?:(?:currently|now|still|typically|been) )?("+spending+")"+
    "|("+questionAux+") "+actor+" (?:(?:currently|now|still|typically) )?("+spending+") "+activityChange+
    "|(what (?:is|are)) "+actor+" (?:total |real )?("+nouns+"))"+
    "(?: (?:on|for|in|into|toward|towards) (.+))?$");
  const consumerSpendingQuestion=spendingAmountQuestion(consumerActor,activitySpending,"spending|purchases|outlays|expenditures");
  const businessSpendingQuestion=spendingAmountQuestion(businessActor,businessSpending,"spending|purchases|outlays|expenditures|investment|capex");
  const consumerPurchaseTypes=[
    [/^(?:durable goods|durables|long lasting goods)$/,"real_durables"],
    [/^(?:nondurable goods|non durable goods|nondurables|non durables|perishable goods)$/,"real_nondurables"],
    [/^(?:goods|products|physical goods|merchandise)$/,"real_goods"],
    [/^(?:services|consumer services)$/,"real_services"],
    [/^(?:housing and utilities|housing|utilities|housing costs|rent and utilities)$/,"real_services_housing"],
    [/^(?:health care|healthcare|health services|medical care|medical services|medical expenses|health costs|health care costs|healthcare costs)$/,"real_services_health"],
    [/^(?:transportation services|transport services|transportation|transit|public transport)$/,"real_services_transport"],
    [/^(?:recreation|recreational services|recreation services|leisure services|entertainment services)$/,"real_services_recreation"],
    [/^(?:food services and accommodations?|food services|restaurants?|restaurants and hotels|dining(?: out)?|restaurants and accommodation|food away from home)$/,"real_services_food"],
    [/^(?:financial services and insurance|financial services|financial services insurance|finance and insurance)$/,"real_services_finance"],
    [/^(?:retail|retail and food services|retail stores)$/,"real_retail"],
  ];
  const businessInvestmentTypes=[
    [/^(?:equipment|machinery|capital equipment|plant equipment|business equipment)$/,"real_equipment"],
    [/^(?:structures|buildings|facilities|offices|business structures|nonresidential construction|non residential construction)$/,"real_structures"],
    [/^(?:data cent(?:er|re)s?|data cent(?:er|re) structures)$/,"real_data_centers"],
    [/^(?:intellectual property(?: products)?|ip products|ip|intangibles|intangible capital)$/,"real_intellectual"],
    [/^(?:capital|capital goods|business investment|capex|fixed investment|nonresidential fixed investment)$/,"real_business"],
    [/^(?:inventor(?:y|ies)|stockbuilding|stocks of goods)$/,"real_inventory_investment"],
  ];
  const spendingRequestPrefix=/^(?:(?:show|plot|graph|chart|display|give me|pull up|let me see|can i see|do you have|what is|what are)(?: me)? )?(?:(?:the |data (?:for|on) )+)?(?:(nominal|current dollars?|real|inflation adjusted) )?/;
  const spendingBasis=/(?: (?:in|at) (?:nominal|current)(?: dollar)?(?: terms| dollars| values)?| in current prices)$/;
  const consumerSpendingNoun=/^(?:(?:consumers?|households?|famil(?:y|ys|ies)|personal) (?:spending|consumption|purchases|expenditures|outlays)|pce)(?: (?:on|in|for) (.+))?$/;
  const businessSpendingNoun=/^(?:(?:business|firm|corporate|company|nonresidential) (?:spending|investment|fixed investment|capex)|capex)(?: (?:on|in|for) (.+))?$/;
  function simpleActivitySpending(text) {
    const prefix=text.match(spendingRequestPrefix);
    const nominal=/^(?:nominal|current dollars?)$/.test(prefix[1] || "") || spendingBasis.test(text);
    const noun=text.slice(prefix[0].length).replace(spendingBasis,"");
    const consumer=noun.match(consumerSpendingNoun);
    const business=noun.match(businessSpendingNoun);
    const compact=noun.match(/^(?:(?:consumer|household|family) )?(.+?) (?:spending|expenditures|outlays|pce)$/) ||
      noun.match(/^pce (.+)$/);
    if (!consumer && !business && !compact && !/^(?:spending|consumption)$/.test(noun)) return null;
    const category=(consumer || business || compact)?.[1];
    const choices=business ? businessInvestmentTypes : consumerPurchaseTypes;
    const key=category ? choices.find(([pattern])=>pattern.test(category))?.[1] : business ? "real_business" : "real_pce";
    if (!key) return consumer || business ? {
      series:business ? "business investment choices" : "consumer purchases",unavailableActivity:category,
    } : null;
    // Leave unqualified “PCE” to the existing headline-inflation shorthand.
    if (noun==="pce" && !nominal && !prefix[1]) return null;
    const id=nominal ? key.replace(/^real_/,"nominal_") : key;
    return {series:"["+id+"]",rate:nominal && id!=="nominal_inventory_investment" ? "level" : undefined};
  }
  function plainActivityQuestion(text) {
    const clean=text
      .replace(/^(?:(?:please|kindly|(?:can|could|would|will) you(?: (?:tell|show) (?:me|us))?|tell me|show me|quick question|just wondering|id like to know|i would like to know|i was wondering|i want to know) )+/,"")
      .replace(/^(?:if|whether) /,"").replace(/^whats /,"what is ").replace(/^hows /,"how is ")
      .replace(/^(?:is there|do you have|are there) (?:any )?(?:data|numbers|figures) (?:on|for|about) (?=what |how )/,"")
      .replace(new RegExp("^what ("+consumerActor+"|"+businessActor+") (buy|purchase|produce|make|invest in)$"),"what do $1 $2")
      .replace(/(?:(?: and)? (?:can|could|would|will) (?:you|we) (?:show|plot|graph|chart)(?: (?:it|this|that|a chart))?| please| thanks| thank you| if possible)+$/,"")
      .replace(/ (?:right now|as of (?:now|today)|at (?:the moment|present|this point)|these days|lately|recently|today|currently|now|this month|this quarter|over time|historically|over the past (?:few|several) months|in the latest (?:figures|data|numbers)|based on the latest (?:figures|data|numbers))$/,"");
    if (/\b(?:relative to|versus|against|detrend|filter|compare|normalize|by industry)\b/.test(clean)) return null;
    const simple=simpleActivitySpending(clean);
    if (simple) return simple;
    const rule=activityQuestionRules.find(([pattern])=>pattern.test(clean));
    if (rule) {
      const id=rule[1]==="[industrial_production]" && /\b(?:manufacturers?|factories)\b/.test(clean)
        ? "[manufacturing_production]" : rule[1];
      return {series:id,rate:rule[2]};
    }
    const consumer=clean.match(consumerSpendingQuestion);
    const match=consumer || clean.match(businessSpendingQuestion);
    if (!match) return null;
    const operation=consumer ? consumerPurchaseTypes : businessInvestmentTypes;
    const category=match[7]?.replace(/^(?:the |their |real |inflation adjusted )+/,"").replace(/(?: goods and services| spending)$/,"");
    const id=category ? operation.find(([pattern])=>pattern.test(category))?.[1] : consumer ? "real_pce" : "real_business";
    if (!id) return {series:consumer ? "consumer purchases" : "business investment choices",unavailableActivity:category};
    const rate=/^(?:how fast|how quickly)$/.test(match[1] || "") || match[3] || id==="real_inventory_investment" ? undefined : "level";
    return {series:"["+id+"]",rate};
  }
  const activityQuestionSubject=new RegExp("\\b(?:"+consumerSubject+"|"+businessSubject+")\\b","i");
  const activityWindow=new RegExp("\\s+(?:from|between|over|during) "+rangeDate+" (?:to|through|until|and) "+rangeDate+"$","i");
  const activitySince=new RegExp("\\s+"+openStart+" +"+rangeDate+"(?: +"+onwards+")?$","i");
  function activityCatalogQuestion(text,period,months) {
    if (!activityQuestionSubject.test(text) && !/\b(?:spending|outlays|expenditures|consumption|capex|investment|nominal pce|real pce)\b/i.test(text))
      return null;
    const window=!period && text.match(activityWindow);
    const start=!period && !window && text.match(activitySince);
    const dates=window || start;
    const question=plainActivityQuestion(topicQuestionText(dates ? text.slice(0,dates.index) : text));
    if (!question) return null;
    const limits=window ? window.slice(1).map(dateOnlyEndpoint) : start ? [dateOnlyEndpoint(start[1]),null] : period;
    if (dates && (!limits[0] || (window && !limits[1]))) return null;
    return {action:"catalogQuestion",...question,activityQuestion:true,period:limits,months};
  }
  function catalogQuestion(text,period,months) {
    const clean=text.replace(/[.!?]+$/,"").replace(/[’‘]/g,"'").replace(new RegExp("^"+politeLead,"i"),"")
      .replace(/ (?:right now|currently|recently|lately|today|these days|over time|historically|please)$/i,"");
    if (/\b(?:housing|real estate|property market|homebuild(?:ers|ing)|home building|house building|residential construction|home sales market|market for homes|builders|developers|contractors|wages?|earnings?|pay|salar(?:y|ies))\b/i.test(text)) {
      const topic=indicatorTopicKey(topicQuestionText(text));
      if (["housing market","main wage indicators","weekly earnings distribution"].includes(topic))
        return {action:"catalogQuestion",series:topic,period,months};
    }
    const activity=activityCatalogQuestion(clean,period,months);
    if (activity) return activity;
    const id=laborPlainQuestions.find(([pattern])=>pattern.test(clean))?.[1];
    if (id) return {action:"catalogQuestion",series:"["+id+"]",period,months};
    const request=clean.match(/^(?:what(?:'s| is) (?:happening|going on) with|what about|can i see|could i see|could i look at|may i see|can i get a chart of|i'd like a chart of|i would like to see the history of|give me an update on|give me a chart of|show me the history of|show me the trend in|show me how|show the historical series for|plot the data for|graph the history of|display the time series for|let me look at|help me look up|take a look at|pull up the history of|bring up the trend for|tell me about|walk me through|do you (?:have|track|cover)(?: (?:any )?data (?:on|for|about))?|is there (?:any )?data (?:on|for|about)|what(?:'s| is) the latest (?:reading|number) (?:on|for)|how (?:high|low) is) (.+)$/i)
      || clean.match(/^(?:how (?:(?:has|have|did) (.+?) (?:changed?|moved?|evolved?|been changing)|(?:is|are|was|were) (.+?) (?:doing|looking|trending))|what (?:does|do) (.+?) look like)$/i);
    const series=request?.slice(1).find(Boolean);
    return series && !/\b(?:detrend|filter|relative to|minus|against its|by (?:age|race|education|industry|gender|sex))\b/i.test(series) ?
      {action:"catalogQuestion",series,period,months} : null;
  }
  const headlineChartQuestions=[
    [/^(?:how (?:hot|high|cold|low|strong|weak) is (?:us |u s |american )?inflation|is inflation (?:still )?(?:hot|high|cooling|heating up|accelerating|slowing down))$/,"[headline]"],
    [/^(?:how (?:fast|quickly|much) (?:is|was) (?:the )?(?:(?:us|u s|american|overall) )?economy (?:growing|expanding)|what is (?:the )?(?:economy s |us )?economic growth rate|what is the growth rate of the economy)$/,"[real_gdp]"],
    [/^(?:what is (?:the )?(?:us |u s )?(?:unemployment|jobless) rate|(?:is|was) (?:the )?unemployment(?: rate)? (?:getting (?:better|worse)|still rising|improving|deteriorating|ticking (?:up|down)))$/,"[unrate]"],
  ];
  const financeChartQuestions=[
    [/^(?=.*\b(?:yield curve|treasury|yield spread)\b)(?=.*\b(?:3m10y|10y3m|3[- ]month|three[- ]month|3m)\b)(?=.*\b(?:slope|spread|invert(?:ed|ing|s)?)\b).+$/, "[treasury_10y_3m]"],
    [/^(?:yield curve (?:slope|spread|inversion|steepness)|(?:show|plot|chart|display|what is) (?:the )?(?:treasury )?yield curve (?:slope|spread|inversion|steepness))$/, "[treasury_10y_2y]"],
    [/^(?:(?:what (?:is|was) (?:the )?(?:size of )?|how (?:big|large) (?:is|was) (?:the )?)(?:fed(?:eral reserve)?(?: s)? balance sheet)|(?:is|has) (?:the )?fed (?:been )?(?:shrinking|expanding|reducing|growing) (?:its|the) balance sheet)$/, "[walcl]"],
    [/^(?:(?:how much|what (?:is|was)) (?:do banks hold in|are there in|the amount of|the level of) (?:bank )?reserves|(?:are|were) (?:bank )?reserve balances (?:rising|falling|declining|growing))$/, "[wresbal]"],
    [/^(?:how (?:strong|weak) (?:is|was) (?:the )?(?:us |u s )?dollar|(?:is|was) (?:the )?(?:us |u s )?dollar (?:strengthening|weakening|rising|falling)|how (?:has|did) (?:the )?dollar (?:move|perform))$/, "[dtwexbgs]"],
    [/^(?:how (?:high|low) (?:are|were) (?:crude )?oil prices|what (?:is|was) (?:the )?price of (?:crude )?oil|(?:are|were) oil prices (?:rising|falling))$/, "[commodity_wti]"],
    [/^(?:how (?:high|low) (?:is|was) (?:the )?price of gold|what (?:is|was) (?:the )?(?:price of gold|gold price)|(?:is|was) gold (?:rising|falling))$/, "[commodity_gold]"],

    [/^(?:(?:what(?: is| was| were| are)?|how (?:high|low|much) (?:is|was|were|are)|where (?:is|was)|tell me|give me) (?:the )?(?:actual |effective )?(?:federal |fed |feds )?funds? (?:interest )?rates?|(?:federal|fed|feds) funds? rates? (?:what is it|how high was it|what was it)|what (?:is|was) (?:the )?effr)$/, "[effective_fed_funds]"],
    [/^(?:where (?:is|was|are) (?:the )?feds? (?:target|policy) rate|what (?:is|was) (?:the )?feds? (?:policy rate|target rate|target interest rate)|what rate (?:is|was) (?:the )?fed targeting|what (?:is|was) (?:the )?midpoint of (?:the )?fed funds target range)$/, "[fed_funds_midpoint]"],
    [/^(?:how high (?:is|are) (?:the )?mortgage rates?|what (?:is|are) (?:the )?(?:current )?mortgage rates?)$/, "[mortgage_rate_30y]"],
    [/^(?:is (?:the )?(?:treasury )?yield curve inverted|has (?:the )?(?:treasury )?yield curve inverted|how steep is (?:the )?(?:treasury )?yield curve)$/, "[treasury_10y_2y]"],
    [/^(?:are (?:corporate )?credit spreads (?:widening|narrowing)|how (?:wide|high) are (?:corporate )?credit spreads|what is (?:the )?corporate bond spread)$/, "[gz_credit_spread]"],
    [/^(?:how (?:tight|loose) are financial conditions|are financial conditions (?:tightening|easing)|how tight are credit conditions)$/, "[nfci]"],
    [/^(?:is financial stress (?:rising|falling)|how much stress is there in financial markets|how high is financial stress)$/, "[ofr_financial_stress]"],
    [/^(?:how big is (?:the )?(?:(?:federal|us|budget) )?deficit|what is (?:the )?(?:(?:federal|us|budget) )?deficit|is (?:the )?(?:federal )?(?:budget )?deficit (?:growing|rising|shrinking))$/, "[federal_deficit]"],
    [/^(?:how much (?:national|federal) debt (?:is there|does the government owe)|how much (?:does the federal government owe|is the national debt)|what is (?:the )?(?:national|federal) debt)$/, "[federal_debt_gross]"],
    [/^(?:how much (?:does|is) the (?:federal )?government (?:spend|spending)|what are federal outlays)$/, "[federal_outlays]"],
    [/^(?:how much (?:revenue|money) does the (?:federal )?government (?:take in|collect|raise)|what are federal receipts)$/, "[federal_receipts]"],
    [/^(?:how much (?:does|is) the (?:federal )?government (?:pay|paying) in interest|what are federal net interest costs)$/, "[federal_net_interest]"],
  ];
  const sourceAwareQuestions=[
    [/^(?:how (?:is|was) (?:the )?stock market (?:doing|doin)|how (?:are|were) (?:us )?stocks (?:doing|doin)|stock market (?:up or down|how is it doing)|are stocks (?:up or down|going up|going down)|how stock market (?:doing|doin))$/, "[tsp_c_fund]"],
    [/^(?:what (?:does|did) (?:the )?cost of living look like|how much more does stuff cost|are prices still going up|prices people pay over time|is everything getting more expensive)$/, "[cpi]"],
    [/^(?:how many (?:people are )?unemployed|how many people are out of work|number of jobless people|people without jobs how many)$/, "[unemploy]"],
    [/^(?:what jobs lost|how many jobs (?:did we lose|were lost|did we add|were added)|how many jobs (?:added|lost)|jobs added how many)$/, "[payems_change]"],
    [/^(?:what is the price change for food|how much more does food cost|are food prices (?:going up|falling)|food prices going up)$/, "food inflation"],
    [/^(?:cost of rent going up|how fast (?:is|was) rent going up|how much (?:is|was) rent rising|are renters paying more)$/, "[cpi_rent]"],
    [/^(?:how many new houses are getting built|how many homes are they building|are we starting more homes|new houses getting built how many)$/, "[housing_starts]"],
    [/^(?:how fast is us output growing|what is growth in the economy|how much did the economy grow|did the economy grow much)$/, "[real_gdp]"],
    [/^(?:what did people spend more on|what are families spending money on|where is household spending going|what do people buy with their money)$/, "consumer purchases"],
    [/^(?:where is the fed setting rates|how high did the fed set rates|what did the fed set interest rates to)$/, "[fed_funds_midpoint]"],

    [/^(?:how tight is (?:the )?(?:job|labor|labour) market|are there more (?:openings|vacancies) than unemployed (?:people|workers)|(?:jobs|openings|vacancies) per (?:unemployed (?:person|worker)|job seeker))$/, "[vacancy_unemployment]"],
    [/^(?:how many jobs (?:were )?added after (?:adjusting for (?:the )?weather|weather adjustment)|which payrolls are weather adjusted|what does (?:the )?(?:sf|san francisco) fed say about weather adjusted (?:jobs|payrolls))$/, "[sf_fed_weather_payrolls]"],
    [/^(?:what (?:are|does) (?:the )?atlanta fed (?:numbers|tracker|say) for (?:people|workers) (?:switching|changing) jobs|how fast (?:is|are) pay (?:rising|growing) for (?:people|workers) (?:changing|switching) jobs|atlanta fed pay for job changers)$/, "[wgt_data_overall_job_switcher]"],
    [/^(?:what (?:are|does) (?:the )?atlanta fed (?:numbers|tracker|say) for (?:people|workers) (?:staying in|keeping) (?:their )?jobs|how fast is pay (?:rising|growing) for (?:people|workers) (?:staying in|keeping) (?:their )?jobs|atlanta fed pay for job stayers)$/, "[wgt_data_overall_job_stayer]"],
    [/^(?:how many (?:people|workers) are filing for (?:the first time|unemployment for the first time)|are first time jobless claims (?:rising|falling)|new filings for unemployment insurance)$/, "[icsa]"],
    [/^(?:how many (?:people|workers) are still (?:receiving|collecting) unemployment benefits|are continuing claims (?:rising|falling)|ongoing unemployment insurance claims)$/, "[ccsa]"],
    [/^(?:what share of unemployed (?:people|workers) (?:have been out of work|have been unemployed) for (?:six months|27 weeks) or (?:longer|more)|long term share of unemployment|how common is long term unemployment)$/, "[longterm_share]"],
    [/^(?:what share of prime age (?:people|workers|adults) are employed|how many prime age adults are employed as a share of population|prime age share with a job)$/, "[lns12300060]"],
    [/^(?:what share of prime age (?:people|workers|adults) are working or looking for work|what is prime age labor force participation|prime age share in labor force)$/, "[lns11300060]"],
    [/^(?:are firms struggling to (?:hire|find workers)|are employers having trouble (?:hiring|finding workers)|are there (?:staffing|worker|labor) shortages)$/, "labor shortages"],
    [/^(?:how are workers moving between employment and unemployment|what are the main ways workers move in and out of jobs|how do people move between labor market states)$/, "labor flows"],
    [/^(?:how much are wages rising|is wage growth cooling|what is happening to worker pay)$/, "main wage indicators"],
    [/^(?:what does (?:the )?(?:new york|ny) fed say about (?:the )?underlying (?:inflation )?trend|how high is (?:the )?(?:new york|ny) fed trend inflation estimate|ny fed underlying price trend)$/, "[mct]"],
    [/^(?:how high is inflation after trimming (?:the )?biggest price moves|what does (?:the )?dallas fed say about underlying inflation|dallas fed inflation without the extremes)$/, "[trimmed]"],
    [/^(?:what price change is in the middle of the cpi basket|what is (?:the )?cleveland fed middle cpi reading|cleveland fed median consumer price growth)$/, "[median_cpi]"],
    [/^(?:which inflation series tracks slow moving prices|what are sticky prices doing|what does (?:the )?atlanta fed say about slow changing prices)$/, "[sticky_cpi]"],
    [/^(?:what is inflation in services excluding housing and energy|how fast are core services prices rising outside housing|pce services inflation without housing or energy)$/, "[pce_nonhousing_services]"],
    [/^(?:what do markets think inflation will be|what inflation are markets pricing|how high are market implied inflation expectations)$/, "market inflation expectations"],
    [/^(?:what are consumers expecting for inflation|what inflation do households expect|how high are household inflation expectations)$/, "household inflation expectations"],
    [/^how high are inflation expectations$/, "inflation expectations"],
    [/^(?:what inflation do michigan households expect next year|what do michigan consumers expect for inflation over the next year|michigan expected inflation next year)$/, "[exp_mich_1]"],
    [/^(?:what do ny fed consumers expect for inflation over the next year|what inflation do new york fed households expect next year|ny fed consumer inflation expectations next year)$/, "[exp_ny_1]"],
    [/^(?:where is (?:the )?economy relative to cbo potential|how far is output from cbo potential|cbo how far economy from potential)$/, "[output_gap]"],
    [/^(?:what is (?:the )?atlanta fed tracking for gdp|what does gdpnow say about growth|what is (?:the )?atlanta fed gdp nowcast)$/, "[gdpnow_atlanta]"],
    [/^(?:how much are supply chains still strained|what does (?:the )?(?:new york|ny) fed say about global supply chain pressures|new york fed measure of global shipping pressure)$/, "[gscpi]"],
    [/^(?:what is (?:the )?fed watching for inflation pressure|what is the chance of pce inflation topping 2 5 percent|how likely is inflation to exceed 2 5 percent)$/, "[stl_price_pressures]"],
    [/^(?:hows hiring rate|how is (?:the )?hiring rate|hiring share of jobs|jolts hires as share of jobs)$/, "[jtshir]"],
    [/^(?:people quitting rate|how is (?:the )?quits rate|what is (?:the )?share of workers quitting)$/, "[jtsqur]"],
    [/^(?:gdp growth how much|real gdp how fast|economy growth what rate)$/, "[real_gdp]"],
    [/^(?:households spending real|wheres consumers real spending|consumer spending adjusted for prices)$/, "[real_pce]"],
    [/^(?:dollars people save share of income|saving out of income how much|savings share of after tax income)$/, "[personal_saving_rate]"],
    [/^(?:layoff rate whats|are employers laying off a higher share|jolts layoffs as share of jobs)$/, "[jtsldr]"],
  ];
  const expectationTermSpread=/^(?:(?:show(?: me)?|plot|chart|graph|calculate|compute|compare|give me|what is|what s|what was) )?(?:the )?(?:spread|gap|difference)? *(?:between |of )?(.+)$/i;
  const longHorizon=/\b(?:long(?:er)?(?: |-)run|long(?:er)?(?: |-)term|long(?:er)?(?: |-)horizon|long|\d{1,2}(?: |-)years?|\d{1,2}y|5y5y)\b/i;
  const shortHorizon=/\b(?:short(?:er)?(?: |-)run|short(?:er)?(?: |-)term|short(?:er)?(?: |-)horizon|short|\d{1,2}(?: |-)years?|\d{1,2}y|next quarter)\b/i;
  function expectationsSpread(text,period,months) {
    if (!/\b(?:expectations?|expected inflation|breakevens?|inflation forecasts?)\b/i.test(text)) return null;
    const existing=text.match(namedGap);
    if (existing) {
      const exact=namedGapCommand(existing,period);
      if (exact.series.startsWith("[") && exact.other.startsWith("[")) return null;
    }
    const frame=text.match(expectationTermSpread);
    const legs=frame?.[1].split(/ (?:minus|less|subtract(?:ed)? from|versus|vs\.?|relative to|against|over|and) |\s+[–−-]\s+/i);
    if (legs?.length!==2) return null;
    const explicitShort=/\bshort(?:er)?\b/i;
    const reverse=explicitShort.test(legs[0]) && !explicitShort.test(legs[1]);
    const [long,short]=reverse ? [...legs].reverse() : legs;
    if (!longHorizon.test(long) || !shortHorizon.test(short)) return null;
    const source=[
      [/\b(?:treasury|market(?: implied| based)?|breakevens?)\b/i,"market"],
      [/\b(?:michigan|umich)\b/i,"michigan"],
      [/\b(?:new york|ny) fed\b/i,"ny"],
      [/\bcleveland(?: fed)?\b/i,"cleveland"],
      [/\b(?:spf|professional forecasters)\b/i,"spf"],
    ].filter(([pattern])=>pattern.test(text)).map(([,key])=>key);
    if (source.length>1) return null;
    if (source[0]==="market") {
      const ids=legs.map(treasuryBreakevenHorizon);
      if (ids.every(Boolean)) return {action:"namedGap",series:"[exp_market_"+ids[0]+"]",other:"[exp_market_"+ids[1]+"]",period,
        ...(months===undefined ? {} : {months})};
    }
    const years=leg=>/\b5\s*y\s*5\s*y\b/i.test(leg) ? 55 : /\bnext quarter\b/i.test(leg) ? .25
      : /\b5\s*(?:to|[–-])\s*10(?:[- ]years?)?\b/i.test(leg) ? 510
      : Number(leg.match(/\b(\d{1,2})\s*[- ]?(?:years?|yrs?|y)\b/i)?.[1]) || undefined;
    const longYears=years(long),shortYears=years(short);
    if (longYears && shortYears && Math.min(longYears,55)<shortYears && !reverse)
      return {action:"expectationsSpread",source:source[0],longYears:shortYears,shortYears:longYears,reverse:true,period,months};
    return {action:"expectationsSpread",source:source[0],longYears,shortYears,reverse,period,months};
  }
  function pceBasketRequest(text,period,months) {
    const match=text.match(/^(?:(?:show(?: me)?|plot|chart|graph|calculate|compute|construct|build|draw|give me|add|include|overlay|what is) )*(?:the )?(.+?) (less|minus|excluding|exclude|without|ex\.?|remove|leaving out|except(?: for)?) (.+)$/i);
    if (!match) return null;
    const base=seriesQuery(match[1]);
    const plain=base.name.replace(/\s+/g," ").toLowerCase();
    if (!/^(?:(?:market[- ]based|headline|core|total|overall) ){0,2}(?:pce(?: price(?: index)?| inflation)?|personal consumption expenditures(?: price index)?)(?: core)?$/.test(plain))
      return null;
    const exclusions=seriesQuery(match[3]);
    const categoryOnly=!/^(?:less|minus)$/i.test(match[2]);
    if (/^(?:its |their )/i.test(exclusions.name) ||
        /^(?:(?:the |its |their |this |that )*(?:average|mean|trend|benchmark)|(?:\d{4}|pre[- ]pandemic).*(?:average|mean))/i.test(exclusions.name) ||
        !categoryOnly && /^(?:(?:headline|core|median|trimmed|cyclical|acyclical) (?:pce|cpi|inflation)|pce|cpi|ppi|unemployment|breakevens?)$/i.test(exclusions.name))
      return null;
    return {action:"pceBasket",basis:/\bmarket[- ]based\b/.test(plain) ? /\bcore\b/.test(plain) ? "marketCore" : "market" : /\bcore\b/.test(plain) ? "core" : "headline",
      exclude:exclusions.name,
      rate:base.rate || exclusions.rate,addToChart:/^(?:add|include|overlay)\b/i.test(text),period,months};
  }
  function chartForPlainQuestion(text,period,months) {
    const question=text.replace(/\s+/g," ")
      .replace(/^(?:(?:please|kindly|(?:can|could|would|will) you(?: (?:please|kindly))?(?: (?:tell|show) (?:me|us))?|tell me|i(?:'d| would) like to know|i (?:want to know|was wondering)) )+/i,"")
      .replace(/^(?:if|whether) /i,"")
      .replace(/ (?:right now|at the moment|as of (?:now|today)|these days|lately|recently|today|now|yet)$/i,"")
      .replace(/^(?:we're|we are) /i,"are we ")
      .replace(/^((?:the )?(?:economy|u\.?s\.?)) is /i,"is $1 ");
    if (recessionQuestions.some(pattern=>pattern.test(question))) return {action:"range",series:"real GDP",recessionOverlay:true};
    const topic=topicQuestionText(informalLead(question)).replace(/^show (?=how |what |is )/,"");
    const series=headlineChartQuestions.find(([pattern])=>pattern.test(topic))?.[1] ??
      financeChartQuestions.find(([pattern])=>pattern.test(topic))?.[1] ??
      sourceAwareQuestions.find(([pattern])=>pattern.test(topic))?.[1];
    if (series) return {action:"catalogQuestion",series,period,months};
  }
  const chartHelpQuestion=new RegExp("^(?:help(?: with (?:chart genie|(?:the )?charts?|(?:chart )?commands))?"+
    "|what can (?:chart genie|this tool|you) do|what are (?:my |the )?(?:chart |editing )?options"+
    "|what (?:do|should) i type|what (?:can|should) i ask(?: it| chart genie)?|how (?:do|can) i (?:get started|use (?:this|chart genie)|make my first chart)"+
    "|where do i start|help me (?:get started|make my first chart)|i (?:am|m) new(?: here)?"+
    "|i (?:dont|do not) know (?:how (?:this|chart genie) works|what to (?:ask|type))"+
    "|(?:what|which) (?:(?:kinds?|types?|sorts?) of )?(?:chart )?(?:edits?|changes?|adjustments?|options?|commands?) "+
      "(?:(?:can|could|may) (?:i|we) (?:make|use|ask for|do|choose)|are (?:there|available|supported)|do you support)"+
    "|what (?:else )?(?:can|could) (?:i|we) (?:do|change|edit)"+
    "|how (?:can|could|do) (?:i|we) (?:edit|customize|modify|change) (?:(?:this|the|my|a|an existing) )?(?:chart|plot|graph))"+
    "(?: (?:on|to|in|with) (?:(?:this|the|my|a|an existing) )?(?:chart|plot|graph|commands?|data|chart genie))?$");
  // Compatible requests can share an interpretation while carrying independent date windows.
  const isoChartWindow=/^(.+?) from (\d{4}-(?:0[1-9]|1[0-2])) to (\d{4}-(?:0[1-9]|1[0-2]))[.!?]*$/i;
  const windowedChartActions=new Set(["range","catalogQuestion","compare","briefingChart","contributions","style",
    "styleAll","rateAll","axis","addChartSeries","select","plottedStatistic","selectedGap","namedGap","overlay","pceBasket","expectationsSpread"]);
  const windowedRequests=new Map();
  function parse(input) {
    input=informalLead(input);
    const chartNeed=input.match(new RegExp("^("+politeLead+")(?:i )?need (?:a )?(?:chart|graph|plot) (?:of|for|showing) (.+)$","i"));
    if (chartNeed) input=chartNeed[1]+"show "+chartNeed[2];
    const suffix=input.match(isoChartWindow);
    if (!suffix || suffix[2]>suffix[3]) return parseUncached(input);
    const [,request,start,end]=suffix;
    if (!windowedRequests.has(request)) {
      const command=parseUncached(request);
      const canUseWindow=windowedChartActions.has(command?.action) && !command.period && !command.months &&
        !command.years && !command.fullHistory && !command.replaceSelection && !command.recessionOverlay &&
        !(command.action==="range" && (!command.series || /^(?:the )?(?:current )?(?:chart|graph|plot|view)$/i.test(command.series))) && !command.unavailableActivity &&
        !(command.action==="compare" && broadMacroChart(normalize(request),[start,end])) &&
        !(command.action==="overlay" && !["rolling","rollingMedian","ema","detrend"].includes(command.kind));
      if (windowedRequests.size>=2048) windowedRequests.delete(windowedRequests.keys().next().value);
      windowedRequests.set(request,canUseWindow ? command : null);
    }
    const command=windowedRequests.get(request);
    return command ? {...structuredClone(command),period:[start,end]} : parseUncached(input);
  }

  const sideAxis="(?:left|right|primary|secondary)(?:[- ]hand)?(?: (?:y[- ]?axis|vertical axis|value axis|axis|scale))";
  const yAxisName="(?:"+sideAxis+"|y[- ]?(?:axis|scale)|vertical (?:axis|scale)|value axis|ordinate)";
  const yAxisReference=new RegExp(yAxisName,"i");
  const axisObject="(?:(?:the|my|this|that) )?("+yAxisName+")";
  const axisNumber="((?:[-+]?\\s*(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?|[-+]?\\.\\d+|(?:minus |negative |positive )?(?:zero|one|two|three|four|five|six|seven|eight|nine|ten))(?:\\s*(?:percent(?:age points?)?|pct|pp|%))?)";
  const lowerAxisLimit="(?:min(?:imum)?(?: value)?|lower (?:bound|limit|end)|bottom(?: limit)?|starting (?:point|value)|start)";
  const upperAxisLimit="(?:max(?:imum)?(?: value)?|upper (?:bound|limit|end)|top(?: limit)?|ending (?:point|value)|end)";
  const axisPolite=/^(?:(?:please |kindly )|(?:can|could|would|will) you (?:please )?|(?:i want|i would like|i'd like) (?:you to )?)*/i;
  const axisStartVerb="(?:start|begin|anchor)";
  const axisEndVerb="(?:end|stop|cap)";
  const yAxisLimitLead="^(?:"+axisStartVerb+"|"+axisEndVerb+") "+axisObject;
  const yAxisLimitPrefix=new RegExp(yAxisLimitLead+"(?:( +)(a|at)?)?$","i");
  const yAxisLimitInput=new RegExp(yAxisLimitLead+" +(?:at|from|on|by) +","i");
  function yAxisLimitSuggestions(typed) {
    const phrase=typed.slice(typed.match(axisPolite)[0].length);
    const limit=phrase.match(yAxisLimitPrefix);
    if (!limit) return yAxisLimitInput.test(phrase) ? [] : null;
    const suffix=(limit[2] ? "" : " ")+"at".slice(limit[3]?.length || 0)+" ";
    return [typed+suffix];
  }
  const axisRule=(pattern,kind)=>[new RegExp("^"+pattern+"$","i"),kind];
  const yAxisRules=[
    axisRule("(?:reset|clear|autoscale|auto[- ]scale|use automatic scaling for|restore automatic scaling (?:on|for)) "+axisObject+"(?: limits| range| bounds)?(?: to (?:auto|automatic|default))?","auto"),
    axisRule("(?:put|set|change|switch|return) "+axisObject+" (?:back )?to (?:auto|automatic|automatic scaling|default)","auto"),
    axisRule("(?:(?:set|change|make|let|adjust|zoom|limit|scale|rescale|show|use) )?"+axisObject+
      "(?: (?:range|limits|bounds))?(?: (?:to )?(?:go|run|span))?(?:(?: (?:to|at))? (?:from|between))? "+axisNumber+
      " (?:to|through|until|and) "+axisNumber,"range"),
    axisRule("(?:start|begin) "+axisObject+" (?:at|from) "+axisNumber+" and (?:end|stop) (?:at|on) "+axisNumber,"range"),
    axisRule("set "+axisObject+" "+lowerAxisLimit+" (?:to|at) "+axisNumber+
      " and "+upperAxisLimit+" (?:to|at) "+axisNumber,"range"),
    axisRule(axisStartVerb+" "+axisObject+" (?:at|from|on) "+axisNumber,"min"),
    axisRule(axisEndVerb+" "+axisObject+" (?:at|by|on) "+axisNumber,"max"),
    axisRule("(?:(?:set|make|have|let) )?"+axisObject+" (?:to |should |must )?(?:starts?|begins?) (?:at|from|on) "+axisNumber,"min"),
    axisRule("(?:(?:set|make|have|let) )?"+axisObject+" (?:to |should |must )?(?:ends?|stops?|top out) (?:at|by|on) "+axisNumber,"max"),
    ...[["min",lowerAxisLimit],["max",upperAxisLimit]].flatMap(([kind,limit])=>[
      axisRule("(?:(?:set|make|change|adjust|move|put) )?"+axisObject+" "+limit+"(?: (?:to|at|of|is|=))? "+axisNumber,kind),
      axisRule("(?:(?:set|make|change|adjust|move|put) )?(?:the )?"+limit+" (?:of|for|on) "+axisObject+
        "(?: (?:to|at|of|is|=))? "+axisNumber,kind),
    ]),
    axisRule("(?:clip|crop|cut off|truncate) "+axisObject+" below "+axisNumber,"min"),
    axisRule("(?:clip|crop|cut off|truncate) "+axisObject+" above "+axisNumber,"max"),
  ];
  function yAxisBoundsRequest(input) {
    if (!yAxisReference.test(input)) return null;
    const text=input.replace(axisPolite,"").replace(/[−–—]/g,"-").replace(/\s+please$/i,"").trim();
    const number=value=>{
      const raw=value.replace(/[,]/g,"").replace(/\s*(?:percent(?:age points?)?|pct|pp|%)$/i,"").trim().toLowerCase();
      const word=raw.replace(/^(?:minus |negative |positive )/,"");
      const named=["zero","one","two","three","four","five","six","seven","eight","nine","ten"].indexOf(word);
      return named<0 ? Number(raw.replace(/\s+/g,"")) : /^minus |^negative /.test(raw) ? -named : named;
    };
    for (const [pattern,kind] of yAxisRules) {
      const match=text.match(pattern);
      if (!match) continue;
      const [,name,first,second]=match;
      const axis=/^(?:right|secondary)/i.test(name) ? "right" : /^(?:left|primary)/i.test(name) ? "left" : "default";
      if (kind==="auto") return {action:"yAxisBounds",axis,reset:true};
      if (kind==="range") return {action:"yAxisBounds",axis,min:number(first),max:number(second)};
      return {action:"yAxisBounds",axis,[kind]:number(first)};
    }
    return null;
  }

  const undoChartRequest=new RegExp("^"+politeLead+
    "(?:undo(?: (?:that|it|(?:the )?last (?:chart )?(?:change|edit|command|action)))?|"+
    "revert (?:that|(?:the )?last (?:change|edit|command))|restore (?:the )?previous chart|(?:go|take me) back one step)(?: please)?$","i");

  const priceIndexLead=/^(?:(?:show(?: me)?|plot|chart|graph|give me|pull up|display|what(?: is| was)|i want to see) )?(?:the )?/i;
  const priceIndexFamily=/\b(CPI(?:-U)?|PCE|consumer price index|personal consumption expenditures)\b/i;
  function categoryPriceIndex(input) {
    if (!/\bprice index\b/i.test(input)) return null;
    const text=input.replace(new RegExp("^"+politeLead,"i"),"").replace(priceIndexLead,"");
    const family=text.match(priceIndexFamily);
    const kind=family && /^(?:cpi|consumer)/i.test(family[0]) ? "CPI" : family ? "PCE" : undefined;
    // Preserve aggregate names, including the consumer price index itself.
    if (/^(?:headline |core )?(?:consumer price index|personal consumption expenditures price index)$/i.test(text)) return null;
    const rest=text.replace(/\bconsumer price index\b/gi,"price index")
      .replace(/\b(CPI(?:-U)?|PCE|personal consumption expenditures)\b/gi,"")
      .replace(/[()]/g,"").replace(/\s+/g," ").trim();
    const match=rest.match(/^price index\s+(?:of|for|on)\s+(.+)$|^(.+?)\s+price index$/i);
    const category=match?.[1] || match?.[2];
    if (!category || /^(?:all items|headline|core|aggregate|total)$/i.test(category) && !kind ||
        /\b(?:less|minus|excluding|without|against|versus|since|from|between|growth|change)\b/i.test(category)) return null;
    return {action:"categoryPriceIndex",category:category.replace(/^the /i,"").trim(),kind};
  }

  const curveName="(?:(?:u\\.?s\\.? )?(?:treasury |government bond |bond )?(?:par )?yield curves?|(?:treasury |treasuries )?(?:term structure of (?:interest rates|yields)|yields by maturity)|(?:treasury |u\\.?s\\.? )curve)";
  const curveLead=new RegExp("^"+politeLead+
    "(?:(?:show(?: me| us)?|plot(?: me)?|draw|chart|graph|display|give me|pull up|bring up|let me see|compare|i want to see|i'd like to see) )?(?:the )?"+
    "((?:nominal and real|real and nominal|nominal vs\\.? real|nominal|real|tips|breakeven|inflation[- ]adjusted) )?"+
    "((?:current|latest|historical|today's) )?"+curveName+"(?: (.+))?$","i");
  function curveDate(text) {
    const value=text.trim().replace(/^(?:(?:as of|on|in|for|at|from|the end of|end of) )+/i,"").replace(/\s+please$/i,"");
    if (/^(?:now|current|latest|today|today's|most recent|last close)$/i.test(value)) return "latest";
    if (/^(?:previous trading day|prior trading day|previous close|yesterday)$/i.test(value)) return "previous";
    if (/^(?:(?:a|one|1) year ago|same (?:time|date) last year|this time last year)$/i.test(value)) return "year-ago";
    if (/^before (?:covid|the pandemic)$/i.test(value)) return "2020-02";
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return eventPeriod(value) ? value : undefined;
    const full=value.match(/^([a-z]+)\.? (\d{1,2}),? (\d{4})$|^(\d{1,2})\/(\d{1,2})\/(\d{4})$/i);
    if (full) {
      const month=full[1] ? monthNames.findIndex(name=>name.toLowerCase().startsWith(full[1].toLowerCase()))+1 : Number(full[4]);
      const day=Number(full[2] || full[5]),year=full[3] || full[6];
      const iso=year+"-"+String(month).padStart(2,"0")+"-"+String(day).padStart(2,"0");
      return eventPeriod(iso) ? iso : undefined;
    }
    const endpoint=dateOnlyEndpoint(value);
    return endpoint && (/^\d{4}$/.test(endpoint) ? endpoint : bounds([endpoint,endpoint])?.[1]);
  }
  function treasuryCurveRequest(text) {
    if (!/\b(?:curve|curves|maturity|term structure)\b/i.test(text)) return null;
    const body=text.replace(/^(?:(?:what does|what did|how does|how did) (?:the )?)(.+?) look(?: like)?(?: (.+))?$/i,
      (_,name,tail)=>"show "+name+(tail ? " "+tail : ""));
    const match=body.match(curveLead);
    if (!match) return null;
    const [,kind,,tail]=match;
    const raw=kind?.trim().toLowerCase() || "";
    const mode=/and|vs/.test(raw) ? "both" : /^breakeven/.test(raw) ? "breakeven" :
      /^(?:real|tips|inflation)/.test(raw) ? "real" : "nominal";
    const dates=tail ? tail.split(/ (?:vs\.?|versus|against|with|alongside|and|compared (?:with|to)) /i).map(curveDate) : ["latest"];
    if (!dates.length || dates.length>4 || !dates.every(Boolean)) return null;
    return {action:"treasuryCurve",mode,dates:[...new Set(dates)]};
  }

  function parseUncached(input) {
    const raw=input.trim();
    const withoutPunctuation=raw.replace(/[.!?]+$/,"");
    if (undoChartRequest.test(withoutPunctuation)) return {action:"undoChart"};
    const specialChart=treasuryCurveRequest(withoutPunctuation) || categoryPriceIndex(withoutPunctuation);
    if (specialChart) return specialChart;
    const yAxisBounds=yAxisBoundsRequest(withoutPunctuation);
    if (yAxisBounds) return yAxisBounds;
    const helpRequest=withoutPunctuation.replace(new RegExp("^"+politeLead+"(?:(?:tell|show) me )?","i"),"");
    if (chartHelpQuestion.test(topicQuestionText(helpRequest)))
      return {action:"chartHelp"};
    if (plainGrowthRequest.test(helpRequest)) return anchoredRequest(helpRequest);
    const chartStart=chartStartRequest(withoutPunctuation.replace(/[’‘]/g,"'").replace(/\s+/g," "));
    if (chartStart) return chartStart;
    const dateChange=helpRequest.match(/^(?:(?:can|could|may) (?:i|we) )?(?:change|set|switch|adjust|reset|move) (?:the |this |my )?(?:(?:chart|plot|graph) )?(?:dates|date range|time range|date window|time window|x[- ]axis) (?:(?:to|from|between|over) )?(.+)$/i);
    const afterDate=helpRequest.match(/^(?:show(?: me)?|plot|display) after (.+)$/i);
    const dateRange=dateOnlyRequest(withoutPunctuation.replace(/\s+/g," ")) ||
      (dateChange && dateOnlyRequest("show "+dateChange[1])) ||
      (afterDate && dateOnlyRequest("show since "+afterDate[1]));
    if (dateRange) return dateRange;
    if (fullHistoryOnly.test(withoutPunctuation)) return {action:"range",years:"all"};
    const history=withoutPunctuation.match(fullHistoryTail);
    if (history) {
      const request=parse(withoutPunctuation.slice(0,history.index));
      if (["range","compare","briefingChart","style","select","addChartSeries","contributions","cyclicalPceChoice","cyclicalComponentOnly","demographics","catalogQuestion"].includes(request?.action))
        return {...request,fullHistory:true};
    }
    const timed=leadingChartWindow(raw);
    if (timed) return parse(timed.body+timed.suffix);
    const macroChart=broadMacroChart(withoutPunctuation);
    if (macroChart) return macroChart;
    const activityQuestion=activityCatalogQuestion(withoutPunctuation);
    if (activityQuestion) return activityQuestion;
    const demographicChart=demographicRequest(withoutPunctuation);
    if (demographicChart) return demographicChart;
    const plainQuestion=chartForPlainQuestion(withoutPunctuation.replace(/[’‘ʼ]/g,"'"));
    if (plainQuestion) return plainQuestion;
    if (!/ (?:from|since|between|to|through|during|over|for|in) (?:the last|\d{4}\b|[a-z]+ \d{4}\b)/i.test(withoutPunctuation) ||
      / (?:group|category|section)(?: (?:recently|today|over time|historically|changed|evolved|please))?$/i.test(withoutPunctuation)) {
      const catalog=catalogQuestion(withoutPunctuation);
      if (catalog) return catalog;
    }
    const frame=raw.replace(/[’‘ʼ]/g,"'").match(chartFrame);
    if (frame && raw.length>frame[0].length) {
      const command=parse("show "+raw.slice(frame[0].length));
      const type=/^time/i.test(frame[1]) ? "line" : typeFor(frame[1]);
      if (command?.action==="cyclicalPceChoice") return cyclicalPceChart(command,type==="bar" ? "contributions" : "rates");
      if (command?.action==="compare")
        return {...command,types:[command.types?.[0] || type,command.types?.[1] || type]};
      if (command?.action==="range" && scopePattern.test(command.series || "")) {
        const count=plottedRequestedCount(command.series);
        return {action:"styleAll",type,...(count ? {count} : {}),...(command.period ? {period:command.period} : {})};
      }
      if (command?.action==="rateAll") return {...command,type};
      if (command?.action==="range" || command?.action==="briefingChart")
        return {...command,type:command.type || type};
      if (command?.action==="style") return {...command,action:"range"};
      return command;
    }
    const recession=recessionRequest(raw);
    if (recession) return recession;
    const shadingEdit=editShading(raw.replace(new RegExp("^"+politeLead,"i"),"").replace(/[.!?]+$/,""));
    if (shadingEdit) return shadingEdit;
    const recessionOverlay=raw.match(/ (?:with|plus|including) (?:the )?(?:NBER )?(?:recession (?:bars|shading|bands)|recessions shaded)$/i);
    if (recessionOverlay) {
      const chart=parse(raw.slice(0,recessionOverlay.index));
      if (chart?.action) return {...chart,recessionOverlay:true};
    }
    const prefix=replacementPrefix(raw);
    if (prefix) {
      const requested=raw.slice(prefix.length);
      const command=viewOperand(requested) && parse(requested);
      if (!command || !["range","style","compare","contributions","anchoredPath","cyclicalPceChoice"].includes(command.action) ||
          (["range","style"].includes(command.action) && !command.series)) return null;
      return {...command,action:command.action==="style" ? "range" : command.action,replaceSelection:true};
    }
    const labelLead=plottedLabelPrefix(raw);
    if (labelLead) {
      const series=raw.slice(labelLead.length).trim();
      if (series) return {action:"labelSeries",series,reference:percentReference(series)};
    }
    const namedEvent=raw.match(/\s+(?:label(?:l)?ed|called|named|titled|(?:and )?label(?: it| this)?(?: as)?)(?:\s+(.+))?$/i);
    const candidate=normalize(namedEvent ? raw.slice(0,namedEvent.index) : raw);
    const cyclicalStack=candidate.match(/^stack (.+ (?:and|alongside|with) .+)$/i);
    if (cyclicalStack && cyclicalPair(cyclicalStack[1])) return contributionRequest(candidate);
    const shading=shadingRequest(candidate,namedEvent?.[1] || "");
    if (shading) return shading;
    if (stackPlotted.test(candidate)) return {action:"stackPlotted",enabled:true};
    if (unstackPlotted.test(candidate)) return {action:"stackPlotted",enabled:false};
    const addToStack=stackContributionAdd(candidate);
    if (addToStack) return addToStack;
    const axis=axisRequest(candidate);
    if (axis) return axis;
    const referenceInput=candidate
      .replace(/^(?:add(?: in)?|include|put(?: in)?|show|draw|plot|insert|overlay|place|mark|display|superimpose|keep|create|set|give|i want|i'd like)(?: me)? /i,"")
      .replace(/ (?:(?:on|onto|in|over|on top of) (?:(?:the|this|my) )?(?:(?:existing|current) )?(?:chart|plot|graph)|on top)$/i,"");
    const reference=percentReference(referenceInput);
    if (reference) return {action:"referenceLine",...reference,label:namedEvent?.[1] ? cleanLabel(namedEvent[1]) : null};
    const order=stackOrderRequest(candidate);
    if (order) return order;
    const fullEvent=candidate.match(eventPattern) || candidate.match(eventReverse);
    const directEvent=candidate.match(/^(?:annotate|mark|pin|flag|highlight) (?:(?:on|at|in) )?(.+)$/i);
    const event=fullEvent || (directEvent && eventPeriod(directEvent[1]) ? directEvent : null);
    if (event) return {action:"event",date:event[1],label:namedEvent ? cleanLabel(namedEvent[1]) : ""};
    let text=namedEvent ? normalize(raw) : candidate;
    const addedTransform=additiveTransformation(text);
    if (addedTransform) return addedTransform;
    const repeated=repeatReplacement(text) || repeatRequest(text);
    if (repeated && detrendedRequest(text)?.series!=="this series") return repeated;
    const anchored=anchoredRequest(text);
    if (anchored) return anchored;
    if (reverseGap.test(text)) return {action:"flipGap"};
    if (clearSeriesOnly.test(text)) return {action:"clearSeries"};
    if (/^(?:clear|remove) (?:all )?(?:events|event (?:bars|markers|annotations))$/i.test(text))
      return {action:"clearEvents"};
    const removeEvent=raw.match(/^(?:please |(?:could|can|would) you )?remove (?:the )?event(?: (?:bar|line|marker))? (.+)$/i);
    if (removeEvent) return {action:"removeEvent",label:cleanLabel(removeEvent[1])};
    const recessions=text.match(/^(add|show|enable|turn on|hide|remove|disable|turn off) (?:the )?(?:(?:nber|u\.s\.) )?(?:recession(?:s| (?:bars|shading|bands))|shading for recessions)$/i);
    if (recessions) return {action:"recessions",enabled:/^(?:add|show|enable|turn on)$/i.test(recessions[1])};
    if (/^shade (?:the )?(?:nber )?recessions$/i.test(text)) return {action:"recessions",enabled:true};
    const removing=removalTarget(text);
    const removeReference=removing && referenceRemoval(removing);
    if (removeReference) return removeReference;
    const lineDate=lineDateRequest(text);
    if (lineDate) return lineDate;
    const historicalAverage=text.match(new RegExp("^(?:(?:show|add|plot|calculate|draw) )?(?:the )?(?:historical|historic|long[- ]run) (?:average|mean)(?: line)? (?:of|for|on) (.+?) (?:(?:between|from|over|during|for|in) )?"+baseDate+"\\s*(?:and|to|through|until|[–—-])\\s*"+baseDate+"$","i"));
    const possessiveAverage=!historicalAverage && text.match(new RegExp("^(?:show|plot|draw|add) (.+?)'s (?:historical|historic|long[- ]run) (?:average|mean)(?: line)? (?:between|from|over|during|for|in) "+baseDate+" (?:and|to|through|until) "+baseDate+"$","i"));
    const averageLine=historicalAverage || possessiveAverage;
    if (averageLine) return {action:"historicalAverage",series:averageLine[1],period:averageLine.slice(2)};
    const removedComponent=removedComponentRequest(text);
    if (removedComponent && detrendedRequest(text)?.series!=="this series") return removedComponent;
    const dateOnly=dateOnlyRequest(text);
    if (dateOnly) return dateOnly;
    if (!/\b(?:perform|apply|run) detrending (?:on|in) (?:the |this |my )?(?:chart|plot|graph)$/i.test(text))
      text=text.replace(/ (?:on|onto|in) (?:the |a |this |my )?(?:chart|plot|graph)$/i,"");
    let period, lambda;
    const window = new RegExp("\\s+(?:between|from|over|covering) "+rangeDate+" (?:and|to|through|until) "+rangeDate+"$","i");
    const singleWindow = /\s+(?:in|during|for) (\d{4}(?:-\d{2})?|[a-z]+ \d{4}|\d{2})$/i;
    const sinceWindow = new RegExp("\\s+"+openStart+" +"+rangeDate+"$","i");
    const throughWindow = new RegExp("\\s+(?:through|up to|ending (?:in|at|on)|until) +"+rangeDate+"$","i");
    const shortWindow = /\s+(?:between |from |for |over |covering )?(\d{4}|\d{2})\s*[–—-]\s*(\d{4}|\d{2})$/;
    const smoothing = /\s+(?:with|using) (?:lambda|λ)\s*=?\s*(\d+(?:\.\d+)?(?:e[+-]?\d+)?)$/i;
    for (let i=0;i<2;i++) {
      const rebase=/^rebase\b/i.test(text);
      const isBaseDate=rebase && /\b(?:in|at|on) (?:\d{4}(?:-\d{2})?|\d{2}|[a-z]+ \d{4})$/i.test(text);
      const ageBand=/\b(?:ages?|aged) \d{2}\s*[–—-]\s*\d{2}$/i.test(text) ||
        /\b(?:unemployment|jobless|participation|epop|employment|wage|pay|tracker)\b.*\b(?:16\s*[–—-]\s*(?:19|24)|25\s*[–—-]\s*54)$/i.test(text);
      const dates=!period && (text.match(window) || (!isBaseDate && !ageBand && text.match(shortWindow)));
      const single=!period && !isBaseDate && text.match(singleWindow);
      const since=!period && (text.match(namedSeriesOnwards) || text.match(sinceWindow));
      const through=!period && text.match(throughWindow);
      const hpLambda = lambda===undefined && text.match(smoothing);
      if (dates) {period=dates.slice(1).map(date=>dateOnlyEndpoint(date) || date);text=text.slice(0,dates.index);}
      else if (since) {period=[dateOnlyEndpoint(since[1]) || since[1],null];text=text.slice(0,since.index);}
      else if (through) {period=[null,dateOnlyEndpoint(through[1]) || through[1]];text=text.slice(0,through.index);}
      else if (single) {period=[single[1],single[1]];text=text.slice(0,single.index);}
      else if (hpLambda) {lambda=Number(hpLambda[1]);text=text.slice(0,hpLambda.index);}
      else break;
    }
    if (/^show(?: me)? (?:the )?pre-pandemic(?: (?:data|period|history|years))?$/i.test(text))
      return {action:"range",period:prePandemic};
    const historical = text.match(/\s+(?:(?:in|during|over|for) )?(?:the )?pre-pandemic(?: (?:period|years))?$/i);
    if (historical) {period=prePandemic;text=text.slice(0,historical.index);}
    const seriesConstruction=!(!period && (recentFirst.test(text) || recentSuffix.test(text))) && (pceBasketRequest(text,period) || expectationsSpread(text,period));
    if (seriesConstruction) return seriesConstruction;
    const plotOverlay=overlayRequest(text,period);
    if (plotOverlay) return plottedFormat(text,period) || plotOverlay;
    const cyclicalBars=/\bcyclical\b/i.test(text) && /\bacyclical\b/i.test(text) && /\b(?:bars?|columns?|split|decomposed|broken down)\b/i.test(text);
    if (cyclicalBars || /^(?:how much|show) of /i.test(text) || /\b(?:contributions?|contributes|contributing|contributed|breakdown|break down|decompose|drove|drives|driving|makes up|by (?:spending )?categor(?:y|ies)|by component|by sector|stacked|stack)\b/i.test(text)) {
      const contributions=contributionRequest(text,period);
      if (contributions) return contributions;
    }
    const first=!period && text.match(recentFirst);
    const recent=!period && !first && text.match(recentSuffix);
    let recentMonths;
    if (first) {
      recentMonths=monthCount(first[1],first[2]);
      text="show "+first[3];
    } else if (recent && recent.index > 5) {
      recentMonths=monthCount(recent[1],recent[2]);
      text=text.slice(0,recent.index);
    }
    if (period || recentMonths) {
      const overview=broadMacroChart(text,period);
      if (overview) return recentMonths ? {...overview,months:recentMonths} : overview;
    }
    const requestedBasket=pceBasketRequest(text,period,recentMonths) || expectationsSpread(text,period,recentMonths);
    if (requestedBasket) return requestedBasket;
    const relationship=relationshipRequest(text,period,recentMonths);
    if (relationship) return relationship;
    const demographics=demographicRequest(text,period,recentMonths);
    if (demographics) return demographics;
    const industry=industryRequest(text,period,recentMonths);
    if (industry) return industry;
    const housingLevels=housingLevelsRequest(text,period,recentMonths);
    if (housingLevels) return housingLevels;
    const levelRequest=text.match(/^(?:show(?: me)?|plot|chart|display|give me) (?:the )?levels? (?:of|for) (.+)$/i);
    if (levelRequest) return {action:"range",series:levelRequest[1],rate:"level",period,months:recentMonths};
    const shorthandColor=text.match(/^(?:change to|make it|use|(?:the )?(?:line|bar)(?: in| as| to)?) (.+)$/i);
    const color=shorthandColor && commandColor(shorthandColor[1]);
    if (color) return {action:"color",series:"it",colorName:shorthandColor[1].toLowerCase(),color,period};
    const shorthandStatistic=text.match(/^(?:(?:show|calculate|find) )?(correlation|covariance) (?:both|these two|those two|two lines)$/i);
    if (shorthandStatistic) return {action:"plottedStatistic",kind:shorthandStatistic[1].toLowerCase(),period};
    const plainPeriodQuestion=chartForPlainQuestion(text,period,recentMonths);
    if (plainPeriodQuestion) return plainPeriodQuestion;
    const catalog=catalogQuestion(text,period,recentMonths);
    if (catalog) return catalog;
    const cyclical=cyclicalPceRequest(text,period,recentMonths);
    if (cyclical) return cyclical;
    const againstCurrent=chartComparisonOperand(text)?.[1];
    if (againstCurrent) {
      const target=againstCurrent.replace(/^(?:its |their |the )/i,"");
      const reference=percentReference(target);
      if (reference) return {action:"referenceLine",...reference};
      const average=target.match(new RegExp("^"+averageReference+"$","i"));
      if (average) return {action:"overlay",kind:"benchmark",series:"this series",period:averagePeriod(...average.slice(1),period)};
      const style=analyzeStyle(againstCurrent);
      return {action:style.type ? "addChartSeries" : "select",series:style.name,period,
        ...(recentMonths===undefined ? {} : {months:recentMonths}),...(style.type ? {type:style.type} : {})};
    }
    if (/^how many (?:job )?(?:openings|vacancies) (?:per|for every|for each) (?:a )?(?:job seeker|unemployed (?:person|worker))$/i.test(text))
      text="show vacancy unemployment ratio";
    const pairQuestion=text.match(/^how (?:do|did|have) (.+?) (?:compare|stack up|differ|move together)(?: (?:over time|historically))?$/i);
    if (pairQuestion && /,|\s+(?:and|plus)\s+/i.test(pairQuestion[1])) text="compare "+pairQuestion[1];
    const question=text.match(/^how (?:does|do|did) (.+?) (?:compare|stack up|measure up) (?:against|to|with|versus) (.+)$/i);
    if (question) text="show "+question[1]+" against "+question[2];
    const counts=text.match(/^are there more (.+?) than (.+)$/i);
    if (counts) text="show "+counts[1]+" against "+counts[2];
    const briefing=briefingRequest(text,period,recentMonths);
    if (briefing) return briefing;
    const detrended=detrendedRequest(text,period,lambda);
    if (detrended) return detrended;
    const gapAverage=text.match(new RegExp("^(?:(?:show|plot|compare) )?((?:the |this |current |plotted )?(?:"+gapWords.join("|")+
      ")) (?:with|alongside|together with|overlaid with) (?:its |the )?"+averageReference+"$","i"));
    if (gapAverage) {
      const [,series,first,last,reference]=gapAverage;
      return {action:"overlay",kind:"benchmark",series,period:averagePeriod(first,last,reference,period),
        ...(recentMonths===undefined ? {} : {months:recentMonths})};
    }
    const plottedAverage=text.match(new RegExp("^(?:show|plot) ((?:this |the |current |selected |plotted )?series) with (?:its |their |the )?"+averageReference+"$","i"));
    if (plottedAverage) {
      const [,series,first,last,reference]=plottedAverage;
      return {action:"overlay",kind:"benchmark",series,period:averagePeriod(first,last,reference,period)};
    }
    const averages=selectedAverages(text,period);
    if (averages) return {...averages,...(recentMonths===undefined ? {} : {months:recentMonths})};
    const plotStatistic=text.match(plottedStatistic);
    if (plotStatistic) return {action:"plottedStatistic",kind:plotStatistic[1]?.toLowerCase() || "correlation",period,
      ...(recentMonths===undefined ? {} : {months:recentMonths})};
    if (selectedGap.test(text.replace(/^how (?:wide|big|large) is /i,"show ")))
      return {action:"selectedGap",period,...(recentMonths===undefined ? {} : {months:recentMonths})};
    const plottedRelative=relativeToPlottedSeries(text,period);
    if (plottedRelative) return plottedRelative;
    const namedDifference=text.replace(/^how (?:wide|big|large) is /i,"show ").match(namedGap);
    if (namedDifference && !/\b(?:average|mean)$/i.test(namedDifference[2]))
      return {...namedGapCommand(namedDifference,period),...(recentMonths===undefined ? {} : {months:recentMonths})};
    const pairedPce=/\b(?:core|headline)\b/i.test(text) && seriesQuery(text.replace(/^(?:show|compare) /i,""));
    const pcePair=pairedPce && !pairedPce.conflictingRates && sharedPce(pairedPce.name);
    if (pcePair) return {action:"compare",series:pcePair[0],other:pcePair[1],period,
      ...(pairedPce.rate ? {rate:pairedPce.rate} : {}),
      ...(recentMonths===undefined ? {} : {months:recentMonths})};
    const filtering=text.match(/^(?:filter |show (?:the )?filtered (?:version of )?)(.+?) (?:using|with|via) (.+)$/i);
    if (filtering) {
      const method=parseFilter(filtering[2]);
      if (!method || (lambda!==undefined && !["hpTrend","hpCycle"].includes(method.kind))) return null;
      const series=filtering[1];
      return {action:"overlay",...method,series,period,lambda,filter:true};
    }
    const format=plottedFormat(text,period);
    if (format) return format;
    const standaloneRate=rateToken(text);
    if (standaloneRate) return {action:"rateAll",rate:standaloneRate};
    if (/^clear (?:all )?(?:analysis|overlays)$/i.test(text)) return {action:"clear"};
    if (/^show (?:all|full) (?:history|data)$/i.test(text)) return {action:"range", years:"all"};
    if (period && /^show(?: me)?(?: (?:the |selected )?(?:dates|data|history|series|chart))?$/i.test(text)) return {action:"range", period};
    const datedAxis=period && axisRequest(text);
    if (datedAxis) return {...datedAxis,period};
    const recolorLine=styleAdjustment(text) || colorRequest(text);
    if (recolorLine) return recolorLine;
    const patterns = [
      [/^show(?: me)? (?:the )?last (\d+(?:\.\d+)?) ?(?:years?|y|-year)$/i, m=>({action:"range", years:String(Number(m[1]))})],
      [/^show(?: me)? (?:the )?last (\d+) ?(?:months?|m)$/i,m=>({action:"range",months:Number(m[1])})],
      [recentOnly,m=>({action:"range",months:monthCount(m[1],m[2])})],
      [/^(?:(?:show(?: me)?|plot|compare) )?(.+?) (?:relative to|less|minus) (?:its |the )?(\d+)[ -]year trailing (?:average|mean)$/i,
        m=>({action:"overlay",kind:"relativeTrailing",series:m[1],years:Number(m[2]),period})],
      [new RegExp("^(?:(?:show|plot|compare) )?(.+?) (?:relative to|less|minus) (?:its |their own |their |the )?"+averageReference+"$","i"),
        m=>({action:"overlay",kind:"relative",series:m[1],period:averagePeriod(m[2],m[3],m[4],period)})],
      [/^compare (.+?) (?:against|to|with|versus|vs\.?) (?:its |the )?(?:(2016[–-]2019|pre-pandemic) )?(?:average|mean)(?: level)?$/i,
        m=>({action:"overlay",kind:"benchmark",series:m[1],period:m[2] ? prePandemic : period})],
      [new RegExp("^(?:show|plot) (.+?) (?:against|versus|vs\\.?) (?:its |the )?"+averageReference+"$","i"),
        m=>({action:"overlay",kind:"relative",series:m[1],period:averagePeriod(m[2],m[3],m[4],period)})],
      [/^(?:show|plot|add) (?:the )?(?:average|mean)(?: level)? (?:of|for) (.+)$/i, m=>({action:"overlay", kind:"benchmark", series:m[1],period})],
      [/^(?:(?:show|plot|calculate|compute) )?(.+?) (?:minus|less|relative to) (.+)$/i,
        m=>namedGapCommand(m,period)],
      [comparisonPattern,
        m=>comparisonCommand(m,period)],
      [/^add (?:a |an |the )?(?:(linear|quadratic|cubic|exponential|logarithmic|power) )?trend(?: ?line)?(?: (?:for|of|to) (.+))?$/i,
        m=>({action:"overlay",kind:"trend",trend:m[1]?.toLowerCase() || "linear",series:m[2],period})],
      [/^remove (?:a |an |the )?(?:(linear|quadratic|cubic|exponential|logarithmic|power) )?trend(?: ?line)?(?: (?:for|of|from) (.+))?$/i,
        m=>({action:"removeTrend",trend:m[1]?.toLowerCase(),series:m[2]})],
      [/^(?:(?:show|plot|add) (?:a |an |the )?)?(\d+)[ -]?(month|quarter|year|period)s? (exponential moving average|moving average|moving median)(?: (?:of|for|to) (.+))?$/i,
        m=>({action:"overlay",kind:{"moving average":"rolling","moving median":"rollingMedian","exponential moving average":"ema"}[m[3].toLowerCase()],window:Number(m[1]),frequency:m[2].toLowerCase(),series:m[4],period})],
      [/^rebase (.+?) to 100(?: (?:in|at|on) (\d{4}(?:-\d{2})?|\d{2}|[a-z]+ \d{4}))?$/i, m=>({action:"overlay",kind:"rebase",series:m[1],base:m[2],period})],
      [/^(?:take (?:the )?(?:natural )?log of|log) (.+)$/i, m=>({action:"overlay",kind:"log",series:m[1],period})],
      [/^(?:apply (?:the )?)?(?:HP|Hodrick[–-]Prescott) filter (?:to )?(.+)$/i,
        m=>({action:"overlay",kind:"hpTrend",series:m[1],lambda,period})],
      [/^(?:show|plot|add) (?:the )?(?:HP|Hodrick[–-]Prescott) (trend|cycle) (?:for|of) (.+)$/i,
        m=>({action:"overlay",kind:m[1].toLowerCase()==="trend"?"hpTrend":"hpCycle",series:m[2],lambda,period})],
      [/^smooth (.+?) (?:using|with) (?:the |an? )?(\d+)[ -]year trailing (?:average|mean)$/i,
        m=>({action:"overlay",kind:"trailingTrend",years:Number(m[2]),series:m[1],period})],
      [/^detrend (.+?) (?:using|with) (?:the |an? )?(?:HP|Hodrick[–-]Prescott) filter$/i,
        m=>({action:"overlay",kind:"hpCycle",series:m[1],lambda,period})],
      [/^detrend (.+?) (?:using|with) (?:the |an? )?(\d+)[ -]year trailing (?:average|mean)$/i,
        m=>({action:"overlay",kind:"trailingCycle",years:Number(m[2]),series:m[1],period})],
      [/^detrend (.+?)(?: using (?:a )?(linear|quadratic|cubic|exponential|logarithmic|power) trend)?$/i,
        m=>({action:"overlay",kind:"detrend",series:m[1],trend:m[2]?.toLowerCase() || "linear",period})],
      [/^(standardize|difference) (.+)$/i, m=>({action:"overlay",kind:m[1].toLowerCase(),series:m[2],period})],
      [/^add (?:the )?((?:federal |public )?(?:debt|(?:budget )?deficit|budget balance|receipts|revenue|outlays|spending|(?:net )?interest)(?: ratio)? to GDP)(?: to (?:this|the|my) chart)?$/i,
        m=>({action:"select",series:m[1],period})],
      [/^(multiply|divide|add|subtract) (.+?) (by|to|from) (.+)$/i, m=>{
        const kind=m[1].toLowerCase();
        if ({multiply:"by",divide:"by",add:"to",subtract:"from"}[kind] !== m[3].toLowerCase()) return null;
        return {action:"overlay",kind,series:kind==="subtract"?m[4]:m[2],other:kind==="subtract"?m[2]:m[4],period};
      }],
      [/^(?:(?:what is|show|calculate|compute|find|give|report|tell me|work out) )?(?:the )?(?:pearson )?(correlation|covariance) (?:between|of|for|across|among) (.+?) (?:and|with|against|versus|vs\.?) (.+)$/i,
        m=>({action:"stat",kind:m[1].toLowerCase(),series:m[2],other:m[3],period})],
      [/^correlate (.+?) with (.+)$/i,m=>({action:"stat",kind:"correlation",series:m[1],other:m[2],period})],
      [/^how volatile is (.+)$/i,m=>({action:"stat",kind:"standard deviation",series:m[1],period})],
      [/^(?:(?:what is|calculate) )?(?:the )?(\d{1,3})(?:st|nd|rd|th) percentile (?:of|for) (.+)$/i,
        m=>({action:"stat",kind:"percentile",percentile:Number(m[1]),series:m[2],period})],
      [/^(?:(?:what is|calculate|compute|find|give|report|tell me|work out) )?(?:the )?(standard deviation|std dev|variance|interquartile range|average|mean|median|minimum|maximum|count) (?:of|for) (.+)$/i,
        m=>({action:"stat",kind:m[1].toLowerCase(),series:m[2],period})],
      [new RegExp("^show(?: me)?(?: (?:(?:(?:these|those|the|all|my|our|current|selected|plotted) )*series|the chart|the data|this chart|them|it|everything))? (?:(?:in|as|at|on) )?"+ratePhrase+"(?: terms| basis| rates)?$", "i"),
        m=>({action:"rateAll",rate:rateToken(m[1])})],
      [new RegExp("^show(?: me)? (.+?) (?:in|at|on) "+ratePhrase+"(?: terms| basis| rates)?$", "i"),
        m=>({action:"range",series:m[1]+" "+m[2],period})],
      [new RegExp("^(?:make|set|switch|change|turn|convert|format|adjust) (.+?) (?:(?:to be|as|into|to) )?(?:an? )?("+plottedChartType+")$","i"),
        m=>({action:"style",series:m[1],type:typeFor(m[2])})],
      [/^show (.+?) (?:as|using|in) (bars?|columns?|lines?)$/i,m=>({action:"style",series:m[1],type:typeFor(m[2])})],
      [/^show (.+?) (?:as|using|on|in) (?:a |an )?(line|bar|column)[ -](?:chart|plot|graph)$/i,
        m=>({action:"range",series:m[1],type:typeFor(m[2]),period})],
      [new RegExp("^(?:change|set|make) (?:(?:all |the )?(?:selected )?series )?(?:to )?"+ratePhrase+"$", "i"),
        m=>({action:"rateAll",rate:rateToken(m[1])})],
      [new RegExp("^(?:set|make|change|i want) (.+?) (?:to (?:be )?)?"+ratePhrase+"$", "i"),
        m=>({action:"rate",series:m[1],rate:rateToken(m[2])})],
      [/^(?:add(?: in)?|include|insert|append|put in) (?:series )?(.+)$/i,m=>({action:"select",series:m[1]})],
    ];
    for (const [pattern, read] of patterns) {
      const match = text.match(pattern);
      if (match) {
        const command=read(match);
        if (!command || (lambda!==undefined && !["hpTrend","hpCycle"].includes(command.kind))) return null;
        if (period && !command.period) command.period=period;
        if (recentMonths!==undefined && command.months===undefined) command.months=recentMonths;
        return command;
      }
    }
    if (removing) return {action:"deselect",series:plottedRemoval(removing)};
    const comparisonList=text.match(/^compare (.+(?:,| and ).+)$/i);
    if (comparisonList) return {action:"briefingChart",series:comparisonList[1],period,months:recentMonths};
    const namedRange=text.match(/^show(?: me)? (.+)$/i);
    if (namedRange) return {action:"range",series:namedRange[1],period,...(recentMonths===undefined?{}:{months:recentMonths})};
    const bareRate=text.match(new RegExp("^(.+?) (?:in|at) "+ratePhrase+"(?: terms| basis| rates)?$", "i"));
    if (bareRate) return {action:"range",series:bareRate[1]+" "+bareRate[2],period};
    const bareStyle=text.match(/^(.+?) as (bars?|lines?)$/i);
    if (bareStyle) return {action:"style",series:bareStyle[1],type:bareStyle[2].toLowerCase().replace(/s$/,""),period};
    return period ? {action:"range",series:text,period} : null;
  }
  function rateToken(text) {
    return rates.find(([,pattern])=>new RegExp("^(?:"+pattern+")$","i").test(text))?.[0];
  }
  const plottedCount="(?:both|two|three|four|five|six|seven|[1-7])";
  const plottedNoun="(?:series|charts?|plots?|graphs?|datasets?|indicators?|measures?|(?:lines?|bars?)(?! (?:charts?|plots?|graphs?)(?: |$)))";
  const plottedModifiers="(?:(?:the|this|these|those|my|our|current|selected|plotted|shown|visible|displayed) )*";
  const plottedScope="(?:(?:both (?:of )?|all (?:of )?|each |every )?"+plottedModifiers+
    "(?:"+plottedCount+" )?"+plottedModifiers+plottedNoun+
    "|them(?: both| all)?|(?:both|all) of them|it|this|that|these|those|everything|(?:the |this )?data|all|both)";
  const scopePattern=new RegExp("^"+plottedScope+"$","i");
  const plottedChartType="(?:lines?(?:[ -](?:charts?|plots?|graphs?))?|(?:bars?|columns?)(?:[ -](?:charts?|plots?|graphs?))?)";
  const plottedFormatLead="(?:(?:can|could|would|should) we )?(?:show|plot|replot|make|set|switch|change|convert|turn|format|reformat|adjust|modify|draw|display|use|apply|put|render|keep|i want|i'd like|i would like|let's (?:make|plot|switch|change))";
  const formatSubject=plottedFormatLead+" (?:(?:the )?(?:rates?|frequency|chart type|format|style) (?:of|for) )?("+plottedScope+")";
  const formatScope=new RegExp("^"+formatSubject+" (.+)$","i");
  const formatPrefix=new RegExp("^("+politeLead+formatSubject+")(?= |$)(.*)$","i");
  const formatFirst=new RegExp("^"+plottedFormatLead+" (.+?) (?:for|on|across|to) ("+plottedScope+")$","i");
  const passiveFormat=new RegExp("^("+plottedScope+") (?:(?:should|must|can) be )?(.+)$","i");
  const chartFormat=new RegExp("^"+plottedFormatLead+" ((?:(?:to|as|into|in) )?.+)$","i");
  const plottedRelativeLead="^(?:(?:to be|to|as) )?(?:relative to|less|minus|compared with|compared to) (?:their own |their |its own |its |the )?";
  const plottedRelativeAverage=new RegExp(plottedRelativeLead+averageReference+"$","i");
  const plottedRelativeTrailing=new RegExp(plottedRelativeLead+"(\\d+)[ -]year trailing (?:average|mean)$","i");
  const customPlottedAverage=new RegExp(plottedRelativeLead+"(?:from |between )?"+rangeDate+
    "(?: +"+rangeConnector+" +| *[–—-] *)"+rangeDate+" (?:averages?|means?)$","i");
  function isCollectiveSeries(scope) {
    return /\b(?:all|both|each|every|everything|them|these|those)\b/i.test(scope);
  }
  function relativeToPlottedSeries(text,period) {
    const scoped=text.match(formatScope) || text.match(passiveFormat);
    if (!scoped || !isCollectiveSeries(scoped[1])) return null;
    const [,scope,operand]=scoped;
    const trailing=operand.match(plottedRelativeTrailing);
    const average=operand.match(plottedRelativeAverage);
    const custom=!average && operand.match(customPlottedAverage)?.slice(1).map(dateOnlyEndpoint);
    if (!trailing && !average && !custom?.every(Boolean)) return null;
    return {action:"overlay",kind:trailing ? "relativeTrailing" : "relative",allPlotted:true,
      ...(trailing ? {years:Number(trailing[1]),period} : {period:average ? averagePeriod(...average.slice(1),period) : custom}),
      count:plottedRequestedCount(scope)};
  }
  function plottedRequestedCount(scope) {
    const match=scope?.match(/\b(both|two|three|four|five|six|seven|[1-7])\b/i)?.[1].toLowerCase();
    return match && ({both:2,two:2,three:3,four:4,five:5,six:6,seven:7}[match] || Number(match));
  }
  const chartTypeOnly=new RegExp("^(?:an? |the )?("+plottedChartType+")$","i");
  const rateAndType=new RegExp("^(.+?) (?:(?:as|in|using|with) )?(?:an? |the )?("+plottedChartType+")$","i");
  function plottedFormat(text,period) {
    const byScope=text.match(formatScope);
    const byFormat=text.match(formatFirst);
    const passive=!byScope && text.match(passiveFormat);
    const chartOnly=!byScope && !byFormat && !passive && text.match(chartFormat);
    const options=[[byScope?.[1],byScope?.[2]],[byFormat?.[2],byFormat?.[1]],[passive?.[1],passive?.[2]],[undefined,chartOnly?.[1]]];
    for (const [scope,raw] of options) {
      if (!raw) continue;
      const label=raw.replace(/ (?:please|thank you|thanks|for me)$/i,"").replace(/^from .+? to /i,"")
        .replace(/^(?:(?:to be|to|into|as|with|at|on|in|using|be|both|all) )+/i,"");
      const stroke=label.match(/^(dashed|solid|regular|bold|thick)(?: (?:lines?|line charts?))?$/i);
      if (stroke && (scope || chartOnly)) {
        const description=stroke[1].toLowerCase();
        const line=description==="solid" ? "regular" : description==="thick" ? "bold" : description;
        const count=plottedRequestedCount(scope);
        return {action:"styleAll",line,...(count ? {count} : {}),...(period ? {period} : {})};
      }
      const plainType=label.match(chartTypeOnly);
      const combined=!plainType && label.match(rateAndType);
      const kind=plainType?.[1] || combined?.[2];
      const type=kind && typeFor(kind);
      const rateName=plainType ? undefined : combined ? combined[1] : label;
      const rate=rateName && rateToken(rateName.replace(/ (?:terms|basis|rates|(?:percent(?:age)? )?changes)$/i,""));
      if ((!type && !rate) || (rateName && !rate)) continue;
      const count=plottedRequestedCount(scope);
      return {action:rate ? "rateAll" : "styleAll",...(rate ? {rate} : {}),...(type ? {type} : {}),
        ...(count ? {count} : {}),...(period ? {period} : {})};
    }
    return null;
  }
  const plottedRateLabels={
    monthly:["m/m","monthly","month-over-month"],year:["y/y","year-over-year","annual"],
    annualized:["1m annualized","monthly annualized"],three:["3m annualized","three-month annualized","quarterly annualized"],
    six:["6m annualized","six-month annualized"],level:["levels","level"],
  };
  function plottedFormatSuggestions(typed,chartContext) {
    const match=typed.match(formatPrefix);
    if (!match) return null;
    if (plottedFormat(normalize(typed))) return [];
    const [,lead,scope]=match;
    const {total,rates}=chartContext();
    const count=plottedRequestedCount(scope);
    if (!total || (count && count!==total)) return [];
    const connector=lead.match(/\b(?:turn|convert)\b/i) ? " into " :
      lead.match(/\b(?:switch|change|set|adjust|modify)\b/i) ? " to " : " ";
    const choices=[["lines","line charts","line graphs"],["bars","bar charts","columns"],
      ...rates.map(rate=>plottedRateLabels[rate]).filter(Boolean)];
    const stems=/^both$/i.test(scope) ? [lead,lead+" series"] : [lead];
    const joins=[...new Set([connector," "," as "," to "," into "," in "," using "])];
    const typedKey=typed.toLowerCase();
    return choices.flatMap(labels=>{
      for (const stem of stems) for (const join of joins) for (const label of labels) {
        const choice=stem+join+label;
        if (choice.length>typed.length && choice.toLowerCase().startsWith(typedKey)) return [choice];
      }
      return [];
    });
  }
  function seriesQuery(text="") {
    if (treasuryBreakeven.test(text) && treasuryBreakevenHorizon(text)) return {name:text};
    let name=text.replace(/^(?:the|teh|hte|thhe|tge|thw|tne)\s+/i,"").replace(/\s+series$/i,"");
    const suffixPattern=new RegExp("^(.+?)\\s+(?:(?:in|as|at|on) )?\\(?"+ratePhrase+"\\)?(?: terms| basis| rates)?$","i");
    const chosen=new Set();
    const prefix=name.match(new RegExp("^"+ratePhrase+"\\s+(.+)$","i"));
    if (prefix) {
      chosen.add(rateToken(prefix[1]));
      name=prefix[2];
    }
    let suffix;
    while ((suffix=name.match(suffixPattern))) {
      chosen.add(rateToken(suffix[2]));
      name=suffix[1];
    }
    return {name,...(chosen.size ? {rate:chosen.values().next().value} : {}),...(chosen.size>1 ? {conflictingRates:true} : {})};
  }
  const showTargets=[
    "SERIES", "SERIES relative to its START–END average", "SERIES against SERIES",
    "SERIES between START and END", "these series in m/m", "the last N years",
    "the average of SERIES between START and END", "SERIES as bars",
  ];
  const starterOptions={
    show:showTargets,
    plot:showTargets,
    add:["SERIES", "a trend line for SERIES", "a 12-month moving average of SERIES",
      "recession bars", "an event on DATE", "the average of SERIES between START and END"],
    "what's":["the average of SERIES", "the standard deviation of SERIES", "the correlation between these two series", "the correlation between SERIES and SERIES",
      "the median of SERIES", "the variance of SERIES", "the 90th percentile of SERIES",
      "the minimum of SERIES", "the maximum of SERIES"],
    detrend:["SERIES", "SERIES using the HP filter", "SERIES using the 5-year trailing average",
      "SERIES using the 10-year trailing average", "SERIES using a linear trend",
      "SERIES using a quadratic trend", "SERIES using an exponential trend"],
    shade:["the area from START to END", "from START to END and label it LABEL", "from START to END in light blue", "between START and END", "recessions"],
    remove:["SERIES", "the SERIES plot", "the N% target line", "all series and show SERIES", "all series and plot SERIES", "a trend line for SERIES", "recession shading", "event LABEL", "all events"],
  };
  function starterSuggestions(typed) {
    const word=typed.trim().toLowerCase().replace(/[’‘ʼ]/g,"'");
    const key=word==="what is"?"what's":word;
    const frame=typed.match(chartFrame);
    const options=frame && typed.length===frame[0].length
      ? ["SERIES","monthly SERIES","y/y SERIES","3m annualized SERIES","SERIES alongside SERIES"]
      : starterOptions[key] || (viewOperand(typed)?.operand==="" ? showTargets : []);
    return options.map(option=>typed.trimEnd()+" "+option);
  }
  function afterSeries(prefix,available) {
    if (/^detrend /i.test(prefix)) return [
      "using the HP filter", "using the 5-year trailing average", "using the 10-year trailing average",
      "using a linear trend", "using a quadratic trend", "using a cubic trend",
    ].map(option=>prefix+" "+option);
    if (/^filter /i.test(prefix)) return filterOptions.map(method=>prefix+" using "+method);
    const styled=analyzeStyle(viewOperand(prefix)?.operand || "");
    const hasRate=Boolean(seriesQuery(styled.name).rate);
    return [
      "relative to its START–END average", "relative to its 10-year trailing average",
      "against SERIES", "alongside SERIES", "along with SERIES", "with SERIES", "between START and END", "in m/m", "in 3m annualized", "as bars", "as lines",
      ...seriesContinuations,
    ].filter(option=>(!hasRate || !option.startsWith("in ")) && (!styled.type || !option.startsWith("as ")) &&
      allowedRateOption(option,available)).map(option=>prefix+" "+option);
  }
  const cumulativeAddition=new RegExp("^"+politeLead+additiveRequest.source.slice(1)+"\\s+","i");
  function anchoredOperand(text) {
    const view=viewOperand(text);
    const addition=!view && text.match(cumulativeAddition)?.[0];
    const operand=view?.operand ?? (addition ? text.slice(addition.length) : text);
    const corrected=operand.replace(/^((?:compare |calculate |compute )?(?:the )?)([a-z]+)/i,
      (original,lead,word)=>isCumulativeWord(word) ? lead+"cumulative" : original)
      .replace(/\b(?:growht|gorwth|groth|grwoth)\b/gi,"growth");
    const match=corrected.match(/^((?:compare |calculate |compute )?(?:the )?(?:(?:cumulative|compounded|running total|total)(?: (?:growth|change|inflation|increase|decline|price change))?(?: (?:of|in|for))? )|(?:normali[sz]e|rebase|index) )(.*)$/i);
    return match && [text,(view?.lead || addition || "")+operand.slice(0,operand.length-match[2].length),match[2]];
  }
  function anchoredSuggestions(text) {
    const lead=anchoredOperand(text);
    if (!lead) return [];
    const verb=/^(?:normali[sz]e|rebase|index)/i.test(lead[1]);
    const examples=verb ? ["the series to START","the series to March 2020","SERIES to START"]
      : ["the series since START","Core PCE since START","SERIES since START"];
    return examples.map(example=>lead[1]+example).filter(choice=>choice.toLowerCase().startsWith(text.toLowerCase()));
  }
  const stackedLinePhrases=[
    ["with "," overlaid as a line"],["with a line for ",""],
    ["alongside "," as a line"],["along with "," as a line"],["plus "," as a line"],
    ["overlaying ",""],["and overlay "," as a line"],
  ];
  function overlayChoiceNames(partial,suffix,lookup) {
    const queries=[partial];
    if (suffix) {
      for (const match of partial.matchAll(/ /g)) {
        if (suffix.startsWith(partial.slice(match.index).toLowerCase()))
          queries.push(partial.slice(0,match.index));
      }
    }
    const results=queries.map(lookup).filter(Boolean);
    return results.length ? [...new Set(results.flat())] : null;
  }
  function contributionOverlayChoices(input,seriesNames) {
    if (!/\b(?:stack(?:ed)?|bars?|columns?)\b/i.test(input)) return null;
    const trimmed=input.trimEnd();
    const starts=[trimmed.length,...[...trimmed.matchAll(/ +/g)].map(match=>match.index).reverse()];
    for (const index of starts) {
      const stem=input.slice(0,index);
      const gap=input.slice(index).match(/^ */)[0];
      const tail=input.slice(index+gap.length);
      const lowered=tail.toLowerCase();
      const options=stackedLinePhrases.filter(([prefix])=>prefix.startsWith(lowered) || lowered.startsWith(prefix));
      if (!options.length) continue;
      const stack=parse(stem);
      if (stack?.action!=="contributions" || !stack.barsOnly || stack.overlaySeries || stack.component) continue;
      const base=stem+(gap || " ");
      const suggestions=options.flatMap(([prefix,suffix])=>{
        const partial=tail.slice(prefix.length);
        const separator=[...partial.matchAll(/\s*,\s*(?:(?:and|plus)(?:\s+|$))?|\s+(?:and|plus)(?:\s+|$)/gi)].at(-1);
        if (separator) {
          const previous=partial.slice(0,separator.index);
          const next=separator.index+separator[0].length;
          const join=partial.slice(0,next)+(separator[0].endsWith(" ") ? "" : " ");
          const plural=suffix.replace("as a line","as lines");
          const names=overlayChoiceNames(partial.slice(next),plural,name=>seriesNames(stack.target,name,previous));
          if (names) return names.map(name=>({
            label:name+plural,
            value:base+prefix+join+name+plural,
          }));
        }
        const names=overlayChoiceNames(partial,suffix,name=>seriesNames(stack.target,name)) || [];
        return names.map(name=>({
          label:prefix+name+suffix,
          value:base+prefix+name+suffix,
        }));
      });
      const matching=new Map();
      const typed=input.toLowerCase();
      for (const choice of suggestions) {
        const key=choice.value.toLowerCase();
        if (key.length>typed.length && key.startsWith(typed) && !matching.has(key))
          matching.set(key,choice);
      }
      return [...matching.values()].slice(0,5);
    }
    return null;
  }
  function contributionSuggestions(input, scope) {
    const names=scope==="gdp" ? ["GDP","real GDP","GDP growth"] : ["core PCE","headline PCE","headline CPI","core CPI","CPI","services","non-housing services","goods",
      "PCE services","PCE goods","supercore PCE","nonhousing services","non housing services",
      "services excluding housing","services ex housing","core services ex housing",
      "supply and demand driven inflation","supply and demand driven core PCE inflation",
      "cyclical and acyclical","cyclical and acyclical inflation","cyclical and acyclical core PCE",
      "core cyclical and core acyclical"];
    const base=input.trimStart();
    const starter=base.match(new RegExp("^("+contributionStart+")\\s+","i"))?.[0] || "";
    if (!starter && !/^(?:contrib|(?:a )?stack|bar|column)/i.test(base)) return [];
    const tail=base.slice(starter.length);
    const isQuestion=/^what are(?: the)?\s/i.test(starter);
    const isBreakdown=!isQuestion && /^(?:break down|decompose|what )/i.test(starter);
    const chartPrefixes=["a stacked bar chart of the contributions to ","a stacked bar chart of contributions to ",
      "a stacked bar chart of ","stacked bar chart of contributions to ","a stacked bar chart showing contributions to ",
      "a stacked bar chart for ","stacked columns for contributions to ","a stacked column chart of contributions to ",
      "bar chart of contributions to "];
    const prefixes=["contributions to ","the contributions to ","contributions for ","contribution breakdown for ",
      "stacked contributions to ",...chartPrefixes];
    const suggestions=isBreakdown ? [...names] : isQuestion ? names.map(name=>"contributions to "+name) : [
      ...(starter ? [chartPrefixes[0]+"SERIES"] : []),
      ...names.flatMap(name=>[name+" with its contributions",name+" contributions",...prefixes.map(prefix=>prefix+name),
        name+" by category","contributions to "+name+" as stacked bars",name+" as a stacked bar chart"]),
    ];
    const pair=tail.match(/^(.+?)(?: (?:a|as)(?: .*)?)?$/i)?.[1];
    if (scope!=="gdp" && pair && cyclicalPair(pair))
      suggestions.unshift(pair+" as stacked bars");
    const withSeries=tail.match(/^(.+?)(?: ((?:w\w*|a\w*|t\w*)(?: .*?)?))?$/i);
    const target=withSeries && contributionTarget(withSeries[1]);
    if (!isBreakdown && target && (scope==="gdp" ? target==="gdp" : target!=="gdp")) {
      suggestions.unshift(...["with its contributions","with contributions","alongside its contributions",
        "along with its contributions","and its contributions"].map(phrase=>withSeries[1]+" "+phrase));
    }
    return [...new Set(suggestions)].filter(choice=>choice.toLowerCase().startsWith(tail.toLowerCase()))
      .map(choice=>starter+choice);
  }
  function inlineSuffix(input, choices) {
    if (!input.trim()) return "";
    const prefix=input.toLowerCase();
    for (const option of choices) {
      // Tab completes text up to a variable the user needs to supply.
      const placeholder=option.search(/\b(?:SERIES|START|END|DATE|LABEL|N)\b/);
      const target=placeholder<0 ? option : option.slice(0,placeholder);
      if (target.toLowerCase().startsWith(prefix) && target.length>input.length)
        return target.slice(input.length);
    }
    return "";
  }
  function plottedLabelPrefix(text) {
    return text.match(new RegExp("^"+politeLead+"(?:label|lable|add (?:an?|the) label (?:to|for)) +","i"))?.[0];
  }
  function referenceSuggestions(typed) {
    const partial=typed.match(/^(.*(?:%|percent|per cent|pct\.?))(\s*)([a-z]*)$/i);
    if (!partial || (partial[3] && !partial[2]) || parse(partial[1])?.action!=="referenceLine") return [];
    const prefix=partial[1]+(partial[2] || " ");
    return ["target","line"].map(word=>prefix+word)
      .filter(choice=>choice.length>typed.length && choice.toLowerCase().startsWith(typed.toLowerCase()) &&
        parse(choice)?.action==="referenceLine");
  }
  function plottedAverageSuggestions(typed) {
    const scope=typed.match(formatPrefix);
    if (!scope || !isCollectiveSeries(scope[2])) return [];
    const relation=scope[3].match(/^( +(?:(?:to be|to|as) )?(?:relative to|less|minus))( *)(.*)$/i);
    if (!relation || (relation[3] && !relation[2])) return [];
    const stem=scope[1]+relation[1]+(relation[2] || " ");
    const operand=relation[3];
    const options=[{label:"their pre-pandemic average",value:stem+"their pre-pandemic average"},
      {label:"Custom date range",value:stem+"their START"}];
    const prefix=operand.match(/^(?:(?:their own|their|its own|its|the) +)?/i)[0];
    const dates=operand.slice(prefix.length);
    const lead=stem+prefix;
    const end=dates.match(new RegExp("^((?:from |between )?"+rangeDate+
      "(?: +"+rangeConnector+" +| *[–—-] *)"+rangeDate+")( *)([a-z]*)$","i"));
    if (end && dateOnlyEndpoint(end[2]) && dateOnlyEndpoint(end[3])) {
      options.push({label:"average",value:lead+end[1]+(end[4] || " ")+"average"});
    } else if (dates) {
      const opener=dates.match(rangeOpener);
      const start=dates.match(rangeStart);
      if (opener) options.push(...rangeDateSuggestions(dates,lead,opener));
      else if (start && dateOnlyEndpoint(start[1])) {
        const [,date,space,tail]=start;
        if ("to".startsWith(tail.toLowerCase()))
          options.push({label:"to",value:lead+date+(space || " ")+"to "});
        else {
          const connector=tail.match(/^(?:(?:to|through|until|and)(?: +|$)|[–—-] *)(.*)$/i);
          if (connector) options.push(...dateInputSuggestions(lead+date+space+
            tail.slice(0,tail.length-connector[1].length),connector[1],"End date"));
        }
      } else options.push(...dateInputSuggestions(lead,dates,"Start date"));
    }
    return options.filter(({value})=>value.length>typed.length && value.toLowerCase().startsWith(typed.toLowerCase()));
  }
  function predictivePhrases(text,ratesFor) {
    const yAxisLimits=yAxisLimitSuggestions(text);
    if (yAxisLimits) return yAxisLimits;
    const averages=plottedAverageSuggestions(text);
    if (averages.length) return averages.map(choice=>choice.value);
    const references=referenceSuggestions(text);
    if (references.length) return references;
    const front=shadePrefixSuggestions(text);
    if (front.length) return front;
    const choices=[];
    if (/^(?:add|include|put|draw|show) /i.test(text) && /(?:hor|lin|goal|target|^include )/i.test(text)) {
      const verb=text.split(" ")[0];
      choices.push(verb+" the 2% goal",verb+" the 2% inflation target",verb+" the 2% line",verb+" a horizontal line at ");
    }
    if (/\b(?:recessions?|downturns?|great recession|gfc|covid|pandemic|recession peaks?)\b/i.test(text) ||
        /^(?:compare|overlay|align|line up) /i.test(text)) {
      const stem=text.trimEnd();
      const compare=recessionRequest(stem);
      if (compare && !/(?:peaks?|aligned)$/i.test(stem)) choices.push(stem+", aligned at each peak");
      if (/ (?:in|during|around|across|between)$/i.test(stem))
        choices.push(stem+" the 2007 and 2020 recessions");
    }
    if (/^(?:fli|rev|swa|inv|neg|swi|change the sig)/i.test(text))
      choices.push("Flip the gap","Reverse the gap","Reverse the spread","Swap the difference",
        "Swap the order of the gap","Invert the spread","Negate the gap","Switch the gap order","Change the sign of the gap");
    const question=text.match(/^what['’]s\b/i);
    if (question) choices.push(...examples.filter(example=>example.startsWith("What is "))
      .map(example=>question[0]+example.slice(7)));
    const statLead=text.match(/^((?:(?:what is|what['’]s|show(?: me)?|calculate|compute|find) )?(?:the )?(?:pearson )?(?:correlation|covariance))\b/i);
    if (statLead) choices.push(...["between","of","for","across","among"].map(link=>statLead[1]+" "+link+" these two series"));
    choices.push(...axisSuggestions(text));
    const style=text.match(/^((?:show(?: me)?|plot) .+? as)(?: .*?)?$/i);
    if (style && !analyzeStyle((viewOperand(text)?.operand ?? text).trim()).type)
      choices.push(style[1]+" bars",style[1]+" lines");
    const color=text.match(/^((?:change|set) (?:the )?colou?r(?: of .+?)? to)(?: .*?)?$/i);
    if (color) choices.push(...Object.keys(commandColors).map(name=>color[1]+" "+name));
    const relative=text.match(/^(.+?) (re[a-z]*(?: [a-z]*)?)$/i);
    if (relative && "relative to".startsWith(relative[2].toLowerCase()))
      choices.push(relative[1]+" relative to its ");
    const filterConnector=text.match(/^(filter .+?) (u[a-z]*)$/i);
    if (filterConnector && "using".startsWith(filterConnector[2].toLowerCase()))
      choices.push(filterConnector[1]+" using ");
    const annotation=dateAnnotationIntent(text);
    const eventSetup=annotation && text.match(new RegExp("^("+eventVerb+" (?:an? |the )?"+eventNoun+")\\s*(?:(on|at|in)\\s*)?$","i"));
    if (eventSetup) choices.push(eventSetup[1]+" "+(eventSetup[2] || "on")+" DATE");
    const month=text.match(/^(.+\b(?:from|since|between|to|through|on|at|during)) ([a-z]+)$/i)
      || (annotation && text.match(/^(.+\bin) ([a-z]+)$/i));
    if (month) {
      for (const value of ["January","February","March","April","May","June","July","August","September","October","November","December"])
        choices.push(month[1]+" "+value+" ");
    }
    const last=text.match(/^((?:show(?: me)?|plot|display|i want to see) (?:the )?last \d+(?:\.\d+)?)(?: ?[a-z-]*)?$/i);
    if (last) choices.push(last[1]+" years", last[1]+" months");
    const rate=text.match(/^(.*\b(?:in|at|to))\s+([a-z0-9/ .-]*)$/i);
    const rateSubject=rate && rate[1].replace(/\s+(?:in|at|to)$/i,"");
    const rateOperand=rateSubject && (viewOperand(rateSubject)?.operand ?? rateSubject.replace(/^(?:make|change|set) /i,""))
      .split(companionSeparator).at(-1);
    if (rate && !anchoredOperand(text) && !annotation && !seriesQuery(rateOperand).rate) {
      const available=ratesFor?.(rateOperand);
      for (const value of ["m/m","monthly","month-over-month","3m annualized","6m annualized","y/y","year-over-year","an annual rate"])
        if (available==null || available.includes(rateToken(value))) choices.push(rate[1]+" "+value);
    }
    const shade=shadeRequestParts(text);
    if (shade && !shade.anchor && !shade.dates) {
      const start=text.trimEnd();
      choices.push(start+" between START and END",start+" from START to END",start+" in DATE");
    }
    if (shade?.anchor && !shade.dates) {
      const join=shade.anchor==="between" ? " and END" : shade.anchor==="from" ? " to END" : "";
      choices.push(text.trimEnd()+" "+(join ? "START"+join : "DATE"));
    }
    if (shade?.anchor && /^(?:from|between)$/.test(shade.anchor)) {
      const first=shade.dates.match(new RegExp("^("+rangeDate+")(?: +([a-z]*))?$","i"));
      if (first && dateOnlyEndpoint(first[2])) {
        const connector=shade.anchor==="between" ? "and" : "to";
        const part=first[3] || "";
        if (connector.startsWith(part.toLowerCase())) {
          const stem=text.slice(0,text.length-part.length);
          choices.push(stem+(part || / $/.test(stem) ? "" : " ")+part+connector.slice(part.length)+" END");
        }
      }
    }
    if (shadeDirect.test(text)) {
      const complete=parse(text);
      const colorLead=text.match(new RegExp("^(.*) ("+shadeColorIntroducer+")(?: (.*))?$","i"));
      const hasDates=complete?.action==="shade" && !complete.shadeStyle && shadePeriod(complete.dates);
      const prefix=(hasDates ? text : colorLead?.[1])?.trimEnd();
      const full=prefix && parse(prefix);
      if (full?.action==="shade" && shadePeriod(full.dates) && !full.shadeStyle) {
        const colors=Object.keys(shadeColors);
        const options=["light blue","dark blue",...colors,"light","dark",...colors.flatMap(name=>["light "+name,"dark "+name])];
        const connectors=hasDates ? ["in","as"] : [colorLead[2]];
        const article=hasDates ? "" : colorLead[3]?.match(/^(?:the colou?r|an?) /i)?.[0] || "";
        choices.push(...new Set(connectors.flatMap(connector=>options.map(name=>prefix+" "+connector+" "+article+name))));
      }
    }
    // Even a partially typed label phrase should be suggested after a valid date.
    const fragments=text.trimEnd().split(/\s+/);
    if (shadeDirect.test(text) || /^(?:shade|highlight|add|put|place|mark|pin|draw|insert|i want|annotate|flag)\b/i.test(text)) {
      for (let n=0;n<Math.min(5,fragments.length);n++) {
        const clause=fragments.slice(0,fragments.length-n).join(" ");
        const parsed=parse(clause);
        if (parsed?.action==="shade" && !parsed.label && shadePeriod(parsed.dates)) choices.push(clause+" and label it ");
        if (parsed?.action==="event" && !parsed.label && eventPeriod(parsed.date)) choices.push(clause+" labeled ");
      }
    }
    return choices.filter(choice=>choice.toLowerCase().startsWith(text.toLowerCase()));
  }
  function cleanLabel(text) {
    return text.trim().replace(/^["“]|["”]$/g,"").trim();
  }
  function eventPeriod(text) {
    const isoDay=text.match(/^(\d{4}-\d{2})-(\d{2})$/);
    const namedDay=text.match(/^([a-z]+) (\d{1,2})(?:st|nd|rd|th)?,? (\d{4})$/i);
    const date=isoDay ? isoDay[1] : namedDay ? namedDay[1]+" "+namedDay[3] : text;
    const period=bounds([date,date]);
    if (!period) return null;
    const day=isoDay ? Number(isoDay[2]) : namedDay ? Number(namedDay[2]) : null;
    if (day!==null) {
      const year=Number(period[0].slice(0,4)), month=Number(period[0].slice(5));
      if (day<1 || day>new Date(Date.UTC(year,month,0)).getUTCDate()) return null;
    }
    return period;
  }
  function bounds([start,end]) {
    // Two-digit starts use a 1950–2049 pivot. A two-digit end rolls
    // forward from the start's century, e.g. 1998–02 means 1998–2002.
    if (/^\d{2}$/.test(start)) start=String(Number(start)+(Number(start)>=50?1900:2000));
    if (/^\d{2}$/.test(end)) {
      const year=start.match(/\d{4}/)?.[0];
      if (!year) return null;
      const first=Number(year);
      let last=Math.floor(first/100)*100+Number(end);
      if (last<first) last+=100;
      end=String(last);
    }
    const parseDate = (text,last) => {
      if (/^\d{4}(?:-(?:0[1-9]|1[0-2]))?$/.test(text)) return text;
      const quarter=text.match(/^(\d{4})[ -]?q([1-4])$|^q([1-4]) (\d{4})$/i);
      if (quarter) {
        const year=quarter[1] || quarter[4],month=Number(quarter[2] || quarter[3])*3-(last ? 0 : 2);
        return year+"-"+String(month).padStart(2,"0");
      }
      const named=text.match(/^([a-z]+) (\d{4})$/i);
      if (!named) return null;
      const word=named[1].toLowerCase();
      const index=monthNames.findIndex(name=>{
        const month=name.toLowerCase();
        return month===word || month.slice(0,3)===word || (month==="september" && word==="sept");
      });
      return index<0 ? null : named[2]+"-"+String(index+1).padStart(2,"0");
    };
    start=parseDate(start,false);end=parseDate(end,true);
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
  function symmetricFilter(values, weights) {
    const radius=(weights.length-1)/2;
    return values.map((_,i)=>{
      if (i<radius || i+radius>=values.length) return null;
      let total=0;
      for (let j=0;j<weights.length;j++) {
        const value=values[i-radius+j];
        if (!Number.isFinite(value)) return null;
        total+=weights[j]*value;
      }
      return total;
    });
  }
  function filterWeights(kind, window, quarterly, sampleLength) {
    let radius, weight;
    if (kind==="bandpass") {
      const scale=quarterly?1:3;
      radius=12*scale;
      const low=2*Math.PI/(32*scale),high=2*Math.PI/(6*scale);
      weight=k=>k===0?(high-low)/Math.PI:(Math.sin(high*k)-Math.sin(low*k))/(Math.PI*k);
    } else if (kind==="gaussian") {
      radius=Math.ceil(window*3);
      weight=k=>Math.exp(-.5*(k/window)**2);
    } else {
      radius=Math.floor(window/2);
      weight=k=>window%2===0 && Math.abs(k)===radius ? .5 : 1;
    }
    if (2*radius+1>sampleLength) return [];
    const weights=Array.from({length:2*radius+1},(_,i)=>weight(i-radius));
    const sum=weights.reduce((total,value)=>total+value,0);
    return weights.map(value=>kind==="bandpass"?value-sum/weights.length:value/sum);
  }
  function transform(command, values, sample, other, dates) {
    const {kind,trend,window}=command;
    if (kind==="reference") return values.map(()=>command.level);
    if (kind==="alternateRate") return values;
    if (["centered","gaussian","bandpass"].includes(kind)) {
      const weights=filterWeights(kind,window,command.quarterly,sample.length);
      return weights.length?symmetricFilter(sample,weights):[];
    }
    if (kind==="hpCycle" || kind==="hpTrend")
      return hpFilter(sample,command.lambda ?? (command.quarterly?1600:129600),kind==="hpCycle");
    if (["trailingCycle","trailingTrend","relativeTrailing"].includes(kind))
      return trailingAverage(sample,command.years*(command.quarterly?4:12),kind!=="trailingTrend");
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
  function anchoredPath(levels,monthly,baseIndex,growth) {
    if (baseIndex<0) return [];
    const base=levels?.[baseIndex];
    if (levels) {
      if (!Number.isFinite(base) || base<=0) return [];
      return levels.map((value,i)=>(!growth || i>=baseIndex) && Number.isFinite(value) ?
        (value/base-(growth?1:0))*100 : null);
    }
    const valid=change=>Number.isFinite(change) && change>-100;
    if (!monthly || ![monthly[baseIndex],monthly[baseIndex+1]].some(valid)) return [];
    const result=monthly.map(()=>null);
    result[baseIndex]=growth ? 0 : 100;
    let multiplier=1;
    for (let i=baseIndex+1;i<monthly.length && valid(monthly[i]);i++) {
      multiplier*=1+monthly[i]/100;
      if (!Number.isFinite(multiplier)) break;
      result[i]=(multiplier-(growth?1:0))*100;
    }
    if (!growth) {
      multiplier=1;
      for (let i=baseIndex;i>0 && valid(monthly[i]);i--) {
        multiplier/=1+monthly[i]/100;
        if (!Number.isFinite(multiplier)) break;
        result[i-1]=multiplier*100;
      }
    }
    return result;
  }

  const pceNames={
    "food":73,"groceries":73,"food at home":73,"food and energy":370,"energy":371,"gasoline":115,"gas":115,
    "finance":252,"financial services":252,"financial services and insurance":252,"health care":172,"healthcare":172,
    "health":172,"rent":154,"shelter":153,"used cars":12,"used vehicles":12,"goods":2,"goods spending":2,
    "durables":3,"durable goods":3,"nondurables":72,"non durables":72,"non durable goods":72,
    "services":150,"all services":150,"all goods":2,"utilities":165,"energy services":169,"energy goods":113,
    "nonprofits":342,"nonprofit institutions":342,"npish":342,"npishs":342,"restaurants":234,"hospitality":234,
    "pce less food":372,"pce less energy":373,"pce less food and energy":374,"core pce":374,
    "core goods":375,"core services":376,"services ex energy":376,"market based core pce":402,
  };
  const pceQualifiedAliases={
    "supercore":"Core services excluding housing",
    "nonhousing services":"Core services excluding housing",
    "non housing services":"Core services excluding housing",
    "services excluding housing and energy":"Core services excluding housing",
    "core services excluding housing":"Core services excluding housing",
    "core services ex housing":"Core services excluding housing",
    "services excluding housing":"Services excluding housing",
    "services ex housing":"Services excluding housing",
  };
  function pceCategoryKey(text) {
    return text.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g,"").replace(/['’]/g,"")
      .replace(/&/g," and ").replace(/[^a-z0-9]+/g," ").trim().replace(/^the /,"")
      .replace(/ (?:inflation|price index|prices|spending)$/,"");
  }
  function pceCategoryLookup(rows) {
    const exact=new Map(),alias=new Map(),byLine=new Map(rows.map(row=>[row.detail_line,row]));
    const add=(dict,key,row)=>{
      if (!dict.has(key)) dict.set(key,[]);
      if (!dict.get(key).includes(row)) dict.get(key).push(row);
    };
    for (const row of rows) {
      const label=pceCategoryKey(row.detail_label);
      add(exact,label,row);
      if (label.startsWith("less ")) add(alias,label.slice(5),row);
      const parent=byLine.get(row.detail_ancestors.at(-1));
      if (parent) {
        const parentLabel=pceCategoryKey(parent.detail_label);
        add(exact,parentLabel+" "+label,row);
        add(exact,label+" under "+parentLabel,row);
      }
      for (const name of row.aliases || []) add(alias,pceCategoryKey(name),row);
    }
    for (const [name,line] of Object.entries(pceNames)) {
      if (byLine.has(line) && !exact.has(name)) exact.set(name,[byLine.get(line)]);
    }
    for (const [name,detail_label] of Object.entries(pceQualifiedAliases)) {
      const detail_line=detail_label.startsWith("Core") ? -2 : -1;
      exact.set(name,[{id:"pce_extra_"+detail_line,detail_label,detail_line,detail_ancestors:[]}]);
    }
    const search=createSeriesLookup(rows.map(row=>({item:{id:row.id},keys:[pceCategoryKey(row.detail_label)]})),new Map(),new Map());
    const byId=new Map(rows.map(row=>[row.id,row]));
    function exactMatch(text) {
      const key=pceCategoryKey(text);
      const line=key.match(/^(?:bea line|pce detail (?:price|nominal)) (\d+)$/)?.[1];
      if (line && byLine.has(+line)) return [byLine.get(+line)];
      const short=key.replace(/^pce /,"").replace(/ pce$/,"");
      return exact.get(key) || exact.get(short) || alias.get(key) || alias.get(short);
    }
    return text=>{
      const whole=exactMatch(text);
      if (whole) return [{text,rows:whole}];
      const delimiters=[...text.matchAll(/\s*,\s*(?:and )?|\s+(?:and|plus|as well as)\s+|\s*&\s*/gi)];
      const startOf=[0,...delimiters.map(match=>match.index+match[0].length)];
      const endOf=[...delimiters.map(match=>match.index),text.length];
      const memo=new Map();
      function split(start) {
        if (start===startOf.length) return [];
        if (memo.has(start)) return memo.get(start);
        for (let end=endOf.length-1;end>=start;end--) {
          const part=text.slice(startOf[start],endOf[end]), rows=exactMatch(part);
          if (!rows) continue;
          const rest=split(end+1);
          if (rest) {
            const result=[{text:part,rows},...rest];
            memo.set(start,result);
            return result;
          }
        }
        memo.set(start,null);
        return null;
      }
      return split(0) || startOf.map((start,i)=>text.slice(start,endOf[i])).map(text=>{
        const key=pceCategoryKey(text).replace(/^pce /,"");
        return {text,rows:(search.candidates(key).ids || []).map(id=>byId.get(id))};
      });
    };
  }

  function pceExclusionPlan(rows, requested, basis, forceComponents=false) {
    const map=new Map(rows.map(row=>[row.detail_line,row]));
    const main=rows.filter(row=>row.detail_line>1 && row.detail_line<369);
    const ancestors=new Set(main.flatMap(row=>row.detail_ancestors));
    const leaves=main.filter(row=>!ancestors.has(row.detail_line));
    const include=line=>new Set(leaves.filter(row=>row.detail_line===line || row.detail_ancestors.includes(line)).map(row=>row.detail_line));
    const all=new Set(leaves.map(row=>row.detail_line));
    const union=(...sets)=>new Set(sets.flatMap(set=>[...set]));
    const except=(a,b)=>new Set([...a].filter(x=>!b.has(x)));
    const energy=union(include(113),include(169)),food=include(73),noncore=union(food,energy);
    const goods=include(2),services=include(150),core=except(all,noncore);
    const coverage=new Map([
      [1,all],[370,noncore],[371,energy],[372,except(all,food)],[373,except(all,energy)],[374,core],
      [375,except(goods,noncore)],[376,except(services,energy)],[-1,except(services,include(153))],
      [-2,except(services,union(energy,include(153)))],...main.map(row=>[row.detail_line,include(row.detail_line)]),
    ]);
    const base={headline:1,core:374,market:377,marketCore:402}[basis];
    const distinct=[...new Set(requested)];
    if (distinct.includes(1) || distinct.includes(base)) return {error:"That exclusion would remove the entire PCE basket."};
    const isMarket=line=>line>=377;
    const supplemental=distinct.filter(line=>!coverage.has(line));
    if (isMarket(base) && distinct.some(line=>!isMarket(line))) {
      const translated=new Map([[73,380],[113,382],[150,384],[153,385],[165,386],[172,387],[190,388],
        [209,389],[234,390],[252,391],[280,392],[370,399],[372,400],[373,401],[374,402]]);
      if (distinct.some(line=>!isMarket(line) && !translated.has(line)))
        return {error:"Choose a category published within market-based PCE."};
      return pceExclusionPlan(rows,distinct.map(line=>translated.get(line) || line),basis);
    }
    if (supplemental.length) {
      if ([374,402].includes(base) && supplemental.some(line=>[369,384,386,400,401].includes(line)))
        return {error:"This supplemental group overlaps categories already outside core PCE. Choose its more specific BEA components."};
      if (supplemental.includes(369) && distinct.length>1)
        return {error:"The BEA control group cuts across spending categories. Exclude it on its own."};
      let standard=[];
      if (supplemental.length!==distinct.length) {
        const footprints={377:1,378:4,379:3,380:73,381:104,382:113,383:120,384:151,385:153,386:165,387:172,
          388:190,389:209,390:234,391:252,392:280,393:280,394:280,395:280,396:280,397:280,398:280,
          399:370,400:372,401:373,402:374};
        const footprint=line=>coverage.get(footprints[line]) || all;
        const known=distinct.filter(line=>coverage.has(line));
        const wanted=union(...known.map(line=>coverage.get(line)));
        const removed=supplemental.filter(line=>[...footprint(line)].every(leaf=>wanted.has(leaf)));
        if (removed.length===supplemental.length) return pceExclusionPlan(rows,known,basis);
        const still=supplemental.filter(line=>!removed.includes(line));
        if (still.some(line=>[...footprint(line)].some(leaf=>wanted.has(leaf))))
          return {error:"Some standard and market-based PCE categories partially overlap. Choose disjoint categories."};
        supplemental.splice(0,supplemental.length,...still);
        const standardPlan=pceExclusionPlan(rows,known,basis,true);
        if (standardPlan.error && !standardPlan.error.includes("already excludes")) return standardPlan;
        standard=standardPlan.components || [];
      }
      if (basis==="marketCore" && supplemental.includes(377))
        return {error:"That exclusion would remove the entire PCE basket."};
      if (isMarket(base) && supplemental.includes(369))
        return {error:"These supplemental and standard groups may overlap. Exclude the supplemental group on its own."};
      const replacements=[374,402].includes(base) ? supplemental.filter(line=>![380,382,399].includes(line)).map(line=>line===377?402:line) : supplemental;
      if (!replacements.length && !standard.length) return {error:"Core PCE already excludes the requested categories."};
      if (basis==="market" && replacements.length===1) {
        if (replacements[0]===380) return {official:400};
        if (replacements[0]===399) return {official:402};
        if (replacements[0]===402) return {official:399};
      }
      const marketParents=new Map([[377,replacements.filter(x=>x!==377)],[384,[385,386,387,388,389,390,391,392,393,394,395,396,397,398]],
        [392,[393,394,395,396,397,398]],[399,[380,382]]]);
      const selected=[...new Set(replacements)].filter(line=>!replacements.some(parent=>marketParents.get(parent)?.includes(line)));
      if (selected.length>1 && selected.some(line=>line>=399))
        return {error:"These market-based aggregates overlap. Choose disjoint market-based categories."};
      return {base,components:[...standard,...selected.map(line=>({line,sign:1}))]};
    }
    const available=basis==="core" ? core : all;
    const remaining=except(available,union(...distinct.map(line=>coverage.get(line) || new Set())));
    if (remaining.size===available.size) return {error:"Core PCE already excludes the requested categories."};
    if (!remaining.size) return {error:"That exclusion would remove the entire PCE basket."};
    const same=(a,b)=>a.size===b.size && [...a].every(x=>b.has(x));
    const official=[2,150,370,371,372,373,374,375,376,...main.filter(row=>row.detail_kind==="price" &&
      ![row.detail_line,...row.detail_ancestors].some(i=>/^Less:/i.test(map.get(i)?.detail_label || ""))).map(row=>row.detail_line)]
      .find(line=>same(coverage.get(line),remaining));
    if (official && !forceComponents) return {official};
    // Form a disjoint cover using the largest published groups first. If a net
    // category has no published price index, its signed subcomponents fill in.
    const price=row=>row.detail_kind==="price" || row.price_available;
    const choices=[...coverage].filter(([line])=>line>1 && price(map.get(line) || {}))
      .sort(([a,x],[b,y])=>y.size-x.size || Number(distinct.includes(b))-Number(distinct.includes(a)) || a-b);
    const wanted=except(available,remaining),components=[];
    for (const [line,covered] of choices) {
      if (!covered.size || ![...covered].every(x=>wanted.has(x))) continue;
      const row=map.get(line),signed=[line,...row.detail_ancestors].some(i=>/^Less:/i.test(map.get(i)?.detail_label || ""));
      components.push({line,sign:signed ? -1 : 1});
      for (const leaf of covered) wanted.delete(leaf);
      if (!wanted.size) return {base,components};
    }
    return {error:"BEA does not provide enough prices to calculate that exclusion."};
  }

  function pceExclusionRates(basePrice,baseSpending,components,rate,quarterly=false) {
    const steps={monthly:[1,1],annualized:[1,12],three:quarterly?[1,4]:[3,4],six:quarterly?[2,2]:[6,2],year:quarterly?[4,1]:[12,1]};
    const basis=steps[rate];
    if (!basis) return [];
    const [lag,power]=basis;
    const validPrice=value=>Number.isFinite(value) && value>0;
    const links=basePrice.map((price,i)=>{
      if (!i || !validPrice(price) || !validPrice(basePrice[i-1]) ||
          !validPrice(baseSpending[i]) || !validPrice(baseSpending[i-1])) return null;
      let excludedShare=0,excludedChange=0;
      for (const [prices,spending,sign=1] of components) {
        if (!validPrice(prices[i]) || !validPrice(prices[i-1]) ||
            !Number.isFinite(spending[i]) || !Number.isFinite(spending[i-1])) return null;
        const share=sign*(spending[i]/baseSpending[i]+spending[i-1]/baseSpending[i-1])/2;
        excludedShare+=share;
        excludedChange+=share*Math.log(prices[i]/prices[i-1]);
      }
      if (excludedShare>=1) return null;
      return (Math.log(price/basePrice[i-1])-excludedChange)/(1-excludedShare);
    });
    return links.map((value,i)=>{
      const window=links.slice(Math.max(0,i-lag+1),i+1);
      if (window.length!==lag || window.some(link=>link===null)) return null;
      return 100*Math.expm1(power*window.reduce((total,link)=>total+link,0));
    });
  }
  return {examples,filterOptions,pceCategoryLookup,pceExclusionPlan,pceExclusionRates,commandColor,blendColor,findRecession,alignRecessionPaths,detrendMethod,detrendMethods,split,parse,normalize,chartRequestIntent,chartSelectionAfter,suggest,distance,createSeriesLookup,seriesQuery,viewOperand,comparisonOperand,repeatOperand,overlayOperand,repeatSuggestions,replacementPrefix,seriesRequestSuggestions,plottedFormatSuggestions,plottedPosition,axisSuggestions,yAxisLimitSuggestions,stackOrderOperand,selectedAverageSuggestions,selectedGapSuggestions,treasuryBreakeven,treasuryBreakevenHorizon,anchoredOperand,anchoredSuggestions,dateOnlySuggestions,recentWindowSuggestions,bounds,eventPeriod,shadePeriod,inlineSuffix,plottedLabelPrefix,referenceSuggestions,plottedAverageSuggestions,predictivePhrases,starterSuggestions,afterSeries,dateAnnotationIntent,contributionSuggestions,contributionOverlayChoices,cyclicalPceChart,cyclicalPceSuggestions,indicatorNameVariants,indicatorBreakdownKey,indicatorTopicKey,macroTopicId,industryKey,industryJoin,industrySearchNames,industryCompletionOperand,demographicOperand,demographicGroups,demographicKey,demographicGroupJoin,housingSeries,housingSeriesKey,laborIndustryCatalog,plottedBreakdownDimension,laborTopic,laborTopicSuggestions,statistic,transform,anchoredPath};
})();
export default ChartCommands;
