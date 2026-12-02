import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

/**
 * CHARACTERISATION BASELINE — copy reconciliation, before any src/ edit.
 *
 * These tests pin today's behaviour of the real, non-pure path:
 *   TradebookPlugin.applyCopierMatch -> supersedeGeneratedLeg -> storage helpers,
 * over a fake vault (a Map of note texts). They are goldens, not a spec: if one
 * fails after a refactor, the refactor changed observable note output.
 *
 * Run alone (do not run the full suite from this worktree):
 *   node --test tests/copy-reconcile-baseline.test.mjs
 *
 * The last test is named KNOWN GAP and PASSES today by asserting the loss.
 * See its comment for how a safe implementation flips it.
 */

const repoRoot = fileURLToPath(new URL("..", import.meta.url));

// One bundle so the plugin, storage and the test share the same TFile class
// (instanceof checks inside supersedeGeneratedLeg depend on it).
const result = await build({
  stdin: {
    contents: `
      export { default as TradebookPlugin } from "./src/main";
      export { TFile } from "obsidian";
      export { tradeToMarkdown, parseTradeFromMarkdown } from "./src/storage";
      export { proposeMatchesForAccount } from "./src/lib/copyReconcile";
      export { unlinkCopier, todayIso, dayBefore, deleteLegs } from "./src/lib/copy";
    `,
    resolveDir: repoRoot,
    loader: "ts",
  },
  bundle: true,
  write: false,
  platform: "browser",
  format: "esm",
  loader: { ".png": "dataurl", ".svg": "dataurl" },
  plugins: [
    {
      name: "obsidian-test-stub",
      setup(b) {
        b.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "test-stub" }));
        b.onLoad({ filter: /.*/, namespace: "test-stub" }, () => ({
          contents: `
            export class App {}
            export class TFile {}
            export class TFolder {}
            export class Notice { constructor(message) { (globalThis.__notices ||= []).push(message); } }
            export class Modal {}
            export class Setting {}
            export class ItemView { constructor(leaf) { this.app = leaf && leaf.app; this.leaf = leaf; } }
            export class Plugin { constructor(app, manifest) { this.app = app; this.manifest = manifest; } }
            export class PluginSettingTab {}
            export class Component {}
            export class MarkdownRenderChild {}
            export class Menu {}
            export class SuggestModal {}
            export class FuzzySuggestModal {}
            export const MarkdownRenderer = {};
            export const Platform = { isDesktop: true, isMobile: false };
            export const addIcon = () => {};
            export const apiVersion = "1.0.0";
            export const normalizePath = (p) => p;
            export const setIcon = () => {};
            export const debounce = (fn) => fn;
            export const moment = () => {};
            export const requestUrl = async () => { throw new Error("Network forbidden in tests"); };
          `,
          loader: "js",
        }));
      },
    },
  ],
});
const bundleText = result.outputFiles.find((file) => file.path.endsWith(".js"))?.text ?? result.outputFiles[0].text;

// loadTrades schedules an index save through window.setTimeout; give it a
// non-firing shim so the test never leaves a live timer behind.
globalThis.window = {
  setTimeout: () => 1,
  clearTimeout: () => {},
  addEventListener: () => {},
  removeEventListener: () => {},
};
const api = await import(`data:text/javascript;base64,${Buffer.from(bundleText).toString("base64")}`);
const { TradebookPlugin, TFile, tradeToMarkdown, parseTradeFromMarkdown, proposeMatchesForAccount, unlinkCopier, todayIso, dayBefore, deleteLegs } = api;

const FOLDER = "Tradebook";
const pathOf = (name) => `${FOLDER}/2026/${name}.md`;

// --------------------------------------------------------------------- vault --

function makeVault(entries) {
  let clock = 1000;
  const files = new Map(); // path -> { file: TFile, content: string }
  const writes = [];

  const addFile = (path, content) => {
    const file = new TFile();
    file.path = path;
    file.extension = "md";
    file.basename = path.split("/").pop().replace(/\.md$/, "");
    file.stat = { mtime: ++clock };
    files.set(path, { file, content });
  };
  for (const [path, content] of entries) addFile(path, content);

  const vault = {
    getFiles: () => [...files.values()].map((entry) => entry.file),
    getAbstractFileByPath: (path) => (files.has(path) ? files.get(path).file : null),
    read: async (file) => files.get(file.path).content,
    cachedRead: async (file) => files.get(file.path).content,
    modify: async (file, content) => {
      const entry = files.get(file.path);
      entry.content = content;
      entry.file.stat.mtime = ++clock;
      writes.push(file.path);
    },
    process: async (file, fn) => {
      const entry = files.get(file.path);
      const next = await fn(entry.content);
      entry.content = next;
      entry.file.stat.mtime = ++clock;
      writes.push(file.path);
      return next;
    },
    createFolder: async () => {},
    adapter: { exists: async () => false },
  };

  return { vault, files, writes };
}

// ------------------------------------------------------------------ fixtures --

const ACCOUNTS = () => [
  { id: "leader", name: "Leader", type: "funded", copyRole: "base", createdAt: "2026-01-01" },
  {
    id: "copier",
    name: "Copier",
    type: "funded",
    copyRole: "copier",
    copyBaseId: "leader",
    createdAt: "2026-01-01",
    copyConfigHistory: [{ from: "2026-01-01", ratio: 2 }],
  },
];

const settings = () => ({
  tradesFolder: FOLDER,
  timeZone: "UTC",
  dateFormat: "YYYY-MM-DD",
  propAccounts: ACCOUNTS(),
  accountMappings: {},
  accountRules: [],
  setups: [],
  reviewOptions: { psychology: [], mistakes: [] },
  currency: "$",
});

const trade = (over = {}) => ({
  id: "",
  date: "2026-04-15",
  entryTime: "10:00",
  exitTime: "10:05",
  symbol: "NQ",
  account: "Leader",
  accountType: "funded",
  direction: "long",
  quantity: 1,
  entryPrice: 20000,
  exitPrice: 20010,
  commission: 0,
  fees: 0,
  pnl: 200,
  setup: "",
  mistake: "",
  thesis: "",
  review: "",
  tags: [],
  psychology_tags: [],
  mistake_tags: [],
  ...over,
});

const leaderTrade = (over = {}) => trade({ id: pathOf("base"), account: "Leader", ...over });

const generatedLeg = (name, over = {}) =>
  trade({
    id: pathOf(name),
    account: "Copier",
    isCopiedTrade: true,
    copyOrigin: "generated",
    dataSource: "reconstructed",
    copyBaseKey: "ck_existing",
    ...over,
  });

const realFollower = (over = {}) =>
  trade({
    id: pathOf("follower"),
    account: "Copier",
    entryTime: "10:01",
    pnl: 185,
    entryPrice: 20000.25,
    exitPrice: 20009.5,
    ...over,
  });

const provenance = (modelId) =>
  `Review content reconciled from reconstructed copy: ${modelId}. Actual trade facts take precedence.`;

/**
 * Materialize the journal, load it through the real `TradebookPlugin.loadTrades`,
 * and build the proposal with the real proposal function — so the test exercises
 * the production read path, not hand-made trade objects.
 */
async function openJournal(notes) {
  const journal = makeVault(notes.map((note) => [note.id, tradeToMarkdown(note)]));
  const app = {
    vault: journal.vault,
    metadataCache: {},
    fileManager: {
      trashFile: async (file) => {
        journal.files.delete(file.path);
      },
    },
  };
  const plugin = new TradebookPlugin(app, { version: "1.1.3" });
  plugin.settings = settings();
  plugin.clearTradeCache();
  const loaded = await plugin.loadTrades();

  const ofAccount = (id) => loaded.filter((entry) => !entry.isCopiedTrade && plugin.mappedAccount(entry.account)?.id === id);
  const proposal = proposeMatchesForAccount(ACCOUNTS(), "copier", ofAccount("leader"), ofAccount("copier"))[0];
  assert.ok(proposal, "fixture must produce a copier match proposal");

  return { ...journal, app, plugin, proposal };
}

const readTrade = (files, id) => parseTradeFromMarkdown(files.get(id).content);

// --------------------------------------------------------------------- tests --

test("linking creates the leader key, links the follower as an imported broker leg, and adds nothing else", async () => {
  const base = leaderTrade();
  const follower = realFollower();
  const { plugin, files, proposal } = await openJournal([base, follower]);

  assert.equal(readTrade(files, base.id).copyBaseKey, "", "the leader starts without a group key");
  const baseBefore = files.get(base.id).content;

  const outcome = await plugin.applyCopierMatch(proposal);
  assert.equal(outcome, "applied");

  const baseAfter = readTrade(files, base.id);
  assert.match(baseAfter.copyBaseKey, /^ck_[a-z0-9]+$/, "a stable ck_ key is created on the leader");
  const addedLines = files
    .get(base.id)
    .content.split("\n")
    .filter((line) => !baseBefore.split("\n").includes(line));
  assert.deepEqual(addedLines, [`copy_base_key: "${baseAfter.copyBaseKey}"`], "the leader note gains only its key line");

  const linked = readTrade(files, follower.id);
  assert.equal(linked.isCopiedTrade, true);
  assert.equal(linked.copiedFromAccount, "Leader");
  assert.equal(linked.copyBaseKey, baseAfter.copyBaseKey, "follower and leader share the key");
  assert.equal(linked.copyOrigin, "imported");
  assert.equal(linked.copyMultiplier, 2, "the ratio in effect on the trade's day is frozen onto the leg");
  assert.equal(linked.dataSource, "broker");

  // The actual fill's money is never rewritten by linking.
  assert.equal(linked.pnl, 185);
  assert.equal(linked.entryPrice, 20000.25);
  assert.equal(linked.exitPrice, 20009.5);
  assert.equal(linked.quantity, 1);

  assert.deepEqual([...files.keys()].sort(), [base.id, follower.id].sort(), "no note created or deleted");
});

test("linking keeps an existing leader key and stamps each generated model as superseded history", async () => {
  const base = leaderTrade({ copyBaseKey: "ck_existing" });
  const model = generatedLeg("model", { notes: "model words", tags: ["M"] });
  const follower = realFollower();
  const { plugin, files, proposal } = await openJournal([base, model, follower]);

  assert.equal(await plugin.applyCopierMatch(proposal), "applied");

  assert.equal(readTrade(files, base.id).copyBaseKey, "ck_existing", "an existing key is never regenerated");
  assert.equal(readTrade(files, follower.id).copyBaseKey, "ck_existing");

  const history = readTrade(files, model.id);
  assert.equal(history.supersededBy, follower.id, "the model points at the actual that replaced it");
  assert.equal(history.supersededAt, todayIso("UTC"));
  assert.equal(history.copyOrigin, "generated", "the model does not become an actual");
  assert.equal(history.notes, "model words", "the model keeps its own words as history");
  assert.deepEqual(history.tags, ["M"]);
  assert.equal(files.has(model.id), true, "the model note is never deleted");
});

test("a model fills the actual's empty review fields; the actual's own facts and words always win", async () => {
  const base = leaderTrade({ copyBaseKey: "ck_existing" });
  const model = generatedLeg("model", {
    notes: "model notes",
    review: "Model review",
    review_plan: "plan",
    thesis: "model thesis",
    setup: "Model setup",
    exit_reason: "manual",
    review_what_happened: "what happened",
    review_repeat_change: "what to change",
    review_post_exit_observation: "after the exit",
    review_post_exit_points: 12,
    review_post_exit_source: "manual",
    review_planned_entry: 20001,
    review_planned_stop: 20005,
    review_planned_target: 20050,
    review_planned_quantity: 2,
    sessionOverride: "asia",
    reviewed: true,
    rating: 4,
    psychologyAcknowledged: true,
    mistakesAcknowledged: true,
  });
  const follower = realFollower({
    review: "My real review",
    thesis: "my thesis",
    setup: "Breakout",
    exit_reason: "target",
    rating: 3,
    review_planned_stop: 19990,
  });
  const { plugin, files, proposal } = await openJournal([base, model, follower]);

  assert.equal(await plugin.applyCopierMatch(proposal), "applied");
  const actual = readTrade(files, follower.id);

  // Real words win.
  assert.equal(actual.review, "My real review");
  assert.equal(actual.thesis, "my thesis");
  assert.equal(actual.setup, "Breakout");
  assert.equal(actual.exit_reason, "target");
  assert.equal(actual.rating, 3);

  // Gaps are filled.
  assert.equal(actual.review_plan, "plan");
  assert.equal(actual.review_what_happened, "what happened");
  assert.equal(actual.review_repeat_change, "what to change");
  assert.equal(actual.review_post_exit_observation, "after the exit");
  assert.equal(actual.review_post_exit_points, 12);
  assert.equal(actual.review_post_exit_source, "manual");
  assert.equal(actual.review_planned_entry, 20001);
  assert.equal(actual.review_planned_stop, 19990, "the actual's own numeric plan wins");
  assert.equal(actual.review_planned_target, 20050);
  assert.equal(actual.review_planned_quantity, 2);
  assert.equal(actual.sessionOverride, "asia");
  assert.equal(actual.reviewed, true);
  assert.equal(actual.psychologyAcknowledged, true);
  assert.equal(actual.mistakesAcknowledged, true);

  // The model's notes fill the empty field, then the provenance sentence is appended.
  assert.equal(actual.notes, ["model notes", provenance(model.id)].join("\n\n"));

  // A model's review never overwrites a real review.
  assert.notEqual(actual.review, "Model review");
});

test("tags, psychology/mistake tags and prints union in order without duplicates", async () => {
  const base = leaderTrade({ copyBaseKey: "ck_existing" });
  const model = generatedLeg("model", {
    tags: ["C", "A", "B"],
    psychology_tags: ["calm", "focused"],
    mistake_tags: ["late"],
    screenshots: [
      { file: "real.png", note: "model copy of the real print" },
      { file: "model.png", note: "model print" },
    ],
  });
  const follower = realFollower({
    tags: ["C"],
    psychology_tags: ["focused"],
    mistake_tags: ["early"],
    screenshots: [{ file: "real.png", note: "real print" }],
  });
  const { plugin, files, proposal } = await openJournal([base, model, follower]);

  assert.equal(await plugin.applyCopierMatch(proposal), "applied");
  const actual = readTrade(files, follower.id);

  assert.deepEqual(actual.tags, ["C", "A", "B"], "actual tags first, model additions in model order, no duplicate C");
  assert.deepEqual(actual.psychology_tags, ["focused", "calm"]);
  assert.deepEqual(actual.mistake_tags, ["early", "late"]);
  assert.deepEqual(
    actual.screenshots,
    [
      { file: "real.png", note: "real print" },
      { file: "model.png", note: "model print" },
    ],
    "prints union by file: the actual's own entry for real.png wins and is not duplicated"
  );
  assert.equal(actual.screenshot, "real.png", "the legacy scalar follows the first print");

  // A model whose only contribution is tags/prints still writes the provenance line.
  assert.equal(actual.notes, provenance(model.id));
});

test("several models on one proposal accumulate arrays and prints; scalar review fields take the first model only", async () => {
  const base = leaderTrade({ copyBaseKey: "ck_existing" });
  const modelOne = generatedLeg("model1", {
    notes: "first model note",
    tags: ["A"],
    screenshots: [{ file: "m1.png" }],
    review_plan: "plan1",
    reviewed: true,
    rating: 4,
    psychology_tags: ["calm"],
    mistake_tags: ["early"],
    sessionOverride: "asia",
    review_post_exit_points: 12,
    review_planned_stop: 20005,
  });
  const modelTwo = generatedLeg("model2", {
    notes: "second model note",
    tags: ["B", "A"],
    screenshots: [{ file: "m2.png" }],
    review_plan: "plan2",
  });
  const follower = realFollower({
    review: "My real review",
    tags: ["C"],
    screenshots: [{ file: "real.png" }],
  });
  const { plugin, files, proposal } = await openJournal([base, modelOne, modelTwo, follower]);

  assert.equal(await plugin.applyCopierMatch(proposal), "applied");
  const actual = readTrade(files, follower.id);

  assert.deepEqual(actual.tags, ["C", "A", "B"]);
  assert.deepEqual(actual.psychology_tags, ["calm"]);
  assert.deepEqual(actual.mistake_tags, ["early"]);
  assert.deepEqual(
    actual.screenshots.map((shot) => shot.file),
    ["real.png", "m1.png", "m2.png"],
    "prints accumulate in model order"
  );

  // Scalar fields are filled once: the second model's notes/plan are dropped
  // because the field is no longer empty after the first merge. Pinned as-is.
  assert.equal(actual.notes, ["first model note", provenance(modelOne.id), provenance(modelTwo.id)].join("\n\n"));
  assert.ok(!actual.notes.includes("second model note"));
  assert.equal(actual.review_plan, "plan1");

  assert.equal(actual.review, "My real review");
  assert.equal(actual.reviewed, true);
  assert.equal(actual.rating, 4);
  assert.equal(actual.sessionOverride, "asia");
  assert.equal(actual.review_post_exit_points, 12);
  assert.equal(actual.review_planned_stop, 20005);

  assert.equal(readTrade(files, modelOne.id).supersededBy, follower.id);
  assert.equal(readTrade(files, modelTwo.id).supersededBy, follower.id);
});

test("rerunning the same proposal is a no-op: zero vault writes and byte-identical notes", async () => {
  const base = leaderTrade({ copyBaseKey: "ck_existing" });
  const model = generatedLeg("model", {
    notes: "model notes",
    tags: ["A"],
    screenshots: [{ file: "model.png" }],
    review_plan: "plan",
  });
  const follower = realFollower({ review: "My real review", tags: ["C"] });
  const { plugin, files, writes, proposal } = await openJournal([base, model, follower]);

  assert.equal(await plugin.applyCopierMatch(proposal), "applied");
  const snapshot = new Map([...files].map(([path, entry]) => [path, entry.content]));
  const writesAfterFirst = writes.length;

  assert.equal(await plugin.applyCopierMatch(proposal), "applied", "a retry reports applied without changing anything");
  assert.equal(writes.length, writesAfterFirst, "a second run writes nothing at all");
  for (const [path, content] of snapshot) {
    assert.equal(files.get(path).content, content, `note is byte-identical: ${path}`);
  }
});

test("there is no undo for a confirmed match; account unlink touches no note", async () => {
  const account = {
    id: "copier",
    name: "Copier",
    type: "funded",
    copyRole: "copier",
    copyBaseId: "leader",
    copyMultiplier: 2,
    copySizing: "ratio",
    copyFixedQty: 2,
    copyRound: "up",
    copyMinQty: 1,
    copyPeriods: [{ start: "2026-01-01", baseId: "leader", multiplier: 2 }],
  };

  unlinkCopier(account, "UTC");

  assert.equal(account.copyRole, undefined);
  assert.equal(account.copyBaseId, undefined);
  assert.equal(account.copyMultiplier, undefined);
  assert.equal(account.copySizing, undefined);
  assert.equal(account.copyFixedQty, undefined);
  assert.equal(account.copyRound, undefined);
  assert.equal(account.copyMinQty, undefined);
  assert.deepEqual(account.copyPeriods, [
    { start: "2026-01-01", baseId: "leader", multiplier: 2, end: dayBefore(todayIso("UTC")) },
  ]);
  // Closing the stretch backfills a config-history entry for its start, so the
  // ratio that was in force is still readable after the live link is gone.
  assert.deepEqual(
    account.copyConfigHistory?.map((entry) => [entry.from, entry.ratio]),
    [["2026-01-01", 2]]
  );
});

test("deleteLegs removes a live model but keeps the history of a superseded one", async () => {
  const base = leaderTrade({ copyBaseKey: "ck_existing" });
  const model = generatedLeg("model", { notes: "model notes" });
  const follower = realFollower();
  const { plugin, files, proposal } = await openJournal([base, model, follower]);

  assert.equal(await plugin.applyCopierMatch(proposal), "applied");
  assert.equal("undoCopierMatch" in plugin, false, "a confirmed match has no inverse operation");

  // A merged model is the record of what the journal modelled before the broker's
  // fill arrived. Deleting it erased the only copy of that, which is why the
  // supersession design exists at all — so it survives the bulk delete.
  const kept = await deleteLegs(plugin, "ck_existing");
  assert.equal(kept, 0, "nothing live is left to remove");
  assert.equal(files.has(model.id), true, "the superseded model is history, not a copy");
  assert.equal(readTrade(files, model.id).supersededBy, follower.id, "and it still says what replaced it");
  assert.equal(files.has(follower.id), true, "the imported actual is kept");
  assert.equal(readTrade(files, follower.id).copyOrigin, "imported");
  assert.equal(files.has(base.id), true);
});

test("a live generated leg is still deleted by the bulk delete", async () => {
  const base = leaderTrade({ copyBaseKey: "ck_live" });
  const live = generatedLeg("live", { notes: "not merged yet", copyBaseKey: "ck_live" });
  const follower = realFollower();
  // No match applied: the model is still a live copy the trader may want gone.
  const { plugin, files } = await openJournal([base, live, follower]);

  const removed = await deleteLegs(plugin, "ck_live");
  assert.equal(removed, 1);
  assert.equal(files.has(live.id), false);
});

test("a note edited mid-merge keeps the trader's sentence, tag and print", async () => {
  const base = leaderTrade({ copyBaseKey: "ck_existing" });
  const model = generatedLeg("model", {
    tags: ["model"],
    screenshots: [{ file: "model.png" }],
    review_plan: "model plan",
  });
  const follower = realFollower({
    notes: "Actual own note",
    tags: ["real"],
    screenshots: [{ file: "real.png" }],
  });
  const { plugin, files, proposal } = await openJournal([base, model, follower]);

  // A concurrent writer — Obsidian Sync, a second pane, the trade pop-up — edits
  // the same note in the moment between the journal reading it and writing the
  // merge. Before the atomic rewrite, the merge was computed from the earlier
  // copy and replaced all three: the sentence, the tag and the print.
  let injected = false;
  const originalProcess = plugin.app.vault.process;
  plugin.app.vault.process = async (file, fn) => {
    if (file.path === follower.id && !injected) {
      const current = files.get(file.path).content;
      const preview = await fn(current);
      if (preview.includes("Review content reconciled")) {
        injected = true;
        let edited = current.replace(
          /^notes: ".*"$/m,
          'notes: "Actual own note — sentence added by another writer"'
        );
        edited = edited.replace(/^tags: \[.*\]$/m, 'tags: ["real", "EXT"]');
        edited = edited.replace(
          /^screenshots:\n((?:  - file: .*\n|    note: .*\n)*)/m,
          (block) => `${block}  - file: "external.png"\n`
        );
        files.get(file.path).content = edited;
      }
    }
    return originalProcess(file, fn);
  };

  const outcome = await plugin.applyCopierMatch(proposal);
  assert.equal(injected, true, "the mid-merge edit must actually have been injected");
  assert.equal(outcome, "applied");

  const actual = readTrade(files, follower.id);
  assert.equal(
    actual.notes,
    ["Actual own note — sentence added by another writer", provenance(model.id)].join("\n\n"),
    "the sentence written mid-merge survives, and the model still says where its content came from"
  );
  assert.ok(actual.notes.includes("sentence added by another writer"));
  assert.deepEqual(actual.tags, ["real", "EXT", "model"], "the tag added mid-merge is unioned, not dropped");
  assert.deepEqual(
    actual.screenshots.map((shot) => shot.file),
    ["real.png", "external.png", "model.png"],
    "the print added mid-merge is unioned, not dropped"
  );
});

test("a model carrying `reviewed: false` does not add a review provenance line", async () => {
  const base = leaderTrade({ copyBaseKey: "ck_existing" });
  // `reviewed: false` says "not reviewed" — it is not review content, and it used
  // to add a paragraph claiming the review came from the reconstructed copy.
  const model = generatedLeg("model", { reviewed: false });
  const follower = realFollower({ notes: "My own note", review: "" });
  const { plugin, files, proposal } = await openJournal([base, model, follower]);

  assert.equal(await plugin.applyCopierMatch(proposal), "applied");
  const actual = readTrade(files, follower.id);
  assert.equal(actual.notes, "My own note", "no provenance line about review content that does not exist");
  assert.ok(!actual.notes.includes("Review content reconciled"));
});

test("a corrected proposal updates the copy ratio instead of keeping the first one", async () => {
  const base = leaderTrade({ copyBaseKey: "ck_existing" });
  const model = generatedLeg("model", { notes: "model words" });
  const follower = realFollower();
  const { plugin, files, proposal } = await openJournal([base, model, follower]);

  assert.equal(await plugin.applyCopierMatch({ ...proposal, ratio: 2 }), "applied");
  assert.equal(readTrade(files, follower.id).copyMultiplier, 2);

  assert.equal(await plugin.applyCopierMatch({ ...proposal, ratio: 3 }), "applied");
  assert.equal(readTrade(files, follower.id).copyMultiplier, 3, "the retry corrects the ratio");
});
