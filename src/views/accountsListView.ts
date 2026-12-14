import { ItemView, setIcon, type WorkspaceLeaf } from "obsidian";
import type TradebookPlugin from "../main";
import { PropAccount, Trade } from "../types";
import { resolveAccountView } from "../lib/accountRules";
import { firmLabel } from "../lib/firmLogos";
import { clamp, openPluginSettings as openSettings, renderAppShell } from "../ui";
import { attachTip } from "../lib/tip";
import { moneyText, showFigure, showMoneyText, settleMoneyWidths } from "../lib/privacy";
import { fmtMoney, isFiniteNumber, todayKey } from "../tz";
import { tradeDayInZone } from "../lib/instant";
import { renderLineChart } from "../lib/lineChart";
import { computeAccountMetrics, drawdownUsage, AccountMetrics } from "../lib/accountMetrics";
import { accountCashflows } from "../lib/accountCashflows";
import { netPnl } from "../lib/fees";
import { fmtProfitFactor } from "../lib/money";
import { noCostRecordedNote, unCostedLegCount } from "../lib/costs";
import { activatable, bindPopover } from "../lib/a11y";
import { netOutcomes } from "../lib/process";
import { analyticsTrades } from "../lib/scope";
import { accountBoundary, isTrackedTrade, trackingStartOf, trackedReading, openingPeakOf } from "../lib/tracking";
import { mountDropdown } from "../lib/dropdown";
import { BAR_SLOTS, MINI_SLOTS, layoutFor } from "../lib/cardSlots";
import { copierPresentation } from "../lib/copy";
import { excludeSuperseded } from "../lib/copySupersession";
import { openAccountWizard } from "./accountWizard";
import { openAccountsDisplay, openCopyGroups } from "./accountsManage";
import { renderEmptyState as renderEmptyBox } from "../lib/emptyState";
import { formatDate } from "../lib/dates";

export const ACCOUNTS_LIST_VIEW_TYPE = "tradebook-accounts-list-view";

/**
 * One drawdown ladder for the whole card: the tinted edge, the progress bar and
 * the alert chip all read the same two numbers, so "warning" can never mean
 * three different things on one tile.
 */
const DD_WARN = 0.4;
const DD_CRIT = 0.75;

type ChartPeriod = "all" | "1y" | "6m" | "3m" | "1m";

/**
 * Windows offered by the portfolio chart. "all" is the whole history; the rest
 * are trailing windows, so the page never needs a date picker.
 */
const CHART_PERIODS: Array<{ id: ChartPeriod; label: string; months: number }> = [
  { id: "all", label: "All time", months: 0 },
  { id: "1y", label: "Last 12 months", months: 12 },
  { id: "6m", label: "Last 6 months", months: 6 },
  { id: "3m", label: "Last 3 months", months: 3 },
  { id: "1m", label: "Last 1 month", months: 1 },
];

// Labels, colours and section order come from lib/accountTypes, which reads the
// Manage → Types preferences. Nothing here is hardcoded any more.
import { typeColor, typeKey, typeLabel, typeOrder, typeRank } from "../lib/accountTypes";

type GroupMode = "type" | "firm" | "firm-type" | "copy";

/** One rendered block: a firm, a type, a firm with type sub-sections, or a copy group. */
interface AccSection {
  key: string;
  label: string;
  demo?: boolean;
  accounts: PropAccount[];
  children?: AccSection[];
  /** Id of the account that leads a copy group (it owns the group's name). */
  heroId?: string;
  /**
   * Accent for the section title. Account-type sections take their type colour;
   * a copy group takes the leader's type colour; firms and standalone mix types
   * and therefore stay neutral.
   */
  tone?: string;
}

/** One drawn bar: what it says, how full it is, and how it should look. */
interface CardBar {
  label: string;
  value: string;
  pct: number;
  fill?: string;
  tone?: string;
  title?: string;
}

interface AccStats {
  net: number;
  count: number;
  wins: number;
  winRate: number;
  first: string;
  last: string;
  withdrawn: number;
  /** Money put in (deposits), which also sits in the balance. */
  deposited: number;
  /** Recorded account value: the account's value at its tracking boundary, plus
   *  tracked trading and cashflows and signed adjustments since. */
  value: number;
  /**
   * What the account has GAINED since Tradebook started tracking it: tracked Net
   * plus post-boundary cashflows. Measured from the account's own value anchor,
   * never from the configured size — otherwise an account tracked from halfway
   * would report the difference between the two as profit it never made.
   */
  result: number;
  /** The account's declared opening value (the value anchor), or its size. */
  anchor: number;
  target: number;
  maxLoss: number;
  dailyLoss: number;
  /** Distinct symbols traded, for the demo card's mini row. */
  symbols: number;
  /** The full account metric set — one engine, so the card can never drift. */
  m: AccountMetrics;
}

export class AccountsListView extends ItemView {
  plugin: TradebookPlugin;
  trades: Trade[] = [];

  /** How the list is grouped — remembered in settings. */
  private get groupBy(): GroupMode {
    const v = this.plugin.settings.accountsGroupBy;
    return v === "firm" || v === "firm-type" || v === "copy" ? v : "type";
  }

  constructor(leaf: WorkspaceLeaf, plugin: TradebookPlugin) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType(): string {
    return ACCOUNTS_LIST_VIEW_TYPE;
  }

  getDisplayText(): string {
    return "Accounts";
  }

  getIcon(): string {
    return "user";
  }

  async onOpen(): Promise<void> {
    this.trades = await this.plugin.loadTradesExpanded();
    this.render();
  }

  async refresh(): Promise<void> {
    this.trades = await this.plugin.loadTradesExpanded();
    this.render();
  }

  // ---------------------------------------------------------------- helpers
  private tradesFor(acc: PropAccount): Trade[] {
    const name = (acc.name || "").trim().toLowerCase();
    return excludeSuperseded(
      this.trades.filter((t) => {
        if (!isFiniteNumber(t.pnl) || !t.date) return false;
        const mapped = this.plugin.mappedAccount(t.account);
        const matches = mapped ? mapped.id === acc.id : (t.account || "").trim().toLowerCase() === name;
        if (!matches) return false;
        const boundary = accountBoundary(acc);
        if (boundary && !isTrackedTrade(t, boundary)) return false;
        return true;
      })
    );
  }

  private statsFor(acc: PropAccount): AccStats {
    const list = this.tradesFor(acc);
    let net = 0;
    let wins = 0;
    let losses = 0;
    let first = "";
    let last = "";
    // The Net sign of the decision, not the Gross sign of a row: the card's
    // money and the card's win rate have to be looking at the same results.
    const outcomes = netOutcomes(list);
    for (const t of list) {
      net += netPnl(t);
      const decided = outcomes.get(t) ?? netPnl(t);
      if (decided > 0) wins += 1;
      else if (decided < 0) losses += 1;
      if (!first || t.date < first) first = t.date;
      if (!last || t.date > last) last = t.date;
    }
    const size = resolveAccountView(acc).rules;
    const withdrawn = this.plugin.accountPayoutsTotal(acc.id);
    const deposited = this.plugin.accountDepositsTotal(acc.id);
    const symbols = new Set(list.map((t) => (t.symbol || "").toUpperCase()).filter(Boolean)).size;
    // The value anchor is read once and used for both the balance and the result,
    // so the two can never be measured from different baselines.
    const anchor = this.plugin.openingCapitalOf(acc.id);
    // One metrics engine for the whole app: the card reads from it instead of
    // re-deriving wins, drawdown or anything else on its own.
    const m = computeAccountMetrics({
      trades: list,
      size: acc.size,
      capital: anchor,
      trackingStart: trackingStartOf(acc),
      openingPeak: openingPeakOf(acc) ?? undefined,
      target: size.target,
      maxLoss: size.maxLoss,
      ddLockOffset: size.ddLockOffset,
      ddNoLock: size.maxLossType === "eod-trailing-open",
      dailyLoss: size.dailyLoss,
      consistency: size.consistency,
      consistencyBasis: size.consistencyBasis,
      reentryWindowMinutes: this.plugin.settings.reentryWindowMinutes,
      dayKey: (t) => this.dayKeyOf(t),
      todayKey: this.todayKey(),
      withdrawn,
      cashflows: accountCashflows(
        this.plugin.payoutsFor(acc.id),
        this.plugin.depositsFor(acc.id),
        this.plugin.feeAdjustmentsFor(acc.id)
      ),
    });
    return {
      net,
      count: list.length,
      wins,
      winRate: wins + losses > 0 ? (wins / (wins + losses)) * 100 : 0,
      first,
      last,
      withdrawn,
      deposited,
      // What is actually in the account: the value it held when tracking began,
      // plus what you made since, minus what you took out, plus what you put in.
      // A payout is money that left — the card must not keep showing it as if it
      // were still there.
      value: m.balance,
      // The gain since tracking, from that same anchor. Zero on a brand-new
      // tracked account, whatever the configured size says.
      result: m.balance - anchor,
      anchor,
      target: size?.target ?? 0,
      maxLoss: size?.maxLoss ?? 0,
      dailyLoss: size?.dailyLoss ?? 0,
      symbols,
      m,
    };
  }

  private dayKeyOf(t: Trade): string {
    return tradeDayInZone(t, this.plugin.settings.timeZone);
  }

  private todayKey(): string {
    return todayKey(this.plugin.settings.timeZone);
  }

  private daysSince(iso: string): number {
    if (!iso) return 0;
    const [y, m, d] = iso.split("-").map(Number);
    const [ty, tm, td] = this.todayKey().split("-").map(Number);
    if (!y || !m || !d || !ty || !tm || !td) return 0;
    const ms = Date.UTC(ty, tm - 1, td) - Date.UTC(y, m - 1, d);
    return Math.max(0, Math.round(ms / 86400000));
  }

  private accounts(): PropAccount[] {
    return this.plugin.settings.propAccounts || [];
  }

  // ------------------------------------------------------------------ render
  render(): void {
    const root = this.contentEl;
    root.empty();
    root.addClass("tj-accounts-list");
    const main = renderAppShell(root, this.plugin, "accounts");
    const all = this.accounts();
    const stats = new Map<string, AccStats>(all.map((a) => [a.id, this.statsFor(a)]));

    // ---------------- header ----------------
    const head = main.createDiv({ cls: "tj-acct-header" });
    const titles = head.createDiv();
    titles.createEl("h1", { text: "Accounts", cls: "tj-view-h1" });
    titles.createEl("p", {
      cls: "tj-import-info",
      text: "Portfolio overview — totals first, then each firm, then the account itself.",
    });
    // The same outline square the rest of the app uses for header actions — one
    // recipe, no words. The explanation lives in our own tip (never the engine's
    // black box), and the accessible name travels in a `tj-sr-only` span.
    const actions = head.createDiv({ cls: "tj-acct-header-actions" });

    // Two accounts are the minimum for anything to copy anything, so the copy
    // groups square says why it is off instead of opening an empty room.
    const groupsBtn = actions.createEl("button", {
      cls: "tj-iconbtn",
      attr: { type: "button" },
    });
    setIcon(groupsBtn, "users");
    groupsBtn.createSpan({ cls: "tj-sr-only", text: "Trading groups" });
    if (all.length < 2) {
      groupsBtn.disabled = true;
      attachTip(groupsBtn, { title: "Trading groups", sub: "Add a second account to copy between." });
    } else {
      attachTip(groupsBtn, { title: "Trading groups", sub: "Which account leads, who copies it, and how." });
      groupsBtn.addEventListener("click", () => openCopyGroups(this.plugin));
    }

    const addBtn = actions.createEl("button", {
      cls: "tj-iconbtn is-primary",
      attr: { type: "button", "data-tour": "add-account" },
    });
    setIcon(addBtn, "plus");
    addBtn.createSpan({ cls: "tj-sr-only", text: "Add account" });
    attachTip(addBtn, { title: "Add account", sub: "One, or a whole batch at once." });
    addBtn.addEventListener("click", () => {
      openAccountWizard(this.plugin, {
        onDone: () => void this.refresh(),
      });
    });

    const settingsBtn = actions.createEl("button", {
      cls: "tj-iconbtn",
      attr: { type: "button" },
    });
    setIcon(settingsBtn, "sliders-horizontal");
    settingsBtn.createSpan({ cls: "tj-sr-only", text: "Settings" });
    attachTip(settingsBtn, { title: "Settings", sub: "How this page is grouped and how it reads." });
    settingsBtn.addEventListener("click", () => openAccountsDisplay(this.plugin));

    // ---------------- adaptive strip ----------------
    this.renderStrip(main, all, stats);

    // ---------------- P&L across accounts ----------------
    this.renderPortfolioChart(main, all);

    // ---------------- account mix by type (compact, under chart) ----------------
    this.renderComposition(main, all);

    // ---------------- how the cards are grouped (right above them) ----------------
    this.renderGroupBar(main, all);

    // ---------------- groups of cards ----------------
    this.renderGroups(main, all, stats);

    // ---------------- archived ----------------
    // Optional: some journals keep past evals out of the way entirely.
    if (this.plugin.settings.accountsShowArchived !== false) this.renderArchived(main);

    // The cards are filled before they are inserted into this root. Now that
    // every figure is in the document, give the masks the figures' widths so a
    // caller reading geometry right after render() sees final boxes.
    settleMoneyWidths();
  }

  private isDemo(acc: PropAccount): boolean {
    return acc.type === "demo";
  }

  /** The colour of the copy group an account belongs to, or "" when it is free. */
  private groupTint(acc: PropAccount): string {
    if (acc.copyRole === "base") return acc.copyGroupColor?.trim() || "";
    if (!acc.copyBaseId) return "";
    return this.accounts().find((a) => a.id === acc.copyBaseId)?.copyGroupColor?.trim() || "";
  }

  /** Accounts that feed the portfolio totals (demo accounts excluded by default). */
  private portfolioAccounts(all: PropAccount[]): PropAccount[] {
    if (this.plugin.settings.excludeDemosFromPortfolio === false) return all;
    return all.filter((a) => !this.isDemo(a));
  }

  /**
   * The window the chart and the strip totals are showing. Trailing windows are
   * measured from today, so the only thing stored is which one you picked.
   */
  private chartWindow(): { id: ChartPeriod; label: string; from: string } {
    const id = (this.plugin.settings.accountsChartPeriod ?? "all");
    const def = CHART_PERIODS.find((p) => p.id === id) ?? CHART_PERIODS[0];
    if (!def.months) return { id: def.id, label: def.label, from: "" };
    const today = todayKey(this.plugin.settings.timeZone);
    const [year, month, day] = today.split("-").map(Number);
    const targetMonth = new Date(Date.UTC(year, month - 1 - def.months, 1));
    const targetYear = targetMonth.getUTCFullYear();
    const targetIndex = targetMonth.getUTCMonth();
    const lastDay = new Date(Date.UTC(targetYear, targetIndex + 1, 0)).getUTCDate();
    const start = new Date(Date.UTC(targetYear, targetIndex, Math.min(day, lastDay)));
    return { id: def.id, label: def.label, from: start.toISOString().slice(0, 10) };
  }

  private renderStrip(main: HTMLElement, all: PropAccount[], stats: Map<string, AccStats>): void {
    const strip = main.createDiv({ cls: "tj-acct-strip" });
    const portfolio = this.portfolioAccounts(all);
    const demoCount = all.length - portfolio.length;
    const firms = new Set(portfolio.map((a) => firmLabel(a.firmId) || a.firmId));

    // Reference capital is the sum of each included account's configured size —
    // the RULE anchor, which is what the account's own rules are written
    // against. It is deliberately not the balance baseline (see `result`).
    const capital = portfolio.reduce((s, a) => s + (a.size || 0), 0);
    const w = this.chartWindow();
    // Totals follow the chart window. The account cards do not: an account's
    // state (drawdown, target, eligibility) is always its whole life.
    const flat = portfolio.flatMap((a) => this.tradesFor(a));
    // The window is computed from today in the Journal Timezone, so membership
    // is judged on the journal day too — not on the recorded date.
    const windowTrades = w.from ? flat.filter((t) => this.dayKeyOf(t) >= w.from) : flat;
    // A copied trade lives in every account it reached. Count it once: gather
    // the real accounts' trades and dedupe by copyBaseKey. Money stays summed.
    const trades = analyticsTrades(windowTrades).unique.length;
    // Payouts follow the window too, so the strip and the chart tell one story.
    // "All time" is just the window that starts at the beginning.
    const withdrawn = portfolio.reduce(
      (s, a) =>
        s +
        this.plugin
          .payoutsFor(a.id)
          .filter((p) => !w.from || p.date >= w.from)
          .reduce((t, p) => t + Math.abs(p.amount), 0),
      0,
    );
    const payoutCount = portfolio.reduce(
      (s, a) => s + this.plugin.payoutsFor(a.id).filter((p) => !w.from || p.date >= w.from).length,
      0,
    );
    /** Sub-line bits, so "which window" is never a guess. */
    const sub = (...bits: string[]) => bits.filter(Boolean).join(" · ");
    const windowNote = w.from ? w.label.toLowerCase() : "";

    const cell = (label: string, value: string, sub?: string, tone = "", info?: string) => {
      const m = strip.createDiv({ cls: "tj-acct-strip-cell" });
      const k = m.createDiv({ cls: "tj-acct-strip-k" });
      k.createSpan({ text: label });
      if (info) {
        const i = k.createSpan({ cls: "tj-info-dot" });
        setIcon(i, "info");
        attachTip(i, { title: label, sub: info });
      }
      const v = m.createDiv({ cls: `tj-acct-strip-v ${tone}`.trim() });
      // A strip cell is money or a count; only the money is masked.
      if (/\p{Sc}/u.test(value)) showFigure(v, this.plugin.settings, value, { label });
      else v.setText(value);
      if (sub) m.createDiv({ cls: "tj-acct-strip-sub", text: sub });
    };

    const accountSub = demoCount
      ? `${portfolio.length} included · ${demoCount} demo excluded`
      : `${portfolio.length} included · ${firms.size} firm${firms.size === 1 ? "" : "s"}`;
    // This is the current journal-recorded value, not a live broker snapshot.
    const inAccounts = portfolio.reduce((s, a) => s + (stats.get(a.id)?.value ?? 0), 0);
    // What these accounts have GAINED since Tradebook started tracking them:
    // each account measured from its own value anchor, so an account tracked
    // from halfway can never report the gap between its opening balance and its
    // configured size as profit. For an account with no tracking boundary the
    // anchor IS its size, and this is exactly the old figure.
    const trackedResult = portfolio.reduce((s, a) => s + (stats.get(a.id)?.result ?? 0), 0);
    const accountValueChange = trackedResult;
    cell("Account Capital", fmtMoney(capital), sub("configured sizes", "included accounts"), "", "Total configured capital across included accounts. This is the account size your firm's rules are written against — the account's recorded value can sit above or below it.");
    cell(
      "Remaining Account P&L",
      fmtMoney(accountValueChange),
      sub("since tracking started", "all time"),
      accountValueChange >= 0 ? "tj-pos" : "tj-neg",
      "Tracked trading results, costs, payouts and adjustments since each account's tracking start. Measured from the account's own opening balance, so an account tracked from halfway is never credited with the difference between its opening balance and its configured size.",
    );
    cell(
      "Recorded Value",
      fmtMoney(inAccounts),
      sub("current recorded value", "all time"),
      "",
      "What these accounts are worth now: each account's balance at its tracking start plus everything recorded since. Not live broker equity.",
    );
    cell("Accounts Included", String(portfolio.length), accountSub, "", `Only active accounts in the current portfolio population. ${this.plugin.settings.excludeDemosFromPortfolio === false ? "Demo accounts are included." : "Demo accounts are excluded."}`);
    cell("Paid Out", withdrawn ? fmtMoney(withdrawn) : "$0", sub(`${payoutCount} recorded payout${payoutCount === 1 ? "" : "s"}`, windowNote), withdrawn > 0 ? "tj-pos" : "", "Recorded historical payouts: money already withdrawn from accounts. They reduce current account balances but do not reduce trading P&L or establish trader income/withdrawable eligibility. Follows the selected window.");
    cell("Trades", String(trades), sub(`across ${portfolio.length} account${portfolio.length === 1 ? "" : "s"}`, windowNote), "", "Every trade counts once, however many accounts copied it. Real accounts only.");

    if (demoCount) {
      main.createDiv({ cls: "tj-acct-strip-note", text: "Demo accounts are excluded from these totals — open the Demo card below to see its numbers." });
    }
  }

  /**
   * Composition by account type — a thin, quiet strip under the chart. It counts
   * accounts, not capital: the money already lives in the strip above and in the
   * curve. Demos count here (they are real rows in the list), so the bar simply
   * mirrors the types you actually keep.
   */
  private renderComposition(main: HTMLElement, all: PropAccount[]): void {
    if (all.length < 2) return;

    const buckets = new Map<string, { label: string; color: string; count: number }>();
    for (const a of all) {
      const key = typeKey(a.type);
      let b = buckets.get(key);
      if (!b) {
        b = { label: typeLabel(key), color: typeColor(key), count: 0 };
        buckets.set(key, b);
      }
      b.count += 1;
    }
    const rows = [...buckets.values()].sort((a, b) => b.count - a.count);
    if (rows.length < 2) return;
    const total = rows.reduce((s, b) => s + b.count, 0);
    if (total <= 0) return;

    const row = main.createDiv({ cls: "tj-acct-comp" });
    row.createSpan({ cls: "tj-acct-comp-lbl", text: "Accounts" });

    const bar = row.createDiv({ cls: "tj-acct-comp-bar" });
    const legend = row.createDiv({ cls: "tj-acct-comp-legend" });
    rows.forEach((b, idx) => {
      const pct = (b.count / total) * 100;
      const plural = b.count === 1 ? "" : "s";
      const seg = bar.createDiv({ cls: "tj-acct-comp-seg" });
      seg.style.width = `${pct}%`;
      seg.style.background = b.color;
      attachTip(seg, { title: b.label, sub: `${b.count} account${plural} · ${pct.toFixed(0)}% of the list` });

      if (idx) legend.createSpan({ cls: "tj-acct-comp-sep", text: "·" });
      const sp = legend.createSpan({ cls: "tj-acct-comp-key" });
      const dot = sp.createEl("i");
      dot.style.background = b.color;
      sp.createSpan({ text: `${b.label} ${pct.toFixed(0)}%` });
      attachTip(sp, { title: `${b.label} ${pct.toFixed(0)}%`, sub: `${b.count} account${plural} of ${total}` });
    });
  }

  /**
   * Account movement — net trade results plus dated account events. Starts at
   * zero for the selected window, with each event category marked separately.
   */
  private renderPortfolioChart(main: HTMLElement, all: PropAccount[]): void {
    const portfolio = this.portfolioAccounts(all);
    const w = this.chartWindow();
    const chartLegs = portfolio.flatMap((account) => this.tradesFor(account)).filter((trade) => !w.from || this.dayKeyOf(trade) >= w.from);
    const incompleteLegs = unCostedLegCount(chartLegs);
    const costNote = incompleteLegs
      ? ` ${noCostRecordedNote(incompleteLegs)}`
      : " Net trading results include recorded costs.";
    const card = main.createDiv({ cls: "tj-acct-chartcard" });

    // Title on the left; the value and the window grouped on the right of the
    // same line. The number closes the sentence the title opens, and the plot
    // stays completely free for the curve.
    const head = card.createDiv({ cls: "tj-acct-chart-head" });
    const k = head.createDiv({ cls: "tj-acct-chart-k" });
    k.createSpan({ text: "Account Movement" });
    const i = k.createSpan({ cls: "tj-info-dot" });
    setIcon(i, "info");
    attachTip(i, {
      title: "Account Movement",
      sub: `Recorded account change this window, trading and cash. Dashed line: previous period.${costNote}`,
    });

    const headR = head.createDiv({ cls: "tj-acct-chart-headr" });
    // Filled once the series is built; hidden until then so an empty account
    // never shows a dangling sign.
    const val = headR.createDiv({ cls: "tj-acct-chart-val" });
    val.setCssStyles({ display: "none" });

    const periodHost = headR.createDiv({ cls: "tj-acct-chart-period" });
    mountDropdown(
      periodHost,
      CHART_PERIODS.map((p) => ({ id: p.id, label: p.label })),
      w.id,
      (id) => {
        this.plugin.settings.accountsChartPeriod = id as ChartPeriod;
        void this.plugin.saveSettings().then(() => this.render());
      },
      { align: "right", title: "The window this chart and the totals above are showing" }
    );

    const perAccount = portfolio.map((a) => ({ acc: a, list: this.tradesFor(a) }));
    // Every day is needed, even outside the window: the ghost line is the stretch
    // of trading days immediately before it.
    const allDays = new Map<string, number>();
    for (const { list } of perAccount) {
      for (const t of list) {
        if (t.timeUnresolved) continue;
        allDays.set(t.date, (allDays.get(t.date) ?? 0) + netPnl(t));
      }
    }
    const inWindow = (d: string) => !w.from || d >= w.from;

    // Cash flows and balance adjustments belonging to the accounts shown here.
    const ids = new Set(portfolio.map((a) => a.id));
    type EventKind = "payout" | "deposit" | "adjustment";
    const events: Array<{ date: string; amount: number; kind: EventKind }> = [];
    for (const p of this.plugin.settings.payouts ?? []) {
      if (ids.has(p.accountId) && inWindow(p.date)) events.push({ date: p.date, amount: -Math.abs(p.amount), kind: "payout" });
    }
    for (const d of this.plugin.settings.deposits ?? []) {
      if (ids.has(d.accountId) && inWindow(d.date)) events.push({ date: d.date, amount: Math.abs(d.amount), kind: "deposit" });
    }
    for (const a of this.plugin.settings.feeAdjustments ?? []) {
      if (ids.has(a.accountId) && inWindow(a.date) && Number.isFinite(a.amount)) {
        events.push({ date: a.date, amount: a.amount, kind: "adjustment" });
      }
    }
    const movementByDay = new Map<string, number>();
    const eventsByDay = new Map<string, Map<EventKind, { amount: number; count: number }>>();
    for (const event of events) {
      movementByDay.set(event.date, (movementByDay.get(event.date) ?? 0) + event.amount);
      let byKind = eventsByDay.get(event.date);
      if (!byKind) {
        byKind = new Map();
        eventsByDay.set(event.date, byKind);
      }
      const bucket = byKind.get(event.kind) ?? { amount: 0, count: 0 };
      bucket.amount += event.amount;
      bucket.count++;
      byKind.set(event.kind, bucket);
    }

    // The window starts at zero: this is movement during the window, not the
    // nominal account sizes or the balances at its start.
    const allTradeDays = [...allDays.keys()].sort();
    const tradeDays = allTradeDays.filter(inWindow);
    const dates = [...new Set([...tradeDays, ...movementByDay.keys()])].sort();
    if (!dates.length) {
      card.createDiv({ cls: "tj-empty", text: `No account activity in the ${w.label.toLowerCase()}.` });
      return;
    }
    let run = 0;
    const values = dates.map((d) => (run += (allDays.get(d) ?? 0) + (movementByDay.get(d) ?? 0)));

    const last = values[values.length - 1] ?? 0;

    // Ghost line: the same number of trading days immediately before this window.
    const prior = allTradeDays.filter((d) => d < dates[0]);
    const tail = tradeDays.length ? prior.slice(-tradeDays.length) : [];
    let g = 0;
    const ghost = tail.map((d) => (g += allDays.get(d) ?? 0));

    // One marker per date and event category keeps coincident events discoverable.
    const idxOf = new Map(dates.map((d, di) => [d, di]));
    const markers = [...eventsByDay.entries()].flatMap(([date, byKind]) =>
      [...byKind.entries()].map(([kind, event]) => {
        const label = kind === "adjustment" ? "Balance adjustment" : kind === "deposit" ? "Deposit" : "Payout";
        const count = event.count > 1 ? ` · ${event.count} events` : "";
        return {
          index: idxOf.get(date) ?? 0,
          kind: kind === "adjustment" ? "adjustment" as const : kind === "deposit" ? "in" as const : "out" as const,
          title: `${label} ${kind === "adjustment" ? fmtMoney(event.amount) : fmtMoney(Math.abs(event.amount))}${count} · ${date}`,
        };
      })
    );

    // The value lives up in the header (next to the window chip), so the plot is
    // left entirely to the curve.
    const headVal = val.createSpan({ cls: last >= 0 ? "tj-pos" : "tj-neg" });
    showFigure(headVal, this.plugin.settings, fmtMoney(last), { label: "Account movement" });
    val.setCssStyles({ display: "" });

    const chart = card.createDiv({ cls: "tj-acct-chart" });
    renderLineChart(chart, {
      values,
      dates,
      key: "accounts-portfolio",
      format: this.plugin.settings.dateFormat,
      animations: this.plugin.settings.animations !== false,
      baseline: 0,
      baseLine: 0,
      fadeFloor: 0,
      markers,
      hoverLines: (i) => {
        const byKind = eventsByDay.get(dates[i] ?? "");
        const rows: Array<[string, string, string]> = [];
        const payout = byKind?.get("payout");
        const deposit = byKind?.get("deposit");
        const adjustment = byKind?.get("adjustment");
        if (payout) rows.push(["Payout", fmtMoney(Math.abs(payout.amount)), "tj-cash"]);
        if (deposit) rows.push(["Deposit", fmtMoney(deposit.amount), "tj-pos"]);
        if (adjustment) rows.push([
          adjustment.count > 1 ? `Balance adjustments (${adjustment.count})` : "Balance adjustment",
          fmtMoney(adjustment.amount),
          "tj-cost",
        ]);
        return rows;
      },
      secondary: ghost.length > 1 ? [{ values: ghost, color: "#8a8a8a", width: 1.2, dash: true, label: "previous Net P&L only" }] : [],
    });

    if (ghost.length > 1 || events.length) {
      const footer = card.createDiv({ cls: "tj-acct-chart-legend" });
      const item = (color: string, text: string, shape: "dot" | "dash" = "dot") => {
        const sp = footer.createSpan();
        const el = sp.createEl("i");
        el.style.background = color;
        if (shape === "dash") {
          el.setCssStyles({ width: "14px" });
          el.setCssStyles({ height: "2px" });
          el.setCssStyles({ borderRadius: "1px" });
          el.setCssStyles({ opacity: ".75" });
        } else {
          el.setCssStyles({ width: "8px" });
          el.setCssStyles({ height: "8px" });
          el.setCssStyles({ borderRadius: "50%" });
        }
        sp.createSpan({ text });
      };
      if (ghost.length > 1) item("#8a8a8a", "previous-period Net P&L only", "dash");
      if (events.some((event) => event.kind === "deposit")) item("#34d17a", "deposit");
      if (events.some((event) => event.kind === "payout")) item("var(--tj-tone-mid)", "payout");
      if (events.some((event) => event.kind === "adjustment")) item("var(--tj-fg-3)", "balance adjustment");
    }
  }

  /** True when at least one account takes part in copy trading (leader or copier). */
  private hasCopyGroups(all: PropAccount[]): boolean {
    return all.some((a) => !!a.copyRole || !!a.copyBaseId);
  }

  /** The stored mode, downgraded to "type" when it can't be honoured right now. */
  private effectiveGroupBy(all: PropAccount[]): GroupMode {
    const mode = this.groupBy;
    return mode === "copy" && !this.hasCopyGroups(all) ? "type" : mode;
  }

  /**
   * The grouping control, on a line of its own between the capital bar and the
   * cards. It is a view choice, so it belongs next to the content it changes —
   * and the old left rail (search + role) is gone, giving the cards the width.
   */
  private renderGroupBar(host: HTMLElement, all: PropAccount[]): void {
    const row = host.createDiv({ cls: "tj-acct-gbrow" });
    row.createSpan({ cls: "tj-acct-gbrow-lbl", text: "Group by" });
    const gbWrap = row.createDiv({ cls: "tj-acct-gbwrap" });
    const modes: Array<[GroupMode, string, string, string]> = [
      ["type", "Account type", "layout-grid", "One section per account type — Funded, Evaluation, Demo. Archived stays last."],
      ["firm", "Firm", "building-2", "One section per prop firm."],
      ["firm-type", "Firm → type", "corner-down-right", "Firm as the parent, account type nested inside."],
    ];
    if (this.hasCopyGroups(all)) {
      modes.push(["copy", "Trading group", "users", "The leader and the accounts that copy it, grouped together."]);
    }
    const active = this.effectiveGroupBy(all);
    const current = modes.find((m) => m[0] === active) ?? modes[0];
    const ghost = gbWrap.createDiv({ cls: "tj-acct-gb", attr: { "aria-expanded": "false" } });
    attachTip(ghost, { title: current[1], sub: current[3] });
    const ghostIcon = ghost.createSpan({ cls: "tj-acct-gb-ic" });
    setIcon(ghostIcon, current[2]);
    ghost.createSpan({ cls: "tj-acct-gb-t", text: current[1] });
    const ghostChev = ghost.createSpan({ cls: "tj-acct-gb-chev" });
    setIcon(ghostChev, "chevron-down");

    const pop = gbWrap.createDiv({ cls: "tj-acct-gbpop" });
    for (const [id, label, icon, hint] of modes) {
      const row = pop.createDiv({ cls: "tj-acct-gbopt" + (active === id ? " on" : "") });
      const rowIcon = row.createSpan({ cls: "tj-acct-gb-ic" });
      setIcon(rowIcon, icon);
      row.createSpan({ cls: "tj-acct-gb-t", text: label });
      // How many sections this choice produces, so the label is never a guess.
      row.createSpan({ cls: "tj-acct-gb-n", text: String(this.buildSections(all, id).length) });
      attachTip(row, { title: label, sub: hint });
      // A real control, not a div with a click handler: opening this menu with
      // the keyboard has to leave somewhere to go.
      activatable(row, () => {
        gbWrap.removeClass("is-open");
        if (this.groupBy === id) return;
        this.plugin.settings.accountsGroupBy = id;
        void this.plugin.saveSettings();
        this.render();
      });
    }
    // The trigger is a div, so it needs the same three moves every other
    // click surface gets — a menu nothing can open is not a menu.
    activatable(ghost, () => {
      const open = !gbWrap.hasClass("is-open");
      gbWrap.toggleClass("is-open", open);
      if (!open) return;
      // Bound on open, not at render: the panel is display:none while closed,
      // and focus must not be sent into a hidden menu.
      bindPopover(ghost, pop, () => gbWrap.removeClass("is-open"));
      // Close on the next click anywhere else; removed as soon as it fires.
      const onDoc = (e: Event) => {
        if (gbWrap.contains(e.target as Node)) return;
        gbWrap.removeClass("is-open");
        document.removeEventListener("pointerdown", onDoc, true);
      };
      document.addEventListener("pointerdown", onDoc, true);
    });
  }

  /** Re-render just the groups + tiles (used after a group rename). */
  private rerenderBody(): void {
    const host = this.contentEl.querySelector(".tj-acct-groups");
    if (!host) return;
    host.empty();
    const all = this.accounts();
    const stats = new Map<string, AccStats>(all.map((a) => [a.id, this.statsFor(a)]));
    this.fillGroups(host as HTMLElement, all, stats);
  }

  private renderGroups(content: HTMLElement, all: PropAccount[], stats: Map<string, AccStats>): void {
    this.fillGroups(content.createDiv({ cls: "tj-acct-groups" }), all, stats);
  }

  private fillGroups(host: HTMLElement, all: PropAccount[], stats: Map<string, AccStats>): void {
    if (!all.length) {
      renderEmptyBox(host, {
        title: "No accounts yet",
        sub: "Create your first account — it is where every trade is recorded. Old trades can be imported afterwards.",
        primaryText: "Create an account",
        primaryIcon: "plus",
        onPrimary: () => openAccountWizard(this.plugin, { onDone: () => void this.refresh() }),
        secondaryText: "Import trades",
        secondaryIcon: "upload",
        onSecondary: () => this.plugin.openImport(),
      });
      return;
    }

    // The user can park the account types they never look at (Settings →
    // Accounts page). The accounts stay in the data — they just leave this list.
    const visible = new Set<string>(this.plugin.settings.accountsVisibleTypes ?? typeOrder());
    const shown = all.filter((a) => visible.has(typeKey(a.type)));
    if (!shown.length) {
      host.createDiv({
        cls: "tj-empty",
        text: "No account types are shown — pick some under “Account types shown” in the plugin settings.",
      });
      return;
    }

    for (const sec of this.buildSections(shown, undefined, stats)) this.renderSection(host, sec, stats);
  }

  /**
   * A leader always reads first: when a section holds a copy group, the account
   * the others mirror sits at the top, then everything else by name. Without a
   * copy link the list is plain alphabetical, exactly as before.
   */
  /** How the user asked the cards to be ordered inside a section. */
  private accountsSort(): "name" | "balance" | "net" | "dd" {
    const v = this.plugin.settings.accountsSort;
    return v === "balance" || v === "net" || v === "dd" ? v : "name";
  }

  private byRoleThenName(a: PropAccount, b: PropAccount, stats?: Map<string, AccStats>): number {
    const rank = (x: PropAccount) => (x.copyRole === "base" ? 0 : 1);
    const d = rank(a) - rank(b);
    if (d !== 0) return d;
    const mode = this.accountsSort();
    if (mode !== "name" && stats) {
      // Biggest first: balance, net P&L or share of the drawdown already used.
      const key = (x: PropAccount) => {
        const st = stats.get(x.id);
        if (!st) return 0;
        if (mode === "balance") return st.value;
        if (mode === "net") return st.net;
        const dd = drawdownUsage(st.m, st.maxLoss);
        return dd ? dd.pct / 100 : -1;
      };
      const dv = key(b) - key(a);
      if (Math.abs(dv) > 1e-9) return dv;
    }
    return a.name.localeCompare(b.name);
  }

  /** Accounts sorted by type (Funded → … → Demo), then leader-first, then name. */
  private sortInType(accs: PropAccount[], stats?: Map<string, AccStats>): PropAccount[] {
    return accs.slice().sort((a, b) => {
      const d = typeRank(a.type) - typeRank(b.type);
      return d !== 0 ? d : this.byRoleThenName(a, b, stats);
    });
  }

  /** Turn the filtered accounts into sections for the current "Group by" mode. */
  private buildSections(
    filtered: PropAccount[],
    mode: GroupMode = this.effectiveGroupBy(filtered),
    stats?: Map<string, AccStats>
  ): AccSection[] {
    const byFirm = new Map<string, PropAccount[]>();
    for (const a of filtered) {
      const key = a.firmId || "unknown";
      if (!byFirm.has(key)) byFirm.set(key, []);
      byFirm.get(key)!.push(a);
    }
    const firmName = (id: string) => firmLabel(id) || id;
    const firms = [...byFirm.entries()].sort((x, y) => firmName(x[0]).localeCompare(firmName(y[0])));

    if (mode === "copy") {
      const byId = new Map(filtered.map((a) => [a.id, a]));
      const groups = new Map<string, PropAccount[]>();
      const claimed = new Set<string>();
      for (const a of filtered) {
        if (!a.copyBaseId) continue;
        const lead = byId.get(a.copyBaseId);
        const gk = lead ? lead.id : `missing:${a.copyBaseId}`;
        if (!groups.has(gk)) groups.set(gk, []);
        groups.get(gk)!.push(a);
        claimed.add(a.id);
        if (lead) claimed.add(lead.id);
      }
      const out: AccSection[] = [];
      for (const [gk, copiers] of groups) {
        const lead = byId.get(gk);
        const hero = lead ?? copiers[0];
        const members = copiers.filter((c) => c.id !== hero.id);
        out.push({
          key: `copy:${gk}`,
          label: lead?.copyGroupName?.trim() || `Trading group — ${lead ? lead.name : hero.name}`,
          accounts: [hero, ...members],
          heroId: hero.id,
          // The group's own colour, chosen in Manage, dresses the section and
          // the Leader/Copier tags — so the dot there has a consequence here.
          tone: lead?.copyGroupColor?.trim() || typeColor(hero.type),
        });
      }
      out.sort((x, y) => x.label.localeCompare(y.label));
      const standalone = filtered.filter((a) => !claimed.has(a.id));
      if (standalone.length) {
        out.push({
          key: "copy:standalone",
          label: "Standalone",
          accounts: this.sortInType(standalone, stats),
          demo: standalone.every((a) => this.isDemo(a)),
        });
      }
      return out;
    }

    if (mode === "type") {
      const out: AccSection[] = [];
      for (const t of typeOrder()) {
        const accs = filtered.filter((a) => typeKey(a.type) === t).sort((a, b) => this.byRoleThenName(a, b, stats));
        if (!accs.length) continue;
        out.push({ key: `type:${t}`, label: typeLabel(t), accounts: accs, demo: t === "demo", tone: typeColor(t) });
      }
      return out;
    }

    if (mode === "firm") {
      return firms.map(([fid, accs]) => ({
        key: `firm:${fid}`,
        label: firmName(fid),
        accounts: this.sortInType(accs, stats),
        demo: accs.every((a) => this.isDemo(a)),
      }));
    }

    // firm → type: the firm is the parent, the account type the child.
    return firms.map(([fid, accs]) => {
      const children: AccSection[] = [];
      for (const t of typeOrder()) {
        const sub = accs.filter((a) => typeKey(a.type) === t).sort((a, b) => this.byRoleThenName(a, b, stats));
        if (!sub.length) continue;
        children.push({
          key: `firm:${fid}/type:${t}`,
          label: typeLabel(t),
          accounts: sub,
          demo: t === "demo",
          tone: typeColor(t),
        });
      }
      return {
        key: `firm:${fid}`,
        label: firmName(fid),
        accounts: this.sortInType(accs, stats),
        demo: accs.every((a) => this.isDemo(a)),
        children,
      };
    });
  }

  /**
   * Right-hand side of a section title. The account count lives in its own pill
   * next to the label, so this only carries the money — and, for a copy group,
   * the shape of the group.
   */
  private sectionMeta(sec: AccSection, stats: Map<string, AccStats>): string {
    const accs = sec.accounts;
    if (sec.demo || accs.every((a) => this.isDemo(a))) return "not counted in totals";
    const counted = this.portfolioAccounts(accs);
    const total = counted.reduce((s, a) => s + (stats.get(a.id)?.value ?? 0), 0);
    const net = counted.reduce((s, a) => s + (stats.get(a.id)?.net ?? 0), 0);
    if (sec.heroId) {
      const copiers = Math.max(0, accs.length - 1);
      return moneyText(
        this.plugin.settings,
        `Leader + ${copiers} copier${copiers === 1 ? "" : "s"} · Balance ${fmtMoney(total)} · Net ${fmtMoney(net)}`,
      );
    }
    return moneyText(this.plugin.settings, `Balance ${fmtMoney(total)} · Net ${fmtMoney(net)}`);
  }

  /**
   * Inline rename for a trading group. The leader account owns the name, so it
   * travels with the group — no extra registry to keep in sync.
   */
  private editGroupName(sh: HTMLElement, sec: AccSection): void {
    const acc = this.accounts().find((a) => a.id === sec.heroId);
    const nameEl = sh.querySelector<HTMLElement>(".tj-acct-h1-t");
    if (!acc || !nameEl) return;
    const input = createEl("input");
    input.type = "text";
    input.className = "tj-acct-sname-input";
    input.value = acc.copyGroupName ?? "";
    input.placeholder = `Trading group — ${acc.name}`;
    nameEl.replaceWith(input);
    input.focus();
    input.select();
    let done = false;
    const commit = async (save: boolean) => {
      if (done) return;
      done = true;
      if (save) {
        const v = input.value.trim();
        acc.copyGroupName = v || undefined;
        await this.plugin.saveSettings();
      }
      this.rerenderBody();
    };
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") void commit(true);
      else if (e.key === "Escape") void commit(false);
    });
    input.addEventListener("blur", () => void commit(true));
  }

  private renderSection(host: HTMLElement, sec: AccSection, stats: Map<string, AccStats>, sub = false): void {
    const onlyDemos = sec.demo || sec.accounts.every((a) => this.isDemo(a));
    const sect = host.createDiv({ cls: "tj-acct-sect" + (onlyDemos ? " is-demo" : "") + (sub ? " is-sub" : "") });
    const sh = sect.createDiv({ cls: "tj-acct-h1" });
    if (sec.tone) {
      const dot = sh.createSpan({ cls: "tj-acct-h1-dot" });
      dot.style.background = sec.tone;
    }
    const title = sh.createSpan({ cls: "tj-acct-h1-t", text: sec.label });
    if (sec.tone) title.style.color = sec.tone;
    sh.createSpan({ cls: "tj-acct-h1-c", text: String(sec.accounts.length) });
    if (sec.heroId) {
      const edit = sh.createEl("button", {
        cls: "tj-acct-sedit",
        attr: { type: "button", "aria-label": "Rename this trading group" },
      });
      setIcon(edit, "pencil");
      edit.addEventListener("click", (ev) => {
        ev.stopPropagation();
        this.editGroupName(sh, sec);
      });
    }
    sh.createSpan({ cls: "tj-acct-h1-line" });
    const meta = sh.createSpan({ cls: "tj-acct-h1-m", text: this.sectionMeta(sec, stats) });
    if (!onlyDemos) {
      const legs = this.portfolioAccounts(sec.accounts).flatMap((account) => this.tradesFor(account));
      const incomplete = unCostedLegCount(legs);
      attachTip(meta, {
        title: "Account balance and Net trading result",
        sub: `Net trading results plus payouts, deposits and signed adjustments — not live broker equity.${!legs.length ? " No trade legs recorded." : incomplete ? ` ${noCostRecordedNote(incomplete)}` : " Costs recorded."}`,
      });
    }
    if (sec.children) {
      for (const child of sec.children) this.renderSection(sect, child, stats, true);
      return;
    }
    this.renderTiles(sect, sec, stats);
  }

  /**
   * Every account in the section, laid out as a plain responsive grid. Kept
   * deliberately simple: no measuring, no absolute positioning, no observers —
   * one less thing that can survive a re-render and misbehave.
   *
   * Each card is isolated: a single account that fails to draw must never take
   * the whole list down. It shows its own error instead, in place.
   */
  private renderTiles(sect: HTMLElement, sec: AccSection, stats: Map<string, AccStats>): void {
    const grid = sect.createDiv({ cls: "tj-acct-tiles" });
    for (const a of sec.accounts) {
      try {
        grid.appendChild(this.renderTile(a, stats.get(a.id)!));
      } catch (err) {
        console.error("[tradebook] account card failed to render:", a.name, err);
        grid.appendChild(this.errorTile(a, err));
      }
    }
  }

  /** A card that shows its own failure — far better than an empty list. */
  private errorTile(acc: PropAccount, err: unknown): HTMLElement {
    const tile = createDiv();
    tile.className = "tj-acct-tile is-error";
    tile.createDiv({ cls: "tj-acct-tile-edge" }).setCssStyles({ background: "var(--color-red, #ff5d48)" });
    tile.createDiv({ cls: "tj-acct-hd-1", text: acc.name });
    const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    tile.createDiv({ cls: "tj-acct-error-msg", text: msg });
    const where = err instanceof Error ? (err.stack ?? "").split("\n").slice(1, 3).join(" · ") : "";
    if (where) tile.createDiv({ cls: "tj-acct-error-where", text: where });
    return tile;
  }

  /**
   * One account, in the shape that best fits its type: an evaluation shows the
   * challenge, a funded account shows the way to a payout, a personal account
   * shows how it is actually going, and a demo shows what practice looks like.
   * The corner logo says which firm it is at a glance.
   */
  private renderTile(acc: PropAccount, st: AccStats): HTMLElement {
    const tile = createDiv();
    const demo = this.isDemo(acc);
    tile.className = "tj-acct-tile" + (demo ? " is-demo" : "");
    // The account id travels with the card: handy for support ("which card is
    // this?") and it keeps the test harnesses honest without matching names.
    tile.dataset.account = acc.id;

    const edge = tile.createDiv({ cls: "tj-acct-tile-edge" });
    // Same source as the dashboard's "Room to loss floor": the floor model, not
    // peak-to-balance. A locked trailing floor leaves room even when the peak
    // has faded, so this edge never calls an account spent before its floor is.
    const dd = drawdownUsage(st.m, st.maxLoss);
    const ddUsed = dd ? dd.pct / 100 : 0;
    edge.style.background =
      ddUsed > DD_CRIT
        ? "var(--color-red, #ff5d48)"
        : ddUsed > DD_WARN
          ? "var(--tj-tone-mid)"
          : "var(--color-green-bright, #34d17a)";

    // ---- firm logo, tucked in the corner so it identifies without shouting ----
    const firmName = firmLabel(acc.firmId) || "";
    const logoUrl = this.plugin.settings.accountsShowLogo !== false && acc.firmId ? this.plugin.firmLogoUrl(acc.firmId) : "";
    if (logoUrl) {
      const img = tile.createEl("img", { cls: "tj-acct-logo" });
      img.src = logoUrl;
      img.alt = firmName || acc.name;
      img.addEventListener("error", () => {
        img.replaceWith(tile.createDiv({ cls: "tj-acct-logo tj-acct-logo-fb", text: this.initialsOf(firmName || acc.name) }));
      });
    } else {
      tile.createDiv({ cls: "tj-acct-logo tj-acct-logo-fb", text: this.initialsOf(firmName || acc.name) });
    }

    // ---- header: who it is on top, what it is worth on the right ----
    const head = tile.createDiv({ cls: "tj-acct-hd" });
    const txt = head.createDiv({ cls: "tj-acct-hd-txt" });
    const [t1, t2] = this.splitAccountName(acc);
    txt.createDiv({ cls: "tj-acct-hd-1", text: t1 });
    if (t2) txt.createDiv({ cls: "tj-acct-hd-2", text: t2 });
    const bal = head.createDiv({ cls: "tj-acct-bal" });
    const balV = bal.createDiv({ cls: "tj-acct-bal-v" });
    showFigure(balV, this.plugin.settings, fmtMoney(st.value), { label: "Recorded account value" });
    // The percentage is measured against the account's own value anchor — the
    // value it was trading from — so a tracked-in-halfway account is not judged
    // against a configured size it never started at. With no boundary the anchor
    // IS the size, and this is the old figure.
    const pctOfValue = ((st.net / (st.anchor || 1)) * 100).toFixed(1);
    const balG = bal.createDiv({
      cls: "tj-acct-bal-g " + (st.net < 0 ? "tj-neg" : "tj-pos"),
    });
    // Only the dollars are hidden; the signed percentage stays readable as the
    // analysis detail it is. The mask keeps the dollar token's own width, so the
    // line does not re-wrap when the mode is toggled.
    showMoneyText(balG, this.plugin.settings, `Net ${st.net ? fmtMoney(st.net) : "$0"} · ${st.net < 0 ? "" : "+"}${pctOfValue}%`);
    const accountLegs = this.tradesFor(acc);
    const incomplete = unCostedLegCount(accountLegs);
    attachTip(bal, {
      title: "Net account trading result and balance",
      sub: `Lower figure: Net trading P&L since tracking, and the same result as a share of the account's value when it started being tracked. Upper figure: recorded balance incl. cash movements — not live broker equity.${!accountLegs.length ? " No trade legs recorded." : incomplete ? ` ${noCostRecordedNote(incomplete)}` : " Costs recorded."}`,
    });

    const tags = tile.createDiv({ cls: "tj-acct-tile-tags" });
    tags.createSpan({ cls: `tj-tag tj-tag-${acc.type}`, text: typeLabel(acc.type) });
    if (acc.copyRole) {
      const isLeader = acc.copyRole === "base";
      const tag = tags.createSpan({ cls: `tj-tag ${isLeader ? "tj-tag-base" : "tj-tag-copy"}` });
      // The leader wears the crown — a plain interface icon, never an emoji.
      if (isLeader) {
        const ico = tag.createSpan({ cls: "tj-tag-ico" });
        setIcon(ico, "crown");
      }
      // One source for the ratio and the start (see `copierPresentation`), and
      // the leader it follows is one hover away on the card itself.
      const cp = copierPresentation(acc, (id) => (this.plugin.settings.propAccounts ?? []).find((a) => a.id === id)?.name ?? id);
      tag.createSpan({ text: isLeader ? "Leader" : `Copier ×${cp.ratio}` });
      if (!isLeader) {
        const since = cp.since
          ? cp.sinceIsBeginning
            ? "the beginning"
            : formatDate(cp.since, this.plugin.settings.dateFormat)
          : "";
        attachTip(tag, {
          title: "Copier",
          sub: `Copies ${cp.baseName ?? "an unknown account"}${since ? ` · since ${since}` : ""}`,
        });
      }
      const tint = this.groupTint(acc);
      if (tint) {
        tag.style.borderColor = tint;
        tag.style.color = tint;
      }
    }
    // A spent eval is not a running one: the tag says why it is still here.
    if (acc.type === "eval" && (acc.passedAt || acc.passKept || acc.linkedFundedId)) {
      const tag = tags.createSpan({ cls: "tj-tag tj-tag-passed", text: "Passed" });
      attachTip(tag, {
        title: acc.passedAt ? `Passed on ${acc.passedAt}` : "Passed",
        sub: "This eval did its job — archive it when you are done with the history.",
      });
    }
    if (demo) {
      tile.createDiv({ cls: "tj-acct-tile-note", text: "Practice account — not counted in portfolio totals" });
    }

    // Alerts: a state, never a control. One chip at most, and it only ever says
    // what the numbers already say — the platform is the one that enforces.
    const alert = this.alertFor(acc, st);
    if (alert) {
      const chip = tags.createSpan({ cls: `tj-tag tj-alert tj-alert-${alert.kind}`, text: alert.label });
      attachTip(chip, { title: alert.label, sub: alert.why });
    }

    this.slotsFor(acc, st).forEach((slot, i) => {
      const prog = tile.createDiv({ cls: "tj-acct-prog" + (i === 0 ? " is-first" : "") });
      const lbl = prog.createDiv({ cls: "tj-acct-prog-lbl" });
      lbl.createSpan({ text: slot.label });
      const val = lbl.createEl("b");
      showMoneyText(val, this.plugin.settings, slot.value);
      if (slot.tone) val.addClass(slot.tone);
      const bar = prog.createDiv({ cls: "tj-acct-prog-bar" });
      // The bar explains itself on hover: the metric name, then the numbers.
      if (slot.title) attachTip(prog, { title: slot.label, sub: slot.title });
      // `slot.fill` may carry a band ("dd safe"): set it as a class string, never
      // through addClass — Obsidian rejects tokens that contain spaces.
      const fill = bar.createDiv({ cls: "tj-acct-prog-fill" + (slot.fill ? " " + slot.fill : "") });
      fill.style.width = `${Math.max(slot.pct > 0 ? 1 : 0, clamp(slot.pct, 0, 100))}%`;
    });

    const mini = tile.createDiv({ cls: "tj-acct-mini" });
    for (const [label, value] of this.miniFor(acc, st)) {
      const c = mini.createDiv();
      c.createDiv({ cls: "tj-acct-mini-k", text: label });
      const mv = c.createDiv({ cls: "tj-acct-mini-v" });
      showMoneyText(mv, this.plugin.settings, value);
    }

    // The whole tile opens the account, from a click or from Enter/Space.
    activatable(tile, () => void this.plugin.openAccountDashboard(undefined, acc.id), { role: "link" });
    return tile;
  }

  /** "TopStep · Trading Combine · $50K" → ["TopStep", "Trading Combine · $50K"]. */
  private splitAccountName(acc: PropAccount): [string, string] {
    const parts = acc.name.split("·").map((s) => s.trim()).filter(Boolean);
    const first = parts[0] ?? acc.name;
    if (parts.length > 1) return [first, parts.slice(1).join(" · ")];
    // A plain name (custom or single word): describe the account underneath from the
    // firm and the type — never the legacy program label — and drop anything the title
    // already says, so the card never repeats its own name on a second line.
    const segs = [firmLabel(acc.firmId), typeLabel(acc.type), moneyText(this.plugin.settings, `$${Math.round(acc.size / 1000)}K`)].filter(Boolean) as string[];
    const words = new Set(first.toLowerCase().split(/[\s·]+/).filter(Boolean));
    // A segment only repeats the title when *every* word of it is already there —
    // so a two-word brand ("AMP Futures") drops out just like a single word does.
    const rest = segs
      .filter((s) => !s.toLowerCase().split(/[\s·]+/).filter(Boolean).every((w) => words.has(w)))
      .join(" · ");
    return [first, rest];
  }

  private initialsOf(name: string): string {
    const words = name.split(/[\s·-]+/).filter(Boolean);
    return (words[0]?.[0] ?? "?") + (words[1]?.[0] ?? "");
  }

  /**
   * The two bars, exactly as configured — never swapped for something else.
   *
   * A bar with no rule to read yet says so instead of handing its slot to a
   * different bar: on a brand-new account the card is complete and reading zero,
   * which is what starting from zero should look like — the tools are in place
   * before the first trade arrives.
   */
  /**
   * One alert per card — a limit that is getting close. It is a state, not a
   * control: the journal reports what the numbers say, and the platform is the
   * one that enforces.
   *
   * There is deliberately no "payout ready" verdict any more: payouts exist to
   * keep the account value right, not to be judged here. A payout widget belongs
   * on the Home page, later.
   */
  private alertFor(acc: PropAccount, st: AccStats): { kind: string; label: string; why: string } | null {
    // Near limit: drawdown past the crit line — the same line, and the same
    // floor-model source, the edge and the bar draw, so an amber card and a chip
    // never disagree with the account dashboard.
    const dd = drawdownUsage(st.m, st.maxLoss);
    if (dd && dd.pct >= DD_CRIT * 100) {
      return {
        kind: "limit",
        label: `${dd.pct.toFixed(0)}% of limit used`,
        why: `${fmtMoney(dd.used)} of ${fmtMoney(st.maxLoss)} used · ${fmtMoney(dd.room)} room left. Nothing is blocked here — the platform is the one that enforces the limit.`,
      };
    }

    return null;
  }

  private slotsFor(acc: PropAccount, st: AccStats): CardBar[] {
    const m = st.m;
    type Slot = CardBar;

    // A demo card is a statement, not a dashboard: it says what it is and what
    // it did, because none of its numbers take part in the portfolio totals.
    if (this.isDemo(acc)) {
      return [
        { label: "Practice account", value: "not counted in totals", pct: 0, title: "Demo accounts stay out of the portfolio totals." },
        { label: "Net since start", value: fmtMoney(st.net), pct: 100, fill: st.net < 0 ? "neg" : undefined, title: `${st.count} trades` },
      ];
    }
    const catalog: Record<string, Slot> = {
      target:
        st.target > 0
          ? {
              label: "Profit target",
              value: `${clamp(m.targetPct, 0, 100).toFixed(0)}% · ${fmtMoney(Math.max(0, m.toTarget))} to go`,
              pct: m.targetPct,
              fill: st.net < 0 ? "neg" : undefined,
              title: `${fmtMoney(Math.max(0, st.net))} of ${fmtMoney(st.target)} · ${fmtMoney(Math.max(0, m.toTarget))} to go`,
            }
          : {
              label: "Profit target",
              value: "No target set",
              pct: 0,
              title: "This account has no profit target yet — set one in its rules and this bar tracks it from the first trade.",
            },
      drawdown:
        st.maxLoss > 0
          ? (() => {
              const dd = drawdownUsage(st.m, st.maxLoss);
              if (!dd) {
                // The floor model is unknown (intraday trailing / no rule type):
                // say so rather than print a peak-to-balance guess as if it were
                // the limit. Same stance the account dashboard takes.
                return {
                  label: "Drawdown level",
                  value: "Unavailable",
                  pct: 0,
                  fill: "dd safe",
                  title: "The drawdown floor needs a type in this account's rules before any limit usage can be read.",
                };
              }
              const pct = clamp(dd.pct, 0, 100);
              const band = dd.pct > DD_CRIT * 100 ? "crit" : dd.pct > DD_WARN * 100 ? "warn" : "safe";
              return {
                label: "Drawdown level",
                value: `${dd.pct.toFixed(0)}% · ${fmtMoney(dd.room)} room`,
                pct,
                fill: `dd ${band}`,
                tone: band === "safe" ? undefined : band,
                title: `${fmtMoney(dd.used)} used of -$${st.maxLoss.toLocaleString()} · ${fmtMoney(dd.room)} room left`,
              };
            })()
          : {
              label: "Drawdown level",
              value: "No loss limit set",
              pct: 0,
              fill: "dd safe",
              title: "This account has no drawdown rule yet — set one in its rules and this bar tracks how much room is left.",
            },
      dailyRoom:
        st.dailyLoss > 0
          ? {
              label: "Daily room",
              value: fmtMoney(Math.max(0, m.dailyLossRemaining)),
              pct: (Math.max(0, m.dailyLossRemaining) / st.dailyLoss) * 100,
              fill: "blue",
              title: `$${st.dailyLoss.toLocaleString()} daily loss limit · ${fmtMoney(m.todayNet)} today`,
            }
          : {
              label: "Daily room",
              value: "No daily limit",
              pct: 0,
              fill: "blue",
              title: "This account has no daily loss limit — set one in its rules and this bar tracks what is left of today's budget.",
            },
      // Recorded performance, not a rule: with no tracked days there is no rate to
      // quote, and "0% of days" would read as a failed habit instead of an empty
      // sample.
      greenDays: !m.dayCount
        ? {
            label: "Green days",
            value: "No tracked days",
            pct: 0,
            fill: "teal",
            title: "Nothing tracked yet, so there are no days to measure. Days recorded before this account's tracking start stay in the journal as history.",
          }
        : {
            label: "Green days",
            value: `${m.dayWinRate.toFixed(0)}% of days`,
            pct: m.dayWinRate,
            fill: "teal",
            title: `${m.dayCount} trading day${m.dayCount === 1 ? "" : "s"} · ${fmtMoney(m.bestDay)} best · ${fmtMoney(m.worstDay)} worst`,
          },
      ddFromPeak: !st.count
        ? {
            label: "Trade drawdown from peak",
            value: "No tracked trades",
            pct: 0,
            fill: "dd warn",
            tone: undefined,
            title: "The trade-drawdown reading needs tracked trades. The account's own drawdown rule is the Drawdown level bar above.",
          }
        : {
            label: "Trade drawdown from peak",
            value: `${((m.ddCurrent / (m.peak || 1)) * 100).toFixed(1)}%`,
            pct: (m.ddCurrent / (m.peak || 1)) * 100,
            fill: "dd warn",
            tone: m.ddCurrent > 0 ? "warn" : undefined,
            title: `${fmtMoney(m.ddCurrent)} below the ${fmtMoney(m.peak)} trading peak · deepest was ${fmtMoney(m.maxDrawdown)}`,
          },
    };

    // The signed-off two bars for this type, in order. No substitutes.
    const wanted = layoutFor(acc.type).bars;
    return wanted
      .slice(0, BAR_SLOTS)
      .map((id) => catalog[id])
      .filter((slot): slot is Slot => !!slot);
  }

  /** The four quiet numbers under the bars, one set per account type. */
  private miniFor(acc: PropAccount, st: AccStats): Array<[string, string]> {
    const m = st.m;
    // An account tracking from a boundary with no tracked trade has no profit
    // factor to quote — "∞" would read as a perfect record nobody has run yet.
    const catalog: Record<string, [string, string]> = {
      trades: ["Trades", String(st.count)],
      win: ["Win", st.count ? `${st.winRate.toFixed(0)}%` : "—"],
      dayWin: ["Day win", m.dayCount ? `${m.dayWinRate.toFixed(0)}%` : "—"],
      withdrawn: ["Paid out", m.withdrawn ? fmtMoney(m.withdrawn) : "—"],
      avgR: ["Avg R", Number.isFinite(m.avgRiskR) && m.avgRiskR !== 0 ? `${m.avgRiskR > 0 ? "+" : ""}${m.avgRiskR.toFixed(1)}R` : "—"],
      profitFactor: ["Profit factor", st.count ? trackedReading(acc, st.count, fmtProfitFactor(m.profitFactor)) : "—"],
      toTarget: ["To target", m.daysToTarget !== null ? `${m.daysToTarget}d` : "—"],
      last: ["Last", this.lastSeen(st.last)],
      symbols: ["Symbols", st.symbols ? String(st.symbols) : "—"],
      hold: ["Hold", m.avgHoldWinMin > 0 ? `${Math.round(m.avgHoldWinMin)}m` : "—"],
      expectancy: ["Expectancy", Number.isFinite(m.expectancy) ? fmtMoney(m.expectancy) : "—"],
    };

    const wanted = layoutFor(acc.type).mini;
    const out: Array<[string, string]> = [];
    for (const id of wanted) {
      const item = catalog[id];
      if (item && out.length < MINI_SLOTS) out.push(item);
    }
    // A card with three numbers looks broken; trades and win rate always exist.
    for (const filler of [catalog.trades, catalog.win, catalog.last]) {
      if (out.length >= MINI_SLOTS) break;
      if (!out.some(([label]) => label === filler[0])) out.push(filler);
    }
    return out;
  }

  private lastSeen(iso: string): string {
    if (!iso) return "—";
    const n = this.daysSince(iso);
    if (n <= 0) return "today";
    return n === 1 ? "1d ago" : `${n}d ago`;
  }

  private renderArchived(main: HTMLElement): void {
    const archived = this.plugin.settings.archivedAccounts || [];
    if (!archived.length) return;
    const box = main.createDiv({ cls: "tj-archived-box" });
    box.createEl("h3", { text: "Archived (past evals)" });
    for (const acc of archived) {
      const row = box.createDiv({ cls: "tj-archived-row" });
      row.createSpan({ text: `${acc.name}  ·  $${(acc.size / 1000).toFixed(0)}K` });
      row
        .createEl("button", { text: "Restore", cls: "tj-btn tj-mini", attr: { type: "button" } })
        .addEventListener("click", () => void (async () => {
          await this.plugin.unarchiveAccount(acc.id);
          this.render();
        })());
      row
        .createEl("button", { text: "Delete record", cls: "tj-btn tj-mini", attr: { type: "button" } })
        .addEventListener("click", () => void (async () => {
          if (!window.confirm(`Remove ${acc.name} from the archive? Its trades stay in the journal.`)) return;
          this.plugin.settings.archivedAccounts = (this.plugin.settings.archivedAccounts || []).filter((a) => a.id !== acc.id);
          await this.plugin.saveSettings();
          this.render();
        })());
    }
  }

  openPluginSettings(): void {
    openSettings(this.app, this.plugin, "accounts");
  }
}
