import { TFile } from "obsidian";
import { HomeView } from "../../src/views/homeView";
import { TradebookSidebarView } from "../../src/views/sidebarView";
import { TradeDetailView } from "../../src/views/tradeDetailView";

/**
 * The surfaces the 1.1.4 update notes photograph, mounted for real.
 *
 * A release picture is only honest if it is the product's own pixels: these
 * mounts build the same DOM Obsidian hands a view (the pane shell, the host
 * padding, the theme variables) and instantiate the shipped view classes with
 * the repo's `styles.css`. Nothing here draws a chart or a card by hand, and no
 * value is typed into the page that the fixture does not carry.
 *
 * The fixtures are two synthetic trades and one synthetic eight-trade week
 * (the week includes the first trade). They are built here, in memory, and
 * written nowhere: no journal, vault or account is read, so no real trader data
 * can reach a picture.
 *
 * `mountTradeDetail` can compose the sidebar rail beside the page. Both are the
 * real views in their own `.workspace-leaf-content` panes, a row split as
 * Obsidian's own app.css defines it; the rail's 260 px width is set inline the
 * way Obsidian writes a user's split width. `mountHome` mounts the real Home
 * view, whose headline metrics are the real band and whose Costs card is the
 * real widget, from a fixture layout a trader can actually build by adding the
 * Costs card to Home.
 */

/* --------------------------------------------------------------- DOM shims */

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

/* ---------------------------------------------------------------- fixtures */

const ACCOUNT = {
  id: "a1",
  name: "Alpha",
  type: "funded",
  size: 50000,
  createdAt: "2026-01-01",
  rules: { target: 3000, maxLoss: 2000, dailyLoss: 1000, maxLossType: "static" },
};

/**
 * Trade 1 — the privacy picture. Four MES contracts, scaled out at two prices,
 * a broker stop: $270 gross over 17.25 points of the run, $1.75 of recorded
 * costs, so Net is $268.25 and R reads +2.08R | +2.65R.
 */
const PRIVACY_TRADE = {
  id: "Alpha/MES-2026-12-04.md",
  symbol: "MES",
  direction: "long",
  side: "long",
  date: "2026-12-04",
  entryTime: "10:02:00",
  exitTime: "11:15:00",
  entryPrice: 5432.25,
  exitPrice: 5445.75,
  quantity: 4,
  stopLoss: 5425.75,
  stopSource: "broker",
  pnl: 270,
  pnlPoints: 17.25,
  commission: 1.25,
  fees: 0.5,
  costCoverage: { commission: true, fees: true },
  account: "Alpha",
  accountType: "funded",
  setup: "Breakout",
  orderType: "Limit",
  sessionOverride: "newyork",
  dataSource: "broker",
  origin: "broker",
  fills: [
    { side: "buy", time: "10:02:00", qty: 4, price: 5432.25 },
    { side: "sell", time: "10:48:00", qty: 2, price: 5442.0 },
    { side: "sell", time: "11:15:00", qty: 2, price: 5449.5 },
  ],
};

/**
 * Trade 2 — the no-cost picture. Nothing on the note states what the platform
 * charged, so Fees is a dash and Net is the gross: +$120.00 over 8 points,
 * against a $120.00 recorded risk, so R reads +1.00R | +1.00R.
 */
const NO_COST_TRADE = {
  id: "Alpha/MES-2026-12-09.md",
  symbol: "MES",
  direction: "long",
  side: "long",
  date: "2026-12-09",
  entryTime: "10:05:00",
  exitTime: "10:47:00",
  entryPrice: 5210.25,
  exitPrice: 5218.25,
  quantity: 3,
  stopLoss: 5202.25,
  stopSource: "broker",
  pnl: 120,
  pnlPoints: 8,
  commission: 0,
  fees: 0,
  costCoverage: { commission: false, fees: false },
  account: "Alpha",
  accountType: "funded",
  setup: "Pullback",
  orderType: "Market",
  sessionOverride: "newyork",
  dataSource: "broker",
  origin: "broker",
  fills: [
    { side: "buy", time: "10:05:00", qty: 3, price: 5210.25 },
    { side: "sell", time: "10:47:00", qty: 3, price: 5218.25 },
  ],
};

/** The Home picture's population: one synthetic week either side of a weekend. */
const HOME_TRADES = [
  { id: "Alpha/MES-2026-11-24.md", symbol: "MES", direction: "long", side: "long", date: "2026-11-24", entryTime: "10:12:00", exitTime: "10:58:00", entryPrice: 5402, exitPrice: 5407.5, quantity: 3, stopLoss: 5399, stopSource: "broker", pnl: 82.5, commission: 1.35, fees: 0.55, costCoverage: { commission: true, fees: true }, account: "Alpha", accountType: "funded", setup: "Breakout" },
  { id: "Alpha/MNQ-2026-11-25.md", symbol: "MNQ", direction: "short", side: "short", date: "2026-11-25", entryTime: "11:05:00", exitTime: "11:44:00", entryPrice: 20840, exitPrice: 20822, quantity: 2, stopLoss: 20846, stopSource: "broker", pnl: 72, commission: 1.1, fees: 0.4, costCoverage: { commission: true, fees: true }, account: "Alpha", accountType: "funded", setup: "Reversal" },
  { id: "Alpha/MES-2026-11-26.md", symbol: "MES", direction: "long", side: "long", date: "2026-11-26", entryTime: "09:48:00", exitTime: "10:21:00", entryPrice: 5418.25, exitPrice: 5413.75, quantity: 4, stopLoss: 5421, stopSource: "broker", pnl: -90, commission: 1.4, fees: 0.6, costCoverage: { commission: true, fees: true }, account: "Alpha", accountType: "funded", setup: "Breakout" },
  { id: "Alpha/MES-2026-12-01.md", symbol: "MES", direction: "long", side: "long", date: "2026-12-01", entryTime: "10:30:00", exitTime: "11:26:00", entryPrice: 5430.5, exitPrice: 5444, quantity: 2, stopLoss: 5427.5, stopSource: "broker", pnl: 135, commission: 1.3, fees: 0.5, costCoverage: { commission: true, fees: true }, account: "Alpha", accountType: "funded", setup: "Continuation" },
  { id: "Alpha/MNQ-2026-12-02.md", symbol: "MNQ", direction: "long", side: "long", date: "2026-12-02", entryTime: "10:03:00", exitTime: "10:39:00", entryPrice: 20905, exitPrice: 20896.5, quantity: 3, stopLoss: 20908.5, stopSource: "broker", pnl: -51, commission: 1.15, fees: 0.45, costCoverage: { commission: true, fees: true }, account: "Alpha", accountType: "funded", setup: "Pullback" },
  { id: "Alpha/MES-2026-12-03.md", symbol: "MES", direction: "short", side: "short", date: "2026-12-03", entryTime: "10:21:00", exitTime: "11:12:00", entryPrice: 5441, exitPrice: 5432.25, quantity: 5, stopLoss: 5444.5, stopSource: "broker", pnl: 218.75, commission: 1.5, fees: 0.6, costCoverage: { commission: true, fees: true }, account: "Alpha", accountType: "funded", setup: "Reversal" },
  { ...PRIVACY_TRADE },
  { id: "Alpha/MNQ-2026-12-05.md", symbol: "MNQ", direction: "long", side: "long", date: "2026-12-05", entryTime: "10:15:00", exitTime: "11:02:00", entryPrice: 20880, exitPrice: 20898.75, quantity: 2, stopLoss: 20874, stopSource: "broker", pnl: 75, commission: 1.1, fees: 0.4, costCoverage: { commission: true, fees: true }, account: "Alpha", accountType: "funded", setup: "Continuation" },
];

/**
 * Home's grid, as a trader builds it: the four headline metrics in the band,
 * and the Costs card on the page. Home's own default does not include Costs, so
 * a picture of it has to come from a layout that does — the real widget, in the
 * real grid, at the size the product gives it.
 */
const HOME_LAYOUT = [
  { i: "m.netpnl", x: 0, y: 0, w: 3, h: 2 },
  { i: "m.trades", x: 3, y: 0, w: 3, h: 2 },
  { i: "m.winrate", x: 6, y: 0, w: 3, h: 2 },
  { i: "m.expr", x: 9, y: 0, w: 3, h: 2 },
  { i: "costs", x: 0, y: 2, w: 8, h: 4 },
  { i: "score", x: 8, y: 2, w: 7, h: 4 },
];

/** The settings every mount shares. Only what a view reads is present. */
function settingsFor(privacyMode: boolean): any {
  return {
    timeZone: "UTC",
    dateFormat: "YYYY-MM-DD",
    weekStart: "monday",
    privacyMode,
    animations: false,
    name: "",
    propAccounts: [ACCOUNT],
    payouts: [],
    setups: ["Breakout", "Pullback", "Continuation", "Reversal"],
    reviewOptions: {
      psychology: ["Focused", "Patient"],
      mistakes: ["Entered early", "Moved stop"],
    },
    excludeDemosFromPortfolio: false,
    includeCopiesInPortfolioAnalytics: false,
    accountsShowArchived: false,
    accountsGroupBy: "type",
    accountsChartPeriod: "all",
    reentryWindowMinutes: 15,
    sidebar: { hidden: [], pinned: [], order: [] },
    homeLayoutCols: 24,
    dashboardBreakdownTab: "symbol",
    dashboardTagsTab: "mistakes",
    briefingPeriod: "all",
  };
}

function pluginFor(privacyMode: boolean, layout: any[] = HOME_LAYOUT): any {
  const plugin: any = {
    app: { workspace: {}, setting: { open() {}, openTabById() {} } },
    settings: settingsFor(privacyMode),
    manifest: { id: "tradebook" },
    briefingPeriodState: { period: "all", customFrom: "", customTo: "" },
    loadTrades: async () => HOME_TRADES,
    loadTradesExpanded: async () => HOME_TRADES,
    knownSetups: async () => ["Breakout", "Pullback", "Continuation", "Reversal"],
    currentHomeLayoutRef: () => layout,
    activeHomeLayoutName: () => "Default",
    writeHomeLayout: () => {},
    duplicateHomeLayout: () => false,
    mappedAccount: (name: string) => (name === ACCOUNT.name ? ACCOUNT : null),
    resolveAccountType: () => "funded",
    displayAccount: (name: string) => name,
    firmLogoUrl: () => "",
    payoutsFor: () => [],
    depositsFor: () => [],
    feeAdjustmentsFor: () => [],
    allocatedKeysFor: () => new Set<string>(),
    accountPayoutsTotal: () => 0,
    accountDepositsTotal: () => 0,
    openingCapitalOf: () => 50000,
    getPrimaryAccount: () => ACCOUNT,
    isArchivedTrade: () => false,
    saveSettings: async () => {},
    reloadAllViews: async () => {},
    // Obsidian's own surface, present but never pressed.
    openSettings: () => {},
    openHome() {}, openTradeLog() {}, openSetups() {}, openAccounts() {},
    openAddPanel() {}, ensurePrintQueueLeaf() {}, openImport() {},
    openAccountDashboard() {}, openTradeLogForDay() {}, openTradeDetail() {},
    openTradeLogForBreakout() {}, openTradeLogForAccount() {}, openSetupsForCreation() {},
  };
  return plugin;
}

/* --------------------------------------------------------------- geometry */

const px = (n: number) => Math.round(n * 100) / 100;

function box(el: Element | null | undefined): any {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return {
    x: px(r.left + window.scrollX),
    y: px(r.top + window.scrollY),
    w: px(r.width),
    h: px(r.height),
    right: px(r.right + window.scrollX),
    bottom: px(r.bottom + window.scrollY),
  };
}

const text = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();

/** The stage: one workspace split, sized, holding the panes. */
function stage(height: number): HTMLElement {
  document.body.replaceChildren();
  const el = document.createElement("div");
  el.className = "tb-note-stage workspace-split mod-vertical mod-root";
  el.style.height = `${height}px`;
  document.body.append(el);
  return el;
}

function pane(host: HTMLElement, type: string, width?: number): { leaf: HTMLElement; root: HTMLElement } {
  const leaf = document.createElement("div");
  leaf.className = "workspace-leaf-content";
  leaf.setAttribute("data-type", type);
  if (width) {
    leaf.style.width = `${width}px`;
    leaf.style.flex = `0 0 ${width}px`;
  }
  const root = document.createElement("div");
  root.className = "view-content";
  leaf.append(root);
  host.append(leaf);
  return { leaf, root };
}

/* ------------------------------------------------------------ trade detail */

export interface DetailOptions {
  fixture: "privacy" | "nocost";
  privacy: boolean;
  rail?: boolean;
  width?: number;
  height?: number;
  railWidth?: number;
  /**
   * Another trade to mount instead of a named fixture, with the prints it names
   * already resolved. The export's own sample mounts this way: the live page it
   * copies has to be the same trade the picture paints, prints and all, or the
   * two heights are not comparable.
   */
  trade?: any;
  prints?: Array<{ file: string; url: string }>;
}

/**
 * Mount Trade Detail (and, optionally, the sidebar rail beside it) and return
 * every box and every figure the picture will show, so the capture script can
 * refuse a crop that cuts a card and a value that is not in the fixture.
 */
export function mountTradeDetail(options: DetailOptions): any {
  const width = options.width ?? 1120;
  const height = options.height ?? 1000;
  const railWidth = options.railWidth ?? 260;
  const trade: any = options.trade
    ? { ...options.trade }
    : { ...(options.fixture === "privacy" ? PRIVACY_TRADE : NO_COST_TRADE) };
  const host = stage(height);

  let railView: any = null;
  let railParts: any = null;
  if (options.rail) {
    railParts = pane(host, "tradebook-sidebar-view", railWidth);
    const leaf = { app: { workspace: {} }, contentEl: railParts.root };
    railView = new TradebookSidebarView(leaf as any, pluginFor(options.privacy) as any);
    railView.contentEl = railParts.root;
    railView.render();
    // The real rail follows the focused leaf (`syncActive`): with a Trade
    // Detail page open it highlights Trade Log, not Home. Mounted on its own,
    // it would otherwise keep its default Home highlight.
    railView.setActive("tradelog");
  }

  const detailParts = pane(host, "tradebook-trade-detail-view");
  detailParts.leaf.style.width = `${width}px`;
  detailParts.leaf.style.flex = "0 0 auto";
  const settings = settingsFor(options.privacy);
  const plugin = pluginFor(options.privacy);
  plugin.settings = settings;
  const file = Object.assign(new TFile(), { path: trade.id, extension: "md" });
  const app: any = {
    vault: {
      getAbstractFileByPath: (p: string) => (p === file.path ? file : null),
      process: async () => {},
      adapter: { exists: async () => false },
    },
    metadataCache: { getFirstLinkpathDest: () => null },
    workspace: {},
  };
  const view: any = new TradeDetailView({ app, contentEl: detailParts.root } as any, plugin);
  view.app = app;
  view.trade = trade;
  view.allTrades = [trade];
  view.index = 0;
  view.setupOptions = ["Breakout", "Pullback"];
  view.resolveImage = () => null;
  view.resolveImageFile = () => null;
  if (options.prints) {
    // The trade's own prints, resolvable, so the live stage takes each print's
    // shape exactly as it does in the app instead of falling back to 16:9.
    const byFile = new Map(options.prints.map((print) => [print.file, print.url]));
    trade.screenshots = options.prints.map((print) => ({ file: print.file }));
    view.trade = trade;
    view.resolveImageFile = (link: string) =>
      byFile.has(link) ? Object.assign(new TFile(), { path: `prints/${link}`, name: link }) : null;
    view.resolveImage = (link: string) => byFile.get(link) ?? null;
  }
  view.render();

  const root: HTMLElement = view.contentEl;
  const hero = root.querySelector<HTMLElement>(".tj-td-hero");
  const heroMetrics = [...root.querySelectorAll<HTMLElement>(".tj-td-hero-metric")].map((metric) => {
    const value = metric.querySelector<HTMLElement>(".tj-td-hero-v");
    const labelled = metric.querySelector<HTMLElement>("[aria-label]");
    return {
      key: text(metric.querySelector(".tj-td-hero-k")),
      value: text(value),
      label: labelled?.getAttribute("aria-label") ?? null,
      cls: value?.className ?? "",
      hidden: text(value) === "\u2022\u2022\u2022\u2022",
      box: box(metric),
      valueBox: box(value),
    };
  });

  const panels = [...root.querySelectorAll<HTMLElement>(".tj-td-panel")];
  const execHeader = panels.find((panel) => text(panel.querySelector(".tj-td-panel-title")) === "Execution & Risk");
  const nextPanel = execHeader
    ? panels[panels.indexOf(execHeader) + 1] ?? null
    : null;
  const rows = [...(execHeader?.querySelectorAll<HTMLElement>(".tj-td-flip-row") ?? [])].map((row) => ({
    label: row.dataset.execLabel ?? text(row.querySelector(".tj-td-flip-key")),
    key: text(row.querySelector(".tj-td-flip-key")),
    value: text(row.querySelector(".tj-td-flip-val")),
    full: text(row),
    box: box(row),
  }));
  const feesRow = rows.find((row) => row.label === "Fees");
  const money = [...root.querySelectorAll<HTMLElement>(".tj-money")].map((el) => ({
    value: text(el),
    label: el.getAttribute("aria-label") ?? el.querySelector("[aria-label]")?.getAttribute("aria-label") ?? null,
    cls: el.className,
    box: box(el),
  }));
  const prices = [...root.querySelectorAll<HTMLElement>(".tj-td-ee-part")].map((el) => text(el));
  const rRow = rows.find((row) => row.label === "R");
  // A value whose own box clips it would be a cut figure in the picture; the
  // browser is the only place this is measurable. The Entry → Exit value is an
  // inline-flex pair and paints ~7 px past its own box into the card's padding,
  // which is the product's own layout and hides nothing, so only a genuinely
  // clipped element counts here.
  const paintOverflow = [...root.querySelectorAll<HTMLElement>(".tj-td-flip-val, .tj-td-hero-v")]
    .filter((el) => el.scrollWidth > el.clientWidth + 1)
    .map((el) => {
      const cs = getComputedStyle(el);
      return {
        text: text(el),
        client: el.clientWidth,
        scroll: el.scrollWidth,
        clipped: cs.overflowX === "hidden" || cs.overflowX === "clip" || cs.overflowY === "hidden" || cs.overflowY === "clip",
      };
    });
  const overflow = paintOverflow.filter((entry) => entry.clipped);

  const page = detailParts.root;
  const appBox = box(root);

  return {
    surface: "trade-detail",
    fixture: options.fixture,
    privacy: options.privacy,
    tradeId: trade.id,
    rail: railParts
      ? {
          pane: box(railParts.leaf),
          ...railReport(railParts.root),
        }
      : null,
    page: box(page),
    app: appBox,
    stage: box(host),
    head: box(root.querySelector(".tj-td-head")),
    hero: box(hero),
    heroMetrics,
    cols: box(root.querySelector(".tj-td-cols")),
    left: box(root.querySelector(".tj-td-left")),
    right: box(root.querySelector(".tj-td-right")),
    /** The Executions card: the page's last section, under both columns. */
    execs: box(root.querySelector(".tj-td-execs")),
    shot: box(root.querySelector(".tj-td-shot-main")),
    exec: execHeader
      ? { card: box(execHeader), body: box(execHeader.querySelector(".tj-td-panel-body")), rows }
      : null,
    nextPanel: nextPanel ? { box: box(nextPanel), title: text(nextPanel.querySelector(".tj-td-panel-title")) } : null,
    feesRow,
    rRow,
    prices,
    overflow,
    money,
    colophon: {
      net: text(root.querySelector(".tj-td-hero-metrics .tj-td-hero-metric .tj-td-hero-v")),
      netLabel: root.querySelector(".tj-td-hero-metrics .tj-td-hero-metric [aria-label]")?.getAttribute("aria-label") ?? null,
      gross: rows.find((row) => row.label === "Gross P&L")?.value ?? null,
      risk: rows.find((row) => row.label === "Risk")?.value ?? null,
      fees: feesRow?.value ?? null,
      contracts: rows.find((row) => row.label === "Contracts")?.value ?? null,
      points: heroMetrics.find((metric) => metric.key === "Max points")?.value ?? null,
      heroText: text(hero),
      execText: text(execHeader),
      load: text(root),
    },
    // The mounted view itself, so a test can open a surface this page owns
    // (the review-page export dialog) without re-mounting the trade.
    view,
  };
}

/** The rail's own report: the button, the strip, the list and its rows. */
function railReport(root: HTMLElement): any {
  const button = root.querySelector<HTMLElement>(".tj-nav-privacy");
  if (!button) return null;
  const cs = getComputedStyle(button);
  const body = root.querySelector<HTMLElement>(".tj-nav-body");
  const sections = root.querySelector<HTMLElement>(".tj-nav-sections");
  const items = [...root.querySelectorAll<HTMLElement>(".tj-nav-item")].map((item) => ({
    label: text(item),
    box: box(item),
  }));
  return {
    box: box(root),
    button: {
      box: box(button),
      icon: button.dataset.icon ?? null,
      label: button.getAttribute("aria-label"),
      pressed: button.getAttribute("aria-pressed"),
      opacity: Number(cs.opacity),
      color: cs.color,
    },
    footer: box(root.querySelector(".tj-nav-footer")),
    body: body ? { box: box(body), scrollHeight: body.scrollHeight, clientHeight: body.clientHeight } : null,
    sections: sections ? { box: box(sections), scrollHeight: sections.scrollHeight, clientHeight: sections.clientHeight } : null,
    items,
    background: getComputedStyle(root).backgroundColor,
  };
}

/* --------------------------------------------------------------------- Home */

/** Mount the real Home view: header, metric band, and the Costs card. */
export function mountHome(options: { privacy: boolean; width?: number; height?: number }): any {
  const width = options.width ?? 1120;
  const height = options.height ?? 1000;
  const host = stage(height);
  const parts = pane(host, "tradebook-home-view");
  parts.leaf.style.width = `${width}px`;
  parts.leaf.style.flex = "0 0 auto";
  const plugin = pluginFor(options.privacy);
  const view: any = new HomeView({ app: {} as any, contentEl: parts.root } as any, plugin);
  view.contentEl = parts.root;
  view.trades = HOME_TRADES.map((trade) => ({ ...trade }));
  view.render();

  const root: HTMLElement = view.contentEl;
  const band = root.querySelector<HTMLElement>(".tj-metrics-band");
  const slots = [...root.querySelectorAll<HTMLElement>(".tj-metric-slot")].map((slot) => ({
    id: slot.dataset.wid ?? "",
    box: box(slot),
    label: text(slot.querySelector(".tj-metric-label")),
    value: text(slot.querySelector(".tj-metric-value")),
    valueLabel: slot.querySelector(".tj-metric-value")?.getAttribute("aria-label") ?? null,
  }));
  const costs = root.querySelector<HTMLElement>('[data-wid="costs"]');
  const score = root.querySelector<HTMLElement>('[data-wid="score"]');
  const radar = score?.querySelector<SVGElement>("svg.tj-radar") ?? null;
  const donut = root.querySelector<SVGElement>('.tj-costs-donut svg circle');
  const costsRows = [...root.querySelectorAll<HTMLElement>(".tj-costs-row")].map((row) => ({
    label: text(row.querySelector(".tj-costs-row-label")),
    value: text(row.querySelector(".tj-costs-row-value")),
  }));
  const costsValue = root.querySelector<HTMLElement>(".tj-costs-value");
  const money = [...root.querySelectorAll<HTMLElement>(".tj-money")].map((el) => ({
    value: text(el),
    label: el.getAttribute("aria-label"),
    cls: el.className,
  }));

  return {
    surface: "home",
    privacy: options.privacy,
    page: box(parts.root),
    stage: box(host),
    header: box(root.querySelector(".tj-header")),
    band: box(band),
    slots,
    costs: costs
      ? {
          card: box(costs),
          body: box(costs.querySelector(".tj-gridcard-body")),
          headline: text(costsValue),
          headlineLabel: costsValue?.getAttribute("aria-label") ?? null,
          rows: costsRows,
          footer: text(costs.querySelector(".tj-costs-footer")),
          rings: root.querySelectorAll(".tj-costs-donut svg circle").length,
          ringStroke: donut?.getAttribute("stroke") ?? null,
        }
      : null,
    score: score
      ? {
          card: box(score),
          text: text(score),
          // The radar draws into a viewBox it measures on first paint. If that
          // measurement was taken before the card settled, the drawing is
          // scaled against a box it no longer fills — the reason a picture has
          // to check the viewBox against the box before it is framed.
          radar: radar
            ? {
                viewBox: radar.getAttribute("viewBox"),
                box: box(radar),
                client: { w: radar.clientWidth, h: radar.clientHeight },
                labels: [...radar.querySelectorAll("text")].map((node) => text(node)),
              }
            : null,
        }
      : null,
    cards: [...root.querySelectorAll<HTMLElement>("[data-wid]")].map((el) => ({ id: el.dataset.wid, box: box(el) })),
    money,
    colophon: {
      page: text(root),
      bandText: text(band),
      costsText: text(costs),
      tradeCount: HOME_TRADES.length,
    },
  };
}

/** The eight-trade population, so the script can check every figure it sees. */
export function homeFixture(): any {
  return HOME_TRADES.map((trade) => ({ ...trade }));
}

/** The two Trade Detail fixtures, for the same reason. */
export function detailFixture(kind: "privacy" | "nocost"): any {
  return { ...(kind === "privacy" ? PRIVACY_TRADE : NO_COST_TRADE) };
}
