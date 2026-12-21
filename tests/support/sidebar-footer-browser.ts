import { TradebookSidebarView } from "../../src/views/sidebarView";

/**
 * Geometry probe for the sidebar's footer strip.
 *
 * The strip must sit below the scrolling page list and never on top of it, at
 * both content extremes: one page, and every page plus pinned accounts. That
 * is layout, so jsdom cannot answer it — this renders the real view with the
 * repo's styles.css in Chromium and reads the boxes.
 *
 * The same probe measures the privacy button's icon colour on the sidebar
 * background in dark and light, and leaves the real button on the page so the
 * test can press Enter and Space through CDP.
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

/** The glyphs Obsidian's setIcon would draw; the probe needs the real name and
 *  a currentColor stroke so the computed colour is the icon's colour. */
const ICON_PATHS: Record<string, string> = {
  eye: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8S1 12 1 12z"/><circle cx="12" cy="12" r="3"/>',
  "eye-off": '<path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="2" y1="2" x2="22" y2="22"/>',
  settings: '<circle cx="12" cy="12" r="3"/>',
  "settings-2": '<circle cx="12" cy="12" r="3"/>',
};

function setIcon(el: HTMLElement, name: string): void {
  el.dataset.icon = name;
  el.replaceChildren();
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.innerHTML = ICON_PATHS[name] ?? ICON_PATHS.settings;
  el.append(svg);
}

const accounts = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    id: `a${i}`,
    name: `Account ${i + 1}`,
    type: "funded",
    size: 50000,
    createdAt: "2026-01-01",
    rules: { target: 3000, maxLoss: 2000, dailyLoss: 1000 },
  }));

const HIDE_ALL_BUT_HOME = ["tradelog", "setups", "accounts", "addtrade", "printqueue", "import"];

let current: { view: TradebookSidebarView; plugin: any; root: HTMLElement; stage: HTMLElement; pane: HTMLElement } | null = null;

function makePlugin(scenario: string, privacyMode: boolean): any {
  const list = scenario === "all" ? accounts(24) : [];
  const plugin: any = {
    app: { workspace: {} },
    settings: {
      timeZone: "UTC",
      dateFormat: "YYYY-MM-DD",
      weekStart: "monday",
      privacyMode,
      animations: false,
      propAccounts: list,
      sidebar: {
        hidden: scenario === "few" ? [...HIDE_ALL_BUT_HOME] : [],
        pinned: scenario === "all" ? list.map((a: { id: string }) => `account:${a.id}`) : [],
        order: [],
      },
      setups: ["Breakout"],
      reviewOptions: { psychology: [], mistakes: [] },
      excludeDemosFromPortfolio: false,
      includeCopiesInPortfolioAnalytics: false,
    },
    loadTradesExpanded: async () => [],
    saveSettings: async () => { plugin.saved = plugin.settings.privacyMode; },
    reloadAllViews: async () => { current?.view.render(); },
    // The menu's destinations are not exercised; they only need to exist.
    openHome() {}, openTradeLog() {}, openSetups() {}, openAccounts() {},
    openAddPanel() {}, ensurePrintQueueLeaf() {}, openImport() {},
    openAccountDashboard() {}, openTradeLogForDay() {}, openTradeDetail() {},
    mappedAccount: () => null,
    resolveAccountType: () => "funded",
    displayAccount: (name: string) => name,
  };
  return plugin;
}

function mount(scenario: string, privacyMode: boolean, height: number): boolean {
  const stage = document.getElementById("stage");
  if (!stage) throw new Error("probe stage missing");
  stage.replaceChildren();
  stage.style.height = `${height}px`;
  // The shell Obsidian hands an ItemView: a split, a leaf content box, and the
  // `.view-content` the view receives as `contentEl`. That element is padded by
  // the host (see HOST_CSS), so a footer can only reach the pane's foot if the
  // rail cancels the host padding — which is what this probe measures.
  const split = document.createElement("div");
  split.className = "workspace-split mod-primary-split";
  const pane = document.createElement("div");
  pane.className = "workspace-leaf-content";
  pane.setAttribute("data-type", "tradebook-sidebar-view");
  const root = document.createElement("div");
  root.className = "view-content";
  split.append(pane);
  pane.append(root);
  stage.append(split);

  const plugin = makePlugin(scenario, privacyMode);
  const leaf = { app: plugin.app, contentEl: root };
  const view = new TradebookSidebarView(leaf as any, plugin as any);
  view.contentEl = root;
  view.render();
  current = { view, plugin, root, stage, pane };
  return true;
}

const pick = <T extends Element>(root: ParentNode, selector: string): T => {
  const el = root.querySelector(selector);
  if (!el) throw new Error(`missing ${selector}`);
  return el as T;
};

const box = (el: Element) => {
  const r = el.getBoundingClientRect();
  return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height };
};

function measure(scenario: string): any {
  if (!current) throw new Error("nothing mounted");
  const { root, pane, plugin } = current;
  const footer = pick<HTMLElement>(root, ".tj-nav-footer");
  const body = pick<HTMLElement>(root, ".tj-nav-body");
  const sections = pick<HTMLElement>(root, ".tj-nav-sections");
  const results = root.querySelector<HTMLElement>(".tj-nav-results");
  const list = results && getComputedStyle(results).display !== "none" ? results : sections;
  const button = pick<HTMLElement>(root, ".tj-nav-privacy");
  const svg = button.querySelector<SVGElement>("svg");
  const items = [...root.querySelectorAll<HTMLElement>(".tj-nav-item")];
  const last = items[items.length - 1];

  const rootBox = box(root);
  const paneBox = box(pane);
  const bodyBox = box(body);
  const footerBox = box(footer);
  const listBox = box(list);
  const buttonBox = box(button);
  const svgBox = svg ? box(svg) : null;

  const before = last ? box(last) : null;
  list.scrollTop = list.scrollHeight;
  const lastAtEnd = last ? box(last) : null;
  const scrollTopAtEnd = list.scrollTop;
  list.scrollTop = 0;
  const lastAtStart = last ? box(last) : null;

  const cs = getComputedStyle(button);
  const rootCs = getComputedStyle(root);
  const footerCs = getComputedStyle(footer);
  const icon = button.dataset.icon ?? null;
  return {
    scenario,
    privacyMode: plugin.settings.privacyMode === true,
    icon,
    label: button.getAttribute("aria-label"),
    pressed: button.getAttribute("aria-pressed"),
    on: button.classList.contains("is-on"),
    root: { ...rootBox, paddingBottom: rootCs.paddingBottom, paddingLeft: rootCs.paddingLeft, overflowY: rootCs.overflowY },
    pane: paneBox,
    body: bodyBox,
    footer: {
      ...footerBox,
      paddingTop: footerCs.paddingTop,
      paddingBottom: footerCs.paddingBottom,
      // What the strip itself paints, so a rule, a fill or a shadow cannot come
      // back unnoticed: the strip must be invisible as a container.
      borderWidth: [footerCs.borderTopWidth, footerCs.borderRightWidth, footerCs.borderBottomWidth, footerCs.borderLeftWidth].join(" "),
      borderStyle: footerCs.borderTopStyle,
      backgroundColor: footerCs.backgroundColor,
      boxShadow: footerCs.boxShadow,
      outlineStyle: footerCs.outlineStyle,
    },
    list: {
      ...listBox,
      clientHeight: list.clientHeight,
      scrollHeight: list.scrollHeight,
      scrollTopAtEnd,
    },
    button: {
      ...buttonBox,
      color: cs.color,
      background: cs.backgroundColor,
      opacity: cs.opacity,
      radius: cs.borderTopLeftRadius,
      borderWidth: [cs.borderTopWidth, cs.borderRightWidth, cs.borderBottomWidth, cs.borderLeftWidth].join(" "),
      borderStyle: cs.borderTopStyle,
      outlineStyle: cs.outlineStyle,
      outlineWidth: cs.outlineWidth,
      boxShadow: cs.boxShadow,
      tag: button.tagName,
      type: button.getAttribute("type"),
    },
    icon_box: svgBox,
    sidebarBackground: rootCs.backgroundColor,
    items: items.length,
    lastBefore: before,
    lastAtEnd,
    lastAtStart,
    saved: plugin.saved ?? null,
    footerChildren: footer.children.length,
  };
}

function state(): any {
  const btn = current ? current.root.querySelector<HTMLElement>(".tj-nav-privacy") : null;
  if (!btn) return null;
  return {
    icon: btn.dataset.icon ?? null,
    label: btn.getAttribute("aria-label"),
    pressed: btn.getAttribute("aria-pressed"),
    on: btn.classList.contains("is-on"),
    setting: current?.plugin.settings.privacyMode === true,
  };
}

function focusButton(): boolean {
  const btn = current ? current.root.querySelector<HTMLElement>(".tj-nav-privacy") : null;
  if (!btn) return false;
  btn.focus();
  return document.activeElement === btn;
}

Object.assign(window, {
  sidebarProbe: { mount, measure, state, focusButton },
});
