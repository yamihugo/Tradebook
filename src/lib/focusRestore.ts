/**
 * Where the caret was, so a form that rebuilds itself does not throw the reader
 * out of it.
 *
 * The Add Trade panel rebuilds the whole form after each pick — account, symbol,
 * strategy — because the figures below depend on the answer. That is correct, and
 * it used to drop focus to `<body>`: naming an account meant Tabbing in from the
 * top of the page again, thirteen times for one trade.
 *
 * The rule here is deliberately small and DOM-free, so it can be tested without
 * a browser: a control is remembered by the key it carries (its `data-field` or
 * `aria-label`) and, failing that, by its position among the focusable controls.
 * A rebuild that keeps its structure puts the reader back on the same control.
 */

/** The slice of an element this needs — an `HTMLElement` satisfies it. */
export interface Focusable {
  getAttribute(name: string): string | null;
  dataset?: Record<string, string | undefined>;
  tabIndex?: number;
  hasAttribute?(name: string): boolean;
  disabled?: boolean;
}

export interface FocusPlace {
  /** The stable name of the control, if it has one. */
  key: string;
  /** Its position in the focus order, used when the key is not unique or empty. */
  index: number;
  /** Caret position for text controls, so an edit continues where it stopped. */
  caret: number | null;
}

const keyOf = (el: Focusable): string =>
  el.dataset?.field ?? el.getAttribute("aria-label") ?? el.getAttribute("data-field") ?? "";

/** Controls a reader can actually land on: not disabled, not removed from the order. */
export const focusablesOf = <T extends Focusable>(list: readonly T[]): T[] =>
  list.filter((el) => {
    if (el.disabled === true) return false;
    if (el.hasAttribute?.("disabled")) return false;
    return (el.tabIndex ?? 0) >= 0;
  });

/**
 * The place of `active` inside `list`, or null when it is not one of them —
 * focus is somewhere else (a dialog, the body), so there is nothing to restore.
 */
export function placeOf<T extends Focusable>(
  list: readonly T[],
  active: T | null,
  caretOf?: (el: T) => number | null,
): FocusPlace | null {
  if (!active) return null;
  const index = list.indexOf(active);
  if (index < 0) return null;
  return { key: keyOf(active), index, caret: caretOf ? caretOf(active) : null };
}

/**
 * The control to put focus back on: the one with the same key, else the one in
 * the same position, else nothing. Never the wrong field — a form that changed
 * shape mid-edit is better left unfocused than focused on "Quantity".
 */
export function restoreTargetOf<T extends Focusable>(
  list: readonly T[],
  place: FocusPlace | null,
): T | null {
  if (!place) return null;
  const candidates = focusablesOf(list);
  if (place.key) {
    const exact = candidates.find((el) => keyOf(el) === place.key);
    if (exact) return exact;
    // The key existed before the rebuild and does not now: the control was not
    // removed by this pick, it was renamed. Do not guess with a position.
    return null;
  }
  return candidates[place.index] ?? null;
}
