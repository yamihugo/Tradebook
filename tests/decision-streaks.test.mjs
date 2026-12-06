import assert from "node:assert/strict";
import { build } from "esbuild";
import { test } from "node:test";

const result = await build({
  entryPoints: [new URL("../src/lib/process.ts", import.meta.url).pathname],
  bundle: true,
  format: "esm",
  platform: "browser",
  write: false,
  plugins: [
    {
      name: "obsidian-test-stub",
      setup(build) {
        build.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "test-stub" }));
        build.onLoad({ filter: /.*/, namespace: "test-stub" }, () => ({
          contents:
            "export const App = class {}; export const TFile = class {}; export const Notice = class {};" +
            "export const normalizePath = (p) => p; export const setIcon = () => {};",
          loader: "js",
        }));
      },
    },
  ],
});
const process_ = await import(
  `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`
);

const dayOf = (t) => t.date;

/** A base decision plus N copies of it: one decision, several ledger rows. */
const copiedDecision = ({ id, date, pnl, legs = 1 }) => {
  const rows = [{ id, date, entryTime: "09:30", exitTime: "09:40", pnl }];
  for (let i = 1; i < legs; i++) {
    rows.push({
      id: `${id}-copy${i}`,
      date,
      entryTime: "09:30",
      exitTime: "09:40",
      pnl,
      isCopiedTrade: true,
      copyBaseKey: id,
      account: `acc-${i}`,
    });
  }
  return rows;
};

test("a decision copied to three accounts is one win, not a three-win streak", () => {
  const rows = copiedDecision({ id: "d1", date: "2026-11-10", pnl: 250, legs: 3 });
  const stats = process_.streakStats(rows);
  assert.equal(stats.bestWin, 1, "three ledger rows of one decision must not read as three wins");
  assert.equal(stats.current, 1);
});

test("legs of one losing decision do not satisfy 'after two losses'", () => {
  // One losing decision, two legs, then a fresh decision: the trader has seen a
  // single loss, not two, so the next trade is not a tilt trade.
  const rows = [
    ...copiedDecision({ id: "d1", date: "2026-11-10", pnl: -200, legs: 2 }),
    { id: "d2", date: "2026-11-10", entryTime: "10:30", exitTime: "10:40", pnl: -100 },
  ];
  const signals = process_.computeProcessSignals(rows, dayOf);
  assert.equal(signals.afterTwoLosses, 0, "two legs of one loss are one loss");

  // Two real losing decisions in a row do count.
  const real = [
    { id: "d1", date: "2026-11-10", entryTime: "09:30", exitTime: "09:40", pnl: -200 },
    { id: "d2", date: "2026-11-10", entryTime: "10:30", exitTime: "10:40", pnl: -100 },
    { id: "d3", date: "2026-11-10", entryTime: "11:30", exitTime: "11:40", pnl: 50 },
  ];
  assert.equal(process_.computeProcessSignals(real, dayOf).afterTwoLosses, 1);
});

test("a copied decision's legs sum into one Net outcome for the streak", () => {
  // Base leg +$300, copy leg -$100: the decision is +$200, so it is a win, and
  // the pair counts as one step.
  const rows = [
    { id: "d1", date: "2026-11-10", entryTime: "09:30", exitTime: "09:40", pnl: 300 },
    {
      id: "d1-copy1",
      date: "2026-11-10",
      entryTime: "09:30",
      exitTime: "09:40",
      pnl: -100,
      isCopiedTrade: true,
      copyBaseKey: "d1",
      account: "acc-1",
    },
  ];
  const stats = process_.streakStats(rows);
  assert.equal(stats.bestWin, 1);
  assert.equal(stats.worstLoss, 0, "legs are netted, not classified one by one");
});
