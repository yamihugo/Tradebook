import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });
const win = dom.window;
Object.assign(globalThis, { document: win.document, window: win, MutationObserver: win.MutationObserver });
Object.assign(win.HTMLElement.prototype, {
  createEl(tag, options = {}) {
    const el = this.ownerDocument.createElement(tag);
    if (options.cls) el.className = options.cls;
    if (options.text !== undefined) el.textContent = options.text;
    for (const [name, value] of Object.entries(options.attr ?? {})) el.setAttribute(name, String(value));
    this.append(el);
    return el;
  },
  createDiv(options = {}) {
    return this.createEl("div", options);
  },
  createSpan(options = {}) {
    return this.createEl("span", options);
  },
  empty() {
    this.replaceChildren();
  },
  addClass(...names) {
    this.classList.add(...names);
  },
  removeClass(...names) {
    this.classList.remove(...names);
  },
  hasClass(name) {
    return this.classList.contains(name);
  },
  toggleClass(name, force) {
    this.classList.toggle(name, force);
  },
  setText(text) {
    this.textContent = text;
  },
  setAttr(name, value) {
    this.setAttribute(name, value);
  },
});

const built = await build({
  entryPoints: [new URL("../src/lib/a11y.ts", import.meta.url).pathname],
  bundle: true,
  format: "esm",
  platform: "browser",
  write: false,
});
const a11y = await import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString("base64")}`);

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const press = (el, key) =>
  el.dispatchEvent(new win.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));

/** The header recipe the dashboard and the trade log both use. */
function surface() {
  const header = document.createElement("div");
  header.className = "tj-header";
  const trigger = header.createEl("button", {
    cls: "tj-filterbtn",
    text: "Filters",
    attr: { type: "button", "aria-expanded": "false" },
  });
  const pop = header.createDiv({ cls: "tj-popover tj-popover-filters" });
  const first = pop.createEl("button", { cls: "tj-pop-clear", text: "Clear all", attr: { type: "button" } });
  pop.createEl("button", { cls: "tj-pop-acc", text: "Funded", attr: { type: "button" } });
  document.body.append(header);
  return { header, trigger, pop, first };
}

test.beforeEach(() => {
  document.body.replaceChildren();
});

test("Escape closes the popover, and the trigger has the keyboard back", async () => {
  const { trigger, pop, first } = surface();
  let closed = 0;
  a11y.bindPopover(trigger, pop, () => {
    closed++;
    pop.remove();
  });

  assert.equal(trigger.getAttribute("aria-expanded"), "true", "an open popover says so on its trigger");
  await tick();
  assert.equal(document.activeElement, first, "the keyboard enters the panel, on a real control");

  press(first, "Escape");

  assert.equal(closed, 1, "Escape closes it");
  assert.equal(pop.isConnected, false);
  assert.equal(document.activeElement, trigger, "and the trigger has the keyboard back");
  assert.equal(trigger.getAttribute("aria-expanded"), "false");
});

test("Escape on a popover with nothing focusable inside still closes it", async () => {
  const header = document.createElement("div");
  const trigger = header.createEl("button", { text: "Layouts", attr: { type: "button" } });
  const pop = header.createDiv({ cls: "tj-popover" });
  pop.createDiv({ cls: "tj-pop-section", text: "Home layouts" });
  document.body.append(header);

  let closed = 0;
  a11y.bindPopover(trigger, pop, () => {
    closed++;
    pop.remove();
  });
  await tick();
  assert.equal(document.activeElement, pop, "the panel itself takes the keyboard");

  press(pop, "Escape");
  assert.equal(closed, 1);
  assert.equal(document.activeElement, trigger);
});

test("a caller that rebuilds the header leaves the keyboard on the new trigger", async () => {
  let live = (() => {
    const s = surface();
    return s;
  })();
  const bind = () =>
    a11y.bindPopover(live.trigger, live.pop, () => {
      // The dashboard's own close: the surface is rebuilt from state, so every
      // element under it — the trigger included — is replaced.
      live.header.remove();
      live = surface();
    });
  bind();
  await tick();
  assert.equal(document.activeElement, live.first);

  press(live.first, "Escape");
  await tick();

  assert.notEqual(document.activeElement, document.body, "focus is not dropped on the page");
  assert.equal(document.activeElement, live.trigger, "it lands on the trigger the rebuild produced");
});

test("a caller that rebuilds after an await still gets the keyboard back", async () => {
  let live = surface();
  a11y.bindPopover(live.trigger, live.pop, () => {
    live.header.remove();
    setTimeout(() => {
      live = surface();
    }, 10);
  });
  await tick();
  press(live.first, "Escape");
  assert.equal(document.activeElement, document.body, "nothing exists to focus yet");

  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(document.activeElement, live.trigger, "the keyboard follows the rebuild");
});

test("an Escape a control inside already answered does not close the panel", async () => {
  const { trigger, pop, first } = surface();
  const rename = pop.createEl("input", { attr: { type: "text" } });
  let handled = 0;
  rename.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    handled++;
  });
  let closed = 0;
  a11y.bindPopover(trigger, pop, () => closed++);
  await tick();
  press(rename, "Escape");

  assert.equal(handled, 1);
  assert.equal(closed, 0, "the field cancelled its edit; the panel stays open");
  assert.equal(pop.isConnected, true);
  assert.equal(first.isConnected, true);
});

test("a field inside that claimed focus on open keeps it", async () => {
  const { trigger, pop } = surface();
  const rename = pop.createEl("input", { attr: { type: "text" } });
  rename.focus();
  a11y.bindPopover(trigger, pop, () => {});
  await tick();

  assert.equal(document.activeElement, rename, "the rename box, not the first button, has the keyboard");
});

test("a panel opened again replaces its handler instead of stacking one per open", async () => {
  const { trigger, pop, first } = surface();
  let closed = 0;
  // The Accounts group menu keeps its panel and is bound again on every open.
  for (let i = 0; i < 3; i++) a11y.bindPopover(trigger, pop, () => closed++);
  await tick();

  press(first, "Escape");
  assert.equal(closed, 1, "one Escape, one close");
});
