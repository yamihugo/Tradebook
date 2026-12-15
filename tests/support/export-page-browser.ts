import { renderExportPage, PAGE_FRAMES, type ExportPageOptions, type ExportPageResult } from "../../src/lib/exportPage";
import { samplePrintSet } from "./export-page-fixtures";

/**
 * The four pictures the release card asks for, plus the guards that make them
 * honest.
 *
 * Each case paints the real page from the real renderer into a canvas, records
 * every string and every image the painter actually drew, and then checks the
 * things a picture can lie about: a word past the margin, a dollar figure when
 * the page says money is hidden, a chart stretched out of shape. The capture
 * script writes a file only when these guards pass, so a picture that ships has
 * been measured, not merely produced.
 */

interface PaintedText {
  text: string;
  x: number;
  y: number;
  size: number;
  color: string;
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

interface Capture {
  texts: PaintedText[];
  images: PaintedImage[];
}

const capture: Capture = { texts: [], images: [] };

const originalFillText = CanvasRenderingContext2D.prototype.fillText;
CanvasRenderingContext2D.prototype.fillText = function (text: string, x: number, y: number, maxWidth?: number) {
  const size = parseFloat(/([\d.]+)px/.exec(this.font)?.[1] ?? "0");
  capture.texts.push({
    text: String(text),
    x,
    y,
    size,
    color: String(this.fillStyle),
    align: String(this.textAlign),
    width: this.measureText(String(text)).width,
  });
  return maxWidth === undefined ? originalFillText.call(this, text, x, y) : originalFillText.call(this, text, x, y, maxWidth);
};

const originalDrawImage = CanvasRenderingContext2D.prototype.drawImage;
CanvasRenderingContext2D.prototype.drawImage = function (...args: unknown[]) {
  const source = args[0];
  if (source instanceof HTMLImageElement && args.length === 5) {
    const values = args as unknown as [HTMLImageElement, number, number, number, number];
    capture.images.push({
      sourceRatio: source.naturalWidth / source.naturalHeight,
      drawnRatio: values[3] / values[4],
      x: values[1],
      y: values[2],
      w: values[3],
      h: values[4],
    });
  }
  return (originalDrawImage as (...values: unknown[]) => void).apply(this, args);
};

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

export interface PagePicture {
  width: number;
  height: number;
  png: string;
}

export interface PageCase {
  key: string;
  size: "story" | "a4";
  theme: "dark" | "light";
  includeMoney: boolean;
  pages: PagePicture[];
  /** Both sheets of a two-sheet export, side by side, for the preview file. */
  spreadPng: string | null;
  breakAt: string | null;
  sheets: Array<Array<{ label: string; y: number; height: number }>>;
  warnings: string[];
  text: string[];
}

/** Two sheets as one picture: a spread, with the gap the printer would leave. */
function spreadOf(pages: HTMLCanvasElement[]): string | null {
  if (pages.length < 2) return null;
  const gap = 40;
  const canvas = document.createElement("canvas");
  canvas.width = pages.reduce((width, page) => width + page.width, 0) + gap * (pages.length - 1);
  canvas.height = Math.max(...pages.map((page) => page.height));
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = "#6b6b6b";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  let left = 0;
  for (const page of pages) {
    ctx.drawImage(page, left, 0);
    left += page.width + gap;
  }
  return canvas.toDataURL("image/png");
}

/** One exported page: its pixels, and the proof that it holds together. */
async function paint(key: string, kind: "one" | "three", settings: {
  size: "story" | "a4";
  theme: "dark" | "light";
  includeMoney: boolean;
}): Promise<PageCase> {
  const sample = samplePrintSet(kind);
  const options: ExportPageOptions = {
    size: settings.size,
    theme: settings.theme,
    includeMoney: settings.includeMoney,
    primaryPrint: 0,
    dateFormat: "D MMM YYYY",
    exportedAt: new Date(2026, 11, 15),
  };
  capture.texts.length = 0;
  capture.images.length = 0;
  const result: ExportPageResult = await renderExportPage(sample.trade, options, "America/New_York", sample.resolve);
  const frame = PAGE_FRAMES[settings.size];
  const texts = [...capture.texts];
  const images = [...capture.images];

  assert(result.pages.length > 0, `${key}: no page was painted`);
  for (const page of result.pages) {
    assert(page.width === frame.width, `${key}: page width ${page.width} is not ${frame.width}`);
    assert(page.height >= frame.minHeight, `${key}: page height ${page.height} is below the ${frame.minHeight} floor`);
    if (settings.size === "a4") assert(page.height === frame.minHeight, `${key}: an A4 sheet must be A4 (${page.height})`);
  }
  const lowest = Math.max(...result.pages.map((page) => page.height)) - frame.margin;

  // Nothing painted past the sheet's own margins.
  for (const painted of texts) {
    const left = painted.align === "right" ? painted.x - painted.width : painted.align === "center" ? painted.x - painted.width / 2 : painted.x;
    const right = left + painted.width;
    assert(left >= frame.margin - 1, `${key}: "${painted.text}" starts left of the margin (${left.toFixed(1)})`);
    assert(right <= frame.width - frame.margin + 1, `${key}: "${painted.text}" runs past the right margin (${right.toFixed(1)})`);
    assert(painted.y + painted.size <= lowest + 1, `${key}: "${painted.text}" sits below the page (${(painted.y + painted.size).toFixed(1)} > ${lowest})`);
  }
  for (const painted of images) {
    assert(Math.abs(painted.sourceRatio - painted.drawnRatio) < 0.0001, `${key}: a print was stretched or cropped`);
    assert(painted.w > 0 && painted.h > 0, `${key}: a print was drawn at no size`);
  }

  const text = texts.map((painted) => painted.text);
  const joined = text.join(" ");
  if (settings.includeMoney) {
    assert(/\$\d/.test(joined), `${key}: the page claims money is included but shows no figure`);
  } else {
    assert(!/[$€£¥]\s?[\d]/.test(joined), `${key}: money leaked into a masked page: ${joined}`);
    assert(joined.includes("\u2022\u2022\u2022\u2022"), `${key}: a masked page shows no mask at all`);
  }
  // The review's last words have to be on the page: wrapping is not truncation.
  assert(joined.includes("wick."), `${key}: the review's last sentence is missing`);
  assert(joined.includes("Pullback continuation"), `${key}: the strategy is missing`);
  assert(!text.some((value) => value.endsWith("\u2026")), `${key}: text was shortened with an ellipsis`);
  if (settings.size === "a4") {
    assert(result.pages.length >= 2, `${key}: this fixture should need a second A4 sheet`);
    assert(result.breakAt && result.breakAt.length > 0, `${key}: a two-sheet page must say where it broke`);
  }

  return {
    key,
    size: settings.size,
    theme: settings.theme,
    includeMoney: settings.includeMoney,
    pages: result.pages.map((page) => ({ width: page.width, height: page.height, png: page.toDataURL("image/png") })),
    spreadPng: spreadOf(result.pages),
    breakAt: result.breakAt,
    sheets: result.sheets,
    warnings: result.warnings,
    text,
  };
}

/** The four pictures the release card asks for, plus one masked page and one sparse page. */
export async function runExportPageCases(): Promise<{ cases: PageCase[] }> {
  const cases: PageCase[] = [
    await paint("story-one", "one", { size: "story", theme: "dark", includeMoney: true }),
    await paint("story-three", "three", { size: "story", theme: "dark", includeMoney: true }),
    await paint("a4-one", "one", { size: "a4", theme: "light", includeMoney: true }),
    await paint("a4-three", "three", { size: "a4", theme: "light", includeMoney: true }),
    await paint("story-masked", "three", { size: "story", theme: "dark", includeMoney: false }),
    await paintSparse(),
  ];
  return { cases };
}

/**
 * A trade with nothing written and one print: the page the 1920 floor exists
 * for. Nothing is padded to fill it and nothing is cut to fit — it simply comes
 * out at the floor.
 */
async function paintSparse(): Promise<PageCase> {
  const sample = samplePrintSet("wide");
  const trade = {
    ...sample.trade,
    rating: undefined,
    psychology_tags: [],
    mistake_tags: [],
    psychologyAcknowledged: false,
    mistakesAcknowledged: false,
    review_what_happened: "",
    review_repeat_change: "",
  };
  capture.texts.length = 0;
  capture.images.length = 0;
  const result = await renderExportPage(trade, {
    size: "story",
    theme: "dark",
    includeMoney: true,
    primaryPrint: 0,
    dateFormat: "D MMM YYYY",
    exportedAt: new Date(2026, 11, 15),
  }, "America/New_York", sample.resolve);
  const page = result.pages[0];
  assert(page.height >= PAGE_FRAMES.story.minHeight, `a sparse story fell below its floor: ${page.height}`);
  assert(page.height <= PAGE_FRAMES.story.minHeight + 220, `a sparse story grew past its floor for no reason: ${page.height}`);
  assert(result.pages.length === 1, "a sparse story needs one sheet");
  assert(!result.sheets[0].some((atom) => atom.label === "the review"), "an empty review must not be given a card");
  return {
    key: "story-sparse",
    size: "story",
    theme: "dark",
    includeMoney: true,
    pages: result.pages.map((canvas) => ({ width: canvas.width, height: canvas.height, png: canvas.toDataURL("image/png") })),
    spreadPng: null,
    breakAt: result.breakAt,
    sheets: result.sheets,
    warnings: result.warnings,
    text: capture.texts.map((entry) => entry.text),
  };
}
