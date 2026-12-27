"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const source = fs.readFileSync(path.join(__dirname, "../../app.js"), "utf8");
const section = (start, end) => source.slice(source.indexOf(start), source.indexOf(end));

const disclosures = [[".release-head h2", "barometer-method"], ["#heatmap-heading", "heatmap-method"]];

function dashboard(state = {}) {
  const field = (value, ...others) => Object.assign(new EventTarget(), {
    value, options: [value, ...others].map(value => ({value})), parentElement: {}
  });
  const filters = Object.assign(new EventTarget(), {
    open: false, top: 508,
    querySelector: selector => selector === ".control-panel" ? {offsetHeight: 300} : null,
    getBoundingClientRect() { return {top: this.top, bottom: this.top + 34}; },
    classList: {toggle(name, on) { filters[name] = on; }}
  });
  const fields = {
    "heat-filters": filters,
    "heatmap-sort": field("category", "importance", "distance"),
    "heatmap-importance": field("average", "2"),
    "inflation-measure": field("headline", "cpi"),
    "inflation-nowcast-measures": {textContent: JSON.stringify({
      headline: {forecast_importance: {12: {a: 422, b: 300, c: 200, other: 9078}}},
      cpi: {forecast_importance: {12: {a: 397, b: 200, c: 300, other: 9103}}}
    })}
  };
  const window = new EventTarget(), document = new EventTarget();
  // The overview also wires mobile info buttons to the existing disclosures.
  const ui = new Map();
  for (const [heading, method] of disclosures) {
    ui.set(heading, {append(button) { this.button = button; }});
    ui.set("." + method, Object.assign(new EventTarget(), {
      open: false, querySelector: selector => selector === "summary" ? {textContent: method} : null
    }));
  }
  document.querySelector = selector => ui.get(selector) ?? null;
  document.createElement = tag => ({tag, setAttribute(name, value) { this[name] = value; }});
  window.history = {state, replaceState(next) { this.state = structuredClone(next); }};
  const events = [], $ = id => fields[id];
  const ctx = vm.createContext({
    $, window, document, Event, setTimeout: fn => fn(), overviewPage: true,
    data: {}, heatRange: null, heatPage: 0, heatmapScroller: {}, manufacturingBasis: "real",
    pendingHeatDates: undefined, activePicker: null, innerHeight: 568,
    renderHeatmap() {
      const rows = ["a", "b", "c"].map(id => ({series: {id}}));
      const {totals} = ctx.heatmapImportance(rows);
      events.push(Array.from(totals, ([id, weight]) => [id, weight]).sort((a,b) => b[1]-a[1]));
    }
  });
  vm.runInContext(section("function averageImportance(", "function heatmapPeriod(") +
    section("const heatFilters=", "async function selectHeatDates(") +
    section("function showHeatmapRanking(", "function syncHeatmapView("), ctx);
  // Dials subscribe after app.js. Hold their weight notifications until explicitly released.
  $("inflation-measure").addEventListener("change", () => events.push("dial:" + $("inflation-measure").value));
  function change(id, value) {
    $(id).value = value;
    $(id).dispatchEvent(new Event("change", {bubbles: true}));
  }
  return {ctx, $, change, events, history: window.history};
}

const cpi = [["a", .0397], ["c", .03], ["b", .02]];
const first = dashboard();
{
  const menu = first.$("heat-filters");
  menu.open = true;
  menu.dispatchEvent(new Event("toggle"));
  assert.equal(menu["opens-up"], true, "Filters should open upwards near the bottom of a phone");
  menu.top = 20;
  first.ctx.window.dispatchEvent(new Event("resize"));
  assert.equal(menu["opens-up"], false, "Filters should open downwards when space is available");
  menu.top = 250;
  let scroll;
  first.ctx.window.scrollBy = (x,y) => { scroll = y; };
  menu.dispatchEvent(new Event("toggle"));
  assert.equal(scroll, 26, "Reveal the menu when neither side fits");
  menu.open = false;
}
for (const [heading, method] of disclosures) {
  const {button} = first.ctx.document.querySelector(heading);
  const panel = first.ctx.document.querySelector("." + method);
  assert.equal(button.tag, "button");
  assert.equal(button["aria-controls"], method);
  assert.equal(panel.id, method);
  assert.equal(button["aria-expanded"], "false");
  button.onclick();
  assert.equal(panel.open, true);
  panel.dispatchEvent(new Event("toggle"));
  assert.equal(button["aria-expanded"], "true");
  panel.open = false;
  panel.dispatchEvent(new Event("toggle"));
  assert.equal(button["aria-expanded"], "false");
}
first.change("heatmap-sort", "importance");
first.change("heatmap-importance", "2");
assert.equal(first.events.at(-1)[0][1], .0422);
first.events.length = 0;
first.change("inflation-measure", "cpi");
assert.deepEqual(first.events, [cpi, "dial:cpi"], "Switch rankings before the forecast request resolves");
for (let i = 0; i < 3; i++) first.ctx.document.dispatchEvent(new Event("barometer-importance"));
assert.equal(first.events.length, 2, "Dial arrivals do not rebuild embedded rankings");

const reload = dashboard(first.history.state);
reload.ctx.restoreHeatmapView();
reload.ctx.renderHeatmap();
assert.deepEqual(reload.events, ["dial:cpi", cpi], "Restore dials and 12-month ranking together");
assert.equal(reload.$("heatmap-sort").value, "importance");
assert.equal(reload.$("heatmap-importance").value, "2");

// A browser can reapply form values after Back while history is still loading.
const restore = {range: {start: "2021-01", end: "2023-06"}, page: 1};
reload.ctx.pendingHeatDates = restore;
reload.$("inflation-measure").value = "headline";
reload.events.length = 0;
reload.ctx.window.dispatchEvent(new Event("pageshow"));
assert.deepEqual(reload.events, ["dial:cpi", cpi]);
reload.change("inflation-measure", "headline");
assert.deepEqual(reload.history.state.heatmap.range, restore.range);
assert.equal(reload.history.state.heatmap.page, 1);
assert.equal(reload.history.state.heatmap.controls["inflation-measure"], "headline");
console.log("Forecast measure, immediate rankings, reload and delayed Back passed.");
