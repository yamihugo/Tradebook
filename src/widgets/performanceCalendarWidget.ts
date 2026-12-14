// Performance calendar — month grid.
// Seven day columns (Mon–Sun) + a week-number column, day cells tinted by P&L
// intensity and a compact P&L scale. Click a day to open the Trade Log filtered
// to that day.

import { Trade } from "../types";
import { fmtMoney, fmtMoneyTier } from "../tz";
import { moneyText, showFigure } from "../lib/privacy";
import { formatDate } from "../lib/dates";
import { attachTip, type TipParts } from "../lib/tip";
import { activatable } from "../lib/a11y";
import type { FinancialSummary } from "../lib/money";
import { noCostRecordedNote } from "../lib/costs";

const WEEKDAYS = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"];
const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

/**
 * The number of the ISO week a day falls in (1–53).
 *
 * Week 1 is the week that holds the year's first Thursday, so a week carries one
 * number for all of it — including the week that straddles a month boundary,
 * which the month grid used to number twice (WEEK 5 in November, WEEK 1 in
 * December, for the same Monday-to-Friday).
 */
function isoWeekNumber(date: Date): number {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const weekday = d.getUTCDay() || 7; // Sunday is 7 in ISO numbering
  d.setUTCDate(d.getUTCDate() + 4 - weekday); // the Thursday of this week
  const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1);
  return Math.ceil(((d.getTime() - yearStart) / 86400000 + 1) / 7);
}

export interface PerfCalOpts {
  /**
   * Who is in, what a day is and what Net means: the view's shared financial
   * population (`WidgetGridView.financialsFor`). The calendar deliberately
   * builds no scope of its own — a widget that summarizes its own way is how
   * one page ends up disagreeing with itself.
   */
  summarize: (trades: Trade[]) => FinancialSummary;
  onDayClick: (dateKey: string) => void;
  /** Initial visible month as an ISO calendar date. */
  initialMonth?: string;
  /** Current trading-day key, in the same domain as the summary's `byDay`. */
  todayKey?: string;
  /** Called only when the trader manually changes the visible month. */
  onMonthChange?: (monthKey: string) => void;
  /** Play a small entrance animation (first render only). */
  animate?: boolean;
  /** Date format from settings (so the hover card matches the rest). */
  dateFormat?: string;
  /** Show Saturday/Sunday columns. Off by default, like the market calendar. */
  showWeekends?: boolean;
  /** Which day the week starts on. Default: Monday. */
  weekStart?: "monday" | "sunday";
  /** Privacy mode: hide the day and week dollar amounts. */
  privacy?: boolean;
}

interface DayBucket {
  pnl: number;
  count: number;
  wins: number;
  losses: number;
}

export class PerformanceCalendarWidget {
  el: HTMLElement;
  trades: Trade[];
  opts: PerfCalOpts;
  year: number;
  month: number;
  private titleEl: HTMLElement | null = null;
  private coverageTipAttached = false;
  private netCoverageNote = "";
  private gridEl: HTMLElement | null = null;
  private wdRowEl: HTMLElement | null = null;

  constructor(container: HTMLElement, trades: Trade[], opts: PerfCalOpts) {
    this.trades = trades;
    this.opts = opts;
    const initial = /^(\d{4})-(\d{2})/.exec(opts.initialMonth || "");
    // Fall back to the journal's own day when known, never the host clock.
    const jday = /^(\d{4})-(\d{2})/.exec(opts.todayKey || "");
    const now = new Date();
    this.year = initial ? Number(initial[1]) : jday ? Number(jday[1]) : now.getFullYear();
    this.month = initial ? Number(initial[2]) - 1 : jday ? Number(jday[2]) - 1 : now.getMonth();
    this.el = container.createDiv({ cls: "tj-pcal" });
    this.render();
  }

  shiftMonth(delta: number): void {
    const d = new Date(this.year, this.month + delta, 1);
    this.year = d.getFullYear();
    this.month = d.getMonth();
    this.opts.onMonthChange?.(`${this.year}-${String(this.month + 1).padStart(2, "0")}-01`);
    this.draw();
  }

  private render(): void {
    const box = this.el;
    box.empty();
    box.toggleClass("is-weekends", this.opts.showWeekends === true);

    const head = box.createDiv({ cls: "tj-pcal-top" });
    const prev = head.createEl("button", { cls: "tj-pcal-nav", text: "‹", attr: { type: "button", "aria-label": "Previous month" } });
    prev.addEventListener("click", () => this.shiftMonth(-1));
    head.createDiv({ cls: "tj-pcal-name", text: "Calendar" });
    const next = head.createEl("button", { cls: "tj-pcal-nav", text: "›", attr: { type: "button", "aria-label": "Next month" } });
    next.addEventListener("click", () => this.shiftMonth(1));
    this.titleEl = box.createDiv({ cls: "tj-pcal-title" });

    const body = box.createDiv({ cls: "tj-pcal-body" });
    this.wdRowEl = body.createDiv({ cls: "tj-pcal-wdrow" });
    this.gridEl = body.createDiv({ cls: "tj-pcal-grid" });
    this.draw();
  }

  private buckets(): Map<string, DayBucket> {
    const summary = this.opts.summarize(this.trades);
    const unCosted = summary.eligibleLegCount - summary.costCoverage.completeLegs;
    this.netCoverageNote = !summary.eligibleLegCount
      ? " No eligible closed trade legs in this account/date scope."
      : unCosted > 0
      ? ` ${noCostRecordedNote(unCosted)}`
      : " Costs are recorded for these eligible legs.";
    const byDay = new Map<string, DayBucket>();
    for (const [key, pnl] of summary.net.byDay) {
      const decisions = summary.decisionsByDay.get(key);
      byDay.set(key, {
        pnl,
        count: decisions?.count ?? 0,
        wins: decisions?.wins ?? 0,
        losses: decisions?.losses ?? 0,
      });
    }
    return byDay;
  }

  draw(): void {
    const byDay = this.buckets();
    const maxAbs = Math.max(1, ...[...byDay.values()].map((bucket) => Math.abs(bucket.pnl)));
    if (this.titleEl && !this.coverageTipAttached) {
      attachTip(this.titleEl, {
        title: "Calendar",
        sub: `Daily Net trading results. Counts and win rate classify each decision once by its Net result.${this.netCoverageNote}`,
      });
      this.coverageTipAttached = true;
    }
    const monthName = new Date(this.year, this.month, 1).toLocaleDateString("en-US", { month: "short" }).toUpperCase();
    const quarter = Math.floor(this.month / 3) + 1;
    if (this.titleEl) this.titleEl.setText(`${monthName} · Q${quarter} ${this.year}`);

    const grid = this.gridEl;
    if (!grid) return;
    grid.empty();

    // Weekday headers + "WEEK" column, on their own compact row. Weekends are
    // hidden unless the trader asked for them.
    const cols = this.opts.showWeekends === true ? 7 : 5;
    // With weekends hidden the grid has five columns, so the week it draws is
    // Monday–Friday whatever "week starts on" says. A Sunday-start order under
    // five columns still advanced seven days per row, so Friday was never drawn
    // and a whole trading day's P&L vanished from the week total.
    const order =
      this.opts.showWeekends === true && this.opts.weekStart === "sunday"
        ? ["SUN", ...WEEKDAYS.slice(0, 6)]
        : WEEKDAYS;
    if (this.wdRowEl) {
      this.wdRowEl.empty();
      for (const wd of order.slice(0, cols)) this.wdRowEl.createDiv({ cls: "tj-pcal-wd", text: wd });
      this.wdRowEl.createDiv({ cls: "tj-pcal-wd tj-pcal-wkhead", text: "WEEK" });
    }

    const first = new Date(this.year, this.month, 1);
    // Leading blanks: the first day's position in the week, from the chosen start.
    const shortByJs = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
    const lead = Math.max(0, order.indexOf(shortByJs[first.getDay()]));
    const daysInMonth = new Date(this.year, this.month + 1, 0).getDate();
    const weeks = Math.ceil((lead + daysInMonth) / 7);
    const today = /^(\d{4})-(\d{2})-(\d{2})$/.exec(this.opts.todayKey || "");
    const ty = today ? Number(today[1]) : new Date().getFullYear();
    const tm = today ? Number(today[2]) - 1 : new Date().getMonth();
    const td = today ? Number(today[3]) : new Date().getDate();

    for (let w = 0; w < weeks; w++) {
      let weekPnl = 0;
      let weekHasData = false;

      for (let c = 0; c < cols; c++) {
        const dayNum = w * 7 + c + 1 - lead;
        // The date the cell actually lands on. A leading cell is built with 0
        // or -1 and rolls back into the previous month, so the key and the
        // printed number both come from the date, never from the number passed in.
        const date = new Date(this.year, this.month, dayNum);
        const inMonth = dayNum >= 1 && dayNum <= daysInMonth;
        const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
        // A neighbouring month's day keeps its result. The week that straddles
        // a month boundary is one week: hiding half of it made the same week
        // quote two different totals, depending on which month you were in.
        const b = byDay.get(key);
        // A weekend day with no trades is shown, but faded: the calendar never
        // hides a day, it only quiets the ones the market was closed.
        const dow = date.getDay();
        const weekendEmpty = inMonth && !b && (dow === 0 || dow === 6);
        const cell = grid.createDiv({
          cls:
            "tj-pcal-cell" +
            (inMonth ? "" : " is-dim") +
            (!inMonth && b ? " is-other" : "") +
            (weekendEmpty ? " is-weekend-empty" : ""),
        });
        if (this.opts.animate && inMonth) {
          cell.addClass("tj-pcal-in");
          cell.style.animationDelay = `${(w * 30 + c * 12)}ms`;
        }

        cell.createDiv({
          cls: "tj-pcal-num" + (inMonth ? "" : " tj-pcal-num-out"),
          attr: { "aria-hidden": "true" },
          text: String(date.getDate()),
        });

        if (inMonth) {
          if (ty === this.year && tm === this.month && td === dayNum) cell.addClass("today");
        }

        if (b) {
          weekPnl += b.pnl;
          weekHasData = true;
          // Soft tints matching the equity chart palette (green #227a4a / red #8f2b1e).
          // Colour lives in the stylesheet (.is-pos / .is-neg) so the theme
          // can give it a soft-neon treatment.
          cell.addClass(b.pnl > 0 ? "is-pos" : b.pnl < 0 ? "is-neg" : "is-flat");
          const strength = 0.16 + Math.min(1, Math.abs(b.pnl) / maxAbs) * 0.34;
          // A neighbouring month's day keeps this month's strength; the cell's
          // own transparency and its quiet day number say it belongs next door.
          cell.style.setProperty("--tj-pcal-strength", strength.toFixed(2));
          const dayVal = cell.createDiv({ cls: "tj-pcal-val", attr: { "aria-hidden": "true" } });
          showFigure(dayVal, { privacyMode: this.opts.privacy }, fmtMoneyTier(b.pnl), {
            label: "Day Net P&L",
          });
        }

        // Every day of this month opens its trades, and so does a neighbouring
        // day that traded — from either month, the same click reaches the day.
        if (inMonth || b) {
          this.bindDay(cell, key, b);
          activatable(cell, () => this.opts.onDayClick(key));
        }
      }

      // Week column — the week's number in the year, and the whole row's Net
      // result. The row is the week, so it adds up whatever month the days in it
      // belong to, and it is numbered the same way from either month.
      const wk = grid.createDiv({ cls: "tj-pcal-wk" });
      const mondayDay = w * 7 + order.indexOf("MON") + 1 - lead;
      wk.createDiv({
        cls: "tj-pcal-wknum",
        text: String(isoWeekNumber(new Date(this.year, this.month, mondayDay))),
      });
      if (weekHasData) {
        const tone = weekPnl > 0 ? "tj-pos" : weekPnl < 0 ? "tj-neg" : "";
        const wkVal = wk.createDiv({ cls: "tj-pcal-wkpnl " + tone });
        showFigure(wkVal, { privacyMode: this.opts.privacy }, fmtMoneyTier(weekPnl), {
          label: "Week Net P&L",
        });
        wk.addClass(weekPnl > 0 ? "is-pos" : weekPnl < 0 ? "is-neg" : "is-flat");
      }
    }

  }

  /**
   * The hover card, the spoken name and the click for one day cell.
   *
   * The card is the app's shared one, so it also appears on keyboard focus,
   * dismisses with Escape, and takes the light-mode colours the way every other
   * card in the journal does.
   */
  private bindDay(cell: HTMLElement, key: string, b?: DayBucket): void {
    // The name is a hidden line, not an aria-label: Obsidian draws its own
    // tooltip over anything carrying an aria-label, and the reader gets two cards.
    cell.createEl("span", { cls: "tj-sr-only", text: this.spokenDay(key, b) });
    attachTip(cell, () => this.dayTip(this.dayLabel(key), b));
  }

  private dayLabel(key: string): string {
    const [y, m, d] = key.split("-");
    return this.opts.dateFormat
      ? formatDate(key, this.opts.dateFormat)
      : `${parseInt(d, 10)} ${MONTHS[parseInt(m, 10) - 1] ?? ""} ${y}`;
  }

  /** What a screen reader says for a cell: the date never depends on the setting. */
  private spokenDay(key: string, b?: DayBucket): string {
    const [y, m, d] = key.split("-").map(Number);
    const when = new Date(y, m - 1, d).toLocaleDateString("en-US", {
      weekday: "short",
      day: "numeric",
      month: "short",
    });
    if (!b) return `${when}. No trades.`;
    const decided = b.wins + b.losses;
    const rate = decided ? `, ${Math.round((b.wins / decided) * 100)}% win` : "";
    const netText = moneyText({ privacyMode: this.opts.privacy }, fmtMoney(b.pnl, 2));
    return `${when}. Net ${netText}. ${b.count} trade${b.count === 1 ? "" : "s"}${rate}.`;
  }

  private dayTip(label: string, b?: DayBucket): TipParts {
    if (!b) return { title: label, sub: "No trades" };
    const decided = b.wins + b.losses;
    const rate = decided ? `${Math.round((b.wins / decided) * 100)}%` : "—";
    return {
      title: label,
      value: moneyText({ privacyMode: this.opts.privacy }, fmtMoney(b.pnl, 2)),
      tone: b.pnl >= 0 ? "pos" : "neg",
      sub: `${b.count} trade${b.count === 1 ? "" : "s"} · ${rate} Net win rate · Net P&L`,
    };
  }
}

if (typeof window !== "undefined") {
  (window as unknown as { __tjPerformanceCalendar: { PerformanceCalendarWidget: unknown } }).__tjPerformanceCalendar = { PerformanceCalendarWidget };
}
