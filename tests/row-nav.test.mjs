import assert from "node:assert/strict";
import { build } from "esbuild";
import { test } from "node:test";
import { readFileSync } from "node:fs";

const bundled = await build({
  entryPoints: { rowNav: new URL("../src/lib/rowNav.ts", import.meta.url).pathname },
  bundle: true,
  format: "esm",
  platform: "browser",
  write: false,
});
const { nextRowIndex } = await import(
  `data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString("base64")}`
);

test("the arrows move one row and stop at the ends", () => {
  assert.equal(nextRowIndex(0, 5, "ArrowDown"), 1);
  assert.equal(nextRowIndex(3, 5, "ArrowDown"), 4);
  assert.equal(nextRowIndex(4, 5, "ArrowDown"), null, "no wrap: the last row is the end");
  assert.equal(nextRowIndex(4, 5, "ArrowUp"), 3);
  assert.equal(nextRowIndex(0, 5, "ArrowUp"), null);
});

test("Home and End go to the edges, including from nowhere", () => {
  assert.equal(nextRowIndex(3, 5, "Home"), 0);
  assert.equal(nextRowIndex(3, 5, "End"), 4);
  assert.equal(nextRowIndex(-1, 5, "ArrowDown"), 0, "first press lands on the first row");
  assert.equal(nextRowIndex(-1, 5, "ArrowUp"), 0);
});

test("a single row goes nowhere, and an empty table is ignored", () => {
  assert.equal(nextRowIndex(0, 1, "ArrowDown"), null);
  assert.equal(nextRowIndex(0, 1, "ArrowUp"), null);
  assert.equal(nextRowIndex(0, 1, "End"), 0);
  assert.equal(nextRowIndex(0, 0, "ArrowDown"), null);
});

test("keys that are not navigation are left alone", () => {
  for (const key of ["Enter", " ", "a", "Tab", "PageDown"]) {
    assert.equal(nextRowIndex(0, 5, key), null, `${key} must not move the focus`);
  }
});

test("the ledger wires the rule and keeps one Tab stop", () => {
  const source = readFileSync(new URL("../src/lib/tradeTable.ts", import.meta.url), "utf8");
  assert.match(source, /nextRowIndex\(from, all\.length, event\.key\)/);
  assert.match(source, /setRovingTabStop\(body, all\[to\]\)/);
  assert.match(source, /row\.tabIndex = -1/);
  assert.match(source, /event\.ctrlKey \|\| event\.metaKey \|\| event\.altKey/);
});
