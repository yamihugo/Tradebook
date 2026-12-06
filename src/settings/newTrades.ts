import { CORE_INSTRUMENTS, contractLabel } from "../futures";
import { freeNumeric } from "../lib/numeric";
import type { SettingsRenderContext, SettingsSection } from "./sections";
import { groupLabel, select, settingRow } from "./row";

/** New trades: what the Add Trade form starts with. */
export const newTradesSection: SettingsSection = {
  id: "newtrades",
  card: "newTrades",
  icon: "plus-circle",
  title: "New trades",
  summary: () => "What the Add Trade form starts with.",
  value: () => "",
  rows(ctx, containerEl) {
    groupLabel(containerEl, "Defaults");
    renderDefaultContract(ctx, containerEl);
    settingRow(containerEl, "shield", "Default risk", "Risk pre-filled on a new trade. Type an entry price and it suggests a stop distance; type your own stop and this is ignored.")
      .addText((text) => {
        text.inputEl.type = "number";
        freeNumeric(text.inputEl);
        text.setValue(String(ctx.plugin.settings.defaultRisk ?? 0)).onChange(async (v) => {
          const n = Number(v);
          ctx.plugin.settings.defaultRisk = Number.isFinite(n) && n >= 0 ? n : 0;
          await ctx.plugin.saveSettings();
          ctx.refreshValues?.();
        });
      });

    // Re-entry moved here from Advanced: it is a property of a trade, not of the
    // review screen, and it was the only row left under a heading of its own.
    select(
      settingRow(containerEl, "timer-reset", "Re-entry window", "A trade opened within this many minutes of a losing exit on the same symbol counts as a re-entry."),
      [5, 10, 15, 30, 60].map((minutes) => ({ id: String(minutes), label: `${minutes} minutes` })),
      String(ctx.plugin.settings.reentryWindowMinutes ?? 15),
      async (v) => {
        ctx.plugin.settings.reentryWindowMinutes = Number(v);
        await ctx.plugin.saveSettings();
        await ctx.plugin.reloadAllViews();
      }
    );

    // "Risk by symbol" is deliberately NOT here: it is an import-time gap
    // filler, not something a new trade uses, so it lives in Advanced with the
    // rest of the repair tools.
  },
};

/**
 * The contract a new manual trade starts on, or nothing.
 *
 * It was a switch that revealed a second row, and flipping it redrew the page.
 * One picker with `Off` as the first option says the same thing in one control,
 * and `Off` writes the empty string the rest of the app already understands.
 */
function renderDefaultContract(ctx: SettingsRenderContext, containerEl: HTMLElement): void {
  const s = ctx.plugin.settings;
  const contracts: string[] = [];
  for (const inst of CORE_INSTRUMENTS) for (const sym of [inst.mini, inst.micro]) contracts.push(sym);
  select(
    settingRow(containerEl, "list", "Default contract", "Pre-fill the contract on a new manual trade. You can change it on the trade itself."),
    [{ id: "", label: "Off — no pre-fill" }, ...contracts.map((sym) => ({ id: sym, label: contractLabel(sym) }))],
    s.defaultSymbol || "",
    async (v) => {
      s.defaultSymbol = v;
      await ctx.plugin.saveSettings();
      ctx.refreshValues?.();
    }
  );
}
