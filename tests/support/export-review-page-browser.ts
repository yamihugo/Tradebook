import { renderReviewPage, chipStyle, EXPORT_PIXELS_PER_CSS, PRINT_FLOOR, REVIEW_PAGE_LAYOUT, REVIEW_PAGE_PADDING, REVIEW_PAGE_WIDTH, type ExportPrintCell, type ExportReviewOptions, type ExportReviewResult } from "../../src/lib/exportReviewPage";
import { contrastRatio, cssColor, readExportTokens } from "../../src/lib/exportContent";
import { brokenPrintSet, fillsTrade, samplePrintSet, sampleTwoPrints, PRINT_SETS, BASE_TRADE, CHART_URLS, WIDE, type PrintSample } from "./export-page-fixtures";
import { mountTradeDetail } from "./notes-pictures-browser";
import type { Trade } from "../../src/types";

/**
 * The wide review page, painted by the production renderer under real Chromium.
 *
 * Every case paints the real page with the repo's `styles.css` loaded, records
 * every string and every image the painter actually drew, and then checks the
 * things a picture can lie about: a word past the page, a dollar figure on a
 * masked page, a chart stretched out of shape, a review whose last sentence was
 * cut, a column that narrowed when a section was switched off.
 *
 * The same file also mounts the real Trade Detail view at a 1920 px pane and
 * returns its computed box and type values, so the test can compare the
 * painted page with the live page instead of trusting a constant.
 */

interface PaintedText {
  text: string;
  x: number;
  y: number;
  size: number;
  align: string;
  width: number;
}

interface PaintedImage {
  sourceRatio: number;
  drawnRatio: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

const capture: { texts: PaintedText[]; images: PaintedImage[] } = { texts: [], images: [] };

const originalFillText = CanvasRenderingContext2D.prototype.fillText;
CanvasRenderingContext2D.prototype.fillText = function (text: string, x: number, y: number, maxWidth?: number) {
  const size = parseFloat(/([\d.]+)px/.exec(this.font)?.[1] ?? "0");
  capture.texts.push({
    text: String(text),
    x,
    y,
    size,
    align: String(this.textAlign),
    width: this.measureText(String(text)).width,
  });
  return maxWidth === undefined ? originalFillText.call(this, text, x, y) : originalFillText.call(this, text, x, y, maxWidth);
};

const originalDrawImage = CanvasRenderingContext2D.prototype.drawImage;
CanvasRenderingContext2D.prototype.drawImage = function (...args: unknown[]) {
  const source = args[0];
  // A print is drawn from its own pixel grid: source rect, then the box on the
  // page. Record the box, and the ratio the file was drawn at.
  if (source instanceof HTMLImageElement && (args.length === 5 || args.length === 9)) {
    const values = args as unknown as number[];
    const [w, h] = args.length === 9 ? [values[7], values[8]] : [values[3], values[4]];
    capture.images.push({
      sourceRatio: source.naturalWidth / source.naturalHeight,
      drawnRatio: w / h,
      x: args.length === 9 ? values[5] : values[1],
      y: args.length === 9 ? values[6] : values[2],
      w,
      h,
    });
  }
  return (originalDrawImage as (...values: unknown[]) => void).apply(this, args);
};

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

export interface PictureCase {
  key: string;
  theme: "dark" | "light";
  prints: number;
  drawnPrints: number;
  printIndices: number[] | null;
  primaryPrint: number;
  includePrints: boolean;
  includeReview: boolean;
  includeExecution: boolean;
  includeExecutions: boolean;
  includeMoney: boolean;
  /** The live frame, in CSS px — the live page at 1440. */
  width: number;
  height: number;
  /** The saved picture, in export px: the frame × 8/3, the one quality. */
  pixels: { width: number; height: number };
  /** Width ÷ height of the frame, and of the picture: the page's proportions. */
  ratio: number;
  canvasWidth: number;
  canvasHeight: number;
  sections: string[];
  type: Record<string, number>;
  cards: Array<{ label: string; x: number; y: number; width: number; height: number }>;
  /** Each print's stage on the page, and the size its image was drawn at, at 1x. */
  printStages: ExportPrintCell[];
  text: string[];
  /** Every string with where it was painted, so a slot can be told from another. */
  placedText: PaintedText[];
  images: PaintedImage[];
  background: string;
  /**
   * The device rows the first card's top border covers, sampled at its middle.
   *
   * A 1 px border painted on thirds of a pixel spreads over four rows in two
   * greys; on the picture's own grid it is exactly three rows of one colour,
   * with the page above it and the card's own surface below.
   */
  edge: { rows: string[]; above: string; below: string };
  png: string;
  /** What the save buttons would get from this canvas. */
  formats: { png: number; jpg: number; jpgType: string };
  warnings: string[];
}

const BASE_OPTIONS: ExportReviewOptions = {
  theme: "dark",
  includeMoney: true,
  includePrints: true,
  includeReview: true,
  includeExecution: true,
  includeExecutions: true,
  primaryPrint: 0,
  dateFormat: "D MMM YYYY",
};

function pixel(page: HTMLCanvasElement, x: number, y: number): string {
  const ctx = page.getContext("2d");
  if (!ctx) return "";
  const data = ctx.getImageData(x, y, 1, 1).data;
  return `rgb(${data[0]}, ${data[1]}, ${data[2]})`;
}

/**
 * The rows a card's top border actually inks, read off the painted pixels.
 *
 * The card's box is known in frame coordinates; the rows between the page above
 * it and its own surface below are the border. Every row in between that is
 * neither is ink, and a crisp 1 px border is a run of equal rows, not a gradient.
 */
function borderRows(page: HTMLCanvasElement, box: { x: number; y: number; width: number }): { rows: string[]; above: string; below: string } {
  const x = Math.round((box.x + box.width / 2) * EXPORT_PIXELS_PER_CSS);
  const top = Math.round(box.y * EXPORT_PIXELS_PER_CSS);
  const above = pixel(page, x, top - 8);
  const below = pixel(page, x, top + 10);
  const rows: string[] = [];
  for (let offset = -8; offset <= 10; offset += 1) {
    const colour = pixel(page, x, top + offset);
    if (colour !== above && colour !== below) rows.push(colour);
  }
  return { rows, above, below };
}

async function paint(key: string, settings: Partial<ExportReviewOptions>, trade: Trade, resolve: (index: number) => string | null): Promise<PictureCase> {
  const options: ExportReviewOptions = { ...BASE_OPTIONS, ...settings };
  capture.texts.length = 0;
  capture.images.length = 0;
  const result: ExportReviewResult = await renderReviewPage(trade, options, "America/New_York", resolve);
  const texts = [...capture.texts];
  const images = [...capture.images];
  const canvas = result.canvas;

  assert(canvas.width === Math.round(result.width * result.pixelRatio), `${key}: canvas width is not the frame × the export scale`);
  assert(canvas.height === Math.ceil(result.height * result.pixelRatio), `${key}: canvas height is not the frame × the export scale`);
  assert(result.width === REVIEW_PAGE_WIDTH, `${key}: the page must be the live frame's width`);
  assert(result.pixelRatio === EXPORT_PIXELS_PER_CSS, `${key}: the picture is not painted at 8/3`);
  assert(canvas.width >= 2880, `${key}: the saved picture is only ${canvas.width} px wide`);

  const left = REVIEW_PAGE_PADDING.left - 1;
  const right = result.width - REVIEW_PAGE_PADDING.right + 1;
  const bottom = result.height - 1;
  for (const painted of texts) {
    const start = painted.align === "right" ? painted.x - painted.width : painted.align === "center" ? painted.x - painted.width / 2 : painted.x;
    assert(start >= left, `${key}: "${painted.text}" starts left of the page (${start.toFixed(1)})`);
    assert(start + painted.width <= right, `${key}: "${painted.text}" runs past the right edge (${(start + painted.width).toFixed(1)})`);
    assert(painted.y >= 0, `${key}: "${painted.text}" sits above the page`);
    assert(painted.y + painted.size <= bottom + 2, `${key}: "${painted.text}" sits below the page (${(painted.y + painted.size).toFixed(1)} > ${bottom})`);
  }
  for (const painted of images) {
    assert(Math.abs(painted.sourceRatio - painted.drawnRatio) < 0.0001, `${key}: a print was stretched or cropped`);
    assert(painted.w > 0 && painted.h > 0, `${key}: a print was drawn at no size`);
  }

  const joined = texts.map((painted) => painted.text).join(" ");
  assert(!texts.some((painted) => painted.text.endsWith("\u2026")), `${key}: text was shortened with an ellipsis`);
  if (options.includeMoney) {
    assert(/\$\d/.test(joined), `${key}: money is included but no dollar figure was drawn`);
  } else {
    assert(!/[$€£¥]\s?\d/.test(joined), `${key}: money leaked into a masked page: ${joined}`);
    assert(joined.includes("\u2022\u2022\u2022\u2022"), `${key}: a masked page shows no mask at all`);
  }

  const pngBlob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  const jpgBlob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));

  return {
    key,
    theme: options.theme,
    prints: trade.screenshots?.length ?? 0,
    drawnPrints: images.length,
    printIndices: options.printIndices ?? null,
    primaryPrint: options.primaryPrint,
    includePrints: options.includePrints,
    includeReview: options.includeReview,
    includeExecution: options.includeExecution,
    includeExecutions: options.includeExecutions,
    includeMoney: options.includeMoney,
    width: result.width,
    height: result.height,
    pixels: { width: canvas.width, height: canvas.height },
    ratio: result.width / result.height,
    canvasWidth: canvas.width,
    canvasHeight: canvas.height,
    sections: result.sections,
    type: result.type as unknown as Record<string, number>,
    cards: result.layout.cards,
    printStages: result.layout.prints,
    text: texts.map((painted) => painted.text),
    placedText: texts,
    images,
    background: pixel(canvas, 2, 2),
    edge: result.layout.cards.length ? borderRows(canvas, result.layout.cards[0]) : { rows: [], above: "", below: "" },
    png: canvas.toDataURL("image/png"),
    formats: { png: pngBlob?.size ?? 0, jpg: jpgBlob?.size ?? 0, jpgType: jpgBlob?.type ?? "" },
    warnings: result.warnings,
  };
}

/* --------------------------------------------------------------- the cases */

/** 400 words in "What happened", with a unique last word. */
function longReview(): string {
  const words = [
    "price", "reclaimed", "the", "range", "after", "a", "patient", "wait", "for", "confirmation",
    "buyers", "returned", "at", "prior", "high", "while", "volume", "stayed", "thin", "into",
    "the", "first", "push", "then", "stalled", "and", "I", "held", "risk", "defined",
  ];
  return `${Array.from({ length: 400 }, (_, index) => words[index % words.length]).join(" ")} FINAL_WORD_OF_THE_LONG_REVIEW.`;
}

export async function runReviewPageCases(): Promise<{ cases: PictureCase[]; live: unknown; layout: unknown; frame: unknown; floor: unknown; printBox: unknown; chips: unknown }> {
  const cases: PictureCase[] = [];
  const one = samplePrintSet("one");
  const three = samplePrintSet("three");

  // The trade the page's proportions were asked for: MES, 29 Oct 2026, two
  // prints. It is painted first, and the live view mounts the same trade.
  const sample = sampleTwoPrints();
  cases.push(await paint("wide-sample-two-prints", {}, sample.trade, sample.resolve));

  // The four states the release card asks for: one and three prints, both themes.
  for (const theme of ["dark", "light"] as const) {
    cases.push(await paint(`wide-one-${theme}`, { theme }, one.trade, one.resolve));
    cases.push(await paint(`wide-three-${theme}`, { theme }, three.trade, three.resolve));
  }

  // The include switches, one at a time, then all of them off.
  cases.push(await paint("wide-no-prints", { includePrints: false }, three.trade, three.resolve));
  cases.push(await paint("wide-no-review", { includeReview: false }, three.trade, three.resolve));
  cases.push(await paint("wide-no-execution", { includeExecution: false }, three.trade, three.resolve));
  cases.push(await paint("wide-no-executions", { includeExecutions: false }, three.trade, three.resolve));
  cases.push(await paint("wide-nothing", { includePrints: false, includeReview: false, includeExecution: false, includeExecutions: false }, three.trade, three.resolve));
  cases.push(await paint("wide-prints-only", { includeReview: false, includeExecution: false, includeExecutions: false }, three.trade, three.resolve));

  // The print list: one chosen of three, none of three, two with the second as
  // the lead, and one print whose file is missing — once as a thumbnail and
  // once as the lead, because both slots must keep their place and say so.
  cases.push(await paint("wide-print-one-of-three", { printIndices: [1] }, three.trade, three.resolve));
  cases.push(await paint("wide-print-none", { printIndices: [] }, three.trade, three.resolve));
  cases.push(await paint("wide-print-two-second-lead", { printIndices: [0, 2], primaryPrint: 2 }, three.trade, three.resolve));
  const brokenThumb = brokenPrintSet(1);
  cases.push(await paint("wide-print-missing-thumb", {}, brokenThumb.trade, brokenThumb.resolve));
  cases.push(await paint("wide-print-missing-lead", { primaryPrint: 1 }, brokenThumb.trade, brokenThumb.resolve));

  // The fill ledger: one fill is one row, eight fills are eight rows, and the
  // page grows instead of shrinking the type.
  cases.push(await paint("wide-one-fill", {}, fillsTrade("one"), () => null));
  cases.push(await paint("wide-eight-fills", {}, fillsTrade("eight"), () => null));

  // A masked page and an explicitly included one.
  cases.push(await paint("wide-masked", { includeMoney: false }, three.trade, three.resolve));

  // A different chosen print: the portrait chart becomes the large one.
  cases.push(await paint("wide-chosen-second", { primaryPrint: 1 }, three.trade, three.resolve));

  // 400 words in What happened: the page must grow, not clip. The trade has no
  // prints, so the review is the tallest thing on the page and the growth is
  // the page's own rather than a print's.
  const longTrade: Trade = { ...fillsTrade("one"), review_what_happened: longReview() };
  cases.push(await paint("wide-long-review", {}, longTrade, () => null));

  // ---- The column divides itself between the prints ----
  // One print is the live stage; two of a shape share the column; three, four
  // and six grow it; four 8:3 strips cannot pair above the floor and stack.
  const oneWide = samplePrintSet("wide");
  cases.push(await paint("wide-print-one-wide", {}, oneWide.trade, oneWide.resolve));
  const sets: Array<[string, PrintSample]> = [
    ["wide-print-two-wide", PRINT_SETS.twoWide()],
    ["wide-print-two-portrait", PRINT_SETS.twoPortrait()],
    ["wide-print-four", PRINT_SETS.fourWide()],
    ["wide-print-six", PRINT_SETS.sixWide()],
    ["wide-print-four-ultra", PRINT_SETS.fourUltra()],
  ];
  for (const [key, set] of sets) cases.push(await paint(key, {}, set.trade, set.resolve));

  return { cases, live: readLiveMetrics(), layout: REVIEW_PAGE_LAYOUT, frame: { width: REVIEW_PAGE_WIDTH, pixels: Math.round(REVIEW_PAGE_WIDTH * EXPORT_PIXELS_PER_CSS), scale: EXPORT_PIXELS_PER_CSS, padding: REVIEW_PAGE_PADDING }, floor: PRINT_FLOOR, printBox: REVIEW_PAGE_LAYOUT.print, chips: readChipStyles() };
}

/**
 * Every chip colour the page paints, in both themes, with the contrast it lands
 * on. The live theme is read from the cascade; the other is the app's
 * documented value for it.
 */
function readChipStyles(): unknown {
  const out: Record<string, unknown> = {};
  for (const theme of ["dark", "light"] as const) {
    const tokens = readExportTokens(theme);
    const chips = (["psychology", "mistake", "none"] as const).map((kind) => {
      const style = chipStyle(tokens, kind);
      return {
        kind,
        fill: cssColor(style.fill),
        border: cssColor(style.border),
        text: cssColor(style.text),
        contrast: Math.round(contrastRatio(style.text, style.fill) * 100) / 100,
      };
    });
    out[theme] = {
      accent: cssColor(tokens.palette.accent),
      bad: cssColor(tokens.palette.bad),
      chips,
    };
  }
  return out;
}

/* ----------------------------------------------------------- the live page */

/**
 * Trade Detail mounted at the export's own frame width, carrying the same trade
 * and the same two prints: the box, the type and the page's own proportions.
 *
 * `natural` is the same page with the columns row's viewport floor removed —
 * `min-height: calc(100vh - 260px)` — so the number is the content's own rather
 * than the size of the window the harness happens to run in. The picture has no
 * window, so it may not be shorter than the content nor taller than the live
 * page in a normal one; both bounds are returned and the test checks it lands
 * between them.
 */
function readLiveMetrics(): unknown {
  const sample = sampleTwoPrints();
  const prints = (sample.trade.screenshots ?? []).map((shot: { file: string }) => ({ file: shot.file, url: CHART_URLS[WIDE] }));
  const mounted = mountTradeDetail({
    fixture: "privacy",
    privacy: false,
    rail: false,
    width: REVIEW_PAGE_WIDTH,
    height: 900,
    trade: sample.trade,
    prints,
  });
  const root: HTMLElement = mounted.view.contentEl;
  const body = root.querySelector<HTMLElement>(".tj-td-body");
  const cols = root.querySelector<HTMLElement>(".tj-td-cols");
  const left = root.querySelector<HTMLElement>(".tj-td-left");
  const right = root.querySelector<HTMLElement>(".tj-td-right");
  const hero = root.querySelector<HTMLElement>(".tj-td-hero");
  const execs = root.querySelector<HTMLElement>(".tj-td-execs");
  const panel = [...root.querySelectorAll<HTMLElement>(".tj-td-panel")]
    .find((candidate) => (candidate.querySelector(".tj-td-panel-title")?.textContent ?? "").trim() === "Execution & Risk");
  assert(body && cols && left && right && hero && execs && panel, "the live Trade Detail page did not mount");

  const font = (selector: string): number => {
    const node = root.querySelector<HTMLElement>(selector);
    return node ? parseFloat(getComputedStyle(node).fontSize) : 0;
  };
  const gap = (node: HTMLElement): number => parseFloat(getComputedStyle(node).gap || "0");
  const columns = getComputedStyle(cols).gridTemplateColumns.split(" ").map((value) => parseFloat(value)).filter((value) => Number.isFinite(value));
  const box = (node: HTMLElement) => {
    const rect = node.getBoundingClientRect();
    return { x: Math.round(rect.left * 100) / 100, y: Math.round(rect.top * 100) / 100, width: Math.round(rect.width * 100) / 100, height: Math.round(rect.height * 100) / 100 };
  };
  const heroStyle = getComputedStyle(hero);
  const panelStyle = getComputedStyle(panel);
  const workspace = root.querySelector<HTMLElement>(".tj-td-review-workspace");
  const printsPanel = root.querySelector<HTMLElement>(".tj-td-right .tj-td-panel");
  assert(workspace && printsPanel, "the live review workspace or prints panel did not mount");
  const workspaceStyle = getComputedStyle(workspace);
  const printsStyle = getComputedStyle(printsPanel);
  const chips = [...root.querySelectorAll<HTMLElement>(".tj-td-tagchip")].map((chip) => {
    const style = getComputedStyle(chip);
    return {
      text: (chip.textContent ?? "").trim(),
      mistake: chip.classList.contains("is-mistake"),
      color: style.color,
      border: style.borderTopColor,
    };
  });

  // The page's own shape: hero top to the Executions card's foot, across the
  // content width — with the window's floor, and with it removed.
  const page = () => {
    const heroBox = box(hero);
    const execsBox = box(execs);
    return {
      width: box(body).width,
      height: Math.round((execsBox.y + execsBox.height - heroBox.y) * 100) / 100,
    };
  };
  const withFloor = page();
  cols.style.minHeight = "0";
  const natural = page();
  const executions = box(execs);

  const live = {
    pane: mounted.page,
    bodyWidth: box(body).width,
    columns,
    columnGap: parseFloat(getComputedStyle(cols).columnGap),
    leftGap: gap(left),
    rightGap: gap(right),
    hero: {
      padding: [heroStyle.paddingTop, heroStyle.paddingRight, heroStyle.paddingBottom, heroStyle.paddingLeft].map((value) => parseFloat(value)),
      radius: parseFloat(heroStyle.borderTopLeftRadius),
      gap: parseFloat(heroStyle.gap),
    },
    card: {
      padding: [panelStyle.paddingTop, panelStyle.paddingRight, panelStyle.paddingBottom, panelStyle.paddingLeft].map((value) => parseFloat(value)),
      // A panel inside the review workspace carries no frame of its own.
      radius: parseFloat(panelStyle.borderTopLeftRadius),
    },
    workspace: {
      radius: parseFloat(workspaceStyle.borderTopLeftRadius),
      width: box(workspace).width,
    },
    prints: {
      padding: [printsStyle.paddingTop, printsStyle.paddingRight, printsStyle.paddingBottom, printsStyle.paddingLeft].map((value) => parseFloat(value)),
      radius: parseFloat(printsStyle.borderTopLeftRadius),
    },
    // The Executions card is the page's last section, on the page's own axis,
    // under both columns — the placement the picture copies.
    executions,
    // The gap between the columns row and that card, in the live page's own box.
    sectionGap: Math.round((executions.y - (box(cols).y + box(cols).height)) * 100) / 100,
    content: withFloor,
    natural,
    chips,
    fonts: {
      heroTitle: font(".tj-td-hero-title"),
      heroKey: font(".tj-td-hero-k"),
      heroValue: font(".tj-td-hero-v"),
      pointsKey: font(".tj-td-hero-points .tj-td-hero-k"),
      pointsValue: font(".tj-td-hero-points .tj-td-hero-v"),
      panelTitle: font(".tj-td-panel-title"),
      flipKey: font(".tj-td-flip-key"),
      flipValue: font(".tj-td-flip-val"),
      reviewLabel: font(".tj-td-review-prompts .tj-td-field-label"),
      reviewText: font(".tj-td-rich-editor"),
      tagChip: font(".tj-td-tagchip"),
    },
  };
  document.body.replaceChildren();
  return live;
}
