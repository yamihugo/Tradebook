import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import path from "node:path";

/**
 * "Save a copy somewhere else" must refuse the two ways it can be useless:
 * a folder that is not a real path, and a folder inside the vault (where the
 * copy dies with the vault — the exact thing the copy exists to survive).
 */

const root = path.resolve(import.meta.dirname, "..");

const bundle = await build({
  stdin: {
    contents: `export { planCopyElsewhere } from ${JSON.stringify(path.join(root, "src/lib/saveElsewhere.ts"))};`,
    resolveDir: root,
    loader: "ts",
  },
  bundle: true,
  format: "esm",
  write: false,
  platform: "node",
});
const { planCopyElsewhere } = await import(
  "data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].text).toString("base64")
);

const BASE = "/home/hugo/TradeBook/vault-dev";
const REL = "Tradebook/_tradebook/backups/tradebook-backup-2026-12-06T1200Z.json";

test("a folder outside the vault gets the file under its own name", () => {
  const res = planCopyElsewhere(BASE, REL, "/home/hugo/Backups/tradebook/");
  assert.ok(res.ok);
  assert.equal(res.plan.folder, "/home/hugo/Backups/tradebook");
  assert.equal(res.plan.from, `${BASE}/${REL}`);
  assert.equal(res.plan.to, "/home/hugo/Backups/tradebook/tradebook-backup-2026-12-06T1200Z.json");
});

test("an empty folder asks for one instead of writing somewhere odd", () => {
  const res = planCopyElsewhere(BASE, REL, "   ");
  assert.equal(res.ok, false);
  assert.match(res.problem, /Type a folder first/);
});

test("a relative path is refused, because it would land wherever Obsidian happens to be", () => {
  const res = planCopyElsewhere(BASE, REL, "Backups/tradebook");
  assert.equal(res.ok, false);
  assert.match(res.problem, /not a full path/);
});

test("a folder inside the vault is refused, with the reason said plainly", () => {
  for (const inside of [`${BASE}/Tradebook/backups`, BASE, `${BASE}/`]) {
    const res = planCopyElsewhere(BASE, REL, inside);
    assert.equal(res.ok, false, `${inside} is inside the vault`);
    assert.match(res.problem, /die with it/);
  }
});

test("a Windows path uses the separator the trader typed", () => {
  const res = planCopyElsewhere("C:\\Users\\hugo\\vault", REL, "D:\\Backups");
  assert.ok(res.ok);
  assert.equal(res.plan.to, "D:\\Backups\\tradebook-backup-2026-12-06T1200Z.json");
});
