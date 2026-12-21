import type { Trade } from "../../src/types";

/**
 * The synthetic trade the exported page is drawn from.
 *
 * These are the same values the review-page harness uses: one fabricated MES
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
 * Any set of charts by index, as the note's print list would hold them.
 *
 * `shapes` is one chart index per print, in the note's order. The charts keep
 * their real proportions — a 16:9 chart, a 640 × 1000 portrait one and an 8:3
 * ultra-wide — so a layout that stretches or crops one shows up as a drawn ratio
 * that disagrees with the file's own.
 */
export function printSet(shapes: number[]): PrintSample {
  const trade: Trade = {
    ...BASE_TRADE,
    screenshots: shapes.map((_, index) => ({ file: `synthetic-${index}.svg` })),
  };
  return {
    trade,
    resolve: (index) => {
      const source = shapes[index];
      return source === undefined ? null : CHART_URLS[source];
    },
  };
}

/**
 * The print counts the page has to hold: one portrait chart, one wide chart, or
 * three prints of three different shapes with the wide one leading.
 */
export function samplePrintSet(kind: "one" | "wide" | "three"): PrintSample {
  const shape = kind === "one" ? [PORTRAIT] : kind === "wide" ? [WIDE] : [WIDE, PORTRAIT, ULTRA_WIDE];
  return printSet(shape);
}

/**
 * The sets that used to come out as one chart and a thumbnail: two of the same
 * shape, four wide ones, six of them, and four ultra-wide strips that cannot sit
 * two to a row without one going under the readable floor.
 */
export const PRINT_SETS = {
  twoWide: () => printSet([WIDE, WIDE]),
  twoPortrait: () => printSet([PORTRAIT, PORTRAIT]),
  fourWide: () => printSet([WIDE, WIDE, WIDE, WIDE]),
  fourUltra: () => printSet([ULTRA_WIDE, ULTRA_WIDE, ULTRA_WIDE, ULTRA_WIDE]),
  sixWide: () => printSet([WIDE, WIDE, WIDE, WIDE, WIDE, WIDE]),
} as const;

/**
 * The trade the page is judged on: MES, 29 Oct 2026, two prints.
 *
 * The charts are the synthetic ones above — no real print is read — but this is
 * the shape of the trade the proportions were asked for, so the picture and the
 * live view it copies are mounted from one trade and can be compared.
 */
export function sampleTwoPrints(): PrintSample {
  // Two wide charts with different pictures in them: the same shape, so the
  // page's own division is the one under test, but not one image twice.
  const sample = printSet([WIDE, 1]);
  return {
    trade: { ...sample.trade, date: "2026-10-29", entryTime: "09:35:00", exitTime: "09:47:00" },
    resolve: sample.resolve,
  };
}

/**
 * The same three prints with one of them unreadable, as a moved or deleted file
 * leaves them: the slot must still be on the page, saying so.
 */
export function brokenPrintSet(hole: number): PrintSample {
  const sample = samplePrintSet("three");
  return {
    trade: sample.trade,
    resolve: (index) => index === hole ? null : sample.resolve(index),
  };
}

/**
 * A trade with one fill, and one with eight, as the fill ledger reads them.
 *
 * Both keep the same hero and review, so the only difference between the two
 * pictures is the execution list — which is what makes the height comparison a
 * statement about the list rather than about the review.
 */
export function fillsTrade(kind: "one" | "eight"): Trade {
  const one: Trade["fills"] = [{ side: "buy", date: "2026-11-03", time: "09:35:00", qty: 2, price: 6000 }];
  const eight: Trade["fills"] = [
    { side: "buy", date: "2026-11-03", time: "09:35:00", qty: 1, price: 6000 },
    { side: "buy", date: "2026-11-03", time: "09:38:00", qty: 1, price: 6002 },
    { side: "buy", date: "2026-11-03", time: "09:41:00", qty: 1, price: 6004 },
    { side: "buy", date: "2026-11-03", time: "09:44:00", qty: 1, price: 6006 },
    { side: "sell", date: "2026-11-03", time: "09:50:00", qty: 1, price: 6010, pnl: 50 },
    { side: "sell", date: "2026-11-03", time: "09:55:00", qty: 1, price: 6012, pnl: 50 },
    { side: "sell", date: "2026-11-03", time: "10:00:00", qty: 1, price: 6014, pnl: 50 },
    { side: "sell", date: "2026-11-03", time: "10:05:00", qty: 1, price: 6016, pnl: 50 },
  ];
  return { ...BASE_TRADE, fills: kind === "one" ? one : eight, screenshots: [] };
}
