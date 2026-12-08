import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { JSDOM } from "jsdom";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

// The trade modal is the surface that kept its own print list and its own
// "Print not found" wording. This exercises the real exported modal with a
// synthetic host: the shared resolver is real, only Obsidian is stubbed.

const obsidianStub = {
  name: "obsidian-test-stub",
  setup(b) {
    b.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "test-stub" }));
    b.onLoad({ filter: /.*/, namespace: "test-stub" }, () => ({
      contents: [
        "export class TFile { constructor(path) { this.path = path; this.name = path.split('/').pop(); this.extension = this.name.split('.').pop(); } }",
        "globalThis.__TradeModalTestTFile = TFile;",
        "export class ItemView { constructor(leaf) { this.leaf = leaf; } }",
        "export class Modal { constructor() {} open() {} close() {} }",
        "export class MarkdownRenderer { static async render() {} }",
        "export class Notice {}",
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
    contents: [
      'export { openTradeModal, printNotFoundMessage } from "./src/views/tradeModal";',
      'export { TradeDetailView } from "./src/views/tradeDetailView";',
    ].join("\n"),
    resolveDir: root,
    sourcefile: "trade-modal-image-resolution-entry.ts",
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
  TFile = globalThis.__TradeModalTestTFile;
});

after(() => dom?.window.close());

const PRINT_SLOT = "19-10-2026 NQ LONG 1005 print 2-annotated.png";
const PRINT_PATH = `Tradebook/2026/attachments/${PRINT_SLOT}`;

function host(files = []) {
  const byPath = new Map(files.map((path) => [path, new TFile(path)]));
  const app = {
    vault: {
      getAbstractFileByPath: (path) => byPath.get(path) ?? null,
      getResourcePath: (file) => `resource:${file.path}`,
    },
    // A just-saved print is not in the link index yet; the resolver must not
    // need it to find this trade's own attachment.
    metadataCache: { getFirstLinkpathDest: () => null },
    workspace: {},
  };
  return {
    app,
    attachmentCandidates: (target) => [`Tradebook/2026/attachments/${target}`, `Tradebook/${target}`],
    getTradesFolder: () => "Tradebook",
    files: byPath,
  };
}

function trade(overrides = {}) {
  return {
    id: "Tradebook/2026/10/trades/19-10-2026 NQ LONG 1005.md",
    date: "2026-10-19",
    symbol: "NQ",
    direction: "long",
    account: "Test",
    quantity: 1,
    entryPrice: 100,
    exitPrice: 101,
    pnl: 100,
    pnlPoints: 1,
    commission: 0,
    fees: 0,
    setup: "",
    review: "",
    mistake: "",
    rating: 0,
    screenshot: "",
    screenshots: [],
    ...overrides,
  };
}

function detailHost(plugin, current) {
  const view = Object.create(ui.TradeDetailView.prototype);
  view.trade = current;
  view.plugin = plugin;
  view.app = plugin.app;
  return view;
}

test("legacy scalar and structured entry resolve to the same print in the modal and Trade Detail", () => {
  const plugin = host([PRINT_PATH]);
  const legacy = trade({ screenshot: PRINT_SLOT, screenshots: [] });
  const structured = trade({ screenshot: "", screenshots: [{ file: PRINT_SLOT }] });

  for (const current of [legacy, structured]) {
    document.body.innerHTML = "";
    ui.openTradeModal(plugin, current);
    const img = document.querySelector(".tj-trade-modal-img");
    assert.equal(img?.getAttribute("src"), `resource:${PRINT_PATH}`);
    assert.equal(document.querySelector(".tj-trade-modal-left .tj-hint"), null);
    assert.equal(detailHost(plugin, current).resolveImage(PRINT_SLOT), `resource:${PRINT_PATH}`);
  }
});

test("an unresolved print shows the same message on both surfaces and never borrows another trade's print", () => {
  const foreignPath = "Tradebook/2026/attachments/19-10-2026 NQ SHORT 0900 print 2-annotated.png";
  const plugin = host([foreignPath]);
  const reference = "2026-10-19 NQ LONG 1005 print 2-annotated.png";
  const current = trade({ screenshot: reference, screenshots: [{ file: reference }] });

  document.body.innerHTML = "";
  ui.openTradeModal(plugin, current);

  const message = ui.printNotFoundMessage(reference);
  assert.equal(message, `Print not found: ${reference}`);
  const hint = document.querySelector(".tj-trade-modal-left .tj-hint");
  assert.equal(hint?.textContent, message);
  assert.equal(document.querySelector(".tj-trade-modal-img"), null);
  assert.equal(detailHost(plugin, current).resolveImage(reference), null);
});

test("two prints, the first missing: the pop-up shows the one that resolves, not \"not found\"", () => {
  const missing = "19-10-2026 NQ LONG 1005 print.png";
  const present = "19-10-2026 NQ LONG 1005 print 2.png";
  const plugin = host([`Tradebook/2026/attachments/${present}`]);
  const current = trade({
    screenshot: missing,
    screenshots: [{ file: missing }, { file: present }],
  });

  document.body.innerHTML = "";
  ui.openTradeModal(plugin, current);
  const img = document.querySelector(".tj-trade-modal-img");
  assert.equal(
    img?.getAttribute("src"),
    `resource:Tradebook/2026/attachments/${present}`,
    "the pop-up renders the print that exists",
  );
  assert.equal(document.querySelector(".tj-trade-modal-left .tj-hint"), null, "and says nothing about a missing one");
});

test("two prints, neither resolves: the message names the first reference", () => {
  const one = "19-10-2026 NQ LONG 1005 print.png";
  const two = "19-10-2026 NQ LONG 1005 print 2.png";
  const plugin = host([]);
  const current = trade({ screenshot: one, screenshots: [{ file: one }, { file: two }] });

  document.body.innerHTML = "";
  ui.openTradeModal(plugin, current);
  assert.equal(
    document.querySelector(".tj-trade-modal-left .tj-hint")?.textContent,
    ui.printNotFoundMessage(one),
    "a trade with nothing to show names the first print, the same one Trade Detail opens on",
  );
});
