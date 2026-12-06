import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { JSDOM } from "jsdom";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

/**
 * The trade modal is a second surface over the same trade, and it used to answer
 * three of the money questions differently from Trade Detail:
 *
 *  - the chip said "P&L" over a gross figure while Detail's headline is Net;
 *  - `(commission || 0) + (fees || 0)` printed "Costs $0.00" where nothing was
 *    recorded — a claim of zero;
 *  - a note without a quantity printed "Qty NaN".
 *
 * And it could lose text: the review boxes save on `change`, and closing the
 * modal removes the focused node, which in Chromium fires neither blur nor
 * change. Typing and closing in one gesture dropped the words.
 *
 * These run the real exported modal against a synthetic host; only Obsidian and
 * the vault are stubbed.
 */

const obsidianStub = {
  name: "obsidian-test-stub",
  setup(b) {
    b.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "test-stub" }));
    b.onLoad({ filter: /.*/, namespace: "test-stub" }, () => ({
      contents: [
        "export class TFile { constructor(path) { this.path = path; this.name = path.split('/').pop(); this.extension = this.name.split('.').pop(); } }",
        "globalThis.__ModalTestTFile = TFile;",
        "export class ItemView { constructor(leaf) { this.leaf = leaf; } }",
        "export class MarkdownRenderer { static async render() {} }",
        "export class Notice { constructor(message) { (globalThis.__notices ||= []).push(String(message)); } }",
        "export class App {}",
        "export class WorkspaceLeaf {}",
        "export const normalizePath = (p) => p;",
        "export const setIcon = () => {};",
      ].join("\n"),
      loader: "js",
    }));
  },
};

const root = fileURLToPath(new URL("..", import.meta.url));
const bundle = await build({
  stdin: {
    contents: 'export { openTradeModal } from "./src/views/tradeModal";',
    resolveDir: root,
    sourcefile: "trade-modal-honesty-entry.ts",
  },
  bundle: true,
  format: "esm",
  platform: "browser",
  write: false,
  plugins: [obsidianStub],
});

let dom;
let ui;
let TFile;

before(async () => {
  dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });
  const { window } = dom;
  global.window = window;
  global.document = window.document;
  global.HTMLElement = window.HTMLElement;
  global.Element = window.Element;

  const proto = window.HTMLElement.prototype;
  proto.createEl = function (tag, options = {}) {
    const el = this.ownerDocument.createElement(tag);
    if (options.cls) el.className = options.cls;
    if (options.text !== undefined) el.textContent = options.text;
    for (const [name, value] of Object.entries(options.attr ?? {})) el.setAttribute(name, value);
    this.appendChild(el);
    return el;
  };
  proto.createDiv = function (options) { return this.createEl("div", options); };
  proto.addClass = function (...names) { this.classList.add(...names); };
  proto.empty = function () { this.innerHTML = ""; };
  proto.setCssStyles = function (styles) { Object.assign(this.style, styles); };

  ui = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`);
  TFile = globalThis.__ModalTestTFile;
});

after(() => dom?.window.close());

const NOTE_PATH = "Tradebook/2026/11/trades/06-11-2026 MES LONG 0930.md";
const NOTE = [
  "---",
  "type: trade",
  "symbol: MES",
  "direction: long",
  "date: 2026-11-06",
  "quantity: 2",
  "entry_price: 5000",
  "exit_price: 5002",
  "review: Old words",
  "---",
  "",
  "Body stays.",
].join("\n");

/** A vault that really stores text, so a save is visible afterwards. */
function host(trade) {
  const text = new Map([[NOTE_PATH, NOTE]]);
  const file = new TFile(NOTE_PATH);
  const saved = [];
  const app = {
    vault: {
      getAbstractFileByPath: (path) => (path === NOTE_PATH ? file : null),
      getResourcePath: (f) => `resource:${f.path}`,
      read: async (f) => text.get(f.path) ?? "",
      cachedRead: async (f) => text.get(f.path) ?? "",
      modify: async (f, next) => {
        text.set(f.path, next);
        saved.push(next);
      },
      process: async (f, fn) => {
        const next = fn(text.get(f.path) ?? "");
        text.set(f.path, next);
        saved.push(next);
        return next;
      },
    },
    metadataCache: { getFirstLinkpathDest: () => null },
    workspace: {},
  };
  return { app, saved, text: () => text.get(NOTE_PATH) };
}

function trade(overrides = {}) {
  return {
    id: NOTE_PATH,
    date: "2026-11-06",
    symbol: "MES",
    direction: "long",
    account: "Test",
    quantity: 2,
    entryPrice: 5000,
    exitPrice: 5002,
    pnl: 20,
    pnlPoints: 2,
    commission: 2,
    fees: 0,
    setup: "",
    review: "Old words",
    mistake: "",
    rating: 0,
    screenshots: [],
    ...overrides,
  };
}

const open = (plugin, t) => {
  // A failed assertion leaves its overlay behind; clear it so the next case reads
  // its own modal and not a stale one.
  for (const stale of [...document.body.querySelectorAll(".tj-modal-overlay")]) stale.remove();
  ui.openTradeModal(plugin, t);
  return document.body.querySelector(".tj-modal");
};
const chip = (modal, label) => {
  const kpi = [...modal.querySelectorAll(".tj-kpi")].find(
    (el) => el.querySelector(".tj-kpi-label")?.textContent === label,
  );
  return kpi?.querySelector(".tj-kpi-value")?.textContent ?? null;
};
const labels = (modal) => [...modal.querySelectorAll(".tj-kpi-label")].map((el) => el.textContent);

test("a trade with no recorded cost is not reported as costing nothing", () => {
  const plugin = host(trade());
  const modal = open(plugin, trade({ commission: Number.NaN, fees: Number.NaN }));
  assert.equal(chip(modal, "Costs"), "—", "no cost recorded reads as unknown, not as $0.00");
  assert.ok(labels(modal).includes("Gross P&L"), "the money is labelled for what it is");
  assert.ok(!labels(modal).includes("Net P&L"));
  assert.match(modal.textContent, /Costs are not recorded for this trade/);
  modal.remove();
});

test("a trade with recorded costs headlines Net, the same figure Trade Detail shows", () => {
  const plugin = host(trade());
  const modal = open(plugin, trade({ commission: 2, fees: 1 }));
  assert.ok(labels(modal).includes("Net P&L"));
  assert.equal(chip(modal, "Net P&L"), "+$17.00", "20 gross − 3 costs");
  assert.equal(chip(modal, "Costs"), "$3.00");
  assert.doesNotMatch(modal.textContent, /Costs are not recorded/);
  modal.remove();
});

test("a note with no quantity reads a dash instead of Qty NaN", () => {
  const plugin = host(trade());
  const modal = open(plugin, trade({ quantity: Number.NaN }));
  assert.equal(chip(modal, "Qty"), "—");
  modal.remove();
});

test("the title does not keep a separator for an empty account", () => {
  const plugin = host(trade());
  const modal = open(plugin, trade({ account: "" }));
  const title = modal.querySelector(".tj-modal-head h2").textContent;
  assert.equal(title, "MES · Long · 2026-11-06");
  assert.doesNotMatch(title, /·\s*$/);
  modal.remove();
});

test("text typed and closed in one gesture is written, not dropped", async () => {
  const plugin = host(trade());
  const modal = open(plugin, trade());
  const review = [...modal.querySelectorAll("textarea")][1];
  assert.ok(review, "the review box exists");
  review.value = "Words typed and closed at once";
  // No blur, no change event: this is what Chromium does when the node is removed.
  document.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(document.body.querySelector(".tj-modal"), null, "Escape closes the modal");
  assert.ok(plugin.saved.length > 0, `a write happened (notices: ${JSON.stringify(globalThis.__notices ?? [])})`);
  assert.ok(
    plugin.text().includes("Words typed and closed at once"),
    "the typed review reached the note",
  );
});

test("the close button writes too, so ✕ is not a way to lose a paragraph", async () => {
  const plugin = host(trade());
  const modal = open(plugin, trade());
  const review = [...modal.querySelectorAll("textarea")][1];
  review.value = "Closed with the cross";
  modal.querySelector(".tj-modal-head button").click();
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(plugin.text().includes("Closed with the cross"));
});

test("rating keeps focus on the star that was clicked", () => {
  const plugin = host(trade());
  const modal = open(plugin, trade());
  const stars = [...modal.querySelectorAll(".tj-td-star")];
  stars[3].focus();
  stars[3].click();
  assert.equal(document.activeElement, stars[3], "the star survives its own repaint");
  assert.equal(stars[3].getAttribute("aria-pressed"), "true");
  modal.remove();
});

test("the modal announces itself as a dialog", () => {
  const plugin = host(trade());
  const modal = open(plugin, trade());
  assert.equal(modal.getAttribute("role"), "dialog");
  assert.equal(modal.getAttribute("aria-modal"), "true");
  modal.remove();
});
