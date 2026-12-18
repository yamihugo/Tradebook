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
  /** A short label under the picture, so the cover says what you are looking at. */
  caption?: string;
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
   * The changes that need no page of their own: one plain line each, listed on
   * the last page so the whole update is named without becoming a slideshow.
   */
  minor?: string[];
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
/**
 * Every update announces itself once, over the vault.
 *
 * The owner's rule: after the plugin updates, the note opens by itself so a
 * trader sees what changed without going looking for it. It never re-opens for
 * a version that was already shown (`lastSeenVersion`), so it cannot nag.
 */
export function shouldAutoOpen(
  releases: readonly WhatsNewRelease[],
  currentVersion: string,
  lastSeenVersion: string | null | undefined
): boolean {
  const current = releases.find((release) => sameVersion(release.version, currentVersion));
  if (!current) return false;
  if (!current.items.length && !(current.minor ?? []).length) return false;
  if (isValidVersion(lastSeenVersion) && compareVersions(lastSeenVersion, currentVersion) >= 0) return false;
  return true;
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
    version: "1.1.4",
    date: "2026-12-18",
    headline: "Money stays hidden, and a trade leaves as your page.",
    intro:
      "This is 1.1.4. Repairs, mostly. Privacy hides money on every page now, the cost figures stopped contradicting each other, and the export prints the page you reviewed.",
    important: false,
    preserved: false,
    items: [
      {
        group: "fixed",
        text: "Privacy hides dollars everywhere, not on a few pages.",
        how: "Home, the trade log, the trade page, the accounts, the sidebar and the dialogs. Points, R, prices and counts stay readable.",
        shot: {
          file: "1.1.4-notes-trade-detail-privacy-light.png",
          dark: "1.1.4-notes-trade-detail-privacy-dark.png",
          alt: "Trade Detail with privacy mode on: the dollar figures are masked while entry and exit prices, contracts, points and R stay readable, and the privacy eye sits at the foot of the sidebar.",
          caption: "Privacy on a real trade",
        },
      },
      {
        group: "added",
        text: "The eye at the foot of the sidebar turns privacy on in one click.",
        how: "The switch in Settings still works and the two stay in step.",
      },
      {
        group: "fixed",
        text: "One cost, counted once.",
        how: "A trade with commission recorded is costed, not missing fees. The warning only appears when nothing is recorded, and it says best case, not floor.",
        shot: {
          file: "1.1.4-notes-home-privacy-light.png",
          dark: "1.1.4-notes-home-privacy-dark.png",
          alt: "Home with privacy mode on: the Costs card shows one ring and one Costs line, and the KPI band masks dollars while the trade count, win rate and expectancy R stay readable.",
          caption: "One ring, one Costs line",
        },
      },
      {
        group: "improved",
        text: "The export prints the page you reviewed.",
        how: "Your figures, your review, the prints you tick and every fill at the foot. Money stays masked unless you tick it.",
        shot: {
          file: "1.1.4-notes-export-dialog-light.png",
          dark: "1.1.4-notes-export-dialog-dark.png",
          alt: "The export dialog with prints, written review, Execution and Risk and executions ticked, and the review page it will save on the right, with money masked.",
          caption: "The export dialog",
        },
      },
      {
        group: "fixed",
        text: "Two fills in the same second are two fees.",
        how: "An imported cash history stamps four lines per fill in one second, and the second fill used to be read as the first one again, so costs came out short.",
      },
    ],
    minor: [
      "The Fees row shows a dash instead of a zero when nothing is recorded.",
      "A masked figure keeps its place, so the summary bar and tables do not jump.",
      "The NinjaTrader Web import names its cost report properly, and the limits page is accurate again.",
    ],
  },
  {
    version: "1.1.3",
    date: "2026-12-08",
    intro:
      "This is 1.1.3. Mostly fixes from your messages, and a new look for Settings. Nothing has moved, so there is nothing to relearn.",
    headline: "Three things worth a look, and a list of the rest.",
    important: true,
    preserved: false,
    items: [
      {
        group: "added",
        text: "New: Update Notes. This page is new — every update will open it so you can see what changed, and you can reopen it in Settings.",
        how: "Settings → Advanced → Update Notes opens the last release again, any time.",
      },
      {
        group: "fixed",
        text: "TradingView Replay files import again. Every trade, commission included.",
        how: "If a Replay import failed before, do it again. The trades it skipped were never saved.",
        shot: {
          file: "tradingview-light.png",
          dark: "tradingview-dark.png",
          alt: "TradingView",
          logo: true,
          caption: "TradingView",
        },
      },
      {
        group: "added",
        text: "I gave Settings a new look. Six cards, one for each kind of setting.",
        how: "Open Settings and pick the card you need. Everything is where it was.",
        shot: {
          file: "settings-light.png",
          dark: "settings-dark.png",
          alt: "Tradebook settings as six cards, each showing its current value.",
          caption: "The new Settings",
        },
      },
      {
        group: "improved",
        text: "The calendar shows the days either side of the month now, and adds up each week.",
        how: "Open Home. Faded days belong to the other month. The number on the right is that week.",
        shot: {
          file: "calendar-dark.png",
          alt: "December on the Home calendar: week 49, each day's result, and the week's total.",
          caption: "Calendar with week totals",
          wide: true,
        },
      },
    ],
    minor: [
      "A saved print opens the right chart again.",
      "A trade you closed in pieces counts what it made.",
      "The same trade shows the same profit everywhere.",
      "Break-even reads +$0.00, not a rounded figure.",
      "R is measured against the stop the trade records.",
      "Tab and Enter work in the menus, the tables and the rows.",
      "Light mode is easier to read, pop-ups included.",
      "I keep a copy of your settings before an update.",
      "A backup is checked before it restores.",
      "The trade pop-up saves what you typed before it closes.",
      "Add Trade keeps your place when you pick an account.",
      "Trade Log search works again, and ES finds ES.",
      "Trade Log keeps you on the row you opened.",
      "Copy trading merges a leg instead of adding a line.",
      "Import names the file, and says why it refused a contract.",
      "The calendar no longer shows -1, 0 or 32.",
      "Tags with commas or quotes keep their text, and a tag edit cannot damage a note.",
      "A backup that cannot read a note is not written at all.",
      "The command palette says \"Add trade\" and \"Go to trade\".",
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
