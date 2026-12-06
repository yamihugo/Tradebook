import type { WhatsNewEntryView, WhatsNewView } from "../lib/whatsNew";

/**
 * The name this surface goes by, in one place: the modal title, the Settings
 * row and the command all read it from here, so renaming it is one string.
 */
export const RELEASE_NOTES_TITLE = "Release Brief";

/** What a group's marker is called for a screen reader. */
const GROUP_TONE: Record<string, string> = {
  added: "is-added",
  improved: "is-improved",
  fixed: "is-fixed",
};

export interface WhatsNewRenderOptions {
  /** Run the entrance. False is a static dialog, for the global Animation toggle. */
  animated: boolean;
  /** Opened by hand (Settings row / command) rather than by the update itself. */
  manual: boolean;
  onClose: () => void;
  /** Resolves an image below the plugin's assets folder; null renders nothing. */
  resolveScreenshot: (file: string) => Promise<string | null>;
}

/**
 * Draw the release notes.
 *
 * Kept out of the Modal so the same code can be rendered on its own — a real
 * dialog needs a host, and a surface nobody looked at is a surface the owner
 * finds broken. All colour comes from the host's own tokens through the local
 * `--wn-*` ramp in styles.css; this file names no colour, so light and dark are
 * one implementation.
 */
export function renderWhatsNew(
  host: HTMLElement,
  view: WhatsNewView,
  opts: WhatsNewRenderOptions
): { primary: HTMLButtonElement | null } {
  const current = view.current;
  if (!current) return { primary: null };

  host.toggleClass("is-animated", opts.animated);
  host.toggleClass("is-manual", opts.manual);

  const head = host.createDiv({ cls: "tj-wn-hero" });
  const eyebrow = head.createDiv({ cls: "tj-wn-eyebrow" });
  eyebrow.createSpan({ cls: "tj-wn-eyebrow-mark", attr: { "aria-hidden": "true" } });
  eyebrow.createSpan({ text: "Tradebook" });
  const titleRow = head.createDiv({ cls: "tj-wn-title-row" });
  titleRow.createEl("h2", { cls: "tj-wn-title", text: RELEASE_NOTES_TITLE });
  const chip = titleRow.createDiv({ cls: "tj-wn-chip" });
  chip.createSpan({ cls: "tj-wn-chip-dot", attr: { "aria-hidden": "true" } });
  chip.createSpan({ cls: "tj-wn-chip-ver", text: `v${current.release.version}` });
  const meta = [current.release.date, opts.manual ? "opened from Settings" : "installed just now"].filter(Boolean).join(" · ");
  if (meta) head.createDiv({ cls: "tj-wn-meta", text: meta });

  host.createEl("p", { cls: "tj-wn-headline", text: current.release.headline });

  const body = host.createDiv({ cls: "tj-wn-body" });
  renderEntry(body, current, opts, false);

  if (view.previous.length) {
    const older = host.createEl("details", { cls: "tj-wn-previous" });
    older.createEl("summary", {
      text: view.previous.length === 1 ? "Previous version" : `Previous versions (${view.previous.length})`,
    });
    const list = older.createDiv({ cls: "tj-wn-previous-list" });
    for (const entry of view.previous) {
      const block = list.createDiv({ cls: "tj-wn-previous-entry" });
      const label = block.createDiv({ cls: "tj-wn-previous-ver" });
      label.createSpan({ text: entry.release.version });
      if (entry.release.date) label.createSpan({ cls: "tj-wn-previous-date", text: entry.release.date });
      block.createEl("p", { cls: "tj-wn-previous-headline", text: entry.release.headline });
      renderEntry(block, entry, opts, true);
    }
  }

  if (current.release.preserved === true) {
    const kept = host.createEl("p", { cls: "tj-wn-preserved" });
    kept.createSpan({ cls: "tj-wn-preserved-mark", attr: { "aria-hidden": "true" }, text: "✓" });
    kept.createSpan({ text: "Your notes and screenshots were preserved." });
  }

  if (view.truncated) {
    host.createEl("p", {
      cls: "tj-wn-truncated",
      text: "Older notes were trimmed to keep this short. The full history is in the changelog.",
    });
  }

  const actions = host.createDiv({ cls: "tj-wn-actions" });
  const done = actions.createEl("button", { cls: "tj-wn-primary mod-cta", attr: { type: "button" } });
  done.createSpan({ cls: "tj-wn-primary-label", text: "Got it" });
  done.addEventListener("click", () => opts.onClose());
  return { primary: done };
}

/** One release: its groups, then its images. */
function renderEntry(
  host: HTMLElement,
  entry: WhatsNewEntryView,
  opts: WhatsNewRenderOptions,
  compact: boolean
): void {
  for (const group of entry.grouped) {
    const section = host.createDiv({ cls: `tj-wn-group ${GROUP_TONE[group.id] ?? ""}`.trim() });
    const groupHead = section.createDiv({ cls: "tj-wn-group-head" });
    groupHead.createSpan({ cls: "tj-wn-dot", attr: { "aria-hidden": "true" } });
    groupHead.createEl("h3", { cls: "tj-wn-group-title", text: group.label });
    const list = section.createEl("ul", { cls: "tj-wn-list" });
    for (const text of group.items) {
      const item = list.createEl("li", { cls: "tj-wn-item" });
      item.createSpan({ cls: "tj-wn-item-mark", attr: { "aria-hidden": "true" } });
      item.createSpan({ cls: "tj-wn-item-text", text });
    }
  }
  if (entry.screenshots.length) {
    const shots = host.createDiv({ cls: compact ? "tj-wn-shots is-compact" : "tj-wn-shots" });
    for (const shot of entry.screenshots) void renderScreenshot(shots, shot.file, shot.alt, opts);
  }
}

/**
 * An image is shown only when the file is really there: a store install carries
 * no `assets/` folder, so a missing file renders nothing — never a broken icon,
 * never a remote URL.
 */
async function renderScreenshot(
  host: HTMLElement,
  file: string,
  alt: string,
  opts: WhatsNewRenderOptions
): Promise<void> {
  let src = "";
  try {
    src = (await opts.resolveScreenshot(file)) ?? "";
  } catch {
    src = "";
  }
  if (!src) return;
  const figure = host.createEl("figure", { cls: "tj-wn-shot" });
  const image = figure.createEl("img", { attr: { src, alt } });
  image.addEventListener("error", () => figure.remove());
  figure.createEl("figcaption", { text: alt });
}
