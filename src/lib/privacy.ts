/**
 * One way to show money while privacy mode is on.
 *
 * Privacy mode is about dollars, and only dollars. Points, R multiples,
 * quantity, prices, ratios, hold times, percentages and counts stay readable:
 * this is a journal, and the analysis detail is the point. A figure goes through
 * this helper only when it is a currency amount.
 *
 * Privacy used to be a CSS filter: the figure stayed in the DOM, in the
 * accessibility tree and on the clipboard, and `:hover` removed the blur. A
 * filter is a paint effect, not a decision about what the reader may see. This
 * helper makes the decision where the money is built:
 *
 *   - privacy off → the formatted value, exactly as before;
 *   - privacy on  → a fixed mask, and the value is never written anywhere.
 *
 * The caller keeps ownership of formatting (`fmtMoney`, `fmtPrice`, …) and of the
 * element's role. `showFigure` returns the accessible label so a control can say
 * "hidden" without saying the number, and so a plain cell can carry it as
 * `aria-label`. It also returns the single class name every money figure carries,
 * so a stylesheet or a test can recognise one without a hand-kept allowlist.
 *
 * `moneyText` is the same decision for a figure embedded in a sentence (a hover
 * card, a toast, a mixed label): it replaces only the currency tokens and leaves
 * the surrounding points, counts and percentages readable.
 *
 * The mask is deliberately not a dash: "—" is this product's word for "nothing
 * recorded", and hidden money is recorded — it is just not on display.
 */

/** The fixed string a hidden figure shows. Four bullets: visibly a mask. */
export const MASK = "\u2022\u2022\u2022\u2022";

/** The one class every money figure carries. */
export const MONEY_CLASS = "tj-money";

/** A currency amount as the app formats it: $1,234.56 · +$1.2K · −$80.
 *  The sign in front is part of the amount: a masked loss must not keep its
 *  minus, because that still says the trade lost. */
const CURRENCY_TOKEN = /[−+-]*\p{Sc}\s?[\d,]+(?:\.\d+)?(?:[KMBkmb])?/gu;

/** What assistive tech hears instead of a value that is on screen but hidden. */
export const HIDDEN_LABEL = "Hidden while privacy mode is on";

interface PrivacySettings {
  privacyMode?: boolean;
}

export interface Figure {
  /** What goes on screen. */
  text: string;
  /** What assistive tech should hear — never the value while hidden. */
  label: string;
  /** The single class the element must carry. */
  cls: string;
  /** True when the value was replaced by the mask. */
  hidden: boolean;
}

export interface FigureOptions {
  /** Accessible name when the value is visible (e.g. "Edit entry price"). */
  label?: string;
  /** Accessible name when the value is masked. */
  hiddenLabel?: string;
}

/** Is privacy mode on for these settings? */
export function privacyOn(settings?: PrivacySettings | null): boolean {
  return settings?.privacyMode === true;
}

/** Is there a currency amount in this string at all? */
function containsMoney(shown: string): boolean {
  return new RegExp(CURRENCY_TOKEN.source, "u").test(shown);
}

/**
 * The display decision for one money figure.
 *
 * `shown` is already formatted — this helper never formats a number, because the
 * product already has one formatter per unit. When privacy is on the formatted
 * string is discarded here; it is not stored, and no caller receives it back.
 */
export function figure(
  settings: PrivacySettings | null | undefined,
  shown: string,
  options: FigureOptions = {}
): Figure {
  // "—" and "Unavailable" are this product's words for "nothing recorded", and
  // they are not money: masking them would say a value is hidden when there is
  // no value. Only a string that actually carries a currency amount is masked.
  const hidden = privacyOn(settings) && containsMoney(shown);
  return hidden
    ? { text: MASK, label: options.hiddenLabel ?? HIDDEN_LABEL, cls: MONEY_CLASS, hidden: true }
    : { text: shown, label: options.label ?? shown, cls: MONEY_CLASS, hidden: false };
}

/**
 * Money inside a sentence: every currency token becomes the mask, and every
 * other figure — points, R, a count, a percentage, a date — stays as written.
 *
 * This is for hover cards, toasts and mixed labels, where the money is one part
 * of a sentence rather than the whole element. `showFigure` remains the right
 * call when the element is only the money.
 */
export function moneyText(
  settings: PrivacySettings | null | undefined,
  shown: string
): string {
  return privacyOn(settings) ? shown.replace(CURRENCY_TOKEN, MASK) : shown;
}

/** `moneyText` without a settings object, for a body-mounted card that has
 *  already established the view is private. */
export function maskMoneyIn(shown: string): string {
  return shown.replace(CURRENCY_TOKEN, MASK);
}

/**
 * Width of a money string in the font the element is using right now.
 *
 * A masked dollar must not move the box it sits in. The real figure is gone by
 * the time the mask is painted, so its width is measured from a stand-in that
 * carries the same advances and no value: every digit becomes a zero. `.tj-money`
 * sets `font-variant-numeric: tabular-nums`, so all digits share one advance and
 * the zeros are exactly as wide as the digits they replace; the sign, currency
 * symbol, commas and period are kept because their advances are part of the
 * width. The stand-in is laid out by the page itself, in the element's font, so
 * the number is the width the real figure paints at — not an estimate.
 *
 * A detached element has no computed font; those fall back to the canvas, which
 * shapes the real string and corrects its digits to the tabular advance. jsdom
 * and any host without a 2D context return null, and the caller keeps the
 * font-relative reservation in `.tj-money`.
 */
export function measureMoneyWidth(el: HTMLElement, text: string): number | null {
  const doc = el.ownerDocument;
  const view = doc?.defaultView;
  if (!doc || !view) return null;
  if (el.isConnected) {
    const probe = doc.createElement("span");
    probe.textContent = text.replace(/\d/g, "0");
    probe.setAttribute("aria-hidden", "true");
    probe.style.cssText = "position:absolute;visibility:hidden;white-space:pre;pointer-events:none;";
    el.appendChild(probe);
    let width = 0;
    try {
      const range = doc.createRange();
      range.selectNodeContents(probe);
      // jsdom has no layout and no Range rects; there the width stays 0 and the
      // canvas fallback decides, exactly as it does for a detached element.
      width = range.getBoundingClientRect().width;
    } catch {
      width = 0;
    } finally {
      probe.remove();
    }
    if (width > 0) return width;
  }
  let ctx = measureCtx;
  if (ctx === undefined) {
    try {
      ctx = doc.createElement("canvas").getContext("2d");
    } catch {
      ctx = null;
    }
    measureCtx = ctx;
  }
  if (!ctx) return null;
  const cs = view.getComputedStyle(el);
  if (!cs || !cs.fontSize || !cs.fontFamily) return null;
  const font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  try {
    ctx.font = font;
  } catch {
    return null;
  }
  const shaped = ctx.measureText(text).width;
  if (!(shaped > 0)) return null;
  const digits = (text.match(/\d/g) || []).length;
  if (!digits) return shaped;
  const probe = doc.createElement("span");
  probe.textContent = "0000000000";
  probe.setAttribute("aria-hidden", "true");
  probe.style.cssText = "position:absolute;visibility:hidden;white-space:pre;pointer-events:none;";
  el.appendChild(probe);
  const tabularDigit = probe.getBoundingClientRect().width / 10;
  probe.remove();
  const plainDigit = ctx.measureText("0000000000").width / 10;
  if (!(tabularDigit > 0) || !(plainDigit > 0)) return shaped;
  return shaped - digits * plainDigit + digits * tabularDigit;
}

let measureCtx: CanvasRenderingContext2D | null | undefined;

/** Elements whose width must be measured after they join the document.
 *
 *  A detached element has no computed font in Chromium — `fontSize` comes back
 *  empty — and several views build their cards before inserting them. Those
 *  elements are measured in one microtask after the view has mounted: the
 *  browser has not painted yet, so there is no visible jump, and one batch keeps
 *  the layout reads to a single pass. */
const pendingWidth = new Map<HTMLElement, string>();
let widthFlushQueued = false;

/** True when the element's own box clips what it holds.
 *
 *  A clipped element's width comes from its container, not from its text: the
 *  risk card's 49 px grid cell and Home's fact cells already ellipsize a wide
 *  figure with privacy off. Reserving the figure's width there would paint over
 *  the next column, so those elements reserve nothing and keep the box their
 *  container gives them in both states. */
function isClipped(el: HTMLElement): boolean {
  const view = el.ownerDocument?.defaultView;
  if (!view) return false;
  const cs = view.getComputedStyle(el);
  const clip = (value: string): boolean => value === "hidden" || value === "clip";
  return clip(cs.overflowX) || clip(cs.overflowY);
}

/** Reserve the width of the string the reader will not see.
 *
 *  `--tj-money-ch` is the font-relative falloff for hosts that cannot measure;
 *  `--tj-money-px` is the measured width, rounded up to a hundredth of a pixel
 *  so it can never be a hair narrower than the figure it stands in for. A
 *  clipped element gets `0px`: its width is the cell's, exactly as it is with
 *  privacy off.
 */
function reserveWidth(width: number): string {
  return `${Math.ceil(width * 100) / 100}px`;
}

function reserveMoney(el: HTMLElement, shown: string, clipped = isClipped(el)): void {
  if (!el.style || typeof el.style.setProperty !== "function") return;
  el.style.setProperty("--tj-money-ch", String(Math.max(4, shown.length)));
  if (clipped) {
    el.style.setProperty("--tj-money-px", "0px");
    return;
  }
  if (el.isConnected) {
    const width = measureMoneyWidth(el, shown);
    if (width !== null) el.style.setProperty("--tj-money-px", reserveWidth(width));
    return;
  }
  pendingWidth.set(el, shown);
  if (!widthFlushQueued) {
    widthFlushQueued = true;
    queueMicrotask(flushReservedWidths);
  }
}

/** Measure every figure that was built before it was in the document.
 *
 *  `settleMoneyWidths` is the synchronous form: a view calls it once its tree is
 *  inserted, so a caller that reads geometry right after `render()` sees the
 *  final boxes. The microtask below is the safety net for views that do not. */
function drainPending(keepDetached: boolean): void {
  const pending = [...pendingWidth];
  pendingWidth.clear();
  for (const [el, shown] of pending) {
    if (!el.isConnected || !el.style) {
      if (keepDetached) pendingWidth.set(el, shown);
      continue;
    }
    if (isClipped(el)) {
      el.style.setProperty("--tj-money-px", "0px");
      continue;
    }
    const width = measureMoneyWidth(el, shown);
    if (width !== null) el.style.setProperty("--tj-money-px", reserveWidth(width));
  }
}

/** Give every pending figure its reserved width now (after the view mounted). */
export function settleMoneyWidths(): void {
  drainPending(true);
}

function flushReservedWidths(): void {
  widthFlushQueued = false;
  drainPending(true);
  if (pendingWidth.size > 0 && !widthFlushQueued) {
    // Still detached: the view may be inserted on a later tick. One more try.
    widthFlushQueued = true;
    setTimeout(() => {
      widthFlushQueued = false;
      drainPending(false);
    }, 0);
  }
}

/** Split a sentence into money tokens and everything else. */
function splitMoney(shown: string): Array<{ text: string; money: boolean }> {
  const re = new RegExp(CURRENCY_TOKEN.source, "gu");
  const parts: Array<{ text: string; money: boolean }> = [];
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(shown)) !== null) {
    if (match.index > last) parts.push({ text: shown.slice(last, match.index), money: false });
    parts.push({ text: match[0], money: true });
    last = match.index + match[0].length;
    if (match[0].length === 0) re.lastIndex++;
  }
  if (last < shown.length) parts.push({ text: shown.slice(last), money: false });
  return parts;
}

/**
 * Money inside a sentence, as DOM.
 *
 * `moneyText` is enough for a tooltip or a toast, where the card sizes itself.
 * Where the sentence sits in a column or a row, the mask has to occupy the
 * figure's footprint, so each currency token becomes its own `.tj-money` box in
 * BOTH states: off it shows the token, on it shows the mask at the token's
 * measured width. The surrounding words keep their own text nodes, so line
 * breaking stays exactly where it was.
 *
 * A string that is one token end to end keeps the token on the element itself,
 * which is also the shape the view tests expect of a pure figure.
 */
export function showMoneyText(
  el: HTMLElement,
  settings: PrivacySettings | null | undefined,
  shown: string
): void {
  const parts = splitMoney(shown);
  const tokens = parts.filter((part) => part.money);
  const hidden = privacyOn(settings);
  const onlyToken = tokens.length === 1 && shown.trim() === tokens[0]?.text;
  if (tokens.length === 0 || onlyToken) {
    const text = tokens.length === 0 ? shown : hidden ? MASK : tokens[0].text;
    el.textContent = text;
    (el as unknown as { text?: string }).text = text;
    if (tokens.length === 1) {
      el.classList.add(MONEY_CLASS);
      reserveMoney(el, tokens[0].text);
    }
    return;
  }
  const doc = el.ownerDocument;
  if (!doc) {
    // A synthetic host with no document (the selection tests build bare
    // elements). There is nothing to measure, so keep the old one-string mask.
    const text = hidden ? moneyText(settings, shown) : shown;
    el.textContent = text;
    (el as unknown as { text?: string }).text = text;
    return;
  }
  const clipped = isClipped(el);
  while (el.firstChild) el.removeChild(el.firstChild);
  for (const part of parts) {
    if (!part.money) {
      if (part.text) el.appendChild(doc.createTextNode(part.text));
      continue;
    }
    const span = doc.createElement("span");
    span.className = MONEY_CLASS;
    span.textContent = hidden ? MASK : part.text;
    el.appendChild(span);
    // Measured after it is in the tree: the token inherits the sentence's font,
    // and the font is not resolved until the element is attached.
    reserveMoney(span, part.text, clipped);
  }
  (el as unknown as { text?: string }).text = el.textContent ?? "";
}

/**
 * The element that holds the figure's text, and therefore its reserved width.
 *
 * Every host is the element itself except a table cell. A cell cannot carry a
 * reservation: in an auto-layout table a column's width comes from what its
 * cells contain, and CSS does not let `min-width` on a `<td>` feed back into
 * that — a `--tj-money-px` set there is inert. The mask is also shorter than the
 * figure it replaces, so every column in such a table reflowed when privacy was
 * toggled. A cell therefore keeps its padding, alignment, tone and accessible
 * name, and the figure gets its own inline-block inside it in BOTH states: the
 * reservation is then part of the cell's intrinsic width, and the column keeps
 * the width the real figure gave it.
 *
 * One figure per cell, as before: the cell's content is replaced, and a caller
 * that adds a marker afterwards (the ledger's partly-open asterisk) appends it
 * beside this box.
 */
function figureHost(el: HTMLElement): HTMLElement {
  if (el.tagName !== "TD" && el.tagName !== "TH") return el;
  const doc = el.ownerDocument;
  if (!doc) return el;
  while (el.firstChild) el.removeChild(el.firstChild);
  const host = doc.createElement("span");
  el.appendChild(host);
  return host;
}

/**
 * Put a figure on an element: text, mask class, and — only when asked — the
 * accessible label.
 *
 * `aria` is opt-in because this product must never put `aria-label` on a tip
 * anchor: Obsidian then draws its own tooltip on top of ours (see `lib/tip.ts`).
 * A control that owns a hover card keeps its label and puts the hidden state in
 * the card instead.
 */
export function showFigure(
  el: HTMLElement,
  settings: PrivacySettings | null | undefined,
  shown: string,
  options: FigureOptions & { aria?: boolean } = {}
): Figure {
  const fig = figure(settings, shown, options);
  const host = figureHost(el);
  // Native DOM calls, not Obsidian's sugar: the same helper runs in the app,
  // in the jsdom view tests and in every synthetic host, and all three must
  // make the same decision about what the reader can see.
  host.textContent = fig.text;
  // Obsidian's `createEl({text})` also leaves a `text` field on the element in
  // several synthetic hosts; keep it in step so a view test reads what the
  // reader sees.
  (host as unknown as { text?: string }).text = fig.text;
  host.classList.add(fig.cls);
  if (host !== el) (el as unknown as { text?: string }).text = fig.text;
  // From the real string, in both states: the mask must never make a money
  // value narrower than the figure it replaces. The width is measured from the
  // font (see `measureMoneyWidth`), so the reserved box is the real figure's
  // own width.
  //
  // A cell's own `overflow: hidden` is not a reason to reserve nothing: the
  // cell is clipped by design, but its content still decides the column's
  // width, so the reservation must reach the table algorithm. Every other host
  // that clips (a risk stat in a grid cell, a fact cell that already ellipsises)
  // keeps the width its container gives it, exactly as it does with privacy off.
  reserveMoney(host, shown, host === el && isClipped(el));
  if (options.aria) el.setAttribute("aria-label", fig.label);
  return fig;
}

// Test hook, same pattern as the other pure modules.
if (typeof window !== "undefined") {
  (window as unknown as Record<string, unknown>).__tjPrivacy = {
    MASK,
    MONEY_CLASS,
    HIDDEN_LABEL,
    privacyOn,
    figure,
    moneyText,
    maskMoneyIn,
    showMoneyText,
    measureMoneyWidth,
    showFigure,
  };
}
