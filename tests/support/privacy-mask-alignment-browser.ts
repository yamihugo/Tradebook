/**
 * Mask-alignment probe: where do the four dots sit on the money surfaces?
 *
 * A masked figure keeps the width of the figure it replaces (`.tj-money`), so
 * the box is the figure's footprint. But the mask is four bullets: where its
 * text sits *inside* that footprint decides whether it lines up with its own
 * label. On a surface that aligns its figures with `text-align` the mask
 * inherits the alignment; on a surface that pushes a figure to the end of its
 * column with flexbox there was nothing to inherit and the dots started at the
 * box's left edge, a whole figure short of the label above them.
 *
 * This probe renders the real views — Trade Detail, Home, the accounts list,
 * the account page and the sidebar — with the repo's stylesheet, once with
 * privacy off and once with it on, and records the painted rectangle of the
 * text (a Range over the glyphs, not the box) for the selectors the test asks
 * about. The test compares the two renders on the edge the surface anchors to.
 */

import { TradeDetailView } from "../../src/views/tradeDetailView";
import { AccountDashboardView } from "../../src/views/accountDashboard";
import { AccountsListView } from "../../src/views/accountsListView";
import { HomeView } from "../../src/views/homeView";
import { TradebookSidebarView } from "../../src/views/sidebarView";
import { TFile } from "obsidian";
import { parseTradeFromMarkdown } from "../../src/storage";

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

const tick = (ms = 60) => new Promise((r) => setTimeout(r, ms));
const r2 = (n: number) => Math.round(n * 100) / 100;

const accounts = [{ id: "a1", name: "Alpha", type: "funded", size: 50000, createdAt: "2026-01-01", rules: { target: 3000, maxLoss: 2000, dailyLoss: 1000, maxLossType: "static" } }];

function trade(over: Record<string, unknown> = {}) {
  return {
    id: "p/" + Math.random().toString(36).slice(2),
    symbol: "MES", direction: "long", quantity: 4,
    entryPrice: 5432.25, exitPrice: 5445.75, stopLoss: 5425.5,
    pnl: 250, pnlPoints: 13.5, date: "2026-11-02",
    entryTime: "10:00:00", exitTime: "10:30:00",
    account: "Alpha", accountType: "funded", commission: 1.25, fees: 0.5,
    setup: "Breakout", mistake: "", psychology_tags: [], rating: 4,
    origin: "manual", dataSource: "manual", ...over,
  };
}

/** `capital` is the money the fixtures print, so one surface can be measured
 *  with a wide figure ("$1,234.56") and with a short one ("$8.00"). `extras`
 *  turns on the parts of a surface a case needs — the paid-out badge only
 *  exists once the account has a payout, and the accounts preview only lists
 *  rows once there is a second account. */
function pluginFor(privacyMode: boolean, capital: number, extras: string) {
  const payouts = extras.includes("payout") ? [{ id: "pay1", accountId: "a1", date: "2026-11-02", amount: 1234.56, status: "paid" }] : [];
  const accountList = extras.includes("rows")
    ? [...accounts, { id: "a2", name: "Beta", type: "funded", size: 50000, createdAt: "2026-01-01", rules: { target: 3000, maxLoss: 2000, dailyLoss: 1000, maxLossType: "static" } }]
    : [...accounts];
  return {
    app: { workspace: {}, setting: { open() {}, openTabById() {} } },
    settings: {
      timeZone: "UTC", dateFormat: "YYYY-MM-DD", weekStart: "monday",
      privacyMode, animations: false,
      propAccounts: accountList,
      payouts,
      excludeDemosFromPortfolio: false, includeCopiesInPortfolioAnalytics: false,
      accountsShowArchived: false, accountsGroupBy: "type", accountsChartPeriod: "all",
      reentryWindowMinutes: 15,
      sidebar: { pinned: ["account:a1"], hidden: [], order: [] },
      setups: ["Breakout"], reviewOptions: { psychology: [], focus: [], mistakes: [] },
      dashboardBreakdownTab: "symbol", dashboardTagsTab: "mistakes",
    },
    loadTradesExpanded: async () => [trade()],
    loadTrades: async () => [trade()],
    mappedAccount: (name: string) => accountList.find((a) => a.name === name) ?? null,
    isArchivedTrade: () => false,
    resolveAccountType: () => "funded",
    displayAccount: (name: string) => name,
    firmLogoUrl: () => "",
    payoutsFor: () => payouts,
    depositsFor: () => [],
    feeAdjustmentsFor: () => [],
    allocatedKeysFor: () => new Set(),
    accountPayoutsTotal: () => payouts.reduce((s, p) => s + p.amount, 0), accountDepositsTotal: () => 0, openingCapitalOf: () => capital,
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

function frame(privacyMode: boolean, width: number, theme: string) {
  document.body.replaceChildren();
  document.body.className = theme === "light" ? "theme-light" : "";
  const root = document.createElement("div");
  root.className = "tj-app" + (privacyMode ? " tj-privacy" : "") + (theme === "mono" ? " tj-font-mono" : "");
  root.style.width = `${width}px`;
  document.body.append(root);
  return root;
}

const rect = (el: Element) => {
  const r = el.getBoundingClientRect();
  return { x: r2(r.x), right: r2(r.right), w: r2(r.width), h: r2(r.height), cy: r2(r.y + r.height / 2) };
};
/** The painted glyphs, not the box they were given. */
const painted = (el: Element) => {
  const range = document.createRange();
  range.selectNodeContents(el);
  const r = range.getBoundingClientRect();
  return { x: r2(r.x), right: r2(r.right), w: r2(r.width), cx: r2(r.x + r.width / 2), cy: r2(r.y + r.height / 2) };
};

/** The element whose text is the figure: the one carrying `.tj-money`, or the
 *  first inside it (a sentence keeps one box per money token). */
function moneyBox(el: HTMLElement): HTMLElement {
  return el.classList.contains("tj-money") ? el : (el.querySelector<HTMLElement>(".tj-money") ?? el);
}

function measure(scope: HTMLElement, selectors: string[]) {
  const out: Record<string, any[]> = {};
  for (const sel of selectors) {
    out[sel] = [...scope.querySelectorAll<HTMLElement>(sel)].map((el) => {
      const box = moneyBox(el);
      const cs = getComputedStyle(box);
      return {
        text: (box.textContent || "").trim(),
        box: rect(box),
        glyphs: painted(box),
        align: cs.textAlign,
        reserved: box.style.getPropertyValue("--tj-money-px"),
        money: box.classList.contains("tj-money"),
      };
    });
  }
  return out;
}

/* ---- Trade Detail: hero and Execution & Risk ---- */

const detailFixture = (pnl: number) => `---
symbol: MES
side: long
date: 2026-11-06
time: "10:00:00"
entry_price: 100
exit_price: 112.5
quantity: 4
stop_loss: 95
stop_source: "broker"
pnl: ${pnl}
commission: 1.25
fees: 0.5
fills:
  - side: buy
    time: "10:00:00"
    qty: 4
    price: 100
  - side: sell
    time: "10:30:00"
    qty: 3
    price: 110
  - side: sell
    time: "10:45:00"
    qty: 1
    price: 120
---
`;

async function renderDetail(net: number, privacyMode: boolean, width: number, theme: string, selectors: string[], extras: string) {
  const file = Object.assign(new TFile(), { path: "mask-alignment.md", extension: "md" });
  const parsed: any = parseTradeFromMarkdown(detailFixture(net + 1.75));
  const t: any = {
    ...parsed, id: file.path, symbol: "MES", direction: "long", side: "long", date: "2026-11-06",
    entryTime: "2026-11-06T10:00:00Z", exitTime: "2026-11-06T11:00:00Z",
    entryPrice: 100, exitPrice: 112.5, quantity: 4, stopLoss: 95, stopSource: "broker",
    pnl: net + 1.75, commission: 1.25, fees: 0.5, screenshots: [],
  };
  const root = frame(privacyMode, width, theme);
  const plugin = pluginFor(privacyMode, 50000, extras);
  plugin.settings.propAccounts = [];
  const app: any = {
    vault: { getAbstractFileByPath: (p: string) => (p === file.path ? file : null), process: async () => {}, adapter: { exists: async () => false } },
    metadataCache: { getFirstLinkpathDest: () => null },
  };
  const view: any = new TradeDetailView({ app, contentEl: root } as any, plugin as any);
  view.app = app;
  view.trade = t;
  view.allTrades = [t];
  view.index = 0;
  view.setupOptions = ["Synthetic"];
  view.resolveImage = () => null;
  view.resolveImageFile = () => null;
  view.render();
  await tick();
  const result = measure(root, selectors);
  await view.onClose();
  return result;
}

/* ---- Home: the metric band, the costs card, the accounts preview ---- */

function renderHome(which: string, money: number, privacyMode: boolean, width: number, theme: string, selectors: string[], extras: string) {
  const root = frame(privacyMode, width, theme);
  const view: any = new HomeView({ app: {} } as any, pluginFor(privacyMode, money, extras) as any);
  view._accountIds = [];
  view._accountTypes = [];
  view._finCache = new WeakMap();
  const host = (w: number) => {
    const h = document.createElement("div");
    h.className = "tj-gridcard-body";
    h.style.width = `${Math.min(width, w)}px`;
    root.append(h);
    return h;
  };
  if (which === "band") view.renderMetricBody(host(320), [trade({ pnl: money })], "m.netpnl");
  // The costs card sums commission + fees; keep the total on `money`. The card
  // body is the query container: at 320px the rows sit on one line, at 240px
  // they stack, and the mask has to follow each layout.
  else if (which === "costs") view.renderCostsWidget(host(width), [trade({ pnl: 900, commission: money - 0.5, fees: 0.5 })], []);
  else if (which === "accounts") view.renderAccountsPreviewWidget(host(520));
  return measure(root, selectors);
}

function renderAccountsList(money: number, privacyMode: boolean, width: number, theme: string, selectors: string[], extras: string) {
  const root = frame(privacyMode, width, theme);
  const view: any = new AccountsListView({ app: {} } as any, pluginFor(privacyMode, money, extras) as any);
  view.contentEl = root;
  view.trades = [trade({ pnl: 250 })];
  view.render();
  return measure(root, selectors);
}

function renderAccountPage(money: number, privacyMode: boolean, width: number, theme: string, selectors: string[], extras: string) {
  const root = frame(privacyMode, width, theme);
  root.classList.add("tj-account-dash");
  const view: any = new AccountDashboardView({ app: {} } as any, pluginFor(privacyMode, money, extras) as any);
  view.contentEl = root;
  view.accountId = "a1";
  view.trades = [trade({ pnl: 250 })];
  view.render();
  return measure(root, selectors);
}

function renderSidebar(privacyMode: boolean, width: number, theme: string, selectors: string[], extras: string) {
  const root = frame(privacyMode, width, theme);
  root.classList.add("tj-nav-sidebar");
  const view: any = new TradebookSidebarView({ app: {} } as any, pluginFor(privacyMode, 1234.56, extras) as any);
  view.contentEl = root;
  view._trades = [trade()];
  view.render();
  return measure(root, selectors);
}

export async function runMaskAlignment(
  surface: string,
  privacyMode: boolean,
  width: number,
  theme: string,
  money: number,
  selectors: string[],
  extras = ""
) {
  let figures: Record<string, any[]>;
  if (surface === "detail") figures = await renderDetail(money, privacyMode, width, theme, selectors, extras);
  else if (surface.startsWith("home-")) figures = renderHome(surface.slice(5), money, privacyMode, width, theme, selectors, extras);
  else if (surface === "accounts") figures = renderAccountsList(money, privacyMode, width, theme, selectors, extras);
  else if (surface === "account") figures = renderAccountPage(money, privacyMode, width, theme, selectors, extras);
  else if (surface === "sidebar") figures = renderSidebar(privacyMode, width, theme, selectors, extras);
  else throw new Error(`unknown surface ${surface}`);
  return {
    surface, privacyMode, width, theme, money, figures,
    page: { h: Math.round(document.documentElement.scrollHeight * 100) / 100, w: Math.round(document.documentElement.scrollWidth * 100) / 100 },
  };
}

Object.assign(window, { runMaskAlignment });
