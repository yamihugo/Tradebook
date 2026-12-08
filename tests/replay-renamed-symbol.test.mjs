import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

/**
 * TradingView writes the market into the *filename* only: nothing inside the
 * Replay ledger says ES or NQ. Rename the file and the journal gets a list of
 * prices with no ticker.
 *
 * Two things follow, and this pins both: the refusal says what is actually wrong
 * (it used to sound like the file was broken), and the caller is told a symbol is
 * missing so it can offer a contract instead of guessing one from the prices —
 * point values collide (ES, RTY, ZC, ZW, ZS and PL are all $50), so a guess would
 * misprice every trade.
 */

const bundle = await build({
  entryPoints: { replay: new URL("../src/lib/tradingViewReplay.ts", import.meta.url).pathname },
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
          contents: "export class App {} export class TFile {} export const normalizePath = (p) => p; export const setIcon = () => {};",
          loader: "js",
        }));
      },
    },
  ],
});
const replay = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`);

const HEADERS = ["Trade number", "Type", "Date and time", "Signal", "Price USD", "Size (qty)", "Net PnL USD", "Commission USD"];
const row = (no, type, time, price, qty, net) => [no, type, time, type, price, qty, net, "0"];
const csv = (rows) => [HEADERS, ...rows].map((r) => r.join(",")).join("\n");
const LEDGER = csv([
  row(1, "Entry long", "2026-11-12 09:30:00", "5000", "1", "0"),
  row(1, "Exit long", "2026-11-12 09:31:00", "5001", "1", "50"),
]);
const ZONES = { sourceZone: "America/Chicago", journalZone: "UTC" };
const ORIGINAL = "Replay_Trading_CME_MINI_ES1!_2026-11-12_d3cea.csv";

test("the original filename still imports, unchanged", () => {
  const out = replay.parseTradingViewReplayCsv(LEDGER, ORIGINAL, ZONES);
  assert.equal(out.trades.length, 1);
  assert.equal(out.trades[0].symbol, "ES");
  assert.equal(out.needsSymbol, false, "nothing to ask");
});

test("a renamed file says what is actually wrong, and asks for the contract", () => {
  const out = replay.parseTradingViewReplayCsv(LEDGER, "monday.csv", ZONES);
  assert.equal(out.trades.length, 0);
  assert.equal(out.needsSymbol, true, "the caller can offer a picker instead of guessing");
  assert.match(out.warnings[0], /valid TradingView Replay ledger/);
  assert.match(out.warnings[0], /filename no longer names the market/);
  assert.match(out.warnings[0], /choose the contract/);
  assert.doesNotMatch(out.warnings[0], /no symbol was guessed/, "the old message blamed the file");
});

test("a contract the trader picks is used, and every trade carries it", () => {
  // The picked contract decides the point value, so the file's own Net P&L has to
  // agree with it: $50 over one point is ES (a $50 point), not NQ ($20).
  const out = replay.parseTradingViewReplayCsv(LEDGER, "monday.csv", ZONES, "es");
  assert.equal(out.trades.length, 1);
  assert.equal(out.trades[0].symbol, "ES", "lower case is normalised");
  assert.equal(out.needsSymbol, false, "the question is answered");
});

test("picking a contract also applies its point value, so a mismatched file is still questioned", () => {
  // Same ledger, NQ chosen: one point is $20, but the file claims $50 of profit —
  // the trade is held for review rather than saved with a cost it cannot explain.
  const out = replay.parseTradingViewReplayCsv(LEDGER, "monday.csv", ZONES, "nq");
  assert.equal(out.trades.length, 0);
  assert.equal(out.heldForReview, 1);
});

test("a contract this journal cannot price is still refused, not accepted", () => {
  const out = replay.parseTradingViewReplayCsv(LEDGER, "monday.csv", ZONES, "AAPL");
  assert.equal(out.trades.length, 0);
  assert.equal(out.needsSymbol, true);
});

test("a duplicate rename with ' (1)' appended also asks instead of failing silently", () => {
  const out = replay.parseTradingViewReplayCsv(LEDGER, "Replay_Trading_CME_MINI_ES1!_2026-11-12_d3cea (1).csv", ZONES);
  assert.equal(out.trades.length, 0);
  assert.equal(out.needsSymbol, true);
});

test("the import screen offers the contract instead of a dead end", async () => {
  const { readFileSync } = await import("node:fs");
  const ui = readFileSync(new URL("../src/views/importUi.ts", import.meta.url), "utf8");
  assert.ok(ui.includes("renderReplaySymbolPicker"), "there is a picker");
  assert.ok(ui.includes("Which contract is this Replay file?"), "it asks the question plainly");
  assert.ok(ui.includes("this.replaySymbolChoice = select.value"), "the answer is used");
  assert.ok(ui.includes('this.replaySymbolChoice = "";'), "and does not leak into the next batch");
});
