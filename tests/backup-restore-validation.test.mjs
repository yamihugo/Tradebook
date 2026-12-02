import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { mkdtempSync } from "node:fs";
import path from "node:path";
import os from "node:os";

/**
 * A restore replaces the whole journal in one go, so a backup that is damaged
 * anywhere must be refused before settings are written. These tests pin the
 * order: validate the payload, then snapshot, then apply. `data.json` is the
 * settings file; byte-identical afterwards is the only acceptable outcome for a
 * refused restore.
 */
const root = path.resolve(import.meta.dirname, "..");
const out = path.join(mkdtempSync(path.join(os.tmpdir(), "backup-restore-")), "main.cjs");
await build({
  entryPoints: [path.join(root, "src/main.ts")],
  bundle: true,
  platform: "node",
  format: "cjs",
  outfile: out,
  loader: { ".png": "dataurl" },
  plugins: [
    {
      name: "obsidian",
      setup(b) {
        b.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "stub" }));
        b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
          loader: "js",
          contents: `export class Modal {} export class Plugin {} export class ItemView {} export class PluginSettingTab {} export class Notice {} export class TFile {} export class TFolder {} export class Setting {} export class Menu {} export class MarkdownView {} export class FuzzySuggestModal {} export class SuggestModal {} export class Component {} export class View {} export class App {} export const normalizePath=x=>x, setIcon=()=>{}, addIcon=()=>{}, debounce=x=>x, requestUrl=()=>{}, apiVersion='1', Platform={}, MarkdownRenderer={};`,
        }));
      },
    },
  ],
});
const Plugin = createRequire(import.meta.url)(out).default;

const ORIGINAL_DATA = '{\n  "propAccounts": [{ "id": "keep-me" }]\n}\n';

function makePlugin() {
  const files = new Map();
  files.set("data.json", ORIGINAL_DATA);
  const snapshotWrites = [];
  const adapter = {
    async write(p, content) {
      snapshotWrites.push(p);
      files.set(p, content);
    },
    async exists(p) {
      return files.has(p);
    },
    async mkdir(p) {
      files.set(p, { dir: true });
    },
  };
  const vault = {
    configDir: ".obsidian",
    adapter,
    getAbstractFileByPath(p) {
      return files.get(p) ?? null;
    },
    async create(p, content) {
      files.set(p, content);
    },
  };
  const plugin = Object.create(Plugin.prototype);
  plugin.app = { vault };
  plugin.manifest = { dir: ".obsidian/plugins/tradebook", version: "1.1.2" };
  plugin.settings = JSON.parse(ORIGINAL_DATA);
  plugin.applyTypePrefs = () => {};
  plugin.saveSettings = async () => {
    await adapter.write("data.json", JSON.stringify(plugin.settings));
  };
  plugin.clearTradeCache = () => {};
  plugin.reloadAllViews = async () => {};
  return { plugin, files, snapshotWrites };
}

function payloadWith(notes) {
  return {
    kind: "tradebook-backup",
    version: 1,
    exportedAt: "2026-12-01T12:00:00.000Z",
    pluginVersion: "1.1.2",
    settings: { propAccounts: [{ id: "from-backup", name: "Restored", type: "eval", size: 50000 }] },
    notes,
    counts: { accounts: 1, archived: 0, trades: Array.isArray(notes) ? notes.length : 0, payouts: 0, deposits: 0 },
  };
}

const cases = [
  ["notes is a string", "x", /notes list/],
  ["notes is null", null, /notes list/],
  ["a note is missing its text", [{ path: "Tradebook/2026/09/trades/a.md" }], /no text/],
];

for (const [label, notes, message] of cases) {
  test(`a refused restore leaves data.json byte-identical when ${label}`, async () => {
    const { plugin, files, snapshotWrites } = makePlugin();
    await assert.rejects(
      () => plugin.applyBackup(payloadWith(notes), { restoreNotes: true }),
      (err) => {
        assert.match(err.message, message);
        return true;
      },
      "the malformed backup must be reported, not half-applied"
    );
    assert.equal(files.get("data.json"), ORIGINAL_DATA, "settings on disk were not touched");
    assert.ok(!snapshotWrites.includes("data.json"), "the settings file was never written");
    assert.equal(files.has("Tradebook/2026/09/trades/a.md"), false, "no note was created");
  });
}

test("a valid backup still replaces settings and fills missing notes", async () => {
  const { plugin, files, snapshotWrites } = makePlugin();
  const payload = payloadWith([
    { path: "Tradebook/2026/09/trades/a.md", content: "---\ntype: trade\n---\n" },
  ]);
  const result = await plugin.applyBackup(payload, { restoreNotes: true });

  assert.equal(result.accounts, 1);
  assert.equal(result.notesRestored, 1);
  assert.equal(result.notesKept, 0);
  const saved = JSON.parse(files.get("data.json"));
  assert.equal(saved.propAccounts[0].id, "from-backup", "settings come from the backup");
  assert.equal(files.get(payload.notes[0].path), payload.notes[0].content, "the missing note is created");
  assert.ok(snapshotWrites.some((p) => /^\.obsidian\/plugins\/tradebook\/data\.pre-import-\d+\.json$/.test(p)), "the undo snapshot is still taken");
  assert.match(result.snapshot, /^\.obsidian\/plugins\/tradebook\/data\.pre-import-\d+\.json$/);
});
