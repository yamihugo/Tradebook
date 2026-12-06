import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { JSDOM } from "jsdom";

/**
 * The wiring, not the engine.
 *
 * Two promises are checked here because neither is a rule the backup modules
 * can make on their own:
 *
 *  1. Settings says, in the last run's own words, what happened — and the
 *     "Snapshot now" button really takes a `manual` run and refreshes the row.
 *  2. The scheduled run is registered on `onLayoutReady`, so reading the whole
 *     journal never sits in front of the plugin's load.
 *
 * Both fail against the tree before this wiring existed: there was no row, no
 * button, and no callback that called the daily check.
 */

const root = path.resolve(import.meta.dirname, "..");

// A DOM with the handful of Obsidian element helpers the settings code uses.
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
    addButton(cb) {
      const el = document.createElement("button");
      const api = {
        setButtonText(text) { el.textContent = text; return api; },
        setDisabled(value) { el.disabled = value; return api; },
        setCta() { return api; },
        onClick(fn) { el.addEventListener("click", () => void fn()); return api; },
      };
      cb(api);
      this.controlEl.appendChild(el);
      return this;
    }
  }
`;

const settingsStubModules = {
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

async function bundleSettings() {
  const result = await build({
    entryPoints: [path.join(root, "src/settings.ts")],
    bundle: true,
    format: "esm",
    platform: "browser",
    loader: { ".png": "dataurl" },
    write: false,
    plugins: [{
      name: "settings-host",
      setup(build) {
        build.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "wiring" }));
        build.onResolve(
          { filter: /^\.\/(?:tz|lib\/(?:brandIcons|diagnostics|backup|numeric|dropdown|tags|accountTypes)|views\/(?:renamePreview|backupRestore|settingsRestore|snapshotRestore)|futures)$/ },
          (args) => ({ path: args.path, namespace: "wiring" })
        );
        build.onLoad({ filter: /^obsidian$/, namespace: "wiring" }, () => ({
          contents: `
            export class App {}
            export class Notice { constructor() {} }
            export class Modal {
              constructor(app) { this.app = app; this.contentEl = document.createElement("div"); this.titleEl = document.createElement("div"); this.contentEl.appendChild(this.titleEl); }
              open() { document.body.appendChild(this.contentEl); this.onOpen && this.onOpen(); }
              close() { this.onClose && this.onClose(); this.contentEl.remove(); }
            }
            export class PluginSettingTab {
              constructor(app, plugin) {
                this.app = app;
                this.plugin = plugin;
                this.containerEl = document.createElement("div");
              }
            }
            export const setIcon = () => {};
            ${settingStub}
          `,
          loader: "js",
        }));
        build.onLoad({ filter: /.*/, namespace: "wiring" }, (args) => ({
          contents: settingsStubModules[args.path],
          loader: "js",
        }));
      },
    }],
  });
  const output = result.outputFiles.find((file) => file.path.endsWith("settings.js")) ?? result.outputFiles[0];
  return import(`data:text/javascript;base64,${Buffer.from(output.text).toString("base64")}`);
}

function snapshotRow(tab) {
  return [...tab.containerEl.querySelectorAll(".setting-item")].find(
    (row) => row.querySelector(".setting-item-name")?.textContent === "Daily snapshot"
  );
}

test("Settings shows the last run's sentence and the folder, and Snapshot now takes a manual run", async () => {
  const { SettingsTab } = await bundleSettings();
  const calls = [];
  const plugin = {
    settings: { tradesFolder: "Tradebook", lastSnapshotSummary: "", lastSnapshotAt: undefined },
    getBackupFolder: () => "Tradebook/_tradebook/backups",
    runSnapshotNow: async (trigger) => {
      calls.push(trigger);
      plugin.settings.lastSnapshotSummary = "Snapshot saved: 3 notes, 14 KB, 09:30";
      plugin.settings.lastSnapshotAt = "2026-12-10T09:30:00.000Z";
    },
  };
  const tab = new SettingsTab({}, plugin);
  tab.active = "backup";
  dom.window.document.body.appendChild(tab.containerEl);
  tab.display();

  const row = snapshotRow(tab);
  assert.ok(row, "the Backup section has a snapshot row");
  assert.match(row.querySelector(".setting-item-description").textContent, /No snapshot yet\./);
  assert.match(row.querySelector(".setting-item-description").textContent, /Tradebook\/_tradebook\/backups/);

  const button = row.querySelector("button");
  assert.equal(button.textContent, "Snapshot now");
  button.click();
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.deepEqual(calls, ["manual"], "the button asks for a manual run");
  assert.match(
    row.querySelector(".setting-item-description").textContent,
    /Snapshot saved: 3 notes, 14 KB, 09:30/,
    "the row refreshes with the sentence the run produced"
  );

  // A stored summary describing an earlier run renders on the next open too.
  tab.display();
  assert.match(snapshotRow(tab).querySelector(".setting-item-description").textContent, /Snapshot saved/);
  tab.containerEl.remove();
});

async function bundleMain() {
  const out = path.join(mkdtempSync(path.join(tmpdir(), "backup-wiring-")), "main.cjs");
  await build({
    entryPoints: [path.join(root, "src/main.ts")],
    bundle: true,
    platform: "node",
    format: "cjs",
    outfile: out,
    loader: { ".png": "dataurl" },
    plugins: [{
      name: "obsidian",
      setup(build) {
        build.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "stub" }));
        build.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
          loader: "js",
          contents: `export class Modal {} export class Plugin {} export class ItemView {} export class PluginSettingTab { constructor() { this.containerEl = document.createElement("div"); } } export class Notice {} export class TFile {} export class TFolder {} export class Setting {} export class Menu {} export class MarkdownView {} export class FuzzySuggestModal {} export class SuggestModal {} export class Component {} export class View {} export class App {} export const normalizePath=x=>x, setIcon=()=>{}, addIcon=()=>{}, debounce=x=>x, requestUrl=()=>{}, apiVersion='1', Platform={}, MarkdownRenderer={};`,
        }));
      },
    }],
  });
  return createRequire(import.meta.url)(out).default;
}

function bootPlugin(Plugin) {
  const layoutCallbacks = [];
  const files = new Map();
  const adapter = {
    async exists(p) { return files.has(p); },
    async read(p) { if (!files.has(p)) throw new Error(`no such file: ${p}`); return files.get(p); },
    async write(p, data) { files.set(p, data); },
    async mkdir() {},
    async list() { return { files: [] }; },
    async stat() { return null; },
    async remove(p) { files.delete(p); },
    async rename(from, to) { files.set(to, files.get(from)); files.delete(from); },
  };
  const plugin = Object.create(Plugin.prototype);
  plugin.app = {
    vault: {
      adapter,
      configDir: ".obsidian",
      on: () => ({}),
      getFiles: () => [],
      getMarkdownFiles: () => [],
      getAbstractFileByPath: () => null,
      getName: () => "Vault",
    },
    workspace: {
      onLayoutReady: (cb) => layoutCallbacks.push(cb),
      getLeavesOfType: () => [],
    },
  };
  plugin.manifest = { id: "tradebook", version: "1.1.3", dir: ".obsidian/plugins/tradebook" };
  plugin.loadData = async () => null;
  plugin.saveData = async () => {};
  plugin.registerDomEvent = () => {};
  plugin.registerView = () => {};
  plugin.registerEvent = () => {};
  plugin.addRibbonIcon = () => {};
  plugin.addCommand = () => {};
  plugin.addSettingTab = () => {};
  return { plugin, layoutCallbacks };
}

test("the scheduled snapshot is registered behind onLayoutReady, never taken during load", async () => {
  const Plugin = await bundleMain();
  const { plugin, layoutCallbacks } = bootPlugin(Plugin);
  const calls = [];
  plugin.maybeRunDailySnapshot = async () => {
    calls.push("daily");
  };

  await plugin.onload();

  assert.equal(calls.length, 0, "loading the plugin does not read the whole journal");
  assert.ok(layoutCallbacks.length >= 1, "the plugin waits for the workspace to be ready");
  await layoutCallbacks[0]();
  assert.deepEqual(calls, ["daily"], "the first workspace-ready callback is the snapshot check");
});
