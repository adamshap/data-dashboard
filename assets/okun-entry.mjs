// Shared by direct cell pastes and the import preview. Keep empty cells
// and records so callers can check for gaps before assigning dates.
export function forecastRows(text, spaced=false) {
  text=text.replace(/\r\n?/g,"\n").replace(/\n+$/,"");
  const outside=text.replace(/"(?:[^"]|"")*"/g,"");
  const sep=["\t",";",","].find(x=>outside.includes(x));
  if (!sep && !text.includes('"')) return text.split("\n").map(line=>spaced?
    line.trim().replace(/(\d{4})\s+Q([1-4])/gi,"$1Q$2").split(/\s+/):[line.trim()]);
  const rows=[];
  let row=[],value="",quoted=false,closed=false;
  for (let i=0;i<=text.length;i++) {
    const c=text[i]??"\n";
    if (!quoted && (c===sep || c==="\n")) {
      row.push(value.trim());
      value=""; closed=false;
      if (c==="\n") { rows.push(row); row=[]; }
    } else if (c==='"') {
      if (quoted && text[i+1]==='"') { value+='"'; i++; }
      else if (quoted) { quoted=false; closed=true; }
      else if (!closed && !value.trim()) quoted=true;
      else return null;
    } else if (closed && !/\s/.test(c)) return null;
    else value+=c==="\n"?" ":c;
  }
  return quoted?null:rows;
}

// Compare against the last applied annual forecast, which can differ from the SEP.
export function annualDraft(fields, applied, number) {
  const values = Array.from(fields, x => number(x.value.replace(",", ".")));
  return { values, pending: !applied || values.some((v, i) => v !== applied[i]) };
}

// An unlabeled GDP column uses the selected units. Explicit units must agree.
export function gdpHeaderUnits(header = "") {
  const label = header.normalize("NFKC").toLowerCase()
    .replace(/\bs\.a\.a\.r\b/g, "saar").replace(/\ba\.r\b/g, "ar").replace(/\b([qym])\.o\.\1\b/g, "$1o$1")
    .replace(/[\s_\p{Dash}\u00ad.,:()[\]]+/gu, " ").replace(/ *[\/⁄∕] */g, "/").trim()
    .replace(/\bqtrs?\b/g, "quarter").replace(/\byrs?\b/g, "year").replace(/\bprev\b/g, "previous")
    .replace(/(?:\bpercent(?:age)? |\bpct |% ?)(?:change|chg)\b/g, "change");

  // Exclude row dates and forecast horizons before measuring comparison windows.
  const period = label.replace(/\b([1-4])q(?= (?:real )?(?:gdp|rgdp|[12]\d{3})\b)/g, "q$1")
    .replace(/\b(?:\d+|one|three|four|twelve) ?(?:months?|mos?|quarters?|years?) (?:forecast|outlook|horizon)\b/g, "")
    .replace(/\b(?:next|coming) (?:\d+|one|three|four|twelve) (?:months?|quarters?|years?)\b/g, "")
    .replace(/\b(?:4q|q4)(?:\/| (?:(?:over|to|vs) )?)(?:4q|q4)\b/g, "yoy")
    .replace(/\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve) ?(months?|mos?|m|quarters?|qtrs?|q|years?|yrs?|y)\b/g,
      (_, count, unit) => {
        const n = Number(count) || {one:1, three:3, four:4, twelve:12}[count];
        const months = n * {m:1, q:3, y:12}[unit[0]];
        return months === 12 ? "one year" : months === 3 ? "one quarter" : "unsupported";
      });
  // An annualized rate alone cannot make an unsupported window quarterly.
  if (/\b(?:unsupported|months?|monthly|mos?|mom|m o m|m\/m|weeks?|days?|cagr|ytd|year to date|annual (?:avg|average))\b/.test(period))
    return "ambiguous";

  const annual = /\b(?:yoy|y o y|y\/y|y (?:over|on|to) y|year (?:over|on|to) year|year\/year)\b/.test(period) ||
    /\b(?:(?:last|past|prior|previous|preceding|one) year|year (?:ago|earlier|before|back)|annual change|yearly change)\b/.test(period);
  const quarterly = /\b(?:q\/q|qoq|q o q|q (?:over|on|to) q|quarter (?:over|on|to) quarter|quarter\/quarter)\b/.test(period) ||
    /\b(?:(?:last|past|prior|previous|preceding|one|per) quarter|quarter (?:ago|earlier|before|back))\b/.test(period);
  if (annual && quarterly) return "ambiguous";
  if (annual) return "annual";

  // Resolve the comparison before applying a positive or negative rate qualifier.
  // For a stated quarter-on-quarter comparison, “per annum” qualifies
  // the growth rate. Without a comparison the annual period is ambiguous.
  const quarterlyRate = quarterly || /\bquarterly (?:rates?|change|growth)\b/.test(period);
  const basis = quarterlyRate ? period
    .replace(/\b(?:(?:at|on) (?:an? )?)?annual (?:pace|basis|(?:growth )?rates?)\b/g,"annualized")
    .replace(/\b(?:per (?:annum|year)|p ?a|annually)\b|\/year\b/g, " annualized").replace(/ +/g," ") : period;
  if (!quarterly && /\b(?:from|since|over|versus|vs|against|compared|comparison|relative|ago|earlier|before|prior|previous|preceding|corresponding|same|periods?|quarters?|years?)\b/.test(basis))
    return "ambiguous";
  const rate = basis.replace(/\b(?:(?:un|non) ?|not (?:at )?(?:an )?)(?:annuali[sz]ed|annual (?:growth )?rates?|saar|ann|ar)\b/g, "");
  const annualized = /\b(?:annuali[sz]ed|annual (?:growth )?rates?|saar|ann|ar)\b/.test(rate);
  if (rate !== basis) return annualized ? "ambiguous" : "quarterly";
  if (annualized) return "annualized";
  if (/\b(?:annual|yearly|annually|per annum|p ?a)\b/.test(period)) return "ambiguous";
  if (quarterlyRate) return "quarterly";
  if (/\b(?:rolling|trailing|sequential)\b/.test(period))
    return "ambiguous";
  return null;
}

export function unemploymentChange(header) {
  return /\b(?:change\w*|chg|difference|delta|growth|pp|percentage points?|basis points?|bps)\b|[Δδ]/i.test(header);
}

export function gdpUnitError(header, frequency, units) {
  const declared = gdpHeaderUnits(header);
  if (declared === "ambiguous")
    return "GDP units are unclear. Specify Q/Q, Q/Q annualized or Q4 / Q4 in the heading.";
  if (!declared || declared === (frequency === "Annual" ? "annual" : units)) return "";
  if (declared === "annual")
    return "The GDP column shows year-over-year growth. Quarterly forecasts require Q/Q or Q/Q annualized growth.";
  const expected = declared === "annualized" ? "Q/Q annualized" : "Q/Q";
  if (frequency === "Annual")
    return "The GDP column uses " + expected + ". Annual forecasts require Q4 / Q4 growth.";
  return "The GDP column uses " + expected + ". Select GDP · " + expected + " in Quarterly before applying.";
}

// Only invalidate an acknowledged preview when its checks can change.
export function importReviewChanged(previous, current) {
  if (!previous || previous.frequency !== current.frequency) return true;
  if (current.frequency === "Annual") return previous.modified !== current.modified;
  return previous.pending !== current.pending || previous.units !== current.units ||
    previous.horizon !== current.horizon;
}

// Presentation and import state are scoped to one open calculator.
export function setup(root, base, sep, { number, quarter, readQuarter }, {saved,onChange}={}) {
  const $ = (s) => root.querySelector(s);
  root.insertAdjacentHTML(
    "beforeend",
    `<div id=modes><button id=yearly>Annual</button><button id=quarterly>Quarterly</button></div>
<section id=annual hidden>
<div class=flex><h2>Your forecast</h2><button id=restore>Reset to SEP</button></div>
<p class=source role=status><strong id=annual-pending hidden>Pending · </strong><span id=source>SEP</span></p>
<p>Tap a value to enter your own forecast. We’ll fill in the quarters for you.</p>
<div class="yearrow labels"><span>Year</span><span>Real GDP<small>Q4 / Q4 (%)</small></span><span>Unemployment<small>Q4 average (%)</small></span></div>
<div id=years></div>
<p id=tip>Review the quarterly values, then choose <b>Fit by adjusting u* and g*</b>.</p>
<p id=err role=alert hidden></p>
<button id=apply>Review quarterly forecast　→</button>
<details><summary>How are quarters calculated?</summary><p>GDP grows at a constant quarterly rate within each year to reach your Q4 target. Unemployment moves in equal steps between Q4 averages. For a partial year, we use published data and solve for the remaining quarters.</p></details></section>
<div class="ok-extras"><details id="ok-import"><summary>Paste or import forecast</summary><section id=importer>
<div class=bar style="justify-content:space-between"><h2>Paste your forecast</h2><button id=choose>Choose file</button></div>
<input type=file id=upload hidden accept=".xlsx,.xls,.xlsm,.csv,.tsv,.txt">
<p>Paste rows or columns, or choose an Excel or CSV file. Dates and headings help match your data. Files stay on this device.</p>
<select id=sheets aria-label="Worksheet" hidden></select>
<textarea id=raw aria-label="Forecast data" placeholder="Paste cells here"></textarea>
<div class=bar style="margin-top:10px"><div id=choices hidden></div><button id=discard>Clear import</button></div>
<p id=notice role=alert></p>
<div id=mapping hidden>
<div class=bar><label class=control>Frequency<select id=freq><option>Quarterly</option><option>Annual</option></select></label><label class=control>GDP column<select id=gcol></select></label><label class=control>Unemployment column<select id=ucol></select></label><label class=control>Period column<select id=dcol></select></label></div>
<div class=bar style="margin-top:10px"><label class=control>GDP units<select id=gscale><option value=1>Percent</option><option value=100>Decimal × 100</option></select></label><label class=control>Unemployment units<select id=uscale><option value=1>Percent</option><option value=100>Decimal × 100</option></select></label></div>
<p id=summary></p><div id=sample></div>
<label id=ack hidden><input type=checkbox id=agree> I checked the columns, dates and units.</label>
<button id=commit disabled>Apply forecast</button>
</div></section></details></div>

<dialog id=advice><div class=sides><strong id=period></strong><button id=closeTip>Close</button></div><h2 id=reason></h2><p id=details></p><button id=accept></button></dialog><div id=toast hidden role=status></div>
`,
  );

  $(".ok-setup").insertAdjacentHTML("afterbegin", "<h3>Calibration settings</h3>");
  $("#ok-path-title").textContent = "Your forecast";
  const defaults = { ...sep, years: [], growth: [], unemployment: [] };
  sep.years.forEach((year, i) => {
    if (year * 4 + 3 > base) {
      defaults.years.push(year);
      defaults.growth.push(sep.growth[i]);
      defaults.unemployment.push(sep.unemployment[i]);
    }
  });
  const vintage =
    new Date(sep.date + "T00:00:00Z").toLocaleString("en-US", {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }) + " SEP";

  $(".ok-path-actions").append($("#ok-load-sep"));
  $("#ok-load-sep").textContent = "Reset to SEP";
  let ready = false;
  function showAnnual(yes) {
    root.classList.toggle("annualMode", yes);
    $("#annual").hidden = !yes;
    for (const b of [$("#yearly"), $("#quarterly")]) {
      const chosen = (b.id === "yearly") === yes;
      b.classList.toggle("selected", chosen);
      b.setAttribute("aria-pressed", chosen);
    }
    if (ready) onChange?.();
    if (root.getBoundingClientRect().top < 0) root.scrollIntoView();
  }
  $("#yearly").onclick = () => showAnnual(true);
  let appliedAnnual;
  const annualState = () => annualDraft(root.querySelectorAll("#years input"), appliedAnnual, number);
  const markAnnualEdit = x => x.classList.toggle("edited", number(x.value.replace(",", ".")) !== Number(x.defaultValue));
  function resetAnnual() {
    $("#years").innerHTML = defaults.years
      .map(
        (y, i) =>
          "<div class=yearrow><b>" +
          y +
          "</b>" +
          ["g", "u"]
            .map(
              (k, j) =>
                '<input type=text inputmode=decimal aria-label="' +
                y +
                (j ? " unemployment" : " GDP growth") +
                '" id="' +
                k +
                i +
                '" value="' +
                (j ? defaults.unemployment : defaults.growth)[i].toFixed(1) +
                '">',
            )
            .join("") +
          "</div>",
      )
      .join("");
    appliedAnnual = annualState().values;
    $("#source").textContent = vintage;
    $("#err").hidden = true;
    for (const x of root.querySelectorAll("#years input")) {
      x.onfocus = () => x.select();
      x.oninput = () => {
        markAnnualEdit(x);
        $("#source").textContent = $("#years .edited") ? "Edited from " + vintage : vintage;
        $("#err").hidden = true;
      };
    }
  }
  resetAnnual();
  $("#restore").onclick = () => {
    resetAnnual();
    appliedAnnual = null; // An explicit reset also replaces quarterly edits on Apply.
  };
  $("#ok-load-sep").addEventListener("click", resetAnnual);
  let modified = false;
  $("#ok-rows").addEventListener("input", () => (modified = true));
  $("#ok-rows").addEventListener("paste", () => (modified = true));
  $("#ok-load-sep").addEventListener("click", () => (modified = false));
  $("#ok-clear").addEventListener("click", () => (modified = false));
  $("#quarterly").onclick = $("#apply").onclick = (event) => {
    if ($("#annual").hidden) return;
    const data = structuredClone(defaults);
    const { values, pending } = annualState();
    for (const [i, y] of data.years.entries())
      for (const k of ["g", "u"]) {
        const x = $("#" + k + i),
          v = values[2 * i + (k === "g" ? 0 : 1)];
        if (!Number.isFinite(v) || (k === "g" ? v <= -100 : v < 0 || v > 100)) {
          $("#err").hidden = false;
          $("#err").textContent =
            "For " +
            y +
            ", enter " +
            (k === "g" ? "GDP growth above −100%." : "unemployment between 0% and 100%.");
          x.focus();
          return;
        }
        data[k === "g" ? "growth" : "unemployment"][i] = v;
      }
    // Clear forecasts removes the projection, but leaves the annual values
    // available for reuse. Never refill over a partial entry or a pasted path.
    const hasForecast = Array.from(rowsEl.querySelectorAll("input:not(.ok-rate):not([readonly])"))
      .some(input => input.value.trim());
    if (!pending && (modified || hasForecast)) {
      // Viewing existing quarters must not change the chosen closing quarter.
      if (!modified && event.currentTarget.id === "apply") model.yearEnd();
      showAnnual(false);
      return;
    }
    if (modified && !confirm("Replace your quarterly entries with this annual forecast?")) return;
    if (!$("#years .edited")) {
      $("#ok-load-sep").click();
      model.yearEnd();
    } else {
      const error = model.applyAnnual(data);
      if (error) {
        $("#err").hidden = false;
        $("#err").textContent = error;
        return;
      }
    }
    appliedAnnual = values;
    modified = false;
    showAnnual(false);
  };
  showAnnual(innerWidth <= 920);
  const by = (id) => (id === "okun-calibrator" ? root : root.querySelector("#" + id)),
    raw = by("raw"),
    msg = by("notice"),
    mapping = by("mapping"),
    applyBtn = by("commit");
  // Preview only. No cell changes until the reviewed range is applied.
  let matrix = [],
    headers = [],
    parsed = [],
    warning = false,
    anchor = base + 1,
    worker,
    serial = 0,
    cache = "",
    sourceWarning = "",
    reviewed = null;
  function importContext() {
    return {
      frequency: by("freq").value,
      units: by("ok-unit").value,
      horizon: Number(by("ok-horizon").value),
      pending: annualState().pending,
      modified,
    };
  }
  function refreshImport() {
    if (mapping.hidden || !importReviewChanged(reviewed, importContext())) return false;
    review();
    return true;
  }
  function clearReview() {
    applyBtn.disabled = true;
    parsed = [];
    by("agree").checked = false;
    by("sample").replaceChildren();
    by("summary").textContent = "";
    msg.textContent = "";
    by("ack").hidden = true;
  }
  function invalidate() {
    by("choices").hidden = true;
    clearReview();
    mapping.hidden = true;
    matrix = [];
  }
  function stopFile() {
    serial++;
    worker?.terminate();
    worker = null;
    by("sheets").hidden = true;
    by("upload").value = "";
    sourceWarning = "";
  }
  function clearAll() {
    stopFile();
    invalidate();
    raw.value = "";
    anchor = base + 1;
  }
  by("discard").onclick = clearAll;
  function fail(s) {
    throw Error(s);
  }
  const clean = (x) =>
    String(x ?? "")
      .normalize("NFKC")
      .replace(/[−–—]/g, "-")
      .replace(/[\u200b\ufeff]/g, "")
      .trim();
  function readText(text) {
    if (text.length > 300000) fail("Select a smaller range of cells.");
    const rows=forecastRows(text, true);
    if (!rows) fail("Check the quotation marks in the pasted cells.");
    if (rows.some(row=>row.every(cell=>!cell)) && /\n[ \t;,]+\n/.test(text.trim()))
      fail("Check the empty row before applying the forecast.");
    const data=rows.filter(row=>row.some(Boolean));
    if (!data.length) fail("Paste some cells or choose a file.");
    return data.map(row=>row.map(clean));
  }
  const kind = (s) => {
    const h = clean(s).toLowerCase().replace(/[._-]/g, " ");
    if (/\b(nominal|deflator|per capita|inflation|cpi|gap|potential|employment growth|claims)\b/.test(h))
      return "";
    if (/\b(unemp\w*|ur|u ?3|jobless|unrate|unemployement|unemplyment)\b/.test(h)) return "u";
    if (/\b(gdp|rgdp|gpd|gdpgr|gross domestic product)\b/.test(h)) return "g";
    if (/^(period|year|date|quarter|qtr|time)s?$/.test(h)) return "d";
    return "";
  };
  const period = (x) =>
    readQuarter(
      clean(x)
        .replace(/^(\d{4})[:./ ]?qtr?\s*/i, "$1Q")
        .replace(/^(\d{4})[:./]q/i, "$1Q")
        .replace(/^Q([1-4])['’ ]?(\d{2})$/i, "Q$1 20$2"),
    );
  const year = (x) => /^(19|20)\d\d$/.test(clean(x));
  const isDate = (x) => period(x) !== null || year(x);
  function transpose(a) {
    return Array.from({ length: Math.max(...a.map((r) => r.length)) }, (_, j) => a.map((r) => r[j] ?? ""));
  }
  const pair = (r) => r.some((x) => kind(x) === "g") && r.some((x) => kind(x) === "u");
  // Score both axes using headings and calendar coverage before mapping columns.
  function orientationScore(a) {
    let score = 0;
    if (a.some(pair)) score += 100;
    if (a[0].some(kind)) score += 5;
    let n = Math.max(...a.map((r) => r.length));
    if (n === 2) score += 8;
    if (n >= 3)
      for (let j = 0; j < n; j++) {
        const dates = a.map((r) => r[j]).filter(isDate);
        if (dates.length >= 2 && dates.length >= a.length - 1) {
          score += 40;
          break;
        }
      }
    return score;
  }
  function check(pick = null) {
    invalidate();
    try {
      let a = readText(raw.value);
      if (a.length > 450 || a.some((r) => r.length > 450)) fail("Use at most 400 forecast periods.");
      const b = transpose(a);
      const f = orientationScore(a),
        t = orientationScore(b);
      const ambiguous =
        (f === t && a.length >= 2 && b.length >= 2 && f < 100) ||
        (Math.min(a.length, b.length) === 2 && Math.max(a.length, b.length) === 3 && Math.max(t, f) < 30);
      if (ambiguous) {
        const choices = by("choices");
        choices.hidden = false;
        choices.replaceChildren();
        for (const [i, arr] of [a, b].entries()) {
          let label = document.createElement("label"),
            radio = document.createElement("input");
          radio.type = "radio";
          radio.name = "interpretation";
          radio.checked = pick === i;
          radio.onchange = () => check(i);
          label.style.cssText = "display:block;padding:10px 0;line-height:1.6;overflow-wrap:anywhere";
          label.append(
            radio,
            document.createTextNode(
              " " +
                arr.length +
                " periods · GDP " +
                arr
                  .slice(0, 4)
                  .map((r) => r[0])
                  .join(", ") +
                " · Unemployment " +
                arr
                  .slice(0, 4)
                  .map((r) => r[1])
                  .join(", "),
            ),
          );
          choices.append(label);
        }
        if (pick === null)
          fail(
            "Two layouts are possible. Choose the matching forecast or include GDP and unemployment headings.",
          );
      }
      if (pick === 1 || (pick === null && t > f)) a = b;
      const head = a.findIndex(pair);
      if (head > 0) a = a.slice(head);
      if (!a.length || a[0].length < 2)
        fail("Include both GDP growth and unemployment. Separate columns with tabs or commas.");
      const hasHeader = pair(a[0]) || a[0].some(kind);
      headers = hasHeader ? a.shift() : [];
      if (!a.length) fail("Include data below the headings.");
      let n = Math.max(headers.length, ...a.map((r) => r.length));
      if (n > 40) fail("Select fewer columns or swap rows and columns.");
      if (a.length > 400) fail("Limit the forecast to 400 periods.");
      if (a.some((r) => r.length !== n))
        fail(
          "Uneven columns near data row " +
            (a.findIndex((r) => r.length !== n) + 1) +
            ". Check missing cells and separators.",
        );
      const keys = headers.map(kind);
      const d =
        keys.indexOf("d") >= 0
          ? keys.indexOf("d")
          : n < 3
            ? -1
            : a[0].findIndex((v, j) => isDate(v) || a.slice(1, 4).some((row) => isDate(row[j])));
      for (const [id, k] of [
        ["gcol", "g"],
        ["ucol", "u"],
        ["dcol", "d"],
      ]) {
        const sel = by(id);
        sel.replaceChildren(new Option(k === "d" ? "No dates" : "Choose column", "-1"));
        for (let j = 0; j < n; j++)
          sel.add(
            new Option(
              String.fromCharCode(65 + (j % 26)) + " · " + (headers[j] || a[0][j] || "blank").slice(0, 32),
              j,
            ),
          );
        sel.value = String(
          k === "d"
            ? d
            : keys.filter((v) => v === k).length === 1
              ? keys.indexOf(k)
              : !hasHeader && n === (d < 0 ? 2 : 3)
                ? [...Array(n).keys()].filter((i) => i !== d)[k === "g" ? 0 : 1]
                : -1,
        );
      }
      by("freq").value =
        (d >= 0 && year(a[0][d])) || (d < 0 && root.classList.contains("annualMode"))
          ? "Annual"
          : "Quarterly";
      by("uscale").value = by("gscale").value = "1";
      matrix = a;
      mapping.hidden = false;
      mapping.dataset.warn = [
        sourceWarning,
        head > 0 ? head + " leading row(s) skipped." : "",
        !hasHeader ? "No headings. Check the column order." : "",
        n > (d < 0 ? 2 : 3) ? "Only the selected columns will be imported." : "",
        headers.some((x) => /\b(gpd|unemployement|unemplyment)\b/i.test(x))
          ? "Check the spelling of the detected headings."
          : "",
        /\n[ \t]*\n/.test(raw.value.trim()) ? "Empty lines were skipped. Verify the dates." : "",
      ]
        .filter(Boolean)
        .join("\n");
      review();
    } catch (e) {
      msg.textContent = e.message;
    }
  }
  function value(s, i, label, scale) {
    if (!clean(s) || clean(s) === "#NO SAVED RESULT")
      fail(
        label +
          " is missing on data row " +
          i +
          ". If this is a formula, recalculate and save the workbook in Excel or paste values.",
      );
    let v = clean(s),
      neg = /^\(.+\)$/.test(v);
    if (neg) v = v.slice(1, -1);
    if (v.includes("%") && scale === 100)
      fail(label + " already has a percent sign on row " + i + ". Choose Percent.");
    if (/^[+-]?\d{1,3},\d{3}\s*%?$/.test(v)) fail("Ambiguous comma on row " + i + ". Use a decimal point.");
    const n = number(v.replace(",", ".")) * scale * (neg ? -1 : 1);
    if (!Number.isFinite(n) || (neg && /^[+-]/.test(v)))
      fail(label + " on data row " + i + " needs a number. Check “" + clean(s).slice(0, 24) + "”.");
    return +n.toFixed(8);
  }
  function review() {
    clearReview();
    reviewed = importContext();
    try {
      const g = +by("gcol").value,
        u = +by("ucol").value,
        d = +by("dcol").value,
        annual = reviewed.frequency === "Annual",
        warnings = new Set([mapping.dataset.warn]);
      if (g < 0 || u < 0 || new Set([g, u, d]).size !== 3)
        fail("Choose distinct GDP and unemployment columns. Check any unrecognized headings.");
      const seen = new Set();
      if (d < 0 && /\n[ \t]*\n/.test(raw.value.trim()))
        fail("Remove empty rows or include dates to prevent periods from shifting.");
      if (d < 0) warnings.add("No dates supplied. Check the starting period.");
      const result = matrix
        .map((r, i) => {
          let q =
            d < 0
              ? (annual ? defaults.years[0] : anchor) + i
              : annual
                ? year(r[d])
                  ? +r[d]
                  : null
                : period(r[d]);
          if (q === null)
            fail(
              "Invalid " +
                (annual ? "year" : "quarter") +
                " on data row " +
                (i + 1) +
                ". Try " +
                (annual ? "2027" : "2027Q1") +
                ".",
            );
          if (seen.has(q)) fail("Duplicate period on data row " + (i + 1) + ".");
          seen.add(q);
          if (annual ? !defaults.years.includes(q) : q < base + 1 || q >= base + 401)
            fail(
              annual
                ? "Use years from " + defaults.years[0] + " through " + defaults.years.at(-1) + "."
                : "Choose quarters beginning in " + quarter(base + 1) + " or later.",
            );
          const a = value(r[g], i + 1, "GDP growth", +by("gscale").value),
            b = value(r[u], i + 1, "Unemployment", +by("uscale").value);
          if (a <= -100 || b < 0 || b > 100)
            fail(
              "Check row " +
                (i + 1) +
                ". GDP growth must exceed −100% and unemployment must be between 0 and 100%.",
            );
          if (Math.abs(a) > 25 || b > 25 || b < 0.5)
            warnings.add("Unusual rate. Check percentages and decimal units.");
          if (Math.abs(a) > 0 && Math.abs(a) < 0.1)
            warnings.add("Small GDP growth rate. Check decimal units.");
          return [q, a, b];
        })
        .sort((x, y) => x[0] - y[0]);
      for (let i = 1; i < result.length; i++)
        if (result[i][0] !== result[i - 1][0] + 1)
          fail(
            "Missing " +
              (annual ? result[i - 1][0] + 1 : quarter(result[i - 1][0] + 1)) +
              ". Include consecutive periods.",
          );
      if (unemploymentChange(headers[u] || ""))
        fail("Use the unemployment rate, not a change in unemployment.");
      const unitError = gdpUnitError(headers[g], reviewed.frequency, reviewed.units);
      if (unitError) fail(unitError);
      const units = annual ? "Q4 / Q4" : reviewed.units === "annualized" ? "Q/Q annualized" : "Q/Q";
      if (!annual && result.at(-1)[0] > base + reviewed.horizon)
        warnings.add("Extend the closing quarter in Calibration settings to fit the entire import.");
      if (annual && reviewed.modified)
        warnings.add(
          "Annual entries are a separate draft. Applying them later will replace quarterly edits after confirmation.",
        );
      if (!annual && reviewed.pending) fail("Review your pending annual edits before importing quarters.");
      by("summary").textContent =
        result.length +
        " " +
        (annual ? "year" : "quarter") +
        (result.length === 1 ? "" : "s") +
        " selected. Other " +
        (annual ? "annual inputs" : "quarters") +
        " stay in place.";
      const table = document.createElement("table"),
        head = table.createTHead().insertRow();
      for (const s of [annual ? "Year" : "Quarter", "GDP % · " + units, "Unemp. %"]) {
        let th = document.createElement("th");
        th.textContent = s;
        head.append(th);
      }
      const body = table.createTBody();
      for (const [q, x, y] of result) {
        let row = body.insertRow();
        for (const z of [annual ? q : quarter(q), x, y]) row.insertCell().textContent = z;
      }
      by("sample").append(table);
      msg.textContent = [...warnings].filter(Boolean).join("\n");
      warning = !!msg.textContent;
      by("ack").hidden = !warning;
      applyBtn.disabled = warning;
      parsed = result;
      cache = raw.value;
    } catch (e) {
      msg.textContent = e.message;
    }
  }
  by("agree").onchange = () => (applyBtn.disabled = !by("agree").checked);
  mapping.querySelectorAll("select").forEach((s) => (s.onchange = review));
  raw.oninput = () => {
    stopFile();
    invalidate();
    anchor = base + 1;
    if (raw.value.trim()) check();
  };
  function pasteInto(text) {
    clearAll();
    raw.value = text;
    check();
  }
  raw.onpaste = (e) => {
    e.preventDefault();
    pasteInto(e.clipboardData.getData("text/plain"));
  };
  by("ok-rows").addEventListener(
    "paste",
    (e) => {
      if (e.target.matches(".ok-rate")) return;
      const text = e.clipboardData.getData("text/plain");
      if (!/[\t\n,;]/.test(text)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      clearAll();
      anchor = period(e.target.closest("tr").cells[0].textContent) ?? base + 1;
      raw.value = text;
      check();
      by("ok-import").open = true;
      by("importer").scrollIntoView();
    },
    true,
  );
  applyBtn.onclick = () => {
    if (refreshImport()) return;
    if (!parsed.length || (warning && !by("agree").checked) || raw.value !== cache) {
      check();
      return;
    }
    if (by("freq").value === "Annual") {
      for (const [q, g, u] of parsed)
        for (const [k, n] of [
          ["g", g],
          ["u", u],
        ]) {
          const x = by(k + defaults.years.indexOf(q));
          x.value = n;
          x.dispatchEvent(new Event("input"));
        }
      showAnnual(true);
    } else {
      by("okun-calibrator").mergeImport(parsed);
      modified = true;
      showAnnual(false);
    }
    clearAll();
  };
  by("choose").onclick = () => by("upload").click();
  by("upload").onchange = async () => {
    const file = by("upload").files[0];
    if (!file) return;
    clearAll();
    const current = serial;
    if (file.size > 8000000) {
      msg.textContent = "Choose a workbook under 8 MB.";
      return;
    }
    if (/\.(csv|tsv|txt)$/i.test(file.name)) {
      const buf = await file.arrayBuffer();
      if (current !== serial) return;
      const bytes = new Uint8Array(buf);
      raw.value = new TextDecoder(bytes[0] === 255 && bytes[1] === 254 ? "utf-16le" : "utf-8").decode(buf);
      check();
      return;
    }
    if (!/\.(xlsx|xlsm|xls)$/i.test(file.name)) {
      msg.textContent = "Choose Excel, CSV or text.";
      return;
    }
    worker = new Worker(new URL("./okun-workbook.js?v=2", import.meta.url));
    let timer;
    function send(data) {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (current === serial) {
          stopFile();
          msg.textContent = "Workbook took too long to read. Paste a smaller range.";
        }
      }, 9000);
      worker.postMessage(data);
    }
    const sheets = by("sheets");
    sheets.onchange = () => {
      invalidate();
      raw.value = "";
      msg.textContent = "Reading worksheet…";
      send({ name: sheets.value });
    };
    worker.onerror = () => {
      clearTimeout(timer);
      msg.textContent = "Unable to read workbook. Try pasting the cells.";
    };
    worker.onmessage = ({ data }) => {
      if (current !== serial) return;
      clearTimeout(timer);
      if (data.error) {
        msg.textContent = data.error;
        return;
      }
      if (data.names) {
        sheets.replaceChildren(...data.names.map((n) => new Option(n, n)));
        sheets.hidden = false;
        sheets.onchange();
        return;
      }
      raw.value = data.text;
      sourceWarning = [
        data.formula && "Using saved formula results. Recalculate in Excel before importing.",
        data.skippedColumns && "Empty columns were skipped. Check for missing periods.",
        data.hidden && "Hidden rows or columns are included. Check the preview before applying.",
      ].filter(Boolean).join("\n");
      check();
    };
    msg.textContent = "Opening workbook…";
    send({ file });
  };
  const model = by("okun-calibrator"),
    rowsEl = by("ok-rows"),
    fitEl = by("ok-fit");
  const mainTitle = $("#ok-title");
  mainTitle.insertAdjacentHTML("beforebegin", "<div id=topline></div>");
  by("topline").append(mainTitle, by("modes"));
  root.prepend(by("topline"));
  by("topline").after(by("annual"));
  by("topline").insertAdjacentHTML(
    "beforeend",
    "<div id=history><span id=saved>Local draft</span><button id=back>Undo</button><button id=forward>Redo</button></div>",
  );
  $(".ok-assumptions").insertAdjacentHTML(
    "afterend",
    "<details id=advanced><summary>More assumptions</summary><div id=more></div></details>",
  );
  for (const key of ["start", "long-u", "long-g"]) by("more").append(by("ok-" + key).closest("label"));
  $(".ok-assumptions").prepend(by("ok-coefficient").closest("label"));
  $(".ok-path-head").prepend(fitEl);
  $(".ok-path-actions").insertAdjacentHTML("beforeend",
    '<span class="ok-direction-key"><span>▲ Too high</span><span>▼ Too low</span></span>');
  $(".ok-path-actions").append(by("ok-terms"));
  $(".ok-extras").prepend(by("advanced"), by("ok-gdp-trend"), by("ok-trend"), by("ok-help"));
  const mappingEl = by("mapping");
  mappingEl.insertAdjacentHTML(
    "afterbegin",
    "<details id=settings><summary>Adjust import settings</summary></details>",
  );
  for (const bar of mappingEl.querySelectorAll(".bar")) by("settings").append(bar);
  $(".ok-path-actions").insertAdjacentHTML(
    "afterend",
    '<div id=pager><button id=prev aria-label="Previous quarter">‹</button><select aria-label="Quarter" id=quarterPick></select><button id=next aria-label="Next quarter">›</button><button id=allq>All quarters</button></div><div id=celltools class=editbar hidden><span id=cellname></span><button id=resetcell></button></div>',
  );
  by("years").insertAdjacentHTML("afterend", "<button id=yearreset hidden></button>");
  root.classList.add("single");
  by("history").append(by("ok-close"));
  let currentQ = base + 1,
    focused = null,
    annualField = null,
    toastTimer;
  const fieldNames = [
    "GDP growth",
    "Unemployment",
    "Natural rate (u*)",
    "Potential growth (g*)",
    "β × output gap",
    "Unemployment gap",
  ];
  function say(text) {
    by("toast").textContent = text;
    by("toast").hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (by("toast").hidden = true), 3200);
  }
  function refresh() {
    by("annual-pending").hidden = !annualState().pending;
    refreshImport();
    const list = [...rowsEl.rows],
      pick = by("quarterPick");
    if (!list.length) return;
    if (!list.some((r) => +r.dataset.period === currentQ)) currentQ = +list[0].dataset.period;
    if (pick.options.length !== list.length || pick.options[0]?.value !== list[0].dataset.period)
      pick.replaceChildren(...list.map((r) => new Option(r.cells[0].textContent, r.dataset.period)));
    pick.value = currentQ;
    by("prev").disabled = pick.selectedIndex === 0;
    by("next").disabled = pick.selectedIndex === list.length - 1;
    for (const r of list) {
      r.classList.toggle("selected", +r.dataset.period === currentQ);
      for (let j = 1; j < 7; j++) {
        const c = r.cells[j],
          x = c.querySelector("input");
        c.dataset.name = fieldNames[j - 1] + (j > 4 ? " (pp)" : " (%)");
        if (!x) continue;
        if (j <= 2)
          x.classList.toggle(
            "modified",
            !x.readOnly &&
              x.dataset.sep === undefined &&
              x.value !== "" &&
              Number(model.sepCell(x)) !== Number(x.value),
          );
        const l = c.querySelector(".ok-adjustment-label");
        if (l && !l.hidden) {
          l.removeAttribute("aria-hidden");
          l.tabIndex = 0;
          l.setAttribute("role", "button");
          l.setAttribute("aria-label", fieldNames[j - 1] + " " + x.getAttribute("aria-description"));
        }
      }
    }
    const done = by("ok-hint").textContent === "Balanced fit";
    fitEl.textContent = done ? "✓  Balanced fit" : "Fit by adjusting u* and g*";
    fitEl.classList.toggle("done", done);
    // A cleared forecast can be restored individually without resetting the other quarters.
    by("celltools").hidden = !focused?.isConnected || focused.readOnly ||
      (focused.value.trim() !== "" && !focused.classList.contains("modified"));
    if (!by("celltools").hidden) {
      by("cellname").textContent =
        focused.closest("tr").cells[0].textContent +
        " · " +
        (focused.closest("td").cellIndex === 1 ? "GDP" : "Unemp.");
      by("resetcell").textContent = "Use SEP " + model.sepCell(focused) + "%";
    }
    by("yearreset").hidden = !annualField?.isConnected || !annualField?.classList.contains("edited");
    if (!by("yearreset").hidden)
      by("yearreset").textContent =
        "Reset " + annualField.getAttribute("aria-label") + " to " + annualField.defaultValue + "%";
  }
  function navigate(q) {
    currentQ = q;
    focused = null;
    refresh();
    model.inspectQ(q);
  }
  by("prev").onclick = () => navigate(currentQ - 1);
  by("next").onclick = () => navigate(currentQ + 1);
  by("quarterPick").onchange = (e) => navigate(+e.target.value);
  by("allq").onclick = () => {
    let single = root.classList.toggle("single");
    by("allq").textContent = single ? "All quarters" : "One quarter";
    if (!single) rowsEl.querySelector(".selected").scrollIntoView({ block: "nearest" });
  };
  rowsEl.addEventListener("focusin", (e) => {
    if (e.target.matches("input:not(.ok-rate)")) {
      focused = e.target;
      currentQ = +focused.closest("tr").dataset.period;
      refresh();
    }
  });
  by("years").addEventListener("focusin", (e) => {
    annualField = e.target;
    refresh();
  });
  by("yearreset").onclick = () => {
    annualField.value = annualField.defaultValue;
    annualField.dispatchEvent(new Event("input", { bubbles: true }));
  };
  by("resetcell").onclick = () => {
    model.sepCell(focused, true);
    modified = true;
    refresh();
  };
  by("closeTip").onclick = () => by("advice").close();
  function advise(l) {
    const cell = l.closest("td"),
      x = cell.querySelector("input"),
      ad = x.getAttribute("aria-description");
    if (!ad) return;
    const name = fieldNames[cell.cellIndex - 1],
      price = cell.dataset.implied;
    by("period").textContent = cell.closest("tr").cells[0].textContent;
    by("reason").textContent = name + " is " + l.textContent.toLowerCase();
    by("details").textContent =
      "Current value " +
      x.value.replace("%", "") +
      "%. The model implies " +
      price +
      "%, a difference of " +
      cell.dataset.diff +
      " percentage points." +
      (cell.cellIndex > 2 ? " Applying this rate locks it for the next fit." : "");
    by("accept").textContent = "Use " + price + "%";
    by("accept").onclick = () => {
      by("advice").close();
      x.value = price;
      x.dispatchEvent(new Event("input", { bubbles: true }));
      if (cell.cellIndex < 3) focused = x;
      refresh();
    };
    by("advice").showModal();
  }
  rowsEl.addEventListener("click", (e) => {
    if (e.target.matches(".ok-adjustment-label")) advise(e.target);
  });
  rowsEl.addEventListener("keydown", (e) => {
    if (e.target.matches(".ok-adjustment-label") && ["Enter", " "].includes(e.key)) {
      e.preventDefault();
      advise(e.target);
    }
  });
  fitEl.addEventListener("click", () => {
    refresh();
    if (!fitEl.classList.contains("done")) return;
    const closed = by("ok-check-title").textContent.includes("gaps close");
    say(closed ? "✓  Fit complete · Both gaps close" : "✓  Fit complete · Review closing gaps");
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
      for (const node of root.querySelectorAll("#ok-rows .ok-rate,#ok-charts svg,#ok-check"))
        node.animate(
          [
            { opacity: 0.25, transform: "translateY(5px)" },
            { opacity: 1, transform: "translateY(0)" },
          ],
          { duration: 380, easing: "ease-out" },
        );
    }
  });
  // Drafts belong to a specific forecast vintage and base quarter.
  const keyName = "eh.okun.v1." + sep.date + "." + base,
    past = [],
    future = [];
  let previous = "",
    restoring = false,
    lastEdit = null,
    lastTime = 0;
  function capture() {
    return JSON.stringify({
      s: model.snapshot(),
      annual: [...by("years").querySelectorAll("input")].map((x) => x.value),
      appliedAnnual,
      modified,
    });
  }
  function buttons() {
    by("back").disabled = !past.length;
    by("forward").disabled = !future.length;
  }
  function persist() {
    try {
      localStorage.setItem(keyName, previous);
      by("saved").textContent = "Saved locally";
    } catch {
      by("saved").textContent = "Session only";
    }
  }
  function track(target) {
    if (restoring) return;
    const data = capture();
    if (previous !== data) {
      const now = Date.now();
      if (!target || lastEdit !== target || now - lastTime > 1500) {
        past.push(previous);
        if (past.length > 80) past.shift();
      }
      lastEdit = target;
      lastTime = now;
      future.length = 0;
      previous = data;
      persist();
    }
    buttons();
    refresh();
  }
  function recover(data) {
    restoring = true;
    try {
      const snap = JSON.parse(data);
      if (!snap.s || !Array.isArray(snap.annual) || snap.annual.length !== defaults.years.length * 2)
        throw Error("invalid");
      model.recover(snap.s);
      resetAnnual();
      [...by("years").querySelectorAll("input")].forEach((x, i) => {
        x.value = snap.annual[i];
        markAnnualEdit(x);
      });
      if ($("#years .edited")) by("source").textContent = "Edited from " + vintage;
      // Older drafts stored only a pending flag. Keep any unapplied edits.
      appliedAnnual = snap.appliedAnnual === undefined
        ? (snap.pendingAnnual ? null : annualState().values)
        : snap.appliedAnnual;
      modified = snap.modified;
      if (annualState().pending && $("#annual").hidden) showAnnual(true);
      previous = capture();
      lastEdit = null;
      focused = null;
      annualField = null;
      refresh();
      buttons();
    } finally {
      restoring = false;
    }
  }
  function step(from, to) {
    if (!from.length) return;
    to.push(previous);
    recover(from.pop());
    persist();
  }
  by("back").onclick = () => step(past, future);
  by("forward").onclick = () => step(future, past);
  root.addEventListener("input", (e) => {
    if (e.target.closest(".ok-workspace,#advanced,#years") && e.target.matches("input")) track(e.target);
  });
  root.addEventListener("change", (e) => {
    if (e.target.matches("#okun-calibrator select")) track(null);
  });
  root.addEventListener("click", (e) => {
    if (e.target.closest("button") && !e.target.closest("#history")) track(null);
  });
  root.addEventListener("paste", (e) => {
    if (e.target.matches(".ok-rate")) queueMicrotask(() => track(null));
  });
  root.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && !e.target.closest("#importer") && e.key.toLowerCase() === "z") {
      e.preventDefault();
      by(e.shiftKey ? "forward" : "back").click();
    }
  });
  previous = capture();
  refresh();
  buttons();
  try {
    const old = localStorage.getItem(keyName);
    if (old) {
      recover(old);
      by("saved").textContent = "Draft restored";
      if (!annualState().pending && (modified || model.snapshot().balanced)) showAnnual(false);
      say("Restored your local forecast");
    }
  } catch {
    by("saved").textContent = "Session only";
  }
  // The tab's active editor is separate from the shared, vintage-specific draft.
  // Restoring a view must never apply a draft or overwrite quarterly edits.
  if (saved?.vintage === keyName && typeof saved.annual === "boolean")
    showAnnual(saved.annual || annualState().pending);
  ready = true;
  root.entryView = () => ({vintage:keyName, annual:!$("#annual").hidden});
  new MutationObserver(() => {
    if (!mappingEl.hidden && by("sample").childElementCount === 0) by("settings").open = true;
  }).observe(by("notice"), { childList: true });

  return () => {
    stopFile();
    clearTimeout(toastTimer);
  };
}
