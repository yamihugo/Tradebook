/**
 * Where a backup copy goes when the trader names a folder outside the vault.
 *
 * Kept as one pure function so the rules can be tested without a filesystem:
 * the destination must be absolute, must not sit inside the vault (a copy there
 * dies with the vault, which is the whole point of the copy), and keeps the
 * backup's own file name so two copies are recognisably the same file.
 */

export interface CopyPlan {
  /** Absolute path of the file written by the plugin, inside the vault. */
  from: string;
  /** Absolute path the trader asked for. */
  to: string;
  /** The folder the trader named, normalised. */
  folder: string;
}

export type CopyPlanResult = { ok: true; plan: CopyPlan } | { ok: false; problem: string };

const WINDOWS_ABSOLUTE = /^[A-Za-z]:[\\/]/;

/** A folder the trader typed, or the reason it cannot be used. */
export function planCopyElsewhere(basePath: string, backupRelPath: string, folder: string): CopyPlanResult {
  const given = folder.trim();
  if (!given) return { ok: false, problem: "Type a folder first — for example /home/you/Documents/tradebook." };
  const absolute = given.startsWith("/") || WINDOWS_ABSOLUTE.test(given);
  if (!absolute) {
    return { ok: false, problem: "That is not a full path. Start with / (or C:\\ on Windows)." };
  }

  const separator = WINDOWS_ABSOLUTE.test(given) ? "\\" : "/";
  const normalFolder = given.replace(/[\\/]+$/, "");
  const base = basePath.replace(/[\\/]+$/, "");
  const insideVault = normalFolder === base || normalFolder.startsWith(base + separator);
  if (insideVault) {
    return {
      ok: false,
      problem: "That folder is inside this vault, so the copy would die with it. Choose somewhere else.",
    };
  }

  const name = backupRelPath.split(/[\\/]/).pop() ?? "tradebook-backup.json";
  return {
    ok: true,
    plan: {
      from: `${base}${separator}${backupRelPath.replace(/^[\\/]+/, "")}`,
      to: `${normalFolder}${separator}${name}`,
      folder: normalFolder,
    },
  };
}
