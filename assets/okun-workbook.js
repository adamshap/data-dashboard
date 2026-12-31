// Parse locally. Never evaluate workbook formulas or macros.
importScripts("./sheetjs-0.20.3.js");
// Excel scales only unescaped percent tokens in the active numeric section.
// A quoted or escaped sign labels an already-scaled value.
function percentValue(value, format, key) {
  const sections = format.replace(/"[^"]*"|[\\_*]./g, token => token.includes("%") ? "P" : "").split(";");
  const active = sections.slice(0, 3).find((section, i) => {
    const condition = section.match(/\[(<=|>=|<>|<|>|=)([+-]?(?:\d+\.?\d*|\.\d+))\]/);
    if (condition) {
      const n = Number(condition[2]);
      return {"<":value<n, ">":value>n, "<=":value<=n, ">=":value>=n, "=":value===n, "<>":value!==n}[condition[1]];
    }
    if (i && sections[0].match(/\[[<>=]/)) return true;
    return i === (value === 0 && sections.length >= 3 ? 2 : value < 0 && sections.length >= 2 ? 1 : 0);
  });
  if (active == null || /%.*%/.test(active))
    throw Error("Check the percentage format in " + key + " or paste its displayed value.");
  if (active.includes("%")) return +(value * 100).toPrecision(15) + "%";
  return active.includes("P") ? value + "%" : value;
}
let book, source;
onmessage = async ({ data }) => {
  try {
    if (data.file) {
      source = await data.file.arrayBuffer();
      book = XLSX.read(source, {
        type: "array",
        sheetStubs: true,
        cellDates: true,
        cellNF: true, cellStyles: true,
        sheetRows: 452,
      });
      postMessage({ names: book.SheetNames });
      return;
    }
    let sheet = book.Sheets[data.name];
    if (!sheet?.["!ref"]) throw Error("Empty worksheet. Choose another sheet.");
    const range = XLSX.utils.decode_range(sheet["!fullref"] || sheet["!ref"]);
    if (
      range.e.r - range.s.r > 449 ||
      range.e.c - range.s.c > 449 ||
      (range.e.r - range.s.r + 1) * (range.e.c - range.s.c + 1) > 25000
    )
      throw Error("Choose a smaller worksheet or paste just the forecast cells.");
    // SheetJS limits absolute row numbers, not the height of the used range.
    if (range.e.r >= 452) {
      if (range.e.r >= 4096) throw Error("Paste the forecast cells or move the table closer to the top of the sheet.");
      sheet = XLSX.read(source, {
        type: "array", sheetStubs: true, cellDates: true, cellNF: true, cellStyles: true,
        sheets: [data.name], sheetRows: range.e.r + 1,
      }).Sheets[data.name];
    }
    let lines = [],
      formula = false;
    for (let i = range.s.r; i <= range.e.r; i++) {
      let row = [];
      for (let j = range.s.c; j <= range.e.c; j++) {
        let key = XLSX.utils.encode_cell({ r: i, c: j }),
          c = sheet[key],
          v = c?.v ?? "";
        if (c?.f) {
          formula = true;
          if (v === "" || c.t === "z") v = "#NO SAVED RESULT";
        }
        if (c?.t === "e") v = c.w || "#ERROR";
        // SheetJS represents date cells in UTC. The calendar day determines the quarter.
        if (c?.t === "d" && v instanceof Date)
          v = [
            v.getUTCFullYear(),
            String(v.getUTCMonth() + 1).padStart(2, "0"),
            String(v.getUTCDate()).padStart(2, "0"),
          ].join("-");
        if (c?.t === "n" && c.z?.includes("%")) v = percentValue(v, c.z, key);
        const text = String(v).replace(/[\t\r\n]+/g, " ");
        row.push(text.includes('"') ? '"' + text.replaceAll('"', '""') + '"' : text);
      }
      lines.push(row);
    }
    const filled = row => row.some(v => v.trim());
    while (lines.length && !filled(lines.at(-1))) lines.pop();
    while (lines.length && !filled(lines[0])) lines.shift();
    if (!lines.length) throw Error("Empty worksheet. Choose another sheet.");
    const cols = lines[0]?.map((_, j) => j).filter((j) => lines.some((r) => r[j].trim())) || [];
    const hidden = sheet["!rows"]?.some(row => row?.hidden) || sheet["!cols"]?.some(col => col?.hidden);
    const skippedColumns = cols.at(-1) - cols[0] + 1 !== cols.length;
    postMessage({ hidden: !!hidden, skippedColumns, text: lines.map((r) => filled(r) ? cols.map((j) => r[j]).join("\t") : "").join("\n"), formula });
  } catch (e) {
    postMessage({
      error: data.file ? "Could not read this workbook. Try an unencrypted Excel file or CSV." : e.message,
    });
  }
};
