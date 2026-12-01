import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

/**
 * A payout marked "requested" is money asked for, not money received. Counting it
 * in the card's headline made the journal claim cash the trader never got — the
 * card read "$5,500" over one paid payout of $3,500 and one still requested.
 *
 * Tradebook reports what was recorded; it does not decide when a firm pays. Both
 * totals are kept so the card can say the second one out loud.
 */

const bundle = await build({
  entryPoints: { totals: new URL("../src/lib/payoutTotals.ts", import.meta.url).pathname },
  bundle: true,
  format: "esm",
  platform: "neutral",
  write: false,
});
const { payoutTotals } = await import(
  `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`
);

test("a requested payout is not counted as money received", () => {
  const split = payoutTotals([
    { amount: 3500, status: "paid" },
    { amount: 2000, status: "requested" },
  ]);
  assert.equal(split.paid, 3500, "the headline is what was actually paid");
  assert.equal(split.requested, 2000, "and the rest is reported separately");
  assert.equal(split.paidCount, 1);
  assert.equal(split.requestedCount, 1);
});

test("several paid payouts add up, and a single one is still one count", () => {
  assert.deepEqual(payoutTotals([
    { amount: 1500, status: "paid" },
    { amount: 2000, status: "paid" },
  ]), { paid: 3500, requested: 0, paidCount: 2, requestedCount: 0 });
});

test("nothing recorded is zero, not unknown", () => {
  assert.deepEqual(payoutTotals([]), { paid: 0, requested: 0, paidCount: 0, requestedCount: 0 });
});

test("one unreadable amount cannot poison the headline", () => {
  const split = payoutTotals([
    { amount: Number.NaN, status: "paid" },
    { amount: 1200, status: "paid" },
  ]);
  assert.equal(split.paid, 1200);
  assert.equal(split.paidCount, 2, "the row still counts as a payout, it just contributes nothing");
});

test("the card reads the split rather than summing every row", async () => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(new URL("../src/views/dashboard.ts", import.meta.url), "utf8");
  assert.ok(source.includes("const split = payoutTotals(rows);"));
  assert.ok(source.includes("const total = split.paid;"));
  assert.ok(source.includes("not received"));
});
