import assert from "node:assert/strict";
import { build } from "esbuild";
import { test } from "node:test";

// One journal, one Net. Home computes its figures through summarizeFinancials'
// population; the account card computes its own. This test is the contract that
// both read the same rows, and it is deliberately written against the two public
// entry points rather than either implementation.

const result = await build({
  entryPoints: {
    money: new URL("../src/lib/money.ts", import.meta.url).pathname,
    accountMetrics: new URL("../src/lib/accountMetrics.ts", import.meta.url).pathname,
  },
  bundle: true,
  outdir: "bundle",
  format: "esm",
  platform: "browser",
  write: false,
  loader: { ".png": "dataurl" },
  plugins: [
    {
      name: "obsidian-test-stub",
      setup(b) {
        b.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "test-stub" }));
        b.onLoad({ filter: /.*/, namespace: "test-stub" }, () => ({
          contents: [
            "export const App = class {};",
            "export const TFile = class {};",
            "export const TFolder = class {};",
            "export const normalizePath = (p) => p;",
            "export const setIcon = () => {};",
            "export const Notice = class Notice {};",
          ].join("\n"),
          loader: "js",
        }));
      },
    },
  ],
});
const load = async (name) => {
  const file = result.outputFiles.find((f) => f.path.endsWith(`/${name}.js`));
  assert.ok(file, `bundle output for ${name} missing`);
  return import(`data:text/javascript;base64,${Buffer.from(file.text).toString("base64")}`);
};
const money = await load("money");
const accountMetrics = await load("accountMetrics");

const dayOf = (t) => t.date;

const complete = (over = {}) => ({
  id: "d1",
  date: "2026-11-10",
  entryTime: "09:30",
  exitTime: "09:40",
  symbol: "NQ",
  account: "A",
  accountType: "live",
  direction: "long",
  quantity: 1,
  entryPrice: 20000,
  exitPrice: 20010,
  exitPriceSet: true,
  commission: 0,
  fees: 0,
  pnl: 100,
  pnlPoints: 10,
  ...over,
});

/** An entry with no exit: the position is still open, so no money is realized. */
const openPosition = (over = {}) => ({
  ...complete(over),
  id: "open",
  exitPrice: undefined,
  exitTime: undefined,
  pnl: 500,
  fills: [
    { side: "buy", qty: 1, price: 20000, time: "09:30", instant: "2026-11-10T14:30:00Z" },
  ],
  ...over,
});

const scopeOf = (ids = ["acc-1"]) => ({
  kind: "all-included-accounts",
  accountIdOf: () => "acc-1",
  includedAccountIds: new Set(ids),
});

const homeNet = (trades) =>
  money.summarizeFinancials(trades, { scope: scopeOf(), dayKey: dayOf }).net.total;

const accountNet = (trades) =>
  accountMetrics.computeAccountMetrics({
    trades,
    size: 100000,
    capital: 100000,
    dayKey: dayOf,
  }).net;

test("a duplicated row never counts twice on either surface", () => {
  const rows = [complete(), complete()];
  assert.equal(homeNet(rows), 100, "Home already dedupes by note id");
  assert.equal(accountNet(rows), homeNet(rows), "the account card must read the same population");
});

test("an open position is not realized money on either surface", () => {
  const rows = [complete(), openPosition()];
  assert.equal(homeNet(rows), 100);
  assert.equal(accountNet(rows), homeNet(rows), "an open trade is not in Net anywhere");
});

test("a partially closed position counts the money it realized, on both surfaces", () => {
  // Entry 4, exit 2, $10 realized on the closed contracts, two still open.
  const partiallyClosed = complete({
    id: "partial",
    quantity: 4,
    pnl: 10,
    pnlPoints: 0.5,
    exitPrice: 20000.5,
    fills: [
      { side: "buy", qty: 4, price: 20000, time: "09:30", instant: "2026-11-10T14:30:00Z" },
      { side: "sell", qty: 2, price: 20000.5, time: "09:40", instant: "2026-11-10T14:40:00Z" },
    ],
  });
  assert.equal(homeNet([partiallyClosed]), 10, "a realized partial close is money");
  assert.equal(accountNet([partiallyClosed]), homeNet([partiallyClosed]));
});

test("both surfaces agree on a mixed journal", () => {
  const rows = [
    complete(),
    complete(), // duplicate id
    complete({ id: "d2", pnl: -50, exitPrice: 19995 }),
    openPosition(),
  ];
  assert.equal(homeNet(rows), 50);
  assert.equal(accountNet(rows), 50);
  assert.equal(accountNet(rows), homeNet(rows));
});

test("a profit factor with nothing to divide reads a dash on every surface", () => {
  // No trades: no ratio. A brand-new account used to read ∞ on its card — a
  // perfect record — while its own page said —.
  // No winning result at all is a real 0.00 (every result was a loss); the
  // "nothing to divide" case is NaN, which is what a fresh account carries.
  assert.equal(money.fmtProfitFactor(0), "0.00");
  assert.equal(money.fmtProfitFactor(Number.NaN), "—");
  // All winners: infinite is the truthful answer, not a gap.
  assert.equal(money.fmtProfitFactor(Infinity), "∞");
  // A real ratio keeps two decimals.
  assert.equal(money.fmtProfitFactor(1.5), "1.50");
  assert.equal(money.fmtProfitFactor(0.34), "0.34");
});
