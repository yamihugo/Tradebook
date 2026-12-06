import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import path from "node:path";
import { JSDOM } from "jsdom";

/**
 * The screen, driven.
 *
 * Settings' "Restore…" button is the only thing standing between a trader and
 * a restore, so the promise is tested as a flow, not as rendered text: open the
 * screen, read what it says about the notes, press the one button, and undo it.
 *
 * The obsidian module is stubbed down to `Modal` and `Notice`; everything below
 * that — the plan, the writes, the record, the undo — is the real code.
 */

const root = path.resolve(import.meta.dirname, "..");

const dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });
globalThis.document = dom.window.document;
globalThis.window = dom.window;
globalThis.HTMLElement = dom.window.HTMLElement;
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

const modalStub = `
  export class Modal {
    constructor(app) {
      this.app = app;
      this.contentEl = document.createElement("div");
    this.modalEl = document.createElement("div");
      document.body.appendChild(this.contentEl);
    }
    open() { void this.onOpen(); }
    close() { this.onClose(); this.contentEl.remove(); }
  }
  export class Notice { constructor() {} }
`;

const result = await build({
  entryPoints: [path.join(root, "src/views/snapshotRestore.ts")],
  bundle: true,
  format: "esm",
  platform: "browser",
  write: false,
  plugins: [{
    name: "modal-host",
    setup(build) {
      build.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "modal" }));
      build.onLoad({ filter: /^obsidian$/, namespace: "modal" }, () => ({ contents: modalStub, loader: "js" }));
    },
  }],
});
const screen = await import(
  `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`
);

const snapshotBundle = await build({
  entryPoints: [path.join(root, "src/lib/snapshots.ts")],
  bundle: true,
  format: "esm",
  platform: "browser",
  write: false,
});
const snapshots = await import(
  `data:text/javascript;base64,${Buffer.from(snapshotBundle.outputFiles[0].text).toString("base64")}`
);

const FOLDER = "Tradebook/_tradebook/backups";
const A = "Tradebook/2026/09/a.md";
const B = "Tradebook/library/strategies/b.md";

function tick(ms = 10) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildSnapshotText() {
  return JSON.stringify(
    snapshots.buildSnapshot({
      settings: { tradesFolder: "Tradebook", propAccounts: [{ id: "a" }], payouts: [], deposits: [] },
      notes: [
        { path: A, content: "# a\n" },
        { path: B, content: "# b\n" },
      ],
      prints: [],
      takenAt: "2026-12-01T09:14:02.113Z",
      pluginVersion: "1.1.3",
      device: "a1b2",
      vault: "Test",
      root: "Tradebook",
    })
  );
}

function harness() {
  const files = new Map();
  const folders = new Set(["Tradebook"]);
  const adapterWrites = [];
  const snapshotName = "tradebook-snapshot-2026-12-01-091402Z-a1b2.json";
  files.set(`${FOLDER}/${snapshotName}`, buildSnapshotText());

  const adapter = {
    async exists(path) { return files.has(path) || folders.has(path); },
    async read(path) {
      if (!files.has(path)) throw new Error(`no such file: ${path}`);
      return files.get(path);
    },
    async write(path, data) { adapterWrites.push(path); files.set(path, data); },
    async remove(path) { files.delete(path); },
    async rename(from, to) { files.set(to, files.get(from)); files.delete(from); },
    async mkdir(path) { folders.add(path); },
    async list(path) {
      const prefix = `${path}/`;
      return { files: [...files.keys()].filter((p) => p.startsWith(prefix)), folders: [] };
    },
    async stat(path) { return files.has(path) ? { size: files.get(path).length, mtime: 0, ctime: 0 } : null; },
  };

  const vault = {
    adapter,
    getFiles: () => [...files.keys()].filter((p) => p.endsWith(".md")).map((p) => ({ path: p, extension: "md" })),
    getAbstractFileByPath: (path) => (files.has(path) ? { path, extension: "md" } : folders.has(path) ? { path } : null),
    cachedRead: async (file) => files.get(file.path),
    process: async (file, fn) => { files.set(file.path, fn(files.get(file.path))); },
    createFolder: async (path) => { folders.add(path); },
    create: async (path, data) => { files.set(path, data); return { path }; },
  };

  const plugin = {
    app: { vault },
    settings: { tradesFolder: "Tradebook" },
    getTradesFolder: () => "Tradebook",
    getBackupFolder: () => FOLDER,
    saveSettings: async () => {},
    applyTypePrefs: () => {},
    clearTradeCache: () => {},
    reloadAllViews: async () => {},
  };
  return { files, folders, adapterWrites, plugin, snapshotName };
}

test("one press shows what changes, the next writes it, and the restore can be undone", async () => {
  const { files, folders, adapterWrites, plugin, snapshotName } = harness();
  screen.openSnapshots(plugin);
  await tick(20);

  const text = () => document.body.textContent;

  // The preview, before anything is written.
  assert.match(text(), /Restore from a snapshot/);
  assert.match(text(), /Taken 1 December 2026 at 09:14/);
  assert.match(text(), /2 notes are missing from your journal and will be put back/);
  assert.equal(files.has(A), false, "nothing is written to decide what the preview says");
  assert.equal(adapterWrites.length, 0);

  const buttons = [...document.querySelectorAll("button")];
  const go = buttons.find((button) => button.textContent === "Put my notes back");
  assert.ok(go, "the screen has one button that performs the restore");
  assert.equal(go.disabled, false);

  go.click();
  await tick(40);

  assert.equal(files.get(A), "# a\n", "the missing note is written through the vault");
  assert.equal(files.get(B), "# b\n");
  assert.ok(folders.has("Tradebook/library/strategies"), "the note's folder is made first");
  assert.ok(
    adapterWrites.every((written) => written.startsWith(`${FOLDER}/`)),
    "only the record goes through the adapter; notes go through the vault"
  );
  assert.match(text(), /Done — your notes are back\./);
  assert.match(text(), /Notes put back/);

  const undo = [...document.querySelectorAll("button")].find((button) => button.textContent === "Undo this restore");
  assert.ok(undo, "the restore offers its undo right where it finished");
  undo.click();
  await tick(40);

  assert.equal(files.has(A), false);
  assert.equal(files.has(B), false);
  assert.match(text(), /Undone\./);
  assert.ok(files.has(`${FOLDER}/${snapshotName}`), "the snapshot itself is never touched");

  [...document.querySelectorAll("button")].find((button) => button.textContent === "Close")?.click();
});

test("a snapshot whose notes are all still here says there is nothing to put back", async () => {
  const { files, plugin } = harness();
  files.set(A, "# a\n");
  files.set(B, "# b\n");

  screen.openSnapshots(plugin);
  await tick(20);

  const text = () => document.body.textContent;
  assert.match(text(), /2 notes already read exactly the same and will be left alone/);
  assert.match(text(), /Nothing to put back — your journal already matches this snapshot\./);
  const go = [...document.querySelectorAll("button")].find((button) => button.textContent === "Put my notes back");
  assert.equal(go.disabled, true, "the button cannot be pressed when there is no change to make");

  [...document.querySelectorAll("button")].find((button) => button.textContent === "Cancel")?.click();
});

test("the width is set on the modal box, not on its content", async () => {
  // The bug the owner saw: the class was on the content, which was 720px inside a
  // ~560px Obsidian modal — so every line was clipped at the right edge and the
  // buttons sat off-screen. The class must be on the box that Obsidian sizes.
  const modal = new screen.SnapshotRestoreModal({
    settings: {},
    getBackupFolder: () => "Tradebook/_tradebook/backups",
    getTradesFolder: () => "Tradebook",
    app: { vault: { adapter: { list: async () => ({ files: [] }), stat: async () => ({ size: 0 }) }, getFiles: () => [] } },
  });
  await modal.onOpen();
  assert.ok(modal.modalEl.classList.contains("tj-snap-modal"), "the modal box carries the class");
  assert.ok(modal.contentEl.classList.contains("tj-snap-content"), "the content is the scrolling part");
  assert.equal(modal.contentEl.classList.contains("tj-snap-modal"), false, "and it does not size itself");
});

test("'Put my notes back' does not touch accounts or payouts unless you ask", async () => {
  // The checkbox defaulted to ON, so a button named "Put my notes back" also
  // reverted accounts and payouts to the snapshot's state — a payout recorded after
  // the snapshot would vanish from the journal.
  const modal = new screen.SnapshotRestoreModal({
    settings: {},
    getBackupFolder: () => "Tradebook/_tradebook/backups",
    getTradesFolder: () => "Tradebook",
    app: { vault: { adapter: { list: async () => ({ files: [] }), stat: async () => ({ size: 0 }) }, getFiles: () => [] } },
  });
  await modal.onOpen();
  const boxes = [...modal.contentEl.querySelectorAll("input[type=checkbox]")];
  assert.equal(boxes.length, 0, "no snapshot chosen yet, so no options yet");
  assert.equal(modal.restoreSettings, false, "the default is notes only");
});

test("a restore that stops before the last note says your settings were left alone", async () => {
  // The box was ticked; the engine only puts settings back when every note was
  // written. It used to drop that half of the request without a word, so a trader
  // who asked for settings read "Partly done" as a note problem.
  const { files, plugin } = harness();
  const snapshotName = "tradebook-snapshot-2026-12-01-091402Z-a1b2.json";
  files.set(
    `${FOLDER}/${snapshotName}`,
    JSON.stringify(
      snapshots.buildSnapshot({
        settings: { tradesFolder: "Tradebook", currency: "EUR", propAccounts: [], payouts: [], deposits: [] },
        notes: [
          { path: A, content: "# a\n" },
          { path: B, content: "# b\n" },
        ],
        prints: [],
        takenAt: "2026-12-01T09:14:02.113Z",
        pluginVersion: "1.1.3",
        device: "a1b2",
        vault: "Test",
        root: "Tradebook",
      })
    )
  );
  plugin.settings = { tradesFolder: "Tradebook", currency: "USD" };
  const realCreate = plugin.app.vault.create;
  plugin.app.vault.create = async (path, data) => {
    if (path === B) throw new Error("blocked for the test");
    return realCreate(path, data);
  };

  const modal = new screen.SnapshotRestoreModal(plugin);
  await modal.onOpen();
  modal.restoreSettings = true;
  const go = [...modal.contentEl.querySelectorAll("button")].find((b) => b.textContent === "Put my notes back");
  assert.ok(go, "the restore can be started");
  go.click();
  await tick(60);

  const text = modal.contentEl.textContent;
  assert.match(text, /Partly done/, "one note could not be written");
  assert.match(text, /Settings/, "the settings half is reported, not dropped");
  assert.match(text, /Left as they are/, "and it says they were not put back");
  assert.match(text, /Your settings were not put back/);
  assert.equal(plugin.settings.currency, "USD", "nothing was written into the live settings");
});
