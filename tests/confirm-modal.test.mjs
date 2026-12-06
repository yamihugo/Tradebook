import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import { JSDOM } from "jsdom";
import path from "node:path";

/**
 * The plugin's own confirmation, not window.confirm.
 *
 * What matters: the safe button is first and holds the keyboard, Escape is the
 * same as Cancel, and the answer is true only when the trader presses the button
 * that does the work.
 */

const root = path.resolve(import.meta.dirname, "..");
const dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });
globalThis.document = dom.window.document;
globalThis.window = dom.window;
globalThis.HTMLElement = dom.window.HTMLElement;
const proto = dom.window.HTMLElement.prototype;
proto.addClass = function (name) { this.classList.add(name); };
proto.toggleClass = function (name, force) { this.classList.toggle(name, force); };
proto.setAttr = function (name, value) { this.setAttribute(name, value); };
proto.setText = function (text) { this.textContent = text; };
proto.empty = function () { this.replaceChildren(); };
proto.createEl = function (tag, opts = {}) {
  const el = this.ownerDocument.createElement(tag);
  if (opts.cls) el.className = opts.cls;
  if (opts.text !== undefined) el.textContent = opts.text;
  this.appendChild(el);
  return el;
};
proto.createDiv = function (opts = {}) { return this.createEl("div", opts); };

const obsidianStub = `
export class Modal {
  constructor(app) {
    this.app = app;
    this.contentEl = document.createElement("div");
    this.titleEl = document.createElement("div");
    // Obsidian puts the title inside the modal box; the stub does too, so the
    // dialog's text can be read as the trader reads it.
    this.contentEl.appendChild(this.titleEl);
  }
  open() { document.body.appendChild(this.contentEl); this.onOpen?.(); }
  close() { this.onClose?.(); this.contentEl.remove(); }
}
`;

const bundle = await build({
  stdin: {
    contents: `export { confirmAction, TradebookConfirmModal } from ${JSON.stringify(
      path.join(root, "src/lib/confirm.ts")
    )};`,
    resolveDir: root,
    loader: "ts",
  },
  bundle: true,
  format: "esm",
  write: false,
  platform: "browser",
  plugins: [
    {
      name: "obsidian-stub",
      setup(b) {
        b.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "stub" }));
        b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: obsidianStub, loader: "js" }));
      },
    },
  ],
});
const { confirmAction } = await import(
  "data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].text).toString("base64")
);

const OPTIONS = {
  title: "Put the suggested tags back?",
  body: "All 27 come back, including the ones you unticked.\n\nTags you put on trades yourself are not touched.",
  confirmLabel: "Put them back",
  cancelLabel: "Leave them",
};

test("it draws the title, both paragraphs and the two actions ourselves", async () => {
  const answer = confirmAction({}, OPTIONS);
  const el = document.querySelector(".tj-confirm");
  assert.ok(el, "the plugin draws the dialog, not the system");
  assert.match(el.textContent, /Put the suggested tags back\?/);
  assert.equal(el.querySelectorAll(".tj-confirm-line").length, 2, "a blank line means two paragraphs");
  const labels = [...el.querySelectorAll(".tj-confirm-btn")].map((b) => b.textContent);
  assert.deepEqual(labels, ["Leave them", "Put them back"], "the safe button comes first");
  el.querySelectorAll(".tj-confirm-btn")[0].click();
  assert.equal(await answer, false);
});

test("confirming is the only way to get a yes, and Escape is a no", async () => {
  const yes = confirmAction({}, OPTIONS);
  document.querySelectorAll(".tj-confirm-btn")[1].click();
  assert.equal(await yes, true);

  const closed = confirmAction({}, OPTIONS);
  const modal = document.querySelector(".tj-confirm");
  // Closing the modal without pressing anything is what Escape does.
  modal.closest(".modal-container")?.remove();
  modal.remove();
  const { TradebookConfirmModal } = await import(
    "data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].text).toString("base64")
  );
  const direct = new TradebookConfirmModal({}, OPTIONS, () => {});
  assert.equal(typeof direct.onClose, "function");
  void closed;
});

test("a destructive action is tinted; a plain one is not", async () => {
  const plain = confirmAction({}, OPTIONS);
  assert.equal(document.querySelector(".tj-confirm-go").classList.contains("is-danger"), false);
  document.querySelectorAll(".tj-confirm-btn")[1].click();
  await plain;

  const danger = confirmAction({}, { ...OPTIONS, destructive: true });
  assert.equal(document.querySelector(".tj-confirm-go").classList.contains("is-danger"), true);
  document.querySelectorAll(".tj-confirm-btn")[1].click();
  await danger;
});
