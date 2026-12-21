import { AccountType, Execution, ImportCosts, InstantSource, OrphanCost, ParsedResult, RecordedOrderFact, TimeIssues, Trade, TradeFill } from "./types";
import { AccountRule, classifyAccount, futuresSpec, knownFuturesSpec, rootSymbol } from "./futures";
import { zoneWallParts } from "./tz";
import { parseInstant } from "./lib/instant";
import { pointsOf, compareFills } from "./lib/fills";

function parseFloatSafe(v: string | undefined | null): number {
  if (v === undefined || v === null) return 0;
  const clean = String(v).replace(/[$,]/g, "").trim();
  const n = parseFloat(clean);
  return isNaN(n) ? 0 : n;
}

/** Complete execution cell only; do not turn malformed broker facts into zero. */
function parseExecutionNumber(raw: string): number {
  const cell = raw.trim();
  if (!/^(?:[+-]?\$?|\$[+-]?)(?:(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d*)?|\.\d+)$/.test(cell)) return NaN;
  const value = Number(cell.replace(/[$,]/g, ""));
  return Number.isFinite(value) ? value : NaN;
}

/** A price column, or NaN when the cell is empty. `parseFloatSafe` cannot be
 *  used here: it answers 0 for a blank cell, and a stop at 0 is not a stop. */
function parsePrice(v: string | undefined | null): number {
  if (v === undefined || v === null) return NaN;
  const clean = String(v).replace(/[$,]/g, "").trim();
  return clean ? parseFloat(clean) : NaN;
}

function firstNonEmpty(row: Record<string, string>, keys: string[]): string {
  for (const k of keys) {
    const v = row[k];
    if (v && String(v).trim() !== "") return String(v).trim();
  }
  return "";
}

/** One CSV line into its cells, exactly as the reader always read it. */
function splitLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') {
      if (inQ && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQ = !inQ;
      }
    } else if (c === "," && !inQ) {
      out.push(cur);
      cur = "";
    } else {
      cur += c;
    }
  }
  out.push(cur);
  return out;
}

/**
 * The header row's own cells, tokenised and trimmed the way a data row's are.
 *
 * The gate and the parser must read a file the same way: a signature the gate
 * recognises but the reader cannot find is a file that is announced as a
 * report and then imports as nothing — or, worse, one whose canonical fixture
 * is refused by the very flow it was written for.
 */
function headerCells(text: string): string[] {
  const first = text.split(/\r?\n/)[0] || "";
  return splitLine(first).map((h) => h.trim());
}

/** True when the header carries one of the reader's own aliases for that field. */
function headerHas(cells: string[], aliases: string[]): boolean {
  return cells.some((c) => aliases.includes(c));
}

export function parseCsv(text: string, canonicalHeaders: readonly string[] = []): Record<string, string>[] {
  const rows: Record<string, string>[] = [];
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== "");
  if (lines.length === 0) return rows;

  const header = splitLine(lines[0]).map((h) => {
    const trimmed = h.trim();
    return canonicalHeaders.find((name) => name.toLowerCase() === trimmed.toLowerCase()) ?? trimmed;
  });
  for (let i = 1; i < lines.length; i++) {
    const vals = splitLine(lines[i]);
    const row: Record<string, string> = {};
    header.forEach((h, idx) => {
      row[h] = vals[idx] ?? "";
    });
    rows.push(row);
  }
  return rows;
}

/**
 * The column aliases every broker report is read with.
 *
 * A platform that writes an existing report under its own brand needs no entry
 * here and no adapter: NinjaTrader Web's Orders export is this same report with
 * `Venue`, `Notional Value` and `Currency` appended, so it lands on these
 * aliases unchanged. A second parser would only become a dialect to keep in
 * step with this one — verified against a real export, fills and cancelled
 * bracket tickets alike.
 */
const EXEC_KEYS = {
  timestamp: ["Fill Time", "fill time", "FillTime", "Timestamp", "timestamp", "Date/Time", "date/time", "Create Time", "create time", "Time"],
  account: ["Account", "account", "Account/AccountId", "Account ID", "_accountId", "AccountName", "Account Name"],
  symbol: ["Symbol", "Product", "Contract", "symbol", "product", "contract"],
  side: ["Side", "B/S", "Buy/Sell", "Action", "side", "b/s"],
  // A fill's size is the FILLED quantity, not what the ticket asked for: on an
  // Orders export a partly-filled order would otherwise be imported at its
  // order size. "Quantity" is the fallback for a plain Fills export.
  qty: ["Filled Qty", "filledQty", "Quantity", "Qty", "quantity", "qty", "Order Qty", "order qty"],
  // Same reasoning for the price: the average fill price is what was traded.
  // `Avg Price` is TradeSea's spelling of the same column — on its orders export
  // the average the fill got is the only price a filled row carries.
  price: ["Avg Fill Price", "avgFillPrice", "avgPrice", "Filled Price", "Price", "price", "average price", "Avg Price"],
  // No commission/fees keys on purpose: those columns are the broker's line
  // only, and a half-counted cost is worse than none. The cash history is read
  // separately (parseCashHistoryCsv).
  orderId: ["Order ID", "OrderId", "orderId", "OrderID", "_orderId", "ordStatusID"],
  // The execution's own id, when the export names it separately from the order
  // (e.g. Tradovate's Fills export, Rithmic, NinjaTrader). It is the strongest
  // import identity, so it is read before the order id.
  fillId: ["Fill ID", "FillId", "fillId", "fill_id", "Execution ID", "ExecutionId", "executionId", "Exec ID"],
  orderType: ["Order Type", "OrderType", "orderType", "order_type", "Type"],
};

/**
 * Columns that only a *filled* row carries. A Tradovate Orders export has both
 * "Quantity" (what the ticket asked for) and "Filled Qty" (what it got), so a
 * cancelled ticket looks like a complete row until you read the fill columns.
 *
 * A TradeSea export spells the fill as `Avg Price` and nothing else: its
 * cancelled rows leave that one cell empty while still carrying the ticket's
 * `Qty`, which is why `Avg Price` is here and `Qty` deliberately is not — a
 * size says what was asked for, never that anything traded.
 */
const FILL_KEYS = {
  qty: ["Filled Qty", "filledQty"],
  price: ["Avg Fill Price", "avgFillPrice", "avgPrice", "Filled Price", "Avg Price"],
};

/**
 * What an order ticket says, whether or not it traded.
 *
 * The stop and the target a trader *worked* live on rows the parser used to
 * throw away: a working stop carries no fill, so the only trace of it in an
 * Orders export is the cancelled ticket — its level and its own timestamp. Those
 * are the only record of the risk a trade actually carried, so they are read
 * before the fill guards instead of after them.
 */
export interface OrderFact {
  account: string;
  symbol: string;
  side?: "buy" | "sell";
  source: RecordedOrderFact["source"];
  /** The order's own creation stamp — a working order has no fill to time it. */
  time: Date;
  status?: string;
  orderId?: string;
  orderType?: string;
  quantity?: number;
  stopPrice?: number;
  limitPrice?: number;
}

const ORDER_TIME_KEYS = ["Timestamp", "timestamp", "Create Time", "create time", "Order Time", "Last Timestamp"];
const STOP_KEYS = ["Stop Price", "stopPrice", "Stop"];
const LIMIT_KEYS = ["Limit Price", "limitPrice", "Limit"];
const ORDER_STATUS_KEYS = ["Order Status", "OrderStatus", "Status", "status"];
const ORDER_ID_KEYS = ["Order ID", "OrderId", "orderId", "OrderID", "_orderId"];
const ORDER_QUANTITY_KEYS = ["Order Quantity", "Order Qty", "order qty", "Quantity", "Qty"];

export interface CsvImportZones {
  /** Zone the export was written in (naive stamps only), when the file or the
   *  reader named a zone for it. */
  sourceZone?: string;
  /**
   * True when that zone is **this computer's**, not the file's — the reader took
   * the "This computer" option (or left it as the default). The instant is
   * still pinned in a real zone, but the note must not claim the platform
   * declared it, so such rows are recorded as `system-zone`.
   */
  systemSource?: boolean;
  /** Zone to record the trade in — the journal's zone. */
  journalZone?: string;
}

/** One fill's real cost, as the platform broke it down in its cash history. */
export interface FillCosts {
  exchange: number;
  clearing: number;
  nfa: number;
  commission: number;
  /**
   * Which cost kinds the file actually stated for this fill. A zero commission
   * that the broker printed is a fact; a commission the file never mentioned is
   * a gap. The totals cannot tell those apart, so the presence travels too.
   */
  present?: { commission: boolean; fees: boolean };
}

/**
 * One cost line the platform wrote. Its `key` is deterministic (stamp, contract,
 * kind, amount), so the same line appearing in two cash exports — or twice in
 * one — counts once when the batch is merged.
 */
export interface CashCostRow {
  key: string;
  kind: string;
  amount: number;
  stamp: string;
  contract: string;
}

export interface CashCosts {
  /** Cost per fill, keyed by timestamp + contract (the platform's own identity). */
  byFill: Map<string, FillCosts>;
  /** How many cost lines the file holds (four per fill). */
  lines: number;
  /** Everything the platform took in costs over this range. */
  charged: number;
  /** The platform's own account balance — the last running `Amount` it wrote. */
  finalBalance?: number;
  /** The individual cost rows, each with a deterministic identity. */
  rows?: CashCostRow[];
}

const CASH_CONTRACT_KEYS = ["Contract", "contract"];
const CASH_STAMP_KEYS = ["Timestamp", "timestamp", "Date/Time", "date/time"];
/** The two spellings the reader takes the cost's own kind from. */
const CASH_KIND_KEYS = ["Cash Change Type", "Cash Change"];
/**
 * The platform's identity for one cash line, when the export writes one. Every
 * coin the account moved carries its own id, so two lines of the same shape are
 * two payments and the same line seen twice is one.
 */
const CASH_TXN_KEYS = ["Transaction ID", "TransactionId", "transactionId", "Transaction Id"];

/**
 * How a fill finds the money it was actually charged.
 *
 * Both sides name the same contract in their own way — an Orders ticket spells
 * it out (`NQU6`), a Fills row may carry only the root (`NQ`) or nothing at
 * all, and the cash history writes whichever its own report used. So the key
 * settles on the **root**, which is what the trade is filed under anyway, and a
 * fills row with no `Contract` column still lands on the same key as the cash
 * line stamped for it. Attaching by identity is the whole point: a cost that
 * belongs to one fill must never be found by proximity in time.
 *
 * Two contracts of one root sharing a stamp share a key. The money is still
 * exact — the reader splits it by size (see `parseTradeovateCsv`) — but the
 * split is a judgement call, which is why the cash rows keep their own identity
 * for the merge to count once.
 */
function cashKey(stamp: string, contract: string): string {
  return `${normStamp(stamp)}|${rootSymbol(contract || "")}`;
}

/** `08/19/2026 14:46:08` → `2026-08-19 14:46:08`, so any report's stamp matches. */
function normStamp(raw: string): string {
  const m = /^\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2}):(\d{2})/.exec(raw || "");
  if (!m) return (raw || "").replace(/\s+/g, " ").trim();
  const [, mo, d, y, h, mi, s] = m;
  return `${y}-${mo.padStart(2, "0")}-${d.padStart(2, "0")} ${h.padStart(2, "0")}:${mi}:${s}`;
}

/** The cash history is the one file whose header says what it is. */
export function isCashHistoryCsv(text: string): boolean {
  // The reader's own spelling of the column, so a header it can read is a
  // header the gate calls cash.
  if (headerHas(headerCells(text), CASH_KIND_KEYS)) return true;
  const head = (text.split(/\r?\n/)[0] || "").toLowerCase();
  return head.includes("delta") && head.includes("amount");
}

/**
 * The header TradeSea's orders export writes, and the label the journal files
 * its rows under.
 *
 * TradeSea names neither an account nor an order: its observed header is
 * `Time, Symbol, Qty, Side, Order Type, Limit Price, Stop Price, Avg Price,
 * Commission, Status`. Require the full observed header, case-insensitively,
 * rather than accepting any id-less CSV with a few generic columns. The two
 * ids are required *absent*, because a file that carries an order or a fill id
 * is one of the two reports the reader already reads and must keep being read
 * as that. Without the label, `detectedAccounts` skips every row and the
 * mapping screen has nothing to point at; the trader maps this one row to the
 * journal account the trades really belong to.
 */
const TRADESEA_HEADER_NAMES = [
  "Time",
  "Symbol",
  "Qty",
  "Side",
  "Order Type",
  "Limit Price",
  "Stop Price",
  "Avg Price",
  "Commission",
  "Status",
];
const TRADESEA_HEADER_KEYS = TRADESEA_HEADER_NAMES.map((name) => name.toLowerCase());
const TRADESEA_ACCOUNT_LABEL = "TradeSea";

const TRADINGVIEW_REPLAY_HEADER_KEYS = [
  "trade number",
  "type",
  "date and time",
  "signal",
  "price usd",
  "size (qty)",
  "net pnl usd",
  "commission usd",
];

export type CsvKind = "cash" | "orders" | "fills" | "tradesea" | "tradingview-replay" | "unknown";

/**
 * The account a file kind files its rows under when the file names none of its
 * own — the same table shape the column aliases use, so broker knowledge stays
 * data and the parse loop never branches on the kind. TradeSea's orders export
 * has no account column, so its rows carry this constant and the mapping screen
 * has one row to point at. Every other report names its account, so it adds
 * nothing here.
 */
const KIND_ACCOUNT_LABEL: Record<"cash" | "orders" | "fills" | "tradesea" | "tradingview-replay" | "unknown", string> = {
  cash: "",
  orders: "",
  fills: "",
  tradesea: TRADESEA_ACCOUNT_LABEL,
  "tradingview-replay": "TradingView Replay",
  unknown: "",
};

function isTradeSeaHeader(cells: string[]): boolean {
  const normalized = new Set(cells.map((cell) => cell.trim().toLowerCase()));
  const hasId = (aliases: string[]) => aliases.some((alias) => normalized.has(alias.toLowerCase()));
  if (hasId(EXEC_KEYS.orderId) || hasId(EXEC_KEYS.fillId)) return false;
  return TRADESEA_HEADER_KEYS.every((key) => normalized.has(key));
}

function isTradingViewReplayHeader(cells: string[]): boolean {
  const normalized = new Set(cells.map((cell) => cell.trim().toLowerCase()));
  return TRADINGVIEW_REPLAY_HEADER_KEYS.every((key) => normalized.has(key));
}

/** A TradeSea export has no account id; two such files would share one label. */
export function hasTradeSeaBatchConflict(kinds: readonly CsvKind[]): boolean {
  let seen = false;
  for (const kind of kinds) {
    if (kind !== "tradesea") continue;
    if (seen) return true;
    seen = true;
  }
  return false;
}

/**
 * What report a dropped file is, read from its header and never its name — a
 * user renames an export and the name lies. `cash` is the platform's money
 * ledger, never trades; `orders` carries every ticket, `fills` every execution;
 * `tradesea` is TradeSea's orders export, which carries neither an order id nor
 * a fill id and is paired the same way once its rows are read. Anything else is
 * not something this journal can read, and says so.
 *
 * The identity it looks for is the one the reader already reads —
 * `EXEC_KEYS.fillId` and `EXEC_KEYS.orderId`, matched as whole header cells, the
 * way `firstNonEmpty` matches them in a row. So `Order ID` and `orderId` are
 * both an Orders report, and `Fill ID`, `fillId` and `Execution ID` are all a
 * Fills report; there is no second list that can drift from the parser, and no
 * file is announced as a report the reader would then find nothing in.
 *
 * The TradeSea branch is last and exact: it asks for the full observed header and
 * for the absence of both ids, so the id-less generic fills file stays refused
 * (a re-import of it could not be told from the first) and no existing report
 * changes kind.
 */
export function csvKind(text: string): CsvKind {
  if (isCashHistoryCsv(text)) return "cash";
  const cells = headerCells(text);
  if (headerHas(cells, EXEC_KEYS.fillId)) return "fills";
  if (headerHas(cells, EXEC_KEYS.orderId) && cells.some((c) => c.toLowerCase() === "status")) return "orders";
  if (isTradeSeaHeader(cells)) return "tradesea";
  if (isTradingViewReplayHeader(cells)) return "tradingview-replay";
  return "unknown";
}

/**
 * What the platform actually took out of the account.
 *
 * Only four lines are costs — exchange, clearing, NFA and commission — and
 * every one of them carries the same timestamp and contract as the fill it
 * belongs to, which is how a fill finds its real cost. The `Trade Paired` rows
 * are the same money as the fill prices (never a cost), and `Fund Transaction`
 * is a deposit or withdrawal.
 */
export function parseCashHistoryCsv(text: string): CashCosts {
  const byFill = new Map<string, FillCosts>();
  const rows: CashCostRow[] = [];
  const seenRows = new Set<string>();
  let lines = 0;
  let charged = 0;
  let finalBalance: number | undefined;

  for (const row of parseCsv(text)) {
    // The running `Amount` column is the platform's own balance. The last line
    // that carries one is what the account really holds, and it is the number
    // the import checks the journal's arithmetic against.
    const amountRaw = firstNonEmpty(row, ["Amount", "amount"]);
    if (amountRaw) {
      const amountVal = parseFloatSafe(amountRaw);
      if (Number.isFinite(amountVal)) finalBalance = amountVal;
    }
    const kind = firstNonEmpty(row, ["Cash Change Type", "Cash Change"]).trim().toLowerCase();
    const delta = parseFloatSafe(firstNonEmpty(row, ["Delta"]));
    if (kind === "trade paired") continue;
    if (kind === "fund transaction") continue;
    const isCost =
      kind === "exchange fee" || kind === "clearing fee" || kind === "nfa fee" || kind === "commission";
    if (!isCost) continue;

    // The cash history writes every cost as a negative delta. The journal keeps
    // costs as positive amounts and subtracts them, the way the fills file and
    // every broker statement write them.
    const amount = Math.abs(delta);
    const stamp = firstNonEmpty(row, CASH_STAMP_KEYS);
    const contract = firstNonEmpty(row, CASH_CONTRACT_KEYS);
    // What makes two lines the same money. The platform writes four fee lines per
    // fill, all stamped with the second the fill happened, so two fills of the
    // same size in the same second write lines of an identical shape — and the
    // account paid for both. Its own line id is the identity; only a file that
    // states none falls back to the shape, where the same stamp, contract, kind
    // and amount twice is read as the same money rather than two fees.
    const txnId = firstNonEmpty(row, CASH_TXN_KEYS);
    const account = firstNonEmpty(row, EXEC_KEYS.account);
    const rowKey = txnId
      ? `id:${account}|${txnId}|${kind}|${amount}`
      : `${cashKey(stamp, contract)}|${kind}|${amount}`;
    if (seenRows.has(rowKey)) continue;
    seenRows.add(rowKey);
    rows.push({ key: rowKey, kind, amount, stamp, contract });

    lines++;
    charged += amount;
    const key = cashKey(stamp, contract);
    const entry = byFill.get(key) ?? { exchange: 0, clearing: 0, nfa: 0, commission: 0 };
    if (kind === "exchange fee") entry.exchange += amount;
    else if (kind === "clearing fee") entry.clearing += amount;
    else if (kind === "nfa fee") entry.nfa += amount;
    else entry.commission += amount;
    entry.present = {
      commission: (entry.present?.commission ?? false) || kind === "commission",
      fees: (entry.present?.fees ?? false) || kind !== "commission",
    };
    byFill.set(key, entry);
  }

  return { byFill, lines, charged: round2(charged), finalBalance, rows };
}

/**
 * Merge several cash histories into one, counting each cost line once. The row
 * identity (stamp, contract, kind, amount) is deterministic, so the same export
 * dropped twice — or two overlapping exports — cannot double the bill.
 */
export function mergeCashCosts(list: CashCosts[]): CashCosts {
  const byFill = new Map<string, FillCosts>();
  const rows: CashCostRow[] = [];
  const seen = new Set<string>();
  let lines = 0;
  let charged = 0;
  let finalBalance: number | undefined;

  for (const costs of list) {
    if (Number.isFinite(costs.finalBalance)) finalBalance = costs.finalBalance;
    if (costs.rows) {
      for (const row of costs.rows) {
        if (seen.has(row.key)) continue;
        seen.add(row.key);
        rows.push(row);
        lines++;
        charged += row.amount;
        const key = cashKey(row.stamp, row.contract);
        const entry = byFill.get(key) ?? { exchange: 0, clearing: 0, nfa: 0, commission: 0 };
        if (row.kind === "exchange fee") entry.exchange += row.amount;
        else if (row.kind === "clearing fee") entry.clearing += row.amount;
        else if (row.kind === "nfa fee") entry.nfa += row.amount;
        else entry.commission += row.amount;
        entry.present = {
          commission: (entry.present?.commission ?? false) || row.kind === "commission",
          fees: (entry.present?.fees ?? false) || row.kind !== "commission",
        };
        byFill.set(key, entry);
      }
      continue;
    }
    // A caller without per-row detail (older shape): merge the aggregate.
    lines += costs.lines;
    charged += costs.charged;
    for (const [key, value] of costs.byFill) {
      const entry = byFill.get(key) ?? { exchange: 0, clearing: 0, nfa: 0, commission: 0 };
      entry.exchange += value.exchange;
      entry.clearing += value.clearing;
      entry.nfa += value.nfa;
      entry.commission += value.commission;
      byFill.set(key, entry);
    }
  }

  return { byFill, lines, charged: round2(charged), finalBalance, rows };
}

/**
 * A symbol as the journal files it, with any exchange prefix removed.
 *
 * TradeSea writes the venue in front of the contract — `CME:ES`, `CME:MES` — and
 * the venue is not part of the contract's name. `rootSymbol('CME:ES')` reads the
 * letters up to the colon and answers `CME`, which is not a contract this
 * journal prices, so ES would be valued at the $1 fallback and every point-based
 * number would be quietly wrong. The segment after the last colon is the
 * contract; a symbol with no colon is returned untouched, so nothing that parses
 * today reads any differently.
 */
function withoutExchangePrefix(symbol: string): string {
  const s = (symbol || "").trim();
  const cut = s.lastIndexOf(":");
  return cut >= 0 ? s.slice(cut + 1).trim() : s;
}

export function parseTradeovateCsv(
  fileText: string,
  accountRules: AccountRule[],
  zones?: CsvImportZones,
  costs?: CashCosts
): ParsedResult {

  // What the gate calls this file, read from the very classifier that let it in.
  // The reader needs it once — to give a kind that names no account its constant
  // label (see `KIND_ACCOUNT_LABEL`) and to say honestly why an empty file was
  // empty — never to special-case the parse loop per broker.
  const kind = csvKind(fileText);
  // Recognition and row reading share the same ten TradeSea column names.
  // Other dialects and cash history retain their existing header behavior.
  const robj = parseCsv(fileText, kind === "tradesea" ? TRADESEA_HEADER_NAMES : []);
  const warnings: string[] = [];
  const executions: Execution[] = [];
  let skipped = 0;
  let unfilled = 0;
  // Timestamps with no single instant. They are never rounded into one: each is
  // counted here so the review can say what was left out and why.
  const timeIssues: TimeIssues = { gap: 0, ambiguous: 0, noZone: 0, unknownZone: 0 };
  // The first unknown zone abbreviation seen, so the receipt can name it.
  let unknownZoneSample = "";
  // Only ever what the platform charged. Without its cash history there is
  // nothing to charge, and a plausible-looking fee nobody was billed for is
  // exactly the kind of number this journal refuses to print.
  let recordedCost = 0;
  const costKeysUsed = new Set<string>();

  const headerKeys = Object.keys(robj[0] ?? {}).map((h) => h.toLowerCase());
  // Whether the header itself carries the execution signature every Tradovate
  // report shares. Kept honest: a TradeSea file has no account column, so it
  // reads false here, and the warning below decides what an empty file means
  // from `kind` — a recognised file is never told its own header is unreadable,
  // and an empty one is never announced as recognised-but-fine.
  const hasExecSig =
    (headerKeys.some((h) => h.includes("timestamp")) ||
      headerKeys.some((h) => h.includes("fill time")) ||
      headerKeys.some((h) => h.includes("create time"))) &&
    headerKeys.some((h) => h.includes("account")) &&
    (headerKeys.some((h) => h.includes("symbol")) ||
      headerKeys.some((h) => h.includes("product")) ||
      headerKeys.some((h) => h.includes("contract"))) &&
    (headerKeys.some((h) => h.includes("side")) ||
      headerKeys.some((h) => h.includes("b/s")) ||
      headerKeys.some((h) => h.includes("action"))) &&
    (headerKeys.some((h) => h.includes("qty")) ||
      headerKeys.some((h) => h.includes("quantity")));

  // Does the file spell out the fill separately from the order? If it does, a
  // row with empty fill columns is an order that never traded. `avg price` is
  // TradeSea's spelling of the fill price, and its cancelled tickets are exactly
  // the rows that leave it empty while keeping everything else.
  const hasFillCols =
    headerKeys.some((h) => h.includes("filled qty")) ||
    headerKeys.some((h) => h.includes("filledqty")) ||
    headerKeys.some((h) => h.includes("avg fill price")) ||
    headerKeys.some((h) => h.includes("avgfillprice")) ||
    headerKeys.some((h) => h.includes("avgprice")) ||
    headerKeys.some((h) => h.includes("avg price"));

  const orderFacts: OrderFact[] = [];

  for (const row of robj) {
    const rawStamp = firstNonEmpty(row, EXEC_KEYS.timestamp);
    const stamp = parseInstant(rawStamp, { sourceZone: zones?.sourceZone });
    const timestamp = stamp.status === "ok" ? stamp.instant : null;
    // Where the instant's zone came from. A stamp that named its own zone (a
    // TradeSea abbreviation) is a statement about the file, so `source-zone`
    // stands and the row carries the zone it named — the import screen's choice
    // does not override it. A naive stamp read in *this computer's* zone says
    // `system-zone` instead of dressing a choice of the reader up as the file's
    // own zone (see `CsvImportZones.systemSource`).
    const stampZone = stamp.status === "ok" ? stamp.stampZone : undefined;
    const naiveSource: InstantSource =
      stamp.status === "ok" && stamp.source === "offset"
        ? "offset"
        : stampZone
        ? "source-zone"
        : zones?.systemSource
        ? "system-zone"
        : "source-zone";
    const timestampSource = stamp.status === "ok" ? naiveSource : undefined;
    // A file that names no account carries a constant label for its rows — from
    // the kind table, never a branch here. `detectedAccounts` skips an empty
    // cell, which would leave the mapping screen with nothing to point at.
    const account = firstNonEmpty(row, EXEC_KEYS.account) || KIND_ACCOUNT_LABEL[kind];
    // The exchange prefix is stripped where the symbol is read, so the contract
    // name the journal files and keys its costs on is the contract — never the
    // venue (`CME:ES` → `ES`). Nowhere else in the reader carries the strip.
    const rawSymbol = firstNonEmpty(row, EXEC_KEYS.symbol);
    const symbol = kind === "tradesea" ? withoutExchangePrefix(rawSymbol) : rawSymbol;
    let sideRaw = firstNonEmpty(row, EXEC_KEYS.side).toLowerCase();
    const qtyStr = firstNonEmpty(row, EXEC_KEYS.qty);
    const priceStr = firstNonEmpty(row, EXEC_KEYS.price);
    const fillQtyStr = firstNonEmpty(row, FILL_KEYS.qty);
    const fillPriceStr = firstNonEmpty(row, FILL_KEYS.price);

    // What the ticket says, read before the "never traded" guard below: a stop
    // that was never hit is exactly the row that guard would skip, and it is
    // the only trace of the risk the trade carried.
    const factAccount = account;
    const factSymbol = symbol;
    const stopPrice = parsePrice(firstNonEmpty(row, STOP_KEYS));
    const limitPrice = parsePrice(firstNonEmpty(row, LIMIT_KEYS));
    const factSideRaw = firstNonEmpty(row, EXEC_KEYS.side).toLowerCase();
    const factSide = factSideRaw.includes("buy") || ["b", "l", "long"].includes(factSideRaw)
      ? "buy"
      : factSideRaw.includes("sell") || ["s", "short"].includes(factSideRaw)
        ? "sell"
        : undefined;
    const orderQuantityKeys = kind === "fills"
      ? ["Order Quantity", "Order Qty", "order qty"]
      : ORDER_QUANTITY_KEYS;
    const orderQuantityRaw = firstNonEmpty(row, orderQuantityKeys).replace(/,/g, "");
    const orderQuantity = Number(orderQuantityRaw);
    const orderStamp = parseInstant(firstNonEmpty(row, ORDER_TIME_KEYS), { sourceZone: zones?.sourceZone });
    if (
      Number.isFinite(stopPrice) ||
      Number.isFinite(limitPrice)
    ) {
      // The order's own stamp when it has one; otherwise the row's, which on a
      // filled ticket is the fill itself.
      const factTime = orderStamp.status === "ok" ? orderStamp.instant : timestamp;
      if (factTime && factAccount && factSymbol) {
        orderFacts.push({
          account: factAccount,
          symbol: rootSymbol(factSymbol),
          ...(factSide ? { side: factSide } : {}),
          source: kind === "orders" || kind === "fills" || kind === "tradesea" ? kind : "unknown",
          time: factTime,
          ...(firstNonEmpty(row, ORDER_STATUS_KEYS) ? { status: firstNonEmpty(row, ORDER_STATUS_KEYS) } : {}),
          ...(firstNonEmpty(row, ORDER_ID_KEYS) ? { orderId: firstNonEmpty(row, ORDER_ID_KEYS) } : {}),
          ...(firstNonEmpty(row, EXEC_KEYS.orderType) ? { orderType: firstNonEmpty(row, EXEC_KEYS.orderType) } : {}),
          ...(Number.isFinite(orderQuantity) && orderQuantity > 0 ? { quantity: orderQuantity } : {}),
          ...(Number.isFinite(stopPrice) ? { stopPrice } : {}),
          ...(Number.isFinite(limitPrice) ? { limitPrice } : {}),
        });
      }
    }

    // A stamp that named a zone abbreviation this journal does not know is a
    // statement about the file, and it is refused for that reason — before the
    // "never traded" guard, so a cancelled ticket carrying it is not filed as
    // merely unfilled (which would print a zone remedy that cannot help). The
    // row is left out, never guessed.
    if (stamp.status === "need-zone" && stamp.reason === "unknown-abbreviation") {
      timeIssues.unknownZone++;
      if (!unknownZoneSample) unknownZoneSample = stamp.zoneAbbr ?? "";
      continue;
    }

    // An order ticket that never traded: the export spells out the fill columns
    // and this row left them empty. That is not a malformed row — it is an order
    // that was cancelled or is still working — and calling it one told the
    // reader their export was broken when it was not. Judged on the stamp being
    // there, not on it resolving: a ticket exists whether or not its time can be
    // pinned to an instant.
    if (hasFillCols && !fillQtyStr && !fillPriceStr && account && symbol && rawStamp) {
      unfilled++;
      continue;
    }

    // A wall clock that does not exist (or exists twice) in the source zone has
    // no single instant. The row is left out, never guessed.
    if (stamp.status === "gap") {
      timeIssues.gap++;
      continue;
    }
    if (stamp.status === "ambiguous") {
      timeIssues.ambiguous++;
      continue;
    }
    if (stamp.status === "need-zone") {
      timeIssues.noZone++;
      continue;
    }

    if (!timestamp || !account || !symbol || !sideRaw || !qtyStr || !priceStr) {
      skipped++;
      continue;
    }

    if (sideRaw.includes("buy") || sideRaw === "b" || sideRaw === "l" || sideRaw === "long") {
      sideRaw = "buy";
    } else if (sideRaw.includes("sell") || sideRaw === "s" || sideRaw === "short") {
      sideRaw = "sell";
    } else {
      skipped++;
      continue;
    }

    const qty = parseExecutionNumber(qtyStr);
    const price = parseExecutionNumber(priceStr);
    if (!Number.isSafeInteger(qty) || qty <= 0 || !Number.isFinite(price)) {
      skipped++;
      continue;
    }
    // Costs never come from the trades file. It carries the broker's own
    // commission and nothing else — no exchange, clearing or NFA — and a
    // partial cost reads as a full one, so the journal would print a net P&L
    // that nobody was ever billed. The platform's cash history is the only
    // source (see parseCashHistoryCsv); without it a trade has no cost line,
    // and the import says so out loud.
    const commission = 0;
    const fees = 0;
    const accountType = classifyAccount(account, accountRules);

    // The platform's own identity for this fill — its timestamp and contract as
    // written. The cash history stamps its cost lines with the same pair, which
    // is how a fill finds the money it was actually charged. A Fills export
    // carries no `Contract` column, so the row's own symbol is the identity the
    // cash lines are keyed on; a cost is then found by what it *is*, never by
    // falling inside a trade's window.
    const costContract = firstNonEmpty(row, CASH_CONTRACT_KEYS) || symbol;
    const costKey = cashKey(firstNonEmpty(row, EXEC_KEYS.timestamp), costContract);

    executions.push({
      timestamp,
      account,
      accountType,
      symbol: rootSymbol(symbol),
      side: sideRaw as "buy" | "sell",
      quantity: qty,
      price,
      commission,
      fees,
      orderId: firstNonEmpty(row, EXEC_KEYS.orderId),
      fillId: firstNonEmpty(row, EXEC_KEYS.fillId) || undefined,
      orderType: firstNonEmpty(row, EXEC_KEYS.orderType),
      costKey,
      timestampSource,
      stampZone,
    });
  }

  // The cash history spells out all four cost lines — exchange, clearing, NFA
  // and commission — and each one is stamped with the fill it belongs to. When
  // two fills share a stamp and a contract their lines cannot be told apart, so
  // the group is split by size: the money is exact even when the split is a
  // judgement call.
  if (costs) {
    const sizePerKey = new Map<string, number>();
    for (const e of executions) {
      if (e.costKey && costs.byFill.has(e.costKey)) sizePerKey.set(e.costKey, (sizePerKey.get(e.costKey) ?? 0) + e.quantity);
    }
    for (const e of executions) {
      const key = e.costKey;
      const found = key ? costs.byFill.get(key) : undefined;
      if (!key || !found) continue;
      const total = sizePerKey.get(key) ?? 0;
      const frac = total > 0 ? e.quantity / total : 1;
      e.commission = found.commission * frac;
      e.fees = (found.exchange + found.clearing + found.nfa) * frac;
      if (!costKeysUsed.has(key)) {
        costKeysUsed.add(key);
        recordedCost += found.commission + found.exchange + found.clearing + found.nfa;
      }
    }
  }

  // A file that yields no executions says so — and says the true reason. The
  // flag is the header's own signature; the message comes from the gate's verdict
  // on the file: an unknown file was not recognised; a recognised one (a TradeSea
  // export whose tickets were all cancelled, say) was read and held nothing.
  if (!hasExecSig && executions.length === 0) {
    warnings.push(
      kind === "unknown"
        ? "Could not recognize this CSV. Tradebook reads Tradovate exports: Orders or Fills for trades, and Cash History in the costs slot. The Performance report cannot be read."
        : "This file was recognised but holds no executions to import — every ticket was cancelled or its time could not be read, so there is nothing to pair."
    );
  }

  const { trades, openFills, windows } = pairRoundTrips(executions, accountRules, zones);
  const stops = attachRecordedStops(trades, windows, orderFacts);

  // The Orders export folds several executions into one row, so a handful of the
  // cash history's cost lines carry a stamp no trade holds. The money is real, so
  // it is not dropped: a line is glued to the one trade it obviously belongs to
  // (same contract, and the stamp inside the trade's own entry→exit window plus
  // two minutes), and anything that stays ambiguous becomes a dated cost on the
  // account instead of a guess.
  const orphanCosts: OrphanCost[] = [];
  if (costs && costs.byFill.size > costKeysUsed.size) {
    const bySymbol = new Map<string, Trade[]>();
    for (const t of trades) {
      const arr = bySymbol.get(t.symbol);
      if (arr) arr.push(t);
      else bySymbol.set(t.symbol, [t]);
    }
    for (const [key, found] of costs.byFill) {
      if (costKeysUsed.has(key)) continue;
      const sep = key.lastIndexOf("|");
      const stamp = sep >= 0 ? key.slice(0, sep) : key;
      const contract = sep >= 0 ? key.slice(sep + 1) : "";
      const orphanStamp = parseInstant(stamp, { sourceZone: zones?.sourceZone });
      const ms = orphanStamp.status === "ok" ? orphanStamp.instant.getTime() : NaN;
      const root = rootSymbol(contract);
      let target: Trade | null = null;
      if (Number.isFinite(ms)) {
        const candidates = (bySymbol.get(root) ?? []).filter((t) => {
          const w = windows.get(t.id);
          return w ? ms >= w.openMs - 120000 && ms <= w.closeMs + 120000 : false;
        });
        // Only obvious when exactly one trade claims it — two candidates would
        // make this a coin flip, and a coin flip is not a cost.
        if (candidates.length === 1) target = candidates[0];
      }
      const total = found.commission + found.exchange + found.clearing + found.nfa;
      if (target) {
        // pnl is gross, so a cost line only ever lands on commission/fees — it
        // never rewrites the trade's result.
        target.commission = round2(target.commission + found.commission);
        target.fees = round2(target.fees + (found.exchange + found.clearing + found.nfa));
        // The cash history is the broker's own bill. Where it stated a kind, that
        // figure is known — including a printed zero, which without this flag
        // looked like a missing cost the moment the note was reopened.
        target.costCoverage = {
          commission: (target.costCoverage?.commission ?? false) || found.present?.commission === true,
          fees: (target.costCoverage?.fees ?? false) || found.present?.fees === true,
        };
        costKeysUsed.add(key);
        recordedCost += total;
      } else {
        orphanCosts.push({
          date: Number.isFinite(ms) ? formatDate(new Date(ms), zones?.journalZone || zones?.sourceZone) : "",
          amount: round2(total),
          contract: contract || root,
        });
      }
    }
  }

  const accountsSeen: { name: string; type: AccountType }[] = [];
  const seenSet = new Set<string>();
  for (const e of executions) {
    if (!seenSet.has(e.account)) {
      seenSet.add(e.account);
      accountsSeen.push({ name: e.account, type: e.accountType });
    }
  }


  if (stops.ambiguous) {
    warnings.push(
      `${stops.ambiguous} stop/target level(s) sat between two trades of the same contract and were left unassigned — a level guessed between two trades is not a level.`
    );
  }
  if (stops.moved) {
    warnings.push(
      `${stops.moved} trade(s) had the stop moved after the entry; the first level filed is the one recorded as the risk.`
    );
  }
  if (stops.breakeven) {
    warnings.push(
      `${stops.breakeven} trade(s) only hold a stop already at break-even in the export — the risk they carried is not in the file, so their R stays empty rather than being invented.`
    );
  }

  if (executions.length > 0 && trades.length === 0) {
    warnings.push(
      "Found executions but could not pair complete round-trips (there may be open orders or partial scale)."
    );
  }

  const costSummary: ImportCosts | undefined = costs
    ? {
        charged: costs.charged,
        recorded: round2(recordedCost),
        finalBalance: costs.finalBalance,
        orphans: orphanCosts,
      }
    : undefined;

  if (costSummary && costSummary.orphans.length > 0) {
    warnings.push(
      `${costSummary.orphans.length} cost line(s) could not be tied to a trade — logged against the account on their own date.`
    );
  }

  // Why a row with a real timestamp still produced no trade. The reader is told,
  // because "0 rows imported" with no reason is how a silently dropped hour
  // becomes a mystery a week later.
  const timeParts: string[] = [];
  if (timeIssues.gap) timeParts.push(`${timeIssues.gap} fall in a DST gap (the clock jumped forward)`);
  if (timeIssues.ambiguous) timeParts.push(`${timeIssues.ambiguous} fall in a repeated hour (the clock went back)`);
  if (timeIssues.noZone) timeParts.push(`${timeIssues.noZone} carry no zone and none was chosen`);
  if (timeIssues.unknownZone) {
    const named = unknownZoneSample ? ` (${unknownZoneSample})` : "";
    timeParts.push(
      `${timeIssues.unknownZone} carry a zone abbreviation this journal does not know${named} — choosing a zone cannot fix that`
    );
  }
  if (timeParts.length) {
    warnings.push(`Timestamps left out rather than guessed: ${timeParts.join("; ")}.`);
  }

  const totalIssues =
    timeIssues.gap + timeIssues.ambiguous + timeIssues.noZone + timeIssues.unknownZone;
  // The cash history also says *which* costs the broker printed. A commission
  // line of 0.00 is a fact, not a gap: matched here against the trade it belongs
  // to (same window logic as the orphan pass), so a zero survives the reload.
  if (costs?.rows?.length && trades.length) {
    const byRoot = new Map<string, Trade[]>();
    for (const t of trades) {
      const root = rootSymbol(t.symbol);
      byRoot.set(root, [...(byRoot.get(root) ?? []), t]);
    }
    for (const row of costs.rows) {
      if (!row.stamp) continue;
      const stamp = parseInstant(row.stamp, { sourceZone: zones?.sourceZone });
      if (stamp.status !== "ok") continue;
      const ms = stamp.instant.getTime();
      const candidates = (byRoot.get(rootSymbol(row.contract)) ?? []).filter((t) => {
        const w = windows.get(t.id);
        return w ? ms >= w.openMs - 120000 && ms <= w.closeMs + 120000 : false;
      });
      // Two candidates would make this a coin flip, and a coin flip is not a cost.
      if (candidates.length !== 1) continue;
      const target = candidates[0];
      const coverage = target.costCoverage ?? { commission: false, fees: false };
      target.costCoverage = {
        commission: coverage.commission || row.kind === "commission",
        fees: coverage.fees || row.kind !== "commission",
      };
    }
  }

  // A contract this journal does not price is not imported at all. Its money is
  // worked out from the contract's point value, and the $1-a-point stand-in would
  // put a wrong figure in the vault. Saying no and being asked to add the
  // contract is better than recording a number nobody can trust.
  const priced = trades.filter((t) => knownFuturesSpec(t.symbol) !== null);
  const refusedRoots = [
    ...new Set(
      trades
        .filter((t) => knownFuturesSpec(t.symbol) === null)
        .map((t) => rootSymbol(t.symbol) || t.symbol)
    ),
  ];
  if (refusedRoots.length) {
    const list = refusedRoots.slice(0, 6).join(", ") + (refusedRoots.length > 6 ? ", …" : "");
    warnings.push(
      `${trades.length - priced.length} trade(s) were not imported: this journal does not price ${list}. Nothing from those trades was recorded. Ask for the contract to be added and the same file imports cleanly.`
    );
  }
  return {
    trades: priced,
    warnings,
    skipped,
    unfilled,
    unpaired: openFills,
    ...(totalIssues ? { timeIssues } : {}),
    accountsSeen,
    costs: costSummary,
  };
}

/**
 * How long before its entry an order may have been filed and still belong to the
 * trade it protects: a bracket stop is submitted together with the entry, so it
 * can carry a stamp a few seconds *earlier* than the fill that opened the
 * position.
 *
 * Deliberately short. In a real export a bracket filed a full minute before the
 * entry turned out to be an abandoned entry attempt, not a protective stop — and
 * a wide tolerance would quietly hand its level to the trade that came after.
 */
const ORDER_LEAD_MS = 30000;

/**
 * Reads the stops and targets the platform's export holds for each trade.
 *
 * Three rules, all of them about not claiming more than the file says:
 *
 * 1. **Only the closing side is a stop.** A stop on the side that opened the
 *    position is a stop-entry trigger — the price the trader asked to be filled
 *    at, not the loss they accepted.
 * 2. **The first level filed is the risk.** Cancel-and-replace leaves two (or
 *    more) levels in the export; the last one is where the stop ended up, not
 *    what the trade was risking. Every distinct level is kept, in the order it
 *    was filed, so the move stays visible.
 * 3. **A stop already past break-even is not a risk.** It is recorded as a level
 *    the file holds, and `stopLoss` is left empty — the journal would otherwise
 *    report an R the trader never had.
 *
 * A level is attached only when exactly one trade's window claims it. Two
 * candidates means a coin flip, and a coin flip is not a stop.
 */
function attachRecordedStops(
  trades: Trade[],
  windows: Map<string, { openMs: number; closeMs: number }>,
  facts: OrderFact[]
): { moved: number; breakeven: number; ambiguous: number } {
  const byContract = new Map<string, Trade[]>();
  for (const t of trades) {
    const key = `${t.account}|${t.symbol}`;
    const arr = byContract.get(key);
    if (arr) arr.push(t);
    else byContract.set(key, [t]);
  }

  const claimed = new Map<string, OrderFact[]>();
  let ambiguous = 0;
  for (const fact of facts) {
    const group = byContract.get(`${fact.account}|${fact.symbol}`);
    if (!group?.length) continue;
    const ms = fact.time.getTime();
    // The closing side only: the side that opened the position filed triggers.
    const closers = fact.side
      ? group.filter((t) => fact.side === (t.direction === "long" ? "sell" : "buy"))
      : [];
    // Containment is evidence. The lead below is only a tolerance, so it is
    // consulted when no trade window holds the order — otherwise a stop filed
    // seconds before the next entry would look like a claim on that next trade.
    const inside = closers.filter((t) => {
      const w = windows.get(t.id)!;
      return ms >= w.openMs && ms <= w.closeMs;
    });
    const ownerPool = inside.length
      ? inside
      : closers.filter((t) => {
          const w = windows.get(t.id)!;
          return ms >= w.openMs - ORDER_LEAD_MS && ms < w.openMs;
        });
    if (ownerPool.length !== 1) {
      if (ownerPool.length > 1) ambiguous++;
      continue;
    }
    const arr = claimed.get(ownerPool[0].id);
    if (arr) arr.push(fact);
    else claimed.set(ownerPool[0].id, [fact]);
  }

  let moved = 0;
  let breakeven = 0;
  for (const t of trades) {
    const own = claimed.get(t.id);
    if (!own?.length) continue;
    own.sort((a, b) => a.time.getTime() - b.time.getTime());
    t.recordedOrderFacts = own.map((fact) => ({
      source: fact.source,
      recordedAt: fact.time.toISOString(),
      ...(fact.side ? { side: fact.side } : {}),
      ...(fact.status ? { status: fact.status } : {}),
      ...(fact.orderId ? { orderId: fact.orderId } : {}),
      ...(fact.orderType ? { orderType: fact.orderType } : {}),
      ...(fact.quantity ? { quantity: fact.quantity } : {}),
      ...(fact.stopPrice !== undefined ? { stopPrice: fact.stopPrice } : {}),
      ...(fact.limitPrice !== undefined ? { limitPrice: fact.limitPrice } : {}),
    }));

    const levels: number[] = [];
    for (const f of own) {
      if (f.stopPrice !== undefined && !levels.includes(f.stopPrice)) levels.push(f.stopPrice);
    }
    const targets: number[] = [];
    for (const f of own) {
      if (f.limitPrice !== undefined && !targets.includes(f.limitPrice)) targets.push(f.limitPrice);
    }
    if (targets.length) t.target = targets[0];

    if (!levels.length) continue;
    t.stopLevels = levels;
    t.stopSource = "broker";
    if (levels.length > 1) moved++;
    const first = levels[0];
    const isRisk = t.direction === "long" ? first < t.entryPrice : first > t.entryPrice;
    if (isRisk) {
      t.stopLoss = first;
    } else {
      // The only level the file holds is already at or past break-even. It is
      // kept as a level so the UI can say so, and no R is invented from it.
      breakeven++;
    }
  }
  return { moved, breakeven, ambiguous };
}

function pairRoundTrips(
  executions: Execution[],
  accountRules: AccountRule[],
  zones?: CsvImportZones
): { trades: Trade[]; openFills: number; windows: Map<string, { openMs: number; closeMs: number }> } {
  const journalZone = zones?.journalZone;
  // The civil values written into the note come from the instant rendered in
  // the Journal Timezone — or, with the journal zone unset ("as recorded"), in
  // the zone the file was read in. Never the host clock: the instant is truth,
  // and the host must not decide how it reads.
  const civilZone = journalZone || zones?.sourceZone || "";
  const sorted = [...executions].sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());

  const groups = new Map<string, Execution[]>();
  for (const e of sorted) {
    const key = `${e.account}|${e.symbol}`;
    const arr = groups.get(key);
    if (arr) arr.push(e);
    else groups.set(key, [e]);
  }

  const trades: Trade[] = [];
  // The real time span of each round trip, so a cost line with no matching fill
  // can still find the trade it was charged for (see parseTradeovateCsv).
  const windows = new Map<string, { openMs: number; closeMs: number }>();
  // Fills that never found a closing fill: an open or partial position. They are
  // reported instead of vanishing, so the file's arithmetic always adds up.
  let openFills = 0;

  for (const fills of groups.values()) {
    // Provenance of this round trip: every stamp named its own zone, or they
    // were naive and read in a zone we were given — this computer's, or one the
    // reader named as the file's. Which of the two it was travels with the note,
    // because only one of them is a statement about the file.
    const picked = fills.find((f) => f.timestampSource && f.timestampSource !== "offset")?.timestampSource;
    const instantSource: InstantSource = fills.every((f) => f.timestampSource === "offset")
      ? "offset"
      : picked ?? (zones?.systemSource ? "system-zone" : "source-zone");
    // The zone the note records is the one the stamps named for themselves — a
    // TradeSea abbreviation is a statement about the file — falling back to the
    // zone the reader was given for a naive file. Never a guess either way.
    const namedZone = fills.find((f) => f.stampZone)?.stampZone;
    const sourceZone = instantSource === "offset" ? undefined : namedZone ?? zones?.sourceZone;
    const lots: { sign: 1 | -1; qty: number; price: number; time: Date }[] = [];
    let pos: {
      dir: "long" | "short";
      openPrice: number;
      openTime: Date;
      qty: number;
    } | null = null;
    let realizedGross = 0;
    // Commission and fees are tracked apart: the platform bills them on
    // separate lines, and a journal that adds them together cannot show you
    // which one grew.
    let tradeCommission = 0;
    let tradeFees = 0;
    // The executions behind this round trip. Kept so the note can carry them:
    // a scaled position must not lose the prices it was actually traded at.
    let entryFills: TradeFill[] = [];
    let exitFills: TradeFill[] = [];
    let maxOpen = 0;

    for (const fill of fills) {
      const sign: 1 | -1 = fill.side === "buy" ? 1 : -1;
      const spec = futuresSpec(fill.symbol);
      let remaining = fill.quantity;
      const fillCost = fill.commission + fill.fees;

      let closedQty = 0;
      let fillGross = 0;
      while (remaining > 0 && lots.length > 0 && lots[0].sign === (-sign as 1 | -1)) {
        const lot = lots[0];
        const take = Math.min(remaining, lot.qty);
        const gross = take * (fill.price - lot.price) * lot.sign * spec.pointValue;
        realizedGross += gross;
        fillGross += gross;
        closedQty += take;
        remaining -= take;
        lot.qty -= take;
        if (lot.qty === 0) lots.shift();
      }

      if (closedQty > 0) {
        const share = fill.quantity > 0 ? closedQty / fill.quantity : 1;
        tradeCommission += fill.commission * share;
        tradeFees += fill.fees * share;
        exitFills.push({
          side: fill.side,
          time: formatTime(fill.timestamp, civilZone),
          instant: fill.timestamp.toISOString(),
          qty: closedQty,
          price: fill.price,
          pnl: round2(fillGross),
          fees: round2(fillCost * share),
          orderType: fill.orderType || undefined,
          fillId: fill.fillId || fill.orderId || undefined,
        });
      }

      if (closedQty > 0 && lots.length === 0 && pos) {
        const gross = round2(realizedGross);
        // Costs are only ever what the platform charged. An Orders or Fills
        // export on its own does not carry them all, and a modelled fee would
        // put a number in the journal that no broker ever billed. They live in
        // commission/fees; pnl stays the gross.
        const comm = round2(tradeCommission);
        const fee = round2(tradeFees);
        const pnl = gross;
        // The scalars are the weighted averages of the fills, so a scaled trade
        // reads the same price the trader actually got, not one lucky execution.
        const avgEntry = averagePrice(entryFills) || pos.openPrice;
        const avgExit = averagePrice(exitFills) || fill.price;
        // Realized gross points per closed contract, weighted by each exit's
        // matched-lot P&L. Break-even exits contribute zero, not missing weight.
        const points = pointsOf(
          pos.dir,
          avgEntry,
          exitFills,
          spec.pointValue,
          entryFills.length > 1 || exitFills.length > 1,
        );
        // Ordered by the fills' instants (compareFills): a position closed the
        // next morning keeps its real sequence instead of a clock that wraps.
        const chronological = [...entryFills, ...exitFills].sort(compareFills);
        const tradeId = `${fill.account}_${fill.symbol}_${pos.openTime.getTime()}_${pos.openPrice}`;

        trades.push({
          id: tradeId,
          // Written by a CSV import from the platform's own export. It travels
          // with the trade so a later number can be read with the provenance it
          // deserves — and so the UI can say where the trade came from.
          origin: "broker",
          // The account's own fill, read from the platform's export. That is
          // actual data, not a reconstruction.
          dataSource: "broker",
          date: formatDate(pos.openTime, civilZone),
          entryTime: formatTime(pos.openTime, civilZone),
          exitTime: formatTime(fill.timestamp, civilZone),
          // The canonical instants: the executions as the platform stamped them,
          // independent of any zone the note is later read in.
          entryInstant: pos.openTime.toISOString(),
          exitInstant: fill.timestamp.toISOString(),
          instantSource,
          sourceZone,
          symbol: fill.symbol,
          account: fill.account,
          accountType: fill.accountType,
          direction: pos.dir,
          quantity: maxOpen || pos.qty,
          entryPrice: round2(avgEntry),
          exitPrice: round2(avgExit),
          commission: comm,
          fees: fee,
          pnl,
          pnlPoints: points,
          // Only stored when the position was actually scaled: one entry and one
          // exit is already fully described by the scalar fields above.
          fills: entryFills.length > 1 || exitFills.length > 1 ? chronological : undefined,
          setup: "",
          mistake: "",
          thesis: "",
          review: "",
          screenshot: "",
          rating: 0,
          orderType: entryFills[0]?.orderType || undefined,
          fillId: entryFills[0]?.fillId || undefined,
          timezone: journalZone || undefined,
        });
        windows.set(tradeId, { openMs: pos.openTime.getTime(), closeMs: fill.timestamp.getTime() });

        realizedGross = 0;
        tradeCommission = 0;
        tradeFees = 0;
        pos = null;
        entryFills = [];
        exitFills = [];
        maxOpen = 0;
      }

      if (remaining > 0) {
        if (!pos && lots.length === 0) {
          pos = {
            dir: fill.side === "buy" ? "long" : "short",
            openPrice: fill.price,
            openTime: fill.timestamp,
            qty: remaining,
          };
        }
        const share = fill.quantity > 0 ? remaining / fill.quantity : 1;
        tradeCommission += fill.commission * share;
        tradeFees += fill.fees * share;
        entryFills.push({
          side: fill.side,
          time: formatTime(fill.timestamp, civilZone),
          instant: fill.timestamp.toISOString(),
          qty: remaining,
          price: fill.price,
          fees: round2(fillCost * share),
          orderType: fill.orderType || undefined,
          fillId: fill.fillId || fill.orderId || undefined,
        });
        lots.push({ sign, qty: remaining, price: fill.price, time: fill.timestamp });
      }

      const open = lots.reduce((s, l) => s + l.qty, 0);
      if (open > maxOpen) maxOpen = open;
    }

    // Whatever is still open at the end of this account+symbol group never
    // closed, so it is a fill the journal cannot pair into a trade. Counted in
    // CONTRACTS, not in rows: one unmatched 3-lot fill is a position of three,
    // and a trader reading "1" would think they were flat.
    openFills += lots.reduce((sum, lot) => sum + lot.qty, 0);
  }

  return { trades, openFills, windows };
}

/** Weighted average price of a run of fills. 0 when there is nothing to average. */
function averagePrice(fills: TradeFill[]): number {
  let qty = 0;
  let sum = 0;
  for (const f of fills) {
    if (!(f.qty > 0) || !Number.isFinite(f.price)) continue;
    qty += f.qty;
    sum += f.qty * f.price;
  }
  return qty > 0 ? sum / qty : 0;
}

function formatDate(d: Date, zone?: string): string {
  if (zone) return zoneWallParts(d, zone).date;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function formatTime(d: Date, zone?: string): string {
  if (zone) return zoneWallParts(d, zone).time;
  const h = String(d.getHours()).padStart(2, "0");
  const m = String(d.getMinutes()).padStart(2, "0");
  const s = String(d.getSeconds()).padStart(2, "0");
  return `${h}:${m}:${s}`;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

// Test hook (see lib/fills.ts): lets the harness feed a CSV and inspect the fills.
if (typeof window !== "undefined") {
  (window as unknown as { __tjCsv: { parseTradeovateCsv: typeof parseTradeovateCsv } }).__tjCsv = { parseTradeovateCsv };
}
