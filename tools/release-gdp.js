// The URL, comparison, historical charts and PDF all use the same dated release.
const estimate = $("#estimate");
const ordinal = ["", "1st", "2nd", "3rd"];
function gdpQuarter(item) {
  return item.period.slice(4) + " " + item.period.slice(0, 4);
}
function gdpLabel(item) {
  return gdpQuarter(item) + " · " +
    (item.stage === 1 ? "1st (advance)" : ordinal[item.stage] + " estimate");
}
const stages = document.querySelectorAll("#estimate button");
stages.forEach((button, i) => {
  // The staged estimates are consecutive and start at 1 for this quarter.
  const item = releases.gdp[i];
  button.disabled = !item;
  if (item) button.onclick = () => { location.hash = item.slug; };
});

function setEstimate(current) {
  estimate.hidden = !current;
  const average = $("#average");
  average.options[0].textContent = current ? "2015–19" : "2015–19 (pre-pandemic)";
  if (!current) return;
  estimate.dataset.slug = current.slug;
  $("#estimate .quarter").textContent = gdpQuarter(current);
  stages.forEach((button, i) => {
    button.setAttribute("aria-pressed", i + 1 === current.stage);
  });
}

function quarterLabel(offset) {
  const quarter = Number(period.at(-1)) - 1 + offset;
  return "Q" + (1 + (quarter % 4 + 4) % 4) + " " +
    (Number(period.slice(0, 4)) + Math.floor(quarter / 4));
}

const contributions = [
  ["Consumer spending", "DPCERY"],
  ["Business investment", "A008RY"],
  ["Housing investment", "A011RY"],
  ["Inventories", "A014RY"],
  ["Net exports", "A019RY"],
  ["Government", "A822RY"],
];
const measures = [
  ["Real GDP", "A191RL"],
  ["Nominal GDP", "A191RP"],
  ["Private final sales", "PB000003", "Real final sales to private domestic purchasers"],
  ["Final sales", "A190RL"],
];

function changesSince(fields, previous, digits) {
  return fields.map(([label, code, fullName = label]) => {
    const value = db[code].q.at(-1);
    const before = previous ? previous.series[code].q.at(-1) : db[code].q.at(-2);
    return { label, fullName, before, value, diff: Number((value - before).toFixed(digits)) };
  });
}

function comparison(title, rows, current, previous, digits, scale) {
  const article = document.createElement("article");
  const prior = previous ? ordinal[previous.stage] : quarterLabel(-1).slice(0, 2);
  const now = previous ? ordinal[current.stage] : period.slice(4);
  const pretty = v => v.toFixed(digits).replace("-", "−");
  const change = previous ? "Revision" : "Change";
  article.className = "comparison";
  article.innerHTML = `<h3>${title}</h3>
    <table aria-label="${title}"><colgroup><col><col span="2"><col><col></colgroup><thead><tr>
      <td></td><th>${prior}</th><th>${now}</th><th colspan="2">${change} (pp)</th>
    </tr></thead><tbody>` + rows.map(({ label, fullName, before, value, diff }) => {
      const length = 50 * Math.abs(diff) / scale;
      const start = diff < 0 ? 50 - length : 50;
      const color = diff > 0 ? blue : diff < 0 ? rose : "#5b7182";
      return `<tr><th scope="row" title="${fullName}" aria-label="${fullName}">${label}</th><td>${pretty(before)}</td>
        <td>${pretty(value)}</td>
        <td aria-hidden="true"><div><i style="left:${start}%;width:${length}%;background:${color}"></i></div></td>
        <td style="color:${color}">${diff > 0 ? "+" : ""}${pretty(diff)}</td></tr>`;
    }).join("") + "</tbody></table>";
  return article;
}

function gdpHighlights(current, missing) {
  // Packets are checked for consecutive stages of the same quarter before export.
  const previous = current.stage > 1 ? releases.gdp[releases.gdp.indexOf(current) - 1] : null;
  const h = db.A191RL.q.at(-1);
  const prior = previous ? previous.series.A191RL.q.at(-1) : db.A191RL.q.at(-2);
  const points = Math.abs(h - prior).toFixed(1);
  const growth = h === 0 ? "was flat" :
    (h > 0 ? "grew" : "fell") + " at a " + Math.abs(h).toFixed(1) + "% annual rate";
  const sentence = previous
    ? h === prior
      ? "unchanged from the " + ordinal[previous.stage] + " estimate"
      : "revised " + (h > prior ? "up " : "down ") + points + " percentage " +
        (points === "1.0" ? "point" : "points") + " from " + prior.toFixed(1) + "%"
    : "compared with " + prior.toFixed(1) + "% in " + quarterLabel(-1);
  const historyChanged = previous && db.A191RL.q.slice(-n, -1).some(
    (v, i) => v !== previous.series.A191RL.q.at(i - n));
  const note = missing ? "That estimate is unavailable. Showing " + gdpLabel(current) + ". " : "";
  $("p").textContent = note + "Real GDP " + growth + " in " + quarterLabel(0) + ", " +
    sentence + "." + (historyChanged ? " BEA also revised GDP growth for earlier quarters." : "");
  if (previous) {
    // Stop at the selected vintage even if a later estimate is already available.
    const series = releases.gdp.slice(0, current.stage).map(item => item.series.A191RL.q.at(-1));
    const labels = ["Advance", "Second", "Third"];
    const delta = +(h - series[0]).toFixed(1);
    const path = document.createElement("span");
    path.className = "revision-path";
    const steps = document.createElement("span");
    steps.className = "steps";
    series.forEach((value, i) => {
      const step = document.createElement("span"), reading = document.createElement("strong");
      step.className = "step";
      reading.textContent = value.toFixed(1) + "%";
      step.append(labels[i] + " ", reading);
      if (i) steps.append(" → ");
      steps.append(step);
    });
    const net = document.createElement("span");
    net.className = "change";
    net.textContent = (delta > 0 ? "+" : "") + delta.toFixed(1) + " pp since advance";
    path.append(steps, net);
    $("p").append(path);
  }
  const heading = previous
    ? "Revisions from the " + ordinal[previous.stage] + " estimate"
    : quarterLabel(0) + " compared with " + quarterLabel(-1);
  const section = document.createElement("section");
  section.className = "group";
  section.innerHTML = "<h2>" + heading + "</h2><div class=grid></div>";
  const rates = changesSince(measures, previous, 1);
  const drivers = changesSince(contributions, previous, 2);
  // Start revisions at ±1 pp so adjacent estimates remain comparable.
  // A subsequent release must never change the scale of an earlier one.
  const scale = Math.max(1, Math.ceil(Math.max(...[...rates, ...drivers].map(r => Math.abs(r.diff)))));
  section.lastChild.append(
    comparison("Annualized growth rates (%)", rates, current, previous, 1, scale),
    comparison("Contributions to real GDP growth (pp)", drivers, current, previous, 2, scale),
  );
  $("#charts").append(section);
}

function gdpCharts(current) {
  const annual = "Quarterly change · annualized";
  const growth = (name, id, unit = annual, color = blue) => c(name, id, "q", unit, color, "bar");
  const earlier = current.stage > 1 ? releases.gdp[releases.gdp.indexOf(current) - 1] : null;
  function previousReading(code) {
    const prior = earlier?.series[code].q.at(-1);
    if (prior == null) return annual;
    const diff = Number((db[code].q.at(-1) - prior).toFixed(1));
    const revision = diff === 0 ? "unchanged" : (diff > 0 ? "+" : "−") + Math.abs(diff).toFixed(1) + " pp";
    return "Annualized · " + ordinal[earlier.stage] + " estimate " + prior.toFixed(1) + "% · " + revision;
  }
  const drivers = stack("Contributions to real GDP growth",
    contributions.map(row => row[1]).join(" "),
    "Consumption|Business|Residential|Inventories|Net exports|Government", "q",
    "Percentage points · annualized");
  drivers.colors = ["#14598d", "#dea12a", "#8556a6", "#9acee0", "#ad3e50", "#00745f"];
  return {
    "Growth and demand": [
      growth("Real GDP", "A191RL"),
      growth("Real final sales to private domestic purchasers", "PB000003", "Consumption + private fixed investment · annualized"),
      growth("Real final sales of domestic product", "A190RL", "Real GDP less inventory changes · annualized"),
      db.A261RL.q.at(-1) == null
        ? growth("Nominal GDP", "A191RP", "Current dollars · annualized", teal)
        : growth("Real gross domestic income", "A261RL", previousReading("A261RL"), teal),
    ].map(chart => ({ ...chart, printHeight: 276 })),
    "Sources of real GDP growth": [
      drivers,
      { ...growth("Inventory contribution", "A014RY", "Percentage points · annualized", teal), pp: true },
    ],
    "Real spending by sector": [
      growth("Consumer spending", "DPCERL"),
      growth("Government spending", "A822RL", annual, teal),
      growth("Business fixed investment", "A008RL"),
      growth("Residential investment", "A011RL", annual, teal),
      growth("Exports", "A020RL"),
      growth("Imports", "A021RL", annual, teal),
    ],
  };
}
