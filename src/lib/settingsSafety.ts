/**
 * Keeping the settings file safe across an update.
 *
 * `data.json` holds the accounts, the payouts and every preference. It is the one
 * file an update replaces, and the one file whose loss is not recoverable from the
 * vault. Two things follow:
 *
 *  - before a version changes the shape of it, the file it is replacing is kept;
 *  - if the file cannot be read at all (the usual shape of a sync conflict is a
 *    truncated JSON), the copy is kept before anything starts from defaults, and
 *    the trader is told where it went.
 *
 * Both are best-effort by design: a failure to keep a copy must never be the
 * reason a journal does not open.
 */

/** The slice of Obsidian's adapter this needs — a real adapter satisfies it. */
export interface FileAdapter {
  exists(path: string): Promise<boolean>;
  read(path: string): Promise<string>;
  write(path: string, data: string): Promise<void>;
}

/**
 * Is this a version change, or the same version reopening its own file?
 *
 * An absent stamp is *not* a version change: a first install has nothing worth
 * keeping, and a file written before this field existed would otherwise be
 * snapshotted on every single reload.
 */
export function shouldSnapshotBeforeUpdate(writtenBy: unknown, current: string): boolean {
  return typeof writtenBy === "string" && writtenBy.trim().length > 0 && writtenBy !== current;
}

/**
 * The name of the copy to take, or null for "leave it alone".
 *
 * A stamped file is copied when the version differs. An unstamped one is a file
 * written by 1.1.2 or earlier: the version rule cannot fire on the very update
 * that introduces it, so that file gets one copy under a fixed name — fixed, so a
 * reload does not make another one.
 */
export function preUpdateName(writtenBy: unknown, current: string): string | null {
  if (shouldSnapshotBeforeUpdate(writtenBy, current)) return `data.pre-update-${String(writtenBy)}.json`;
  const unstamped = writtenBy === undefined || writtenBy === null || writtenBy === "";
  return unstamped ? "data.pre-update-from-unknown.json" : null;
}

/** A file-safe stamp: no colons or dots, sorts in time order. */
export function snapshotStamp(now: number): string {
  return new Date(now).toISOString().replace(/[:.]/g, "-");
}

/**
 * Copy `source` to `target`. True only when the copy really landed.
 *
 * Never throws: the caller is in the middle of loading a plugin, and a journal
 * that opens without its copy is better than one that does not open.
 */
export async function keepCopy(adapter: FileAdapter, source: string, target: string): Promise<boolean> {
  try {
    if (!(await adapter.exists(source))) return false;
    const text = await adapter.read(source);
    await adapter.write(target, text);
    return true;
  } catch {
    return false;
  }
}

/**
 * A settings file that cannot be read is still worth keeping: it is the only
 * place the accounts existed, and a JSON parser's complaint is not proof that
 * every byte is lost (a truncated tail keeps everything above it).
 */
export async function keepUnreadable(adapter: FileAdapter, source: string, target: string): Promise<boolean> {
  try {
    if (!(await adapter.exists(source))) return false;
    const text = await adapter.read(source);
    await adapter.write(target, text);
    return true;
  } catch {
    // The read itself failed. Moving the file is the last resort, and it is only
    // attempted when the adapter can rename.
    const renaming = adapter as FileAdapter & { rename?: (from: string, to: string) => Promise<void> };
    try {
      if (typeof renaming.rename !== "function") return false;
      await renaming.rename(source, target);
      return true;
    } catch {
      return false;
    }
  }
}
