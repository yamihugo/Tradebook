import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import path from "node:path";

/**
 * Two devices, one `data.json`.
 *
 * `saveData` replaces the whole file. Between our load and our write, Obsidian Sync
 * or a second window can change a setting. Writing our whole object loses it — the
 * stale-device clobber users report as "my settings keep resetting". Reloading after
 * the write is too late: the file is ours by then. The merge has to happen at the
 * write.
 */

const root = path.resolve(import.meta.dirname, "..");
const bundle = await build({
  entryPoints: { m: path.join(root, "src/lib/settingsMerge.ts") },
  bundle: true,
  format: "esm",
  platform: "neutral",
  write: false,
});
const { settingsDeltaKeys, mergeSettingsDelta, settingsChangedElsewhere } = await import(
  `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`
);

test("a change made here and a change made there both survive", () => {
  const base = { currency: "$", tradesFolder: "Tradebook", weekStart: "monday" };
  const mine = { ...base, tradesFolder: "Journal" };            // we renamed the folder
  const disk = { ...base, currency: "EUR" };                    // the other device changed currency

  const written = mergeSettingsDelta(disk, base, mine);
  assert.equal(written.tradesFolder, "Journal", "our change is applied");
  assert.equal(written.currency, "EUR", "their change is kept");
  assert.equal(written.weekStart, "monday", "an untouched field is untouched");
});

test("only the fields this session changed are taken from memory", () => {
  assert.deepEqual(settingsDeltaKeys({ a: 1, b: 2 }, { a: 1, b: 2, c: 3 }), ["c"]);
  assert.deepEqual(settingsDeltaKeys({ a: 1, b: [1, 2] }, { a: 2, b: [1, 2] }), ["a"]);
  assert.deepEqual(settingsDeltaKeys({ a: 1 }, { a: 1 }), []);
});

test("a field we cleared is cleared, not left behind from the disk copy", () => {
  const base = { currency: "$", note: "old" };
  const mine = { currency: "$" };                 // we removed `note`
  const disk = { currency: "$", note: "old" };
  const written = mergeSettingsDelta(disk, base, mine);
  assert.equal("note" in written, false);
});

test("an untouched session writes the disk copy back unchanged", () => {
  const base = { a: 1 };
  const disk = { a: 1, b: 2 };                    // the other device added b
  const written = mergeSettingsDelta(disk, base, { a: 1 });
  assert.deepEqual(written, { a: 1, b: 2 });
});

test("a file that is not the one we loaded is noticed", () => {
  assert.equal(settingsChangedElsewhere({ a: 1 }, JSON.stringify({ a: 1 })), false);
  assert.equal(settingsChangedElsewhere({ a: 2 }, JSON.stringify({ a: 1 })), true);
  assert.equal(settingsChangedElsewhere({ a: 1 }, ""), false, "nothing loaded yet is not a change");
});

test("junk on either side does not throw", () => {
  assert.deepEqual(mergeSettingsDelta(null, null, null), {});
  assert.deepEqual(mergeSettingsDelta("nope", [], { a: 1 }), { a: 1 });
});
