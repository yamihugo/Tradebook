import { Notice, TFile } from "obsidian";
import type TradebookPlugin from "../main";
import { Trade } from "../types";
import { updateTradeFields } from "../storage";
import { fmtMoney2, fmtPrice } from "../tz";
import { attachTip } from "../lib/tip";
import { hasPrint } from "../lib/review";
import { resolveFirstTradeScreenshot, tradeScreenshotEntries } from "../lib/tradeScreenshotResolver";

/**
 * The one wording for a print reference that cannot be resolved. Trade Detail
 * and the trade modal both import it, so the two surfaces cannot drift again.
 */
export function printNotFoundMessage(reference: string): string {
  return `Print not found: ${reference}`;
}

/**
 * Big, focused pop-up for viewing + editing a single trade.
 * Layout: two main areas side by side — the print/screenshot on the left
 * (large square) and everything else on the right (stats, rating, review)
 * stacked vertically like a mini dashboard. Closing it drops you right back
 * where you were (calendar, trade log, dashboard, day log…).
 */
export function openTradeModal(plugin: TradebookPlugin, trade: Trade): void {
  const overlay = document.body.createDiv({ cls: "tj-modal-overlay" });
  const modal = overlay.createDiv({ cls: "tj-modal tj-trade-modal" });

  // ---- Head: title + close ----
  const head = modal.createDiv({ cls: "tj-modal-head" });
  head.createEl("h2", {
    text: `${trade.symbol} ${trade.direction === "long" ? "Long" : "Short"} · ${trade.date} · ${trade.account || ""}`.trim(),
  });
  const closeBtn = head.createEl("button", { text: "✕", cls: "tj-btn tj-mini", attr: { "aria-label": "Close" } });
  closeBtn.addEventListener("click", () => overlay.remove());

  const cols = modal.createDiv({ cls: "tj-trade-modal-cols" });

  // ---- LEFT: print / screenshot (big) ----
  const left = cols.createDiv({ cls: "tj-trade-modal-left" });
  // The shared resolver owns both halves: which entry is the first print, and
  // how that reference resolves. The modal must not keep a second lookup path.
  const shots = tradeScreenshotEntries(trade);
  if (!hasPrint(trade)) {
    left.createDiv({ cls: "tj-empty", text: "No print/screenshot attached yet." });
  } else if (!shots.length) {
    left.createDiv({ cls: "tj-hint", text: "Print marked as added (no image file linked)." });
  } else {
    const resolvedFile = resolveFirstTradeScreenshot(plugin, trade);
    let resolved: string | null = null;
    if (resolvedFile) {
      try { resolved = plugin.app.vault.getResourcePath(resolvedFile); } catch { /* stale during vault shutdown */ }
    }
    if (resolved) {
      const img = left.createEl("img", { attr: { src: resolved, alt: "trade screenshot" }, cls: "tj-trade-modal-img" });
      img.addEventListener("error", () => {
        img.setCssStyles({ opacity: "0.2" });
      });
    } else {
      left.createDiv({ cls: "tj-hint", text: printNotFoundMessage(shots[0].entry.file) });
    }
  }

  // ---- RIGHT: stats + rating + review fields ----
  const right = cols.createDiv({ cls: "tj-trade-modal-right" });

  // Stat chips (compact dashboard row)
  const stats = right.createDiv({ cls: "tj-kpis tj-trade-modal-stats" });
  const statKpi = (label: string, value: string, tone = "neutral") => {
    const c = stats.createDiv({ cls: "tj-kpi " + tone + " tj-trade-modal-kpi" });
    c.createDiv({ cls: "tj-kpi-label", text: label });
    c.createDiv({ cls: "tj-kpi-value", text: value });
  };
  const pnl = Number.isFinite(trade.pnl) ? fmtMoney2(trade.pnl) : "—";
  statKpi("P&L", pnl, Number.isFinite(trade.pnl) ? (trade.pnl >= 0 ? "pos" : "neg") : "neutral");
  const points = Number.isFinite(trade.pnlPoints) ? `${trade.pnlPoints.toFixed(2)} pts/contract` : "—";
  statKpi("Realized pts/contract", points, Number.isFinite(trade.pnlPoints) ? (trade.pnlPoints >= 0 ? "pos" : "neg") : "neutral");
  statKpi("Qty", String(trade.quantity ?? 1));
  statKpi("Entry", `${fmtPrice(trade.entryPrice)} ${trade.entryTime || ""}`);
  statKpi("Exit", `${fmtPrice(trade.exitPrice)} ${trade.exitTime || ""}`);
  const totalCosts = (trade.commission || 0) + (trade.fees || 0);
  statKpi("Costs", `$${totalCosts.toFixed(2)}`);

  // Rating stars
  const ratingRow = right.createDiv({ cls: "tj-trade-modal-rating" });
  ratingRow.createEl("label", { text: "Rating", cls: "tj-td-field-label" });
  const starsWrap = ratingRow.createDiv({ cls: "tj-td-stars" });
  const renderStars = (current: number) => {
    starsWrap.empty();
    for (let s = 1; s <= 5; s++) {
      const star = starsWrap.createEl("button", {
        cls: "tj-td-star" + (current >= s ? " active" : ""),
        attr: { type: "button", "aria-label": `Rate ${s} of 5` },
        text: current >= s ? "★" : "☆",
      });
      attachTip(star, { title: `${s}/5`, sub: "Click the same star again to clear." });
      star.addEventListener("click", () => {
        const next = current === s ? 0 : s;
        trade.rating = next;
        void saveTradeField(plugin, trade, "rating", String(next));
        renderStars(next);
      });
    }
  };
  renderStars(trade.rating ?? 0);

  // Review fields (Strategy / Review / Mistakes)
  const field = (label: string, value: string, key: "setup" | "review" | "mistake") => {
    right.createEl("label", { text: label, cls: "tj-td-field-label" });
    const area = right.createEl("textarea", {
      cls: "tj-td-textarea tj-trade-modal-textarea",
      attr: { rows: "3", placeholder: `Add ${label.toLowerCase()}…` },
    });
    area.value = value || "";
    area.addEventListener("change", () => {
      const val = area.value.trim();
      if (val === value) return;
      trade[key] = val;
      void saveTradeField(plugin, trade, key, val);
    });
  };
  field("Strategy", trade.setup, "setup");
  field("Review", trade.review, "review");
  field("Mistakes", trade.mistake, "mistake");

  // Open note link (raw markdown)
  const foot = modal.createDiv({ cls: "tj-trade-modal-foot" });
  const noteBtn = foot.createEl("button", { text: "Open note", cls: "tj-btn tj-mini" });
attachTip(noteBtn, { title: "Open note", sub: "The raw markdown file, in Obsidian." });
  noteBtn.addEventListener("click", () => void (async () => {
    if (!trade.id) return;
    const file = plugin.app.vault.getAbstractFileByPath(trade.id);
    if (file instanceof TFile) {
      const leaf = plugin.app.workspace.getLeaf(false);
      await leaf.openFile(file);
      await plugin.app.workspace.revealLeaf(leaf);
    }
  })());

  // Click outside closes
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) overlay.remove();
  });
}

function saveTradeField(plugin: TradebookPlugin, trade: Trade, key: string, value: string): Promise<void> {
  if (!trade.id) return Promise.resolve();
  const file = plugin.app.vault.getAbstractFileByPath(trade.id);
  if (!(file instanceof TFile)) return Promise.resolve();
  return updateTradeFields(plugin.app, file, { [key]: value }).catch((err) => {
    console.error("[tradebook] failed to save trade field:", err);
    new Notice("Could not save — check the file still exists.");
  });
}
