import assert from "node:assert/strict";
import { build } from "esbuild";
import { test } from "node:test";
import { readFileSync } from "node:fs";

// A contract this journal does not price is not imported at all. Its money is
// derived from the contract's point value, so a $1-a-point stand-in would record
// a figure nobody can trust — worse than saying no.

const bundle = await build({
  entryPoints: { csv: new URL("../src/csv.ts", import.meta.url).pathname },
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
  outdir: "bundle",
});
const csv = await import(
  `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`
);

const HEADER = "Time,Symbol,Qty,Side,Order Type,Limit Price,Stop Price,Avg Price,Commission,Status";
const ZONES = { sourceZone: "UTC", journalZone: "UTC" };
const file = (...rows) => [HEADER, ...rows].join("\n");
const row = (time, symbol, qty, side, avg) =>
  `"07/15/2026, ${time} EDT",${symbol},${qty},${side},Market,,,${avg},0.00,Filled`;
const parse = (text) => csv.parseTradeovateCsv(text, [], ZONES);

test("a trade whose contract the journal does not price is not imported", () => {
  // A long closed round-trip on a made-up root, and the same shape on ES.
  const exotic = file(row("09:30:00", "CME:AAPL", 1, "Buy", "100.00"), row("09:31:00", "CME:AAPL", 1, "Sell", "101.00"));
  const out = parse(exotic);
  assert.equal(out.trades.length, 0, "an unpriced contract must not become a trade");
  assert.ok(
    out.warnings.some((w) => /not imported/i.test(w) && /AAPL/.test(w)),
    `the receipt must name the contract, got: ${JSON.stringify(out.warnings)}`
  );
});

test("the priced trades in the same file still import, and the refused one is named", () => {
  const mixed = file(
    row("09:30:00", "CME:ES", 1, "Buy", "5000.00"),
    row("09:31:00", "CME:ES", 1, "Sell", "5002.00"),
    row("10:30:00", "CME:AAPL", 1, "Buy", "100.00"),
    row("10:31:00", "CME:AAPL", 1, "Sell", "101.00")
  );
  const out = parse(mixed);
  assert.equal(out.trades.length, 1);
  assert.equal(out.trades[0].symbol.includes("ES"), true);
  assert.ok(out.warnings.some((w) => /AAPL/.test(w)));
});

test("a priced contract with a month code is still priced", () => {
  const withMonth = file(row("09:30:00", "CME:ESZ6", 1, "Buy", "5000.00"), row("09:31:00", "CME:ESZ6", 1, "Sell", "5002.00"));
  const out = parse(withMonth);
  assert.equal(out.trades.length, 1, "ESZ6 is ES");
  assert.equal(out.trades[0].pnl, 100, "2 points x $50");
});

test("the preview shows why a trade was refused, not only the receipt", () => {
  const source = readFileSync(new URL("../src/views/importUi.ts", import.meta.url), "utf8");
  assert.match(source, /tj-import-refused/);
  assert.match(source, /not imported\/i\.test\(w\)/);
});

test("a file of only unpriced contracts says so, instead of 'no trades recognised'", () => {
  const source = readFileSync(new URL("../src/views/importUi.ts", import.meta.url), "utf8");
  assert.match(source, /No trades this journal can price/);
  assert.match(source, /const refusedOnly = combined\.warnings\.some/);
});

test("the detail line does not claim there were no executions when there were", () => {
  const source = readFileSync(new URL("../src/views/importUi.ts", import.meta.url), "utf8");
  assert.match(source, /every trade in it is on a contract this journal does not price/);
});
