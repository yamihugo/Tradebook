import { Modal } from "obsidian";
import type TradebookPlugin from "../main";
import { WHATS_NEW_RELEASES, buildWhatsNew, shouldAutoOpen, whatsNewAssetPath, type WhatsNewView } from "../lib/whatsNew";
import { renderWhatsNew } from "./whatsNewRender";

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
  private primary: HTMLButtonElement | null = null;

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
    // The host already draws a close button in the corner of the frame; a second
    // one inside the content reads as a mistake, so the content has none.

    // Obsidian's modal container is the focus trap: Tab stays inside the
    // dialog. Escape is registered here as well so the behaviour is explicit
    // (and survives a host that does not add its own close binding).
    this.scope.register([], "Escape", (event) => {
      event.preventDefault();
      this.close();
    });

    this.render();
    // Focus lands on the one action, so Enter dismisses what was just read.
    window.setTimeout(() => this.primary?.focus(), 0);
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

  private render(): void {
    const { primary } = renderWhatsNew(this.contentEl, this.view, {
      animated: this.plugin.settings.animations !== false,
      manual: this.manual,
      onClose: () => this.close(),
      resolveScreenshot: (file) => this.resolveScreenshot(file),
    });
    this.primary = primary;
  }

  /** Path → resource URL, or "" when the file is not on this install. */
  private async resolveScreenshot(file: string): Promise<string> {
    const path = whatsNewAssetPath(this.plugin.manifest.dir, file);
    if (!path) return "";
    const adapter = this.plugin.app.vault.adapter;
    try {
      if (typeof adapter.exists !== "function" || !(await adapter.exists(path))) return "";
      return adapter.getResourcePath(path) ?? "";
    } catch {
      return "";
    }
  }
}
