(() => {
  const day = 86400000;
  for (const link of document.querySelectorAll(
    ".release-links a[data-released]",
  )) {
    const start = Date.parse(link.dataset.released);
    if (!Number.isFinite(start)) continue;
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
