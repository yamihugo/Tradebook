/**
 * One way to show a figure while privacy mode is on.
 *
 * Privacy used to be a CSS filter: the figure stayed in the DOM, in the
 * accessibility tree and on the clipboard, and `:hover` removed the blur. A
 * filter is a paint effect, not a decision about what the reader may see. This
 * helper makes the decision where the figure is built:
 *
 *   - privacy off → the formatted value, exactly as before;
 *   - privacy on  → a fixed mask, and the value is never written anywhere.
 *
 * The caller keeps ownership of formatting (`fmtMoney`, `fmtPrice`, …) and of the
 * element's role. `showFigure` returns the accessible label so a control can say
 * "hidden" without saying the number, and so a plain cell can carry it as
 * `aria-label`. It also returns the single class name every figure carries, so a
 * stylesheet or a test can recognise one without a hand-kept allowlist.
 *
 * The mask is deliberately not a dash: "—" is this product's word for "nothing
 * recorded", and a hidden figure is recorded — it is just not on display.
 */

/** The fixed string a hidden figure shows. Four bullets: visibly a mask. */
export const MASK = "\u2022\u2022\u2022\u2022";

/** The one class every money, size, points or R figure carries. */
export const MONEY_CLASS = "tj-money";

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

/**
 * The display decision for one figure.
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
  const hidden = privacyOn(settings);
  return hidden
    ? { text: MASK, label: options.hiddenLabel ?? HIDDEN_LABEL, cls: MONEY_CLASS, hidden: true }
    : { text: shown, label: options.label ?? shown, cls: MONEY_CLASS, hidden: false };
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
  el.setText(fig.text);
  el.addClass(fig.cls);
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
    showFigure,
  };
}
