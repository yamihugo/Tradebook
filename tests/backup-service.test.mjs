import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import path from "node:path";

/**
 * The run, end to end — on a fake vault folder.
 *
 * What is pinned here is the *order* of the four rules, because the order is
 * the safety property: an empty read must abort before anything is written
 * (D3), a write that does not verify must prune nothing (I2), a run that finds
 * no change must create no file (D2), and a file that fails verification must
 * never be deleted by rotation.
 *
 * Every test below fails against a stub that writes unconditionally, prunes
 * without verifying, and skips the fingerprint — point SERVICE_SRC at such a
 * stub to see it (see the commit message for the path used).
 */

const root = path.resolve(import.meta.dirname, "..");
const entry = process.env.SERVICE_SRC ? path.resolve(process.env.SERVICE_SRC) : path.join(root, "src/lib/backupService.ts");

async function bundle(file, name) {
  const result = await build({
    entryPoints: { [name]: file },
    bundle: true,
    format: "esm",
    platform: "browser",
    outdir: "bundle",
    write: false,
  });
  return import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`);
}

const { runSnapshot, describeLastRun, shouldRunSnapshot, journalFingerprint } = await bundle(entry, "service");
const { buildSnapshot, writeSnapshot, verifySnapshotFile } = await bundle(
  path.join(root, "src/lib/snapshots.ts"),
  "snapshots"
);

const FOLDER = "Tradebook/_tradebook/backups";
const NOW = "2026-12-10T12:00:00.000Z";

const settings = {
  tradesFolder: "Tradebook",
  propAccounts: [{ id: "a1" }, { id: "a2" }],
  archivedAccounts: [],
  payouts: [{ id: "p1" }],
  deposits: [],
};

/** An in-memory backup folder that can truncate on rename, like Android's. */
function memoryFolder(seed = {}) {
  const files = new Map(Object.entries(seed));
  const log = [];
  const adapter = {
    truncateOnRename: 0,
    async list(folder) {
      return { files: [...files.keys()].filter((p) => p.startsWith(`${folder}/`)), folders: [] };
    },
    async stat(p) {
      if (!files.has(p)) return null;
      return { size: new TextEncoder().encode(files.get(p)).length };
    },
    async exists(p) {
      return files.has(p);
    },
    async read(p) {
      if (!files.has(p)) throw new Error(`no such file: ${p}`);
      log.push(["read", p]);
      return files.get(p);
    },
    async write(p, data) {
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

function contents(files) {
  return [...files.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

/** Put a real, verified snapshot in the folder at a past date. */
async function seed(adapter, takenAt, notes = [{ path: "Tradebook/old.md", content: "old\n" }]) {
  const snapshot = buildSnapshot({
    settings,
    notes,
    takenAt,
    pluginVersion: "1.1.4",
    device: "a1b2",
    vault: "Example Vault",
    root: "Tradebook",
  });
  return writeSnapshot(adapter, FOLDER, snapshot);
}

function makeDeps(folder, notes, over = {}) {
  return {
    adapter: folder.adapter,
    folder: FOLDER,
    root: "Tradebook",
    listNotes: () => Object.keys(notes),
    readNote: async (p) => {
      if (!(p in notes)) throw new Error(`no such note: ${p}`);
      const value = notes[p];
      if (value instanceof Error) throw value;
      return value;
    },
    isOpenInEditor: () => false,
    settings,
    manifestVersion: "1.1.4",
    device: "a1b2",
    now: () => new Date(NOW),
    options: { vault: "Example Vault" },
    ...over,
  };
}

test("a happy run writes one verified snapshot and prunes exactly what the plan says", async () => {
  const folder = memoryFolder();
  const seeded = [];
  for (const day of ["01", "02", "03", "04", "05", "06", "07", "08", "09"]) {
    seeded.push(await seed(folder.adapter, `2026-12-${day}T09:00:00.000Z`));
  }
  // The third-oldest is damaged evidence: the plan will ask for it, and rotation
  // must refuse to delete a file that does not verify.
  const damaged = seeded[1]; // 2026-12-02
  folder.files.set(damaged.path, folder.files.get(damaged.path).slice(0, 40));
  folder.files.set(`${FOLDER}/notes.json`, "not ours");

  const notes = {
    "Tradebook/2026/09/trades/b.md": `B\n${"x".repeat(600)}`,
    "Tradebook/2026/09/trades/a.md": `A\n${"y".repeat(600)}`,
    "Tradebook/library/strategy.md": `S\n${"z".repeat(600)}`,
  };

  const report = await runSnapshot(makeDeps(folder, notes));

  assert.equal(report.status, "written");
  assert.equal(report.unchanged, false);
  assert.equal(report.snapshot.notes, 3);
  assert.match(report.snapshot.name, /^tradebook-snapshot-2026-12-10-120000Z-a1b2\.json$/);
  assert.ok(folder.files.has(report.snapshot.path), "the snapshot is on disk at the name the report gives");

  const check = await verifySnapshotFile(folder.adapter, report.snapshot.path);
  assert.equal(check.state, "verified", "and it verifies at its final path");
  assert.deepEqual(
    check.snapshot.notes.map((note) => note.path),
    ["Tradebook/2026/09/trades/a.md", "Tradebook/2026/09/trades/b.md", "Tradebook/library/strategy.md"]
  );

  // Ten days of snapshots: the seven in the daily window stay, the three before
  // it are outside every bucket and go oldest-first (R1) — except the damaged
  // one, which is left and named.
  assert.deepEqual(report.deleted, [seeded[0].name, seeded[2].name], "oldest first");
  assert.equal(folder.files.has(seeded[0].path), false);
  assert.equal(folder.files.has(seeded[2].path), false);

  assert.ok(folder.files.has(damaged.path), "a file that does not verify is never deleted by rotation");
  assert.ok(
    report.warnings.some((warning) => warning.includes(damaged.name)),
    "and it is named in the report, not silently kept"
  );
  assert.equal(folder.files.get(`${FOLDER}/notes.json`), "not ours", "a file we did not write is untouched");

  assert.equal(report.kept, 8, "ten files, two removed, the damaged one stays");
  assert.match(describeLastRun(report, { timeZone: "UTC" }), /^Snapshot saved: 3 notes, \d+ KB, 12:00$/);
});

test("an empty read aborts the run and leaves the folder byte-identical", async () => {
  const folder = memoryFolder();
  await seed(folder.adapter, "2026-12-09T09:00:00.000Z");
  folder.log.length = 0; // seeding is not this run's doing
  const before = contents(folder.files);

  const notes = {
    "Tradebook/good.md": "G\n",
    "Tradebook/blank.md": "",
  };

  const report = await runSnapshot(makeDeps(folder, notes));

  assert.equal(report.status, "aborted");
  assert.equal(report.reason, "empty-read");
  assert.deepEqual(report.paths, ["Tradebook/blank.md"], "the report names the note that read empty");
  assert.deepEqual(report.deleted, []);
  assert.deepEqual(contents(folder.files), before, "not one byte in the folder changed");
  assert.equal(
    folder.log.some(([op]) => op === "write" || op === "remove" || op === "rename"),
    false,
    "nothing was written, pruned or renamed"
  );

  const sentence = describeLastRun(report, { timeZone: "UTC" });
  assert.match(sentence, /^Snapshot paused: Tradebook\/blank\.md/);
  assert.match(sentence, /previous snapshot is intact/);
});

test("a write that fails at its final name leaves every earlier snapshot untouched", async () => {
  const folder = memoryFolder();
  await seed(folder.adapter, "2025-01-05T09:00:00.000Z");
  await seed(folder.adapter, "2025-02-05T09:00:00.000Z");
  const before = contents(folder.files);
  folder.adapter.truncateOnRename = 40; // Android's copy+delete rename, cut short

  const report = await runSnapshot(makeDeps(folder, { "Tradebook/a.md": "A\n" }));

  assert.equal(report.status, "failed");
  assert.deepEqual(report.deleted, [], "no pruning runs when the write did not verify");
  assert.deepEqual(contents(folder.files), before, "the folder is exactly as it was");
  assert.equal(
    [...folder.files.keys()].some((p) => p.endsWith(".part")),
    false,
    "the failed temp is cleaned up"
  );
  assert.equal(
    [...folder.files.keys()].some((p) => p.includes("2026-12-10")),
    false,
    "and no file is left at the new snapshot's name"
  );
  assert.match(describeLastRun(report), /^Snapshot failed/);
  assert.match(describeLastRun(report), /previous snapshot is intact/);
});

test("two runs with nothing changed do not duplicate; an edit makes exactly one new snapshot", async () => {
  const folder = memoryFolder();
  const notes = { "Tradebook/a.md": "AAAA\n", "Tradebook/b.md": "BBBB\n" };
  let clock = new Date(NOW);

  const first = await runSnapshot(makeDeps(folder, notes, { now: () => clock }));
  assert.equal(first.status, "written");
  assert.equal(first.unchanged, false);
  const countAfterFirst = folder.files.size;
  assert.equal(countAfterFirst, 1);

  clock = new Date(Date.parse(NOW) + 60 * 60 * 1000);
  const second = await runSnapshot(makeDeps(folder, notes, { now: () => clock }));

  assert.equal(second.unchanged, true, "the newest snapshot already holds exactly this journal");
  assert.equal(folder.files.size, countAfterFirst, "no second file, not even one with a new timestamp");
  assert.deepEqual(second.deleted, []);
  assert.match(describeLastRun(second, { timeZone: "UTC" }), /^Nothing has changed since the snapshot at 12:00/);

  // Same length, one different character: only a content fingerprint can see it.
  notes["Tradebook/a.md"] = "AAAB\n";
  clock = new Date(Date.parse(NOW) + 2 * 60 * 60 * 1000);
  const third = await runSnapshot(makeDeps(folder, notes, { now: () => clock }));

  assert.equal(third.unchanged, false, "a length-preserving edit still counts as a change");
  assert.equal(folder.files.size, countAfterFirst + 1, "exactly one new snapshot");
  const written = await verifySnapshotFile(folder.adapter, third.snapshot.path);
  assert.equal(written.snapshot.notes.find((note) => note.path === "Tradebook/a.md").content, "AAAB\n");
});

test("a note open in an editor is left out, the rest is snapshotted, and it is named", async () => {
  const folder = memoryFolder();
  const notes = {
    "Tradebook/a.md": "A\n",
    "Tradebook/b.md": "B\n",
    "Tradebook/c.md": "C\n",
  };

  const report = await runSnapshot(
    makeDeps(folder, notes, { isOpenInEditor: (p) => p === "Tradebook/b.md" })
  );

  assert.equal(report.status, "written");
  assert.deepEqual(report.skipped.openInEditor, ["Tradebook/b.md"]);
  assert.equal(report.snapshot.notes, 2, "the other two are copied");
  assert.ok(
    report.warnings.some((warning) => warning.includes("Tradebook/b.md")),
    "the skipped note is named in the report"
  );

  const check = await verifySnapshotFile(folder.adapter, report.snapshot.path);
  assert.deepEqual(check.snapshot.notes.map((note) => note.path), ["Tradebook/a.md", "Tradebook/c.md"]);
});

test("above the size threshold the run reports the weekly cadence sentence", async () => {
  const big = { "Tradebook/big.md": "x".repeat(Math.round(8.5 * 1024 * 1024)) };
  const large = await runSnapshot(makeDeps(memoryFolder(), big));

  assert.equal(large.status, "written");
  assert.equal(large.cadence, "weekly");
  assert.match(large.cadenceSentence, /large/);
  assert.match(large.cadenceSentence, /automatic snapshots now run weekly/);

  const small = await runSnapshot(makeDeps(memoryFolder(), { "Tradebook/a.md": "A\n" }));
  assert.equal(small.cadence, "daily");
  assert.match(small.cadenceSentence, /automatic snapshots run daily/);
});

test("a note that cannot be read aborts the run instead of writing a snapshot without it", async () => {
  const folder = memoryFolder();
  await seed(folder.adapter, "2026-12-09T09:00:00.000Z");
  const before = contents(folder.files);

  const notes = {
    "Tradebook/good.md": "G\n",
    "Tradebook/locked.md": new Error("permission denied"),
  };

  const report = await runSnapshot(makeDeps(folder, notes));

  assert.equal(report.status, "aborted");
  assert.equal(report.reason, "note-unreadable");
  assert.deepEqual(report.paths, ["Tradebook/locked.md"]);
  assert.deepEqual(contents(folder.files), before, "the previous snapshot is untouched");
  assert.equal(report.skipped.unreadable[0].path, "Tradebook/locked.md");
  assert.match(describeLastRun(report), /could not be read/);
});

// ---------------------------------------------------------------------------
// The once-a-day rule (wiring, not the engine)
// ---------------------------------------------------------------------------

test("a device with no last run takes one", () => {
  assert.equal(shouldRunSnapshot(undefined, "2026-12-10T12:00:00.000Z", "daily"), true);
  assert.equal(shouldRunSnapshot(null, "2026-12-10T12:00:00.000Z", "daily"), true);
});

test("a second launch on the same UTC day does not run again", () => {
  assert.equal(
    shouldRunSnapshot("2026-12-10T00:05:00.000Z", "2026-12-10T23:55:00.000Z", "daily"),
    false,
    "23:55 is the same UTC day as 00:05"
  );
});

test("the first instant of the next UTC day runs again", () => {
  assert.equal(
    shouldRunSnapshot("2026-12-10T23:59:00.000Z", "2026-12-11T00:01:00.000Z", "daily"),
    true,
    "a minute past midnight is a new day"
  );
});

test("a manual snapshot always runs, even twice on one day", () => {
  assert.equal(
    shouldRunSnapshot("2026-12-10T12:00:00.000Z", "2026-12-10T12:01:00.000Z", "manual"),
    true
  );
});

test("a clock that has gone backwards does not write a second snapshot for the day", () => {
  assert.equal(
    shouldRunSnapshot("2026-12-10T12:00:00.000Z", "2026-12-09T12:00:00.000Z", "daily"),
    false,
    "the earlier day was already covered by the run whose stamp lies after it"
  );
  assert.equal(
    shouldRunSnapshot("2026-12-10T12:00:00.000Z", "2026-12-09T12:00:00.000Z", "manual"),
    true,
    "but a person asking still gets one"
  );
});

test("an unreadable last stamp is treated as a first run", () => {
  assert.equal(shouldRunSnapshot("not a date", "2026-12-10T12:00:00.000Z", "daily"), true);
});

test("the run's own bookkeeping is not a change to the journal", () => {
  // Every run rewrites lastSnapshotAt/summary/cadence inside `settings`, and the
  // snapshot stores settings as they were. Comparing them whole made the "nothing
  // changed, no new copy" rule unreachable in the app.
  const notes = [{ path: "Tradebook/a.md", content: "x\n" }];
  const before = { tradesFolder: "Tradebook", lastSnapshotAt: "2026-12-01T00:00:00.000Z" };
  const after = {
    tradesFolder: "Tradebook",
    lastSnapshotAt: "2026-12-02T09:00:00.000Z",
    lastSnapshotSummary: "Snapshot saved: 1 note, 4 KB.",
    lastSnapshotWarnings: ["a note was open in an editor"],
    snapshotCadence: "daily",
  };
  assert.equal(journalFingerprint(notes, before, []), journalFingerprint(notes, after, []), "same journal");

  // A real setting still counts.
  assert.notEqual(
    journalFingerprint(notes, before, []),
    journalFingerprint(notes, { ...after, currency: "EUR" }, []),
    "a changed setting is a change",
  );
  // So does a changed note.
  assert.notEqual(
    journalFingerprint(notes, before, []),
    journalFingerprint([{ path: "Tradebook/a.md", content: "edited\n" }], before, []),
  );
});

test("a weekly cadence waits seven days — the label is not a wish", () => {
  const last = "2026-12-01T23:59:00.000Z";
  assert.equal(shouldRunSnapshot(last, "2026-12-02T00:01:00.000Z", "daily", "weekly"), false, "one day later");
  assert.equal(shouldRunSnapshot(last, "2026-12-07T09:00:00.000Z", "daily", "weekly"), false, "six days later");
  assert.equal(shouldRunSnapshot(last, "2026-12-08T00:01:00.000Z", "daily", "weekly"), true, "seven days later");
  // and daily is unchanged
  assert.equal(shouldRunSnapshot(last, "2026-12-02T00:01:00.000Z", "daily", "daily"), true);
  assert.equal(shouldRunSnapshot(last, "2026-12-01T23:59:30.000Z", "daily", "daily"), false, "same day");
});

test("our own pre-restore records are not foreign files, and they do not pile up", async () => {
  const folder = memoryFolder();
  // Seven undo records, as if the trader had restored seven times.
  const names = [];
  for (let i = 1; i <= 7; i++) {
    const name = `pre-restore-2026-12-0${i}-1200${String(i).padStart(2, "0")}Z.json`;
    names.push(name);
    folder.files.set(`${FOLDER}/${name}`, JSON.stringify({ kind: "tradebook-pre-restore", version: 1, willCreate: [] }));
  }
  const notes = { "Tradebook/a.md": "hello\n" };

  const report = await runSnapshot(makeDeps(folder, notes));

  // Nothing may call our own file "left alone (not written by this version)".
  assert.equal(
    report.warnings.some((line) => /other file/i.test(line) && /left alone/i.test(line)),
    false,
    report.warnings.join(" | "),
  );
  // The newest five stay, the two oldest go.
  const left = [...folder.files.keys()].filter((path) => path.includes("pre-restore-"));
  assert.equal(left.length, 5, left.join(", "));
  assert.ok(left.some((path) => path.endsWith(names[6])), "the newest record is kept");
  assert.equal(left.some((path) => path.endsWith(names[0])), false, "the oldest is gone");
});
