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
  includeExecutions: true,
  primaryPrint: 0,
  dateFormat: "D MMM YYYY",
  ...overrides,
});

const content = (tradeOverrides = {}, optionOverrides = {}) =>
  page.exportPageContent({ ...TRADE, ...tradeOverrides }, "America/New_York", options(optionOverrides));

test("the frame is the live page at 1440, and there is one quality", () => {
  // The layout frame is Trade Detail's own pane at 1440 CSS px — the width a
  // laptop window gives it — so every box in the picture is the app's.
  assert.equal(page.REVIEW_PAGE_WIDTH, 1440);
  assert.equal(page.REVIEW_PAGE_PIXELS, 1920);
  assert.equal(page.PAGE_SCALE, 4 / 3);
  // One quality, and it is the good one: twice the frame's own pixels, so the
  // saved picture is 3840 px across whatever the page holds. There is no 1x to
  // choose, and an options object without a scale is a complete one.
  assert.equal(page.EXPORT_SCALE, 2);
  assert.equal(page.EXPORT_PIXELS_PER_CSS, 8 / 3);
  assert.equal(Math.round(page.REVIEW_PAGE_WIDTH * page.EXPORT_PIXELS_PER_CSS), 3840);
  assert.ok(Math.round(page.REVIEW_PAGE_WIDTH * page.EXPORT_PIXELS_PER_CSS) >= 2880, "the picture is narrower than a print-ready page");
  assert.ok(!("scale" in options()), "the options still carry a scale choice");
  // 32 px a side is the host view's 12 px plus the app main's 20 px, so the
  // picture's content box is the width Trade Detail has in a 1440 px pane.
  assert.deepEqual(page.REVIEW_PAGE_PADDING, { top: 28, right: 32, bottom: 32, left: 32 });
  assert.equal(1440 - page.REVIEW_PAGE_PADDING.left - page.REVIEW_PAGE_PADDING.right, 1376);
  assert.equal(page.REVIEW_PAGE_LAYOUT.columnGap, 12);
  assert.equal(page.REVIEW_PAGE_LAYOUT.leftColumn.ratio, 0.38);
  assert.equal(page.REVIEW_PAGE_LAYOUT.leftColumn.min, 520);
  // The columns row's own floor is the live pane minus the app's chrome, and
  // the executions card's gap is the live card's margin.
  assert.equal(page.REVIEW_PAGE_LAYOUT.rowMin, 640);
  assert.equal(page.REVIEW_PAGE_LAYOUT.sectionGap, 16);
});

test("the two columns are the live grid's split, and a missing side re-flows", () => {
  const both = page.columnWidths(1376, true, true);
  assert.equal(both.left, 1376 * 0.38);
  assert.equal(both.right, 1376 - 12 - both.left);
  assert.equal(both.gap, 12);
  assert.equal(both.offset, 0);

  // Prints off: the review keeps its readable rail width and centres under the
  // hero — a deliberate reading column, not a hole and not a 1376 px paragraph.
  const alone = page.columnWidths(1376, true, false);
  assert.equal(alone.left, 1376 * 0.38);
  assert.equal(alone.offset, (1376 - alone.left) / 2);
  assert.equal(alone.right, 0);
  // Execution and review off: the prints take the whole width.
  assert.deepEqual(page.columnWidths(1376, false, true), { left: 0, right: 1376, gap: 0, offset: 0 });
  // Everything off: the hero stands alone.
  assert.deepEqual(page.columnWidths(1376, false, false), { left: 0, right: 0, gap: 0, offset: 0 });

  // The 520 px floor is the live CSS minmax() floor.
  assert.equal(page.columnWidths(1000, true, true).left, 520);
  assert.equal(page.columnWidths(1000, true, false).left, 520);
  assert.equal(page.columnWidths(1000, true, false).offset, 240);
});

test("each include switch decides a section, and an empty section is not a hole", () => {
  const full = content();
  assert.deepEqual(page.visibleSections(full, options(), 3), { execution: true, executions: true, review: true, prints: true });
  assert.deepEqual(page.visibleSections(full, options({ includePrints: false }), 3), { execution: true, executions: true, review: true, prints: false });
  assert.deepEqual(page.visibleSections(full, options({ includeReview: false }), 3), { execution: true, executions: true, review: false, prints: true });
  assert.deepEqual(page.visibleSections(full, options({ includeExecution: false }), 3), { execution: false, executions: true, review: true, prints: true });
  assert.deepEqual(page.visibleSections(full, options({ includeExecutions: false }), 3), { execution: true, executions: false, review: true, prints: true });
  assert.deepEqual(
    page.visibleSections(full, options({ includePrints: false, includeReview: false, includeExecution: false, includeExecutions: false }), 3),
    { execution: false, executions: false, review: false, prints: false },
  );
  // A trade with nothing written has no review card even when the switch is on.
  const silent = content({ rating: 0, psychology_tags: [], mistake_tags: [], review_what_happened: "", review_repeat_change: "" });
  assert.equal(silent.review, null);
  assert.equal(page.visibleSections(silent, options(), 3).review, false);
  // Prints on with no print chosen is not an empty frame either.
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

test("executions are the trade's own fills, in order, with their own points", () => {
  // A note with no fills block still has two executions: the entry and the exit
  // it implies. The page must show them, not an empty table.
  const simple = content();
  assert.equal(simple.executions.length, 2);
  assert.equal(simple.executionCount, "single fill");
  assert.deepEqual(simple.executions.map((fill) => fill.side), ["buy", "sell"]);
  assert.equal(simple.executions[0].price, "6,000");
  assert.equal(simple.executions[0].qty, "3");
  // An entry has no result yet: the product's dash, never a zero.
  assert.equal(simple.executions[0].points, "—");
  assert.equal(simple.executions[0].pnl, "—");
  // The exit's points come from its own matched lot: $300 / (3 × $5).
  assert.equal(simple.executions[1].points, "+20.00");
  assert.equal(simple.executions[1].pointsTone, "good");
  assert.equal(simple.executions[1].pnl, "+$300.00");
  assert.equal(simple.executions[1].pnlTone, "good");

  // A scaled trade reads one row per fill, in the ledger's order, and its
  // points are that fill's own — not the trade's result spread evenly.
  const scaled = content({
    quantity: 4, entryPrice: 6000, exitPrice: 6010, pnl: 180, pnlPoints: 9,
    fills: [
      { side: "buy", time: "09:35:00", qty: 4, price: 6000 },
      { side: "sell", time: "09:50:00", qty: 2, price: 6005, pnl: 50 },
      { side: "sell", time: "10:05:00", qty: 2, price: 6013, pnl: 130 },
    ],
  });
  assert.equal(scaled.executions.length, 3);
  assert.equal(scaled.executionCount, "1 in · 2 out");
  assert.deepEqual(scaled.executions.map((fill) => fill.when), ["09:35:00", "09:50:00", "10:05:00"]);
  assert.deepEqual(scaled.executions.map((fill) => fill.points), ["—", "+5.00", "+13.00"]);
  assert.deepEqual(scaled.executions.map((fill) => fill.pnl), ["—", "+$50.00", "+$130.00"]);
  assert.deepEqual(scaled.executions.map((fill) => fill.pnlTone), ["neutral", "good", "good"]);

  // A fill that crosses midnight carries its own date, so the row cannot read
  // as if it happened on the entry's clock.
  const overnight = content({
    exitDate: "2026-11-04",
    fills: [
      { side: "buy", date: "2026-11-03", time: "23:50:00", qty: 1, price: 6000 },
      { side: "sell", date: "2026-11-04", time: "00:10:00", qty: 1, price: 5990, pnl: -50 },
    ],
  });
  assert.deepEqual(overnight.executions.map((fill) => fill.when), ["23:50:00", "2026-11-04 00:10:00"]);
  assert.equal(overnight.executions[1].pointsTone, "bad");

  // A masked page masks a fill's dollars and keeps its tone neutral, exactly as
  // it does for the trade's own P&L.
  const masked = content({}, { includeMoney: false });
  assert.equal(masked.executions[1].pnl, "\u2022\u2022\u2022\u2022");
  assert.equal(masked.executions[1].pnlTone, "neutral");
  assert.equal(masked.executions[1].points, "+20.00");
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

  // The same values as the chips the live review paints: one per tag, in the
  // group it belongs to, so the picture can colour them instead of printing a
  // run of text.
  assert.deepEqual(out.review.psychologyChips, [
    { text: "Focused", kind: "psychology" },
    { text: "Patient", kind: "psychology" },
  ]);
  assert.deepEqual(out.review.mistakeChips, [{ text: "Entered early", kind: "mistake" }]);

  const none = content({ psychology_tags: [], mistake_tags: [], psychologyAcknowledged: true, mistakesAcknowledged: true });
  assert.equal(none.review.psychology, "No psychology state");
  assert.equal(none.review.mistakes, "No execution issue");
  // A declared "nothing to record" is its own quiet chip, not a blank group.
  assert.deepEqual(none.review.psychologyChips, [{ text: "No psychology state", kind: "none" }]);
  assert.deepEqual(none.review.mistakeChips, [{ text: "No execution issue", kind: "none" }]);

  const silent = content({
    psychology_tags: [], mistake_tags: [], rating: 0,
    review_what_happened: "  ", review_repeat_change: "",
  });
  assert.equal(silent.review, null, "a review with nothing in it must not be given a card");
});

test("the two chip groups wear the app's own colours and clear AA in both themes", () => {
  for (const theme of ["dark", "light"]) {
    const tokens = page.readExportTokens(theme);
    const psychology = page.chipStyle(tokens, "psychology");
    const mistake = page.chipStyle(tokens, "mistake");
    const none = page.chipStyle(tokens, "none");
    // The app's language: accent for a psychology state, red for an execution
    // mistake, the quiet ink for a declared "nothing to record".
    assert.deepEqual(psychology.border, mix(tokens.palette.surface, tokens.palette.accent, 0.55));
    assert.deepEqual(mistake.border, mix(tokens.palette.surface, tokens.palette.bad, 0.55));
    for (const [label, style] of [["psychology", psychology], ["mistake", mistake], ["none", none]]) {
      const ratio = page.contrastRatio(style.text, style.fill);
      assert.ok(ratio >= 4.5, `the ${theme} ${label} chip reads at ${ratio.toFixed(2)}:1, under AA`);
    }
    // The two groups are told apart by colour, not only by their label.
    assert.notDeepEqual(psychology.text, mistake.text, `the ${theme} groups share one ink`);
  }
});

/** `weight` of `toward` mixed into `from`: the painter's own mix, for the test. */
function mix(from, toward, weight) {
  return {
    r: Math.round(from.r + (toward.r - from.r) * weight),
    g: Math.round(from.g + (toward.g - from.g) * weight),
    b: Math.round(from.b + (toward.b - from.b) * weight),
  };
}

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

/* ------------------------------------------------------------ the print floor */

// The right column at 1440: 1376 of content, the live 38 % rail, a 12 px gap,
// and the panel's own 1 px border and 16 px padding either side.
const RIGHT_COLUMN = 1376 - 12 - 1376 * 0.38;
const PRINTS_INNER = RIGHT_COLUMN - 2 - 32;
const WIDE_SHAPE = 1440 / 810;
const PORTRAIT_SHAPE = 640 / 1000;
const ULTRA_SHAPE = 2160 / 810;
const PRINT_GAP = 10;

const near = (actual, expected, tolerance, label) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} is not ${expected} (±${tolerance})`);

const grid = (shapes, innerW = PRINTS_INNER) =>
  page.planPrintGrid(shapes.map((aspect, index) => ({ index, aspect })), innerW);

function assertAtFloor(cells, key) {
  for (const cell of cells) {
    assert.ok(cell.imageWidth >= page.PRINT_FLOOR.width, `${key}: print ${cell.index + 1} is ${cell.imageWidth} wide, below the floor`);
    assert.ok(cell.imageHeight >= page.PRINT_FLOOR.height, `${key}: print ${cell.index + 1} is ${cell.imageHeight} tall, below the floor`);
  }
}

test("the floor is the live stage's own smallest frame, 427 × 240", () => {
  // `.tj-td-shot-main` is min-height 240 and max-height 500; 427 is the width of
  // a 16:9 frame at that height. A print smaller than the smallest stage the app
  // itself shows is the size the export used to give a thumbnail, not a chart.
  assert.deepEqual(page.PRINT_FLOOR, { width: 427, height: 240 });
  near(page.PRINT_FLOOR.width, page.PRINT_FLOOR.height * 16 / 9, 1, "the floor's width is the stage's 16:9 width");
  // One print is the stage's own arithmetic: 16:9 at the column's width, never
  // under 240 and never over 500.
  near(page.printStageHeight(PRINTS_INNER), PRINTS_INNER * 9 / 16, 0.01, "the stage is 16:9 at the page's column");
  assert.equal(page.printStageHeight(1200), 500, "the stage's max-height in a wide column");
  assert.equal(page.printStageHeight(400), 240, "the stage's min-height in a narrow column");
});

test("one print is the full column, exactly as the live stage is", () => {
  const one = grid([WIDE_SHAPE]);
  assert.equal(one.columns, 1);
  assert.equal(one.cells.length, 1);
  const [cell] = one.cells;
  assert.equal(cell.x, 0);
  assert.equal(cell.y, 0);
  assert.equal(cell.width, PRINTS_INNER);
  near(cell.height, PRINTS_INNER * 9 / 16, 0.01, "the stage is 16:9 at the column's width");
  near(cell.imageWidth, PRINTS_INNER, 0.01, "the one print fills the stage's width");
  near(cell.imageHeight, cell.height, 0.01, "the one print keeps its own shape inside the stage");
  assert.ok(one.fits);
});

test("two prints that fit side by side share a row; at the page's width they do not", () => {
  // The rule is unchanged: as many prints side by side as still leave each at
  // the readable floor. In a column wide enough for two that is half each...
  const roomy = grid([WIDE_SHAPE, WIDE_SHAPE], 1000);
  assert.equal(roomy.columns, 2);
  const cellW = (1000 - PRINT_GAP) / 2;
  for (const cell of roomy.cells) {
    near(cell.width, cellW, 0.01, "half the column");
    near(cell.height, cellW / WIDE_SHAPE, 0.01, "the frame keeps 16:9");
    assert.equal(cell.y, 0, "the two prints share one row");
  }
  assert.ok(roomy.cells[1].x > roomy.cells[0].x, "the second print is beside the first");
  assertAtFloor(roomy.cells, "two wide, roomy");
  assert.ok(roomy.fits);

  // ...and at the page's own column it is not: half is 398 px, under the 427
  // floor, so the pair stacks at the column's full width instead of being
  // drawn too small to read.
  const pageColumn = grid([WIDE_SHAPE, WIDE_SHAPE]);
  assert.equal(pageColumn.columns, 1);
  assert.equal(pageColumn.cells.length, 2);
  assert.ok((PRINTS_INNER - PRINT_GAP) / 2 < page.PRINT_FLOOR.width, "half the column is above the floor — the fixture no longer tests the rule");
  for (const cell of pageColumn.cells) assert.equal(cell.width, PRINTS_INNER);
  assert.ok(pageColumn.cells[1].y > pageColumn.cells[0].y, "the second print sits under the first");
  assertAtFloor(pageColumn.cells, "two stacked");
  assert.ok(pageColumn.fits);
});

test("a chart that cannot reach the floor beside another gets its own row", () => {
  // An 8:3 chart at half the column is 151 px tall — far under the floor — so
  // the pair stacks instead of one of them becoming a strip nobody can read.
  const two = grid([ULTRA_SHAPE, WIDE_SHAPE], 1000);
  assert.equal(two.columns, 1);
  assert.equal(two.cells.length, 2);
  const [ultra, wide] = two.cells;
  assert.equal(ultra.width, 1000);
  near(ultra.height, 1000 / ULTRA_SHAPE, 0.01, "the ultra-wide fills the column");
  assert.ok(wide.y > ultra.y, "the second print sits under the first");
  assertAtFloor(two.cells, "two stacked, roomy");
  assert.ok(two.fits);
});

test("three prints are one per row at the page's column, every cell at the floor", () => {
  const three = grid([WIDE_SHAPE, PORTRAIT_SHAPE, ULTRA_SHAPE]);
  assert.equal(three.cells.length, 3);
  assert.equal(three.columns, 1);
  assert.equal(new Set(three.cells.map((cell) => cell.y)).size, 3, "three prints are three rows");
  // Every stage hugs its own chart, as the live stage does once it takes the
  // image's aspect ratio.
  const shapes = [WIDE_SHAPE, PORTRAIT_SHAPE, ULTRA_SHAPE];
  for (const [index, cell] of three.cells.entries()) {
    assert.equal(cell.width, PRINTS_INNER);
    near(cell.height, cell.width / shapes[index], 0.01, "the stage hugs its chart");
  }
  assertAtFloor(three.cells, "three");
  assert.ok(three.fits);
});

test("four and six prints grow the page by a row rather than shrinking a chart", () => {
  const four = grid(Array(4).fill(WIDE_SHAPE));
  assert.equal(four.columns, 1);
  assert.equal(new Set(four.cells.map((cell) => cell.y)).size, 4, "four prints are four rows");
  assertAtFloor(four.cells, "four wide");

  const six = grid(Array(6).fill(WIDE_SHAPE));
  assert.equal(new Set(six.cells.map((cell) => cell.y)).size, 6, "six prints are six rows");
  assert.ok(six.height > four.height, "a print was squeezed instead of the column growing");
  assertAtFloor(six.cells, "six wide");
});

test("eight-to-three strips are one per row, and a shorter chart makes a shorter row", () => {
  const ultra = grid(Array(4).fill(ULTRA_SHAPE));
  assert.equal(ultra.columns, 1);
  assert.equal(new Set(ultra.cells.map((cell) => cell.y)).size, 4);
  assertAtFloor(ultra.cells, "four ultra-wide");
  const wide = grid(Array(4).fill(WIDE_SHAPE));
  assert.ok(ultra.height < wide.height, "the strips did not make the shorter column");
});

test("prints alone take the page width, so more of them fit in a row", () => {
  const alone = grid(Array(4).fill(WIDE_SHAPE), 1376 - 2 - 32);
  // Three across at 1342 px leaves each 440, above the floor; the fourth takes
  // the second row rather than all four going five hundred px under it.
  assert.equal(alone.columns, 3);
  assertAtFloor(alone.cells, "four alone");
  assert.equal(new Set(alone.cells.map((cell) => cell.y)).size, 2);
});

test("a trade with no result says so with the product's dash, never a zero", () => {
  const out = content({ pnl: undefined, pnlPoints: undefined, rating: undefined });
  assert.equal(out.figures.find((figure) => figure.label === "Net P&L").value, "—");
  assert.equal(out.figures.find((figure) => figure.label === "Net P&L").tone, "neutral");
  assert.ok(!out.rows.some((row) => row.label === "Gross P&L"));
  assert.equal(out.review.rating, 0);
});
