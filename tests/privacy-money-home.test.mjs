import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { installElementHelpers, loadAnalyticsView } from "./support/analytics-view-host.mjs";

/**
 * Home shows money in the metric band, the payout card, the costs card, the
 * accounts widget, the trends table, the breakdown and the tags footer. Privacy
 * mode masks every one of them and leaves the journal's analysis detail — the
 * points, R, percentages, counts and durations — readable.
 *
 * This is a runtime walk of the real Home widgets, not a source grep: the
 * fixtures are synthetic and the exact figures below are deliberately made up.
 */

const MASK = "\u2022\u2022\u2022\u2022";
const money = /\p{Sc}\s?\d/u;

const dom = new JSDOM("<!doctype html><body></body>", { pretendToBeVisual: true });
global.window = dom.window;
global.document = dom.window.document;
global.HTMLElement = dom.window.HTMLElement;
installElementHelpers(dom.window);
const proto = dom.window.HTMLElement.prototype;
proto.setCssStyles = function (styles) { Object.assign(this.style, styles); };
proto.setCssProps = function (styles) { for (const [k, v] of Object.entries(styles)) this.style.setProperty(k, v); };
proto.setAttr = function (k, v) { this.setAttribute(k, v); };
proto.setAttrs = function (attrs) { for (const [k, v] of Object.entries(attrs)) this.setAttribute(k, v); };
proto.removeClass = function (...names) { this.classList.remove(...names); };
proto.hasClass = function (name) { return this.classList.contains(name); };
dom.window.SVGElement.prototype.setCssStyles = function (styles) { Object.assign(this.style, styles); };
dom.window.SVGElement.prototype.setCssProps = function (styles) { for (const [k, v] of Object.entries(styles)) this.style.setProperty(k, v); };
dom.window.SVGElement.prototype.addClass = function (...names) { this.classList.add(...names); };
global.createDiv = (o = {}) => {
  const el = document.createElement("div");
  if (o.cls) el.className = o.cls;
  if (o.text !== undefined) el.textContent = o.text;
  return el;
};
global.createEl = (tag) => document.createElement(tag);

const HomeView = await loadAnalyticsView();

const trade = (over = {}) => ({
  id: `p/${Math.random().toString(36).slice(2)}.md`,
  symbol: "MES",
  direction: "long",
  quantity: 4,
  entryPrice: 100,
  exitPrice: 112.5,
  stopLoss: 95,
  pnl: 250,
  pnlPoints: 12.5,
  date: "2026-11-02",
  entryTime: "10:00:00",
  exitTime: "10:30:00",
  account: "Alpha",
  accountType: "funded",
  commission: 1.25,
  fees: 0.5,
  setup: "Breakout",
  mistake: "Entered early",
  psychology_tags: ["Focused"],
  rating: 4,
  origin: "manual",
  dataSource: "manual",
  ...over,
});

const trades = () => [
  trade(),
  trade({
    id: "p/loss.md",
    direction: "short",
    quantity: 2,
    entryPrice: 210,
    exitPrice: 206,
    stopLoss: 212,
    pnl: -80,
    pnlPoints: -4,
    date: "2026-11-03",
    entryTime: "11:00:00",
    exitTime: "11:05:00",
    setup: "",
    mistake: "",
    psychology_tags: [],
  }),
  trade({
    id: "p/win.md",
    pnl: 45.5,
    pnlPoints: 2.275,
    entryPrice: 101,
    exitPrice: 103.275,
    stopLoss: 99,
    date: "2026-11-04",
    setup: "Breakout",
    mistake: "",
    psychology_tags: ["Focused"],
    commission: 0.75,
    fees: 0,
  }),
];

function pluginFor(privacyMode) {
  const accounts = [{ id: "a1", name: "Alpha", type: "funded", size: 50000, rules: { target: 3000, maxLoss: 2000, dailyLoss: 1000 } }];
  return {
    settings: {
      timeZone: "UTC",
      dateFormat: "YYYY-MM-DD",
      weekStart: "monday",
      privacyMode,
      animations: false,
      propAccounts: accounts,
      payouts: [{ id: "pay1", accountId: "a1", date: "2026-11-02", amount: 500, status: "paid" }],
      excludeDemosFromPortfolio: false,
      includeCopiesInPortfolioAnalytics: false,
      setups: ["Breakout"],
      reviewOptions: { psychology: ["Focused"], mistakes: ["Entered early"] },
      dashboardBreakdownTab: "symbol",
      dashboardTagsTab: "mistakes",
    },
    loadTradesExpanded: async () => trades(),
    mappedAccount: () => undefined,
    isArchivedTrade: () => false,
    resolveAccountType: () => "funded",
    displayAccount: (id) => id,
    payoutsFor: (id) => [{ id: "pay1", accountId: id, date: "2026-11-02", amount: 500, status: "paid" }],
    depositsFor: () => [{ id: "dep1", accountId: "a1", date: "2026-11-01", amount: 2500 }],
    feeAdjustmentsFor: () => [],
    accountPayoutsTotal: () => 500,
    accountDepositsTotal: () => 2500,
    openingCapitalOf: () => 50000,
    getPrimaryAccount: () => accounts[0],
    openAccounts: () => {},
    openAccountDashboard: () => {},
    openImport: () => {},
    openAddPanel: () => {},
    openTradeLogView: () => {},
    openTradeLogForDay: () => {},
    openTradeLogForBreakdown: () => {},
    saveSettings: async () => {},
  };
}

function home(privacyMode) {
  const view = new HomeView({ app: {} }, pluginFor(privacyMode));
  view._accountIds = [];
  view._accountTypes = [];
  view._finCache = new WeakMap();
  return view;
}

const host = (cls = "tj-app") => {
  const el = document.createElement("div");
  el.className = cls;
  document.body.append(el);
  return el;
};

const containsMoney = (el) => {
  if (money.test(el.textContent || "")) return true;
  for (const node of el.querySelectorAll("*")) {
    for (const attr of node.getAttributeNames()) {
      if (attr !== "title" && attr !== "aria-label" && attr !== "aria-description" && !attr.startsWith("data-")) continue;
      if (money.test(node.getAttribute(attr) || "")) return true;
    }
  }
  return false;
};

const assertMaskedValue = (el, label) => {
  assert.ok(el, `${label} rendered`);
  assert.equal(el.textContent.trim(), MASK, `${label} shows the mask`);
  assert.ok(el.classList.contains("tj-money"), `${label} carries the money class`);
};

test("privacy on: every money metric in the Home band is masked", () => {
  const view = home(true);
  const root = host();
  const moneyMetrics = ["m.netpnl", "m.expectancy", "m.bestday", "m.worstday", "m.avgwin", "m.avgloss", "m.maxdd", "m.largestwin", "m.largestloss", "m.avgdailypl"];
  for (const id of moneyMetrics) {
    const body = document.createElement("div");
    root.append(body);
    view.renderMetricBody(body, trades(), id);
    assertMaskedValue(body.querySelector(".tj-metric-value"), id);
    assert.ok(!containsMoney(body), `${id} leaves no dollar on screen`);
  }
  dom.window.close();
});

test("privacy on: points, R, percentages, counts and durations in the Home band stay readable", () => {
  const view = home(true);
  const root = host();
  const readable = [
    ["m.winrate", /%/],
    ["m.trades", /^\d+$/],
    ["m.holdtime", /\d/],
    ["m.expr", /R$/],
    ["m.profitfactor", /[\d∞]/],
    ["m.winstreak", /^\d+$/],
  ];
  for (const [id, pattern] of readable) {
    const body = document.createElement("div");
    root.append(body);
    view.renderMetricBody(body, trades(), id);
    const value = body.querySelector(".tj-metric-value");
    assert.ok(value, `${id} rendered`);
    assert.match(value.textContent.trim(), pattern, `${id} stays readable`);
    assert.notEqual(value.textContent.trim(), MASK, `${id} is not masked`);
  }
  dom.window.close();
});

test("privacy on: the costs, payouts, accounts, trends, breakdown and tags widgets mask only dollars", () => {
  const view = home(true);
  const root = host("tj-app tj-privacy");

  const costs = document.createElement("div");
  root.append(costs);
  view.renderCostsWidget(costs, trades(), [trade({ id: "p/prev.md", commission: 2, fees: 0 })]);
  assertMaskedValue(costs.querySelector(".tj-costs-value"), "costs total");
  assertMaskedValue(costs.querySelector(".tj-costs-row-value"), "costs legend");
  assert.match(costs.querySelector(".tj-costs-sub").textContent, /\/ trade/, "the per-trade word stays");
  assert.ok(!containsMoney(costs), "no dollar survives in the costs card");

  const payouts = document.createElement("div");
  root.append(payouts);
  view.renderPayoutsWidget(payouts);
  assertMaskedValue(payouts.querySelector(".tj-payout-summary-value"), "payout total");
  assert.ok(!containsMoney(payouts), "no dollar survives in the payout card");

  const accounts = document.createElement("div");
  root.append(accounts);
  view.renderAccountsPreviewWidget(accounts);
  assertMaskedValue(accounts.querySelector(".tj-ha-hero-bal"), "accounts widget balance");
  for (const fact of accounts.querySelectorAll(".tj-ha-fact-v")) {
    const label = fact.parentElement?.querySelector(".tj-ha-fact-k")?.textContent || "";
    if (["Net trading", "Payouts", "Capital", "Value change"].includes(label)) {
      assertMaskedValue(fact, `accounts widget ${label}`);
    }
  }
  for (const bal of accounts.querySelectorAll(".tj-ha-row-bal")) assertMaskedValue(bal, "accounts widget row balance");
  assert.ok(!containsMoney(accounts), "no dollar survives in the accounts widget");

  const trends = document.createElement("div");
  root.append(trends);
  view.renderTrendsWidget(trends, trades());
  assert.ok(trends.querySelectorAll(".tj-trendval").length > 0, "trends rendered");
  assert.ok(!containsMoney(trends), "no dollar survives in the trends table");
  assert.ok([...trends.querySelectorAll(".tj-trendval")].some((el) => /%|R|m|d/.test(el.textContent)), "non-money readings stay");

  const breakdown = document.createElement("div");
  root.append(breakdown);
  view.renderBreakdownWidget(breakdown, trades());
  for (const val of breakdown.querySelectorAll(".tj-bd-row-val")) assertMaskedValue(val, "breakdown row");
  assert.ok(!containsMoney(breakdown), "no dollar survives in the breakdown");
  assert.ok([...breakdown.querySelectorAll(".tj-bd-row-win")].every((el) => /%|—/.test(el.textContent)), "win rates stay readable");

  const tags = document.createElement("div");
  root.append(tags);
  view.renderBehavioralTagsWidget(tags, trades());
  assert.ok(!containsMoney(tags), "no dollar survives in the tags card");
  assert.match(tags.textContent, /occurrence/, "the count stays readable");
  dom.window.close();
});

test("privacy off: the same Home surfaces show the real dollars", () => {
  const view = home(false);
  const root = host();
  const body = document.createElement("div");
  root.append(body);
  view.renderMetricBody(body, trades(), "m.netpnl");
  const value = body.querySelector(".tj-metric-value");
  assert.match(value.textContent, /\$/, "the metric band shows money");
  assert.ok(!value.textContent.includes(MASK), "no mask when privacy is off");

  const costs = document.createElement("div");
  root.append(costs);
  view.renderCostsWidget(costs, trades());
  assert.match(costs.querySelector(".tj-costs-value").textContent, /\$/, "the costs card shows money");
  assert.ok(!costs.textContent.includes(MASK), "no mask in the costs card");
  dom.window.close();
});
