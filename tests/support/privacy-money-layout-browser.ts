import { HomeView } from "../../src/views/homeView";

/**
 * Privacy layout probe for Home's money surfaces.
 *
 * A masked dollar is shorter than the real figure, so a value that wrapped with
 * privacy off can fit with privacy on and change a card's height. jsdom cannot
 * measure layout; this renders the real Home widgets with the repo's
 * styles.css and measures the card, the value box and every money span twice.
 *
 * Four host widths and three faces run through the probe. The value is chosen
 * wide on purpose ("+$123,456.78"): a reservation that only covers a small
 * number would paint outside its box and fail here.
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

const trade = (pnl: number) => ({
  id: "privacy-home.md", symbol: "MES", direction: "long", quantity: 4,
  entryPrice: 100, exitPrice: 112.5, stopLoss: 95,
  pnl, pnlPoints: 12.5, date: "2026-11-02",
  entryTime: "10:00:00", exitTime: "10:30:00",
  account: "Alpha", accountType: "funded", commission: 1.25, fees: 0.5,
  setup: "Breakout", mistake: "Entered early", psychology_tags: ["Focused"], rating: 4,
  origin: "manual", dataSource: "manual",
});

const accounts = [{ id: "a1", name: "Alpha", type: "funded", size: 50000, createdAt: "2026-01-01", rules: { target: 3000, maxLoss: 2000, dailyLoss: 1000 } }];

function plugin(privacyMode: boolean, pnl: number) {
  return {
    settings: {
      timeZone: "UTC", dateFormat: "YYYY-MM-DD", weekStart: "monday",
      privacyMode, animations: false,
      propAccounts: accounts,
      payouts: [{ id: "pay1", accountId: "a1", date: "2026-11-02", amount: 500, status: "paid" }],
      excludeDemosFromPortfolio: false, includeCopiesInPortfolioAnalytics: false,
      setups: ["Breakout"], reviewOptions: { psychology: ["Focused"], mistakes: ["Entered early"] },
      dashboardBreakdownTab: "symbol", dashboardTagsTab: "mistakes",
    },
    loadTradesExpanded: async () => [trade(pnl)],
    mappedAccount: (name: string) => accounts.find((a) => a.name === name) ?? null,
    isArchivedTrade: () => false,
    resolveAccountType: () => "funded",
    displayAccount: (name: string) => name,
    payoutsFor: (id: string) => [{ id: "pay1", accountId: id, date: "2026-11-02", amount: 500, status: "paid" }],
    depositsFor: () => [{ id: "dep1", accountId: "a1", date: "2026-11-01", amount: 2500 }],
    feeAdjustmentsFor: () => [],
    accountPayoutsTotal: () => 500,
    accountDepositsTotal: () => 2500,
    openingCapitalOf: () => 50000,
    getPrimaryAccount: () => accounts[0],
    openAccounts: () => {}, openAccountDashboard: () => {}, openImport: () => {}, openAddPanel: () => {},
    openTradeLogView: () => {}, openTradeLogForDay: () => {}, openTradeLogForBreakdown: () => {},
    saveSettings: async () => {},
  };
}

const rect = (el: Element | null | undefined) => {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { w: Math.round(r.width * 100) / 100, h: Math.round(r.height * 100) / 100 };
};

const moneySpans = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLElement>(".tj-money")].map((el) => {
    // A money box whose own CSS clips (Home's fact cells ellipsize a wide
    // figure) keeps its container's width; the text inside is clipped by the
    // design, not painted over a neighbour, so it is exempt from the
    // reservation's "never narrower" rule.
    const cs = getComputedStyle(el);
    const clipped = cs.overflowX === "hidden" || cs.overflowX === "clip";
    return {
      text: el.textContent || "",
      tag: el.tagName.toLowerCase(),
      reserved: el.style.getPropertyValue("--tj-money-ch"),
      measured: el.style.getPropertyValue("--tj-money-px"),
      clipped,
      box: rect(el),
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
      overflows: !clipped && el.scrollWidth > el.clientWidth + 0.5,
    };
  });

const dollars = (root: HTMLElement) => /\p{Sc}\s?\d/u.test(root.textContent || "");

function render(privacyMode: boolean, pnl: number, width: number, theme: string) {
  document.body.replaceChildren();
  const root = document.createElement("div");
  root.className = "tj-app" + (theme ? ` tj-font-${theme}` : "") + (privacyMode ? " tj-privacy" : "");
  root.style.width = `${width}px`;
  document.body.append(root);
  const view: any = new HomeView({ app: {} } as any, plugin(privacyMode, pnl));
  view._accountIds = [];
  view._accountTypes = [];
  view._finCache = new WeakMap();

  const metricHost = document.createElement("div");
  metricHost.style.width = `${Math.min(width, 320)}px`;
  root.append(metricHost);
  view.renderMetricBody(metricHost, [trade(pnl)], "m.netpnl");

  const costsHost = document.createElement("div");
  costsHost.style.width = `${Math.min(width, 260)}px`;
  root.append(costsHost);
  view.renderCostsWidget(costsHost, [trade(pnl)], [trade(pnl / 2)]);

  const payoutHost = document.createElement("div");
  payoutHost.style.width = `${Math.min(width, 260)}px`;
  root.append(payoutHost);
  view.renderPayoutsWidget(payoutHost);

  const accountsHost = document.createElement("div");
  accountsHost.style.width = `${Math.min(width, 520)}px`;
  root.append(accountsHost);
  view.renderAccountsPreviewWidget(accountsHost);

  return {
    width,
    theme,
    metric: {
      card: rect(metricHost.querySelector(".tj-metric")),
      value: rect(metricHost.querySelector(".tj-metric-value")),
      text: metricHost.querySelector(".tj-metric-value")?.textContent ?? "",
      overflows: (() => {
        const el = metricHost.querySelector<HTMLElement>(".tj-metric-value");
        return !!el && el.scrollWidth > el.clientWidth + 0.5;
      })(),
    },
    costs: {
      card: rect(costsHost.querySelector(".tj-costs-wrap")),
      value: rect(costsHost.querySelector(".tj-costs-value")),
      text: costsHost.querySelector(".tj-costs-value")?.textContent ?? "",
    },
    payout: {
      card: rect(payoutHost.querySelector(".tj-payout-summary")),
      value: rect(payoutHost.querySelector(".tj-payout-summary-value")),
      text: payoutHost.querySelector(".tj-payout-summary-value")?.textContent ?? "",
    },
    accounts: {
      card: rect(accountsHost.querySelector(".tj-ha")),
      hero: rect(accountsHost.querySelector(".tj-ha-hero-bal")),
      text: accountsHost.querySelector(".tj-ha-hero-bal")?.textContent ?? "",
    },
    money: moneySpans(root),
    dollars: dollars(root),
  };
}

export function runHomeMoneyLayoutCases(width: number, theme: "" | "mono" | "serif" = "", pnl = 123456.78) {
  const off = render(false, pnl, width, theme);
  const on = render(true, pnl, width, theme);
  return { width, theme, off, on };
}
Object.assign(window, { runHomeMoneyLayoutCases });
