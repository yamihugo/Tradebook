import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

/**
 * The backup writer is the one file a person trusts with the whole journal, so
 * its two failure modes are pinned here: a half-written file never appears
 * under the good name, and a second export on the same day never replaces the
 * first. Retention is exercised on a synthetic folder so the count is exact.
 *
 * Two layers:
 *  · `backup.*` — the rules in `src/lib/backup.ts`, against an in-memory folder.
 *  · `Plugin`   — the real `exportEverything` from `src/main.ts`, bundled with
 *                 only Obsidian's host classes stubbed, so the wiring is not
 *                 taken on trust.
 */

const root = path.resolve(import.meta.dirname, "..");

const libBundle = await build({
  entryPoints: { backup: path.join(root, "src/lib/backup.ts") },
  bundle: true,
  format: "esm",
  platform: "browser",
  outdir: "bundle",
  write: false,
});
const backup = await import(
  `data:text/javascript;base64,${Buffer.from(libBundle.outputFiles[0].text).toString("base64")}`
);

const mainOut = path.join(mkdtempSync(path.join(tmpdir(), "backup-atomic-")), "main.cjs");
await build({
  entryPoints: [path.join(root, "src/main.ts")],
  bundle: true,
  platform: "node",
  format: "cjs",
  outfile: mainOut,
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
const Plugin = createRequire(import.meta.url)(mainOut).default;

const FOLDER = "Tradebook/_tradebook/backups";

/** An in-memory vault folder whose writes can be made to fail the ways disks do. */
function memoryFolder(seed = {}) {
  const files = new Map(Object.entries(seed));
  const adapter = {
    failNextWrite: false,
    truncateWrites: false,
    async exists(p) {
      return files.has(p);
    },
    async mkdir() {},
    async read(p) {
      if (!files.has(p)) throw new Error(`no such file: ${p}`);
      return files.get(p);
    },
    async write(p, data) {
      if (adapter.failNextWrite) {
        // A full disk: part of the bytes land, then the write throws.
        files.set(p, data.slice(0, Math.min(24, data.length)));
        throw new Error("synthetic write failure: disk full");
      }
      files.set(p, adapter.truncateWrites ? data.slice(0, Math.max(0, data.length - 11)) : data);
    },
    async remove(p) {
      files.delete(p);
    },
    async rename(from, to) {
      if (!files.has(from)) throw new Error(`no such file: ${from}`);
      files.set(to, files.get(from));
      files.delete(from);
    },
    async list(folder) {
      return { files: [...files.keys()].filter((p) => p.startsWith(`${folder}/`)) };
    },
  };
  return { adapter, files };
}

function bootPlugin(adapter, notes = []) {
  const plugin = Object.create(Plugin.prototype);
  plugin.app = {
    vault: {
      adapter,
      getFiles: () => notes.map((n) => ({ extension: "md", path: n.path })),
      cachedRead: async (file) => notes.find((n) => n.path === file.path).content,
    },
  };
  plugin.settings = { tradesFolder: "Tradebook", propAccounts: [], archivedAccounts: [], payouts: [], deposits: [] };
  plugin.manifest = { version: "1.1.2" };
  return plugin;
}

const at = (day, hours = 14, minutes = 30, seconds = 5) => new Date(2026, 10, day, hours, minutes, seconds);

test("the first export of a day keeps the plain name; the second carries the clock time", () => {
  const names = [...backup.backupNameCandidates(at(1))];
  assert.equal(names[0], "tradebook-backup-2026-11-01.json");
  assert.equal(names[1], "tradebook-backup-2026-11-01-143005.json");
  assert.equal(names[2], "tradebook-backup-2026-11-01-143005-2.json", "a same-second third export still cannot collide");
});

test("a thrown write leaves no file at the final name and the previous backup intact", async () => {
  const original = `${FOLDER}/tradebook-backup-2026-11-01.json`;
  const { adapter, files } = memoryFolder({ [original]: '{"old":true}' });
  adapter.failNextWrite = true;

  await assert.rejects(
    backup.writeBackupWithRotation(adapter, FOLDER, '{"new":true}', { when: at(1) }),
    /disk full/
  );
  assert.equal(files.get(original), '{"old":true}', "the good file keeps every byte it had");
  assert.equal(files.size, 1, "no partial file under a second name either");
  assert.equal(await adapter.exists(`${original}.part`), false, "the temp file is cleaned up");
});

test("a short write is caught by the read-back and never renamed into place", async () => {
  const { adapter, files } = memoryFolder();
  adapter.truncateWrites = true;
  const target = `${FOLDER}/tradebook-backup-2026-11-01.json`;
  const json = JSON.stringify({ hello: "world", padding: "x".repeat(200) });

  await assert.rejects(backup.writeBackupAtomically(adapter, target, json), /incomplete/);
  assert.equal(await adapter.exists(target), false, "a truncated payload never reaches the good name");
  assert.equal(await adapter.exists(`${target}.part`), false, "the temp file is cleaned up");
  assert.equal(files.size, 0);
});

test("the file only reaches its final name through the rename, after the read-back", async () => {
  const { adapter, files } = memoryFolder();
  const target = `${FOLDER}/tradebook-backup-2026-11-01.json`;
  const steps = [];
  const write = adapter.write;
  const read = adapter.read;
  const rename = adapter.rename;
  adapter.write = async (p, data) => {
    steps.push(["write", p]);
    return write(p, data);
  };
  adapter.read = async (p) => {
    steps.push(["read", p]);
    return read(p);
  };
  adapter.rename = async (from, to) => {
    steps.push(["rename", from, to]);
    return rename(from, to);
  };

  await backup.writeBackupAtomically(adapter, target, '{"ok":true}');
  assert.deepEqual(steps, [
    ["write", `${target}.part`],
    ["read", `${target}.part`],
    ["rename", `${target}.part`, target],
  ]);
  assert.equal(files.get(target), '{"ok":true}');
});

test("two exports on the same day both survive", async () => {
  const { adapter, files } = memoryFolder();
  const first = await backup.writeBackupWithRotation(adapter, FOLDER, '{"n":1}', { when: at(1) });
  const second = await backup.writeBackupWithRotation(adapter, FOLDER, '{"n":2}', { when: at(1) });

  assert.notEqual(first.path, second.path);
  assert.equal(first.path, `${FOLDER}/tradebook-backup-2026-11-01.json`);
  assert.equal(second.path, `${FOLDER}/tradebook-backup-2026-11-01-143005.json`);
  assert.equal(files.get(first.path), '{"n":1}', "the second export does not overwrite the first");
  assert.equal(files.get(second.path), '{"n":2}');
});

test("retention after nine exports leaves the seven newest, deleting the oldest first", async () => {
  const seed = {};
  for (let day = 1; day <= 8; day++) {
    seed[`${FOLDER}/tradebook-backup-2026-11-0${day}.json`] = `{"day":${day}}`;
  }
  const { adapter, files } = memoryFolder(seed);
  const ninth = await backup.writeBackupWithRotation(adapter, FOLDER, '{"day":9}', { when: at(9), keep: 7 });

  assert.deepEqual(ninth.pruned, [
    "tradebook-backup-2026-11-01.json",
    "tradebook-backup-2026-11-02.json",
  ]);
  assert.equal([...files.keys()].filter((p) => p.startsWith(`${FOLDER}/tradebook-backup-`)).length, 7);
  assert.equal(files.has(`${FOLDER}/tradebook-backup-2026-11-03.json`), true);
  assert.equal(files.has(ninth.path), true);
});

test("a manual-marked backup is never pruned, and files that are not ours are left alone", async () => {
  const seed = {};
  for (let day = 1; day <= 7; day++) {
    seed[`${FOLDER}/tradebook-backup-2026-11-0${day}.json`] = `{"day":${day}}`;
  }
  seed[`${FOLDER}/tradebook-backup-2026-11-01-manual.json`] = '{"kept":true}';
  seed[`${FOLDER}/notes.json`] = "not ours";
  const { adapter, files } = memoryFolder(seed);
  const written = await backup.writeBackupWithRotation(adapter, FOLDER, '{"day":8}', { when: at(8), keep: 7 });

  assert.deepEqual(written.pruned, ["tradebook-backup-2026-11-01.json"], "the oldest unmarked export goes");
  assert.equal(files.get(`${FOLDER}/tradebook-backup-2026-11-01-manual.json`), '{"kept":true}');
  assert.equal(files.get(`${FOLDER}/notes.json`), "not ours");
});

test("a name retention deleted is not recycled by the next export on that day", async () => {
  const { adapter, files } = memoryFolder();
  const first = await backup.writeBackupWithRotation(adapter, FOLDER, '{"n":1}', { when: at(1) });
  for (let i = 2; i <= 8; i++) {
    await backup.writeBackupWithRotation(adapter, FOLDER, `{"n":${i}}`, { when: at(1) });
  }
  assert.equal(files.has(first.path), false, "eight exports pruned the plain dated file");
  const ninth = await backup.writeBackupWithRotation(adapter, FOLDER, '{"n":9}', { when: at(1) });
  assert.notEqual(ninth.path, first.path, "the freed plain name is not reused under the newer exports");
  assert.ok(backup.backupSortKey(ninth.path.split("/").pop()) > backup.backupSortKey("tradebook-backup-2026-11-01-143005-7.json"));
});

test("an export still lands when the clock reads before the newest same-day backup", async () => {
  const { adapter, files } = memoryFolder();
  const at1600 = await backup.writeBackupWithRotation(adapter, FOLDER, '{"n":1}', { when: new Date(2026, 10, 5, 16, 0, 0) });
  const at1605 = await backup.writeBackupWithRotation(adapter, FOLDER, '{"n":2}', { when: new Date(2026, 10, 5, 16, 5, 0) });
  // DST fall-back, an NTP step backwards or a timezone change moves local time
  // from 16:05 to 15:00 on the same date. Every clock-derived name now sorts at
  // or before the 16:05 backup, but the export must still be written.
  const at1500 = await backup.writeBackupWithRotation(adapter, FOLDER, '{"n":3}', { when: new Date(2026, 10, 5, 15, 0, 0) });

  assert.equal(files.get(at1600.path), '{"n":1}');
  assert.equal(files.get(at1605.path), '{"n":2}');
  assert.equal(files.get(at1500.path), '{"n":3}', "the export lands even though the clock went backwards");
  assert.equal(files.size, 3, "nothing was replaced and nothing was pruned");
  assert.ok(
    backup.backupSortKey(at1500.path.split("/").pop()) >
      backup.backupSortKey("tradebook-backup-2026-11-05-160500.json"),
    "the fresh name sorts after the newest existing backup, so retention keeps it"
  );
});

test("a manual keep with a later time does not block that day's exports", async () => {
  const kept = `${FOLDER}/tradebook-backup-2026-11-05-235959-manual.json`;
  const { adapter, files } = memoryFolder({ [kept]: '{"keep":true}' });
  const written = await backup.writeBackupWithRotation(adapter, FOLDER, '{"n":1}', { when: new Date(2026, 10, 5, 12, 0, 0) });

  assert.equal(files.get(kept), '{"keep":true}', "the manual keep is byte-identical");
  assert.equal(files.get(written.path), '{"n":1}', "the export still lands under a fresh name");
  assert.ok(
    backup.backupSortKey(written.path.split("/").pop()) > backup.backupSortKey("tradebook-backup-2026-11-05-235959-manual.json"),
    "and it sorts after the keep, so it is not treated as the oldest"
  );
});

test("a stale listing never renames over a backup it failed to report", async () => {
  const hidden = `${FOLDER}/tradebook-backup-2026-11-01.json`;
  const { adapter, files } = memoryFolder({ [hidden]: '{"old":true}' });
  adapter.list = async () => ({ files: [] }); // a stale listing forgets the file exists
  const written = await backup.writeBackupWithRotation(adapter, FOLDER, '{"new":true}', { when: at(1) });

  assert.equal(files.get(hidden), '{"old":true}', "the hidden backup is not renamed over");
  assert.notEqual(written.path, hidden);
  assert.equal(files.get(written.path), '{"new":true}');
});

test("production export: two exports on the same day both survive, the first keeps its notes", async () => {
  const { adapter, files } = memoryFolder();
  const notes = [{ path: "Tradebook/2026/09/trades/a.md", content: "---\ntype: trade\n---\nA\n" }];
  const plugin = bootPlugin(adapter, notes);

  const first = await plugin.exportEverything();
  const second = await plugin.exportEverything();

  assert.notEqual(first.path, second.path);
  assert.equal(files.size, 2);
  const kept = JSON.parse(files.get(first.path));
  assert.equal(kept.notes[0].content, notes[0].content, "the first export's note bytes are still there");
  const later = JSON.parse(files.get(second.path));
  assert.equal(later.notes[0].path, notes[0].path);
});

test("production export: a thrown write leaves no file at the final name and the previous backup intact", async () => {
  const original = `${FOLDER}/tradebook-backup-2026-11-01.json`;
  const { adapter, files } = memoryFolder({ [original]: '{"old":true}' });
  const plugin = bootPlugin(adapter);
  adapter.failNextWrite = true;

  await assert.rejects(plugin.exportEverything(), /disk full/);
  assert.equal(files.get(original), '{"old":true}');
  assert.equal(files.size, 1, "no truncated backup under the good name, and no leftover temp");
});

test("production export: nine exports leave seven files", async () => {
  const { adapter, files } = memoryFolder();
  const plugin = bootPlugin(adapter);
  const paths = [];
  for (let i = 0; i < 9; i++) paths.push((await plugin.exportEverything()).path);

  assert.equal(files.size, 7);
  assert.equal(files.has(paths[0]), false, "the oldest export is the one deleted");
  assert.equal(files.has(paths[1]), false);
  for (const kept of paths.slice(2)) assert.equal(files.has(kept), true);
  assert.equal(new Set(paths).size, 9, "every export got its own name");
});
