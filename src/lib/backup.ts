import type { TradebookSettings } from "../main";

/**
 * The backup format. One file that puts a journal back the way it was: every
 * setting, every account, and the trade notes themselves. It is deliberately a
 * plain JSON object with a `kind` marker — a reader can tell at a glance whether
 * a file is ours, and a future version can migrate instead of guessing.
 *
 * Prints are images in the vault, not data we own: the backup lists the trade
 * notes and says so in the UI. For a byte-for-byte copy of everything including
 * screenshots, copy the vault folder (that is what the tutorial tells people).
 */
export const BACKUP_KIND = "tradebook-backup";
export const BACKUP_VERSION = 1;

export interface BackupNote {
  /** Path relative to the vault, exactly as the note lives today. */
  path: string;
  content: string;
}

export interface BackupPayload {
  kind: typeof BACKUP_KIND;
  version: number;
  exportedAt: string;
  pluginVersion: string;
  settings: TradebookSettings;
  notes: BackupNote[];
  counts: {
    accounts: number;
    archived: number;
    trades: number;
    payouts: number;
    deposits: number;
  };
}

export interface BackupSummary {
  ok: boolean;
  error?: string;
  payload?: BackupPayload;
  exportedAt?: string;
  version?: number;
  pluginVersion?: string;
  accounts?: number;
  archived?: number;
  trades?: number;
  payouts?: number;
  deposits?: number;
}

/** How many exports retention keeps unless a caller says otherwise. */
export const BACKUP_RETENTION_DEFAULT = 7;

/** `YYYY-MM-DD`, in the user's own timezone — the day a backup was taken. */
function backupDateStamp(when: Date): string {
  return `${when.getFullYear()}-${String(when.getMonth() + 1).padStart(2, "0")}-${String(when.getDate()).padStart(2, "0")}`;
}

/** The default file name: the journal's own name plus the day it was taken. */
export function backupFilename(when = new Date()): string {
  return `tradebook-backup-${backupDateStamp(when)}.json`;
}

/** `HHMMSS`, in the user's own timezone — the clock time a backup was taken. */
export function backupTimeSuffix(when: Date): string {
  return `${String(when.getHours()).padStart(2, "0")}${String(when.getMinutes()).padStart(2, "0")}${String(when.getSeconds()).padStart(2, "0")}`;
}

/**
 * Names to try, in order, for a backup taken at `when`. The first export of a
 * day keeps the plain dated name; every later export on that day carries the
 * clock time, and any further ones a counter, so no export can replace another.
 * The generator is bounded so a full folder fails loudly instead of spinning.
 */
export function* backupNameCandidates(when: Date, limit = 100): Generator<string> {
  yield backupFilename(when);
  const stem = `tradebook-backup-${backupDateStamp(when)}-${backupTimeSuffix(when)}`;
  yield `${stem}.json`;
  for (let n = 2; n < limit; n++) yield `${stem}-${n}.json`;
}

/**
 * Files this plugin wrote and may therefore rotate. A name the user marked
 * `manual` (the word as a dash/dot/underscore segment, e.g.
 * `tradebook-backup-2026-12-01-manual.json`) is ours but is never pruned: the
 * mark is how a person says "keep this one". Anything else in the folder is
 * left alone entirely.
 */
const BACKUP_NAME = /^tradebook-backup-(\d{4})-(\d{2})-(\d{2})(?:-(\d{6}))?(?:-manual)?(?:-(\d+))?\.json$/;

/** True when a backup name carries the user's "keep this one" mark. */
export function isManualBackup(name: string): boolean {
  const stem = name.replace(/\.json$/i, "");
  return /(?:^|[-_.])manual(?:[-_.]|$)/i.test(stem);
}

/**
 * A sortable key for one of our backup names, oldest first, or `null` when the
 * file is not ours. Derived from the name alone: the vault adapter's listing
 * gives no mtime, and a name is what survives a copy between machines. The
 * plain dated name sorts before that day's timed exports (`000000` reads as
 * midnight), and the counter orders exports that share a second.
 */
export function backupSortKey(name: string): number | null {
  const m = BACKUP_NAME.exec(name);
  if (!m) return null;
  const day = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86_400_000;
  const time = m[4] ? Number(m[4]) : 0;
  const counter = m[5] ? Number(m[5]) : 0;
  return day * 1_000_000_000 + time * 1_000 + counter;
}

/** The newest key already used by one of our backups on `when`'s own day. */
function newestKeyThatDay(when: Date, names: string[]): number {
  const prefix = `tradebook-backup-${backupDateStamp(when)}`;
  let newest = -Infinity;
  for (const name of names) {
    if (!name.startsWith(prefix)) continue;
    const next = name.charAt(prefix.length);
    if (next !== "-" && next !== ".") continue;
    const key = backupSortKey(name);
    if (key !== null && key > newest) newest = key;
  }
  return newest;
}

/**
 * Names that continue the series of the newest backup already on `when`'s day.
 * The wall clock is not the only source of a name. It can read at or before a
 * backup already on disk: DST fall-back repeats an hour, an NTP step moves the
 * clock backwards, a timezone change shifts local time earlier, or a manual
 * keep carries a late time segment. Then every clock-derived candidate sorts at
 * or before the newest file, so `chooseBackupName` would return `null` and the
 * export would be refused — a second same-day export that never lands. Picking
 * the newest name's own second and continuing its counter gives this export a
 * fresh name that still sorts after everything already there, so the monotonic
 * rule holds and retention cannot prune the file the moment it is written.
 */
function* continueBackupNameCandidates(when: Date, newestKey: number, limit = 100): Generator<string> {
  if (!Number.isFinite(newestKey)) return;
  const rest = newestKey - Math.floor(newestKey / 1_000_000_000) * 1_000_000_000;
  const time = Math.floor(rest / 1_000);
  const counter = rest % 1_000;
  const stem = `tradebook-backup-${backupDateStamp(when)}-${String(time).padStart(6, "0")}`;
  for (let n = counter + 1; n <= counter + limit; n++) yield `${stem}-${n}.json`;
}

/**
 * The name this export should take, or `null` when every candidate is taken.
 * A name that sorts at or before the newest backup already on that day is never
 * reused: without that rule, retention deleting the plain dated file would let
 * the very next export recycle it, landing "the oldest" file at the top of the
 * sort order and pruning it straight away. When the clock's own candidates are
 * exhausted (or all sort before what is already on disk), the newest same-day
 * name's series is continued instead, so the export still lands *after* it.
 */
export function chooseBackupName(when: Date, existing: string[]): string | null {
  const newest = newestKeyThatDay(when, existing);
  const taken = new Set(existing);
  const fresh = (candidate: string): boolean => {
    if (taken.has(candidate)) return false;
    const key = backupSortKey(candidate);
    return key !== null && key > newest;
  };
  for (const candidate of backupNameCandidates(when)) {
    if (fresh(candidate)) return candidate;
  }
  for (const candidate of continueBackupNameCandidates(when, newest)) {
    if (fresh(candidate)) return candidate;
  }
  return null;
}

/**
 * Which of `names` retention should delete, oldest first. Keeps the newest
 * `keep` files we wrote; a manual-marked file is never in the candidate set, so
 * it neither counts against the window nor gets deleted — the folder can hold
 * seven rotated exports plus any number of files a person asked to keep.
 */
export function pruneBackups(names: string[], opts: { keep?: number; isManual?: (name: string) => boolean } = {}): string[] {
  const keep = Math.max(0, Math.floor(opts.keep ?? BACKUP_RETENTION_DEFAULT));
  const isManual = opts.isManual ?? isManualBackup;
  const managed = names
    .filter((name) => !isManual(name))
    .map((name) => ({ name, key: backupSortKey(name) }))
    .filter((entry): entry is { name: string; key: number } => entry.key !== null)
    .sort((a, b) => a.key - b.key);
  const excess = managed.length - keep;
  return excess > 0 ? managed.slice(0, excess).map((entry) => entry.name) : [];
}

/**
 * The slice of Obsidian's `DataAdapter` this writer needs. Keeping it structural
 * lets the atomic/rotation rules be tested with an in-memory folder — the rules,
 * not a vault, are what the tests pin.
 */
export interface BackupStorage {
  exists(path: string): Promise<boolean>;
  read(path: string): Promise<string>;
  write(path: string, data: string): Promise<void>;
  remove(path: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  list(folder: string): Promise<{ files: string[] }>;
  mkdir(path: string): Promise<void>;
}

/**
 * Write `json` to `path` all-or-nothing: to a `.part` temp beside it, read the
 * temp back and compare length, then rename into place. A failure at any point
 * removes the temp and leaves whatever was at `path` untouched — the failure
 * mode this closes is a half-written file sitting under the good name, found
 * only when someone tries to restore it.
 */
export async function writeBackupAtomically(adapter: BackupStorage, path: string, json: string): Promise<void> {
  const tmp = `${path}.part`;
  // A crash can leave a stale temp behind; it is ours, so clear it.
  try {
    if (await adapter.exists(tmp)) await adapter.remove(tmp);
  } catch {
    /* the write below fails loudly if the temp really is in the way */
  }
  try {
    await adapter.write(tmp, json);
    const written = await adapter.read(tmp);
    if (written.length !== json.length) {
      throw new Error(`backup write was incomplete: wrote ${json.length} characters, read back ${written.length}`);
    }
    await adapter.rename(tmp, path);
  } catch (err) {
    try {
      if (await adapter.exists(tmp)) await adapter.remove(tmp);
    } catch {
      /* keep the original failure, not the cleanup's */
    }
    throw err;
  }
}

/**
 * Write one export and rotate the folder: pick a name nothing occupies, write it
 * atomically, then delete the oldest exports beyond `keep`. Rotation failing is
 * logged and never fails the export — the backup is already on disk.
 */
export async function writeBackupWithRotation(
  adapter: BackupStorage,
  folder: string,
  json: string,
  opts: { when?: Date; keep?: number } = {}
): Promise<{ path: string; bytes: number; pruned: string[] }> {
  const when = opts.when ?? new Date();
  let existing: string[] = [];
  try {
    const listing = await adapter.list(folder);
    existing = (listing?.files ?? []).map((p) => p.split("/").pop() as string);
  } catch {
    /* an adapter without list: the exists probes below still keep names unique */
  }
  let name = chooseBackupName(when, existing);
  // The listing can be stale (or an adapter may have no list). Probe the chosen
  // name and, when it is occupied, fold it back in and choose again. The retry
  // either picks a different candidate or ends; a discovered same-day name also
  // raises the monotonic floor the way the listing would have. The loop only
  // exits with a name the adapter has confirmed absent (or `null`), so it can
  // never rename over a file the stale listing hid.
  const known = [...existing];
  for (let probe = 0; ; probe++) {
    if (name === null || !(await adapter.exists(`${folder}/${name}`))) break;
    known.push(name);
    if (probe >= 400) {
      name = null;
      break;
    }
    name = chooseBackupName(when, known);
  }
  if (!name) throw new Error("could not find a free backup name — the backups folder is full of same-instant exports");
  const path = `${folder}/${name}`;
  await writeBackupAtomically(adapter, path, json);
  let pruned: string[] = [];
  try {
    const listing = await adapter.list(folder);
    const names = (listing?.files ?? []).map((p) => p.split("/").pop() as string);
    pruned = pruneBackups(names, { keep: opts.keep });
    for (const old of pruned) await adapter.remove(`${folder}/${old}`);
  } catch (err) {
    console.error("[tradebook] could not rotate old backups", err);
    pruned = [];
  }
  return { path, bytes: json.length, pruned };
}

export function buildBackup(args: {
  settings: TradebookSettings;
  pluginVersion: string;
  notes: BackupNote[];
}): BackupPayload {
  const s = args.settings;
  return {
    kind: BACKUP_KIND,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    pluginVersion: args.pluginVersion,
    settings: JSON.parse(JSON.stringify(s)) as TradebookSettings,
    notes: args.notes,
    counts: {
      accounts: (s.propAccounts ?? []).length,
      archived: (s.archivedAccounts ?? []).length,
      trades: args.notes.length,
      payouts: (s.payouts ?? []).length,
      deposits: (s.deposits ?? []).length,
    },
  };
}

/**
 * Why a backup's path is not a journal note path, or `null`.
 *
 * The snapshot restore refuses absolute paths, `..`, and the reserved folder;
 * the backup-file restore did none of that, so a hand-edited or crafted file
 * could write a note anywhere in the vault. Both restores now answer with this
 * one rule.
 */
function backupPathProblem(path: string, root?: string): string | null {
  if (path.startsWith("/")) return "is an absolute path";
  if (/^[A-Za-z]:/.test(path)) return "is a Windows absolute path";
  if (path.includes("\\")) return "uses backslashes instead of forward slashes";
  for (const segment of path.split("/")) {
    if (!segment) return "has an empty path segment";
    if (segment === "." || segment === "..") return "walks out of its folder with a '..' segment";
  }
  if (!root) return null;
  const prefix = `${root}/`;
  if (!path.startsWith(prefix)) return `is outside the journal folder (${prefix})`;
  const rest = path.slice(prefix.length);
  if (rest === "_tradebook" || rest.startsWith("_tradebook/")) {
    return "is inside the reserved _tradebook folder, which holds backups and cache";
  }
  return null;
}

/**
 * Why a backup's notes list cannot be applied, or `null` when it can. The notes
 * are the only part of a restore that touches the vault, so one malformed entry
 * has to stop the whole restore before any settings are replaced. "Text" is the
 * note body the format calls `content`; both are checked, never guessed.
 */
export function backupNotesProblem(notes: unknown, opts: { root?: string } = {}): string | null {
  if (!Array.isArray(notes)) {
    return "The backup's notes list is damaged (expected a list). Nothing was changed.";
  }
  const seen = new Set<string>();
  for (let i = 0; i < notes.length; i++) {
    const note = notes[i] as Partial<BackupNote> | null;
    if (!note || typeof note !== "object" || Array.isArray(note)) {
      return `The backup's note ${i + 1} is damaged. Nothing was changed.`;
    }
    if (typeof note.path !== "string" || note.path.length === 0) {
      return `The backup's note ${i + 1} has no path. Nothing was changed.`;
    }
    if (typeof note.content !== "string") {
      return `The backup's note ${i + 1} has no text. Nothing was changed.`;
    }
    const why = backupPathProblem(note.path, opts.root);
    if (why) {
      return `The backup's note ${i + 1} (${note.path}) ${why}. Nothing was changed.`;
    }
    if (seen.has(note.path)) {
      return `The backup names ${note.path} twice. Nothing was changed.`;
    }
    seen.add(note.path);
  }
  return null;
}

/**
 * Read a file the user picked and say what is inside it. Anything that is not one
 * of our backups is refused with a sentence a person can act on, never with a
 * stack trace.
 */
export function summariseBackup(raw: unknown): BackupSummary {
  const data = raw as Partial<BackupPayload> | null;
  if (!data || typeof data !== "object") return { ok: false, error: "That file is not JSON." };
  if (data.kind !== BACKUP_KIND) {
    return {
      ok: false,
      error:
        data.kind === undefined
          ? "That looks like a settings-only export, not a full backup. Nothing was changed."
          : "That file was not created by this plugin. Nothing was changed.",
    };
  }
  if (typeof data.version !== "number" || data.version > BACKUP_VERSION) {
    return { ok: false, error: `That backup was made by a newer version (v${String(data.version)}). Update the plugin first.` };
  }
  if (!data.settings || typeof data.settings !== "object") {
    return { ok: false, error: "The backup has no settings inside. Nothing was changed." };
  }
  const notesProblem = backupNotesProblem(data.notes);
  if (notesProblem) return { ok: false, error: notesProblem };
  const c = (data.counts ?? {}) as BackupPayload["counts"];
  return {
    ok: true,
    payload: data as BackupPayload,
    exportedAt: data.exportedAt ?? "",
    version: data.version,
    pluginVersion: data.pluginVersion ?? "?",
    accounts: c.accounts ?? (data.settings.propAccounts ?? []).length,
    archived: c.archived ?? (data.settings.archivedAccounts ?? []).length,
    trades: c.trades ?? (data.notes ?? []).length,
    payouts: c.payouts ?? (data.settings.payouts ?? []).length,
    deposits: c.deposits ?? (data.settings.deposits ?? []).length,
  };
}

if (typeof window !== "undefined") {
  window.__tjBackup = { buildBackup, summariseBackup, backupFilename, BACKUP_KIND, BACKUP_VERSION };
}
