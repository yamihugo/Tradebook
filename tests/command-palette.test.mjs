import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

/**
 * What the command palette offers.
 *
 * Obsidian prefixes each command with the plugin name, so the part we control is
 * the half a trader types after Ctrl+P. These checks pin the vocabulary and the
 * rule that shapes it: no default hotkeys, because they collide with the user's
 * own bindings.
 */
const source = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
const start = source.indexOf("this.addCommand({");
const end = source.indexOf("this.addSettingTab(");
const block = source.slice(start, end);

const commands = [...block.matchAll(/id:\s*"([^"]+)",\s*\n\s*name:\s*"([^"]+)"/g)].map((m) => ({
  id: m[1],
  name: m[2],
}));

const nameOf = (id) => commands.find((c) => c.id === id)?.name;

test("the palette uses the words a trader would type", () => {
  assert.equal(nameOf("add-trade"), "Add trade");
  assert.equal(nameOf("import-csv"), "Import trades (CSV or XLSX)");
  assert.equal(nameOf("open-home"), "Go to home");
  assert.equal(nameOf("open-trade-log"), "Open trade log");
  assert.equal(nameOf("open-accounts"), "Open accounts");
});

test("a command that needs a target opens a picker", () => {
  assert.equal(nameOf("goto-trade"), "Go to trade…");
  assert.equal(nameOf("open-account"), "Open account…");
  assert.ok(block.includes("openTradePicker("), "Go to trade… must open the picker");
  assert.ok(block.includes("openAccountPicker("), "Open account… must open the picker");
});

test("no internal vocabulary leaks into a command name", () => {
  for (const { name } of commands) {
    assert.doesNotMatch(name, /widget|surface|module|panel|entity/i, `"${name}" reads as internal`);
  }
});

test("no command ships a default hotkey", () => {
  // Obsidian: "Avoid setting default hot keys… highly likely to conflict."
  // The user binds whatever they want in Settings → Hotkeys, which reads this list.
  assert.doesNotMatch(block, /hotkeys\s*:/);
});

test("every command has a name and no duplicates", () => {
  assert.ok(commands.length >= 10, `expected at least 10 commands, found ${commands.length}`);
  const ids = commands.map((c) => c.id);
  assert.equal(new Set(ids).size, ids.length, "duplicate command id");
  for (const { id, name } of commands) assert.ok(name.trim().length > 0, `${id} has no name`);
});
