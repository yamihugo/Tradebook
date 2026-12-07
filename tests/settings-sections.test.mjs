import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { build } from "esbuild";
import { JSDOM } from "jsdom";
import path from "node:path";

/**
 * The prefactor's contract: one module per section, one container that renders
 * whatever list it is given, and not one row lost in the move.
 *
 * These checks pin the shape the five section cards depend on — the six card
 * descriptors and the rows each owns — and the behaviour this card promises not
 * to change: the tab still opens the same eight pages, in the same order, with
 * the same number of rows on each.
 */

const root = path.resolve(import.meta.dirname, "..");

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
    cb({ inputEl: input, setPlaceholder() { return this; }, setValue(v) { input.value = v; return this; }, onChange(fn) { input.__tjChange = fn; return this; } });
    return this;
  }
  addToggle(cb) {
    const input = document.createElement("input");
    input.type = "checkbox";
    this.controlEl.appendChild(input);
    cb({ setValue(v) { input.checked = !!v; return this; }, onChange(fn) { input.__tjChange = fn; return this; } });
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
  "../tz": "export const TIMEZONE_OPTIONS = []; export const detectSystemZone = () => 'UTC';",
  "./lib/brandIcons": "export const BRAND_MARKS = {}; export const appendBrandMark = () => {};",
  "./views/renamePreview": "export const openRenamePreview = async () => {};",
  "./views/backupRestore": "export const openBackupSummary = () => {};",
  "./views/settingsRestore": "export const openSettingsRestore = () => {};",
  "./views/snapshotRestore": "export const openSnapshots = () => {};",
  "./lib/diagnostics": "export const buildDiagnostics = async () => '';",
  "./lib/backup": "export const summariseBackup = () => ({ ok: true });",
  "../lib/backup": "export const summariseBackup = () => ({ ok: true });",
  "./lib/numeric": "export const freeNumeric = () => {};",
  "../lib/numeric": "export const freeNumeric = () => {};",
  "./lib/dropdown": "export const mountDropdown = (host, items, value, onChange) => { host.__tjChange = onChange; };",
  "../lib/dropdown": "export const mountDropdown = (host, items, value, onChange) => { host.__tjChange = onChange; };",
  "./lib/tags": "export const MISTAKE_GROUPS = []; export const PSYCHOLOGY_TAGS = []; export const libraryFor = () => []; export const reviewOptions = () => [];",
  "../lib/tags": "export const MISTAKE_GROUPS = []; export const PSYCHOLOGY_TAGS = []; export const libraryFor = () => []; export const reviewOptions = () => [];",
  "./futures": "export const CORE_INSTRUMENTS = []; export const CORE_SYMBOLS = []; export const contractLabel = () => ''; export const futuresSpec = () => ({ pointValue: 1 }); export const DEFAULT_ACCOUNT_RULES = [];",
  "../futures": "export const CORE_INSTRUMENTS = []; export const CORE_SYMBOLS = []; export const contractLabel = () => ''; export const futuresSpec = () => ({ pointValue: 1 }); export const DEFAULT_ACCOUNT_RULES = [];",
  "./lib/accountTypes": "export const typeColor = () => ''; export const typeLabel = () => '';",
  "../lib/accountTypes": "export const typeColor = () => ''; export const typeLabel = () => '';",
  "./lib/snapshotLibrary": "export const humanBytes = () => ''; export const listSnapshotFiles = async () => []; export const snapshotWhenSentence = () => ''; export const storedRunSentence = () => 'No snapshot yet.';",
  "../lib/snapshotLibrary": "export const humanBytes = () => ''; export const listSnapshotFiles = async () => []; export const snapshotWhenSentence = () => ''; export const storedRunSentence = () => 'No snapshot yet.';",
};

const result = await build({
  entryPoints: [path.join(root, "src/settings.ts")],
  bundle: true,
  format: "esm",
  platform: "browser",
  loader: { ".png": "dataurl" },
  write: false,
  plugins: [{
    name: "settings-sections-host",
    setup(build) {
      build.onResolve({ filter: /.*/ }, (args) => {
        if (args.path === "obsidian") return { path: "obsidian", namespace: "sections" };
        if (stubs[args.path]) return { path: args.path, namespace: "sections" };
        return null;
      });
      build.onLoad({ filter: /.*/, namespace: "sections" }, (args) => ({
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
            export const setIcon = () => {};
            ${settingStub}
          `
          : stubs[args.path],
        loader: "js",
      }));
    },
  }],
});
const output = result.outputFiles.find((file) => file.path.endsWith("settings.js")) ?? result.outputFiles[0];
const { SettingsTab, settingsCards } = await import(`data:text/javascript;base64,${Buffer.from(output.text).toString("base64")}`);

function plugin() {
  const settings = {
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
  };
  return {
    manifest: { version: "1.1.2" },
    settings,
    saveSettings: async () => {},
    reloadAllViews: async () => {},
    restoreHomeFoundation: () => {},
    loadTrades: async () => [],
    getAccountRules: () => [],
    mappedAccount: () => null,
    resolveAccountType: () => "unknown",
    getBackupFolder: () => "Tradebook/_tradebook/backups",
    runSnapshotNow: async () => {},
    exportEverything: async () => ({ bytes: 1024, path: "Tradebook/_tradebook/backups/x.json", pruned: [], counts: { trades: 0 } }),
    writeDiagnostics: async () => ({ path: "Tradebook/_tradebook/backups/report.txt" }),
    clearTradeCache: () => {},
    app: { vault: { adapter: { list: async () => ({ files: [] }), stat: async () => ({ size: 0 }) } } },
  };
}

function context(p) {
  return {
    plugin: p,
    refresh: () => {},
    deps: {
      openRenamePreview: async () => {},
      openBackupSummary: () => {},
      openSettingsRestore: () => {},
      openSnapshots: () => {},
      buildDiagnostics: async () => "",
      summariseBackup: () => ({ ok: true }),
    },
  };
}

test("the six section cards are there, in the order the redesign names them", () => {
  assert.deepEqual(
    settingsCards.map((card) => card.id),
    ["you", "journal", "newTrades", "look", "copies", "advanced"],
  );
  assert.deepEqual(
    settingsCards.map((card) => card.title),
    ["You", "Your journal", "New trades", "Look", "Copies", "Advanced"],
  );
  for (const card of settingsCards) {
    assert.equal(typeof card.summary, "function", `${card.id} has a summary`);
    assert.equal(typeof card.value, "function", `${card.id} has a value`);
    assert.equal(typeof card.rows, "function", `${card.id} renders rows`);
    assert.ok(card.summary().length > 0, `${card.id} says what it governs`);
    assert.ok(card.sections.length > 0, `${card.id} owns at least one page`);
  }
});

test("the six sections render the same rows the eight pages render today", async () => {
  const p = plugin();
  const ctx = context(p);
  const expected = { you: 4, journal: 4, newTrades: 3, look: 6, copies: 4, advanced: 5 };
  const counts = {};
  for (const card of settingsCards) {
    const host = document.createElement("div");
    card.rows(ctx, host);
    await new Promise((resolve) => setTimeout(resolve, 0));
    // No row is conditionally hidden at HEAD: if one ever is, this count must
    // stop being a lie rather than silently exclude it.
    assert.equal(host.querySelectorAll(".tj-set-opt.tj-is-hidden").length, 0, `${card.id} has no hidden row`);
    counts[card.id] = host.querySelectorAll(".tj-set-opt").length;
  }
  assert.deepEqual(counts, expected, "every card owns its rows");
  const total = Object.values(counts).reduce((sum, n) => sum + n, 0);
  assert.equal(total, 26, "the moves and merges account for every row, plus the Update Notes row");
});

test("the home shows the six cards, and every page still draws the rows it drew before", async () => {
  const p = plugin();
  const tab = new SettingsTab({}, p);
  dom.window.document.body.appendChild(tab.containerEl);
  tab.display();

  const titles = [...tab.containerEl.querySelectorAll(".tj-set-acc-name")].map((el) => el.textContent);
  assert.deepEqual(titles, ["You", "Your journal", "New trades", "Look", "Copies", "Advanced"]);
  assert.equal(tab.containerEl.querySelectorAll(".tj-set-acc-item").length, 6, "one card per section");
  assert.equal(tab.containerEl.querySelectorAll(".tj-set-acc-item.is-open").length, 0, "all closed on entry");

  const rowCounts = {};
  for (const id of ["general", "journal", "appearance", "newtrades", "review", "imports", "backup", "advanced"]) {
    tab.active = id;
    tab.containerEl.empty();
    tab.display();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(tab.containerEl.querySelectorAll(".tj-set-opt.tj-is-hidden").length, 0, `${id} has no hidden row`);
    rowCounts[id] = tab.containerEl.querySelectorAll(".tj-set-opt").length;
  }
  assert.deepEqual(rowCounts, {
    general: 4,
    journal: 4,
    appearance: 6,
    newtrades: 3,
    review: 1,
    imports: 0,
    backup: 4,
    advanced: 4,
  });
  const total = Object.values(rowCounts).reduce((sum, n) => sum + n, 0);
  assert.equal(total, 26, "the page render draws every row that is left");

  tab.containerEl.remove();
  dom.window.close();
});

test("one Time row, one contract picker, and the vocabulary behind a closed line", async () => {
  const p = plugin();
  const ctx = context(p);
  const host = document.createElement("div");
  document.body.appendChild(host);
  for (const sec of settingsCards.find((c) => c.id === "you").sections) sec.rows(ctx, host);
  await new Promise((r) => setTimeout(r, 0));

  const names = [...host.querySelectorAll(".tj-set-opt .setting-item-name")].map((el) => el.textContent);
  // The clock and the seconds are gone on purpose: nothing reads those two keys,
  // so a control for them would change a stored value and nothing on screen.
  assert.ok(!names.includes("Time") && !names.includes("24-hour time") && !names.includes("Show seconds"), "no dead time control");

  const trades = document.createElement("div");
  document.body.appendChild(trades);
  for (const sec of settingsCards.find((c) => c.id === "newTrades").sections) sec.rows(ctx, trades);
  await new Promise((r) => setTimeout(r, 0));
  const tradeNames = [...trades.querySelectorAll(".tj-set-opt .setting-item-name")].map((el) => el.textContent);
  assert.ok(tradeNames.includes("Default contract"), "one control for the contract");
  assert.ok(!tradeNames.includes("Default symbol") && !tradeNames.includes("Contract"), "the switch and its second row are gone");
  assert.ok(tradeNames.includes("Re-entry window"), "re-entry lives with the trade now");

  const advanced = document.createElement("div");
  document.body.appendChild(advanced);
  for (const sec of settingsCards.find((c) => c.id === "advanced").sections) sec.rows(ctx, advanced);
  await new Promise((r) => setTimeout(r, 0));
  const advancedNames = [...advanced.querySelectorAll(".tj-set-opt .setting-item-name")].map((el) => el.textContent);
  assert.ok(!advancedNames.includes("Re-entry window"), "it is not in Advanced any more");
  const vocab = [...advanced.querySelectorAll(".tj-set-disclosure-btn")].find((b) =>
    b.textContent.includes("Review vocabulary")
  );
  assert.ok(vocab, "the chips sit behind one line");
  assert.equal(vocab.getAttribute("aria-expanded"), "false", "and it starts closed");
  assert.match(advanced.querySelector(".tj-set-disclosure-panel").className, /is-hidden/);

  host.remove();
  trades.remove();
  advanced.remove();
});

test("a row that writes a header value repaints the header after its save", async () => {
  const p = plugin();
  let refreshes = 0;
  const ctx = { ...context(p), refreshValues: () => { refreshes += 1; } };
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
  const mount = (id) => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    for (const sec of settingsCards.find((card) => card.id === id).sections) sec.rows(ctx, host);
    return host;
  };
  const rowNamed = (host, name) => {
    const row = [...host.querySelectorAll(".tj-set-opt")].find(
      (candidate) => candidate.querySelector(".setting-item-name")?.textContent === name,
    );
    assert.ok(row, `row "${name}" is there`);
    return row;
  };
  const pick = async (host, name, value) => {
    const control = rowNamed(host, name).querySelector(".setting-item-control");
    assert.equal(typeof control.__tjChange, "function", `${name} is a picker`);
    control.__tjChange(value);
    await tick();
  };
  const type = async (host, name, value) => {
    const input = rowNamed(host, name).querySelector("input");
    assert.equal(typeof input.__tjChange, "function", `${name} has a control`);
    input.__tjChange(value);
    await tick();
  };

  // The You header is "currency · date", so both pickers must repaint it.
  const you = mount("you");
  await pick(you, "Currency", "€");
  assert.equal(p.settings.currency, "€");
  await pick(you, "Date format", "D MMM YYYY");
  assert.equal(p.settings.dateFormat, "D MMM YYYY");

  // The journal header names the zone's city.
  await pick(mount("journal"), "Journal time zone", "Europe/Lisbon");
  assert.equal(p.settings.timeZone, "Europe/Lisbon");

  // The New trades header is "contract · $risk", from two different controls.
  const trades = mount("newTrades");
  await pick(trades, "Default contract", "NQ");
  assert.equal(p.settings.defaultSymbol, "NQ");
  await type(trades, "Default risk", "150");
  assert.equal(p.settings.defaultRisk, 150);

  // The Look header is the privacy state.
  await type(mount("look"), "Privacy mode", true);
  assert.equal(p.settings.privacyMode, true);

  assert.equal(refreshes, 6, "each write asked the shell to repaint the values once");
});

test("the option-row layout keeps the floors that stop a control painting over its sentence", () => {
  // The layout itself is proven in Chromium by
  // tests/settings-narrow-layout-browser.test.mjs, which measures painted line
  // boxes from 320 to 1440px including the 431–559px transition band. These
  // declarations are what make that guarantee structural rather than tuned: the
  // control's track is floored at the picker's own 190px measure (a
  // `minmax(0, auto)` track could be squeezed smaller than the control, and
  // `justify-self:end` then painted it leftwards over the text — the 1.1.3
  // review), and both row patterns stack below the 560px row minimum.
  const css = readFileSync(path.join(root, "styles.css"), "utf8");
  const optionRow = css.match(/\.tj-settings \.setting-item\.tj-set-opt \{[^}]*\}/s)?.[0] ?? "";
  assert.match(optionRow, /grid-template-columns:\s*24px minmax\(140px, 1fr\) minmax\(190px, auto\)/, "the control's track keeps its 190px floor");
  const disclosure = css.match(/\.tj-set-disclosure-btn \{[^}]*\}/s)?.[0] ?? "";
  assert.match(disclosure, /grid-template-columns:\s*24px minmax\(140px, 1fr\) 162px 16px/, "the disclosure row has the same text floor");
  const narrowStart = css.indexOf("@container (max-width: 560px) {");
  const narrow = narrowStart < 0 ? "" : css.slice(narrowStart, css.indexOf("\n}\n", narrowStart));
  assert.match(narrow, /\.tj-settings \.setting-item\.tj-set-opt \{/, "the option rows stack below the row's own minimum");
  assert.match(narrow, /grid-column:\s*2 \/ -1/, "below the row minimum the control takes its own line");
  const panel = css.match(/\.tj-set-disclosure-panel \{[^}]*\}/s)?.[0] ?? "";
  assert.match(panel, /container-type:\s*inline-size/, "a row inside a tool panel measures the panel, not the page");
});

test("Advanced carries the Update Notes row, so the page is never one-shot", async () => {
  const p = plugin();
  const tab = new SettingsTab({}, p);
  tab.active = "advanced";
  tab.display();
  await new Promise((resolve) => setTimeout(resolve, 0));

  const row = [...tab.containerEl.querySelectorAll(".setting-item")].find(
    (item) => item.querySelector(".setting-item-name")?.textContent === "Update Notes",
  );
  assert.ok(row, "the row is on the Advanced page");
  assert.equal(row.querySelector("button")?.textContent, "Open");
  assert.match(row.querySelector(".setting-item-description")?.textContent ?? "", /Every update opens it once/);

  tab.containerEl.remove();
});
