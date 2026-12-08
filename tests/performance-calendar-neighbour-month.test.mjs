// The month grid is one week wide at its edges: Monday 30 November sits in the
// same row as Tuesday 1 December. The owner's December view drew that Monday as
// a bare grey number, and the same week quoted -$476 in November and +$1,304 in
// December. These are his numbers, from his own calendar.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { JSDOM } from "jsdom";
import { build } from "esbuild";
import Module from "node:module";
import { fileURLToPath } from "node:url";
import { installElementHelpers } from "./support/analytics-view-host.mjs";

let dom;
let Widget;

const byDay = new Map([
  ["2026-11-30", -476],
  ["2026-12-01", 256],
  ["2026-12-02", 15],
  ["2026-12-03", 134],
  ["2026-12-04", 899],
  ["2026-05-01", 500],
]);
const decisionsByDay = new Map([
  ["2026-11-30", { count: 2, wins: 0, losses: 2 }],
  ["2026-12-01", { count: 2, wins: 2, losses: 0 }],
  ["2026-12-02", { count: 1, wins: 1, losses: 0 }],
  ["2026-12-03", { count: 1, wins: 1, losses: 0 }],
  ["2026-12-04", { count: 3, wins: 3, losses: 0 }],
  ["2026-05-01", { count: 1, wins: 1, losses: 0 }],
]);
const summarize = () => ({
  net: { byDay },
  decisionsByDay,
  costCoverage: { missingCommission: 0, missingFees: 0 },
  eligibleLegCount: 9,
});

before(async () => {
  dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });
  const { window } = dom;
  global.window = window;
  global.document = window.document;
  global.HTMLElement = window.HTMLElement;
  global.Node = window.Node;
  global.MouseEvent = window.MouseEvent;
  installElementHelpers(window);
  const entry = fileURLToPath(new URL("../src/widgets/performanceCalendarWidget.ts", import.meta.url));
  const result = await build({
    entryPoints: [entry], bundle: true, write: false, platform: "node", format: "cjs", external: ["obsidian"],
  });
  const compiled = new Module(entry);
  compiled.filename = entry;
  compiled.paths = Module._nodeModulePaths(fileURLToPath(new URL("../src/widgets", import.meta.url)));
  const requireOriginal = compiled.require.bind(compiled);
  compiled.require = (id) => (id === "obsidian" ? {} : requireOriginal(id));
  compiled._compile(result.outputFiles[0].text, entry);
  Widget = compiled.exports.PerformanceCalendarWidget;
});

after(() => dom?.window.close());
beforeEach(() => document.body.replaceChildren());

function mount(initialMonth) {
  const host = document.createElement("div");
  document.body.append(host);
  const picks = [];
  new Widget(host, [], {
    summarize,
    onDayClick: (key) => picks.push(key),
    initialMonth,
    todayKey: "2026-12-06",
    dateFormat: "",
    showWeekends: false,
    weekStart: "monday",
  });
  return { host, picks };
}

const cellFor = (host, day) =>
  [...host.querySelectorAll(".tj-pcal-cell")].find((c) => c.querySelector(".tj-pcal-num")?.textContent === day);

test("a neighbouring month's day that traded keeps its result, faded", () => {
  const { host } = mount("2026-12-01");
  const cell = cellFor(host, "30");

  assert.equal(host.querySelectorAll(".tj-pcal-cell.is-other").length, 1);
  assert.ok(cell.classList.contains("is-dim"), "still reads as another month");
  assert.ok(cell.classList.contains("is-neg"), "carries the loss tone");
  assert.equal(cell.querySelector(".tj-pcal-val")?.textContent, "-$476");
});

test("one week quotes one number, whichever month it is seen from", () => {
  const december = mount("2026-12-01").host;
  assert.equal(december.querySelector(".tj-pcal-wk .tj-pcal-wkpnl")?.textContent, "+$828");
  // The row's week is the week of the year, and the same in both months.
  assert.deepEqual(
    [...december.querySelectorAll(".tj-pcal-wknum")].map((n) => n.textContent),
    ["49", "50", "51", "52", "53"]
  );

  const november = mount("2026-11-01").host;
  assert.deepEqual(
    [...november.querySelectorAll(".tj-pcal-wknum")].map((n) => n.textContent),
    ["44", "45", "46", "47", "48", "49"]
  );
  const weekTotals = [...november.querySelectorAll(".tj-pcal-wkpnl")].map((n) => n.textContent);
  assert.equal(weekTotals.at(-1), "+$828");
  assert.equal(cellFor(november, "1").querySelector(".tj-pcal-val")?.textContent, "+$256");
});

test("hovering the 30th gives the day card, not silence", () => {
  const { host } = mount("2026-12-01");
  cellFor(host, "30").dispatchEvent(new window.MouseEvent("mouseenter", { clientX: 20, clientY: 20 }));

  const tip = document.querySelector(".tj-tip");
  assert.ok(tip, "a card appears");
  assert.match(tip.textContent, /30 Nov 2026/);
  assert.match(tip.textContent, /-\$476\.00/);
  assert.match(tip.textContent, /2 trades/);
});

test("an empty day says so instead of showing nothing", () => {
  const { host } = mount("2026-12-01");
  const empty = cellFor(host, "7");
  empty.dispatchEvent(new window.MouseEvent("mouseenter", { clientX: 20, clientY: 20 }));

  assert.match(document.querySelector(".tj-tip")?.textContent ?? "", /No trades/);
});

test("a day cell opens from the keyboard, with the date in its name", () => {
  const { host, picks } = mount("2026-12-01");
  const cell = cellFor(host, "30");

  assert.equal(cell.getAttribute("role"), "button");
  assert.equal(cell.tabIndex, 0);
  assert.match(cell.querySelector(".tj-sr-only")?.textContent ?? "", /Mon, Nov 30/);

  cell.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  assert.deepEqual(picks, ["2026-11-30"]);
});

test("with weekends hidden, a Sunday-start week still draws Friday", () => {
  // Five columns and a Sunday-start order advanced seven days at a time, so the
  // sixth weekday — Friday — was never drawn, and its money was missing from the
  // week total too. 1 May 2026 is a Friday.
  const host = document.createElement("div");
  document.body.append(host);
  new Widget(host, [], {
    summarize,
    onDayClick: () => {},
    initialMonth: "2026-05-01",
    todayKey: "2026-12-06",
    dateFormat: "",
    showWeekends: false,
    weekStart: "sunday",
  });

  const cell = cellFor(host, "1");
  assert.ok(cell, "Friday 1 May has a cell");
  assert.equal(cell.querySelector(".tj-pcal-val")?.textContent, "+$500", "with its result");
  const totals = [...host.querySelectorAll(".tj-pcal-wkpnl")].map((n) => n.textContent);
  assert.ok(totals.includes("+$500"), "and the week total carries it");
});
