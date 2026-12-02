/**
 * Retention: which snapshots survive, and why the others go.
 *
 * The decision record (D1) asks for **7 daily + 4 weekly + 6 monthly** inside a
 * **100 MB** budget, with a floor that no rotation may cross. This module is
 * the pure planner: it takes what is on disk and returns the names to keep, the
 * names to delete, and a sentence per deletion. It performs no I/O and never
 * consults a clock of its own, so the same folder and the same `now` always
 * produce the same plan (ties broken by name).
 *
 * The rules, in the order they are applied:
 *
 *  1. **Buckets.** The newest snapshot of each of the last 7 UTC days; then the
 *     newest of each of the 4 most recent ISO weeks older than that window;
 *     then the newest of each of the 6 most recent calendar months not already
 *     represented. A snapshot in two buckets counts once.
 *  2. **The floor.** The newest snapshot, the second-newest, anything younger
 *     than 48 hours, and anything dated more than 26 hours in the future are
 *     never deleted. The last one is clock skew, not history: a future-dated
 *     file neither counts toward the budget nor gets pruned.
 *  3. **The budget.** If what would remain still exceeds 100 MB, the oldest
 *     kept snapshots are dropped in bucket order — monthly, then weekly, then
 *     daily — stopping at the floor. The budget is a target, not a promise:
 *     when the floor is all that is left, the floor wins and the plan simply
 *     deletes nothing further. That is the honest outcome the design describes
 *     in §3.5.
 *
 * Dates are UTC throughout. Two devices in two timezones share one folder, and
 * a local-time bucket would make "which day is this in" undecidable.
 */

export interface RetentionEntry {
  /** File name. Also the tie-breaker, so ordering never depends on input order. */
  name: string;
  /** When the snapshot claims it was taken (the name's UTC stamp). */
  takenAt: Date | string;
  bytes: number;
}

export interface RetentionOptions {
  /** Days kept, newest per day. Default 7. */
  daily?: number;
  /** ISO weeks kept, newest per week. Default 4. */
  weekly?: number;
  /** Calendar months kept, newest per month. Default 6. */
  monthly?: number;
  /** Total bytes allowed for the kept set. Default 100 MB. */
  budgetBytes?: number;
  /** No snapshot younger than this is ever deleted. Default 48 h. */
  minimumAgeMs?: number;
  /** Names dated further ahead than this are treated as clock skew. Default 26 h. */
  futureToleranceMs?: number;
}

export interface RetentionPlan {
  /** Names to keep, newest first. */
  keep: string[];
  /** Names to delete, oldest first — the order they should be removed in. */
  delete: string[];
  /** Why each deleted name goes. Keyed by name, in delete order. */
  reasonByDelete: Record<string, string>;
}

const MB = 1024 * 1024;
const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

export const DEFAULT_RETENTION: Required<RetentionOptions> = {
  daily: 7,
  weekly: 4,
  monthly: 6,
  budgetBytes: 100 * MB,
  minimumAgeMs: 48 * HOUR_MS,
  futureToleranceMs: 26 * HOUR_MS,
};

/** D7's threshold: above ~8 MB a journal switches from daily to weekly. */
export const DEFAULT_WEEKLY_THRESHOLD_BYTES = 8 * MB;

interface NormalisedEntry {
  name: string;
  time: number;
  bytes: number;
}

type Bucket = "daily" | "weekly" | "monthly";

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function toTime(value: Date | string): number {
  const time = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(time) ? time : Number.NaN;
}

function startOfUtcDay(time: number): number {
  return Math.floor(time / DAY_MS) * DAY_MS;
}

/** `YYYY-MM` in UTC. Lexical order is chronological order. */
function monthKey(time: number): string {
  return new Date(time).toISOString().slice(0, 7);
}

/**
 * ISO-8601 week: Monday-based, week 1 contains 4 January. Returned as a string
 * that sorts chronologically (`2026-49`), because bucket keys are compared, not
 * arithmetic'd.
 */
function isoWeekKey(time: number): string {
  const date = new Date(time);
  const utc = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const weekday = utc.getUTCDay() || 7; // Monday = 1 … Sunday = 7
  utc.setUTCDate(utc.getUTCDate() + 4 - weekday); // the Thursday decides the year
  const isoYear = utc.getUTCFullYear();
  const yearStart = Date.UTC(isoYear, 0, 1);
  const week = Math.ceil(((utc.getTime() - yearStart) / DAY_MS + 1) / 7);
  return `${isoYear}-${String(week).padStart(2, "0")}`;
}

function nonNegativeInteger(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.floor(value));
}

function positiveNumber(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) && value >= 0 ? value : fallback;
}

/** One decimal place, trailing `.0` dropped — the size style the UI uses. */
export function formatMegabytes(bytes: number): string {
  const value = Math.round((bytes / MB) * 10) / 10;
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function retentionReason(daily: number, weekly: number, monthly: number): string {
  return `outside the ${daily}-day, ${weekly}-week and ${monthly}-month retention buckets`;
}

function budgetReason(budgetBytes: number): string {
  return `the folder was over its ${formatMegabytes(budgetBytes)} MB budget; this snapshot was removed oldest first`;
}

/**
 * Plan a prune.
 *
 * `entries` should be snapshots only: files whose names do not match the
 * snapshot pattern are not this module's business and must not be passed (the
 * design keeps them untouched — R4).
 */
export function planRetention(
  entries: readonly RetentionEntry[],
  now: Date | string,
  options: RetentionOptions = {}
): RetentionPlan {
  const daily = nonNegativeInteger(options.daily, DEFAULT_RETENTION.daily);
  const weekly = nonNegativeInteger(options.weekly, DEFAULT_RETENTION.weekly);
  const monthly = nonNegativeInteger(options.monthly, DEFAULT_RETENTION.monthly);
  const budgetBytes = positiveNumber(options.budgetBytes, DEFAULT_RETENTION.budgetBytes);
  const minimumAgeMs = positiveNumber(options.minimumAgeMs, DEFAULT_RETENTION.minimumAgeMs);
  const futureToleranceMs = positiveNumber(options.futureToleranceMs, DEFAULT_RETENTION.futureToleranceMs);

  const nowTime = toTime(now);
  if (Number.isNaN(nowTime)) throw new Error("planRetention needs a valid `now` date");

  // Normalise and order. Newest first; equal timestamps fall back to the name,
  // so two snapshots from the same second still order the same way everywhere.
  const items: NormalisedEntry[] = [];
  for (const entry of entries) {
    if (!entry || typeof entry.name !== "string" || !entry.name) continue;
    const time = toTime(entry.takenAt);
    if (Number.isNaN(time)) continue; // an undateable file is never ours to prune
    const bytes = Number.isFinite(entry.bytes) && entry.bytes > 0 ? entry.bytes : 0;
    items.push({ name: entry.name, time, bytes });
  }
  items.sort((a, b) => b.time - a.time || compareStrings(a.name, b.name));

  const futureCutoff = nowTime + futureToleranceMs;
  const isFuture = (item: NormalisedEntry) => item.time > futureCutoff;
  const isFloor = (item: NormalisedEntry) => !isFuture(item) && nowTime - item.time < minimumAgeMs;

  const keep = new Set<string>();
  const bucketOf = new Map<string, Bucket>();

  // The newest snapshot, whatever its bucket, is never pruned. Future-dated
  // files are protected separately; they are not "the newest good snapshot".
  const newest = items.find((item) => !isFuture(item));
  const secondNewest = items.find((item) => !isFuture(item) && item !== newest);

  const candidates = items.filter((item) => !isFuture(item));

  // ---- 1. Daily: the newest snapshot of each of the last N UTC days ---------
  const todayStart = startOfUtcDay(nowTime);
  for (let offset = 0; offset < daily; offset++) {
    const dayStart = todayStart - offset * DAY_MS;
    const dayEnd = dayStart + DAY_MS;
    const pick = candidates.find((item) => item.time >= dayStart && item.time < dayEnd && !keep.has(item.name));
    if (pick) {
      keep.add(pick.name);
      bucketOf.set(pick.name, "daily");
    }
  }

  // ---- 2. Weekly: newest of each of the N most recent ISO weeks older than
  //         the daily window ---------------------------------------------------
  // A week that overlaps the daily window is not "older" than it: the acceptance
  // matrix requires ten consecutive days to yield 7 dailies and 3 deletions
  // (R1), so the week holding the window's first day is left to the daily
  // bucket in its entirety.
  const dailyWindowStart = todayStart - Math.max(0, daily - 1) * DAY_MS;
  const dailyWeekKey = isoWeekKey(dailyWindowStart);
  const weeks = new Map<string, NormalisedEntry[]>();
  for (const item of candidates) {
    if (keep.has(item.name)) continue;
    const key = isoWeekKey(item.time);
    if (key >= dailyWeekKey) continue;
    const group = weeks.get(key);
    if (group) group.push(item);
    else weeks.set(key, [item]);
  }
  const weekKeys = [...weeks.keys()].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
  for (const key of weekKeys.slice(0, weekly)) {
    const pick = weeks.get(key)![0]; // candidates are newest-first
    keep.add(pick.name);
    bucketOf.set(pick.name, "weekly");
  }

  // ---- 3. Monthly: newest of each of the N most recent calendar months not
  //         already represented by a kept snapshot -----------------------------
  const keptMonths = new Set<string>();
  for (const item of items) {
    if (keep.has(item.name)) keptMonths.add(monthKey(item.time));
  }
  const months = new Map<string, NormalisedEntry[]>();
  for (const item of candidates) {
    if (keep.has(item.name)) continue;
    const key = monthKey(item.time);
    if (keptMonths.has(key)) continue;
    const group = months.get(key);
    if (group) group.push(item);
    else months.set(key, [item]);
  }
  const monthKeys = [...months.keys()].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
  for (const key of monthKeys.slice(0, monthly)) {
    const pick = months.get(key)![0];
    keep.add(pick.name);
    bucketOf.set(pick.name, "monthly");
  }

  // ---- The floor: these names cannot leave, whatever the budget says --------
  const protectedNames = new Set<string>();
  if (newest) protectedNames.add(newest.name);
  if (secondNewest) protectedNames.add(secondNewest.name);
  for (const item of items) {
    if (isFuture(item) || isFloor(item)) {
      keep.add(item.name);
      protectedNames.add(item.name);
    }
  }

  // ---- 4. Budget: drop the oldest kept snapshots until the kept set fits ----
  let keptBytes = 0;
  for (const item of items) {
    // A future-dated file is clock skew, not history: it never counts toward
    // the budget, so it can neither cause nor absorb a prune.
    if (keep.has(item.name) && !isFuture(item)) keptBytes += item.bytes;
  }

  const budgetRemoved = new Set<string>();
  if (keptBytes > budgetBytes) {
    const order: NormalisedEntry[] = [];
    for (const bucket of ["monthly", "weekly", "daily"] as const) {
      const group = items
        .filter((item) => keep.has(item.name) && bucketOf.get(item.name) === bucket && !protectedNames.has(item.name))
        .sort((a, b) => a.time - b.time || compareStrings(a.name, b.name)); // oldest first
      order.push(...group);
    }
    for (const item of order) {
      if (keptBytes <= budgetBytes) break;
      keep.delete(item.name);
      budgetRemoved.add(item.name);
      keptBytes -= item.bytes;
    }
  }

  // ---- Assemble the plan ---------------------------------------------------
  const kept = items.filter((item) => keep.has(item.name)); // still newest-first
  const gone = items.filter((item) => !keep.has(item.name)).sort(
    (a, b) => a.time - b.time || compareStrings(a.name, b.name) // oldest first
  );

  const reasonByDelete: Record<string, string> = {};
  for (const item of gone) {
    reasonByDelete[item.name] = budgetRemoved.has(item.name)
      ? budgetReason(budgetBytes)
      : retentionReason(daily, weekly, monthly);
  }

  return {
    keep: kept.map((item) => item.name),
    delete: gone.map((item) => item.name),
    reasonByDelete,
  };
}

export interface CadenceDecision {
  cadence: "daily" | "weekly";
  /** The sentence Settings shows, so the wording lives in one place. */
  sentence: string;
  thresholdBytes: number;
  totalBytes: number;
}

export interface CadenceOptions {
  /** Journal (snapshot) size at which daily copies become weekly. Default 8 MB. */
  thresholdBytes?: number;
}

/**
 * D7: a large journal drops to weekly rather than silently writing hundreds of
 * megabytes into the user's sync folder. `totalBytes` is the journal's size —
 * what one copy costs.
 */
export function cadenceFor(totalBytes: number, options: CadenceOptions = {}): CadenceDecision {
  if (!Number.isFinite(totalBytes) || totalBytes < 0) {
    throw new Error("cadenceFor needs a non-negative byte count");
  }
  const thresholdBytes = positiveNumber(options.thresholdBytes, DEFAULT_WEEKLY_THRESHOLD_BYTES);
  const size = `${formatMegabytes(totalBytes)} MB`;
  const week = Math.round((totalBytes * 7) / MB);
  const weekly = totalBytes >= thresholdBytes;

  return {
    cadence: weekly ? "weekly" : "daily",
    sentence: weekly
      ? `Your journal is large (${size}). A copy costs ${size}, so a week of daily copies would be ~${week} MB; automatic snapshots now run weekly. [Export a copy] is the cheaper way to keep a portable one.`
      : `Your journal is ${size}. A copy costs ${size}, so a week of daily copies stays around ${week} MB; automatic snapshots run daily.`,
    thresholdBytes,
    totalBytes,
  };
}
