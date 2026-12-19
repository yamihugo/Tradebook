import { normalizePath, type App, type TFile } from "obsidian";
import type { PrintEntry, Trade } from "../types";
import { parseTradeFromMarkdown } from "../storage";
import {
  resolveTradeScreenshotFile,
  tradeScreenshotEntries,
  tradeScreenshotTarget,
  type TradeScreenshotHost,
} from "./tradeScreenshotResolver";

/**
 * Print ownership, read from the record instead of the convenience cache.
 *
 * `print-groups/` lives at the vault root and is deliberately outside the
 * journal tree a backup copies. So after a restore the queue sidecars can be
 * gone while the trade notes — and the images the user kept — are still there.
 * Pruning that trusted only the sidecars would trash every restored print the
 * notes point at. The note is the record: any image a trade note references
 * through `screenshot:` or `screenshots:` is owned and must never be pruned,
 * whatever the queue believes.
 */

/** Minimal host contract: a vault, the journal root, and link candidates. */
export interface PrintReferenceHost {
  app: App;
  getTradesFolder?(): string;
  attachmentCandidates?(target: string, date?: string): string[];
}

type ScreenshotTrade = Pick<Trade, "id" | "date" | "screenshot" | "screenshots">;

/**
 * Candidate paths for a bare filename when the host does not provide its own
 * resolver. Mirrors the journal layout; explicit paths in the note win before
 * this is consulted.
 */
function fallbackCandidates(root: string, target: string, date?: string): string[] {
  if (!root) return [];
  const year = /^(\d{4})-/.exec(date || "")?.[1];
  const out: string[] = [];
  if (year) out.push(`${root}/${year}/attachments/${target}`);
  out.push(`${root}/${target}`);
  out.push(`${root}/prints/${target}`);
  return out;
}

function normalized(path: string): string {
  return normalizePath(path.replace(/^\/+/, ""));
}

function resolverHost(host: PrintReferenceHost, root: string): TradeScreenshotHost {
  return {
    app: host.app,
    getTradesFolder: host.getTradesFolder?.bind(host),
    attachmentCandidates: (target, date) =>
      host.attachmentCandidates?.(target, date) ?? fallbackCandidates(root, target, date),
  };
}

/**
 * Every vault path one trade note claims as evidence.
 *
 * Both the literal target and the file the shared resolver lands on are
 * returned: the literal path covers a print that is present but not indexed
 * yet, and the resolved path covers a link that needed the note-aware fallback
 * (renamed date format, attachment folder move).
 */
export function tradeReferencedPrintPaths(host: PrintReferenceHost, trade: ScreenshotTrade): Set<string> {
  const root = host.getTradesFolder?.() ?? "";
  const resolver = resolverHost(host, root);
  const paths = new Set<string>();
  // `screenshot:` and `screenshots:` are two separate references. The resolver
  // entry point prefers the structured list when it exists, so read the scalar
  // as well: a note that carries both must protect both, or pruning could
  // delete the one the list happens to omit.
  const links = new Set<string>();
  for (const { entry } of tradeScreenshotEntries(trade)) {
    const link = (entry.file || "").trim();
    if (link) links.add(link);
  }
  const scalar = (trade.screenshot || "").trim();
  if (scalar && scalar.toLowerCase() !== "added") {
    for (const piece of scalar.split(/[,;\n]+/)) {
      const link = piece.trim();
      if (link) links.add(link);
    }
  }
  const noteFolder = trade.id.includes("/") ? trade.id.slice(0, trade.id.lastIndexOf("/")) : "";
  const exists = (path: string): boolean => {
    try {
      return !!host.app?.vault?.getAbstractFileByPath?.(path);
    } catch {
      return false;
    }
  };

  for (const link of links) {
    const target = tradeScreenshotTarget(link);
    if (target) {
      const given = normalized(target);
      const candidates = new Set<string>([given]);
      // A note may already carry the journal folder ("Tradebook/print-inbox/…").
      // Adding the root again produced "Tradebook/Tradebook/…" — a path nothing
      // can ever be found at, reported back to the trader as a missing image.
      if (root && !given.startsWith(`${normalized(root)}/`)) candidates.add(normalized(`${root}/${target}`));
      if (noteFolder) candidates.add(normalized(`${noteFolder}/${target}`));
      // A bare filename is also how older notes point at the year's attachment
      // folder ("2026/attachments/…"). Not trying it reported a print that is
      // sitting right there as missing.
      if (!given.includes("/") && root) {
        const year = /^(\d{4})-/.exec(trade.date || "")?.[1];
        if (year) {
          candidates.add(normalized(`${root}/${year}/attachments/${target}`));
          candidates.add(normalized(`${root}/${year}/prints/${target}`));
        }
      }

      // Keep the ones that are actually here. If none is, keep the literal path so
      // a genuinely missing print is still named once, not three times.
      const here = [...candidates].filter(exists);
      if (here.length) for (const path of here) paths.add(path);
      else paths.add(given);
    }
    const resolved = resolveTradeScreenshotFile(resolver, trade, link);
    if (resolved) paths.add(normalized(resolved.path));
  }
  return paths;
}

/**
 * Scan every note the journal owns and collect the print paths they reference.
 *
 * The scan is deliberately by content, not by `loadTrades()`: a note can carry
 * a screenshot reference while its trade line is incomplete (a hand edit, a
 * partially restored backup), and that reference is still evidence. The
 * `_tradebook/` system folder is skipped — backups are copies, not records —
 * so a stale snapshot never keeps an otherwise orphaned print alive.
 *
 * Read failures throw: pruning fails closed rather than deleting a print whose
 * owning note could not be consulted.
 */
export async function collectNoteReferencedPrintPaths(host: PrintReferenceHost): Promise<Set<string>> {
  const root = host.getTradesFolder?.() ?? "";
  const paths = new Set<string>();
  // Fail closed. An unknown root used to return an empty set, and an empty set
  // reads downstream as "no trade references any print", which is exactly the
  // sentence that let a clear take 120 files on 18 December 2025 with 54 of them
  // still named by trades. "I cannot tell" must stop the caller, never reassure it.
  if (!root) {
    throw new Error("TradeBook cannot tell which prints the trades still use, so nothing will be deleted.");
  }
  const prefix = `${normalized(root)}/`;
  const systemPrefix = `${prefix}_tradebook/`;
  const vault = host.app.vault;
  const files: TFile[] = typeof vault.getMarkdownFiles === "function"
    ? vault.getMarkdownFiles()
    : vault.getFiles().filter((file) => file.extension === "md");
  for (const file of files) {
    if (file.extension !== "md") continue;
    const notePath = normalized(file.path);
    if (!notePath.startsWith(prefix) || notePath.startsWith(systemPrefix)) continue;
    let markdown: string;
    try {
      markdown = await vault.cachedRead(file);
    } catch (error) {
      throw new Error(`Cannot read ${file.path} to check which prints it owns: ${String(error)}`);
    }
    const partial = parseTradeFromMarkdown(markdown);
    const screenshots = partial.screenshots;
    if (!partial.screenshot && !(Array.isArray(screenshots) && screenshots.length)) continue;
    const trade: ScreenshotTrade = {
      id: file.path,
      date: partial.date ?? "",
      screenshot: partial.screenshot ?? "",
      screenshots: screenshots as PrintEntry[] | undefined,
    };
    for (const path of tradeReferencedPrintPaths(host, trade)) paths.add(path);
  }
  return paths;
}

/** True when this exact queue image is owned by a note. */
export function noteReferencesPrint(referenced: ReadonlySet<string>, imagePath: string): boolean {
  if (!imagePath) return false;
  return referenced.has(normalized(imagePath));
}
