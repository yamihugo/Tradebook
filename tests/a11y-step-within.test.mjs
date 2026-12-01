import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { build } from "esbuild";

/**
 * ← and → mean two different things on one page: "another trade" on the view, and
 * "the next chip" inside a tag row. The trade page sent both to the view, so
 * stepping through the tags threw the reader into a different trade.
 */

const bundle = await build({
  entryPoints: { a11y: new URL("../src/lib/a11y.ts", import.meta.url).pathname },
  bundle: true,
  format: "esm",
  platform: "neutral",
  write: false,
});
const { stepWithin } = await import(
  `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`
);

const chips = ["Stop hit", "Target hit", "Trailing stop"];

test("the arrows walk a chip row", () => {
  assert.equal(stepWithin(chips, "Stop hit", 1), "Target hit");
  assert.equal(stepWithin(chips, "Trailing stop", -1), "Target hit");
});

test("the ends are ends, not a wrap into another group", () => {
  assert.equal(stepWithin(chips, "Stop hit", -1), null);
  assert.equal(stepWithin(chips, "Trailing stop", 1), null);
});

test("a control outside the row has no neighbours in it", () => {
  assert.equal(stepWithin(chips, "Something else", 1), null);
});

test("the trade page asks the row first", () => {
  const source = readFileSync(new URL("../src/views/tradeDetailView.ts", import.meta.url), "utf8");
  const chipGuard = source.indexOf('closest?.(".tj-td-tagchips")');
  const viewNavigation = source.indexOf('if (e.key === "ArrowLeft") {\n      e.preventDefault();');
  assert.ok(chipGuard > 0, "the chip guard exists");
  assert.ok(viewNavigation > chipGuard, "and it runs before the trade navigation");
  assert.match(source, /stepWithin\(chips, e\.target as HTMLElement/);
});
