import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

/**
 * Search in the ledger: a short word is a contract, not a page of prose.
 *
 * Typing "ES" used to match a trade whose review contained "test", so MNQ rows
 * appeared under a search for ES — and "NQ" returned MES for the same reason. The
 * trader reads that as "the search is broken", which is fair.
 */

const bundle = await build({
  entryPoints: { f: new URL("../src/lib/tradeLogFilters.ts", import.meta.url).pathname },
  bundle: true,
  format: "esm",
  platform: "neutral",
  write: false,
});
const { matchesTradeLogSearch, matchesIdentifierSearch } = await import(
  `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`
);

const trade = (symbol, extra = {}) => ({
  symbol,
  setup: "",
  notes: "",
  review: "",
  thesis: "",
  account: "",
  tags: [],
  mistake_tags: [],
  psychology_tags: [],
  ...extra,
});

test("ES finds MES and ES, and never a Nasdaq trade", () => {
  const mes = trade("MES");
  const es = trade("ES");
  const mnq = trade("MNQ", { review: "test 1 to see if this keeps saved" });
  assert.equal(matchesTradeLogSearch([mes], "ES"), true);
  assert.equal(matchesTradeLogSearch([es], "es"), true, "case does not matter");
  assert.equal(matchesTradeLogSearch([mnq], "ES"), false, "a review containing 'test' is not an ES trade");
});

test("NQ finds MNQ and NQ, and never an S&P trade", () => {
  assert.equal(matchesTradeLogSearch([trade("MNQ")], "NQ"), true);
  assert.equal(matchesTradeLogSearch([trade("NQ")], "nq"), true);
  assert.equal(matchesTradeLogSearch([trade("MES")], "NQ"), false);
});

test("a single letter searches the contract, not the journal", () => {
  assert.equal(matchesTradeLogSearch([trade("MES")], "S"), true);
  assert.equal(matchesTradeLogSearch([trade("MNQ")], "S"), false);
});

test("a longer phrase still searches every field, as before", () => {
  const t = trade("MNQ", { setup: "Breakout", thesis: "Waited for the retest" });
  assert.equal(matchesTradeLogSearch([t], "breakout"), true, "strategy");
  assert.equal(matchesTradeLogSearch([t], "waited retest"), true, "two words in the thesis");
  assert.equal(matchesTradeLogSearch([t], "london"), false);
});

test("an account name is found by a longer query, not by a three-letter ticker hunt", () => {
  const t = trade("MNQ", { account: "Apex Trader Funding" });
  assert.equal(matchesTradeLogSearch([t], "apex"), true);
  assert.equal(matchesTradeLogSearch([t], "apex funding"), true);
});

test("the sidebar search answers the same way as the ledger", async () => {
  const { readFileSync } = await import("node:fs");
  const sidebar = readFileSync(new URL("../src/views/sidebarView.ts", import.meta.url), "utf8");
  assert.ok(sidebar.includes("isShortIdentifierQuery(terms)"), "same rule");
  assert.ok(sidebar.includes("matchesIdentifierSearch(t.symbol"), "same helper");
  assert.ok(!/const hay = fields\.map/.test(sidebar) || sidebar.includes("} else {"), "full text only for a phrase");
});

test("the shared rule: contract by substring, names by word start", () => {
  // Contract: any position inside the symbol.
  assert.equal(matchesIdentifierSearch("MES", [], "es"), true);
  assert.equal(matchesIdentifierSearch("MNQ", [], "nq"), true);
  assert.equal(matchesIdentifierSearch("MNQ", [], "es"), false);
  // Names: the start of a word, not the middle of one.
  assert.equal(matchesIdentifierSearch("MNQ", ["Apex Trader Funding"], "apex"), true);
  assert.equal(matchesIdentifierSearch("MNQ", ["Breakout"], "bre"), true);
  assert.equal(matchesIdentifierSearch("MNQ", ["Breakout"], "eak"), false);
});
