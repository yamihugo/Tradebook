import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// The preflight is a gate, so it gets the same treatment as the checks it
// replaced: prove it fails on purpose before trusting a green run. Each case
// builds a throwaway repository, plants exactly one defect, and reads the exit
// code — a gate that cannot fail is a paragraph with a shebang.

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = resolve(HERE, "../scripts/preflight-release.mjs");
const TOOL = ["Her", "mes"].join("");          // assembled: this file must not carry it
const AGENT_MAIL = "her" + "mes@local";
const VAULT = ["vault", "-dev"].join("");

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" });

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "preflight-"));
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.name", "Hugo");
  git(dir, "config", "user.email", "159168834+yamihugo@users.noreply.github.com");
  writeFileSync(join(dir, "manifest.json"), JSON.stringify({ version: "1.1.4" }));
  writeFileSync(join(dir, "versions.json"), JSON.stringify({ "1.1.4": "1.7.2" }));
  writeFileSync(join(dir, "CHANGELOG.md"), "## [1.1.4] - 2026-12-09\n");
  writeFileSync(join(dir, "notes.md"), "plain text\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "base: the published release");
  git(dir, "tag", "-a", "1.1.3", "-m", "Tradebook 1.1.3");
  return dir;
}

function commit(dir, message, cfg = []) {
  writeFileSync(join(dir, "work.md"), `${message}\n${Date.now()}`);
  git(dir, "add", "-A");
  // `-c` is a git-wide option and must precede the subcommand.
  git(dir, ...cfg, "commit", "-qm", message);
}

function preflight(dir, ...args) {
  const run = spawnSync(process.execPath, [SCRIPT, "--base", "1.1.3", ...args], {
    cwd: dir,
    encoding: "utf8",
  });
  return { status: run.status, out: `${run.stdout}${run.stderr}` };
}

test("a clean range passes", () => {
  const dir = fixture();
  commit(dir, "fix(calendar): the week column totals the row");
  const { status, out } = preflight(dir);
  assert.equal(status, 0, out);
  assert.match(out, /preflight: OK/);
});

test("a commit from an agent identity fails, and says whose name it found", () => {
  const dir = fixture();
  commit(dir, "fix(import): one resolver", [
    "-c", `user.name=${TOOL}`,
    "-c", `user.email=${AGENT_MAIL}`,
  ]);
  const { status, out } = preflight(dir);
  assert.equal(status, 1, out);
  assert.match(out, /commit-authors/);
  assert.ok(out.includes(AGENT_MAIL), out);
});

test("a private string in a commit message fails", () => {
  const dir = fixture();
  commit(dir, `fix(import): copy from ${VAULT} into the reader`);
  const { status, out } = preflight(dir);
  assert.equal(status, 1, out);
  assert.match(out, /commit-messages/);
});

test("a private string in a tracked file fails, even with a clean message", () => {
  const dir = fixture();
  writeFileSync(join(dir, "kept.md"), `/* seeded from ${VAULT}/ */\n`);
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "fix(css): a comment");
  const { status, out } = preflight(dir);
  assert.equal(status, 1, out);
  assert.match(out, /tracked-files/);
});

test("a tag made by someone else fails, even when every commit is right", () => {
  const dir = fixture();
  commit(dir, "fix(copy): a sentence");
  git(dir, "tag", "-a", "1.1.4", "-m", "Tradebook 1.1.4");  // fixture identity: Hugo
  git(dir, "tag", "-d", "1.1.4");
  git(
    dir,
    "-c", `user.name=${TOOL}`,
    "-c", `user.email=${AGENT_MAIL}`,
    "tag", "-a", "1.1.4", "-m", "Tradebook 1.1.4",
  );
  const { status, out } = preflight(dir, "--stage", "pre-push", "--tag", "1.1.4");
  assert.equal(status, 1, out);
  assert.match(out, /tag-identity/);
});

test("an existing tag stops the run before it is moved", () => {
  const dir = fixture();
  commit(dir, "fix(copy): a sentence");
  git(dir, "tag", "-a", "1.1.4", "-m", "Tradebook 1.1.4");
  const { status, out } = preflight(dir);
  assert.equal(status, 1, out);
  assert.match(out, /tag-not-yet/);
});

test("an uncommitted file fails: the bundle would not be the tagged tree", () => {
  const dir = fixture();
  commit(dir, "fix(copy): a sentence");
  writeFileSync(join(dir, "src-edit.ts"), "// uncommitted\n");
  const { status, out } = preflight(dir);
  assert.equal(status, 1, out);
  assert.match(out, /clean-tree/);
});
