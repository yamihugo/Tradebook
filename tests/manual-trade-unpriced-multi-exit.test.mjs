import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
const { JSDOM } = await import("jsdom");

/**
 * A trade with two actual exits took a different save path than a trade with one,
 * and that path never asked whether the journal can price the contract. The note
 * was written with no pnl line at all: still in the ledger, gone from Home, search
 * and every total — a silent loss, on a screen whose own hint says the trade
 * cannot be saved.
 *
 * These drive the real AddTradePanel with its state seeded directly, so the two
 * branches are compared without a browser.
 */

const dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true, runScripts: "outside-only" });
const win = dom.window;
const bundle = await build({
  stdin: {
    contents:
      "import {AddTradePanel} from './src/views/addTradePanel';" +
      "import {buildManualExitFills} from './src/lib/manualTradeFills';" +
      "window.tbAPI={AddTradePanel,buildManualExitFills};",
    resolveDir: new URL("../", import.meta.url).pathname,
    loader: "ts",
  },
  bundle: true,
  write: false,
  platform: "browser",
  format: "iife",
  loader: { ".png": "dataurl", ".svg": "dataurl" },
  plugins: [
    {
      name: "synthetic-host",
      setup(b) {
        b.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "host" }));
        b.onLoad({ filter: /.*/, namespace: "host" }, () => ({
          contents: `
            export class ItemView { constructor(leaf) { this.app=leaf.app; this.leaf=leaf; this.contentEl=leaf.contentEl; } }
            export class TFile {} export class TFolder {} export class Modal {} export class Plugin {}
            export class PluginSettingTab {} export class Component {} export class MarkdownRenderChild {}
            export class Setting {} export class Menu {} export class SuggestModal {} export class FuzzySuggestModal {}
            export class Notice { constructor(message) { (window.testNotices ||= []).push(String(message)); } }
            export const setIcon=(el,name)=>{el.dataset.icon=name;}; export const normalizePath=x=>x;
            export const moment=()=>{}; export const debounce=fn=>fn; export const MarkdownRenderer={};
            export const Platform={isDesktop:true,isMobile:false};
            export const requestUrl=()=>{throw new Error('Network forbidden');};
          `,
        }));
      },
    },
  ],
});
win.eval(`Object.assign(HTMLElement.prototype, {
  createEl(tag,o={}) {const e=document.createElement(tag);if(o.cls)e.className=o.cls;if(o.text)e.textContent=o.text;for(const[k,v]of Object.entries(o.attr||{}))e.setAttribute(k,String(v));this.append(e);return e;},
  createDiv(o={}){return this.createEl('div',o);},createSpan(o={}){return this.createEl('span',o);},empty(){this.replaceChildren();},
  setText(t){this.textContent=t;},setAttr(k,v){this.setAttribute(k,v);},setAttrs(o){for(const[k,v]of Object.entries(o))this.setAttribute(k,v);},
  addClass(...n){this.classList.add(...n);},removeClass(...n){this.classList.remove(...n);},toggleClass(n,b){this.classList.toggle(n,b);},
  setCssStyles(s){Object.assign(this.style,s);},setCssProps(s){for(const[k,v]of Object.entries(s))this.style.setProperty(k,v);}
});` + bundle.outputFiles[0].text);
const api = win.tbAPI;

const settings = { timeZone: "UTC", dateFormat: "YYYY-MM-DD", defaultSymbol: "", setups: [], propAccounts: [], reviewOptions: { psychology: [], mistakes: [] } };

function plugin(saves) {
  return {
    settings,
    knownSetups: async () => [],
    resolveAccountType: () => "demo",
    mappedAccount: () => null,
    applyBroadcast: () => saves.push("broadcast"),
    loadTrades: async () => [],
    app: { vault: { getAbstractFileByPath: () => null, adapter: { exists: async () => false } }, metadataCache: {} },
  };
}

/** A trade with two exits already drafted, which is what `multiple` reads. */
function twoExitTrade(symbol) {
  const t = {
    id: "", date: "2026-11-06", account: "Sim", accountType: "demo", symbol, direction: "long",
    quantity: 2, entryPrice: 5000, exitPrice: 0, entryTime: "09:30:00", exitTime: "",
    pnl: 0, pnlPoints: 0, commission: 0, fees: 0, setup: "", mistake: "", review: "",
    thesis: "", screenshot: "", rating: 0, origin: "manual", dataSource: "manual",
  };
  return t;
}

async function attempt(symbol) {
  win.testNotices = [];
  const saves = [];
  const root = win.document.body.createDiv();
  const panel = new api.AddTradePanel(plugin(saves));
  panel.mount(root);
  await Promise.resolve();
  const t = twoExitTrade(symbol);
  panel.manualTrades = [t];
  panel.exitDrafts.set(t, [
    { quantity: "1", price: "5001.25", time: "09:31:00" },
    { quantity: "1", price: "5002.50", time: "09:32:00" },
  ]);
  const btn = win.document.createElement("button");
  await panel.doSave(btn);
  panel.dispose?.();
  root.remove();
  return { notices: win.testNotices.slice(), saves, trade: t };
}

test("two exits on an unpriced contract are refused, by name", async () => {
  const run = await attempt("ESX");
  assert.ok(
    run.notices.some((n) => n.includes("cannot price") && n.includes("ESX")),
    `expected a refusal naming ESX, got: ${JSON.stringify(run.notices)}`,
  );
  assert.equal(run.saves.length, 0, "nothing was saved");
  assert.equal(run.trade.pnl, 0, "and no money was invented for it");
});

test("the same two exits on a priced contract still save", async () => {
  const run = await attempt("NQ");
  assert.ok(
    !run.notices.some((n) => n.includes("cannot price")),
    "a priced contract is not refused",
  );
});

test("the exit builder itself still prices a multi-exit trade", () => {
  const t = twoExitTrade("MES");
  const built = api.buildManualExitFills(
    t,
    [
      { quantity: 1, price: 5001, time: "09:31:00" },
      { quantity: 1, price: 5003, time: "09:32:00" },
    ],
    false,
  );
  assert.equal(built.ok, true);
  assert.ok(Number.isFinite(built.trade.pnl), "MES is priced, so the money is a number");
});
