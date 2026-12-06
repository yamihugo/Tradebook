import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

/**
 * An open position is the number a trader most needs to read correctly: it is
 * what they still hold. The import receipt counted the *rows* that never closed —
 * so a single 3-contract fill reported "1", and two accounts holding 3 each
 * reported "2". The unit is contracts.
 *
 * (The owner's note: a trader normally imports at the end of the session, with
 * everything closed, and then nothing shows. When something IS open, the trade
 * stays open and is completed later in the execution editor — which only works if
 * the count told the truth about what is missing.)
 */

const bundle = await build({
  entryPoints: { csv: new URL("../src/csv.ts", import.meta.url).pathname },
  bundle: true,
  format: "esm",
  platform: "neutral",
  write: false,
  plugins: [
    {
      name: "obsidian-stub",
      setup(b) {
        b.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "stub" }));
        b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
          contents: "export class App {} export class TFile {} export const normalizePath = (p) => p;",
          loader: "js",
        }));
      },
    },
  ],
});
const csv = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`);

const HEADER = "Time,Symbol,Qty,Side,Order Type,Limit Price,Stop Price,Avg Price,Commission,Status";
const row = (time, symbol, qty, side, price, account) =>
  `"07/15/2026, ${time} EDT",${symbol},${qty},${side},Market,,,${price},0.00,Filled,${account}`;
const parse = (lines) =>
  csv.parseTradeovateCsv(
    [HEADER, ...lines].join("\n"),
    [],
    { sourceZone: "America/New_York", journalZone: "America/New_York" },
  );

test("one unmatched 3-contract fill is three contracts still open, not one row", () => {
  const result = parse([row("09:30:00", "CME:MES", 3, "Buy", "5000.00", "Sim")]);
  assert.equal(result.unpaired, 3, "a single 3-lot buy leaves three contracts open");
});

test("two accounts holding three each report six", () => {
  const result = parse([
    row("09:30:00", "CME:MES", 3, "Buy", "5000.00", "Account A"),
    row("09:30:00", "CME:MES", 3, "Buy", "5000.00", "Account B"),
  ]);
  assert.equal(result.unpaired, 6);
});

test("three separate 1-lot fills still report three", () => {
  const result = parse([
    row("09:30:00", "CME:MES", 1, "Buy", "5000.00", "Sim"),
    row("09:31:00", "CME:MES", 1, "Buy", "5001.00", "Sim"),
    row("09:32:00", "CME:MES", 1, "Buy", "5002.00", "Sim"),
  ]);
  assert.equal(result.unpaired, 3, "the unit changed, the number did not");
});

test("a closed round trip still reports nothing open", () => {
  const result = parse([
    row("09:30:00", "CME:MES", 3, "Buy", "5000.00", "Sim"),
    row("09:41:00", "CME:MES", 3, "Sell", "5002.00", "Sim"),
  ]);
  assert.equal(result.unpaired, 0);
  assert.equal(result.trades.length, 1);
});

test("a partly closed position reports what is left", () => {
  const result = parse([
    row("09:30:00", "CME:MES", 3, "Buy", "5000.00", "Sim"),
    row("09:41:00", "CME:MES", 1, "Sell", "5002.00", "Sim"),
  ]);
  assert.equal(result.unpaired, 2, "two of the three contracts are still open");
});
