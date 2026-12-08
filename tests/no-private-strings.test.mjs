import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";

// Nothing private leaves this repository: no tool of mine, no folder of mine,
// no name of my own vault. The patterns are assembled from pieces so this file
// does not match itself, and the check runs on every `npm test`.

const PIECES = [
  ["her", "mes"],
  ["/ho", "me/"],
  ["/Us", "ers/"],
  ["C:\\", "Users\\"],
  ["vault", "-dev"],
  ["vault", "-demo"],
  ['vault: "', "Hugo", '"'],
];

const BANNED = PIECES.map((p) => p.join("").toLowerCase());

const SKIP_FILES = new Set(["package-lock.json"]);
const SKIP_DIRS = [".git/", "node_modules/", ".worktrees/", "vendor/"];
const BINARY = /\.(png|jpg|jpeg|gif|webp|tgz|zip|ico|woff2?|ttf|mp4)$/i;

function trackedFiles() {
  return execFileSync("git", ["ls-files"], { encoding: "utf8" })
    .split("\n")
    .filter(Boolean)
    .filter((f) => !SKIP_FILES.has(f) && !SKIP_DIRS.some((d) => f.startsWith(d)))
    .filter((f) => !BINARY.test(f));
}

test("no private name, folder or tool appears in a tracked file", () => {
  const hits = [];
  for (const file of trackedFiles()) {
    if (file === "tests/no-private-strings.test.mjs") continue;
    let text;
    try {
      if (statSync(file).size > 2_000_000) continue;
      text = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    const lines = text.split("\n");
    lines.forEach((line, i) => {
      const low = line.toLowerCase();
      for (const word of BANNED) {
        if (low.includes(word)) hits.push(`${file}:${i + 1} carries "${word}"`);
      }
    });
  }
  assert.deepEqual(hits, [], `private strings found:\n${hits.join("\n")}`);
});
