import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import { createRequire } from "node:module";
import path from "node:path";
import { JSDOM } from "jsdom";

/**
 * The surface, not the engine.
 *
 * Two promises are checked here:
 *
 *  1. Settings shows two rows that cannot be mistaken for each other — the
 *     in-vault copy (a **snapshot**, which dies with the vault) and the manual
 *     export (a **backup**, the file a person keeps somewhere else). The words
 *     are the contract, so they are asserted, not just the row names.
 *  2. The restore screen's supporting library speaks the same language, offers
 *     only what the plan really does, and writes notes through the Vault API —
 *     never the adapter — as Obsidian's guidelines ask.
 */

const root = path.resolve(import.meta.dirname, "..");

const dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });
globalThis.document = dom.window.document;
globalThis.window = dom.window;
globalThis.HTMLElement = dom.window.HTMLElement;
globalThis.KeyboardEvent = dom.window.KeyboardEvent;
const proto = dom.window.HTMLElement.prototype;
proto.createEl = function (tag, opts = {}) {
  const el = this.ownerDocument.createElement(tag);
  if (opts.cls) el.className = opts.cls;
  if (opts.text !== undefined) el.textContent = opts.text;
  for (const [key, value] of Object.entries(opts.attr ?? {})) {
    if (value === true) el.setAttribute(key, "");
    else if (value !== false && value !== undefined && value !== null) el.setAttribute(key, String(value));
  }
  this.appendChild(el);
  return el;
};
proto.createDiv = function (opts = {}) { return this.createEl("div", opts); };
proto.createSpan = function (opts = {}) { return this.createEl("span", opts); };
proto.empty = function () { this.replaceChildren(); };
proto.addClass = function (name) { this.classList.add(name); };
proto.toggleClass = function (name, force) { this.classList.toggle(name, force); };

async function bundle(entry, { plugins = [] } = {}) {
  const result = await build({
    entryPoints: [path.join(root, entry)],
    bundle: true,
    format: "esm",
    platform: "browser",
    write: false,
    loader: { ".png": "dataurl" },
    plugins,
  });
  const output = result.outputFiles.find((file) => file.path.endsWith("snapshotLibrary.js")) ?? result.outputFiles[0];
  return import(`data:text/javascript;base64,${Buffer.from(output.text).toString("base64")}`);
}

const lib = await bundle("src/lib/snapshotLibrary.ts");
const snapshots = await bundle("src/lib/snapshots.ts");
const restore = await bundle("src/lib/backupRestore.ts");

// ---------------------------------------------------------------------------
// The folder
// ---------------------------------------------------------------------------

test("only files that are snapshots are offered, newest first", async () => {
  const files = [
    "Tradebook/_tradebook/backups/tradebook-snapshot-2026-12-01-091402Z-a1b2.json",
    "Tradebook/_tradebook/backups/tradebook-snapshot-2026-11-30-091402Z-a1b2.json",
    "Tradebook/_tradebook/backups/tradebook-snapshot-2026-11-30-091402Z-a1b2-2.json",
    "Tradebook/_tradebook/backups/tradebook-snapshot-2026-12-02-091402Z-a1b2.json.part",
    "Tradebook/_tradebook/backups/notes.txt",
    "Tradebook/_tradebook/backups/tradebook-backup-2026-12-01.json",
  ];
  const listed = await lib.listSnapshotFiles({ list: async () => ({ files }) }, "Tradebook/_tradebook/backups");
  assert.deepEqual(
    listed.map((file) => file.name),
    [
      "tradebook-snapshot-2026-12-01-091402Z-a1b2.json",
      "tradebook-snapshot-2026-11-30-091402Z-a1b2.json",
      "tradebook-snapshot-2026-11-30-091402Z-a1b2-2.json",
    ],
    "foreign files and in-flight temps are not snapshots; a same-second copy sorts after the first"
  );
  assert.equal(listed[0].takenAt, "2026-12-01T09:14:02.000Z");

  assert.deepEqual(await lib.listSnapshotFiles({ list: async () => { throw new Error("missing"); } }, "x"), []);
});

// ---------------------------------------------------------------------------
// The words
// ---------------------------------------------------------------------------

test("the engine's backup vocabulary is said as snapshot before a trader reads it", () => {
  assert.equal(lib.storedRunSentence(undefined), "No snapshot yet.");
  assert.equal(
    lib.storedRunSentence("Backup paused: Tradebook/a.md came back empty when it was read — nothing was written"),
    "Snapshot paused: Tradebook/a.md came back empty when it was read — nothing was written"
  );
  assert.equal(lib.storedRunSentence("Snapshot saved: 3 notes, 14 KB, 09:30"), "Snapshot saved: 3 notes, 14 KB, 09:30");
  assert.match(
    lib.snapshotWording("The backup's note 2 has a path this plugin will not write; a restore will not write a conflict copy."),
    /^The snapshot's note 2/
  );
});

test("the preview says only what the plan will do, in trading language", () => {
  const plan = {
    create: ["Tradebook/2026/09/a.md"],
    identical: ["Tradebook/2026/09/b.md"],
    differs: ["Tradebook/2026/09/c.md", "Tradebook/2026/09/d.md"],
    missingPrints: ["Tradebook/2026/09/attachments/a.png"],
    conflictCopies: ["Tradebook/2026/09/a (conflicted copy 2026-12-01).md"],
  };
  const lines = lib.restoreOutlook(plan);
  const said = lines.map((line) => line.text).join(" ");

  assert.match(said, /1 note is missing from your journal and will be put back/);
  assert.match(said, /1 note already reads exactly the same/);
  assert.match(said, /2 notes have changed since this snapshot; they will be left as they are/);
  assert.match(said, /1 image this snapshot mentions is not in the vault/);
  assert.match(said, /1 sync conflict copy was found; it will not be touched/);
  assert.doesNotMatch(said, /\b(backup|manifest|checksum|payload|CRC)\b/i, "no build vocabulary reaches the screen");

  assert.equal(lib.restoreHasWork({ ...plan, create: [] }), false, "changed notes alone are not overwritten");
  assert.equal(lib.restoreHasWork(plan, { replaceDiffers: true }), true);

  const withReplace = lib.restoreOutlook(plan, { replaceDiffers: true }).map((line) => line.text).join(" ");
  assert.match(withReplace, /will take the snapshot's text; your current text is kept beside each one/);
});

// ---------------------------------------------------------------------------
// The write path
// ---------------------------------------------------------------------------

function fakeVault(initial = []) {
  const files = new Map(initial);
  const folders = new Set();
  return {
    files,
    folders,
    getAbstractFileByPath(path) {
      if (files.has(path)) return { path };
      if (folders.has(path)) return { path };
      return null;
    },
    async process(file, fn) {
      files.set(file.path, fn(files.get(file.path)));
    },
    async createFolder(path) {
      folders.add(path);
    },
    async create(path, data) {
      files.set(path, data);
    },
  };
}

test("a note is written through the Vault API, a missing folder is made first", async () => {
  const vault = fakeVault([["Tradebook/2026/09/a.md", "old"]]);
  const write = lib.vaultNoteWriter(vault);
  await write("Tradebook/2026/09/a.md", "new");
  await write("Tradebook/library/strategies/b.md", "fresh");

  assert.equal(vault.files.get("Tradebook/2026/09/a.md"), "new", "an existing note is replaced in place");
  assert.equal(vault.files.get("Tradebook/library/strategies/b.md"), "fresh");
  assert.ok(vault.folders.has("Tradebook/library/strategies"), "the parent folder exists before the note");
});

test("a restore writes its notes through the vault, records before it writes, and can be undone", async () => {
  const vault = fakeVault();
  const adapterWrites = [];
  const folder = "Tradebook/_tradebook/backups";

  const adapter = {
    async exists(path) { return vault.files.has(path); },
    async read(path) {
      if (!vault.files.has(path)) throw new Error(`no such file: ${path}`);
      return vault.files.get(path);
    },
    async write(path, data) { adapterWrites.push(path); vault.files.set(path, data); },
    async remove(path) { vault.files.delete(path); },
    async rename(from, to) { vault.files.set(to, vault.files.get(from)); vault.files.delete(from); },
    async mkdir(path) { vault.folders.add(path); },
  };

  const built = snapshots.buildSnapshot({
    settings: { tradesFolder: "Tradebook", propAccounts: [{ id: "a" }] },
    notes: [
      { path: "Tradebook/2026/09/a.md", content: "# a\n" },
      { path: "Tradebook/library/strategies/b.md", content: "# b\n" },
    ],
    prints: [],
    takenAt: "2026-12-01T09:14:02.113Z",
    pluginVersion: "1.1.3",
    device: "a1b2",
    vault: "Test",
    root: "Tradebook",
  });
  const checked = snapshots.verifySnapshotText(JSON.stringify(built));
  assert.equal(checked.state, "verified");

  const planned = restore.planRestore(checked.snapshot, [], { now: "2026-12-02T10:00:00.000Z", root: "Tradebook" });
  assert.equal(planned.ok, true);

  const result = await restore.applyRestore(adapter, planned.plan, {
    settingsBefore: { tradesFolder: "Tradebook" },
    writeNote: lib.vaultNoteWriter(vault),
  });

  assert.equal(result.ok, true);
  assert.equal(result.created.length, 2);
  assert.equal(vault.files.get("Tradebook/2026/09/a.md"), "# a\n");
  assert.equal(vault.files.get("Tradebook/library/strategies/b.md"), "# b\n");
  assert.ok(result.manifestPath.startsWith(`${folder}/pre-restore-`), "the record is written before the notes");
  assert.ok(
    adapterWrites.every((written) => written.startsWith(`${folder}/`)),
    "no note was written through the adapter"
  );

  const undone = await restore.undoRestore(adapter, result.manifest);
  assert.equal(undone.ok, true);
  assert.equal(undone.removed.length, 2);
  assert.equal(vault.files.has("Tradebook/2026/09/a.md"), false);
  assert.equal(vault.files.get("Tradebook/library/strategies/b.md"), undefined);
});

// ---------------------------------------------------------------------------
// Settings: two rows, two different things
// ---------------------------------------------------------------------------

const settingStub = `
  export class Setting {
    constructor(container) {
      this.settingEl = document.createElement("div");
      this.settingEl.className = "setting-item";
      this.nameEl = document.createElement("div");
      this.nameEl.className = "setting-item-name";
      this.descEl = document.createElement("div");
      this.descEl.className = "setting-item-description";
      this.controlEl = document.createElement("div");
      this.controlEl.className = "setting-item-control";
      this.settingEl.append(this.nameEl, this.descEl, this.controlEl);
      container.appendChild(this.settingEl);
    }
    setName(text) { this.nameEl.textContent = text; return this; }
    setDesc(text) { this.descEl.textContent = text; return this; }
    setHeading() { return this; }
    addButton(cb) {
      const el = document.createElement("button");
      const api = {
        setButtonText(text) { el.textContent = text; return api; },
        setDisabled(value) { el.disabled = value; return api; },
        setCta() { return api; },
        onClick(fn) { el.addEventListener("click", () => void fn()); return api; },
      };
      cb(api);
      this.controlEl.appendChild(el);
      return this;
    }
  }
`;

const opened = [];
const settingsStubModules = {
  "./tz": "export const TIMEZONE_OPTIONS = []; export const detectSystemZone = () => 'UTC';",
  "./lib/brandIcons": "export const BRAND_MARKS = {}; export const appendBrandMark = () => {};",
  "./views/renamePreview": "export const openRenamePreview = async () => {};",
  "./lib/diagnostics": "export const buildDiagnostics = async () => '';",
  "./views/backupRestore": "export const openBackupSummary = () => {};",
  "./views/settingsRestore": "export const openSettingsRestore = () => {};",
  "./views/snapshotRestore": "export const openSnapshots = (plugin) => globalThis.__snapshotsOpened.push(plugin);",
  "./lib/backup": "export const summariseBackup = () => ({});",
  "./lib/numeric": "export const freeNumeric = () => {};",
  "./lib/dropdown": "export const mountDropdown = () => {};",
  "./lib/tags": "export const MISTAKE_GROUPS = []; export const PSYCHOLOGY_TAGS = []; export const libraryFor = () => []; export const reviewOptions = () => [];",
  "./futures": "export const CORE_INSTRUMENTS = []; export const CORE_SYMBOLS = []; export const contractLabel = () => ''; export const futuresSpec = () => ({}); export const DEFAULT_ACCOUNT_RULES = [];",
  "./lib/accountTypes": "export const typeColor = () => ''; export const typeLabel = () => '';",
};

async function bundleSettings() {
  const result = await build({
    entryPoints: [path.join(root, "src/settings.ts")],
    bundle: true,
    format: "esm",
    platform: "browser",
    loader: { ".png": "dataurl" },
    write: false,
    plugins: [{
      name: "settings-host",
      setup(build) {
        build.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "surface" }));
        build.onResolve({ filter: /.*/, namespace: "surface" }, (args) => ({ path: args.path, namespace: "surface" }));
        build.onResolve(
          { filter: /^\.\/(?:tz|lib\/(?:brandIcons|diagnostics|backup|numeric|dropdown|tags|accountTypes)|views\/(?:renamePreview|backupRestore|settingsRestore|snapshotRestore)|futures)$/ },
          (args) => ({ path: args.path, namespace: "surface" })
        );
        build.onLoad({ filter: /^obsidian$/, namespace: "surface" }, () => ({
          contents: `
            export class App {}
            export class Notice { constructor() {} }
            export class Modal {
              constructor(app) { this.app = app; this.contentEl = document.createElement("div"); this.titleEl = document.createElement("div"); this.contentEl.appendChild(this.titleEl); }
              open() { document.body.appendChild(this.contentEl); this.onOpen && this.onOpen(); }
              close() { this.onClose && this.onClose(); this.contentEl.remove(); }
            }
            export class PluginSettingTab {
              constructor(app, plugin) {
                this.app = app;
                this.plugin = plugin;
                this.containerEl = document.createElement("div");
              }
            }
            export const setIcon = () => {};
            ${settingStub}
          `,
          loader: "js",
        }));
        build.onLoad({ filter: /.*/, namespace: "surface" }, (args) => ({
          contents: settingsStubModules[args.path],
          loader: "js",
        }));
      },
    }],
  });
  const output = result.outputFiles.find((file) => file.path.endsWith("settings.js")) ?? result.outputFiles[0];
  return import(`data:text/javascript;base64,${Buffer.from(output.text).toString("base64")}`);
}

test("Advanced shows Snapshots and Backup as two separate, plainly different things", async () => {
  globalThis.__snapshotsOpened = opened;
  const { SettingsTab } = await bundleSettings();
  const plugin = {
    settings: {
      tradesFolder: "Tradebook",
      lastSnapshotSummary: "Backup paused: Tradebook/2026/09/a.md came back empty when it was read — nothing was written.",
    },
    getBackupFolder: () => "Tradebook/_tradebook/backups",
    runSnapshotNow: async () => {},
    app: {
      vault: {
        adapter: {
          list: async () => ({
            files: ["Tradebook/_tradebook/backups/tradebook-snapshot-2026-12-01-091402Z-a1b2.json"],
          }),
          stat: async () => ({ size: 2048 }),
        },
      },
    },
  };
  const tab = new SettingsTab({}, plugin);
  tab.active = "backup";
  dom.window.document.body.appendChild(tab.containerEl);
  tab.display();
  await new Promise((resolve) => setTimeout(resolve, 0));

  const groups = [...tab.containerEl.querySelectorAll(".tj-set-group")].map((el) => el.textContent);
  assert.ok(groups.includes("Snapshots"), "there is a Snapshots group");
  assert.ok(groups.includes("Backup"), "there is a Backup group");
  assert.ok(groups.indexOf("Snapshots") < groups.indexOf("Backup"), "the in-vault copy is explained before the export");

  const nameOf = (row) => row.querySelector(".setting-item-name")?.textContent;
  const descOf = (row) => row.querySelector(".setting-item-description")?.textContent ?? "";
  const rows = [...tab.containerEl.querySelectorAll(".setting-item")];
  const row = (name) => rows.find((r) => nameOf(r) === name);

  const daily = row("Daily snapshot");
  assert.ok(daily, "the scheduled row keeps the name it had");
  assert.match(descOf(daily), /Snapshot paused: Tradebook\/2026\/09\/a\.md came back empty/, "a stored run sentence says snapshot");
  assert.doesNotMatch(descOf(daily), /\bBackup paused\b/, "the in-vault copy is never called a backup");
  assert.match(descOf(daily), /Tradebook\/_tradebook\/backups/);

  const putBack = row("Restore from a snapshot");
  assert.ok(putBack, "one press opens the restore screen");
  assert.match(descOf(putBack), /Latest: .*2026.* · 2 KB/);

  const save = row("Save a backup file");
  assert.ok(save, "the manual export is its own row");
  assert.equal(save.querySelector("button").textContent, "Save…");
  assert.match(descOf(save), /7 newest are kept/);

  // One restore row, two buttons: the file, and the undo of that restore. The undo
  // used to be a third peer row that claimed to undo "an import".
  const restoreRow = row("Restore from a backup file");
  assert.ok(restoreRow, "the file restore is one row");
  const buttonLabels = [...restoreRow.querySelectorAll("button")].map((b) => b.textContent);
  assert.deepEqual(buttonLabels, ["Choose file…", "Undo last restore"]);
  assert.doesNotMatch(descOf(restoreRow), /before an import/, "it never pointed at a CSV import");

  assert.ok(row("Restore from a backup file"), "the file import is its own row");

  const snapshotNote = [...tab.containerEl.querySelectorAll(".tj-set-note")]
    .map((el) => el.textContent)
    .find((text) => /copy kept inside this vault/.test(text));
  assert.match(snapshotNote, /dies with the vault/, "the in-vault copy cannot survive the vault");

  const backupNote = [...tab.containerEl.querySelectorAll(".tj-set-note")]
    .map((el) => el.textContent)
    .find((text) => /Notes and settings in one file/.test(text));
  // The button writes into this vault's backup folder, and the file has no images.
  // Both facts must be on the page, not only in the source.
  assert.match(backupNote, /Chart images stay in the vault/);
  assert.match(backupNote, /copy the file somewhere else/);
  assert.doesNotMatch(backupNote, /survives losing this vault/, "a file written inside the vault does not survive losing it");
  assert.match(backupNote, /[Cc]hart images stay in the vault/, "the file does not carry the prints, and says so");

  putBack.querySelector("button").click();
  assert.deepEqual(opened, [plugin], "the Restore… button opens the snapshots screen");

  tab.containerEl.remove();
});

test("the row says the cadence the engine keeps, and names an incomplete copy", async () => {
  const { SettingsTab } = await bundleSettings();
  const plugin = {
    settings: {
      tradesFolder: "Tradebook",
      lastSnapshotSummary: "Snapshot saved: 190 notes, 160 KB, 09:14.",
      snapshotCadence: "weekly",
      lastSnapshotWarnings: ["1 note was open in an editor and was left out of the copy."],
    },
    getBackupFolder: () => "Tradebook/_tradebook/backups",
    runSnapshotNow: async () => {},
    app: {
      vault: {
        adapter: {
          list: async () => ({ files: [] }),
          stat: async () => ({ size: 2048 }),
        },
      },
    },
  };
  const tab = new SettingsTab({}, plugin);
  tab.active = "backup";
  dom.window.document.body.appendChild(tab.containerEl);
  tab.display();
  await new Promise((resolve) => setTimeout(resolve, 0));

  const rows = [...tab.containerEl.querySelectorAll(".setting-item")];
  const nameOf = (row) => row.querySelector(".setting-item-name")?.textContent;
  const descOf = (row) => row.querySelector(".setting-item-description")?.textContent ?? "";

  const weekly = rows.find((r) => nameOf(r) === "Weekly snapshot");
  assert.ok(weekly, "a weekly journal is told the truth: the row is not called Daily");
  assert.equal(rows.some((r) => nameOf(r) === "Daily snapshot"), false, "and it does not claim daily");

  // An incomplete copy is named on the row that reports the run — a note left out
  // of every snapshot is the loss this feature exists to stop.
  assert.match(descOf(weekly), /open in an editor and was left out/);

  // A hand-edited data.json can put a string where the list belongs.
  plugin.settings.lastSnapshotWarnings = "not an array";
  tab.display();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.ok(tab.containerEl.querySelectorAll(".setting-item").length > 0, "the tab still renders");

  tab.containerEl.remove();
});

test("copies and repairs live on different pages", async () => {
  // One page held three unrelated jobs (repair, copies, support) and a trader had to
  // tell three restores apart. Snapshots and Backup sit together; Advanced is only
  // "something looks wrong".
  const { SettingsTab } = await bundleSettings();
  const plugin = {
    settings: { tradesFolder: "Tradebook" },
    getBackupFolder: () => "Tradebook/_tradebook/backups",
    runSnapshotNow: async () => {},
    app: { vault: { adapter: { list: async () => ({ files: [] }), stat: async () => ({ size: 0 }) } } },
  };

  const backup = new SettingsTab({}, plugin);
  backup.active = "backup";
  dom.window.document.body.appendChild(backup.containerEl);
  backup.display();
  const backupGroups = [...backup.containerEl.querySelectorAll(".tj-set-group")].map((el) => el.textContent);
  assert.deepEqual(backupGroups, ["Snapshots", "Backup"], "one page, two kinds of copy");

  const advanced = new SettingsTab({}, plugin);
  advanced.active = "advanced";
  dom.window.document.body.appendChild(advanced.containerEl);
  advanced.display();
  const advancedGroups = [...advanced.containerEl.querySelectorAll(".tj-set-group")].map((el) => el.textContent);
  assert.deepEqual(advancedGroups, ["Repair", "About", "Diagnostics"], "nothing about copies here");
  const advancedText = advanced.containerEl.textContent;
  assert.doesNotMatch(advancedText, /Restore from a snapshot/, "the restore is not on this page");

  backup.containerEl.remove();
  advanced.containerEl.remove();
});

test("a damaged newest snapshot is named on the row, and the row points at one that opens", async () => {
  // The row used to date the newest FILE; the screen behind it opens the newest
  // copy that verifies. A corrupt newest copy meant an older one was restored in
  // silence, under a date nobody used.
  const { SettingsTab } = await bundleSettings();
  const good = (takenAt) =>
    JSON.stringify(
      snapshots.buildSnapshot({
        settings: { tradesFolder: "Tradebook" },
        notes: [{ path: "Tradebook/a.md", content: "# a\n" }],
        prints: [],
        takenAt,
        pluginVersion: "1.1.3",
        device: "a1b2",
        vault: "Test",
        root: "Tradebook",
      })
    );
  const dir = "Tradebook/_tradebook/backups";
  const damaged = `${dir}/tradebook-snapshot-2026-12-02-091402Z-a1b2.json`;
  const second = `${dir}/tradebook-snapshot-2026-12-01-091402Z-a1b2.json`;
  const third = `${dir}/tradebook-snapshot-2026-11-30-091402Z-a1b2.json`;
  const bodies = new Map([
    [damaged, '{"kind":"tradebook-backup","version":2,"notes":[{"path"'],
    [second, good("2026-12-01T09:14:02.113Z")],
    [third, good("2026-11-30T09:14:02.113Z")],
  ]);

  const plugin = {
    settings: { tradesFolder: "Tradebook" },
    getBackupFolder: () => dir,
    runSnapshotNow: async () => {},
    app: {
      vault: {
        adapter: {
          list: async () => ({ files: [damaged, second, third] }),
          stat: async () => ({ size: 2048 }),
          read: async (path) => {
            if (!bodies.has(path)) throw new Error("no such file");
            return bodies.get(path);
          },
        },
      },
    },
  };

  const tab = new SettingsTab({}, plugin);
  tab.active = "backup";
  dom.window.document.body.appendChild(tab.containerEl);
  tab.display();
  await new Promise((resolve) => setTimeout(resolve, 60));

  const rows = [...tab.containerEl.querySelectorAll(".setting-item")];
  const nameOf = (row) => row.querySelector(".setting-item-name")?.textContent;
  const descOf = (row) => row.querySelector(".setting-item-description")?.textContent ?? "";
  const putBack = rows.find((row) => nameOf(row) === "Restore from a snapshot");
  assert.ok(putBack, "the row is there");

  const said = descOf(putBack);
  assert.match(said, /damaged/, "the damaged copy is named, not skipped in silence");
  assert.match(said, /newest copy that can be opened is 1 December 2026/, "and the row dates the copy the screen will open");
  assert.doesNotMatch(said, /one press undoes the restore/, "the calm sentence is not used for a copy that cannot be used");

  tab.containerEl.remove();
});
