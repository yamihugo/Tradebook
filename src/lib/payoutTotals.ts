/**
 * What a payout row is worth, split by whether the money actually arrived.
 *
 * The journal reports what was recorded; it does not decide when a prop firm pays.
 * A payout marked "requested" is money asked for, not received, and counting it in
 * the headline made the card claim cash the trader never got. Both totals are kept
 * so the card can say the second one out loud.
 *
 * A row whose amount is not a finite number counts for nothing — the same guard the
 * Costs widget applies, so one bad row cannot poison a headline.
 */
export interface PayoutLike {
  amount: number;
  status: string;
}

export interface PayoutTotals {
  paid: number;
  requested: number;
  paidCount: number;
  requestedCount: number;
}

export function payoutTotals(rows: readonly PayoutLike[]): PayoutTotals {
  let paid = 0;
  let requested = 0;
  let paidCount = 0;
  let requestedCount = 0;
  for (const row of rows) {
    const amount = Number.isFinite(row.amount) ? row.amount : 0;
    if (row.status === "requested") {
      requested += amount;
      requestedCount += 1;
    } else {
      paid += amount;
      paidCount += 1;
    }
  }
  return { paid, requested, paidCount, requestedCount };
}
