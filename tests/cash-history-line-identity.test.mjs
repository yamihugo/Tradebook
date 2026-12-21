import assert from "node:assert/strict";
import { build } from "esbuild";
import { test } from "node:test";

/**
 * What makes two cost lines the same money.
 *
 * The cash history repeats a shape: four fee lines per fill, all of them stamped
 * with the second the fill happened and the contract it happened on. Two fills of
 * the same size in the same second therefore write *identical* lines — same
 * stamp, same contract, same kind, same amount — and the platform tells them
 * apart with its own `Transaction ID`, which every exported line carries.
 *
 * Dropping a repeated shape as "the same money seen twice" is right when the same
 * export is imported twice and wrong when the account really paid twice. This file
 * pins the identity the platform states, and pins the old shape rule for a file
 * that states none, so neither can be lost silently.
 *
 * Synthetic export-shaped fixture: ids, stamps and amounts are invented.
 * The original exports remain outside this repository and are tested locally.
 */

const HEADER =
  "Account,Transaction ID,Timestamp,Date,Delta,Amount,Cash Change Type,Currency,Contract";

const line = (id, kind, delta, stamp = "01/05/2026 10:00:00", contract = "NQ", balance = "10000") =>
  `DEMO1,${id},"${stamp}",01/05/26,${delta},${balance},${kind},USD,${contract}`;

const file = (rows) => [HEADER, ...rows].join("\n");

const bundle = await build({
  entryPoints: { csv: new URL("../src/csv.ts", import.meta.url).pathname },
  bundle: true,
  format: "esm",
  platform: "browser",
  write: false,
  outdir: "bundle",
});
const loadBundle = (name) => {
  const output = bundle.outputFiles.find((f) => f.path.endsWith(`${name}.js`));
  return import(`data:text/javascript;base64,${Buffer.from(output.text).toString("base64")}`);
};
const csv = await loadBundle("csv");

const ZONES = { sourceZone: "UTC", journalZone: "UTC" };

// ------------------------------------------------------- the platform's own id

test("two lines the platform stamped with different ids are two payments, not one", () => {
  // Two 1-lot fills in the same second: the four fee lines of each are identical
  // in shape and different in id. The account was billed twice.
  const cash = file([
    line("TX-1", "Commission", "-1.00"),
    line("TX-2", "Commission", "-1.00"),
    line("TX-3", "Exchange Fee", "-0.50"),
    line("TX-4", "Exchange Fee", "-0.50"),
  ]);
  const costs = csv.parseCashHistoryCsv(cash);
  assert.equal(costs.lines, 4, "four lines, four ids");
  assert.equal(costs.charged, 3, "2.00 commission + 1.00 exchange");
  const fill = costs.byFill.get("2026-01-05 10:00:00|NQ");
  assert.equal(fill.commission, 2);
  assert.equal(fill.exchange, 1);
});

test("the same file imported twice still counts its lines once", () => {
  const cash = file([line("TX-1", "Commission", "-1.00"), line("TX-2", "Commission", "-1.00")]);
  const merged = csv.mergeCashCosts([csv.parseCashHistoryCsv(cash), csv.parseCashHistoryCsv(cash)]);
  assert.equal(merged.lines, 2);
  assert.equal(merged.charged, 2, "the same ids are the same money, however many times the file is dropped");
});

test("two overlapping exports dedupe by id, not by name", () => {
  const first = file([line("TX-1", "Commission", "-1.00"), line("TX-2", "Exchange Fee", "-0.50")]);
  const second = file([line("TX-2", "Exchange Fee", "-0.50"), line("TX-3", "Clearing Fee", "-0.25")]);
  const merged = csv.mergeCashCosts([csv.parseCashHistoryCsv(first), csv.parseCashHistoryCsv(second)]);
  assert.equal(merged.lines, 3, "TX-2 is one payment seen in both files");
  assert.equal(merged.charged, 1.75);
});

// ------------------------------------------------------ a file that names none

test("a file with no Transaction ID keeps the shape rule", () => {
  // Nothing here can tell two real payments from one payment written twice, so
  // the old rule stands: one line, counted once.
  const cash = ["Cash Change Type,Delta,Contract,Timestamp,Amount", "Commission,-1.00,NQ,01/05/2026 10:00:00,10000", "Commission,-1.00,NQ,01/05/2026 10:00:00,10000"].join(
    "\n"
  );
  const costs = csv.parseCashHistoryCsv(cash);
  assert.equal(costs.lines, 1);
  assert.equal(costs.charged, 1);
});

// --------------------------------------------------------- the money on the trade

test("both seconds' fees reach the trade they were billed against", () => {
  const orders = [
    "orderId,Account,B/S,Contract,Product,Status,Quantity,Type,Limit Price,Stop Price,Filled Qty,Avg Fill Price,Fill Time,Timestamp",
    "ORD-1,DEMO1,Buy,NQU6,NQ,Filled,1,Market,,,1,20000,01/05/2026 10:00:00,01/05/2026 10:00:00",
    "ORD-2,DEMO1,Sell,NQU6,NQ,Filled,1,Market,,,1,20010,01/05/2026 10:05:00,01/05/2026 10:05:00",
  ].join("\n");
  // Two executions at the entry second, one at the exit: the platform charged
  // both entry fills, and the journal must record the sum, not one of them.
  const cash = file([
    line("TX-1", "Commission", "-1.00", "01/05/2026 10:00:00"),
    line("TX-2", "Commission", "-1.00", "01/05/2026 10:00:00"),
    line("TX-3", "Exchange Fee", "-0.50", "01/05/2026 10:00:00"),
    line("TX-4", "Exchange Fee", "-0.50", "01/05/2026 10:00:00"),
    line("TX-5", "Commission", "-1.00", "01/05/2026 10:05:00"),
    line("TX-6", "Exchange Fee", "-0.50", "01/05/2026 10:05:00"),
  ]);
  const out = csv.parseTradeovateCsv(orders, [], ZONES, csv.parseCashHistoryCsv(cash));
  assert.equal(out.trades.length, 1);
  const [t] = out.trades;
  assert.equal(t.commission, 3, "three commission lines were billed");
  assert.equal(t.fees, 1.5, "three exchange lines were billed");
  assert.deepEqual(out.costs, { charged: 4.5, recorded: 4.5, finalBalance: 10000, orphans: [] });
  assert.equal(t.costCoverage.commission, true);
  assert.equal(t.costCoverage.fees, true);
});
