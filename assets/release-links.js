(() => {
  const day = 86400000;
  for (const link of document.querySelectorAll(
    ".release-links a[data-released]",
  )) {
    const stamp = link.dataset.released;
    const match = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.exec(stamp);
    if (!match) continue;
    const start = Date.parse(stamp);
    if (!Number.isFinite(start)) continue;
    // Date.parse silently rolls impossible dates into the following month.
    if (new Date(match[1]).toISOString().slice(0, 10) !== match[1]) continue;
    let timer;
    function refresh() {
      clearTimeout(timer);
      const age = Date.now() - start;
      link.querySelector("span").hidden = age < 0 || age >= day;
      if (age < day)
        timer = setTimeout(refresh, Math.min(day, age < 0 ? -age : day - age));
    }
    window.addEventListener("pageshow", refresh);
    document.addEventListener("visibilitychange", refresh);
    refresh();
  }
})();
