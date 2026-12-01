import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

/**
 * The settings file is the one file an update replaces, and the one whose loss
 * cannot be recovered from the vault: accounts, payouts, every preference live
 * there. A truncated `data.json` — the usual shape of a sync conflict — used to
 * leave the plugin unable to load at all.
 *
 * These exercise the rule with a fake adapter, which is exactly the surface the
 * plugin uses: exists, read, write (and rename as a last resort).
 */

const bundle = await build({
  entryPoints: { safety: new URL("../src/lib/settingsSafety.ts", import.meta.url).pathname },
  bundle: true,
  format: "esm",
  platform: "neutral",
  write: false,
});
const { keepCopy, keepUnreadable, preUpdateName, shouldSnapshotBeforeUpdate, snapshotStamp } = await import(
  `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`
);

function adapter(initial = {}) {
  const files = new Map(Object.entries(initial));
  return {
    files,
    exists: async (p) => files.has(p),
    read: async (p) => {
      if (!files.has(p)) throw new Error(`no such file: ${p}`);
      return files.get(p);
    },
    write: async (p, data) => void files.set(p, data),
  };
}

test("a copy is taken before an update replaces the file", async () => {
  const a = adapter({ "plugin/data.json": '{"propAccounts":[{"id":"a"}]}' });
  assert.equal(await keepCopy(a, "plugin/data.json", "plugin/data.pre-update-1.1.2.json"), true);
  assert.equal(a.files.get("plugin/data.pre-update-1.1.2.json"), '{"propAccounts":[{"id":"a"}]}');
});

test("nothing is copied when there is no file to copy", async () => {
  const a = adapter();
  assert.equal(await keepCopy(a, "plugin/data.json", "plugin/x.json"), false);
});

test("a failed copy reports false and never throws into the load path", async () => {
  const a = adapter({ "plugin/data.json": "{}" });
  a.write = async () => {
    throw new Error("disk full");
  };
  assert.equal(await keepCopy(a, "plugin/data.json", "plugin/x.json"), false);
});

test("an unreadable file is still kept, because a parser's complaint is not proof the bytes are gone", async () => {
  const truncated = '{"propAccounts":[{"id":"apex"';
  const a = adapter({ "plugin/data.json": truncated });
  const kept = await keepUnreadable(a, "plugin/data.json", "plugin/data.unreadable.json");
  assert.equal(kept, true);
  assert.equal(a.files.get("plugin/data.unreadable.json"), truncated, "the truncated tail is kept verbatim");
});

test("when even reading fails, the file is moved rather than overwritten", async () => {
  const files = new Map([["plugin/data.json", "garbage"]]);
  const a = {
    exists: async (p) => files.has(p),
    read: async () => {
      throw new Error("EIO");
    },
    write: async () => {
      throw new Error("EIO");
    },
    rename: async (from, to) => {
      files.set(to, files.get(from));
      files.delete(from);
    },
  };
  assert.equal(await keepUnreadable(a, "plugin/data.json", "plugin/data.unreadable.json"), true);
  assert.equal(files.get("plugin/data.unreadable.json"), "garbage");
  assert.equal(files.has("plugin/data.json"), false);
});

test("the same version reopening its own file is not an update", () => {
  assert.equal(shouldSnapshotBeforeUpdate("1.1.2", "1.1.2"), false);
  assert.equal(shouldSnapshotBeforeUpdate("1.1.2", "1.1.3"), true);
});

test("a file with no stamp at all is not treated as an update", () => {
  // Otherwise every reload of a fresh install would write another copy.
  assert.equal(shouldSnapshotBeforeUpdate(undefined, "1.1.3"), false);
  assert.equal(shouldSnapshotBeforeUpdate("", "1.1.3"), false);
  assert.equal(shouldSnapshotBeforeUpdate(42, "1.1.3"), false);
});

test("the stamp is file-safe and sorts in time order", () => {
  const early = snapshotStamp(Date.UTC(2026, 11, 1, 9, 5, 7, 8));
  const late = snapshotStamp(Date.UTC(2026, 11, 1, 9, 5, 9, 8));
  assert.match(early, /^2026-12-01T09-05-07-008Z$/);
  assert.ok(early < late);
  assert.doesNotMatch(early, /[:.]/);
});

test("the plugin asks both questions", async () => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  assert.ok(
    source.includes("preUpdateName(writtenBy, this.manifest.version)"),
    "the update question is asked with the version that wrote the file, stamped or not",
  );
  assert.ok(source.includes("await keepUnreadable(settingsAdapter, settingsPath, kept)"));
  assert.ok(source.includes("started from defaults"));
  assert.ok(source.includes("writtenByVersion = this.manifest.version"), "the stamp is written on save");
  assert.ok(
    source.includes("if (!Array.isArray(this.settings.propAccounts))"),
    "the arrays the migrations push into are guarded",
  );
});

test("a file written before the stamp existed still gets one copy", () => {
  // The version rule cannot fire on the update that introduces it: a 1.1.2 file
  // has no writtenByVersion at all.
  assert.equal(preUpdateName(undefined, "1.1.3"), "data.pre-update-from-unknown.json");
});

test("that copy has a fixed name, so a reload does not make another", () => {
  assert.equal(preUpdateName(undefined, "1.1.3"), preUpdateName(undefined, "1.1.3"));
  assert.equal(preUpdateName("1.1.2", "1.1.3"), "data.pre-update-1.1.2.json");
});

test("the same version, and a non-string stamp, take no copy", () => {
  assert.equal(preUpdateName("1.1.3", "1.1.3"), null);
  assert.equal(preUpdateName(42, "1.1.3"), null);
});
