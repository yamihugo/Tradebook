import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import Module from "node:module";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });
const win = dom.window;
Object.assign(globalThis, {
  document: win.document,
  window: win,
  HTMLElement: win.HTMLElement,
  MutationObserver: win.MutationObserver,
});
const proto = win.HTMLElement.prototype;
proto.createEl = function createEl(tag, options = {}) {
  const el = this.ownerDocument.createElement(tag);
  if (options.cls) el.className = options.cls;
  if (options.text !== undefined) el.textContent = options.text;
  for (const [name, value] of Object.entries(options.attr ?? {})) el.setAttribute(name, String(value));
  this.append(el);
  return el;
};
proto.createDiv = function createDiv(options) {
  return this.createEl("div", options);
};
proto.createSpan = function createSpan(options) {
  return this.createEl("span", options);
};
proto.empty = function empty() {
  this.replaceChildren();
};
proto.addClass = function addClass(...names) {
  this.classList.add(...names);
};
proto.removeClass = function removeClass(...names) {
  this.classList.remove(...names);
};
proto.hasClass = function hasClass(name) {
  return this.classList.contains(name);
};
proto.toggleClass = function toggleClass(name, force) {
  this.classList.toggle(name, force);
};
proto.setText = function setText(text) {
  this.textContent = text;
};
proto.setAttr = function setAttr(name, value) {
  this.setAttribute(name, value);
};
proto.setCssStyles = function setCssStyles(styles) {
  for (const [name, value] of Object.entries(styles)) {
    if (value === "") this.style.removeProperty(name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`));
    else this.style[name] = value;
  }
};

/** Compile one real view in memory; only Obsidian's host classes are synthetic. */
async function loadView(relative) {
  const entry = fileURLToPath(new URL(relative, import.meta.url));
  const result = await build({
    entryPoints: [entry],
    bundle: true,
    write: false,
    platform: "node",
    format: "cjs",
    external: ["obsidian"],
    loader: { ".png": "dataurl" },
  });
  class ItemView {
    constructor(leaf) {
      this.leaf = leaf;
      this.app = leaf?.app ?? {};
    }
  }
  class Modal {
    constructor() {
      this.app = {};
      this.contentEl = document.createElement("div");
    }
    open() {}
    close() {}
  }
  class SuggestModal extends Modal {}
  class Notice {
    constructor() {}
    setMessage() {
      return this;
    }
    hide() {}
  }
  class TFile {}
  const obsidian = { ItemView, Modal, SuggestModal, Notice, TFile, setIcon() {}, Platform: { isMobile: false } };
  const compiled = new Module(entry);
  compiled.filename = entry;
  compiled.paths = Module._nodeModulePaths(dirname(entry));
  const requireOriginal = compiled.require.bind(compiled);
  compiled.require = (id) => (id === "obsidian" ? obsidian : requireOriginal(id));
  compiled._compile(result.outputFiles[0].text, entry);
  return compiled.exports;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 10));
const press = (el, key) =>
  el.dispatchEvent(new win.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
const click = (el) => el.dispatchEvent(new win.MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));

function settings(extra = {}) {
  return {
    timeZone: "",
    weekStart: "monday",
    dateFormat: "YYYY-MM-DD",
    propAccounts: [],
    excludeDemosFromPortfolio: false,
    includeCopiesInPortfolioAnalytics: false,
    animations: false,
    ...extra,
  };
}

function plugin(extra = {}) {
  return {
    settings: settings(extra.settings ?? {}),
    saveSettings: async () => {},
    mappedAccount: () => undefined,
    isArchivedTrade: () => false,
    resolveAccountType: () => undefined,
    displayAccount: (name) => name,
    ...extra,
  };
}

test.beforeEach(() => {
  document.body.replaceChildren();
});

test("the dashboard Filters popover closes on Escape and hands the keyboard back", async () => {
  const { HomeView } = await loadView("../src/views/homeView.ts");
  const view = new HomeView({ app: {} }, plugin({ settings: { propAccounts: [{ id: "acc-1", name: "Alpha", type: "funded" }] } }));
  const header = document.createElement("div");
  document.body.append(header);
  const trigger = header.createEl("button", { cls: "tj-filterbtn", attr: { type: "button", "aria-expanded": "false" } });
  view.accountIds = ["acc-1"];
  view.filtersOpen = true;

  view.renderFilterPopover(header, trigger);
  const pop = header.querySelector(".tj-popover-filters");
  assert.ok(pop, "the popover is drawn");
  assert.equal(trigger.getAttribute("aria-expanded"), "true", "an open popover says so");

  await settle();
  assert.ok(pop.contains(document.activeElement), "the keyboard is inside the panel");

  press(document.activeElement, "Escape");

  assert.equal(view.filtersOpen, false, "Escape closes it");
  assert.equal(header.querySelector(".tj-popover-filters"), null, "and it leaves the page");
  assert.equal(header.querySelector(".tj-pop-backdrop"), null, "the backdrop goes with it");
  assert.equal(document.activeElement, trigger, "the trigger has the keyboard back");
  assert.equal(trigger.getAttribute("aria-expanded"), "false");
});

test("the trade log Columns popover closes on Escape and hands the keyboard back", async () => {
  const { TradeLogView } = await loadView("../src/views/tradeLogView.ts");
  const view = new TradeLogView({ app: {} }, plugin());
  const header = document.createElement("div");
  document.body.append(header);
  const trigger = header.createEl("button", { cls: "tj-filterbtn", attr: { type: "button", "aria-expanded": "false" } });
  view.columnsOpen = true;

  view.renderColumnsPopover(header, trigger);
  const pop = header.querySelector(".tj-tl-colpop");
  assert.ok(pop, "the popover is drawn");
  assert.equal(trigger.getAttribute("aria-expanded"), "true");

  await settle();
  assert.ok(pop.contains(document.activeElement), "the keyboard is on the first column checkbox");

  press(document.activeElement, "Escape");

  assert.equal(view.columnsOpen, false);
  assert.equal(header.querySelector(".tj-tl-colpop"), null);
  assert.equal(document.activeElement, trigger);
  assert.equal(trigger.getAttribute("aria-expanded"), "false");
});

test("the sidebar scope menu closes on Escape and hands the keyboard back", async () => {
  const { TradebookSidebarView } = await loadView("../src/views/sidebarView.ts");
  const view = new TradebookSidebarView({ app: {} }, plugin());
  const root = document.createElement("div");
  document.body.append(root);

  view.renderSearch(root);
  const scope = root.querySelector(".tj-nav-search-scope");
  assert.equal(scope.getAttribute("aria-expanded"), "false", "a closed menu says so");
  click(scope);
  await settle();

  const menu = root.querySelector(".tj-nav-scope-menu");
  assert.ok(menu, "the scope menu opens");
  assert.equal(scope.getAttribute("aria-expanded"), "true");
  assert.equal(document.activeElement, menu.querySelector(".tj-nav-scope-item"), "the keyboard is on the first type");

  press(document.activeElement, "Escape");

  assert.equal(root.querySelector(".tj-nav-scope-menu"), null, "Escape closes it");
  assert.equal(document.activeElement, scope, "the magnifier has the keyboard back");
  assert.equal(scope.getAttribute("aria-expanded"), "false");
});

test("the Accounts group-by menu closes on Escape and hands the keyboard back", async () => {
  const { AccountsListView } = await loadView("../src/views/accountsListView.ts");
  const view = new AccountsListView({ app: {} }, plugin());
  const host = document.createElement("div");
  document.body.append(host);

  view.renderGroupBar(host, []);
  const trigger = host.querySelector(".tj-acct-gb");
  assert.equal(trigger.getAttribute("role"), "button", "the trigger is a control, not a div");
  assert.equal(trigger.tabIndex, 0, "and it is in the tab order");

  click(trigger);
  await settle();

  const pop = host.querySelector(".tj-acct-gbpop");
  assert.ok(host.querySelector(".tj-acct-gbwrap").classList.contains("is-open"), "the menu opens");
  assert.equal(trigger.getAttribute("aria-expanded"), "true");
  assert.equal(document.activeElement, pop.querySelector(".tj-acct-gbopt"), "the keyboard is on the first choice");

  press(document.activeElement, "Escape");

  assert.equal(host.querySelector(".tj-acct-gbwrap").classList.contains("is-open"), false, "Escape closes it");
  assert.equal(document.activeElement, trigger, "the group control has the keyboard back");
  assert.equal(trigger.getAttribute("aria-expanded"), "false");
});

test("the Accounts colour palette is wired to the popover helper", async () => {
  // Inside a Modal there is no host boundary these tests can stand up, so the
  // wiring is asserted on the source: the dot opens it, Escape owns it.
  const src = await readFile(new URL("../src/views/accountsManage.ts", import.meta.url), "utf8");
  assert.match(src, /bindPopover\(dot, pop, closeSwatches\)/);
  assert.match(src, /activatable\(dot, /);
});
