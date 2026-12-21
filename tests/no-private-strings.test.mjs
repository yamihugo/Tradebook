import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { BINARY, SKIP_DIRS, SKIP_FILES, bannedIn } from "../scripts/private-strings.mjs";

// Nothing private leaves this repository: no tool of mine, no folder of mine,
// no name of my own vault. The patterns live in scripts/private-strings.mjs so
// this test and the release preflight read one list, not two. The check runs on
// every `npm test`; the preflight runs it again *before* the tag exists, which
// is the moment that costs nothing.

const trackedFiles = () =>
  execFileSync("git", ["ls-files"], { encoding: "utf8" })
    .split("\n")
    .filter(Boolean)
    .filter((f) => !SKIP_FILES.has(f) && !SKIP_DIRS.some((d) => f.startsWith(d)))
    .filter((f) => !BINARY.test(f));

test("no private name, folder or tool appears in a tracked file", () => {
  const hits = [];
  for (const file of trackedFiles()) {
    let text;
    try {
      if (statSync(file).size > 2_000_000) continue;
      text = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    text.split("\n").forEach((line, i) => {
      for (const word of bannedIn(line)) hits.push(`${file}:${i + 1} carries "${word}"`);
    });
  }
  assert.deepEqual(hits, [], `private strings found:\n${hits.join("\n")}`);
});
