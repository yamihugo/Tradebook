// The Costs step, toggle off — the default state.
//
// The sentence under the switch must be true for every kind of trade file: the
// platform's own cost history was not imported, but a trade file that states
// commission still records it. It cannot say costs were not recorded, and it
// cannot name one of the two persisted fields as if it were the whole cost.
import assert from "node:assert/strict";
import { build } from "esbuild";
import { JSDOM } from "jsdom";
import { createRequire } from "node:module";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const repo = path.resolve(import.meta.dirname, "..");
const tempDir = await mkdtemp(path.join(process.env.TMPDIR || os.tmpdir(), "tradebook-cost-copy-"));
const bundlePath = path.join(tempDir, "import-ui.cjs");
await build({
  entryPoints: [path.join(repo, "src/views/importUi.ts")],
  bundle: true,
  format: "cjs",
  platform: "node",
  target: "node20",
  outfile: bundlePath,
  plugins: [{
    name: "obsidian-import-host",
    setup(builder) {
      builder.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "host" }));
      builder.onLoad({ filter: /.*/, namespace: "host" }, () => ({
        contents: `
          export class Modal {
            constructor(app) { this.app=app; this.modalEl=document.createElement('div'); this.contentEl=this.modalEl; window.activeImportModal=this; }
            open() { document.body.append(this.modalEl); this.onOpen?.(); }
            close() { this.onClose?.(); this.modalEl.remove(); }
          }
          export class Notice {} export class TFile {} export class TFolder {} export class App {}
          export class ItemView {} export class View {} export class Component {} export class Setting {}
          export class Menu {} export class Plugin {} export class PluginSettingTab {}
          export class MarkdownView {} export class FuzzySuggestModal {} export class SuggestModal {}
          export const setIcon = (el, name) => { el.dataset.icon = name; };
          export const normalizePath = value => value; export const debounce = fn => fn;
          export const requestUrl = async () => ({ json: {} });
          export const MarkdownRenderer = {}; export const Platform = { isDesktop: true, isMobile: false };
        `,
      }));
    },
  }],
});

const dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true, runScripts: "outside-only" });
const win = dom.window;
Object.assign(globalThis, { document: win.document, window: win, HTMLElement: win.HTMLElement, Node: win.Node, MutationObserver: win.MutationObserver });
win.HTMLElement.prototype.createEl = function (tag, options = {}) {
  const el = this.ownerDocument.createElement(tag);
  if (options.cls) el.className = options.cls;
  if (options.text !== undefined) el.textContent = options.text;
  if (options.type) el.type = options.type;
  for (const [name, value] of Object.entries(options.attr ?? {})) el.setAttribute(name, String(value));
  this.append(el);
  return el;
};
win.HTMLElement.prototype.createDiv = function (options = {}) { return this.createEl("div", options); };
win.HTMLElement.prototype.createSpan = function (options = {}) { return this.createEl("span", options); };
win.HTMLElement.prototype.setText = function (text) { this.textContent = text; };
win.HTMLElement.prototype.setAttr = function (name, value) { this.setAttribute(name, value); };
win.HTMLElement.prototype.toggleClass = function (name, on) { this.classList.toggle(name, on); };
win.HTMLElement.prototype.hasClass = function (name) { return this.classList.contains(name); };
win.HTMLElement.prototype.addClass = function (...names) { this.classList.add(...names); };
win.HTMLElement.prototype.removeClass = function (...names) { this.classList.remove(...names); };
win.HTMLElement.prototype.empty = function () { this.replaceChildren(); };
win.HTMLElement.prototype.setCssStyles = function (styles) { Object.assign(this.style, styles); };
win.HTMLElement.prototype.setCssProps = function (styles) { for (const [name, value] of Object.entries(styles)) this.style.setProperty(name, value); };

const { openImportCsvModal } = createRequire(bundlePath)(bundlePath);
const account = { id: "live-1", name: "Live One", type: "live", firmId: "", programId: "", size: 0 };
const plugin = {
  app: {},
  settings: { importZone: "UTC", timeZone: "UTC", propAccounts: [account], defaultRiskBySymbol: {} },
  async knownSetups() { return []; },
  getAccountRules() { return []; },
  async saveSettings() {},
  mappedAccount(label) { return label === account.name ? account : null; },
  async loadTradesExpanded() { return []; },
  async storeTrades(trades) { return trades.length; },
  async openAccounts() {},
};

const waitFor = async (predicate) => {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return false;
};

test("the Costs step names one cost, and says what was actually not imported", async () => {
  window.document.body.replaceChildren();
  openImportCsvModal(plugin);

  const headers = ["orderId", "Account", "B/S", "Contract", "Product", "Status", "Quantity", "Type", "Limit Price", "Stop Price", "Filled Qty", "Avg Fill Price", "Fill Time", "Timestamp"];
  const csv = [
    headers.join(","),
    ["ORD-1", "DEMO1", "Buy", "NQU6", "NQ", "Filled", "1", "Limit", "", "", "1", "20000", "01/05/2026 10:00:00", "01/05/2026 09:59:50"].join(","),
    ["ORD-2", "DEMO1", "Sell", "NQU6", "NQ", "Filled", "1", "Limit", "", "", "1", "20010", "01/05/2026 10:05:00", "01/05/2026 10:04:50"].join(","),
  ].join("\n");
  const input = window.document.querySelector(".tj-dropzone input[type=file]");
  assert.ok(input, "the import file chooser is present");
  Object.defineProperty(input, "files", { configurable: true, value: [{ name: "orders.csv", text: async () => csv }] });
  input.dispatchEvent(new window.Event("change", { bubbles: true }));

  const previewed = await waitFor(() => window.document.querySelector(".tj-import-costsoff") || window.document.querySelector(".tj-error"));
  assert.equal(previewed, true, "the Orders preview renders");

  const off = window.document.querySelector(".tj-import-costsoff")?.textContent ?? "";
  assert.equal(
    off,
    "The platform's cost history was not imported — each trade keeps the costs its own file states.",
    "the default Costs step says what was not imported and what each trade keeps",
  );
  assert.doesNotMatch(off, /\bfees\b/i, "the line does not name one of the two fields as the whole cost");
  assert.doesNotMatch(off, /gross P&L/i, "the line does not claim the trades keep their gross result");

  // The receipt in the same modal has to agree with it: commission stated in
  // the trade file is recorded, and only the platform's own ledger lines are
  // the part that was not imported.
  const receipt = window.document.querySelector(".tj-import-costs")?.textContent ?? "";
  assert.match(receipt, /Commission stated in the trade file is recorded\./);
  assert.match(receipt, /platform's exchange, clearing and NFA lines are not in the file/);
  assert.doesNotMatch(receipt, /Fees not recorded/i);
});
