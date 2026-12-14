import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

/**
 * Privacy mode is a mask, not a blur.
 *
 * The rule this file enforces is the one the audit found broken: with privacy
 * on, every figure a covered surface puts on screen must be the fixed mask,
 * inside one element that carries the mask class — never the value as text,
 * never in a title or an accessible name, and never revealed by hovering,
 * focusing or clicking it.
 *
 * It walks the rendered DOM instead of grepping the source. A grep proves a
 * class name was typed somewhere; this proves what the reader can actually see.
 * The fixture is synthetic, so the exact figures below are deliberately made up.
 */

const { JSDOM } = await import("jsdom");
const MASK = "\u2022\u2022\u2022\u2022";
const MASK_CLASS = "tj-money";

// Privacy is dollars, and only dollars. A text node is in scope when it carries
// a currency symbol; points, R, prices, sizes, ratios, percentages, counts and
// durations are the analysis detail a journal exists to show.
const looksLikeMoney = (text) => /\p{Sc}\s?\d/u.test(text);
// The same test the runtime walk uses on a whole element.
const textHasMoney = (el) => looksLikeMoney(el?.textContent || "");

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  runScripts: "outside-only",
});
const win = dom.window;

const uiBundle = await build({
  stdin: {
    contents: `import {TradeDetailView} from './src/views/tradeDetailView';
      import {renderTradeTable} from './src/lib/tradeTable';
      import {PerformanceCalendarWidget} from './src/widgets/performanceCalendarWidget';
      import {attachTip} from './src/lib/tip';
      import {renderLineChart} from './src/lib/lineChart';
      import {tradeToMarkdown,parseTradeFromMarkdown} from './src/storage';
      import {TFile} from 'obsidian';
      window.privacyAPI={TradeDetailView,renderTradeTable,PerformanceCalendarWidget,attachTip,renderLineChart,tradeToMarkdown,parseTradeFromMarkdown,TFile};`,
    resolveDir: new URL("../", import.meta.url).pathname,
    loader: "ts",
  },
  bundle: true,
  write: false,
  platform: "browser",
  format: "iife",
  plugins: [
    {
      name: "synthetic-host",
      setup(b) {
        b.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "host" }));
        b.onLoad({ filter: /.*/, namespace: "host" }, () => ({
          contents: `
            export class ItemView { constructor(leaf) { this.app=leaf.app; this.leaf=leaf; this.contentEl=leaf.contentEl; } }
            export class TFile {} export class TFolder {} export class Modal {} export class Plugin {} export class PluginSettingTab {}
            export class Component {} export class MarkdownRenderChild {} export class Setting {} export class Menu {} export class SuggestModal {} export class FuzzySuggestModal {}
            export class Notice { constructor(message) { (window.testNotices ||= []).push(message); } }
            export const setIcon=(el,name)=>{el.dataset.icon=name;}; export const normalizePath=x=>x; export const moment=()=>{};
            export const debounce=fn=>fn; export const MarkdownRenderer={}; export const Platform={isDesktop:true,isMobile:false};
            export const requestUrl=()=>{throw new Error('Network forbidden');};
          `,
        }));
      },
    },
  ],
});
const hostDOM = `Object.assign(HTMLElement.prototype, {
  createEl(tag,o={}) {const e=document.createElement(tag);if(o.cls)e.className=o.cls;if(o.text)e.textContent=o.text;for(const[k,v]of Object.entries(o.attr||{}))e.setAttribute(k,String(v));this.append(e);return e;},
  createDiv(o={}){return this.createEl('div',o);},createSpan(o={}){return this.createEl('span',o);},empty(){this.replaceChildren();},
  setText(t){this.textContent=t;},setAttr(k,v){this.setAttribute(k,v);},setAttrs(o){for(const[k,v]of Object.entries(o))this.setAttribute(k,v);},
  addClass(...n){this.classList.add(...n);},removeClass(...n){this.classList.remove(...n);},toggleClass(n,b){this.classList.toggle(n,b);},
  setCssStyles(s){Object.assign(this.style,s);},setCssProps(s){for(const[k,v]of Object.entries(s))this.style.setProperty(k,v);}
});
Object.assign(SVGElement.prototype, {
  setCssStyles(s){Object.assign(this.style,s);},
  setCssProps(s){for(const[k,v]of Object.entries(s))this.style.setProperty(k,v);}
});
window.createEl = function(tag, o = {}) {
  const e = document.createElement(tag);
  if (o.cls) e.className = o.cls;
  if (o.text !== undefined) e.textContent = o.text;
  for (const [k, v] of Object.entries(o.attr || {})) e.setAttribute(k, String(v));
  return e;
};
window.createDiv = (o = {}) => window.createEl("div", o);`;
win.eval(hostDOM + uiBundle.outputFiles[0].text);
const api = win.privacyAPI;

/** Synthetic trades: two wins and a loss, two days, costs on every one. */
const fixture = (changes = {}) => ({
  id: "Synthetic/privacy.md",
  symbol: "MES",
  direction: "long",
  quantity: 4,
  entryPrice: 100,
  exitPrice: 112.5,
  stopLoss: 95,
  pnl: 250,
  pnlPoints: 12.5,
  date: "2026-11-01",
  entryTime: "10:00:00",
  exitTime: "10:02:00",
  account: "Synthetic",
  accountType: "demo",
  commission: 1.25,
  fees: 0.5,
  setup: "Synthetic strategy",
  mistake: "",
  review: "",
  thesis: "",
  screenshot: "",
  rating: 0,
  origin: "manual",
  dataSource: "manual",
  fills: [
    { side: "buy", qty: 4, price: 100, time: "10:00:00" },
    { side: "sell", qty: 3, price: 110, pnl: 150, time: "10:01:00" },
    { side: "sell", qty: 1, price: 120, pnl: 100, time: "10:02:00" },
  ],
  ...changes,
});

const trades = () => [
  fixture(),
  fixture({
    id: "Synthetic/privacy-loss.md",
    direction: "short",
    quantity: 2,
    entryPrice: 210,
    exitPrice: 206,
    stopLoss: 212,
    pnl: -80,
    pnlPoints: -4,
    entryTime: "11:00:00",
    exitTime: "11:05:00",
    commission: 1,
    fees: 0,
    setup: "",
    fills: [
      { side: "sell", qty: 2, price: 210, time: "11:00:00" },
      { side: "buy", qty: 2, price: 206, pnl: -80, time: "11:05:00" },
    ],
  }),
  fixture({
    id: "Synthetic/privacy-next-day.md",
    date: "2026-11-02",
    pnl: 45.5,
    pnlPoints: 2.275,
    entryPrice: 101,
    exitPrice: 103.275,
    stopLoss: 99,
    commission: 0.75,
    fees: 0,
    setup: "Synthetic strategy",
  }),
];

const tablePlugin = (privacyMode) => ({
  settings: { timeZone: "UTC", privacyMode, tradeLog: {}, setups: [], propAccounts: [] },
  displayAccount: (id) => id,
  mappedAccount: () => undefined,
  isArchivedTrade: () => false,
});

function renderTradeLog(privacyMode) {
  const host = win.document.body.createDiv({ cls: "tj-app" });
  if (privacyMode) host.addClass("tj-privacy");
  api.renderTradeTable(host, {
    plugin: tablePlugin(privacyMode),
    trades: trades(),
    order: ["date", "symbol", "side", "qty", "entryexit", "points", "r", "pnl", "net", "setup", "stars"],
    rail: true,
    groupByDay: true,
    showDayHeaders: true,
    stableGeometry: true,
    onRowClick: () => {},
  });
  return host;
}

async function mountTradeDetail(privacyMode) {
  const trade = fixture();
  let content = api.tradeToMarkdown(trade);
  const file = Object.assign(new api.TFile(), { path: trade.id, extension: "md" });
  const loadTrades = async () => [{ ...api.parseTradeFromMarkdown(content), id: trade.id }];
  const app = {
    vault: {
      getAbstractFileByPath: (p) => (p === file.path ? file : null),
      adapter: { exists: async () => false },
      process: async (_f, fn) => {
        content = fn(content);
      },
    },
    metadataCache: { getFirstLinkpathDest: () => null },
  };
  const plugin = {
    app,
    settings: {
      timeZone: "UTC",
      privacyMode,
      setups: [],
      propAccounts: [],
      reviewOptions: { psychology: [], mistakes: [] },
    },
    loadTrades,
    loadTradesExpanded: loadTrades,
    knownSetups: async () => [],
    mappedAccount: () => null,
    feeAdjustmentsFor: () => [],
    displayAccount: (id) => id,
  };
  const root = win.document.body.createDiv({ cls: "view-content" }).createDiv({ cls: "tj-app" });
  if (privacyMode) root.addClass("tj-privacy");
  const view = new api.TradeDetailView({ app, contentEl: root }, plugin);
  view.trade = structuredClone(trade);
  view.allTrades = [view.trade];
  view.index = 0;
  view.setupOptions = [];
  view.render();
  return { root, view, content: () => content };
}

function surfaces(root) {
  const hero = root.querySelector(".tj-td-hero-metrics");
  const exec = [...root.querySelectorAll(".tj-td-panel")].find(
    (panel) => panel.querySelector(".tj-td-panel-title")?.textContent === "Execution & Risk"
  );
  const executions = [...root.querySelectorAll(".tj-td-panel")].find(
    (panel) => panel.querySelector(".tj-td-panel-title")?.textContent === "Executions"
  );
  return [
    ["Trade Detail hero metrics", hero],
    ["Trade Detail Execution & Risk", exec],
    ["Trade Detail Executions", executions],
  ].filter(([, el]) => !!el);
}

/** Every currency text node must be the mask, and no attribute may keep one. */
function moneyViolations(label, root) {
  const found = [];
  const walker = root.ownerDocument.createTreeWalker(root, win.NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = (node.nodeValue || "").replace(/\s+/g, " ").trim();
    if (!text || !looksLikeMoney(text)) continue;
    const holder = node.parentElement?.closest(`.${MASK_CLASS}`);
    if (!holder) {
      found.push(`${label}: "${text}" is plain money in <${node.parentElement?.tagName.toLowerCase()}>`);
      continue;
    }
    if (holder.textContent.replace(/\s+/g, " ").trim() !== MASK) {
      found.push(`${label}: money text "${text}" sits in .${MASK_CLASS} showing "${holder.textContent.trim()}"`);
    }
  }
  for (const el of root.querySelectorAll("*")) {
    for (const attr of ["title", "aria-label", "aria-description"]) {
      const value = el.getAttribute(attr);
      if (value && looksLikeMoney(value)) {
        found.push(`${label}: ${attr}="${value}" on <${el.tagName.toLowerCase()}> still carries a dollar value`);
      }
    }
    for (const attr of el.getAttributeNames()) {
      if (!attr.startsWith("data-")) continue;
      const value = el.getAttribute(attr) || "";
      if (looksLikeMoney(value)) found.push(`${label}: ${attr}="${value}" still carries a dollar value`);
    }
  }
  return found;
}

const assertMoneyMasked = (label, root) => {
  const found = moneyViolations(label, root);
  assert.deepEqual(found, [], `privacy is on, so every dollar on ${label} must be a mask:\n${found.join("\n")}`);
};

/** The other half of the rule: the journal's analysis detail stays readable. */
const assertReadable = (label, root, samples) => {
  const text = (root.textContent || "").replace(/\s+/g, " ");
  const missing = samples.filter((sample) => !text.includes(sample));
  assert.deepEqual(missing, [], `privacy is on, so these non-money figures on ${label} must stay readable: ${missing.join(", ")}`);
};

const fire = (el, type) => el.dispatchEvent(new win.MouseEvent(type, { bubbles: true, cancelable: true }));

test("privacy on: the Trade Log masks money and leaves points, R, size and prices readable", () => {
  const table = renderTradeLog(true);
  assertMoneyMasked("the Trade Log ledger", table);
  for (const cls of [".tj-tbl-pnl", ".tj-tbl-daynet"]) {
    const cell = table.querySelector(cls);
    assert.ok(cell, `${cls} is on screen`);
    assert.equal(cell.textContent.trim(), MASK, `${cls} shows the mask`);
  }
  assertReadable("the Trade Log ledger", table, ["+12.50 pts/contract", "+2.50R", "112.5"]);
});

test("privacy on: Trade Detail masks money and leaves points, R, contracts, prices and hold time readable", async () => {
  const { root, view } = await mountTradeDetail(true);
  try {
    const found = surfaces(root);
    assert.equal(found.length, 3, "hero, Execution & Risk and Executions rendered");
    for (const [label, el] of found) assertMoneyMasked(label, el);
    assertReadable("Trade Detail", root, ["Max points", "+20.00 pts", "+2.50R", "+4.00R", "95", "112.5"]);
  } finally {
    await view.onClose();
  }
});

test("privacy on: a masked dollar is not an editor, while a readable price and stop still are", async () => {
  const table = renderTradeLog(true);
  const cell = table.querySelector(".tj-tbl-pnl");
  const before = cell.textContent;
  for (const type of ["mouseenter", "mouseover", "focus", "click"]) fire(cell, type);
  assert.equal(cell.textContent, before, "the ledger cell does not reveal on interaction");

  const { root, view } = await mountTradeDetail(true);
  try {
    const hero = root.querySelector(".tj-td-hero-v");
    const heroBefore = hero.textContent;
    for (const type of ["mouseenter", "mouseover", "focus", "click"]) fire(hero, type);
    assert.equal(hero.textContent, heroBefore, "the hero number does not reveal on interaction");
    assert.equal(root.querySelector(".tj-td-hero-metrics input"), null, "no editor opened");

    for (const label of ["Fees", "Risk"]) {
      const row = [...root.querySelectorAll("[data-exec-label]")].find((el) => el.dataset.execLabel === label);
      const value = row.querySelector(".tj-td-flip-val");
      fire(value, "click");
      assert.equal(row.querySelector("input"), null, `${label} stays masked, no editor`);
      assert.equal(value.textContent.trim(), MASK, `${label} still shows the mask`);
    }
    // Stop is a price, not money: privacy must not turn it into a dead row.
    const stop = [...root.querySelectorAll("[data-exec-label]")].find((el) => el.dataset.execLabel === "Stop");
    fire(stop.querySelector(".tj-td-flip-val"), "click");
    assert.ok(stop.querySelector("input"), "the stop still opens its editor");
  } finally {
    await view.onClose();
  }
});

test("privacy off: every dollar is real and no mask is on screen", async () => {
  const table = renderTradeLog(false);
  const pnl = table.querySelector(".tj-tbl-pnl");
  assert.match(pnl.textContent.trim(), /^[+-]\$/, "the ledger shows money when privacy is off");
  assert.ok(!table.textContent.includes(MASK), "no mask when privacy is off");

  const { root, view } = await mountTradeDetail(false);
  try {
    assert.match(root.querySelector(".tj-td-hero-v").textContent, /\$/, "the hero shows money when privacy is off");
    assert.ok(!root.textContent.includes(MASK), "no mask on Trade Detail");
    assert.ok(root.querySelectorAll(`.${MASK_CLASS}`).length > 0, "money still carries the money class");
  } finally {
    await view.onClose();
  }
});

test("privacy on: a masked dollar in a table sits in its own box, so a column can reserve its width", async () => {
  // An auto-layout table sizes a column from its cells' contents, and `min-width`
  // on a <td> does not feed back into that. The figure therefore lives in an
  // inline-block inside the cell, in both states; without it the mask would
  // reflow every column when privacy is toggled.
  const table = renderTradeLog(true);
  const ledgerCells = [...table.querySelectorAll(".tj-tbl-pnl")].filter((td) => td.textContent?.trim() === MASK);
  assert.ok(ledgerCells.length > 0, "the ledger masked a gross figure");
  for (const td of ledgerCells) {
    const box = td.querySelector(":scope > .tj-money");
    assert.ok(box, "the ledger figure has its own box inside the cell");
    assert.equal(box.textContent.trim(), MASK, "the box holds the mask");
    assert.ok(
      Number.parseFloat(box.style.getPropertyValue("--tj-money-ch")) >= 4,
      "the box reserves the width of the figure it replaces"
    );
  }

  const { root, view } = await mountTradeDetail(true);
  try {
    const execs = [...root.querySelectorAll(".tj-td-execs-table tbody td")].filter(
      (td) => td.textContent?.trim() === MASK
    );
    assert.ok(execs.length >= 3, "the executions table masked its P&L and fee dollars");
    for (const td of execs) {
      const box = td.querySelector(":scope > .tj-money");
      assert.ok(box, "the execution figure has its own box inside the cell");
      assert.ok(
        Number.parseFloat(box.style.getPropertyValue("--tj-money-ch")) >= 4,
        "the execution box reserves the figure's width"
      );
    }
  } finally {
    await view.onClose();
  }
});

test("privacy off: the table money box shows the real figure and carries no mask", async () => {
  const table = renderTradeLog(false);
  const cell = table.querySelector(".tj-tbl-pnl");
  const box = cell?.querySelector(":scope > .tj-money");
  assert.ok(box, "the ledger figure has its own box with privacy off too");
  assert.match(box.textContent.trim(), /^[+-]\$/, "the box shows the real amount");
  assert.ok(!table.textContent.includes(MASK), "no mask when privacy is off");

  const { root, view } = await mountTradeDetail(false);
  try {
    const execs = [...root.querySelectorAll(".tj-td-execs-table tbody td")].filter((td) => /\p{Sc}\s?\d/u.test(td.textContent || ""));
    assert.ok(execs.length >= 3, "the executions table shows real dollars");
    for (const td of execs) assert.ok(td.querySelector(":scope > .tj-money"), "each dollar is still inside its own box");
  } finally {
    await view.onClose();
  }
});

test("privacy on: a hover card masks its dollars and keeps its points, R and counts", () => {
  const root = win.document.body.createDiv({ cls: "tj-privacy" });
  const anchor = root.createDiv();
  api.attachTip(anchor, {
    title: "Net P&L",
    value: "+$250.00",
    sub: "Gross +$300.00 · 12.50 pts · 4.00R · 4 contracts",
  });
  fire(anchor, "mouseenter");
  const tip = win.document.querySelector(".tj-tip");
  assert.ok(tip, "the tip is on screen");
  assert.match(tip.querySelector(".tj-tip-value").textContent, new RegExp(MASK), "the money value is masked");
  assert.ok(!looksLikeMoney(tip.textContent), `no dollar survives in the card: ${tip.textContent}`);
  assert.match(tip.textContent, /12\.50 pts/, "points stay readable");
  assert.match(tip.textContent, /4\.00R/, "R stays readable");
  assert.match(tip.textContent, /4 contracts/, "the size stays readable");
  root.remove();
});

test("privacy on: a line chart masks every axis dollar and keeps the dates", () => {
  const root = win.document.body.createDiv({ cls: "tj-app tj-privacy" });
  const chart = root.createDiv();
  chart.style.width = "520px";
  chart.style.height = "200px";
  api.renderLineChart(chart, {
    values: [1000, -500, 2000, 1750],
    dates: ["2026-11-01", "2026-11-02", "2026-11-03", "2026-11-04"],
    baseline: 0,
  });
  const yLabels = [...chart.querySelectorAll(".tj-eq-ylabel")];
  assert.ok(yLabels.length > 0, "the chart drew a money axis");
  for (const label of yLabels) {
    assert.equal(label.textContent, MASK, `the axis label is the mask, not ${label.textContent}`);
  }
  const xLabels = [...chart.querySelectorAll(".tj-eq-xlabel")].map((el) => el.textContent);
  assert.ok(xLabels.length > 0, "the chart kept its date labels");
  assert.ok(xLabels.every((text) => !looksLikeMoney(text)), `dates stay readable: ${xLabels.join(" | ")}`);
  assert.match(xLabels.join(" "), /\bNov\b|\b\d{1,2}\b/, "the date text is still a date");
  root.remove();
});

test("privacy on: the month calendar masks day and week dollars and keeps days, weeks and counts", () => {
  const host = win.document.body.createDiv({ cls: "tj-app tj-privacy" });
  const byDay = new Map([["2026-11-02", 250], ["2026-11-03", -80]]);
  const decisionsByDay = new Map([
    ["2026-11-02", { count: 2, wins: 2, losses: 0 }],
    ["2026-11-03", { count: 1, wins: 0, losses: 1 }],
  ]);
  const summarize = () => ({
    eligibleLegCount: 3,
    costCoverage: { completeLegs: 3 },
    net: { byDay },
    decisionsByDay,
  });
  const cal = new api.PerformanceCalendarWidget(host, [], {
    summarize,
    onDayClick: () => {},
    initialMonth: "2026-11-01",
    todayKey: "2026-11-02",
    weekStart: "monday",
    privacy: true,
  });
  const dayValues = [...host.querySelectorAll(".tj-pcal-val")];
  assert.ok(dayValues.length >= 2, "day values rendered");
  for (const el of dayValues) assert.equal(el.textContent.trim(), MASK, "a day dollar is the mask");
  for (const el of host.querySelectorAll(".tj-pcal-wkpnl")) assert.equal(el.textContent.trim(), MASK, "a week dollar is the mask");
  assert.ok(!looksLikeMoney(host.textContent), "no dollar survives in the calendar");
  assert.ok(host.querySelector(".tj-pcal-wknum")?.textContent?.match(/\d+/), "week numbers stay readable");
  assert.ok(host.querySelector(".tj-pcal-num")?.textContent?.match(/\d+/), "day numbers stay readable");

  const cell = host.querySelector(".tj-pcal-cell.is-pos");
  fire(cell, "mouseenter");
  const tip = win.document.querySelector(".tj-tip");
  assert.ok(tip, "the day card opens");
  assert.equal(tip.querySelector(".tj-tip-value")?.textContent.trim(), MASK, "the day card's dollar is masked");
  assert.match(tip.textContent, /2 trades/, "the trade count stays readable");
  assert.match(tip.textContent, /win rate/, "the win rate stays readable");
  host.remove();
  cal.el.remove();
});
