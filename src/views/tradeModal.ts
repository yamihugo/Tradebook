import { Notice, TFile } from "obsidian";
import type TradebookPlugin from "../main";
import { Trade } from "../types";
import { updateTradeFields } from "../storage";
import { fmtMoney2, fmtPrice } from "../tz";
import { showFigure } from "../lib/privacy";
import { attachTip } from "../lib/tip";
import { hasPrint } from "../lib/review";
import { hasRecordedCosts } from "../lib/costs";
import { netPnl } from "../lib/fees";
import { resolveFirstTradeScreenshot, resolveTradeScreenshotFile, tradeScreenshotEntries } from "../lib/tradeScreenshotResolver";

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
  // A modal that is not announced as one leaves a keyboard reader tabbing through
  // the page behind it, and its title used to keep the last separator when the
  // account was empty — `trim()` strips the space, not the dot.
  modal.setAttribute("role", "dialog");
  modal.setAttribute("aria-modal", "true");
  modal.setAttribute("aria-label", "Trade");
  const head = modal.createDiv({ cls: "tj-modal-head" });
  head.createEl("h2", {
    text: [trade.symbol, trade.direction === "long" ? "Long" : "Short", trade.date, trade.account]
      .filter((part) => part !== undefined && part !== null && String(part).trim() !== "")
      .join(" · "),
  });
  // Every pending edit is written before the modal goes away: removing the
  // focused node fires neither blur nor change in Chromium, so text typed and
  // closed in one go used to be lost without a word.
  const flushers: Array<() => void> = [];
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.stopPropagation();
    close();
  };
  const close = () => {
    for (const flush of flushers) flush();
    document.removeEventListener("keydown", onKey);
    overlay.remove();
  };
  document.addEventListener("keydown", onKey);
  const closeBtn = head.createEl("button", { text: "✕", cls: "tj-btn tj-mini", attr: { "aria-label": "Close" } });
  closeBtn.addEventListener("click", close);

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
    // The first *resolvable* print, not the first reference. With two prints where
    // the first is missing and the second exists, this used to say "Print not found"
    // while Trade Detail showed an image for the same trade — two answers to one
    // question. Only when nothing resolves is the missing reference named.
    const resolvedFile =
      shots
        .map((shot) => resolveTradeScreenshotFile(plugin, trade, shot.entry.file))
        .find((file) => file !== null) ?? null;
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
  const statKpi = (label: string, value: string, tone = "neutral", isMoney = false) => {
    const c = stats.createDiv({ cls: "tj-kpi " + tone + " tj-trade-modal-kpi" });
    c.createDiv({ cls: "tj-kpi-label", text: label });
    const v = c.createDiv({ cls: "tj-kpi-value" });
    if (isMoney) {
      const fig = showFigure(v, plugin.settings, value, { label });
      if (!fig.hidden) v.addClass(tone);
    } else { v.textContent = value; (v as unknown as { text?: string }).text = value; }
  };
  // The chip said "P&L" over a gross figure while Trade Detail's headline — and
  // the row that opened this modal — show Net: one trade, two different numbers.
  const costsKnown = hasRecordedCosts(trade);
  const headline = costsKnown ? netPnl(trade) : trade.pnl;
  statKpi(
    costsKnown ? "Net P&L" : "Gross P&L",
    Number.isFinite(headline) ? fmtMoney2(headline) : "—",
    Number.isFinite(headline) ? (headline >= 0 ? "pos" : "neg") : "neutral",
    true,
  );
  const points = Number.isFinite(trade.pnlPoints) ? `${trade.pnlPoints.toFixed(2)} pts/contract` : "—";
  statKpi("Realized pts/contract", points, Number.isFinite(trade.pnlPoints) ? (trade.pnlPoints >= 0 ? "pos" : "neg") : "neutral");
  // `?? 1` never caught NaN, and a note with no quantity parses to NaN: the chip
  // read "Qty NaN".
  statKpi("Qty", Number.isFinite(trade.quantity) ? String(trade.quantity) : "—");
  statKpi("Entry", `${fmtPrice(trade.entryPrice)} ${trade.entryTime || ""}`);
  statKpi("Exit", `${fmtPrice(trade.exitPrice)} ${trade.exitTime || ""}`);
  // `(commission || 0) + (fees || 0)` turned "not recorded" into a claim of $0.00.
  statKpi("Costs", costsKnown ? `$${((trade.commission || 0) + (trade.fees || 0)).toFixed(2)}` : "—", "neutral", true);
  if (!costsKnown) {
    stats.createDiv({
      cls: "tj-hint",
      text: "Costs are not recorded for this trade, so the P&L above is gross.",
    });
  }

  // Rating stars
  const ratingRow = right.createDiv({ cls: "tj-trade-modal-rating" });
  ratingRow.createEl("label", { text: "Rating", cls: "tj-td-field-label" });
  const starsWrap = ratingRow.createDiv({ cls: "tj-td-stars" });
  // The stars are painted once and repainted in place. Rebuilding the wrapper on
  // every click destroyed the button that had focus, so a keyboard reader fell to
  // <body> after each rating and any open tip was orphaned.
  const stars: HTMLButtonElement[] = [];
  const paintStars = (current: number) => {
    for (let s = 1; s <= 5; s++) {
      const star = stars[s - 1];
      if (!star) continue;
      const on = current >= s;
      star.classList.toggle("active", on);
      star.textContent = on ? "★" : "☆";
      star.setAttribute("aria-pressed", on ? "true" : "false");
    }
  };
  for (let s = 1; s <= 5; s++) {
    const star = starsWrap.createEl("button", {
      cls: "tj-td-star",
      attr: { type: "button", "aria-label": `Rate ${s} of 5`, "aria-pressed": "false" },
      text: "☆",
    });
    attachTip(star, { title: `${s}/5`, sub: "Click the same star again to clear." });
    star.addEventListener("click", () => {
      const next = trade.rating === s ? 0 : s;
      trade.rating = next;
      paintStars(next);
      void saveTradeField(plugin, trade, "rating", String(next));
    });
    stars.push(star);
  }
  paintStars(trade.rating ?? 0);

  // Review fields (Strategy / Review / Mistakes)
  const field = (label: string, value: string, key: "setup" | "review" | "mistake") => {
    right.createEl("label", { text: label, cls: "tj-td-field-label" });
    const area = right.createEl("textarea", {
      cls: "tj-td-textarea tj-trade-modal-textarea",
      attr: { rows: "3", placeholder: `Add ${label.toLowerCase()}…` },
    });
    area.value = value || "";
    const save = (): void => {
      const val = area.value.trim();
      // Against the live value, not the one captured at open: A → B → back to A
      // used to return early and leave the file at B while the box showed A.
      if (val === (trade[key] ?? "")) return;
      trade[key] = val;
      void saveTradeField(plugin, trade, key, val);
    };
    area.addEventListener("change", save);
    // Closing runs every pending save, so text typed and closed in one gesture
    // is written rather than dropped with the node.
    flushers.push(save);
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
    } else {
      // The save path already says so; the button used to do nothing at all when
      // the note had been renamed or moved.
      new Notice("That trade's note is not in the vault — it may have been renamed or moved.");
    }
  })());

  // Click outside closes
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) close();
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
