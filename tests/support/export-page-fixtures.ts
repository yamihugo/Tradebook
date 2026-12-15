import type { Trade } from "../../src/types";

/**
 * The synthetic trade the export pictures are drawn from.
 *
 * These are the same values the Trade Card harness uses: one fabricated MES
 * trade with a written review, tags, a rating, costs and a set of fabricated
 * charts. Nothing here is a journal, a vault file or a real trader's note — the
 * charts are generated in memory, so no real print can reach a picture.
 *
 * The charts come in three shapes on purpose: a 16:9 wide chart, a 640 × 1000
 * portrait chart and an 8:3 ultra-wide one. A page has to hold all three without
 * cropping any of them, and the samples show the wide one leading.
 */

/** One fabricated candlestick chart, `index` only varying the drawing. */
export function chart(index: number): string {
  const w = index === 3 ? 640 : index === 4 ? 2160 : 1440;
  const h = index === 3 ? 1000 : 810;
  const candles = Array.from({ length: 44 }, (_, i) => {
    const x = 66 + i * (w - 170) / 44;
    const y = 220 + Math.sin(i / 3 + index) * 80 + i * 4;
    const green = i % 3 !== 0;
    return `<line x1="${x}" y1="${y - 24}" x2="${x}" y2="${y + 50}" stroke="${green ? "#58cfa5" : "#ef8e7f"}" stroke-width="3"/><rect x="${x - 7}" y="${y}" width="14" height="26" fill="${green ? "#58cfa5" : "#ef8e7f"}"/>`;
  }).join("");
  const grid = Array.from({ length: 8 }, (_, i) => `<path d="M40 ${120 + i * 80}H${w - 90}" stroke="#373737"/><text x="${w - 80}" y="${126 + i * 80}" fill="#bbbbbb" font-size="20">${1080 - i * 5}</text>`).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="#202020"/><text x="40" y="50" fill="#eeeeee" font-family="sans-serif" font-size="30">SYNTHETIC EXAMPLE / PRINT ${index + 1}</text><text x="40" y="88" fill="#aaaaaa" font-size="22">Illustrative chart · no journal data</text>${grid}${candles}<path d="M40 540H${w - 90}" stroke="#c5a6ff" stroke-width="3" stroke-dasharray="10 8"/><text x="44" y="${h - 30}" fill="#bbbbbb" font-size="24">09:30                         09:45                         10:00</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/** Five charts: indices 0-2 wide, 3 portrait, 4 ultra-wide. */
export const CHART_URLS: string[] = Array.from({ length: 5 }, (_, index) => chart(index));

export const WIDE = 0;
export const PORTRAIT = 3;
export const ULTRA_WIDE = 4;

export const BASE_TRADE: Trade = {
  id: "synthetic-export-example", date: "2026-11-03", entryTime: "09:35:00", exitTime: "09:47:00",
  timezone: "America/New_York", symbol: "MES", direction: "long", account: "Synthetic", accountType: "personal",
  quantity: 3, entryPrice: 6000, exitPrice: 6020, stopLoss: 5990, pnl: 300, pnlPoints: 20,
  commission: 3, fees: 2, setup: "Pullback continuation", rating: 4, mistake: "", thesis: "", review: "", screenshot: "",
  psychology_tags: ["Focused", "Patient", "Confident", "Bored"], mistake_tags: ["Entered early"],
  review_what_happened: "Price held the opening range and reclaimed the prior high. I waited for the pullback, then entered after confirmation. The first push stalled before buyers returned.",
  review_repeat_change: "Repeat the patient entry and keep the initial risk defined. Next time, wait for a complete close before adjusting the stop instead of reacting to a single wick.",
  exit_reason: "target/planned objective reached",
};

export interface PrintSample {
  trade: Trade;
  resolve: (index: number) => string | null;
}

/**
 * The print counts the page has to hold: one portrait chart, one wide chart, or
 * three prints of three different shapes with the wide one leading.
 */
export function samplePrintSet(kind: "one" | "wide" | "three"): PrintSample {
  const shape = kind === "one" ? [PORTRAIT] : kind === "wide" ? [WIDE] : [WIDE, PORTRAIT, ULTRA_WIDE];
  const trade: Trade = {
    ...BASE_TRADE,
    screenshots: shape.map((index) => ({ file: `synthetic-${index}.svg` })),
  };
  return {
    trade,
    resolve: (index) => {
      const source = shape[index];
      return source === undefined ? null : CHART_URLS[source];
    },
  };
}
