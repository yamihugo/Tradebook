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
  setCssStyles(styles) {
    for (const [name, value] of Object.entries(styles)) {
      if (value === "") this.style.removeProperty(name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`));
      else this.style[name] = value;
    }
  },
});

const built = await build({
  entryPoints: [new URL("../src/lib/dropdown.ts", import.meta.url).pathname],
  bundle: true,
  format: "esm",
  platform: "browser",
  write: false,
  plugins: [
    {
      name: "stub-tips",
      setup(builder) {
        builder.onResolve({ filter: /^\.\/tip$/ }, () => ({ path: "tip", namespace: "stub" }));
        builder.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
          contents: "export const attachTip = () => {};",
          loader: "js",
        }));
      },
    },
  ],
});
const dropdown = await import(
  `data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString("base64")}`
);

const ITEMS = [
  { id: "funded", label: "Funded" },
  { id: "eval", label: "Evaluation" },
];
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const pointerClick = (target) => {
  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
    target.dispatchEvent(new win.MouseEvent(type, { bubbles: true, cancelable: true, button: 0 }));
  }
};

test.beforeEach(() => {
  document.body.replaceChildren();
});

/**
 * The add-trade panel in miniature: a field whose picker redraws the whole
 * panel when a value is chosen, exactly as `renderBody()` does.
 */
function panelWithPicker({ rebuild }) {
  const panel = document.body.createDiv({ cls: "tj-add-form" });
  const state = { value: "funded", button: null };
  const render = () => {
    panel.empty();
    const field = panel.createDiv({ cls: "tj-add-f" });
    const ctl = field.createDiv({ cls: "tj-add-ctl" });
    const wrap = dropdown.mountDropdown(
      ctl,
      ITEMS,
      state.value,
      (id) => {
        state.value = id;
        return rebuild(render);
      },
      { placeholder: "Account…" }
    );
    state.button = wrap.querySelector(".tj-mg-dd-btn");
  };
  render();
  return { panel, state };
}

async function chooseOption(label) {
  const trigger = document.querySelector(".tj-mg-dd-btn");
  pointerClick(trigger);
  const list = document.querySelector(".tj-mg-dd-list.is-portal");
  assert.ok(list, "the list is open");
  const option = [...list.querySelectorAll("[data-dd-value]")].find((row) => row.textContent.includes(label));
  assert.ok(option, `${label} is on the list`);
  pointerClick(option);
  await tick();
}

test("a picker that redraws its panel keeps the keyboard on the picker", async () => {
  const { state } = panelWithPicker({ rebuild: (render) => void render() });
  await chooseOption("Evaluation");

  assert.equal(state.value, "eval");
  assert.notEqual(document.activeElement, document.body, "focus is not dropped on the page");
  assert.equal(document.activeElement, state.button, "it is on the rebuilt picker");
});

test("a picker whose panel redraws after an await still gets the keyboard back", async () => {
  // Deterministic on purpose: the redraw is handed to the test and fired after an
  // await instead of being scheduled on a timer. The timer version still asserted
  // nothing wrong, but under a parallel suite it occasionally fired after the
  // bounded wait and reported a failure that was the clock's, not the code's.
  let redraw = null;
  const { state } = panelWithPicker({ rebuild: (render) => { redraw = render; } });
  await chooseOption("Evaluation");

  const before = state.button;
  assert.equal(document.activeElement, before, "the old picker still holds the keyboard");
  assert.ok(typeof redraw === "function", "the panel asked for a redraw");

  await Promise.resolve();
  redraw();
  await tick();

  assert.notEqual(state.button, before, "the panel was rebuilt");
  assert.equal(document.activeElement, state.button, "the keyboard followed the picker");
});

test("onChange can name the control that should take the keyboard instead", async () => {
  const target = document.body.createDiv({ cls: "tj-symbol-note" });
  const input = target.createEl("input", { attr: { type: "text" } });
  panelWithPicker({ rebuild: () => input });

  await chooseOption("Evaluation");
  assert.equal(document.activeElement, input);
});

test("a picker whose caller only stores the value keeps focus on its own button", async () => {
  const panel = document.body.createDiv();
  const ctl = panel.createDiv({ cls: "tj-add-ctl" });
  const wrap = dropdown.mountDropdown(ctl, ITEMS, "funded", () => {});
  const trigger = wrap.querySelector(".tj-mg-dd-btn");
  trigger.focus();

  await chooseOption("Evaluation");
  assert.equal(document.activeElement, trigger, "nothing was rebuilt, so nothing moved");
});
