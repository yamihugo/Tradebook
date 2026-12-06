import { Trade } from "../types";

/**
 * Whether a trade's cost is fully recorded. Commission without fees is the
 * ordinary shape of an imported broker fill: the export carries the commission
 * and not the exchange, clearing and NFA lines. The figures are still computed
 * from what is recorded — but they are a floor, and every surface has to say so
 * rather than let a partial cost look final.
 *
 * One copy, because the trade detail page and the trade modal were asking the
 * question differently (`|| 0` in one of them, which turns "not recorded" into a
 * claim of zero).
 */
export function hasRecordedCosts(t: Trade): boolean {
  return Number.isFinite(t.commission) && Number.isFinite(t.fees);
}
