import assert from "node:assert/strict";
import { test } from "node:test";
import Module from "node:module";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { JSDOM } from "jsdom";
import { installElementHelpers, loadAnalyticsView } from "./support/analytics-view-host.mjs";

/**
 * The privacy toggle in the sidebar footer.
 *
 * The requirement is behavioural, not a source contract: pressing the button
 * must flip the one setting, persist it, refresh every open view (so Home masks
 * its dollars), and leave the button itself in the matching state. Flipping the
 * setting from somewhere else — Settings → Look — must repaint the same button.
 *
 * The sidebar and Home are compiled from the real sources and share one plugin
 * object, exactly as they do at runtime. `setIcon` records the glyph name in
 * `data-icon`, so the test can tell an open eye from a crossed one.
 */

const dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });
const win = dom.window;
Object.assign(globalThis, {
  document: win.document,
  window: win,
  HTMLElement: win.HTMLElement,
  SVGElement: win.SVGElement,
});
installElementHelpers(win);
const proto = win.HTMLElement.prototype;
proto.removeClass = function (...names) { this.classList.remove(...names); };
proto.hasClass = function (name) { return this.classList.contains(name); };
proto.setCssStyles = function (styles) { Object.assign(this.style, styles); };
proto.setCssProps = function (styles) { for (const [k, v] of Object.entries(styles)) this.style.setProperty(k, v); };
win.SVGElement.prototype.setCssStyles = function (styles) { Object.assign(this.style, styles); };
win.SVGElement.prototype.setCssProps = function (styles) { for (const [k, v] of Object.entries(styles)) this.style.setProperty(k, v); };
win.SVGElement.prototype.addClass = function (...names) { this.classList.add(...names); };
// jsdom has no canvas; the privacy helper treats a null context as "cannot
// measure" and keeps its font-relative reservation. Returning null directly
// avoids jsdom's "Not implemented" error line in the test output.
win.HTMLCanvasElement.prototype.getContext = () => null;
globalThis.createEl = (tag) => document.createElement(tag);
globalThis.createDiv = (o = {}) => {
  const el = document.createElement("div");
  if (o.cls) el.className = o.cls;
  if (o.text !== undefined) el.textContent = o.text;
  return el;
};

async function loadSidebarView() {
  const entry = fileURLToPath(new URL("../src/views/sidebarView.ts", import.meta.url));
  const result = await build({
    entryPoints: [entry], bundle: true, write: false, platform: "node", format: "cjs",
    external: ["obsidian"], loader: { ".png": "dataurl" },
  });
  class ItemView {
    constructor(leaf) {
      this.leaf = leaf;
      this.app = leaf?.app ?? {};
      this.contentEl = document.createElement("div");
    }
  }
  class Modal {}
  class Notice {}
  class TFile {}
  const obsidian = {
    ItemView, Modal, Notice, TFile,
    setIcon(el, name) { el.dataset.icon = name; },
    Platform: { isDesktop: true, isMobile: false },
  };
  const compiled = new Module(entry);
  compiled.filename = entry;
  compiled.paths = Module._nodeModulePaths(dirname(entry));
  const requireOriginal = compiled.require.bind(compiled);
  compiled.require = (id) => (id === "obsidian" ? obsidian : requireOriginal(id));
  compiled._compile(result.outputFiles[0].text, entry);
  return compiled.exports.TradebookSidebarView;
}

const HomeView = await loadAnalyticsView();
const TradebookSidebarView = await loadSidebarView();

const MASK = "\u2022\u2022\u2022\u2022";

const trade = (over = {}) => ({
  id: `p/${Math.random().toString(36).slice(2)}.md`,
  symbol: "MES", direction: "long", quantity: 4,
  entryPrice: 100, exitPrice: 112.5, stopLoss: 95,
  pnl: 250, pnlPoints: 12.5, date: "2026-11-02",
  entryTime: "10:00:00", exitTime: "10:30:00",
  account: "Alpha", accountType: "funded", commission: 1.25, fees: 0.5,
  setup: "Breakout", mistake: "", psychology_tags: [], rating: 4,
  origin: "manual", dataSource: "manual", ...over,
});
const trades = () => [trade(), trade({ id: "p/2.md", pnl: -80, pnlPoints: -4, date: "2026-11-03" })];

function mount(cls) {
  const el = document.createElement("div");
  el.className = cls;
  document.body.append(el);
  return el;
}

function makePlugin() {
  const events = { saves: 0, reloads: 0, persisted: null, order: [] };
  const homeBody = document.createElement("div");
  document.body.append(homeBody);
  const plugin = {
    app: { workspace: {}, setting: { open() {}, openTabById() {} } },
    settings: {
      timeZone: "UTC", dateFormat: "YYYY-MM-DD", weekStart: "monday",
      privacyMode: false, animations: false,
      propAccounts: [{ id: "a1", name: "Alpha", type: "funded", size: 50000, rules: {} }],
      sidebar: { hidden: [], pinned: [], order: [] },
      setups: ["Breakout"], reviewOptions: { psychology: [], mistakes: [] },
      excludeDemosFromPortfolio: false, includeCopiesInPortfolioAnalytics: false,
    },
    events,
    homeBody,
    home: null,
    sidebar: null,
    loadTradesExpanded: async () => trades(),
    isArchivedTrade: () => false,
    saveSettings: async () => {
      events.saves++;
      events.order.push("save");
      // What the vault would have written: the whole settings object, as JSON.
      events.persisted = JSON.stringify(plugin.settings);
    },
    reloadAllViews: async () => {
      events.reloads++;
      events.order.push("reload");
      // The open Home repaints from the shared setting, the way WidgetGridView
      // redraws a metric body during reloadAllViews.
      homeBody.empty();
      plugin.home.renderMetricBody(homeBody, trades(), "m.netpnl");
      await plugin.sidebar.refresh();
    },
    // Destinations the menu rows can call; none are exercised here.
    openHome() {}, openTradeLog() {}, openSetups() {}, openAccounts() {},
    openAddPanel() {}, ensurePrintQueueLeaf() {}, openImport() {},
    openAccountDashboard() {}, openTradeLogForDay() {}, openTradeDetail() {},
    openTradeLogView() {},
    mappedAccount: () => null,
    resolveAccountType: () => "funded",
    displayAccount: (name) => name,
    knownSetups: async () => ["Breakout"],
  };
  return plugin;
}

function makeViews() {
  const plugin = makePlugin();
  const home = new HomeView({ app: {} }, plugin);
  home._accountIds = [];
  home._accountTypes = [];
  home._finCache = new WeakMap();
  plugin.home = home;

  const sidebar = new TradebookSidebarView({ app: plugin.app }, plugin);
  sidebar.contentEl = mount("tj-nav-sidebar");
  plugin.sidebar = sidebar;
  sidebar.render();
  // Home is already open before the first click; its money metric is on screen.
  home.renderMetricBody(plugin.homeBody, trades(), "m.netpnl");
  return { plugin, home, sidebar };
}

const privacyButton = (sidebar) => sidebar.contentEl.querySelector(".tj-nav-privacy");

const snapshot = (sidebar) => {
  const btn = privacyButton(sidebar);
  return {
    icon: btn?.dataset.icon,
    label: btn?.getAttribute("aria-label"),
    pressed: btn?.getAttribute("aria-pressed"),
    on: btn?.classList.contains("is-on") === true,
  };
};

async function waitFor(predicate, label) {
  for (let i = 0; i < 200; i++) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail(`timed out waiting for ${label}`);
}

const homeValue = (plugin) => plugin.homeBody.querySelector(".tj-metric-value");

test("the footer holds one control: a native button that starts off, on an open eye", () => {
  const { sidebar } = makeViews();
  const footer = sidebar.contentEl.querySelector(".tj-nav-footer");
  assert.ok(footer, "the sidebar renders a footer strip");
  assert.equal(footer.children.length, 1, "the strip holds the toggle and nothing else");
  assert.equal(footer.querySelectorAll("button").length, 1, "the one child is a button");

  const btn = privacyButton(sidebar);
  assert.ok(btn, "the privacy button rendered");
  assert.equal(btn.tagName, "BUTTON", "a native button, so Enter and Space both activate it");
  assert.equal(btn.getAttribute("type"), "button", "it is not a form submit");
  assert.equal(btn.tabIndex >= 0 || !btn.hasAttribute("tabindex"), true, "a button is tabbable by default");
  assert.deepEqual(snapshot(sidebar), {
    icon: "eye",
    label: "Privacy mode: off",
    pressed: "false",
    on: false,
  });
});

test("click: the setting flips, is persisted, Home masks, and the button says on; click again reverses", async () => {
  const { plugin, sidebar } = makeViews();
  assert.match(homeValue(plugin)?.textContent ?? "", /\$/, "Home shows a real dollar before the click");

  privacyButton(sidebar).click();
  // The glyph flips in the same tick, before either await resolves.
  const immediate = privacyButton(sidebar);
  assert.equal(immediate.dataset.icon, "eye-off", "the icon flips at once");
  assert.equal(immediate.getAttribute("aria-pressed"), "true", "the pressed state flips at once");
  await waitFor(
    () => plugin.settings.privacyMode === true && plugin.events.reloads === 1 && privacyButton(sidebar)?.getAttribute("aria-pressed") === "true",
    "the first click to save, reload and repaint"
  );
  assert.deepEqual(plugin.events.order, ["save", "reload"], "save first, then reload — the order Settings uses");
  assert.equal(plugin.events.saves, 1, "saveSettings was called once");
  assert.equal(JSON.parse(plugin.events.persisted).privacyMode, true, "the persisted settings carry privacyMode: true");
  assert.deepEqual(snapshot(sidebar), {
    icon: "eye-off",
    label: "Privacy mode: on",
    pressed: "true",
    on: true,
  });
  assert.equal(homeValue(plugin).textContent.trim(), MASK, "the open Home now shows the money mask");

  privacyButton(sidebar).click();
  await waitFor(
    () => plugin.settings.privacyMode === false && plugin.events.reloads === 2 && privacyButton(sidebar)?.getAttribute("aria-pressed") === "false",
    "the second click to save, reload and repaint"
  );
  assert.equal(plugin.events.saves, 2, "saveSettings was called again");
  assert.equal(JSON.parse(plugin.events.persisted).privacyMode, false, "the persisted settings carry privacyMode: false");
  assert.deepEqual(snapshot(sidebar), {
    icon: "eye",
    label: "Privacy mode: off",
    pressed: "false",
    on: false,
  });
  assert.match(homeValue(plugin).textContent, /\$/, "Home shows the real dollar again");
  assert.ok(!homeValue(plugin).textContent.includes(MASK), "the mask is gone");
});

test("a flip outside the button (Settings → Look) repaints the same control", async () => {
  const { plugin, sidebar } = makeViews();

  // Exactly what the Settings toggle does: write the setting, save, reload.
  plugin.settings.privacyMode = true;
  await plugin.saveSettings();
  await plugin.reloadAllViews();
  assert.deepEqual(snapshot(sidebar), {
    icon: "eye-off",
    label: "Privacy mode: on",
    pressed: "true",
    on: true,
  }, "the button follows the setting it does not own");

  plugin.settings.privacyMode = false;
  await plugin.saveSettings();
  await plugin.reloadAllViews();
  assert.deepEqual(snapshot(sidebar), {
    icon: "eye",
    label: "Privacy mode: off",
    pressed: "false",
    on: false,
  });
});
