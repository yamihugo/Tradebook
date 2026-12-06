import { App, Modal } from "obsidian";

/**
 * A confirmation in the plugin's own clothes.
 *
 * `window.confirm` draws a system dialog: light grey, "Ok" and "Cancel", nothing
 * that says which button is the dangerous one. This is the same question drawn
 * with the host's own modal and our own buttons, so it looks like the page it
 * came from.
 *
 * Cancel is first, focused, and what Escape does. The action runs only when the
 * trader presses the second button, and that button is tinted only when the
 * action destroys something.
 */
export interface ConfirmOptions {
  title: string;
  /** One or more paragraphs, separated by a blank line. Plain text only. */
  body: string;
  /** A verb, not "Ok": "Reset", "Put them back", "Remove". */
  confirmLabel: string;
  /** What happens if they change their mind. "Keep them", "Cancel". */
  cancelLabel?: string;
  /** Tints the confirm button. Use for anything that removes work. */
  destructive?: boolean;
}

export class TradebookConfirmModal extends Modal {
  private answered = false;

  constructor(
    app: App,
    private readonly opts: ConfirmOptions,
    private readonly done: (ok: boolean) => void
  ) {
    super(app);
  }

  onOpen(): void {
    const { contentEl, titleEl } = this;
    contentEl.addClass("tj-confirm");
    titleEl.setText(this.opts.title);

    for (const paragraph of this.opts.body.split("\n\n")) {
      const text = paragraph.trim();
      if (text) contentEl.createEl("p", { cls: "tj-confirm-line", text });
    }

    const row = contentEl.createDiv({ cls: "tj-confirm-actions" });
    const cancel = row.createEl("button", { cls: "tj-confirm-btn", text: this.opts.cancelLabel ?? "Cancel" });
    cancel.setAttr("type", "button");
    cancel.addEventListener("click", () => this.answer(false));

    const confirm = row.createEl("button", {
      cls: "tj-confirm-btn tj-confirm-go" + (this.opts.destructive ? " is-danger" : ""),
      text: this.opts.confirmLabel,
    });
    confirm.setAttr("type", "button");
    confirm.addEventListener("click", () => this.answer(true));

    // The safe button holds the keyboard, so Return alone never destroys anything.
    window.setTimeout(() => cancel.focus(), 0);
  }

  onClose(): void {
    this.contentEl.empty();
    if (!this.answered) this.done(false);
  }

  private answer(ok: boolean): void {
    if (this.answered) return;
    this.answered = true;
    this.done(ok);
    this.close();
  }
}

/** Ask, and resolve true only when the trader pressed the confirm button. */
export function confirmAction(app: App, opts: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    new TradebookConfirmModal(app, opts, resolve).open();
  });
}
