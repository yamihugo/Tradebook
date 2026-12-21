import { TFile, normalizePath, type App, type TAbstractFile } from "obsidian";

export type PrintInboxSource = "paste" | "drop" | "file";
export type PrintInboxStatus = "unassigned";

export interface PrintInboxEntry {
  id: string;
  capturedAt: string;
  journalDate: string;
  imagePath: string;
  /** Exact sidecar discovered or created for this entry. Never derive it from editable metadata. */
  metadataPath: string;
  title: string;
  note?: string;
  source: PrintInboxSource;
  status: PrintInboxStatus;
}

export interface PrintInboxGroup {
  date: string;
  entries: PrintInboxEntry[];
}

const SAFE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp", "gif"]);
const SAFE_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

export function printInboxRoot(root: string): string {
  return normalizePath(`${root || "Tradebook"}/print-inbox`);
}

export function printInboxDayFolder(root: string, journalDate: string): string {
  return normalizePath(`${printInboxRoot(root)}/${journalDate}`);
}

export function imageExtension(type: string, name = ""): string {
  const fromName = name.toLowerCase().split(".").pop() ?? "";
  if (SAFE_EXTENSIONS.has(fromName)) return fromName === "jpeg" ? "jpg" : fromName;
  if (type === "image/jpeg") return "jpg";
  if (type === "image/webp") return "webp";
  if (type === "image/gif") return "gif";
  return "png";
}

function safeTitle(name: string): string {
  return (name || "Print")
    .replace(/\.[^.]+$/, "")
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80) || "Print";
}

function stamp(capturedAt: string): string {
  const date = new Date(capturedAt);
  if (Number.isNaN(date.getTime())) return "00-00-00";
  return [date.getUTCHours(), date.getUTCMinutes(), date.getUTCSeconds()]
    .map((n) => String(n).padStart(2, "0"))
    .join("-");
}

export function printInboxImagePath(root: string, journalDate: string, capturedAt: string, name: string, type = "image/png"): string {
  return normalizePath(`${printInboxDayFolder(root, journalDate)}/${stamp(capturedAt)} ${safeTitle(name)}.${imageExtension(type, name)}`);
}

export function printInboxMarkdown(entry: PrintInboxEntry): string {
  const quote = (value: string): string => `'${String(value).replace(/'/g, "''")}'`;
  return [
    "---",
    "type: print",
    `id: ${quote(entry.id)}`,
    `captured_at: ${quote(entry.capturedAt)}`,
    `journal_date: ${quote(entry.journalDate)}`,
    `image: ${quote(entry.imagePath)}`,
    `title: ${quote(entry.title)}`,
    `source: ${entry.source}`,
    `status: ${entry.status}`,
    ...(entry.note
      ? entry.note.includes("\n")
        ? [`note_json: ${JSON.stringify(entry.note)}`]
        : [`note: ${quote(entry.note)}`]
      : []),
    "---",
    "",
    `# ${entry.title}`,
    "",
    entry.note ? entry.note : "",
    "",
  ].join("\n");
}

function yamlRawValue(frontmatter: string, key: string): string {
  const line = frontmatter.split(/\r?\n/).find((x) => new RegExp(`^${key}:`).test(x));
  if (!line) return "";
  return line.slice(key.length + 1).trim();
}

function yamlValue(frontmatter: string, key: string): string {
  const raw = yamlRawValue(frontmatter, key);
  if (!raw) return "";
  if (raw.startsWith("'") && raw.endsWith("'")) return raw.slice(1, -1).replace(/''/g, "'");
  return raw.replace(/^"|"$/g, "");
}

function jsonValue(frontmatter: string, key: string): string {
  const raw = yamlRawValue(frontmatter, key);
  if (!raw) return "";
  try {
    const value: unknown = JSON.parse(raw);
    return typeof value === "string" ? value : "";
  } catch {
    return "";
  }
}

export function parsePrintInboxMarkdown(markdown: string, fallbackId = "", metadataPath = ""): PrintInboxEntry | null {
  const match = /^---\n([\s\S]*?)\n---/.exec(markdown.replace(/\r/g, ""));
  if (!match || yamlValue(match[1], "type") !== "print") return null;
  const imagePath = yamlValue(match[1], "image");
  const capturedAt = yamlValue(match[1], "captured_at");
  const journalDate = yamlValue(match[1], "journal_date");
  if (!imagePath || !capturedAt || !journalDate) return null;
  return {
    id: yamlValue(match[1], "id") || fallbackId,
    capturedAt,
    journalDate,
    imagePath,
    metadataPath: normalizePath(metadataPath || imagePath.replace(/\.[^.]+$/, ".md")),
    title: yamlValue(match[1], "title") || imagePath.split("/").pop()?.replace(/\.[^.]+$/, "") || "Print",
    note: jsonValue(match[1], "note_json") || yamlValue(match[1], "note") || undefined,
    source: (yamlValue(match[1], "source") || "file") as PrintInboxSource,
    status: "unassigned",
  };
}

export function isSafePrintInboxEntry(root: string, entry: Pick<PrintInboxEntry, "imagePath" | "metadataPath">): boolean {
  if (!entry.imagePath || !entry.metadataPath) return false;
  if (entry.imagePath.split(/[\\/]/).includes("..") || entry.metadataPath.split(/[\\/]/).includes("..")) return false;
  const prefix = `${printInboxRoot(root)}/`;
  const imagePath = normalizePath(entry.imagePath);
  const metadataPath = normalizePath(entry.metadataPath);
  if (!imagePath.startsWith(prefix) || !metadataPath.startsWith(prefix)) return false;
  const extension = imagePath.split(".").pop()?.toLowerCase() ?? "";
  if (!SAFE_EXTENSIONS.has(extension) || extension === "jpeg") return false;
  return metadataPath === imagePath.replace(/\.[^.]+$/, ".md");
}

export function groupPrintInboxEntries(entries: PrintInboxEntry[]): PrintInboxGroup[] {
  const groups = new Map<string, PrintInboxEntry[]>();
  for (const entry of [...entries].sort((a, b) => b.capturedAt.localeCompare(a.capturedAt))) {
    const list = groups.get(entry.journalDate) ?? [];
    list.push(entry);
    groups.set(entry.journalDate, list);
  }
  return [...groups.entries()].sort(([a], [b]) => b.localeCompare(a)).map(([date, grouped]) => ({ date, entries: grouped }));
}

async function ensureDir(app: App, dir: string): Promise<void> {
  const parts = normalizePath(dir).split("/").filter(Boolean);
  let current = "";
  for (const part of parts) {
    current = current ? `${current}/${part}` : part;
    if (!app.vault.getAbstractFileByPath(current)) {
      try { await app.vault.createFolder(current); } catch { /* concurrent creation */ }
    }
  }
}

export async function savePrintInboxEntry(
  app: App,
  root: string,
  file: File,
  journalDate: string,
  source: PrintInboxSource,
  capturedAt = new Date().toISOString(),
): Promise<PrintInboxEntry> {
  if (!SAFE_IMAGE_TYPES.has(file.type)) throw new Error("Print Queue accepts PNG, JPEG, WebP, or GIF images only.");
  const folder = printInboxDayFolder(root, journalDate);
  await ensureDir(app, folder);
  const id = `print-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const title = safeTitle(file.name);
  const imagePath = printInboxImagePath(root, journalDate, capturedAt, `${title}-${id}`, file.type);
  const sidecarPath = imagePath.replace(/\.[^.]+$/, ".md");
  await app.vault.createBinary(imagePath, await file.arrayBuffer());
  const entry: PrintInboxEntry = { id, capturedAt, journalDate, imagePath, metadataPath: sidecarPath, title, source, status: "unassigned" };
  try {
    await app.vault.create(sidecarPath, printInboxMarkdown(entry));
  } catch (error) {
    const createdImage = app.vault.getAbstractFileByPath(imagePath);
    if (createdImage) {
      // Not Vault.delete: an image we clean up after a failed write should still
      // follow the user's deletion setting, the same as every other print.
      try { await app.fileManager.trashFile(createdImage); }
      catch (rollbackError) { console.error("[tradebook] failed to roll back orphaned Print Queue image", rollbackError); }
    }
    throw error;
  }
  return entry;
}

export async function listPrintInboxEntries(app: App, root: string): Promise<PrintInboxEntry[]> {
  const prefix = `${printInboxRoot(root)}/`;
  const candidates = typeof app.vault.getMarkdownFiles === "function"
    ? app.vault.getMarkdownFiles()
    : app.vault.getFiles().filter((file) => file.extension === "md");
  const files = candidates.filter((file) => file.path.startsWith(prefix));
  const entries: PrintInboxEntry[] = [];
  for (const file of files) {
    const parsed = parsePrintInboxMarkdown(await app.vault.cachedRead(file), file.path, file.path);
    if (parsed && isSafePrintInboxEntry(root, parsed)) entries.push(parsed);
  }
  return entries;
}

export async function updatePrintInboxEntry(app: App, root: string, entry: PrintInboxEntry): Promise<void> {
  if (!isSafePrintInboxEntry(root, entry)) throw new Error("Print Queue entry path is invalid.");
  const sidecar = app.vault.getAbstractFileByPath(entry.metadataPath);
  if (!(sidecar instanceof TFile)) throw new Error("Print metadata file is missing.");
  await app.vault.modify(sidecar, printInboxMarkdown(entry));
}

/**
 * Move one queue print — its sidecar and its image — to the trash.
 *
 * This primitive deletes files; it does not decide ownership. A bulk caller
 * that prunes by date must exclude every image a trade note references first
 * (`collectNoteReferencedPrintPaths` in `printReferences.ts`): `print-groups/`
 * sits at the vault root and is not part of a backup, so a sidecar can never be
 * the only record that a print is owned.
 */
export async function deletePrintInboxEntry(app: App, root: string, entry: PrintInboxEntry): Promise<void> {
  if (!isSafePrintInboxEntry(root, entry)) throw new Error("Print Queue entry path is invalid.");
  const image = app.vault.getAbstractFileByPath(entry.imagePath);
  const sidecar = app.vault.getAbstractFileByPath(entry.metadataPath);
  if (image && !(image instanceof TFile)) throw new Error("Print image path is not a file.");
  if (sidecar && !(sidecar instanceof TFile)) throw new Error("Print metadata path is not a file.");
  const sidecarText = sidecar instanceof TFile ? await app.vault.cachedRead(sidecar) : "";

  // Clearing the queue takes a print out of the queue; it never destroys it.
  // A screenshot is the trader's evidence, and the ownership check that decides
  // whether it may leave can be wrong — a journal folder that has not loaded, a
  // note the index is still catching up on. So the file is moved into the
  // journal's own set-aside folder, where it can be put back, instead of being
  // handed to the trash. On 18 December 2025 a clear took 120 files, 54 of them
  // still named by trades; those were only recovered because the vault happened
  // to be under version control.
  const aside = printQueueSetAsideFolder(root);
  try {
    if (typeof app.vault.rename === "function") {
      if (!app.vault.getAbstractFileByPath(aside)) await app.vault.createFolder(aside);
      if (sidecar instanceof TFile) await app.vault.rename(sidecar, `${aside}/${sidecar.name}`);
      if (image instanceof TFile) await app.vault.rename(image, `${aside}/${image.name}`);
      return;
    }
  } catch (error) {
    if (sidecarText) {
      try { await app.vault.create(entry.metadataPath, sidecarText); }
      catch (rollbackError) { console.error("[tradebook] failed to restore Print Queue metadata", rollbackError); }
    }
    throw error;
  }

  if (sidecar instanceof TFile) await app.fileManager.trashFile(sidecar);
  try {
    if (image instanceof TFile) await app.fileManager.trashFile(image);
  } catch (error) {
    if (sidecarText) {
      try { await app.vault.create(entry.metadataPath, sidecarText); }
      catch (rollbackError) { console.error("[tradebook] failed to restore Print Queue metadata", rollbackError); }
    }
    throw error;
  }
}

/**
 * How long a cleared print is held before it is forgotten for good.
 *
 * The set-aside folder is an undo, not an archive: two weeks is long enough to
 * notice a screenshot went missing, and short enough that a trader who clears
 * every day is not carrying months of dead images.
 */
export const PRINT_QUEUE_SET_ASIDE_DAYS = 14;

/** The set-aside folder for cleared prints, one folder per day. */
export function printQueueSetAsideFolder(root: string, now: Date = new Date()): string {
  const base = (root || "").replace(/\/+$/, "");
  const day = now.toISOString().slice(0, 10);
  return base ? `${base}/_tradebook/queue-trash/${day}` : `_tradebook/queue-trash/${day}`;
}

/**
 * Forget the set-aside prints whose day has passed.
 *
 * Runs before a clear and on load, so the folder holds a rolling two weeks and
 * never becomes a second vault. A failure here must never stop the clear: the
 * newest files are the ones with any chance of mattering.
 */
export async function pruneQueueSetAside(
  app: App,
  root: string,
  now: Date = new Date(),
  keepDays: number = PRINT_QUEUE_SET_ASIDE_DAYS,
): Promise<string[]> {
  const base = (root || "").replace(/\/+$/, "");
  const parent = base ? `${base}/_tradebook/queue-trash` : `_tradebook/queue-trash`;
  const folder = app.vault.getAbstractFileByPath(parent) as unknown as { children?: unknown[] } | null;
  // Duck-typed on purpose: a folder is a path with children, and requiring the
  // class identity here would make every caller — including test doubles —
  // depend on an obsidian export that has nothing to do with the rule.
  if (!folder || !Array.isArray(folder.children)) return [];

  const cutoff = new Date(now.getTime() - keepDays * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const removed: string[] = [];
  type Node = TAbstractFile & { children?: unknown[] };
  for (const child of folder.children as Node[]) {
    const name = (child as unknown as { name?: string }).name ?? "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(name) || name >= cutoff) continue;
    if (!Array.isArray(child.children)) continue;
    for (const grandchild of [...child.children] as Node[]) {
      try { await app.fileManager.trashFile(grandchild); removed.push(grandchild.path); }
      catch (error) { console.error("[tradebook] could not forget a set-aside print", error); }
    }
    try { await app.fileManager.trashFile(child); } catch { /* the day folder may already be empty */ }
  }
  return removed;
}
