// One cost truth (1.1.4 · CP2).
//
// Hugo's rule: fees and commission are one cost to the trader. A note that states
// either figure has a recorded cost, and the only note is a count for trades with
// nothing at all recorded. The net carries no qualifier.
//
// These tests exercise the real modules and the real views. They are written to
// fail on the parent commit (fbaadc7), where the summary surfaces asked for BOTH
// fields and the trade page said "floor".
import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import os from "node:os";
import path from "node:path";
import { installElementHelpers, loadAnalyticsView, syntheticAnalyticsPlugin } from "./support/analytics-view-host.mjs";

const repo = fileURLToPath(new URL("..", import.meta.url));
const stylesheet = readFileSync(new URL("../styles.css", import.meta.url), "utf8");

// ---- one DOM for the views we render ---------------------------------------
const dom = new JSDOM("<!doctype html><html><body><div class=\"view-content\"><div class=\"host\"></div></div></body></html>", { pretendToBeVisual: true });
const { window } = dom;
Object.assign(globalThis, {
  window,
  document: window.document,
  HTMLElement: window.HTMLElement,
  Node: window.Node,
  MouseEvent: window.MouseEvent,
  DOMParser: window.DOMParser,
  MutationObserver: window.MutationObserver,
  Event: window.Event,
  KeyboardEvent: window.KeyboardEvent,
  requestAnimationFrame: (callback) => setTimeout(callback, 0),
  cancelAnimationFrame: (handle) => clearTimeout(handle),
});
installElementHelpers(window);
// Obsidian exposes createEl globally; the click-to-edit rows create their input
// that way, so the test host has to provide it too.
globalThis.createEl = (tag, options = {}) => {
  const el = window.document.createElement(tag);
  if (options.cls) el.className = options.cls;
  if (options.text !== undefined) el.textContent = options.text;
  return el;
};
const proto = window.HTMLElement.prototype;
const baseCreateEl = proto.createEl;
proto.createEl = function (tag, options = {}) {
  const element = baseCreateEl.call(this, tag, options);
  if (options.type) element.type = options.type;
  if (options.value !== undefined) element.value = options.value;
  return element;
};
proto.setCssStyles = function (styles) { Object.assign(this.style, styles); };
proto.setCssProps = function (styles) { for (const [name, value] of Object.entries(styles)) this.style.setProperty(name, value); };
proto.setAttr = function (name, value) { this.setAttribute(name, value); };
proto.removeClass = function (...names) { this.classList.remove(...names); };
proto.hasClass = function (name) { return this.classList.contains(name); };

// ---- load the pure modules and the calendar widget ------------------------
const obsidianStub = {
  name: "obsidian-test-stub",
  setup(builder) {
    builder.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "test-stub" }));
    builder.onLoad({ filter: /.*/, namespace: "test-stub" }, () => ({
      contents: [
        "export class App {}",
        "export class TFile {}",
        "export class TFolder {}",
        "export class ItemView {}",
        "export class View {}",
        "export class Component {}",
        "export class Modal {}",
        "export class Notice {}",
        "export class Setting {}",
        "export class Menu {}",
        "export class Plugin {}",
        "export class PluginSettingTab {}",
        "export class MarkdownView {}",
        "export class SuggestModal {}",
        "export const normalizePath = (value) => value;",
        "export const setIcon = () => {};",
        "export const MarkdownRenderer = { async render() {} };",
      ].join("\n"),
      loader: "js",
    }));
  },
};

async function loadEsm(name, entry) {
  const result = await build({
    entryPoints: { [name]: path.join(repo, entry) },
    bundle: true,
    format: "esm",
    platform: "browser",
    write: false,
    loader: { ".png": "dataurl" },
    plugins: [obsidianStub],
  });
  return import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`);
}

const { hasRecordedCosts, hasRecordedCommission, noCostRecordedNote, unCostedLegCount } = await loadEsm("costs", "src/lib/costs.ts");
const money = await loadEsm("money", "src/lib/money.ts");
const feeMath = await loadEsm("fee-math", "src/lib/fees.ts");
const storage = await loadEsm("storage", "src/storage.ts");
const { PerformanceCalendarWidget } = await loadEsm("calendar", "src/widgets/performanceCalendarWidget.ts");
const detail = await loadEsm("detail", "src/views/tradeDetailView.ts");

// ---- fixtures --------------------------------------------------------------
const base = {
  id: "trade.md",
  date: "2026-11-13",
  symbol: "ES",
  direction: "long",
  quantity: 1,
  entryPrice: 5000,
  exitPrice: 5001,
  pnl: 50,
  pnlPoints: 1,
  entryTime: "10:00:00",
  exitTime: "10:05:00",
  account: "Demo",
  setup: "",
  mistake: "",
  review: "",
};
const bothRecorded = { ...base, id: "both", commission: 4, fees: 1.5, costCoverage: { commission: true, fees: true } };
const commissionOnly = { ...base, id: "commission-only", commission: 4, fees: 0, costCoverage: { commission: true, fees: false } };
// A Replay fill in memory: the parser states the commission, fees are a proven
// zero, and no presence metadata exists until the note is written and re-read.
const replayCommissionOnly = { ...base, id: "replay", commission: 4, fees: 0, dataSource: "replay" };
const noCost = { ...base, id: "no-cost", commission: 0, fees: 0, costCoverage: { commission: false, fees: false } };

const summarize = (trades) => money.summarizeFinancials(trades, {
  scope: {
    kind: "all-included-accounts",
    accountIdOf: () => "demo",
    includedAccountIds: new Set(["demo"]),
  },
  dayKey: (trade) => trade.date,
});

// ---- the shared data truth -------------------------------------------------
test("a commission-only fill is costed: any recorded figure is a recorded cost", () => {
  assert.equal(hasRecordedCosts(commissionOnly), true);
  assert.equal(hasRecordedCosts(bothRecorded), true);
  assert.equal(hasRecordedCommission(commissionOnly), true, "a stated commission is a stated commission");
  assert.equal(hasRecordedCommission(bothRecorded), true);
  assert.equal(hasRecordedCommission(noCost), false, "nothing stated, nothing to keep");
  const summary = summarize([commissionOnly]);
  assert.equal(summary.eligibleLegCount, 1);
  assert.equal(summary.costCoverage.completeLegs, 1, "one recorded figure is enough");
  assert.equal(summary.costCoverage.completeDecisions, 1);
  assert.equal(unCostedLegCount([commissionOnly]), 0);
  // Reading stays commission + fees: either line alone, or both together.
  assert.equal(feeMath.netPnl(commissionOnly), 46);
  assert.equal(feeMath.netPnl(bothRecorded), 44.5);
  assert.equal(feeMath.netPnl(noCost), 50);
});

test("an imported commission-only fill is costed before its note is re-read", () => {
  // Home, the account page and the calendar read these trades straight out of
  // the import. Asking for both fields made this a "missing fees" trade.
  assert.equal(hasRecordedCosts(replayCommissionOnly), true);
  const summary = summarize([replayCommissionOnly]);
  assert.equal(summary.costCoverage.completeLegs, 1);
  assert.equal(summary.costCoverage.completeDecisions, 1);
  assert.equal(unCostedLegCount([replayCommissionOnly]), 0);
});

test("a trade with no cost at all is the only one that counts as un-costed", () => {
  assert.equal(hasRecordedCosts(noCost), false);
  assert.equal(hasRecordedCosts(bothRecorded), true);
  const summary = summarize([noCost]);
  assert.equal(summary.eligibleLegCount, 1);
  assert.equal(summary.costCoverage.completeLegs, 0);
  assert.equal(summary.costCoverage.completeDecisions, 0);
  assert.equal(unCostedLegCount([noCost, commissionOnly]), 1, "only the empty leg is counted");
});

test("the count sentence is generated, singular and plural", () => {
  assert.equal(noCostRecordedNote(1), "No cost recorded on 1 trade leg.");
  assert.equal(noCostRecordedNote(3), "No cost recorded on 3 trade legs.");
  assert.doesNotMatch(noCostRecordedNote(2), /commission|fees/i);
});

// ---- the trade page --------------------------------------------------------
function renderDetail(trade, pluginOverrides = {}, onSave = null) {
  const host = window.document.querySelector(".host");
  host.replaceChildren();
  const plugin = {
    settings: { timeZone: "UTC", dateFormat: "YYYY-MM-DD", propAccounts: [], setups: [], reviewOptions: {} },
    mappedAccount: () => undefined,
    feeAdjustmentsFor: () => [],
    loadTradesExpanded: async () => [trade],
    loadTrades: async () => [trade],
    knownSetups: async () => [],
    app: { vault: { getAbstractFileByPath: () => null } },
    getTradesFolder: () => "trades",
    getAttachmentsFolder: () => "attachments",
    ...pluginOverrides,
  };
  const view = Object.create(detail.TradeDetailView.prototype);
  view.app = plugin.app;
  view.plugin = plugin;
  view.trade = trade;
  view.allTrades = [trade];
  view.index = 0;
  view.from = null;
  view.setupOptions = [];
  view.contentEl = host;
  view._saveTimers = {};
  view._pendingReviewWrites = new Set();
  view._reviewWriteQueue = Promise.resolve();
  view._failedReviewWrites = new Map();
  view._reviewSaveStatusNodes = new Map();
  view._pasteCleanups = [];
  view._optionalOpen = null;
  view._ownedTagPopover = null;
  view._renderedTradeId = null;
  if (onSave) view.saveFields = onSave;
  view.render();
  return view.contentEl;
}

function feeRowValue(root) {
  const row = [...root.querySelectorAll(".tj-td-flip-row")].find((element) => element.dataset.execLabel === "Fees");
  return row?.querySelector(".tj-td-flip-val")?.textContent ?? null;
}

/** Click the Fees row, type one total and commit it the way a blur does. */
async function typeFeeTotal(root, total) {
  const row = [...root.querySelectorAll(".tj-td-flip-row")].find((element) => element.dataset.execLabel === "Fees");
  assert.ok(row, "the Fees row renders");
  const target = row.querySelector(".tj-td-flip-val");
  target.dispatchEvent(new window.MouseEvent("click"));
  const input = row.querySelector("input");
  assert.ok(input, "the Fees value opens an editor");
  input.value = total;
  input.dispatchEvent(new window.Event("blur"));
  await new Promise((resolve) => setTimeout(resolve, 0));
}

/** Run one real frontmatter write and return the note text it produced. */
async function noteAfterWrite(original, fields) {
  let content = original;
  const app = { vault: { process: async (_file, fn) => { content = fn(content); } } };
  await storage.updateTradeFields(app, {}, fields);
  return content;
}

test("the trade page treats a commission-only fill as costed and shows no cost qualifier", async () => {
  const saved = [];
  const costed = { ...commissionOnly, id: "commission-edit" };
  const root = renderDetail(costed, {}, async (fields) => { saved.push(fields); });
  assert.equal(root.querySelector(".tj-td-hero-warn"), null, "no warning on a costed trade");
  assert.equal(root.querySelector(".tj-td-hero-k-caveat"), null, "no cost qualifier on the Net label");
  assert.equal(root.querySelector(".tj-td-hero-k-caveat-slot"), null, "no reserved qualifier slot");
  const netLabel = [...root.querySelectorAll(".tj-td-hero-metric")]
    .find((element) => element.querySelector(".tj-td-hero-k")?.textContent.startsWith("Net P&L"))
    ?.querySelector(".tj-td-hero-k");
  assert.ok(netLabel, "the costed Net label renders");
  assert.equal(netLabel.textContent, "Net P&L", "the Net label is the plain label on every trade");
  assert.equal(netLabel.children.length, 0, "nothing rides the label line");
  assert.doesNotMatch(stylesheet, /\.tj-td-hero-k-caveat/, "the qualifier's style is gone too");
  assert.equal(feeRowValue(root), "$4.00", "the recorded commission is the cost");
  assert.doesNotMatch(root.textContent ?? "", /best case|floor|missing fees|incomplete/i);

  // Editing the one row keeps the commission the note already states and puts
  // the remainder in fees, so the total stays exactly what was typed.
  await typeFeeTotal(root, "9.5");
  assert.deepEqual(saved, [{ fees: "5.5", commission: "4" }], "the recorded commission stays and the remainder is fees");
  assert.equal(feeRowValue(root), "$9.50", "the row shows the one total it now carries");

  const note = "---\ntype: trade\nsymbol: ES\ncommission: \"4\"\n---\nBody.\n";
  const written = await noteAfterWrite(note, saved[0]);
  assert.match(written, /^commission: "4"$/m, "the stated commission is unchanged");
  assert.match(written, /^fees: "5\.5"$/m, "fees takes the rest of the one total");
});

// The summary bar is a fixed two-line strip. A trade with no costs once added a
// full-width warning row (`flex-basis: 100%`) under the numbers, so the bar grew
// taller and the figures sat lower than on every other trade. The strip's direct
// children are now the same metrics in both cases; the only visible traces of an
// un-costed trade are the Fees row's dash and the plain sentence in the Net tip.
test("an un-costed trade keeps the same two-line summary strip and says so quietly", async () => {
  const shape = (node) => [...node.children].map((child) => ({
    cls: child.className,
    lines: [...child.children].map((part) => part.className),
  }));
  const costedStrip = renderDetail(bothRecorded).querySelector(".tj-td-hero-metrics");
  assert.ok(costedStrip, "the costed strip renders");
  const costedShape = shape(costedStrip);
  const costedNetLabel = [...costedStrip.querySelectorAll(".tj-td-hero-metric")]
    .find((element) => element.querySelector(".tj-td-hero-k")?.textContent.startsWith("Net P&L"))
    ?.querySelector(".tj-td-hero-k");
  assert.ok(costedNetLabel, "the costed Net label renders");

  const saved = [];
  const empty = { ...noCost, id: "no-cost-strip" };
  const root = renderDetail(empty, {}, async (fields) => { saved.push(fields); });
  const strip = root.querySelector(".tj-td-hero-metrics");
  assert.ok(strip, "the un-costed strip renders");
  assert.deepEqual(shape(strip), costedShape, "the strip has the same rows as a costed trade");
  assert.equal(strip.children.length, 3, "Net, max points and hold time: three metrics and no extra row");
  assert.ok(
    [...strip.children].every((child) => child.classList.contains("tj-td-hero-metric")),
    "nothing spans the strip as a full-width line",
  );
  assert.equal(root.querySelector(".tj-td-hero-warn"), null, "the cost note is not a row in the bar");

  const netMetric = [...strip.querySelectorAll(".tj-td-hero-metric")]
    .find((element) => element.querySelector(".tj-td-hero-k")?.textContent.startsWith("Net P&L"));
  assert.ok(netMetric, "the Net metric renders");
  const label = netMetric.querySelector(".tj-td-hero-k");
  assert.equal(label.textContent, "Net P&L", "the un-costed Net label is the plain label");
  assert.equal(label.querySelector(".tj-td-hero-k-caveat"), null, "nothing rides the label line");
  assert.equal(label.querySelector(".tj-td-hero-k-caveat-slot"), null, "no hidden qualifier slot either");
  assert.equal(netMetric.children.length, 2, "the metric still has only its label and value lines");
  assert.equal(label.textContent, costedNetLabel.textContent, "both Net label lines are identical");

  assert.doesNotMatch(root.textContent ?? "", /best case|floor/i, "no qualifier on the net");
  assert.doesNotMatch(root.textContent ?? "", /commission is recorded/i);
  assert.equal(feeRowValue(root), "—", "a parser default is not a recorded zero");

  netMetric.dispatchEvent(new window.Event("focus"));
  assert.match(
    window.document.body.textContent ?? "",
    /No costs are recorded for this trade\./,
    "the Net tooltip says plainly that no costs are recorded",
  );
  assert.doesNotMatch(window.document.body.textContent ?? "", /best case/i);

  // Typing one total into the Fees row of a note that states no commission
  // writes `fees` alone. A `commission: 0` would be a figure the trader never
  // typed, and it would travel into every later read of the note.
  await typeFeeTotal(root, "9.5");
  assert.deepEqual(saved, [{ fees: "9.5" }], "the row writes exactly the total, into fees only");
  assert.equal(Object.prototype.hasOwnProperty.call(saved[0], "commission"), false, "no commission key is written");
  assert.deepEqual(empty.costCoverage, { commission: false, fees: true }, "the view now knows the cost is recorded");
  assert.equal(feeRowValue(root), "$9.50", "the row shows the total immediately");

  const note = "---\ntype: trade\nsymbol: ES\n---\nThe note body stays.\n";
  const written = await noteAfterWrite(note, saved[0]);
  assert.match(written, /^fees: "9\.5"$/m, "the note carries the typed total in fees");
  assert.doesNotMatch(written, /^commission:/m, "the note gains no commission line");
  assert.match(written, /The note body stays\./, "the rest of the note is untouched");
});

test("an un-costed trade keeps its allocated correction and never prints $0.00", () => {
  // A trade with nothing on the note can still carry a slice of an account's
  // balance correction. That slice is a real figure on this trade, so the dash
  // alone would hide it — and the tip must not turn the parser's zero into
  // "$0.00 the platform reported".
  const account = { id: "demo-1", name: "Demo", type: "demo" };
  const allocatedTrade = { ...noCost, id: "no-cost-allocated" };
  const adjustment = {
    id: "adj-1",
    accountId: account.id,
    date: "2026-11-13",
    amount: 12.34,
    allocations: [{ key: "k:no-cost-allocated", date: "2026-11-13", amount: 12.34 }],
  };
  const root = renderDetail(allocatedTrade, {
    mappedAccount: (label) => (label === account.name ? account : undefined),
    feeAdjustmentsFor: (id) => (id === account.id ? [adjustment] : []),
  });
  assert.equal(feeRowValue(root), "— · $12.34 corrected", "the trade's own allocated share stays on the row");

  const feesRow = [...root.querySelectorAll(".tj-td-flip-row")]
    .find((element) => element.dataset.execLabel === "Fees");
  assert.ok(feesRow, "the Fees row is rendered");
  assert.doesNotMatch(feesRow.textContent ?? "", /\$0\.00/, "a parser default is never shown as a figure");
  const feesValue = feesRow.querySelector(".tj-td-flip-val");
  assert.ok(feesValue, "the Fees value is rendered");
  feesValue.dispatchEvent(new window.Event("focus"));
  const tip = window.document.body.textContent ?? "";
  assert.match(tip, /No cost is recorded for this trade/);
  assert.match(tip, /\$12\.34/, "the tip names the allocated share");
  assert.doesNotMatch(tip, /\$0\.00 the platform reported/, "no false zero in the tip");
});

// ---- Home, the account page and the calendar -------------------------------
test("Home's warning is silent for a commission-only fill and counts only an empty one", async () => {
  const HomeView = await loadAnalyticsView();
  const home = new HomeView({ app: {} }, syntheticAnalyticsPlugin());
  assert.equal(home.costCoverageWarning(summarize([commissionOnly])), "");
  assert.equal(home.costCoverageWarning(summarize([replayCommissionOnly])), "");
  const empty = home.costCoverageWarning(summarize([noCost]));
  assert.match(empty, /No cost recorded on 1 trade leg\./);
  assert.doesNotMatch(empty, /commission missing|fees missing/i);
});

test("the calendar reads the same truth: costed on commission alone, counted when empty", () => {
  const host = window.document.createElement("div");
  window.document.body.append(host);
  const options = { summarize, onDayClick: () => {}, initialMonth: "2026-11-01", dateFormat: "YYYY-MM-DD" };
  const costed = new PerformanceCalendarWidget(host, [commissionOnly], options);
  assert.equal(costed.netCoverageNote, " Costs are recorded for these eligible legs.");
  const imported = new PerformanceCalendarWidget(host, [replayCommissionOnly], options);
  assert.equal(imported.netCoverageNote, " Costs are recorded for these eligible legs.");
  const empty = new PerformanceCalendarWidget(host, [noCost], options);
  assert.match(empty.netCoverageNote, /No cost recorded on 1 trade leg\./);
  assert.doesNotMatch(empty.netCoverageNote, /commission missing|fees missing/i);
  host.remove();
});

test("the account page count is the same predicate, so commission alone is not a gap", () => {
  // The account page and the accounts list render their note from this count
  // over the scoped legs; it must agree with Home and the calendar.
  assert.equal(unCostedLegCount([commissionOnly, bothRecorded, replayCommissionOnly]), 0);
  assert.equal(unCostedLegCount([commissionOnly, noCost, noCost]), 2);
  assert.equal(` ${noCostRecordedNote(2)}`, " No cost recorded on 2 trade legs.");
});

// ---- the import receipt ----------------------------------------------------
test("the import receipt treats a commission-only Replay fill as costed and confirms the write", async () => {
  const scratch = mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), "tradebook-one-cost-"));
  const bundlePath = path.join(scratch, "import-ui.cjs");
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
              constructor(app) { this.app = app; this.modalEl = document.createElement('div'); this.contentEl = this.modalEl; window.activeImportModal = this; }
              open() { document.body.append(this.modalEl); this.onOpen?.(); }
              close() { this.onClose?.(); this.modalEl.remove(); }
            }
            export class Notice {} export class TFile {} export class TFolder {} export class App {}
            export class ItemView {} export class View {} export class Component {} export class Setting {}
            export class Menu {} export class Plugin {} export class PluginSettingTab {}
            export class MarkdownView {} export class FuzzySuggestModal {} export class SuggestModal {}
            export const setIcon = (el, name) => { el.dataset.icon = name; };
            export const normalizePath = (value) => value;
            export const debounce = (fn) => fn;
            export const requestUrl = async () => ({ json: {} });
            export const MarkdownRenderer = {}; export const Platform = { isDesktop: true, isMobile: false };
          `,
        }));
      },
    }],
  });
  const { openImportCsvModal } = createRequire(bundlePath)(bundlePath);
  const account = { id: "demo-1", name: "Replay sandbox", type: "demo", firmId: "", programId: "", size: 0 };
  const saved = [];
  const plugin = {
    app: {},
    settings: { importZone: "America/Chicago", timeZone: "UTC", propAccounts: [account], defaultRiskBySymbol: {} },
    async knownSetups() { return []; },
    getAccountRules() { return []; },
    async saveSettings() {},
    mappedAccount: (label) => label === account.name ? account : null,
    async loadTradesExpanded() { return saved.map((trade) => ({ ...trade })); },
    async storeReplayTrades(trades) {
      const paths = trades.map((trade, i) => `synthetic-${saved.length + i}.md`);
      // The real writer keeps Replay's proven zeros as present fields.
      saved.push(...trades.map((trade, i) => ({ ...trade, id: paths[i], costCoverage: { commission: Number.isFinite(trade.commission), fees: Number.isFinite(trade.fees) } })));
      return { paths, failed: false };
    },
    async readReplayNotes(paths) { return saved.filter((trade) => paths.includes(trade.id)); },
    async openAccounts() {},
  };

  window.document.body.replaceChildren();
  openImportCsvModal(plugin);
  const headers = ["Trade number", "Type", "Date and time", "Signal", "Price USD", "Size (qty)", "Net PnL USD", "Commission USD"];
  const csv = [
    headers.join(","),
    ["1", "Entry long", "2026-11-12 09:30:00", "Market", "5000", "1", "0", "2.50"].join(","),
    ["1", "Exit long", "2026-11-12 09:31:00", "Bracket Take Profit", "5001", "1", "46", "1.50"].join(","),
  ].join("\n");
  const input = window.document.querySelector(".tj-dropzone input[type=file]");
  assert.ok(input, "the import file chooser is present");
  Object.defineProperty(input, "files", { configurable: true, value: [{ name: "Replay_Trading_CME_MINI_ES1!_2026-11-12_d3cea.csv", text: async () => csv }] });
  input.dispatchEvent(new window.Event("change", { bubbles: true }));

  const waitFor = async (predicate) => {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (predicate()) return true;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return false;
  };
  const previewed = await waitFor(() => window.document.body.textContent.includes("Simulated · TradingView Replay"));
  assert.equal(previewed, true, "the Replay preview renders");

  const costLine = window.document.querySelector(".tj-import-costs")?.textContent ?? "";
  assert.match(costLine, /commission is recorded/i, "the receipt says the commission is recorded");
  assert.doesNotMatch(costLine, /costs are not recorded|missing fees/i);

  const mapButton = window.document.querySelector(".tj-import-mapdd .tj-mg-dd-btn");
  mapButton.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  const destination = [...window.document.querySelectorAll(".tj-mg-dd-item")].find((item) => item.dataset.ddValue === account.id);
  destination.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  const ready = await waitFor(() => {
    const button = window.document.querySelector(".tj-import-actions .is-primary");
    return !!button && !button.disabled && button.textContent.includes("Import 1 trade");
  });
  assert.equal(ready, true, "a commission-only fill is importable");
  window.document.querySelector(".tj-import-actions .is-primary").click();
  const complete = await waitFor(() => window.document.body.textContent.includes("Import complete"));
  assert.equal(complete, true, "the receipt confirms the write instead of calling it un-costed");
  assert.equal(saved.length, 1);
  assert.equal(saved[0].commission, 4);
  assert.equal(saved[0].fees, 0);
});
