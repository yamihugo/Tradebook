import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import path from "node:path";

/**
 * The snapshot writer, on a fake vault folder.
 *
 * What is pinned here is not "it writes a file" — it is the four ways a file
 * that *looks* like a snapshot could be wrong: it truncates on the rename, a
 * byte changes after it lands, it loses its integrity block, or it records a
 * note the read came back empty for. Each of those must be caught by reading the
 * bytes back, so every test below fails against a writer that skips
 * verification (set SNAPSHOT_SRC to such a stub to see it).
 */

const root = path.resolve(import.meta.dirname, "..");
const entry = process.env.SNAPSHOT_SRC ? path.resolve(process.env.SNAPSHOT_SRC) : path.join(root, "src/lib/snapshots.ts");

const bundle = await build({
  entryPoints: { snapshots: entry },
  bundle: true,
  format: "esm",
  platform: "browser",
  outdir: "bundle",
  write: false,
});
const { buildSnapshot, writeSnapshot, verifySnapshotFile, verifySnapshotText, emptyReads, snapshotFilename, EmptyNoteReadError } =
  await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`);

const FOLDER = "Tradebook/_tradebook/backups";
const TAKEN_AT = "2026-12-01T09:14:02.113Z";
const FINAL = `${FOLDER}/tradebook-snapshot-2026-12-01-091402Z-a1b2.json`;

/** An in-memory folder that can fail, truncate on write, or truncate on rename. */
function memoryFolder(seed = {}) {
  const files = new Map(Object.entries(seed));
  const log = [];
  const adapter = {
    truncateOnRename: 0,
    failNextWrite: false,
    async exists(p) {
      return files.has(p);
    },
    async read(p) {
      if (!files.has(p)) throw new Error(`no such file: ${p}`);
      const data = files.get(p);
      log.push(["read", p]);
      return data;
    },
    async write(p, data) {
      if (adapter.failNextWrite) {
        files.set(p, data.slice(0, Math.min(24, data.length)));
        throw new Error("synthetic write failure: disk full");
      }
      log.push(["write", p]);
      files.set(p, data);
    },
    async remove(p) {
      log.push(["remove", p]);
      files.delete(p);
    },
    async rename(from, to) {
      if (!files.has(from)) throw new Error(`no such file: ${from}`);
      let data = files.get(from);
      if (adapter.truncateOnRename) data = data.slice(0, Math.max(0, data.length - adapter.truncateOnRename));
      log.push(["rename", from, to]);
      files.set(to, data);
      files.delete(from);
    },
  };
  return { adapter, files, log };
}

const settings = {
  tradesFolder: "Tradebook",
  journalName: "Journal",
  propAccounts: [{ id: "a1" }, { id: "a2" }],
  archivedAccounts: [{ id: "old" }],
  payouts: [{ id: "p1" }],
  deposits: [{ id: "d1" }, { id: "d2" }],
};

const notes = [
  { path: "Tradebook/2026/09/trades/b.md", content: "---\ntype: trade\n---\nB\n" },
  { path: "Tradebook/2026/09/trades/a.md", content: "A\n" },
];

const input = (over = {}) => ({
  settings,
  notes,
  prints: ["Tradebook/2026/09/attachments/z.png", "Tradebook/2026/09/attachments/z.png"],
  takenAt: TAKEN_AT,
  pluginVersion: "1.1.4",
  device: "A1B2",
  vault: "Example Vault",
  root: "Tradebook",
  ...over,
});

const utf8 = (text) => new TextEncoder().encode(text).length;

test("the file carries the design's shape, key order and integrity block", () => {
  const snapshot = buildSnapshot(input());

  assert.deepEqual(Object.keys(snapshot), [
    "kind",
    "version",
    "takenAt",
    "pluginVersion",
    "device",
    "vault",
    "root",
    "trigger",
    "settings",
    "counts",
    "notes",
    "prints",
    "integrity",
  ]);
  assert.equal(snapshot.kind, "tradebook-backup");
  assert.equal(snapshot.version, 2);
  assert.equal(snapshot.device, "a1b2", "the device token is lowercase hex");
  assert.equal(snapshot.trigger, "daily");
  assert.deepEqual(
    snapshot.notes.map((n) => n.path),
    ["Tradebook/2026/09/trades/a.md", "Tradebook/2026/09/trades/b.md"],
    "notes are sorted, so the same journal produces the same bytes"
  );
  assert.deepEqual(snapshot.prints, ["Tradebook/2026/09/attachments/z.png"], "print paths are deduped, no bytes");
  assert.deepEqual(snapshot.counts, { accounts: 2, archived: 1, trades: 2, payouts: 1, deposits: 2, prints: 1 });

  assert.equal(snapshot.integrity.algo, "crc32");
  assert.match(snapshot.integrity.crc, /^[0-9a-f]{8}$/);
  assert.equal(snapshot.integrity.notes, 2);
  assert.equal(snapshot.integrity.noteChars, notes.reduce((n, x) => n + x.content.length, 0));
  assert.equal(snapshot.integrity.bytes, utf8(JSON.stringify(snapshot)), "bytes is the whole file, not JSON.length");
  assert.equal(verifySnapshotText(JSON.stringify(snapshot)).state, "verified");
  assert.equal(JSON.stringify(JSON.parse(JSON.stringify(snapshot))), JSON.stringify(snapshot), "the file round-trips");
});

test("a good write verifies at the temp name and again at the final name", async () => {
  const { adapter, files, log } = memoryFolder();
  const snapshot = buildSnapshot(input());

  const written = await writeSnapshot(adapter, FOLDER, snapshot);

  assert.equal(written.path, FINAL);
  assert.equal(written.bytes, snapshot.integrity.bytes);
  const ops = log.map(([op]) => op);
  assert.deepEqual(ops, ["write", "read", "rename", "read"], "write → read temp → rename → read final");
  const [writeAt, readTempAt, renameFrom, readFinalAt] = log;
  assert.match(writeAt[1], /\.json\.[0-9a-f]{8}\.part$/, "the temp carries a random token, not a shared .part name");
  assert.equal(readTempAt[1], writeAt[1], "the temp is read back before the rename");
  assert.equal(renameFrom[1], writeAt[1]);
  assert.equal(readFinalAt[1], FINAL, "the final name is read back, not assumed");

  assert.equal(verifySnapshotText(files.get(FINAL)).state, "verified", "the bytes at the temp name verified");
  const final = await verifySnapshotFile(adapter, FINAL);
  assert.equal(final.state, "verified", "and so did the bytes at the final name");
  assert.deepEqual(final.snapshot, snapshot);
});

test("a rename that truncates is caught, the file is deleted and the write throws", async () => {
  const { adapter, files } = memoryFolder();
  adapter.truncateOnRename = 40; // Android's copy+delete rename, interrupted
  const snapshot = buildSnapshot(input());

  await assert.rejects(writeSnapshot(adapter, FOLDER, snapshot), /did not read back intact from its final name/);
  assert.equal(files.size, 0, "no truncated file is left bearing a snapshot name");
  assert.equal([...files.keys()].some((p) => p.endsWith(".part")), false, "and no temp is left either");
});

test("two writes in the same second never collide and never overwrite", async () => {
  const existing = `${FOLDER}/someone-elses.json`;
  const { adapter, files } = memoryFolder({ [existing]: "not ours" });
  const snapshot = buildSnapshot(input());

  const first = await writeSnapshot(adapter, FOLDER, snapshot);
  const firstBytes = files.get(first.path);
  const second = await writeSnapshot(adapter, FOLDER, snapshot);

  assert.notEqual(first.path, second.path, "the same instant from the same device still gets a fresh name");
  assert.equal(second.path, `${FOLDER}/tradebook-snapshot-2026-12-01-091402Z-a1b2-2.json`);
  assert.equal(files.get(first.path), firstBytes, "the first snapshot keeps every byte");
  assert.equal(files.get(existing), "not ours", "a file we did not write is not touched");
  assert.equal((await verifySnapshotFile(adapter, first.path)).state, "verified");
  assert.equal((await verifySnapshotFile(adapter, second.path)).state, "verified");
  assert.equal(files.size, 3);
});

test("a name that appears between the probe and the rename is refused, not replaced", async () => {
  const { adapter, files } = memoryFolder();
  const snapshot = buildSnapshot(input());
  const write = adapter.write;
  adapter.write = async (p, data) => {
    await write(p, data);
    // Another device lands the same name while our temp is being written.
    files.set(FINAL, "the other device's file");
  };

  await assert.rejects(writeSnapshot(adapter, FOLDER, snapshot), /refusing to overwrite/);
  assert.equal(files.get(FINAL), "the other device's file", "their snapshot is untouched");
  assert.equal([...files.keys()].some((p) => p.endsWith(".part")), false, "our temp is cleaned up");
});

test("a v2 file with no integrity block is damaged, not an older format", async () => {
  const { adapter, files } = memoryFolder();
  const snapshot = buildSnapshot(input());
  const { integrity, ...withoutBlock } = JSON.parse(JSON.stringify(snapshot));
  files.set(FINAL, JSON.stringify(withoutBlock));

  const check = await verifySnapshotFile(adapter, FINAL);
  assert.equal(check.ok, false);
  assert.equal(check.state, "damaged");
  assert.match(check.problem, /integrity block is missing/);
  assert.match(check.problem, /not an older format/);

  // A real v1 file has no block at all. That is a different case, and it is not
  // "usable but unverified": nothing about it can be checked, so it is listed and
  // refused. Restoring a file nothing has verified is how a snapshot stops being
  // evidence of anything.
  files.set(`${FOLDER}/tradebook-backup-2026-11-01.json`, JSON.stringify({ kind: "tradebook-backup", version: 1, notes: [], settings: {} }));
  const v1 = await verifySnapshotFile(adapter, `${FOLDER}/tradebook-backup-2026-11-01.json`);
  assert.equal(v1.ok, false);
  assert.equal(v1.state, "unsupported");
});

test("a byte changed after writing fails verification", async () => {
  const { adapter, files } = memoryFolder();
  const snapshot = buildSnapshot(input());
  const written = await writeSnapshot(adapter, FOLDER, snapshot);

  // Same length: only the checksum can see this one.
  const original = files.get(written.path);
  const flipped = original.replace('content":"A\\n"', 'content":"Z\\n"');
  assert.notEqual(flipped, original, "the test really changed a byte");
  assert.equal(flipped.length, original.length);
  files.set(written.path, flipped);

  const sameLength = await verifySnapshotFile(adapter, written.path);
  assert.equal(sameLength.state, "damaged");
  assert.ok(sameLength.problems.some((p) => /checksum mismatch/.test(p)), "the CRC catches same-length corruption");
  assert.equal(
    sameLength.problems.some((p) => /byte count mismatch/.test(p)),
    false,
    "a byte count alone would have passed it"
  );

  // Different length: the byte count catches it even if the payload is untouched.
  files.set(written.path, `${original}\n`);
  const longer = await verifySnapshotFile(adapter, written.path);
  assert.equal(longer.state, "damaged");
  assert.ok(longer.problems.some((p) => /byte count mismatch/.test(p)));
});

test("a truncated file is damaged while a missing one is unreadable", async () => {
  const { adapter, files } = memoryFolder();
  const snapshot = buildSnapshot(input());
  const written = await writeSnapshot(adapter, FOLDER, snapshot);

  files.set(written.path, files.get(written.path).slice(0, 120));
  const truncated = await verifySnapshotFile(adapter, written.path);
  assert.equal(truncated.state, "damaged");
  assert.match(truncated.problem, /not valid JSON/);

  const missing = await verifySnapshotFile(adapter, `${FOLDER}/absent.json`);
  assert.equal(missing.state, "unreadable", "a placeholder the sync client has not fetched is not 'damaged'");
  assert.equal(missing.ok, false);
});

test("an empty note read is reported and never recorded", async () => {
  const passed = [
    { path: "Tradebook/a.md", content: "A\n" },
    { path: "Tradebook/b.md", content: "" },
    { path: "Tradebook/c.md", content: "" },
  ];
  assert.deepEqual(emptyReads(passed), ["Tradebook/b.md", "Tradebook/c.md"]);
  assert.deepEqual(emptyReads([{ path: "Tradebook/space.md", content: " " }]), [], "whitespace is content");

  assert.throws(
    () => buildSnapshot(input({ notes: passed })),
    (err) => {
      assert.ok(err instanceof EmptyNoteReadError);
      assert.deepEqual(err.paths, ["Tradebook/b.md", "Tradebook/c.md"]);
      assert.match(err.message, /Tradebook\/b\.md/);
      return true;
    }
  );
});

test("the writer refuses a snapshot whose block does not match its contents", async () => {
  const { adapter, files } = memoryFolder();
  const snapshot = buildSnapshot(input());
  const tampered = { ...snapshot, integrity: { ...snapshot.integrity, crc: "00000000" } };

  await assert.rejects(writeSnapshot(adapter, FOLDER, tampered), /refusing to write a snapshot that does not verify/);
  assert.equal(files.size, 0, "nothing reached the folder");
});

test("the name is UTC and carries the device token", () => {
  assert.equal(snapshotFilename(TAKEN_AT, "a1b2"), "tradebook-snapshot-2026-12-01-091402Z-a1b2.json");
  // 23:30 in Berlin on 1 Dec is 22:30Z the same day; a name must not follow the
  // wall clock of the machine that wrote it.
  assert.equal(snapshotFilename("2026-12-01T23:30:00+01:00", "c3d4"), "tradebook-snapshot-2026-12-01-223000Z-c3d4.json");
  assert.throws(() => snapshotFilename(TAKEN_AT, "nope"));
});

// ---------------------------------------------------------------------------
// A format with nothing to check is not restorable
// ---------------------------------------------------------------------------

test("a file from a format that kept no check is listed, and refused", () => {
  // v1 has no fingerprint, no byte count and no note count, so nothing about it
  // can be verified. Offering "restore anyway" would make a snapshot a guess.
  const v1 = JSON.stringify({
    kind: "tradebook-backup",
    version: 1,
    takenAt: "2026-01-01T00:00:00.000Z",
    notes: [{ path: "Tradebook/2026/01/n.md", content: "text\n" }],
  });
  const verdict = verifySnapshotText(v1);
  assert.equal(verdict.ok, false);
  assert.equal(verdict.state, "unsupported");
  assert.match(verdict.problem, /no way to check/i);
});
