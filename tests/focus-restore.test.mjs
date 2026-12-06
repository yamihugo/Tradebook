import assert from "node:assert/strict";
import { build } from "esbuild";
import { test } from "node:test";

/**
 * The Add Trade panel rebuilds its whole form after each pick, because the money
 * below it depends on the answer. Before this, the rebuild dropped focus to
 * <body> and the reader had to Tab back in from the top of the page.
 *
 * The rule is tested here without a DOM: a control is remembered by the key it
 * carries, or by its place in the focus order, and a rebuild of a different shape
 * leaves focus alone rather than landing on the wrong field.
 */

const bundle = await build({
  entryPoints: { focus: new URL("../src/lib/focusRestore.ts", import.meta.url).pathname },
  bundle: true,
  format: "esm",
  platform: "neutral",
  write: false,
});
const { focusablesOf, placeOf, restoreTargetOf } = await import(
  `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`
);

/** The minimum an element has to be for the rule: a key, a tab index, a liveness flag. */
const el = (label, extra = {}) => ({
  label,
  getAttribute: (name) => (name === "aria-label" ? label : null),
  dataset: {},
  tabIndex: 0,
  hasAttribute: () => false,
  ...extra,
});

test("a rebuild keeps the reader on the control they were using", () => {
  const before = [el("Account"), el("Contract"), el("Strategy"), el("Quantity")];
  const active = before[1];
  const place = placeOf(focusablesOf(before), active);
  const after = [el("Account"), el("Contract"), el("Strategy"), el("Quantity")];
  assert.equal(restoreTargetOf(focusablesOf(after), place), after[1]);
  assert.equal(restoreTargetOf(focusablesOf(after), place).label, "Contract");
});

test("the key wins over the position when the form grew a control above", () => {
  // Picking a copier account adds a row above the contract field: the position
  // moves, the control does not. Restoring by position would land on Account.
  const before = [el("Account"), el("Contract")];
  const place = placeOf(focusablesOf(before), before[1]);
  const after = [el("Account"), el("Copy ratio"), el("Contract")];
  assert.equal(restoreTargetOf(focusablesOf(after), place).label, "Contract");
});

test("a disabled or removed-from-order control is never a restore target", () => {
  const before = [el("Account"), el("Contract")];
  const place = placeOf(focusablesOf(before), before[0]);
  const after = [el("Account", { hasAttribute: (n) => n === "disabled" }), el("Contract")];
  const target = restoreTargetOf(focusablesOf(after), place);
  assert.equal(target, null, "focus stays where it is rather than jumping to the next field");
});

test("a key that vanished from the rebuilt form does not fall back to a position", () => {
  // The account picker disappears when the journal has no accounts: putting focus
  // on whatever now sits in that slot would be worse than leaving it alone.
  const before = [el("Account"), el("Contract")];
  const place = placeOf(focusablesOf(before), before[0]);
  const after = [el("Contract")];
  assert.equal(restoreTargetOf(focusablesOf(after), place), null);
});

test("focus outside the form is not claimed, and no place means no move", () => {
  const list = [el("Account")];
  assert.equal(placeOf(list, null), null, "focus in a dialog or on <body> is not a form place");
  assert.equal(placeOf(list, el("Elsewhere")), null, "a control that is not in the form is not its place");
  assert.equal(restoreTargetOf(list, null), null);
});

test("the caret is carried, so an edit continues where it stopped", () => {
  const before = [el("Account")];
  const place = placeOf(focusablesOf(before), before[0], () => 7);
  assert.equal(place.caret, 7);
  const after = [el("Account")];
  const target = restoreTargetOf(focusablesOf(after), place);
  assert.equal(target.label, "Account");
});

test("the panel actually uses the rule", async () => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(new URL("../src/views/addTradePanel.ts", import.meta.url), "utf8");
  assert.ok(source.includes("restoreTargetOf(focusablesOf(focusable()), place)"), "the panel hands the place back");
  assert.match(source, /preventScroll: true/);
});
