import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { build } from "esbuild";
import { test } from "node:test";

// What's new is a data contract plus a small decision layer, so almost all of it
// is exercised without a vault. The entry point is bundled with a Modal stub to
// prove the auto/manual gate, the "mark seen before open" order, and the
// cumulative disclosure. Placement rules are pinned against the source, like the
// other release-remainder tests.

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");

const OBSIDIAN_STUB = `
const doc = { activeElement: null };
function makeEl() {
  const el = {
    tagName: "",
    children: [],
    classes: new Set(),
    attrs: {},
    textContent: "",
    isConnected: true,
    ownerDocument: doc,
    createDiv(opts) { return add("div", opts); },
    createEl(tag, opts) { return add(tag, opts); },
    createSpan(opts) { return add("span", opts); },
    addClass(name) { this.classes.add(name); },
    toggleClass(name, on) { if (on) this.classes.add(name); else this.classes.delete(name); },
    empty() { this.children.length = 0; },
    setAttribute(key, value) { this.attrs[key] = value; },
    removeAttribute(key) { delete this.attrs[key]; },
    setText(text) { this.textContent = String(text); },
    querySelector() { return null; },
    addEventListener() {},
    remove() { this.isConnected = false; },
    focus() {},
  };
  function add(tag, opts) {
    const child = makeEl();
    child.tagName = String(tag).toUpperCase();
    if (opts && opts.cls) String(opts.cls).split(/\\s+/).forEach((c) => { if (c) child.classes.add(c); });
    if (opts && opts.text) child.textContent = String(opts.text);
    if (opts && opts.attr) child.attrs = Object.assign({}, opts.attr);
    el.children.push(child);
    return child;
  }
  return el;
}
export const setIcon = () => {};
export class Modal {
  constructor(app) {
    this.app = app;
    this.contentEl = makeEl();
    this.modalEl = makeEl();
    this.containerEl = makeEl();
    this.scope = { register() {} };
    globalThis.__wnModals = globalThis.__wnModals || [];
    globalThis.__wnModals.push(this);
  }
  open() { globalThis.__wnOpenOrder = globalThis.__wnOpenOrder || []; globalThis.__wnOpenOrder.push("open"); this.onOpen(); }
  close() { this.onClose(); }
}
`;

globalThis.window = globalThis;
globalThis.document = { activeElement: null };

const result = await build({
  entryPoints: {
    whatsNew: new URL("../src/lib/whatsNew.ts", import.meta.url).pathname,
    whatsNewModal: new URL("../src/views/whatsNewModal.ts", import.meta.url).pathname,
  },
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
  outdir: "bundle",
  // The dialog's pictures are imported as data URIs, exactly as the plugin build does.
  loader: { ".png": "dataurl" },
  plugins: [
    {
      name: "obsidian-test-stub",
      setup(b) {
        b.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "test-stub" }));
        b.onLoad({ filter: /.*/, namespace: "test-stub" }, () => ({ contents: OBSIDIAN_STUB, loader: "js" }));
      },
    },
  ],
});
const loadBundle = (name) => {
  const output = result.outputFiles.find((file) => file.path.endsWith(`${name}.js`));
  return import(`data:text/javascript;base64,${Buffer.from(output.text).toString("base64")}`);
};
const [whatsNew, modalEntry] = await Promise.all([loadBundle("whatsNew"), loadBundle("whatsNewModal")]);

const item = (group, n = 1, extra = {}) => ({ group, text: `${group} ${n}`, ...extra });
const release = (version, items, extra = {}) => ({ version, headline: `Headline ${version}`, items, ...extra });
const groups = (n) => ["added", "improved", "fixed"].map((g) => item(g, n));

// ------------------------------------------------------------------ versions

test("versions compare numerically, not as strings", () => {
  assert.equal(whatsNew.compareVersions("1.1.10", "1.1.9"), 1);
  assert.equal(whatsNew.compareVersions("1.1.3", "1.1.2"), 1);
  assert.equal(whatsNew.compareVersions("1.1", "1.1.0"), 0);
  assert.equal(whatsNew.compareVersions("v1.1.3", "1.1.3"), 0);
  assert.equal(whatsNew.compareVersions("1.1.3-beta.1", "1.1.3"), 0);
  assert.equal(whatsNew.compareVersions("not-a-version", "1.1.3"), -1);
});

// -------------------------------------------------------------------- window

test("the cumulative window starts after the last seen version and is newest first", () => {
  const releases = ["1.1.0", "1.1.1", "1.1.2", "1.1.3", "1.1.4"].map((version) => release(version, [item("fixed")]));
  const window = whatsNew.releasesSince(releases, "1.1.2", "1.1.4");
  assert.deepEqual(window.map((r) => r.version), ["1.1.4", "1.1.3"]);

  const view = whatsNew.buildWhatsNew(releases, { currentVersion: "1.1.4", lastSeenVersion: "1.1.2" });
  assert.equal(view.current.release.version, "1.1.4");
  assert.deepEqual(view.previous.map((entry) => entry.release.version), ["1.1.3"]);
  assert.equal(view.itemCount, 2);
});

test("an unseen release never includes the last seen version itself", () => {
  const releases = ["1.1.2", "1.1.3", "1.1.4"].map((version) => release(version, [item("added")]));
  const view = whatsNew.buildWhatsNew(releases, { currentVersion: "1.1.4", lastSeenVersion: "1.1.3" });
  assert.deepEqual(view.previous.map((entry) => entry.release.version), []);
  assert.equal(view.current.release.version, "1.1.4");
});

test("a version with no entry in the data file produces no view", () => {
  const releases = [release("1.1.2", [item("fixed")])];
  const view = whatsNew.buildWhatsNew(releases, { currentVersion: "1.1.3", lastSeenVersion: "1.1.1" });
  assert.equal(view.current, null);
  assert.equal(view.previous.length, 0);
  assert.equal(view.itemCount, 0);
});

test("a manual open still shows the running release after it was seen", () => {
  const releases = [release("1.1.2", [item("added")]), release("1.1.3", [item("fixed")])];
  const auto = whatsNew.buildWhatsNew(releases, { currentVersion: "1.1.3", lastSeenVersion: "1.1.3" });
  assert.equal(auto.current, null, "auto path has nothing new to show");

  const manual = whatsNew.buildWhatsNew(releases, {
    currentVersion: "1.1.3",
    lastSeenVersion: "1.1.3",
    includeCurrentWhenSeen: true,
  });
  assert.equal(manual.current.release.version, "1.1.3");
  assert.equal(manual.previous.length, 0);
});

test("the window caps at fourteen items, ten per release", () => {
  const releases = ["1.1.1", "1.1.2", "1.1.3", "1.1.4"].map((version) => release(version, groups(1).concat(groups(2))));
  const view = whatsNew.buildWhatsNew(releases, { currentVersion: "1.1.4", lastSeenVersion: "1.1.0" });
  assert.equal(view.current.items.length, 6, "the release keeps every change it carries");
  assert.equal(view.itemCount, 14, "the whole window stops at fourteen");
  assert.equal(view.previous.length, 2, "older releases get the room that is left, newest first");
  assert.equal(view.truncated, true);
});

test("one release with more than ten changes is trimmed and flagged", () => {
  const many = Array.from({ length: 12 }, (_, i) => item("fixed", i + 1));
  const releases = [release("1.1.3", many)];
  const view = whatsNew.buildWhatsNew(releases, { currentVersion: "1.1.3", lastSeenVersion: "1.1.2" });
  assert.equal(view.current.items.length, 10, "ten is the ceiling a single release may carry");
  assert.equal(view.truncated, true);
});

test("groups render in Added / Improved / Fixed order and empty groups are omitted", () => {
  const releases = [release("1.1.3", [item("fixed", 1), item("added", 1), item("improved", 1), item("added", 2)])];
  const view = whatsNew.buildWhatsNew(releases, { currentVersion: "1.1.3", lastSeenVersion: "1.1.2" });
  assert.deepEqual(view.current.grouped.map((g) => g.label), ["Added", "Improved", "Fixed"]);
  assert.deepEqual(view.current.grouped[0].items, ["added 1", "added 2"]);

  const onlyFixed = whatsNew.buildWhatsNew([release("1.1.3", [item("fixed")])], {
    currentVersion: "1.1.3",
    lastSeenVersion: "1.1.2",
  });
  assert.deepEqual(onlyFixed.current.grouped.map((g) => g.id), ["fixed"]);
});

// --------------------------------------------------------------- screenshots

test("pictures are capped at three, must have alt text, and cannot be remote", () => {
  const releaseWithShots = release("1.1.3", [item("added")], {
    screenshots: [
      { file: "one.png", alt: "One" },
      { file: "two.webp", alt: "Two" },
      { file: "three.jpg", alt: "Three" },
      { file: "four.png", alt: "Four" },
      { file: "https://example.com/http.png", alt: "Remote" },
      { file: "five.png", alt: "   " },
    ],
  });
  const view = whatsNew.buildWhatsNew([releaseWithShots], { currentVersion: "1.1.3", lastSeenVersion: "1.1.2" });
  assert.deepEqual(view.current.screenshots.map((shot) => shot.file), ["one.png", "two.webp", "three.jpg"]);
});

test("an item's own picture shares the three-picture budget, and is a copy", () => {
  const items = [
    item("added", 1, { shot: { file: "a.png", alt: "A" } }),
    item("improved", 1, { shot: { file: "b.png", alt: "B" } }),
    item("fixed", 1, { shot: { file: "c.png", alt: "C" } }),
    item("fixed", 1, { shot: { file: "d.png", alt: "D" } }),
  ];
  const one = release("1.1.3", items);
  const view = whatsNew.buildWhatsNew([one], { currentVersion: "1.1.3", lastSeenVersion: "1.1.2" });
  assert.deepEqual(view.current.items.map((entry) => entry.shot?.file ?? null), ["a.png", "b.png", "c.png", null]);
  assert.equal(items[3].shot.file, "d.png", "the data file is not mutated by the budget");
});

test("at most three pictures survive across the whole cumulative window", () => {
  const newest = release("1.1.3", [item("added")], {
    screenshots: [
      { file: "one.png", alt: "One" },
      { file: "two.png", alt: "Two" },
    ],
  });
  const older = release("1.1.2", [item("fixed")], {
    screenshots: [{ file: "three.png", alt: "Three" }],
  });
  const view = whatsNew.buildWhatsNew([newest, older], { currentVersion: "1.1.3", lastSeenVersion: "1.1.1" });
  const total = view.current.screenshots.length + view.previous.reduce((sum, entry) => sum + entry.screenshots.length, 0);
  assert.equal(total, 3, "three pictures for the whole update, not three per release");
  assert.deepEqual(view.previous[0].screenshots.map((shot) => shot.file), ["three.png"]);
});

test("asset paths stay below the plugin's assets folder", () => {
  assert.equal(
    whatsNew.whatsNewAssetPath(".obsidian/plugins/tradebook", "whats-new/print.png"),
    ".obsidian/plugins/tradebook/assets/whats-new/print.png"
  );
  assert.equal(whatsNew.whatsNewAssetPath(".obsidian/plugins/tradebook", "https://x.test/a.png"), null);
  assert.equal(whatsNew.whatsNewAssetPath(".obsidian/plugins/tradebook", "data:image/png;base64,aaa"), null);
  assert.equal(whatsNew.whatsNewAssetPath(".obsidian/plugins/tradebook", "../escape.png"), null);
  assert.equal(whatsNew.whatsNewAssetPath(".obsidian/plugins/tradebook", "/abs.png"), null);
  assert.equal(whatsNew.whatsNewAssetPath(".obsidian/plugins/tradebook", "notes.txt"), null);
  assert.equal(whatsNew.whatsNewAssetPath("", "one.png"), null);
});

// ------------------------------------------------------------- auto-open gate

test("auto-open fires once per unseen release", () => {
  const releases = [
    release("1.1.4", [item("fixed")]),
    release("1.1.3", [item("fixed")], { important: true }),
    release("1.1.2", [item("added")]),
  ];

  assert.equal(whatsNew.shouldAutoOpen(releases, "1.1.4", "1.1.3"), true, "the running version is unseen");
  assert.equal(whatsNew.shouldAutoOpen(releases, "1.1.4", "1.1.4"), false, "seen once, never again");
  assert.equal(whatsNew.shouldAutoOpen(releases, "1.1.2", "1.1.1"), true, "quiet releases announce themselves too");
  assert.equal(whatsNew.shouldAutoOpen(releases, "1.1.9", "1.1.1"), false, "a version with no entry opens nothing");
  assert.equal(whatsNew.shouldAutoOpen(releases, "1.1.4", ""), true, "an old data file has seen nothing");
});

test("fresh-install and active-edit helpers fail closed", () => {
  assert.equal(whatsNew.isEditingTarget(null), false);
  assert.equal(whatsNew.isEditingTarget({ tagName: "BODY" }), false);
  assert.equal(whatsNew.isEditingTarget({ tagName: "INPUT" }), true);
  assert.equal(whatsNew.isEditingTarget({ tagName: "textarea" }), true);
  assert.equal(whatsNew.isEditingTarget({ isContentEditable: true }), true);
  assert.equal(whatsNew.isEditingTarget({ tagName: "DIV", closest: (selector) => (selector.includes(".cm-editor") ? {} : null) }), true);
});

// ------------------------------------------------------------------- data

test("the data file stays inside the content rules", () => {
  const releases = whatsNew.WHATS_NEW_RELEASES;
  assert.ok(releases.length > 0);
  const seen = new Set();
  for (const entry of releases) {
    assert.ok(!seen.has(entry.version), `duplicate entry for ${entry.version}`);
    seen.add(entry.version);
    assert.ok(entry.headline.trim().length > 0, `${entry.version} has a headline`);
    assert.ok(entry.items.length > 0 && entry.items.length <= whatsNew.MAX_ITEMS_PER_RELEASE, `${entry.version} is within the five-bullet cap`);
    for (const bullet of entry.items) {
      assert.ok(["added", "improved", "fixed"].includes(bullet.group), `${entry.version} uses a known group`);
      assert.ok(bullet.text.trim().length > 0);
      assert.doesNotMatch(bullet.text, /misc(ellaneous)? fixes?/i);
    }
    assert.ok((entry.screenshots ?? []).length <= whatsNew.MAX_SCREENSHOTS);
  }
});

test("the running manifest version has release notes", () => {
  const manifest = JSON.parse(read("manifest.json"));
  const entry = whatsNew.WHATS_NEW_RELEASES.find((release) => whatsNew.sameVersion(release.version, manifest.version));
  assert.ok(entry, `manifest version ${manifest.version} must have a What's new entry, or the surface opens nothing`);
});

test("every release carries an entry, and the newest one is the version being built", () => {
  const changelog = read("CHANGELOG.md");
  const sections = [...changelog.matchAll(/^## \[(\d+\.\d+\.\d+)\] - (\d{4}-\d{2}-\d{2})$/gm)]
    .map((match) => ({ version: match[1], date: match[2] }));
  assert.ok(sections.length >= 2, "the changelog lists dated releases");
  const manifest = JSON.parse(read("manifest.json"));
  const newest = sections[0];
  assert.ok(
    whatsNew.sameVersion(newest.version, manifest.version),
    `the newest changelog section (${newest.version}) is the version being built (${manifest.version})`,
  );
  const entry = whatsNew.WHATS_NEW_RELEASES.find((release) => whatsNew.sameVersion(release.version, newest.version));
  assert.ok(entry, `no What's new entry for ${newest.version}: the dialog and the changelog would diverge`);
  assert.equal(entry.date, newest.date, "the entry carries the date the changelog does");
  // The standing rule: a release is written in both places or in neither.
  for (const release of whatsNew.WHATS_NEW_RELEASES) {
    const row = sections.find((section) => whatsNew.sameVersion(section.version, release.version));
    assert.ok(row, `${release.version} has notes but no changelog section`);
    if (release.date) assert.equal(release.date, row.date, `${release.version} dates must agree`);
  }
});

test("1.1.3 announces its import fix and the Settings rework", () => {
  const current = whatsNew.WHATS_NEW_RELEASES.find((release) => release.version === "1.1.3");
  assert.ok(current, "1.1.3 has an entry");
  assert.equal(current.important, true, "the data-correctness release announces itself");
  assert.equal(current.preserved, false, "no preservation claim unless the release proves it");
  const text = current.items.map((item) => item.text).join(" ");
  assert.match(text, /commission/, "the Replay commission fix is named");
  assert.match(text, /six cards/i, "the Settings rework is named");
  assert.match(text, /calendar/, "the calendar change is named");

  // The shape the owner asked for: a few main points, each with something to
  // show, and one plain line for everything else on the closing page.
  assert.equal(current.items.length, 4, "the cover names four things; three get a page");
  const pictured = current.items.filter((item) => item.shot);
  assert.equal(pictured.length, 3, "only a change with something to show gets its own page");
  assert.match(text, /Update Notes/, "the note announces itself as a new feature");
  const rest = current.minor ?? [];
  assert.ok(rest.length >= 8, "the closing page names the rest of the release");
  assert.match(rest.join(" "), /saved print/, "the print fix is named on the closing list");
  assert.match(rest.join(" "), /tag edit cannot damage a note/, "the note-safety work is named on the closing list");

  // Plain words: the dialog is read by traders, so the changelog's internal
  // nouns must not leak into it.
  const all = `${text} ${rest.join(" ")}`;
  assert.doesNotMatch(all, /Signal column|resolves from|neighbouring month/);
  assert.doesNotMatch(all, /\bspec\b|regression|refactor|payload|schema/i, "no engineering nouns");
});

// ---------------------------------------------------------- entry point

const makePlugin = (version, lastSeenVersion) => {
  const seen = [];
  return {
    manifest: { version, dir: ".obsidian/plugins/tradebook" },
    settings: { lastSeenVersion, animations: true },
    app: {
      vault: {
        adapter: {
          exists: async () => false,
          getResourcePath: () => "",
        },
      },
    },
    markWhatsNewSeen: async (value) => {
      seen.push(value);
    },
    seen,
  };
};

const flatten = (node) => [node, ...(node.children ?? []).flatMap(flatten)];
const hasClass = (node, name) => flatten(node).some((child) => child.classes?.has(name));

test("an important unseen release opens once and is marked seen before it opens", () => {
  globalThis.__wnModals = [];
  globalThis.__wnOpenOrder = [];
  const plugin = makePlugin("1.1.3", "1.1.1");
  assert.equal(modalEntry.openWhatsNewModal(plugin, { manual: false }), true);
  assert.deepEqual(plugin.seen, ["1.1.3"]);
  assert.equal(globalThis.__wnModals.length, 1);
  assert.equal(globalThis.__wnOpenOrder.length, 1);

  const view = globalThis.__wnModals[0];
  assert.equal(hasClass(view.contentEl, "tj-wn"), true);
  assert.equal(hasClass(view.contentEl, "is-animated"), true, "the animation toggle is on");
  assert.equal(hasClass(view.contentEl, "tj-wn-previous"), true, "the skipped 1.1.2 notes sit behind the disclosure");
  assert.equal(hasClass(view.contentEl, "tj-wn-preserved"), false, "1.1.3 makes no preservation claim");
});

test("the note is marked seen as it opens, and again on close", () => {
  globalThis.__wnModals = [];
  const plugin = makePlugin("1.1.3", "1.1.2");
  assert.equal(modalEntry.openWhatsNewModal(plugin, { manual: false }), true);
  assert.deepEqual(plugin.seen, ["1.1.3"], "seen before the page is shown");
  globalThis.__wnModals[0].onClose();
  assert.deepEqual(plugin.seen, ["1.1.3", "1.1.3"], "and again on the way out, so quitting cannot bring it back");
  // A reload with the recorded version stays quiet.
  plugin.settings.lastSeenVersion = "1.1.3";
  assert.equal(modalEntry.openWhatsNewModal(plugin, { manual: false }), false);
});

test("every update opens by itself over the vault, and the manual path still works", () => {
  globalThis.__wnModals = [];
  const plugin = makePlugin("1.1.2", "1.1.1");
  assert.equal(modalEntry.openWhatsNewModal(plugin, { manual: false }), true, "an unseen release opens without being asked");
  assert.deepEqual(plugin.seen, ["1.1.2"]);
  assert.equal(globalThis.__wnModals.length, 1);

  // Seen now: the next launch is silent, and only the Settings row reopens it.
  plugin.settings.lastSeenVersion = "1.1.2"; // what markWhatsNewSeen writes
  assert.equal(modalEntry.openWhatsNewModal(plugin, { manual: false }), false);
  assert.equal(globalThis.__wnModals.length, 1);
  assert.equal(modalEntry.openWhatsNewModal(plugin, { manual: true }), true);
  assert.equal(globalThis.__wnModals.length, 2);
  assert.equal(hasClass(globalThis.__wnModals[1].contentEl, "tj-wn-preserved"), true, "1.1.2 did preserve notes and screenshots");
});

test("a seen release never re-opens automatically, and a missing entry never opens at all", () => {
  globalThis.__wnModals = [];
  const seen = makePlugin("1.1.3", "1.1.3");
  assert.equal(modalEntry.openWhatsNewModal(seen, { manual: false }), false);
  assert.deepEqual(seen.seen, []);

  const missing = makePlugin("9.9.9", "1.1.2");
  assert.equal(modalEntry.openWhatsNewModal(missing, { manual: true }), false);
  assert.equal(globalThis.__wnModals.length, 0);
});

test("the animation toggle off renders the dialog without the entrance class", () => {
  globalThis.__wnModals = [];
  const plugin = makePlugin("1.1.3", "1.1.2");
  plugin.settings.animations = false;
  assert.equal(modalEntry.openWhatsNewModal(plugin, { manual: true }), true);
  assert.equal(hasClass(globalThis.__wnModals[0].contentEl, "is-animated"), false);
});

// -------------------------------------------------------------- placement

test("v1 has exactly two quiet entry points and no ribbon or status-bar surface", () => {
  const main = read("src/main.ts");
  assert.match(main, /id: "whats-new",\s*\n\s*name: RELEASE_NOTES_TITLE\.toLowerCase\(\)/);
  assert.match(main, /this\.addSettingTab\(new SettingsTab/);
  assert.doesNotMatch(main, /addStatusBarItem/);
  assert.doesNotMatch(main, /addRibbonIcon\([^)]*whats/i);

  const settings = read("src/settings.ts");
  const about = settings.slice(settings.indexOf("private renderAbout"), settings.indexOf("private supBtn"));
  assert.match(about, /tj-set-wn-row/);
  assert.match(about, /createDiv\(\{ cls: "tj-set-about-row tj-set-wn-row" \}\)/);
  assert.match(about, /text: RELEASE_NOTES_TITLE/);
  assert.match(about, /openWhatsNew\(\)/);
});

test("the announcement waits 2-3 seconds, yields to idle, and never interrupts an edit", () => {
  const main = read("src/main.ts");
  assert.match(main, /this\.scheduleWhatsNewAnnouncement\(\);/);
  assert.match(main, /setTimeout\([^;]*2400\)/);
  assert.match(main, /requestIdleCallback[\s\S]{0,300}timeout: 500/);
  assert.match(main, /isEditingTarget\(/);
  assert.match(main, /attempt >= 4/, "an edit delays the note by seconds, never cancels it");
  assert.match(main, /this\._whatsNewAutoHandled = true;/);
});

test("the seen version is persisted and a fresh install is seeded instead of announced", () => {
  const main = read("src/main.ts");
  assert.match(main, /if \(!isRecord\(saved\)\) \{[\s\S]{0,220}lastSeenVersion = this\.manifest\.version/);
  assert.match(main, /this\.settings\.lastSeenVersion === version\) return;/);
  assert.match(main, /lastSeenVersion\?: string;/);
});

test("Escape, focus restore, the disclosure and the preservation line live in the modal", () => {
  const modal = read("src/views/whatsNewModal.ts");
  const render = read("src/views/whatsNewRender.ts");
  assert.match(modal, /this\.scope\.register\(\[\], "Escape"/);
  assert.match(modal, /restoreFocus/);
  assert.match(modal, /target\.focus\(\)/);
  assert.match(modal, /adapter\.exists\(path\)/);
  assert.match(modal, /getResourcePath\(path\)/);
  assert.match(render, /Previous versions/);
  assert.match(render, /Your notes and screenshots were preserved\./);
  assert.match(render, /createEl\("img", \{ attr: \{ src, alt: shot\.alt \} \}\)/);
  assert.doesNotMatch(render, /https?:\/\//, "the dialog never builds a remote image URL");
  assert.doesNotMatch(modal + render, /https?:\/\//, "nothing in the release notes reaches the network");
});

test("the dialog is one named surface, sized by the frame, with the host's own close", () => {
  const css = read("styles.css");
  const start = css.indexOf("Release Brief (in-app release notes)");
  const block = css.slice(start, start + 9000);
  assert.ok(start > 0, "the release-notes block exists");
  // Width belongs to .modal; a content-only width leaves the host frame small.
  assert.match(block, /\.tj-wn-modal\.modal \{[^}]*width: min\(1120px/);
  assert.match(block, /\.tj-wn-page\[hidden\] \{ display: none; \}/, "only one page is shown at a time");
  assert.match(block, /\.tj-wn-item-page\.is-text-only/, "an item without a picture still gets a page");
  // Colour comes from the host's tokens, not the product's dark ramp.
  assert.doesNotMatch(block, /--tj-fg-[123]/, "the block must not use the dark-only text ramp");
  assert.match(block, /--wn-fg: var\(--text-normal\)/);
  assert.match(block, /prefers-reduced-motion/);
  assert.match(read("src/views/whatsNewRender.ts"), /RELEASE_NOTES_TITLE = "Update Notes"/);
});
