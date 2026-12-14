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

// What a figure looks like on these two surfaces. A bare number counts (Qty,
// Contracts, a price), as does money, points, R and a copy ratio. Dates, clock
// times and "3 trades" do not: they are not a result or a size.
const looksLikeFigure = (text) =>
  /(?:^|[^\d])[+-]?[\p{Sc}][\d,]+(?:\.\d+)?/u.test(text) ||
  /^[+-]\d[\d,]*(?:\.\d+)?(?:\s*(?:pts?|R))?$/.test(text) ||
  /^[+-]?\d+(?:\.\d+)?\s*pts?$/.test(text) ||
  /^[+-]?\d+(?:\.\d+)?R$/.test(text) ||
  /^\d[\d,]*(?:\.\d+)?$/.test(text) ||
  /^\u00d7\d+(?:\.\d+)?$/.test(text);

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  runScripts: "outside-only",
});
const win = dom.window;

const uiBundle = await build({
  stdin: {
    contents: `import {TradeDetailView} from './src/views/tradeDetailView';
      import {renderTradeTable} from './src/lib/tradeTable';
      import {tradeToMarkdown,parseTradeFromMarkdown} from './src/storage';
      import {TFile} from 'obsidian';
      window.privacyAPI={TradeDetailView,renderTradeTable,tradeToMarkdown,parseTradeFromMarkdown,TFile};`,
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

/**
 * The two Trade Detail surfaces this slice covers. The Executions table is a
 * separate card and is not claimed here — this walk proves the covered surfaces,
 * not the whole page. A later slice extends the same walk to the rest.
 */
function coveredDetailSurfaces(root) {
  const hero = root.querySelector(".tj-td-hero-metrics");
  const exec = [...root.querySelectorAll(".tj-td-panel")].find(
    (panel) => panel.querySelector(".tj-td-panel-title")?.textContent === "Execution & Risk"
  );
  return [
    ["Trade Detail hero metrics", hero],
    ["Trade Detail Execution & Risk", exec],
  ].filter(([, el]) => !!el);
}

function violationsIn(label, root) {
  const found = [];
  const show = win.NodeFilter.SHOW_TEXT;
  const walker = root.ownerDocument.createTreeWalker(root, show);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = (node.nodeValue || "").replace(/\s+/g, " ").trim();
    if (!text || !looksLikeFigure(text)) continue;
    const holder = node.parentElement?.closest(`.${MASK_CLASS}`);
    if (!holder) {
      found.push(`${label}: "${text}" is plain text in <${node.parentElement?.tagName.toLowerCase()}>`);
      continue;
    }
    // Carrying the class is not enough: with privacy on the reader must see the
    // mask itself. A real value in a money-classed element is still a leak.
    if (holder.textContent.replace(/\s+/g, " ").trim() !== MASK) {
      found.push(`${label}: "${text}" is inside .${MASK_CLASS} but the element shows "${holder.textContent.trim()}"`);
    }
  }
  // A value in a title or an accessible name is read out by the engine even
  // when the text is masked.
  for (const el of root.querySelectorAll("*")) {
    for (const attr of ["title", "aria-label"]) {
      const value = el.getAttribute(attr);
      if (!value || !looksLikeFigure(value)) continue;
      if (!el.closest(`.${MASK_CLASS}`)) {
        found.push(`${label}: ${attr}="${value}" on <${el.tagName.toLowerCase()}> is not masked`);
      }
    }
  }
  return found;
}

const assertMasked = (label, root) => {
  const found = violationsIn(label, root);
  assert.deepEqual(found, [], `privacy is on, so every figure on ${label} must be a mask:\n${found.join("\n")}`);
};

const fire = (el, type) => el.dispatchEvent(new win.MouseEvent(type, { bubbles: true, cancelable: true }));

test("privacy on: every figure in the Trade Log is the mask, and only the mask", () => {
  const table = renderTradeLog(true);
  assertMasked("the Trade Log ledger", table);
  // The day total and each money column are covered, not just the row P&L.
  for (const cls of [".tj-tbl-pnl", ".tj-tbl-daynet"]) {
    const cell = table.querySelector(cls);
    assert.ok(cell, `${cls} is on screen`);
    assert.equal(cell.textContent.trim(), MASK, `${cls} shows the mask`);
  }
});

test("privacy on: every figure in the Trade Detail hero and Execution & Risk card is the mask", async () => {
  const { root, view } = await mountTradeDetail(true);
  try {
    const surfaces = coveredDetailSurfaces(root);
    assert.equal(surfaces.length, 2, "both covered surfaces rendered");
    for (const [label, el] of surfaces) assertMasked(label, el);
  } finally {
    await view.onClose();
  }
});

test("privacy on: hovering, focusing or clicking a masked figure changes nothing", async () => {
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

    // A masked editable row must not turn into an input holding the value.
    for (const label of ["Fees", "Stop", "Risk"]) {
      const row = [...root.querySelectorAll("[data-exec-label]")].find((el) => el.dataset.execLabel === label);
      assert.ok(row, `${label} row rendered`);
      const value = row.querySelector(".tj-td-flip-val");
      fire(value, "click");
      assert.equal(row.querySelector("input"), null, `${label} stays masked, no editor`);
      assert.equal(value.textContent.trim(), MASK, `${label} still shows the mask`);
    }
  } finally {
    await view.onClose();
  }
});

test("privacy off: the same surfaces show the real figures", async () => {
  const table = renderTradeLog(false);
  const pnl = table.querySelector(".tj-tbl-pnl");
  assert.match(pnl.textContent.trim(), /^\+\$/, "the ledger shows money when privacy is off");
  assert.ok(!pnl.textContent.includes(MASK), "no mask when privacy is off");

  const { root, view } = await mountTradeDetail(false);
  try {
    assert.match(root.querySelector(".tj-td-hero-v").textContent, /\$/, "the hero shows money when privacy is off");
    assert.equal(root.querySelectorAll(`.${MASK_CLASS}`).length > 0, true, "figures still carry the money class");
  } finally {
    await view.onClose();
  }
});
