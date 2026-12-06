import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

/**
 * A trader who can read "$400 at risk" on the row expects the ratio beside it.
 * The rule: every per-trade surface shows R when the trade has a risk, and marks
 * it when that risk came from the risk rule rather than from the trade. Averages
 * and scores keep reading a recorded stop only — a rule is not a measurement, but
 * it is not a reason to hide the number either.
 */

const bundle = await build({
  entryPoints: {
    risk: new URL("../src/lib/risk.ts", import.meta.url).pathname,
  },
  bundle: true,
  format: "esm",
  platform: "neutral",
  write: false,
});
const { displayRisk, recordedRisk, maxExitR } = await import(
  `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`
);

const trade = (over = {}) => ({
  symbol: "MNQ", direction: "long", quantity: 10, entryPrice: 27010, exitPrice: 27059,
  stopLoss: 26990, pnl: 980, pnlPoints: 49, stopSource: "assumed", ...over,
});

test("an assumed stop shows its risk but gives no recorded R", () => {
  const t = trade();
  assert.equal(recordedRisk(t), null, "aggregates must not use a rule as a denominator");
  assert.equal(recordedRisk(t, { includeAssumed: true }), 400);
  assert.deepEqual(displayRisk(t), { dollars: 400, assumed: true });
});

test("the ratio against the shown risk is the number the trader expects", () => {
  const { dollars } = displayRisk(trade());
  assert.equal(trade().pnl / dollars, 2.45, "$980 over $400 at risk");
});

test("a stop the trade records is not marked, and reads the same either way", () => {
  const t = trade({ stopSource: "manual" });
  assert.equal(recordedRisk(t), 400);
  assert.deepEqual(displayRisk(t), { dollars: 400, assumed: false });
});

test("R (MAX) takes the risk the row shows, so the two numbers agree", async () => {
  // The maximum needs executed exits to measure; this fake trade has none, so the
  // contract asserted is the one that matters: Trade Detail passes the displayed
  // risk into maxExitR instead of letting it read its own denominator.
  const { readFileSync } = await import("node:fs");
  const detail = readFileSync(new URL("../src/views/tradeDetailView.ts", import.meta.url), "utf8");
  assert.ok(detail.includes("maxExitR(t, riskBasis)"));
  assert.equal(maxExitR(trade()), null, "without a recorded stop and without an override, MAX stays a dash");
});

test("the detail page and the ledger both read the shown risk, and only they", async () => {
  const { readFileSync } = await import("node:fs");
  const detail = readFileSync(new URL("../src/views/tradeDetailView.ts", import.meta.url), "utf8");
  const table = readFileSync(new URL("../src/lib/tradeTable.ts", import.meta.url), "utf8");
  assert.ok(detail.includes("const riskBasis = riskDollar;"));
  assert.ok(!detail.includes("tj-td-r-assumed"), "no marker: the row looks the same on every trade");
  assert.ok(!detail.includes("the risk your rule supplied"), "no hint line: no per-trade explanations");
  assert.ok(detail.includes('editableRow(execRisk, "Risk"'), "the risk row reads the same on every trade");
  assert.ok(table.includes("tradeRShown(t)"));
  assert.ok(table.includes("recordedRisk(t)"), "tradeR itself still needs a recorded stop");
});
