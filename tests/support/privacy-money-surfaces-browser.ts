/**
 * Money-surface geometry probe: the account page, the accounts list and Home.
 *
 * These are the surfaces the review measured: a risk figure in a 49 px grid
 * cell, Home's four-up fact cells, the payout card and the accounts strip. The
 * probe renders the real views with the repo's styles.css and records, for every
 * `.tj-money` element, its box, its parent's width, whether its own CSS clips,
 * and the width it reserved. A masked figure must keep the box it had with the
 * real figure, must never be wider than the cell it lands in, and the reserved
 * width must be the real figure's own width — not a guess several `ch` too wide.
 */

import { AccountDashboardView } from "../../src/views/accountDashboard";
import { AccountsListView } from "../../src/views/accountsListView";
import { HomeView } from "../../src/views/homeView";

Object.assign(HTMLElement.prototype, {
  createEl(this: HTMLElement, tag: string, options: any = {}) {
    const e = document.createElement(tag);
    if (options.cls) e.className = options.cls;
    if (options.text !== undefined) e.textContent = options.text;
    for (const [k, v] of Object.entries(options.attr || {})) e.setAttribute(k, String(v));
    this.append(e);
    return e;
  },
  createDiv(this: HTMLElement, o: any = {}) { return this.createEl("div", o); },
  createSpan(this: HTMLElement, o: any = {}) { return this.createEl("span", o); },
  setText(this: HTMLElement, text: string) { this.textContent = text; },
  setAttr(this: HTMLElement, k: string, v: string) { this.setAttribute(k, v); },
  setAttrs(this: HTMLElement, attrs: Record<string, string>) { for (const [k, v] of Object.entries(attrs)) this.setAttribute(k, v); },
  toggleClass(this: HTMLElement, k: string, on: boolean) { this.classList.toggle(k, on); },
  addClass(this: HTMLElement, ...names: string[]) { this.classList.add(...names); },
  removeClass(this: HTMLElement, ...names: string[]) { this.classList.remove(...names); },
  hasClass(this: HTMLElement, name: string) { return this.classList.contains(name); },
  empty(this: HTMLElement) { this.replaceChildren(); },
  setCssStyles(this: HTMLElement, styles: object) { Object.assign(this.style, styles); },
  setCssProps(this: HTMLElement, styles: Record<string, string>) { for (const [k, v] of Object.entries(styles)) this.style.setProperty(k, v); },
});
Object.assign(SVGElement.prototype, {
  setCssStyles(this: SVGElement, styles: object) { Object.assign(this.style, styles); },
  setCssProps(this: SVGElement, styles: Record<string, string>) { for (const [k, v] of Object.entries(styles)) this.style.setProperty(k, v); },
  addClass(this: SVGElement, ...names: string[]) { this.classList.add(...names); },
});
Object.assign(window, {
  createDiv: (o: any = {}) => {
    const el = document.createElement("div");
    if (o.cls) el.className = o.cls;
    if (o.text !== undefined) el.textContent = o.text;
    return el;
  },
  createEl: (tag: string) => document.createElement(tag),
});

const trade = (over: Record<string, unknown> = {}) => ({
  id: "p/" + Math.random().toString(36).slice(2),
  symbol: "MES", direction: "long", quantity: 4,
  entryPrice: 5432.25, exitPrice: 5445.75, stopLoss: 5425.5,
  pnl: 12345.5, pnlPoints: 13.5, date: "2026-11-02",
  entryTime: "10:00:00", exitTime: "10:30:00",
  account: "Alpha", accountType: "funded", commission: 1.25, fees: 0.5,
  setup: "Breakout", mistake: "Entered early", psychology_tags: ["Focused"], rating: 4,
  origin: "manual", dataSource: "manual", ...over,
});
const trades = () => [
  trade(),
  trade({ id: "p/2.md", pnl: -1234.5, pnlPoints: -4, date: "2026-11-03", entryPrice: 2210.25, exitPrice: 2206.75, stopLoss: 2212.5, quantity: 2 }),
  trade({ id: "p/3.md", pnl: 9876.25, pnlPoints: 9.25, date: "2026-11-04" }),
];
const accounts = [{
  id: "a1", name: "Alpha", type: "funded", size: 50000, createdAt: "2026-01-01",
  rules: { target: 3000, maxLoss: 2000, dailyLoss: 1000, maxLossType: "static" },
}];

function pluginFor(privacyMode: boolean) {
  return {
    app: { workspace: {}, setting: { open() {}, openTabById() {} } },
    settings: {
      timeZone: "UTC", dateFormat: "YYYY-MM-DD", weekStart: "monday",
      privacyMode, animations: false,
      propAccounts: accounts,
      payouts: [{ id: "pay1", accountId: "a1", date: "2026-11-02", amount: 5123, status: "paid" }],
      excludeDemosFromPortfolio: false, includeCopiesInPortfolioAnalytics: false,
      accountsShowArchived: false, accountsGroupBy: "type", accountsChartPeriod: "all",
      reentryWindowMinutes: 15,
      sidebar: { pinned: ["account:a1"], hidden: [], order: [] },
      setups: ["Breakout"], reviewOptions: { psychology: [], mistakes: [] },
      dashboardBreakdownTab: "symbol", dashboardTagsTab: "mistakes",
    },
    loadTradesExpanded: async () => trades(),
    mappedAccount: (name: string) => accounts.find((a) => a.name === name) ?? null,
    isArchivedTrade: () => false,
    resolveAccountType: () => "funded",
    displayAccount: (name: string) => name,
    firmLogoUrl: () => "",
    payoutsFor: (id: string) => [{ id: "pay1", accountId: id, date: "2026-11-02", amount: 5123, status: "paid" }],
    depositsFor: () => [{ id: "dep1", accountId: "a1", date: "2026-11-01", amount: 2500 }],
    feeAdjustmentsFor: () => [],
    allocatedKeysFor: () => new Set(),
    accountPayoutsTotal: () => 5123, accountDepositsTotal: () => 2500, openingCapitalOf: () => 50000,
    getPrimaryAccount: () => accounts[0],
    saveSettings: async () => {}, reloadAllViews: async () => {},
    registerPayout: async () => {}, removePayout: async () => {},
    registerFeeAdjustment: async () => {}, removeFeeAdjustment: async () => {},
    registerDeposit: async () => {}, removeDeposit: async () => {},
    openAccountDashboard: () => {}, openAccounts: () => {}, openImport: () => {},
    openAddPanel: () => {}, openTradeLogView: () => {}, openTradeLogForDay: () => {},
    openTradeLogForBreakdown: () => {}, openTradeDetail: () => {}, openSetups: () => {},
    openSetupsForCreation: () => {}, knownSetups: async () => ["Breakout"], addSetup: async () => {},
    applyBroadcast: () => {}, storeTrades: async () => {}, archiveAccount: async () => {},
    unarchiveAccount: async () => {}, removeAccount: async () => {}, renameAccount: async () => {},
    upgradeAccountToFunded: async () => {}, linkEvalToFunded: async () => {}, accountDeletionSummary: () => "",
  };
}

const r2 = (n: number) => Math.round(n * 100) / 100;

const measureElement = (el: HTMLElement, index: number) => {
  const cs = getComputedStyle(el);
  const rect = el.getBoundingClientRect();
  const parent = el.parentElement;
  const clipped = cs.overflowX === "hidden" || cs.overflowX === "clip";
  return {
    index,
    tag: el.tagName.toLowerCase(),
    cls: el.className,
    text: el.textContent || "",
    textBefore: (el as unknown as { text?: string }).text ?? "",
    width: r2(rect.width),
    height: r2(rect.height),
    parentWidth: parent ? r2(parent.getBoundingClientRect().width) : 0,
    parentClips: parent ? (getComputedStyle(parent).overflowX === "hidden" || getComputedStyle(parent).overflowX === "clip") : false,
    clipped,
    px: el.style.getPropertyValue("--tj-money-px"),
    ch: el.style.getPropertyValue("--tj-money-ch"),
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
    contentWidth: (() => {
      // Painted text width, not the box: a Range over the text nodes.
      const range = document.createRange();
      range.selectNodeContents(el);
      const r = range.getBoundingClientRect();
      return r2(r.width);
    })(),
  };
};

const CARD_SELECTORS = [
  ".tj-acc-riskcard", ".tj-acc-eqcard", ".tj-acc-risk-stat",
  ".tj-acct-tile", ".tj-acct-strip-cell",
  ".tj-metric", ".tj-costs-wrap", ".tj-payout-summary", ".tj-ha", ".tj-ha-fact",
];

function measure(root: HTMLElement) {
  const money = [...root.querySelectorAll<HTMLElement>(".tj-money")].map(measureElement);
  const cards: Record<string, number[]> = {};
  for (const sel of CARD_SELECTORS) {
    cards[sel] = [...root.querySelectorAll<HTMLElement>(sel)].map((el) => r2(el.getBoundingClientRect().height));
  }
  return {
    money,
    cards,
    pageHeight: r2(document.documentElement.scrollHeight),
    hasDollar: /\p{Sc}\s?\d/u.test(root.textContent || ""),
  };
}

function frame(privacyMode: boolean, width: number, theme: string) {
  document.body.replaceChildren();
  document.body.className = theme === "light" ? "theme-light" : "";
  const root = document.createElement("div");
  root.className = "tj-app" + (privacyMode ? " tj-privacy" : "") + (theme === "mono" ? " tj-font-mono" : theme === "serif" ? " tj-font-serif" : "");
  root.style.width = `${width}px`;
  document.body.append(root);
  return root;
}

function render(surface: string, privacyMode: boolean, width: number, theme: string): { root: HTMLElement; after?: () => void } {
  if (surface === "account") {
    const root = frame(privacyMode, width, theme);
    root.classList.add("tj-account-dash");
    const view: any = new AccountDashboardView({ app: {} } as any, pluginFor(privacyMode) as any);
    view.contentEl = root;
    view.accountId = "a1";
    view.trades = trades();
    view.render();
    return { root };
  }
  if (surface === "accounts") {
    const root = frame(privacyMode, width, theme);
    const view: any = new AccountsListView({ app: {} } as any, pluginFor(privacyMode) as any);
    view.contentEl = root;
    view.trades = trades();
    view.render();
    return { root };
  }
  const root = frame(privacyMode, width, theme);
  const view: any = new HomeView({ app: {} } as any, pluginFor(privacyMode) as any);
  view._accountIds = [];
  view._accountTypes = [];
  view._finCache = new WeakMap();
  const pnl = 123456.78;
  const host = (w: number) => {
    const h = document.createElement("div");
    h.style.width = `${Math.min(width, w)}px`;
    root.append(h);
    return h;
  };
  view.renderMetricBody(host(320), [trade({ pnl })], "m.netpnl");
  view.renderCostsWidget(host(260), [trade({ pnl })], [trade({ pnl: pnl / 2 })]);
  view.renderPayoutsWidget(host(260));
  view.renderAccountsPreviewWidget(host(520));
  return { root };
}

export function runMoneySurface(surface: string, privacyMode: boolean, width: number, theme: string) {
  const { root } = render(surface, privacyMode, width, theme);
  return { surface, privacyMode, width, theme, ...measure(root) };
}

Object.assign(window, { runMoneySurface });
