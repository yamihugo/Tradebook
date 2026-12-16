/**
 * The exported Trade Detail page — the one a trader reviews, on a page.
 *
 * The picture is the live page, not a summary card: the hero bar across the full
 * width, then two columns — Execution & Risk and the written review inside one
 * framed workspace on the left, the prints on the right — and then Executions as
 * its own card at the bottom, full width, exactly where the live page puts it.
 * The prints divide the column between them and each is drawn at the size its
 * own shape earns there, so two prints are two readable charts rather than one
 * chart and a thumbnail; when they cannot all stay readable, the page gets
 * taller instead.
 *
 * **The frame is the live page.** 1440 CSS px wide — the pane a laptop window
 * gives Trade Detail — so the app's own 38 % / 1 fr split lands on 523 · 841 and
 * every box below is its own value, not a guess. The picture is painted at 4/3
 * export px per CSS px: 1920 px across at 1x, 3840 at 2x, and a body line the
 * app draws at 12.5 px is 16.7 px in the picture. Opened and fitted to a
 * 1440–1512 px screen that reads at 12.5–13 px — the size it was reviewed at.
 * One base scale moves the whole page together, so no element is enlarged on its
 * own.
 *
 * The height is measured from the content and grows, because a review or a fill
 * ledger that does not fit must make a longer picture rather than a cropped one.
 * The columns row keeps the live page's own floor — the pane minus the app's
 * chrome — so a trade carrying one print still reads as a page instead of a
 * letterbox.
 *
 * Why a canvas and not the DOM: Obsidian gives a plugin no rasteriser, and a
 * new dependency is not allowed. So the page is measured and painted by hand —
 * but every number comes from the app it is copying:
 *
 * - **The same box.** The page's horizontal padding is the host's view padding
 *   plus the app's own main padding (12 + 20 = 32), so 1440 − 64 = 1376 px of
 *   content: exactly the width Trade Detail has in a 1440 px pane. The columns
 *   take the live grid's 38 % / 1 fr split with its 12 px gap; cards use the
 *   live 14 × 16 padding and 12 px radius; the hero uses its 10 × 14 padding.
 *   `REVIEW_PAGE_LAYOUT` names those values, and the browser test compares them
 *   with the live view's computed styles instead of trusting this comment.
 * - **The same ladder.** Type sizes and spacing are read from the app's own
 *   `--tj-fs-*` / `--tj-sp-*` tokens at render time (`readExportTokens`), and
 *   colour from the resolved theme. Nothing here invents a size or a colour.
 * - **The same words.** Content — figures, rows, rating, tags, prompts, the
 *   mask — comes from `exportPageContent`, the model every export shares.
 *
 * The include switches and the print list are a re-flow, not a hole: when the
 * review, the executions or the execution card is off its section disappears
 * and the column shortens; when the prints are off — or the trader leaves every
 * print out — the prints column closes and the review keeps its readable rail,
 * centred under the hero; when everything is off the hero stands alone on a
 * shorter page.
 */
import type { Trade } from "../types";
import {
  contrastRatio,
  cssColor,
  exportPageContent,
  mixColor,
  readExportTokens,
  type ExportBadge,
  type ExportChip,
  type ExportContent,
  type ExportExecution,
  type ExportReview,
  type ExportRow,
  type ExportTone,
  type PageTokens,
  type RGB,
  type TypeScale,
} from "./exportContent";
import { wrapCardText } from "./canvasText";
import { drawReviewText, measureReviewText, reviewTextHeight } from "./reviewRichText";

// The dialog and the tests both read the content model through this module, so
// the painter's public surface is one import: the page's words, its paint, and
// the two colour readings that decide whether that paint is legible.
export { contrastRatio, exportPageContent, readExportTokens } from "./exportContent";

export const REVIEW_PAGE_WIDTH = 1440;
/**
 * Export pixels per live CSS pixel.
 *
 * Four thirds, so the frame is exactly 1920 export px across at 1x — the size
 * the picture has always been saved at — while the page inside it is the live
 * page's 1440. Fitted to a 1440–1512 px screen, the picture reads at the size
 * the trade was reviewed at; it is never smaller than the pane it copied.
 */
export const PAGE_SCALE = 4 / 3;
/** The picture's own width at 1x, in export px: the frame at PAGE_SCALE. */
export const REVIEW_PAGE_PIXELS = Math.round(REVIEW_PAGE_WIDTH * PAGE_SCALE);
/**
 * One quality, and it is the good one.
 *
 * The page is painted at twice the frame's own pixels — 8/3 export px per live
 * CSS px, 3840 across — and there is nothing to choose: a saved picture is read
 * at whatever size the reader opens it, so the file carries the pixels for the
 * reading rather than the size of the dialog that made it. Type and rules are
 * painted *at* that scale, never drawn small and stretched up afterwards.
 */
export const EXPORT_SCALE = 2;
/** Export pixels per live CSS pixel of the frame: PAGE_SCALE × EXPORT_SCALE. */
export const EXPORT_PIXELS_PER_CSS = PAGE_SCALE * EXPORT_SCALE;
/**
 * The page's own padding: the host view's 12 px plus the app main's 20 px on
 * each side, so the exported content width is the live content width at 1440.
 */
export const REVIEW_PAGE_PADDING = { top: 28, right: 32, bottom: 32, left: 32 } as const;

/**
 * The live page's box, named once. The browser test reads these numbers back
 * against Trade Detail's computed styles at 1440; a change here without a change
 * there is the difference the test exists to catch.
 */
export const REVIEW_PAGE_LAYOUT = {
  /** `.tj-td-cols` gap. */
  columnGap: 12,
  /** `.tj-td-cols` first track: minmax(520px, 38%). At 1440 the share wins. */
  leftColumn: { ratio: 0.38, min: 520 },
  /** `.tj-td-hero`. */
  hero: { paddingX: 14, paddingY: 10, gap: 16, radius: 12, marginBottom: 12, groupGap: 10, metricsGap: 20 },
  /** `.tj-td-panel`. */
  card: { paddingX: 16, paddingY: 14, radius: 12, headGap: 8 },
  /** `.tj-td-review-workspace`: the left column's one frame around both sections. */
  workspace: { radius: 10 },
  /** `.tj-td-left` / `.tj-td-right`. */
  leftGap: 12,
  rightGap: 10,
  /**
   * `.tj-td-cols { min-height: calc(100vh - 260px) }` — the pane minus the app's
   * chrome — read at the 900 px window this page is calibrated for. On screen
   * the columns row fills the window rather than shrinking to a short card; the
   * picture keeps that floor, so a trade carrying one print still reads as a
   * page rather than a letterbox. Content beyond it grows the page.
   */
  rowMin: 640,
  /** The air between the columns row and the Executions card below it. */
  sectionGap: 16,
  /** `.tj-td-tagchip`: 3 × 9 padding, a 6 px radius, 6 px between chips. */
  chip: { paddingX: 9, paddingY: 3, radius: 6, gap: 6 },
  /** `.tj-td-two-col--equal`'s gap: Psychology and Execution / Mistakes side by side. */
  review: { groupGap: 14 },
  /**
   * A print's stage (`.tj-td-shot-main`: 16:9, 240–500 tall) and the 10 px the
   * live thumbnail grid and the right rail both put between prints.
   */
  print: { radius: 8, badgeRadius: 5, gap: 10, stageMin: 240, stageMax: 500 },
} as const;

export interface ExportReviewOptions {
  theme: "dark" | "light";
  /** Explicit permission to show dollars. Off is the product's mask. */
  includeMoney: boolean;
  includePrints: boolean;
  includeReview: boolean;
  includeExecution: boolean;
  /** The trade's own fill rows, under Execution & Risk and above the review. */
  includeExecutions: boolean;
  /**
   * Which print leads the column. It is the first stage on the page; every
   * print — it included — is drawn at the size its shape earns in the column,
   * so "main" is the reading order, not a promise that the others are small.
   */
  primaryPrint: number;
  /**
   * The prints the trader left on the page, by their index in the trade's own
   * list. Absent means all of them; an empty list is a page with no prints,
   * which re-flows exactly as the Prints switch being off.
   */
  printIndices?: number[];
  dateFormat?: string;
}

export interface ExportReviewPrint {
  index: number;
  /** `null` when the file is missing or unreadable: the slot still prints. */
  image: HTMLImageElement | null;
}

export interface ExportReviewBox {
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ExportReviewLayout {
  contentWidth: number;
  columnGap: number;
  /** The drawn surfaces: the review workspace (left) and the prints panel (right). */
  cards: ExportReviewBox[];
  /** Each print's stage on the page, and the size its image was drawn at, at 1x. */
  prints: ExportPrintCell[];
  hero: { x: number; y: number; width: number; height: number };
  /** The live box values the picture used, for the parity check. */
  box: { heroPaddingX: number; heroPaddingY: number; cardPaddingX: number; cardPaddingY: number; radius: number; workspaceRadius: number };
}

export interface ExportReviewResult {
  canvas: HTMLCanvasElement;
  /** CSS pixels — the layout frame, which is the live page at 1440. */
  width: number;
  height: number;
  /**
   * Export pixels per CSS pixel of that frame: 8/3. One number, because there
   * is one quality — `canvas.width` is this frame's width times it.
   */
  pixelRatio: number;
  layout: ExportReviewLayout;
  /** The resolved type ladder the painter used. */
  type: TypeScale;
  /** What sits on the page, top to bottom. */
  sections: string[];
  warnings: string[];
}

/* ------------------------------------------------------------------ helpers */

type Canvas2D = CanvasRenderingContext2D & { letterSpacing?: string };

/**
 * The picture's own pixel grid.
 *
 * The page is painted at 8/3 device px per CSS px, so a coordinate that is a
 * whole CSS number lands on thirds of a pixel. A rule centred there covers two
 * rows at 60% and 40% ink — the grey hairline a browser paints at 150% zoom —
 * and 10 px type starting on a third of a row leaves a soft cap. Every rule,
 * box edge and text origin is therefore placed on a whole device pixel: a 1 px
 * border stays one border, small type stays as dark as the app's, and the only
 * soft thing left on the page is what is genuinely soft — an enlarged print.
 */
const snapPixels = (value: number): number => Math.round(value * EXPORT_PIXELS_PER_CSS) / EXPORT_PIXELS_PER_CSS;

/** A 1 CSS px rule, grown to the whole number of device pixels it sits on. */
const RULE_PIXELS = Math.max(1, Math.round(EXPORT_PIXELS_PER_CSS));
const RULE_WIDTH = RULE_PIXELS / EXPORT_PIXELS_PER_CSS;

/**
 * A frame box whose 1 px stroke lands on whole device pixels.
 *
 * A stroke straddles its path, so the path is put half a device pixel along
 * when the rule is an odd number of pixels wide: the ink then begins and ends
 * on a pixel boundary instead of trailing off into a neighbour.
 */
function crispBox(x: number, y: number, w: number, h: number): { x: number; y: number; w: number; h: number } {
  const centre = RULE_PIXELS % 2 === 1 ? 0.5 : 0;
  return {
    x: (Math.round(x * EXPORT_PIXELS_PER_CSS) + centre) / EXPORT_PIXELS_PER_CSS,
    y: (Math.round(y * EXPORT_PIXELS_PER_CSS) + centre) / EXPORT_PIXELS_PER_CSS,
    w: Math.round(w * EXPORT_PIXELS_PER_CSS) / EXPORT_PIXELS_PER_CSS,
    h: Math.round(h * EXPORT_PIXELS_PER_CSS) / EXPORT_PIXELS_PER_CSS,
  };
}

const lineHeightOf = (size: number, factor = 1.3): number => Math.round(size * factor * 100) / 100;

function useFont(ctx: CanvasRenderingContext2D, tokens: PageTokens, size: number, weight = 500, italic = false): void {
  ctx.font = `${italic ? "italic " : ""}${weight} ${size}px ${tokens.family}`;
}

function useSpacing(ctx: CanvasRenderingContext2D, size: number, em: number): void {
  const target = ctx as Canvas2D;
  if ("letterSpacing" in target) target.letterSpacing = `${size * em}px`;
}

function resetSpacing(ctx: CanvasRenderingContext2D): void {
  const target = ctx as Canvas2D;
  if ("letterSpacing" in target) target.letterSpacing = "0px";
}

function textWidth(ctx: CanvasRenderingContext2D, tokens: PageTokens, value: string, size: number, weight = 500, em = 0): number {
  useFont(ctx, tokens, size, weight);
  useSpacing(ctx, size, em);
  const width = ctx.measureText(value).width;
  resetSpacing(ctx);
  return width;
}

interface Ink {
  size: number;
  weight?: number;
  color: string;
  align?: CanvasTextAlign;
  em?: number;
}

function put(ctx: CanvasRenderingContext2D, tokens: PageTokens, value: string, x: number, y: number, ink: Ink): number {
  useFont(ctx, tokens, ink.size, ink.weight ?? 500);
  useSpacing(ctx, ink.size, ink.em ?? 0);
  ctx.fillStyle = ink.color;
  ctx.textAlign = ink.align ?? "left";
  ctx.textBaseline = "top";
  // On the device grid: a word starting on a third of a row leaves a grey cap
  // and a 10 px label reads as if it were a 9 px one smeared.
  ctx.fillText(value, snapPixels(x), snapPixels(y));
  const width = ctx.measureText(value).width;
  resetSpacing(ctx);
  return width;
}

function wrap(ctx: CanvasRenderingContext2D, tokens: PageTokens, value: string, width: number, size: number, weight = 500): string[] {
  useFont(ctx, tokens, size, weight);
  return wrapCardText(ctx, value, width);
}

function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, radius: number): void {
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  ctx.beginPath();
  if (typeof ctx.roundRect === "function") ctx.roundRect(x, y, w, h, r);
  else {
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
}

/**
 * A rounded surface with a 1 px edge that lands on whole device pixels.
 *
 * The fill and the stroke are two paths because they want two grids: the ink
 * wants its centre on a pixel boundary, the wash wants to start at one.
 */
function surface(ctx: CanvasRenderingContext2D, fill: string, border: string, x: number, y: number, w: number, h: number, radius: number): void {
  roundRectPath(ctx, snapPixels(x), snapPixels(y), snapPixels(w), snapPixels(h), radius);
  ctx.fillStyle = fill;
  ctx.fill();
  const edge = crispBox(x, y, w, h);
  roundRectPath(ctx, edge.x, edge.y, edge.w, edge.h, radius);
  ctx.strokeStyle = border;
  ctx.lineWidth = RULE_WIDTH;
  ctx.stroke();
}

function cardSurface(ctx: CanvasRenderingContext2D, tokens: PageTokens, x: number, y: number, w: number, h: number): void {
  surface(ctx, cssColor(tokens.palette.surface), cssColor(tokens.palette.border), x, y, w, h, REVIEW_PAGE_LAYOUT.card.radius);
}

/**
 * The left column's frame — `.tj-td-review-workspace`, not two loose cards.
 *
 * Trade Detail wraps Execution & Risk and Review in one 10 px frame with a
 * divider between them; the panels inside carry no border and no radius. The
 * export keeps that shape, so the left column reads as one reviewed surface and
 * the cards inside are sections of it rather than boxes stacked with air.
 */
function workspaceSurface(ctx: CanvasRenderingContext2D, tokens: PageTokens, x: number, y: number, w: number, h: number): void {
  // The panels inside are tinted 12% of the surface over the page; the frame
  // itself is the page's own background.
  surface(ctx, cssColor(mixColor(tokens.palette.page, tokens.palette.surface, 0.12)), cssColor(tokens.palette.border), x, y, w, h, REVIEW_PAGE_LAYOUT.workspace.radius);
}

function hairline(ctx: CanvasRenderingContext2D, tokens: PageTokens, x: number, y: number, w: number): void {
  // The rule's top edge is put on a whole device row and its width is the whole
  // number of rows a 1 CSS px border has here, so the divider is 3 solid rows
  // rather than 3 rows fading into their neighbours.
  const top = Math.round(y * EXPORT_PIXELS_PER_CSS);
  const centre = (top + RULE_PIXELS / 2) / EXPORT_PIXELS_PER_CSS;
  ctx.beginPath();
  ctx.moveTo(snapPixels(x), centre);
  ctx.lineTo(snapPixels(x + w), centre);
  ctx.strokeStyle = cssColor(tokens.palette.border);
  ctx.lineWidth = RULE_WIDTH;
  ctx.stroke();
}

function toneColor(tokens: PageTokens, tone: ExportTone | undefined): string {
  return tone === "good" ? cssColor(tokens.palette.good) : tone === "bad" ? cssColor(tokens.palette.bad) : cssColor(tokens.palette.ink);
}

/** The live page's section head: one card frame, an uppercase eyebrow, a body. */
function headHeight(tokens: PageTokens): number {
  return Math.round(tokens.type.small * 1.3) + REVIEW_PAGE_LAYOUT.card.headGap;
}

function drawCardHead(ctx: CanvasRenderingContext2D, tokens: PageTokens, title: string, x: number, y: number): void {
  put(ctx, tokens, title.toUpperCase(), x, y, {
    size: tokens.type.small,
    weight: 600,
    color: cssColor(tokens.palette.quiet),
    em: 0.08,
  });
}

/* --------------------------------------------------------------- the hero */

function badgeColors(tokens: PageTokens, badge: ExportBadge): { text: string; border: string; fill: string } {
  const { palette } = tokens;
  // Light mode washes the direction badge out to the ordinary text ramp — the
  // product's own rule, because a bright green chip on white shouts.
  if (tokens.theme === "light" && badge.kind === "direction") {
    return {
      text: cssColor(palette.secondary),
      border: cssColor(palette.border),
      fill: cssColor(mixColor(palette.surface, palette.quiet, 0.1)),
    };
  }
  const tone = badge.kind === "direction"
    ? badge.direction === "short" ? palette.bad : palette.good
    : badge.kind === "review"
      ? badge.state === "reviewed" || badge.state === "legacy-marked-reviewed" ? palette.good : palette.mid
      : palette.secondary;
  return {
    text: cssColor(tone),
    border: cssColor(mixColor(tone, palette.page, 0.65)),
    fill: cssColor(mixColor(palette.page, tone, 0.1)),
  };
}

interface HeroPlan {
  height: number;
  draw: (ctx: CanvasRenderingContext2D, x: number, y: number, w: number) => void;
}

function measureHero(content: ExportContent, tokens: PageTokens, ctx: CanvasRenderingContext2D, w: number): HeroPlan {
  const { type, palette } = tokens;
  const { paddingX, paddingY, gap, groupGap, metricsGap } = REVIEW_PAGE_LAYOUT.hero;
  const innerLeft = 1 + paddingX;
  const innerRight = w - 1 - paddingX;
  const innerW = innerRight - innerLeft;

  const heading = `${content.symbol} · ${content.badges.find((badge) => badge.kind === "direction")?.text ?? "—"}`;
  const titleW = textWidth(ctx, tokens, heading, type.big, 700, -0.01);
  const titleH = lineHeightOf(type.big, 1.25);
  const whenW = textWidth(ctx, tokens, content.when, type.small, 500);
  const whenH = lineHeightOf(type.small, 1.3);
  const badgePlans = content.badges.map((badge) => {
    const label = badge.text.toUpperCase();
    const textW = textWidth(ctx, tokens, label, type.label, 700, 0.08);
    return { badge, label, textW, width: Math.ceil(textW + 16), height: Math.round(lineHeightOf(type.label) + 6 + 2) };
  });

  const metricPlans = content.figures.map((figure) => {
    // The live page de-emphasises Max points (`--tj-fs-small` label, body
    // value); every other headline figure uses the big step.
    const points = figure.label === "Max points";
    const keySize = points ? type.small : type.label;
    const valueSize = points ? type.body : type.big;
    const key = figure.label.toUpperCase();
    return {
      figure,
      key,
      keySize,
      valueSize,
      keyH: lineHeightOf(keySize, 1.2),
      valueH: lineHeightOf(valueSize, 1.2),
      width: Math.max(textWidth(ctx, tokens, key, keySize, 600, 0.08), textWidth(ctx, tokens, figure.value, valueSize, 700)),
    };
  });
  const metricsW = metricPlans.reduce((sum, metric) => sum + metric.width, 0) + metricsGap * Math.max(0, metricPlans.length - 1);
  const metricsH = metricPlans.length ? Math.max(...metricPlans.map((metric) => metric.keyH + metric.valueH)) : 0;

  // One row when the title group and the figures share the bar, as they do at
  // 1920. A pathological setup name wraps the group, and only then does the
  // figure row drop below the title.
  const groupRoom = innerW - metricsW - gap;
  const stacked = groupRoom < Math.min(360, metricsW ? metricsW : innerW);
  const flowRoom = stacked ? innerW : groupRoom;
  const rows: Array<Array<{ kind: "title" | "when" | "badge"; key: string; width: number; height: number; badgeIndex?: number }>> = [];
  const push = (item: { kind: "title" | "when" | "badge"; key: string; width: number; height: number; badgeIndex?: number }): void => {
    const row = rows[rows.length - 1];
    const used = row.reduce((sum, entry) => sum + entry.width, 0) + groupGap * Math.max(0, row.length - 1);
    if (row.length && used + groupGap + item.width > flowRoom) rows.push([item]);
    else row.push(item);
  };
  rows.push([{ kind: "title", key: heading, width: titleW, height: titleH }]);
  if (content.when) push({ kind: "when", key: content.when, width: whenW, height: whenH });
  badgePlans.forEach((badge, badgeIndex) => {
    push({ kind: "badge", key: badge.label, width: badge.width, height: badge.height, badgeIndex });
  });
  const rowsH = rows.reduce((sum, row) => sum + Math.max(...row.map((entry) => entry.height)), 0) + gap * Math.max(0, rows.length - 1);
  const contentH = stacked ? rowsH + (metricsH ? gap + metricsH : 0) : Math.max(rowsH, metricsH);
  const height = Math.round(contentH + paddingY * 2 + 2);

  const draw = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number): void => {
    cardSurface(ctx, tokens, x, y, w, height);
    let top = y + 1 + paddingY;
    for (const row of rows) {
      const rowH = Math.max(...row.map((entry) => entry.height));
      let left = x + innerLeft;
      for (const entry of row) {
        const entryTop = top + (rowH - entry.height) / 2;
        if (entry.kind === "title") {
          put(ctx, tokens, entry.key, left, entryTop, { size: type.big, weight: 700, color: cssColor(palette.ink), em: -0.01 });
        } else if (entry.kind === "when") {
          put(ctx, tokens, entry.key, left, entryTop + (entry.height - whenH) / 2, { size: type.small, weight: 500, color: cssColor(palette.quiet) });
        } else {
          const badge = badgePlans[entry.badgeIndex!];
          const colors = badgeColors(tokens, badge.badge);
          surface(ctx, colors.fill, colors.border, left, entryTop, badge.width, badge.height, 5);
          put(ctx, tokens, badge.label, left + badge.width / 2, entryTop + 1 + 3, {
            size: type.label,
            weight: 700,
            color: colors.text,
            align: "center",
            em: 0.08,
          });
        }
        left += entry.width + groupGap;
      }
      top += rowH + gap;
    }
    if (!metricPlans.length) return;
    let right = x + innerRight;
    const metricsTop = stacked ? top : y + 1 + paddingY + (contentH - metricsH) / 2;
    for (let index = metricPlans.length - 1; index >= 0; index--) {
      const metric = metricPlans[index];
      put(ctx, tokens, metric.key, right, metricsTop, {
        size: metric.keySize,
        weight: 600,
        color: cssColor(palette.quiet),
        align: "right",
        em: 0.08,
      });
      put(ctx, tokens, metric.figure.value, right, metricsTop + metric.keyH, {
        size: metric.valueSize,
        weight: 700,
        color: toneColor(tokens, metric.figure.tone),
        align: "right",
      });
      right -= metric.width + metricsGap;
    }
  };
  return { height, draw };
}

/* ------------------------------------------------------ execution & risk */

interface ExecCell {
  label: string;
  value: string;
  tone?: ExportTone;
  /** R is two signed values with a quiet separator, exactly as the page reads it. */
  pair?: { avg: string; max: string; avgTone: ExportTone; maxTone: ExportTone };
}

function execCells(content: ExportContent): ExecCell[] {
  const byLabel = new Map(content.rows.map((row) => [row.label, row]));
  const cells: ExecCell[] = [];
  const push = (row: ExportRow | undefined, label = row?.label): void => {
    if (!row || !label) return;
    cells.push({ label, value: row.value, tone: row.tone });
  };
  push(byLabel.get("Contracts"));
  push(byLabel.get("Gross P&L"));
  const avg = content.figures.find((figure) => figure.label === "R (avg)");
  const max = content.figures.find((figure) => figure.label === "R (max)");
  cells.push({
    label: "R (AVG) | R (MAX)",
    value: `${avg?.value ?? "—"} | ${max?.value ?? "—"}`,
    pair: { avg: avg?.value ?? "—", max: max?.value ?? "—", avgTone: avg?.tone ?? "neutral", maxTone: max?.tone ?? "neutral" },
  });
  push(byLabel.get("Stop"));
  push(byLabel.get("Risk"));
  push(byLabel.get("Fees"));
  push(byLabel.get("Session"));
  push(byLabel.get("Strategy"));
  return cells;
}

interface CardPlan {
  height: number;
  draw: (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, height: number) => void;
}

function measureExecCard(content: ExportContent, tokens: PageTokens, ctx: CanvasRenderingContext2D, w: number): CardPlan | null {
  const { type, palette } = tokens;
  const { paddingX, paddingY } = REVIEW_PAGE_LAYOUT.card;
  const innerLeft = paddingX;
  const innerW = w - paddingX * 2;
  const entry = content.rows[0];
  const cells = execCells(content);
  if (!entry || !cells.length) return null;

  const titleH = headHeight(tokens);
  const keySize = type.label;
  const valueSize = type.body;
  const keyH = lineHeightOf(keySize);
  const entryValueH = lineHeightOf(valueSize);
  const entryH = 10 + Math.max(keyH, entryValueH) + 12 + 1 + 2;
  const gutter = 18;
  const cellW = (innerW - gutter) / 2;
  const rowH = (cell: ExecCell): number => {
    useFont(ctx, tokens, valueSize, 600);
    const keyW = textWidth(ctx, tokens, cell.label.toUpperCase(), keySize, 600, 0.06);
    const lines = wrap(ctx, tokens, cell.value, Math.max(24, cellW - keyW - 8), valueSize, 600);
    return 10 + Math.max(keyH, lines.length * lineHeightOf(valueSize)) + 10;
  };
  const rows: Array<{ cells: ExecCell[]; heights: number[]; height: number }> = [];
  for (let index = 0; index < cells.length; index += 2) {
    const pair = cells.slice(index, index + 2);
    const heights = pair.map(rowH);
    rows.push({ cells: pair, heights, height: Math.max(...heights) });
  }
  const rowsH = rows.reduce((sum, row) => sum + row.height, 0) + 4 * Math.max(0, rows.length - 1);
  const height = Math.round(paddingY * 2 + titleH + entryH + rowsH);

  return {
    height,
    draw: (ctx, x, y, w) => {
      const left = x + innerLeft;
      const right = x + w - paddingX;
      let top = y + paddingY;
      drawCardHead(ctx, tokens, "Execution & Risk", left, top);
      top += titleH;
      put(ctx, tokens, entry.label.toUpperCase(), left, top + 10 + (Math.max(keyH, entryValueH) - keyH) / 2, {
        size: keySize,
        weight: 600,
        color: cssColor(palette.quiet),
        em: 0.06,
      });
      put(ctx, tokens, entry.value, right, top + 10 + (Math.max(keyH, entryValueH) - entryValueH) / 2, {
        size: valueSize,
        weight: 600,
        color: cssColor(palette.ink),
        align: "right",
      });
      top += entryH - 2;
      hairline(ctx, tokens, left, top, innerW);
      top += 2;
      rows.forEach((row) => {
        row.cells.forEach((cell, column) => {
          const cellX = left + column * (cellW + gutter);
          const cellRight = cellX + cellW;
          const lines = wrap(ctx, tokens, cell.value, Math.max(24, cellW - (textWidth(ctx, tokens, cell.label.toUpperCase(), keySize, 600, 0.06)) - 8), valueSize, 600);
          put(ctx, tokens, cell.label.toUpperCase(), cellX, top + 10 + (Math.max(keyH, lines.length * lineHeightOf(valueSize)) - keyH) / 2, {
            size: keySize,
            weight: 600,
            color: cssColor(palette.quiet),
            em: 0.06,
          });
          const top0 = top + 10 + (Math.max(keyH, lines.length * lineHeightOf(valueSize)) - lines.length * lineHeightOf(valueSize)) / 2;
          if (cell.pair) {
            const pairSize = type.strong;
            const sep = " | ";
            const avgW = textWidth(ctx, tokens, cell.pair.avg, pairSize, 700);
            const sepW = textWidth(ctx, tokens, sep, valueSize, 600);
            const maxW = textWidth(ctx, tokens, cell.pair.max, pairSize, 700);
            const start = cellRight - (avgW + sepW + maxW);
            const pairTop = top0 - (lineHeightOf(pairSize) - lineHeightOf(valueSize)) / 2;
            put(ctx, tokens, cell.pair.avg, start, pairTop, { size: pairSize, weight: 700, color: toneColor(tokens, cell.pair.avgTone) });
            put(ctx, tokens, sep, start + avgW, top0, { size: valueSize, weight: 600, color: cssColor(palette.ink) });
            put(ctx, tokens, cell.pair.max, start + avgW + sepW, pairTop, { size: pairSize, weight: 700, color: toneColor(tokens, cell.pair.maxTone) });
          } else {
            lines.forEach((line, lineIndex) => {
              put(ctx, tokens, line, cellRight, top0 + lineIndex * lineHeightOf(valueSize), {
                size: valueSize,
                weight: 600,
                color: toneColor(tokens, cell.tone),
                align: "right",
              });
            });
          }
        });
        top += row.height + 4;
      });
    },
  };
}

/* ------------------------------------------------------------ the fills */

interface ExecutionColumn {
  key: keyof Pick<ExportExecution, "when" | "side" | "qty" | "price" | "points" | "pnl">;
  label: string;
  align: "left" | "right";
  /** Share of the card's inner width. The live table's own emphasis. */
  share: number;
}

/**
 * The review page's execution table, at the review rail's width.
 *
 * The live table has eight columns and a total line; the picture keeps the six
 * that answer "what happened, when, at what price, for what" and drops the two
 * that need a second look at the note (fees per fill, the generated fill tag).
 * Nothing is shrunk to fit: a value that does not fit its column wraps, and the
 * card grows a line rather than the type getting smaller.
 */
const EXECUTION_COLUMNS: ExecutionColumn[] = [
  { key: "when", label: "Time", align: "left", share: 0.24 },
  { key: "side", label: "Side", align: "left", share: 0.10 },
  { key: "qty", label: "Qty", align: "right", share: 0.10 },
  { key: "price", label: "Price", align: "right", share: 0.19 },
  { key: "points", label: "Points", align: "right", share: 0.18 },
  { key: "pnl", label: "P&L", align: "right", share: 0.19 },
];

function executionColumns(innerW: number): Array<ExecutionColumn & { start: number; end: number; room: number }> {
  let cursor = 0;
  return EXECUTION_COLUMNS.map((column) => {
    const start = Math.round(cursor);
    cursor += innerW * column.share;
    const end = Math.round(cursor);
    // Six pixels of air on the anchored edge keep two adjacent values from
    // touching when one of them runs to the edge of its column.
    return { ...column, start, end, room: Math.max(24, end - start - 6) };
  });
}

function measureExecutionsCard(content: ExportContent, tokens: PageTokens, ctx: CanvasRenderingContext2D, w: number): CardPlan | null {
  const { type, palette } = tokens;
  const { paddingX, paddingY } = REVIEW_PAGE_LAYOUT.card;
  const innerW = w - paddingX * 2;
  const rows = content.executions;
  if (!rows.length) return null;

  const titleH = headHeight(tokens);
  const valueSize = type.body;
  const labelSize = type.label;
  const lineH = lineHeightOf(valueSize, 1.35);
  const headLineH = lineHeightOf(labelSize, 1.2);
  const columns = executionColumns(innerW);

  const wrapped = rows.map((row) => columns.map((column) => wrap(ctx, tokens, row[column.key], column.room, valueSize, 600)));
  const rowHeights = wrapped.map((cells) => 6 + Math.max(...cells.map((lines) => lines.length)) * lineH + 6);
  const headerH = 2 + headLineH + 6;
  const height = Math.round(paddingY * 2 + titleH + headerH + 1 + rowHeights.reduce((sum, value) => sum + value, 0));

  return {
    height,
    draw: (ctx, x, y, w) => {
      const left = x + paddingX;
      const right = x + w - paddingX;
      let top = y + paddingY;
      drawCardHead(ctx, tokens, "Executions", left, top);
      put(ctx, tokens, content.executionCount, right, top + (Math.round(type.small * 1.3) - lineHeightOf(type.micro, 1.2)) / 2, {
        size: type.micro,
        weight: 500,
        color: cssColor(palette.quiet),
        align: "right",
      });
      top += titleH + 2;
      for (const column of columns) {
        put(ctx, tokens, column.label.toUpperCase(), column.align === "right" ? left + column.end : left + column.start, top, {
          size: labelSize,
          weight: 600,
          color: cssColor(palette.quiet),
          align: column.align,
          em: 0.06,
        });
      }
      top += headerH;
      hairline(ctx, tokens, left, top, innerW);
      top += 1;
      rows.forEach((row, rowIndex) => {
        columns.forEach((column, columnIndex) => {
          const lines = wrapped[rowIndex][columnIndex];
          const ink = column.key === "points"
            ? toneColor(tokens, row.pointsTone)
            : column.key === "pnl"
              ? toneColor(tokens, row.pnlTone)
              : cssColor(column.key === "side" ? palette.secondary : palette.ink);
          const anchor = column.align === "right" ? left + column.end : left + column.start;
          lines.forEach((line, lineIndex) => {
            put(ctx, tokens, line, anchor, top + 6 + lineIndex * lineH, {
              size: valueSize,
              weight: column.key === "when" ? 500 : 600,
              color: ink,
              align: column.align,
            });
          });
        });
        top += rowHeights[rowIndex];
      });
    },
  };
}

/* ---------------------------------------------------------------- the chips */

export interface ExportChipStyle {
  /** The chip's text ink: the app's tone, mixed until it clears AA on the fill. */
  text: RGB;
  border: RGB;
  fill: RGB;
}

/**
 * The colours one review chip is painted with.
 *
 * The live review marks a chosen value with the app's accent and an execution
 * mistake with its red — the separation that makes the two groups scan at a
 * glance instead of reading as one paragraph. A picture cannot be re-themed by
 * whoever opens it, so the text is mixed toward the page's own ink until it
 * clears 4.5:1 on the fill it actually sits on, in either theme, rather than
 * inheriting the live page's lighter light-theme chip.
 */
export function chipStyle(tokens: PageTokens, kind: ExportChip["kind"]): ExportChipStyle {
  const { palette } = tokens;
  const surface = palette.surface;
  if (kind === "none") {
    return { text: readableOn(tokens, palette.quiet, surface), border: palette.border, fill: surface };
  }
  const tone = kind === "mistake" ? palette.bad : palette.accent;
  // The live light theme washes a chosen chip with 9 % of its own colour; the
  // dark theme leaves it on the card. The text is chosen against that fill.
  const fill = tokens.theme === "light" ? mixColor(surface, tone, 0.09) : surface;
  return { text: readableOn(tokens, tone, fill), border: mixColor(surface, tone, 0.55), fill };
}

/** `tone` mixed toward the page's ink until it clears AA against `fill`. */
function readableOn(tokens: PageTokens, tone: RGB, fill: RGB): RGB {
  for (const weight of [0, 0.2, 0.35, 0.5, 0.65, 0.8]) {
    const mixed = mixColor(tone, tokens.palette.ink, weight);
    if (contrastRatio(mixed, fill) >= 4.5) return mixed;
  }
  return tokens.palette.ink;
}

const chipHeight = (tokens: PageTokens): number =>
  Math.round(lineHeightOf(tokens.type.small, 1.3) + REVIEW_PAGE_LAYOUT.chip.paddingY * 2 + 2);

interface ChipPlan {
  rows: Array<{ chips: Array<{ chip: ExportChip; width: number }>; width: number }>;
  height: number;
}

/** Lay the chips out in rows inside `width`, as the live row wraps them. */
function planChips(ctx: CanvasRenderingContext2D, tokens: PageTokens, chips: ExportChip[], width: number): ChipPlan {
  const { paddingX, gap } = REVIEW_PAGE_LAYOUT.chip;
  const rows: ChipPlan["rows"] = [];
  for (const chip of chips) {
    const chipW = Math.ceil(textWidth(ctx, tokens, chip.text, tokens.type.small, 500) + paddingX * 2 + 2);
    const row = rows[rows.length - 1];
    if (!row) rows.push({ chips: [{ chip, width: chipW }], width: chipW });
    else if (row.width + gap + chipW > width) rows.push({ chips: [{ chip, width: chipW }], width: chipW });
    else {
      row.chips.push({ chip, width: chipW });
      row.width += gap + chipW;
    }
  }
  const height = rows.length ? rows.length * chipHeight(tokens) + (rows.length - 1) * gap : 0;
  return { rows, height };
}

function drawChips(ctx: CanvasRenderingContext2D, tokens: PageTokens, plan: ChipPlan, x: number, y: number): void {
  const { paddingX, paddingY, radius, gap } = REVIEW_PAGE_LAYOUT.chip;
  const height = chipHeight(tokens);
  plan.rows.forEach((row, rowIndex) => {
    const top = y + rowIndex * (height + gap);
    let left = x;
    for (const entry of row.chips) {
      const colors = chipStyle(tokens, entry.chip.kind);
      surface(ctx, cssColor(colors.fill), cssColor(colors.border), left, top, entry.width, height, radius);
      put(ctx, tokens, entry.chip.text, left + 1 + paddingX, top + 1 + paddingY, {
        size: tokens.type.small,
        weight: 500,
        color: cssColor(colors.text),
      });
      left += entry.width + gap;
    }
  });
}

/* ---------------------------------------------------------------- the review */

interface ReviewSegment {
  label: string;
  height: number;
  draw: (ctx: CanvasRenderingContext2D, x: number, y: number, w: number) => void;
}

function measureReviewCard(review: ExportReview, tokens: PageTokens, ctx: CanvasRenderingContext2D, w: number): CardPlan | null {
  const { type, palette } = tokens;
  const { paddingX, paddingY } = REVIEW_PAGE_LAYOUT.card;
  const innerLeft = paddingX;
  const innerW = w - paddingX * 2;
  const titleH = headHeight(tokens);
  const labelH = lineHeightOf(type.label);
  const segments: ReviewSegment[] = [];

  if (review.rating > 0) {
    const head = lineHeightOf(type.head, 1);
    segments.push({
      label: "Self-rating",
      height: labelH + 6 + head,
      draw: (ctx, x, y) => {
        put(ctx, tokens, "SELF-RATING", x, y, { size: type.label, weight: 600, color: cssColor(palette.secondary), em: 0.08 });
        let left = x;
        for (let index = 0; index < 5; index++) {
          const glyph = index < review.rating ? "★" : "☆";
          left += put(ctx, tokens, glyph, left, y + labelH + 6, {
            size: type.head,
            weight: 500,
            color: index < review.rating ? cssColor(palette.warning) : cssColor(palette.quiet),
          }) + 3;
        }
      },
    });
  }

  // The live review's two coloured groups, side by side, each a row of chips:
  // the separation that makes a page scannable rather than a run of prose. The
  // values are the ones the trader chose on the page, and the colour is the
  // app's own — accent for a psychology state, red for an execution mistake.
  const groups = [
    { label: "Psychology", chips: review.psychologyChips },
    { label: "Execution / Mistakes", chips: review.mistakeChips },
  ].filter((group) => group.chips.length);
  if (groups.length) {
    const groupGap = REVIEW_PAGE_LAYOUT.review.groupGap;
    const columnW = groups.length > 1 ? (innerW - groupGap) / 2 : innerW;
    const plans = groups.map((group) => ({ ...group, layout: planChips(ctx, tokens, group.chips, columnW) }));
    segments.push({
      label: "the review's chips",
      height: labelH + 6 + Math.max(...plans.map((group) => group.layout.height)),
      draw: (ctx, x, y) => {
        plans.forEach((group, index) => {
          const left = x + index * (columnW + groupGap);
          put(ctx, tokens, group.label.toUpperCase(), left, y, { size: type.label, weight: 600, color: cssColor(palette.secondary), em: 0.08 });
          drawChips(ctx, tokens, group.layout, left, y + labelH + 6);
        });
      },
    });
  }

  const promptSegment = (label: string, markdown: string): ReviewSegment | null => {
    const lines = measureReviewText(ctx, markdown, innerW, { bodySize: type.body, leading: type.body * 0.6, family: tokens.family });
    if (!lines.length) return null;
    return {
      label,
      height: lineHeightOf(type.body, 1.3) + 6 + reviewTextHeight(lines),
      draw: (ctx, x, y) => {
        put(ctx, tokens, label, x, y, { size: type.body, weight: 600, color: cssColor(palette.secondary), em: 0.02 });
        drawReviewText(ctx, lines, x, y + lineHeightOf(type.body, 1.3) + 6, innerW, cssColor(palette.ink), { bodySize: type.body, family: tokens.family });
      },
    };
  };
  for (const prompt of review.prompts) {
    const segment = promptSegment(prompt.label, prompt.markdown);
    if (segment) segments.push(segment);
  }
  if (!segments.length) return null;

  const gap = 12;
  const height = Math.round(paddingY * 2 + titleH + segments.reduce((sum, segment) => sum + segment.height, 0) + (segments.length - 1) * (gap + 1));
  return {
    height,
    draw: (ctx, x, y, w) => {
      const left = x + innerLeft;
      let top = y + paddingY;
      drawCardHead(ctx, tokens, "Review", left, top);
      top += titleH;
      segments.forEach((segment, index) => {
        if (index > 0) {
          hairline(ctx, tokens, left, top + gap / 2, innerW);
          top += gap + 1;
        }
        segment.draw(ctx, left, top, innerW);
        top += segment.height;
      });
    },
  };
}

/* ---------------------------------------------------------------- the prints */

/**
 * The floor a print is drawn at, in CSS pixels at 1x.
 *
 * A print is a chart: its candles and its axis labels stop meaning anything
 * below a certain size, and the app already knows that size. `.tj-td-shot-main`
 * is 240 px tall at its smallest and 500 at its largest; 427 is the width of a
 * 16:9 frame at that 240. Anything below 427 × 240 is not a smaller chart, it is
 * the 110 px thumbnail the export used to print beside the lead. So the column
 * never divides a print under this: when the prints cannot share the column and
 * stay above it, the page gets taller instead.
 *
 * One print is the exception, because it is not a division: it keeps the live
 * stage exactly, and a portrait chart letterboxes inside that stage at the same
 * 320 × 500 the live page gives it.
 */
export const PRINT_FLOOR = { width: 427, height: 240 } as const;

/** A missing file has no shape of its own; its stage keeps the live 16:9. */
const MISSING_PRINT_ASPECT = 16 / 9;

/**
 * The live stage's height: a 16:9 frame, never under 240 and never over 500.
 * This is `.tj-td-shot-main`'s own arithmetic, and one print uses it as it is.
 */
export function printStageHeight(innerW: number): number {
  const { stageMin, stageMax } = REVIEW_PAGE_LAYOUT.print;
  return Math.round(Math.min(stageMax, Math.max(stageMin, innerW * 9 / 16)));
}

export interface ExportPrintShape {
  /** The print's index in the trade's own list. */
  index: number;
  /** Width ÷ height, read from the image itself. */
  aspect: number;
}

export interface ExportPrintCell {
  index: number;
  /** The stage's box. In a plan it is relative to the prints area; in a layout,
   *  it is on the page. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** The image's own box inside the stage: contained, never stretched. */
  imageWidth: number;
  imageHeight: number;
}

export interface ExportPrintGrid {
  /** The widest row, so the caller and the tests can see the shape of the grid. */
  columns: number;
  cells: ExportPrintCell[];
  height: number;
  /** True when every print is drawn at or above PRINT_FLOOR. */
  fits: boolean;
}

/** The largest box of `aspect` that fits in w × h, centred by the painter. */
function containSize(aspect: number, w: number, h: number): { width: number; height: number } {
  const width = Math.min(w, h * aspect);
  return { width, height: width / aspect };
}

function atFloor(cell: ExportPrintCell): boolean {
  return cell.imageWidth >= PRINT_FLOOR.width - 0.01 && cell.imageHeight >= PRINT_FLOOR.height - 0.01;
}

/**
 * Divide the prints area between the prints the trader kept.
 *
 * One print is the live stage, untouched. Two or more are packed into rows: a
 * row takes as many prints side by side as still leave each of them at the
 * floor, and every stage hugs its own chart the way the live stage does when it
 * takes the image's aspect ratio — so a 16:9 chart beside a portrait chart keeps
 * its own height instead of being boxed into a tall cell, and the row is as tall
 * as the tallest chart in it. A shape that cannot reach the floor beside its
 * neighbour (an 8:3 strip at half the column is 205 px tall) takes the full width
 * instead and the column grows. Nothing is ever drawn under the floor to make the
 * page fit.
 *
 * The order is the caller's: the main print first, then the note's own order, so
 * two prints read the same whichever one the trader called main.
 */
export function planPrintGrid(shapes: ExportPrintShape[], innerW: number): ExportPrintGrid {
  const gap = REVIEW_PAGE_LAYOUT.print.gap;
  const width = Math.max(1, innerW);
  if (!shapes.length) return { columns: 0, cells: [], height: 0, fits: true };

  if (shapes.length === 1) {
    const frameH = printStageHeight(width);
    const drawn = containSize(shapes[0].aspect, width, frameH);
    const cell: ExportPrintCell = {
      index: shapes[0].index,
      x: 0,
      y: 0,
      width,
      height: frameH,
      imageWidth: drawn.width,
      imageHeight: drawn.height,
    };
    return { columns: 1, cells: [cell], height: frameH, fits: atFloor(cell) };
  }

  const cellWidth = (count: number): number => (width - gap * (count - 1)) / count;
  // The width a print needs before its smaller side reaches the floor: half the
  // column is plenty for a 16:9 chart, not enough for a 3:1 strip.
  const needed = (shape: ExportPrintShape): number => Math.max(PRINT_FLOOR.width, PRINT_FLOOR.height * shape.aspect);
  // Never more columns than the floor allows, and no more than a reader can
  // scan: four stages across is already a contact sheet, not a chart.
  const maxColumns = Math.max(1, Math.min(shapes.length, 4, Math.floor((width + gap) / (PRINT_FLOOR.width + gap))));

  const cells: ExportPrintCell[] = [];
  let top = 0;
  let columns = 1;
  let fits = true;
  for (let start = 0; start < shapes.length;) {
    let count = 1;
    for (let candidate = maxColumns; candidate >= 2; candidate -= 1) {
      if (start + candidate > shapes.length) continue;
      const candidateWidth = cellWidth(candidate);
      if (shapes.slice(start, start + candidate).every((shape) => candidateWidth + 0.01 >= needed(shape))) {
        count = candidate;
        break;
      }
    }
    columns = Math.max(columns, count);
    const rowW = cellWidth(count);
    const row = shapes.slice(start, start + count);
    const rowH = Math.max(...row.map((shape) => rowW / shape.aspect));
    row.forEach((shape, column) => {
      const stageH = rowW / shape.aspect;
      const cell: ExportPrintCell = {
        index: shape.index,
        x: column * (rowW + gap),
        y: top,
        width: rowW,
        height: stageH,
        imageWidth: rowW,
        imageHeight: stageH,
      };
      if (!atFloor(cell)) fits = false;
      cells.push(cell);
    });
    top += rowH + gap;
    start += count;
  }
  return { columns, cells, height: Math.max(0, top - gap), fits };
}

/** The shape the column has to divide for this print. */
function printAspect(print: ExportReviewPrint): number {
  const image = print.image;
  if (!image || !image.naturalWidth || !image.naturalHeight) return MISSING_PRINT_ASPECT;
  return image.naturalWidth / image.naturalHeight;
}

/**
 * The largest box of the print's own aspect that fits the stage, on whole
 * device pixels.
 *
 * The stage is the trader's reading size — two prints must both stay readable —
 * so the picture does not second-guess it by shrinking a chart into a letterbox
 * when its file holds fewer pixels: a 3:2 picture in a 16:9 stage is centred in
 * the stage, and a chart that *is* the stage's shape fills it.
 */
function contain(image: HTMLImageElement, x: number, y: number, w: number, h: number): { x: number; y: number; w: number; h: number } {
  const scale = Math.min(w / image.naturalWidth, h / image.naturalHeight);
  const drawnW = image.naturalWidth * scale;
  const drawnH = image.naturalHeight * scale;
  return { x: snapPixels(x + (w - drawnW) / 2), y: snapPixels(y + (h - drawnH) / 2), w: drawnW, h: drawnH };
}

/**
 * A print whose file is missing or unreadable keeps its stage and says so.
 *
 * Dropping it would move every print after it and quietly change the page; a
 * blank frame would read as a broken render. One quiet line in the print's own
 * stage is the honest version: the trader sees which print is gone, and its
 * badge above the line still numbers it.
 */
function drawPrintPlaceholder(ctx: CanvasRenderingContext2D, tokens: PageTokens, x: number, y: number, w: number, h: number): void {
  const { type, palette } = tokens;
  ctx.fillStyle = cssColor(tokens.palette.page);
  ctx.fillRect(x, y, w, h);
  const size = type.small;
  const lines = wrap(ctx, tokens, "The file is missing or unreadable.", Math.max(40, w - 24), size, 500);
  const lineH = lineHeightOf(size, 1.3);
  const blockH = lines.length * lineH;
  const top = y + Math.max(6, (h - blockH) / 2);
  lines.forEach((line, lineIndex) => {
    put(ctx, tokens, line, x + w / 2, top + lineIndex * lineH, { size, weight: 500, color: cssColor(palette.secondary), align: "center" });
  });
}

function drawPrintFrame(ctx: CanvasRenderingContext2D, tokens: PageTokens, x: number, y: number, w: number, h: number, print: ExportReviewPrint, radius: number): void {
  // The stage's own frame is a border like any other, so it is drawn on the
  // picture's pixel grid rather than on thirds of one.
  const stage = crispBox(x, y, w, h);
  roundRectPath(ctx, snapPixels(x), snapPixels(y), snapPixels(w), snapPixels(h), radius);
  ctx.fillStyle = cssColor(tokens.palette.page);
  ctx.fill();
  ctx.save();
  roundRectPath(ctx, snapPixels(x), snapPixels(y), snapPixels(w), snapPixels(h), radius);
  ctx.clip();
  if (!print.image) {
    drawPrintPlaceholder(ctx, tokens, x, y, w, h);
  } else {
    /*
     * The print's own pixels, sampled once.
     *
     * The source rectangle is the whole file at its natural size — not a
     * pre-shrunk copy, and not the element's on-screen box — so a capture
     * bigger than its stage is downsampled from full resolution, and the
     * smoothing set on the context (`high`) is what makes that a clean filter
     * rather than the nearest-neighbour hatching a canvas gets by default. Where
     * a file holds *fewer* pixels than the stage, the stage wins: the chart is
     * the trade's evidence and shrinking it into a letterbox would cost more
     * reading than the upscale costs sharpness. Nothing is ever resampled
     * twice, and the copy lands on whole device pixels.
     */
    const box = contain(print.image, x, y, w, h);
    const image = print.image;
    ctx.drawImage(image, 0, 0, image.naturalWidth, image.naturalHeight, box.x, box.y, box.w, box.h);
  }
  ctx.restore();
  roundRectPath(ctx, stage.x, stage.y, stage.w, stage.h, radius);
  ctx.strokeStyle = cssColor(tokens.palette.border);
  ctx.lineWidth = RULE_WIDTH;
  ctx.stroke();
}

/** The live page's `Print N` chip: every stage carries the number of its print. */
function drawPrintBadge(ctx: CanvasRenderingContext2D, tokens: PageTokens, text: string, x: number, y: number): void {
  const { type, palette } = tokens;
  const badgeW = Math.ceil(textWidth(ctx, tokens, text, type.micro, 500) + 16);
  const badgeH = Math.round(lineHeightOf(type.micro) + 4);
  roundRectPath(ctx, x, y, badgeW, badgeH, REVIEW_PAGE_LAYOUT.print.badgeRadius);
  ctx.fillStyle = "rgba(0, 0, 0, 0.7)";
  ctx.fill();
  put(ctx, tokens, text, x + badgeW / 2, y + 2, { size: type.micro, weight: 500, color: cssColor(palette.ink), align: "center", em: 0.04 });
}

interface PrintsPlan extends CardPlan {
  /** The stages in card coordinates, so the layout can report them on the page. */
  frames: ExportPrintCell[];
}

function measurePrintsCard(prints: ExportReviewPrint[], chosen: ExportReviewPrint | null, tokens: PageTokens, ctx: CanvasRenderingContext2D, w: number): PrintsPlan {
  const { paddingX, paddingY } = REVIEW_PAGE_LAYOUT.card;
  const innerLeft = 1 + paddingX;
  const innerW = w - 2 - paddingX * 2;
  const titleH = headHeight(tokens);
  // The page's own order: the main print first, then the rest as the note holds
  // them. With two prints the pair reads the same whichever one is main; the
  // badge, not the size, says which one the trader called main.
  const ordered = chosen ? [chosen, ...prints.filter((print) => print !== chosen)] : prints;
  const grid = planPrintGrid(ordered.map((print) => ({ index: print.index, aspect: printAspect(print) })), innerW);
  const contentTop = 1 + paddingY + titleH;
  const frames = grid.cells.map((cell) => ({ ...cell, x: innerLeft + cell.x, y: contentTop + cell.y }));
  const height = Math.round(contentTop + grid.height + paddingY + 1);

  return {
    height,
    frames,
    draw: (ctx, x, y, w, cardH) => {
      // The right rail fills the row, as the live panel does; its content still
      // sits at the top, so a taller row leaves air below the prints rather than
      // stretching a chart.
      cardSurface(ctx, tokens, x, y, w, cardH);
      drawCardHead(ctx, tokens, "Visual analysis", x + innerLeft, y + 1 + paddingY);
      ordered.forEach((print, index) => {
        const frame = frames[index];
        const frameX = x + frame.x;
        const frameY = y + frame.y;
        drawPrintFrame(ctx, tokens, frameX, frameY, frame.width, frame.height, print, REVIEW_PAGE_LAYOUT.print.radius);
        drawPrintBadge(ctx, tokens, `Print ${print.index + 1}`, frameX + 8, frameY + 8);
      });
    },
  };
}

/* --------------------------------------------------------------- composition */

/** Which of the include-sections actually have something to draw. */
export function visibleSections(
  content: ExportContent,
  options: Pick<ExportReviewOptions, "includePrints" | "includeReview" | "includeExecution" | "includeExecutions">,
  printCount: number,
): { execution: boolean; executions: boolean; review: boolean; prints: boolean } {
  return {
    execution: options.includeExecution && content.rows.length > 0,
    // A trade with no fills has no execution rows, and an empty table is a
    // hole, not a section — the same rule the review card follows.
    executions: options.includeExecutions && content.executions.length > 0,
    // An empty review is not a card: a page with an empty frame in it reads as
    // a hole, and the live page's empty fields are controls, not content.
    review: options.includeReview && content.review !== null,
    prints: options.includePrints && printCount > 0,
  };
}

/**
 * The live grid: minmax(520px, 38%) for the review rail, 1fr for the prints.
 *
 * When the prints are off the review side does not stretch to 1856 px — prose
 * at that measure is unreadable and the two-column fact grid pulls every label
 * and value to opposite edges. It keeps the width it has on the page (the
 * 38 % rail) and the body centres under the full-width hero, which is the
 * product's own reading width, not a hole left by a missing card.
 */
export function columnWidths(contentWidth: number, hasLeft: boolean, hasPrints: boolean): { left: number; right: number; gap: number; offset: number } {
  const gap = hasLeft && hasPrints ? REVIEW_PAGE_LAYOUT.columnGap : 0;
  if (hasLeft && hasPrints) {
    const left = Math.max(REVIEW_PAGE_LAYOUT.leftColumn.min, contentWidth * REVIEW_PAGE_LAYOUT.leftColumn.ratio);
    return { left, right: contentWidth - gap - left, gap, offset: 0 };
  }
  if (hasLeft) {
    const left = Math.min(contentWidth, Math.max(REVIEW_PAGE_LAYOUT.leftColumn.min, contentWidth * REVIEW_PAGE_LAYOUT.leftColumn.ratio));
    return { left, right: 0, gap: 0, offset: (contentWidth - left) / 2 };
  }
  if (hasPrints) return { left: 0, right: contentWidth, gap: 0, offset: 0 };
  return { left: 0, right: 0, gap: 0, offset: 0 };
}

function imageLoader(): (index: number, url: string | null) => Promise<ExportReviewPrint | null> {
  return async (index, url) => {
    if (!url) return null;
    const image = new Image();
    try {
      await new Promise<void>((resolve, reject) => {
        const timeout = window.setTimeout(() => reject(new Error("timeout")), 12000);
        image.onload = () => { window.clearTimeout(timeout); resolve(); };
        image.onerror = () => { window.clearTimeout(timeout); reject(new Error("load failed")); };
        image.src = url;
      });
      return { index, image };
    } catch {
      return null;
    }
  };
}

/**
 * Paint the review page at 1920 CSS px, `scale` output pixels per CSS pixel.
 *
 * `resolvePrint` answers with a resource URL for the trade's print at `index`.
 * Only the prints the trader kept are asked for (`printIndices`); one that has
 * no file, or whose file will not decode, keeps its slot and prints a quiet
 * line there instead of disappearing. Everything is measured before a pixel is
 * drawn, so a geometry problem is an error rather than a clipped word.
 */
export async function renderReviewPage(
  t: Trade,
  opts: ExportReviewOptions,
  zone: string,
  resolvePrint: (index: number) => string | null,
): Promise<ExportReviewResult> {
  const tokens = readExportTokens(opts.theme);
  const content = exportPageContent(t, zone, { includeMoney: opts.includeMoney, dateFormat: opts.dateFormat });
  const warnings: string[] = [];

  // The trade's own prints, unless the trader kept only some of them. Order is
  // the note's order: a picture is not the place to re-sort a trader's prints.
  const available = Math.max(0, t.screenshots?.length ?? 0);
  const wanted = (opts.printIndices ?? Array.from({ length: available }, (_, index) => index))
    .filter((index) => Number.isInteger(index) && index >= 0)
    .filter((index, position, list) => list.indexOf(index) === position)
    .sort((a, b) => a - b);
  const load = imageLoader();
  const prints: ExportReviewPrint[] = [];
  for (const index of wanted) {
    const loaded = await load(index, resolvePrint(index));
    prints.push(loaded ?? { index, image: null });
    if (!loaded) warnings.push(`Print ${index + 1} could not be loaded; its slot says so on the page.`);
  }
  const chosenIndex = prints.findIndex((print) => print.index === opts.primaryPrint);
  const chosen: ExportReviewPrint | null = (chosenIndex >= 0 ? prints[chosenIndex] : prints[0]) ?? null;
  // The lead the trader asked for was left out of the page (or the print list
  // moved under it): say which rule took over rather than silently promoting a
  // different print. A lead that is *on* the page but whose file is gone keeps
  // its place and its quiet line — that is not this warning.
  if (prints.length && chosenIndex < 0 && !wanted.includes(opts.primaryPrint)) {
    warnings.push("The main print is not on the page; the first print left on it is the large one.");
  }

  const width = REVIEW_PAGE_WIDTH;
  const contentWidth = width - REVIEW_PAGE_PADDING.left - REVIEW_PAGE_PADDING.right;
  const visible = visibleSections(content, opts, prints.length);
  const hasLeft = visible.execution || visible.executions || visible.review;
  const columns = columnWidths(contentWidth, hasLeft, visible.prints);

  const measureCanvas = document.createElement("canvas");
  const measureCtx = measureCanvas.getContext("2d");
  if (!measureCtx) throw new Error("Canvas is unavailable. Export cannot be rendered.");
  await document.fonts.ready;

  const hero = measureHero(content, tokens, measureCtx, contentWidth);
  const sectionWidth = Math.max(0, columns.left - 2);
  // The left column is the live page's framed workspace: Execution & Risk and
  // the written review, divided by a hairline, in the order the page reads.
  const leftSections: Array<{ label: string; plan: CardPlan }> = [];
  const exec = visible.execution ? measureExecCard(content, tokens, measureCtx, sectionWidth) : null;
  if (exec) leftSections.push({ label: "Execution & Risk", plan: exec });
  const review = visible.review ? measureReviewCard(content.review!, tokens, measureCtx, sectionWidth) : null;
  if (review) leftSections.push({ label: "Review", plan: review });
  const printsCard = visible.prints && chosen ? measurePrintsCard(prints, chosen, tokens, measureCtx, columns.right) : null;
  // The executions are their own card under both columns, at the page's own
  // width — where the live page puts them. They are a ledger of the fills the
  // trade was made of, not a table hanging off Execution & Risk.
  const fills = visible.executions ? measureExecutionsCard(content, tokens, measureCtx, contentWidth) : null;
  const leftH = leftSections.reduce((sum, section) => sum + section.plan.height, 0) + Math.max(0, leftSections.length - 1);
  const rowH = Math.max(
    leftH,
    printsCard?.height ?? 0,
    leftSections.length || printsCard ? REVIEW_PAGE_LAYOUT.rowMin : 0,
  );
  const bodyTop = REVIEW_PAGE_PADDING.top + hero.height + REVIEW_PAGE_LAYOUT.hero.marginBottom;
  const fillsTop = bodyTop + rowH + REVIEW_PAGE_LAYOUT.sectionGap;
  const height = Math.ceil(
    bodyTop + rowH + (fills ? REVIEW_PAGE_LAYOUT.sectionGap + fills.height : 0) + REVIEW_PAGE_PADDING.bottom,
  );
  const canvasWidth = Math.round(width * EXPORT_PIXELS_PER_CSS);
  const canvasHeight = Math.ceil(height * EXPORT_PIXELS_PER_CSS);
  if (canvasHeight > 32767) {
    throw new Error("The page is taller than one picture can hold. Nothing was cut or shrunk — export a shorter review.");
  }

  const canvas = document.createElement("canvas");
  canvas.width = canvasWidth;
  canvas.height = canvasHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is unavailable. Export cannot be rendered.");
  ctx.textBaseline = "top";
  // A print is drawn from its file's own pixels, so wherever the stage is
  // smaller than the file that copy is a downscale — `high` is what makes it a
  // clean one instead of the nearest-neighbour hatching a canvas gets for free.
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.fillStyle = cssColor(tokens.palette.page);
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  // One scale for the whole page: the live frame's CSS pixels become export
  // pixels at 8/3, and it is the same number everywhere. Type, boxes and prints
  // move together, so nothing here is enlarged on its own — and nothing is
  // painted small to be stretched up by a viewer afterwards.
  ctx.scale(EXPORT_PIXELS_PER_CSS, EXPORT_PIXELS_PER_CSS);

  const x = REVIEW_PAGE_PADDING.left;
  hero.draw(ctx, x, REVIEW_PAGE_PADDING.top, contentWidth);

  const cards: ExportReviewBox[] = [];
  const printBoxes: ExportPrintCell[] = [];
  const sections: string[] = ["the header"];
  const leftX = x + columns.offset;
  if (leftSections.length) {
    // Both frames end on the row's own line: the two columns read as one band
    // with the executions card beneath them, rather than a short card beside a
    // tall one with page background in the gap.
    workspaceSurface(ctx, tokens, leftX, bodyTop, columns.left, rowH);
    cards.push({ label: "Review workspace", x: leftX, y: bodyTop, width: columns.left, height: rowH });
  }
  let sectionTop = bodyTop;
  leftSections.forEach((section, index) => {
    if (index > 0) {
      hairline(ctx, tokens, leftX, sectionTop - 0.5, columns.left);
    }
    section.plan.draw(ctx, leftX + 1, sectionTop, sectionWidth, section.plan.height);
    sections.push(section.label);
    sectionTop += section.plan.height + 1;
  });
  if (printsCard) {
    const printX = x + columns.offset + (hasLeft ? columns.left + columns.gap : 0);
    printsCard.draw(ctx, printX, bodyTop, columns.right, rowH);
    cards.push({ label: "Visual analysis", x: printX, y: bodyTop, width: columns.right, height: rowH });
    // Each stage, on the page and at 1x: the evidence a print is readable, not
    // a claim that it is.
    for (const frame of printsCard.frames) {
      printBoxes.push({ ...frame, x: printX + frame.x, y: bodyTop + frame.y });
    }
    sections.push("the prints");
  }
  if (fills) {
    // The fills are a card of their own at the foot of the page, the way the
    // live review shows them: same surface, same border, its own head.
    cardSurface(ctx, tokens, x, fillsTop, contentWidth, fills.height);
    fills.draw(ctx, x, fillsTop, contentWidth, fills.height);
    cards.push({ label: "Executions", x, y: fillsTop, width: contentWidth, height: fills.height });
    sections.push("Executions");
  }

  const result: ExportReviewResult = {
    canvas,
    width,
    height,
    pixelRatio: EXPORT_PIXELS_PER_CSS,
    layout: {
      contentWidth,
      columnGap: columns.gap,
      hero: { x, y: REVIEW_PAGE_PADDING.top, width: contentWidth, height: hero.height },
      cards,
      prints: printBoxes,
      box: {
        heroPaddingX: REVIEW_PAGE_LAYOUT.hero.paddingX,
        heroPaddingY: REVIEW_PAGE_LAYOUT.hero.paddingY,
        cardPaddingX: REVIEW_PAGE_LAYOUT.card.paddingX,
        cardPaddingY: REVIEW_PAGE_LAYOUT.card.paddingY,
        radius: REVIEW_PAGE_LAYOUT.card.radius,
        workspaceRadius: REVIEW_PAGE_LAYOUT.workspace.radius,
      },
    },
    type: tokens.type,
    sections,
    warnings,
  };
  return result;
}
