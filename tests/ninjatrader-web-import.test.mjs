import assert from "node:assert/strict";
import { build } from "esbuild";
import { test } from "node:test";

/**
 * The NinjaTrader Web import, end to end through the real reader.
 *
 * NinjaTrader's web platform writes the same Orders report the Tradovate web app
 * writes — same column names, same order, `Quantity` beside `Filled Qty` — and
 * appends `Venue`, `Notional Value` and `Currency` at the end. So the journal
 * needs no adapter for it: it is the report already read, with columns the
 * aliases never ask for. What this file pins is exactly that, because the easy
 * mistake is to write a second parser for a report that is already a dialect
 * away from nothing.
 *
 * Synthetic export-shaped fixture: ids, account, dates and prices are invented.
 * The original exports remain outside this repository and are tested locally.
 * Inline canonical fixtures, like every other test in this project.
 */

const NINJATRADER_HEADER = [
  "orderId",
  "Account",
  "Order ID",
  "B/S",
  "Contract",
  "Product",
  "Product Description",
  "avgPrice",
  "filledQty",
  "Fill Time",
  "lastCommandId",
  "Status",
  "_priceFormat",
  "_priceFormatType",
  "_tickSize",
  "spreadDefinitionId",
  "Version ID",
  "Timestamp",
  "Date",
  "Quantity",
  "Text",
  "Type",
  "Limit Price",
  "Stop Price",
  "decimalLimit",
  "decimalStop",
  "Filled Qty",
  "Avg Fill Price",
  "decimalFillAvg",
  "Venue",
  "Notional Value",
  "Currency",
];

/** The three columns NinjaTrader appends to the report it inherited. */
const NINJATRADER_TAIL = ["Venue", "Notional Value", "Currency"];

/** Rows joined under a header, every cell the fixture does not name left empty. */
const table = (columns, rows) =>
  [columns.join(","), ...rows.map((cells) => columns.map((column) => cells[column] ?? "").join(","))].join("\n");

/** A fill the export spells out twice: the requested `Quantity` and the `Filled Qty`. */
const fill = (orderId, side, time, qty, price, type, limit = "", stop = "", filled = qty) => ({
  orderId,
  Account: "DEMO0000000",
  "Order ID": orderId,
  "B/S": ` ${side}`,
  Contract: "MNQZ6",
  Product: "MNQ",
  "Product Description": "Micro E-mini NASDAQ-100",
  avgPrice: price,
  filledQty: filled,
  "Fill Time": `01/05/2027 ${time}`,
  lastCommandId: orderId,
  Status: " Filled",
  _priceFormat: "-2",
  _priceFormatType: "0",
  _tickSize: "0.25",
  "Version ID": orderId,
  Timestamp: `01/05/2027 ${time}`,
  Date: "01/05/27",
  Quantity: qty,
  Text: "multibracket",
  Type: type,
  "Limit Price": limit,
  "Stop Price": stop,
  "Filled Qty": filled,
  "Avg Fill Price": price,
  decimalFillAvg: price,
  Venue: "",
  "Notional Value": "",
  Currency: "USD",
});

/** A bracket leg that never traded: the export leaves every fill cell empty. */
const cancelled = (orderId, side, time, qty, type, limit = "", stop = "") => ({
  orderId,
  Account: "DEMO0000000",
  "Order ID": orderId,
  "B/S": ` ${side}`,
  Contract: "MNQZ6",
  Product: "MNQ",
  "Product Description": "Micro E-mini NASDAQ-100",
  Status: " Canceled",
  _priceFormat: "-2",
  _priceFormatType: "0",
  _tickSize: "0.25",
  "Version ID": orderId,
  Timestamp: `01/05/2027 ${time}`,
  Date: "01/05/27",
  Quantity: qty,
  Text: "multibracket",
  Type: type,
  "Limit Price": limit,
  "Stop Price": stop,
  Venue: "",
  "Notional Value": "",
  Currency: "USD",
});

const ROWS = [
  // A long 2: bought at 20000.25, out at 20010.25, with the bracket stop and
  // target cancelled when the exit filled.
  fill("A1", "Buy", "09:30:00", 2, "20000.25", "Market"),
  cancelled("A2", "Sell", "09:30:30", 2, "Stop", "", "19995.00"),
  cancelled("A3", "Sell", "09:30:30", 2, "Limit", "20020.00"),
  fill("A4", "Sell", "09:31:00", 2, "20010.25", "Limit", "20010.25"),
  // A short 3: 5 contracts were asked for on the way out and 3 filled, so the
  // trade is 3 — never the ticket's size.
  fill("B1", "Sell", "09:40:00", 3, "20050.00", "Market"),
  fill("B2", "Buy", "09:41:00", 5, "20045.50", "Limit", "20045.50", "", 3),
];

const NINJATRADER = table(NINJATRADER_HEADER, ROWS);

const bundle = await build({
  entryPoints: { csv: new URL("../src/csv.ts", import.meta.url).pathname },
  bundle: true,
  format: "esm",
  platform: "browser",
  write: false,
  outdir: "bundle",
});
const loadBundle = (name) => {
  const output = bundle.outputFiles.find((file) => file.path.endsWith(`${name}.js`));
  return import(`data:text/javascript;base64,${Buffer.from(output.text).toString("base64")}`);
};
const csv = await loadBundle("csv");

const ZONES = { sourceZone: "UTC", journalZone: "UTC" };
const parse = (text) => csv.parseTradeovateCsv(text, [], ZONES);

// ------------------------------------------------------------------- the gate

test("the gate reads the NinjaTrader Web Orders export as an Orders report", () => {
  assert.equal(
    csv.csvKind(NINJATRADER),
    "orders",
    "extra columns and a lowercase avgPrice/filledQty must not turn the report into another kind"
  );
});

// ------------------------------------------------------------------ the trades

test("the filled rows pair into two closed MNQ trades", () => {
  const out = parse(NINJATRADER);
  assert.equal(out.trades.length, 2);
  assert.equal(out.skipped, 0, "the trailing columns must not shift a single value");
  assert.equal(out.unpaired, 0, "both positions close inside the file");
  for (const t of out.trades) {
    assert.equal(t.symbol, "MNQ");
    assert.equal(t.account, "DEMO0000000", "the file names its own account");
    assert.equal(t.origin, "broker");
    assert.equal(t.date, "2027-01-05");
  }
});

test("trade A: long 2 from 20000.25 to 20010.25, +10 points, $40 gross", () => {
  const [a] = parse(NINJATRADER).trades;
  assert.equal(a.direction, "long");
  assert.equal(a.quantity, 2);
  assert.equal(a.entryPrice, 20000.25);
  assert.equal(a.exitPrice, 20010.25);
  assert.equal(a.pnlPoints, 10);
  assert.equal(a.pnl, 40, "10 points × $2 a point × 2 contracts — the file's prices, not a broker report");
  assert.equal(a.commission, 0, "costs still come only from a Cash History");
  assert.equal(a.fees, 0);
});

test("trade B: short 3, and a partly filled exit reads Filled Qty, not Quantity", () => {
  const [, b] = parse(NINJATRADER).trades;
  assert.equal(b.direction, "short");
  assert.equal(b.quantity, 3, "5 were asked for, 3 filled — the journal records what traded");
  assert.equal(b.entryPrice, 20050);
  assert.equal(b.exitPrice, 20045.5);
  assert.equal(b.pnl, 27, "4.5 points × $2 a point × 3 contracts");
});

// ------------------------------------------------- what the cancelled legs say

test("the cancelled bracket legs become the trade's stop and target", () => {
  const out = parse(NINJATRADER);
  assert.equal(out.unfilled, 2, "two tickets never traded, and neither is a broken row");
  const [a] = out.trades;
  assert.equal(a.stopSource, "broker");
  assert.equal(a.stopLoss, 19995, "the sell stop that was working under the long");
  assert.equal(a.target, 20020, "the first limit the trade filed, by its own stamp — not the exit that filled");
  assert.ok(
    a.recordedOrderFacts.some((fact) => fact.status === "Canceled" && fact.stopPrice === 19995),
    "the cancelled stop is kept as a recorded fact, with its status"
  );
});

test("a trade with no bracket legs of its own records no stop", () => {
  const out = parse(NINJATRADER);
  const [, b] = out.trades;
  assert.equal(b.stopSource, undefined, "no level is invented for a trade the file gives none");
  assert.deepEqual(out.warnings, [], "a clean file says nothing");
});

// -------------------------------------------------------------- the trailing columns

test("the same report without NinjaTrader's three extra columns imports identically", () => {
  // The reader takes columns by name, so the tail cannot shift a value. What this
  // pins is that the report is the report: strip the tail and nothing changes.
  const stripped = table(
    NINJATRADER_HEADER.filter((column) => !NINJATRADER_TAIL.includes(column)),
    ROWS
  );
  const shape = (out) => out.trades.map((t) => [t.direction, t.quantity, t.entryPrice, t.exitPrice, t.pnl]);
  assert.deepEqual(shape(parse(stripped)), shape(parse(NINJATRADER)));
});
