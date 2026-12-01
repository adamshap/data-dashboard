/* A shared visual summary above the inflation heat map. No forecast readout. */
(() => {
  "use strict";
  const root = document.getElementById("inflation-barometer");
  if (!root) return;
  const ns = "http://www.w3.org/2000/svg";
  let request = 0;
  const node = (tag, attributes = {}, text) => {
    const el = document.createElementNS(ns, tag);
    for (const [key, value] of Object.entries(attributes)) el.setAttribute(key, value);
    if (text !== undefined) el.textContent = text;
    return el;
  };
  function renderHistory(history) {
    const svg = root.querySelector(".barometer-history-chart");
    const width = 600, height = 110, left = 12, right = 588, top = 12, bottom = 84;
    const time = history.map(row => Date.parse(row.date + "-01T00:00:00Z"));
    const first = time[0], last = time.at(-1);
    const x = value => left + (right - left) * (value - first) / (last - first || 1);
    const y = value => bottom - (bottom - top) * value;
    const marks = [node("title", {}, "Historical Inflation Barometer readings"),
      node("line", {x1:left,y1:y(.5),x2:right,y2:y(.5),class:"barometer-target-line"}),
      node("polyline", {points:history.map((row,i) => `${x(time[i]).toFixed(2)},${y(row.position).toFixed(2)}`).join(" "),class:"barometer-history-line"}),
      node("circle", {cx:right,cy:y(history.at(-1).position),r:2.5,class:"barometer-history-latest"})];
    const years = [new Date(first).getUTCFullYear(), Math.round((new Date(first).getUTCFullYear() + new Date(last).getUTCFullYear()) / 2), new Date(last).getUTCFullYear()];
    years.forEach((year,i) => marks.push(node("text", {x:i === 0 ? left : i === 2 ? right : x(Date.UTC(year,0,1)),y:104,"text-anchor":i===0?"start":i===2?"end":"middle",class:"barometer-year"},String(year))));
    svg.replaceChildren(...marks);
  }
  async function load(expectedVersion) {
    const current = ++request;
    try {
      const response = await fetch("barometer.json?v=" + (expectedVersion || Date.now()), {cache:"no-store"});
      if (!response.ok) throw Error("Barometer unavailable");
      const result = await response.json();
      if (current !== request) return;
      if (expectedVersion && result.version !== expectedVersion) throw Error("Barometer updating");
      if (!Number.isFinite(result.position) || result.position < 0 || result.position > 1 || !/^\d{4}-\d{2}$/.test(result.as_of) || !result.history?.length || result.history.some(row => !/^\d{4}-\d{2}$/.test(row.date) || !Number.isFinite(row.position) || row.position<0 || row.position>1)) throw Error("Invalid barometer data");
      const angle = Math.PI * (1 - result.position), needle = root.querySelector(".barometer-needle");
      needle.setAttribute("x2",(240 + 166 * Math.cos(angle)).toFixed(3));
      needle.setAttribute("y2",(207 - 166 * Math.sin(angle)).toFixed(3));
      root.querySelector(".barometer-dial").setAttribute("aria-label","Current inflation pressure " + (result.position > .5 ? "above" : result.position < .5 ? "below" : "at") + " the 2% target");
      root.querySelector(".barometer-period").textContent = new Intl.DateTimeFormat("en-US",{month:"short",year:"numeric",timeZone:"UTC"}).format(new Date(result.as_of + "-01T00:00:00Z"));
      root.querySelector(".barometer-dial").removeAttribute("hidden");
      root.querySelector(".barometer-status").hidden = true;
      root.querySelector(".barometer-history").hidden = false;
      renderHistory(result.history);
    } catch (error) {
      if (current !== request) return;
      root.querySelector(".barometer-dial").setAttribute("hidden", "");
      root.querySelector(".barometer-history").hidden = true;
      root.querySelector(".barometer-status").textContent = "Barometer updating. Please check again shortly.";
      root.querySelector(".barometer-status").hidden = false;
    }
  }
  window.addEventListener("inflation-data-updated",event => load(event.detail.version));
  document.addEventListener("DOMContentLoaded",() => load(typeof version === "string" ? version : undefined),{once:true});
})();
