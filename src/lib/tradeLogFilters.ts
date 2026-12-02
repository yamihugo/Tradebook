import type { Trade } from "../types";

/** Search one logical decision across visible legs and its canonical trade record. */
export function matchesTradeLogSearch(trades: Trade[], query: string): boolean {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return true;
  // A short single word is a contract in practice: "ES" means MES and ES, "NQ"
  // means MNQ and NQ, "S" means MES. Matching it against every note body instead
  // returned trades whose REVIEW happened to contain those letters — "ES" showed
  // MNQ because someone wrote "test", which is a wrong answer stated confidently.
  // The same word is also how you find an account or a strategy: "apex" must
  // still reach "Apex Trader Funding". What it must NOT do is scan the prose of
  // every note, which is what returned the wrong trades.
  if (terms.length === 1 && terms[0].length <= 5 && /^[a-z0-9]+$/.test(terms[0])) {
    const term = terms[0];
    return trades.some((t) => {
      if (String(t.symbol ?? "").toLowerCase().includes(term)) return true;
      const names = [t.account ?? "", t.setup ?? "", ...(Array.isArray(t.setups) ? t.setups : [])]
        .join(" ")
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(Boolean);
      return names.some((word) => word.startsWith(term));
    });
  }
  const hay = trades
    .flatMap((t) => [
      t.symbol,
      t.setup,
      ...(Array.isArray(t.setups) ? t.setups : []),
      t.mistake,
      t.notes,
      t.review,
      t.thesis,
      t.review_what_happened,
      t.review_repeat_change,
      t.exit_reason,
      t.orderType,
      t.account,
      (t.tags || []).join(" "),
      (t.mistake_tags || []).join(" "),
      (t.psychology_tags || []).join(" "),
    ])
    .filter((value): value is string => typeof value === "string" && value.length > 0)
    .join(" ")
    .toLowerCase();
  return terms.every((term) => hay.includes(term));
}

/** Match a selected strategy against both current multi-strategy and legacy fields. */
export function tradeMatchesStrategies(trade: Trade, selected: string[]): boolean {
  if (!selected.length) return true;
  const wanted = new Set(selected.map((value) => value.toLowerCase()));
  return [trade.setup, ...(Array.isArray(trade.setups) ? trade.setups : [])].some(
    (value) => typeof value === "string" && wanted.has(value.toLowerCase())
  );
}
