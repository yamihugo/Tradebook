import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { build } from "esbuild";
import { JSDOM } from "jsdom";
import path from "node:path";

/**
 * The accordion shell's contract (spec D1, D2, D3).
 *
 * Six cards, every card closed on entry, exactly one open at a time, the open
 * card centred in the pane (or top-aligned when it is taller than the pane),
 * real `<button>` headers with the ARIA and keyboard wiring an accordion needs,
 * and a reduced-motion path that moves scroll synchronously.
 *
 * The geometry is synthetic: jsdom has no layout, so the scroller's height and
 * the card's measured height are defined for the test. That is the same seam
 * the settings view already uses — a plugin-shaped object, mounted in jsdom.
 */

const root = path.resolve(import.meta.dirname, "..");
const css = readFileSync(path.join(root, "styles.css"), "utf8");

const dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });
globalThis.document = dom.window.document;
globalThis.window = dom.window;
globalThis.HTMLElement = dom.window.HTMLElement;
globalThis.KeyboardEvent = dom.window.KeyboardEvent;
const proto = dom.window.HTMLElement.prototype;
proto.createEl = function (tag, opts = {}) {
  const el = this.ownerDocument.createElement(tag);
  if (opts.cls) el.className = opts.cls;
  if (opts.text !== undefined) el.textContent = opts.text;
  for (const [key, value] of Object.entries(opts.attr ?? {})) {
    if (value === true) el.setAttribute(key, "");
    else if (value !== false && value !== undefined && value !== null) el.setAttribute(key, String(value));
  }
  this.appendChild(el);
  return el;
};
proto.createDiv = function (opts = {}) { return this.createEl("div", opts); };
proto.createSpan = function (opts = {}) { return this.createEl("span", opts); };
proto.empty = function () { this.replaceChildren(); };
proto.addClass = function (name) { this.classList.add(name); };
proto.toggleClass = function (name, force) { this.classList.toggle(name, force); };
proto.setAttr = function (name, value) { this.setAttribute(name, value); };
proto.setText = function (text) { this.textContent = text; };
proto.hasClass = function (name) { return this.classList.contains(name); };
proto.setCssStyles = function () {};

const settingStub = `
export class Setting {
  constructor(container) {
    this.settingEl = document.createElement("div");
    this.settingEl.className = "setting-item";
    this.nameEl = document.createElement("div");
    this.nameEl.className = "setting-item-name";
    this.descEl = document.createElement("div");
    this.descEl.className = "setting-item-description";
    this.controlEl = document.createElement("div");
    this.controlEl.className = "setting-item-control";
    this.settingEl.append(this.nameEl, this.descEl, this.controlEl);
    container.appendChild(this.settingEl);
  }
  setName(text) { this.nameEl.textContent = text; return this; }
  setDesc(text) { this.descEl.textContent = text; return this; }
  setHeading() { return this; }
  addText(cb) {
    const input = document.createElement("input");
    this.controlEl.appendChild(input);
    cb({ inputEl: input, setPlaceholder() { return this; }, setValue(v) { input.value = v; return this; }, onChange() { return this; } });
    return this;
  }
  addToggle(cb) {
    const input = document.createElement("input");
    input.type = "checkbox";
    this.controlEl.appendChild(input);
    cb({ setValue(v) { input.checked = !!v; return this; }, onChange() { return this; } });
    return this;
  }
  addButton(cb) {
    const el = document.createElement("button");
    const api = {
      setButtonText(text) { el.textContent = text; return api; },
      setDisabled(value) { el.disabled = value; return api; },
      setWarning() { return api; },
      setCta() { return api; },
      onClick(fn) { el.addEventListener("click", () => void fn()); return api; },
    };
    cb(api);
    this.controlEl.appendChild(el);
    return this;
  }
}
`;

const stubs = {
  "./tz": "export const TIMEZONE_OPTIONS = []; export const detectSystemZone = () => 'UTC';",
  "./lib/brandIcons": "export const BRAND_MARKS = {}; export const appendBrandMark = () => {};",
  "./views/renamePreview": "export const openRenamePreview = async () => {};",
  "./views/backupRestore": "export const openBackupSummary = () => {};",
  "./views/settingsRestore": "export const openSettingsRestore = () => {};",
  "./views/snapshotRestore": "export const openSnapshots = () => {};",
  "./lib/diagnostics": "export const buildDiagnostics = async () => '';",
  "./lib/backup": "export const summariseBackup = () => ({ ok: true });",
  "./lib/numeric": "export const freeNumeric = () => {};",
  "./lib/dropdown": "export const mountDropdown = () => {};",
  "./lib/tags": "export const MISTAKE_GROUPS = []; export const PSYCHOLOGY_TAGS = []; export const libraryFor = () => []; export const reviewOptions = () => [];",
  "./futures": "export const CORE_INSTRUMENTS = []; export const CORE_SYMBOLS = []; export const contractLabel = () => ''; export const futuresSpec = () => ({ pointValue: 1 }); export const DEFAULT_ACCOUNT_RULES = [];",
  "./lib/accountTypes": "export const typeColor = () => ''; export const typeLabel = () => '';",
};
for (const [specifier, source] of Object.entries({ ...stubs })) {
  if (specifier.startsWith("./")) stubs[`../${specifier.slice(2)}`] = source;
}

const result = await build({
  entryPoints: [path.join(root, "src/settings.ts")],
  bundle: true,
  format: "esm",
  platform: "browser",
  loader: { ".png": "dataurl" },
  write: false,
  plugins: [{
    name: "settings-accordion-host",
    setup(build) {
      build.onResolve({ filter: /.*/ }, (args) => {
        if (args.path === "obsidian") return { path: "obsidian", namespace: "accordion" };
        if (stubs[args.path]) return { path: args.path, namespace: "accordion" };
        return null;
      });
      build.onLoad({ filter: /.*/, namespace: "accordion" }, (args) => ({
        contents: args.path === "obsidian"
          ? `
            export class App {}
            export class Modal {
              constructor(app) { this.app = app; this.contentEl = document.createElement('div'); this.titleEl = document.createElement('div'); this.contentEl.appendChild(this.titleEl); }
              open() { document.body.appendChild(this.contentEl); this.onOpen && this.onOpen(); }
              close() { this.onClose && this.onClose(); this.contentEl.remove(); }
            }
            export class Notice { constructor() {} }
            export class PluginSettingTab { constructor(app, plugin) { this.app = app; this.plugin = plugin; this.containerEl = document.createElement('div'); } }
            ${settingStub}
            export const setIcon = () => {};
          `
          : stubs[args.path],
        loader: "js",
      }));
    },
  }],
});
const output = result.outputFiles.find((file) => file.path.endsWith("settings.js")) ?? result.outputFiles[0];
const { SettingsTab } = await import(`data:text/javascript;base64,${Buffer.from(output.text).toString("base64")}`);

function plugin() {
  return {
    manifest: { version: "1.1.3" },
    settings: {
      journalName: "Alex",
      currency: "$",
      dateFormat: "YYYY-MM-DD",
      use24HourTime: false,
      showSeconds: false,
      weekStart: "monday",
      tradesFolder: "Tradebook",
      timeZone: "UTC",
      importZone: "",
      openHomeOnStartup: false,
      tabBehavior: "replace",
      defaultPeriod: "all",
      animations: true,
      privacyMode: false,
      showWeekends: false,
      defaultSymbol: "",
      defaultRisk: 200,
      reentryWindowMinutes: 15,
      defaultRiskBySymbol: {},
      accountMappings: {},
      accountRules: [],
      propAccounts: [],
      reviewOptions: {},
      lastSnapshotSummary: "",
      snapshotCadence: "daily",
    },
    saveSettings: async () => {},
    reloadAllViews: async () => {},
    restoreHomeFoundation: () => {},
    loadTrades: async () => [],
    getAccountRules: () => [],
    mappedAccount: () => null,
    resolveAccountType: () => "unknown",
    getBackupFolder: () => "Tradebook/_tradebook/backups",
    runSnapshotNow: async () => {},
    exportEverything: async () => ({ bytes: 1024, path: "x", pruned: [], counts: { trades: 0 } }),
    writeDiagnostics: async () => ({ path: "x" }),
    clearTradeCache: () => {},
    app: { vault: { adapter: { list: async () => ({ files: [] }), stat: async () => ({ size: 0 }) } } },
  };
}

const rect = (top, height = 40) => ({
  top,
  bottom: top + height,
  left: 0,
  right: 700,
  width: 700,
  height,
  x: 0,
  y: top,
  toJSON: () => ({}),
});

/**
 * Mount the tab inside a synthetic scroller. jsdom does not lay anything out,
 * so the pane's height and scroll range are declared here; the card's own
 * measurements are declared per test with `setCardGeometry`.
 */
function mount({ reducedMotion = true, paneHeight = 760, scrollHeight = 2000 } = {}) {
  dom.window.matchMedia = (query) => ({
    matches: reducedMotion && query.includes("prefers-reduced-motion"),
    media: query,
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() { return false; },
  });

  dom.window.document.body.replaceChildren();
  const pane = dom.window.document.createElement("div");
  pane.className = "vertical-tab-content";
  pane.style.overflowY = "auto";
  Object.defineProperty(pane, "clientHeight", { configurable: true, value: paneHeight });
  Object.defineProperty(pane, "scrollHeight", { configurable: true, value: scrollHeight });
  let scrollTop = 0;
  Object.defineProperty(pane, "scrollTop", {
    configurable: true,
    get: () => scrollTop,
    set: (value) => { scrollTop = value; },
  });
  pane.getBoundingClientRect = () => rect(0, paneHeight);
  dom.window.document.body.appendChild(pane);

  const tab = new SettingsTab({}, plugin());
  pane.appendChild(tab.containerEl);
  tab.display();
  return { tab, pane };
}

const card = (tab, id) => tab.containerEl.querySelector(`[data-card="${id}"]`);
const header = (tab, id) => card(tab, id).querySelector(".tj-set-acc-head");

function setCardGeometry(item, { top, headerHeight = 54, innerHeight = 300, currentHeight = 54 }) {
  const head = item.querySelector(".tj-set-acc-head");
  const inner = item.querySelector(".tj-set-acc-inner");
  Object.defineProperty(head, "offsetHeight", { configurable: true, value: headerHeight });
  Object.defineProperty(inner, "scrollHeight", { configurable: true, value: innerHeight });
  Object.defineProperty(item, "offsetHeight", { configurable: true, value: currentHeight });
  item.getBoundingClientRect = () => rect(top);
}

// ---------------------------------------------------------------------------
// Closed on entry
// ---------------------------------------------------------------------------

test("all six cards are closed on mount, and each header carries its value", () => {
  const { tab } = mount();
  const items = [...tab.containerEl.querySelectorAll(".tj-set-acc-item")];
  assert.equal(items.length, 6, "six cards, one per section");
  assert.deepEqual(
    items.map((item) => item.querySelector(".tj-set-acc-name").textContent),
    ["You", "Your journal", "New trades", "Look", "Copies", "Advanced"],
  );
  assert.equal(tab.containerEl.querySelectorAll(".tj-set-acc-item.is-open").length, 0, "zero cards expanded");
  for (const item of items) {
    assert.equal(item.querySelector(".tj-set-acc-head").getAttribute("aria-expanded"), "false");
    assert.equal(item.querySelector(".tj-set-acc-panel").hasAttribute("inert"), true, "closed bodies stay out of the tab order");
  }
  assert.equal(header(tab, "you").querySelector(".tj-set-acc-value").textContent, "$ · 2026-12-03");
  assert.equal(header(tab, "look").querySelector(".tj-set-acc-value").textContent, "Privacy off");
  assert.equal(header(tab, "copies").querySelector(".tj-set-acc-value").textContent, "No snapshot yet.");
});

test("opening one card closes the one that was open", () => {
  const { tab } = mount();
  const you = header(tab, "you");
  const journal = header(tab, "journal");
  you.click();
  assert.equal(you.getAttribute("aria-expanded"), "true");
  assert.equal(tab.containerEl.querySelectorAll(".tj-set-acc-item.is-open").length, 1);
  journal.click();
  assert.equal(you.getAttribute("aria-expanded"), "false", "the previous card collapses");
  assert.equal(journal.getAttribute("aria-expanded"), "true");
  assert.equal(tab.containerEl.querySelectorAll(".tj-set-acc-item.is-open").length, 1, "one open at a time");
});

test("clicking the open header closes it", () => {
  const { tab } = mount();
  const you = header(tab, "you");
  you.click();
  you.click();
  assert.equal(you.getAttribute("aria-expanded"), "false");
  assert.equal(tab.containerEl.querySelectorAll(".tj-set-acc-item.is-open").length, 0);
  assert.equal(tab.containerEl.classList.contains("has-open"), false, "the tail spacer is removed with the last open card");
});

test("aria-expanded is true only for the open card, and aria-controls names its body", () => {
  const { tab } = mount();
  header(tab, "newTrades").click();
  for (const item of tab.containerEl.querySelectorAll(".tj-set-acc-item")) {
    const head = item.querySelector(".tj-set-acc-head");
    const panel = item.querySelector(".tj-set-acc-panel");
    const isOpen = item.dataset.card === "newTrades";
    assert.equal(head.getAttribute("aria-expanded"), String(isOpen), `${item.dataset.card} announces its state`);
    assert.equal(head.getAttribute("aria-controls"), panel.id, "the header names the body it controls");
    assert.equal(tab.containerEl.ownerDocument.getElementById(panel.id), panel);
    assert.equal(panel.getAttribute("role"), "region");
    assert.equal(panel.getAttribute("aria-labelledby"), head.id);
    assert.equal(panel.hasAttribute("inert"), !isOpen);
  }
});

test("headers are buttons and the arrow, Home and End keys move between them", () => {
  const { tab } = mount();
  const headers = [...tab.containerEl.querySelectorAll(".tj-set-acc-head")];
  assert.ok(headers.every((head) => head.tagName === "BUTTON" && head.getAttribute("type") === "button"));
  headers[0].focus();
  headers[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
  assert.equal(dom.window.document.activeElement, headers[1]);
  headers[1].dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true }));
  assert.equal(dom.window.document.activeElement, headers[5]);
  headers[5].dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true, cancelable: true }));
  assert.equal(dom.window.document.activeElement, headers[0]);
  headers[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true }));
  assert.equal(dom.window.document.activeElement, headers[5], "the arrows wrap around the list");
});

// ---------------------------------------------------------------------------
// Centring
// ---------------------------------------------------------------------------

test("a card shorter than the pane is centred on a synthetic 760 px pane", () => {
  const { tab, pane } = mount({ reducedMotion: true, paneHeight: 760 });
  const item = card(tab, "you");
  setCardGeometry(item, { top: 500, innerHeight: 300 });
  header(tab, "you").click();

  // Header 54 + content 300 = 354; centred means target = 500 − (760 − 354) / 2.
  assert.equal(pane.scrollTop, 297, "the final height is measured before the animation");
  const centre = 500 - pane.scrollTop + 354 / 2;
  assert.ok(Math.abs(centre - 380) <= 4, `the card's centre (${centre}) is the pane's centre (380)`);
});

test("switching cards accounts for the one that collapses above it", () => {
  const { tab, pane } = mount({ reducedMotion: true, paneHeight: 760 });
  const you = card(tab, "you");
  setCardGeometry(you, { top: 200, innerHeight: 300 });
  header(tab, "you").click();
  // In a browser the open card now measures its expanded height; mirror that.
  Object.defineProperty(you, "offsetHeight", { configurable: true, value: 354 });

  const journal = card(tab, "journal");
  setCardGeometry(journal, { top: 900, innerHeight: 300 }); // measured while You is still open
  header(tab, "journal").click();

  // Closing You removes 300 px above Journal, so its final top is 600, and the
  // target is 600 − (760 − 354) / 2.
  assert.equal(pane.scrollTop, 397);
  const finalTop = 900 - 300;
  const centre = finalTop - pane.scrollTop + 354 / 2;
  assert.ok(Math.abs(centre - 380) <= 4, `Journal's centre (${centre}) is the pane's centre (380)`);
});

test("a card taller than the pane puts its header 8 px below the top", () => {
  const { tab, pane } = mount({ reducedMotion: true, paneHeight: 760 });
  const item = card(tab, "advanced");
  setCardGeometry(item, { top: 500, innerHeight: 946 });
  header(tab, "advanced").click();

  // Header 54 + content 946 = 1000, taller than the 760 px pane: top-align.
  assert.equal(pane.scrollTop, 492);
  assert.equal(pane.scrollTop + 8, 500, "the header sits 8 px from the top of the pane");
});

test("a refresh inside the pane keeps the reader's place, with the card still open", () => {
  const { tab, pane } = mount({ reducedMotion: true });
  const item = card(tab, "you");
  setCardGeometry(item, { top: 500, innerHeight: 300 });
  header(tab, "you").click();
  assert.equal(pane.scrollTop, 297);

  // A row calls ctx.refresh(); display() empties the container, which clamps
  // scrollTop to 0 in Obsidian. The shell must put the reader back.
  tab.display();
  assert.equal(pane.scrollTop, 297, "the pane does not jump to the top");
  assert.equal(header(tab, "you").getAttribute("aria-expanded"), "true", "the open card survives the refresh");
});

test("reduced motion sets scrollTop synchronously and turns the height transition off", () => {
  const { tab, pane } = mount({ reducedMotion: true });
  const item = card(tab, "you");
  setCardGeometry(item, { top: 500, innerHeight: 300 });
  header(tab, "you").click();
  assert.equal(pane.scrollTop, 297, "no rAF: the scroll is already there when the click returns");

  const reduced = css.match(/@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\.tj-set-acc-panel \{ transition: none; \}/);
  assert.ok(reduced, "the reduced-motion rule disables the height transition");
});

// ---------------------------------------------------------------------------
// The motion and contrast contracts (read from the stylesheet)
// ---------------------------------------------------------------------------

test("the motion contract is grid-template-rows minmax(0, 0fr) → minmax(0, 1fr)", () => {
  assert.match(css, /\.tj-set-acc-panel \{[^}]*grid-template-rows: minmax\(0, 0fr\)/);
  assert.match(css, /\.tj-set-acc-item\.is-open \.tj-set-acc-panel \{ grid-template-rows: minmax\(0, 1fr\)/);
  assert.match(css, /transition: grid-template-rows 280ms cubic-bezier\(0\.2, 0\.7, 0\.2, 1\)/);
  assert.match(css, /\.tj-set-acc-item\.is-open \{[^}]*border-color: color-mix\(in srgb, var\(--interactive-accent\) 45%/);
});

test("the header focus ring is painted inside the clipped card, not clipped by it", () => {
  // The card is `overflow: hidden` so its body can animate shut. A focus ring
  // outside the header's border box is clipped away — invisible in Chromium on
  // a closed card. The ring must sit inside the header (negative outline-offset)
  // so the indicator actually paints (WCAG 2.4.7).
  const focusRule = css.match(/\.tj-set-acc-head:focus-visible\s*\{[^}]*\}/s);
  assert.ok(focusRule, "the header has a keyboard-focus rule");
  assert.match(focusRule[0], /outline:\s*2px solid var\(--interactive-accent\)/);
  assert.match(focusRule[0], /outline-offset:\s*-\d+px/, "the ring is inset, so the card's overflow cannot clip it");

  // Anchored at the start of a line: `.tj-set-acc > .tj-set-acc-item { … }` also
  // contains the substring this pattern would otherwise match first.
  const cardRule = css.match(/(?:^|\n)\.tj-set-acc-item\s*\{[^}]*\}/s);
  assert.ok(cardRule);
  assert.match(cardRule[0], /overflow:\s*hidden/, "the body is clipped, which is why the ring is inset");
});

test("the settings page opts out of browser scroll anchoring", () => {
  // Chrome re-adjusts the scroll after the rAF centring run when a tall card
  // opens below the viewport; the accordion owns that position, so anchoring
  // must be off for the page.
  assert.match(css, /\.tj-settings\s*\{[^}]*overflow-anchor:\s*none/s);
});

test("header text uses the host tokens and clears WCAG AA in light and dark", () => {
  const block = css.match(/\.tj-set-acc-desc,\s*\.tj-set-acc-value \{([^}]*)\}/);
  assert.ok(block, "the summary and value share one quiet tier");
  assert.match(block[1], /color: var\(--text-muted\)/);
  assert.doesNotMatch(block[1], /#[0-9a-f]{3,6}\b/i, "no hard-coded colour");

  // Obsidian's default Light and Dark text tokens, measured rather than guessed.
  const luminance = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
    const channel = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
  };
  const contrast = (a, b) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };
  assert.ok(contrast("#666666", "#ffffff") >= 4.5, "Light --text-muted on a white panel");
  assert.ok(contrast("#b3b3b3", "#1e1e1e") >= 4.5, "Dark --text-muted on the dark panel");
});

test("a settings header cannot be squeezed by the host's fixed button height", () => {
  // Obsidian styles every <button> with a control height (~30 px). The accordion
  // header carries a 34 px icon plus a name and a summary, so in a real vault it
  // rendered as a 24 px sliver with the icon cut in half. Measured against the
  // host rule in Chromium: 30 px before, 62 px after.
  const rules = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  const head = rules.slice(rules.indexOf(".tj-set-acc-head {"), rules.indexOf(".tj-set-acc-head:hover"));
  assert.match(head, /height:\s*auto\s*!important/, "the header refuses the host's fixed height");
  assert.match(head, /min-height:\s*6\dpx/, "the header keeps room for a 34 px icon and two lines");
  assert.match(rules, /\.tj-set-acc > \.tj-set-acc-item \{ flex: 0 0 auto; \}/, "a card may not shrink in a short pane");
});
