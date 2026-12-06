import assert from "node:assert/strict";
import { build } from "esbuild";
import { test } from "node:test";

const result = await build({
  entryPoints: { a11y: new URL("../src/lib/a11y.ts", import.meta.url).pathname },
  bundle: true,
  format: "esm",
  platform: "browser",
  write: false,
  outdir: "bundle",
});
const a11y = await import(
  `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`
);

/** A minimal element: just what activatable touches, so no DOM is needed. */
const element = (over = {}) => {
  const listeners = new Map();
  const el = {
    tabIndex: -1,
    attrs: {},
    hasAttribute(name) {
      return name in this.attrs;
    },
    getAttribute(name) {
      return this.attrs[name] ?? null;
    },
    setAttribute(name, value) {
      this.attrs[name] = String(value);
    },
    addEventListener(type, fn) {
      listeners.set(type, [...(listeners.get(type) ?? []), fn]);
    },
    removeEventListener(type, fn) {
      listeners.set(type, (listeners.get(type) ?? []).filter((f) => f !== fn));
    },
    fire(type, event = {}) {
      const payload = { preventDefault() {}, ...event };
      for (const fn of listeners.get(type) ?? []) fn(payload);
      return payload;
    },
    listenerCount(type) {
      return (listeners.get(type) ?? []).length;
    },
    ...over,
  };
  return el;
};

const key = (name) => ({ key: name, target: null });

test("a plain element becomes focusable, says what it is, and opens on Enter", () => {
  const el = element();
  let opened = 0;
  a11y.activatable(el, () => opened++);

  assert.equal(el.tabIndex, 0, "a clickable div must be reachable with Tab");
  assert.equal(el.attrs.role, "button");
  assert.equal(el.listenerCount("click"), 1);
  assert.equal(el.listenerCount("keydown"), 1);

  let prevented = false;
  el.fire("keydown", { key: "Enter", target: null, preventDefault: () => (prevented = true) });
  assert.equal(opened, 1);
  assert.equal(prevented, true, "Enter is prevented, not left to the page");
});

test("Space opens it too, and is prevented from scrolling the page", () => {
  const el = element();
  let opened = 0;
  a11y.activatable(el, () => opened++);
  let prevented = false;
  el.fire("keydown", { key: " ", target: null, preventDefault: () => (prevented = true) });
  assert.equal(opened, 1);
  assert.equal(prevented, true);
});

test("a click on a real control inside the row does not also open the row", () => {
  const el = element();
  let opened = 0;
  const innerButton = { closest: () => innerButton, tagName: "BUTTON" };
  a11y.activatable(el, () => opened++);

  el.fire("click", { target: innerButton });
  assert.equal(opened, 0, "the row must not fire when a button inside it was clicked");

  // A click on a plain child (text, a span) still opens the row.
  const span = { closest: () => null };
  el.fire("click", { target: span });
  assert.equal(opened, 1);
});

test("Enter inside an inner control is left to that control", () => {
  const el = element();
  let opened = 0;
  const innerButton = { closest: () => innerButton };
  a11y.activatable(el, () => opened++);
  el.fire("keydown", { key: "Enter", target: innerButton, preventDefault() {} });
  assert.equal(opened, 0);
});

test("a disabled surface stays focusable but does nothing", () => {
  const el = element();
  let opened = 0;
  let disabled = true;
  a11y.activatable(el, () => opened++, { disabled: () => disabled });

  el.fire("click", { target: null });
  el.fire("keydown", key("Enter"));
  assert.equal(opened, 0);

  disabled = false;
  el.fire("keydown", key("Enter"));
  assert.equal(opened, 1);
});

test("the disposer detaches both listeners, so a rebuilt row does not stack handlers", () => {
  const el = element();
  let opened = 0;
  const dispose = a11y.activatable(el, () => opened++);
  dispose();
  assert.equal(el.listenerCount("click"), 0);
  assert.equal(el.listenerCount("keydown"), 0);
  el.fire("keydown", key("Enter"));
  assert.equal(opened, 0);
});

test("an existing role or tabindex is respected, not overwritten", () => {
  const el = element({ attrs: { role: "link", tabindex: "0" } });
  a11y.activatable(el, () => {});
  assert.equal(el.attrs.role, "link");
  assert.equal(el.attrs.tabindex, "0");
});

// ---- typing targets: a view-level key handler must stand down ----

const fake = (over = {}) => ({
  isContentEditable: false,
  closest: () => null,
  ...over,
});

test("a plain element is not a typing target", () => {
  assert.equal(a11y.isTypingTarget(fake()), false);
  assert.equal(a11y.isTypingTarget(null), false);
});

test("contenteditable is a typing target, even though it is a div", () => {
  // The review editor and the annotation box are contenteditable. The old guard
  // only knew INPUT/TEXTAREA/SELECT, so ←/→ jumped to another trade mid-review.
  assert.equal(a11y.isTypingTarget(fake({ isContentEditable: true })), true);
  assert.equal(a11y.isTypingTarget(fake({ closest: () => ({ tagName: "DIV" }) })), true);
});

test("the arrow keys inside a text field belong to the caret", () => {
  for (const tag of ["input", "textarea", "select", "[contenteditable='true']"]) {
    assert.equal(a11y.isTypingTarget(fake({ closest: (sel) => (sel.includes(tag) ? { tagName: tag } : null) })), true);
  }
});
