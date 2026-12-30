// Inlined by stage_release_days. Only build an image when a chart is requested.
const chartPreview = $("#chart-preview");
const chartImage = chartPreview.querySelector("img");
const chartActions = chartPreview.querySelector(".chart-actions");
const chartMessage = $("#chart-message");
const sendChart = $("#send-chart"), copyChart = $("#copy-chart"), saveChart = $("#save-chart");
let chartFile, previewOrigin, previewRequest = 0;

function addChartShare(article, measure, releaseDate) {
  const heading = article.querySelector("h3");
  const title = heading.textContent;
  const split = title.lastIndexOf(" ") + 1;
  const end = document.createElement("span");
  end.className = "share-end";
  end.textContent = title.slice(split);
  const button = document.createElement("button");
  button.type = "button";
  button.className = "share-chart";
  button.setAttribute("aria-label", "Share chart, " + title + " · " + measure.unit);
  button.setAttribute("aria-haspopup", "dialog");
  button.onclick = () => previewChart(article, measure, releaseDate);
  end.append(button);
  heading.setAttribute("aria-label", title);
  heading.replaceChildren(title.slice(0, split), end);
}

// The same renderer supplies all marks, labels, benchmark values and gaps.
// Keep a constant export width even when sharing from a narrow phone.
async function chartPNG(article, caption) {
  const plot = article.querySelector(".plot");
  const view = plot.viewBox.baseVal;
  const width = 540, ratio = width / view.width, height = view.height * ratio;
  const scale = 3, pad = 20;
  const labels = [...plot.querySelectorAll("text")];
  // Paint text with the page's loaded Source Sans font. An SVG used as an
  // image cannot load the page's web fonts or inherit its CSS.
  labels.forEach(label => label.remove());
  plot.setAttribute("width", width * scale);
  plot.setAttribute("height", height * scale);
  const marks = new Image();
  marks.src = "data:image/svg+xml;charset=utf-8," +
    encodeURIComponent(new XMLSerializer().serializeToString(plot));
  await marks.decode();

  const canvas = document.createElement("canvas");
  canvas.width = (width + 2 * pad) * scale;
  canvas.height = (height + 280) * scale;
  const ctx = canvas.getContext("2d");
  ctx.scale(scale, scale);
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.translate(pad, 0);
  const ink = "#162b3d", soft = "#587083";
  function text(value, x, y, font, color, align = "left", limit = width) {
    ctx.font = font + " S, Arial, sans-serif";
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.fillText(value, x, y, limit);
    return ctx.measureText(value).width;
  }
  const stat = article.querySelector(".stat");
  const change = article.querySelector(".jobs-flows .head > b");
  if (change) text(change.textContent, width, 35, "650 22px", change.style.color, "right");
  const room = change ? width - 120 : stat ? width - 102 : width;
  text(article.querySelector("h3").textContent, 0, 34, "620 20px", ink, "left", room);
  const unit = article.querySelector(".head > div:first-child small");
  if (unit) text(unit.textContent, 0, 53, "14px", soft, "left", room);
  if (stat) {
    const value = stat.querySelector("b");
    text(value.textContent, width, 36, "650 25px", value.style.color, "right");
    text(stat.querySelector("small").textContent, width, 54, "14px", soft, "right");
  }
  const top = unit || stat ? 62 : 46;
  ctx.drawImage(marks, 0, top, width, height);
  ctx.save();
  ctx.translate(0, top);
  ctx.scale(ratio, ratio);
  for (const label of labels) {
    const x = +label.getAttribute("x"), y = +label.getAttribute("y");
    if (change) {
      // Keep the direction colors and the bold destination of each net movement.
      const color = label.getAttribute("fill");
      const prefix = label.firstChild.textContent;
      const advance = text(prefix, x, y, label.getAttribute("font-weight") + " 11.5px",
        color, label.getAttribute("text-anchor"));
      if (label.firstElementChild) text(label.firstElementChild.textContent, x + advance, y, "650 11.5px", color);
      continue;
    }
    const font = label.matches(".num") ? "680 17px" :
      label.matches(".end") || label.style.fontWeight ? "600 14px" : "13px";
    const anchor = label.getAttribute("text-anchor");
    text(label.textContent, x, y,
      font, label.style.fill || "#5b7182", anchor === "middle" ? "center" : anchor || "left");
  }
  ctx.restore();
  let y = top + height, x = 0;
  for (const entry of article.querySelectorAll(".key span, .baseline span")) {
    const swatch = entry.style.getPropertyValue("--c");
    const dash = entry.querySelector("i");
    const value = entry.querySelector("em");
    const name = value ? value.previousSibling?.textContent.trim() || "" : entry.textContent;
    const inset = swatch ? 14 : dash ? 22 : 0;
    ctx.font = "14px S, Arial, sans-serif";
    const size = inset + ctx.measureText(entry.textContent).width + 8;
    // When the latest readings need a key, keep averages on their own row.
    if (entry.classList.contains("period") || x + size > width) x = 0;
    if (!x) y += 21;
    if (swatch) {
      ctx.fillStyle = swatch;
      ctx.fillRect(x, y - 9, 9, 9);
    } else if (dash) {
      ctx.fillStyle = "#354d63";
      for (let i = 0; i < 3; i++) ctx.fillRect(x + i * 6, y - 5, 4, 1.5);
    }
    x += inset;
    x += text(name, x, y, "14px", soft);
    if (value) {
      if (name) x += 5;
      x += text(value.textContent, x, y, "600 14px", value.style.color || ink);
    }
    x += 15;
  }
  for (const note of article.querySelectorAll(":scope > small")) {
    text(note.textContent, 0, y += 20, "13px", soft);
  }
  // The report footer isn't included when a single chart is shared.
  const gaps = gapNote(article);
  if (gaps) text(gaps, 0, y += 20, "13px", soft);
  ctx.fillStyle = "#dce5ec";
  ctx.fillRect(0, y + 15, width, 1);
  const logo = $(".home img");
  const showLogo = logo.naturalWidth && location.protocol !== "file:";
  if (showLogo) ctx.drawImage(logo, 0, y + 27, 14, 14);
  text("EconHeatmap", showLogo ? 19 : 0, y + 39, "600 15px", "#506477");
  text(caption, width, y + 39, "14px", soft, "right", width - 120);
  const image = document.createElement("canvas");
  image.width = canvas.width;
  image.height = (y + 55) * scale;
  image.getContext("2d").drawImage(canvas, 0, 0);
  return new Promise((resolve, reject) => image.toBlob(blob =>
    blob ? resolve(blob) : reject(new Error("PNG export failed")), "image/png"));
}

async function previewChart(article, measure, releaseDate) {
  clearReading();
  // close fires asynchronously. A fast reopen must never expose the last file.
  clearChartFile();
  previewOrigin = { article, edition: download.download };
  const request = ++previewRequest;
  const report = tabs[page];
  const label = report === "jobs" ? "Jobs" : report.toUpperCase();
  const source = $("#publication a")?.textContent.replace(" ↗", "");
  const issued = $("#publication time")?.textContent || (report === "gdp" ? "Released " + $(".date").textContent : "");
  const caption = [label, releaseDate, issued, source].filter(Boolean).join(" · ");
  const title = article.querySelector("h3").textContent;
  const filename = download.download.slice(0, -4) + "-" +
    (title + "-" + measure.unit).replace(/[^a-z0-9]+/gi, "-").replace(/-$/, "") + ".png";
  chartMessage.textContent = "Preparing chart…";
  chartPreview.showModal();
  try {
    const snapshot = draw(measure, 540);
    const notes = new Set([...snapshot.querySelectorAll(":scope > small")].map(node => node.textContent));
    for (const note of article.querySelectorAll(":scope > small:not(.unavailable)")) {
      if (!notes.has(note.textContent)) snapshot.append(note.cloneNode(true));
    }
    const blob = await chartPNG(snapshot, caption);
    if (request !== previewRequest || !chartPreview.open) return;
    chartFile = new File([blob], filename, { type: "image/png" });
    chartImage.alt = title + " · " + measure.unit + " · " + caption;
    chartImage.src = saveChart.href = URL.createObjectURL(chartFile);
    saveChart.download = filename;
    chartActions.hidden = false;
    chartMessage.textContent = "";
    // A blocked platform API must not disable the download or the other action.
    try {
      sendChart.hidden = !(navigator.share && navigator.canShare?.({ files: [chartFile] }));
    } catch {
      sendChart.hidden = true;
    }
    try {
      copyChart.hidden = !(navigator.clipboard?.write && window.ClipboardItem);
    } catch {
      copyChart.hidden = true;
    }
  } catch {
    if (request === previewRequest && chartPreview.open)
      chartMessage.textContent = "Couldn’t prepare the chart. Close and try again.";
  }
}

// Call the platform APIs directly on the tap, while user activation is valid.
sendChart.onclick = async () => {
  const file = chartFile;
  try {
    await navigator.share({ files: [file] });
    if (chartFile === file) chartPreview.close();
  } catch (error) {
    if (chartFile === file && error.name !== "AbortError")
      chartMessage.textContent = "Sharing unavailable. Download the PNG instead.";
  }
};
copyChart.onclick = async () => {
  const file = chartFile;
  try {
    await navigator.clipboard.write([new ClipboardItem({ "image/png": file })]);
    if (chartFile === file) chartMessage.textContent = "Image copied.";
  } catch {
    if (chartFile === file) chartMessage.textContent = "Copy unavailable. Download the PNG instead.";
  }
};
chartPreview.onclick = event => {
  if (event.target === chartPreview) chartPreview.close();
};
function clearChartFile() {
  chartFile = null;
  const url = chartImage.getAttribute("src");
  chartImage.removeAttribute("src");
  saveChart.removeAttribute("href");
  saveChart.removeAttribute("download");
  chartActions.hidden = true;
  // Let WebKit finish pending reads after a rapid close or download.
  if (url) setTimeout(() => URL.revokeObjectURL(url), 1000);
}
chartPreview.onclose = () => {
  if (chartPreview.open) return;
  previewRequest++;
  clearChartFile();
  // Rotation can replace the entire grid, including the dialog's return target.
  const origin = previewOrigin;
  previewOrigin = null;
  if (!origin || origin.article.isConnected || origin.edition !== download.download) return;
  const label = origin.article.querySelector(".share-chart").getAttribute("aria-label");
  const button = [...document.querySelectorAll(".share-chart")].find(
    el => el.getAttribute("aria-label") === label);
  if (button) {
    button.focus({ preventScroll: true });
    button.closest("article").scrollIntoView({ block: "center" });
  }
};
