/**
 * What an exported page says, decided before any pixel is drawn.
 *
 * The review page and the exported picture share one content model: which
 * figures the trade actually has, which execution rows exist, which words the
 * trader wrote, and what money looks like when the picture is not allowed to
 * show it. Keeping this separate from the painter is what makes the rules
 * testable without a browser and keeps a dollar figure from reaching a canvas
 * through a second road.
 *
 * Two things are decisions rather than formatting:
 *
 * - **Only number the page can defend.** A figure or row the note does not
 *   carry is left out; an unavailable result is the product's dash, never a
 *   zero. R is measured against the recorded initial risk, and the furthest
 *   exit is kept apart from the realized result.
 * - **Money is masked where the string is built.** Prices, points, R multiples,
 *   contracts and hold times stay readable, exactly as privacy mode leaves them
 *   on screen. Dollars written inside the trader's prose are masked too,
 *   including an amount spelled with a currency word, because a saved picture
 *   has no privacy toggle in it.
 */
import type { Trade } from "../types";
import { netPnl } from "./fees";
import { maxExitR, recordedRisk } from "./risk";
import { fillPoints, fillSet, maxExitPoints } from "./fills";
import { knownFuturesSpec } from "../futures";
import { sessionLabel } from "./sessions";
import { holdFmtOf } from "./tradeTable";
import { mistakeTagsOf, normalizeTags, psychologyTagsOf } from "./tags";
import { reviewStatus } from "./review";
import { strategiesOf } from "./strategySelection";
import { hasRecordedCosts } from "./costs";
import { MASK, maskMoneyIn } from "./privacy";
import { formatDate } from "./dates";
import { fmtMoney2, fmtMoneyAbs, fmtPrice } from "../tz";

export type ExportTheme = "dark" | "light";

export interface ExportContentOptions {
  /** Explicit permission to show dollars in the picture. Off is the mask. */
  includeMoney: boolean;
  /** The user's Date format setting, so the page reads like the app. */
  dateFormat?: string;
}

export type ExportTone = "good" | "bad" | "neutral";

export interface ExportBadge {
  text: string;
  kind: "direction" | "setup" | "review";
  direction?: "long" | "short";
  state?: string;
}

export interface ExportFigure {
  label: string;
  value: string;
  tone: ExportTone;
}

export interface ExportRow {
  label: string;
  value: string;
  tone?: ExportTone;
}

export interface ExportPrompt {
  label: string;
  markdown: string;
}

/**
 * One execution as the page reads it: the fill's own clock, side, size, price
 * and — where the note can defend it — its matched-lot points and P&L.
 *
 * A dash is the product's word for "the note does not carry this", never a
 * zero: an entry has no realised result yet, and a fill without a recorded
 * P&L did not make $0.00.
 */
export interface ExportExecution {
  /** The clock, with its date in front when the fill is not on the trade's own day. */
  when: string;
  side: string;
  qty: string;
  price: string;
  points: string;
  pointsTone: ExportTone;
  pnl: string;
  pnlTone: ExportTone;
}

export interface ExportReview {
  rating: number;
  /** The declared state as one line, or "" when nothing was declared. */
  psychology: string;
  mistakes: string;
  /**
   * The same values as the chips the live review paints — one per tag the
   * trader chose, or the single declared "nothing to record". They are built
   * beside the two lines above from the same arrays, so the page cannot say one
   * thing in type and another in colour.
   */
  psychologyChips: ExportChip[];
  mistakeChips: ExportChip[];
  prompts: ExportPrompt[];
}

/** One chip: a chosen value, or the declaration that there was nothing. */
export interface ExportChip {
  text: string;
  /** Which of the review's two groups it belongs to, and so which colour it takes. */
  kind: "psychology" | "mistake" | "none";
}

export interface ExportContent {
  symbol: string;
  when: string;
  badges: ExportBadge[];
  figures: ExportFigure[];
  rows: ExportRow[];
  /** The trade's fills, in execution order — the rows the review page shows. */
  executions: ExportExecution[];
  /** "2 in · 1 out", or "single fill" — the live panel's own count line. */
  executionCount: string;
  review: ExportReview | null;
}

/**
 * The page's content, decided once and independent of any canvas.
 *
 * Every money string is built here through `money()` or `moneyAbs()`, so no
 * dollar figure can reach a canvas by another road. The row order is the
 * content's own order; a painter that needs the live page's grid (Entry wide,
 * then pairs) reorders these rows, it does not re-derive them.
 */
export function exportPageContent(t: Trade, zone: string, opts: ExportContentOptions): ExportContent {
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

  const badges: ExportBadge[] = [];
  if (t.direction === "long" || t.direction === "short") {
    badges.push({ text: directionLabel, kind: "direction", direction: t.direction });
  }
  const setup = prose(strategiesOf(t).join(" · ") || t.setup || "");
  if (setup) badges.push({ text: setup, kind: "setup" });
  badges.push({ text: status.label, kind: "review", state: status.state });

  const figures: ExportFigure[] = [];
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
  if (hold && hold !== "—") figures.push({ label: "Hold Time", value: hold, tone: "neutral" });

  // Execution & Risk: only the rows this note actually carries. A row that would
  // read "—" is an empty shell on a page, so it is left out instead.
  const rows: ExportRow[] = [];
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

  // Executions: the same rows the review page's own table draws, from the same
  // ledger and the same per-fill points rule (`fillPoints`). The live table
  // carries a Total line; the exported list does not, because the trade's own
  // Net P&L already sits in the hero and a second copy would only invite the
  // reader to check one against the other.
  const set = fillSet(t);
  const pointValue = knownFuturesSpec(t.symbol || "")?.pointValue ?? 0;
  const toneOf = (value: number): ExportTone => value > 0 ? "good" : value < 0 ? "bad" : "neutral";
  const executions: ExportExecution[] = set.fills.map((fill) => {
    const points = fillPoints(fill, set, pointValue, t.direction);
    const pointsFinite = Number.isFinite(points);
    const hasPnl = Number.isFinite(fill.pnl);
    const day = (fill.date ?? "").trim();
    // A fill that crosses midnight must not read as the entry's own clock, so
    // its date goes in front of the time when it is not the trade's day.
    const when = day && day !== (t.date ?? "") ? `${day} ${fill.time || "—"}`.trim() : fill.time || "—";
    return {
      when,
      side: fill.side,
      qty: Number.isFinite(fill.qty) ? String(fill.qty) : "—",
      price: fmtPrice(fill.price),
      points: pointsFinite ? `${points >= 0 ? "+" : ""}${points.toFixed(2)}` : "—",
      pointsTone: pointsFinite ? toneOf(points) : "neutral",
      pnl: hasPnl ? money(fill.pnl as number) : "—",
      // A masked figure keeps no tone: colour would still say whether it won.
      pnlTone: hasPnl && !hidden ? toneOf(fill.pnl as number) : "neutral",
    };
  });
  const executionCount = set.isMulti
    ? `${set.entries.length} in · ${set.exits.length} out`
    : "single fill";

  const rating = Number.isFinite(t.rating) && Number(t.rating) > 0 ? Math.round(Math.min(5, Number(t.rating))) : 0;
  const psychologyTags = normalizeTags(psychologyTagsOf(t)).map((tag) => prose(tag)).filter(Boolean);
  const mistakeTags = normalizeTags(mistakeTagsOf(t)).map((tag) => prose(tag)).filter(Boolean);
  const psychology = psychologyTags.length ? psychologyTags.join(" · ") : t.psychologyAcknowledged === true ? "No psychology state" : "";
  const mistakes = mistakeTags.length ? mistakeTags.join(" · ") : t.mistakesAcknowledged === true ? "No execution issue" : "";
  // The chips are the same values one per tag, so the page paints the review's
  // own coloured groups instead of a run of text. A declared "nothing to
  // record" is a quiet chip of its own: the live page shows it as the same kind
  // of control, and leaving the group blank would read as missing, not declared.
  const chips = (tags: string[], kind: "psychology" | "mistake", declared: string, acknowledged: boolean): ExportChip[] =>
    tags.length ? tags.map((text) => ({ text, kind })) : acknowledged ? [{ text: declared, kind: "none" }] : [];
  const psychologyChips = chips(psychologyTags, "psychology", "No psychology state", t.psychologyAcknowledged === true);
  const mistakeChips = chips(mistakeTags, "mistake", "No execution issue", t.mistakesAcknowledged === true);
  const prompts: ExportPrompt[] = [];
  const happened = prose(t.review_what_happened);
  if (happened) prompts.push({ label: "What happened", markdown: happened });
  const repeat = prose(t.review_repeat_change);
  if (repeat) prompts.push({ label: "What would you repeat or change?", markdown: repeat });
  const review: ExportReview | null = rating || psychology || mistakes || prompts.length
    ? { rating, psychology, mistakes, psychologyChips, mistakeChips, prompts }
    : null;

  return {
    symbol: t.symbol || "—",
    when: tradeWhen(t, opts.dateFormat),
    badges,
    figures,
    rows,
    executions,
    executionCount,
    review,
  };
}

/** An amount written as a word: "300 USD", "EUR 5.00", "12 dollars". */
const CURRENCY_WORD = /\b(?:\d[\d,]*(?:\.\d+)?\s*(?:USD|EUR|GBP|JPY|dollars?|euros?|pounds?)|(?:USD|EUR|GBP|JPY)\s*\d[\d,]*(?:\.\d+)?)\b/gi;

/**
 * The mask for the trader's own prose.
 *
 * `maskMoneyIn` is the screen's rule and this starts there, so the page never
 * shows less than the app does. It then also masks an amount written with a
 * currency word rather than a symbol ("300 USD"), which is the one place the
 * export is allowed to be stricter than the page it came from.
 */
function maskExportMoney(text: string): string {
  return maskMoneyIn(text).replace(CURRENCY_WORD, MASK);
}

/** The trade's own date and time, in the app's own header text. */
function tradeWhen(t: Trade, dateFormat?: string): string {
  const date = formatDate(t.date, dateFormat);
  return [date, t.entryTime].filter(Boolean).join(", ");
}

/* ------------------------------------------------------------------ tokens */

export type RGB = { r: number; g: number; b: number };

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

export function cssColor(c: RGB, alpha = 1): string {
  return alpha >= 1 ? `rgb(${c.r}, ${c.g}, ${c.b})` : `rgba(${c.r}, ${c.g}, ${c.b}, ${alpha})`;
}

/** `weight` is how much of `toward` is mixed into `from`. */
export function mixColor(from: RGB, toward: RGB, weight: number): RGB {
  const t = Math.max(0, Math.min(1, weight));
  return {
    r: Math.round(from.r + (toward.r - from.r) * t),
    g: Math.round(from.g + (toward.g - from.g) * t),
    b: Math.round(from.b + (toward.b - from.b) * t),
  };
}

/** WCAG relative luminance of a colour: 0 for black, 1 for white. */
export function relativeLuminance(c: RGB): number {
  const channel = (value: number): number => {
    const v = value / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(c.r) + 0.7152 * channel(c.g) + 0.0722 * channel(c.b);
}

/**
 * The WCAG contrast ratio between two opaque colours: 1 to 21, where 4.5 is AA
 * for body text.
 *
 * The exported page paints its chips on a surface it knows, so the ratio can be
 * computed and asserted instead of hoped for — a picture cannot be re-themed by
 * the reader the way the app can.
 */
export function contrastRatio(a: RGB, b: RGB): number {
  const first = relativeLuminance(a);
  const second = relativeLuminance(b);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

export interface Palette {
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
  /** `--interactive-accent`: the colour the app marks a chosen value with. */
  accent: RGB;
}

export interface TypeScale {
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

export interface SpaceScale {
  s1: number;
  s2: number;
  s3: number;
  s4: number;
  s5: number;
  s6: number;
}

export interface PageTokens {
  theme: ExportTheme;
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
const FALLBACK_TOKENS: Record<ExportTheme, Palette> = {
  dark: {
    page: { r: 0x1c, g: 0x1c, b: 0x1c },
    surface: { r: 0x28, g: 0x28, b: 0x28 },
    ink: { r: 0xdc, g: 0xdd, b: 0xde },
    secondary: { r: 0xa8, g: 0xae, b: 0xb4 },
    quiet: { r: 0x8a, g: 0x90, b: 0x99 },
    border: { r: 0x33, g: 0x33, b: 0x33 },
    good: { r: 0x34, g: 0xd1, b: 0x7a },
    bad: { r: 0xff, g: 0x5d, b: 0x48 },
    mid: { r: 0xd9, g: 0xa4, b: 0x41 },
    warning: { r: 0xe9, g: 0x97, b: 0x3f },
    accent: { r: 0x8a, g: 0x5c, b: 0xf5 },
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
    accent: { r: 0x99, g: 0x74, b: 0xf6 },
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
export function readExportTokens(theme: ExportTheme): PageTokens {
  const fallback: PageTokens = {
    theme,
    palette: FALLBACK_TOKENS[theme],
    type: FALLBACK_TYPE,
    space: FALLBACK_SPACE,
    family: FALLBACK_FAMILY,
  };
  if (typeof document === "undefined" || !document.body) return fallback;
  const probe = document.createElement("span");
  probe.className = `tj-app theme-${theme}`;
  probe.setAttribute("aria-hidden", "true");
  probe.setCssStyles({
    position: "absolute", left: "-10000px", top: "0", width: "0", height: "0",
    margin: "0", padding: "0", border: "0", pointerEvents: "none", visibility: "hidden",
  });
  document.body.appendChild(probe);
  try {
    const computed = (): CSSStyleDeclaration => getComputedStyle(probe);
    const color = (token: string, fallbackColor: RGB): RGB => {
      probe.setCssProps({ color: `var(${token}, ${cssColor(fallbackColor)})` });
      return rgbOf(computed().color, fallbackColor);
    };
    const size = (token: string, fallbackPx: number): number => {
      probe.setCssProps({ fontSize: `var(${token}, ${fallbackPx}px)` });
      const value = parseFloat(computed().fontSize);
      return Number.isFinite(value) && value > 0 ? value : fallbackPx;
    };
    const space = (token: string, fallbackPx: number): number => {
      probe.setCssProps({ paddingTop: `var(${token}, ${fallbackPx}px)` });
      const value = parseFloat(computed().paddingTop);
      return Number.isFinite(value) && value > 0 ? value : fallbackPx;
    };
    const type: TypeScale = {
      micro: size("--tj-fs-micro", FALLBACK_TYPE.micro),
      label: size("--tj-fs-label", FALLBACK_TYPE.label),
      small: size("--tj-fs-small", FALLBACK_TYPE.small),
      body: size("--tj-fs-body", FALLBACK_TYPE.body),
      strong: size("--tj-fs-strong", FALLBACK_TYPE.strong),
      big: size("--tj-fs-big", FALLBACK_TYPE.big),
      head: size("--tj-fs-head", FALLBACK_TYPE.head),
      display: size("--tj-fs-display", FALLBACK_TYPE.display),
      hero: size("--tj-fs-hero", FALLBACK_TYPE.hero),
    };
    const spaceScale: SpaceScale = {
      s1: space("--tj-sp-1", FALLBACK_SPACE.s1),
      s2: space("--tj-sp-2", FALLBACK_SPACE.s2),
      s3: space("--tj-sp-3", FALLBACK_SPACE.s3),
      s4: space("--tj-sp-4", FALLBACK_SPACE.s4),
      s5: space("--tj-sp-5", FALLBACK_SPACE.s5),
      s6: space("--tj-sp-6", FALLBACK_SPACE.s6),
    };
    const family = computed().fontFamily?.trim() || FALLBACK_FAMILY;
    const hostTheme: ExportTheme = document.body.classList.contains("theme-light") ? "light" : "dark";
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
      accent: color("--interactive-accent", base.accent),
    };
    return { theme, palette, type, space: spaceScale, family };
  } catch {
    return fallback;
  } finally {
    probe.remove();
  }
}
