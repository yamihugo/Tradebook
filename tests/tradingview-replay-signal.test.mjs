/**
 * The Replay ledger's `Signal` column states how each leg was entered and how
 * it closed. These tests pin the conservative mapping the importer is allowed
 * to use, its provenance, and the fact that a trader's own exit reason is
 * never replaced by a later import.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { build } from "esbuild";
import test from "node:test";

const repo = path.resolve(import.meta.dirname, "..");
const scratch = process.env.TMPDIR || os.tmpdir();
const dir = fs.mkdtempSync(path.join(scratch, "tradebook-replay-signal-"));
const outdir = path.join(dir, "modules");

await build({
  entryPoints: {
    replay: path.join(repo, "src/lib/tradingViewReplay.ts"),
    storage: path.join(repo, "src/storage.ts"),
    batch: path.join(repo, "src/lib/importBatch.ts"),
  },
  bundle: true,
  format: "cjs",
  platform: "node",
  target: "node20",
  outdir,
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

const load = (name) => {
  const file = path.join(outdir, `${name}.js`);
  return createRequire(file)(file);
};
const { parseTradingViewReplayCsv } = load("replay");
const { tradeToMarkdown, parseTradeFromMarkdown, updateTradeFields } = load("storage");
const { planBatch } = load("batch");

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

function row(tradeNo, type, signal, time, price, qty, netPnl, commission = "0") {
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

test("a bracket take-profit exit records the target reason and a market entry records its order type", () => {
  const parsed = parseTradingViewReplayCsv(
    csv([
      row(1, "Entry long", "Market", "2026-11-12 09:30:00", "5000", "1", "0"),
      row(1, "Exit long", "Bracket Take Profit", "2026-11-12 09:31:00", "5001", "1", "50"),
    ]),
    sourceName,
    zones
  );

  assert.equal(parsed.trades.length, 1);
  const [trade] = parsed.trades;
  assert.equal(trade.orderType, "market");
  assert.equal(trade.exit_reason, "target/planned objective reached");
  assert.equal(trade.exitReasonSource, "file");
  assert.deepEqual(parsed.warnings, []);
});

test("a bracket stop-loss exit records the invalidation reason and a limit entry records its order type", () => {
  const parsed = parseTradingViewReplayCsv(
    csv([
      row(1, "Entry short", "Limit order", "2026-11-12 09:30:00", "5001", "1", "0"),
      row(1, "Exit short", "Bracket Stop Loss", "2026-11-12 09:31:00", "5002", "1", "-50"),
    ]),
    sourceName,
    zones
  );

  assert.equal(parsed.trades.length, 1);
  const [trade] = parsed.trades;
  assert.equal(trade.orderType, "limit");
  assert.equal(trade.exit_reason, "stop/invalidation reached");
  assert.equal(trade.exitReasonSource, "file");
});

test("an unrecognised exit signal leaves the reason unset and warns once, naming the signal", () => {
  const parsed = parseTradingViewReplayCsv(
    csv([
      row(1, "Entry long", "Market", "2026-11-12 09:30:00", "5000", "1", "0"),
      row(1, "Exit long", "Manual close", "2026-11-12 09:31:00", "5001", "1", "50"),
      row(2, "Entry long", "Market", "2026-11-12 09:40:00", "5010", "1", "0"),
      row(2, "Exit long", "Manual close", "2026-11-12 09:41:00", "5011", "1", "50"),
    ]),
    sourceName,
    zones
  );

  assert.equal(parsed.trades.length, 2);
  for (const trade of parsed.trades) {
    assert.equal(trade.exit_reason, undefined);
    assert.equal(trade.exitReasonSource, undefined);
  }
  assert.equal(parsed.warnings.length, 1, "the same unknown wording warns once, not per trade");
  assert.match(parsed.warnings[0], /Manual close/);
});

test("an entry signal without limit or market wording leaves orderType unset", () => {
  const parsed = parseTradingViewReplayCsv(
    csv([
      row(1, "Entry long", "Signal bar close", "2026-11-12 09:30:00", "5000", "1", "0"),
      row(1, "Exit long", "Bracket Take Profit", "2026-11-12 09:31:00", "5001", "1", "50"),
    ]),
    sourceName,
    zones
  );

  const [trade] = parsed.trades;
  assert.equal(trade.orderType, undefined);
  // The exit mapping is independent of an inconclusive entry wording.
  assert.equal(trade.exit_reason, "target/planned objective reached");
  assert.equal(trade.exitReasonSource, "file");
});

test("a file-derived exit reason keeps its provenance through note serialization", () => {
  const parsed = parseTradingViewReplayCsv(
    csv([
      row(1, "Entry long", "Market", "2026-11-12 09:30:00", "5000", "1", "0"),
      row(1, "Exit long", "Bracket Take Profit", "2026-11-12 09:31:00", "5001", "1", "50"),
    ]),
    sourceName,
    zones
  );
  const markdown = tradeToMarkdown(parsed.trades[0]);
  assert.match(markdown, /^exit_reason: "target\/planned objective reached"$/m);
  assert.match(markdown, /^exit_reason_source: "file"$/m);

  const roundTrip = parseTradeFromMarkdown(markdown);
  assert.equal(roundTrip.exit_reason, "target/planned objective reached");
  assert.equal(roundTrip.exitReasonSource, "file");
});

test("a trader-declared reason is written without inventing a file source", () => {
  const parsed = parseTradingViewReplayCsv(
    csv([
      row(1, "Entry long", "Market", "2026-11-12 09:30:00", "5000", "1", "0"),
      row(1, "Exit long", "Bracket Take Profit", "2026-11-12 09:31:00", "5001", "1", "50"),
    ]),
    sourceName,
    zones
  );
  const traderTrade = { ...parsed.trades[0], exit_reason: "time/session ended" };
  delete traderTrade.exitReasonSource;

  const markdown = tradeToMarkdown(traderTrade);
  assert.match(markdown, /^exit_reason: "time\/session ended"$/m);
  assert.doesNotMatch(markdown, /^exit_reason_source:/m);
  assert.equal(parseTradeFromMarkdown(markdown).exitReasonSource, undefined);
});

test("a trader edit of exit_reason clears the file-derived provenance", async () => {
  const parsed = parseTradingViewReplayCsv(
    csv([
      row(1, "Entry long", "Market", "2026-11-12 09:30:00", "5000", "1", "0"),
      row(1, "Exit long", "Bracket Take Profit", "2026-11-12 09:31:00", "5001", "1", "50"),
    ]),
    sourceName,
    zones
  );
  let content = tradeToMarkdown(parsed.trades[0]);
  const app = {
    vault: {
      async process(_file, mutate) {
        content = mutate(content);
      },
    },
  };

  await updateTradeFields(app, { path: "note.md" }, { exit_reason: "time/session ended" });

  const saved = parseTradeFromMarkdown(content);
  assert.equal(saved.exit_reason, "time/session ended");
  assert.equal(saved.exitReasonSource, undefined);
  assert.doesNotMatch(content, /^exit_reason_source:/m);
});

test("a re-import of a trade whose exit reason the trader changed is skipped, leaving the note untouched", () => {
  const first = parseTradingViewReplayCsv(
    csv([
      row(1, "Entry long", "Market", "2026-11-12 09:30:00", "5000", "1", "0"),
      row(1, "Exit long", "Bracket Take Profit", "2026-11-12 09:31:00", "5001", "1", "50"),
    ]),
    sourceName,
    zones
  );
  const traderTrade = { ...first.trades[0], id: "note", exit_reason: "breakeven/scratch exit" };
  delete traderTrade.exitReasonSource;
  const existing = parseTradeFromMarkdown(tradeToMarkdown(traderTrade));

  // A later export whose exit signal the reader cannot map must not replace
  // the reason the trader wrote, nor become a second note.
  const again = parseTradingViewReplayCsv(
    csv([
      row(1, "Entry long", "Market", "2026-11-12 09:30:00", "5000", "1", "0"),
      row(1, "Exit long", "Manual close", "2026-11-12 09:31:00", "5001", "1", "50"),
    ]),
    sourceName,
    zones
  );

  const plan = planBatch({
    files: [{ name: sourceName, trades: again.trades }],
    existing: [existing],
    mapping: { "TradingView Replay": "id-replay-demo" },
  });

  assert.equal(plan.detected, 1);
  assert.equal(plan.duplicates, 1);
  assert.equal(plan.importable, 0);
  assert.deepEqual(plan.selected, []);
  assert.equal(existing.exit_reason, "breakeven/scratch exit");
  assert.equal(existing.exitReasonSource, undefined);
});
