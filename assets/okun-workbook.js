// Parse locally. Never evaluate workbook formulas or macros.
importScripts("./sheetjs-0.20.3.js");
let book;
onmessage = async ({ data }) => {
  try {
    if (data.file) {
      book = XLSX.read(await data.file.arrayBuffer(), {
        type: "array",
        sheetStubs: true,
        cellDates: true,
        cellNF: true,
        sheetRows: 452,
      });
      postMessage({ names: book.SheetNames });
      return;
    }
    const sheet = book.Sheets[data.name];
    if (!sheet?.["!ref"]) throw Error("Empty worksheet. Choose another sheet.");
    const range = XLSX.utils.decode_range(sheet["!fullref"] || sheet["!ref"]);
    if (
      range.e.r - range.s.r > 449 ||
      range.e.c - range.s.c > 449 ||
      (range.e.r - range.s.r + 1) * (range.e.c - range.s.c + 1) > 25000
    )
      throw Error("Choose a smaller worksheet or paste just the forecast cells.");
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
        if (c?.t === "n" && c.z?.includes("%")) v = +(v * 100).toFixed(9) + "%";
        row.push(String(v).replace(/[\t\r\n]/g, " "));
      }
      if (row.some((v) => v.trim())) lines.push(row);
    }
    const cols = lines[0]?.map((_, j) => j).filter((j) => lines.some((r) => r[j].trim())) || [];
    postMessage({ text: lines.map((r) => cols.map((j) => r[j]).join("\t")).join("\n"), formula });
  } catch (e) {
    postMessage({
      error: data.file ? "Could not read this workbook. Try an unencrypted Excel file or CSV." : e.message,
    });
  }
};
