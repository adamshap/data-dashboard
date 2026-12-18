var ChartCommands = (() => {
  var __defProp = Object.defineProperty;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };
  var __copyProps = (to, from, except, desc) => {
    if (from && typeof from === "object" || typeof from === "function") {
      for (let key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(to, key) && key !== except)
          __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
    }
    return to;
  };
  var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

  // candidate/_renderer-helpers.mjs
  var renderer_helpers_exports = {};
  __export(renderer_helpers_exports, {
    alignRecessionPaths: () => alignRecessionPaths,
    anchoredPath: () => anchoredPath,
    blendColor: () => blendColor,
    bounds: () => bounds,
    chartLabelRequest: () => chartLabelRequest,
    chartRequestIntent: () => chartRequestIntent,
    chartSelectionAfter: () => chartSelectionAfter,
    commandColor: () => commandColor,
    createSeriesLookup: () => createSeriesLookup,
    cyclicalPceChart: () => cyclicalPceChart,
    demographicGroups: () => demographicGroups,
    demographicKey: () => demographicKey,
    detrendMethod: () => detrendMethod,
    distance: () => distance,
    eventPeriod: () => eventPeriod,
    findRecession: () => findRecession,
    indicatorBreakdownKey: () => indicatorBreakdownKey,
    indicatorNameVariants: () => indicatorNameVariants,
    indicatorTopicKey: () => indicatorTopicKey,
    industryJoin: () => industryJoin,
    industryKey: () => industryKey,
    laborIndustryCatalog: () => laborIndustryCatalog,
    laborTopic: () => laborTopic,
    macroTopicId: () => macroTopicId,
    normalize: () => normalize,
    pceCategoryLookup: () => pceCategoryLookup,
    pceExclusionPlan: () => pceExclusionPlan,
    pceExclusionRates: () => pceExclusionRates,
    plottedBreakdownDimension: () => plottedBreakdownDimension,
    plottedPosition: () => plottedPosition,
    residualize: () => residualize,
    seriesQuery: () => seriesQuery,
    shadePeriod: () => shadePeriod,
    statistic: () => statistic,
    transform: () => transform,
    treasuryBreakeven: () => treasuryBreakeven,
    treasuryBreakevenHorizon: () => treasuryBreakevenHorizon
  });
  const axisTitlePosition = "(?:(?:left|right)(?:[- ]hand)?(?:[ -]y)?[ -]|(?:primary|secondary|vertical|horizontal|bottom)[ -]|[xy][ -]?)";
  const axisTitleObject = "(?:" + axisTitlePosition + "axis|axis(?: [xy])?)";
  const titleDescriptor = "(?:label|title|name|heading|caption)";
  const chartTitleObject = "(?:chart|plot|graph)";
  const labelObject = "(?:" + axisTitleObject + "|" + chartTitleObject + ")";
  const namedLabel = "(?:" + labelObject + " " + titleDescriptor + "|" + titleDescriptor + " (?:of|for|on) (?:the |this |my )?" + labelObject + "|title|heading|caption)";
  const labelTarget = "(?:" + namedLabel + "|" + labelObject + ")";
  const labelArticle = "(?:(?:the|this|my|current) )?";
  const labelSeparator = "(?:\\s*[:=]\\s*| +(?:as|to say|to read|to|with the text|with|called|named|saying|reading|should read) +)";
  const changeLabel = new RegExp("^(?:set|change|update|edit|replace|make|give) " + labelArticle +
    "(" + namedLabel + ")" + labelSeparator + "(.+)$", "i");
  const nameLabel = new RegExp("^(?:label|lable|rename|name|title|retitle|caption|call) " + labelArticle +
    "(" + labelTarget + ")(?=$|[ :=])(?:" + labelSeparator + "| +)?(.*)$", "i");
  const shortLabel = new RegExp("^" + labelArticle + "(" + labelTarget + ")" + labelSeparator + "(.+)$", "i");
  const reverseLabel = new RegExp("^(?:use|put) (.+?) as " + labelArticle + "(" + namedLabel + ")$", "i");
  const labelAddition = new RegExp("^(?:add|give me) (?:a |the )?(" + namedLabel + ")" + labelSeparator + "(.+)$", "i");
  const clearLabel = new RegExp("^(?:clear|remove|delete|reset) " + labelArticle +
    "(" + namedLabel + ")(?: to (?:auto|default))?$", "i");

  function chartLabelRequest(input) {
    const text = input.trim().replace(/^(?:(?:please|pls|plz|kindly|also|now|(?:can|could|would|will) (?:you|u)) +)+/i, "")
      .replace(/,? +please[.!?]*$/i, "").replace(/\s+/g, " ");
    // "Plot as scatter" changes chart type; an explicit or quoted title remains a title.
    if (/^(?:(?:left|right|primary|secondary)(?: y)?|[xy])[- ]?axis:\s*[-+]?\d+(?:\.\d+)? to [-+]?\d+(?:\.\d+)?[.!?]*$/i.test(text))return null;
    if (/^(?:plot|chart) as (?:a |an )?(?:scatter(?: plot)?|bars?|columns?|lines?)(?: chart| plot)?(?: (?:please|pls|plz))?[.!?]*$/i.test(text)) return null;
    const clear = clearLabel.exec(text);
    const reversed = reverseLabel.exec(text);
    const match = clear || changeLabel.exec(text) || nameLabel.exec(text) || shortLabel.exec(text) ||
      labelAddition.exec(text) || (reversed && [reversed[0],reversed[2],reversed[1]]);
    if (!match) return null;
    const target = match[1].toLowerCase();
    const key = !target.includes("axis") ? "title" :
      /\b(?:right|secondary)\b/.test(target) ? "right" : /\b(?:x[ -]?axis|axis x|horizontal|bottom)\b/.test(target) ? "x" : "y";
    const label = clear ? "" : (match[2] || "").trim();
    // Leave unquoted command chains to the command splitter.
    const quoted = label.match(/^(?:"(.*)"|'(.*)'|“(.*)”|‘(.*)’)[.!?]?$/);
    if (!quoted && label.includes(";")) return null;
    return { action: "chartText", key, text: quoted ? quoted.slice(1).find(value => value !== undefined) : label, clear: Boolean(clear) };
  }

  var commandColors = {
    blue: "#174f7c",
    brown: "#855c4a",
    burgundy: "#8b4857",
    teal: "#669c99",
    ochre: "#a88340",
    violet: "#6974a0",
    purple: "#6974a0",
    green: "#447457",
    red: "#ad4a48",
    orange: "#b56f4d",
    pink: "#b65b83",
    navy: "#173861",
    gray: "#647783",
    grey: "#647783",
    black: "#243640"
  };
  var colorTone = "(?:light(?:er)?|dark(?:er)?|pale(?:r)?|deep(?:er)?|soft(?:er)?|bright(?:er)?)";
  var colorStrength = "(?:slightly|somewhat|a bit|a little|much|even)";
  function blendColor(from, to, weight) {
    const parts = (color) => color.slice(1).match(/../g).map((channel) => parseInt(channel, 16));
    const target = parts(to);
    return "#" + parts(from).map((channel, i) => Math.round(channel + (target[i] - channel) * weight).toString(16).padStart(2, "0")).join("");
  }
  function commandColor(value) {
    const name = value.trim().toLowerCase().replace(/^(?:an? |the )?(?:colou?r )?/, "");
    if (Object.hasOwn(commandColors, name)) return commandColors[name];
    if (/^#[0-9a-f]{6}$/.test(name)) return name;
    if (/^#[0-9a-f]{3}$/.test(name)) return name.replace(/[0-9a-f]/g, (digit) => digit + digit);
    const rgb = name.match(/^rgb\(\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*\)$/);
    if (rgb && rgb.slice(1).every((channel) => Number(channel) <= 255))
      return "#" + rgb.slice(1).map((channel) => Number(channel).toString(16).padStart(2, "0")).join("");
    const shade = name.match(new RegExp("^(?:(" + colorStrength + ") )?(" + colorTone + ") (?:shade of )?(.+)$"));
    if (shade) {
      const base = commandColor(shade[3]);
      const weight = shade[1] === "much" ? 0.45 : shade[1] && shade[1] !== "even" ? 0.14 : 0.28;
      if (base) return blendColor(base, /^(?:dark|deep)/.test(shade[2]) ? "#000000" : "#ffffff", weight);
    }
    if (typeof Chart === "undefined") return;
    const hex = Chart.helpers?.color(/^[a-z ]+$/.test(name) ? name.replace(/ /g, "") : name)?.hexString?.()?.toLowerCase();
    if (/^#[0-9a-f]{3}(?:[0-9a-f]{3})?$/.test(hex)) return commandColor(hex);
  }
  var yearOverYear = "(?:(?:4|four)[ -]quarter(?:s)?|y/y|yo/y|yoy|y[ -]o[ -]y|y over y|yr/yr|yr(?:[ -]over[ -]|[ -]on[ -])yr|year(?:[ -]over[ -]|[ -]on[ -])year|yearly|annual|12[ -]?(?:months?|mos?|m)|(?:1|one)[ -]year)(?: (?:percent )?(?:change|growth|rate|inflation)(?: rate)?)?";
  var annualSuffix = "(?:ann\\.?|annualized|annualised|at an annual rate)";
  var monthUnit = "(?:months?|mos?\\.?|m)";
  var interval = (number) => "(?:" + number[0] + "|" + number[1] + ")[ -]?" + monthUnit;
  var monthly = "(?:monthly|month(?:[ -]over[ -]|[ -]on[ -])month|m/m|mom|m[ -]o[ -]m|m over m|" + interval([1, "one"]) + ")(?: (?:rate|growth|change))?";
  var monthlyAnnualized = monthly + " " + annualSuffix + "|" + annualSuffix + "(?: " + monthly + ")?|an annual rate";
  var annualizedHorizon = (number) => interval(number) + "(?: (?:growth|change|rate))?(?: " + annualSuffix + ")?|" + annualSuffix + " " + interval(number);
  var rates = [
    ["year", yearOverYear],
    ["annualized", monthlyAnnualized],
    ["monthly", monthly],
    ["three", annualizedHorizon([3, "three"]) + "|(?:q/q|quarterly|quarter[ -]over[ -]quarter) ann(?:ualized|ualised|\\.?)"],
    ["six", annualizedHorizon([6, "six"])],
    ["level", "levels?"]
  ];
  var ratePhrase = "(" + rates.map(([, pattern]) => "(?:" + pattern + ")").join("|") + ")";
  var showOpeners = [
    "show me",
    "show",
    "show us",
    "plot",
    "plot me",
    "plot us",
    "plot for me",
    "plot for us",
    "chart",
    "graph",
    "draw",
    "display",
    "view",
    "visualize",
    "visualise",
    "pull up",
    "bring up",
    "give me",
    "get me",
    "find me",
    "look at",
    "take a look at",
    "let me see",
    "let me look at",
    "let's look at",
    "let's see",
    "let's plot",
    "i want to see",
    "i want see",
    "i want to view",
    "i want view",
    "i want to look at",
    "i want to plot",
    "i want plot",
    "i want to get",
    "i would like to see",
    "i would like to view",
    "i would like to look at",
    "i would like to get",
    "i'd like to see",
    "i'd like to view",
    "i'd like to plot",
    "i'd like to look at",
    "i'd like to get",
    "i wanna see",
    "can i see",
    "could i see",
    "may i see",
    "could i get",
    "can i get",
    "make a chart of",
    "make a chart for",
    "create a chart of",
    "draw a chart of",
    "plot the history of",
    "show a chart of",
    "show me a chart of",
    "show a graph of",
    "show me a graph of",
    "give me a chart of",
    "can i see a chart of",
    "draw a graph of",
    "look up",
    "give me the history of",
    "how has",
    "put on the chart",
    "bring onto the screen",
    "draw the series for",
    "let's graph",
    "let's chart",
    "let's pull up",
    "let's track",
    "i need to see",
    "i need a chart of",
    "i'd like to graph",
    "i'd like to chart",
    "i would like to plot",
    "i want a chart of",
    "allow me to see",
    "let us plot",
    "show the trajectory of",
    "plot the evolution of",
    "show the path of",
    "plot the path of",
    "see the trend in",
    "show the movement in",
    "can we see",
    "can we plot",
    "could we chart",
    "could we look at",
    "pull up the history of",
    "chart the history of",
    "track",
    "show the data for",
    "put together a chart of",
    "give me a time series of",
    "show a time series of",
    "i'm looking for a chart of",
    "i am looking for a chart of",
    "i'm trying to see",
    "i want to visualize",
    "i'd love to see",
    "i'd like to look up",
    "i need to plot",
    "i need to look at",
    "could i look at",
    "could i have a look at",
    "can i take a look at",
    "could we pull up",
    "sketch",
    "graph for me",
    "put on screen",
    "bring up the chart for",
    "pull up the data for",
    "show how things evolved for",
    "chart the course of",
    "let's take a look at"
  ];
  var politeLead = "(?:(?:please|(?:can|could|would|will) you|kindly)\\s+)*";
  var chartFrame = new RegExp("^" + politeLead + "(?:(?:show(?: me| us)?|make(?: me)?|draw(?: me)?|create|build|produce|put together|generate|give me|chart|plot(?: for (?:me|us))?|display|render|prepare|get me|pull up|i want(?: to (?:see|view|get|look at))?|i need|i'd like(?: to (?:see|view|get))?|i would like(?: to (?:see|view|get))?|can we (?:get|see)|could we see|can i see|let me see|let's make)\\s+)?(?:(?:a|an|the)\\s+)?(line|bar|column|time[ -]series)\\s+(?:chart|graph|plot)\\s+(?:of|for|with|showing|comparing|displaying|plotting|tracking|covering|featuring|that shows|that plots|that compares|that tracks|that displays)(?=\\s|$)\\s*", "i");
  var firstRequestWord = new RegExp("^(" + politeLead + ")([a-z]+)(?=\\s|$)", "i");
  var showLead = new RegExp("^" + politeLead + "(?:" + showOpeners.slice().sort((a, b) => b.length - a.length).join("|") + ")(?=\\s|$)\\s*", "i");
  var removalVerb = "(?:remove|delete|drop|hide|erase|clear|unselect|deselect|unplot|omit|exclude|take (?:off|out)|get rid of|leave out)";
  var clearSeries = removalVerb + " (?:all|every)(?: (?:the|current|selected|plotted))? (?:series|selections)";
  var clearSeriesOnly = new RegExp("^" + clearSeries + "$", "i");
  var replaceSeriesLead = new RegExp("^(?:(?:please|(?:can|could|would|will) you|kindly)\\s+)*" + clearSeries + "\\s+(?:and(?: then)?|then)\\s+", "i");
  var recentCount = "(\\d+(?:\\.\\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)";
  var recentPeriod = recentCount + "\\s*(months?|mos?|m|quarters?|qtrs?|q|years?|yrs?|y)";
  var past = "(?:last|past|previous|most recent|trailing)";
  var recentSuffix = new RegExp(" (?:for |over |during |in )?(?:the )?" + past + " " + recentPeriod + "$", "i");
  var recentOnly = new RegExp("^show (?:the )?" + past + " " + recentPeriod + "$", "i");
  var recentFirst = new RegExp("^(?:show )?(?:the )?" + past + " " + recentPeriod + " (?:of|for) (.+)$", "i");
  var averageAliases = ["average", "averages", "avg", "avgs", "av", "avs", "ave", "aves", "avrg", "avrgs", "avge", "avges", "averg", "avergs", "aver", "avers", "mean", "means"];
  var vocabulary = "later please show plot display visualize graph compare compared against relative series average mean median annual monthly shown percentile standard deviation covariance correlation variance filter overlay superimpose superpose layer detrend detrended detrending removed trailing smooth rebase trend between through since year years month months quarter quarters period periods change remove clear divide multiply subtract logarithmic exponential quadratic linear cubic right left axis green blue burgundy orange inflation".split(" ");
  var shorthand = {
    realitve: "relative",
    realtive: "relative",
    relaitve: "relative",
    serise: "series",
    sereis: "series",
    sreis: "series",
    serries: "series",
    ...Object.fromEntries(averageAliases.slice(2, -2).map((alias) => [alias, alias.endsWith("s") ? "averages" : "average"])),
    stddev: "standard deviation",
    stdev: "standard deviation",
    sdev: "standard deviation",
    sd: "standard deviation",
    corr: "correlation",
    cov: "covariance",
    pctile: "percentile",
    yr: "year",
    yrs: "years",
    mo: "month",
    mos: "months",
    qtr: "quarter",
    qtrs: "quarters",
    ann: "annualized",
    rel: "relative",
    prepan: "pre-pandemic",
    cylical: "cyclical",
    acyliclal: "acyclical",
    acycical: "acyclical",
    acylical: "acyclical",
    shwo: "show",
    agst: "against",
    agnst: "against",
    aganist: "against",
    agianst: "against",
    teh: "the",
    hte: "the",
    thhe: "the",
    tge: "the",
    thw: "the",
    tne: "the",
    comapr: "compare",
    compair: "compare",
    infaltoin: "inflation",
    infaltion: "inflation"
  };
  function distance(a, b) {
    const rows = Array.from({ length: a.length + 1 }, () => Array(b.length + 1).fill(0));
    for (let i = 0; i <= a.length; i++) rows[i][0] = i;
    for (let j = 0; j <= b.length; j++) rows[0][j] = j;
    for (let i = 1; i <= a.length; i++) {
      for (let j = 1; j <= b.length; j++) {
        rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) rows[i][j] = Math.min(rows[i][j], rows[i - 2][j - 2] + 1);
      }
    }
    return rows[a.length][b.length];
  }
  function correctRequestVerb(text) {
    return text.replace(firstRequestWord, (matched, polite, word) => {
      const token = word.toLowerCase();
      const known = { sho: "show", shw: "show", sow: "show", shwo: "show", hsow: "show", compair: "compare", comapr: "compare" }[token];
      if (known) return polite + known;
      if (token.length < 4 || vocabulary.includes(token) || /^(?:slow|flow|glow|snow|shop|shot|shoe|shoo)$/.test(token)) return matched;
      const corrected = ["show", "compare"].find((verb) => Math.abs(token.length - verb.length) <= 1 && (token[0] === verb[0] || token.length === verb.length || token === verb.slice(1)) && distance(token, verb) === 1);
      return corrected ? polite + corrected : matched;
    });
  }
  var indicatorTerms = [
    [/\bpersonal consumption expenditures\b/i, ["PCE", "consumer spending"]],
    [/\bgross domestic product\b/i, ["GDP"]],
    [/\bgross domestic income\b/i, ["GDI"]],
    [/\bconsumer price index\b/i, ["CPI"]],
    [/\bproducer price index\b/i, ["PPI"]],
    [/\bemployment cost index\b/i, ["ECI"]],
    [/\baverage hourly earnings\b/i, ["AHE", "hourly pay"]],
    [/\baverage weekly earnings\b/i, ["AWE", "weekly pay"]],
    [/\blabor force participation rate\b/i, ["LFPR", "LFP", "participation rate"]],
    [/\bemployment[ -–]population ratio\b/i, ["EPOP", "employment to population ratio"]],
    [/\btotal factor productivity\b/i, ["TFP"]],
    [/\bunit labor costs?\b/i, ["ULC"]],
    [/\bpersonal consumption expenditures\b/i, ["PCE", "consumer spending", "household spending"]],
    [/\bcapital expenditures\b/i, ["capex", "capital spending"]],
    [/\bprivate nonresidential fixed investment\b/i, ["business fixed investment", "business investment"]],
    [/\bcurrent economic conditions\b/i, ["current conditions"]],
    [/\bconsumer sentiment\b/i, ["consumer confidence", "household sentiment"]],
    [/\bjob openings\b/i, ["vacancies", "open jobs"]],
    [/\byear over year\b/i, ["year-over-year", "y/y"]],
    [/\bindustrial production\b/i, ["IP", "industrial output"]],
    [/\bunemployment rate\b/i, ["jobless rate", "unemployment"]],
    [/\bexcluding\b/i, ["ex", "without"]]
  ];
  function indicatorNameVariants(name) {
    const clean = name.replace(/\s*\((?:SA|NSA|CPI-adjusted|NAICS[^)]*)\)/gi, "").trim();
    const choices = /* @__PURE__ */ new Set([clean]);
    for (const [pattern, replacements] of indicatorTerms) {
      if (pattern.test(clean)) for (const replacement of replacements) choices.add(clean.replace(pattern, replacement));
    }
    return [...choices].filter((choice) => choice && choice !== name);
  }
  var indicatorDimensions = [
    ["age", /^(?:age(?:s| groups?| bands?| brackets?| cohorts?)?|age demographics|different ages|younger and older workers)$/],
    ["sex", /^(?:sex(?:es)?|gender(?: groups?)?|male and female|men and women|women and men)$/],
    ["race", /^(?:race|ethnicity|race and ethnicity|racial groups?|ethnic groups?|racial and ethnic groups?)$/],
    ["demographics", /^(?:demographics?|demographic groups?)$/],
    ["industry", /^(?:industry|industries|sectors?|lines of business)$/],
    ["category", /^(?:categor(?:y|ies)|components?|types?|products?|groups?)$/],
    ["horizon", /^(?:horizons?|forecast horizons?|maturit(?:y|ies)|terms?|time horizons?)$/],
    ["source", /^(?:sources?|providers?|surveys?)$/],
    ["duration", /^(?:duration|weeks|time unemployed|length of unemployment)$/],
    ["education", /^(?:education(?: levels?)?|schooling|degree)$/],
    ["occupation", /^(?:occupations?|job types?)$/],
    ["region", /^(?:regions?|census divisions?|geography)$/],
    ["firm size", /^(?:firm size|business size|employer size|company size)$/],
    ["pay quartile", /^(?:pay quartiles?|wage quartiles?|earnings quartiles?)$/],
    ["job switching", /^(?:job switch(?:ing|ers?)|switchers and stayers|job tenure)$/],
    ["work schedule", /^(?:work schedule|full time and part time|full or part time|full time status)$/],
    ["worker type", /^(?:worker types?|employment types?)$/]
  ];
  function indicatorBreakdownKey(key) {
    const wording = key.replace(/^(?:(?:what is|what are|which are) )?(?:the )?(?:breakdown|split) (?:of|for) /, "").replace(/^how (?:do|does|did|has|have) (.+?) (?:vary|varied|differ|differed|compare|compared) (?=by |across )/, "$1 ");
    const reverse = wording.match(/^(?:the )?(.+?) (?:breakdown|split) (?:of|for) (.+)$/);
    const forward = wording.match(/^(?:break down |split )?(.+?) (?:(?:broken down|breakdown|split|grouped|disaggregated) )?(?:by|across) (.+)$/);
    if (!reverse && !forward) return key;
    const [, subject, part] = reverse ? [null, reverse[2], reverse[1]] : forward;
    const dimension = indicatorDimensions.find(([, aliases]) => aliases.test(part))?.[0];
    return dimension ? subject.replace(/^the /, "") + " by " + dimension : key;
  }
  var chartBreakdownSubject = "(?:(?:(?:this|that|these|those|the|my|our|current|existing|plotted|selected|displayed|same) )*(?:charts?|plots?|graphs?|series|data|indicators?|measures?|numbers)|it|this|that|them|these|those)";
  var chartSubjectOnly = new RegExp("^" + chartBreakdownSubject + "$", "i");
  var chartBreakdownForward = new RegExp("^(?:(?:show|display|plot|split|group|break down|break|compare|disaggregate|give me|look at|see|how (?:does|do|would)|what (?:does|do)|lets (?:split|break down|compare)) )?(?:" + chartBreakdownSubject + "(?: (?:vary|differ|look|split|broken down|grouped|break down|down))? )?(?:by|across|for) (.+)$");
  var chartBreakdownReverse = new RegExp("^(?:(?:what is|what are|show|show me|give me|can i see) )?(?:the )?(.+?) (?:breakdown|split|comparison|groups) (?:for|of|on) " + chartBreakdownSubject + "$");
  function plottedBreakdownDimension(text) {
    if (!/\b(?:by|across|for|breakdown|split)\b/i.test(text)) return null;
    const key = normalize(text).toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, " ").trim().replace(/ (?:please|thanks|thank you)$/, "");
    const part = (key.match(chartBreakdownForward) || key.match(chartBreakdownReverse))?.[1];
    return indicatorDimensions.find(([dimension, pattern]) => ["age", "sex", "race", "demographics", "education", "occupation", "industry", "region", "firm size", "pay quartile", "job switching", "work schedule", "worker type"].includes(dimension) && pattern.test(part?.replace(/^(?:the |different )/, "")))?.[0] || null;
  }
  var economySubject = "(?:(?:the )?(?:(?:overall|broader|domestic|national|us|u s|usa|u s a|united states|american) )*(?:economy|economic activity|economic growth|growth|economic output|economic conditions))";
  var economyQuestions = [
    new RegExp("^how (?:is|are|has|have) " + economySubject + "(?: (?:doing(?: overall)?|looking|performing|faring|holding up|held up|been doing|been performing|been faring|changed|tracking|shaping up))?$"),
    new RegExp("^(?:what is (?:the )?(?:state|condition|health|status|outlook) (?:of|for)|where (?:does|is)|what is (?:going on|happening) (?:with|in|to)) " + economySubject + "(?: (?:stand|at))?$"),
    new RegExp("^(?:what (?:shape|condition) is " + economySubject + " in|how (?:strong|weak|healthy) is " + economySubject + "|is " + economySubject + " (?:growing|improving|getting (?:better|worse)|picking up|slowing(?: down)?|shrinking|weakening|strengthening|accelerating|losing momentum))$"),
    /^(?:how (?:are things (?:going|looking)|are we (?:doing|faring)) economically|are we (?:growing|slowing down|growing or slowing down) economically)$/
  ];
  var everydayTopics = [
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
    [/^(?:are (?:factories|manufacturers) producing (?:more|less)|how (?:are|is) (?:factories|manufacturing) (?:doing|holding up))$/, "industrial output"]
  ];
  var supplySubject = "(?:supply(?: side)?(?: of the economy| chains?(?: pressure| delays?| disruptions?| bottlenecks?| constraints?| problems?)?| conditions?| constraints?| bottlenecks?| shortages?| disruptions?| issues?| problems?| crunch)?|supplies|(?:material|product|goods) shortages?|shortages|(?:manufacturing |production )?(?:bottlenecks|constraints)|shipping(?: costs?| delays?| bottlenecks?| constraints?| disruptions?| problems?)?|shipments|freight(?: costs?| delays?| bottlenecks?)?)";
  var supplyDriver = "(?:(?:the|a|an) )?(?:(?:negative|positive|adverse|recent|ongoing|new|constrained|limited|tight|tighter|easing|improving|higher|lower|global|domestic) )?(?:supply(?: side)? shocks?|" + supplySubject + ")";
  var supplyOutcome = "(?:the )?(?:(?:us|u s|american|overall) )?(?:economy|economic growth|growth|real activity|output|production|gdp|inflation|prices)";
  var pricePressure = "(?:the )?(?:(?:today s|todays|current|recent|high|elevated|rising|higher|persistently high) )?(?:inflation|price pressures?|prices|price increases?|inflation surge|rise in prices)";
  var supplyAttribution = "(?:because of|due to|coming from|driven by|caused by|explained by|attributed to|attributable to|tied to|from|linked to|the result of)";
  var supplyPriceLead = "(?:(?:how much|to what extent) )?(?:are|is|were|was|have|has|do|does|did|could|can|will|would) ";
  var supplyPriceEffect = "(?:increas(?:e|es|ed|ing)|decreas(?:e|es|ed|ing)|rais(?:e|es|ed|ing)|lower(?:s|ed|ing)?|boost(?:s|ed|ing)?|lift(?:s|ed|ing)?|fuel(?:s|ed|ing)?|caus(?:e|es|ed|ing)|worsen(?:s|ed|ing)?|eas(?:e|es|ed|ing)|reduc(?:e|es|ed|ing)|add(?:s|ed|ing)? to|driv(?:e|es|en|ing) up|push(?:es|ed|ing)? (?:up|down)|tak(?:e|es|en|ing) pressure off)";
  var supplyQuestions = [
    new RegExp("^(?:how (?:is|are)|what is (?:(?:happening|going on) (?:with|to)|causing|behind)|what about) (?:the )?" + supplySubject + "(?: (?:doing|looking|holding up|changing|evolving))?$"),
    new RegExp("^(?:(?:is|are|do|does|have|has) (?:the )?" + supplySubject + " (?:still )?(?:tight|tightening|constrained|restricted|backed up|delayed|easing|improving|worsening|rising|falling|going (?:up|down)|higher|lower|back to normal|getting (?:better|worse|tighter|looser|more constrained|less constrained)|getting in the way|(?:drive|driving|push up|pushing up|raise|raising|affect|affecting|contribute to|contributing to|keeping up) (?:prices|inflation)|(?:limit|limiting|hold back|holding back|affect|affecting|hurt|hurting) (?:production|output))|are there (?:any |still )?" + supplySubject + ")$"),
    /^(?:is (?:the )?(?:economy|production|output|manufacturing) (?:still )?constrained by (?:supply|shipping(?: delays)?|(?:material )?shortages)|how constrained (?:is|are) (?:the )?(?:supply|shipping|supply chains?|production)|are (?:materials|goods|inputs) (?:still )?in short supply)$/,
    /^(?:is inflation (?:coming from|driven by|due to) (?:the )?supply(?: side| problems| constraints)?|how much (?:is supply (?:driving|affecting|contributing to) inflation|of inflation (?:is|comes) from (?:the )?supply(?: side| constraints)?))$/,
    new RegExp("^(?:(?:are|is|have|has|do|does|did|could|can|how (?:are|is|have|has|do|does|did)) " + supplyDriver + " (?:(?:still|really|already) )?(?:hit|hitting|hurt|hurting|affect|affected|affecting|weigh on|weighing on|slow|slowing|holding back|disrupt|disrupting|spill over into|spilling over into|drive|driving|raise|raising|push up|pushing up) " + supplyOutcome + ")$"),
    new RegExp("^(?:what(?:s| is) the (?:effect|impact) of " + supplyDriver + " on " + supplyOutcome + "|(?:is|are|was|were) " + supplyOutcome + " (?:being )?(?:hit|hurt|slowed|affected|held back) by " + supplyDriver + ")$"),
    new RegExp("^(?:(?:how much|how much of|what (?:share|part|portion|fraction|percentage) of) " + pricePressure + " (?:(?:is|are|was|were|can be) " + supplyAttribution + "|comes? from|stems? from) " + supplyDriver + ")$"),
    new RegExp("^(?:(?:why|how much) )?(?:is|are|was|were) " + pricePressure + "(?: (?:so |still )?(?:high|higher|elevated|rising|up|sticky))? " + supplyAttribution + " " + supplyDriver + "$"),
    new RegExp("^(?:how much )?(?:has|have|did) " + pricePressure + " (?:risen|rise|increased|increase|gone up|go up) " + supplyAttribution + " " + supplyDriver + "$"),
    new RegExp("^(?:how much (?:do|does|did|is|are|has|have)|to what extent (?:do|does|did|is|are)) " + supplyDriver + " (?:drive|driven|driving|affect|affected|affecting|explain|explained|explaining|raise|raised|raising|push up|pushed up|pushing up|contribute to|contributing to|add to|adding to) " + pricePressure + "$"),
    new RegExp("^" + supplyPriceLead + supplyDriver + " (?:(?:still|really|already|currently) )?(?:be )?(?:" + supplyPriceEffect + " " + pricePressure + "|(?:mak(?:e|es|ing)|made|keep(?:s|ing)?|kept|leav(?:e|es|ing)|left) " + pricePressure + " (?:higher|high|lower|low|worse|elevated|sticky)|(?:caus(?:e|es|ed|ing)|forc(?:e|es|ed|ing)) " + pricePressure + " to (?:rise|increase|go up|fall|decline|go down))$"),
    new RegExp("^(?:what role (?:do|does|did|are|is|has|have) " + supplyDriver + " (?:play|played|playing) in " + pricePressure + "|what (?:does|do) " + supplyDriver + " have to do with " + pricePressure + "|(?:can|could|do|does|did) " + supplyDriver + " explain why " + pricePressure + " (?:is|are|was|were|remain|remains) (?:still )?(?:high|higher|elevated|rising|low|lower|falling))$")
  ];
  var jobSearchQuestions = [
    /^(?:(?:is it|has it|did it) (?:(?:getting|becoming|gotten|become|get|now|any|still) )*(?:hard(?:er)?|tough(?:er)?|more difficult|less easy|eas(?:y|ier))|how (?:hard|tough|difficult|easy) is it) to (?:find|get|land|secure) (?:a job|jobs|work|employment)$/,
    /^(?:is|has) (?:finding|getting|landing|looking for) (?:a job|jobs|work|employment) (?:(?:getting|becoming|gotten|become|now|still) )*(?:harder|tougher|more difficult|less easy|easier|hard|difficult)$/,
    /^(?:are|have) jobs (?:(?:getting|becoming|gotten|become|now) )*(?:harder|tougher|more difficult|less easy|easier) to (?:find|get|land)$/,
    /^(?:are|have) (?:people|workers|job seekers|the unemployed) (?:struggling to (?:find|get|land)|(?:having|had) (?:a (?:harder|tougher|easier) time|(?:more|less) trouble|more difficulty) (?:finding|getting|landing)) (?:a job|jobs|work)$/,
    /^(?:how (?:hard|tough|difficult|easy) is (?:finding|getting|landing) (?:a job|jobs|work)|are (?:jobs|job openings|open jobs) (?:getting|becoming) (?:scarce|scarcer|harder to come by)|how (?:hard|tough|difficult) is (?:the )?job search)$/
  ];
  var expectationAudiences = {
    "consumer inflation expectations": ["consumers", "households", "people", "americans", "families", "consumer", "household"],
    "business inflation expectations": ["businesses", "firms", "companies", "employers", "business", "firm"],
    "market inflation expectations": ["markets", "investors", "traders", "bond traders", "market", "financial markets", "financial market participants", "bond market", "market based", "market implied"],
    "professional inflation forecasts": ["professional forecasters", "economists", "forecasters", "professional", "professional forecasts"]
  };
  var expectationAudienceNames = new Map(Object.entries(expectationAudiences).flatMap(([topic, names]) => names.map((name) => [name, topic])));
  var expectationAudiencePattern = "(" + [...expectationAudienceNames.keys()].sort((a, b) => b.length - a.length).join("|") + ")";
  var expectationMeasure = "(?:inflation expectations|price expectations|expected inflation|anticipated inflation|expected price growth|inflation forecasts?|inflation outlook|expectations(?: (?:for|of|about) (?:inflation|prices))?)";
  var expectationQuestionStart = "(?:how (?:high|low|strong|elevated|firm|well anchored|far (?:above|below) target) (?:are|is|were|was)|where (?:are|is|were|was|do|does)|what (?:is|are) (?:the )?(?:level|rate|range) of|what (?:are|is|were|was|(?:is )?(?:happening|going on) (?:with|to))|how (?:are|is|have|has)|(?:are|is|have|has|did|do|does))";
  var expectationQuestionEnd = "(?:headed|heading|going|looking|looking like|at|sit|stand|sitting|standing|holding up|changed|changing|(?:still )?(?:anchored|well anchored|unanchored|high|low|elevated|stable|steady|rising|falling|increasing|decreasing|risen|fallen|increased|decreased|going (?:up or down|up|down)|moving (?:up|down|higher or lower|higher|lower)|picking up|coming down|ticking up|ticking down))";
  var generalExpectationQuestion = new RegExp("^" + expectationQuestionStart + " (?:the )?(?:" + expectationAudiencePattern + " )?" + expectationMeasure + "(?: " + expectationQuestionEnd + ")?$");
  var expectationAudienceQuestions = [
    new RegExp("^(?:what|how much|where) (?:do|does|are|did) " + expectationAudiencePattern + " (?:currently )?(?:expect|expecting|forecast|forecasting|project|projecting|think|thinking|see|seeing|believe|believing|anticipate|anticipating|pricing in|price in) .*\\b(?:inflation|prices|price growth)\\b"),
    new RegExp("^(?:what|how much) (?:inflation|price growth|price increases) (?:do|does|are|did) " + expectationAudiencePattern + " (?:currently )?(?:expect|expecting|forecast|forecasting|project|projecting|anticipate|anticipating|price in|pricing in)(?: .*)?$"),
    new RegExp("^(?:are|do|does|did) " + expectationAudiencePattern + " (?:currently )?(?:expect|expecting|forecast|forecasting|anticipate|anticipating) (?:inflation|prices) (?:to )?(?:rise|fall|increase|decrease|go up|go down|stay high|stay low|come down|pick up)$")
  ];
  var housingMarketSubject = "(?:(?:the )?(?:(?:overall|current|national|domestic|us|u s|usa|american|united states) )*(?:(?:housing|home sales|residential (?:real estate|property)|real estate|property) market|market for (?:homes|housing)|housing))";
  var housingMarketQuestion = new RegExp("^(?:(?:how (?:is|was|has|did)|is|was|has|did) " + housingMarketSubject + "(?: (?:been )?(?:doing|performing|looking|trending|changing|evolving|holding up|developing|shaping up|faring|moving|improving|deteriorating|recovering|rebounding|slowing(?: down)?|cooling(?: off)?|heating up|picking up|softening|strengthening|weakening|getting stronger|getting weaker|getting better|getting worse|picking back up|turned around|cooled|slowed|improved|weakened|held up))?|(?:what is (?:happening|going on|new)|what happened) (?:with|in|to) " + housingMarketSubject + "|what (?:does|did) " + housingMarketSubject + " look like|what (?:do|does) (?:the )?(?:latest )?(?:data|numbers|figures) (?:say|show|tell us) about " + housingMarketSubject + "|(?:how (?:strong|weak|hot|cold|active|healthy|sluggish|resilient) is|what is the state of) " + housingMarketSubject + "|(?:give me (?:an overview|an update)|an overview|an update|look) (?:on|of|at|about) " + housingMarketSubject + "|(?:about )?" + housingMarketSubject + "(?: (?:activity|conditions|outlook|trends|overview|update|snapshot|indicators|data))?)$");
  var housingConstructionQuestion = /^(?:(?:are|were) (?:people|developers|builders|homebuilders|contractors) (?:building|starting|finishing|constructing) (?:more|fewer|less) (?:new )?(?:homes|houses|housing units)|(?:is|was) (?:homebuilding|home building|house building|residential construction|housing construction) (?:picking up|slowing(?: down)?|increasing|decreasing|cooling(?: off)?|heating up|accelerating|recovering|weakening|rebounding|improving)|how (?:busy are (?:homebuilders|builders)|much (?:new )?housing is being built))$/;
  var wageSubject = "(?:(?:usual |full time |worker |employee )?(?:weekly (?:wages?|earnings?|pay|salar(?:y|ies))|wages?|earnings?|pay|salar(?:y|ies)))";
  var wageDistribution = "(?:distribution|distributions|distrubution|spread|range|breakdown)";
  var wageRank = "(?:percentiles?|percentils?|percentlie?s?|precentiles?|deciles?|quantiles?|quartiles?|percentile ranks?|pay brackets?|earnings brackets?|pay levels?)";
  var wageData = "(?:data|data series|series|numbers|figures|stats|statistics|measures|indicators|readings|time series|history|trends)";
  var wageDistributionSubject = "(?:(?:the )?" + wageDistribution + " (?:of|in|for|across) (?:the )?" + wageSubject + "|" + wageSubject + "(?: " + wageData + ")? (?:by|across|for|at|split by|broken down by|grouped by) (?:the |different )?" + wageRank + "|" + wageSubject + " " + wageDistribution + "(?: (?:by|across) " + wageRank + ")?|" + wageSubject + " " + wageRank + "|" + wageRank + " (?:of|for|in|across) (?:the )?" + wageSubject + ")";
  var wageDistributionQuestion = new RegExp("^(?:(?:what (?:does|did) (?:the )?" + wageDistributionSubject + " look like)|(?:how (?:are|were) (?:the )?" + wageSubject + " (?:distributed|spread(?: out)?|split up|broken down))|(?:how (?:do|did) (?:the )?" + wageSubject + " (?:vary|differ|compare) (?:by|across) (?:the |different )?" + wageRank + ")|(?:how (?:wide|large|big) is (?:the )?" + wageDistribution + " (?:of|in) " + wageSubject + ")|(?:(?:a |the )?(?:chart|graph|plot|breakdown|overview) (?:of|for|on) )?" + wageDistributionSubject + ")$");
  var wageDataQuestion = new RegExp("^(?:(?:any |some |available )?" + wageData + " (?:about|on|for|of|related to|that track|that measure) (?:the )?)?" + wageSubject + "(?: (?:growth|changes?))?(?: " + wageData + ")?$");
  var wageQuestionLead = /^(?:(?:can|could|would|will|may) (?:i|you|we) (?:see|get|have|find|access|show|provide|chart|plot|look at)|(?:do|did|don t) (?:you|we)(?: (?:have|track|cover|offer|publish|collect|include))?|(?:is|are) there|does (?:this|the) dashboard (?:have|track|cover|include)|i(?:d| would) like(?: to see)?|i (?:want|need)(?: to see)?|(?:show|tell|give|list|provide|plot|chart|graph|display|pull up|find|view|look up|let me see|what about|what data is there on|what data do you have on))(?= |$) *(?:(?:me|us) )?/;
  function wageQuestionTopic(text) {
    const subject = text.replace(wageQuestionLead, "").replace(/^(?:which|what) (?=(?:wages?|earnings?|pay|salar(?:y|ies)|weekly) )/, "").replace(/^(?:(?:any|some|the|available|latest|historical|u s|us|american) )+/, "").replace(new RegExp("^" + wageData + " (?:on|about|for|of|related to) "), "").replace(/^(?:the )?(?:u s|us|american|national) /, "").replace(/ (?:are (?:there|available)|(?:do (?:you|we) have)|over time|historically|for workers)$/, "");
    if (wageDistributionQuestion.test(subject)) return "weekly earnings distribution";
    if (wageDataQuestion.test(subject)) return "main wage indicators";
  }
  function indicatorTopicKey(key, stripSuffix = true) {
    const plain = key.replace(/^(?:(?:please|kindly|(?:can|could|would|will) you(?: (?:please|kindly))?(?: (?:tell|show) (?:me|us))?|(?:id|we would|i would) like to know|(?:i|we) (?:want to know|was wondering|am curious|are curious)|tell me|show me|quick question|just wondering) )+/, "").replace(/^(?:if|whether) /, "").replace(/^hows /, "how is ").replace(/^whats /, "what is ").replace(/^(?:it is|its) /, "is it ").replace(/^jobs are /, "are jobs ").replace(/ (?:please|thanks|thank you|if you can|if possible)$/, "").replace(/ (?:and )?(?:(?:can|could|would|will) (?:you|we) (?:show|make|draw|plot|graph|chart)(?: (?:me|us))?(?: (?:it|that|this|(?:a|the) chart))?|(?:id|i would) like (?:a chart|a graph|to see a chart|to see a graph))$/, "").replace(/ (?:right now|as of (?:now|today)|these days|at (?:the moment|present|this point)|lately|recently|today|currently|now|this month|this quarter|over the past (?:few|several) months|in the latest (?:figures|data|numbers)|based on the latest (?:figures|data|numbers))$/, "");
    if (housingMarketQuestion.test(plain) || housingConstructionQuestion.test(plain)) return "housing market";
    const wages = wageQuestionTopic(plain);
    if (wages) return wages;
    if (supplyQuestions.some((pattern) => pattern.test(plain))) return "supply conditions";
    if (jobSearchQuestions.some((pattern) => pattern.test(plain))) return "job finding conditions";
    if (economyQuestions.some((pattern) => pattern.test(plain))) return "total activity";
    const everyday = everydayTopics.find(([pattern]) => pattern.test(plain));
    if (everyday) return everyday[1];
    const expectation = plain.match(generalExpectationQuestion);
    if (expectation) return expectationAudienceNames.get(expectation[1]) || "inflation expectations";
    for (const pattern of expectationAudienceQuestions) {
      const audience = plain.match(pattern)?.[1];
      if (audience) return expectationAudienceNames.get(audience);
    }
    const topic = key.replace(/^(?:(?:please|kindly|(?:can|could|would|will) you) )+/, "").replace(/^(?:(?:what|which) (?:are |is )?|(?:list|find|display|give|show|tell|plot|view|graph|pull up|bring up) (?:me |us )?|(?:i am|im) (?:looking for|interested in) |(?:do you|does this dashboard) (?:have|track|cover) )/, "").replace(/^(?:(?:the|some|any|all|available|relevant) )+/, "").replace(/^(?:available )?(?:data series|data|series|indicators?|measures?|metrics?|stats|statistics|numbers|indexes|indices|gauges|readings)(?: (?:(?:do (?:you|we) have|are there|can i use) )?(?:of|for|on|about|related to)| (?:that |which )?(?:track|measure|capture|show|cover|gauge|reflect|describe|monitor|tell us about)) +/, "").replace(/^(?:the |u s |us |usa |u s a |american |united states(?: of america)? )+/, "").replace(/ (?:are available|do you have|do we have|can i use|are there|are on the dashboard)$/, "").trim();
    if (housingMarketQuestion.test(topic)) return "housing market";
    if (/^(?:supply|supply constraints|supply side conditions)$/.test(topic)) return "supply conditions";
    if (/^(?:job finding|job search conditions)$/.test(topic)) return "job finding conditions";
    return stripSuffix ? topic.replace(/ (?:data series|data|series|indicators?|measures?|metrics?|stats|statistics|indexes|indices|gauges|readings)$/, "") : topic;
  }
  function createSeriesLookup(entries, groups, defaults, incremental = false) {
    const build = buildSeriesLookup(entries, groups, defaults);
    if (incremental) return build;
    let step;
    do { step = build.next(); } while (!step.done);
    return step.value;
  }
  function* buildSeriesLookup(entries, groups, defaults) {
    const exact = /* @__PURE__ */ new Map(), deletionIndex = /* @__PURE__ */ new Map(), catalog = /* @__PURE__ */ new Map(), reorderedIndex = /* @__PURE__ */ new Map();
    const add = (map, key, id) => {
      if (!key) return;
      if (!map.has(key)) map.set(key, /* @__PURE__ */ new Set());
      map.get(key).add(id);
    };
    const signatures = (word) => [word, ...[...word].map((_, i) => word.slice(0, i) + word.slice(i + 1))];
    const numbers = (word) => word.match(/\d+/g)?.join(" ") || "";
    for (const { item, keys } of entries) {
      yield;
      catalog.set(item.id, item);
      for (const key of keys) add(exact, key, item.id);
    }
    for (const [key, id] of defaults) if (catalog.has(id)) exact.set(key, /* @__PURE__ */ new Set([id]));
    const names = /* @__PURE__ */ new Set([...exact.keys(), ...groups.keys()]);
    const wordOrder = (key) => key.split(" ").sort().join(" ");
    // Most signatures name one key, so store that key itself and switch to a
    // list only on a second key. A key's own signatures arrive together, so a
    // repeat is always the last entry. listed() reads either form in order.
    const list = (map, key, name) => {
      const known = map.get(key);
      if (known === void 0) map.set(key, name);
      else if (typeof known === "string") { if (known !== name) map.set(key, [known, name]); }
      else if (known[known.length - 1] !== name) known.push(name);
    };
    const listed = (map, key) => {
      const known = map.get(key);
      return known === void 0 ? [] : typeof known === "string" ? [known] : known;
    };
    for (const key of names) if (key.includes(" ")) { yield; list(reorderedIndex, wordOrder(key), key); }
    for (const key of names) if (key.length >= 3) {
      yield;
      for (const signature of signatures(key)) list(deletionIndex, signature, key);
    }
    const groupFor = (key) => catalog.has(defaults.get(key)) ? void 0 : groups.get(key);
    const idsFor = (key) => groupFor(key) || exact.get(key) || [];
    const cache = /* @__PURE__ */ new Map();
    function candidates(key) {
      const known = cache.get(key);
      if (known) return known;
      if (cache.size >= 4096) cache.clear();
      const direct = groupFor(key) || exact.get(key);
      let result = direct ? { ids: [...direct], group: groupFor(key) ? key : void 0 } : {};
      if (!direct && key) {
        const usable = (alias) => numbers(alias) === numbers(key);
        const reordered = [...listed(reorderedIndex, wordOrder(key))].filter(usable);
        if (reordered.length) {
          const group = reordered.length === 1 && groupFor(reordered[0]) ? reordered[0] : void 0;
          result = { ids: [...new Set(reordered.flatMap((alias) => [...idsFor(alias)]))], group };
          cache.set(key, result);
          return result;
        }
        const nearby = new Set(signatures(key).flatMap((signature) => listed(deletionIndex, signature)));
        const closest = [...nearby].filter((alias) => usable(alias) && distance(key, alias) === 1);
        if (closest.length) {
          const broad = closest.length === 1 && groupFor(closest[0]);
          result = broad ? { ids: [...broad], group: closest[0] } : { ids: [...new Set(closest.flatMap((alias) => [...idsFor(alias)]))] };
        } else {
          const partial = [...exact].filter(([alias]) => (" " + alias + " ").includes(" " + key + " "));
          if (partial.length) result = { ids: [...new Set(partial.flatMap(([, ids]) => [...ids]))] };
          else if (key.length >= 8 && key.length <= 160) {
            const edited = [...names].filter((alias) => Math.abs(alias.length - key.length) <= 2 && usable(alias) && distance(key, alias) === 2);
            const broad = edited.length === 1 && groupFor(edited[0]);
            result = broad ? { ids: [...broad], group: edited[0] } : { ids: [...new Set(edited.flatMap((alias) => [...idsFor(alias)]))] };
          }
        }
      }
      cache.set(key, result);
      return result;
    }
    return { candidates };
  }
  function againstToken(word) {
    const lower = word.toLowerCase();
    return lower === "against" || shorthand[lower] === "against" || lower.length >= 6 && lower.length <= 8 && distance("against", lower) === 1;
  }
  var companionConnectors = [
    "side by side with",
    "compared against",
    "compared with",
    "compared to",
    "together with",
    "along with",
    "next to",
    "paired with",
    "paired against",
    "side by side and",
    "on the same chart as",
    "on the same plot as",
    "on the same graph as",
    "in comparison with",
    "in comparison to",
    "juxtaposed with",
    "stacked up against",
    "plotted against",
    "shown alongside",
    "side-by-side with",
    "in the same chart as",
    "against",
    "alongside",
    "versus",
    "vs.",
    "vs",
    "with",
    "plus"
  ];
  var companionPattern = "(?:" + companionConnectors.map((value) => value.replace(".", "\\.")).join("|") + ")";
  var companionSeparator = new RegExp("\\s+" + companionPattern + "\\s+", "i");
  var comparisonPattern = new RegExp("^(?:show(?: me)?|compare) (.+?) " + companionPattern + " (.+)$", "i");
  var wantComparisonLead = new RegExp("^" + politeLead + "i want\\s+(?=.+? " + companionPattern + " )", "i");
  var chartComparisonLead = new RegExp("^" + politeLead + "(?:(?:can|could|would|should) we )?(?:compare|contrast) (?:" + chartBreakdownSubject + " )?(?:to|" + companionPattern + ") +", "i");
  function isCumulativeWord(word) {
    const key = word.toLowerCase();
    return key === "cumulative" || /^(?:cu|com)/.test(key) && Math.abs(key.length - 10) <= 2 && distance(key, "cumulative") <= 2;
  }
  function informalLead(input) {
    return input.trim().replace(/^(?:pls|plz)\b\s*/i, "please ").replace(/^(can|could|would|will) u\b/i, "$1 you").replace(/^(?:wat|wut|waht|wht)\b/i, "what").replace(/^wha?t['\u2019]?s\b/i, "what is").replace(/^how['\u2019]?s\b/i, "how is").replace(/^i(?:'d| would) like to (?!know\b|see\b|view\b|look\b|find out\b|hear\b|learn\b)/i, "");
  }
  function normalize(input) {
    const corrected = correctRequestVerb(informalLead(input).replace(/[.!?]+$/, "").replace(/\s+/g, " ").replace(/[’‘ʼ]/g, "'")).replace(/\b(\d{1,2})[ -]?(?:mo\.?|m) (?:ann\.?|annualized)\b/gi, "$1-month annualized").replace(/\b(\d{1,3})[ -]?(?:yr|yrs)(?=\b)/gi, "$1-year").replace(/^what'?s\b/i, "What is").replace(/\b(?:growht|gorwth|groth|grwoth)\b/gi, "growth").replace(/\bstd\.?\s*dev\b\.?/gi, "standard deviation").replace(/\bpre[ -]?(?:covid(?:-19)?|([a-z]{6,10}))\b/gi, (phrase, word) => !word || distance(word.toLowerCase(), "pandemic") <= 2 ? "pre-pandemic" : phrase).replace(/\bbefore (?:covid(?:-19)?|(?:the )?([a-z]{6,10}))\b/gi, (phrase, word) => !word || distance(word.toLowerCase(), "pandemic") <= 2 ? "pre-pandemic" : phrase).replace(/\b(?:(\d{1,3})[ -]?)(m|y|q)\s+(?:ma|moving avg)\b/gi, (_, size, unit) => size + "-" + { m: "month", y: "year", q: "quarter" }[unit.toLowerCase()] + " moving average").replace(/(\[[a-z0-9_]+\])|\b([a-z]+)\b/gi, (token, id, word, offset, source) => {
      if (id) return token;
      const lower = word.toLowerCase();
      if (isCumulativeWord(lower)) return "cumulative";
      if (Object.hasOwn(shorthand, lower)) {
        if (lower === "yr" && (source[offset - 1] === "/" || source[offset + token.length] === "/" || source.slice(offset - 6, offset).match(/(?:over|on)[ -]$/i) || /^[ -](?:over|on)[ -]/i.test(source.slice(offset + token.length)))) return token;
        return shorthand[lower];
      }
      if (word.length < 4 || vocabulary.includes(lower)) return token;
      if (againstToken(lower)) return "against";
      const matches = vocabulary.filter((candidate) => Math.abs(candidate.length - lower.length) <= 1 && candidate[0] === lower[0] && distance(lower, candidate) === 1);
      return matches.length === 1 ? matches[0] : token;
    });
    return corrected.replace(/^(?:please\s+|(?:could|can|would|will) you\s+|kindly\s+)+/i, "").replace(/^how (?:has|have|did) (.+?) (?:change(?:d)?|evolve(?:d)?|move(?:d)?|behave(?:d)?|trend(?:ed)?)(?= |$)/i, "show $1").replace(/^compare (?:the )?(?:paths?|trends?|trajectories|history|time series|evolution) of /i, "compare ").replace(showLead, "show ").replace(wantComparisonLead, "show ").replace(
      /^(?:show(?: me)? )?how (?:far|much) (?:above|below) ((?:its |the )?.+? (?:average|mean)) is (.+)$/i,
      "show $2 relative to $1"
    ).replace(
      /^(?:where is|what is) (?!(?:the )?(?:pearson )?(?:correlation|covariance)\b)(.+?) (?:relative to|against|versus|vs\.?) (.+?(?:average|mean)(?: .*)?)$/i,
      "show $1 relative to $2"
    ).replace(/^(?:show(?: me)? )?how (?:far|high|low|much)\s+(?!apart\b)/i, "show ").replace(/\b(?:is|sits|stands)\s+(?=(?:relative to|compared (?:with|to)|above|below|against|from)\b)/i, "").replace(/\b(?:(?:compared (?:with|to))(?= (?:its |their |the )?(?:\d{2,4}|pre-pandemic|historical|(?:average|mean)\b(?=$| (?:level|between|from|over|during|for)\b)))|in relation to|with respect to|as a deviation from)\b/gi, "relative to").replace(
      /^(?:what is |show (?:me )?)?(?:the )?(?:gap|difference|deviation) (?:of |for |between )?(.+?) (?:and|from|versus|vs\.?|against) (?=(?:its |the )?(?:pre-pandemic|\d{4}|average|mean)\b)/i,
      (whole, series, offset, source) => dateOnlyRange.test(source.slice(offset + whole.length)) ? whole : "show " + series + " relative to "
    ).replace(
      /^(show(?: me)? .+?) (?:above|below|off|from) (?=(?:its |the )?(?:pre-pandemic|\d{4}|average|mean)\b.*\b(?:average|mean)\b|(?:its |the )?(?:average|mean)\b)/i,
      "$1 relative to "
    ).replace(/(relative to (?:its |the )?pre-pandemic)(?: levels?)?$/i, "$1 average").replace(/[.!?]+$/, "");
  }
  function viewOperand(text) {
    const corrected = correctRequestVerb(text.replace(/[’‘ʼ]/g, "'"));
    const timed = leadingChartWindow(text);
    if (timed) {
      const view = viewOperand(timed.body);
      if (view) return { ...view, lead: timed.prefix + view.lead };
    }
    const lead = (corrected.match(chartFrame) || corrected.match(showLead) || corrected.match(wantComparisonLead))?.[0];
    const offset = lead ? lead.length + text.length - corrected.length : 0;
    return lead ? { lead: text.slice(0, offset), operand: text.slice(offset) } : null;
  }
  var laborTopicLead = /^(?:(?:what|which) (?:are |is )?)?(?:(?:the|some|any) )?(?:(?:indicators?|measures?|metrics?|series|data|statistics|stats|proxies) (?:(?:of|for|on|about) )?(?:(?:that |which |to )?(?:measur(?:e|ing)|track(?:ing)?|captur(?:e|ing)|show(?:ing)?|describ(?:e|ing)|reflect(?:ing)?|indicat(?:e|ing)|tell(?:ing)? (?:me|us) about) )?|(?:measure|track|capture|show|describe|reflect|indicate)s? )?/i;
  var laborTopicTail = / (?:indicators?|measures?|metrics?|series|data|statistics|stats|proxies)$/i;
  var laborTopics = {
    "labor flows": /^(?:(?:(?:u s|us) )?(?:labor(?: market| force)?|employment|worker|job|workforce|job market|jobs market|jobs)(?: |$))?(?:gross |total )?flows?(?: (?:of workers|between labor market states))?$/,
    "jolts flows": /^jolts (?:labor |job |worker )?flows?$/,
    "labor flow rates": /^(?:(?:labor(?: market| force)?|worker|job|employment|jolts) )?flows? rates?$/,
    "labor flow counts": /^(?:(?:labor(?: market| force)?|worker|job|employment|jolts) )?flows? (?:counts?|levels?|numbers?)$/,
    "worker transitions": /^(?:(?:cps|household survey|labor(?: market| force)?) )?(?:worker transitions?|transitions?|flows? between (?:jobs|employment states)|cps flows?)$|^(?:cps|household survey) (?:labor )?flows?$/,
    "labor market tightness": /^(?:(?:(?:u s|us) )?(?:labor(?: market)?|job market|jobs market|employment|worker|workforce) )?tightness$|^how tight (?:is )?(?:the )?(?:labor|job|jobs) market(?: is)?$/,
    "labor market slack": /^(?:(?:labor(?: market)?|job market|employment) )?slack$/,
    "labor shortages": /^(?:(?:labor(?: market)?|worker|staffing|workforce) )?shortages?$/
  };
  function laborTopic(input) {
    const phrase = (viewOperand(input)?.operand ?? input).toLowerCase().trim().replace(/labour/g, "labor").replace(/[-–]/g, " ").replace(/[,?.!]+$/, "").replace(/\s+/g, " ").replace(laborTopicLead, "").replace(/^the /, "").replace(/ please$/, "").replace(laborTopicTail, "").replace(/\b(?:labro|laobr)\b/g, "labor").replace(/\b(?:tighness|tightnes|tigteness)\b/g, "tightness").replace(/\b(?:flwos|folws)\b/g, "flows");
    return Object.keys(laborTopics).find((name) => laborTopics[name].test(phrase));
  }
  var displayFormat = "(?:as(?: as)?|using|on|in) (?:an? )?(bars?|columns?|lines?)(?:[ -](?:chart|plot|graph))?";
  var styleSuffix = new RegExp("^(.+?) " + displayFormat + "$", "i");
  var sharedStyleSuffix = new RegExp(",?\\s+(?:both|all) " + displayFormat + "$", "i");
  var selectedSeries = "(?:(?:(?:all (?:of )?)?(?:these|those|the|my|our|currently selected|currently plotted|selected|plotted|current) )?(?:(two|three|four|five|2|3|4|5|both) )?series|(?:all of )?them|both|all selected)";
  var averageRelation = "(?:against|versus|vs\\.?|alongside|overlaid with|with)";
  var selectedAverageLead = new RegExp("^(?:(?:show|compare) )?" + selectedSeries + " " + averageRelation + " ", "i");
  var gapWords = ["gap", "difference", "spread", "differential", "wedge", "divergence", "delta", "distance"];
  var plottedPair = "(?:the two|these two|those two|the 2|these 2|both|the selected|the plotted|the current|the|these|those) (?:series|lines)|them|the two|the pair";
  var pairReference = "(?:" + plottedPair + "|" + selectedSeries + "|(?:the |this )?(?:plotted |selected |current )?pair)";
  var plottedStatistic = new RegExp("^(?:(?:what is|show|calculate|compute|find) )?(?:the )?(?:(?:pearson )?(correlation|covariance)(?: (?:between|of|for|across|among|on) " + pairReference + ")?|(?:how correlated are|correlate) " + pairReference + ")$", "i");
  var selectedGap = new RegExp("^(?:(?:show|what is|calculate|compute|find) )?(?:the )?(?:(?:" + gapWords.join("|") + ")(?: (?:between|of|for|across|in) (?:" + plottedPair + "))?|how far apart (?:are )?(?:" + plottedPair + ")|subtract (?:the )?second (?:series |line )?from (?:the )?first(?: series| line)?)$", "i");
  var namedGap = new RegExp("^(?:(?:show|what is|calculate|compute|find) )?(?:the )?(?:" + gapWords.join("|") + ") between (.+?) (?:and|versus|vs\\.?|minus) (.+)$", "i");
  var reverseGap = new RegExp("^(?:flip|reverse|swap|invert|switch|change the sign of|negate) (?:the |this |that )?(?:" + gapWords.join("|") + ")(?: (?:sign|order|around))?$|^(?:swap|reverse|switch) the order (?:of|in) (?:the )?(?:" + gapWords.join("|") + ")$", "i");
  var treasuryBreakeven = /\bbreak[ -]?evens?\b/i;
  function treasuryBreakevenHorizon(text) {
    const name = text.toLowerCase().replace(/[–—]/g, "-").replace(/\b(?:the|treasury|break[ -]?evens?|inflation|rates?)\b/g, " ").replace(/\s+/g, " ").trim();
    const match = name.match(/^(1|5|10|one|five|ten)[ -]?(?:y|yr|yrs|year|years)$/);
    if (match) return { one: 1, five: 5, ten: 10 }[match[1]] || Number(match[1]);
  }
  var dateRangePattern = /^([^;]+?) (?:and|to|through|thru|until|up to) (.+)$/i;
  function shadePeriod(text) {
    const clean = text.trim().replace(/\b(?:the )?(?:year|start of|end of) (?=\d{4}\b)/gi, "");
    const range = clean.match(dateRangePattern) || clean.match(new RegExp("^" + rangeDate + "\\s*[\u2013\u2014-]\\s*" + rangeDate + "$", "i"));
    const endpoints = (range ? range.slice(1) : [clean, clean]).map(dateOnlyEndpoint);
    return endpoints.every(Boolean) ? bounds(endpoints) : null;
  }
  var shadeColors = {
    ...commandColors,
    yellow: "#b58a24",
    pink: "#b65b83",
    navy: "#173861",
    "sky blue": "#6fa4c8",
    brown: "#855c4a",
    gold: "#c39937",
    beige: "#c9b590",
    cream: "#e7d9ae",
    coral: "#d2796d",
    cyan: "#399eb1",
    lavender: "#a196c2",
    olive: "#7c834e",
    maroon: "#803c50",
    indigo: "#504f80",
    mint: "#87b6a4",
    magenta: "#a85092",
    salmon: "#d68677"
  };
  var shadeTones = {
    light: "light",
    lightly: "light",
    pale: "light",
    soft: "light",
    subtle: "light",
    faint: "light",
    dark: "dark",
    darkly: "dark",
    deep: "dark",
    strong: "dark"
  };
  var shadeNames = Object.keys(shadeColors).sort((a, b) => b.length - a.length).join("|");
  var shadeColorName = "(?:" + shadeNames + "|#[a-f0-9]{6}|#[a-f0-9]{3}|[a-z]+)";
  var shadeToneWord = "(?:" + Object.keys(shadeTones).join("|") + ")";
  var shadeColorWords = "(?:" + shadeToneWord + "(?: " + shadeColorName + ")?|" + shadeColorName + ")";
  var shadeDateIntro = "(?:from|between|across|over|during|for|covering|in)";
  var shadeColorIntroducer = "(?:in|as|using|with)";
  var shadeAreaTerm = "(?:area|region|range|period|time window|time period|window|interval|span|band|dates?|months?|years?|section|background)";
  var shadeVerb = "(?:shade|highlight|mark|color|colour|fill(?: in)?|tint)";
  var shadeNoun = "(?:shading|highlight(?:ing)?|(?:shaded|highlighted|colored|coloured) " + shadeAreaTerm + "|band|background)";
  var shadePlacement = "(?:put(?: in| on)?|add(?: in)?|insert|place|draw|create|apply|include|overlay|show|give me|make|i (?:want|would like)(?: to (?:add|put in|see))?)";
  var shadePlacementStart = "(?:" + shadePlacement + ")(?: (?:some|an?|the))?";
  var shadeArea = "(?: (?:(?:the|a|this) )?" + shadeAreaTerm + ")?";
  var shadeDirect = new RegExp("^(?:" + shadePlacementStart + " (?:(?<frontColor>" + shadeColorWords + ") )?" + shadeNoun + "|" + shadeVerb + shadeArea + ")(?= |$)", "i");
  var shadeAnchor = new RegExp("^(" + shadeDateIntro + ") +", "i");
  var shadeColorPattern = new RegExp(" " + shadeColorIntroducer + " (?:(?:the colou?r|an?) )?(" + shadeColorWords + ")(?: shading)?(?= " + shadeDateIntro + " |$)", "gi");
  var shadingSubject = "(?:shading|shaded (?:area|region|band|range|period|window))";
  var shadingObject = "(?:(?:the|this|that|current|existing) )*(?:(?:.+? )?" + shadingSubject + "(?: (?:for|label(?:l)?ed|called|named) .+?)?)";
  var shadingRename = new RegExp("^(?:rename|relabel|label|call|name) (" + shadingObject + ") (?:to|as) (.+)$", "i");
  var shadingRenameShort = new RegExp("^(?:rename|relabel|label|call|name) (" + shadingObject + ") ((?!(?:for|label(?:l)?ed|called|named) ).+)$", "i");
  var shadingLabelChange = new RegExp("^(?:change|set|update|edit) (?:the )?(?:(?:label|name) (?:of|for|on) (" + shadingObject + ")|(" + shadingObject + ") (?:label|name)) (?:to|as) (.+)$", "i");
  var shadingRecolor = new RegExp("^(?:make|change|set|turn|recolou?r|colou?r|paint|update|adjust) (?:the )?(?:colou?r (?:of|for|on) )?(" + shadingObject + ")(?: colou?r)?(?: (?:to be|to|as|in|with))? (" + shadeColorWords + ")$", "i");
  var eventVerb = "(?:add|put|place|insert|set|position|draw|drop|pin|flag|mark|highlight|annotate|make|create|show(?: me)?|i want|i would like)";
  var eventNoun = "(?:event(?: (?:bar|line|date|marker|annotation|band|flag|highlight))?|(?:vertical|reference|event|date|timeline) (?:line|marker|bar|band|annotation|flag)|marker|annotation|highlight|flag|tick)";
  var eventAnchor = "(?:on the date of|at the date of|for the date of|dated|as of|starting in|starting on|at|on|in|during|around|for)";
  var eventPattern = new RegExp("^" + eventVerb + " (?:an? |the )?" + eventNoun + " " + eventAnchor + " (.+)$", "i");
  var eventReverse = new RegExp("^" + eventVerb + " (.+?) as (?:an? |the )?" + eventNoun + "$", "i");
  function cyclicalPceChart(request, mode) {
    const { series, other, rate, period, months, fullHistory, recessionOverlay } = request;
    const window = { period, months, fullHistory, recessionOverlay };
    return mode === "contributions" ? { action: "contributions", target: "cyclicalCore", barsOnly: true, rate, ...window } : { action: "compare", series: "[" + series + "_pce]", other: "[" + other + "_pce]", rate, types: ["line", "line"], ...window };
  }
  var baseDate = "(\\d{4}(?:-\\d{2})?|[a-z]+ \\d{4}|\\d{4}[ -]?q[1-4]|q[1-4] \\d{4}|\\d{2})";
  var averageReference = "(?:(?:from )?" + baseDate + "\\s*(?:[\u2013\u2014-]|to|through|until)\\s*" + baseDate + " |(pre-pandemic|historical|historic|long[- ]run|full[- ]history) )?(?:averages?|means?)(?: level)?";
  var namedBenchmark = new RegExp("^(?:show|add(?: back)?|plot|overlay|include|draw|put|insert) (?:(?:me|the) )*(" + averageReference + ") (?:(?:for|of|on) )?(.+?)(?: (?:on(?:to)?|to|in) (?:the |this |my |same )*(?:chart|graph|plot))?$", "i");
  var monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  var rangeDate = "(\\d{4}-\\d{2}-\\d{2}|\\d{1,2}/(?:\\d{1,2}/)?\\d{4}|\\d{4}/\\d{1,2}|[a-z]+\\.? \\d{1,2}(?:st|nd|rd|th)?,? \\d{4}|\\d{1,2}(?:st|nd|rd|th)? [a-z]+\\.? \\d{4}|[a-z]+\\. \\d{4}|" + baseDate.slice(1, -1) + ")";
  var onwards = "(?:on(?:ward(?:s)?)?|forwards?|and (?:on|onwards?|later|after)|(?:to|through|up to|until) (?:(?:the )?present|now|today|(?:the )?latest(?: (?:data|available))?)|to date)";
  var openStart = "(?:from|since|as of|(?:starting|beginning) (?:in|at|on|from))";
  var openEndedDate = new RegExp("^(?:" + openStart + " )?" + rangeDate + "(?: +" + onwards + "| *[\u2013\u2014-] *(?:present|now|today|latest))$", "i");
  var openStartDate = new RegExp("^" + openStart + " +" + rangeDate + "$", "i");
  var namedSeriesOnwards = new RegExp("\\s+" + openStart + " +" + rangeDate + " +" + onwards + "$", "i");
  var rangeConnector = "(?:and|to|through|until|up to)";
  var dateOnlyRange = new RegExp("^(?:from |between |over |for )?" + rangeDate + "(?: +" + rangeConnector + " +| *[\u2013\u2014-] *)" + rangeDate + "$", "i");
  var rangeOpeners = { between: "and", from: "to" };
  var rangeOpener = new RegExp("^(" + Object.keys(rangeOpeners).join("|") + ")(?: +(.*))?$", "i");
  var rangeStart = new RegExp("^" + rangeDate + "( *)(.*)$", "i");
  var rangeEnd = new RegExp("^(" + rangeConnector + ")(?: +(.*))?$", "i");
  var dateOnlyQualifier = "(?:(?:me |just |only |everything |(?:all |the )?(?:(?:historical |available )?data|chart|history) )+)?";
  var dateOnlyEdges = [
    "since",
    "through",
    "until",
    "up to",
    "up through",
    "up until",
    "to",
    "ending in",
    "ending at",
    "ending on",
    "no later than"
  ];
  var dateOnlyEdge = new RegExp("^(" + dateOnlyEdges.join("|") + ")(?: +(.*))?$", "i");
  var dateOnlyPoint = new RegExp("^(?:in |during |for )?" + rangeDate + "$", "i");
  var dateOnlyCompletion = new RegExp("^(" + dateOnlyQualifier + "(?:in |during |for )?" + baseDate + ")( *)(.*)$", "i");
  function dateOnlyEndpoint(date) {
    const monthText = (value) => value.padStart(2, "0");
    const normalized = date.replace(/^([a-z]+)\./i, "$1").replace(/^(\d{1,2}(?:st|nd|rd|th)?) ([a-z]+)\.? (\d{4})$/i, "$2 $1 $3").replace(/^(\d{4})\/(\d{1,2})$/, (_, year, month) => year + "-" + monthText(month)).replace(
      /^(\d{1,2})\/(?:(\d{1,2})\/)?(\d{4})$/,
      (_, month, day, year) => year + "-" + monthText(month) + (day ? "-" + monthText(day) : "")
    );
    return bounds([normalized, normalized]) ? normalized : eventPeriod(normalized)?.[0];
  }
  var startChartSubject = "(?:(?:the|this|my|our|current|existing) )?(?:(?:current|existing) )?(?:chart|plot|graph|series|data|history|view|(?:date|time) range|x[- ]axis)";
  var startChartEdge = "(?:(?:the|this|current) )?(?:start(?:ing)?(?: date| point)?|beginning|left (?:edge|end|bound(?:ary)?|limit)|(?:first|earliest|initial) date|lower bound)(?: (?:of|for|on) " + startChartSubject + ")?";
  var goBack = "(?:(?:all the way|further|farther|right) )?(?:back|bak|bck|bcak|bakc)";
  var chartBackSubject = "(?:(?:have|make|let|get|can|could|would|should|will|i want|i'd like|i would like) )?(?:" + startChartSubject + "|it|this)(?: (?:should|can|could|to))?";
  var chartBackMotion = "(?:(?:go(?:es|ing)?|run|extend|stretch|reach|date|pan|scroll) )?" + goBack + "(?: all the way)?";
  var chartBackDestinations = ["to", "as far as", "as early as", "until", "through"];
  var chartBackCompletion = new RegExp("^" + politeLead + chartBackSubject + " " + chartBackMotion + "(?: ([a-z ]*))?$", "i");
  var chartStartLead = new RegExp("^" + politeLead + "(?:(?:let's|lets|let us|i want to|i'd like to|i would like to) )?((?:(?:go|scroll|pan|rewind|wind|roll|jump|look|reach|stretch) )?" + goBack + " (?:to|as far as|until|through|as early as)|" + chartBackSubject + " " + chartBackMotion + "(?: (?:" + chartBackDestinations.join("|") + "))?|" + chartBackSubject + " (?:starts?|begins?) (?:at|on|in|from|as of)|(?:take|bring|move|push|pull|shift|wind|roll|rewind|extend|stretch|zoom)(?: (?:me|us|it|this|" + startChartSubject + "|" + startChartEdge + "))? " + goBack + " (?:to|as far as|until|through|as early as)|(?:show(?: me| us)?|plot|display|give me|let me see)(?: (?:everything|it|this|(?:all )?" + startChartSubject + "))? (?:going |dating )?" + goBack + " (?:to|as far as|as early as)|(?:set|change|move|adjust|shift|put|reset|make|use) (?:(?:" + startChartSubject + ")'s )?" + startChartEdge + " (?:to|at|on|in|as|from)|(?:start|begin|restart|resume)(?: (?:it|this|" + startChartSubject + "))? (?:at|on|in|from|with|as of|back in|back at)|(?:go|take me|extend(?: " + startChartSubject + ")?) (?:as far back as|as early as)|zoom out(?: " + startChartSubject + ")? to|(?:show(?: me| us)?|display|plot) (?:everything|it|this|(?:all )?" + startChartSubject + ") (?:starting|beginning) (?:at|on|in|from)|(?:start(?:ing)?|beginning) (?:at|on|in|from)|start date(?: is| should be|:))(?= |$)( *)", "i");
  var recentWindowCompletion = new RegExp("^((?:the +)?" + past + " +" + recentCount + ")( *)([a-z]*)( *)$", "i");
  var growthRequest = new RegExp("^(?:(?:show|compare|calculate|compute) )?(?:the )?(?:cumulative|compounded|total) (?:percent(?:age)? )?(?:change|growth|increase|decline|price change|inflation)(?: (?:of|in|for))? (.+?) (?:since|from|starting (?:in|from|at)) " + baseDate + "(?: (?:to|through|until) " + baseDate + ")?$", "i");
  var shortGrowthRequest = new RegExp("^(?:(?:show|compare|calculate|compute) )?(?:the )?cumulative (.+?) (?:since|from|starting (?:in|from|at)) " + baseDate + "(?: (?:to|through|until) " + baseDate + ")?$", "i");
  var currentRangeGrowth = new RegExp("^(?:(?:show|compare|calculate|compute) )?(?:the )?(?:cumulative|compounded|running total)(?: (?:percent(?:age)? )?(?:change|growth|increase|decline|price change|inflation)(?: to date)?)?(?: (?:of|in|for))? (.+)$", "i");
  var normalizeRequest = new RegExp("^(?:show )?(?:normali[sz]e|index|rebase) (.+?) (?:to(?: 100 (?:in|on|at))?|using|relative to) " + baseDate + "$", "i");
  var plainGrowthRequest = new RegExp("^(?:show (?:me )?)?how much (?:did|has|have) (.+?) (?:go up|go down|gone up|gone down|rise|risen|fall|fallen|drop|dropped|increase|increased|change|changed|grow|grown) (?:since|from) " + baseDate + "(?: (?:to|through|until) " + baseDate + ")?$", "i");
  var repeatSubject = "(?:(?:the |that )?same(?: (?:thing|calculation|analysis|chart|plot|method|transformation|comparison|gap|operation|request|measure|process|one|treatment|adjustment))?|(?:it|that|this)(?: again)?|(?:the )?(?:previous|last) (?:calculation|analysis|chart|plot|comparison|gap|operation|request))";
  var repeatPrefix = new RegExp("^((?:(?:and|now|then|also) )?(?:(?:show|plot|add|do|repeat|apply|run|calculate|compute|use|try|make|overlay|give|rerun) )?" + repeatSubject + " (?:but )?(?:for|with|on|using|to|of) |(?:(?:and|now|then|also) )?(?:repeat|rerun|again|likewise) (?:for|with|on|using) |(?:and|also) for )", "i");
  var gapPlacement = [...companionConnectors, "to", "overlaid with", "on top of"];
  var gapVariants = gapWords.join("|");
  var existingGap = "(?:(?:the|this|that|my|our) )?(?:(?:current|plotted|existing|original|first) )?(?:" + gapVariants + ")";
  var equivalentGap = "(?:(?:(?:the|a|an|another) )?(?:same|equivalent|matching|similar|comparable|analogous|identical) (?:one|" + gapVariants + ")|(?:another |a )(?:one|" + gapVariants + ") (?:like this|like that|like it)|its counterpart)";
  var gapPlacements = "(?:" + gapPlacement.join("|") + "|vs\\.?)";
  var gapBasis = "(?:for|with|using|on|of|based on|built from)";
  var gapOpener = "(?:(?:and|also|now|then) )?(?:(?:compare|overlay|add|put|place|do|repeat|rerun|reuse|recreate|replicate|mirror|draw) )?";
  var repeatGapLead = new RegExp("^" + gapOpener + "(?:" + existingGap + " " + gapPlacements + " " + equivalentGap + "|" + equivalentGap + "|(?:repeat|rerun|reuse|recreate|replicate|mirror|do) " + existingGap + ") " + gapBasis + " ", "i");
  var gapPlacementTail = new RegExp(" " + gapPlacements + " " + existingGap + "$", "i");
  function detrendMethod(input) {
    const method = normalize(input).replace(/^(?:using|with|by|use|subtract) +/i, "").replace(/^(?:the|an?) +/i, "");
    if (/^(?:linear|quadratic|cubic|exponential|logarithmic|power)(?: trend)?$/i.test(method))
      return { kind: "detrend", trend: method.split(" ")[0].toLowerCase() };
    if (/^(?:HP|Hodrick[–-]Prescott)(?: filter| trend| cycle)?$/i.test(method)) return { kind: "hpCycle" };
    const trailing = method.match(/^(\d+)[ -]years?'? (?:trailing|moving) (?:average|mean)$/i);
    return trailing ? { kind: "trailingCycle", years: Number(trailing[1]) } : null;
  }
  var additiveRequest = /^(?:add(?: in)?|include|insert|over ?lay|super ?impose|superpose|layer(?: in)?|append|put in|place on top)\b/i;
  var chartTransforms = /* @__PURE__ */ new Set([
    "relative",
    "relativeTrailing",
    "detrend",
    "hpCycle",
    "trailingCycle",
    "standardize",
    "difference",
    "rebase",
    "log",
    "multiply",
    "divide",
    "add",
    "subtract"
  ]);
  function chartRequestIntent(command, input = "") {
    if (!command) return "edit";
    const text = normalize(input);
    if (command.replaceSelection) return "replace";
    if (command.addToChart || command.kind !== "add" && additiveRequest.test(text) || ["select", "addChartSeries", "showRemovedComponent", "repeatChart"].includes(command.action)) return "add";
    if (["selectedGap", "namedGap", "anchoredPath"].includes(command.action) || command.action === "overlay" && (command.filter || chartTransforms.has(command.kind))) return "transform";
    if (["compare", "briefingChart", "contributions", "historicalAverage"].includes(command.action) || command.action === "range" && command.series || command.action === "style" && command.series && !/^(?:make|set|switch|change|turn|convert|format|adjust)\b/i.test(text)) return "replace";
    return "edit";
  }
  function chartSelectionAfter(intent, current, requested) {
    if (intent === "add") return [.../* @__PURE__ */ new Set([...current, ...requested])];
    if (intent === "replace") return [...new Set(requested)];
    if (intent === "transform") return requested.every((id) => current.includes(id)) ? current.filter((id) => !requested.includes(id)) : [];
    return current;
  }
  var quarterlyPeaks = {
    "1945-02": "1945-03",
    "1948-11": "1948-12",
    "1953-07": "1953-06",
    "1957-08": "1957-09",
    "1960-04": "1960-06",
    "1969-12": "1969-12",
    "1973-11": "1973-12",
    "1980-01": "1980-03",
    "1981-07": "1981-09",
    "1990-07": "1990-09",
    "2001-03": "2001-03",
    "2007-12": "2007-12",
    "2020-02": "2019-12"
  };
  var recessionYear = "(?:18|19|20)\\d{2}";
  var recessionMonth = "(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)";
  var recessionEpisode = "(?:" + recessionMonth + " )?(" + recessionYear + ")(?:\\s*[-\u2013\u2014/]\\s*(?:\\d{4}|\\d{2}))?(?: (?:recessions?|downturns?|slumps?|contractions?)(?: peaks?)?)?";
  var recessionPair = new RegExp("(?<!\\d)(?:the )?" + recessionEpisode + "\\s*(?:,?\\s*(?:and|versus|vs\\.?|against|with|compared (?:to|with|against)|to|or|&)\\s*|,\\s*)(?:(?:in|during|around) )?(?:the )?" + recessionEpisode + "(?!\\d)", "i");
  function recessionOffset(date, offset) {
    const [year, month] = date.split("-").map(Number);
    const index = year * 12 + month - 1 + offset;
    return Math.floor(index / 12) + "-" + String(index % 12 + 1).padStart(2, "0");
  }
  function findRecession(year, periods, quarterly) {
    const recessions = periods.map(({ start, end }) => {
      const peak = recessionOffset(start, -1);
      return { peak, trough: recessionOffset(end, -1) };
    });
    const dates = recessions.find((item) => item.peak.slice(0, 4) === year) || recessions.find((item) => item.peak.slice(0, 4) <= year && year <= item.trough.slice(0, 4));
    return dates && { ...dates, anchor: quarterly ? quarterlyPeaks[dates.peak] : dates.peak };
  }
  function alignRecessionPaths(dates, values, episodes, { before, after, quarterly, mode }) {
    const step = quarterly ? 3 : 1;
    const offsets = Array.from({ length: before + after + 1 }, (_, i) => i - before);
    const observations = new Map(dates.map((date, i) => [date, values[i]]));
    const paths = episodes.map((episode) => {
      const base = observations.get(episode.anchor);
      if (mode !== "values" && (!Number.isFinite(base) || mode !== "change" && base <= 0)) return null;
      const calendar = offsets.map((offset) => recessionOffset(episode.anchor, step * offset));
      const points = calendar.map((date) => {
        const value = observations.get(date);
        if (!Number.isFinite(value)) return null;
        if (mode === "index") return 100 * value / base;
        if (mode === "percent") return 100 * (value / base - 1);
        if (mode === "change") return value - base;
        return value;
      });
      return { ...episode, calendar, points };
    });
    return { offsets, paths };
  }
  var frontWindow = new RegExp("^(?:from|between|for|over) " + baseDate + " (?:and|to|through|until|up to) " + baseDate + "\\s*[:,]\\s*(.+)$", "i");
  var frontSince = new RegExp("^(since|starting from|through|up to) " + baseDate + "\\s*[:,]\\s*(.+)$", "i");
  var recentLead = new RegExp("^(?:for |over |during )?(?:the )?" + past + " " + recentPeriod + "\\s*[:,]\\s*(.+)$", "i");
  function leadingChartWindow(text) {
    const windowFirst = text.match(frontWindow);
    const sinceFirst = !windowFirst && text.match(frontSince);
    const recent = !windowFirst && !sinceFirst && text.match(recentLead);
    const match = windowFirst || sinceFirst || recent;
    if (!match) return null;
    const body = match[3];
    const suffix = windowFirst ? " between " + match[1] + " and " + match[2] : sinceFirst ? " " + match[1] + " " + match[2] : " over the last " + match[1] + " " + match[2];
    return { body, prefix: text.slice(0, -body.length), suffix };
  }
  var directRemoval = new RegExp("^" + removalVerb + " (.+)$", "i");
  var referenceValue = "([+-]?(?:\\d+(?:\\.\\d+)?|\\.\\d+))(?:\\s*-?\\s*)(?:%|percent|per cent|pct\\.?)";
  var referenceIssuer = "(?:(?:fed(?:eral reserve)?|fomc)(?:'s)? )?";
  var targetNoun = "(?:(?:long(?:er)?[- ]run )?(?:inflation |price stability )?(?:target|goal|objective|aim)(?: (?:line|marker))?)";
  var referenceNoun = "(?:(?:horizontal|flat|dashed) )*(?:" + targetNoun + "|(?:inflation(?: rate)? )?(?:(?:benchmark|reference|threshold)(?: (?:line|marker|level))?|line|like|marker))";
  var referenceAfterValue = new RegExp("^" + referenceIssuer + "(?:(?:horizontal|flat|dashed) )*" + referenceValue + "(?: " + referenceNoun + ")?$", "i");
  var referenceBeforeValue = new RegExp("^" + referenceIssuer + referenceNoun + "(?: (?:at|of|for|on|set at|drawn at|is))? " + referenceValue + "(?: inflation)?$", "i");
  var referenceLabel = new RegExp("^(?:the )?" + referenceIssuer + targetNoun + "$", "i");
  var plotNoun = "(?:plot|graph|line|bars?|columns?|series|curve|trace)";
  var plotHead = new RegExp("^(?:" + plotNoun + ") (?:of|for|showing|representing|tracking) (?:the )?", "i");
  var plotTail = new RegExp(" " + plotNoun + "$", "i");
  var plotBeforeNext = new RegExp(" " + plotNoun + "(?= (?:and|plus) |\\s*,)", "gi");
  var colorValue = "(?:(?:" + colorStrength + " )?" + colorTone + " (?:shade of )?)?(?:[a-z]+|#[0-9a-f]{3,6}|(?:rgb|hsl)\\([^)]*\\))";
  var colorChange = new RegExp("^(?:change|set|make|switch|update|adjust) (?:(?:the|its) )?(?:(?:plot|line|bar|series) )?colou?r(?: (?:of|for|on) (.+?))?(?: (?:to|as) (?:an? |the )?(?:colou?r )?(" + colorValue + "))?$", "i");
  var colorPossessive = new RegExp("^(?:change|set|make|switch|update|adjust) (?:the )?(.+?)(?:'s)? (?:line |bar )?colou?r(?: (?:to|as) (?:an? )?(" + colorValue + "))?$", "i");
  var paintColor = new RegExp("^(?:colou?r|recolou?r|paint|make|turn|set|change|switch|render|draw|show|display|i want|i'd like|i would like|let's make) (.+?) (?:to (?:be )?|in |as |with |look |be |the colou?r |an? shade of )*(?:an? )?(" + colorValue + ")$", "i");
  var useColor = new RegExp("^(?:use|apply|give|pick|choose|switch to|go with) (?:an? |the )?(?:colou?r )?(" + colorValue + ")(?: (?:shade|tone|colou?r))?(?: (?:for|to|on) (.+))?$", "i");
  var widthTerms = "(?:thicker|thinner|bolder|wider|narrower|heavier|slimmer|finer|skinnier|bold)";
  var widthChoice = new RegExp("^(?:(?:use|apply|give|pick|choose|draw|switch to|go with) )?(?:an? )?(?:(?:slightly|much|a little|a bit) )?(" + widthTerms + ") (lines?|bars?|columns?)(?: (?:for|on|to) (.+))?$", "i");
  var widthNamed = new RegExp("^(?:give|draw|render) (.+?) (?:an? )?(" + widthTerms + ") (lines?|bars?|columns?)$", "i");
  var stackObject = "(?:stack(?:ed)?(?: bars?| bar chart| bar graph| bar plot| columns?| chart)?|bar stacks?|stack(?:ing)? order|stacked contributions?|contributions?|components?|segments?|layers?|bars?|pieces?|sections?)";
  var stackSubject = "(?:(?:the|these|those|my|current|plotted) )?" + stackObject;
  var stackDirection = "(?:(?:from )?(top|bottom|base)[ -](?:to|up to)[ -](top|bottom|base))";
  var stackArrangeVerb = "(?:reorder|re-order|rearrange|re-arrange|arrange|order|organize|organise|reorganize|reorganise|sort|set|change|adjust|reshuffle|shuffle|move around|restack|re-stack|resequence|switch up|change up|use|put|stack)";
  var stackMoveVerb = "(?:put|place|move|shift|bring|send|set|stack|position|make|keep|use|leave|have|raise|lower|elevate|drop|push|pull|order|re-?order|arrange|re-?arrange|organi[sz]e|restack|slot|bump)";
  var stackOrdinal = "(?:first|second|third|fourth|fifth|sixth|seventh|1st|2nd|3rd|[4-7]th)";
  var stackPosition = "(" + stackOrdinal + "|last|bottom|top|base|front|back|highest|lowest)";
  var stackSlot = "(?:layer|bar|segment|component|position|spot|place|slot)";
  var stackOrdinalDirection = "(?: (?:from|counting from) (?:the )?(top|bottom|base))?$";
  var stackMove = new RegExp("^" + stackMoveVerb + " (.+?) (?:(?:so (?:that )?it (?:is|goes|sits|comes)|sit|go|be) )?(?:(?:to|at|on|in|as|into) (?:the )?|the )?(?:very )?(?:" + stackSlot + " )?" + stackPosition + "(?: " + stackSlot + ")?" + stackOrdinalDirection, "i");
  var stackNumberedMove = new RegExp("^" + stackMoveVerb + " (.+?) (?:to|at|in|into) (?:the )?(?:" + stackSlot + "|number) ([1-7]|one|two|three|four|five|six|seven)" + stackOrdinalDirection, "i");
  var stackStatedPosition = new RegExp("^(.+?) (?:should (?:be|go|sit|come)|goes|belongs|sits|comes) (?:on |at |in )?(?:the )?" + stackPosition + stackOrdinalDirection, "i");
  var stackPositionFirst = new RegExp("^" + stackMoveVerb + " (?:the )?" + stackPosition + " (?:" + stackSlot + " )?(?:for|to|with) (.+)$", "i");
  var stackReverse = new RegExp("^(?:(?:reverse|invert|flip|switch around|turn upside down) (?:(?:the )?(?:order (?:of|in) )?" + stackSubject + "|(?:the )?order)(?: order)?|(?:put|show|sort|display|reorder|arrange|rearrange) " + stackSubject + " (?:in reverse(?: order)?|in (?:the )?opposite order|backwards?|upside down))$", "i");
  var stackArrangeLead = "(?:(?:the )?order (?:of|in) )?" + stackSubject + "(?: order)?(?: (?:as follows|like this|in (?:this|the following) order|to read|with|as|to|in))?";
  var stackArrange = new RegExp("^" + stackArrangeVerb + " " + stackArrangeLead + "(?: *[:=] *| )(.+)$", "i");
  var stackListPrefix = new RegExp("^" + politeLead + "(?:" + stackArrangeVerb + " " + stackArrangeLead + "|stack(?:ing)? order|" + stackDirection + ")(?= |[:=]|$)", "i");
  var stackOrderPrompt = new RegExp("^(?:" + stackArrangeVerb + " " + stackSubject + "|(?:change|set|adjust) (?:the )?order(?: of " + stackSubject + ")?|(?:change|adjust) how (?:the |these )?bars are stacked|(?:rearrange|reorder|restack)(?: them| it)?)$", "i");
  var stackListOnly = new RegExp("^(?:stack|(?:use|set|change to) (?:this|the following) (?:stack )?order(?: *:)?|" + stackObject + " (?:order|in (?:this|the following) order|from bottom to top|from top to bottom)(?: *:)?)(?: | *: *)(.+)$", "i");
  var stackSort = new RegExp("^(?:(?:sort|rank|order|arrange|reorder|rearrange|organize|organise|show) " + stackSubject + " (?:in |by |from )?|(?:sort|rank|order) by )(alphabetically|alphabetical(?: order)?|a[- ]?(?:to[- ]?)?z|z[- ]?(?:to[- ]?)?a|reverse alphabetical(?: order)?|largest to smallest|smallest to largest|highest to lowest|lowest to highest|largest first|smallest first|biggest first|descending(?: order)?|ascending(?: order)?|(?:by )?(?:absolute(?: contribution)?(?: size| value| magnitude)?|(?:contribution )?size|magnitude)(?: (?:largest|smallest) first)?)$", "i");
  var plottedStackSubject = "(?:(?:the|these|those|both|all|two|three|four|five|current|selected|plotted) )*(?:contribution (?:series|bars|components)|contributions?|series|bars|components|them)";
  var plottedStackPosition = "(?:together|(?:on|over) top of (?:each other|one another)|one (?:on top of|above|over) the other|vertically|into (?:a|one) stack)";
  var stackPlotted = new RegExp("^(?:" + politeLead + ")(?:stack " + plottedStackSubject + "(?: " + plottedStackPosition + ")?|combine " + plottedStackSubject + " into (?:a|one) stack|(?:lay|layer|put|place|pile|arrange|plot|draw) " + plottedStackSubject + " " + plottedStackPosition + "|(?:show(?: me)?|make|plot|draw|display|switch) " + plottedStackSubject + " (?:as|to|in|into) (?:a )?stacked (?:bars?|bar chart|columns?))$", "i");
  var unstackPlotted = new RegExp("^" + politeLead + "(?:(?:unstack|separate) " + plottedStackSubject + "|(?:show(?: me)?|put|lay|plot|display) " + plottedStackSubject + " side[- ]by[- ]side)$", "i");
  function plottedPosition(text, total) {
    const key = (text || "").replace(/^(?:the |number |series |line |bar )+/i, "").replace(/ (?:one|series|lines?|bars?|curve|trace|plot)$/i, "").trim().toLowerCase();
    if (key === "last" || key === "final") return total - 1;
    const order = ["first", "second", "third", "fourth", "fifth"].indexOf(key);
    if (order >= 0) return order;
    return /^(?:[1-5]|1st|2nd|3rd|4th|5th)$/.test(key) ? Number(key[0]) - 1 : void 0;
  }
  var fullHistoryWindow = "(?:all (?:time|(?:(?:available|historical|recorded) )?(?:data|history|years|months|dates|periods|observations))|(?:the )?(?:entire|full|whole) (?:data ?set|history|series|sample|period|time span)|every (?:available |recorded )?(?:observation|year|month|data point))";
  var fullHistoryOrigin = "(?:from the (?:beginning|start)|from start to finish|since inception|since (?:the )?(?:series|data|records) (?:began|started)|as far back as (?:possible|it goes))";
  var fullHistoryTail = new RegExp(" (?:(?:(?:for|over|across|using|with) )?" + fullHistoryWindow + "|" + fullHistoryOrigin + ")$", "i");
  var fullHistoryOnly = new RegExp("^" + politeLead + "(?:(?:show(?: me)?|plot|display|view) )?(?:(?:(?:for|over|using) )?" + fullHistoryWindow + "|" + fullHistoryOrigin + ")$", "i");
  var macroTopicAliases = {
    headline: ["inflation", "headline inflation", "overall inflation", "price growth", "rising prices", "price increases", "cost of living", "inflation trends", "price trends", "inflation rate", "prices"],
    unrate: ["labor market", "labour market", "job market", "jobs market", "labor conditions", "labour conditions", "employment conditions", "labor market conditions", "unemployment", "joblessness"],
    real_gdp: ["economy", "overall economy", "real activity", "economic activity", "economic growth", "output growth", "economic output", "growth in the economy", "economic performance", "aggregate growth", "gdp", "real gdp", "gdp growth"],
    real_pce: ["consumer spending", "household spending", "consumption", "real consumer spending", "household consumption", "personal consumption", "consumer demand", "consumer outlays", "household demand", "personal spending"],
    ces0500000003: ["wages", "pay", "wage growth", "earnings growth", "pay growth", "workers pay", "worker pay", "hourly earnings", "hourly wages", "wage trends"],
    real_residential: ["housing investment", "residential investment", "homebuilding", "home building", "housing construction", "new home construction", "residential construction", "residential building", "investment in housing", "home construction"],
    real_business: ["business investment", "capital spending", "business spending on capital", "business capex", "private nonresidential investment", "nonresidential investment", "corporate investment", "investment by businesses", "business capital spending", "business fixed investment"],
    industrial_production: ["industrial production", "industrial output", "factory output", "manufacturing output", "factory production", "manufacturing production", "industrial activity", "industrial growth", "factory activity", "factory sector output"],
    jtsjor: ["job openings", "open jobs", "job vacancies", "vacancies", "unfilled jobs", "job opening rates", "open positions", "job openings rate", "vacant jobs", "unfilled positions"],
    payems_change: ["employment", "jobs", "payrolls", "payroll employment", "job growth", "employment growth", "payroll growth", "nonfarm jobs", "job creation"],
    exp_mich_1: ["inflation expectations", "expected inflation", "household inflation expectations", "consumer inflation expectations", "expectations for inflation", "expectations about prices", "inflation beliefs", "expectations of inflation", "inflation outlook", "consumer price expectations"],
    gscpi: ["supply chains", "supply chain pressure", "supply chain pressures", "supply chain conditions", "supply chain stress", "supply bottlenecks", "supply chain bottlenecks", "supply chain disruptions", "shipping bottlenecks", "global supply chains"]
  };
  var macroTopicIds = new Map(Object.entries(macroTopicAliases).flatMap(([id, names]) => names.map((name) => [name, id])));
  function macroTopicId(topic) {
    return macroTopicIds.get(topic.toLowerCase().trim().replace(/^(?:(?:the|u\.?s\.?|usa|united states|american|domestic) +)+/, "").replace(/ (?:data|numbers|figures|indicators|statistics)$/, "").replace(/\b(?:inflaiton|infaltion|inflaton|infaltoin)\b/g, "inflation").replace(/\b(?:markte|makret)\b/g, "market"));
  }
  var macroLead = new RegExp("^(?:(?:(?:quick question|just curious|by the way)[:,]?|please|kindly|(?:can|could|would|will) you|for the (?:u\\.?s\\.?|united states)) +)*(?:(?:(?:show|give|tell|plot|graph|chart|display|compare|pull up|bring up|let me see|let me look at)(?: (?:me|us))?(?: (?:a chart|the data|some numbers|a picture|an overview|an update|a quick look) (?:of|for|on|at|about))?|what about|how about|what do we know about|what do the (?:numbers|data) say about|what are the latest (?:numbers|figures) on|(?:what is|what's|whats)(?: (?:happening|going on|up) with)?|how are|how is|how's|hows|(?:i want|i would like|i'd like|we want) (?:to see|to look at|to know about)|(?:an overview|a quick look|an update|data|numbers|figures|indicators|a chart) (?:of|for|on|at|about)) +)?(?:both +)?", "i");
  var relationshipNoun = "(?:relationship|link|connection|association|correlation|co[ -]?movement|(?:how )?closely related)";
  var relationshipBetween = new RegExp("^(?:(?:what is|show(?: me)?|tell me|explain|describe|plot|chart|is there|has there been|can i see) )?(?:(?:an?|the|any|some|much of a) )?(?:(?:positive|negative|inverse|linear|strong|weak|historical|statistical) )?" + relationshipNoun + " (?:between|among|of|for|across|linking) (.+)$", "i");
  var relationshipContext = new RegExp("^(?:" + pairReference + "|they|both of them)$", "i");
  var industryAliases = [
    ["goods producing", "goods producers", "goods sector", "goods production"],
    ["mining and logging", "mining", "mining logging", "logging and mining", "mines"],
    ["natural resources and mining", "natural resources and mines", "resources and mining"],
    ["construction", "building construction", "building trades", "builders", "building industry", "constrution", "constuction"],
    ["manufacturing", "factories", "factory workers", "factory", "manufacturers", "manufacturing plants", "manufaturing"],
    ["trade transportation and utilities", "trade transport and utilities", "trade transportation utilities", "trade transport utilities", "transportation trade and utilities", "ttu"],
    ["information", "information services", "information industry", "information sector"],
    ["financial activities", "finance", "financial sector", "financial services", "finance and insurance"],
    ["professional and business services", "business and professional services", "professional business services", "professional services", "business services"],
    ["private education and health services", "education and health services", "education and health", "education and healthcare", "education health and social services", "private education and health", "health and education"],
    ["leisure and hospitality", "hospitality and leisure", "leisure hospitality", "hospitality", "leisure"],
    ["other services", "miscellaneous services"],
    ["temporary help services", "temporary help", "temp help", "temp agencies", "staffing agencies"],
    ["durable goods", "durable manufacturing", "durable goods manufacturing", "durables"],
    ["nondurable goods", "non durable goods", "nondurable manufacturing", "nondurable goods manufacturing", "nondurables"],
    ["wholesale trade", "wholesale", "wholesalers"],
    ["retail trade", "retail", "retailers", "retail stores"],
    ["health care and social assistance", "healthcare and social assistance", "health care", "healthcare", "health care sector"],
    ["private educational services", "private education", "private schooling", "private education services"],
    ["federal", "federal government", "federal agencies", "federal civilian government"],
    ["state government", "state agencies", "state public sector"],
    ["local government", "municipal government", "local public sector", "municipalities"],
    ["government", "public sector", "government sector", "public employment"],
    ["state and local government", "state and local", "state local government"],
    ["total private", "private sector", "private industry", "private businesses", "all private industry"],
    ["total nonfarm", "all nonfarm", "nonfarm", "non farm", "all industries", "overall nonfarm"],
    ["service providing industries", "service providing", "service sector", "services sector", "private services"],
    ["construction and mining", "mining and construction"],
    ["finance and business services", "financial and business services"],
    ["leisure and hospitality and other services", "leisure hospitality and other services"],
    ["public administration", "public admin"],
    ["trade and transportation", "trade and transport"],
    ["production and manufacturing", "production manufacturing"],
    ["administrative assistance", "admin assistants"],
    ["childcare", "child care"],
    ["cleaning and sanitation", "cleaning"],
    ["community and social service", "community and social services"],
    ["customer service", "customer support"],
    ["dental", "dentistry"],
    ["education and instruction", "teaching"],
    ["food preparation and service", "food service"],
    ["installation and maintenance", "maintenance"],
    ["loading and stocking", "stocking"],
    ["management", "managers"],
    ["medical technician", "medical technicians"],
    ["nursing", "nurses"],
    ["personal care and home health", "home health"],
    ["security and public safety", "public safety"],
    ["therapy", "therapists"],
    ["overall"],
    ["all civilian", "civilian workers"]
  ];
  var industryNames = new Map(industryAliases.flatMap(([canonical, ...aliases]) => [canonical, ...aliases].map((alias) => [alias, canonical])));
  var industrySearchNames = new Map(industryAliases.map((names) => [names[0], names]));
  var industryJoin = /\s*,\s*(?:and\s+)?|\s*&\s*|\s+(?:and|versus|vs\.?|against|alongside)\s+/gi;
  function industryKey(value) {
    const key = value.toLowerCase().replace(/’/g, "'").replace(/\s*&\s*/g, " and ").replace(/['.]/g, "").replace(/[^a-z0-9]+/g, " ").trim().replace(/^(?:(?:the|for the|u s|us|usa|american|domestic) )+/, "");
    const short = key.replace(/ (?:industry|sector|workers|employees|firms|companies|businesses)$/, "");
    return industryNames.get(key) || industryNames.get(short) || short;
  }
  function laborIndustryCatalog(items) {
    const sectors = /* @__PURE__ */ new Map();
    function add(s, sector, measure, provider) {
      const key = industryKey(sector);
      if (!sectors.has(key)) sectors.set(key, []);
      sectors.get(key).push({ id: s.id, sector, measure, provider });
    }
    for (const s of items) {
      const hourly = s.name.match(/^Average Hourly Earnings of All Employees, (.+)$/i);
      const weekly = s.name.match(/^Average Weekly Earnings of All Employees, (.+)$/i);
      const real = s.name.match(/^Real Average (Hourly|Weekly) Earnings of All Employees, (.+?) \(CPI-adjusted\)$/i);
      const jobs = s.name.match(/^All Employees, (.+?) · Monthly change$/i);
      const eci = s.name.match(/^Employment Cost Index: Wages and Salaries(?: for |: )(.+)$/i);
      const atlanta = s.id.startsWith("wgt_industry_") && s.name.match(/^Wage Growth Tracker: (.+)$/i);
      const adp = s.id.startsWith("adp_sector_") && s.name.match(/^ADP Pay Insights: (.+) \((base|gross) pay\)$/i);
      const indeed = s.id.startsWith("indeed_") && s.name.match(/^Indeed Wage Tracker: (.+) \(monthly\)$/i);
      if (hourly) add(s, hourly[1], "hourly", "bls");
      if (weekly) add(s, weekly[1], "weekly", "bls");
      if (real) add(s, real[2], "real " + real[1].toLowerCase(), "bls");
      if (jobs && s.id.endsWith("_change")) add(s, jobs[1], "employment", "bls");
      if (eci) add(s, eci[1].replace(/^Private industry workers in /i, "").replace(/: All Workers$/i, "").replace(/^Private Industry Workers$/i, "Total private").replace(/^All Civilian workers in All industries and occupations$/i, "All civilian"), "wages", "eci");
      if (atlanta) add(s, atlanta[1], "wages", "atlanta");
      if (adp) add(s, adp[1], adp[2].toLowerCase(), "adp");
      if (indeed) add(s, indeed[1], "wages", "indeed");
    }
    return sectors;
  }
  var industryWageWords = "(?:average hourly earnings|average weekly earnings|hourly (?:wages?|earnings|pay)|weekly (?:wages?|earnings|pay)|(?:wages?|pay|earnings|salar(?:y|ies)) (?:growth|levels?)|wages and salaries|wage growth tracker|wages?|earnings|pay|salar(?:y|ies))";
  var industryJobWords = "(?:nonfarm payrolls|payroll jobs|payroll employment|employment growth|employment levels?|job growth|job gains?|job loss(?:es)?|job changes?|jobs added|jobs lost|jobs created|employment|payrolls?|jobs|headcount)";
  var industryJoint = "(?:" + industryJobWords + " and " + industryWageWords + "|" + industryWageWords + " and " + industryJobWords + ")";
  var industryMeasure = "(" + industryJoint + "|(?:(?:real|nominal|posted|base|gross) )?" + industryWageWords + "|" + industryJobWords + ")";
  var industryFirst = new RegExp("^" + industryMeasure + " (?:in|for|within|across|among|of|at|from) (.+)$", "i");
  var industryLast = new RegExp("^(.+?) " + industryMeasure + "$", "i");
  var industryJobs = new RegExp("^" + industryJobWords + "$", "i");
  var industryBoth = new RegExp("^" + industryJoint + "$", "i");
  var demographicGroups = [
    ["women", "Women", ["female", "females", "female workers"]],
    ["mothers", "Mothers", ["mother", "moms", "mothers with children under 18", "women with children under 18"]],
    ["fathers", "Fathers", ["father", "dads", "fathers with children under 18", "men with children under 18"]],
    ["men", "Men", ["male", "males", "male workers"]],
    ["white", "White", ["white workers", "white americans", "white people", "white workers and job seekers"]],
    ["black", "Black or African American", ["black workers", "black people", "black americans", "african american", "african americans", "african american workers", "african-american workers", "black or african american"]],
    ["hispanic", "Hispanic or Latino", ["latino", "latinos", "latina", "latino workers", "hispanic workers", "hispanic americans", "hispanic or latino"]],
    ["non-white", "Non-White", ["non white", "nonwhite", "non-white workers"]],
    ["ages 16-19", "Ages 16\u201319", ["age 16-19", "aged 16-19", "16-19", "teenagers", "teens"]],
    ["ages 16-24", "Ages 16\u201324", ["age 16-24", "aged 16-24", "16-24", "younger workers", "young adults"]],
    ["prime age", "Prime age (25\u201354)", ["prime-age", "prime aged", "prime age workers", "prime-age workers", "age 25-54", "aged 25-54", "ages 25-54", "25-54"]],
    ["ages 25-34", "Ages 25\u201334", ["age 25-34", "25-34"]],
    ["ages 35-54", "Ages 35\u201354", ["age 35-54", "35-54"]],
    ["ages 55-85", "Ages 55\u201385", ["age 55-85", "55-85"]],
    ["age 55+", "Age 55+", ["ages 55+", "55+", "55 and older", "age 55 and older", "older workers"]],
    ["high school or less", "High school or less", ["high school of less", "high school or below", "high school or lower", "high school education or less", "high school diploma or less", "high school graduates or less"]],
    ["associate degree", "Associate degree", ["associates degree", "associate's degree", "associate degree holders", "two-year degree", "two year college degree"]],
    ["bachelor's degree or higher", "Bachelor\u2019s degree or higher", ["bachelors degree or higher", "bachelor degree or higher", "college degree or higher", "bachelors degree", "bachelor's degree", "college graduates", "four-year degree or higher", "four year degree or higher"]],
    ["full-time workers", "Usually full-time", ["full time", "full-time", "full time workers", "usually full-time", "usually full time"]],
    ["part-time workers", "Usually part-time", ["part time", "part-time", "part time workers", "usually part-time", "usually part time"]],
    ["job stayers", "Job stayers", ["job stayer", "job-stayers", "stayers", "workers who stayed", "workers who stayed in the same job", "workers who stayed in their jobs", "people who kept the same job", "people who stayed with their employer"]],
    ["job switchers", "Job switchers", ["job switcher", "job changers", "job changer", "job-changers", "switchers", "job leavers", "leavers", "people who switched jobs", "workers who switched jobs", "workers who changed jobs", "people who changed jobs", "people who changed employers"]],
    ["bottom quartile", "Bottom pay quartile", ["bottom pay quartile", "lowest quartile of wage distribution", "lowest quartile", "first quartile", "1st quartile", "bottom 25 percent", "bottom 25%", "lowest paid quarter"]],
    ["second quartile", "Second pay quartile", ["second pay quartile", "2nd quartile", "2nd quartile of wage distribution", "25th to 50th percentile"]],
    ["third quartile", "Third pay quartile", ["third pay quartile", "3rd quartile", "3rd quartile of wage distribution", "50th to 75th percentile"]],
    ["top quartile", "Top pay quartile", ["top pay quartile", "highest quartile of wage distribution", "highest quartile", "fourth quartile", "4th quartile", "top 25 percent", "top 25%", "highest paid quarter"]],
    ["bottom half", "Bottom half of wage distribution", ["lowest half of wage distribution", "lowest half", "lower half", "bottom 50 percent", "bottom 50%"]],
    ["top half", "Top half of wage distribution", ["upper half of wage distribution", "upper half", "highest half", "top 50 percent", "top 50%"]],
    ["10th percentile", "10th percentile", ["10 percentile", "p10", "first decile", "bottom decile cutoff"]],
    ["25th percentile", "25th percentile", ["25 percentile", "p25", "25th percentile cutoff"]],
    ["median", "Median (50th percentile)", ["50th percentile", "50 percentile", "p50", "middle of the distribution", "middle wage"]],
    ["75th percentile", "75th percentile", ["75 percentile", "p75", "75th percentile cutoff"]],
    ["90th percentile", "90th percentile", ["90 percentile", "p90", "ninth decile", "top decile cutoff"]],
    ["professional and management", "Professional and management", ["professional and managerial occupations", "managers and professionals"]],
    ["service occupations", "Service occupations", ["service", "service jobs", "service workers"]],
    ["optics", "OPTICS occupation group", ["optics occupations"]],
    ["paid hourly", "Paid hourly", ["hourly workers", "hourly employees"]],
    ["not paid hourly", "Not paid hourly", ["non-hourly workers", "non hourly workers"]],
    ["msa", "Metropolitan areas", ["metropolitan areas", "metro areas", "metropolitan workers"]],
    ["non-msa", "Nonmetropolitan areas", ["nonmetropolitan areas", "non-metro areas", "non metro workers"]],
    ["new england", "New England", []],
    ["middle atlantic", "Middle Atlantic", ["mid-atlantic"]],
    ["east north central", "East North Central", []],
    ["west north central", "West North Central", []],
    ["south atlantic", "South Atlantic", []],
    ["east south central", "East South Central", []],
    ["west south central", "West South Central", []],
    ["mountain", "Mountain", ["mountain states"]],
    ["pacific", "Pacific", ["pacific states"]],
    ["1-19 employees", "Firms with 1\u201319 employees", ["companies with 1-19 employees", "firms with 1-19 employees"]],
    ["20-49 employees", "Firms with 20\u201349 employees", ["companies with 20-49 employees", "firms with 20-49 employees"]],
    ["50-249 employees", "Firms with 50\u2013249 employees", ["companies with 50-249 employees", "firms with 50-249 employees"]],
    ["250-499 employees", "Firms with 250\u2013499 employees", ["companies with 250-499 employees", "firms with 250-499 employees"]],
    ["500+ employees", "Firms with 500+ employees", ["500 + employees", "firms with 500+ employees", "companies with 500+ employees"]],
    ["all workers", "All workers", ["all employees"]]
  ];
  var canonicalDemographicName = (text) => text.toLowerCase().replace(/[–—]/g, "-").replace(/[’']s$/, "").replace(/[’']/g, "").replace(/(\d)\s+to\s+(?=\d)/g, "$1-").replace(/\s*-\s*/g, "-").replace(/^(?:the )/, "").replace(/^(?:workers|people|adults) (?:(?:with (?:an? )?)|(?=ages? |aged |\d))/, "").replace(/\s+yrs?\.?$/, "").replace(/(?:\s+years? old|-year-olds?)$/, "").trim();
  var demographicNames = new Map(demographicGroups.flatMap(([key, , aliases]) => [key, ...aliases].map((name) => [canonicalDemographicName(name), key])));
  var demographicKey = (text) => demographicNames.get(canonicalDemographicName(text));
  var demographicMeasure = "(?:unemployment(?: rates?)?|jobless(?: rates?|ness)?|employment(?:[- ]to[- ]population ratios?|[- ]population ratios?| rates?| changes?)?|epop|(?:labor|labour) force participation(?: rates?)?|participation(?: rates?)?|lfpr|(?:(?:real |nominal )?(?:usual )?weekly (?:earnings|pay|wages)(?: growth)?|wage growth tracker|wage tracker|(?:wage|earnings|pay) growth|wages|earnings|(?:base|gross) pay|pay))";
  var demographicSource = "bls|atlanta(?: fed)?|adp(?: pay insights)?";
  var demographicItem = "(?:the )?(?:(?:" + demographicSource + ") )?" + demographicMeasure;
  var demographicMeasureJoin = /\s*,\s*(?:and\s+)?|\s*&\s*|\s+(?:and|versus|vs\.?|against|alongside|with|plus|as well as)\s+/i;
  var demographicGroupJoin = new RegExp(demographicMeasureJoin.source, "gi");
  var housingSeries = [
    ["housing starts", "housing_starts", ["starts", "new housing starts", "housing units started"]],
    ["housing permits", "housing_permits", ["permits", "building permits", "residential permits", "housing units authorized"]],
    ["housing completions", "housing_completions", ["completions", "housing units completed"]],
    ["housing units under construction", "housing_under_construction", ["units under construction", "housing under construction"]],
    ["new home sales", "new_home_sales", ["new homes sold", "new house sales"]],
    ["real residential investment", "real_residential", ["residential investment", "residential fixed investment", "housing investment"]]
  ];
  var housingNames = new Map(housingSeries.flatMap(([name, , aliases]) => [name, ...aliases].map((alias) => [alias, name])));
  var demographicMeasures = "(" + demographicItem + "(?:(?:" + demographicMeasureJoin.source + ")" + demographicItem + "){0,4})";
  var demographicItemParts = new RegExp("^(?:the )?(?:(" + demographicSource + ") )?(" + demographicMeasure + ")$", "i");
  var demographicOpener = "(?:show(?: me)?|plot|graph|chart|compare|display|give me|tell me|pull up|bring up|what (?:is|are|about)|how (?:is|are|do|does)|let me see|i (?:want|would like) to see|i'd like to see)";
  var demographicLead = new RegExp("^(?:" + politeLead + ")(?:" + demographicOpener + " )?(?:(?:the )?(?:data|figures|numbers|chart|an overview) (?:on|of|for) )?(?:the )?" + demographicMeasures + "(?: (?:compare|stack up|together))? (?:in|for|among|of|across|by|at|between) +", "i");
  var demographicReverse = new RegExp("^(?:" + politeLead + ")(?:" + demographicOpener + " )?(.+?)(?:['\u2019]s)? " + demographicMeasures + "$", "i");
  var demographicTrend = new RegExp("^(?:is|are|has|have) (.+?)(?:['\u2019]s)? (" + demographicMeasure + ") (?:rising|falling|growing|going up|going down|increasing|decreasing|changed|higher|lower)$", "i");
  var earningsDistribution = new RegExp("^(?:" + politeLead + ")(?:" + demographicOpener + " )?(?:the )?(?:(?:weekly (?:earnings|wage|pay)|wage|earnings|pay) distribution|(?:weekly (?:earnings|pay|wages)|wages) (?:across|by|at(?: different| each)?) (?:the )?percentiles)$", "i");
  var earningsCutoffs = new RegExp("^(?:" + politeLead + ")(?:" + demographicOpener + " )?(?:the )?(.+?) (?:of|in) ((?:real |nominal )?(?:usual )?weekly (?:earnings|pay|wages)(?: growth)?)$", "i");
  var consumerSubject = "(?:consumers?|households?|famil(?:y|ies)|shoppers?|people|americans?|buyers?|customers?|the public)";
  var businessSubject = "(?:business(?:es)?|firms?|compan(?:y|ies)|corporations?|enterprises?|employers?|manufacturers?|factories|commercial establishments?|retailers?)";
  var activityActor = "(?:the |u s |us |american |domestic |private |ordinary |average )*";
  var consumerActor = activityActor + consumerSubject;
  var businessActor = activityActor + businessSubject;
  var questionAux = "(?:do|does|did|are|is|were|was|have|has)";
  var activitySpending = "(?:spend(?:s|ing)?|spent|buy(?:s|ing)?|bought|purchas(?:e|es|ed|ing)|pay(?:s|ing)?|paid|shell(?:s|ed|ing)? out|put(?:ting)?(?: their)? money)";
  var businessSpending = "(?:" + activitySpending + "|invest(?:s|ed|ing)?)";
  var activityChange = "(?:more or less|more|less|faster|slower|as much|again)";
  var activityMood = "(?:feel(?:ing)?|faring|doing|hold(?:ing)? up|confident|optimistic|pessimistic|worried|upbeat|downbeat|optimism|confidence|sentiment)";
  var activityHorizon = "(?:the economy|the outlook|the future|the current economy|business conditions|economic conditions|economic prospects|their finances|their prospects|sales|demand|economic growth|the job market)";
  var activityQuestionRules = [
    [new RegExp("^(?:(?:do you have|is there|can i see) (?:any )?(?:data|numbers|indicators) (?:on|for|about) " + consumerActor + "|how " + questionAux + " " + consumerActor + " (?:doing|faring|holding up))$"), "consumer activity choices"],
    [new RegExp("^(?:(?:do you have|is there|can i see) (?:any )?(?:data|numbers|indicators) (?:on|for|about) " + businessActor + "|how " + questionAux + " " + businessActor + " (?:doing|faring|holding up))$"), "business activity choices"],
    [new RegExp("^how " + questionAux + " " + consumerActor + " " + activityMood + "(?: (?:about|on|with) " + activityHorizon + ")?$"), "consumer mood"],
    [new RegExp("^how " + questionAux + " " + businessActor + " " + activityMood + "(?: (?:about|on|with) " + activityHorizon + ")?$"), "business mood"],
    [new RegExp("^" + questionAux + " " + consumerActor + " (?:feel(?:ing)? )?(?:confident|optimistic|pessimistic|worried|upbeat|downbeat)(?: about " + activityHorizon + ")?$"), "consumer mood"],
    [new RegExp("^" + questionAux + " " + businessActor + " (?:feel(?:ing)? )?(?:confident|optimistic|pessimistic|worried|upbeat|downbeat)(?: about " + activityHorizon + ")?$"), "business mood"],
    [new RegExp("^(?:how (?:confident|optimistic|pessimistic|worried|upbeat|downbeat) " + questionAux + "|how is(?: the)? sentiment among) " + consumerActor + "(?: about " + activityHorizon + ")?$"), "consumer mood"],
    [new RegExp("^(?:how (?:confident|optimistic|pessimistic|worried|upbeat|downbeat) " + questionAux + "|how is(?: the)? sentiment among) " + businessActor + "(?: about " + activityHorizon + ")?$"), "business mood"],
    [new RegExp("^what " + questionAux + " " + consumerActor + " (?:expect(?:ing)?|anticipat(?:e|ing)|think(?:ing)? will happen)(?: (?:about|for|in|to) " + activityHorizon + ")?$"), "[consumer_expectations]"],
    [new RegExp("^what " + questionAux + " " + businessActor + " (?:expect(?:ing)?|anticipat(?:e|ing)|think(?:ing)? will happen)(?: (?:about|for|in|to) " + activityHorizon + ")?$"), "[business_outlook]"],
    [new RegExp("^(?:what|where) " + questionAux + " " + consumerActor + " (?:(?:been|mostly|actually) )?(?:buy(?:ing)?|bought|purchas(?:e|ed|ing)|spend(?:ing)?(?: their money)?(?: on)?|spent(?: their money)? on|pay(?:ing)? for|shop(?:ping)? for)(?: (?:the )?most)?$"), "consumer purchases"],
    [new RegExp("^(?:what|where) " + questionAux + " " + businessActor + " (?:(?:been|mostly|actually) )?(?:buy(?:ing)?|bought|purchas(?:e|ed|ing)|spend(?:ing)?(?: their money)?(?: on)?|invest(?:ed|ing)? in|put(?:ting)? their money|pay(?:ing)? for)(?: (?:the )?most)?$"), "business investment choices"],
    [new RegExp("^" + questionAux + " " + consumerActor + " " + activitySpending + " " + activityChange + "$"), "[real_pce]"],
    [new RegExp("^" + questionAux + " " + businessActor + " " + businessSpending + " " + activityChange + "$"), "[real_business]"],
    [new RegExp("^how (?:much|fast) " + questionAux + " " + consumerActor + " sav(?:e|ing)$"), "[personal_saving_rate]"],
    [new RegExp("^" + questionAux + " " + consumerActor + " sav(?:e|ing) (?:more|less)$"), "[personal_saving_rate]"],
    [new RegExp("^how much " + questionAux + " " + consumerActor + " (?:earn(?:ing)?|mak(?:e|ing))$"), "[real_income]", "level"],
    [new RegExp("^what " + questionAux + " " + businessActor + " (?:sell(?:ing)?|ship(?:ping)?|produc(?:e|ing)|mak(?:e|ing)|order(?:ing)?)$"), "business output choices"],
    [new RegExp("^how (?:is|are) (?:the )?(?:activity|production|output|sales|orders) (?:at|among|for) " + businessActor + " (?:doing|looking|holding up|trending)$"), "business output choices"],
    [new RegExp("^(?:how much " + questionAux + " " + businessActor + " (?:produc(?:e|ing)|mak(?:e|ing))|" + questionAux + " " + businessActor + " (?:produc(?:e|ing)|mak(?:e|ing)) (?:more|less))$"), "[industrial_production]"],
    [new RegExp("^(?:how much " + questionAux + " " + businessActor + " sell(?:ing)?|" + questionAux + " " + businessActor + " sell(?:ing)? (?:more|less))$"), "[real_manufacturing_trade_sales]"],
    [new RegExp("^" + questionAux + " " + businessActor + " (?:order(?:ing)?|ship(?:ping)?) (?:more|less)$"), "business output choices"]
  ];
  var spendingAmountQuestion = (actor, spending, nouns) => new RegExp(
    "^(?:(how much(?: money)?|how fast|how quickly|what amount|what dollar amount) " + questionAux + " " + actor + " (?:(?:currently|now|still|typically|been) )?(" + spending + ")|(" + questionAux + ") " + actor + " (?:(?:currently|now|still|typically) )?(" + spending + ") " + activityChange + "|(what (?:is|are)) " + actor + " (?:total |real )?(" + nouns + "))(?: (?:on|for|in|into|toward|towards) (.+))?$"
  );
  var consumerSpendingQuestion = spendingAmountQuestion(consumerActor, activitySpending, "spending|purchases|outlays|expenditures");
  var businessSpendingQuestion = spendingAmountQuestion(businessActor, businessSpending, "spending|purchases|outlays|expenditures|investment|capex");
  var activityQuestionSubject = new RegExp("\\b(?:" + consumerSubject + "|" + businessSubject + ")\\b", "i");
  var activityWindow = new RegExp("\\s+(?:from|between|over|during) " + rangeDate + " (?:to|through|until|and) " + rangeDate + "$", "i");
  var activitySince = new RegExp("\\s+" + openStart + " +" + rangeDate + "(?: +" + onwards + ")?$", "i");
  var chartHelpQuestion = new RegExp("^(?:help(?: with (?:chart genie|(?:the )?charts?|(?:chart )?commands))?|what can (?:chart genie|this tool|you) do|what are (?:my |the )?(?:chart |editing )?options|what (?:do|should) i type|what (?:can|should) i ask(?: it| chart genie)?|how (?:do|can) i (?:get started|use (?:this|chart genie)|make my first chart)|where do i start|help me (?:get started|make my first chart)|i (?:am|m) new(?: here)?|i (?:dont|do not) know (?:how (?:this|chart genie) works|what to (?:ask|type))|(?:what|which) (?:(?:kinds?|types?|sorts?) of )?(?:chart )?(?:edits?|changes?|adjustments?|options?|commands?) (?:(?:can|could|may) (?:i|we) (?:make|use|ask for|do|choose)|are (?:there|available|supported)|do you support)|what (?:else )?(?:can|could) (?:i|we) (?:do|change|edit)|how (?:can|could|do) (?:i|we) (?:edit|customize|modify|change) (?:(?:this|the|my|a|an existing) )?(?:chart|plot|graph))(?: (?:on|to|in|with) (?:(?:this|the|my|a|an existing) )?(?:chart|plot|graph|commands?|data|chart genie))?$");
  var sideAxis = "(?:left|right|primary|secondary)(?:[- ]hand)?(?: (?:y[- ]?axis|vertical axis|value axis|axis|scale))";
  var yAxisName = "(?:" + sideAxis + "|y[- ]?(?:axis|scale)|vertical (?:axis|scale)|value axis|ordinate)";
  var yAxisReference = new RegExp(yAxisName, "i");
  var axisObject = "(?:(?:the|my|this|that) )?(" + yAxisName + ")";
  var axisNumber = "((?:[-+]?\\s*(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?|[-+]?\\.\\d+|(?:minus |negative |positive )?(?:zero|one|two|three|four|five|six|seven|eight|nine|ten))(?:\\s*(?:percent(?:age points?)?|pct|pp|%))?)";
  var lowerAxisLimit = "(?:min(?:imum)?(?: value)?|lower (?:bound|limit|end)|bottom(?: limit)?|starting (?:point|value)|start)";
  var upperAxisLimit = "(?:max(?:imum)?(?: value)?|upper (?:bound|limit|end)|top(?: limit)?|ending (?:point|value)|end)";
  var axisStartVerb = "(?:start|begin|anchor)";
  var axisEndVerb = "(?:end|stop|cap)";
  var yAxisLimitLead = "^(?:" + axisStartVerb + "|" + axisEndVerb + ") " + axisObject;
  var yAxisLimitPrefix = new RegExp(yAxisLimitLead + "(?:( +)(a|at)?)?$", "i");
  var yAxisLimitInput = new RegExp(yAxisLimitLead + " +(?:at|from|on|by) +", "i");
  var axisRule = (pattern, kind) => [new RegExp("^" + pattern + "$", "i"), kind];
  var yAxisRules = [
    axisRule("(?:reset|clear|autoscale|auto[- ]scale|use automatic scaling for|restore automatic scaling (?:on|for)) " + axisObject + "(?: limits| range| bounds)?(?: to (?:auto|automatic|default))?", "auto"),
    axisRule("(?:put|set|change|switch|return) " + axisObject + " (?:back )?to (?:auto|automatic|automatic scaling|default)", "auto"),
    axisRule("(?:(?:set|change|make|let|adjust|zoom|limit|scale|rescale|show|use) )?" + axisObject + "(?: (?:range|limits|bounds))?(?: (?:to )?(?:go|run|span))?(?:(?: (?:to|at))? (?:from|between))? " + axisNumber + " (?:to|through|until|and) " + axisNumber, "range"),
    axisRule("(?:start|begin) " + axisObject + " (?:at|from) " + axisNumber + " and (?:end|stop) (?:at|on) " + axisNumber, "range"),
    axisRule("set " + axisObject + " " + lowerAxisLimit + " (?:to|at) " + axisNumber + " and " + upperAxisLimit + " (?:to|at) " + axisNumber, "range"),
    axisRule(axisStartVerb + " " + axisObject + " (?:at|from|on) " + axisNumber, "min"),
    axisRule(axisEndVerb + " " + axisObject + " (?:at|by|on) " + axisNumber, "max"),
    axisRule("(?:(?:set|make|have|let) )?" + axisObject + " (?:to |should |must )?(?:starts?|begins?) (?:at|from|on) " + axisNumber, "min"),
    axisRule("(?:(?:set|make|have|let) )?" + axisObject + " (?:to |should |must )?(?:ends?|stops?|top out) (?:at|by|on) " + axisNumber, "max"),
    ...[["min", lowerAxisLimit], ["max", upperAxisLimit]].flatMap(([kind, limit]) => [
      axisRule("(?:(?:set|make|change|adjust|move|put) )?" + axisObject + " " + limit + "(?: (?:to|at|of|is|=))? " + axisNumber, kind),
      axisRule("(?:(?:set|make|change|adjust|move|put) )?(?:the )?" + limit + " (?:of|for|on) " + axisObject + "(?: (?:to|at|of|is|=))? " + axisNumber, kind)
    ]),
    axisRule("(?:clip|crop|cut off|truncate) " + axisObject + " below " + axisNumber, "min"),
    axisRule("(?:clip|crop|cut off|truncate) " + axisObject + " above " + axisNumber, "max")
  ];
  var undoChartRequest = new RegExp("^" + politeLead + "(?:undo(?: (?:that|it|(?:the )?last (?:chart )?(?:change|edit|command|action)))?|revert (?:that|(?:the )?last (?:change|edit|command))|restore (?:the )?previous chart|(?:go|take me) back one step)(?: please)?$", "i");
  var curveName = "(?:(?:u\\.?s\\.? )?(?:treasury |government bond |bond )?(?:par )?yield curves?|(?:treasury |treasuries )?(?:term structure of (?:interest rates|yields)|yields by maturity)|(?:treasury |u\\.?s\\.? )curve)";
  var curveLead = new RegExp("^" + politeLead + "(?:(?:show(?: me| us)?|plot(?: me)?|draw|chart|graph|display|give me|pull up|bring up|let me see|compare|i want to see|i'd like to see) )?(?:the )?((?:nominal and real|real and nominal|nominal vs\\.? real|nominal|real|tips|breakeven|inflation[- ]adjusted) )?((?:current|latest|historical|today's) )?" + curveName + "(?: (.+))?$", "i");
  function rateToken(text) {
    return rates.find(([, pattern]) => new RegExp("^(?:" + pattern + ")$", "i").test(text))?.[0];
  }
  var plottedCount = "(?:both|two|three|four|five|six|seven|[1-7])";
  var plottedNoun = "(?:series|charts?|plots?|graphs?|datasets?|indicators?|measures?|(?:lines?|bars?)(?! (?:charts?|plots?|graphs?)(?: |$)))";
  var plottedModifiers = "(?:(?:the|this|these|those|my|our|current|selected|plotted|shown|visible|displayed) )*";
  var plottedScope = "(?:(?:both (?:of )?|all (?:of )?|each |every )?" + plottedModifiers + "(?:" + plottedCount + " )?" + plottedModifiers + plottedNoun + "|them(?: both| all)?|(?:both|all) of them|it|this|that|these|those|everything|(?:the |this )?data|all|both)";
  var scopePattern = new RegExp("^" + plottedScope + "$", "i");
  var plottedChartType = "(?:lines?(?:[ -](?:charts?|plots?|graphs?))?|(?:bars?|columns?)(?:[ -](?:charts?|plots?|graphs?))?)";
  var plottedFormatLead = "(?:(?:can|could|would|should) we )?(?:show|plot|replot|make|set|switch|change|convert|turn|format|reformat|adjust|modify|draw|display|use|apply|put|render|keep|i want|i'd like|i would like|let's (?:make|plot|switch|change))";
  var formatSubject = plottedFormatLead + " (?:(?:the )?(?:rates?|frequency|chart type|format|style) (?:of|for) )?(" + plottedScope + ")";
  var formatScope = new RegExp("^" + formatSubject + " (.+)$", "i");
  var formatPrefix = new RegExp("^(" + politeLead + formatSubject + ")(?= |$)(.*)$", "i");
  var formatFirst = new RegExp("^" + plottedFormatLead + " (.+?) (?:for|on|across|to) (" + plottedScope + ")$", "i");
  var passiveFormat = new RegExp("^(" + plottedScope + ") (?:(?:should|must|can) be )?(.+)$", "i");
  var chartFormat = new RegExp("^" + plottedFormatLead + " ((?:(?:to|as|into|in) )?.+)$", "i");
  var plottedRelativeLead = "^(?:(?:to be|to|as) )?(?:relative to|less|minus|compared with|compared to) (?:their own |their |its own |its |the )?";
  var plottedRelativeAverage = new RegExp(plottedRelativeLead + averageReference + "$", "i");
  var plottedRelativeTrailing = new RegExp(plottedRelativeLead + "(\\d+)[ -]year trailing (?:average|mean)$", "i");
  var customPlottedAverage = new RegExp(plottedRelativeLead + "(?:from |between )?" + rangeDate + "(?: +" + rangeConnector + " +| *[\u2013\u2014-] *)" + rangeDate + " (?:averages?|means?)$", "i");
  var chartTypeOnly = new RegExp("^(?:an? |the )?(" + plottedChartType + ")$", "i");
  var rateAndType = new RegExp("^(.+?) (?:(?:as|in|using|with) )?(?:an? |the )?(" + plottedChartType + ")$", "i");
  function seriesQuery(text = "") {
    if (treasuryBreakeven.test(text) && treasuryBreakevenHorizon(text)) return { name: text };
    let name = text.replace(/^(?:the|teh|hte|thhe|tge|thw|tne)\s+/i, "").replace(/\s+series$/i, "");
    const suffixPattern = new RegExp("^(.+?)\\s+(?:(?:in|as|at|on) )?\\(?" + ratePhrase + "\\)?(?: terms| basis| rates)?$", "i");
    const chosen = /* @__PURE__ */ new Set();
    const prefix = name.match(new RegExp("^" + ratePhrase + "\\s+(.+)$", "i"));
    if (prefix) {
      chosen.add(rateToken(prefix[1]));
      name = prefix[2];
    }
    let suffix;
    while (suffix = name.match(suffixPattern)) {
      chosen.add(rateToken(suffix[2]));
      name = suffix[1];
    }
    return { name, ...chosen.size ? { rate: chosen.values().next().value } : {}, ...chosen.size > 1 ? { conflictingRates: true } : {} };
  }
  var cumulativeAddition = new RegExp("^" + politeLead + additiveRequest.source.slice(1) + "\\s+", "i");
  function eventPeriod(text) {
    const isoDay = text.match(/^(\d{4}-\d{2})-(\d{2})$/);
    const namedDay = text.match(/^([a-z]+) (\d{1,2})(?:st|nd|rd|th)?,? (\d{4})$/i);
    const date = isoDay ? isoDay[1] : namedDay ? namedDay[1] + " " + namedDay[3] : text;
    const period = bounds([date, date]);
    if (!period) return null;
    const day = isoDay ? Number(isoDay[2]) : namedDay ? Number(namedDay[2]) : null;
    if (day !== null) {
      const year = Number(period[0].slice(0, 4)), month = Number(period[0].slice(5));
      if (day < 1 || day > new Date(Date.UTC(year, month, 0)).getUTCDate()) return null;
    }
    return period;
  }
  function bounds([start, end]) {
    if (/^\d{2}$/.test(start)) start = String(Number(start) + (Number(start) >= 50 ? 1900 : 2e3));
    if (/^\d{2}$/.test(end)) {
      const year = start.match(/\d{4}/)?.[0];
      if (!year) return null;
      const first2 = Number(year);
      let last2 = Math.floor(first2 / 100) * 100 + Number(end);
      if (last2 < first2) last2 += 100;
      end = String(last2);
    }
    const parseDate = (text, last2) => {
      if (/^\d{4}(?:-(?:0[1-9]|1[0-2]))?$/.test(text)) return text;
      const quarter = text.match(/^(\d{4})[ -]?q([1-4])$|^q([1-4]) (\d{4})$/i);
      if (quarter) {
        const year = quarter[1] || quarter[4], month = Number(quarter[2] || quarter[3]) * 3 - (last2 ? 0 : 2);
        return year + "-" + String(month).padStart(2, "0");
      }
      const named = text.match(/^([a-z]+) (\d{4})$/i);
      if (!named) return null;
      const word = named[1].toLowerCase();
      const index = monthNames.findIndex((name) => {
        const month = name.toLowerCase();
        return month === word || month.slice(0, 3) === word || month === "september" && word === "sept";
      });
      return index < 0 ? null : named[2] + "-" + String(index + 1).padStart(2, "0");
    };
    start = parseDate(start, false);
    end = parseDate(end, true);
    if (!start || !end) return null;
    const first = start.length === 4 ? start + "-01" : start;
    const last = end.length === 4 ? end + "-12" : end;
    return first <= last ? [first, last] : null;
  }
  var mean = (values) => values.reduce((sum, v) => sum + v, 0) / values.length;
  function quantile(values, fraction) {
    const sorted = [...values].sort((a, b) => a - b);
    const position = (sorted.length - 1) * fraction, index = Math.floor(position);
    return sorted[index] + (position - index) * (sorted[Math.min(index + 1, sorted.length - 1)] - sorted[index]);
  }
  var median = (values) => quantile(values, 0.5);
  function residualize(values, controls) {
    const indices=[];
    for (let i=0;i<values.length;i++) {
      if (Number.isFinite(values[i]) && controls.every(column=>Number.isFinite(column[i]))) indices.push(i);
    }
    const observations=indices.length;
    if (observations<3) return {error:"Too few observations overlap across the outcome and controls in the displayed period."};
    const dot=(a,b)=>a.reduce((sum,value,i)=>sum+value*b[i],0);
    const center=column=>{
      const sample=indices.map(i=>column[i]);
      const mean=sample.reduce((sum,value)=>sum+value,0)/observations;
      return {mean,values:sample.map(value=>value-mean)};
    };
    const subtractProjection=(column,basis)=>{
      const weight=dot(column,basis);
      for (let i=0;i<observations;i++) column[i]-=weight*basis[i];
    };
    // An orthonormal basis avoids inverting the cross-product matrix. Normalize
    // the controls first and reorthogonalize to handle differently scaled series.
    const basis=[];
    for (const control of controls) {
      const {values:column}=center(control);
      const scale=Math.sqrt(dot(column,column));
      if (!scale) continue;
      const vector=column.map(value=>value/scale);
      for (const existing of basis) subtractProjection(vector,existing);
      for (const existing of basis) subtractProjection(vector,existing);
      const norm=Math.sqrt(dot(vector,vector));
      if (norm<=1e-10) continue;
      basis.push(vector.map(value=>value/norm));
      if (basis.length+1>=observations) return {error:"Too few overlapping observations for these controls. Extend the date range or use fewer controls."};
    }
    if (!basis.length) return {error:"The controls do not vary in the overlapping sample."};
    const {mean,values:residuals}=center(values);
    for (const vector of basis) subtractProjection(residuals,vector);
    const output=values.map(()=>null);
    indices.forEach((index,i)=>{output[index]=mean+residuals[i];});
    return {values:output,observations,mean,rank:basis.length};
  }
  function statistic(kind, values, other = [], percentile) {
    const paired = kind === "correlation" || kind === "covariance";
    const indices = values.flatMap((v, i) => Number.isFinite(v) && (!paired || Number.isFinite(other[i])) ? [i] : []);
    const a = indices.map((i) => values[i]), n = a.length;
    if (!n || n < 2 && ["standard deviation", "std dev", "variance", "correlation", "covariance"].includes(kind)) return { value: null, indices };
    const avg = mean(a);
    const variance = a.reduce((sum, v) => sum + (v - avg) ** 2, 0);
    let value;
    switch (kind) {
      case "correlation":
      case "covariance": {
        const b = indices.map((i) => other[i]), bMean = mean(b);
        const bVar = b.reduce((sum, v) => sum + (v - bMean) ** 2, 0);
        const cross = a.reduce((sum, v, i) => sum + (v - avg) * (b[i] - bMean), 0);
        value = kind === "covariance" ? cross / (n - 1) : variance && bVar ? Math.max(-1, Math.min(1, cross / Math.sqrt(variance * bVar))) : null;
        break;
      }
      case "standard deviation":
      case "std dev":
        value = Math.sqrt(variance / (n - 1));
        break;
      case "variance":
        value = variance / (n - 1);
        break;
      case "percentile":
        value = quantile(a, percentile / 100);
        break;
      case "interquartile range":
        value = quantile(a, 0.75) - quantile(a, 0.25);
        break;
      case "median":
        value = median(a);
        break;
      case "minimum":
        value = Math.min(...a);
        break;
      case "maximum":
        value = Math.max(...a);
        break;
      case "count":
        value = n;
        break;
      default:
        value = avg;
    }
    return { value, indices };
  }
  function fitTrend(values, type) {
    const degree = type === "cubic" ? 3 : type === "quadratic" ? 2 : 1;
    const logY = type === "exponential" || type === "power";
    const logX = type === "logarithmic" || type === "power";
    const points = values.flatMap((v, i) => Number.isFinite(v) ? [{ i, v }] : []);
    if (points.length <= degree || logY && points.some((p) => p.v <= 0)) return null;
    const first = points[0].i, last = points.at(-1).i;
    const rawX = (i) => logX ? Math.log(i - first + 1) : i - first;
    const x = (i) => 2 * rawX(i) / rawX(last) - 1;
    const bases = [];
    const y = points.map((p) => logY ? Math.log(p.v) : p.v);
    const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);
    for (let order = 0; order <= degree; order++) {
      let basis = (i) => x(i) ** order;
      let column = points.map((p) => basis(p.i));
      for (const previous of bases) {
        const projection = dot(column, previous.column), current = basis;
        basis = (i) => current(i) - projection * previous.basis(i);
        column = points.map((p) => basis(p.i));
      }
      const length = Math.sqrt(dot(column, column));
      if (length < 1e-10) return null;
      const unscaled = basis;
      bases.push({ basis: (i) => unscaled(i) / length, column: column.map((v) => v / length) });
    }
    const coefficients = bases.map((base) => dot(base.column, y));
    return values.map((_, i) => {
      if (i < first || i > last) return null;
      const fitted = bases.reduce((sum, base, j) => sum + base.basis(i) * coefficients[j], 0);
      const value = logY ? Math.exp(fitted) : fitted;
      return Number.isFinite(value) ? value : null;
    });
  }
  function hpFilter(values, lambda, cycle) {
    const start = values.findIndex(Number.isFinite), end = values.findLastIndex(Number.isFinite);
    if (start < 0 || values.filter(Number.isFinite).length < 3) return [];
    const y = values.slice(start, end + 1), n = y.length;
    const diagonal = y.map((v) => Number.isFinite(v) ? 1 : 0);
    const lower1 = Array(n).fill(0), lower2 = Array(n).fill(0);
    for (let i = 0; i < n - 2; i++) {
      diagonal[i] += lambda;
      diagonal[i + 1] += 4 * lambda;
      diagonal[i + 2] += lambda;
      lower1[i + 1] -= 2 * lambda;
      lower1[i + 2] -= 2 * lambda;
      lower2[i + 2] += lambda;
    }
    const d = [], a = [], b = [], trend = [];
    for (let i = 0; i < n; i++) {
      b[i] = i > 1 ? lower2[i] / d[i - 2] : 0;
      a[i] = i > 0 ? (lower1[i] - (i > 1 ? b[i] * a[i - 1] : 0)) / d[i - 1] : 0;
      d[i] = Math.sqrt(diagonal[i] - a[i] ** 2 - b[i] ** 2);
      trend[i] = ((Number.isFinite(y[i]) ? y[i] : 0) - (i > 0 ? a[i] * trend[i - 1] : 0) - (i > 1 ? b[i] * trend[i - 2] : 0)) / d[i];
    }
    for (let i = n - 1; i >= 0; i--) {
      trend[i] = (trend[i] - (i + 1 < n ? a[i + 1] * trend[i + 1] : 0) - (i + 2 < n ? b[i + 2] * trend[i + 2] : 0)) / d[i];
    }
    return values.map((v, i) => Number.isFinite(v) ? cycle ? v - trend[i - start] : trend[i - start] : null);
  }
  function trailingAverage(values, length, cycle) {
    const first = values.findIndex(Number.isFinite);
    let sum = 0, count = 0;
    return values.map((value, i) => {
      if (Number.isFinite(value)) {
        sum += value;
        count++;
      }
      const expired = values[i - length];
      if (Number.isFinite(expired)) {
        sum -= expired;
        count--;
      }
      return i - first >= length - 1 && count >= 2 && Number.isFinite(value) ? cycle ? value - sum / count : sum / count : null;
    });
  }
  function symmetricFilter(values, weights) {
    const radius = (weights.length - 1) / 2;
    return values.map((_, i) => {
      if (i < radius || i + radius >= values.length) return null;
      let total = 0;
      for (let j = 0; j < weights.length; j++) {
        const value = values[i - radius + j];
        if (!Number.isFinite(value)) return null;
        total += weights[j] * value;
      }
      return total;
    });
  }
  function filterWeights(kind, window, quarterly, sampleLength) {
    let radius, weight;
    if (kind === "bandpass") {
      const scale = quarterly ? 1 : 3;
      radius = 12 * scale;
      const low = 2 * Math.PI / (32 * scale), high = 2 * Math.PI / (6 * scale);
      weight = (k) => k === 0 ? (high - low) / Math.PI : (Math.sin(high * k) - Math.sin(low * k)) / (Math.PI * k);
    } else if (kind === "gaussian") {
      radius = Math.ceil(window * 3);
      weight = (k) => Math.exp(-0.5 * (k / window) ** 2);
    } else {
      radius = Math.floor(window / 2);
      weight = (k) => window % 2 === 0 && Math.abs(k) === radius ? 0.5 : 1;
    }
    if (2 * radius + 1 > sampleLength) return [];
    const weights = Array.from({ length: 2 * radius + 1 }, (_, i) => weight(i - radius));
    const sum = weights.reduce((total, value) => total + value, 0);
    return weights.map((value) => kind === "bandpass" ? value - sum / weights.length : value / sum);
  }
  function transform(command, values, sample, other, dates) {
    const { kind, trend, window } = command;
    if (kind === "reference") return values.map(() => command.level);
    if (kind === "alternateRate") return values;
    if (["centered", "gaussian", "bandpass"].includes(kind)) {
      const weights = filterWeights(kind, window, command.quarterly, sample.length);
      return weights.length ? symmetricFilter(sample, weights) : [];
    }
    if (kind === "hpCycle" || kind === "hpTrend")
      return hpFilter(sample, command.lambda ?? (command.quarterly ? 1600 : 129600), kind === "hpCycle");
    if (["trailingCycle", "trailingTrend", "relativeTrailing"].includes(kind))
      return trailingAverage(sample, command.years * (command.quarterly ? 4 : 12), kind !== "trailingTrend");
    const baseline = sample.filter(Number.isFinite);
    if (kind === "benchmark" || kind === "relative") {
      if (!baseline.length) return [];
      const level = mean(baseline);
      return kind === "benchmark" ? values.map(() => level) : values.map((v) => Number.isFinite(v) ? v - level : null);
    }
    if (kind === "trend" || kind === "detrend") {
      const fitted = fitTrend(sample, trend);
      if (!fitted) return [];
      return kind === "trend" ? fitted : values.map((v, i) => Number.isFinite(v) && Number.isFinite(fitted[i]) ? v - fitted[i] : null);
    }
    if (kind === "rebase") {
      const i = dates.findIndex((date, index) => (!command.base || date.startsWith(command.base)) && Number.isFinite(sample[index]));
      const base = values[i];
      return Number.isFinite(base) && base !== 0 ? values.map((v) => Number.isFinite(v) ? 100 * v / base : null) : [];
    }
    const avg = kind === "standardize" ? mean(baseline) : 0;
    const sd = kind === "standardize" ? statistic("standard deviation", sample).value : null;
    let smooth = null;
    return sample.map((v, i) => {
      if (!Number.isFinite(v)) {
        smooth = null;
        return null;
      }
      const b = other?.[i];
      switch (kind) {
        case "log":
          return v > 0 ? Math.log(v) : null;
        case "standardize":
          return sd ? (v - avg) / sd : null;
        case "difference":
          return Number.isFinite(sample[i - 1]) ? v - sample[i - 1] : null;
        case "multiply":
          return Number.isFinite(b) ? v * b : null;
        case "divide":
          return Number.isFinite(b) && b !== 0 ? v / b : null;
        case "add":
          return Number.isFinite(b) ? v + b : null;
        case "subtract":
          return Number.isFinite(b) ? v - b : null;
        case "ema": {
          const alpha = 2 / (window + 1);
          smooth = smooth === null ? v : alpha * v + (1 - alpha) * smooth;
          return smooth;
        }
        default: {
          const recent = sample.slice(Math.max(0, i - window + 1), i + 1);
          return recent.length === window && recent.every(Number.isFinite) ? kind === "rollingMedian" ? median(recent) : mean(recent) : null;
        }
      }
    });
  }
  function anchoredPath(levels, monthly2, baseIndex, growth) {
    if (baseIndex < 0) return [];
    const base = levels?.[baseIndex];
    if (levels) {
      if (!Number.isFinite(base) || base === 0 || (growth && base < 0)) return [];
      return levels.map((value, i) => {
        if ((growth && i < baseIndex) || !Number.isFinite(value)) return null;
        if (!growth && value === 0) return 0;
        return (value / base - (growth ? 1 : 0)) * 100;
      });
    }
    const valid = (change) => Number.isFinite(change) && change > -100;
    if (!monthly2 || ![monthly2[baseIndex], monthly2[baseIndex + 1]].some(valid)) return [];
    const result = monthly2.map(() => null);
    result[baseIndex] = growth ? 0 : 100;
    let multiplier = 1;
    for (let i = baseIndex + 1; i < monthly2.length && valid(monthly2[i]); i++) {
      multiplier *= 1 + monthly2[i] / 100;
      if (!Number.isFinite(multiplier)) break;
      result[i] = (multiplier - (growth ? 1 : 0)) * 100;
    }
    if (!growth) {
      multiplier = 1;
      for (let i = baseIndex; i > 0 && valid(monthly2[i]); i--) {
        multiplier /= 1 + monthly2[i] / 100;
        if (!Number.isFinite(multiplier)) break;
        result[i - 1] = multiplier * 100;
      }
    }
    return result;
  }
  var pceNames = {
    "food": 73,
    "groceries": 73,
    "food at home": 73,
    "food and energy": 370,
    "energy": 371,
    "gasoline": 115,
    "gas": 115,
    "finance": 252,
    "financial services": 252,
    "financial services and insurance": 252,
    "health care": 172,
    "healthcare": 172,
    "health": 172,
    "rent": 154,
    "shelter": 153,
    "used cars": 12,
    "used vehicles": 12,
    "goods": 2,
    "goods spending": 2,
    "durables": 3,
    "durable goods": 3,
    "nondurables": 72,
    "non durables": 72,
    "non durable goods": 72,
    "services": 150,
    "all services": 150,
    "all goods": 2,
    "utilities": 165,
    "energy services": 169,
    "energy goods": 113,
    "nonprofits": 342,
    "nonprofit institutions": 342,
    "npish": 342,
    "npishs": 342,
    "restaurants": 234,
    "hospitality": 234,
    "pce less food": 372,
    "pce less energy": 373,
    "pce less food and energy": 374,
    "core pce": 374,
    "core goods": 375,
    "core services": 376,
    "services ex energy": 376,
    "market based core pce": 402
  };
  var pceQualifiedAliases = {
    "supercore": "Core services excluding housing",
    "nonhousing services": "Core services excluding housing",
    "non housing services": "Core services excluding housing",
    "services excluding housing and energy": "Core services excluding housing",
    "core services excluding housing": "Core services excluding housing",
    "core services ex housing": "Core services excluding housing",
    "services excluding housing": "Services excluding housing",
    "services ex housing": "Services excluding housing"
  };
  function pceCategoryKey(text) {
    return text.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/['’]/g, "").replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim().replace(/^the /, "").replace(/ (?:inflation|price index|prices|spending)$/, "");
  }
  function pceCategoryLookup(rows) {
    const exact = /* @__PURE__ */ new Map(), alias = /* @__PURE__ */ new Map(), byLine = new Map(rows.map((row) => [row.detail_line, row]));
    const add = (dict, key, row) => {
      if (!dict.has(key)) dict.set(key, []);
      if (!dict.get(key).includes(row)) dict.get(key).push(row);
    };
    for (const row of rows) {
      const label = pceCategoryKey(row.detail_label);
      add(exact, label, row);
      if (label.startsWith("less ")) add(alias, label.slice(5), row);
      const parent = byLine.get(row.detail_ancestors.at(-1));
      if (parent) {
        const parentLabel = pceCategoryKey(parent.detail_label);
        add(exact, parentLabel + " " + label, row);
        add(exact, label + " under " + parentLabel, row);
      }
      for (const name of row.aliases || []) add(alias, pceCategoryKey(name), row);
    }
    for (const [name, line] of Object.entries(pceNames)) {
      if (byLine.has(line) && !exact.has(name)) exact.set(name, [byLine.get(line)]);
    }
    for (const [name, detail_label] of Object.entries(pceQualifiedAliases)) {
      const detail_line = detail_label.startsWith("Core") ? -2 : -1;
      exact.set(name, [{ id: "pce_extra_" + detail_line, detail_label, detail_line, detail_ancestors: [] }]);
    }
    const search = createSeriesLookup(rows.map((row) => ({ item: { id: row.id }, keys: [pceCategoryKey(row.detail_label)] })), /* @__PURE__ */ new Map(), /* @__PURE__ */ new Map());
    const byId = new Map(rows.map((row) => [row.id, row]));
    function exactMatch(text) {
      const key = pceCategoryKey(text);
      const line = key.match(/^(?:bea line|pce detail (?:price|nominal)) (\d+)$/)?.[1];
      if (line && byLine.has(+line)) return [byLine.get(+line)];
      const short = key.replace(/^pce /, "").replace(/ pce$/, "");
      return exact.get(key) || exact.get(short) || alias.get(key) || alias.get(short);
    }
    return (text) => {
      const whole = exactMatch(text);
      if (whole) return [{ text, rows: whole }];
      const delimiters = [...text.matchAll(/\s*,\s*(?:and )?|\s+(?:and|plus|as well as)\s+|\s*&\s*/gi)];
      const startOf = [0, ...delimiters.map((match) => match.index + match[0].length)];
      const endOf = [...delimiters.map((match) => match.index), text.length];
      const memo = /* @__PURE__ */ new Map();
      function split(start) {
        if (start === startOf.length) return [];
        if (memo.has(start)) return memo.get(start);
        for (let end = endOf.length - 1; end >= start; end--) {
          const part = text.slice(startOf[start], endOf[end]), rows2 = exactMatch(part);
          if (!rows2) continue;
          const rest = split(end + 1);
          if (rest) {
            const result = [{ text: part, rows: rows2 }, ...rest];
            memo.set(start, result);
            return result;
          }
        }
        memo.set(start, null);
        return null;
      }
      return split(0) || startOf.map((start, i) => text.slice(start, endOf[i])).map((text2) => {
        const key = pceCategoryKey(text2).replace(/^pce /, "");
        return { text: text2, rows: (search.candidates(key).ids || []).map((id) => byId.get(id)) };
      });
    };
  }
  function pceExclusionPlan(rows, requested, basis, forceComponents = false) {
    const map = new Map(rows.map((row) => [row.detail_line, row]));
    const main = rows.filter((row) => row.detail_line > 1 && row.detail_line < 369);
    const ancestors = new Set(main.flatMap((row) => row.detail_ancestors));
    const leaves = main.filter((row) => !ancestors.has(row.detail_line));
    const include = (line) => new Set(leaves.filter((row) => row.detail_line === line || row.detail_ancestors.includes(line)).map((row) => row.detail_line));
    const all = new Set(leaves.map((row) => row.detail_line));
    const union = (...sets) => new Set(sets.flatMap((set) => [...set]));
    const except = (a, b) => new Set([...a].filter((x) => !b.has(x)));
    const energy = union(include(113), include(169)), food = include(73), noncore = union(food, energy);
    const goods = include(2), services = include(150), core = except(all, noncore);
    const coverage = new Map([
      [1, all],
      [370, noncore],
      [371, energy],
      [372, except(all, food)],
      [373, except(all, energy)],
      [374, core],
      [375, except(goods, noncore)],
      [376, except(services, energy)],
      [-1, except(services, include(153))],
      [-2, except(services, union(energy, include(153)))],
      ...main.map((row) => [row.detail_line, include(row.detail_line)])
    ]);
    const base = { headline: 1, core: 374, market: 377, marketCore: 402 }[basis];
    const distinct = [...new Set(requested)];
    if (distinct.includes(1) || distinct.includes(base)) return { error: "That exclusion would remove the entire PCE basket." };
    const isMarket = (line) => line >= 377;
    const supplemental = distinct.filter((line) => !coverage.has(line));
    if (isMarket(base) && distinct.some((line) => !isMarket(line))) {
      const translated = /* @__PURE__ */ new Map([
        [73, 380],
        [113, 382],
        [150, 384],
        [153, 385],
        [165, 386],
        [172, 387],
        [190, 388],
        [209, 389],
        [234, 390],
        [252, 391],
        [280, 392],
        [370, 399],
        [372, 400],
        [373, 401],
        [374, 402]
      ]);
      if (distinct.some((line) => !isMarket(line) && !translated.has(line)))
        return { error: "Choose a category published within market-based PCE." };
      return pceExclusionPlan(rows, distinct.map((line) => translated.get(line) || line), basis);
    }
    if (supplemental.length) {
      if ([374, 402].includes(base) && supplemental.some((line) => [369, 384, 386, 400, 401].includes(line)))
        return { error: "This supplemental group overlaps categories already outside core PCE. Choose its more specific BEA components." };
      if (supplemental.includes(369) && distinct.length > 1)
        return { error: "The BEA control group cuts across spending categories. Exclude it on its own." };
      let standard = [];
      if (supplemental.length !== distinct.length) {
        const footprints = {
          377: 1,
          378: 4,
          379: 3,
          380: 73,
          381: 104,
          382: 113,
          383: 120,
          384: 151,
          385: 153,
          386: 165,
          387: 172,
          388: 190,
          389: 209,
          390: 234,
          391: 252,
          392: 280,
          393: 280,
          394: 280,
          395: 280,
          396: 280,
          397: 280,
          398: 280,
          399: 370,
          400: 372,
          401: 373,
          402: 374
        };
        const footprint = (line) => coverage.get(footprints[line]) || all;
        const known = distinct.filter((line) => coverage.has(line));
        const wanted2 = union(...known.map((line) => coverage.get(line)));
        const removed = supplemental.filter((line) => [...footprint(line)].every((leaf) => wanted2.has(leaf)));
        if (removed.length === supplemental.length) return pceExclusionPlan(rows, known, basis);
        const still = supplemental.filter((line) => !removed.includes(line));
        if (still.some((line) => [...footprint(line)].some((leaf) => wanted2.has(leaf))))
          return { error: "Some standard and market-based PCE categories partially overlap. Choose disjoint categories." };
        supplemental.splice(0, supplemental.length, ...still);
        const standardPlan = pceExclusionPlan(rows, known, basis, true);
        if (standardPlan.error && !standardPlan.error.includes("already excludes")) return standardPlan;
        standard = standardPlan.components || [];
      }
      if (basis === "marketCore" && supplemental.includes(377))
        return { error: "That exclusion would remove the entire PCE basket." };
      if (isMarket(base) && supplemental.includes(369))
        return { error: "These supplemental and standard groups may overlap. Exclude the supplemental group on its own." };
      const replacements = [374, 402].includes(base) ? supplemental.filter((line) => ![380, 382, 399].includes(line)).map((line) => line === 377 ? 402 : line) : supplemental;
      if (!replacements.length && !standard.length) return { error: "Core PCE already excludes the requested categories." };
      if (basis === "market" && replacements.length === 1) {
        if (replacements[0] === 380) return { official: 400 };
        if (replacements[0] === 399) return { official: 402 };
        if (replacements[0] === 402) return { official: 399 };
      }
      const marketParents = /* @__PURE__ */ new Map([
        [377, replacements.filter((x) => x !== 377)],
        [384, [385, 386, 387, 388, 389, 390, 391, 392, 393, 394, 395, 396, 397, 398]],
        [392, [393, 394, 395, 396, 397, 398]],
        [399, [380, 382]]
      ]);
      const selected = [...new Set(replacements)].filter((line) => !replacements.some((parent) => marketParents.get(parent)?.includes(line)));
      if (selected.length > 1 && selected.some((line) => line >= 399))
        return { error: "These market-based aggregates overlap. Choose disjoint market-based categories." };
      return { base, components: [...standard, ...selected.map((line) => ({ line, sign: 1 }))] };
    }
    const available = basis === "core" ? core : all;
    const remaining = except(available, union(...distinct.map((line) => coverage.get(line) || /* @__PURE__ */ new Set())));
    if (remaining.size === available.size) return { error: "Core PCE already excludes the requested categories." };
    if (!remaining.size) return { error: "That exclusion would remove the entire PCE basket." };
    const same = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));
    const official = [2, 150, 370, 371, 372, 373, 374, 375, 376, ...main.filter((row) => row.detail_kind === "price" && ![row.detail_line, ...row.detail_ancestors].some((i) => /^Less:/i.test(map.get(i)?.detail_label || ""))).map((row) => row.detail_line)].find((line) => same(coverage.get(line), remaining));
    if (official && !forceComponents) return { official };
    const price = (row) => row.detail_kind === "price" || row.price_available;
    const choices = [...coverage].filter(([line]) => line > 1 && price(map.get(line) || {})).sort(([a, x], [b, y]) => y.size - x.size || Number(distinct.includes(b)) - Number(distinct.includes(a)) || a - b);
    const wanted = except(available, remaining), components = [];
    for (const [line, covered] of choices) {
      if (!covered.size || ![...covered].every((x) => wanted.has(x))) continue;
      const row = map.get(line), signed = [line, ...row.detail_ancestors].some((i) => /^Less:/i.test(map.get(i)?.detail_label || ""));
      components.push({ line, sign: signed ? -1 : 1 });
      for (const leaf of covered) wanted.delete(leaf);
      if (!wanted.size) return { base, components };
    }
    return { error: "BEA does not provide enough prices to calculate that exclusion." };
  }
  function pceExclusionRates(basePrice, baseSpending, components, rate, quarterly = false) {
    const steps = { monthly: [1, 1], annualized: [1, 12], three: quarterly ? [1, 4] : [3, 4], six: quarterly ? [2, 2] : [6, 2], year: quarterly ? [4, 1] : [12, 1] };
    const basis = steps[rate];
    if (!basis) return [];
    const [lag, power] = basis;
    const validPrice = (value) => Number.isFinite(value) && value > 0;
    const links = basePrice.map((price, i) => {
      if (!i || !validPrice(price) || !validPrice(basePrice[i - 1]) || !validPrice(baseSpending[i]) || !validPrice(baseSpending[i - 1])) return null;
      let excludedShare = 0, excludedChange = 0;
      for (const [prices, spending, sign = 1] of components) {
        if (!validPrice(prices[i]) || !validPrice(prices[i - 1]) || !Number.isFinite(spending[i]) || !Number.isFinite(spending[i - 1])) return null;
        const share = sign * (spending[i] / baseSpending[i] + spending[i - 1] / baseSpending[i - 1]) / 2;
        excludedShare += share;
        excludedChange += share * Math.log(prices[i] / prices[i - 1]);
      }
      if (excludedShare >= 1) return null;
      return (Math.log(price / basePrice[i - 1]) - excludedChange) / (1 - excludedShare);
    });
    return links.map((value, i) => {
      const window = links.slice(Math.max(0, i - lag + 1), i + 1);
      if (window.length !== lag || window.some((link) => link === null)) return null;
      return 100 * Math.expm1(power * window.reduce((total, link) => total + link, 0));
    });
  }
  return __toCommonJS(renderer_helpers_exports);
})();
