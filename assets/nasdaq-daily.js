(() => {
  const panel = document.getElementById("nasdaq-daily");
  const status = document.getElementById("nasdaq-daily-status");
  const formatDay = day => new Intl.DateTimeFormat("en-US", {
    month: "short", day: "numeric", year: "numeric", timeZone: "UTC"
  }).format(new Date(day + "T00:00:00Z"));
  const dollars = new Intl.NumberFormat("en-US", {style: "currency", currency: "USD"});
  const percent = new Intl.NumberFormat("en-US", {maximumFractionDigits: 2, minimumFractionDigits: 2, signDisplay: "exceptZero"});
  let selectedTracker = false;
  let loading = false;
  let chart;
  window.NasdaqDaily = {
    syncSelection(ids) {
      const active = ids.some(id => id === "oneq_total_return" || id === "qqqm_total_return");
      if (active && !selectedTracker) panel.open = true;
      selectedTracker = active;
    }
  };
  panel.addEventListener("toggle", async () => {
    if (!panel.open || loading || chart) return;
    loading = true;
    status.textContent = "Loading closing prices…";
    try {
      const response = await fetch("assets/nasdaq-daily.json", {cache: "no-cache"});
      if (!response.ok) throw new Error("Prices unavailable");
      const rows = await response.json();
      const baseline = rows[0], last = rows.at(-1);
      const change = (row, index) => 100 * (row[index] / baseline[index] - 1);
      const body = panel.querySelector("tbody");
      body.replaceChildren();
      for (const row of rows.slice(1).reverse()) {
        const tr = body.insertRow();
        [formatDay(row[0]), dollars.format(row[1]), dollars.format(row[2])].forEach(value => {
          tr.insertCell().textContent = value;
        });
      }
      document.getElementById("nasdaq-daily-content").hidden = false;
      chart = new Chart(document.getElementById("nasdaq-price-chart"), {
        type: "line",
        data: {
          labels: rows.map(row => formatDay(row[0])),
          datasets: ["ONEQ", "QQQM"].map((label, i) => ({
            label, data: rows.map(row => change(row, i + 1)),
            borderColor: i ? "#aa530e" : "#265d7c", borderDash: i ? [6, 3] : [],
            borderWidth: 2, pointRadius: 2
          }))
        },
        options: {
          responsive: true, maintainAspectRatio: false, animation: false,
          interaction: {mode: "index", intersect: false},
          scales: {y: {title: {display: true, text: "Price change (%)"}}, x: {ticks: {maxTicksLimit: 5}}},
          plugins: {tooltip: {callbacks: {label: item => item.dataset.label + " " + percent.format(item.parsed.y) + "%"}}}
        }
      });
      status.textContent = "Through " + formatDay(last[0]) + ", ONEQ " + percent.format(change(last, 1)) +
        "% and QQQM " + percent.format(change(last, 2)) + "% since the " + formatDay(baseline[0]) + " close. Price changes exclude dividends.";
    } catch {
      status.textContent = "Daily prices could not be loaded. Close and reopen this section to retry.";
    } finally {
      loading = false;
    }
  });
})();
