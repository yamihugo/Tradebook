#!/usr/bin/env node
// Release preflight — the four checks that were run after tagging, moved to
// before it.
//
// Why this file exists: 1.1.3 was cut four times. Each re-cut moved the tag,
// deleted a draft release and re-ran the whole CI cycle, because the private
// string scan, the commit-message scan and the author check were run after the
// tag had already been pushed. Every one of them is mechanical, so none of them
// should ever be a sentence someone remembers to do.
//
// Usage:
//   node scripts/preflight-release.mjs                      # before `git tag`
//   node scripts/preflight-release.mjs --stage pre-push     # from .githooks/pre-push
//   node scripts/preflight-release.mjs --stage ci --tag "$GITHUB_REF_NAME"
//
// Options:
//   --version x.y.z   the version being released (default: manifest.json)
//   --tag <name>      tag name to check (default: the version)
//   --base <tag>      previous published tag (default: highest tag below it)
//   --stage <s>       pre-tag (default) | pre-push | ci
//   --allow-dirty     tolerate a dirty tree (never use it for a real tag)
//
// Exit codes: 0 all checks pass, 1 at least one failed, 2 the check could not run.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { BANNED, BINARY, SKIP_DIRS, SKIP_FILES, bannedIn } from "./private-strings.mjs";

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? fallback : args[i + 1];
};
const has = (name) => args.includes(`--${name}`);

const STAGE = opt("stage", "pre-tag");
if (!["pre-tag", "pre-push", "ci"].includes(STAGE)) {
  console.error(`unknown --stage ${STAGE}`);
  process.exit(2);
}

const git = (cwd, ...a) =>
  execFileSync("git", a, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).trim();

let repo;
try {
  repo = git(process.cwd(), "rev-parse", "--show-toplevel");
} catch {
  console.error("not inside a git checkout — run this from the release checkout");
  process.exit(2);
}

const results = [];
const fail = (id, detail) => results.push({ id, ok: false, detail });
const pass = (id, detail = "") => results.push({ id, ok: true, detail });

// ---------------------------------------------------------------- the version

let version = opt("version");
if (!version) {
  const manifestPath = join(repo, "manifest.json");
  if (!existsSync(manifestPath)) {
    fail("manifest", "manifest.json is missing — this is not the plugin checkout");
  } else {
    version = JSON.parse(readFileSync(manifestPath, "utf8")).version;
  }
}
if (!version) {
  report();
  process.exit(1);
}
const tag = opt("tag", version);

// ------------------------------------------------------------- the base range

function versionTags() {
  return git(repo, "tag", "--list")
    .split("\n")
    .filter((t) => /^\d+\.\d+\.\d+$/.test(t))
    .sort((a, b) => {
      const pa = a.split(".").map(Number);
      const pb = b.split(".").map(Number);
      return pa[0] - pb[0] || pa[1] - pb[1] || pa[2] - pb[2];
    });
}

let base = opt("base");
if (!base) {
  const older = versionTags().filter((t) => t !== tag && t !== version);
  base = older[older.length - 1];
}
if (!base) {
  fail("range", "no previous version tag found — pass --base <tag>");
} else {
  let basePresent = false;
  try {
    git(repo, "rev-parse", "--verify", "--quiet", `refs/tags/${base}`);
    basePresent = true;
  } catch {
    basePresent = false;
  }
  if (!basePresent) fail("range", `base tag ${base} is not in this checkout (git fetch --tags)`);
}

// ---------------------------------------------------------------- the tag state

function tagExistsLocal(name) {
  try {
    git(repo, "rev-parse", "--verify", "--quiet", `refs/tags/${name}`);
    return true;
  } catch {
    return false;
  }
}

function tagExistsRemote(name) {
  try {
    const out = git(repo, "ls-remote", "--tags", "origin", `refs/tags/${name}`);
    return out.split("\n").some((l) => l.endsWith(`refs/tags/${name}`));
  } catch {
    return false; // no origin, or offline: the local checks still run
  }
}

const local = tagExistsLocal(tag);
if (STAGE === "pre-tag") {
  if (local) {
    fail(
      "tag-not-yet",
      `tag ${tag} already exists locally. Do not move a tag that has a release: delete the ` +
        `release (draft included) first, then \`git tag -d ${tag}\` and tag again.`,
    );
  } else if (tagExistsRemote(tag)) {
    fail(
      "tag-not-yet",
      `tag ${tag} already exists on origin. A moved tag re-publishes an old tree; delete the ` +
        `release and the remote tag before tagging again.`,
    );
  } else {
    pass("tag-not-yet", `no tag ${tag} yet, locally or on origin`);
  }
} else {
  if (!local) {
    fail("tag-exists", `tag ${tag} does not exist in this checkout`);
  } else {
    const tagCommit = git(repo, "rev-parse", `${tag}^{commit}`);
    const head = git(repo, "rev-parse", "HEAD");
    if (STAGE === "ci" && tagCommit !== head) {
      fail("tag-exists", `HEAD is ${head.slice(0, 8)} but ${tag} is ${tagCommit.slice(0, 8)}`);
    } else {
      pass("tag-exists", `${tag} → ${tagCommit.slice(0, 8)}`);
    }
  }
}

// --------------------------------------------------------------- working tree

const dirty = git(repo, "status", "--porcelain").split("\n").filter(Boolean);
if (dirty.length === 0) {
  pass("clean-tree", "nothing uncommitted");
} else if (has("allow-dirty")) {
  pass("clean-tree", `dirty but allowed: ${dirty.length} path(s)`);
} else {
  fail(
    "clean-tree",
    `${dirty.length} uncommitted path(s); the deployed bundle would not be the tagged tree:\n` +
      dirty.slice(0, 10).map((l) => `      ${l}`).join("\n"),
  );
}

// ----------------------------------------------------- who wrote the commits

const authorOf = (rev) => git(repo, "log", "-1", "--format=%an <%ae>", rev);

// The owner's identity is a constant, not whatever the previous tag happens to say.
// 1.1.3 shipped with its tag made by an agent while every commit said Hugo; deriving
// the expected name from that tag would make this gate demand the wrong author for
// the next release. `--author "Name <email>"` overrides it for a fork.
const OWNER = "Hugo <159168834+yamihugo@users.noreply.github.com>";

if (base && tagExistsLocal(base)) {
  const expected = opt("author", OWNER);
  const expectedName = expected.replace(/ <.*$/, "");
  const expectedEmail = expected.replace(/^.*<|>$/g, "");

  const baseAuthor = authorOf(base);
  if (baseAuthor !== expected) {
    console.log(
      `note: ${base} was made by ${baseAuthor}, not ${expected}. That is history, not a gate — ` +
        `the checks below read ${base}..${tag}, and a published tag is never re-made to fix it.`,
    );
  }

  // Read defensively: a machine with no identity makes `git config user.name`
  // exit 1, and an uncaught throw here killed the whole run before any check
  // could report. The runner has no identity by design, so it is not consulted.
  const readIdentity = (key) => {
    try {
      return git(repo, "config", key) || "";
    } catch {
      return "";
    }
  };
  const cfgName = STAGE === "ci" ? "" : readIdentity("user.name");
  const cfgEmail = STAGE === "ci" ? "" : readIdentity("user.email");
  if (STAGE === "ci") {
    pass("git-identity", "not checked on the runner (the run reads committed identities)");
  } else if (cfgName === expectedName && cfgEmail === expectedEmail) {
    pass("git-identity", `${cfgName} <${cfgEmail}>`);
  } else {
    fail(
      "git-identity",
      `this checkout commits as ${cfgName || "(unset)"} <${cfgEmail || "(unset)"}>, ` +
        `but the owner's identity is ${expected}. Every commit in the range would carry the ` +
        `wrong name on GitHub.`,
    );
  }

  if (STAGE !== "pre-tag" && tagExistsLocal(tag)) {
    const body = git(repo, "cat-file", "-p", `refs/tags/${tag}`);
    const tagger = (body.match(/^tagger (.+ <.+?>) \d+ [+-]\d{4}$/m) || [])[1];
    if (!tagger) {
      pass("tag-identity", "lightweight tag — the commit carries the identity");
    } else if (tagger === expected) {
      pass("tag-identity", tagger);
    } else {
      fail(
        "tag-identity",
        `the annotated tag ${tag} was made by ${tagger}, not ${expected}. The release page shows ` +
          `the tag's own signature, so the tag has to be re-made as ${expectedName}, not just the commits.`,
      );
    }
  }

  const end = STAGE === "pre-tag" ? "HEAD" : `${tag}^{commit}`;
  const range = `${base}..${end}`;
  const identities = [...new Set(
    git(repo, "log", range, "--format=%an <%ae>%n%cn <%ce>").split("\n").filter(Boolean),
  )];
  const foreign = identities.filter((i) => i !== expected);
  if (foreign.length === 0) {
    pass("commit-authors", `${identities.length} identity in ${range}: ${expected}`);
  } else {
    const what = foreign.some((f) => /her|agent|bot|ai@/i.test(f)) ? "an agent identity" : "another identity";
    fail(
      "commit-authors",
      `${range} carries ${what}: ${foreign.join(", ")}. Rewrite the range before tagging:\n` +
        `      git filter-branch --env-filter ... ${base}..${tag}`,
    );
  }

  // Commit messages, the way the range will read on GitHub.
  const messages = git(repo, "log", range, "--format=%B%x00").split("\x00").filter((m) => m.trim());
  const messageHits = [];
  messages.forEach((msg) => {
    msg.split("\n").forEach((line) => {
      for (const word of bannedIn(line)) messageHits.push(`${word} in "${line.trim().slice(0, 90)}"`);
    });
  });
  if (messageHits.length === 0) {
    pass("commit-messages", `${messages.length} messages, no tool name or machine path`);
  } else {
    fail("commit-messages", `private strings in ${range}:\n${messageHits.map((h) => `      ${h}`).join("\n")}`);
  }
} else {
  fail("commit-authors", "base tag unavailable, so the range cannot be checked");
}

// ------------------------------------------------------- tracked file scan

try {
  const files = git(repo, "ls-files")
    .split("\n")
    .filter(Boolean)
    .filter((f) => !SKIP_FILES.has(f) && !SKIP_DIRS.some((d) => f.startsWith(d)))
    .filter((f) => !BINARY.test(f));
  const hits = [];
  for (const file of files) {
    const full = join(repo, file);
    if (file === "scripts/private-strings.mjs") continue;
    let text;
    try {
      if (statSync(full).size > 2_000_000) continue;
      text = readFileSync(full, "utf8");
    } catch {
      continue;
    }
    text.split("\n").forEach((line, i) => {
      for (const word of bannedIn(line)) hits.push(`${file}:${i + 1} carries "${word}"`);
    });
  }
  if (hits.length === 0) {
    pass("tracked-files", `${files.length} files, no tool name, machine path or vault name`);
  } else {
    fail("tracked-files", `private strings in tracked files:\n${hits.slice(0, 20).map((h) => `      ${h}`).join("\n")}`);
  }
} catch (e) {
  fail("tracked-files", `scan failed: ${e.message}`);
}

// ------------------------------------------------ the three places a release lives

const manifestPath = join(repo, "manifest.json");
if (existsSync(manifestPath)) {
  const mv = JSON.parse(readFileSync(manifestPath, "utf8")).version;
  mv === version ? pass("manifest", mv) : fail("manifest", `manifest.json says ${mv}, releasing ${version}`);
}
const versionsPath = join(repo, "versions.json");
if (existsSync(versionsPath)) {
  const map = JSON.parse(readFileSync(versionsPath, "utf8"));
  map[version] ? pass("versions.json", `${version} → min app ${map[version]}`) : fail("versions.json", `no key ${version}`);
}
const changelogPath = join(repo, "CHANGELOG.md");
if (existsSync(changelogPath)) {
  const text = readFileSync(changelogPath, "utf8");
  const dated = new RegExp(`^## \\[${version.replace(/\./g, "\\.")}\\] - \\d{4}-\\d{2}-\\d{2}`, "m");
  dated.test(text)
    ? pass("changelog", `## [${version}] has a date`)
    : fail("changelog", `CHANGELOG.md has no dated "## [${version}] - YYYY-MM-DD" section`);
}

// ------------------------------------------------------------------- report

function report() {
  const bad = results.filter((r) => !r.ok);
  const summary = `${results.length - bad.length}/${results.length} preflight checks pass (stage: ${STAGE}, ${version})`;
  if (bad.length === 0) {
    console.log(`preflight: OK — ${summary}`);
    for (const r of results) console.log(`  ok   ${r.id}${r.detail ? `  ${r.detail}` : ""}`);
    return 0;
  }
  console.log(`preflight: FAILED — ${summary}`);
  for (const r of results) {
    if (r.ok) {
      console.log(`  ok   ${r.id}${r.detail ? `  ${r.detail}` : ""}`);
    } else if (process.env.GITHUB_ACTIONS) {
      const oneLine = r.detail.split("\n")[0];
      console.log(`::error title=Release preflight: ${r.id}::${oneLine}`);
      console.log(`  FAIL ${r.id}\n${r.detail}`);
    } else {
      console.log(`  FAIL ${r.id}\n${r.detail}`);
    }
  }
  return 1;
}

process.exit(report());
