import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

/**
 * The exit-reason list stores an id in the note and shows a label. An existing
 * trade already holds one of these ids, so the id set is frozen: a label may be
 * rewritten for readability, a stored value may not move.
 */
const source = readFileSync(new URL("../src/views/tradeDetailView.ts", import.meta.url), "utf8");
const block = source.slice(source.indexOf("const reasonChoices"), source.indexOf("const legacyExitLabels"));
const choices = [...block.matchAll(/\{ id: "([^"]+)", label: "([^"]+)" \}/g)].map((m) => ({
  id: m[1],
  label: m[2],
}));

const FROZEN_IDS = [
  "stop/invalidation reached",
  "target/planned objective reached",
  "breakeven/scratch exit",
  "trailing/managed stop",
  "thesis/setup no longer valid",
  "time/session ended",
  "market/news context changed",
  "risk/comfort changed",
  "forced/external close",
  "mixed/multiple reasons",
  "other",
];

test("the stored ids never change, because notes already hold them", () => {
  assert.deepEqual(choices.map((c) => c.id), FROZEN_IDS);
});

test("every label is short enough to scan in a list of eleven", () => {
  for (const { id, label } of choices) {
    assert.ok(label.length <= 22, `"${label}" (${id}) is too long to scan`);
    assert.notEqual(label, id, `${id} shows its raw id instead of a label`);
  }
});

test("no label repeats, so two options cannot be confused", () => {
  const labels = choices.map((c) => c.label);
  assert.equal(new Set(labels).size, labels.length);
});
