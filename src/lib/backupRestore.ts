import { crc32, snapshotStamp, utf8Length } from "./snapshots";
import type { TradebookSnapshot } from "./snapshots";

/**
 * Restore, in three steps that can be tested without a vault.
 *
 * The v1 restore (`main.ts:applyBackup`) is the example this module exists to
 * replace, and every rule below is a consequence of one of its failures:
 *
 *  - It replaced settings before it touched a single note, so a bad note path
 *    left the user with new settings and half a journal. Here `planRestore`
 *    validates the *whole* payload first and returns either a plan or the list
 *    of reasons there is none — nothing is written to decide that.
 *  - It trusted the paths in the file verbatim. Here a note path that is
 *    absolute, walks with `..`, sits outside the journal root, or lands in the
 *    reserved `_tradebook/` folder refuses the restore before the manifest is
 *    written.
 *  - It counted files, not bytes (`vault.create` can land an empty file on
 *    Android). Here every note that is written is read back and its CRC32 is
 *    compared with the snapshot's text; a note that does not match is reported
 *    by name and the restore stops.
 *  - It could not be undone. Here the pre-restore manifest is written — and
 *    verified — before the first note, and `undoRestore` removes only the notes
 *    whose bytes are still exactly the ones the restore wrote.
 *
 * Two rules from the research are structural, not decorative:
 *
 *  - **An empty note in the snapshot refuses the whole restore** (D3). If the
 *    file records `content: ""`, the read that produced it was a storage state,
 *    so the snapshot itself is suspect; writing it would replace a good note
 *    with nothing.
 *  - **A conflict copy is never the note** (research §4.2g). Obsidian Sync's
 *    `note (conflicted copy …).md` and Syncthing's
 *    `note.sync-conflict-YYYYMMDD-HHMMSS.md` are recognised, are never offered
 *    as the real note, and are never a restore target.
 *
 * The module is framework-free: it takes six calls from a storage adapter and
 * nothing else, so the rules can be tested against an in-memory folder.
 */

export const PRE_RESTORE_KIND = "tradebook-pre-restore";
export const PRE_RESTORE_VERSION = 1;

/** What a restore will do with one note in the snapshot. */
export type RestoreAction = "create" | "identical" | "differs";

export interface ExistingNote {
  path: string;
  content: string;
}

/**
 * What already exists in the vault, in whichever shape the caller has it.
 *
 * A map (or entry list) with contents is the honest form: it lets the plan say
 * *identical* instead of guessing. A bare path list is accepted, but a note it
 * names is classified `differs` with a reason — "present but not compared" —
 * because claiming two notes match without reading either is how a restore
 * starts lying. A conflict copy in here is never matched to a real note.
 */
export type ExistingNotes = Readonly<Record<string, string>> | readonly (ExistingNote | string)[];

export interface RestoreNotePlan {
  /** Vault-relative, already remapped from the snapshot's root to this one. */
  path: string;
  action: RestoreAction;
  /** The snapshot's text. Kept here so apply never has to re-read the file. */
  content: string;
  /** CRC32 of `content` — what the written bytes must hash to. */
  fingerprint: string;
  /** UTF-8 length of `content`. */
  bytes: number;
  /** Why this action was chosen, when the action is not self-evident. */
  reason?: string;
  /** CRC32 of the note that is here now, when its bytes were supplied. */
  existingFingerprint?: string;
}

export interface RestorePlan {
  /** The root the snapshot was written under. */
  sourceRoot: string;
  /** The root this restore writes into. */
  root: string;
  /** True when paths were remapped because the two roots differ. */
  remapped: boolean;
  /** `YYYY-MM-DD-HHMMSSZ`, frozen when the plan was made; names the manifest. */
  stamp: string;
  /** ISO 8601, frozen when the plan was made. */
  plannedAt: string;
  /** Where the pre-restore manifest will be written. */
  manifestFolder: string;
  /** Snapshot provenance for the report and the manifest. */
  /** The journal root the paths in `willCreate`/`willReplace` were written under. */
  journalRoot?: string;
  snapshot: {
    takenAt: string;
    pluginVersion: string;
    vault: string;
    device: string;
    root: string;
    version: number;
    /** Present on a v2 file; absent on a v1 file that has no block to check. */
    crc?: string;
  };
  /** The snapshot's settings, untouched. Apply does not write them; the caller does. */
  settings: unknown;
  notes: RestoreNotePlan[];
  create: string[];
  identical: string[];
  differs: string[];
  /** Print paths the snapshot names but does not carry, that are not in the vault. */
  missingPrints: string[];
  /** Print paths the snapshot expects, remapped; the ones present are not listed. */
  prints: string[];
  /** Print paths that were not safe to report as vault paths. */
  ignoredPrints: string[];
  /** Conflict copies found in `existingPaths`; never treated as their real note. */
  conflictCopies: string[];
}

export type PlanRestoreResult = { ok: true; plan: RestorePlan } | { ok: false; problems: string[] };

export interface RestoreStorage {
  exists(path: string): Promise<boolean>;
  read(path: string): Promise<string>;
  write(path: string, data: string): Promise<void>;
  remove(path: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  /** Optional: create a folder. Obsidian's adapter has it; a flat fake need not. */
  mkdir?(path: string): Promise<void>;
}

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------

const MAX_PATH_CHARS = 1024;
const MAX_TOTAL_CHARS = 64 * 1024 * 1024;
const DEFAULT_ROOT = "Tradebook";

/** Forward slashes, no leading or trailing one. Same normalisation as the collector. */
export function normaliseRoot(value: unknown): string {
  // Only a string is a root. Anything else (an old settings object, a number) is
  // not coerced — `String({})` would silently become "[object Object]" and every
  // note path would be built under a folder nobody has.
  const root = (typeof value === "string" && value.trim() ? value : DEFAULT_ROOT)
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
    .replace(/\/+$/, "");
  // An empty root is not "the vault root": every path would then be outside it.
  return root || DEFAULT_ROOT;
}

/**
 * Why a path is not a vault-relative note path, or `null`. Checked on the raw
 * string: a backslash is refused rather than silently converted, because the
 * two spellings of the same path are exactly how a restore writes twice.
 */
function pathProblem(path: unknown, requireMarkdown: boolean): string | null {
  if (typeof path !== "string" || path.length === 0) return "is empty";
  if (path.length > MAX_PATH_CHARS) return `is longer than ${MAX_PATH_CHARS} characters`;
  if (path.includes("\\")) return "uses backslashes instead of forward slashes";
  if (path.startsWith("/")) return "is an absolute path";
  if (/^[A-Za-z]:/.test(path)) return "is a Windows absolute path";
  if (path.startsWith("~")) return "is not a vault-relative path";
  if (path.endsWith("/")) return "names a folder, not a note";
  for (const segment of path.split("/")) {
    if (!segment) return "has an empty path segment";
    if (segment === "." || segment === "..") return "walks out of its folder with a '..' segment";
  }
  if (requireMarkdown && !path.toLowerCase().endsWith(".md")) return "is not a markdown note";
  return null;
}

/** Why a path is not inside `root`, or `null`. */
function outsideProblem(path: string, root: string): string | null {
  const prefix = `${root}/`;
  if (!path.startsWith(prefix)) return `is outside the journal folder (${root}/)`;
  const rest = path.slice(prefix.length);
  if (rest === "_tradebook" || rest.startsWith("_tradebook/")) {
    return "is inside the reserved _tradebook folder, which holds backups and cache";
  }
  return null;
}

// ---------------------------------------------------------------------------
// Conflict copies (research §4.2g)
// ---------------------------------------------------------------------------

/**
 * `note (conflicted copy).md` and `note (Conflicted copy 2026-12-01 091402).md`.
 * Obsidian Sync's spelling; the date inside the brackets is optional and the
 * case varies by platform.
 */
const OBSIDIAN_CONFLICT = /\s\(conflicted copy[^)]*\)(?=\.md$)/i;

/** `note.sync-conflict-20261201-091402-ABCDEF1.md`; Syncthing's spelling. */
const SYNCTHING_CONFLICT = /\.sync-conflict-\d{8}-\d{6}(?:-[A-Za-z0-9]+)?(?=\.md$)/;

/** True when this path is a sync client's copy of a note, not the note. */
export function isConflictCopy(path: string): boolean {
  if (typeof path !== "string") return false;
  return OBSIDIAN_CONFLICT.test(path) || SYNCTHING_CONFLICT.test(path);
}

/**
 * The real note's path, when `path` is a conflict copy of one; otherwise the
 * path unchanged. Used to recognise a copy without ever treating it as the note.
 */
export function conflictBasePath(path: string): string {
  return path.replace(OBSIDIAN_CONFLICT, "").replace(SYNCTHING_CONFLICT, "");
}

/** `note (pre-restore 2026-12-01 0914).md` — the sibling a replacement keeps. */
export function preRestoreCopyPath(path: string, plannedAt: string, attempt = 1): string {
  const stem = path.replace(/\.md$/i, "");
  const iso = new Date(plannedAt).toISOString(); // UTC, like every other name
  const stamp = `${iso.slice(0, 10)} ${iso.slice(11, 13)}${iso.slice(14, 16)}`;
  const suffix = attempt <= 1 ? "" : ` ${attempt}`;
  return `${stem} (pre-restore ${stamp}${suffix}).md`;
}

// ---------------------------------------------------------------------------
// Fingerprints
// ---------------------------------------------------------------------------

export interface NoteFingerprint {
  /** Eight lowercase hex characters. */
  crc: string;
  /** UTF-8 bytes. */
  bytes: number;
}

export function noteFingerprint(content: string): NoteFingerprint {
  return { crc: crc32(content), bytes: utf8Length(content) };
}

// ---------------------------------------------------------------------------
// Planning
// ---------------------------------------------------------------------------

export interface PlanRestoreOptions {
  /** The current journal root. Defaults to the snapshot's own root. */
  root?: string;
  /** Frozen in the plan and used to name the manifest. Defaults to now. */
  now?: Date | string;
  /** Refuse a payload whose note text exceeds this many characters. */
  maxTotalChars?: number;
}

function plainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function isoOrNow(when: Date | string | undefined): string {
  if (when === undefined) return new Date().toISOString();
  const date = when instanceof Date ? when : new Date(when);
  if (Number.isNaN(date.getTime())) throw new Error("planRestore needs a valid `now` date");
  return date.toISOString();
}

/**
 * Decide what a restore would do, without writing anything.
 *
 * Every refusal happens here, and a refusal comes with every reason found, not
 * the first — the user gets one sentence that names all of them. A plan is only
 * produced when the payload is safe to apply as a whole.
 *
 * The file's own integrity block is not re-checked here: `verifySnapshotFile`
 * (snapshots.ts) owns that rule and is called on the text before this one, and a
 * second copy of the checksum arithmetic would be a second place for it to be
 * wrong. What is checked here is everything the checksum cannot see: paths,
 * duplicates, empty reads, conflict copies, and a counts/notes disagreement.
 */
export function planRestore(
  snapshot: TradebookSnapshot,
  existing: ExistingNotes = [],
  options: PlanRestoreOptions = {}
): PlanRestoreResult {
  const problems: string[] = [];
  const data = snapshot as unknown as Record<string, unknown> | null;

  if (!plainObject(data)) return { ok: false, problems: ["That file is not a TradeBook backup."] };
  if (data.kind !== "tradebook-backup") problems.push("That file was not created by TradeBook. Nothing was changed.");

  const version = data.version;
  if (typeof version !== "number" || !Number.isFinite(version)) {
    problems.push("The backup has no version number. Nothing was changed.");
  } else if (version > 2) {
    problems.push(`That backup was made by a newer version (v${version}). Update TradeBook first.`);
  } else if (version < 2) {
    // v1 kept no fingerprint, byte count or note count. Refusing here too keeps the
    // module's contract true for any caller, not only the screen.
    problems.push("That snapshot was written by an older TradeBook that kept no way to check it. Nothing was changed.");
  }

  if (!plainObject(data.settings)) problems.push("The backup has no settings inside. Nothing was changed.");

  const rawNotes = data.notes;
  if (!Array.isArray(rawNotes)) {
    problems.push("The backup's notes list is damaged (expected a list). Nothing was changed.");
    return { ok: false, problems };
  }

  const sourceRoot = normaliseRoot(data.root);
  const root = normaliseRoot(options.root ?? data.root);
  const maxTotalChars = options.maxTotalChars ?? MAX_TOTAL_CHARS;

  const seen = new Set<string>();
  const notes: RestoreNotePlan[] = [];
  let totalChars = 0;

  for (let i = 0; i < rawNotes.length; i++) {
    const label = `The backup's note ${i + 1}`;
    const raw = rawNotes[i] as Record<string, unknown> | null;
    if (!plainObject(raw)) {
      problems.push(`${label} is damaged. Nothing was changed.`);
      continue;
    }

    const rawPath = raw.path;
    const problem = pathProblem(rawPath, true);
    if (problem) {
      problems.push(`${label} has a path this plugin will not write: ${JSON.stringify(rawPath)} ${problem}.`);
      continue;
    }
    const path = rawPath as string;

    if (typeof raw.content !== "string") {
      problems.push(`${label} has no text. Nothing was changed.`);
      continue;
    }
    const content = raw.content;
    totalChars += content.length;

    if (content === "") {
      // D3, on the way out: an empty read produced this entry, so the file is
      // suspect. Writing it would replace a good note with nothing.
      problems.push(
        `${label} records ${JSON.stringify(path)} as empty — an empty read is not an empty note, so the backup itself is suspect. Nothing was changed.`
      );
      continue;
    }

    if (isConflictCopy(path)) {
      problems.push(
        `${label} is a sync-conflict copy (${JSON.stringify(path)}), not the note. A restore will not write a conflict copy. Nothing was changed.`
      );
      continue;
    }

    const outside = outsideProblem(path, sourceRoot);
    if (outside) {
      problems.push(`${label} ${JSON.stringify(path)} ${outside}. Nothing was changed.`);
      continue;
    }

    if (seen.has(path)) {
      problems.push(`${label} repeats the path ${JSON.stringify(path)}; the backup holds two different texts for one note.`);
      continue;
    }
    seen.add(path);

    const remapped = remap(path, sourceRoot, root);
    notes.push({
      path: remapped,
      action: "create",
      content,
      fingerprint: crc32(content),
      bytes: utf8Length(content),
    });
  }

  const counts = data.counts as { trades?: unknown } | undefined;
  if (plainObject(counts) && typeof counts.trades === "number" && counts.trades !== rawNotes.length) {
    problems.push(
      `The backup is incomplete: counts.trades says ${counts.trades}, the notes list holds ${rawNotes.length}. Nothing was changed.`
    );
  }
  if (totalChars > maxTotalChars) {
    problems.push("This backup is too large to apply safely. Nothing was changed.");
  }
  if (problems.length) return { ok: false, problems };

  // ---- What is already here ------------------------------------------------
  const contents = new Map<string, string>();
  const bare = new Set<string>();
  const present = new Set<string>();
  const conflictCopies: string[] = [];

  for (const entry of normaliseExisting(existing)) {
    present.add(entry.path);
    if (isConflictCopy(entry.path)) {
      conflictCopies.push(entry.path);
      continue; // a copy is not the note, whatever its contents
    }
    if (typeof entry.content === "string") contents.set(entry.path, entry.content);
    else bare.add(entry.path);
  }

  for (const note of notes) {
    if (contents.has(note.path)) {
      const current = contents.get(note.path) as string;
      if (current === note.content) {
        note.action = "identical";
        note.existingFingerprint = crc32(current);
      } else {
        note.action = "differs";
        note.existingFingerprint = crc32(current);
        note.reason = "your note differs from the snapshot; it will not be overwritten unless you ask for the backup's text";
      }
    } else if (bare.has(note.path)) {
      note.action = "differs";
      note.reason = "your note is present but its bytes were not supplied, so it was not compared and will not be overwritten";
    }
  }

  // ---- Prints: named, never carried ----------------------------------------
  const prints: string[] = [];
  const ignoredPrints: string[] = [];
  const missingPrints: string[] = [];
  const rawPrints = data.prints;
  if (rawPrints !== undefined) {
    if (!Array.isArray(rawPrints)) {
      return { ok: false, problems: ["The backup's prints list is damaged (expected a list). Nothing was changed."] };
    }
    for (const raw of rawPrints) {
      if (typeof raw !== "string" || pathProblem(raw, false)) {
        if (typeof raw === "string") ignoredPrints.push(raw);
        continue;
      }
      // A bare file name carries no folder, so there is nothing to be "outside";
      // it is resolved against the vault below (one match only).
      const bare = !raw.includes("/");
      if (!bare && outsideProblem(raw, sourceRoot)) {
        ignoredPrints.push(raw);
        continue;
      }
      const remapped = bare ? raw : remap(raw, sourceRoot, root);
      // Snapshots written before the collector fix recorded paths with the journal
      // folder twice ("Tradebook/Tradebook/print-inbox/…"). Those files are here;
      // an older snapshot must not accuse the trader of missing images.
      const repaired = undoDoubledRoot(remapped, root);
      // A bare filename (older notes name a print without a folder) is resolved
      // against the vault only when exactly one file carries that name — guessing
      // between two same-named images would protect the wrong one.
      const byName = !repaired.includes("/") ? uniqueBasename(present, repaired) : null;
      const usable = present.has(remapped)
        ? remapped
        : present.has(repaired)
          ? repaired
          : byName ?? remapped;
      if (prints.includes(usable)) continue;
      prints.push(usable);
      if (!present.has(usable)) missingPrints.push(usable);
    }
  }

  const plannedAt = isoOrNow(options.now);

  return {
    ok: true,
    plan: {
      sourceRoot,
      root,
      remapped: sourceRoot !== root,
      stamp: snapshotStamp(plannedAt),
      plannedAt,
      manifestFolder: `${root}/_tradebook/backups`,
      snapshot: {
        takenAt: typeof data.takenAt === "string" ? data.takenAt : "",
        pluginVersion: typeof data.pluginVersion === "string" ? data.pluginVersion : "?",
        vault: typeof data.vault === "string" ? data.vault : "",
        device: typeof data.device === "string" ? data.device : "",
        root: sourceRoot,
        version: typeof data.version === "number" ? data.version : 1,
        crc: plainObject(data.integrity) && typeof data.integrity.crc === "string" ? (data.integrity.crc as string) : undefined,
      },
      settings: data.settings,
      notes,
      create: notes.filter((n) => n.action === "create").map((n) => n.path),
      identical: notes.filter((n) => n.action === "identical").map((n) => n.path),
      differs: notes.filter((n) => n.action === "differs").map((n) => n.path),
      missingPrints,
      prints,
      ignoredPrints,
      conflictCopies,
    },
  };
}

/** The one vault path whose file name is exactly `name`, or null if none/several. */
function uniqueBasename(present: ReadonlySet<string>, name: string): string | null {
  const suffix = `/${name}`;
  let found: string | null = null;
  for (const path of present) {
    if (!path.endsWith(suffix)) continue;
    if (found) return null;
    found = path;
  }
  return found;
}

/** "root/root/x" → "root/x", for snapshots written by the doubling collector. */
export function undoDoubledRoot(path: string, root: string): string {
  const prefix = `${root}/${root}/`;
  return path.startsWith(prefix) ? `${root}/${path.slice(prefix.length)}` : path;
}

function remap(path: string, from: string, to: string): string {
  if (from === to) return path;
  return `${to}/${path.slice(from.length + 1)}`;
}

function normaliseExisting(existing: ExistingNotes): Array<{ path: string; content?: string }> {
  const out: Array<{ path: string; content?: string }> = [];
  if (Array.isArray(existing)) {
    for (const entry of existing) {
      if (typeof entry === "string") out.push({ path: entry });
      else if (entry && typeof entry === "object" && typeof (entry as ExistingNote).path === "string") {
        const note = entry as ExistingNote;
        out.push({ path: note.path, content: typeof note.content === "string" ? note.content : undefined });
      }
    }
    return out;
  }
  if (existing && typeof existing === "object") {
    for (const [path, content] of Object.entries(existing as Record<string, unknown>)) {
      out.push({ path, content: typeof content === "string" ? content : undefined });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Applying
// ---------------------------------------------------------------------------

export interface ManifestNote {
  path: string;
  /** `create` wrote a missing note; `replace` kept a sibling and rewrote one. */
  action: "create" | "replace";
  /** CRC32 of the text this restore wrote. */
  fingerprint: string;
  bytes: number;
  /** False for every note the restore created; undo refuses to remove true. */
  existedBefore: boolean;
  /** For a replaced note: the sibling holding the text that was there. */
  backupPath?: string;
  /** Why the note was replaced, for the report file. */
  reason?: string;
}

export interface PreRestoreManifest {
  kind: typeof PRE_RESTORE_KIND;
  version: typeof PRE_RESTORE_VERSION;
  createdAt: string;
  /** The manifest's own path, so an undo can name itself in the report. */
  path: string;
  /** What was here before, including the notes the restore leaves alone. */
  existed: Array<{ path: string; fingerprint?: string; action: "identical" | "differs" }>;
  /** Notes the restore will create. The only set undo may remove. */
  willCreate: ManifestNote[];
  /** Differing notes the caller asked to replace, with their sibling copies. */
  willReplace: ManifestNote[];
  /** Settings as they were, for the caller to put back. Never written by this module. */
  settings: unknown;
  /** The journal root the note paths above were written under. */
  journalRoot?: string;
  snapshot: RestorePlan["snapshot"];
  prints: { expected: string[]; missing: string[] };
}

export interface RestoreApplyOptions {
  /** Settings as they are now. Carried in the manifest so undo can put them back. */
  settingsBefore?: unknown;
  /** Paths (as planned) whose differing note should take the snapshot's text. */
  useBackupText?: readonly string[];
  /** How many times to rewrite a note that read back wrong. Default 1 (§4.2b). */
  retries?: number;
  /**
   * How a NOTE is written. Obsidian's plugin guidelines prefer the Vault API over
   * the low-level adapter for notes, so the host passes `vault.create`/`modify`
   * here and the engine keeps its adapter only for its own files (snapshots and
   * the pre-restore sibling). Left out, the adapter is used — which is what the
   * framework-free tests do.
   */
  writeNote?: (path: string, content: string) => Promise<void>;
  /**
   * How a MISSING note is created. The writer must fail if the path exists rather
   * than replace it: between the plan's existence check and this call, Sync can
   * deliver the trader's note, and an overwriting writer would replace it with the
   * snapshot's text and report a successful restore.
   */
  createNote?: (path: string, content: string) => Promise<void>;
}

export interface RestoreFailure {
  path: string;
  problem: string;
  /** What the write should have hashed to, when it was written and checked. */
  expected?: string;
  /** What the file actually hashed to. */
  got?: string;
}

export interface RestoreApplyResult {
  ok: boolean;
  /** Always set once the manifest exists; empty when it could not be written. */
  manifestPath: string;
  manifest?: PreRestoreManifest;
  created: string[];
  replaced: string[];
  unchanged: string[];
  /** Differing notes left alone, with the reason. */
  kept: Array<{ path: string; reason: string }>;
  /** Notes that appeared between the plan and the write; skipped, never overwritten. */
  appeared: string[];
  failed: RestoreFailure[];
  /** True when the manifest itself could not be written and nothing ran. */
  applied: boolean;
  /** True when every note the restore wrote read back with the planned bytes. */
  verified: boolean;
  missingPrints: string[];
  problems: string[];
}

/**
 * Write the manifest, then the notes, then prove every written note.
 *
 * Order is the contract (design §4.4): an undo that cannot be written is not an
 * undo, so a manifest failure stops the restore before the first note. The
 * manifest is written to a temp name, read back and compared, and only then
 * renamed — the same proof the snapshot writer uses, for the same reason: a
 * half-written manifest describes a restore that never happened.
 *
 * A note write that throws is collected and the restore continues (design §4.4
 * step 4). A note that reads back *different* is different: the storage is
 * lying about what it stored, so the restore stops there and reports the note,
 * the hash it expected and the hash it got. The manifest stays, so the caller
 * can undo what did land.
 */
export async function applyRestore(
  adapter: RestoreStorage,
  plan: RestorePlan,
  options: RestoreApplyOptions = {}
): Promise<RestoreApplyResult> {
  const result: RestoreApplyResult = {
    ok: false,
    manifestPath: "",
    created: [],
    replaced: [],
    unchanged: [...plan.identical],
    kept: [],
    appeared: [],
    failed: [],
    applied: false,
    verified: false,
    missingPrints: [...plan.missingPrints],
    problems: [],
  };

  const replaceSet = new Set(options.useBackupText ?? []);
  const retries = Math.max(0, Math.floor(options.retries ?? 1));

  const existed: PreRestoreManifest["existed"] = [];
  const willCreate: ManifestNote[] = [];
  const willReplace: ManifestNote[] = [];

  for (const note of plan.notes) {
    if (note.action === "identical") {
      existed.push({ path: note.path, fingerprint: note.existingFingerprint, action: "identical" });
    } else if (note.action === "differs") {
      existed.push({ path: note.path, fingerprint: note.existingFingerprint, action: "differs" });
      if (replaceSet.has(note.path)) {
        // The sibling is named before the manifest is written, so the manifest
        // can say exactly where the user's previous text was put.
        willReplace.push({
          path: note.path,
          action: "replace",
          fingerprint: note.fingerprint,
          bytes: note.bytes,
          existedBefore: true,
          backupPath: await freeCopyPath(adapter, note.path, plan.plannedAt),
          reason: note.reason,
        });
      }
    } else {
      willCreate.push({
        path: note.path,
        action: "create",
        fingerprint: note.fingerprint,
        bytes: note.bytes,
        existedBefore: false,
      });
    }
  }

  // ---- 1. The manifest, before anything else -------------------------------
  let landed: { path: string; text: string };
  try {
    landed = await writeManifest(adapter, plan, {
      kind: PRE_RESTORE_KIND,
      version: PRE_RESTORE_VERSION,
      createdAt: plan.plannedAt,
      path: "",
      existed,
      willCreate,
      willReplace,
      settings: options.settingsBefore ?? null,
      snapshot: plan.snapshot,
      // The root the note paths in this manifest were written under. After a
      // rename, the snapshot's root is not the journal's root any more, and undo
      // must walk the paths it actually created.
      journalRoot: plan.root,
      prints: { expected: plan.prints, missing: plan.missingPrints },
    });
  } catch (err) {
    result.problems.push(
      `The pre-restore manifest could not be written (${messageOf(err)}), so nothing was restored — an undo that cannot be written is not an undo.`
    );
    return result;
  }
  result.applied = true;
  result.manifestPath = landed.path;
  const manifest = JSON.parse(landed.text) as PreRestoreManifest;
  result.manifest = manifest;

  // ---- 2. Notes ------------------------------------------------------------
  let stopped = false;

  for (const note of plan.notes) {
    if (stopped) break;
    if (note.action === "identical") continue;

    if (note.action === "differs") {
      if (!replaceSet.has(note.path)) {
        result.kept.push({ path: note.path, reason: note.reason ?? "your note differs from the snapshot" });
        continue;
      }
      const backupPath =
        willReplace.find((record) => record.path === note.path)?.backupPath ?? (await freeCopyPath(adapter, note.path, plan.plannedAt));
      const outcome = await replaceNote(adapter, note, backupPath, retries, options.writeNote);
      if (outcome.ok) {
        result.replaced.push(note.path);
      } else {
        result.failed.push(outcome.failure);
        if (outcome.stop) stopped = true;
      }
      continue;
    }

    // create
    let exists = false;
    try {
      exists = await adapter.exists(note.path);
    } catch (err) {
      result.failed.push({ path: note.path, problem: `the vault could not say whether this note exists (${messageOf(err)})` });
      continue;
    }
    if (exists) {
      // I3: it appeared between the plan and the write. It is not ours.
      result.appeared.push(note.path);
      continue;
    }

    const outcome = await writeAndVerify(
      adapter,
      note.path,
      note.content,
      note.fingerprint,
      retries,
      options.createNote ?? options.writeNote,
    );
    if (outcome.ok) result.created.push(note.path);
    else {
      result.failed.push({ path: note.path, problem: outcome.problem, expected: note.fingerprint, got: outcome.got });
      if (outcome.stop) stopped = true;
      // §4.2b: a note this call wrote and could not read back is removed, not
      // counted. Only when the write actually happened — if the write threw, the
      // file at that path is somebody else's (the usual cause is a synced note
      // arriving between the existence check and the create), and deleting it
      // would destroy text this restore never wrote.
      if (outcome.wrote) {
        const cleanup = await discardNewNote(adapter, note.path);
        if (cleanup) {
          result.failed[result.failed.length - 1].problem += `; the unverified file could not be removed (${cleanup})`;
        }
      }
    }
  }

  result.verified = result.failed.length === 0 && !stopped;
  result.ok = result.verified;
  return result;
}

async function replaceNote(
  adapter: RestoreStorage,
  note: RestoreNotePlan,
  backupPath: string,
  retries: number,
  writeNote?: (path: string, content: string) => Promise<void>
): Promise<{ ok: true } | { ok: false; failure: RestoreFailure; stop: boolean }> {
  let current: string;
  try {
    current = await adapter.read(note.path);
  } catch (err) {
    return {
      ok: false,
      stop: false,
      failure: { path: note.path, problem: `your note could not be read to keep a copy of it (${messageOf(err)}), so it was not replaced` },
    };
  }

  // Keep the text that is here first, under a name a person will see. The
  // restore is reversible by renaming, and nothing is lost if the write below
  // fails halfway.
  const kept = await writeAndVerify(adapter, backupPath, current, crc32(current), 0);
  if (!kept.ok) {
    return {
      ok: false,
      stop: false,
      failure: {
        path: note.path,
        problem: `your note was not replaced because its copy could not be written (${kept.problem})`,
      },
    };
  }

  const written = await writeAndVerify(adapter, note.path, note.content, note.fingerprint, retries, writeNote);
  if (!written.ok) {
    return {
      ok: false,
      stop: true,
      failure: {
        path: note.path,
        problem: `${written.problem}; your previous text is at ${backupPath}`,
        expected: note.fingerprint,
        got: written.got,
      },
    };
  }

  return { ok: true };
}

/**
 * Best-effort removal of a note this call created and could not verify.
 * Returns the failure reason when the removal did not happen, `null` when it did.
 */
async function discardNewNote(adapter: RestoreStorage, path: string): Promise<string | null> {
  try {
    if (await adapter.exists(path)) await adapter.remove(path);
    return null;
  } catch (err) {
    return messageOf(err);
  }
}

/** The first sibling name beside `path` that nothing occupies. */
async function freeCopyPath(adapter: RestoreStorage, path: string, plannedAt: string): Promise<string> {
  for (let attempt = 1; attempt <= 99; attempt++) {
    const candidate = preRestoreCopyPath(path, plannedAt, attempt);
    if (!(await adapter.exists(candidate))) return candidate;
  }
  throw new Error(`no free pre-restore copy name beside ${path}`);
}

async function writeAndVerify(
  adapter: RestoreStorage,
  path: string,
  content: string,
  fingerprint: string,
  retries: number,
  writeNote?: (path: string, content: string) => Promise<void>
): Promise<{ ok: true; wrote: true } | { ok: false; wrote: boolean; problem: string; got?: string; stop: boolean }> {
  const parent = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
  let lastGot = "";
  /** True once any attempt got past its write call — bytes of ours may be on disk. */
  let wroteAny = false;

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      if (parent && typeof adapter.mkdir === "function" && !(await adapter.exists(parent))) {
        await adapter.mkdir(parent);
      }
      if (writeNote) await writeNote(path, content);
      else await adapter.write(path, content);
      wroteAny = true;
    } catch (err) {
      // A throw does not prove nothing landed: a retry can throw after an earlier
      // attempt wrote, and a single write can throw after writing part of the
      // text. Look at what is actually there.
      let onDisk: string | null = null;
      try {
        onDisk = (await adapter.exists(path)) ? await adapter.read(path) : null;
      } catch {
        onDisk = null;
      }
      if (onDisk === null) {
        // Nothing there: nothing to clean up.
        return { ok: false, wrote: wroteAny, stop: false, problem: `the note could not be written (${messageOf(err)})` };
      }
      // Empty, or a prefix of what we were writing: this is our own half-write.
      // Anything else arrived from somewhere else, and is not ours to remove.
      const ours = onDisk === "" || content.startsWith(onDisk);
      const suffix = ours ? "" : "; a different file appeared at this path and was left alone";
      return {
        ok: false,
        wrote: ours || wroteAny,
        stop: false,
        problem: `the note could not be written (${messageOf(err)})${suffix}`,
      };
    }

    let back: string;
    try {
      back = await adapter.read(path);
    } catch (err) {
      return { ok: false, wrote: true, stop: true, problem: `the note could not be read back after writing it (${messageOf(err)})` };
    }

    if (back === content && crc32(back) === fingerprint) return { ok: true, wrote: true };

    lastGot = back === "" ? "empty" : `${crc32(back)} (${utf8Length(back)} bytes)`;
    // §4.2b: a create can land an empty file. One rewrite is worth trying; a
    // second failure means the adapter is not storing what it is told.
  }

  return {
    ok: false,
    wrote: true,
    stop: true,
    problem: `the note did not read back as written: expected ${fingerprint} (${utf8Length(content)} bytes), got ${lastGot}`,
    got: lastGot,
  };
}

async function writeManifest(
  adapter: RestoreStorage,
  plan: RestorePlan,
  base: PreRestoreManifest
): Promise<{ path: string; text: string }> {
  let path = "";
  for (let attempt = 1; attempt <= 99 && !path; attempt++) {
    const name = `pre-restore-${plan.stamp}${attempt === 1 ? "" : `-${attempt}`}.json`;
    const candidate = `${plan.manifestFolder}/${name}`;
    if (!(await adapter.exists(candidate))) path = candidate;
  }
  if (!path) throw new Error(`no free manifest name in ${plan.manifestFolder}`);

  const manifest: PreRestoreManifest = { ...base, path };
  const text = JSON.stringify(manifest);

  if (typeof adapter.mkdir === "function" && !(await adapter.exists(plan.manifestFolder))) {
    await adapter.mkdir(plan.manifestFolder);
  }

  const tmp = `${path}.${tempToken()}.part`;
  try {
    await adapter.write(tmp, text);
    const back = await adapter.read(tmp);
    if (back !== text) throw new Error("the manifest did not read back as written");
    if (await adapter.exists(path)) throw new Error(`a manifest appeared while writing: ${path}`);
    await adapter.rename(tmp, path);
  } catch (err) {
    try {
      if (await adapter.exists(tmp)) await adapter.remove(tmp);
    } catch {
      /* keep the original failure */
    }
    throw err;
  }
  return { path, text };
}

function tempToken(): string {
  let out = "";
  while (out.length < 8) out += Math.floor(Math.random() * 0x100000000).toString(16).padStart(8, "0");
  return out.slice(0, 8);
}

// ---------------------------------------------------------------------------
// Undo
// ---------------------------------------------------------------------------

export interface UndoResult {
  ok: boolean;
  problems: string[];
  /** Notes removed, because their bytes were still the ones the restore wrote. */
  removed: string[];
  /** Notes left alone, with the reason (edited since, or unreadable). */
  kept: Array<{ path: string; reason: string }>;
  /** Notes the manifest names that are no longer there. */
  missing: string[];
  /** The settings the manifest carried, for the caller to write back. */
  settings: Record<string, unknown> | null;
  manifestPath: string;
}

/**
 * Remove exactly what a restore created.
 *
 * The manifest is untrusted input — it is a file on disk, possibly synced,
 * possibly edited — so its every path is validated again before anything is
 * deleted, and a record that claims `existedBefore` refuses the whole undo. A
 * note whose bytes no longer match what the restore wrote has been edited since
 * and is kept, by name: undo must not be a second way to lose a note (I4).
 */
export async function undoRestore(adapter: RestoreStorage, manifest: unknown): Promise<UndoResult> {
  const result: UndoResult = {
    ok: false,
    problems: [],
    removed: [],
    kept: [],
    missing: [],
    settings: null,
    manifestPath: "",
  };

  const data = manifest as Partial<PreRestoreManifest> | null;
  if (!plainObject(data) || data.kind !== PRE_RESTORE_KIND) {
    result.problems.push("That file is not a pre-restore manifest. Nothing was removed.");
    return result;
  }
  if (data.version !== PRE_RESTORE_VERSION) {
    result.problems.push(`The manifest was written by a version this build does not undo (v${String(data.version)}). Nothing was removed.`);
    return result;
  }
  if (!Array.isArray(data.willCreate)) {
    result.problems.push("The manifest has no list of created notes. Nothing was removed.");
    return result;
  }

  // Prefer the root the restore wrote under; fall back for a manifest written
  // before that field existed, where the two roots could only be equal.
  const root = normaliseRoot(
    (data as PreRestoreManifest).journalRoot ??
      (data.snapshot as PreRestoreManifest["snapshot"] | undefined)?.root,
  );
  result.manifestPath = typeof data.path === "string" ? data.path : "";
  // Only a plain object is settings; anything else is left out rather than handed
  // back to the caller as a number or a string it would then try to save.
  result.settings = plainObject(data.settings) ? data.settings : null;

  const records: ManifestNote[] = [];
  for (let i = 0; i < data.willCreate.length; i++) {
    const record = data.willCreate[i] as Partial<ManifestNote> | null;
    const label = `The manifest's created note ${i + 1}`;
    if (!plainObject(record) || typeof record.path !== "string") {
      result.problems.push(`${label} is damaged. Nothing was removed.`);
      continue;
    }
    const problem = pathProblem(record.path, true);
    if (problem) {
      result.problems.push(`${label} has a path this plugin will not remove: ${JSON.stringify(record.path)} ${problem}.`);
      continue;
    }
    if (outsideProblem(record.path, root)) {
      result.problems.push(`${label} ${JSON.stringify(record.path)} is outside the journal folder (${root}/).`);
      continue;
    }
    if (record.existedBefore !== false) {
      result.problems.push(`${label} (${JSON.stringify(record.path)}) claims it existed before the restore; undo never removes such a note.`);
      continue;
    }
    if (typeof record.fingerprint !== "string" || !/^[0-9a-f]{8}$/.test(record.fingerprint)) {
      result.problems.push(`${label} (${JSON.stringify(record.path)}) has no valid fingerprint, so it cannot be shown to be the restore's own note.`);
      continue;
    }
    records.push(record as ManifestNote);
  }

  // A manifest with one bad record refuses all of it: a partial undo described
  // by a damaged manifest is worse than no undo.
  if (result.problems.length) return result;

  for (const record of records) {
    let exists = false;
    try {
      exists = await adapter.exists(record.path);
    } catch (err) {
      result.kept.push({ path: record.path, reason: `the vault could not say whether it exists (${messageOf(err)})` });
      continue;
    }
    if (!exists) {
      result.missing.push(record.path);
      continue;
    }

    let current: string;
    try {
      current = await adapter.read(record.path);
    } catch (err) {
      result.kept.push({ path: record.path, reason: `it could not be read (${messageOf(err)})` });
      continue;
    }
    if (crc32(current) !== record.fingerprint) {
      result.kept.push({ path: record.path, reason: "you have edited it since the restore, so it was kept" });
      continue;
    }

    try {
      await adapter.remove(record.path);
      result.removed.push(record.path);
    } catch (err) {
      result.kept.push({ path: record.path, reason: `it could not be removed (${messageOf(err)})` });
    }
  }

  result.ok = result.problems.length === 0;
  return result;
}

function messageOf(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === "string" && error) return error;
  if (error && typeof error === "object" && "message" in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message) return message;
  }
  return "no reason given";
}
