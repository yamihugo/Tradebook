/**
 * Calendar mask-centring probe.
 *
 * The calendar is the one money surface that centres its figure with flexbox:
 * the day number and the day's Net share the cell's centre line. A masked figure
 * is shorter than the figure it replaces, and its box keeps the figure's width
 * (`.tj-money` reserves it), so where the mask's text sits inside that box is
 * what decides whether it lines up with the day number.
 *
 * This probe renders the real widget with the repo's stylesheet, once with
 * privacy off and once with it on, and records for every filled day cell and
 * every week cell: the cell's box and inner width, the day number's box, the
 * figure's box, and the painted text's box (a Range over the text, so it is the
 * dots' own rectangle and not the box's). The test compares the two renders.
 */

import { PerformanceCalendarWidget } from "../../src/widgets/performanceCalendarWidget";
import { summarizeFinancials } from "../../src/lib/money";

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

/**
 * Hugo's December: a loss on the leading Monday (30 Nov, the widest figure in
 * the month), a small win, a wider win, a small loss, and a large win. Costs are
 * recorded as zero so the day's Net is the pnl and the fixture's strings are the
 * figures the product will print.
 */
const trade = (date: string, pnl: number, over: Record<string, unknown> = {}) => ({
  id: `p/${date}.md`,
  symbol: "MES", direction: "long", quantity: 4,
  entryPrice: 5000, exitPrice: 5001, stopLoss: 4990,
  pnl, pnlPoints: 1, date,
  entryTime: "10:00:00", exitTime: "10:30:00",
  account: "Alpha", accountType: "funded", commission: 0, fees: 0,
  setup: "Breakout", mistake: "", psychology_tags: [], rating: 3,
  origin: "manual", dataSource: "manual", ...over,
});

export const TRADES = [
  trade("2026-11-30", -96),
  trade("2026-12-01", 220),
  trade("2026-12-02", 1234),
  trade("2026-12-03", -45.5),
  trade("2026-12-04", 9875),
];

/** The real population the widget is handed on Home. */
const summarize = (list: any[]) =>
  summarizeFinancials(list, {
    scope: {
      kind: "all-included-accounts",
      accountIdOf: () => "a1",
      includedAccountIds: new Set(["a1"]),
    },
    dayKey: (t: any) => t.date,
  });

const r2 = (n: number) => Math.round(n * 100) / 100;

function rect(el: Element) {
  const r = el.getBoundingClientRect();
  return {
    x: r2(r.x), y: r2(r.y), w: r2(r.width), h: r2(r.height),
    cx: r2(r.x + r.width / 2), cy: r2(r.y + r.height / 2),
  };
}

/** The painted text, not the box it was given: a Range over the text nodes. */
function painted(el: HTMLElement) {
  const range = document.createRange();
  range.selectNodeContents(el);
  const r = range.getBoundingClientRect();
  return {
    x: r2(r.x), y: r2(r.y), w: r2(r.width), h: r2(r.height),
    cx: r2(r.x + r.width / 2), cy: r2(r.y + r.height / 2),
  };
}

/** Inner width: what a child can occupy inside the cell without leaving it. */
function innerWidth(el: HTMLElement) {
  const cs = getComputedStyle(el);
  const pad = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
  const border = parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth);
  return r2(el.getBoundingClientRect().width - pad - border);
}

function readCell(container: HTMLElement, figure: HTMLElement) {
  const num = container.querySelector<HTMLElement>(".tj-pcal-num, .tj-pcal-wknum");
  const cs = getComputedStyle(figure);
  return {
    value: (figure.textContent || "").trim(),
    cell: rect(container),
    inner: innerWidth(container),
    num: num ? rect(num) : null,
    box: rect(figure),
    text: painted(figure),
    textAlign: cs.textAlign,
    display: cs.display,
    reserved: figure.style.getPropertyValue("--tj-money-px"),
  };
}

function draw(width: number, theme: string, weekends: boolean, privacy: boolean) {
  document.body.replaceChildren();
  document.body.className = theme === "light" ? "theme-light" : "";
  const root = document.createElement("div");
  root.className =
    "tj-app" + (privacy ? " tj-privacy" : "") +
    (theme === "mono" ? " tj-font-mono" : theme === "serif" ? " tj-font-serif" : "");
  root.style.width = `${width}px`;
  document.body.append(root);
  // The card body the widget is drawn into on Home: its own inline size is the
  // query container the calendar adapts to.
  const card = document.createElement("div");
  card.className = "tj-card tj-gridcard tj-blend";
  card.style.width = `${width}px`;
  card.style.height = "340px";
  root.append(card);
  const body = document.createElement("div");
  body.className = "tj-gridcard-body tj-scale";
  card.append(body);
  new PerformanceCalendarWidget(body, TRADES as any, {
    summarize: summarize as any,
    onDayClick: () => {},
    initialMonth: "2026-12-01",
    todayKey: "2026-12-03",
    weekStart: "monday",
    showWeekends: weekends,
    privacy,
  });
  const days = [...body.querySelectorAll<HTMLElement>(".tj-pcal-cell")]
    .filter((cell) => cell.querySelector(".tj-pcal-val"))
    .map((cell) => readCell(cell, cell.querySelector<HTMLElement>(".tj-pcal-val")!));
  const weeks = [...body.querySelectorAll<HTMLElement>(".tj-pcal-wk")]
    .filter((wk) => wk.querySelector(".tj-pcal-wkpnl"))
    .map((wk) => ({
      week: (wk.querySelector(".tj-pcal-wknum")?.textContent || "").trim(),
      ...readCell(wk, wk.querySelector<HTMLElement>(".tj-pcal-wkpnl")!),
    }));
  return { width, theme, weekends, privacy, bodyWidth: r2(body.getBoundingClientRect().width), days, weeks };
}

/** One width, one theme: the calendar with privacy off and with it on. */
export function runCalendarCentring(width: number, theme: string, weekends = false) {
  const off = draw(width, theme, weekends, false);
  const on = draw(width, theme, weekends, true);
  return { width, theme, weekends, off, on };
}

Object.assign(window, { runCalendarCentring });
