export type AccountType = "demo" | "eval" | "funded" | "live" | "personal" | "unknown";

/**
 * How a canonical instant was pinned — the provenance written next to it.
 *
 * - `offset`: the source stamp named its own zone (`Z` / `±HH:MM`); no
 *   interpretation was applied.
 * - `source-zone`: a naive stamp read in `sourceZone`, after a DST check, where
 *   that zone was **said to be the file's** — either declared by the export or
 *   chosen as a named zone by the reader.
 * - `system-zone`: a naive stamp read in *this computer's* zone (the "This
 *   computer" import option). The instant is pinned and reproducible, but the
 *   zone is a **choice of the reader**, not something the source told us — so it
 *   is never written as if the platform had declared it.
 * - `journal-zone`: a timestamp interpreted in the selected journal zone.
 * - `mixed`: executions for one trade resolved from more than one source kind.
 */
export type InstantSource = "offset" | "source-zone" | "system-zone" | "journal-zone" | "mixed";

export interface FuturesSpec {
  pointValue: number; // dollar value of 1.0 point movement
  tickSize: number;
  tickValue: number;
  /** What the contract is called — for the picker and for tooltips. */
  name?: string;
  exchange?: string;
  /** Which market it belongs to, so a picker with 40+ symbols stays readable. */
  group?: "equity" | "energy" | "metal" | "rate" | "fx" | "ag" | "crypto";
  /** Mini or micro, with the counterpart root, so a copy can cross the two. */
  kind?: "mini" | "micro" | "other";
  micro?: string;
  mini?: string;
}

export interface Execution {
  timestamp: Date;
  account: string;
  accountType: AccountType;
  symbol: string; // e.g. NQ, ES, MNQ, MES (root)
  side: "buy" | "sell";
  quantity: number;
  price: number;
  commission: number;
  fees: number;
  orderId: string;
  /** Broker execution/fill id, when the export names one (e.g. a `Fill ID`
   *  column). Distinct from the order id a ticket carries. */
  fillId?: string;
  /** Order type: Limit, Market, Stop, StopLimit, etc. */
  orderType?: string;
  /**
   * Identity of this fill in the platform's own reports: its timestamp and the
   * contract exactly as written. The cash history uses the same pair, which is
   * how a fill finds its real exchange, clearing, NFA and commission lines.
   */
  costKey?: string;
  /** How this row's timestamp was pinned (see `InstantSource`). */
  timestampSource?: InstantSource;
  /**
   * The zone the row's own stamp named, when it named one (a TradeSea
   * abbreviation). A statement about the file — the trade records this rather
   * than the reader's `sourceZone` (see `parseTradeovateCsv`).
   */
  stampZone?: string;
}

/**
 * One execution of a trade. A trade entered and exited once stores no fills at
 * all — the scalar fields are the whole truth. Fills exist only when a position
 * was scaled in or out, and then the scalars become their weighted averages, so
 * everything that already reads them keeps working.
 */
export interface TradeFill {
  /** The broker's side, not "entry/exit": which one it is comes from the trade's direction. */
  side: "buy" | "sell";
  /** Civil execution date as reported or corrected; absent on legacy fills. */
  date?: string;
  /** Wall clock, as reported: `HH:MM:SS`. */
  time: string;
  /** Canonical UTC instant of this fill, `…Z`. Present only when it was pinned. */
  instant?: string;
  qty: number;
  price: number;
  /** Realised P&L of this exit, matched FIFO against the entries (gross, before fees). */
  pnl?: number;
  /** Commission + fees charged on this fill. */
  fees?: number;
  /** Order type (Limit, Market, etc.) — carried from CSV for entry fills. */
  orderType?: string;
  /** Broker fill ID — for import dedup. */
  fillId?: string;
  /** Explicit purpose of this executed close; absent means unknown. */
  exitType?: "tp" | "sl" | "be";
  exitTypeSource?: "manual" | "broker";
}

/** Original actuals retained when a trader corrects execution facts. */
export interface TradeExecutionSnapshot {
  date: string;
  direction?: "long" | "short";
  exitDate?: string;
  entryTime: string;
  exitTime: string;
  quantity?: number;
  entryPrice?: number;
  exitPrice?: number;
  pnl?: number;
  pnlPoints?: number;
  entryInstant?: string;
  exitInstant?: string;
  fills: TradeFill[];
}

export interface TradeExecutionCorrection {
  correctedAt: string;
  original: TradeExecutionSnapshot;
}

/** A broker-export order record, not proof of an execution or an active order. */
export interface RecordedOrderFact {
  source: "orders" | "fills" | "tradesea" | "unknown";
  recordedAt: string;
  side?: "buy" | "sell";
  status?: string;
  orderId?: string;
  orderType?: string;
  /** Requested order quantity when the export names it; never inferred from fills. */
  quantity?: number;
  stopPrice?: number;
  limitPrice?: number;
}

/** One screenshot attached to a trade. Labels are optional — the trader decides
 *  how many prints to add and whether to annotate them. */
export interface PrintEntry {
  /** Filename (relative to prints/ folder). */
  file: string;
  /** Optional free-form note for this screenshot. */
  note?: string;
}

export interface Trade {
  id: string;
  /** Frontmatter `type` — `trade` for a normal trade (reserved: `missed`,
   *  `backtest`). The plugin discovers notes by this key, not by folder. */
  type?: string;
  date: string; // YYYY-MM-DD (entry date)
  /** YYYY-MM-DD of the final exit; unlike `date`, may be the next day. */
  exitDate?: string;
  entryTime: string;
  exitTime: string;
  symbol: string;
  account: string;
  accountType: AccountType;
  direction: "long" | "short";
  quantity: number;
  entryPrice: number;
  exitPrice: number;
  /** Protective stop price (used for risk / R-multiples). 0 = not set. */
  stopLoss?: number;
  /** Optional profit target price. Informational only — never used in P&L,
   *  win-rate or R calculations (targets are often adjusted live). */
  target?: number;
  /**
   * Where the stop came from — the journal never presents one stop as another
   * (§0: the rule, the room, the usage).
   *
   * - `broker`: a level the platform's own export filed for this trade.
   * - `assumed`: a rule the trader set for the symbol, not a stop anyone filed.
   *
   * Absent on a hand-recorded stop, which needs no label.
   */
  /**
   * Where the stop came from. `broker` = the platform filed it; `manual` = the
   * trader typed it in the journal; `assumed` = the risk rule stood one in, which
   * is not a recorded risk and therefore produces no R.
   */
  stopSource?: "broker" | "assumed" | "manual";
  /**
   * Every distinct stop level the platform's export holds for this trade, in
   * the order it was filed. More than one means the stop was moved (cancel and
   * replace) — the first is the risk the trade actually carried, the rest are
   * what it was given later.
   *
   * Present even when the only level sits at break-even, which is how the UI
   * can say "the file holds a stop, but not the one you carried" instead of
   * claiming no stop was recorded.
   */
  stopLevels?: number[];
  /** Order rows associated with this trade, including raw time/status when supplied. */
  recordedOrderFacts?: RecordedOrderFact[];
  commission: number;
  fees: number;
  /** Parsed frontmatter presence for fees. Runtime metadata only; never written. */
  costCoverage?: { commission: boolean; fees: boolean };
  /** Gross result (points × pointValue × qty), before commission and fees.
   *  The net is derived, never stored: `pnl - commission - fees` (see `netPnl`). */
  pnl: number;
  /** Signed gross realized points per closed contract; NaN when unavailable. */
  pnlPoints: number;
  /** Order type at entry (Limit, Market, Stop, etc.). Informational — for discipline review. */
  orderType?: string;
  /** Broker fill ID — used for import dedup, not shown in the UI. */
  fillId?: string;
  /**
   * Stable identity for import dedup, recorded so a reimport or an overlapping
   * file can recognise a trade the journal already holds. Prefixed by source:
   * `broker:<id>` when the export named a fill/order id, else a conservative
   * `fallback:<account|symbol|side|qty|entryInstant|entryPrice>`. Absent on
   * notes written before this key existed; the importer recomputes it from the
   * fields then. Never displayed.
   */
  importKey?: string;
  /**
   * Set on a reconstructed leg when an actual fill for the same account
   * arrived: the id (note path) of the actual that replaced it, and the day it
   * happened. The model is never deleted — this only marks it as history. A
   * superseded leg is out of metrics and is never regenerated.
   */
  supersededBy?: string;
  supersededAt?: string;
  /** Free-form notes (replaces thesis/review/mistake). */
  notes?: string;
  /** Optional manual plan context for Per Trade Review. */
  review_plan?: string;
  /** Optional structured manual plan snapshot, kept separate from actual facts. */
  review_planned_entry?: number;
  review_planned_stop?: number;
  review_planned_target?: number;
  review_planned_quantity?: number;
  /** When and how the plan snapshot was recorded. */
  review_plan_timing?: "unknown" | "before-entry" | "during-trade" | "after-exit";
  review_plan_provenance?: "manual";
  /** Conditional plan decision when an explicit manual plan was recorded. */
  review_plan_adherence?: "followed" | "changed" | "not-recorded";
  /** Required human-core reflection: what happened. */
  review_what_happened?: string;
  /** Required human-core reflection: what to repeat or change. */
  review_repeat_change?: string;
  /** Optional manually observed movement after exit. */
  review_post_exit_observation?: string;
  /** Optional manually observed post-exit movement in points. */
  review_post_exit_points?: number;
  /** Provenance for post-exit movement; calculated is reserved for a future data source. */
  review_post_exit_source?: "manual" | "calculated";
  /** Manual exit reason — the trader's own declaration by default, never inferred. */
  exit_reason?: "stop/invalidation reached" | "target/planned objective reached" | "breakeven/scratch exit" | "trailing/managed stop" | "thesis/setup no longer valid" | "time/session ended" | "market/news context changed" | "risk/comfort changed" | "forced/external close" | "mixed/multiple reasons" | "other"
    // Legacy values remain readable for backwards-compatible notes; new UI choices do not offer them.
    | "planned stop" | "target hit" | "early exit" | "trailing stop" | "discretionary" | "error";
  /**
   * Provenance for `exit_reason`, following the `exitTypeSource` precedent on
   * fills. Absent means the trader declared it — the normal case. `"file"`
   * marks a value the import read from the source file's own Signal column,
   * never a guess; the importer must not overwrite a trader-set reason.
   */
  exitReasonSource?: "file";
  /** IANA zone the recorded times are wall-clock in (frozen at import/entry).
   *  Older notes have none and fall back to the journal's zone. */
  timezone?: string;
  // ---- canonical instants (see `lib/instant.ts`) ----
  /** Canonical UTC instant of the entry, `YYYY-MM-DDTHH:MM:SS.sssZ`. Absent when
   *  the note predates the contract or its wall clock could not be pinned. */
  entryInstant?: string;
  /** Canonical UTC instant of the exit, same form. */
  exitInstant?: string;
  /** Zone the *source* timestamps were written in — provenance, not a reader. */
  sourceZone?: string;
  /** True when Replay civil timestamps have neither a usable source nor Journal timezone. */
  timeUnresolved?: boolean;
  /** How the instants above were pinned (`InstantSource`). */
  instantSource?: InstantSource;
  /** Manual session classification (newyork|london|asia|off). Absent/empty = auto-detect from entry time. */
  sessionOverride?: string;
  setup: string;
  /** Declared strategies used by this trade; `setup` remains for compatibility. */
  setups?: string[];
  /** External market context manually declared for this trade. */
  market_context_timing?: string[];
  market_context_effect?: string[];
  /** Optional link to a captured day/session context record. */
  market_context_ref?: string;
  mistake: string;
  thesis: string;
  review: string;
  screenshot: string; // wikilink or empty (kept for backward compat)
  /** Multiple screenshots with optional notes. When present, `screenshot` is
   *  kept in sync with the first entry for backward compat with copy legs,
   *  the trade log print column, and external tools. */
  screenshots?: PrintEntry[];
  /** 1-5 manual process self-rating, independent of P&L (0 = unrated). */
  rating?: number;
  /**
   * Where the trade came from — recorded so a number can be read with the
   * provenance it deserves. `broker`: written by a CSV import from the
   * platform's own export. `manual`: typed in by the trader.
   *
   * Absent on notes written before this key existed: an old note is not
   * evidence of either, and the journal does not back-fill a guess.
   */
  origin?: "manual" | "broker" | "replay";
  /**
   * How this record came to exist — a finer provenance than `origin`, and the
   * one the copy engine and the importer speak:
   *
   * - `broker`: a fill written by a platform CSV import (the account's own data).
   * - `manual`: typed into the journal by the trader.
   * - `reconstructed`: generated by the copy engine from configuration — a
   *   **model** of the leader's trade, not the follower's own fill.
   *
   * Absent on notes written before this key existed: absence is not evidence of
   * any of the three, and the journal does not back-fill a guess. Readers fall
   * back to the current behaviour (`origin` + `copyOrigin`).
   */
  dataSource?: "broker" | "manual" | "reconstructed" | "replay";
  /** Manually marked as reviewed (batch action), independent of the checklist. */
  reviewed?: boolean;
  /** Explicit declaration that relevant review context was unavailable. */
  review_context_unavailable?: boolean;
  review_evidence_source?: "human";
  /** Free-form labels. Legacy field: still written for backward compat, but the
   *  review UI reads/writes `psychology_tags` and falls back to this when absent. */
  tags?: string[];
  /** Psychology / emotional-state labels (e.g. "Anxious", "Patient"). */
  psychology_tags?: string[];
  /** Execution-mistake labels (e.g. "FOMO Entry", "Early Exit"). */
  mistake_tags?: string[];
  /** The trader confirmed there was nothing to log in Psychology State. */
  psychologyAcknowledged?: boolean;
  /** The trader confirmed there were no execution mistakes. */
  mistakesAcknowledged?: boolean;

  /**
   * The executions behind this trade, present only when the position was scaled
   * in or out. `quantity`, `entryPrice`, `exitPrice`, `entryTime` and `exitTime`
   * stay the weighted averages of these, so the ledger, the metrics and the copy
   * engine need no special case — the fills are the detail underneath.
   */
  fills?: TradeFill[];
  /** Original execution facts retained after a manual correction. */
  executionCorrection?: TradeExecutionCorrection;

  // ---- copy trading (this note is a "leg" when isCopiedTrade is true) ----
  isCopiedTrade?: boolean;
  copiedFromAccount?: string;
  /** Identity of the base trade — groups every sibling leg together. */
  copyBaseKey?: string;
  /** Path/link of the base note. */
  copyBaseFile?: string;
  /** Ratio used for THIS leg (frozen at creation). */
  copyMultiplier?: number;
  /** e.g. "NQ → MNQ" */
  copySymbolMap?: string;
  copyOrigin?: "generated" | "imported";
  copyPnlAdjustment?: number;
}

export interface ParsedResult {
  trades: Trade[];
  warnings: string[];
  /** Rows that could not be read as an execution at all. */
  skipped: number;
  /** Order rows that carried no fill (working, cancelled, rejected tickets). */
  unfilled: number;
  /** Contracts recorded but never closed — an open or partial position. */
  unpaired: number;
  /** Rows left out because their timestamp has no single instant (never guessed). */
  timeIssues?: TimeIssues;
  accountsSeen: { name: string; type: AccountType }[];
  /** Present when the platform's cash history came with the file. */
  costs?: ImportCosts;
}

/** Counts of timestamps the reader refused to invent an instant for. */
export interface TimeIssues {
  /** The wall clock does not exist in the source zone (spring-forward gap). */
  gap: number;
  /** The wall clock exists twice in the source zone (fall-back replay). */
  ambiguous: number;
  /** Naive stamp with no source zone chosen. */
  noZone: number;
  /**
   * Stamps that named a zone abbreviation this journal does not know. Kept apart
   * from `noZone`: the file stated a zone, and choosing one on the screen cannot
   * fix it — the refusal must say so.
   */
  unknownZone: number;
}

/**
 * What the platform charged, next to what this import recorded. The journal
 * never simulates a fee: either the cash history says what was charged, or the
 * costs are zero and the review says so.
 */
export interface ImportCosts {
  /** Total cost lines in the cash history (exchange + clearing + NFA + commission). */
  charged: number;
  /** What the trades in this file picked up from it. */
  recorded: number;
  /** The account balance the platform itself reports (its last running Amount). */
  finalBalance?: number;
  /** Cost lines that would not glue to any trade — logged as an account cost. */
  orphans: OrphanCost[];
}

/**
 * A cost the platform charged that could not be tied to a single trade: the
 * Orders export aggregates several executions into one row, so a few cost lines
 * carry a stamp no trade holds. The money is real, so it is logged against the
 * account on its own day instead of being dropped.
 */
export interface OrphanCost {
  /** YYYY-MM-DD, in the journal's zone. */
  date: string;
  /** Positive amount, the way every other cost is kept. */
  amount: number;
  /** The contract the platform stamped on the line, for the note. */
  contract: string;
}

/**
 * A registered strategy. The human-readable name lives in the trade notes
 * (`setup`); this record gives it a stable id so rules, documentation and
 * readiness can attach to it without ever depending on the spelling.
 */
export interface StrategyRecord {
  id: string;
  name: string;
  /** ISO timestamp of registration. */
  createdAt: string;
}

/** The rules an account answers to. Everything is optional: the account is the
 *  source of truth, and a missing field simply means the account has no such
 *  rule (or, for accounts created before this model, that we fall back to the
 *  firm's published seed — see `lib/accountRules.ts`). */
export interface AccountRules {
  target?: number;
  maxLoss?: number;
  dailyLoss?: number;
  consistency?: number;
  consistencyBasis?: "profit" | "target";
  posSize?: string;
  /** Drawdown behaviour — drives the floor calculation. */
  maxLossType?: "eod-trailing" | "intraday-trailing" | "eod-trailing-open" | "static";
  /** Where a trailing drawdown stops trailing, in dollars above the starting balance. */
  ddLockOffset?: number;
  /** Minimum trading days before a pass / payout (informational). */
  minDays?: number;
  /** Anything the daily loss limit needs the number to say. */
  dailyLossNote?: string;
  /** Target / max loss entered as a percentage of the size — resolved to dollars on the way out. */
  targetPct?: number;
  maxLossPct?: number;
}

/** Kept as an alias so older imports keep working. */
export type PropAccountRuleOverrides = AccountRules;

/** How the account's avatar is drawn. No URLs, no paths outside the vault. */
export interface AccountBranding {
  kind: "packaged" | "initials";
  /** Id in the packaged logo catalog, e.g. "topstep". */
  id?: string;
  /** The two letters drawn when `kind` is "initials". */
  initials?: string;
}

export interface CopyConfigEntry {
  /** ISO date from which this configuration applies. */
  from: string;
  ratio: number;
  crossOrder?: boolean;
  /** "exposure" (the micro holding the mini's exposure, at that instrument's
   *  own ratio — ten for most, five for silver) or "contract" (TradeSyncer 1:1
   *  mapping). */
  crossMode?: "exposure" | "contract";
  sizing?: "ratio" | "fixed" | "mirror";
  fixedQty?: number;
  round?: "down" | "nearest" | "up";
  minQty?: number;
}

export interface CopyGroup {
  id: string;
  name: string;
  baseAccountId: string;
  createdAt?: string;
}

/** One stretch of time during which a copier followed a specific leader.
 *  Recording the leader here is what makes changing leaders safe: legs already
 *  generated belong to the period that created them, and a new period never
 *  reaches back into the old one. */
export interface CopyPeriod {
  /** First day the link is active (inclusive). Empty = from the beginning. */
  start?: string;
  /** Last day the link is active (inclusive). Empty = still active. */
  end?: string;
  /** Which account was being copied during this period. */
  baseId?: string;
  /** Multiplier in effect during this period. */
  multiplier?: number;
}

export interface PropAccount {
  id: string;
  name: string;
  firmId: string;
  programId: string;
  size: number;
  type: AccountType;
  /** Creation (start) date — ISO YYYY-MM-DD. Anchors the equity curve and copy periods. */
  createdAt?: string;
  /** Broker/export names that belong to this account (e.g. "DEMO1234567",
   *  "PROP-1234"). The system resolves them for imports, but NEVER shows them
   *  in the UI and never writes them to trade notes — your friendly name wins. */
  aliases?: string[];
  /** The rules this account answers to — entered by the trader, not read from a
   *  hardcoded preset. Accounts created before this model keep only their
   *  overrides here and fall back to the firm seed on read. */
  rules?: AccountRules;
  /** How the account's logo/initials are drawn. */
  branding?: AccountBranding;
  /** Which payout route this funded account is working towards, when the firm
   *  offers more than one (TopStep XFA: "standard" | "consistency"). The system
   *  has to know which rulebook applies before it can say what is still missing.
   *  Informational: it changes what we tell the trader, never a number they earned. */
  /** When an eval passes and is upgraded to a funded account, the new funded
   *  account keeps a back-reference to the eval that created it. */
  linkedEvalId?: string;
  /** The eval account remembers which funded account it was upgraded into,
   *  so archive/restore can stay bidirectional without creating duplicates. */
  linkedFundedId?: string;
  /** The day this evaluation reached its target. Written the moment the trader
   *  acts on the pass, and the memory that keeps the celebration from firing a
   *  second time after an archive → restore. */
  passedAt?: string;
  /** "Keep for now" after passing: the eval stays in the list, there is no more
   *  celebration, and the quiet band keeps offering the archive. */
  passKept?: boolean;
  /** Time-stamped copy configuration — a ratio/scale change only applies from
   *  its date; existing legs are never recalculated. */
  copyConfigHistory?: CopyConfigEntry[];
  /** Copy-trading role (set in the copy-trading setup tab, later). */
  copyRole?: "base" | "copier";
  /** A friendly name for the trading group this account leads (e.g. "Apex
   *  scalping book"). Purely cosmetic: it only renames the group in the
   *  Accounts list, so a group feels like yours instead of "Trading group — X". */
  copyGroupName?: string;
  /** A colour for the trading group, so two groups never look alike in the
   *  Accounts list. Cosmetic, like the name above. */
  copyGroupColor?: string;
  /** Ratio applied to the base account's P&L for a copier (1 = same size). */
  copyMultiplier?: number;
  /** For a copier: the account it follows. */
  copyBaseId?: string;
  /** For a copier: periods during which it was copying (so history stays right). */
  copyPeriods?: CopyPeriod[];
  /** Legacy single-value copy settings (before copyConfigHistory existed). */
  copySizing?: "ratio" | "fixed" | "mirror";
  copyFixedQty?: number;
  copyRound?: "down" | "nearest" | "up";
  copyMinQty?: number;
  /**
   * The day Tradebook began measuring this account — "Start Tracking From Here".
   * Trades before it are real journal history but sit outside the tracked
   * analytics population; they are never deleted. Absent = no boundary: the
   * account behaves exactly as before. This is **not** `createdAt` (identity)
   * and **not** a copy boundary.
   */
  trackingStart?: string;
  /**
   * The account value at the tracking boundary — the value anchor. Kept apart
   * from `size` (the prop-rule anchor). Absent = fall back to `size`, exactly
   * as today.
   */
  openingBalance?: number;
  /**
   * The account's highest recorded value **before** `trackingStart` — the
   * high-water mark a trailing drawdown floor follows.
   *
   * It exists because Tradebook cannot know it: a trader who starts tracking
   * halfway through an account brings no pre-boundary journal, and the floor a
   * firm enforces still trails the peak that happened before. It is declared,
   * never inferred: without it, a floor that genuinely depends on that peak is
   * reported as unavailable rather than guessed. A static floor does not use it.
   */
  openingPeak?: number;
  /**
   * Self-reported historical context, shown as context only. It never becomes a
   * trade and is never mixed into calculated metrics. Every field is optional;
   * a reported win rate cannot reconstruct win/loss counts.
   */
  historicalContext?: {
    previousTradeCount?: number;
    previousWins?: number;
    previousLosses?: number;
    previousBreakevens?: number;
    /** Reported as-is; not used to derive anything. */
    previousWinRate?: number;
    previousPnl?: number;
    note?: string;
  };
}

export interface DashboardLayoutItem {
  id: string;
  size: number;
}

export interface Payout {
  id: string;
  accountId: string;
  date: string; // YYYY-MM-DD
  amount: number; // dollars actually withdrawn
  status: "requested" | "paid";
  note?: string;
}

export interface Deposit {
  id: string;
  accountId: string;
  date: string; // YYYY-MM-DD
  amount: number; // dollars deposited (positive)
  note?: string;
}

/**
 * A balance correction, logged when the platform's own figure and the journal's
 * disagree — most often fees the journal never saw.
 *
 * It is deliberately not called a fee: the journal knows the *difference*
 * between two numbers, not which line the broker wrote. It carries that
 * difference as a dated cash-flow, so the balance matches the platform without
 * rewriting a single trade. `amount` is signed: negative when the account holds
 * less than the journal says (fees were charged), positive when it holds more.
 */
export interface FeeAdjustment {
  id: string;
  accountId: string;
  date: string; // YYYY-MM-DD
  amount: number; // signed difference: what the account really holds, minus the journal
  note?: string;
  /**
   * "cost" marks a cost the platform charged that no trade could claim (an
   * Orders export aggregated the executions). It flows through the balance like
   * any other dated cash-flow, but it is not a hand-written correction.
   */
  kind?: "cost";
  /** The window this correction was spread over, when it carries a split. */
  period?: { from: string; to: string };
  /** How many trades took a slice of it. */
  trades?: number;
  /** The slice each trade carries, a cent at a time. Empty until it is spread. */
  allocations?: { key: string; date: string; amount: number }[];
  /** The cents that could not be divided evenly, kept so the audit closes. */
  remainderCents?: number;
}
