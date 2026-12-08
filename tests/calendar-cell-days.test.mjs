import assert from "node:assert/strict";
import { build } from "esbuild";
import { test } from "node:test";

// M20 — the month grid showed "-1", "0", "32" and "33" in the cells that belong
// to the neighbouring month, because the label printed the counter passed in
// rather than the date Date rolled it into.
const result = await build({
  entryPoints: { calendar: new URL("../src/lib/calendar.ts", import.meta.url).pathname },
  bundle: true,
  format: "esm",
  platform: "browser",
  write: false,
  outdir: "bundle",
  plugins: [
    {
      name: "obsidian-test-stub",
      setup(b) {
        b.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "test-stub" }));
        b.onLoad({ filter: /.*/, namespace: "test-stub" }, () => ({
          contents: "export const App = class {}; export const Notice = class {};",
          loader: "js",
        }));
      },
    },
  ],
});
const cal = await import(
  `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`
);

test("leading cells show the previous month's last days", () => {
  // November 2026 starts on a Sunday, so a Monday-first grid has six leading
  // cells: 26 to 31 of October.
  assert.equal(cal.calendarCellDay(2026, 10, 0), 31);
  assert.equal(cal.calendarCellDay(2026, 10, -1), 30);
  assert.equal(cal.calendarCellDay(2026, 10, -5), 26);
});

test("trailing cells show the next month's first days", () => {
  assert.equal(cal.calendarCellDay(2026, 10, 31), 1);
  assert.equal(cal.calendarCellDay(2026, 10, 32), 2);
  assert.equal(cal.calendarCellDay(2026, 10, 34), 4);
});

test("a day inside the month is unchanged, including a year boundary", () => {
  assert.equal(cal.calendarCellDay(2026, 10, 15), 15);
  assert.equal(cal.calendarCellDay(2026, 11, 32), 1, "December 32 is January 1");
  assert.equal(cal.calendarCellDay(2026, 0, 0), 31, "January 0 is December 31");
});
