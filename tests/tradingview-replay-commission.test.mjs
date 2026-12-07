import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { build, buildSync } from "esbuild";

const repo = path.resolve(import.meta.dirname, "..");
const scratch = process.env.TMPDIR || os.tmpdir();
const dir = fs.mkdtempSync(path.join(scratch, "tradebook-replay-commission-"));

function bundle(entry, name) {
  const outfile = path.join(dir, name);
  const result = buildSync({
    entryPoints: [path.join(repo, entry)],
    bundle: true,
    format: "cjs",
    platform: "node",
    target: "node20",
    outfile,
  });
  assert.equal(result.errors.length, 0);
  return createRequire(outfile)(outfile);
}

const { parseTradingViewReplayCsv } = bundle("src/lib/tradingViewReplay.ts", "replay.cjs");
const { netPnl } = bundle("src/lib/fees.ts", "fees.cjs");

const storageOut = path.join(dir, "storage.cjs");
await build({
  entryPoints: [path.join(repo, "src/storage.ts")],
  bundle: true,
  format: "cjs",
  platform: "node",
  target: "node20",
  outfile: storageOut,
  plugins: [
    {
      name: "obsidian-storage-types",
      setup(builder) {
        builder.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "host" }));
        builder.onLoad({ filter: /.*/, namespace: "host" }, () => ({
          contents: "export class App {} export class TFile {} export const normalizePath = value => value; export const setIcon = () => {};",
        }));
      },
    },
  ],
});
const { tradeToMarkdown, parseTradeFromMarkdown } = createRequire(storageOut)(storageOut);

const headers = [
  "Trade number",
  "Type",
  "Date and time",
  "Signal",
  "Price USD",
  "Size (qty)",
  "Net PnL USD",
  "Commission USD",
];

function row(tradeNo, type, time, price, qty, netPnl, commission) {
  // The Replay Signal column names the closing mechanism; use the bracket
  // wording a real export carries so these commission tests do not also warn
  // about an unrecognised signal.
  const signal = type.startsWith("Exit") ? "Bracket Take Profit" : "Market";
  return [tradeNo, type, time, signal, price, qty, netPnl, commission];
}

function csv(rows) {
  return [headers, ...rows]
    .map((cells) =>
      cells
        .map((cell) => {
          const text = String(cell ?? "");
          return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
        })
        .join(",")
    )
    .join("\n");
}

const sourceName = "Replay_Trading_CME_MINI_ES1!_2026-11-12_d3cea.csv";
const zones = { sourceZone: "America/Chicago", journalZone: "UTC" };

test("imports a trade whose legs carry commission and records the summed cost", () => {
  // 1 ES point = $50. Gross 50, commission 2.50 + 1.50 = 4, so the file's net is 46.
  const text = csv([
    row(1, "Entry long", "2026-11-12 09:30:00", "5000", "1", "0", "2.50"),
    row(1, "Exit long", "2026-11-12 09:31:00", "5001", "1", "46", "1.50"),
  ]);

  const parsed = parseTradingViewReplayCsv(text, sourceName, zones);
  assert.equal(parsed.trades.length, 1);
  assert.equal(parsed.heldForReview, 0);
  assert.equal(parsed.commissionTrades, 1);
  const [trade] = parsed.trades;
  assert.equal(trade.commission, 4);
  assert.equal(trade.fees, 0);
  assert.equal(trade.pnl, 50);
  assert.equal(netPnl(trade), 46);
  assert.doesNotMatch(parsed.warnings.join(" "), /held|unreadable/i);
});

test("sums negative leg commissions by absolute value", () => {
  const text = csv([
    row(1, "Entry short", "2026-11-12 09:30:00", "5001", "1", "0", "-2.50"),
    row(1, "Exit short", "2026-11-12 09:31:00", "5000", "1", "46", "-1.50"),
  ]);

  const parsed = parseTradingViewReplayCsv(text, sourceName, zones);
  assert.equal(parsed.trades.length, 1);
  assert.equal(parsed.trades[0].commission, 4);
  assert.equal(netPnl(parsed.trades[0]), 46);
});

test("a zero-commission trade imports exactly as before", () => {
  const text = csv([
    row(1, "Entry long", "2026-11-12 09:30:00", "5000", "1", "0", "0"),
    row(1, "Exit long", "2026-11-12 09:31:00", "5001", "1", "50", "0"),
  ]);

  const parsed = parseTradingViewReplayCsv(text, sourceName, zones);
  assert.equal(parsed.trades.length, 1);
  assert.equal(parsed.heldForReview, 0);
  assert.equal(parsed.commissionTrades, 0);
  const [trade] = parsed.trades;
  assert.equal(trade.commission, 0);
  assert.equal(trade.fees, 0);
  assert.equal(trade.pnl, 50);
  assert.equal(netPnl(trade), 50);
  assert.deepEqual(parsed.warnings, []);
});

test("a blank commission cell still refuses the trade and the warning names the row", () => {
  const text = csv([
    row(7, "Entry long", "2026-11-12 09:30:00", "5000", "1", "0", "2.50"),
    row(7, "Exit long", "2026-11-12 09:31:00", "5001", "1", "46", ""),
  ]);

  const parsed = parseTradingViewReplayCsv(text, sourceName, zones);
  assert.equal(parsed.trades.length, 0);
  assert.equal(parsed.heldForReview, 1);
  assert.equal(parsed.commissionTrades, 0);
  assert.match(parsed.warnings.join(" "), /Replay trade 7\b/);
  assert.match(parsed.warnings.join(" "), /exit Commission USD/);
});

test("an unreadable commission cell is refused without inventing a cost", () => {
  const text = csv([
    row(3, "Entry long", "2026-11-12 09:30:00", "5000", "1", "0", "n/a"),
    row(3, "Exit long", "2026-11-12 09:31:00", "5001", "1", "46", "1.50"),
  ]);

  const parsed = parseTradingViewReplayCsv(text, sourceName, zones);
  assert.equal(parsed.trades.length, 0);
  assert.equal(parsed.heldForReview, 1);
  assert.match(parsed.warnings.join(" "), /Replay trade 3\b/);
  assert.match(parsed.warnings.join(" "), /entry Commission USD/);
});

test("reports how many imported trades carried a file commission", () => {
  const text = csv([
    row(1, "Entry long", "2026-11-12 09:30:00", "5000", "1", "0", "0"),
    row(1, "Exit long", "2026-11-12 09:31:00", "5001", "1", "50", "0"),
    row(2, "Entry short", "2026-11-12 09:32:00", "5002", "1", "0", "1.25"),
    row(2, "Exit short", "2026-11-12 09:33:00", "5001", "1", "47.50", "1.25"),
  ]);

  const parsed = parseTradingViewReplayCsv(text, sourceName, zones);
  assert.equal(parsed.trades.length, 2);
  assert.equal(parsed.commissionTrades, 1);
  assert.equal(parsed.heldForReview, 0);
  const receipt = parsed.warnings.find((warning) => /file commission/i.test(warning));
  assert.ok(receipt, "receipt line names the commission count");
  assert.match(receipt, /^1 of 2 imported Replay trades reported a file commission/);
});

test("still holds a trade whose file net ignores the recorded commission", () => {
  const text = csv([
    row(1, "Entry long", "2026-11-12 09:30:00", "5000", "1", "0", "2.50"),
    row(1, "Exit long", "2026-11-12 09:31:00", "5001", "1", "50", "1.50"),
  ]);

  const parsed = parseTradingViewReplayCsv(text, sourceName, zones);
  assert.equal(parsed.trades.length, 0);
  assert.equal(parsed.heldForReview, 1);
  assert.match(parsed.warnings.join(" "), /Net P&L/);
});

test("records the file commission through trade-note serialization", () => {
  const text = csv([
    row(1, "Entry long", "2026-11-12 09:30:00", "5000", "1", "0", "2.50"),
    row(1, "Exit long", "2026-11-12 09:31:00", "5001", "1", "46", "1.50"),
  ]);

  const trade = parseTradingViewReplayCsv(text, sourceName, zones).trades[0];
  const markdown = tradeToMarkdown(trade);
  assert.match(markdown, /^commission: 4$/m);
  const roundTrip = parseTradeFromMarkdown(markdown);
  assert.equal(roundTrip.commission, 4);
  assert.equal(roundTrip.pnl, 50);
  assert.equal(netPnl(roundTrip), 46);
});

test("a one-cent rounding gap on a sub-cent tick is imported, not held", () => {
  // ZN ticks 15.625 dollars, so 3 ticks is 46.875 gross. The journal rounds that
  // to 46.88 before subtracting commission; TradingView rounds once, so a valid
  // trade states 45.63 where the journal expects 45.64. It was held for review.
  const text = csv([
    row(1, "Entry long", "2026-05-01 09:30:00", "110.000000", "1", "0", "0.62"),
    row(1, "Exit long", "2026-05-01 09:35:00", "110.046875", "1", "45.63", "0.62"),
  ]);
  const parsed = parseTradingViewReplayCsv(text, "Replay_Trading_CBOT_ZN1!_2026-05-01_abcde.csv", zones);
  assert.equal(parsed.heldForReview, 0, "a valid ZN trade is not held over one cent");
  assert.equal(parsed.trades.length, 1);
  assert.equal(parsed.trades[0].pnl, 46.88);
  assert.equal(parsed.trades[0].commission, 1.24);
});

test("a real net mismatch is still held", () => {
  const text = csv([
    row(1, "Entry long", "2026-05-01 09:30:00", "110.000000", "1", "0", "0.62"),
    row(1, "Exit long", "2026-05-01 09:35:00", "110.046875", "1", "40.00", "0.62"),
  ]);
  const parsed = parseTradingViewReplayCsv(text, "Replay_Trading_CBOT_ZN1!_2026-05-01_abcde.csv", zones);
  assert.equal(parsed.trades.length, 0);
  assert.equal(parsed.heldForReview, 1);
});
