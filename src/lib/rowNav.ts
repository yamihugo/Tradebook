/**
 * Where an arrow key should take the focus in a table of rows.
 *
 * Pure on purpose: the movement rule is the part worth testing, and it is the
 * part that goes wrong (an off-by-one leaves the last row unreachable, or wraps
 * focus to the top when the trader meant to stop).
 *
 * Returns the index to focus, or null when the key means nothing here — the
 * caller then leaves the event alone.
 */
export function nextRowIndex(current: number, count: number, key: string): number | null {
  if (count <= 0) return null;
  const last = count - 1;
  const from = Number.isFinite(current) && current >= 0 ? Math.min(current, last) : -1;

  switch (key) {
    case "ArrowDown":
      // Stop at the end rather than wrapping: a list that jumps back to the top
      // makes a long pass feel like it lost the place.
      return from < 0 ? 0 : from < last ? from + 1 : null;
    case "ArrowUp":
      return from < 0 ? 0 : from > 0 ? from - 1 : null;
    case "Home":
      return 0;
    case "End":
      return last;
    default:
      return null;
  }
}
