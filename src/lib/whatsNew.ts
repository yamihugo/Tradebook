/**
 * Release notes, as data next to the code.
 *
 * The modal and `CHANGELOG.md` are two renderings of the same release, so an
 * entry is only added here in the same commit that adds its changelog section.
 * The chrome around it (headline, groups, caps) follows
 * `decisions/2026-11-30-whats-new-evidence.md`: one plain headline, at most five
 * bullets across Added / Improved / Fixed, at most two screenshots, and a
 * cumulative window of at most ten items between the last seen version and the
 * running one.
 *
 * This module deliberately has no Obsidian import: everything here is pure and
 * unit-tested without a vault.
 */

export type WhatsNewGroupId = "added" | "improved" | "fixed";

export interface WhatsNewGroup {
  id: WhatsNewGroupId;
  label: string;
}

/** Fixed order. A group with no items is not rendered. */
export const WHATS_NEW_GROUPS: readonly WhatsNewGroup[] = [
  { id: "added", label: "Added" },
  { id: "improved", label: "Improved" },
  { id: "fixed", label: "Fixed" },
];

export interface WhatsNewItem {
  group: WhatsNewGroupId;
  /** What changed, in one plain sentence. */
  text: string;
  /**
   * How to use it, when the change needs showing rather than telling. One short
   * sentence, second person: "Open Settings and pick the card you want."
   */
  how?: string;
  /** A picture for this item, shown on its own page of the brief. */
  shot?: WhatsNewScreenshot;
  /**
   * A small brand mark shown beside the change, for the thing it names —
   * TradingView, say. Same file rules as a picture, just tiny.
   */
  mark?: WhatsNewScreenshot;
}

export interface WhatsNewScreenshot {
  /** File name below `assets/whats-new/`, embedded at build time. Never an absolute path. */
  file: string;
  /** The same picture captured in the other theme, when there is one. */
  dark?: string;
  /** Required: an image without alt text is not shown. */
  alt: string;
  /** A wide, detailed picture (a calendar, a table) gets the full page width. */
  wide?: boolean;
  /** A brand logo rather than a screenshot: drawn at its own size, never stretched. */
  logo?: boolean;
}

export interface WhatsNewRelease {
  /** The plugin version this entry belongs to. */
  version: string;
  /** Human date shown beside older releases, e.g. "2026-12-04". */
  date?: string;
  /** One plain sentence. No marketing, no urgency colouring. */
  headline: string;
  /** The opening paragraph, written in the owner's own voice. */
  intro?: string;
  /**
   * Auto-open gate. True only for a breaking or safety-relevant change (the
   * evidence file explains why a modal on every update is not shipped).
   */
  important?: boolean;
  /** Show "Your notes and screenshots were preserved." only when it is true. */
  preserved?: boolean;
  items: WhatsNewItem[];
  screenshots?: WhatsNewScreenshot[];
}

export const MAX_ITEMS_PER_RELEASE = 10;
export const MAX_WINDOW_ITEMS = 14;
export const MAX_SCREENSHOTS = 3;

/* ------------------------------------------------------------------ versions */

/** `1.2.3` (with an optional leading `v`) → `[1, 2, 3]`; anything else → `[]`. */
export function versionParts(version: string | null | undefined): number[] {
  const clean = String(version ?? "").trim().replace(/^[vV]/, "").split(/[-+]/)[0];
  if (!clean) return [];
  const parts = clean.split(".");
  const numbers: number[] = [];
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return [];
    numbers.push(Number(part));
  }
  return numbers;
}

export function isValidVersion(version: string | null | undefined): boolean {
  return versionParts(version).length > 0;
}

/** Numeric semver comparison. An unreadable version sorts as 0. */
export function compareVersions(a: string | null | undefined, b: string | null | undefined): number {
  const left = versionParts(a);
  const right = versionParts(b);
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i++) {
    const l = left[i] ?? 0;
    const r = right[i] ?? 0;
    if (l !== r) return l < r ? -1 : 1;
  }
  return 0;
}

/** Same release, allowing `1.1` and `1.1.0` to compare equal. */
export function sameVersion(a: string | null | undefined, b: string | null | undefined): boolean {
  return isValidVersion(a) && isValidVersion(b) && compareVersions(a, b) === 0;
}

/* ----------------------------------------------------------------- asset paths */

const IMAGE_EXTENSION = /\.(png|jpe?g|webp|gif|avif)$/i;

/**
 * A screenshot reference is a file name below `assets/`, never a URL. Rejecting
 * the rest here means a bad data row cannot turn into a remote request or a
 * path that escapes the plugin folder.
 */
export function isSafeAssetFile(file: string | null | undefined): boolean {
  const name = String(file ?? "").trim();
  if (!name || name.startsWith("/") || name.startsWith("\\")) return false;
  if (/^[a-z][a-z0-9+.-]*:/i.test(name)) return false; // http:, data:, file:, …
  if (name.includes("\\") || name.split("/").some((part) => part === "..")) return false;
  return IMAGE_EXTENSION.test(name);
}

/**
 * Vault-relative path for `app.vault.adapter.getResourcePath()`. `null` means
 * "do not render an image" — a missing file is expected on store installs,
 * which only download main.js, manifest.json and styles.css.
 */
export function whatsNewAssetPath(pluginDir: string | null | undefined, file: string | null | undefined): string | null {
  const dir = String(pluginDir ?? "").trim().replace(/^\/+|\/+$/g, "");
  if (!dir || !isSafeAssetFile(file)) return null;
  return `${dir}/assets/${String(file).trim()}`;
}

/* -------------------------------------------------------------------- window */

/**
 * Every release newer than `lastSeenVersion` and no newer than `currentVersion`,
 * newest first. An absent/unreadable last-seen value means "seen nothing", which
 * is the honest answer for a data file written before this feature existed.
 */
export function releasesSince(
  releases: readonly WhatsNewRelease[],
  lastSeenVersion: string | null | undefined,
  currentVersion: string
): WhatsNewRelease[] {
  const seenSomething = isValidVersion(lastSeenVersion);
  return releases
    .filter((release) => {
      if (!isValidVersion(release.version)) return false;
      if (compareVersions(release.version, currentVersion) > 0) return false;
      return !seenSomething || compareVersions(release.version, lastSeenVersion) > 0;
    })
    .slice()
    .sort((a, b) => compareVersions(b.version, a.version));
}

export interface WhatsNewEntryView {
  release: WhatsNewRelease;
  items: WhatsNewItem[];
  grouped: Array<WhatsNewGroup & { items: string[] }>;
  screenshots: WhatsNewScreenshot[];
}

export interface WhatsNewView {
  /** The running version's entry. Null means there is nothing to show. */
  current: WhatsNewEntryView | null;
  /** Unseen releases older than the running one, newest first. */
  previous: WhatsNewEntryView[];
  /** Bullets actually rendered (current + previous). */
  itemCount: number;
  /** True when the caps hid something the data file carried. */
  truncated: boolean;
}

export function groupWhatsNewItems(items: readonly WhatsNewItem[]): Array<WhatsNewGroup & { items: string[] }> {
  return WHATS_NEW_GROUPS.map((group) => ({
    ...group,
    items: items.filter((item) => item.group === group.id).map((item) => item.text),
  })).filter((group) => group.items.length > 0);
}

function entryView(release: WhatsNewRelease, itemBudget: number): WhatsNewEntryView {
  const raw = release.items.slice(0, Math.max(0, Math.min(MAX_ITEMS_PER_RELEASE, itemBudget)));
  const screenshots = (release.screenshots ?? [])
    .filter((shot) => isSafeAssetFile(shot.file) && String(shot.alt ?? "").trim().length > 0)
    .slice(0, MAX_SCREENSHOTS);
  // An item's own picture shares the same budget — three pictures per update,
  // not three per surface — and the copy keeps the data file untouched.
  let shotsLeft = MAX_SCREENSHOTS - screenshots.length;
  const items = raw.map((item) => {
    if (!item.shot) return { ...item };
    const usable = isSafeAssetFile(item.shot.file) && String(item.shot.alt ?? "").trim().length > 0;
    if (!usable || shotsLeft <= 0) {
      const { shot: _drop, ...rest } = item;
      return { ...rest };
    }
    shotsLeft -= 1;
    return { ...item };
  });
  return {
    release,
    items,
    grouped: groupWhatsNewItems(items),
    screenshots,
  };
}

export interface WhatsNewWindowOptions {
  currentVersion: string;
  lastSeenVersion?: string | null;
  /**
   * Manual opens (Settings row / command) always show the running release, even
   * after it was seen. Auto-opens only show what is new since `lastSeenVersion`.
   */
  includeCurrentWhenSeen?: boolean;
}

/**
 * The view for the running version.
 *
 * The current entry must exist in the data file. Without it the caller opens
 * nothing: an empty modal is worse than no modal (acceptance 5).
 */
export function buildWhatsNew(releases: readonly WhatsNewRelease[], opts: WhatsNewWindowOptions): WhatsNewView {
  const currentRelease = releases.find((release) => sameVersion(release.version, opts.currentVersion));
  if (!currentRelease) {
    return { current: null, previous: [], itemCount: 0, truncated: false };
  }

  let window = releasesSince(releases, opts.lastSeenVersion, opts.currentVersion);
  if (opts.includeCurrentWhenSeen && !window.some((release) => sameVersion(release.version, opts.currentVersion))) {
    window = [currentRelease, ...window];
  }
  if (!window.length) {
    return { current: null, previous: [], itemCount: 0, truncated: false };
  }

  const current = entryView(currentRelease, MAX_WINDOW_ITEMS);
  let budget = MAX_WINDOW_ITEMS - current.items.length;
  const previous: WhatsNewEntryView[] = [];
  for (const release of window) {
    if (sameVersion(release.version, opts.currentVersion)) continue;
    if (budget <= 0) break;
    const view = entryView(release, budget);
    previous.push(view);
    budget -= view.items.length;
  }

  // Two images for the whole update, not two per release: the cumulative view
  // must not become a gallery just because several versions are in it.
  let shotBudget = MAX_SCREENSHOTS;
  current.screenshots = current.screenshots.slice(0, shotBudget);
  shotBudget -= current.screenshots.length;
  for (const entry of previous) {
    entry.screenshots = shotBudget > 0 ? entry.screenshots.slice(0, shotBudget) : [];
    shotBudget -= entry.screenshots.length;
  }

  const itemCount = current.items.length + previous.reduce((sum, entry) => sum + entry.items.length, 0);
  const available = window.reduce((sum, release) => sum + release.items.length, 0);
  return {
    current,
    previous,
    itemCount,
    truncated: available > itemCount,
  };
}

/**
 * Auto-open only when an important release is waiting. The gate is importance,
 * never recency: an important release skipped two versions ago still counts.
 * A version with no data entry never auto-opens.
 */
export function shouldAutoOpen(
  releases: readonly WhatsNewRelease[],
  currentVersion: string,
  lastSeenVersion: string | null | undefined
): boolean {
  const current = releases.find((release) => sameVersion(release.version, currentVersion));
  if (!current) return false;
  if (isValidVersion(lastSeenVersion) && compareVersions(lastSeenVersion, currentVersion) >= 0) return false;
  const window = releasesSince(releases, lastSeenVersion, currentVersion);
  return window.some((release) => release.important === true);
}

/* -------------------------------------------------------------------- editor */

interface EditingTargetLike {
  tagName?: string;
  isContentEditable?: boolean;
  closest?: (selector: string) => unknown;
}

/**
 * "Never during an active edit": a focused input, textarea, select or
 * contenteditable (CodeMirror / Obsidian editor) defers the announcement.
 * Structural typing keeps this testable without a DOM.
 */
export function isEditingTarget(target: unknown): boolean {
  if (!target || typeof target !== "object") return false;
  const element = target as EditingTargetLike;
  const tag = String(element.tagName ?? "").toLowerCase();
  if (tag === "input" || tag === "textarea" || tag === "select") return true;
  if (element.isContentEditable === true) return true;
  if (typeof element.closest === "function") {
    try {
      if (element.closest(".cm-editor, .markdown-source-view, [contenteditable='true']")) return true;
    } catch {
      /* a stub without a real DOM — treat it as not editing */
    }
  }
  return false;
}

/* ---------------------------------------------------------------------- data */

/**
 * Newest first. Keep the bullets inside the caps by construction; the renderer
 * trims defensively but a silently trimmed release is a content bug.
 *
 * 1.1.3 is `important` because the Replay fix is a data-correctness release:
 * 1.1.2 silently left commissioned Replay trades out, so anyone who imported
 * under it needs to know their file was not applied.
 */
export const WHATS_NEW_RELEASES: WhatsNewRelease[] = [
  {
    version: "1.1.3",
    date: "2026-12-06",
    intro:
      "This one is mostly fixes from your messages. I also gave Settings a new look, so it is quicker to find the setting you came for. Nothing you already know has moved, and there is nothing new to learn.",
    headline: "Replay imports keep every trade now, and Settings is easier to find things in.",
    important: true,
    preserved: false,
    items: [
      {
        group: "fixed",
        text: "TradingView Replay: the CSV or Excel file you export now imports every trade, commission included.",
        how: "If you tried to import a Replay file before this update, import it again. The trades it dropped were never saved, so they are still missing.",
        shot: {
          file: "tradingview-light.png",
          dark: "tradingview-dark.png",
          alt: "TradingView",
          logo: true,
        },
      },
      {
        group: "added",
        text: "I gave Settings a new look: six cards instead of one long page, one for each kind of setting. Each card shows what it is set to right now.",
        how: "Open Settings and pick the card you want. The settings are the same, they are just easier to find.",
        shot: {
          file: "settings-light.png",
          dark: "settings-dark.png",
          alt: "Tradebook settings as six cards, each showing its current value.",
        },
      },
      {
        group: "improved",
        text: "The month calendar now shows the days that belong to the month next door, and every week adds up its whole row.",
        how: "Open Home. The faded days at the edges are from the month before or after, and the number on the right is that week's total.",
        shot: {
          file: "calendar-dark.png",
          alt: "December on the Home calendar: week 49, each day's result, and the week's total.",
          wide: true,
        },
      },
      {
        group: "fixed",
        text: "A saved chart print opens from both Trade Detail and the trade window, instead of showing another trade's chart.",
      },
      {
        group: "fixed",
        text: "The same trade shows the same profit on every screen. A trade you closed in parts counts what it made, and a break-even day says +$0.00 instead of a rounded number.",
      },
      {
        group: "improved",
        text: "R is worked out the same way everywhere, and only from the stop you actually set. I do not guess one for you.",
      },
      {
        group: "improved",
        text: "Tab and Enter reach the menus, the trade rows and the tables, so the journal works without a mouse.",
      },
      {
        group: "fixed",
        text: "Light mode is easier to read now: the grey text is darker and the small arrows are visible, including in the pop-ups, which used to open dark.",
      },
      {
        group: "added",
        text: "Before an update changes your settings I keep a copy of them, and a backup you restore is checked before anything is written.",
      },
    ],
  },
  {
    version: "1.1.2",
    date: "2026-11-27",
    headline: "A second import source, corrections for recorded executions, and a review pass across Home and Trade Detail.",
    important: false,
    preserved: true,
    items: [
      {
        group: "added",
        text: "TradingView Replay import: a Replay trade list is previewed before anything is saved, and its trades keep the Replay account label.",
      },
      {
        group: "added",
        text: "Execution editing in Trade Detail, with the replaced executions kept in the note as the original record.",
      },
      {
        group: "added",
        text: "R (MAX) beside the realised R on Trade Detail and the trade card, measured against that trade's own recorded risk.",
      },
      {
        group: "improved",
        text: "Home labels say what they count, and a time that cannot be resolved no longer lands in a made-up day, hour or session.",
      },
      {
        group: "fixed",
        text: "Notes written by an earlier version keep their reflection text, screenshots and links when a trade is edited, corrected or renamed.",
      },
    ],
  },
];
