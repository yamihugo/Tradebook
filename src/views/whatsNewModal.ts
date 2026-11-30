import { Modal, setIcon } from "obsidian";
import type TradebookPlugin from "../main";
import {
  WHATS_NEW_RELEASES,
  buildWhatsNew,
  shouldAutoOpen,
  whatsNewAssetPath,
  type WhatsNewEntryView,
  type WhatsNewView,
} from "../lib/whatsNew";

/**
 * Open the release notes for the running version.
 *
 * `manual` is the Settings row / command path: it still shows the running
 * release after it was seen. The auto path shows only the cumulative window
 * since `lastSeenVersion`, and only when an `important` release is waiting.
 * Returns false when there is nothing to show — the caller must not open an
 * empty modal.
 */
export function openWhatsNewModal(plugin: TradebookPlugin, opts: { manual?: boolean } = {}): boolean {
  if (opts.manual !== true && !shouldAutoOpen(WHATS_NEW_RELEASES, plugin.manifest.version, plugin.settings.lastSeenVersion)) {
    return false;
  }
  const view = buildWhatsNew(WHATS_NEW_RELEASES, {
    currentVersion: plugin.manifest.version,
    lastSeenVersion: plugin.settings.lastSeenVersion,
    includeCurrentWhenSeen: opts.manual === true,
  });
  if (!view.current) return false;
  // Marked seen before the window opens, so a reload while it is open does not
  // show it again. Fire-and-forget: the modal must not wait on disk.
  void plugin.markWhatsNewSeen(plugin.manifest.version);
  // Captured before `open()`: Obsidian moves focus into the modal container
  // during open, so reading activeElement inside onOpen would restore the
  // container instead of the trigger.
  const trigger = (typeof document !== "undefined" ? document.activeElement : null) as HTMLElement | null;
  new WhatsNewModal(plugin, view, opts.manual === true, trigger).open();
  return true;
}

class WhatsNewModal extends Modal {
  /** The element that had focus before the modal opened; refocused on close. */
  private restoreFocus: HTMLElement | null;

  constructor(
    private readonly plugin: TradebookPlugin,
    private readonly view: WhatsNewView,
    private readonly manual: boolean,
    trigger: HTMLElement | null
  ) {
    super(plugin.app);
    this.restoreFocus = trigger;
  }

  onOpen(): void {
    const doc = this.contentEl.ownerDocument;
    if (!this.restoreFocus) this.restoreFocus = (doc?.activeElement as HTMLElement | null) ?? null;

    this.modalEl.addClass("tj-wn-modal");
    this.contentEl.addClass("tj-wn");
    // The global Animation toggle decides whether the entrance runs at all.
    this.contentEl.toggleClass("is-animated", this.plugin.settings.animations !== false);
    this.contentEl.toggleClass("is-manual", this.manual);

    // Obsidian's modal container is the focus trap: Tab stays inside the
    // dialog. Escape is registered here as well so the behaviour is explicit
    // (and survives a host that does not add its own close binding).
    this.scope.register([], "Escape", (event) => {
      event.preventDefault();
      this.close();
    });

    this.render();
    // Focus lands on the primary action rather than the first decorative node.
    window.setTimeout(() => this.closeButton?.focus(), 0);
  }

  onClose(): void {
    this.contentEl.empty();
    const target = this.restoreFocus;
    this.restoreFocus = null;
    if (!target || typeof target.focus !== "function") return;
    // A trigger inside a view may be gone by the time the modal closes.
    if (target.isConnected === false) return;
    window.setTimeout(() => target.focus(), 0);
  }

  private closeButton: HTMLButtonElement | null = null;

  private render(): void {
    const { contentEl } = this;
    const current = this.view.current;
    if (!current) return;

    const head = contentEl.createDiv({ cls: "tj-wn-head" });
    const headText = head.createDiv({ cls: "tj-wn-headtext" });
    headText.createEl("h2", { text: "What's new" });
    headText.createDiv({ cls: "tj-wn-version", text: `Tradebook ${current.release.version}` });
    const x = head.createEl("button", {
      cls: "tj-wn-x",
      attr: { type: "button", "aria-label": "Close what's new" },
    });
    setIcon(x, "x");
    x.addEventListener("click", () => this.close());

    contentEl.createEl("p", { cls: "tj-wn-headline", text: current.release.headline });

    const body = contentEl.createDiv({ cls: "tj-wn-body" });
    this.renderEntry(body, current, false);

    if (this.view.previous.length) {
      const older = contentEl.createEl("details", { cls: "tj-wn-previous" });
      older.createEl("summary", {
        text: this.view.previous.length === 1 ? "Previous version" : `Previous versions (${this.view.previous.length})`,
      });
      const list = older.createDiv({ cls: "tj-wn-previous-list" });
      for (const entry of this.view.previous) {
        const block = list.createDiv({ cls: "tj-wn-previous-entry" });
        const label = block.createDiv({ cls: "tj-wn-previous-ver" });
        label.createSpan({ text: entry.release.version });
        if (entry.release.date) label.createSpan({ cls: "tj-wn-previous-date", text: entry.release.date });
        block.createEl("p", { cls: "tj-wn-previous-headline", text: entry.release.headline });
        this.renderEntry(block, entry, true);
      }
    }

    if (current.release.preserved === true) {
      contentEl.createEl("p", {
        cls: "tj-wn-preserved",
        text: "Your notes and screenshots were preserved.",
      });
    }

    if (this.view.truncated) {
      contentEl.createEl("p", {
        cls: "tj-wn-truncated",
        text: "Older notes were trimmed to keep this short. The full history is in the changelog.",
      });
    }

    const actions = contentEl.createDiv({ cls: "tj-wn-actions" });
    this.closeButton = actions.createEl("button", {
      cls: "mod-cta",
      text: "Close",
      attr: { type: "button" },
    });
    this.closeButton.addEventListener("click", () => this.close());
  }

  private renderEntry(host: HTMLElement, entry: WhatsNewEntryView, compact: boolean): void {
    for (const group of entry.grouped) {
      const section = host.createDiv({ cls: "tj-wn-group" });
      section.createEl("h3", { cls: "tj-wn-group-title", text: group.label });
      const list = section.createEl("ul", { cls: "tj-wn-list" });
      for (const text of group.items) list.createEl("li", { text });
    }
    if (entry.screenshots.length) {
      const shots = host.createDiv({ cls: compact ? "tj-wn-shots is-compact" : "tj-wn-shots" });
      for (const shot of entry.screenshots) void this.renderScreenshot(shots, shot.file, shot.alt);
    }
  }

  /**
   * A screenshot is shown only when the file is really there. Store installs
   * carry no `assets/` folder, so a missing file silently drops the figure —
   * never a broken icon and never a remote URL.
   */
  private async renderScreenshot(host: HTMLElement, file: string, alt: string): Promise<void> {
    const path = whatsNewAssetPath(this.plugin.manifest.dir, file);
    if (!path) return;
    const adapter = this.plugin.app.vault.adapter;
    let exists = false;
    try {
      exists = typeof adapter.exists === "function" ? await adapter.exists(path) : false;
    } catch {
      exists = false;
    }
    if (!exists) return;

    let src = "";
    try {
      src = adapter.getResourcePath(path);
    } catch {
      return;
    }
    if (!src) return;

    const figure = host.createEl("figure", { cls: "tj-wn-shot" });
    const image = figure.createEl("img", { attr: { src, alt } });
    image.addEventListener("error", () => figure.remove());
    figure.createEl("figcaption", { text: alt });
  }
}
