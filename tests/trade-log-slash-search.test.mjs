import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

/**
 * `/` jumps to the search field and Escape leaves it. The handler is registered
 * on the view element once (not inside the render), and it stands down while the
 * trader is already typing — otherwise "/" typed into a symbol filter would be
 * stolen and the query would never contain it.
 */

const source = readFileSync(new URL("../src/views/tradeLogView.ts", import.meta.url), "utf8");

test("the shortcut is registered once, on the view element", () => {
  assert.ok(source.includes('this.registerDomEvent(this.contentEl, "keydown"'));
  assert.ok(!source.includes('document.addEventListener("keydown", (e) => {\n      if (e.key === "/"'), "not a document-level listener");
});

test("it only fires on a bare slash, and never while typing", () => {
  assert.ok(source.includes('if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;'));
  assert.ok(source.includes("if (isTypingTarget(e.target)) return;"));
  assert.ok(source.includes('this.contentEl.querySelector<HTMLInputElement>(".tj-tl-search input")'));
  assert.ok(source.includes("input.select()"), "the existing query is selected, so typing replaces it");
});

test("Escape leaves the field but keeps the query", () => {
  assert.ok(source.includes('if (e.key !== "Escape") return;'));
  assert.ok(source.includes("searchInput.blur();"));
  assert.ok(!/searchInput\.value = ""/.test(source), "Escape must not wipe what was typed");
});
