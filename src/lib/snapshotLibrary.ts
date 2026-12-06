import type { RestorePlan } from "./backupRestore";
import { parseSnapshotName } from "./backupService";

/**
 * The words and the list the Snapshots screen is built from.
 *
 * Two things live here, both framework-free so they can be tested without a
 * vault or a DOM:
 *
 *  - the snapshot folder, read without trusting it (only files whose names are
 *    ours count; a `.part` is an in-flight temp, and a file we cannot date is
 *    not offered as a snapshot);
 *  - the sentences a trader reads. The engine reports in its own vocabulary —
 *    "backup", "checksum", "manifest" — and the product calls an in-vault copy
 *    a **snapshot**. `snapshotWording` is the one place that translation
 *    happens, so no screen has to remember it.
 */

export interface SnapshotListStorage {
  list(folder: string): Promise<{ files: readonly string[] }>;
  stat?(path: string): Promise<{ size: number } | null>;
}

export interface SnapshotFile {
  name: string;
  /** Vault-relative path. */
  path: string;
  /** ISO 8601, UTC, read from the file's name. */
  takenAt: string;
  /** UTF-8 bytes on disk; 0 when the folder could not say. */
  bytes: number;
}

function baseName(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash === -1 ? path : path.slice(slash + 1);
}

/** The snapshots in `folder`, newest first. Never throws for a missing folder. */
export async function listSnapshotFiles(storage: SnapshotListStorage, folder: string): Promise<SnapshotFile[]> {
  let listing: { files: readonly string[] };
  try {
    listing = await storage.list(folder);
  } catch {
    return [];
  }
  const files = Array.isArray(listing?.files) ? listing.files : [];
  const out: SnapshotFile[] = [];

  for (const entry of files) {
    if (typeof entry !== "string" || !entry) continue;
    const name = baseName(entry);
    if (name.endsWith(".part")) continue;
    const takenAt = parseSnapshotName(name);
    if (!takenAt) continue;
    let bytes = 0;
    try {
      const stat = storage.stat ? await storage.stat(entry) : null;
      if (stat && Number.isFinite(stat.size) && stat.size > 0) bytes = stat.size;
    } catch {
      bytes = 0;
    }
    out.push({ name, path: entry, takenAt: takenAt.toISOString(), bytes });
  }

  // Newest first. The name breaks a tie so "-2.json" (a second copy in the same
  // second) sorts after the first, and two callers see one order.
  return out.sort((a, b) => (a.takenAt < b.takenAt ? 1 : a.takenAt > b.takenAt ? -1 : b.name.localeCompare(a.name)));
}

function matchCase(source: string, replacement: string): string {
  return source[0] === source[0].toUpperCase()
    ? replacement[0].toUpperCase() + replacement.slice(1)
    : replacement;
}

/**
 * Engine vocabulary, in the product's words.
 *
 * `runSnapshot` and `planRestore` were written while the in-vault copy was
 * still called a backup; their failure sentences say "Backup paused" and "the
 * backup's note 3". A screen that showed those verbatim would teach a trader
 * that the in-vault copy is the thing that survives a dead disk, which is the
 * one misunderstanding this surface exists to prevent. Display-level only: the
 * stored sentence is never rewritten, and the file's own `kind` is untouched.
 */
export function snapshotWording(text: string): string {
  return String(text ?? "")
    .replace(/\bbackups\b/gi, (word) => matchCase(word, "snapshots"))
    .replace(/\bbackup\b/gi, (word) => matchCase(word, "snapshot"));
}

/** The stored last-run sentence, in snapshot words; `No snapshot yet.` when none. */
export function storedRunSentence(summary: string | undefined | null): string {
  const said = typeof summary === "string" ? summary.trim() : "";
  return said ? snapshotWording(said) : "No snapshot yet.";
}

/** `1 December 2026 at 09:14` in the reader's zone. Never a raw ISO string. */
export function snapshotWhenSentence(iso: string, timeZone?: string): string {
  const date = new Date(iso);
  if (!iso || Number.isNaN(date.getTime())) return "an unknown time";
  try {
    const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone }).format(date);
    const time = new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone,
    }).format(date);
    return `${day} at ${time}`;
  } catch {
    return date.toISOString().slice(0, 16).replace("T", " at ");
  }
}

export function humanBytes(bytes: number): string {
  const value = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  if (value < 1024) return `${value} bytes`;
  const kb = value / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

// ---------------------------------------------------------------------------
// What a restore would do, in one sentence per kind of note
// ---------------------------------------------------------------------------

export type OutlookKind = "create" | "same" | "differ" | "print" | "conflict";

export interface OutlookLine {
  kind: OutlookKind;
  /** One sentence a trader can read without knowing a single word of the code. */
  text: string;
  /** The notes or prints the sentence is about, so the screen can list them. */
  paths: string[];
}

/**
 * The preview. Every line is a consequence of the plan — nothing here decides
 * anything, so the screen and this function can never disagree about what the
 * restore will do.
 */
export function restoreOutlook(plan: RestorePlan, options: { replaceDiffers?: boolean } = {}): OutlookLine[] {
  const lines: OutlookLine[] = [];
  const replace = options.replaceDiffers === true;

  if (plan.create.length === 1) {
    lines.push({ kind: "create", text: "1 note is missing from your journal and will be put back.", paths: plan.create });
  } else if (plan.create.length > 1) {
    lines.push({
      kind: "create",
      text: `${plan.create.length} notes are missing from your journal and will be put back.`,
      paths: plan.create,
    });
  }

  if (plan.identical.length === 1) {
    lines.push({ kind: "same", text: "1 note already reads exactly the same and will be left alone.", paths: plan.identical });
  } else if (plan.identical.length > 1) {
    lines.push({
      kind: "same",
      text: `${plan.identical.length} notes already read exactly the same and will be left alone.`,
      paths: plan.identical,
    });
  }

  if (plan.differs.length === 1) {
    lines.push({
      kind: "differ",
      text: replace
        ? "1 note you have changed since will take the snapshot's text; your current text is kept beside it."
        : "1 note has changed since this snapshot; it will be left as it is.",
      paths: plan.differs,
    });
  } else if (plan.differs.length > 1) {
    lines.push({
      kind: "differ",
      text: replace
        ? `${plan.differs.length} notes you have changed since will take the snapshot's text; your current text is kept beside each one.`
        : `${plan.differs.length} notes have changed since this snapshot; they will be left as they are.`,
      paths: plan.differs,
    });
  }

  if (plan.missingPrints.length === 1) {
    lines.push({
      kind: "print",
      text: "1 image this snapshot mentions is not in the vault. Prints are not inside a snapshot — copy the vault folder to carry them.",
      paths: plan.missingPrints,
    });
  } else if (plan.missingPrints.length > 1) {
    lines.push({
      kind: "print",
      text: `${plan.missingPrints.length} images this snapshot mentions are not in the vault. Prints are not inside a snapshot — copy the vault folder to carry them.`,
      paths: plan.missingPrints,
    });
  }

  if (plan.conflictCopies.length === 1) {
    lines.push({ kind: "conflict", text: "1 sync conflict copy was found; it will not be touched.", paths: plan.conflictCopies });
  } else if (plan.conflictCopies.length > 1) {
    lines.push({
      kind: "conflict",
      text: `${plan.conflictCopies.length} sync conflict copies were found; they will not be touched.`,
      paths: plan.conflictCopies,
    });
  }

  return lines;
}

/** True when pressing the button would write at least one note. */
export function restoreHasWork(plan: RestorePlan, options: { replaceDiffers?: boolean } = {}): boolean {
  return plan.create.length > 0 || (options.replaceDiffers === true && plan.differs.length > 0);
}

// ---------------------------------------------------------------------------
// Writing a note through the Vault API
// ---------------------------------------------------------------------------

export interface NoteVault {
  getAbstractFileByPath(path: string): unknown;
  process(file: never, fn: (data: string) => string): Promise<unknown>;
  createFolder(path: string): Promise<unknown>;
  create(path: string, data: string): Promise<unknown>;
}

/**
 * `applyRestore`'s `writeNote`, backed by Obsidian's Vault API.
 *
 * Obsidian's plugin guidelines prefer `vault.create`/`vault.process` over the
 * low-level adapter for notes, because the Vault API keeps Obsidian's own file
 * index, open editors and sync aware of the change. The engine still uses the
 * adapter for its own files (the snapshot and the pre-restore record); only a
 * note goes through here.
 */
/**
 * `applyRestore`'s `createNote`: create, and refuse if anything is already there.
 *
 * The difference from `vaultNoteWriter` is the whole point: an overwriting writer
 * turns the Sync race into a silent loss — the trader's note replaced by the
 * snapshot's text and reported as a successful restore, and an undo would then
 * delete it because the bytes match what we wrote.
 */
export function vaultCreateOnlyWriter(vault: NoteVault): (path: string, content: string) => Promise<void> {
  return async (path, content) => {
    if (vault.getAbstractFileByPath(path)) {
      throw new Error("a note is already at this path");
    }
    const parent = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
    if (parent && !vault.getAbstractFileByPath(parent)) await vault.createFolder(parent);
    await vault.create(path, content);
  };
}

export function vaultNoteWriter(vault: NoteVault): (path: string, content: string) => Promise<void> {
  return async (path, content) => {
    const existing = vault.getAbstractFileByPath(path);
    if (existing) {
      await vault.process(existing as never, () => content);
      return;
    }
    const parent = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
    if (parent && !vault.getAbstractFileByPath(parent)) await vault.createFolder(parent);
    await vault.create(path, content);
  };
}
