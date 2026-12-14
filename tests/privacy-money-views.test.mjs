import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import Module from "node:module";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { JSDOM } from "jsdom";

/**
 * The accounts list, the account page, the sidebar and the two cash dialogs are
 * the rest of the money surfaces. This walks their real DOM with privacy on and
 * off: every dollar must be the mask, and the account size, contracts, points,
 * R, percentages and counts must stay readable.
 */

const dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });
const win = dom.window;
Object.assign(globalThis, {
  document: win.document,
  window: win,
  HTMLElement: win.HTMLElement,
  SVGElement: win.SVGElement,
  HTMLInputElement: win.HTMLInputElement,
  HTMLTextAreaElement: win.HTMLTextAreaElement,
  MutationObserver: win.MutationObserver,
});
const proto = win.HTMLElement.prototype;
proto.createEl = function (tag, options = {}) {
  const el = this.ownerDocument.createElement(tag);
  if (options.cls) el.className = options.cls;
  if (options.text !== undefined) el.textContent = options.text;
  for (const [name, value] of Object.entries(options.attr ?? {})) el.setAttribute(name, String(value));
  this.append(el);
  return el;
};
proto.createDiv = function (o) { return this.createEl("div", o); };
proto.createSpan = function (o) { return this.createEl("span", o); };
proto.empty = function () { this.replaceChildren(); };
proto.addClass = function (...names) { this.classList.add(...names); };
proto.removeClass = function (...names) { this.classList.remove(...names); };
proto.hasClass = function (name) { return this.classList.contains(name); };
proto.toggleClass = function (name, force) { this.classList.toggle(name, force); };
proto.setText = function (text) { this.textContent = text; };
proto.setAttr = function (name, value) { this.setAttribute(name, value); };
proto.setAttrs = function (attrs) { for (const [k, v] of Object.entries(attrs)) this.setAttribute(k, v); };
proto.setCssStyles = function (styles) { Object.assign(this.style, styles); };
proto.setCssProps = function (styles) { for (const [k, v] of Object.entries(styles)) this.style.setProperty(k, v); };
win.SVGElement.prototype.setCssStyles = function (styles) { Object.assign(this.style, styles); };
win.SVGElement.prototype.setCssProps = function (styles) { for (const [k, v] of Object.entries(styles)) this.style.setProperty(k, v); };
win.SVGElement.prototype.addClass = function (...names) { this.classList.add(...names); };
globalThis.createEl = (tag) => document.createElement(tag);
globalThis.createDiv = (o = {}) => {
  const el = document.createElement("div");
  if (o.cls) el.className = o.cls;
  if (o.text !== undefined) el.textContent = o.text;
  return el;
};

async function loadView(relative) {
  const entry = fileURLToPath(new URL(relative, import.meta.url));
  const result = await build({
    entryPoints: [entry], bundle: true, write: false, platform: "node", format: "cjs",
    external: ["obsidian"], loader: { ".png": "dataurl" },
  });
  class ItemView { constructor(leaf) { this.leaf = leaf; this.app = leaf?.app ?? {}; this.contentEl = document.createElement("div"); } }
  class Modal {
    constructor(app) { this.app = app; this.contentEl = document.createElement("div"); this.modalEl = document.createElement("div"); this.titleEl = document.createElement("div"); this.titleEl.setText = (t) => { this.titleEl.textContent = t; }; }
    open() { this.onOpen?.(); document.body.append(this.contentEl); }
    close() { this.onClose?.(); this.contentEl.remove(); }
  }
  class SuggestModal extends Modal {}
  class Notice { constructor(message) { (globalThis.testNotices ||= []).push(message); } setMessage() { return this; } hide() {} }
  class TFile {}
  const obsidian = { ItemView, Modal, SuggestModal, Notice, TFile, setIcon() {}, Platform: { isMobile: false } };
  const compiled = new Module(entry);
  compiled.filename = entry;
  compiled.paths = Module._nodeModulePaths(dirname(entry));
  const requireOriginal = compiled.require.bind(compiled);
  compiled.require = (id) => (id === "obsidian" ? obsidian : requireOriginal(id));
  compiled._compile(result.outputFiles[0].text, entry);
  return compiled.exports;
}

const MASK = "\u2022\u2022\u2022\u2022";
const money = /\p{Sc}\s?\d/u;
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

const trade = (over = {}) => ({
  id: `p/${Math.random().toString(36).slice(2)}.md`,
  symbol: "MES", direction: "long", quantity: 4,
  entryPrice: 100, exitPrice: 112.5, stopLoss: 95,
  pnl: 250, pnlPoints: 12.5, date: "2026-11-02",
  entryTime: "10:00:00", exitTime: "10:30:00",
  account: "Alpha", accountType: "funded", commission: 1.25, fees: 0.5,
  setup: "Breakout", mistake: "", psychology_tags: [], rating: 4,
  origin: "manual", dataSource: "manual", ...over,
});
const trades = () => [trade(), trade({ id: "p/2.md", pnl: -80, pnlPoints: -4, date: "2026-11-03", entryPrice: 210, exitPrice: 206, stopLoss: 212, quantity: 2 })];

const accounts = [{ id: "a1", name: "Alpha", type: "funded", size: 50000, createdAt: "2026-01-01", rules: { target: 3000, maxLoss: 2000, dailyLoss: 1000 } }];

function pluginFor(privacyMode) {
  return {
    app: { workspace: {}, setting: { open() {}, openTabById() {} } },
    settings: {
      timeZone: "UTC", dateFormat: "YYYY-MM-DD", weekStart: "monday",
      privacyMode, animations: false,
      propAccounts: accounts,
      payouts: [{ id: "pay1", accountId: "a1", date: "2026-11-02", amount: 500, status: "paid" }],
      excludeDemosFromPortfolio: false, includeCopiesInPortfolioAnalytics: false,
      accountsShowArchived: false, accountsGroupBy: "type", accountsChartPeriod: "all",
      reentryWindowMinutes: 15,
      sidebar: { pinned: ["account:a1"], hidden: [], order: [] },
      setups: ["Breakout"], reviewOptions: { psychology: [], mistakes: [] },
    },
    loadTradesExpanded: async () => trades(),
    mappedAccount: (name) => accounts.find((a) => a.name === name) ?? null,
    isArchivedTrade: () => false,
    resolveAccountType: () => "funded",
    displayAccount: (name) => name,
    firmLogoUrl: () => "",
    payoutsFor: (id) => [{ id: "pay1", accountId: id, date: "2026-11-02", amount: 500, status: "paid" }],
    depositsFor: () => [{ id: "dep1", accountId: "a1", date: "2026-11-01", amount: 2500 }],
    feeAdjustmentsFor: () => [
      { id: "fee1", accountId: "a1", date: "2026-11-04", amount: -25, kind: "adjustment", note: "broker fees", period: { from: "2026-11-01", to: "2026-11-04" } },
    ],
    allocatedKeysFor: () => new Set(),
    accountPayoutsTotal: () => 500,
    accountDepositsTotal: () => 2500,
    openingCapitalOf: () => 50000,
    getPrimaryAccount: () => accounts[0],
    saveSettings: async () => {},
    reloadAllViews: async () => {},
    registerPayout: async () => {},
    removePayout: async () => {},
    registerFeeAdjustment: async () => {},
    removeFeeAdjustment: async () => {},
    registerDeposit: async () => {},
    removeDeposit: async () => {},
    openAccountDashboard: () => {},
    openAccounts: () => {},
    openImport: () => {},
    openAddPanel: () => {},
    openTradeLogView: () => {},
    openTradeLogForDay: () => {},
    openTradeLogForBreakdown: () => {},
    openTradeDetail: () => {},
    openSetups: () => {},
    openSetupsForCreation: () => {},
    knownSetups: async () => ["Breakout"],
    addSetup: async () => {},
    applyBroadcast: () => {},
    storeTrades: async () => {},
    archiveAccount: async () => {},
    unarchiveAccount: async () => {},
    removeAccount: async () => {},
    renameAccount: async () => {},
    upgradeAccountToFunded: async () => {},
    linkEvalToFunded: async () => {},
    accountDeletionSummary: () => "",
  };
}

const mount = (cls = "tj-app") => {
  const root = document.createElement("div");
  root.className = cls;
  document.body.append(root);
  return root;
};

const assertNoMoney = (el, label) => {
  assert.ok(!containsMoney(el), `${label} must not keep a dollar on screen: ${el.textContent.match(/.{0,24}\p{Sc}.{0,24}/u)?.[0] || ""}`);
};

test("privacy on: the accounts list masks balances, capital and card dollars, and keeps percentages and sizes", async () => {
  const { AccountsListView } = await loadView("../src/views/accountsListView.ts");
  const view = new AccountsListView({ app: {} }, pluginFor(true));
  view.contentEl = mount();
  view.trades = trades();
  view.render();
  const root = view.contentEl;
  assertNoMoney(root, "the accounts list");
  assert.equal(root.querySelector(".tj-acct-bal-v").textContent.trim(), MASK, "the card balance is the mask");
  for (const cell of root.querySelectorAll(".tj-acct-strip-v")) {
    const label = cell.parentElement?.querySelector(".tj-acct-strip-k")?.textContent || "";
    if (["Account Capital", "Remaining Account P&L", "Recorded Value", "Paid Out"].includes(label)) {
      assert.equal(cell.textContent.trim(), MASK, `${label} is masked`);
    }
  }
  assert.match(root.querySelector(".tj-acct-bal-g").textContent, /%/, "the percentage stays readable");
  assert.ok([...root.querySelectorAll(".tj-acct-mini-v")].some((el) => /%/.test(el.textContent)), "mini percentages stay");
  dom.window.close();
});

test("privacy on: the account page masks balance, equity, risk and performance dollars and keeps R, percentages and counts", async () => {
  const { AccountDashboardView } = await loadView("../src/views/accountDashboard.ts");
  const view = new AccountDashboardView({ app: {} }, pluginFor(true));
  view.contentEl = mount();
  view.accountId = "a1";
  view.trades = trades();
  view.render();
  const root = view.contentEl;
  assertNoMoney(root, "the account page");
  assert.equal(root.querySelector(".tj-acc-big").textContent.trim(), MASK, "the balance is the mask");
  for (const el of root.querySelectorAll(".tj-acc-risk-stat-v")) {
    if (el.textContent.includes("Unavailable")) continue;
    assert.equal(el.textContent.trim(), MASK, "a risk figure is the mask, with no sign left");
  }
  assert.match(root.querySelector(".tj-acc-riskaxis").textContent, /room to floor|Drawdown state unavailable/, "the axis words stay");
  assert.ok([...root.querySelectorAll(".tj-acc-disc-num")].every((el) => /%|—/.test(el.textContent)), "the discipline percentages stay");
  assert.ok([...root.querySelectorAll(".tj-acc-mrow")].some((row) => /R$/.test(row.querySelector(".tj-acc-mvalue")?.textContent || "")), "R stays readable");
  dom.window.close();
});

test("privacy on: the sidebar masks its pinned account size and search values, and keeps the trade's points", async () => {
  const { TradebookSidebarView } = await loadView("../src/views/sidebarView.ts");
  const view = new TradebookSidebarView({ app: {} }, pluginFor(true));
  view.contentEl = mount("tj-nav-sidebar");
  view._trades = trades();
  view.render();
  const root = view.contentEl;
  assertNoMoney(root, "the sidebar");
  const pinned = root.querySelector(".tj-nav-count");
  assert.ok(pinned, "the pinned account count rendered");
  assert.equal(pinned.textContent.trim(), MASK, "the pinned size is the mask");

  const results = document.createElement("div");
  const entries = view.allEntries();
  view.renderResults(results, view.buildGroups("mes", entries));
  assertNoMoney(results, "sidebar search results");
  assert.match(results.textContent, /MES/, "the symbol stays readable");
  dom.window.close();
});

test("privacy on: the payout and fee dialogs mask money and keep dates and counts", async () => {
  const { openPayoutsModal } = await loadView("../src/views/payoutModal.ts");
  const { openFeeAdjustModal } = await loadView("../src/views/feeAdjustModal.ts");
  const plugin = pluginFor(true);

  openPayoutsModal(plugin, "a1");
  const payout = document.querySelector(".tj-payout-modal");
  assert.ok(payout, "the payout dialog opened");
  assertNoMoney(payout, "the payout dialog");
  assert.equal(payout.querySelector(".tj-pay-v").textContent.trim(), MASK, "the payout total is the mask");
  assert.match(payout.textContent, /2026-11-02/, "the date stays readable");
  payout.remove();

  openFeeAdjustModal(plugin, "a1", 50000);
  const fee = document.querySelector(".tj-fees-modal");
  assert.ok(fee, "the fee dialog opened");
  assertNoMoney(fee, "the fee dialog");
  assert.equal(fee.querySelector(".tj-fees-ro").textContent.trim(), MASK, "the journal balance is the mask");
  fee.remove();
  dom.window.close();
});

test("privacy off: the same views show the real dollars", async () => {
  const { AccountsListView } = await loadView("../src/views/accountsListView.ts");
  const view = new AccountsListView({ app: {} }, pluginFor(false));
  view.contentEl = mount();
  view.trades = trades();
  view.render();
  assert.match(view.contentEl.querySelector(".tj-acct-bal-v").textContent, /\$/, "the card balance is real money");
  assert.ok(!view.contentEl.textContent.includes(MASK), "no mask in the accounts list");
  dom.window.close();
});
