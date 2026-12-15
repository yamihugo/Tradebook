/**
 * The exported trade page — the review page, top to bottom, on one portrait sheet.
 *
 * The old Trade Card was a summary: a heading, a fact grid, the note and one
 * screenshot, sized to the few things a card could hold. The 1.1.4 decision is
 * that the export should be the page a trader actually reviews, in the order he
 * reads it: who and when, the figures, execution and risk, his words, then the
 * prints. So this module paints that page on a canvas, at two frames:
 *
 *   story   1080 wide, 1920 tall at minimum — it grows instead of cropping;
 *   A4      1240 × 1754 at 150 dpi — it continues onto a second sheet instead
 *           of shrinking type to a whisper.
 *
 * Three rules shape the drawing:
 *
 * 1. **The product's own tokens.** Type sizes come from the `--tj-fs-*` ladder,
 *    spacing from `--tj-sp-*`, colour from the theme's resolved custom
 *    properties, and the typeface from the app's own interface font. Nothing
 *    here invents a size or a colour: the ladder is read from the document at
 *    render time (a hidden `.tj-app.theme-*` probe) and enlarged by one factor
 *    (EXPORT_SCALE) so the same hierarchy survives on a 1080 px sheet. If the
 *    cascade cannot answer — a test host, a missing stylesheet — the documented
 *    Obsidian values are the fallback, never a different palette.
 *
 * 2. **Money is masked where money is masked.** The caller passes
 *    `includeMoney`; when it is false every dollar figure is the product's
 *    `MASK` and every dollar written inside the trader's prose goes through
 *    `maskMoneyIn`. Prices, points, R multiples, quantity and hold times stay
 *    readable, exactly as privacy mode leaves them on screen. This is the one
 *    surface where a mask cannot be undone by clicking, so the decision is made
 *    where the string is built, not painted over afterwards.
 *
 * 3. **Nothing is clipped.** Text is measured before it is drawn, a long review
 *    splits between measured lines, and a print is contained in its frame — the
 *    whole image, never a crop. A section too tall for one A4 sheet is a
 *    reported error, not a silent squeeze.
 *
 * The page is painted twice over one measurement: `buildPageAtoms` measures
 * every block into atoms, `compose` places them on one growing sheet (story) or
 * across sheets (A4), and only then does anything touch a canvas. That is why
 * the footer can be pinned to the bottom of a story whose height is not known
 * until the text has been measured.
 */
import type { Trade } from "../types";
import { netPnl } from "./fees";
import { maxExitR, recordedRisk } from "./risk";
import { maxExitPoints } from "./fills";
import { sessionLabel } from "./sessions";
import { holdFmtOf } from "./tradeTable";
import { mistakeTagsOf, normalizeTags, psychologyTagsOf } from "./tags";
import { reviewStatus } from "./review";
import { strategiesOf } from "./strategySelection";
import { hasRecordedCosts } from "./costs";
import { MASK, maskMoneyIn } from "./privacy";
import { drawReviewText, measureReviewText, reviewTextHeight, type ReviewLine } from "./reviewRichText";
import { wrapCardText } from "./tradeCard";
import { formatDate } from "./dates";
import { fmtMoney2, fmtMoneyAbs, fmtPrice } from "../tz";

export type ExportPageSize = "story" | "a4";
export type ExportPageTheme = "dark" | "light";

export interface ExportPageOptions {
  size: ExportPageSize;
  theme: ExportPageTheme;
  /** Explicit permission to show dollars in the picture. Off is the mask. */
  includeMoney: boolean;
  /** Which print is the large one; every other print becomes a thumbnail. */
  primaryPrint: number;
  /** The user's Date format setting, so the page reads like the app. */
  dateFormat?: string;
  /** When the picture was made. Injectable so a test can pin it. */
  exportedAt?: Date;
}

export interface ExportPagePrint {
  index: number;
  image: HTMLImageElement;
}

export interface ExportPageResult {
  pages: HTMLCanvasElement[];
  /** Where an A4 break fell, in words. Null on a single sheet. */
  breakAt: string | null;
  /** What sits on each sheet, in order — the layout, reported for tests and the dialog. */
  sheets: Array<Array<{ label: string; y: number; height: number }>>;
  warnings: string[];
}

/* ------------------------------------------------------------------ frames */

export const PAGE_FRAMES: Record<ExportPageSize, { width: number; minHeight: number; margin: number }> = {
  // A story grows: 1920 is the floor, not a crop.
  story: { width: 1080, minHeight: 1920, margin: 72 },
  // A4 at 150 dpi. 1240 × 1754 is the sheet; the margin is 0.75 in.
  a4: { width: 1240, minHeight: 1754, margin: 112 },
};

/**
 * One enlargement of the type ladder for both frames.
 *
 * The app's ladder is drawn for a ~700 px pane at 12.5 px body. A shared page is
 * read on a phone (1080 px) or on paper (1240 px at 150 dpi), so every step is
 * doubled: body becomes 25 px, the display 48, the hero 56. Using one factor for
 * both frames is what makes the two sizes one layout — the frame changes, the
 * hierarchy does not.
 */
const EXPORT_SCALE = 2;
/** The card gap, between sections. Two steps of the 4 px scale. */
const SECTION_GAP = 24 * EXPORT_SCALE;
const CARD_RADIUS = 20;
const PRINT_RADIUS = 12;
const PILL_RADIUS = 10;

/* ------------------------------------------------------------------ colour */

type RGB = { r: number; g: number; b: number };

const BLACK: RGB = { r: 0, g: 0, b: 0 };

/** `#rgb` / `#rrggbb` / `rgb(r, g, b)` / `rgba(r, g, b, a)` as a plain triple. */
function rgbOf(value: string, fallback: RGB = BLACK): RGB {
  const text = (value || "").trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text);
  if (hex) {
    const digits = hex[1].length === 3 ? hex[1].split("").map((c) => c + c).join("") : hex[1];
    return {
      r: parseInt(digits.slice(0, 2), 16),
      g: parseInt(digits.slice(2, 4), 16),
      b: parseInt(digits.slice(4, 6), 16),
    };
  }
  const parts = /^rgba?\(([^)]+)\)$/i.exec(text);
  if (parts) {
    const [r, g, b, a] = parts[1].split(/[,\s/]+/).filter(Boolean).map(Number);
    if ([r, g, b].every((n) => Number.isFinite(n))) {
      // A fully transparent colour is a measurement that failed, not a choice.
      if (Number.isFinite(a) && a === 0) return fallback;
      return { r, g, b };
    }
  }
  return fallback;
}

function css(c: RGB, alpha = 1): string {
  return alpha >= 1 ? `rgb(${c.r}, ${c.g}, ${c.b})` : `rgba(${c.r}, ${c.g}, ${c.b}, ${alpha})`;
}

/** `weight` is how much of `toward` is mixed into `from`. */
function mix(from: RGB, toward: RGB, weight: number): RGB {
  const t = Math.max(0, Math.min(1, weight));
  return {
    r: Math.round(from.r + (toward.r - from.r) * t),
    g: Math.round(from.g + (toward.g - from.g) * t),
    b: Math.round(from.b + (toward.b - from.b) * t),
  };
}

interface Palette {
  page: RGB;
  surface: RGB;
  ink: RGB;
  secondary: RGB;
  quiet: RGB;
  border: RGB;
  good: RGB;
  bad: RGB;
  mid: RGB;
  warning: RGB;
}

interface TypeScale {
  micro: number;
  label: number;
  small: number;
  body: number;
  strong: number;
  big: number;
  head: number;
  display: number;
  hero: number;
}

interface SpaceScale {
  s1: number;
  s2: number;
  s3: number;
  s4: number;
  s5: number;
  s6: number;
}

interface PageTokens {
  theme: ExportPageTheme;
  palette: Palette;
  type: TypeScale;
  space: SpaceScale;
  family: string;
}

/**
 * The documented Obsidian values `styles.css` builds on, used only when the
 * cascade cannot be read (a DOM-less host, a harness without the stylesheet).
 * They are the same numbers, not a second palette.
 */
const FALLBACK_TOKENS: Record<ExportPageTheme, Palette> = {
  dark: {
    page: { r: 0x19, g: 0x19, b: 0x19 },
    surface: { r: 0x26, g: 0x26, b: 0x26 },
    ink: { r: 0xdc, g: 0xdd, b: 0xde },
    secondary: { r: 0xa8, g: 0xae, b: 0xb4 },
    quiet: { r: 0x8a, g: 0x90, b: 0x99 },
    border: { r: 0x42, g: 0x42, b: 0x42 },
    good: { r: 0x34, g: 0xd1, b: 0x7a },
    bad: { r: 0xff, g: 0x5d, b: 0x48 },
    mid: { r: 0xd9, g: 0xa4, b: 0x41 },
    warning: { r: 0xe9, g: 0x97, b: 0x3f },
  },
  light: {
    page: { r: 0xff, g: 0xff, b: 0xff },
    surface: { r: 0xf6, g: 0xf6, b: 0xf6 },
    ink: { r: 0x22, g: 0x22, b: 0x22 },
    secondary: { r: 0x5c, g: 0x5c, b: 0x5c },
    quiet: { r: 0x60, g: 0x60, b: 0x60 },
    border: { r: 0xe4, g: 0xe4, b: 0xe4 },
    good: { r: 0x18, g: 0x7a, b: 0x43 },
    bad: { r: 0xb3, g: 0x26, b: 0x1e },
    mid: { r: 0x80, g: 0x50, b: 0x00 },
    warning: { r: 0xec, g: 0x75, b: 0x00 },
  },
};

const FALLBACK_TYPE: TypeScale = { micro: 9.5, label: 10, small: 11, body: 12.5, strong: 13.5, big: 15, head: 19, display: 24, hero: 28 };
const FALLBACK_SPACE: SpaceScale = { s1: 4, s2: 8, s3: 12, s4: 16, s5: 24, s6: 32 };
const FALLBACK_FAMILY = "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Inter', sans-serif";

/**
 * Read the app's own tokens out of the cascade for one theme.
 *
 * A hidden `.tj-app.theme-<theme>` probe is the only honest way to ask "what
 * would this theme actually paint?". The token values in `styles.css` are chains
 * (`--tj-tone-good` → `--color-green-bright` → a hex, or a `color-mix` for
 * Light's quietest text), and `getComputedStyle().getPropertyValue()` hands a
 * custom property back unresolved. Assigning the token to a real property and
 * reading *that* computed value resolves the chain, including `color-mix`.
 *
 * Colour is read through only when the page's theme is the app's own theme: the
 * product scopes its Light ramp to `body.theme-light .tj-app`, and a probe
 * cannot put the host body into the other theme without touching the user's
 * workspace. So the app's theme is read as it paints, and the other theme is
 * painted from the same documented values `styles.css` assigns it. Type, spacing
 * and the typeface are theme-independent and always read from the cascade.
 *
 * The probe is attached, read and removed before anything is painted; it is
 * invisible, out of flow, and never enters the accessibility tree.
 */
export function readPageTokens(theme: ExportPageTheme): PageTokens {
  const fallback: PageTokens = {
    theme,
    palette: FALLBACK_TOKENS[theme],
    type: scaledType(FALLBACK_TYPE, EXPORT_SCALE),
    space: scaledSpace(FALLBACK_SPACE, EXPORT_SCALE),
    family: FALLBACK_FAMILY,
  };
  if (typeof document === "undefined" || !document.body) return fallback;
  const probe = document.createElement("span");
  probe.className = `tj-app theme-${theme}`;
  probe.setAttribute("aria-hidden", "true");
  probe.style.cssText = "position:absolute;left:-10000px;top:0;width:0;height:0;margin:0;padding:0;border:0;pointer-events:none;visibility:hidden;";
  document.body.appendChild(probe);
  try {
    const computed = (): CSSStyleDeclaration => getComputedStyle(probe);
    const color = (token: string, fallbackColor: RGB): RGB => {
      probe.style.color = `var(${token}, ${css(fallbackColor)})`;
      return rgbOf(computed().color, fallbackColor);
    };
    const size = (token: string, fallbackPx: number): number => {
      probe.style.fontSize = `var(${token}, ${fallbackPx}px)`;
      const value = parseFloat(computed().fontSize);
      return Number.isFinite(value) && value > 0 ? value : fallbackPx;
    };
    const space = (token: string, fallbackPx: number): number => {
      probe.style.paddingTop = `var(${token}, ${fallbackPx}px)`;
      const value = parseFloat(computed().paddingTop);
      return Number.isFinite(value) && value > 0 ? value : fallbackPx;
    };
    const type: TypeScale = scaledType({
      micro: size("--tj-fs-micro", FALLBACK_TYPE.micro),
      label: size("--tj-fs-label", FALLBACK_TYPE.label),
      small: size("--tj-fs-small", FALLBACK_TYPE.small),
      body: size("--tj-fs-body", FALLBACK_TYPE.body),
      strong: size("--tj-fs-strong", FALLBACK_TYPE.strong),
      big: size("--tj-fs-big", FALLBACK_TYPE.big),
      head: size("--tj-fs-head", FALLBACK_TYPE.head),
      display: size("--tj-fs-display", FALLBACK_TYPE.display),
      hero: size("--tj-fs-hero", FALLBACK_TYPE.hero),
    }, EXPORT_SCALE);
    const spaceScale: SpaceScale = scaledSpace({
      s1: space("--tj-sp-1", FALLBACK_SPACE.s1),
      s2: space("--tj-sp-2", FALLBACK_SPACE.s2),
      s3: space("--tj-sp-3", FALLBACK_SPACE.s3),
      s4: space("--tj-sp-4", FALLBACK_SPACE.s4),
      s5: space("--tj-sp-5", FALLBACK_SPACE.s5),
      s6: space("--tj-sp-6", FALLBACK_SPACE.s6),
    }, EXPORT_SCALE);
    const family = computed().fontFamily?.trim() || FALLBACK_FAMILY;
    const hostTheme: ExportPageTheme = document.body.classList.contains("theme-light") ? "light" : "dark";
    if (hostTheme !== theme) {
      return { theme, palette: FALLBACK_TOKENS[theme], type, space: spaceScale, family };
    }
    const base = FALLBACK_TOKENS[theme];
    const palette: Palette = {
      page: color("--background-primary", base.page),
      surface: color("--background-secondary", base.surface),
      ink: color("--tj-fg-1", base.ink),
      secondary: color("--tj-fg-2", base.secondary),
      quiet: color("--tj-fg-3", base.quiet),
      border: color("--background-modifier-border", base.border),
      good: color("--tj-tone-good", base.good),
      bad: color("--tj-tone-bad", base.bad),
      mid: color("--tj-tone-mid", base.mid),
      warning: color("--text-warning", base.warning),
    };
    return { theme, palette, type, space: spaceScale, family };
  } catch {
    return fallback;
  } finally {
    probe.remove();
  }
}

function scaledType(type: TypeScale, factor: number): TypeScale {
  const out = {} as TypeScale;
  for (const key of Object.keys(type) as Array<keyof TypeScale>) out[key] = Math.round(type[key] * factor * 10) / 10;
  return out;
}

function scaledSpace(space: SpaceScale, factor: number): SpaceScale {
  const out = {} as SpaceScale;
  for (const key of Object.keys(space) as Array<keyof SpaceScale>) out[key] = Math.round(space[key] * factor);
  return out;
}

/* ----------------------------------------------------------------- content */

export type ExportPageTone = "good" | "bad" | "neutral";

export interface ExportPageBadge {
  text: string;
  kind: "direction" | "setup" | "review";
  direction?: "long" | "short";
  state?: string;
}

export interface ExportPageFigure {
  label: string;
  value: string;
  tone: ExportPageTone;
}

export interface ExportPageRow {
  label: string;
  value: string;
  tone?: ExportPageTone;
}

export interface ExportPagePrompt {
  label: string;
  markdown: string;
}

export interface ExportPageReview {
  rating: number;
  /** The declared state as one line, or "" when nothing was declared. */
  psychology: string;
  mistakes: string;
  prompts: ExportPagePrompt[];
}

export interface ExportPageContent {
  symbol: string;
  when: string;
  badges: ExportPageBadge[];
  figures: ExportPageFigure[];
  rows: ExportPageRow[];
  review: ExportPageReview | null;
  account: string;
  exported: string;
}

/**
 * The page's content, decided once and independent of any canvas.
 *
 * Kept separate from the painter so the rules that matter — which rows exist,
 * what is masked, which prompt is long — are testable without a browser. Every
 * money string is built here through `money()`, so no dollar figure can reach a
 * canvas by another road.
 */
export function exportPageContent(t: Trade, zone: string, opts: ExportPageOptions): ExportPageContent {
  const hidden = !opts.includeMoney;
  const money = (value: number): string => hidden ? MASK : fmtMoney2(value);
  // Costs and risk are sizes, not results: the app writes them unsigned, so the
  // page does too (a "+$150.00 at risk" would read like a gain).
  const moneyAbs = (value: number): string => hidden ? MASK : fmtMoneyAbs(value, 2);
  const prose = (value: string | undefined | null): string => {
    const text = (value ?? "").trim();
    return hidden ? maskExportMoney(text) : text;
  };
  const directionLabel = t.direction === "long" ? "Long" : t.direction === "short" ? "Short" : "—";
  const status = reviewStatus(t);

  const badges: ExportPageBadge[] = [];
  if (t.direction === "long" || t.direction === "short") {
    badges.push({ text: directionLabel, kind: "direction", direction: t.direction });
  }
  const setup = prose(strategiesOf(t).join(" · ") || t.setup || "");
  if (setup) badges.push({ text: setup, kind: "setup" });
  badges.push({ text: status.label, kind: "review", state: status.state });

  const figures: ExportPageFigure[] = [];
  const net = netPnl(t);
  const hasNet = Number.isFinite(net);
  figures.push({
    label: "Net P&L",
    value: hasNet ? money(net) : "—",
    // A masked figure keeps no tone: green or red would still say whether the
    // trade won, which is the one thing the mask exists to hide.
    tone: hasNet && !hidden ? (net > 0 ? "good" : net < 0 ? "bad" : "neutral") : "neutral",
  });
  const points = maxExitPoints(t);
  if (typeof points === "number" && Number.isFinite(points)) {
    figures.push({ label: "Max points", value: `${points >= 0 ? "+" : ""}${points.toFixed(2)} pts`, tone: points > 0 ? "good" : points < 0 ? "bad" : "neutral" });
  }
  const risk = recordedRisk(t, { includeAssumed: true });
  const hasRisk = risk !== null && Number.isFinite(risk) && risk > 0;
  const rText = (value: number | null): string => value === null ? "—" : `${value >= 0 ? "+" : ""}${value.toFixed(2)}R`;
  if (hasRisk) {
    const avg = Number.isFinite(t.pnl) ? t.pnl / (risk as number) : null;
    const max = maxExitR(t, risk as number);
    figures.push({ label: "R (avg)", value: rText(avg), tone: avg !== null && avg > 0 ? "good" : avg !== null && avg < 0 ? "bad" : "neutral" });
    figures.push({ label: "R (max)", value: rText(max), tone: max !== null && max > 0 ? "good" : max !== null && max < 0 ? "bad" : "neutral" });
  }
  const hold = holdFmtOf(t);
  if (hold && hold !== "—") figures.push({ label: "Hold time", value: hold, tone: "neutral" });

  // Execution & Risk: only the rows this note actually carries. A row that would
  // read "—" is an empty shell on a page, so it is left out instead.
  const rows: ExportPageRow[] = [];
  const entry = fmtPrice(t.entryPrice);
  const exit = fmtPrice(t.exitPrice);
  if (entry !== "—" || exit !== "—") rows.push({ label: "Entry → Exit", value: `${entry} → ${exit}` });
  if (Number.isFinite(t.quantity) && Number(t.quantity) > 0) rows.push({ label: "Contracts", value: String(t.quantity) });
  if (Number.isFinite(t.pnl)) rows.push({ label: "Gross P&L", value: money(t.pnl), tone: hidden ? "neutral" : t.pnl > 0 ? "good" : t.pnl < 0 ? "bad" : "neutral" });
  if (hasRecordedCosts(t)) rows.push({ label: "Fees", value: moneyAbs((t.commission || 0) + (t.fees || 0)) });
  if (Number.isFinite(t.stopLoss) && Number(t.stopLoss) > 0) rows.push({ label: "Stop", value: fmtPrice(t.stopLoss) });
  if (hasRisk) rows.push({ label: "Risk", value: moneyAbs(risk as number) });
  const session = prose(sessionLabel(t, zone));
  if (session) rows.push({ label: "Session", value: session });
  const strategy = prose(strategiesOf(t).join(" · ") || t.setup || "");
  if (strategy) rows.push({ label: "Strategy", value: strategy });

  const rating = Number.isFinite(t.rating) && Number(t.rating) > 0 ? Math.round(Math.min(5, Number(t.rating))) : 0;
  const psychologyTags = normalizeTags(psychologyTagsOf(t)).map((tag) => prose(tag)).filter(Boolean);
  const mistakeTags = normalizeTags(mistakeTagsOf(t)).map((tag) => prose(tag)).filter(Boolean);
  const psychology = psychologyTags.length ? psychologyTags.join(" · ") : t.psychologyAcknowledged === true ? "No psychology state" : "";
  const mistakes = mistakeTags.length ? mistakeTags.join(" · ") : t.mistakesAcknowledged === true ? "No execution issue" : "";
  const prompts: ExportPagePrompt[] = [];
  const happened = prose(t.review_what_happened);
  if (happened) prompts.push({ label: "What happened", markdown: happened });
  const repeat = prose(t.review_repeat_change);
  if (repeat) prompts.push({ label: "What would you repeat or change?", markdown: repeat });
  const review: ExportPageReview | null = rating || psychology || mistakes || prompts.length
    ? { rating, psychology, mistakes, prompts }
    : null;

  const when = tradeWhen(t, zone, opts.dateFormat);
  return {
    symbol: t.symbol || "—",
    when,
    badges,
    figures,
    rows,
    review,
    account: t.account || "",
    exported: `Exported ${formatDate(isoDay(opts.exportedAt ?? new Date()), "D MMM YYYY")}`,
  };
}

function isoDay(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/** An amount written as a word: "300 USD", "EUR 5.00", "12 dollars". */
const CURRENCY_WORD = /\b(?:\d[\d,]*(?:\.\d+)?\s*(?:USD|EUR|GBP|JPY|dollars?|euros?|pounds?)|(?:USD|EUR|GBP|JPY)\s*\d[\d,]*(?:\.\d+)?)\b/gi;

/**
 * The mask for the trader's own prose.
 *
 * `maskMoneyIn` is the screen's rule and this starts there, so the page never
 * shows less than the app does. It then also masks an amount written with a
 * currency word rather than a symbol ("300 USD"), exactly as the Trade Card's
 * export already did: a picture has no privacy toggle, so the export is the one
 * place allowed to be stricter than the page it came from.
 */
function maskExportMoney(text: string): string {
  return maskMoneyIn(text).replace(CURRENCY_WORD, MASK);
}

/** The trade's own date and time, with the zone abbreviated the way the card does. */
function tradeWhen(t: Trade, zone: string, dateFormat?: string): string {
  const date = formatDate(t.date, dateFormat);
  const time = (t.entryTime || "").slice(0, 5);
  let zoneLabel = t.timezone || zone;
  if (zoneLabel) {
    try {
      const instant = new Date(`${t.date}T${t.entryTime || "12:00:00"}${/Z|[+-]\d\d:?\d\d$/.test(t.entryTime || "") ? "" : "Z"}`);
      if (Number.isFinite(instant.getTime())) {
        zoneLabel = new Intl.DateTimeFormat("en-US", { timeZone: zoneLabel, timeZoneName: "short" })
          .formatToParts(instant)
          .find((part) => part.type === "timeZoneName")?.value || zoneLabel;
      }
    } catch { /* Keep the recorded zone name when it cannot be abbreviated. */ }
  }
  return [date, time, zoneLabel].filter(Boolean).join(" · ");
}

/* -------------------------------------------------------------- primitives */

interface Ink {
  size: number;
  weight?: number;
  color: RGB;
  align?: CanvasTextAlign;
}

function fontOf(tokens: PageTokens, size: number, weight = 500, italic = false): string {
  return `${italic ? "italic " : ""}${weight} ${size}px ${tokens.family}`;
}

function put(ctx: CanvasRenderingContext2D, tokens: PageTokens, value: string, x: number, y: number, ink: Ink): number {
  ctx.font = fontOf(tokens, ink.size, ink.weight ?? 500);
  ctx.fillStyle = css(ink.color);
  ctx.textAlign = ink.align ?? "left";
  ctx.textBaseline = "top";
  ctx.fillText(value, x, y);
  return ctx.measureText(value).width;
}

function widthOf(ctx: CanvasRenderingContext2D, tokens: PageTokens, value: string, size: number, weight = 500): number {
  ctx.font = fontOf(tokens, size, weight);
  return ctx.measureText(value).width;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, radius: number): void {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
}

function card(ctx: CanvasRenderingContext2D, tokens: PageTokens, x: number, y: number, w: number, h: number): void {
  roundRect(ctx, x, y, w, h, CARD_RADIUS);
  ctx.fillStyle = css(tokens.palette.surface);
  ctx.fill();
  ctx.strokeStyle = css(tokens.palette.border);
  ctx.lineWidth = 1;
  ctx.stroke();
}

function hairline(ctx: CanvasRenderingContext2D, tokens: PageTokens, x: number, y: number, w: number): void {
  ctx.beginPath();
  ctx.moveTo(x, y + 0.5);
  ctx.lineTo(x + w, y + 0.5);
  ctx.strokeStyle = css(tokens.palette.border);
  ctx.lineWidth = 1;
  ctx.stroke();
}

/* ------------------------------------------------------------------- atoms */

interface Atom {
  h: number;
  gapBefore: number;
  label: string;
  draw: (ctx: CanvasRenderingContext2D, x: number, y: number, w: number) => void;
}

/* --- header --------------------------------------------------------- */

function headerAtom(content: ExportPageContent, tokens: PageTokens, ctx: CanvasRenderingContext2D, w: number): Atom {
  const { type, space, palette } = tokens;
  const titleH = type.display + space.s2;
  const whenLines = wrapCardText(ctx, content.when, w);
  const whenH = whenLines.length * Math.round(type.body * 1.45) + space.s3;
  const pills = content.badges.map((badge) => pillMetrics(ctx, tokens, badge.text));
  const pillH = pills.length ? Math.max(...pills.map((p) => p.h)) : 0;
  const height = titleH + whenH + pillH;

  return {
    h: height,
    gapBefore: 0,
    label: "the header",
    draw: (c, x, y) => {
      put(c, tokens, content.symbol, x, y, { size: type.display, weight: 700, color: palette.ink });
      let top = y + titleH;
      for (const line of whenLines) {
        put(c, tokens, line, x, top, { size: type.body, weight: 500, color: palette.secondary });
        top += Math.round(type.body * 1.45);
      }
      let left = x;
      content.badges.forEach((badge, index) => {
        const metric = pills[index];
        drawPill(c, tokens, badge, left, y + titleH + whenH, metric);
        left += metric.w + space.s2;
      });
    },
  };
}

function pillMetrics(ctx: CanvasRenderingContext2D, tokens: PageTokens, text: string): { w: number; h: number; textW: number } {
  const textW = widthOf(ctx, tokens, text.toUpperCase(), tokens.type.label, 700);
  return {
    w: Math.round(textW + tokens.space.s3 * 2),
    h: Math.round(tokens.type.label * 1.45 + tokens.space.s2),
    textW,
  };
}

function badgeColors(tokens: PageTokens, badge: ExportPageBadge, theme: ExportPageTheme): { text: RGB; border: RGB; fill: RGB } {
  const { palette } = tokens;
  // Light mode washes the direction badge out to the ordinary text ramp — the
  // product's own rule, because a bright green chip on white shouts.
  if (theme === "light" && badge.kind === "direction") {
    return { text: palette.secondary, border: palette.border, fill: mix(palette.surface, palette.quiet, 0.1) };
  }
  const tone = badge.kind === "direction"
    ? badge.direction === "short" ? palette.bad : palette.good
    : badge.kind === "review"
      ? badge.state === "reviewed" || badge.state === "legacy-marked-reviewed" ? palette.good : palette.mid
      : palette.secondary;
  return { text: tone, border: mix(tone, palette.page, 0.65), fill: mix(palette.page, tone, 0.1) };
}

function drawPill(ctx: CanvasRenderingContext2D, tokens: PageTokens, badge: ExportPageBadge, x: number, y: number, metric: { w: number; h: number }): void {
  const colors = badgeColors(tokens, badge, tokens.theme);
  roundRect(ctx, x, y, metric.w, metric.h, PILL_RADIUS);
  ctx.fillStyle = css(colors.fill);
  ctx.fill();
  ctx.strokeStyle = css(colors.border);
  ctx.lineWidth = 1;
  ctx.stroke();
  put(ctx, tokens, badge.text.toUpperCase(), x + metric.w / 2, y + (metric.h - tokens.type.label * 1.45) / 2, {
    size: tokens.type.label,
    weight: 700,
    color: colors.text,
    align: "center",
  });
}

/* --- key figures ----------------------------------------------------- */

function figuresAtom(content: ExportPageContent, tokens: PageTokens, ctx: CanvasRenderingContext2D, w: number): Atom {
  const { type, space, palette } = tokens;
  const pad = space.s4;
  const inner = w - pad * 2;
  const hero = content.figures[0];
  const rest = content.figures.slice(1);
  const heroH = type.label + Math.round(space.s1 * 1.5) + Math.round(type.hero * 1.1);
  const cellW = rest.length ? (inner - (rest.length - 1) * space.s4) / rest.length : 0;
  const cellLineH = Math.round(type.big * 1.25);
  const cells = rest.map((figure) => ({
    figure,
    lines: wrapCardText(ctx, figure.value, cellW),
  }));
  const cellRows = cells.length ? Math.max(...cells.map((cell) => cell.lines.length)) : 0;
  const detailH = rest.length ? space.s4 + 1 + space.s4 + type.label + space.s1 + cellRows * cellLineH : 0;
  const height = pad * 2 + heroH + detailH;

  return {
    h: height,
    gapBefore: SECTION_GAP,
    label: "the key figures",
    draw: (c, x, y) => {
      card(c, tokens, x, y, w, height);
      const left = x + pad;
      let top = y + pad;
      put(c, tokens, hero.label.toUpperCase(), left, top, { size: type.label, weight: 600, color: palette.quiet });
      top += type.label + Math.round(space.s1 * 1.5);
      put(c, tokens, hero.value, left, top, {
        size: type.hero,
        weight: 700,
        color: hero.tone === "good" ? palette.good : hero.tone === "bad" ? palette.bad : palette.ink,
      });
      if (!rest.length) return;
      top += Math.round(type.hero * 1.1) + space.s4;
      hairline(c, tokens, left, top, inner);
      top += 1 + space.s4;
      cells.forEach((cell, index) => {
        const cellX = left + index * (cellW + space.s4);
        put(c, tokens, cell.figure.label.toUpperCase(), cellX, top, { size: type.label, weight: 600, color: palette.quiet });
        let lineTopY = top + type.label + space.s1;
        const color = cell.figure.tone === "good" ? palette.good : cell.figure.tone === "bad" ? palette.bad : palette.ink;
        for (const line of cell.lines) {
          put(c, tokens, line, cellX, lineTopY, { size: type.big, weight: 600, color });
          lineTopY += cellLineH;
        }
      });
    },
  };
}

/* --- execution & risk ------------------------------------------------ */

function execAtom(content: ExportPageContent, tokens: PageTokens, ctx: CanvasRenderingContext2D, w: number): Atom | null {
  if (!content.rows.length) return null;
  const { type, space, palette } = tokens;
  const pad = space.s4;
  const inner = w - pad * 2;
  const titleH = type.small + space.s3;
  const rowLineH = Math.round(type.body * 1.35);
  const rowGap = space.s2;
  // One column, one right edge. A two-column grid made three ragged vertical
  // alignments out of eight mixed values (a number, a price pair, a strategy
  // name), and the eye had to re-anchor on every row.
  const gutter = Math.min(space.s6 * 2.6, inner * 0.34);
  const valueW = inner - gutter;

  // Entry → Exit leads: it is the shape of the trade, not one more fact.
  const lead = content.rows[0];
  const leadH = Math.round(type.strong * 1.35) + space.s3;
  const rows = content.rows.slice(1).map((row) => ({ row, lines: wrapCardText(ctx, row.value, valueW) }));
  const rowsH = rows.reduce((sum, entry) => sum + entry.lines.length * rowLineH, 0) + rowGap * Math.max(0, rows.length - 1);
  const height = pad * 2 + titleH + leadH + rowsH;

  return {
    h: height,
    gapBefore: SECTION_GAP,
    label: "Execution & Risk",
    draw: (c, x, y) => {
      card(c, tokens, x, y, w, height);
      const left = x + pad;
      let top = y + pad;
      put(c, tokens, "EXECUTION & RISK", left, top, { size: type.small, weight: 600, color: palette.quiet });
      top += titleH;
      put(c, tokens, lead.label.toUpperCase(), left, top + Math.round((type.strong * 1.35 - type.label) / 2), { size: type.label, weight: 600, color: palette.quiet });
      put(c, tokens, lead.value, left + inner, top, { size: type.strong, weight: 600, color: palette.ink, align: "right" });
      top += leadH;
      hairline(c, tokens, left, top - Math.round(space.s3 / 2), inner);
      rows.forEach((entry) => {
        put(c, tokens, entry.row.label.toUpperCase(), left, top + Math.round((rowLineH - type.label) / 2), { size: type.label, weight: 600, color: palette.quiet });
        const color = entry.row.tone === "good" ? palette.good : entry.row.tone === "bad" ? palette.bad : palette.ink;
        entry.lines.forEach((line, lineIndex) => {
          put(c, tokens, line, left + inner, top + lineIndex * rowLineH, { size: type.body, weight: 600, color, align: "right" });
        });
        top += entry.lines.length * rowLineH + rowGap;
      });
    },
  };
}

/* --- review ---------------------------------------------------------- */

type ReviewSegment = {
  h: number;
  /** The prompt this segment belongs to; used for the continuation note and the report. */
  label: string;
  draw: (ctx: CanvasRenderingContext2D, x: number, y: number, w: number) => void;
};

function reviewHeadSegment(review: ExportPageReview, tokens: PageTokens, ctx: CanvasRenderingContext2D, w: number): ReviewSegment | null {
  const { type, space, palette } = tokens;
  const rows: Array<{ label: string; value: string }> = [];
  if (review.psychology) rows.push({ label: "Psychology", value: review.psychology });
  if (review.mistakes) rows.push({ label: "Mistakes", value: review.mistakes });
  const gutter = Math.min(space.s6 * 4, w * 0.32);
  const valueW = w - gutter;
  const wrapped = rows.map((row) => ({ ...row, lines: wrapCardText(ctx, row.value, valueW) }));
  const lineH = Math.round(type.body * 1.4);
  const ratingH = review.rating ? Math.round(type.head * 1.15) + space.s2 : 0;
  const rowsH = wrapped.reduce((sum, row) => sum + row.lines.length * lineH + space.s2, 0);
  const height = ratingH + rowsH + (rowsH ? space.s1 : 0);

  if (!height) return null;
  return {
    h: height,
    label: "the review",
    draw: (c, x, y) => {
      let top = y;
      if (review.rating) {
        put(c, tokens, "SELF-RATING", x, top + Math.round((type.head - type.label) / 2), { size: type.label, weight: 600, color: palette.quiet });
        // Filled stars carry the weight; the empty ones are structure, not text.
        const starGap = space.s1;
        let starX = x + gutter;
        const starW = widthOf(c, tokens, "★", type.head, 500);
        for (let index = 0; index < 5; index++) {
          put(c, tokens, index < review.rating ? "★" : "☆", starX, top, {
            size: type.head,
            weight: 500,
            color: index < review.rating ? palette.warning : palette.quiet,
          });
          starX += starW + starGap;
        }
        top += ratingH;
      }
      wrapped.forEach((row) => {
        put(c, tokens, row.label.toUpperCase(), x, top + Math.round((lineH - type.label) / 2), { size: type.label, weight: 600, color: palette.quiet });
        row.lines.forEach((line, index) => {
          put(c, tokens, line, x + gutter, top + index * lineH, { size: type.body, weight: 500, color: palette.ink });
        });
        top += row.lines.length * lineH + space.s2;
      });
    },
  };
}

function promptSegment(prompt: ExportPagePrompt, lines: ReviewLine[], continued: boolean, tokens: PageTokens): ReviewSegment {
  const { type, space, palette } = tokens;
  const labelH = type.label + space.s2;
  const textH = reviewTextHeight(lines);
  return {
    h: labelH + textH,
    label: `the review's “${prompt.label}”`,
    draw: (c, x, y, w) => {
      const label = continued ? `${prompt.label.toUpperCase()} · CONTINUED` : prompt.label.toUpperCase();
      put(c, tokens, label, x, y, { size: type.label, weight: 600, color: palette.quiet });
      drawReviewText(c, lines, x, y + labelH, w, css(palette.ink), { bodySize: type.body });
    },
  };
}

/* --- prints ---------------------------------------------------------- */

function contain(img: HTMLImageElement, x: number, y: number, w: number, h: number): { x: number; y: number; w: number; h: number } {
  const scale = Math.min(w / img.naturalWidth, h / img.naturalHeight);
  const drawnW = img.naturalWidth * scale;
  const drawnH = img.naturalHeight * scale;
  return { x: x + (w - drawnW) / 2, y: y + (h - drawnH) / 2, w: drawnW, h: drawnH };
}

function printFrame(ctx: CanvasRenderingContext2D, tokens: PageTokens, x: number, y: number, w: number, h: number, print: ExportPagePrint): void {
  roundRect(ctx, x, y, w, h, PRINT_RADIUS);
  ctx.fillStyle = css(tokens.palette.surface);
  ctx.fill();
  ctx.save();
  roundRect(ctx, x, y, w, h, PRINT_RADIUS);
  ctx.clip();
  const box = contain(print.image, x, y, w, h);
  ctx.drawImage(print.image, box.x, box.y, box.w, box.h);
  ctx.restore();
  roundRect(ctx, x, y, w, h, PRINT_RADIUS);
  ctx.strokeStyle = css(tokens.palette.border);
  ctx.lineWidth = 1;
  ctx.stroke();
}

function leadPrintAtom(print: ExportPagePrint, tokens: PageTokens, w: number, maxHeight: number, showEyebrow: boolean): Atom {
  const { type, space, palette } = tokens;
  const eyebrowH = showEyebrow ? type.small + space.s3 : 0;
  const natural = w * print.image.naturalHeight / print.image.naturalWidth;
  const frameH = Math.round(Math.min(natural, maxHeight));
  const frameW = Math.round(Math.min(w, frameH * print.image.naturalWidth / print.image.naturalHeight));
  const height = eyebrowH + frameH;
  return {
    h: height,
    gapBefore: SECTION_GAP,
    label: "the chosen print",
    draw: (c, x, y) => {
      if (showEyebrow) put(c, tokens, "PRINTS", x, y, { size: type.small, weight: 600, color: palette.quiet });
      // The print sits on the page's one left axis, under its own label, so a
      // portrait chart reads as a figure in the column rather than a thing
      // floating in the middle of it.
      printFrame(c, tokens, x, y + eyebrowH, frameW, frameH, print);
    },
  };
}

function thumbRowAtom(prints: ExportPagePrint[], tokens: PageTokens, w: number, height: number): Atom {
  const { space } = tokens;
  const gap = space.s3;
  // One height for the row, each card at its own shape: an 8:3 chart and a
  // 0.64:1 chart share a top and a bottom edge, no card is letterboxed, and no
  // image is cropped. The row grows until it spans the column (or reaches its
  // height), so the strip reads as a row of prints rather than a cluster with
  // air beside it.
  const aspects = prints.map((print) => print.image.naturalWidth / print.image.naturalHeight);
  const fillHeight = (w - gap * Math.max(0, prints.length - 1)) / aspects.reduce((sum, aspect) => sum + aspect, 0);
  const rowH = Math.round(Math.min(height, fillHeight));
  const shapes = prints.map((print, index) => ({ w: rowH * aspects[index], h: rowH }));
  return {
    h: rowH,
    gapBefore: space.s3,
    label: "the other prints",
    draw: (c, x, y) => {
      let left = x;
      prints.forEach((print, index) => {
        const shape = shapes[index];
        printFrame(c, tokens, left, y, shape.w, shape.h, print);
        left += shape.w + gap;
      });
    },
  };
}

/* --------------------------------------------------------------- the page */

const CARD_TITLE = "REVIEW";

/** A review to place: its declared state, then each prompt's measured lines. */
interface ReviewFlow {
  kind: "review";
  head: ReviewSegment | null;
  prompts: Array<{ prompt: ExportPagePrompt; lines: ReviewLine[] }>;
}

/** A block the composer places on a sheet, either whole or a review it may split. */
type FlowItem = { kind: "atom"; atom: Atom } | ReviewFlow;

/**
 * Measure every block, leaving the review as measured lines rather than a card.
 *
 * A story places its review as one card; A4 has to know how many lines fit in
 * what is left of the sheet, so the review stays a list of lines until the
 * composer asks for a card of a given height. That is the difference between a
 * second sheet that continues the review and a third sheet holding one orphaned
 * paragraph.
 */
function measurePage(
  content: ExportPageContent,
  prints: ExportPagePrint[],
  opts: ExportPageOptions,
  tokens: PageTokens,
  ctx: CanvasRenderingContext2D,
  w: number,
): FlowItem[] {
  const { type, space } = tokens;
  const items: FlowItem[] = [
    { kind: "atom", atom: headerAtom(content, tokens, ctx, w) },
    { kind: "atom", atom: figuresAtom(content, tokens, ctx, w) },
  ];
  const exec = execAtom(content, tokens, ctx, w);
  if (exec) items.push({ kind: "atom", atom: exec });

  if (content.review) {
    const head = reviewHeadSegment(content.review, tokens, ctx, w - space.s4 * 2);
    const prompts = content.review.prompts.map((prompt) => ({
      prompt,
      lines: measureReviewText(ctx, prompt.markdown, w - space.s4 * 2, {
        bodySize: type.body,
        leading: Math.round(type.body * 0.55),
      }),
    })).filter((entry) => entry.lines.length > 0);
    if (head || prompts.length) items.push({ kind: "review", head, prompts });
  }

  if (prints.length) {
    const primaryIndex = prints.findIndex((print) => print.index === opts.primaryPrint);
    const chosen = primaryIndex >= 0 ? prints[primaryIndex] : prints[0];
    const others = prints.filter((print) => print !== chosen);
    // A wide chart fills the column; a portrait one is capped by height, so it
    // stays a whole image rather than a sliver or a crop. The A4 cap is set so a
    // 16:9 print still spans the full column, and the review keeps its room.
    const maxLead = Math.round(PAGE_FRAMES[opts.size].minHeight * (opts.size === "story" ? 0.42 : 0.34));
    items.push({ kind: "atom", atom: leadPrintAtom(chosen, tokens, w, maxLead, true) });
    const thumbH = Math.round(PAGE_FRAMES[opts.size].minHeight * (opts.size === "story" ? 0.14 : 0.16));
    for (let index = 0; index < others.length; index += 2) {
      items.push({ kind: "atom", atom: thumbRowAtom(others.slice(index, index + 2), tokens, w, thumbH) });
    }
  }
  return items;
}

/**
 * Build the tallest review card that fits in `room`, splitting a long prompt
 * between its own measured lines. Returns null when not even the first segment
 * fits — the caller then moves to a fresh sheet.
 */
function buildReviewCard(
  head: ReviewSegment | null,
  prompts: ReviewFlow["prompts"],
  startPrompt: number,
  startFrom: number,
  room: number,
  title: string,
  tokens: PageTokens,
  w: number,
): { atom: Atom; promptIndex: number; from: number } | null {
  const { type, space } = tokens;
  const pad = space.s4;
  const titleH = type.small + space.s3;
  const gap = space.s4;
  const segments: ReviewSegment[] = [];
  let used = pad * 2 + titleH;
  const push = (segment: ReviewSegment): void => {
    used += (segments.length ? gap : 0) + segment.h;
    segments.push(segment);
  };
  if (head) {
    if (used + head.h > room) return null;
    push(head);
  }
  let promptIndex = startPrompt;
  let from = startFrom;
  while (promptIndex < prompts.length) {
    const { prompt, lines } = prompts[promptIndex];
    const continued = from > 0;
    const labelH = type.label + space.s2;
    const available = room - used - (segments.length ? gap : 0);
    const overhead = continued ? 0 : labelH;
    if (available <= overhead) break;
    let take = 0;
    let height = overhead;
    for (let index = from; index < lines.length; index++) {
      const step = lines[index].before + lines[index].height;
      if (height + step > available) break;
      height += step;
      take += 1;
    }
    if (!take) break;
    push(promptSegment(prompt, lines.slice(from, from + take), continued, tokens));
    const next = from + take;
    if (next < lines.length) {
      // The sheet ends inside this prompt; the rest carries on overleaf.
      from = next;
      break;
    }
    promptIndex += 1;
    from = 0;
  }
  if (!segments.length) return null;
  return { atom: makeReviewCard(segments, title, tokens, w), promptIndex, from };
}

function makeReviewCard(segments: ReviewSegment[], title: string, tokens: PageTokens, w: number): Atom {
  const { type, space, palette } = tokens;
  const pad = space.s4;
  const titleH = type.small + space.s3;
  const gap = space.s4;
  const height = pad * 2 + titleH + segments.reduce((sum, segment) => sum + segment.h, 0) + gap * Math.max(0, segments.length - 1);
  // The card is named for the prompt it opens with, so a page break can be
  // reported as "page 2 opens with the review's What happened".
  const opening = segments.find((segment) => segment.label !== "the review");
  return {
    h: height,
    gapBefore: SECTION_GAP,
    label: opening?.label ?? "the review",
    draw: (c, x, y) => {
      card(c, tokens, x, y, w, height);
      const left = x + pad;
      let top = y + pad;
      put(c, tokens, title, left, top, { size: type.small, weight: 600, color: palette.quiet });
      top += titleH;
      segments.forEach((segment, index) => {
        if (index > 0) {
          hairline(c, tokens, left, top - Math.round(gap / 2), w - pad * 2);
        }
        segment.draw(c, left, top, w - pad * 2);
        top += segment.h + gap;
      });
    },
  };
}

/* --------------------------------------------------------------- compose */

interface PagePlan {
  atoms: Array<{ atom: Atom; y: number }>;
  height: number;
  /** The lowest y an atom may reach; the footer lives below it. */
  bottom: number;
}

function footerSpaceOf(tokens: PageTokens): number {
  return tokens.space.s5 + Math.round(tokens.type.small * 1.4) + tokens.space.s3;
}

/** Every review of one page, as one card: a story has no reason to split. */
function wholeReview(item: ReviewFlow, tokens: PageTokens, w: number): Atom {
  const card = buildReviewCard(item.head, item.prompts, 0, 0, Infinity, CARD_TITLE, tokens, w);
  if (!card) throw new Error("The review could not be measured. Nothing was drawn.");
  return card.atom;
}

function composeStory(items: FlowItem[], tokens: PageTokens, w: number): PagePlan[] {
  const frame = PAGE_FRAMES.story;
  const margin = frame.margin;
  const atoms = items.map((item) => item.kind === "atom" ? item.atom : wholeReview(item, tokens, w));
  const contentH = atoms.reduce((sum, atom) => sum + atom.h + atom.gapBefore, 0);
  const footerSpace = footerSpaceOf(tokens);
  const natural = margin + contentH + footerSpace + margin;
  const height = Math.max(frame.minHeight, Math.ceil(natural));
  const spare = height - Math.ceil(natural);
  // A light trade should breathe, not float above a dead block: leftover height
  // is shared into the section gaps, but never more than one extra gap each, so
  // the rhythm stays the same page to page.
  const gaps = atoms.filter((atom) => atom.gapBefore > 0).length;
  const extraPerGap = gaps ? Math.min(Math.floor(spare / gaps), SECTION_GAP) : 0;
  const plan: Array<{ atom: Atom; y: number }> = [];
  let y = margin;
  atoms.forEach((atom, index) => {
    y += index === 0 ? 0 : atom.gapBefore + (atom.gapBefore > 0 ? extraPerGap : 0);
    plan.push({ atom, y });
    y += atom.h;
  });
  return [{ atoms: plan, height, bottom: height - margin - footerSpace }];
}

function composeA4(items: FlowItem[], tokens: PageTokens, w: number): PagePlan[] {
  const frame = PAGE_FRAMES.a4;
  const margin = frame.margin;
  const bottom = frame.minHeight - margin - footerSpaceOf(tokens);
  const plans: PagePlan[] = [{ atoms: [], height: frame.minHeight, bottom }];
  let y = margin;
  for (const item of items) {
    if (item.kind === "atom") {
      const atom = item.atom;
      if (atom.h > bottom - margin) {
        throw new Error("A section is taller than one A4 page. Nothing was cut — export as a story instead.");
      }
      let page = plans[plans.length - 1];
      if (page.atoms.length && y + atom.gapBefore + atom.h > bottom) {
        plans.push({ atoms: [], height: frame.minHeight, bottom });
        y = margin;
        page = plans[plans.length - 1];
      }
      const top = page.atoms.length ? y + atom.gapBefore : y;
      page.atoms.push({ atom, y: top });
      y = top + atom.h;
      continue;
    }
    let head = item.head;
    let promptIndex = 0;
    let from = 0;
    let continued = false;
    while (head || promptIndex < item.prompts.length) {
      const page = plans[plans.length - 1];
      const top = page.atoms.length ? y + SECTION_GAP : y;
      const card = buildReviewCard(head, item.prompts, promptIndex, from, bottom - top, continued ? `${CARD_TITLE} · CONTINUED` : CARD_TITLE, tokens, w);
      if (!card) {
        if (!page.atoms.length) {
          throw new Error("One review paragraph is taller than a single A4 page. Nothing was cut — shorten the note or export as a story.");
        }
        plans.push({ atoms: [], height: frame.minHeight, bottom });
        y = margin;
        continue;
      }
      page.atoms.push({ atom: card.atom, y: top });
      y = top + card.atom.h;
      head = null;
      promptIndex = card.promptIndex;
      from = card.from;
      // Only a review that already printed on an earlier sheet is continued;
      // a review that simply starts on sheet two is not "continued" from
      // anything the reader can see.
      continued = true;
    }
  }
  return plans;
}

/* ----------------------------------------------------------------- public */

function imageLoader(): (index: number, url: string | null) => Promise<ExportPagePrint | null> {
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
 * Paint the review page.
 *
 * `resolvePrint` answers with a resource URL for the trade's print at `index`.
 * Prints that fail to load are reported in `warnings` and left out — the page is
 * still the trade's page. Everything else is measured before a pixel is drawn,
 * so a geometry problem is an error rather than a clipped word.
 */
export async function renderExportPage(
  t: Trade,
  opts: ExportPageOptions,
  zone: string,
  resolvePrint: (index: number) => string | null,
): Promise<ExportPageResult> {
  const frame = PAGE_FRAMES[opts.size];
  const tokens = readPageTokens(opts.theme);
  const content = exportPageContent(t, zone, opts);
  const warnings: string[] = [];

  const load = imageLoader();
  const resolved: Array<Promise<ExportPagePrint | null>> = [];
  for (let index = 0; index < (t.screenshots?.length ?? 0); index++) {
    resolved.push(load(index, resolvePrint(index)));
  }
  const prints = (await Promise.all(resolved)).filter((print): print is ExportPagePrint => print !== null);
  if (prints.length < (t.screenshots?.length ?? 0)) {
    warnings.push("A print could not be loaded, so it is not in the picture. The rest of the page is complete.");
  }
  if (opts.primaryPrint > 0 && !prints.some((print) => print.index === opts.primaryPrint)) {
    warnings.push("The chosen print is missing; the first print that loaded is the large one.");
  }

  const measureCanvas = document.createElement("canvas");
  const measureCtx = measureCanvas.getContext("2d");
  if (!measureCtx) throw new Error("Canvas is unavailable. Export cannot be rendered.");
  await document.fonts.ready;
  const width = frame.width;
  const margin = frame.margin;
  const contentWidth = width - margin * 2;

  const items = measurePage(content, prints, opts, tokens, measureCtx, contentWidth);
  const plans = opts.size === "a4" ? composeA4(items, tokens, contentWidth) : composeStory(items, tokens, contentWidth);

  const pages: HTMLCanvasElement[] = [];
  plans.forEach((plan, pageIndex) => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = plan.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas is unavailable. Export cannot be rendered.");
    ctx.textBaseline = "top";
    ctx.fillStyle = css(tokens.palette.page);
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    for (const placed of plan.atoms) {
      placed.atom.draw(ctx, margin, placed.y, contentWidth);
      if (placed.y + placed.atom.h > plan.bottom + 0.5) {
        throw new Error("The page did not fit its own measurements. Nothing was cut; export failed instead.");
      }
    }
    paintFooter(ctx, tokens, content, width, plan.height, pageIndex + 1, plans.length, margin);
    pages.push(canvas);
  });

  let breakAt: string | null = null;
  if (plans.length > 1) {
    const first = plans[0].atoms[plans[0].atoms.length - 1].atom.label;
    const second = plans[1].atoms[0].atom.label;
    breakAt = `Page 1 ends after ${first}; page 2 opens with ${second}.`;
  }
  if (opts.size === "story" && plans[0].height > frame.minHeight) {
    warnings.push(`Story grew to ${width} × ${plans[0].height} so the full review and every print fit.`);
  }
  if (plans.length > 1) warnings.push(breakAt ?? "");
  const sheets = plans.map((plan) => plan.atoms.map(({ atom, y }) => ({ label: atom.label, y, height: atom.h })));
  return { pages, breakAt, sheets, warnings: warnings.filter(Boolean) };
}

function paintFooter(
  ctx: CanvasRenderingContext2D,
  tokens: PageTokens,
  content: ExportPageContent,
  width: number,
  height: number,
  page: number,
  pages: number,
  margin: number,
): void {
  const { type, space, palette } = tokens;
  const y = height - margin - Math.round(type.small * 1.4);
  hairline(ctx, tokens, margin, y - space.s3, width - margin * 2);
  put(ctx, tokens, `${content.account || "Account"} · ${content.exported}`, margin, y, { size: type.small, weight: 500, color: palette.quiet });
  if (pages > 1) {
    put(ctx, tokens, `${page} / ${pages}`, width - margin, y, { size: type.small, weight: 500, color: palette.quiet, align: "right" });
  }
}
