import assert from "node:assert/strict";
import { build } from "esbuild";
import { test } from "node:test";
import yaml from "js-yaml";

// The manual-trade audit found three correctness bugs that no surface test
// covered, because they live between the form and the note:
//
//   1. every hand-typed note was written with `reviewed: false`, and `false`
//      means "the trader's word holds this open" — so a fully written-up trade
//      could never leave the review queue on its own;
//   2. a hand-typed note carried no provenance at all, so the trade page had
//      nothing to show and the note read as a legacy one;
//   3. the copy-group note in the form promised a leg the engine would skip,
//      and quoted a ratio from the wrong date.
//
// These are the contracts that keep those from coming back.
const result = await build({
  entryPoints: {
    storage: new URL("../src/storage.ts", import.meta.url).pathname,
    review: new URL("../src/lib/review.ts", import.meta.url).pathname,
    copy: new URL("../src/lib/copy.ts", import.meta.url).pathname,
    scope: new URL("../src/lib/scope.ts", import.meta.url).pathname,
    money: new URL("../src/lib/money.ts", import.meta.url).pathname,
  },
  outdir: "bundle",
  bundle: true,
  format: "esm",
  platform: "browser",
  write: false,
  plugins: [
    {
      name: "obsidian-test-stub",
      setup(build) {
        build.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "test-stub" }));
        build.onLoad({ filter: /.*/, namespace: "test-stub" }, () => ({
          contents:
            "export const App = class {};" +
            "export const TFile = class {};" +
            "export const TFolder = class {};" +
            "export const normalizePath = (p) => p;" +
            "export const setIcon = () => {};" +
            "export function moment(x) { return { toDate: () => new Date(x) }; }",
          loader: "js",
        }));
      },
    },
  ],
});
const loadBundle = (name) => {
  const output = result.outputFiles.find((file) => file.path.endsWith(`${name}.js`));
  return import(`data:text/javascript;base64,${Buffer.from(output.text).toString("base64")}`);
};
const [storage, review, copy] = await Promise.all([loadBundle("storage"), loadBundle("review"), loadBundle("copy")]);

const trade = (over = {}) => ({
  id: "t1",
  date: "2026-09-10",
  entryTime: "10:00",
  exitTime: "10:20",
  symbol: "NQ",
  account: "Apex",
  accountType: "funded",
  direction: "long",
  quantity: 1,
  entryPrice: 20000,
  exitPrice: 20050,
  commission: 2,
  fees: 1,
  pnl: 47,
  pnlPoints: 50,
  setup: "Breakout",
  mistake: "",
  review: "",
  screenshot: "shot.png",
  thesis: "",
  rating: 4,
  ...over,
});

/** Write a note and read it back, exactly as the vault does. */
const roundTrip = (t) => storage.parseTradeFromMarkdown(storage.tradeToMarkdown(t));

test("an unset review flag is decided by the reflection core, not held open", () => {
  const completeReflection = trade({
    setup: "Breakout",
    screenshot: "shot.png",
    rating: 4,
    psychologyAcknowledged: true,
    mistakesAcknowledged: true,
    review: "waited for it",
    review_what_happened: "The entry followed the retest.",
    review_repeat_change: "Keep the patience; improve the exit.",
  });
  assert.equal(review.reviewStatus(completeReflection).writtenUp, true, "both reflection prompts are present");
  assert.equal(review.reviewStatus(completeReflection).complete, true, "so it is reviewed without a manual flag");

  const note = roundTrip(completeReflection);
  assert.equal(note.reviewed, undefined, "the flag is absent, not false");
  assert.equal(review.reviewStatus(note).complete, true, "the reflection remains complete after Markdown read-back");
  assert.deepEqual(review.reviewStatus(note).missing, [], "the new human core is present");

  assert.equal(review.reviewStatus(roundTrip(trade({ ...completeReflection, reviewed: false }))).complete, false, "an explicit false reopens it");
  assert.equal(review.reviewStatus(roundTrip(trade({ ...completeReflection, reviewed: true }))).complete, true, "an explicit true closes it");

  const incomplete = roundTrip(trade({
    screenshot: "",
    setup: "",
    rating: 0,
    review: "",
    review_what_happened: "",
    review_repeat_change: "",
  }));
  assert.equal(review.reviewStatus(incomplete).complete, false, "an incomplete reflection stays pending");
  assert.deepEqual(review.reviewStatus(incomplete).missing, ["Strategy", "Rating", "Psychology state", "Execution mistakes", "What happened", "Repeat or change"], "identifies every review signal still needed");
});

test("the written note carries the review flag only when the trader decided", () => {
  const md = storage.tradeToMarkdown(trade());
  assert.equal(/^reviewed:/m.test(md), false, "an unset flag is not written at all");
  assert.equal(/^reviewed: true$/m.test(storage.tradeToMarkdown(trade({ reviewed: true }))), true);
  assert.equal(/^reviewed: false$/m.test(storage.tradeToMarkdown(trade({ reviewed: false }))), true);
  // A legacy note that already carries `reviewed: false` keeps its meaning.
  const legacy = storage.parseTradeFromMarkdown(
    storage.tradeToMarkdown(trade()).replace("rating: 4", "rating: 4\nreviewed: false")
  );
  assert.equal(legacy.reviewed, false, "a stored false is read back as false");
  assert.equal(review.reviewStatus(legacy).complete, false, "and still holds the trade open");
});

test("a hand-typed trade declares where it came from", () => {
  // The panel stamps these; the contract is that a typed trade is 'manual' and
  // never a broker fill, never a model.
  const manual = trade({ origin: "manual", dataSource: "manual" });
  const note = roundTrip(manual);
  assert.equal(note.origin, "manual");
  assert.equal(note.dataSource, "manual");
  const source = note.dataSource ?? note.origin;
  assert.equal(source, "manual");
  assert.notEqual(source, "reconstructed", "a typed trade is never a model");
  assert.notEqual(source, "broker", "a typed trade is never a broker fill");
});

test("a generated copy leg stays a model, and says so", () => {
  const leader = trade({ account: "Apex", copyRole: "base", copyBaseKey: "ck_1" });
  const copier = { id: "c1", name: "Topstep", firmId: "topstep", programId: "xfa", size: 50000, type: "funded", createdAt: "2026-01-01" };
  const leg = copy.buildLeg(leader, copier, { ratio: 2 });
  assert.equal(leg.dataSource, "reconstructed", "a generated leg is a model");
  assert.equal(leg.origin, undefined, "and does not claim to be typed or imported");
  assert.equal(leg.isCopiedTrade, true, "it is marked as copied");
  assert.equal(leg.copyBaseKey, "ck_1", "and linked to the leader trade");
  assert.equal(review.reviewStatus(leg).complete, false, "a generated leg is never reviewed on the trader's behalf");
});

// ---- the copy-group promise: what the form says must be what the engine writes ----
const copierAccount = (over = {}) => ({
  id: "c1",
  name: "Topstep",
  firmId: "topstep",
  programId: "xfa",
  size: 50000,
  type: "funded",
  createdAt: "2026-01-01",
  copyRole: "copier",
  copyBaseId: "Apex",
  copyConfigHistory: [{ from: "2026-01-01", ratio: 1 }, { from: "2026-06-01", ratio: 2 }],
  copyPeriods: [{ start: "2026-01-01", baseId: "Apex", multiplier: 1 }],
  ...over,
});

test("a back-dated trade only reaches the copiers that were copying then", () => {
  // A copier that joined later is not copying on an earlier date: the form must
  // not promise it a leg.
  const late = copierAccount({
    createdAt: "2026-08-01",
    copyPeriods: [{ start: "2026-08-01", baseId: "Apex", multiplier: 1 }],
    copyConfigHistory: [{ from: "2026-08-01", ratio: 1 }],
  });
  assert.equal(copy.isActiveCopier(late, "Apex", "2026-08-15"), true, "it copies from its own start");
  assert.equal(copy.isActiveCopier(late, "Apex", "2026-07-15"), false, "and not a month before it existed");

  // The ratio the engine writes is the ratio for THAT date, not today's.
  const acc = copierAccount({
    copyPeriods: [{ start: "2026-03-01", end: "2026-06-01", baseId: "Apex", multiplier: 1 }, { start: "2026-06-01", baseId: "Apex", multiplier: 2 }],
    copyConfigHistory: [{ from: "2026-01-01", ratio: 1 }, { from: "2026-06-01", ratio: 2 }],
  });
  assert.equal(copy.effectiveCopyConfig(acc, "2026-04-01").ratio, 1, "a March trade copies at ×1");
  assert.equal(copy.effectiveCopyConfig(acc, "2026-09-01").ratio, 2, "a September trade copies at ×2");
  // The account page reads the *current* ratio; the form reads the dated one.
  assert.equal(copy.copierPresentation(acc).ratio, 2);
});

test("the tracking boundary is unaffected by any of it", () => {
  // A trade dated before an account's tracking start is history: it is stored,
  // visible, and out of every calculated figure. Provenance and review changes
  // must not change that.
  const t = trade({ date: "2026-07-01", origin: "manual", dataSource: "manual" });
  const note = roundTrip(t);
  assert.equal(note.date, "2026-07-01", "an old hand-typed note keeps its date");
  assert.equal(note.dataSource, "manual", "and its provenance");
});

test("Strategy and Market context declarations round-trip without mixing dimensions", () => {
  const note = roundTrip(trade({
    setup: "Reversal",
    setups: ["Reversal", "Opening range breakout"],
    market_context_timing: ["event-approaching-in-trade", "event-released-in-trade"],
    market_context_effect: ["management-changed", "exit-changed"],
    market_context_ref: "2026-10-30-NQ-session",
    psychology_tags: [],
    mistake_tags: [],
    exit_reason: "market/news context changed",
    rating: 4,
  }));
  assert.deepEqual(note.setups, ["Reversal", "Opening range breakout"]);
  assert.deepEqual(note.market_context_timing, ["event-approaching-in-trade", "event-released-in-trade"]);
  assert.deepEqual(note.market_context_effect, ["management-changed", "exit-changed"]);
  assert.equal(note.market_context_ref, "2026-10-30-NQ-session");
  assert.deepEqual(note.psychology_tags, []);
  assert.deepEqual(note.mistake_tags, []);
  assert.equal(note.exit_reason, "market/news context changed");
  assert.equal(note.rating, 4);
});

test("a tag that contains a comma survives the round trip as one tag", () => {
  // The writer quotes values but the reader used to split on every comma, so
  // "failed breakout, chased" came back as two tags on the next reload.
  const note = roundTrip(
    trade({ mistake: "failed breakout, chased", mistake_tags: ["failed breakout, chased"] })
  );
  assert.deepEqual(note.mistake_tags, ["failed breakout, chased"]);
});

test("several tags still round-trip, and a quote inside a tag is kept", () => {
  const note = roundTrip(
    trade({ mistake_tags: ["chased", 'said "one more"', "failed breakout, chased"] })
  );
  assert.deepEqual(note.mistake_tags, ["chased", 'said "one more"', "failed breakout, chased"]);
});

test("a stop the trader typed is recorded as manual, not as a broker fact", () => {
  const note = roundTrip(trade({ stopLoss: 19990, stopSource: "manual" }));
  assert.equal(note.stopSource, "manual", "a hand-typed stop must not masquerade as the broker's");
  assert.equal(note.stopLoss, 19990);
});

test("a commission the broker confirmed as zero survives the reload", () => {
  // A cash history that prints 0 commission is a fact, not a gap. The note used
  // to drop the zero, so reopening the vault read the trade as "costs missing".
  const note = roundTrip(trade({ commission: 0, fees: 0, costCoverage: { commission: true, fees: true } }));
  assert.equal(note.commission, 0);
  assert.equal(note.costCoverage.commission, true, "a printed zero is known, not missing");
  assert.equal(note.costCoverage.fees, true);
});

test("a trade with no stated cost does not gain a confirmed zero", () => {
  // No metadata: nobody said what the costs were, so a reload must keep saying so.
  const note = roundTrip(trade({ commission: 0, fees: 0 }));
  assert.equal(note.costCoverage.commission, false);
  assert.equal(note.costCoverage.fees, false);
});

test("a known commission with unknown fees keeps them apart", () => {
  const note = roundTrip(trade({ commission: 1.25, fees: 0, costCoverage: { commission: true, fees: false } }));
  assert.equal(note.commission, 1.25);
  assert.equal(note.costCoverage.commission, true);
  assert.equal(note.costCoverage.fees, false);
});

// ---- the note must stay valid YAML, not just readable by us ----

const frontmatterOf = (md) => {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(md);
  assert.ok(match, "note has no frontmatter");
  return yaml.load(match[1]);
};

test("a tag with a quote or a comma is written as valid YAML and reads back unchanged", () => {
  // The writer briefly used CSV-style doubling ("" for a quote). YAML rejects it,
  // so Obsidian's Properties pane, its tag index and Dataview could not read the
  // note at all — even though this plugin's own reader was happy.
  const note = trade({
    mistake_tags: ['said "one more"', "failed breakout, chased"],
    setups: ["don't chase"],
  });
  const md = storage.tradeToMarkdown(note);
  const fm = frontmatterOf(md);
  assert.deepEqual(fm.mistake_tags, ['said "one more"', "failed breakout, chased"]);
  assert.deepEqual(fm.setups, ["don't chase"]);
  assert.deepEqual(storage.parseTradeFromMarkdown(md).mistake_tags, ['said "one more"', "failed breakout, chased"]);
});

test("a note written by 1.1.2 keeps its quoted tag when it is read again", () => {
  // 1.1.2 wrote `["a \"b\" c"]`. Reading it must not silently strip the quotes.
  const md = [
    "---",
    'type: trade',
    'date: "2026-09-10"',
    'symbol: "NQ"',
    'account: "Apex"',
    'direction: "long"',
    "quantity: 1",
    "entry_price: 20000",
    "exit_price: 20050",
    "pnl: 47",
    "pnl_points: 50",
    'mistake_tags: ["a \\"b\\" c", "x, y"]',
    "---",
    "",
  ].join("\n");
  assert.deepEqual(storage.parseTradeFromMarkdown(md).mistake_tags, ['a "b" c', "x, y"]);
});

test("an unquoted apostrophe does not swallow the rest of the list", () => {
  // `[don't chase, breakout]` was read as ONE tag once an apostrophe counted as a
  // quote delimiter — corrupting any note written or edited by hand.
  const md = [
    "---",
    "type: trade",
    'date: "2026-09-10"',
    'symbol: "NQ"',
    'account: "Apex"',
    'direction: "long"',
    "quantity: 1",
    "entry_price: 20000",
    "exit_price: 20050",
    "pnl: 47",
    "pnl_points: 50",
    "mistake_tags: [don't chase, breakout]",
    "---",
    "",
  ].join("\n");
  assert.deepEqual(storage.parseTradeFromMarkdown(md).mistake_tags, ["don't chase", "breakout"]);
});

test("a backslash in a tag does not grow on every save", () => {
  // The writer escapes a backslash; the reader unescaped only a quote, so each
  // save doubled it again — a tag like C:\trade\x became C:\\\\trade\\\\x.
  const note = trade({ setups: ["C:\\trade\\x"] });
  const once = storage.tradeToMarkdown(note);
  const back = storage.parseTradeFromMarkdown(once);
  assert.deepEqual(back.setups, ["C:\\trade\\x"]);
  const twice = storage.parseTradeFromMarkdown(storage.tradeToMarkdown(back));
  assert.deepEqual(twice.setups, ["C:\\trade\\x"], "a second save must not grow the backslash");
});

test("a single-quoted array written by another tool reads as plain values", () => {
  const md = [
    "---",
    "type: trade",
    'date: "2026-09-10"',
    'symbol: "NQ"',
    'account: "Apex"',
    'direction: "long"',
    "quantity: 1",
    "entry_price: 20000",
    "exit_price: 20050",
    "pnl: 47",
    "pnl_points: 50",
    "setups: ['Reversal', 'Opening range breakout']",
    "---",
    "",
  ].join("\n");
  assert.deepEqual(storage.parseTradeFromMarkdown(md).setups, ["Reversal", "Opening range breakout"]);
});
