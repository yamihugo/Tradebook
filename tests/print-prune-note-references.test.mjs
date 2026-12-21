import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { build } from "esbuild";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { promises as fsPromises } from "node:fs";

/**
 * Pruning is the one place where TradeBook destroys a file the trader did not
 * ask it to destroy. The only durable record of a print is the trade note that
 * points at it: `print-groups/` sits at the vault root and is not part of a
 * backup, so after a restore every sidecar is gone while the notes (and the
 * images the user copied) remain. These tests pin the rule: the note owns the
 * print, the sidecar is only a convenience.
 */

const bundleResult = await build({
  stdin: {
    contents: [
      'export { PrintQueueView, PRINT_QUEUE_VIEW_TYPE } from "./src/views/printInboxView";',
      'export * from "./src/lib/printInbox";',
      'export * from "./src/lib/printGroup";',
      'export * from "./src/lib/printReferences";',
      'export { TFile as __TFile, TFolder as __TFolder } from "obsidian";',
    ].join("\n"),
    resolveDir: path.join(path.dirname(new URL(import.meta.url).pathname), ".."),
    sourcefile: "print-prune-references-entry.ts",
  },
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
  plugins: [
    {
      name: "obsidian-test-stub",
      setup(build) {
        build.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "test-stub" }));
        build.onLoad({ filter: /.*/, namespace: "test-stub" }, () => ({
          contents: [
            "export const normalizePath = (p) => (p || '').replace(/^\\//, '');",
            "export class TFile { constructor(path){ this.path = path; this.name = (path||'').split('/').pop(); this.extension = (this.name.split('.').pop() || '').toLowerCase(); } }",
            "export class TFolder { constructor(path){ this.path = path; this.name = (path||'').split('/').pop(); this.children = []; } }",
            "export class App {}",
            "export class WorkspaceLeaf {}",
            "export class Notice { constructor(message){ this.message = message; Notice.instances.push(this); } }",
            "Notice.instances = [];",
            "export class Modal { constructor(app){ this.app = app; } open(){} close(){} }",
            "export function setIcon() {}",
            "export class ItemView { constructor(leaf){ this.leaf = leaf; } containerEl = null; contentEl = null; registerDomEvent(){} registerEvent(){} }",
            "export function getResourcePath(file) { return `vault://${file.path}`; }",
          ].join("\n"),
          loader: "js",
        }));
      },
    },
  ],
});
const vq = await import(`data:text/javascript;base64,${Buffer.from(bundleResult.outputFiles[0].text).toString("base64")}`);

const today = new Date().toISOString().slice(0, 10);
function shiftUtcDate(date, days) {
  const d = new Date(`${date}T12:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
const PAST = shiftUtcDate(today, -5);

function makeApp(root) {
  return {
    vault: {
      getAbstractFileByPath(p) {
        if (!p) return null;
        const full = path.join(root, p);
        if (!existsSync(full)) return null;
        return new vq.TFile(p);
      },
      createFolder: async (p) => { await fsPromises.mkdir(path.join(root, p), { recursive: true }); },
      create: async (p, content) => {
        await fsPromises.mkdir(path.dirname(path.join(root, p)), { recursive: true });
        await fsPromises.writeFile(path.join(root, p), content, "utf8");
      },
      createBinary: async (p, buf) => {
        await fsPromises.mkdir(path.dirname(path.join(root, p)), { recursive: true });
        await fsPromises.writeFile(path.join(root, p), Buffer.from(buf));
      },
      cachedRead: async (file) => await fsPromises.readFile(path.join(root, file.path), "utf8"),
      modify: async (file, content) => await fsPromises.writeFile(path.join(root, file.path), content, "utf8"),
      rename: async (file, newPath) => {
        const target = path.join(root, newPath);
        await fsPromises.mkdir(path.dirname(target), { recursive: true });
        await fsPromises.rename(path.join(root, file.path), target);
      },
      delete: async (file) => await fsPromises.unlink(path.join(root, file.path)),
      getResourcePath: (file) => `vault://${file.path}`,
      getFiles: () => {
        const files = [];
        const walk = (dir) => {
          if (!existsSync(dir)) return;
          for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, e.name);
            if (e.isDirectory() && e.name !== ".trash") walk(full);
            else if (e.isFile()) files.push(new vq.TFile(path.relative(root, full)));
          }
        };
        walk(root);
        return files;
      },
    },
    metadataCache: { getFirstLinkpathDest: () => null },
    fileManager: {
      trashFile: async (file) => {
        const source = path.join(root, file.path);
        const trash = path.join(root, ".trash");
        await fsPromises.mkdir(trash, { recursive: true });
        await fsPromises.rename(source, path.join(trash, path.basename(file.path)));
      },
    },
  };
}

function makeStubEl() {
  const el = {
    attrs: {}, listeners: {}, children: [], classes: new Set(), text: "", value: "", files: null,
    rect: { left: 0, top: 0, width: 164, height: 108 },
    setAttr(k, v) { this.attrs[k] = v; },
    getAttr(k) { return this.attrs[k]; },
    getAttribute(k) { return this.attrs[k] ?? null; },
    addClass(c) { c.split(/\s+/).forEach((x) => this.classes.add(x)); },
    removeClass(c) { c.split(/\s+/).forEach((x) => this.classes.delete(x)); },
    toggleClass(c, on) { if (on) this.addClass(c); else this.removeClass(c); },
    contains() { return false; },
    closest() { return null; },
    focus() {},
    addEventListener(t, fn) { (this.listeners[t] ??= []).push(fn); },
    dispatch(t, evt = {}) { for (const fn of this.listeners[t] ?? []) fn(evt); },
    click() { this.dispatch("click", { stopPropagation() {}, preventDefault() {} }); },
    getBoundingClientRect() { return this.rect; },
    querySelectorAll() { return []; },
    querySelector() { return null; },
    createEl(tag, opts) {
      const c = makeStubEl();
      c.parent = this;
      if (opts?.cls) c.addClass(opts.cls);
      if (opts?.attr) Object.assign(c.attrs, opts.attr);
      if (opts?.text) c.text = opts.text;
      this.children.push(c);
      return c;
    },
    createDiv(opts) { return this.createEl("div", opts); },
    createSpan(opts) { return this.createEl("span", opts); },
    empty() { this.children = []; },
    setText(t) { this.text = t; },
    setCssStyles() {},
  };
  return el;
}

function setupView(dir) {
  const app = makeApp(dir);
  // The real plugin resolves attachment candidates; the pruning rule must not
  // depend on anything but the note and the vault.
  const plugin = {
    app,
    getTradesFolder: () => "Tradebook",
    settings: { timeZone: "UTC" },
  };
  const view = new vq.PrintQueueView(null, plugin);
  view.app = app;
  view.contentEl = makeStubEl();
  view.containerEl = makeStubEl();
  return { view, app };
}

function makeMockImageFile(name = "test.png") {
  return { name, type: "image/png", arrayBuffer: async () => new ArrayBuffer(8) };
}

function tradeNoteMarkdown({ date, screenshot, screenshots }) {
  const lines = [
    "---",
    "type: trade",
    `date: ${date}`,
    "symbol: NQ",
    "direction: long",
    "quantity: 1",
    "entry_price: 21000",
    "exit_price: 21010",
    "pnl: 10",
  ];
  if (screenshot) lines.push(`screenshot: "${screenshot}"`);
  if (screenshots?.length) {
    lines.push("screenshots:");
    for (const file of screenshots) lines.push(`  - file: "${file}"`);
  }
  lines.push("---", "", "# Trade", "");
  return lines.join("\n");
}

async function writeNote(root, notePath, markdown) {
  const full = path.join(root, notePath);
  await fsPromises.mkdir(path.dirname(full), { recursive: true });
  await fsPromises.writeFile(full, markdown, "utf8");
}

/** Paths a note claims as evidence, read straight from the fixture note. */
function screenshotPathsInNote(root, notePath) {
  const text = readFileSync(path.join(root, notePath), "utf8");
  const out = [];
  const scalar = /^screenshot:[ \t]*(.*)$/m.exec(text);
  if (scalar?.[1]?.trim()) out.push(scalar[1].trim().replace(/^"|"$/g, ""));
  const list = /^screenshots:[ \t]*\n((?:[ \t]+.*\n?)+)/m.exec(text);
  if (list) {
    for (const line of list[1].split("\n")) {
      const file = /^\s*-\s*file:\s*(.*)$/.exec(line) ?? /^\s+file:\s*(.*)$/.exec(line);
      if (file?.[1]?.trim()) out.push(file[1].trim().replace(/^"|"$/g, ""));
    }
  }
  return out;
}

async function withTempDir(fn) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "print-prune-refs-"));
  try { return await fn(dir); } finally { await rm(dir, { recursive: true, force: true }); }
}

test("a print a trade note references survives Clear previous days with no print-groups sidecars", async () => {
  await withTempDir(async (dir) => {
    const { view, app } = setupView(dir);
    // A restored journal: images and their print-inbox sidecars are present,
    // print-groups/ is not (it never was part of the backup).
    const scalarEntry = await vq.savePrintInboxEntry(app, "Tradebook", makeMockImageFile("scalar.png"), PAST, "file");
    const listEntry = await vq.savePrintInboxEntry(app, "Tradebook", makeMockImageFile("list.png"), PAST, "file");
    const orphanEntry = await vq.savePrintInboxEntry(app, "Tradebook", makeMockImageFile("orphan.png"), PAST, "file");

    const notePath = "Tradebook/2026/10/trades/referenced-trade.md";
    await writeNote(dir, notePath, tradeNoteMarkdown({
      date: PAST,
      screenshot: scalarEntry.imagePath,
      // Deliberately does not repeat the scalar: `screenshot:` and the list
      // are two references, and both are the record.
      screenshots: [listEntry.imagePath],
    }));

    assert.equal(existsSync(path.join(dir, "print-groups")), false, "fixture starts without sidecars");

    await view.performClearPreviousDays();

    assert.ok(existsSync(path.join(dir, scalarEntry.imagePath)), "scalar screenshot: print is kept");
    assert.ok(existsSync(path.join(dir, scalarEntry.metadataPath)), "its sidecar is kept");
    assert.ok(existsSync(path.join(dir, listEntry.imagePath)), "screenshots: list print is kept");
    assert.ok(existsSync(path.join(dir, listEntry.metadataPath)), "its sidecar is kept");
    assert.equal(existsSync(path.join(dir, orphanEntry.imagePath)), false, "an unreferenced prior-day print is still pruned");
    assert.equal(existsSync(path.join(dir, orphanEntry.metadataPath)), false, "its sidecar is pruned too");

    // Acceptance 4: after pruning, every screenshot path a note claims resolves.
    for (const reference of screenshotPathsInNote(dir, notePath)) {
      assert.ok(existsSync(path.join(dir, reference)), `note reference still resolves: ${reference}`);
    }
  });
});

test("a print referenced only by a deleted trade is prunable", async () => {
  await withTempDir(async (dir) => {
    const { view, app } = setupView(dir);
    const entry = await vq.savePrintInboxEntry(app, "Tradebook", makeMockImageFile("deleted-trade.png"), PAST, "file");
    const notePath = "Tradebook/2026/10/trades/deleted-trade.md";
    await writeNote(dir, notePath, tradeNoteMarkdown({ date: PAST, screenshot: entry.imagePath }));
    await fsPromises.unlink(path.join(dir, notePath));

    await view.performClearPreviousDays();

    assert.equal(existsSync(path.join(dir, entry.imagePath)), false, "the trade is gone, so its print is no longer owned");
    assert.equal(existsSync(path.join(dir, entry.metadataPath)), false);
  });
});

test("a stale pending group cannot drag a note-referenced print to the trash", async () => {
  await withTempDir(async (dir) => {
    const { view, app } = setupView(dir);
    const entry = await vq.savePrintInboxEntry(app, "Tradebook", makeMockImageFile("pending-but-referenced.png"), PAST, "file");
    const group = await vq.createPrintGroup(app, "", PAST, new Date().toISOString(), "Group 1", 1);
    await vq.addEntryToGroup(app, "", group.id, entry.id);
    const notePath = "Tradebook/2026/10/trades/pending-trade.md";
    await writeNote(dir, notePath, tradeNoteMarkdown({ date: PAST, screenshot: entry.imagePath }));

    await view.performClearPreviousDays();

    assert.ok(existsSync(path.join(dir, entry.imagePath)), "the print is kept even though an old pending group points at it");
    const keptGroup = await vq.loadPrintGroup(app, "", group.id);
    assert.ok(keptGroup, "the group is not discarded while it still owns a kept print");
    assert.deepEqual(keptGroup.entryIds, [entry.id], "membership is intact, so the queue stays truthful");
  });
});

test("Clear all also keeps a print a note references", async () => {
  await withTempDir(async (dir) => {
    const { view, app } = setupView(dir);
    const referenced = await vq.savePrintInboxEntry(app, "Tradebook", makeMockImageFile("clear-all-referenced.png"), today, "file");
    const orphan = await vq.savePrintInboxEntry(app, "Tradebook", makeMockImageFile("clear-all-orphan.png"), today, "file");
    const group = await vq.createPrintGroup(app, "", today, new Date().toISOString(), "Group 1", 1);
    await vq.addEntryToGroup(app, "", group.id, referenced.id);
    await vq.addEntryToGroup(app, "", group.id, orphan.id);
    const notePath = "Tradebook/2026/10/trades/clear-all-trade.md";
    await writeNote(dir, notePath, tradeNoteMarkdown({ date: today, screenshot: referenced.imagePath }));

    await view.performClearAll([]);

    assert.ok(existsSync(path.join(dir, referenced.imagePath)), "Clear all never deletes a note's evidence");
    assert.equal(existsSync(path.join(dir, orphan.imagePath)), false, "an unreferenced queued print is still cleared");
    assert.ok(existsSync(path.join(dir, notePath)), "the note itself is untouched");
  });
});

test("a path that already names the journal folder is not doubled", async () => {
  // Seen on a real vault: the note stores "Tradebook/print-inbox/…", the collector
  // added the root again, and the snapshot recorded "Tradebook/Tradebook/…". The
  // restore screen then told the trader 21 images were missing. They were all there.
  await withTempDir(async (dir) => {
    const { app } = setupView(dir);
    const image = "Tradebook/print-inbox/2026-11-06/shot.png";
    await fsPromises.mkdir(path.dirname(path.join(dir, image)), { recursive: true });
    await fsPromises.writeFile(path.join(dir, image), "png");

    const notePath = "Tradebook/2026/11/trades/a.md";
    await writeNote(dir, notePath, tradeNoteMarkdown({ date: PAST, screenshot: image }));

    const found = await vq.collectNoteReferencedPrintPaths({ app, getTradesFolder: () => "Tradebook" });
    assert.deepEqual([...found], [image], "exactly the real path, once");
    assert.equal([...found].some((p) => p.startsWith("Tradebook/Tradebook/")), false, "no doubled folder");
  });
});

test("a bare filename resolves beside the note, and a genuinely missing print is named once", async () => {
  await withTempDir(async (dir) => {
    const { app } = setupView(dir);
    const notePath = "Tradebook/2026/11/trades/b.md";
    const beside = "Tradebook/2026/11/trades/beside.png";
    await fsPromises.mkdir(path.dirname(path.join(dir, beside)), { recursive: true });
    await fsPromises.writeFile(path.join(dir, beside), "png");
    await writeNote(dir, notePath, tradeNoteMarkdown({ date: PAST, screenshot: "beside.png" }));

    const found = await vq.collectNoteReferencedPrintPaths({ app, getTradesFolder: () => "Tradebook" });
    assert.deepEqual([...found], [beside], "the file next to the note, and nothing else");

    const missing = "Tradebook/2026/11/trades/gone.png";
    await writeNote(dir, "Tradebook/2026/11/trades/c.md", tradeNoteMarkdown({ date: PAST, screenshot: "gone.png" }));
    const second = await vq.collectNoteReferencedPrintPaths({ app, getTradesFolder: () => "Tradebook" });
    const gone = [...second].filter((p) => p.endsWith("gone.png"));
    assert.equal(gone.length, 1, `one entry for a missing print, got ${JSON.stringify(gone)}`);
    assert.ok(missing.endsWith(gone[0]), "and it is the path beside the note");
  });
});

test("a bare filename found in the year's attachments folder is not called missing", async () => {
  // The real vault case: the note says "… print 14.png", the file lives in
  // Tradebook/2026/attachments/, and the restore screen listed it as missing.
  await withTempDir(async (dir) => {
    const { app } = setupView(dir);
    const beside = `Tradebook/2026/attachments/20-10-2026 MNQ SHORT 0911 print 14.png`;
    await fsPromises.mkdir(path.dirname(path.join(dir, beside)), { recursive: true });
    await fsPromises.writeFile(path.join(dir, beside), "png");
    await writeNote(dir, "Tradebook/2026/10/trades/20-10-2026 MNQ SHORT 0911.md", tradeNoteMarkdown({
      date: "2026-10-20",
      screenshot: "20-10-2026 MNQ SHORT 0911 print 14.png",
    }));

    const found = await vq.collectNoteReferencedPrintPaths({ app, getTradesFolder: () => "Tradebook" });
    assert.deepEqual([...found], [beside], "the attachment in the year folder, once");
  });
});

test("a clear refuses to run when the journal root is unknown, instead of deleting everything", async () => {
  // The 18 December wipe: 120 files left the queue while 54 of them were still
  // referenced by trade notes. The reference scan is keyed on the journal root;
  // when the root came back empty it returned an empty set, and "no print is
  // referenced" looked exactly like "nothing to protect". A clear must refuse
  // rather than guess.
  await withTempDir(async (dir) => {
    const { view, app } = setupView(dir);
    const entry = await vq.savePrintInboxEntry(app, "Tradebook", makeMockImageFile("unknown-root.png"), PAST, "file");
    const notePath = "Tradebook/2026/10/trades/unknown-root-trade.md";
    await writeNote(dir, notePath, tradeNoteMarkdown({ date: PAST, screenshot: entry.imagePath }));

    view.plugin.getTradesFolder = () => "";

    await view.performClearPreviousDays();

    assert.ok(existsSync(path.join(dir, entry.imagePath)), "nothing is deleted when the journal cannot be read");
    assert.ok(existsSync(path.join(dir, entry.metadataPath)), "its sidecar survives too");
  });
});

test("a cleared print is set aside inside the journal, never destroyed", async () => {
  // Even with a correct guard, an unreferenced print must not leave the vault.
  // Clearing moves it to the journal's own set-aside folder, so a wrong answer
  // costs a restore, not a screenshot.
  await withTempDir(async (dir) => {
    const { view, app } = setupView(dir);
    const orphan = await vq.savePrintInboxEntry(app, "Tradebook", makeMockImageFile("unreferenced.png"), PAST, "file");

    await view.performClearPreviousDays();

    assert.equal(existsSync(path.join(dir, orphan.imagePath)), false, "it leaves the queue");
    const aside = [];
    const walk = (d) => {
      if (!existsSync(d)) return;
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const full = path.join(d, e.name);
        if (e.isDirectory()) walk(full);
        else aside.push(path.relative(dir, full));
      }
    };
    walk(dir);
    assert.ok(
      aside.some((p) => p.includes("queue-trash") && p.endsWith(".png") && p.includes("unreferenced")),
      `the image is kept in the journal set-aside folder, found: ${aside.join(", ") || "nothing"}`,
    );
    assert.ok(!aside.some((p) => p.includes("print-inbox")), "and it is not left inside the queue");
  });
});

test("a clear takes a copy of the journal before anything leaves the queue", async () => {
  await withTempDir(async (dir) => {
    const { view, app } = setupView(dir);
    const calls = [];
    view.plugin.runSnapshotNow = async (trigger) => { calls.push(trigger); };
    await vq.savePrintInboxEntry(app, "Tradebook", makeMockImageFile("before-copy.png"), PAST, "file");

    await view.performClearPreviousDays();

    assert.deepEqual(calls, ["manual"], "one copy is taken, and it is the manual kind");
  });
});

test("a clear with nothing to clear does not take a copy", async () => {
  await withTempDir(async (dir) => {
    const { view } = setupView(dir);
    const calls = [];
    view.plugin.runSnapshotNow = async (trigger) => { calls.push(trigger); };

    await view.performClearPreviousDays();

    assert.deepEqual(calls, [], "no pointless copy when the queue is already empty");
  });
});

test("a cleared print is held for two weeks, then forgotten for good", async () => {
  const now = new Date("2026-12-19T12:00:00.000Z");
  const older = new vq.__TFolder("Tradebook/_tradebook/queue-trash/2026-12-01");
  const recent = new vq.__TFolder("Tradebook/_tradebook/queue-trash/2026-12-18");
  const parent = new vq.__TFolder("Tradebook/_tradebook/queue-trash");
  const oldImage = new vq.__TFile("Tradebook/_tradebook/queue-trash/2026-12-01/old.png");
  const newImage = new vq.__TFile("Tradebook/_tradebook/queue-trash/2026-12-18/new.png");
  older.children.push(oldImage);
  recent.children.push(newImage);
  parent.children.push(older, recent);

  const byPath = new Map([[parent.path, parent]]);
  const trashed = [];
  const app = {
    vault: { getAbstractFileByPath: (path) => byPath.get(path) ?? null },
    fileManager: { trashFile: async (file) => { trashed.push(file.path); } },
  };

  const removed = await vq.pruneQueueSetAside(app, "Tradebook", now);

  assert.deepEqual(removed, [oldImage.path], "only the print past its grace period is forgotten");
  assert.ok(!trashed.includes(newImage.path), "the recent one is still there to be recovered");
});
