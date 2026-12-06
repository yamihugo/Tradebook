import { crc32 } from "./snapshots";

/**
 * Which notes go into a snapshot — and, more importantly, which must not.
 *
 * Three rules decide the population, and each exists because of a documented
 * way a backup stops being a backup:
 *
 *  - **An empty read is not an empty note** (decision D3). Android can report a
 *    good file as `""` for minutes, and recording that would let retention throw
 *    away the last copy that held the text. Empty reads are returned in
 *    `emptyReads`, never in `notes`; the caller aborts the snapshot.
 *  - **A note open in an editor is not read at all.** Its buffer may be
 *    half-written, and an automatic snapshot has no business capturing that.
 *    Such notes are listed in `openInEditor` and left alone.
 *  - **A read that threw is a failure, not a note.** Failures are split into
 *    `undownloaded` (a placeholder the sync client has not fetched — retry
 *    later) and `unreadable` (damaged, or a reason the source could not
 *    classify). The distinction matters because only the second is "damaged";
 *    see `plans/backup-research.md` §4.2f. When a source provides no classifier,
 *    the reason is recorded as `unknown` — the collector will not guess that a
 *    failure is harmless.
 *
 * `fingerprintNotes` and `changedNotes` are the daily full pass from D2: a
 * size/mtime check decides *whether* to look, a content CRC decides *whether
 * anything changed*. They are pure and deterministic, so the same journal
 * always produces the same map and the same diff.
 *
 * The module is framework-free: it takes the three calls it needs from a vault
 * (`list`, `read`, `isOpenInEditor`) and nothing else, so the population rules
 * can be tested against a fake source.
 */

/** How a source explains a failed read. `unknown` means "it could not say". */
export type ReadFailureKind = "not-downloaded" | "damaged" | "unknown";

/**
 * The three calls this module needs from a vault.
 *
 * `classifyReadError` is optional: a source backed by Obsidian can inspect the
 * error (a missing placeholder vs. an I/O error) and answer `not-downloaded` or
 * `damaged`. A source that cannot tell must either omit it or return
 * `unknown`; the collector records that honestly instead of calling every
 * failure "damaged".
 */
export interface JournalSource {
  /** Vault-relative paths, in any order. Duplicates are ignored. */
  list(): readonly string[] | Promise<readonly string[]>;
  /** The note's text. May throw; an empty string is treated as an empty read. */
  read(path: string): string | Promise<string>;
  /** True when the note is open in a markdown editor right now. */
  isOpenInEditor?(path: string): boolean;
  /** Optional: say whether a failed read is a sync placeholder or real damage. */
  classifyReadError?(path: string, error: unknown): ReadFailureKind | undefined;
}

/** The part of the settings object the population rule uses. */
export interface JournalSettingsLike {
  /** Journal root, vault-relative. Defaults to `Tradebook`, as the plugin does. */
  tradesFolder?: string | null;
}

export interface CollectJournalInput {
  source: JournalSource;
  settings: JournalSettingsLike;
}

export interface CollectedNote {
  path: string;
  content: string;
}

export interface UnreadableNote {
  path: string;
  /** Human-readable reason, including the classification when there is one. */
  reason: string;
}

export interface JournalCollection {
  /** The notes a snapshot may contain. Sorted by path; never empty, never open. */
  notes: CollectedNote[];
  /** Notes whose read returned `""`. The caller aborts the snapshot (D3). */
  emptyReads: string[];
  /** Reads that failed because the file is not downloaded yet. Retry later. */
  undownloaded: string[];
  /** Notes skipped because an editor holds them. Listed, not included. */
  openInEditor: string[];
  /** Reads that failed for a reason other than "not downloaded". */
  unreadable: UnreadableNote[];
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Normalise a vault-relative root: forward slashes, no leading or trailing one. */
function normaliseRoot(root: string | null | undefined): string {
  return String(root ?? "Tradebook")
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
    .replace(/\/+$/, "");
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

function classifyFailure(source: JournalSource, path: string, error: unknown): ReadFailureKind {
  if (typeof source.classifyReadError !== "function") return "unknown";
  let kind: ReadFailureKind | undefined;
  try {
    kind = source.classifyReadError(path, error);
  } catch {
    return "unknown";
  }
  return kind === "not-downloaded" || kind === "damaged" ? kind : "unknown";
}

/**
 * Walk the journal and decide what a snapshot may include.
 *
 * Population, unchanged from the manual export: every `.md` under the journal
 * root, minus `<root>/_tradebook/` (backups, cache). `library/` is included on
 * purpose — it is where strategy notes and reviews live.
 *
 * Ordering is stable: paths are sorted before any read, so two runs over the
 * same vault return byte-identical arrays and read in the same order.
 */
export async function collectJournal(input: CollectJournalInput): Promise<JournalCollection> {
  const { source } = input;
  const root = normaliseRoot(input.settings?.tradesFolder);
  const prefix = root ? `${root}/` : "";
  const systemFolder = `${prefix}_tradebook/`;

  const listed = await source.list();
  const seen = new Set<string>();
  const paths: string[] = [];
  for (const raw of listed) {
    if (typeof raw !== "string") continue;
    const path = raw.replace(/\\/g, "/");
    if (!path.endsWith(".md")) continue;
    if (!path.startsWith(prefix)) continue;
    if (path.startsWith(systemFolder)) continue;
    if (seen.has(path)) continue;
    seen.add(path);
    paths.push(path);
  }
  paths.sort(compareStrings);

  const notes: CollectedNote[] = [];
  const emptyReads: string[] = [];
  const undownloaded: string[] = [];
  const openInEditor: string[] = [];
  const unreadable: UnreadableNote[] = [];

  for (const path of paths) {
    // Ask before reading: a note the editor holds may be mid-write, and a
    // snapshot must not capture a half-written buffer. A predicate that throws
    // is treated as "open", because skipping is the safe side of that question.
    if (typeof source.isOpenInEditor === "function") {
      let open = true;
      try {
        open = source.isOpenInEditor(path) === true;
      } catch {
        open = true;
      }
      if (open) {
        openInEditor.push(path);
        continue;
      }
    }

    let content: string;
    try {
      content = await source.read(path);
    } catch (error) {
      const kind = classifyFailure(source, path, error);
      const why = messageOf(error);
      if (kind === "not-downloaded") {
        undownloaded.push(path);
      } else if (kind === "damaged") {
        unreadable.push({ path, reason: `the file is damaged (${why})` });
      } else {
        unreadable.push({ path, reason: `the read failed for an unknown reason (${why})` });
      }
      continue;
    }

    if (typeof content !== "string") {
      unreadable.push({ path, reason: "the source returned no text for this note" });
      continue;
    }
    if (content === "") {
      // D3: an empty read is a storage state, not a fact about the note.
      emptyReads.push(path);
      continue;
    }
    notes.push({ path, content });
  }

  return { notes, emptyReads, undownloaded, openInEditor, unreadable };
}

/**
 * `path -> crc32(content)`. The CRC, not the length: an edit that swaps one
 * character for another keeps both size and mtime in some sync scenarios, and
 * only the bytes can see it (D2, `plans/backup-research.md` §4.2c).
 */
export function fingerprintNotes(notes: readonly CollectedNote[]): Record<string, string> {
  const sorted = [...notes].sort((a, b) => compareStrings(a.path, b.path));
  const out: Record<string, string> = {};
  for (const note of sorted) out[note.path] = crc32(note.content);
  return out;
}

export interface ChangedNotes {
  /** Paths present now and absent from the previous pass, sorted. */
  added: string[];
  /** Paths present in both whose content fingerprint differs, sorted. */
  changed: string[];
  /** Paths present before and absent now, sorted. */
  removed: string[];
}

/**
 * Diff two fingerprints. This is the daily full pass: it finds an added note, a
 * removed note, and an edit that left the file's length untouched.
 */
export function changedNotes(previous: Record<string, string>, next: Record<string, string>): ChangedNotes {
  const added: string[] = [];
  const changed: string[] = [];
  const removed: string[] = [];

  for (const path of Object.keys(next)) {
    if (!Object.prototype.hasOwnProperty.call(previous, path)) added.push(path);
    else if (previous[path] !== next[path]) changed.push(path);
  }
  for (const path of Object.keys(previous)) {
    if (!Object.prototype.hasOwnProperty.call(next, path)) removed.push(path);
  }

  added.sort(compareStrings);
  changed.sort(compareStrings);
  removed.sort(compareStrings);
  return { added, changed, removed };
}
