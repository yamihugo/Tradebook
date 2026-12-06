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
    renderDefaultSymbol(ctx, containerEl);
    settingRow(containerEl, "shield", "Default risk", "Risk pre-filled on a new trade, in your currency. Type an entry price and it suggests a stop distance; type your own stop and this is ignored.")
      .addText((text) => {
        text.inputEl.type = "number";
        freeNumeric(text.inputEl);
        text.setValue(String(ctx.plugin.settings.defaultRisk ?? 0)).onChange(async (v) => {
          const n = Number(v);
          ctx.plugin.settings.defaultRisk = Number.isFinite(n) && n >= 0 ? n : 0;
          await ctx.plugin.saveSettings();
        });
      });

    // "Risk by symbol" is deliberately NOT here: it is an import-time gap
    // filler, not something a new trade uses, so it lives in Advanced with the
    // rest of the repair tools.
  },
};

/**
 * An optional default symbol. Off by default: a toggle reveals a dropdown of
 * the contracts we know, and turning it off clears the pre-fill.
 */
function renderDefaultSymbol(ctx: SettingsRenderContext, containerEl: HTMLElement): void {
  const s = ctx.plugin.settings;
  const contracts: string[] = [];
  for (const inst of CORE_INSTRUMENTS) for (const sym of [inst.mini, inst.micro]) contracts.push(sym);

  // The contract row is always in the DOM and merely shown or hidden. It used to
  // be created only when the symbol was already set, so flipping the toggle had
  // to re-render the whole page — which closed the picker and opened it again a
  // moment later, and looked like a glitch. One row, one visibility change.
  const toggleRow = settingRow(containerEl, "tag", "Default symbol", "Pre-fill the contract on a new manual trade. You can change it per trade; turning this off clears the pre-fill.");
  const contractRow = settingRow(containerEl, "list", "Contract", "The contract every new trade starts on.");
  select(
    contractRow,
    contracts.map((sym) => ({ id: sym, label: contractLabel(sym) })),
    s.defaultSymbol || contracts[0],
    async (v) => {
      s.defaultSymbol = v;
      await ctx.plugin.saveSettings();
    }
  );
  const showContractRow = (on: boolean): void => {
    contractRow.settingEl.toggleClass("tj-is-hidden", !on);
    contractRow.settingEl.setAttribute("aria-hidden", String(!on));
  };
  showContractRow(!!s.defaultSymbol);

  toggleRow.addToggle((tg) => {
    tg.setValue(!!s.defaultSymbol).onChange(async (v) => {
      s.defaultSymbol = v ? (s.defaultSymbol || contracts[0]) : "";
      showContractRow(v);
      await ctx.plugin.saveSettings();
    });
  });
}
