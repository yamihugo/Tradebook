import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

/**
 * Opening a trade replaces the Trade Log view in the leaf — the ledger is gone,
 * and with it the row the reader clicked and the offset they were at. "Back" then
 * landed at the top of the list, which is the friction this guards: the place has
 * to live on the plugin, past the view that took it.
 *
 * The behaviour needs a DOM, so this asserts the wiring: capture before the view
 * is replaced, one restore in the rebuilt view, and a scroll-free focus so the
 * restore does not fight itself.
 */

const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
const log = readFileSync(new URL("../src/views/tradeLogView.ts", import.meta.url), "utf8");

test("the place outlives the view that took it", () => {
  assert.match(main, /tradeLogPlace: \{ anchor: string; scrollY: number \} \| null = null/);
});

test("the row click captures the row and the offset before the detail replaces the view", () => {
  const at = log.indexOf("onRowClick");
  const capture = log.indexOf("this.plugin.tradeLogPlace = { anchor: this.anchor", at);
  const open = log.indexOf("openTradeDetail(", at);
  assert.ok(capture > at, "the place is captured in the row handler");
  assert.ok(capture < open, "and captured before the view is replaced");
  assert.match(log, /scrollY: scroller\?\.scrollTop \?\? 0/);
});

test("the rebuilt view restores it once, without stealing the scroll", () => {
  assert.match(log, /const place = this.plugin\.tradeLogPlace;/);
  assert.match(log, /this\.plugin\.tradeLogPlace = null;/, "it is used once, not replayed on every filter change");
  assert.match(log, /row\.focus\(\{ preventScroll: true \}\)/);
});
