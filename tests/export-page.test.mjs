import assert from "node:assert/strict";
import { build } from "esbuild";
import { test } from "node:test";

/**
 * The exported page's content decisions, without a browser.
 *
 * The painter is proved in Chromium (`export-page-browser.test.mjs`); these
 * cases pin the rules that decide what the painter is given: which rows exist,
 * what is masked, and what the page says when the trader declared nothing. A
 * regression here would be a page that quietly invents a value or leaks a
 * dollar sign, which no picture test would name as the cause.
 */

const result = await build({
  entryPoints: { page: new URL("../src/lib/exportPage.ts", import.meta.url).pathname },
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
  size: "story",
  theme: "dark",
  includeMoney: true,
  primaryPrint: 0,
  dateFormat: "D MMM YYYY",
  exportedAt: new Date(2026, 11, 15),
  ...overrides,
});

const content = (tradeOverrides = {}, optionOverrides = {}) =>
  page.exportPageContent({ ...TRADE, ...tradeOverrides }, "America/New_York", options(optionOverrides));

test("the page's frames are the sizes the card asks for", () => {
  assert.deepEqual(
    { width: page.PAGE_FRAMES.story.width, height: page.PAGE_FRAMES.story.minHeight },
    { width: 1080, height: 1920 },
  );
  assert.deepEqual(
    { width: page.PAGE_FRAMES.a4.width, height: page.PAGE_FRAMES.a4.minHeight },
    { width: 1240, height: 1754 },
  );
});

test("key figures are the trade's own numbers, in the review page's order", () => {
  const out = content();
  assert.deepEqual(out.figures.map((figure) => figure.label), ["Net P&L", "Max points", "R (avg)", "R (max)", "Hold time"]);
  const value = (label) => out.figures.find((figure) => figure.label === label).value;
  assert.equal(value("Net P&L"), "+$295.00");
  assert.equal(value("Max points"), "+20.00 pts");
  // Risk is 3 contracts × 10 points × $5: the ratio is measured against it, not
  // against the gross result.
  assert.equal(value("R (avg)"), "+2.00R");
  assert.equal(value("R (max)"), "+2.00R");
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

test("the header says when, and the footer says whose trade and when it was exported", () => {
  const out = content();
  assert.equal(out.when, "3 Nov 2026 · 09:35 · EST");
  assert.equal(out.account, "Synthetic");
  assert.equal(out.exported, "Exported 15 Dec 2026");
  const other = page.exportPageContent({ ...TRADE }, "America/New_York", options({ dateFormat: "DD/MM/YYYY" }));
  assert.ok(other.when.startsWith("03/11/2026"), other.when);
});

test("a trade with no result says so with the product's dash, never a zero", () => {
  const out = content({ pnl: undefined, pnlPoints: undefined, rating: undefined });
  assert.equal(out.figures.find((figure) => figure.label === "Net P&L").value, "—");
  assert.equal(out.figures.find((figure) => figure.label === "Net P&L").tone, "neutral");
  assert.ok(!out.rows.some((row) => row.label === "Gross P&L"));
  assert.equal(out.review.rating, 0);
});
