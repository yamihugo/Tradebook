import type { TradebookSettings } from "../main";
import { normaliseRoot } from "./backupRestore";
import { collectJournal } from "./backupCollector";
import type { JournalCollection, UnreadableNote } from "./backupCollector";
import { cadenceFor, planRetention } from "./backupRetention";
import type { RetentionEntry, RetentionOptions } from "./backupRetention";
import { buildSnapshot, crc32, verifySnapshotFile, writeSnapshot } from "./snapshots";
import type {
  SnapshotNote,
  SnapshotStorage,
  SnapshotTrigger,
  TradebookSnapshot,
  SnapshotWriteResult,
} from "./snapshots";

/**
 * One backup run, end to end: collect, refuse to record an empty read, write and
 * verify, prune what the plan says, and report one sentence.
 *
 * The four earlier modules each own one rule; this one owns the order they run
 * in, and the order is the safety property:
 *
 *  1. **Read the journal first, write nothing yet.** An empty read aborts here
 *     (decision D3) — before any file is created, so the folder is byte-identical
 *     afterwards. So does a note whose read failed (design I5): a copy that is
 *     quietly missing a note is the failure the whole rebuild exists to stop.
 *  2. **Compare with the newest verified snapshot before writing** (D2). The
 *     comparison is content, not time: sorted `path + crc32(content)` plus a
 *     canonical form of the settings plus the print paths. Timestamps are
 *     deliberately outside it, so a run that finds no change writes nothing at
 *     all — no duplicate, and no file whose only difference is its name.
 *  3. **Write through `writeSnapshot`, which verifies at the temp name and again
 *     at the final one.** If either check fails it throws and removes what it
 *     wrote. This module catches that, prunes nothing, and reports `failed`:
 *     nothing may be deleted when the new copy did not land (I2).
 *  4. **Prune only after a verified write, and only from the plan.** Each file
 *     the plan would delete is verified first; one that does not verify is left
 *     in place and named, because deleting evidence is not rotation.
 *
 * The rule for "nothing changed", stated once: *a daily run writes only when the
 * newest snapshot that verifies does not already contain the same note paths,
 * the same content CRC for every note, the same settings and the same print
 * paths.* A `manual` or `first-run` snapshot always writes, because those are
 * explicit requests rather than the hourly check.
 *
 * Not this module's job, on purpose: the hourly timer, the at-most-one-per-UTC-
 * day throttle, and the UI. It takes a `now` and does what it is told, so it can
 * be called twice in a test without waiting an hour. It is framework-free — the
 * adapter is the six calls below, which `DataAdapter` satisfies — so it runs in
 * the existing node harness instead of a vault.
 */

export type SnapshotRunStatus = "written" | "aborted" | "failed";

export type SnapshotRunReason =
  | "empty-read"
  | "note-unreadable"
  | "note-undownloaded"
  | "folder-unreadable"
  | "journal-unreadable"
  | "write-failed";

/** The folder calls this module needs. `DataAdapter` satisfies all of them. */
export interface SnapshotFolderStorage extends SnapshotStorage {
  /** Full paths of the files directly inside `folder`. */
  list(folder: string): Promise<{ files: readonly string[] }>;
  stat(path: string): Promise<{ size: number } | null>;
}

export interface SnapshotRunOptions {
  /** Default `daily`. `manual` and `first-run` bypass the "nothing changed" check. */
  trigger?: SnapshotTrigger;
  /** Paths the notes expect (design §3.1). Caller resolves them; no bytes here. */
  prints?: readonly string[];
  /** Name of the vault, for the file's `vault` field. Diagnostic only. */
  vault?: string;
  /** Retention buckets and budget. Defaults come from `backupRetention`. */
  retention?: RetentionOptions;
  /** D7: above this size the report says weekly. Default 8 MB. */
  cadenceThresholdBytes?: number;
}

export interface SnapshotRunDeps {
  adapter: SnapshotFolderStorage;
  /** `<root>/_tradebook/backups`, vault-relative. */
  folder: string;
  /** Journal root at the time of writing. */
  root: string;
  listNotes: () => readonly string[] | Promise<readonly string[]>;
  readNote: (path: string) => string | Promise<string>;
  isOpenInEditor?: (path: string) => boolean;
  settings: TradebookSettings;
  /** `manifest.version` — recorded in the file, never read from settings. */
  manifestVersion: string;
  /** Four lowercase hex characters. */
  device: string;
  now: Date | string | (() => Date | string);
  options?: SnapshotRunOptions;
}

/** A note of this run that was left out of the copy. */
export interface RunSkips {
  /** Open in a markdown editor; skipped on purpose, and the run continues. */
  openInEditor: string[];
  /** A sync placeholder the client has not fetched. Blocks the run. */
  undownloaded: string[];
  /** A read that failed for any other reason. Blocks the run. */
  unreadable: UnreadableNote[];
}

export interface SnapshotSummary {
  name: string;
  /** Vault-relative path, for `open` and for the details view. */
  path: string;
  /** ISO 8601, UTC. */
  takenAt: string;
  /** UTF-8 bytes on disk. */
  bytes: number;
  notes: number;
}

export interface SnapshotRunReport {
  /**
   * `written` means the folder now holds this exact journal: either this run
   * created the file (`unchanged: false`) or the newest verified snapshot
   * already held it (`unchanged: true`). `aborted` means a read refused the
   * run; `failed` means the copy could not be saved. Both write nothing.
   */
  status: SnapshotRunStatus;
  /** Present when `status === "written"`. */
  snapshot?: SnapshotSummary;
  /** True when no file was created because the newest snapshot already matched. */
  unchanged?: boolean;
  reason?: SnapshotRunReason;
  /** The notes an abort or a failure named. */
  paths?: string[];
  /** Snapshot names removed by this run, oldest first. */
  deleted: string[];
  /** Snapshot files still in the folder afterwards. */
  kept: number;
  skipped: RunSkips;
  warnings: string[];
  cadence: "daily" | "weekly";
  cadenceSentence: string;
  /** Raw failure text, for "Show details" — never the status line. */
  detail?: string;
}

// ---------------------------------------------------------------------------
// Naming and folder reading
// ---------------------------------------------------------------------------

/** `tradebook-snapshot-2026-12-01-091402Z-a1b2.json` and its `-2` variant. */
const SNAPSHOT_FILE = /^tradebook-snapshot-(\d{4})-(\d{2})-(\d{2})-(\d{6})Z-[0-9a-f]{4}(?:-\d+)?\.json$/;

/** The UTC instant in a snapshot name, or null when the name is not ours. */
export function parseSnapshotName(name: string): Date | null {
  const match = SNAPSHOT_FILE.exec(name);
  if (!match) return null;
  const [, year, month, day, time] = match;
  const at = Date.UTC(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(time.slice(0, 2)),
    Number(time.slice(2, 4)),
    Number(time.slice(4, 6))
  );
  const date = new Date(at);
  return Number.isNaN(date.getTime()) ? null : date;
}

interface FolderSnapshot {
  name: string;
  path: string;
  takenAt: Date;
  bytes: number;
}

interface FolderListing {
  /** Newest first; only files whose names are ours. */
  snapshots: FolderSnapshot[];
  /** Names that are neither snapshots nor in-flight temps (R4: never touched). */
  others: string[];
  /** Our own pre-restore records, newest first. Ours, so never "left alone". */
  manifests: Array<{ name: string; path: string }>;
}

/** The name `applyRestore` gives its own undo record. */
const PRE_RESTORE_PREFIX = "pre-restore-";

/** How many undo records to keep. Only the newest is offered in the screen. */
const MANIFESTS_KEPT = 5;

function baseName(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash === -1 ? path : path.slice(slash + 1);
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Read the folder without trusting it: an entry we cannot date is not a
 * snapshot, and a stat that fails is reported as zero bytes rather than guessed.
 */
async function listFolder(adapter: SnapshotFolderStorage, folder: string): Promise<FolderListing> {
  const listing = await adapter.list(folder);
  const files = Array.isArray(listing?.files) ? listing.files : [];
  const snapshots: FolderSnapshot[] = [];
  const others: string[] = [];
  const manifests: Array<{ name: string; path: string }> = [];

  for (const entry of files) {
    if (typeof entry !== "string" || !entry) continue;
    const name = baseName(entry);
    // A `.part` is an in-flight temp, not a file a user would see as a snapshot.
    if (name.endsWith(".part")) continue;
    // A pre-restore record is written by this plugin (by a restore). Counting it
    // as a foreign file told the trader "1 other file was left alone (not written
    // by this version)" about our own file, and left it in their sync folder for
    // ever.
    if (name.startsWith(PRE_RESTORE_PREFIX) && name.endsWith(".json")) {
      manifests.push({ name, path: entry });
      continue;
    }
    const takenAt = parseSnapshotName(name);
    if (!takenAt) {
      others.push(name);
      continue;
    }
    let bytes = 0;
    try {
      const stat = await adapter.stat(entry);
      if (stat && Number.isFinite(stat.size) && stat.size > 0) bytes = stat.size;
    } catch {
      bytes = 0;
    }
    snapshots.push({ name, path: entry, takenAt, bytes });
  }

  // Newest first. The name breaks a tie so "-2.json" (a second snapshot in the
  // same second) sorts after the first, and so two callers see one order.
  snapshots.sort((a, b) => b.takenAt.getTime() - a.takenAt.getTime() || compareStrings(b.name, a.name));
  // Newest first by name: the stamp is fixed-width and sorts as text.
  manifests.sort((a, b) => compareStrings(b.name, a.name));
  return { snapshots, others, manifests };
}

// ---------------------------------------------------------------------------
// The "nothing changed" rule (D2)
// ---------------------------------------------------------------------------

/**
 * A stable string for any settings tree: object keys sorted at every level, so
 * a settings object that came back from `JSON.parse` in a different key order
 * still produces the same bytes. `JSON.stringify` alone does not promise that.
 */
function canonicalJson(value: unknown): string | undefined {
  if (value === undefined || typeof value === "function" || typeof value === "symbol") return undefined;
  if (value === null || typeof value === "number" || typeof value === "boolean" || typeof value === "string") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item) ?? "null").join(",")}]`;
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const parts: string[] = [];
    for (const key of Object.keys(record).sort(compareStrings)) {
      const encoded = canonicalJson(record[key]);
      if (encoded === undefined) continue;
      parts.push(`${JSON.stringify(key)}:${encoded}`);
    }
    return `{${parts.join(",")}}`;
  }
  return undefined;
}

/**
 * What a snapshot "says" about the journal, independent of when it was taken.
 *
 * Two runs that produce the same fingerprint have the same note paths, the same
 * content in every note (by CRC32, which survives an edit that keeps the length
 * — research §4.2c), the same settings and the same print list. That is the
 * comparison `runSnapshot` makes; `takenAt`, `device` and `trigger` are not part
 * of it because they differ on every run without saying anything about content.
 */
/**
 * The bookkeeping fields that every run rewrites.
 *
 * They live inside `settings`, so a plain comparison of two settings objects says
 * "different" after every run — which made the "nothing changed, no new copy" rule
 * unreachable in the app (it only passed in a test that reused one object). What a
 * snapshot is FOR is the journal and the trader's settings; when this ran is not a
 * change.
 */
const BOOKKEEPING_SETTINGS = new Set([
  "lastSnapshotAt",
  "lastSnapshotSummary",
  "lastSnapshotWarnings",
  "snapshotCadence",
]);

export function stableSettings(settings: unknown): unknown {
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) return settings ?? null;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(settings as Record<string, unknown>)) {
    if (!BOOKKEEPING_SETTINGS.has(key)) out[key] = value;
  }
  return out;
}

export function journalFingerprint(
  notes: readonly SnapshotNote[],
  settings: unknown,
  prints: readonly string[] = []
): string {
  const tokens = [...notes]
    .sort((a, b) => compareStrings(a.path, b.path))
    .map((note) => `${note.path}\u0000${crc32(note.content)}`);
  const printList = [...new Set(prints)].sort(compareStrings).join("\n");
  return crc32(
    `${tokens.join("\n")}\n--settings--\n${canonicalJson(stableSettings(settings)) ?? ""}\n--prints--\n${printList}`
  );
}

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------

function messageOf(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === "string" && error) return error;
  if (error && typeof error === "object" && "message" in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message) return message;
  }
  return "no reason given";
}

function resolveNow(now: SnapshotRunDeps["now"]): Date {
  const value = typeof now === "function" ? now() : now;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error("runSnapshot needs a valid `now` date");
  return date;
}

function cadenceOf(bytes: number, options: SnapshotRunOptions): { cadence: "daily" | "weekly"; cadenceSentence: string } {
  const decision = cadenceFor(
    Number.isFinite(bytes) && bytes > 0 ? bytes : 0,
    options.cadenceThresholdBytes !== undefined ? { thresholdBytes: options.cadenceThresholdBytes } : {}
  );
  return { cadence: decision.cadence, cadenceSentence: decision.sentence };
}

function notesWording(count: number): string {
  return `${count} note${count === 1 ? "" : "s"}`;
}

function nameList(paths: readonly string[]): string {
  if (paths.length <= 3) return paths.join(", ");
  return `${paths.slice(0, 3).join(", ")} and ${paths.length - 3} more`;
}

function openNoteWarning(paths: readonly string[]): string {
  const verb = paths.length === 1 ? "was" : "were";
  return `${notesWording(paths.length)} ${verb} open in an editor and left out of the copy: ${nameList(paths)}.`;
}

function otherFilesWarning(names: readonly string[]): string {
  const verb = names.length === 1 ? "was" : "were";
  return `${names.length} other file${names.length === 1 ? "" : "s"} in the backup folder ${verb} left alone (not written by this version).`;
}

/** A one-sentence reason for a failed write, in the words a trader uses. */
function plainFailure(detail: string): string {
  if (/disk full|ENOSPC|no space|quota/i.test(detail)) return " the disk is full";
  if (/permission|EACCES|EPERM|read-only/i.test(detail)) return " the backup folder cannot be written to";
  return "";
}

export interface DescribeOptions {
  /**
   * IANA zone for the time in the sentence. Defaults to the host's local zone
   * (what Settings should show); tests pin `UTC` so they do not depend on where
   * they run.
   */
  timeZone?: string;
}

function clockOf(iso: string, timeZone: string | undefined): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  try {
    return new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone,
    }).format(date);
  } catch {
    return date.toISOString().slice(11, 16);
  }
}

function dayOf(iso: string, timeZone: string | undefined): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  try {
    return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

function humanBytes(bytes: number): string {
  const value = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  if (value < 1024) return `${value} bytes`;
  const kb = value / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

/**
 * The one line Settings shows. Plain language, no checksum talk: the reader is
 * a trader deciding whether their journal is safe, not an engineer reading logs.
 */
export function describeLastRun(report: SnapshotRunReport, options: DescribeOptions = {}): string {
  const zone = options.timeZone;

  if (report.status === "aborted") {
    const paths = report.paths ?? [];
    const first = paths[0];
    switch (report.reason) {
      case "empty-read":
        return paths.length === 1
          ? `Snapshot paused: ${first} came back empty when it was read — nothing was written, and your previous snapshot is intact.`
          : `Snapshot paused: ${notesWording(paths.length)} came back empty when they were read — nothing was written, and your previous snapshot is intact.`;
      case "note-unreadable": {
        const reason = report.skipped.unreadable.find((entry) => entry.path === first)?.reason;
        const subject = paths.length === 1 ? first : `${notesWording(paths.length)} (${first} and others)`;
        return `Snapshot paused: ${subject} could not be read${reason ? ` (${reason})` : ""} — nothing was written, and your previous snapshot is intact.`;
      }
      case "note-undownloaded":
        return `Snapshot paused: ${paths.length === 1 ? first : notesWording(paths.length)} ` +
          `${paths.length === 1 ? "has" : "have"} not been downloaded from your sync yet — nothing was written, and your previous snapshot is intact.`;
      default:
        return "Snapshot paused: the journal could not be read — nothing was written, and your previous snapshot is intact.";
    }
  }

  if (report.status === "failed") {
    if (report.reason === "folder-unreadable") {
      return "Snapshot failed: the backup folder could not be read — nothing was written, and every earlier snapshot is intact.";
    }
    if (report.reason === "journal-unreadable") {
      return "Snapshot failed: the journal could not be read — nothing was written, and your previous snapshot is intact.";
    }
    return `Snapshot failed: the snapshot could not be saved${plainFailure(report.detail ?? "")} — nothing was deleted, and your previous snapshot is intact.`;
  }

  if (!report.snapshot) return "Snapshot saved.";

  const time = clockOf(report.snapshot.takenAt, zone);
  if (report.unchanged) {
    return (
      `Nothing has changed since the snapshot at ${time} on ${dayOf(report.snapshot.takenAt, zone)} — ` +
      "no new copy was written."
    );
  }
  return `Snapshot saved: ${notesWording(report.snapshot.notes)}, ${humanBytes(report.snapshot.bytes)}, ${time}`;
}

// ---------------------------------------------------------------------------
// The once-a-day rule
// ---------------------------------------------------------------------------

/** The UTC calendar day an instant belongs to: `2026-12-01`. */
function utcDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * Whether the scheduled (or, always, an explicit) run should happen.
 *
 * Days are UTC days, because the folder is shared by devices in different
 * timezones: two devices in two zones must agree on when "today" is, or both
 * would write a snapshot for one of their days and neither for another. A run
 * at 23:59 and one at 00:01 are on different days, so both happen; 00:01 and
 * 23:59 of one day are the same day, so only the first does.
 *
 * A clock that has gone backwards is not a reason to run again: a `lastRunIso`
 * that lands after `now` means this device has already taken its snapshot on
 * (or after) the day `now` belongs to, so running would write a second one for
 * a day that was covered. The run waits for the day to move forward again.
 *
 * `manual` always runs: it is a person asking, not the calendar.
 */
export function shouldRunSnapshot(
  lastRunIso: string | null | undefined,
  nowIso: Date | string,
  trigger: "daily" | "manual",
  /**
   * How often the scheduled run is meant to happen. The engine says "weekly" for a
   * big journal to keep the files small; if the label says weekly and the code
   * still runs daily, the label is a lie with a friendly font.
   */
  cadence: "daily" | "weekly" = "daily"
): boolean {
  if (trigger === "manual") return true;

  const now = nowIso instanceof Date ? nowIso : new Date(nowIso);
  if (Number.isNaN(now.getTime())) return false;

  // No stamp, or one we cannot read: this is the first run on this device.
  const last = typeof lastRunIso === "string" && lastRunIso ? new Date(lastRunIso) : null;
  if (!last || Number.isNaN(last.getTime())) return true;

  // Whole days apart, counted on the date itself so a run at 23:59 and one at
  // 00:01 are one day apart, not zero.
  const days = Math.round(
    (Date.parse(`${utcDay(now)}T00:00:00Z`) - Date.parse(`${utcDay(last)}T00:00:00Z`)) / 86_400_000
  );
  return cadence === "weekly" ? days >= 7 : days > 0;
}

// ---------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------

export async function runSnapshot(deps: SnapshotRunDeps): Promise<SnapshotRunReport> {
  const options = deps.options ?? {};
  const trigger: SnapshotTrigger = options.trigger ?? "daily";
  const at = resolveNow(deps.now);
  // One settings object for the file, the collector and the fingerprint: the
  // effective root is `root`, so a snapshot never records `tradesFolder: ""`
  // beside a `root` that says otherwise.
  const root = normaliseRoot(deps.root || deps.settings.tradesFolder);
  const settings = { ...deps.settings, tradesFolder: root };
  const prints = [...new Set(options.prints ?? [])].sort(compareStrings);

  let listing: FolderListing;
  try {
    listing = await listFolder(deps.adapter, deps.folder);
  } catch (error) {
    return {
      status: "failed",
      reason: "folder-unreadable",
      deleted: [],
      kept: 0,
      skipped: { openInEditor: [], undownloaded: [], unreadable: [] },
      warnings: [`The backup folder could not be listed: ${messageOf(error)}`],
      ...cadenceOf(0, options),
      detail: messageOf(error),
    };
  }

  let collection: JournalCollection;
  try {
    collection = await collectJournal({
      source: {
        list: () => deps.listNotes(),
        read: (path) => deps.readNote(path),
        isOpenInEditor: deps.isOpenInEditor,
      },
      settings,
    });
  } catch (error) {
    // Reading the journal happens before any write, so nothing here needs
    // cleanup — the folder has not been touched.
    return {
      status: "failed",
      reason: "journal-unreadable",
      deleted: [],
      kept: listing.snapshots.length,
      skipped: { openInEditor: [], undownloaded: [], unreadable: [] },
      warnings: [`The journal could not be read: ${messageOf(error)}`],
      ...cadenceOf(listing.snapshots[0]?.bytes ?? 0, options),
      detail: messageOf(error),
    };
  }

  const skipped: RunSkips = {
    openInEditor: [...collection.openInEditor],
    undownloaded: [...collection.undownloaded],
    unreadable: collection.unreadable.map((entry) => ({ ...entry })),
  };
  const warnings: string[] = [];
  if (skipped.openInEditor.length) warnings.push(openNoteWarning(skipped.openInEditor));
  if (listing.others.length) warnings.push(otherFilesWarning(listing.others));

  // ---- D3: an empty read is a storage state, not an empty note --------------
  if (collection.emptyReads.length) {
    return {
      status: "aborted",
      reason: "empty-read",
      paths: [...collection.emptyReads],
      deleted: [],
      kept: listing.snapshots.length,
      skipped,
      warnings,
      ...cadenceOf(listing.snapshots[0]?.bytes ?? 0, options),
    };
  }

  // ---- I5: a note that could not be read blocks the copy --------------------
  if (skipped.unreadable.length || skipped.undownloaded.length) {
    const blocked = skipped.unreadable.length > 0;
    const paths = blocked ? skipped.unreadable.map((entry) => entry.path) : [...skipped.undownloaded];
    return {
      status: "aborted",
      reason: blocked ? "note-unreadable" : "note-undownloaded",
      paths,
      deleted: [],
      kept: listing.snapshots.length,
      skipped,
      warnings,
      ...cadenceOf(listing.snapshots[0]?.bytes ?? 0, options),
    };
  }

  // ---- D2: find the newest copy that verifies --------------------------------
  let newest: { summary: SnapshotSummary; snapshot: TradebookSnapshot; bytes: number } | undefined;
  let newestProblem: string | undefined;
  for (const [index, file] of listing.snapshots.entries()) {
    const check = await verifySnapshotFile(deps.adapter, file.path);
    if (check.ok && check.snapshot) {
      newest = {
        summary: {
          name: file.name,
          path: file.path,
          takenAt: typeof check.snapshot.takenAt === "string" ? check.snapshot.takenAt : file.takenAt.toISOString(),
          bytes: check.bytes ?? file.bytes,
          notes: Array.isArray(check.snapshot.notes) ? check.snapshot.notes.length : 0,
        },
        snapshot: check.snapshot,
        bytes: check.bytes ?? file.bytes,
      };
      break;
    }
    if (index === 0) newestProblem = check.problem ?? "it does not verify";
  }
  if (newestProblem && listing.snapshots.length) {
    warnings.push(
      `The newest snapshot (${listing.snapshots[0].name}) does not verify (${newestProblem}); it was left in place.`
    );
  }

  // ---- The "nothing changed" rule -------------------------------------------
  // Only the hourly/daily check may skip a write. `manual` and `first-run` are
  // explicit requests: they always produce a file, even with identical content.
  if (trigger === "daily" && newest) {
    const previous = journalFingerprint(newest.snapshot.notes ?? [], newest.snapshot.settings, newest.snapshot.prints ?? []);
    const current = journalFingerprint(collection.notes, settings, prints);
    if (previous === current) {
      return {
        status: "written",
        unchanged: true,
        snapshot: newest.summary,
        deleted: [],
        kept: listing.snapshots.length,
        skipped,
        warnings,
        ...cadenceOf(newest.bytes, options),
      };
    }
  }

  // ---- Write, and let the writer prove it ----------------------------------
  let built: TradebookSnapshot;
  let written: SnapshotWriteResult;
  try {
    built = buildSnapshot({
      settings,
      notes: collection.notes,
      prints,
      takenAt: at,
      pluginVersion: deps.manifestVersion,
      device: deps.device,
      vault: options.vault ?? "",
      root,
      trigger,
    });
    written = await writeSnapshot(deps.adapter, deps.folder, built);
  } catch (error) {
    // `writeSnapshot` removes its temp and, if it had renamed, the file at the
    // final name. Nothing has been pruned and nothing else was touched.
    const detail = messageOf(error);
    return {
      status: "failed",
      reason: "write-failed",
      deleted: [],
      kept: listing.snapshots.length,
      skipped,
      warnings: [...warnings, `The snapshot was not saved: ${detail}.`],
      ...cadenceOf(newest?.bytes ?? 0, options),
      detail,
    };
  }

  // ---- Prune, only from the plan, only files that verify --------------------
  const deleted: string[] = [];
  let after: FolderListing;
  try {
    after = await listFolder(deps.adapter, deps.folder);
  } catch (error) {
    return {
      status: "written",
      unchanged: false,
      snapshot: {
        name: written.name,
        path: written.path,
        takenAt: built.takenAt,
        bytes: written.bytes,
        notes: built.notes.length,
      },
      deleted,
      kept: listing.snapshots.length + 1,
      skipped,
      warnings: [...warnings, `The snapshot was saved, but the folder could not be read for clean-up: ${messageOf(error)}.`],
      ...cadenceOf(written.bytes, options),
    };
  }

  // ---- Our own undo records: keep the newest few, say nothing --------------
  // They are ours, so they are not "left alone", and they are not forever: each
  // one holds the whole settings object and every note's path.
  for (const old of after.manifests.slice(MANIFESTS_KEPT)) {
    try {
      await deps.adapter.remove(old.path);
    } catch (error) {
      console.error(`[tradebook] could not remove an old pre-restore record (${old.name})`, error);
    }
  }

  const entries: RetentionEntry[] = after.snapshots.map((file) => ({
    name: file.name,
    takenAt: file.takenAt,
    bytes: file.bytes,
  }));
  const plan = planRetention(entries, at, options.retention ?? {});
  const pathByName = new Map(after.snapshots.map((file) => [file.name, file.path]));

  for (const name of plan.delete) {
    // Never the copy this run just wrote, whatever the plan says.
    if (name === written.name) continue;
    const path = pathByName.get(name);
    if (!path) continue;

    // A file that fails verification is evidence, not garbage. Leave it, name it.
    const check = await verifySnapshotFile(deps.adapter, path);
    if (!check.ok) {
      warnings.push(`${name} was left in place: it does not verify (${check.problem ?? "unknown reason"}).`);
      continue;
    }
    try {
      await deps.adapter.remove(path);
      deleted.push(name);
    } catch (error) {
      warnings.push(`${name} could not be removed (${messageOf(error)}); it was left in place.`);
    }
  }

  return {
    status: "written",
    unchanged: false,
    snapshot: {
      name: written.name,
      path: written.path,
      takenAt: built.takenAt,
      bytes: written.bytes,
      notes: built.notes.length,
    },
    deleted,
    kept: after.snapshots.length - deleted.length,
    skipped,
    warnings,
    ...cadenceOf(written.bytes, options),
  };
}
