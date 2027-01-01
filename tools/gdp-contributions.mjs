// Run with node tools/gdp-contributions.mjs after capturing the BEA release.
import {readdirSync, readFileSync, writeFileSync} from "node:fs";
import {pathToFileURL} from "node:url";

const components = {
  consumption: "DPCERY",
  business: "A008RY",
  housing: "A011RY",
  inventories: "A014RY",
  trade: "A019RY",
  government: "A822RY",
};

function latestPacket() {
  const folder = new URL("./gdp-packets/", import.meta.url);
  // Fixed-width packet names sort by quarter first, then estimate number.
  const name = readdirSync(folder).filter(file => /^\d{4}Q[1-4]-[1-3]\.json$/.test(file)).sort().at(-1);
  if (!name) throw new Error("No dated GDP packets found");
  const packet = JSON.parse(readFileSync(new URL(name, folder), "utf8"));
  if (name !== `${packet.period}-${packet.stage}.json`) throw new Error(`GDP packet name mismatch: ${name}`);
  return packet;
}

export function gdpContributions({period, stage, released, values} = latestPacket()) {
  if (typeof period !== "string" || !/^\d{4}Q[1-4]$/.test(period) || period < "1990Q1" ||
      ![1, 2, 3].includes(stage)) throw new Error("Invalid GDP period or stage");

  // Each packet contains its own continuous history from 1990Q1.
  const count = (Number(period.slice(0, 4)) - 1990) * 4 + Number(period.at(-1));
  const months = ["03", "06", "09", "12"];
  const dates = Array.from({length: count}, (_, i) => `${1990 + Math.floor(i / 4)}-${months[i % 4]}`);
  if (typeof released !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(released) ||
      !Number.isFinite(Date.parse(released)) || new Date(released).toISOString().slice(0, 10) !== released ||
      released.slice(0, 7) <= dates.at(-1)) throw new Error(`Invalid GDP release date for ${period}`);

  const result = {period, stage, released, dates};
  for (const [key, code] of Object.entries({...components, gdp: "A191RL"})) {
    const series = values?.[code];
    if (!Array.isArray(series) || series.length !== count || !series.every(Number.isFinite)) {
      throw new Error(`Incomplete GDP series ${code} for ${period}`);
    }
    result[key] = series;
  }

  // Match gdp_release.py: BEA rounds six contributions to hundredths and GDP to tenths.
  const parts = Object.keys(components);
  for (const [i, date] of dates.entries()) {
    const total = parts.reduce((sum, key) => sum + result[key][i], 0);
    if (Math.abs(total - result.gdp[i]) > 0.081) throw new Error(`GDP contributions don't reconcile for ${date}`);
  }
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const asset = new URL("../assets/gdp-contributions.json", import.meta.url);
  writeFileSync(asset, JSON.stringify(gdpContributions()) + "\n");
}
