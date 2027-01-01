import assert from "node:assert/strict";
import {readdirSync, readFileSync} from "node:fs";
import test from "node:test";
import {gdpContributions} from "./gdp-contributions.mjs";

const folder = new URL("./gdp-packets/", import.meta.url);
const packet = name => JSON.parse(readFileSync(new URL(name, folder), "utf8"));

test("the public asset preserves the latest estimate's full history and rounding", () => {
  const latest = readdirSync(folder).filter(name => name.endsWith(".json")).map(packet)
    .sort((a, b) => a.period.localeCompare(b.period) || a.stage - b.stage).at(-1);
  const {period, stage, released, values} = latest;
  const dates = values.A191RL.map((_, i) => new Date(Date.UTC(1990, 3 * i + 3, 0)).toISOString().slice(0, 7));
  const asset = JSON.parse(readFileSync(new URL("../assets/gdp-contributions.json", import.meta.url), "utf8"));
  assert.deepEqual(asset, {
    period, stage, released, dates,
    consumption: values.DPCERY, business: values.A008RY, housing: values.A011RY,
    inventories: values.A014RY, trade: values.A019RY, government: values.A822RY, gdp: values.A191RL,
  });
  assert.deepEqual(gdpContributions(), asset);
});

test("rejects invalid dates, estimates, and incomplete histories", () => {
  const source = packet("2026Q3-3.json");
  for (const released of ["2026-09-30", "2026-11-31", "2026-12"]) {
    assert.throws(() => gdpContributions({...source, released}), /release date/);
  }
  assert.throws(() => gdpContributions({...source, period: "2026Q5"}), /period/);
  assert.throws(() => gdpContributions({...source, stage: 4}), /stage/);
  source.values.A011RY.pop();
  assert.throws(() => gdpContributions(source), /A011RY/);
  source.values.A011RY.push(null);
  assert.throws(() => gdpContributions(source), /A011RY/);
});

test("checks historical totals within BEA rounding bounds without changing GDP", () => {
  const source = packet("2026Q3-3.json");
  const {values} = source;
  for (const code of ["DPCERY", "A008RY", "A011RY", "A014RY", "A019RY", "A822RY"]) values[code][0] = 0;
  values.A191RL[0] = 1.1;
  values.DPCERY[0] = 1.02;
  assert.equal(gdpContributions(source).gdp[0], 1.1);
  values.DPCERY[0] = 1.01;
  assert.throws(() => gdpContributions(source), /1990-03/);
});
