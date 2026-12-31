(function(root){
  "use strict";
  const axis="(?:(?:primary|first|secondary|second|right) y|x|y|horizontal|vertical)(?:[ -]?axis)?";
  function slot(name){
    return /^(?:secondary|second|right)/i.test(name)?"secondY":/^(?:x|horizontal)/i.test(name)?"x":"y";
  }
  const change=new RegExp("^(?:change|switch|set|swap|replace|alter|update|make|move) (?:what(?:'s| is) on |the (?:variable|series) on )?(?:the )?("+axis+") (?:to |with |for |= ?)?(.+)$","i");
  const put=new RegExp("^(?:(?:put|place|use|move|plot|set|make|take|show|try) )?(.+?) (?:on|onto|along|as|for) (?:my |the )?("+axis+")$","i");
  const assign=new RegExp("^("+axis+")\\s*[:=]\\s*(.+)$","i");
  const unspecified=new RegExp("^(?:change|replace|set|choose|switch) (?:the )?("+axis+")$","i");
  const which=new RegExp("^(?:what(?:'s| is)(?: plotted| shown)? on|what (?:variable|series) is on|which (?:variable|series) is on|identify|tell me what(?:'s| is) on) (?:the )?("+axis+")$","i");
  const dotMarks="(?:(?:scatter(?:[- ]?plot)?|data) )?(?:dots?|dost|points?|markers?)";
  const dotColor="(?:(?:the )?(?:"+dotMarks+"(?: colou?rs?)?|colou?rs? of (?:the )?"+dotMarks+"))";
  const strength="(slightly|somewhat|a bit|a little|much|even)";
  const colorStrength="(?:"+strength+" )?";
  const lightenDots=new RegExp("^(lighten|lighen|brighten|darken|draken) "+dotColor+"(?: "+strength+")?$","i");
  const makeDots=new RegExp("^(?:make|render) "+dotColor+" "+colorStrength+"(lighter|darker|brighter)$","i");
  const changeDots=new RegExp("^(?:change|set|switch) "+dotColor+" to (?:a )?"+colorStrength+"(lighter|darker|brighter)(?: colou?r| shade)?$","i");
  const useDotColor=new RegExp("^(?:use|apply) (?:a )?"+colorStrength+"(lighter|darker|brighter) (?:colou?r|shade) (?:for|on) "+dotColor+"$","i");
  function parseDotColor(text){
    const verb=lightenDots.exec(text);
    const match=verb || makeDots.exec(text) || changeDots.exec(text) || useDotColor.exec(text);
    if(!match)return null;
    const [tone,strength]=verb ? [match[1],match[2]] : [match[2],match[1]];
    const direction=/^(?:dark|drak)/i.test(tone) ? "darker" : "lighter";
    return {action:"scatterDotColor",direction,shade:[strength?.toLowerCase(),direction].filter(Boolean).join(" ")};
  }
  function parse(input){
    const text=input.trim().replace(/[’]/g,"'").replace(/^(?:(?:could|can|would) (?:you|u) (?:please )?|please |pls |now |then )+/i,"")
      .replace(/[?!.]+$/,"").replace(/\s+(?:(?:on|to) (?:this|the|my) (?:scatter(?: ?plot)?|chart|plot)|please|pls)$/i,"").trim();
    if(/^(?:add a linear fit|show a linear regression|add the regression line|show regression line)$/i.test(text))return {action:"scatterRegression",regression:true,regressionDegree:1};
    if(/^(?:make|set|change|move) (?:the )?target\b/i.test(text))return null;
    const dots=parseDotColor(text);
    if(dots)return dots;
    const toggle=/^(?:switch|set|change|turn) (.+?) (?:to )?(on|off)$/i.exec(text);
    const line=/^(?:(add|show|draw|overlay|plot|include|insert|put in|put|give me|display|turn on|hide|remove|drop|delete|turn off|take out) )?(?:(?:a|an|the) )?(?:45[ -]?(?:degree|deg|°)s?(?:[ -](?:reference|equality))?(?: line)?|(?:y\s*=\s*x|1\s*:\s*1|one.to.one|identity|equality|equivalence|parity|line of (?:equality|equivalence)|slope.one)(?: (?:reference )?line)?)(?: (on|off))?$/i.exec(toggle ? toggle[1]+" "+toggle[2] : text);
    if(line)return {action:"scatterEquality",enabled:!(/^(hide|remove|drop|delete|turn off|take out)$/i.test(line[1])||line[2]?.toLowerCase()==="off")};
    if (/^(?:swap|switch|reverse) (?:the )?(?:(?:x|y|horizontal|vertical)(?:[ -]ax(?:is|es))? (?:and|with|for) (?:the )?(?:x|y|horizontal|vertical)(?:[ -]ax(?:is|es))?|axes)(?: around| please)?$/i.test(text)) return null;
    if (/^(?:what(?:'s| is) on|identify) (?:the )?(?:axes|x and y(?: axes)?)$/i.test(text)) return {action:"scatterAxisInfo",axis:"both"};
    const info=which.exec(text);
    if(info)return {action:"scatterAxisInfo",axis:slot(info[1])};
    const missing=unspecified.exec(text);
    if(missing)return {action:"scatterAxisEdit",axis:slot(missing[1])};
    const forward=assign.exec(text)||change.exec(text);
    const reverse=forward?null:put.exec(text);
    if(reverse && /^(?:hide|remove|drop|delete|turn off|take out) .*\bline$/i.test(reverse[1]))return null;
    if(forward||reverse){
      const series=(forward?forward[2]:reverse[1]).trim();
      if(/^(?:the )?(?:log|linear|axis|axes|title|label|limits?|scale|range)\b/i.test(series))return null;
      return {action:"scatterAxisEdit",axis:slot(forward?forward[1]:reverse[2]),series};
    }
    const named=/^(?:replace|swap|switch|change) (.+?) (?:with|for|to) (.+)$/i.exec(text);
    if(named)return {action:"scatterAxisEdit",from:named[1],series:named[2]};
    return null;
  }
  if(typeof module==="object")module.exports={parse};else root.ScatterEdits={parse};
})(globalThis);
