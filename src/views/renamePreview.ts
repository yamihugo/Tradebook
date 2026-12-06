import { Modal, Notice } from "obsidian";
import type TradebookPlugin from "../main";
import type { RenamePlan } from "../main";
import { attachTip } from "../lib/tip";

/** How many rows we are willing to render before folding the rest away. */
const PREVIEW_LIMIT = 80;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * Open the "normalise file names" preview. The plan is computed first and
 * nothing is written until the user confirms, so a rename pass can never be a
 * surprise — the whole point is that the user sees the list before it happens.
 */
export async function openRenamePreview(plugin: TradebookPlugin): Promise<void> {
  const plan = await plugin.planFileRename();
  new RenamePreviewModal(plugin, plan).open();
}

class RenamePreviewModal extends Modal {
  private working = false;

  constructor(
    private plugin: TradebookPlugin,
    private plan: RenamePlan
  ) {
    super(plugin.app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    // The class goes on the modal itself (like Add Trade / Import), so the width
    // rule sizes the box and the content wraps instead of being clipped.
    this.modalEl.addClass("tj-rename-modal");
    // Same words as the Settings row that opens it: a modal titled differently from
    // its button makes a trader wonder whether they are in the right place.
    contentEl.createEl("h2", { text: "Rename trade notes" });

    const total = this.plan.items.length;
    const prints = this.plan.items.reduce((sum, item) => sum + item.printMoves.length, 0);

    if (!total) {
      contentEl.createEl("p", {
        text: this.plan.skipped
          ? `Nothing to rename — ${plural(this.plan.skipped, "note")} skipped (no date or symbol).`
          : "Every note already follows the current scheme. Nothing to do.",
      });
      const actions = contentEl.createDiv({ cls: "tj-rename-actions" });
      actions
        .createEl("button", { text: "Close", cls: "mod-cta", attr: { type: "button" } })
        .addEventListener("click", () => this.close());
      return;
    }

    contentEl.createEl("p", {
      text:
        `${plural(total, "note")} would be renamed` +
        (prints ? ` and ${plural(prints, "print")} would follow.` : ".") +
        " Trade screenshot references are updated for completed renames. Back up your vault before continuing.",
    });
    if (this.plan.skipped) {
      contentEl.createEl("p", {
        cls: "tj-rename-skipped",
        text: `${plural(this.plan.skipped, "note")} will be skipped (missing date or symbol in the frontmatter).`,
      });
    }

    const list = contentEl.createDiv({ cls: "tj-rename-list" });
    for (const item of this.plan.items.slice(0, PREVIEW_LIMIT)) {
      const row = list.createDiv({ cls: "tj-rename-row" });
      const from = row.createEl("code", {
        cls: "tj-rename-from",
        text: item.from.split("/").pop() ?? item.from,
      });
      attachTip(from, { title: "Now", sub: item.from }, "is-wide");
      row.createSpan({ cls: "tj-rename-arrow", text: "→" });
      const to = row.createEl("code", {
        cls: "tj-rename-to",
        text: `${item.newName}.md`,
      });
      attachTip(to, { title: "After the rename", sub: item.to }, "is-wide");
      if (item.printMoves.length) {
        row.createSpan({ cls: "tj-rename-prints", text: `+${item.printMoves.length} print` });
      }
    }
    if (total > PREVIEW_LIMIT) {
      list.createDiv({ cls: "tj-rename-more", text: `…and ${total - PREVIEW_LIMIT} more` });
    }

    const actions = contentEl.createDiv({ cls: "tj-rename-actions" });
    actions
      .createEl("button", { text: "Cancel", attr: { type: "button" } })
      .addEventListener("click", () => this.close());

    const go = actions.createEl("button", {
      text: `Rename ${plural(total, "file")}`,
      cls: "mod-cta",
      attr: { type: "button" },
    });
    go.addEventListener("click", () => void (async () => {
      if (this.working) return;
      this.working = true;
      go.setAttr("disabled", "true");
      go.setText("Renaming…");
      try {
        const res = await this.plugin.applyFileRename(this.plan);
        new Notice(`Renamed ${res.renamed} notes and ${res.prints} prints (skipped ${res.skipped}).`);
        this.close();
      } catch (err) {
        console.error("[tradebook] rename failed:", err);
        new Notice(err instanceof Error ? err.message : "Rename stopped. Do not retry until the affected files have been checked.");
        // A partial or unverified recovery must never rerun the stale preview.
        go.setText("Stopped — close and inspect");
      }
    })());
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
