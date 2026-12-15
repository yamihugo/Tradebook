import assert from "node:assert/strict";
import { build } from "esbuild";
import { test } from "node:test";

/**
 * The exported review page's decisions, without a browser.
 *
 * The painter is proved in Chromium (`export-review-page-browser.test.mjs`);
 * these cases pin the rules that decide what the painter is given — which
 * figures and rows exist, what is masked, what the review says when the trader
 * declared nothing — and the re-flow rule that keeps a missing section from
 * leaving a hole. A regression here would be a page that quietly invents a
 * value, leaks a dollar sign, or draws an empty column.
 */

const result = await build({
  entryPoints: { page: new URL("../src/lib/exportReviewPage.ts", import.meta.url).pathname },
  bundle: true,
  format: "esm",
  platform: "browser",
  write: false,
  plugins: [{
    name: "obsidian-test-stub",
    setup(plugin) {
      plugin.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "test-stub" }));
      plugin.onLoad({ filter: /.*/, namespace: "test-stub" }, () => ({
        contents: [
          "export const App = class {};",
          "export const TFile = class {};",
          "export const TFolder = class {};",
          "export const Notice = class { constructor(message) { this.message = message; } };",
          "export const normalizePath = (p) => p;",
          "export const setIcon = () => {};",
          "export const moment = () => {};",
          "export const debounce = (fn) => fn;",
        ].join("\n"),
        loader: "js",
      }));
    },
  }],
});
const page = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`);

const TRADE = {
  id: "synthetic-export-example", date: "2026-11-03", entryTime: "09:35:00", exitTime: "09:47:00",
  timezone: "America/New_York", symbol: "MES", direction: "long", account: "Synthetic", accountType: "personal",
  quantity: 3, entryPrice: 6000, exitPrice: 6020, stopLoss: 5990, pnl: 300, pnlPoints: 20,
  commission: 3, fees: 2, setup: "Pullback continuation", rating: 4,
  psychology_tags: ["Focused", "Patient"], mistake_tags: ["Entered early"],
  review_what_happened: "Held the range and reclaimed the high.",
  review_repeat_change: "Keep the risk defined.",
};

const options = (overrides = {}) => ({
  theme: "dark",
  includeMoney: true,
  includePrints: true,
  includeReview: true,
  includeExecution: true,
  primaryPrint: 0,
  scale: 2,
  dateFormat: "D MMM YYYY",
  ...overrides,
});

const content = (tradeOverrides = {}, optionOverrides = {}) =>
  page.exportPageContent({ ...TRADE, ...tradeOverrides }, "America/New_York", options(optionOverrides));

test("the landscape frame is 1920 wide and its content is the live content at 1920", () => {
  assert.equal(page.REVIEW_PAGE_WIDTH, 1920);
  // 32 px a side is the host view's 12 px plus the app main's 20 px, so the
  // picture's content box is the width Trade Detail has in a 1920 px pane.
  assert.deepEqual(page.REVIEW_PAGE_PADDING, { top: 28, right: 32, bottom: 32, left: 32 });
  assert.equal(1920 - page.REVIEW_PAGE_PADDING.left - page.REVIEW_PAGE_PADDING.right, 1856);
  assert.equal(page.REVIEW_PAGE_LAYOUT.columnGap, 12);
  assert.equal(page.REVIEW_PAGE_LAYOUT.leftColumn.ratio, 0.38);
  assert.equal(page.REVIEW_PAGE_LAYOUT.leftColumn.min, 520);
});

test("the two columns are the live grid's split, and a missing side re-flows", () => {
  const both = page.columnWidths(1856, true, true);
  assert.equal(both.left, 1856 * 0.38);
  assert.equal(both.right, 1856 - 12 - both.left);
  assert.equal(both.gap, 12);
  assert.equal(both.offset, 0);

  // Prints off: the review keeps its readable rail width and centres under the
  // hero — a deliberate reading column, not a hole and not a 1856 px paragraph.
  const alone = page.columnWidths(1856, true, false);
  assert.equal(alone.left, 1856 * 0.38);
  assert.equal(alone.offset, (1856 - alone.left) / 2);
  assert.equal(alone.right, 0);
  // Execution and review off: the prints take the whole width.
  assert.deepEqual(page.columnWidths(1856, false, true), { left: 0, right: 1856, gap: 0, offset: 0 });
  // Everything off: the hero stands alone.
  assert.deepEqual(page.columnWidths(1856, false, false), { left: 0, right: 0, gap: 0, offset: 0 });

  // The 520 px floor is the live CSS minmax() floor.
  assert.equal(page.columnWidths(1000, true, true).left, 520);
  assert.equal(page.columnWidths(1000, true, false).left, 520);
  assert.equal(page.columnWidths(1000, true, false).offset, 240);
});

test("the three include switches each decide a section, and an empty section is not a hole", () => {
  const full = content();
  assert.deepEqual(page.visibleSections(full, options(), 3), { execution: true, review: true, prints: true });
  assert.deepEqual(page.visibleSections(full, options({ includePrints: false }), 3), { execution: true, review: true, prints: false });
  assert.deepEqual(page.visibleSections(full, options({ includeReview: false }), 3), { execution: true, review: false, prints: true });
  assert.deepEqual(page.visibleSections(full, options({ includeExecution: false }), 3), { execution: false, review: true, prints: true });
  assert.deepEqual(
    page.visibleSections(full, options({ includePrints: false, includeReview: false, includeExecution: false }), 3),
    { execution: false, review: false, prints: false },
  );
  // A trade with nothing written has no review card even when the switch is on.
  const silent = content({ rating: 0, psychology_tags: [], mistake_tags: [], review_what_happened: "", review_repeat_change: "" });
  assert.equal(silent.review, null);
  assert.equal(page.visibleSections(silent, options(), 3).review, false);
  // Prints on with no print at all is not an empty frame either.
  assert.equal(page.visibleSections(full, options(), 0).prints, false);
});

test("key figures are the trade's own numbers, in the page's order", () => {
  const out = content();
  assert.deepEqual(out.figures.map((figure) => figure.label), ["Net P&L", "Max points", "R (avg)", "R (max)", "Hold Time"]);
  const value = (label) => out.figures.find((figure) => figure.label === label).value;
  assert.equal(value("Net P&L"), "+$295.00");
  assert.equal(value("Max points"), "+20.00 pts");
  // Risk is 3 contracts × 10 points × $5: the ratio is measured against it, not
  // against the gross result.
  assert.equal(value("R (avg)"), "+2.00R");
  assert.equal(value("R (max)"), "+2.00R");
  assert.match(value("Hold Time"), /^\d/);
  assert.equal(out.figures[0].tone, "good");
});

test("execution rows exist only when the note carries them", () => {
  const labels = content().rows.map((row) => row.label);
  assert.deepEqual(labels, ["Entry → Exit", "Contracts", "Gross P&L", "Fees", "Stop", "Risk", "Session", "Strategy"]);
  const value = (label) => content().rows.find((row) => row.label === label).value;
  assert.equal(value("Entry → Exit"), "6,000 → 6,020");
  // A cost is a size, not a result: no leading plus, exactly as on screen.
  assert.equal(value("Fees"), "$5.00");
  assert.equal(value("Risk"), "$150.00");
  assert.equal(value("Session"), "New York");

  const bare = content({ stopLoss: undefined, commission: undefined, fees: undefined, setup: "", setups: [], quantity: 1 });
  const bareLabels = bare.rows.map((row) => row.label);
  assert.deepEqual(bareLabels, ["Entry → Exit", "Contracts", "Gross P&L", "Session"]);
  assert.ok(bare.rows.every((row) => row.value !== "—" && row.value.trim() !== ""), "a row was drawn with no value");
});

test("money is the product's mask when the page is not allowed to show it", () => {
  const out = content({ review_what_happened: "Risk was $30.00 and the result 300 USD." }, { includeMoney: false });
  const value = (label) => out.figures.find((figure) => figure.label === label)?.value;
  assert.equal(value("Net P&L"), "\u2022\u2022\u2022\u2022");
  const row = (label) => out.rows.find((entry) => entry.label === label)?.value;
  assert.equal(row("Gross P&L"), "\u2022\u2022\u2022\u2022");
  assert.equal(row("Fees"), "\u2022\u2022\u2022\u2022");
  assert.equal(row("Risk"), "\u2022\u2022\u2022\u2022");
  // Prices, points, R and counts are not money: privacy leaves them readable.
  assert.equal(row("Entry → Exit"), "6,000 → 6,020");
  assert.equal(row("Contracts"), "3");
  assert.equal(out.figures.find((figure) => figure.label === "Max points").value, "+20.00 pts");
  // Dollars written inside the trader's own words are masked too.
  assert.ok(!/\$|USD|\b30\.00\b|\b300\b/.test(out.review.prompts[0].markdown), out.review.prompts[0].markdown);
  assert.ok(out.review.prompts[0].markdown.includes("\u2022\u2022\u2022\u2022"));
  // A masked result keeps no tone: green would still say the trade won.
  assert.equal(out.figures[0].tone, "neutral");
});

test("the review is the trader's words, in the order the page prints them", () => {
  const out = content();
  assert.equal(out.review.rating, 4);
  assert.equal(out.review.psychology, "Focused · Patient");
  assert.equal(out.review.mistakes, "Entered early");
  assert.deepEqual(out.review.prompts.map((prompt) => prompt.label), ["What happened", "What would you repeat or change?"]);
  assert.equal(out.review.prompts[0].markdown, "Held the range and reclaimed the high.");

  const none = content({ psychology_tags: [], mistake_tags: [], psychologyAcknowledged: true, mistakesAcknowledged: true });
  assert.equal(none.review.psychology, "No psychology state");
  assert.equal(none.review.mistakes, "No execution issue");

  const silent = content({
    psychology_tags: [], mistake_tags: [], rating: 0,
    review_what_happened: "  ", review_repeat_change: "",
  });
  assert.equal(silent.review, null, "a review with nothing in it must not be given a card");
});

test("header badges are direction, setup and the review state", () => {
  const out = content();
  assert.deepEqual(out.badges.map((badge) => badge.kind), ["direction", "setup", "review"]);
  assert.equal(out.badges[0].text, "Long");
  assert.equal(out.badges[0].direction, "long");
  assert.equal(out.badges[1].text, "Pullback continuation");
  assert.equal(out.badges[2].text, "Reviewed");
  assert.equal(out.badges[2].state, "reviewed");

  const reopened = content({ reviewed: false, rating: 0, psychology_tags: [], mistake_tags: [] });
  assert.equal(reopened.badges.at(-1).text, "Review reopened");

  const short = content({ direction: "short" });
  assert.equal(short.badges[0].text, "Short");
});

test("the header says when, in the app's own date format", () => {
  assert.equal(content().when, "3 Nov 2026, 09:35:00");
  const other = page.exportPageContent({ ...TRADE }, "America/New_York", options({ dateFormat: "DD/MM/YYYY" }));
  assert.equal(other.when, "03/11/2026, 09:35:00");
});

test("a trade with no result says so with the product's dash, never a zero", () => {
  const out = content({ pnl: undefined, pnlPoints: undefined, rating: undefined });
  assert.equal(out.figures.find((figure) => figure.label === "Net P&L").value, "—");
  assert.equal(out.figures.find((figure) => figure.label === "Net P&L").tone, "neutral");
  assert.ok(!out.rows.some((row) => row.label === "Gross P&L"));
  assert.equal(out.review.rating, 0);
});
