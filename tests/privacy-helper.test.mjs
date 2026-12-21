import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

/**
 * The foundation of privacy mode: one helper decides what a figure shows.
 *
 * These are the two answers it is allowed to give. Off, the caller's formatted
 * value comes back with the one class and a label. On, the value is replaced by
 * the mask and is not handed back at all — not in the text, not in the label.
 */

const bundle = await build({
  entryPoints: [new URL("../src/lib/privacy.ts", import.meta.url).pathname],
  bundle: true,
  write: false,
  platform: "node",
  format: "esm",
});
const privacy = await import(
  `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`
);

test("privacy off: the helper returns the value, its label and the one class", () => {
  const fig = privacy.figure({ privacyMode: false }, "+$1,234.56", { label: "Net" });
  assert.equal(fig.text, "+$1,234.56");
  assert.equal(fig.label, "Net");
  assert.equal(fig.cls, "tj-money");
  assert.equal(fig.hidden, false);
});

test("privacy on: the helper returns the mask and never the value", () => {
  const fig = privacy.figure({ privacyMode: true }, "+$1,234.56", { label: "Net" });
  assert.equal(fig.text, privacy.MASK);
  assert.equal(fig.cls, "tj-money");
  assert.equal(fig.hidden, true);
  assert.ok(!JSON.stringify(fig).includes("1,234"), "the value is nowhere in the result");
  assert.equal(fig.label, privacy.HIDDEN_LABEL);
  assert.ok(!fig.label.includes("$"), "the accessible label carries no figure");
});

test("the mask is a fixed string, not a dash or a blur", () => {
  assert.equal(privacy.MASK, "\u2022\u2022\u2022\u2022");
  assert.notEqual(privacy.MASK, "\u2014");
  assert.doesNotMatch(privacy.MASK, /\d/);
});

test("privacy on: only money is masked — a dash and a non-money figure stay", () => {
  // A dash is "nothing recorded", not a hidden number.
  const dash = privacy.figure({ privacyMode: true }, "\u2014");
  assert.equal(dash.text, "\u2014");
  assert.equal(dash.hidden, false);
  // The journal's analysis detail is not money.
  const points = privacy.figure({ privacyMode: true }, "12.50 pts");
  assert.equal(points.text, "12.50 pts");
  const rMultiple = privacy.figure({ privacyMode: true }, "+4.00R");
  assert.equal(rMultiple.text, "+4.00R");
  const contracts = privacy.figure({ privacyMode: true }, "4 contracts");
  assert.equal(contracts.text, "4 contracts");
});
