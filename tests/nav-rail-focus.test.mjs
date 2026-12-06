/**
 * NAV-1 — the main rail must show where the keyboard is.
 *
 * `styles.css` used to collapse `.tj-nav-item:focus-visible` into the shared
 * "paint nothing" group, so a keyboard user had no visible position on the
 * rail. These checks pin the contract the audit asked for; they read the
 * stylesheet because the defect is pure CSS (there is no DOM behaviour to
 * exercise, and the CI image has no browser for computed styles).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8")
  // Comments may contain `{ }` examples; strip them before parsing rules.
  .replace(/\/\*[\s\S]*?\*\//g, "");

/** Every rule whose selector list mentions `needle`, with its declaration block. */
function rulesFor(needle) {
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`([^{}]*${escaped}[^{}]*)\\{([^{}]*)\\}`, "g");
  return [...css.matchAll(pattern)].map((m) => ({
    selector: m[1].trim(),
    body: m[2].trim(),
  }));
}

/** Coarse specificity [ids, classes+attrs+pseudo-classes, elements] — enough for the shipped selectors. */
function specificity(selector) {
  const parts = selector.split(",").map((s) => s.trim());
  return parts.map((s) => {
    const ids = (s.match(/#[\w-]+/g) || []).length;
    const classes = (s.match(/\.[\w-]+|\[[^\]]*\]|:(?!:)[\w-]+(?:\([^)]*\))?/g) || []).length;
    const elements = (s.match(/(?:^|[\s>+~])([a-z][\w-]*)/gi) || []).length;
    return [ids, classes, elements];
  });
}

function outranks(a, b) {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

const ringRule = rulesFor(".tj-nav-item:focus-visible").find((r) => /outline:\s*2px/.test(r.body));

test("keyboard focus on the rail paints the shared 2px accent ring", () => {
  assert.ok(ringRule, "a .tj-nav-item:focus-visible rule declares a 2px outline");
  assert.match(ringRule.body, /outline:\s*2px solid var\(--interactive-accent\)/,
    "the ring reuses the accent rule already defined at the top of the sheet");
  assert.match(ringRule.body, /outline-offset:\s*-2px/,
    "the negative offset keeps the ring inside the row instead of hanging out of it");
});

test("the ring adds no box geometry, so the row cannot shift", () => {
  const declarations = ringRule.body
    .split(";")
    .map((d) => d.trim())
    .filter(Boolean);
  for (const declaration of declarations) {
    assert.match(declaration, /^outline(-offset)?\s*:/,
      `the focus rule may only draw: found "${declaration}"`);
  }
});

test("nothing silences the nav rail outline with !important any more", () => {
  const offenders = rulesFor(".tj-nav-item")
    .filter((r) => /outline\s*:\s*none\s*!important/.test(r.body))
    .map((r) => r.selector);
  assert.deepEqual(offenders, [], "a !important outline reset would beat :focus-visible and hide the ring");
});

test("mouse focus keeps the old look: base and sidebar still reset the outline", () => {
  const base = rulesFor(".tj-nav-item").find((r) => /^\s*\.tj-nav-item\s*$/.test(r.selector));
  assert.ok(base, ".tj-nav-item base rule exists");
  assert.match(base.body, /outline:\s*none/, "a clicked row (no :focus-visible) stays ring-free");

  const sidebarBase = rulesFor(".tj-nav-sidebar .tj-nav-item")
    .find((r) => /^\s*\.tj-nav-sidebar \.tj-nav-item\s*$/.test(r.selector));
  assert.ok(sidebarBase, "the sidebar-scoped row base rule exists");
  assert.match(sidebarBase.body, /outline:\s*none/, "the sidebar row stays ring-free for mouse focus");
});

test("hover and active surfaces are untouched", () => {
  const group = rulesFor(".tj-nav-item:hover").find((r) => /border:\s*none\s*!important/.test(r.body));
  assert.ok(group, "the shared hover/focus/active reset still exists");
  assert.match(group.body, /background:\s*transparent !important/);
  assert.match(group.body, /background-color:\s*transparent !important/);
  assert.match(group.body, /border:\s*none !important/);
  assert.match(group.body, /box-shadow:\s*none !important/);

  const hover = rulesFor(".tj-nav-item:hover").find((r) => /translateX/.test(r.body));
  assert.ok(hover, "the hover nudge still exists");
  assert.match(hover.body, /color:\s*var\(--text-normal\)/);
  assert.match(hover.body, /transform:\s*translateX\(3px\)/);
});

test("one rule wins in both themes: sidebar-scoped and token-driven", () => {
  const selectors = ringRule.selector.split(",").map((s) => s.trim());
  assert.ok(selectors.includes(".tj-nav-item:focus-visible"));
  assert.ok(selectors.includes(".tj-nav-sidebar .tj-nav-item:focus-visible"),
    "the sidebar-scoped selector must out-rank `.tj-nav-sidebar .tj-nav-item { outline: none }`");

  const sidebarRing = specificity(".tj-nav-sidebar .tj-nav-item:focus-visible")[0];
  const sidebarBase = specificity(".tj-nav-sidebar .tj-nav-item")[0];
  assert.ok(outranks(sidebarRing, sidebarBase),
    `ring specificity ${sidebarRing} must beat the later sidebar base ${sidebarBase}`);

  assert.match(ringRule.body, /var\(--interactive-accent\)/,
    "the ring follows the host accent token, so Light and Dark both resolve a visible colour");
  assert.doesNotMatch(ringRule.body, /#[0-9a-f]{3,8}\b/i, "no hardcoded colour that only suits one theme");
  assert.equal(
    /body\.theme-(?:light|dark)[^{}]*\.tj-nav-item:focus-visible/.test(css),
    false,
    "a theme-scoped override would make one theme lose the ring",
  );
});
