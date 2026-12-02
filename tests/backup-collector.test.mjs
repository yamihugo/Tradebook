import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import path from "node:path";

/**
 * The journal collector: which notes a snapshot may contain.
 *
 * Each test pins one of the three ways a "backup" quietly stops being one:
 * an empty read recorded as an empty note (D3), a note captured while an editor
 * still holds a half-written buffer, and a read failure dropped without a word
 * (what `collectJournalNotes` in `main.ts` does today). The maps and diffs are
 * pinned separately because the daily pass (D2) has to notice an edit that
 * leaves the file's length untouched.
 *
 * Point COLLECTOR_SRC at a stub that reproduces the old behaviour — read every
 * file, catch and drop errors, include `""` — and every test here fails.
 */

const root = path.resolve(import.meta.dirname, "..");
const entry = process.env.COLLECTOR_SRC
  ? path.resolve(process.env.COLLECTOR_SRC)
  : path.join(root, "src/lib/backupCollector.ts");

const bundle = await build({
  entryPoints: { collector: entry },
  bundle: true,
  format: "esm",
  platform: "browser",
  outdir: "bundle",
  write: false,
});
const { collectJournal, fingerprintNotes, changedNotes } = await import(
  `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`
);

const SETTINGS = { tradesFolder: "Tradebook" };

/** A vault-shaped source: files in memory, reads recorded, failures as Errors. */
function memorySource(files, options = {}) {
  const reads = [];
  const open = new Set(options.open ?? []);
  const source = {
    reads,
    async list() {
      const paths = Object.keys(files);
      return options.reverse ? paths.reverse() : paths;
    },
    async read(p) {
      reads.push(p);
      if (!(p in files)) throw new Error(`no such note: ${p}`);
      const value = files[p];
      if (value instanceof Error) throw value;
      return value;
    },
    isOpenInEditor(p) {
      return open.has(p);
    },
  };
  if (options.classify) source.classifyReadError = options.classify;
  return source;
}

test("the population is every markdown note under the root, minus _tradebook", async () => {
  const files = {
    "Tradebook/2026/09/trades/a.md": "A\n",
    "Tradebook/library/strategy.md": "S\n",
    "Tradebook/_tradebook/backups/tradebook-snapshot-x.json": "{}",
    "Tradebook/_tradebook/cache/scratch.md": "cache\n",
    "Elsewhere/b.md": "B\n",
    "Tradebook/chart.png": "png-bytes",
  };
  const result = await collectJournal({ source: memorySource(files), settings: SETTINGS });

  assert.deepEqual(
    result.notes.map((note) => note.path),
    ["Tradebook/2026/09/trades/a.md", "Tradebook/library/strategy.md"],
    "library/ is included — strategy notes and reviews live there; _tradebook/ is not"
  );
  assert.equal(result.notes[0].content, "A\n", "the note's bytes are carried verbatim");
  assert.deepEqual(result.emptyReads, []);
  assert.deepEqual(result.unreadable, []);
  assert.deepEqual(result.undownloaded, []);
  assert.deepEqual(result.openInEditor, []);
});

test("an empty read is excluded and reported, never recorded as an empty note", async () => {
  const files = {
    "Tradebook/good.md": "text\n",
    "Tradebook/blank.md": "",
    "Tradebook/space.md": " ", // whitespace is content, not an empty read
  };
  const result = await collectJournal({ source: memorySource(files), settings: SETTINGS });

  assert.deepEqual(
    result.notes.map((note) => note.path),
    ["Tradebook/good.md", "Tradebook/space.md"],
    "a note that read as '' is not in the snapshot"
  );
  assert.deepEqual(result.emptyReads, ["Tradebook/blank.md"], "the caller gets the path and aborts");
  assert.equal(
    result.unreadable.some((entry) => entry.path === "Tradebook/blank.md"),
    false,
    "an empty read is its own state, not an unreadable one"
  );
});

test("a note open in an editor is skipped before it is read, and reported", async () => {
  const files = { "Tradebook/a.md": "A\n", "Tradebook/b.md": "B\n", "Tradebook/c.md": "C\n" };
  const source = memorySource(files, { open: ["Tradebook/b.md"] });
  const result = await collectJournal({ source, settings: SETTINGS });

  assert.deepEqual(result.openInEditor, ["Tradebook/b.md"]);
  assert.deepEqual(result.notes.map((note) => note.path), ["Tradebook/a.md", "Tradebook/c.md"]);
  assert.equal(source.reads.includes("Tradebook/b.md"), false, "the editor's file is not read at all");
});

test("an open-in-editor predicate that throws is treated as open", async () => {
  const source = {
    async list() {
      return ["Tradebook/a.md"];
    },
    async read() {
      return "A\n";
    },
    isOpenInEditor() {
      throw new Error("the workspace is gone");
    },
  };
  const result = await collectJournal({ source, settings: SETTINGS });
  assert.deepEqual(result.notes, []);
  assert.deepEqual(result.openInEditor, ["Tradebook/a.md"], "the safe side is to skip");
});

test("a failed read is separated from an empty read and classified when the source can", async () => {
  const files = {
    "Tradebook/good.md": "ok\n",
    "Tradebook/empty.md": "",
    "Tradebook/placeholder.md": new Error("file is not downloaded"),
    "Tradebook/damaged.md": new Error("EIO: input/output error"),
    "Tradebook/mystery.md": new Error("read failed"),
  };
  const source = memorySource(files, {
    classify(p) {
      if (p.endsWith("placeholder.md")) return "not-downloaded";
      if (p.endsWith("damaged.md")) return "damaged";
      return undefined; // "I cannot tell"
    },
  });

  const result = await collectJournal({ source, settings: SETTINGS });

  assert.deepEqual(result.notes.map((note) => note.path), ["Tradebook/good.md"]);
  assert.deepEqual(result.emptyReads, ["Tradebook/empty.md"]);
  assert.deepEqual(result.undownloaded, ["Tradebook/placeholder.md"], "a sync placeholder is not damage");
  assert.deepEqual(
    result.unreadable.map((entry) => entry.path),
    ["Tradebook/damaged.md", "Tradebook/mystery.md"]
  );
  assert.match(result.unreadable[0].reason, /damaged/, "a classified failure says what it is");
  assert.match(result.unreadable[1].reason, /unknown/, "an unclassified one says so, rather than guessing");
  assert.equal(result.unreadable.some((entry) => entry.path === "Tradebook/empty.md"), false);
  assert.equal(result.emptyReads.includes("Tradebook/damaged.md"), false);
});

test("with no classifier a thrown read is reported as unknown, never as a placeholder", async () => {
  const files = { "Tradebook/x.md": new Error("cannot read") };
  const result = await collectJournal({ source: memorySource(files), settings: SETTINGS });

  assert.deepEqual(result.undownloaded, [], "silence is not evidence that the file is merely undownloaded");
  assert.equal(result.unreadable.length, 1);
  assert.equal(result.unreadable[0].path, "Tradebook/x.md");
  assert.match(result.unreadable[0].reason, /^the read failed for an unknown reason/);
});

test("fingerprints are content CRCs, so a same-length edit is visible", async () => {
  const before = [
    { path: "Tradebook/a.md", content: "AAAA\n" },
    { path: "Tradebook/b.md", content: "BBBB\n" },
  ];
  const after = [
    { path: "Tradebook/a.md", content: "AAAB\n" }, // same length, one different byte
    { path: "Tradebook/b.md", content: "BBBB\n" },
  ];

  const first = fingerprintNotes(before);
  const second = fingerprintNotes(after);

  assert.deepEqual(Object.keys(first), ["Tradebook/a.md", "Tradebook/b.md"], "keys are sorted, so maps compare stably");
  for (const value of Object.values(first)) assert.match(value, /^[0-9a-f]{8}$/);
  assert.equal(first["Tradebook/a.md"].length, 8, "an eight-character hex CRC");
  assert.notEqual(first["Tradebook/a.md"], second["Tradebook/a.md"], "a length check would have missed this edit");
  assert.equal(first["Tradebook/b.md"], second["Tradebook/b.md"], "an untouched note keeps its fingerprint");

  assert.deepEqual(changedNotes(first, second), { added: [], changed: ["Tradebook/a.md"], removed: [] });
});

test("changedNotes reports added, changed and removed paths, sorted", async () => {
  const previous = { "Tradebook/b.md": "1", "Tradebook/a.md": "2", "Tradebook/gone.md": "3" };
  const next = { "Tradebook/c.md": "4", "Tradebook/a.md": "9", "Tradebook/b.md": "1" };

  assert.deepEqual(changedNotes(previous, next), {
    added: ["Tradebook/c.md"],
    changed: ["Tradebook/a.md"],
    removed: ["Tradebook/gone.md"],
  });
  assert.deepEqual(changedNotes(previous, previous), { added: [], changed: [], removed: [] }, "no change, no work");
});

test("the same vault produces the same result regardless of listing order", async () => {
  const files = { "Tradebook/z.md": "Z\n", "Tradebook/a.md": "A\n", "Tradebook/m.md": "M\n" };
  const one = await collectJournal({ source: memorySource(files), settings: SETTINGS });
  const two = await collectJournal({ source: memorySource(files, { reverse: true }), settings: SETTINGS });
  assert.deepEqual(one, two);
  assert.deepEqual(one.notes.map((note) => note.path), ["Tradebook/a.md", "Tradebook/m.md", "Tradebook/z.md"]);
});
