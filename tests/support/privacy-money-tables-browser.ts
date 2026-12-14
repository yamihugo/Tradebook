import { TradeDetailView } from "../../src/views/tradeDetailView";
import { AccountDashboardView } from "../../src/views/accountDashboard";

/**
 * Column-geometry probe for the two auto-layout money tables.
 *
 * The Trade Log lays itself out from a <colgroup>; the Trade Detail Executions
 * table and the account page's ledger do not. Their columns are sized from what
 * the cells contain, so a mask that is narrower than the figure it replaces
 * redistributes the table's width across every column — a masked dollar moving
 * an unrelated header. A `min-width` on the `<td>` cannot fix that; the cell's
 * content has to reserve the width.
 *
 * Both fixtures carry a value wider than its own header on purpose
 * (`+$10,000.00` under "P&L", `+$1,234,567.89` under "Net"): with a narrow value
 * the header dominates and a broken table still looks right.
 */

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

const accounts = [{
  id: "a1", name: "Alpha", type: "funded", size: 50000, createdAt: "2026-01-01",
  rules: { target: 3000, maxLoss: 2000, dailyLoss: 1000, maxLossType: "static" },
}];

/** A two-exit MES trade: the exits and the total row carry the dollars. */
const execTrade = (pnl: number) => ({
  id: "tables-privacy.md", symbol: "MES", direction: "long", side: "long", quantity: 4,
  entryPrice: 100, exitPrice: 112.5, stopLoss: 95,
  pnl, pnlPoints: 12.5, date: "2026-11-06",
  entryTime: "2026-11-06T10:00:00Z", exitTime: "2026-11-06T11:00:00Z",
  account: "Alpha", accountType: "funded", commission: 1.25, fees: 0.5,
  setup: "Breakout", mistake: "", rating: 0, origin: "manual", dataSource: "manual",
  screenshots: [],
  fills: [
    { side: "buy", qty: 4, price: 100, time: "10:00:00" },
    { side: "sell", qty: 2, price: 110, time: "10:30:00", pnl: Math.round(pnl * 0.4 * 100) / 100, fees: 0.2 },
    { side: "sell", qty: 2, price: 120, time: "10:45:00", pnl: Math.round(pnl * 0.6 * 100) / 100, fees: 0.3 },
  ],
});

/** The ledger fixture: one decision, a six-figure result wider than "Net". */
const ledgerTrade = (pnl: number) => ({
  id: "ledger-privacy.md", symbol: "ES", direction: "long", side: "long", quantity: 4,
  entryPrice: 5432.25, exitPrice: 5445.75, stopLoss: 5425.5,
  pnl, pnlPoints: 13.5, date: "2026-11-02",
  entryTime: "2026-11-02T10:00:00Z", exitTime: "2026-11-02T10:30:00Z",
  account: "Alpha", accountType: "funded", commission: 1.25, fees: 0.5,
  setup: "Breakout", mistake: "Entered early", rating: 4, origin: "manual", dataSource: "manual",
  screenshots: [],
});

function pluginFor(privacyMode: boolean, trades: any[]) {
  return {
    app: { workspace: {}, setting: { open() {}, openTabById() {} } },
    settings: {
      timeZone: "UTC", dateFormat: "YYYY-MM-DD", weekStart: "monday",
      privacyMode, animations: false,
      propAccounts: accounts,
      payouts: [], deposits: [], feeAdjustments: [],
      excludeDemosFromPortfolio: false, includeCopiesInPortfolioAnalytics: false,
      accountsShowArchived: false, accountsGroupBy: "type", accountsChartPeriod: "all",
      reentryWindowMinutes: 15,
      sidebar: { pinned: [], hidden: [], order: [] },
      setups: ["Breakout"], reviewOptions: { psychology: ["Focused"], mistakes: ["Entered early"] },
      dashboardBreakdownTab: "symbol", dashboardTagsTab: "mistakes",
    },
    loadTrades: async () => trades,
    loadTradesExpanded: async () => trades,
    knownSetups: async () => ["Breakout"],
    mappedAccount: (name: string) => accounts.find((a) => a.name === name) ?? null,
    isArchivedTrade: () => false,
    resolveAccountType: () => "funded",
    displayAccount: (name: string) => name,
    firmLogoUrl: () => "",
    payoutsFor: () => [], depositsFor: () => [], feeAdjustmentsFor: () => [],
    allocatedKeysFor: () => new Set(),
    accountPayoutsTotal: () => 0, accountDepositsTotal: () => 0, openingCapitalOf: () => 50000,
    getPrimaryAccount: () => accounts[0],
    saveSettings: async () => {}, reloadAllViews: async () => {},
    registerPayout: async () => {}, removePayout: async () => {},
    registerFeeAdjustment: async () => {}, removeFeeAdjustment: async () => {},
    registerDeposit: async () => {}, removeDeposit: async () => {},
    openAccountDashboard: () => {}, openAccounts: () => {}, openImport: () => {},
    openAddPanel: () => {}, openTradeLogView: () => {}, openTradeLogForDay: () => {},
    openTradeLogForBreakdown: () => {}, openTradeDetail: () => {}, openSetups: () => {},
    openSetupsForCreation: () => {}, addSetup: async () => {},
    applyBroadcast: () => {}, storeTrades: async () => {}, archiveAccount: async () => {},
    unarchiveAccount: async () => {}, removeAccount: async () => {}, renameAccount: async () => {},
    upgradeAccountToFunded: async () => {}, linkEvalToFunded: async () => {}, accountDeletionSummary: () => "",
  };
}

const r2 = (n: number) => Math.round(n * 100) / 100;

const rect = (el: Element) => {
  const r = el.getBoundingClientRect();
  return { left: r2(r.left), width: r2(r.width) };
};

const hasDollar = (text: string) => /\p{Sc}\s?\d/u.test(text);

/** Headers plus every body cell, in table order: the columns as laid out. */
function tableGeometry(table: HTMLElement) {
  const cells = (row: Element) => [...row.children].map((el) => rect(el));
  return {
    width: r2(table.getBoundingClientRect().width),
    height: r2(table.getBoundingClientRect().height),
    rows: [...table.querySelectorAll("tr")].map((row) => r2(row.getBoundingClientRect().height)),
    head: [...table.querySelectorAll("thead tr")].map(cells),
    body: [...table.querySelectorAll("tbody tr")].map(cells),
    money: [...table.querySelectorAll("td")].map((td) => ({
      text: (td.textContent || "").trim(),
      // The box the figure's glyphs actually occupy, wherever the reservation
      // lives. A mask that is a text node in the cell has no box of its own.
      box: (() => {
        const holder = td.querySelector<HTMLElement>(".tj-money");
        return holder ? rect(holder) : rect(td);
      })(),
      // Reservation diagnostics: the width the box was told to keep, the font it
      // was measured in, and the painted width of its text.
      px: (() => {
        const holder = td.querySelector<HTMLElement>(".tj-money");
        return holder ? holder.style.getPropertyValue("--tj-money-px") : "";
      })(),
      painted: (() => {
        const holder = td.querySelector<HTMLElement>(".tj-money");
        if (!holder) return 0;
        const range = document.createRange();
        range.selectNodeContents(holder);
        return r2(range.getBoundingClientRect().width);
      })(),
      // Is every visible character inside a money box? True when the cell holds
      // no text at all as well (a dash is not money).
      boxed: !td.textContent?.trim() || !!td.querySelector(".tj-money"),
    })),
    dollars: hasDollar(table.textContent || ""),
    leaks: [...table.querySelectorAll("*")].flatMap((el) =>
      ["title", "aria-label", "aria-description"].flatMap((attr) => {
        const value = el.getAttribute(attr);
        return value && hasDollar(value) ? [`${attr} on <${el.tagName.toLowerCase()}>`] : [];
      })
    ),
  };
}

function frame(privacyMode: boolean, theme = "") {
  document.body.replaceChildren();
  document.body.className = theme === "light" ? "theme-light" : "";
  // A card width, not a page width: the tables live inside one panel.
  const root = document.createElement("div");
  root.className = "tj-app" + (privacyMode ? " tj-privacy" : "") + (theme === "mono" ? " tj-font-mono" : theme === "serif" ? " tj-font-serif" : "");
  root.style.width = "100%";
  document.body.append(root);
  return root;
}

export async function runExecTable(privacyMode: boolean, pnl = 10000, theme = "") {
  const trade = execTrade(pnl);
  const root = frame(privacyMode, theme);
  const plugin = pluginFor(privacyMode, [trade]);
  const app: any = {
    vault: {
      getAbstractFileByPath: () => null,
      process: async (_: unknown, change: (s: string) => string) => { void change; },
      adapter: { exists: async () => false },
    },
    metadataCache: { getFirstLinkpathDest: () => null },
  };
  const view: any = new TradeDetailView({ app, contentEl: root } as any, plugin as any);
  view.app = app;
  view.trade = trade;
  view.allTrades = [trade];
  view.index = 0;
  view.setupOptions = ["Breakout"];
  view.resolveImage = () => null;
  view.resolveImageFile = () => null;
  view.render();
  await tick();
  const table = root.querySelector<HTMLElement>(".tj-td-execs-table");
  const geometry = table ? tableGeometry(table) : null;
  await view.onClose?.();
  return { surface: "trade-detail-executions", privacyMode, pnl, viewport: window.innerWidth, theme, geometry };
}

export function runAccountLedger(privacyMode: boolean, pnl = 1234567.89, theme = "") {
  const trades = [ledgerTrade(pnl)];
  const root = frame(privacyMode, theme);
  root.classList.add("tj-account-dash");
  const view: any = new AccountDashboardView({ app: {} } as any, pluginFor(privacyMode, trades) as any);
  view.contentEl = root;
  view.accountId = "a1";
  view.trades = trades;
  view.render();
  const table = root.querySelector<HTMLElement>(".tj-tbl");
  const geometry = table ? tableGeometry(table) : null;
  return { surface: "account-ledger", privacyMode, pnl, viewport: window.innerWidth, theme, geometry };
}

Object.assign(window, { runExecTable, runAccountLedger });
