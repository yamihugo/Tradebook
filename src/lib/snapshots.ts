import type { TradebookSettings } from "../main";

/**
 * The snapshot: the copy TradeBook keeps of itself.
 *
 * It carries the settings, every note under the journal root, and the *paths* of
 * the prints those notes expect — never the image bytes. It is written once,
 * under a name that has never existed, and read back twice before the write is
 * called a success: once from the temporary name, once from the final one. The
 * second read is what closes the hole a rename opens on adapters where a rename
 * is a copy followed by a delete — there, a crash mid-rename leaves a truncated
 * file under a name a user would trust.
 *
 * The integrity block is four independent checks over the payload, so a
 * truncation has to beat all four to go unnoticed:
 *
 *  - `crc`      — CRC32 of the canonical JSON of everything except `integrity`;
 *  - `bytes`    — the UTF-8 length of the whole file, block included;
 *  - `notes`    — how many notes the array holds;
 *  - `noteChars`— the sum of every note's `content.length`.
 *
 * A file bearing a snapshot name either verifies or is refused (design I1). A v1
 * file has no block to check, so it is listed as a record and cannot be restored —
 * "restore anyway" on a file nothing has checked is how a snapshot stops being
 * evidence.
 *
 * This module is framework-free on purpose: it takes the five adapter calls it
 * needs and nothing else, so the write path can be tested against an in-memory
 * folder instead of a vault.
 */

export const SNAPSHOT_KIND = "tradebook-backup";
export const SNAPSHOT_VERSION = 2;

/** Why a snapshot was taken. Kept in the file so a report can say so later. */
export type SnapshotTrigger = "daily" | "manual" | "first-run" | "pre-restore";

export interface SnapshotNote {
  /** Path relative to the vault, exactly as the note lives today. */
  path: string;
  content: string;
}

export interface SnapshotCounts {
  accounts: number;
  archived: number;
  trades: number;
  payouts: number;
  deposits: number;
  prints: number;
}

export interface SnapshotIntegrity {
  algo: "crc32";
  /** Eight lowercase hex characters. */
  crc: string;
  /** UTF-8 length of the whole file, integrity block included. */
  bytes: number;
  notes: number;
  noteChars: number;
}

/**
 * The v2 file. Key order is part of the contract, not an accident of the object
 * literal: `counts` is written before `notes`, and `integrity` last. A file
 * truncated mid-`notes` therefore fails to parse at all, and a file whose notes
 * array was rewritten short still disagrees with `counts.trades` and with the
 * block — caught twice.
 */
export interface TradebookSnapshot {
  kind: typeof SNAPSHOT_KIND;
  version: typeof SNAPSHOT_VERSION;
  /** ISO 8601, UTC. Local time is only ever shown in the UI. */
  takenAt: string;
  pluginVersion: string;
  /** Four lowercase hex characters, from `localStorage`. Diagnostic only. */
  device: string;
  vault: string;
  /** The journal root at the time of writing; restore remaps paths from it. */
  root: string;
  trigger: SnapshotTrigger;
  settings: TradebookSettings;
  counts: SnapshotCounts;
  notes: SnapshotNote[];
  /** Paths the notes expect, no bytes. */
  prints: string[];
  integrity: SnapshotIntegrity;
}

export type SnapshotState = "verified" | "unreadable" | "damaged" | "unsupported" | "not-a-snapshot";

export interface SnapshotVerification {
  /** True only when every check passed. Nothing else is restorable. */
  ok: boolean;
  state: SnapshotState;
  /** The format version the file declares, when it declares one. */
  version?: number;
  /** Every failed check, in the order they ran. */
  problems: string[];
  /** The first problem, for a one-line message. */
  problem?: string;
  /** UTF-8 length of what was read, when it could be read. */
  bytes?: number;
  /** The parsed file, present whenever it parsed as one of ours. */
  snapshot?: TradebookSnapshot;
}

/** The five adapter calls this module needs. Structural, so a fake folder is enough. */
export interface SnapshotStorage {
  exists(path: string): Promise<boolean>;
  read(path: string): Promise<string>;
  write(path: string, data: string): Promise<void>;
  remove(path: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
}

// ---------------------------------------------------------------------------
// Fingerprinting
// ---------------------------------------------------------------------------

const utf8 = new TextEncoder();

/** UTF-8 byte length — what the file will actually occupy, not UTF-16 units. */
export function utf8Length(text: string): number {
  return utf8.encode(text).length;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** CRC32 of a string's UTF-8 bytes, as eight lowercase hex characters. */
export function crc32(text: string): string {
  const bytes = utf8.encode(text);
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return ((c ^ 0xffffffff) >>> 0).toString(16).padStart(8, "0");
}

// ---------------------------------------------------------------------------
// The empty-read guard (decision D3)
// ---------------------------------------------------------------------------

/**
 * Paths whose content came back as the empty string. An empty read is a storage
 * state, not a fact about the note: recording it would let retention delete the
 * last good copy that held the text. The caller calls this before building and
 * aborts per D3; `buildSnapshot` refuses regardless.
 */
export function emptyReads(notes: readonly SnapshotNote[]): string[] {
  const paths: string[] = [];
  for (const note of notes) {
    if (note && note.content === "") paths.push(note.path);
  }
  return paths;
}

/** Thrown instead of producing a snapshot that claims a note is empty. */
export class EmptyNoteReadError extends Error {
  readonly paths: string[];

  constructor(paths: string[]) {
    super(
      `refusing to snapshot: ${paths.length} note${paths.length === 1 ? "" : "s"} read as empty ` +
        `(${paths.slice(0, 3).join(", ")}${paths.length > 3 ? ", …" : ""}) — an empty read is not an empty note`
    );
    this.name = "EmptyNoteReadError";
    this.paths = paths;
  }
}

// ---------------------------------------------------------------------------
// Building
// ---------------------------------------------------------------------------

export interface SnapshotInput {
  settings: TradebookSettings;
  notes: SnapshotNote[];
  prints?: string[];
  /** Defaults to now. */
  takenAt?: Date | string;
  pluginVersion: string;
  /** Four hex characters; the naming token, not a secret. */
  device: string;
  vault: string;
  root: string;
  trigger?: SnapshotTrigger;
}

const TRIGGERS: readonly SnapshotTrigger[] = ["daily", "manual", "first-run", "pre-restore"];

function normaliseDevice(device: string): string {
  const value = typeof device === "string" ? device.trim().toLowerCase() : "";
  if (!/^[0-9a-f]{4}$/.test(value)) {
    throw new Error(`a snapshot needs a 4-character hex device id (got ${JSON.stringify(device)})`);
  }
  return value;
}

function isoUtc(when: Date | string): string {
  const date = typeof when === "string" ? new Date(when) : when;
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    throw new Error("a snapshot needs a valid takenAt date");
  }
  return date.toISOString();
}

function sortByPath(notes: readonly SnapshotNote[]): SnapshotNote[] {
  // The vault lists files in whatever order its adapter chose. Sorting makes the
  // same journal produce the same bytes, which is what a fingerprint can rest on.
  return [...notes]
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .map((note) => ({ path: note.path, content: note.content }));
}

/**
 * Build the file. Pure: the only clock read is a default `takenAt`, so a caller
 * that passes one gets identical bytes for identical input.
 *
 * Refuses outright when a note's content is empty — see `emptyReads`.
 */
export function buildSnapshot(input: SnapshotInput): TradebookSnapshot {
  const blanks = emptyReads(input.notes);
  if (blanks.length) throw new EmptyNoteReadError(blanks);

  const takenAt = isoUtc(input.takenAt ?? new Date());
  const device = normaliseDevice(input.device);
  const trigger = input.trigger ?? "daily";
  if (!TRIGGERS.includes(trigger)) throw new Error(`unknown snapshot trigger: ${String(trigger)}`);

  const notes = sortByPath(input.notes);
  const prints = [...new Set(input.prints ?? [])].sort();
  const settings = JSON.parse(JSON.stringify(input.settings)) as TradebookSettings;

  const payload: Omit<TradebookSnapshot, "integrity"> = {
    kind: SNAPSHOT_KIND,
    version: SNAPSHOT_VERSION,
    takenAt,
    pluginVersion: input.pluginVersion,
    device,
    vault: input.vault,
    root: input.root,
    trigger,
    settings,
    counts: {
      accounts: (settings.propAccounts ?? []).length,
      archived: (settings.archivedAccounts ?? []).length,
      trades: notes.length,
      payouts: (settings.payouts ?? []).length,
      deposits: (settings.deposits ?? []).length,
      prints: prints.length,
    },
    notes,
    prints,
  };

  // `crc` covers the payload without the block, so it does not include itself.
  const crc = crc32(JSON.stringify(payload));
  const noteChars = notes.reduce((sum, note) => sum + note.content.length, 0);

  // `bytes` is the length of the whole file, which includes its own decimal
  // digits. Settle the fixed point instead of guessing: each pass measures with
  // the previous value and stops as soon as the digits no longer move.
  let bytes = 0;
  let text = "";
  for (let pass = 0; pass < 4; pass++) {
    text = JSON.stringify({ ...payload, integrity: { algo: "crc32", crc, bytes, notes: notes.length, noteChars } });
    const measured = utf8Length(text);
    if (measured === bytes) break;
    bytes = measured;
  }
  const integrity: SnapshotIntegrity = { algo: "crc32", crc, bytes, notes: notes.length, noteChars };
  if (utf8Length(JSON.stringify({ ...payload, integrity })) !== bytes) {
    throw new Error("could not settle the snapshot's byte count");
  }
  return { ...payload, integrity };
}

// ---------------------------------------------------------------------------
// Verification
// ---------------------------------------------------------------------------

function damaged(problems: string[], bytes?: number): SnapshotVerification {
  return { ok: false, state: "damaged", problems, problem: problems[0], bytes };
}

function noteCharTotal(notes: unknown[]): number {
  let total = 0;
  for (const note of notes) {
    const content = (note as Partial<SnapshotNote> | null)?.content;
    if (typeof content === "string") total += content.length;
  }
  return total;
}

/**
 * Check a file's text against its own integrity block. This is the one place
 * the rules live: the writer calls it before and after the rename, restore
 * calls it before showing a summary, and the startup check calls it on the
 * newest file.
 *
 * `state` separates the three failures a user must not have conflated:
 * `unreadable` (not downloaded, permission — retry later), `damaged` (the bytes
 * are wrong), and `unsupported` (a newer file this build refuses to half-read).
 */
export function verifySnapshotText(raw: string): SnapshotVerification {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return damaged(["the file is not valid JSON — it was truncated or is not downloaded yet"]);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return damaged(["the file does not contain a backup object"]);
  }
  const data = parsed as Record<string, unknown>;
  if (data.kind !== SNAPSHOT_KIND) {
    return { ok: false, state: "not-a-snapshot", problems: ["that file was not written by TradeBook"], problem: "that file was not written by TradeBook" };
  }

  const version = data.version;
  if (typeof version !== "number" || !Number.isFinite(version)) {
    return damaged(["the file has no version number"]);
  }
  if (version > SNAPSHOT_VERSION) {
    return {
      ok: false,
      state: "unsupported",
      problems: [`the file was written by a newer version (v${version})`],
      problem: `the file was written by a newer version (v${version})`,
    };
  }

  const notes = data.notes;
  if (!Array.isArray(notes)) return damaged(["the file has no notes list"]);

  const bytes = utf8Length(raw);
  const noteCount = notes.length;
  const chars = noteCharTotal(notes);

  const declaredVersion = version;
  if (version < 2) {
    // v1 kept no block to check — no fingerprint, no byte count, no note count.
    // It is listed so the trader can see the file exists, and it is not restorable:
    // "restore anyway" on a file nothing has checked is how a snapshot stops being
    // evidence. No build of TradeBook ever shipped v1, so nothing is lost by it.
    return {
      ok: false,
      state: "unsupported",
      problems: ["this copy was written by an older TradeBook that kept no way to check it, so it is listed but not restored"],
      problem: "this copy was written by an older TradeBook that kept no way to check it, so it is listed but not restored",
      bytes,
      version: declaredVersion,
    };
  }

  const integrity = data.integrity as Partial<SnapshotIntegrity> | undefined;
  if (!integrity || typeof integrity !== "object" || Array.isArray(integrity)) {
    return damaged(
      ["the integrity block is missing — a v2 snapshot without it was truncated, and is not an older format"],
      bytes
    );
  }

  const problems: string[] = [];
  const payload: Record<string, unknown> = { ...data };
  delete payload.integrity;
  const computed = crc32(JSON.stringify(payload));

  if (integrity.algo !== "crc32") {
    problems.push(`the integrity block names an algorithm this build does not check (${String(integrity.algo)})`);
  }
  if (integrity.crc !== computed) {
    problems.push(`checksum mismatch: the file says ${String(integrity.crc)}, its contents give ${computed}`);
  }
  if (integrity.bytes !== bytes) {
    problems.push(`byte count mismatch: the file says ${String(integrity.bytes)}, it is ${bytes} bytes`);
  }
  if (integrity.notes !== noteCount) {
    problems.push(`note count mismatch: the file says ${String(integrity.notes)}, it holds ${noteCount}`);
  }
  if (integrity.noteChars !== chars) {
    problems.push(`note text mismatch: the file says ${String(integrity.noteChars)} characters, it holds ${chars}`);
  }
  const counts = data.counts as { trades?: unknown } | undefined;
  if (counts && typeof counts === "object" && typeof counts.trades === "number" && counts.trades !== noteCount) {
    problems.push(`incomplete: counts.trades says ${counts.trades}, the notes list holds ${noteCount}`);
  }

  if (problems.length) return { ok: false, state: "damaged", problems, problem: problems[0], bytes, version: declaredVersion };
  return {
    ok: true,
    state: "verified",
    problems: [],
    bytes,
    version: declaredVersion,
    snapshot: data as unknown as TradebookSnapshot,
  };
}

/** Read a file and verify it. A read failure is `unreadable`, never `damaged`. */
export async function verifySnapshotFile(adapter: SnapshotStorage, path: string): Promise<SnapshotVerification> {
  let raw: string;
  try {
    raw = await adapter.read(path);
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      state: "unreadable",
      problems: [`the file could not be read (${why}) — it may not be downloaded yet`],
      problem: `the file could not be read (${why})`,
    };
  }
  return verifySnapshotText(raw);
}

// ---------------------------------------------------------------------------
// Naming
// ---------------------------------------------------------------------------

/** `2026-12-01-091402Z` — UTC, because two devices in two timezones sort together. */
export function snapshotStamp(when: Date | string): string {
  const date = typeof when === "string" ? new Date(when) : when;
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) throw new Error("a snapshot name needs a valid date");
  const p = (n: number, width = 2) => String(n).padStart(width, "0");
  return (
    `${date.getUTCFullYear()}-${p(date.getUTCMonth() + 1)}-${p(date.getUTCDate())}-` +
    `${p(date.getUTCHours())}${p(date.getUTCMinutes())}${p(date.getUTCSeconds())}Z`
  );
}

/**
 * The file name. The device token makes a same-second collision between two
 * machines impossible without a lock; the counter covers the one case the token
 * cannot — the same machine asked twice in the same second.
 */
export function snapshotFilename(when: Date | string, device: string, attempt = 1): string {
  const stem = `tradebook-snapshot-${snapshotStamp(when)}-${normaliseDevice(device)}`;
  return attempt <= 1 ? `${stem}.json` : `${stem}-${attempt}.json`;
}

/** Eight random hex characters. Kept out of the final name; only a temp carries it. */
function tempToken(): string {
  let out = "";
  while (out.length < 8) out += Math.floor(Math.random() * 0x100000000).toString(16).padStart(8, "0");
  return out.slice(0, 8);
}

export interface SnapshotWriteResult {
  path: string;
  name: string;
  /** UTF-8 bytes on disk. */
  bytes: number;
  integrity: SnapshotIntegrity;
}

/**
 * Write one snapshot and prove it landed.
 *
 * 1. Refuse a snapshot that does not verify in memory (a caller cannot hand us a
 *    file that claims a checksum its contents do not have).
 * 2. Pick a name nothing occupies, and a temp carrying a random token, so two
 *    devices cannot delete each other's in-flight write.
 * 3. Write, read back, verify.
 * 4. Probe the final name again, then rename.
 * 5. Read the *final* name and verify again. If that fails, delete it and throw:
 *    the name was fresh, so the file is ours, and a truncated snapshot must
 *    never be left looking valid (I1).
 *
 * Nothing here overwrites: a name that appears between the probe and the rename
 * is refused, not replaced.
 */
export async function writeSnapshot(
  adapter: SnapshotStorage,
  folder: string,
  snapshot: TradebookSnapshot
): Promise<SnapshotWriteResult> {
  const json = JSON.stringify(snapshot);
  const inMemory = verifySnapshotText(json);
  if (inMemory.state !== "verified") {
    throw new Error(`refusing to write a snapshot that does not verify: ${inMemory.problem ?? "unknown problem"}`);
  }

  let name = "";
  for (let attempt = 1; attempt <= 99; attempt++) {
    const candidate = snapshotFilename(snapshot.takenAt, snapshot.device, attempt);
    if (!(await adapter.exists(`${folder}/${candidate}`))) {
      name = candidate;
      break;
    }
  }
  if (!name) throw new Error(`could not find a free snapshot name in ${folder}`);

  const finalPath = `${folder}/${name}`;
  let tmpPath = "";
  for (let i = 0; i < 50; i++) {
    const candidate = `${finalPath}.${tempToken()}.part`;
    if (!(await adapter.exists(candidate))) {
      tmpPath = candidate;
      break;
    }
  }
  if (!tmpPath) throw new Error(`could not find a free temporary name beside ${finalPath}`);

  let renamed = false;
  try {
    await adapter.write(tmpPath, json);

    const tempBack = await adapter.read(tmpPath);
    const tempCheck = verifySnapshotText(tempBack);
    if (tempCheck.state !== "verified") {
      throw new Error(`the snapshot did not read back intact from its temporary name: ${tempCheck.problem ?? "unknown problem"}`);
    }

    // The name was checked before the write; check it again at the last moment,
    // because a stale listing is exactly how two writers used to collide.
    if (await adapter.exists(finalPath)) {
      throw new Error(`refusing to overwrite a snapshot that appeared while writing: ${name}`);
    }
    await adapter.rename(tmpPath, finalPath);
    renamed = true;

    const finalCheck = await verifySnapshotFile(adapter, finalPath);
    if (finalCheck.state !== "verified") {
      throw new Error(
        `the snapshot did not read back intact from its final name (${name}): ${finalCheck.problem ?? "unknown problem"}`
      );
    }
  } catch (err) {
    if (renamed) {
      // The name was fresh, so whatever is there is the file this call wrote.
      try {
        await adapter.remove(finalPath);
      } catch {
        /* the rename's own failure or the read-back's is the error worth keeping */
      }
    }
    try {
      if (await adapter.exists(tmpPath)) await adapter.remove(tmpPath);
    } catch {
      /* keep the original failure, not the cleanup's */
    }
    throw err;
  }

  return { path: finalPath, name, bytes: utf8Length(json), integrity: snapshot.integrity };
}
