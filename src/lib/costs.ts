import { Trade } from "../types";

/**
 * Whether a trade's cost is recorded at all.
 *
 * Costs are one thing to the trader: commission and fees are the same bill
 * written on one line. A note that states either figure has a recorded cost, and
 * a broker export that carries commission without the exchange, clearing and NFA
 * lines is still ordinary — the file stated what it charged. Asking for both
 * fields turned one commission-only fill into "complete" on the trade page and
 * "missing fees" on Home, the account page and the calendar in the same session.
 *
 * So: any recorded figure is a recorded cost. The count belongs only on a trade
 * with nothing at all recorded, and every surface states that count plainly. The
 * net needs no qualifier: a missing cost simply is not in the number.
 *
 * `commission: 0` and `fees: 0` are also what a note with no cost lines parses
 * to, so the numbers alone cannot answer this for a parsed note. The reader
 * records whether each field was present at all; that is the evidence, and when
 * it is there it wins. A Replay trade is the exception the writer already makes:
 * that source states its commission per trade, including a proven zero.
 */
export function hasRecordedCosts(t: Trade): boolean {
  const coverage = (t as Trade & { costCoverage?: { commission?: boolean; fees?: boolean } }).costCoverage;
  if (coverage) {
    return (coverage.commission === true && Number.isFinite(t.commission))
      || (coverage.fees === true && Number.isFinite(t.fees));
  }
  if (t.dataSource === "replay") return Number.isFinite(t.commission) && Number.isFinite(t.fees);
  return (Number.isFinite(t.commission) && t.commission !== 0)
    || (Number.isFinite(t.fees) && t.fees !== 0);
}

/**
 * Whether this note states a commission figure — including a stated zero.
 *
 * Presence is the evidence when the reader recorded it; a note with no metadata
 * is judged by a non-zero figure, and Replay always states its commission. The
 * Fees row uses this to decide whether an edited total is split between the two
 * persisted fields or written whole into `fees`: a commission the note never
 * stated must not appear as a zero the trader never typed.
 */
export function hasRecordedCommission(t: Trade): boolean {
  const coverage = (t as Trade & { costCoverage?: { commission?: boolean; fees?: boolean } }).costCoverage;
  if (coverage) return coverage.commission === true && Number.isFinite(t.commission);
  if (t.dataSource === "replay") return Number.isFinite(t.commission);
  return Number.isFinite(t.commission) && t.commission !== 0;
}

/**
 * The one sentence a summary surface shows when some legs carry no cost at all.
 * Generated from the real count, so "1 trade leg" and "2 trade legs" are both
 * right and no surface can print a count it did not measure.
 */
export function noCostRecordedNote(legs: number): string {
  const n = Math.max(0, Math.trunc(legs));
  return `No cost recorded on ${n} trade leg${n === 1 ? "" : "s"}.`;
}

/** How many of these legs have no cost figure at all — the count the notes use. */
export function unCostedLegCount(trades: Trade[]): number {
  let count = 0;
  for (const t of trades) if (!hasRecordedCosts(t)) count++;
  return count;
}
