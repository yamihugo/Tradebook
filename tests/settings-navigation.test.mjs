import assert from "node:assert/strict";
import { build } from "esbuild";
import { readFileSync, readdirSync } from "node:fs";
import { JSDOM } from "jsdom";
import { test } from "node:test";

const settingsPath = new URL("../src/settings.ts", import.meta.url).pathname;
const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
const settingsSource = [
  readFileSync(new URL("../src/settings.ts", import.meta.url), "utf8"),
  ...readdirSync(new URL("../src/settings/", import.meta.url))
    .filter((file) => file.endsWith(".ts"))
    .sort()
    .map((file) => readFileSync(new URL(`../src/settings/${file}`, import.meta.url), "utf8")),
].join("\n");
const stubModules = {
  "./tz": "export const TIMEZONE_OPTIONS = []; export const detectSystemZone = () => 'UTC';",
  "./lib/brandIcons": "export const BRAND_MARKS = {}; export const appendBrandMark = () => {};",
  "./views/renamePreview": "export const openRenamePreview = async () => {};",
  "./lib/diagnostics": "export const buildDiagnostics = async () => '';",
  "./views/backupRestore": "export const openBackupSummary = () => {};",
  "./views/settingsRestore": "export const openSettingsRestore = () => {};",
  "./views/snapshotRestore": "export const openSnapshots = () => {};",
  "./lib/backup": "export const summariseBackup = () => ({});",
  "./lib/numeric": "export const freeNumeric = () => {};",
  "./lib/dropdown": "export const mountDropdown = () => {};",
  "./lib/tags": "export const MISTAKE_GROUPS = []; export const PSYCHOLOGY_TAGS = []; export const libraryFor = () => []; export const reviewOptions = () => [];",
  "./futures": "export const CORE_INSTRUMENTS = []; export const CORE_SYMBOLS = []; export const contractLabel = () => ''; export const futuresSpec = () => ({}); export const DEFAULT_ACCOUNT_RULES = [];",
  "./lib/accountTypes": "export const typeColor = () => ''; export const typeLabel = () => '';",
};
// Section modules import these with `../` as well as `./`; one stub serves both.
for (const [specifier, source] of Object.entries({ ...stubModules })) {
  if (specifier.startsWith("./")) stubModules[`../${specifier.slice(2)}`] = source;
}

const dom = new JSDOM("<!doctype html><html><body class='theme-light'></body></html>", { pretendToBeVisual: true });
globalThis.document = dom.window.document;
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

const bundle = await build({
  entryPoints: [settingsPath],
  bundle: true,
  format: "esm",
  platform: "browser",
  loader: { ".png": "dataurl" },
  write: false,
  plugins: [{
    name: "settings-test-host",
    setup(build) {
      build.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "settings-test" }));
      build.onLoad({ filter: /^obsidian$/, namespace: "settings-test" }, () => ({
        contents: `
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
        `,
        loader: "js",
      }));
      build.onResolve({ filter: /^\.\.?\/(?:tz|lib\/(?:brandIcons|diagnostics|backup|numeric|dropdown|tags|accountTypes)|views\/(?:renamePreview|backupRestore|settingsRestore|snapshotRestore)|futures)$/ }, (args) => ({ path: args.path, namespace: "settings-test" }));
      build.onLoad({ filter: /.*/, namespace: "settings-test" }, (args) => ({ contents: stubModules[args.path], loader: "js" }));
    },
  }],
});
const output = bundle.outputFiles.find((file) => file.path.endsWith("settings.js")) ?? bundle.outputFiles[0];
const { SettingsTab } = await import(`data:text/javascript;base64,${Buffer.from(output.text).toString("base64")}`);

test("Support card displays the loaded manifest version", () => {
  const tab = new SettingsTab({}, { manifest: { version: "1.1.2" } });
  dom.window.document.body.appendChild(tab.containerEl);
  tab.display();
  assert.equal(tab.containerEl.querySelector(".tj-set-about-ver")?.textContent, "v1.1.2");
  tab.containerEl.remove();
});

test("Settings headers are real buttons and move with the arrow, Home and End keys", () => {
  const plugin = {
    manifest: { version: "test" },
    settings: {
      journalName: "Alex",
      currency: "$",
      dateFormat: "YYYY-MM-DD",
      use24HourTime: false,
      showSeconds: false,
      weekStart: "monday",
    },
    saveSettings: async () => {},
    reloadAllViews: async () => {},
  };
  const tab = new SettingsTab({}, plugin);
  dom.window.document.body.appendChild(tab.containerEl);
  tab.display();
  const headers = [...tab.containerEl.querySelectorAll(".tj-set-acc-head")];
  assert.equal(headers.length, 6, "six card headers are rendered");
  const first = headers[0];
  assert.equal(first.tagName, "BUTTON", "a header is a real button, so Enter and Space work natively");
  assert.equal(first.getAttribute("type"), "button");
  assert.equal(first.getAttribute("aria-expanded"), "false");
  assert.ok(first.getAttribute("aria-controls"), "the header names the body it controls");

  first.focus();
  first.click();
  assert.equal(first.getAttribute("aria-expanded"), "true", "clicking a header opens its card");
  assert.equal(tab.containerEl.querySelectorAll(".tj-set-acc-item.is-open").length, 1, "one card at a time");

  first.focus();
  first.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
  assert.equal(dom.window.document.activeElement, headers[1], "ArrowDown moves focus to the next header");
  headers[1].dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true }));
  assert.equal(dom.window.document.activeElement, headers[5], "End jumps to the last header");
  headers[5].dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true, cancelable: true }));
  assert.equal(dom.window.document.activeElement, headers[0], "Home jumps to the first header");
  headers[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true }));
  assert.equal(dom.window.document.activeElement, headers[5], "ArrowUp wraps to the previous header");

  first.click();
  assert.equal(first.getAttribute("aria-expanded"), "false", "clicking the open header closes it");
  assert.equal(tab.containerEl.querySelectorAll(".tj-set-acc-item.is-open").length, 0);
  dom.window.close();
});

test("Settings header keyboard focus uses host theme tokens in Light and Dark", () => {
  const focusRule = css.match(/\.tj-set-acc-head:focus-visible\s*\{[^}]*\}/s);
  assert.ok(focusRule, "Settings accordion headers have a visible keyboard-focus rule");
  assert.match(focusRule[0], /outline:[^;]*var\(--interactive-accent\)/);
  assert.equal(/body\.theme-light[^{}]*\.tj-set-acc-head:focus-visible/.test(css), false);
  assert.equal(/body\.theme-dark[^{}]*\.tj-set-acc-head:focus-visible/.test(css), false);
});

test("Settings muted text follows the host Light token without overriding Dark", () => {
  const lightRule = css.match(/body\.theme-light\s+\.tj-settings\s*\{[^}]*\}/);
  assert.ok(lightRule, "the settings panel has a scoped Light-mode text ramp");
  assert.equal(/--tj-fg-3:\s*var\(--text-muted\)/.test(lightRule[0]), true);
  assert.equal(/body\.theme-dark\s+\.tj-settings\s*\{[^}]*--tj-fg-3\s*:/.test(css), false);
  assert.equal(css.includes("--tj-fg-3: #8a9099;"), true, "the existing Dark-mode ramp remains unchanged");

  const themeDom = new JSDOM("<!doctype html><html><body class='theme-light'><div class='tj-settings'></div></body></html>");
  const panel = themeDom.window.document.querySelector(".tj-settings");
  assert.equal(panel.matches("body.theme-light .tj-settings"), true, "the selector matches the actual settings-panel topology");
  themeDom.window.document.body.className = "theme-dark";
  assert.equal(panel.matches("body.theme-light .tj-settings"), false, "the Light override does not leak into Dark mode");
  themeDom.window.close();
});

test("timezone guidance names the default clearly without the old lowercase copy", () => {
  assert.equal(/Trade times use one journal timezone across devices\. New York \(Eastern Time\) is the default\./.test(settingsSource), true);
  assert.equal(/New york \(eastern\)|trade on et/.test(settingsSource), false);
});
