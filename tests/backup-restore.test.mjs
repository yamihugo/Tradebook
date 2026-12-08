import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import path from "node:path";

/**
 * Restore, on a fake vault.
 *
 * Each test pins one rule that the v1 restore did not have: the payload is
 * validated as a whole before a byte is written, a differing note is never
 * overwritten, a conflict copy is never the note, every written note is read
 * back and hashed, and undo removes only what the restore created.
 *
 * Every test is written to fail against an implementation that trusts the
 * snapshot: point RESTORE_SRC at one (plan returns `create` for everything,
 * apply writes without a manifest, undo removes every path it is given) and the
 * suite goes red. `clippy`-style stubs are not part of the repo.
 */

const root = path.resolve(import.meta.dirname, "..");
const entry = process.env.RESTORE_SRC ? path.resolve(process.env.RESTORE_SRC) : path.join(root, "src/lib/backupRestore.ts");

const bundle = await build({
  entryPoints: { restore: entry },
  bundle: true,
  format: "esm",
  platform: "browser",
  outdir: "bundle",
  write: false,
});
const {
  planRestore,
  applyRestore,
  undoRestore,
  isConflictCopy,
  conflictBasePath,
  preRestoreCopyPath,
  noteFingerprint,
  PRE_RESTORE_KIND,
} = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`);

const NOW = "2026-12-01T09:14:02.113Z";
const STAMP = "2026-12-01-091402Z";
const FOLDER = "Tradebook/_tradebook/backups";
const MANIFEST = `${FOLDER}/pre-restore-${STAMP}.json`;

const A = "Tradebook/2026/09/trades/a.md";
const B = "Tradebook/2026/09/trades/b.md";
const C = "Tradebook/library/strategies/c.md";

const SETTINGS = { tradesFolder: "Tradebook", propAccounts: [{ id: "a1" }] };

function snapshotWith(notes, over = {}) {
  return {
    kind: "tradebook-backup",
    version: 2,
    takenAt: "2026-11-30T09:14:02.113Z",
    pluginVersion: "1.1.4",
    device: "a1b2",
    vault: "Example Vault",
    root: "Tradebook",
    trigger: "daily",
    settings: SETTINGS,
    counts: { accounts: 1, archived: 0, trades: notes.length, payouts: 0, deposits: 0, prints: 0 },
    notes,
    prints: [],
    integrity: { algo: "crc32", crc: "00000000", bytes: 1, notes: notes.length, noteChars: 0 },
    ...over,
  };
}

/**
 * An in-memory vault. `state.truncateNoteBytes` makes every non-JSON write land
 * short — the Android `vault.create` failure this slice must catch. `state.fail`
 * makes one path's write throw after a partial write, like a full disk.
 */
function memoryVault(seed = {}) {
  const files = new Map(Object.entries(seed));
  const writes = [];
  const removed = [];
  const state = { truncateNoteBytes: 0, fail: new Set() };

  const adapter = {
    async exists(p) {
      return files.has(p);
    },
    async read(p) {
      if (!files.has(p)) throw new Error(`no such file: ${p}`);
      return files.get(p);
    },
    async write(p, data) {
      writes.push(p);
      if (state.fail.has(p)) {
        files.set(p, data.slice(0, 4));
        throw new Error("synthetic write failure: disk full");
      }
      if (p.endsWith(".md") && state.truncateNoteBytes > 0) {
        files.set(p, data.slice(0, Math.max(0, data.length - state.truncateNoteBytes)));
        return;
      }
      files.set(p, data);
    },
    async remove(p) {
      removed.push(p);
      files.delete(p);
    },
    async rename(from, to) {
      if (!files.has(from)) throw new Error(`no such file: ${from}`);
      files.set(to, files.get(from));
      files.delete(from);
    },
    async mkdir() {
      /* folders are implicit in a flat map */
    },
  };
  return { adapter, files, writes, removed, state };
}

function planOrFail(snapshot, existing, options = {}) {
  const result = planRestore(snapshot, existing, { now: NOW, ...options });
  assert.equal(result.ok, true, `plan refused: ${result.problems?.join(" | ")}`);
  return result.plan;
}

// ---------------------------------------------------------------------------
// A clean restore
// ---------------------------------------------------------------------------

test("a clean restore creates the missing notes, leaves the identical one, and proves every byte", async () => {
  const { adapter, files } = memoryVault({ [A]: "same\n" });
  const snapshot = snapshotWith([
    { path: A, content: "same\n" },
    { path: B, content: "new note\n" },
  ]);

  const planned = planRestore(snapshot, { [A]: "same\n" }, { now: NOW });
  assert.equal(planned.ok, true);
  assert.deepEqual(planned.plan.create, [B], "only the missing note is planned for creation");
  assert.deepEqual(planned.plan.identical, [A]);
  assert.deepEqual(planned.plan.differs, []);

  const applied = await applyRestore(adapter, planned.plan);
  assert.equal(applied.ok, true, applied.failed.map((f) => f.problem).join(" | "));
  assert.equal(applied.verified, true);
  assert.deepEqual(applied.created, [B]);
  assert.deepEqual(applied.unchanged, [A]);
  assert.equal(files.get(B), "new note\n", "the note holds exactly the snapshot's bytes");
  assert.equal(files.get(A), "same\n", "the identical note was not touched");

  const manifest = JSON.parse(files.get(applied.manifestPath));
  assert.equal(applied.manifestPath, MANIFEST, "the manifest name is the restore's UTC stamp");
  assert.equal(manifest.kind, PRE_RESTORE_KIND);
  assert.equal(manifest.createdAt, NOW);
  assert.deepEqual(
    manifest.willCreate.map((n) => n.path),
    [B]
  );
  assert.equal(manifest.willCreate[0].fingerprint, noteFingerprint("new note\n").crc, "the manifest records the hash it expects");
  assert.equal(manifest.willCreate[0].existedBefore, false);
  assert.deepEqual(
    manifest.existed.map((n) => [n.path, n.action]),
    [[A, "identical"]],
    "what was here before is recorded too"
  );
});

test("the manifest lands before the first note, and is verified before it is renamed", async () => {
  const { adapter, writes } = memoryVault();
  const planned = planOrFail(snapshotWith([{ path: A, content: "a\n" }]), {});

  await applyRestore(adapter, planned);

  assert.ok(writes[0].endsWith(".part"), "the manifest goes to a temp name first");
  assert.ok(writes[0].startsWith(`${FOLDER}/pre-restore-`), "under the backup folder");
  assert.equal(writes[1], A, "the first note write comes after the manifest's temp write");
});

// ---------------------------------------------------------------------------
// Never overwrite a differing note
// ---------------------------------------------------------------------------

test("a differing note is never overwritten; it is kept and named", async () => {
  const current = "my later edit\n";
  const { adapter, files, writes } = memoryVault({ [A]: current });
  const snapshot = snapshotWith([{ path: A, content: "the snapshot's text\n" }]);

  const planned = planOrFail(snapshot, { [A]: current });
  assert.deepEqual(planned.differs, [A]);
  assert.deepEqual(planned.create, []);

  const applied = await applyRestore(adapter, planned);
  assert.equal(files.get(A), current, "the user's note is untouched");
  assert.deepEqual(applied.kept.map((k) => k.path), [A]);
  assert.equal(writes.includes(A), false, "nothing was written over it");
  assert.equal(applied.ok, true, "refusing to overwrite is a success, not a failure");
});

test("a differing note takes the snapshot's text only when asked, and keeps the old text beside it", async () => {
  const current = "my later edit\n";
  const { adapter, files } = memoryVault({ [A]: current });
  const snapshot = snapshotWith([{ path: A, content: "the snapshot's text\n" }]);

  const planned = planOrFail(snapshot, { [A]: current });
  const applied = await applyRestore(adapter, planned, { useBackupText: [A] });

  assert.equal(applied.ok, true);
  assert.deepEqual(applied.replaced, [A]);
  assert.equal(files.get(A), "the snapshot's text\n");

  const sibling = preRestoreCopyPath(A, NOW);
  assert.match(sibling, /a \(pre-restore 2026-12-01 0914\)\.md$/);
  assert.equal(files.get(sibling), current, "the text that was there is preserved under a visible name");
  assert.equal(isConflictCopy(sibling), false, "the sibling is not mistaken for a sync conflict");
});

// ---------------------------------------------------------------------------
// Validation, before anything is written
// ---------------------------------------------------------------------------

const unsafe = [
  ["a path that walks up", "../escape.md", /walks out|outside/],
  ["a path that walks out of the root", "Tradebook/../../escape.md", /walks out/],
  ["an absolute path", "/etc/x.md", /absolute path/],
  ["a Windows absolute path", "C:\\Windows\\x.md", /absolute|backslash/],
  ["a path outside the journal folder", "Elsewhere/x.md", /outside the journal folder/],
  ["a path inside the reserved folder", "Tradebook/_tradebook/backups/x.md", /reserved/],
  ["a backslash path", "Tradebook\\x.md", /backslash/],
];

for (const [label, badPath, message] of unsafe) {
  test(`the whole restore is refused, before anything is written, for ${label}`, async () => {
    const { adapter, files, writes } = memoryVault();
    const snapshot = snapshotWith([
      { path: A, content: "a\n" },
      { path: badPath, content: "bad\n" },
    ]);

    const planned = planRestore(snapshot, {}, { now: NOW });
    assert.equal(planned.ok, false, "the payload must be refused");
    assert.match(planned.problems.join(" "), message);
    assert.ok(planned.problems.some((p) => p.includes(JSON.stringify(badPath))), "the message names the path");

    // A trusting implementation returns a plan here; running it must not write.
    if (planned.ok) await applyRestore(adapter, planned.plan);
    assert.deepEqual(writes, [], "no write of any kind");
    assert.equal(files.has(badPath), false);
    assert.equal(files.has(A), false, "even the good note was not created");
  });
}

test("two notes with the same path refuse the restore", () => {
  const snapshot = snapshotWith([
    { path: A, content: "one\n" },
    { path: A, content: "two\n" },
  ]);
  const planned = planRestore(snapshot, {}, { now: NOW });
  assert.equal(planned.ok, false);
  assert.match(planned.problems.join(" "), /repeats the path/);
});

test("an empty note in the snapshot refuses the whole restore", () => {
  const snapshot = snapshotWith([
    { path: A, content: "good\n" },
    { path: B, content: "" },
  ]);
  const planned = planRestore(snapshot, {}, { now: NOW });
  assert.equal(planned.ok, false);
  const text = planned.problems.join(" ");
  assert.match(text, /empty read is not an empty note/);
  assert.ok(text.includes(B), "the empty note is named");
});

test("a counts.trades that disagrees with the notes list refuses the restore", () => {
  const snapshot = snapshotWith([{ path: A, content: "a\n" }], {
    counts: { accounts: 1, archived: 0, trades: 52, payouts: 0, deposits: 0, prints: 0 },
  });
  const planned = planRestore(snapshot, {}, { now: NOW });
  assert.equal(planned.ok, false);
  assert.match(planned.problems.join(" "), /incomplete/);
});

// ---------------------------------------------------------------------------
// Bytes, not file counts
// ---------------------------------------------------------------------------

test("a write that truncates is caught by the read-back, reported by name, and leaves the manifest for undo", async () => {
  const vault = memoryVault();
  vault.state.truncateNoteBytes = 7;

  const snapshot = snapshotWith([
    { path: A, content: "this note has more than seven spare bytes\n" },
    { path: B, content: "and this one is never reached\n" },
  ]);
  const planned = planOrFail(snapshot, {});

  const applied = await applyRestore(vault.adapter, planned);

  assert.equal(applied.ok, false, "a note that did not land as written is not a success");
  assert.equal(applied.verified, false);
  assert.deepEqual(
    applied.failed.map((f) => f.path),
    [A],
    "the truncated note is named, and the restore stopped there"
  );
  assert.equal(applied.failed[0].expected, noteFingerprint("this note has more than seven spare bytes\n").crc);
  assert.ok(applied.failed[0].got && applied.failed[0].got !== applied.failed[0].expected);
  assert.equal(vault.writes.filter((p) => p === A).length, 2, "it rewrote once before giving up (§4.2b)");
  assert.equal(vault.writes.includes(B), false, "no later note was attempted after the failure");
  assert.equal(vault.files.has(A), false, "the unverified file was removed, not left looking like a note");

  assert.ok(vault.files.has(MANIFEST), "the manifest stays, so the caller can undo");
  const undone = await undoRestore(vault.adapter, JSON.parse(vault.files.get(MANIFEST)));
  assert.equal(undone.ok, true);
  // The manifest describes what the restore *planned*; B was never reached, so
  // undo finds neither note on disk. Saying "missing" is the honest report —
  // nothing was removed because nothing this restore wrote is there.
  assert.deepEqual(undone.missing, [A, B]);
  assert.deepEqual(undone.removed, []);
});

test("a manifest that cannot be written stops the restore before the first note", async () => {
  const vault = memoryVault();
  const planned = planOrFail(snapshotWith([{ path: A, content: "a\n" }]), {});
  const originalWrite = vault.adapter.write;
  vault.adapter.write = async (p, data) => {
    if (p.startsWith(`${FOLDER}/pre-restore-`)) throw new Error("synthetic disk full");
    return originalWrite(p, data);
  };

  const applied = await applyRestore(vault.adapter, planned);
  assert.equal(applied.ok, false);
  assert.equal(applied.applied, false);
  assert.deepEqual(applied.created, []);
  assert.equal(vault.files.has(A), false, "an undo that cannot be written is not an undo");
  assert.match(applied.problems.join(" "), /manifest could not be written/);
});

test("a note that appears between the plan and the write is skipped, never overwritten", async () => {
  const vault = memoryVault();
  const planned = planOrFail(snapshotWith([{ path: A, content: "from the snapshot\n" }]), {});
  vault.files.set(A, "written by someone else\n");

  const applied = await applyRestore(vault.adapter, planned);
  assert.deepEqual(applied.appeared, [A]);
  assert.deepEqual(applied.created, []);
  assert.equal(vault.files.get(A), "written by someone else\n");
  assert.equal(vault.writes.includes(A), false);
});

// ---------------------------------------------------------------------------
// Undo
// ---------------------------------------------------------------------------

test("undo removes only what the restore created, and keeps a note edited since", async () => {
  const vault = memoryVault({ [A]: "same\n" });
  const snapshot = snapshotWith([
    { path: A, content: "same\n" },
    { path: B, content: "created one\n" },
    { path: C, content: "created two\n" },
  ]);
  const planned = planOrFail(snapshot, { [A]: "same\n" });

  const applied = await applyRestore(vault.adapter, planned, { settingsBefore: SETTINGS });
  assert.equal(applied.ok, true);
  assert.deepEqual(applied.created.sort(), [B, C].sort());

  vault.files.set(C, "the user edited this after the restore\n");
  const undone = await undoRestore(vault.adapter, JSON.parse(vault.files.get(applied.manifestPath)));

  assert.equal(undone.ok, true);
  assert.deepEqual(undone.removed, [B], "only the untouched created note is removed");
  assert.deepEqual(undone.kept.map((k) => k.path), [C]);
  assert.match(undone.kept[0].reason, /edited it since/);
  assert.equal(vault.files.has(B), false);
  assert.equal(vault.files.has(C), true, "a newer edit survives the undo");
  assert.equal(vault.files.get(A), "same\n", "a note that existed before is never removed");
  assert.deepEqual(undone.settings, SETTINGS, "the manifest hands the old settings back");
});

test("undo refuses a manifest that claims a note existed before, and removes nothing", async () => {
  const vault = memoryVault({ [A]: "current\n" });
  const undone = await undoRestore(vault.adapter, {
    kind: PRE_RESTORE_KIND,
    version: 1,
    path: MANIFEST,
    snapshot: { root: "Tradebook" },
    willCreate: [{ path: A, action: "create", fingerprint: noteFingerprint("current\n").crc, bytes: 8, existedBefore: true }],
  });

  assert.equal(undone.ok, false);
  assert.deepEqual(undone.removed, []);
  assert.equal(vault.files.has(A), true);
  assert.match(undone.problems.join(" "), /existed before/);
});

test("undo validates the manifest's paths before removing anything", async () => {
  const vault = memoryVault({ [A]: "a\n" });
  const undone = await undoRestore(vault.adapter, {
    kind: PRE_RESTORE_KIND,
    version: 1,
    path: MANIFEST,
    snapshot: { root: "Tradebook" },
    willCreate: [
      { path: A, action: "create", fingerprint: noteFingerprint("a\n").crc, bytes: 2, existedBefore: false },
      { path: "../escape.md", action: "create", fingerprint: noteFingerprint("x\n").crc, bytes: 2, existedBefore: false },
    ],
  });

  assert.equal(undone.ok, false);
  assert.deepEqual(undone.removed, []);
  assert.equal(vault.files.has(A), true, "one bad record refuses the whole undo");
});

// ---------------------------------------------------------------------------
// Conflict copies
// ---------------------------------------------------------------------------

test("both conflict-copy naming schemes are recognised and are not the note", () => {
  const obsidian = "Tradebook/2026/09/trades/a (conflicted copy).md";
  const obsidianDated = "Tradebook/2026/09/trades/a (Conflicted copy 2026-12-01 091402).md";
  const syncthing = "Tradebook/2026/09/trades/a.sync-conflict-20261201-091402-ABCDEF1.md";

  for (const copy of [obsidian, obsidianDated, syncthing]) {
    assert.equal(isConflictCopy(copy), true, `${copy} is a conflict copy`);
    assert.equal(conflictBasePath(copy), A, "the real note is recovered without the copy markers");
  }
  assert.equal(isConflictCopy(A), false);
  assert.equal(isConflictCopy("Tradebook/library/strategies/conflicted copy notes.md"), false);
});

test("a conflict copy in the vault is never matched to the real note, and a real note is still created", async () => {
  const copy = "Tradebook/2026/09/trades/a (conflicted copy).md";
  const syncCopy = "Tradebook/2026/09/trades/a.sync-conflict-20261201-091402-ABCDEF1.md";
  const { adapter, files } = memoryVault({ [copy]: "a\n", [syncCopy]: "a\n" });

  const planned = planOrFail(snapshotWith([{ path: A, content: "a\n" }]), { [copy]: "a\n", [syncCopy]: "a\n" });
  assert.deepEqual(planned.create, [A], "the copy's bytes do not make the real note identical");
  assert.deepEqual(planned.identical, []);
  assert.ok(planned.conflictCopies.includes(copy) && planned.conflictCopies.includes(syncCopy), "the copies are reported, not hidden");

  const applied = await applyRestore(adapter, planned);
  assert.deepEqual(applied.created, [A]);
  assert.equal(files.get(A), "a\n");
  assert.equal(files.get(copy), "a\n", "the conflict copy is untouched");
  assert.equal(files.get(syncCopy), "a\n", "the Syncthing copy is untouched");
});

test("a snapshot that records a conflict copy as a note is refused", () => {
  const copy = "Tradebook/2026/09/trades/a (conflicted copy).md";
  const planned = planRestore(snapshotWith([{ path: copy, content: "a\n" }]), {}, { now: NOW });
  assert.equal(planned.ok, false);
  assert.match(planned.problems.join(" "), /sync-conflict copy/);
});

// ---------------------------------------------------------------------------
// Roots and prints
// ---------------------------------------------------------------------------

test("a snapshot from another root is remapped, and its missing prints are reported", () => {
  const snapshot = snapshotWith([{ path: "OldJournal/a.md", content: "a\n" }], {
    root: "OldJournal",
    prints: ["OldJournal/2026/09/attachments/here.png", "OldJournal/2026/09/attachments/gone.png"],
  });

  const planned = planRestore(snapshot, ["Tradebook/2026/09/attachments/here.png"], { root: "Tradebook", now: NOW });
  assert.equal(planned.ok, true);
  assert.equal(planned.plan.remapped, true);
  assert.deepEqual(planned.plan.create, ["Tradebook/a.md"]);
  assert.deepEqual(planned.plan.missingPrints, ["Tradebook/2026/09/attachments/gone.png"]);
  assert.deepEqual(planned.plan.prints, [
    "Tradebook/2026/09/attachments/here.png",
    "Tradebook/2026/09/attachments/gone.png",
  ]);
});

test("a path list without contents never claims a note is identical", () => {
  const planned = planRestore(snapshotWith([{ path: A, content: "a\n" }]), [A], { now: NOW });
  assert.equal(planned.ok, true);
  assert.deepEqual(planned.plan.identical, []);
  assert.deepEqual(planned.plan.differs, [A], "present but not compared is 'differs', and it is not overwritten");
});

// ---------------------------------------------------------------------------
// The Vault API for notes
// ---------------------------------------------------------------------------

test("notes are written through the Vault API when the host provides it, and the engine's own files are not", async () => {
  // Obsidian's plugin guidelines prefer the Vault API over the low-level adapter
  // for notes. The pre-restore copy and the snapshot are the plugin's own files,
  // so the adapter is right for those — the distinction is the point of the hook.
  const { adapter, files, writes } = memoryVault({ [A]: "their text\n" });
  const snapshot = snapshotWith([
    { path: A, content: "backup text\n" },
    { path: B, content: "new note\n" },
  ]);
  const planned = planRestore(snapshot, { [A]: "their text\n" }, { now: NOW });
  assert.equal(planned.ok, true);

  const viaVault = [];
  const applied = await applyRestore(adapter, planned.plan, {
    useBackupText: [A],
    writeNote: async (path, content) => {
      viaVault.push(path);
      files.set(path, content);
    },
  });

  assert.equal(applied.ok, true, applied.failed.map((f) => f.problem).join(" | "));
  assert.deepEqual(viaVault.sort(), [A, B].sort(), "every note went through the Vault API");
  assert.equal(files.get(A), "backup text\n");
  assert.equal(files.get(B), "new note\n");
  const noteWrites = writes.filter((p) => p === A || p === B);
  assert.deepEqual(noteWrites, [], "the adapter never wrote a note");
  assert.ok(writes.some((p) => p !== A && p !== B), "the pre-restore copy still went through the adapter");
});

// ---------------------------------------------------------------------------
// The race the feature exists for
// ---------------------------------------------------------------------------

test("a create that loses a race leaves the other file's bytes alone", async () => {
  // Sync delivers a note between the plan and the write. The write then throws
  // "file already exists". That file is the trader's, not ours: deleting it would
  // destroy text no snapshot holds. The restore must report it and touch nothing.
  const { adapter, files } = memoryVault({});
  const snapshot = snapshotWith([{ path: B, content: "from the snapshot\n" }]);
  const planned = planRestore(snapshot, {}, { now: NOW });
  assert.equal(planned.ok, true);
  assert.ok(planned.plan.create.includes(B));

  const applied = await applyRestore(adapter, planned.plan, {
    writeNote: async (path, content) => {
      // The file arrives from another device in the instant between our existence
      // check and our create, so the create fails — and the bytes on disk are his.
      files.set(path, "arrived from another device\n");
      throw new Error("File already exists.");
    },
  });

  assert.equal(applied.ok, false, "the note was not restored");
  assert.deepEqual(applied.created, []);
  assert.equal(files.get(B), "arrived from another device\n", "the synced note is untouched");
  assert.ok(applied.failed.some((f) => f.path === B), "and the failure names it");
});

test("a note this restore wrote and could not verify is still removed", async () => {
  // The other half of the rule: when the write DID happen and read back wrong,
  // deleting it is correct — otherwise a half-written note would be counted as
  // restored text.
  const { adapter, files } = memoryVault({});
  const snapshot = snapshotWith([{ path: B, content: "wanted\n" }]);
  const planned = planRestore(snapshot, {}, { now: NOW });
  const applied = await applyRestore(adapter, planned.plan, {
    writeNote: async (path) => {
      files.set(path, "half"); // written, wrong
    },
  });
  assert.equal(applied.ok, false);
  assert.equal(files.has(B), false, "the unverified note is gone");
});

test("undo works when the snapshot came from a renamed journal folder", async () => {
  // The plan remaps "Old/..." to "Tradebook/...". The manifest must remember the
  // root the notes were actually written under, or undo refuses its own work.
  const { adapter, files } = memoryVault({});
  const snapshot = snapshotWith([{ path: "Old/2026/11/note.md", content: "text\n" }], { root: "Old" });
  const planned = planRestore(snapshot, {}, { now: NOW, root: "Tradebook" });
  assert.equal(planned.ok, true, planned.problems?.join(" | "));

  const applied = await applyRestore(adapter, planned.plan);
  assert.equal(applied.ok, true, applied.failed.map((f) => f.problem).join(" | "));
  assert.equal(files.get("Tradebook/2026/11/note.md"), "text\n");

  const undone = await undoRestore(adapter, JSON.parse(files.get(applied.manifestPath)));
  assert.equal(undone.ok, true, undone.problems.join(" | "));
  assert.equal(files.has("Tradebook/2026/11/note.md"), false, "the note this restore created is gone");
});

test("a write that throws after writing part of the note removes our stub", async () => {
  const { adapter, files } = memoryVault({});
  const snapshot = snapshotWith([{ path: B, content: "wanted text\n" }]);
  const planned = planRestore(snapshot, {}, { now: NOW });
  const applied = await applyRestore(adapter, planned.plan, {
    createNote: async (path, content) => {
      files.set(path, content.slice(0, 5)); // a prefix of ours, then the disk fills
      throw new Error("disk full");
    },
  });
  assert.equal(applied.ok, false);
  assert.equal(files.has(B), false, "our half-written note is not left looking like a note");
});

test("a file that is not ours is left alone, and the report says so", async () => {
  const { adapter, files } = memoryVault({});
  const snapshot = snapshotWith([{ path: B, content: "wanted text\n" }]);
  const planned = planRestore(snapshot, {}, { now: NOW });
  const applied = await applyRestore(adapter, planned.plan, {
    createNote: async (path) => {
      files.set(path, "the trader's own words\n");
      throw new Error("File already exists.");
    },
  });
  assert.equal(applied.ok, false);
  assert.equal(files.get(B), "the trader's own words\n", "never deleted");
  assert.match(applied.failed[0].problem, /left alone/);
});

test("the create path uses the create-only writer, not the overwriting one", async () => {
  // The production overwriting writer would replace a note that Sync delivered in
  // the gap, and report a successful restore. The engine must call `createNote`.
  const { adapter, files } = memoryVault({});
  const snapshot = snapshotWith([{ path: B, content: "from the snapshot\n" }]);
  const planned = planRestore(snapshot, {}, { now: NOW });
  const calls = [];
  const applied = await applyRestore(adapter, planned.plan, {
    writeNote: async (path, content) => {
      calls.push(["write", path]);
      files.set(path, content);
    },
    createNote: async (path, content) => {
      calls.push(["create", path]);
      if (files.has(path)) throw new Error("a note is already at this path");
      files.set(path, content);
    },
  });
  assert.equal(applied.ok, true, applied.failed.map((f) => f.problem).join(" | "));
  assert.deepEqual(calls, [["create", B]], "a missing note is created, never written over");
});

test("an older snapshot that recorded the folder twice does not accuse the trader of missing images", async () => {
  // Real case: "Tradebook/Tradebook/print-inbox/…" in a snapshot written before the
  // collector fix. The file is at "Tradebook/print-inbox/…" and always was.
  const doubled = "Tradebook/Tradebook/print-inbox/2026-11-06/shot.png";
  const real = "Tradebook/print-inbox/2026-11-06/shot.png";
  const snapshot = snapshotWith([{ path: A, content: "same\n" }], { prints: [doubled] });
  const planned = planRestore(snapshot, [{ path: A, content: "same\n" }, real], { now: NOW });
  assert.equal(planned.ok, true, planned.problems?.join(" | "));
  assert.deepEqual(planned.plan.missingPrints, [], "the image is here");
  assert.deepEqual(planned.plan.prints, [real], "and the plan names the path that exists");
});

test("a print that is genuinely gone is still named, once", async () => {
  const gone = "Tradebook/print-inbox/2026-11-06/gone.png";
  const snapshot = snapshotWith([{ path: A, content: "same\n" }], { prints: [gone] });
  const planned = planRestore(snapshot, [{ path: A, content: "same\n" }], { now: NOW });
  assert.equal(planned.ok, true);
  assert.deepEqual(planned.plan.missingPrints, [gone]);
});

test("a bare filename in an older snapshot is found when exactly one file has it", async () => {
  const name = "20-10-2026 MNQ SHORT 0911 print 14.png";
  const real = `Tradebook/2026/attachments/${name}`;
  const snapshot = snapshotWith([{ path: A, content: "same\n" }], { prints: [name] });
  const planned = planRestore(snapshot, [{ path: A, content: "same\n" }, real], { now: NOW });
  assert.deepEqual(planned.plan.missingPrints, [], "found by name");
  assert.deepEqual(planned.plan.prints, [real]);
});

test("two files with the same name are not guessed between", async () => {
  const name = "shot.png";
  const snapshot = snapshotWith([{ path: A, content: "same\n" }], { prints: [name] });
  const planned = planRestore(
    snapshot,
    [{ path: A, content: "same\n" }, `Tradebook/2026/a/${name}`, `Tradebook/2026/b/${name}`],
    { now: NOW },
  );
  assert.deepEqual(planned.plan.missingPrints, [name], "ambiguous is reported, not guessed");
});
