import { TIMEZONE_OPTIONS, detectSystemZone } from "../tz";
import type { PeriodId } from "../lib/periods";
import type { SettingsRenderContext, SettingsSection } from "./sections";
import { groupLabel, select, settingRow } from "./row";

/** Journal: where it lives, its clock, and how views open. */
export const journalSection: SettingsSection = {
  id: "journal",
  card: "journal",
  icon: "notebook-text",
  title: "Journal",
  summary: () => "Where the journal lives, its clock, and how views open.",
  value: () => "",
  rows(ctx, containerEl) {
    groupLabel(containerEl, "Location");
    settingRow(containerEl, "folder", "Journal folder", "Where trades and prints are filed. Changing it does not move existing notes.")
      .addText((text) =>
        text.setValue(ctx.plugin.settings.tradesFolder).onChange(async (v) => {
          ctx.plugin.settings.tradesFolder = v.trim();
          await ctx.plugin.saveSettings();
        })
      );

    groupLabel(containerEl, "Time");
    renderTimezone(ctx, containerEl);

    groupLabel(containerEl, "Behaviour");
    settingRow(containerEl, "play", "Open Home on startup", "Automatically open Home when the plugin loads.")
      .addToggle((tg) => {
        tg.setValue(ctx.plugin.settings.openHomeOnStartup === true).onChange(async (v) => {
          ctx.plugin.settings.openHomeOnStartup = v;
          await ctx.plugin.saveSettings();
        });
      });
    select(
      settingRow(containerEl, "panels-top-left", "Open pages in", "Whether opening a Tradebook page replaces the tab or opens a new one."),
      [{ id: "replace", label: "This tab" }, { id: "new", label: "A new tab" }],
      ctx.plugin.settings.tabBehavior || "replace",
      async (v) => {
        ctx.plugin.settings.tabBehavior = v as "replace" | "new";
        await ctx.plugin.saveSettings();
      }
    );
    select(
      settingRow(containerEl, "calendar-clock", "Default period", "What Home and the Trade Log open with, before you pick another."),
      [{ id: "all", label: "All time" }, { id: "thismonth", label: "This month" }, { id: "thisweek", label: "This week" }, { id: "today", label: "Today" }],
      ctx.plugin.settings.defaultPeriod ?? "all",
      async (v) => {
        ctx.plugin.settings.defaultPeriod = v as PeriodId;
        await ctx.plugin.saveSettings();
        await ctx.plugin.reloadAllViews();
      }
    );
  },
};

function renderTimezone(ctx: SettingsRenderContext, containerEl: HTMLElement): void {
  containerEl.createEl("p", {
    text: "Trade times use one journal timezone across devices. New York (Eastern Time) is the default.",
    cls: "tj-set-note",
  });
  select(
    settingRow(containerEl, "clock", "Journal time zone", "Every trade is shown and stored in this zone, so times read as you wrote them. Daylight saving is handled for you; pick \u2018None\u2019 to keep times exactly as typed."),
    TIMEZONE_OPTIONS.map((opt) => ({ id: opt.zone, label: opt.label })),
    ctx.plugin.settings.timeZone,
    async (v) => {
      ctx.plugin.settings.timeZone = v;
      await ctx.plugin.saveSettings();
      await ctx.plugin.reloadAllViews();
    }
  );
  const detected = detectSystemZone();
  select(
    settingRow(containerEl, "plane", "Import time zone", `The zone your broker writes its CSV in; trades are converted to your journal zone.`),
    [{ id: "", label: `This computer (${detected})`, note: "detected" }, ...TIMEZONE_OPTIONS.filter((opt) => opt.zone).map((opt) => ({ id: opt.zone, label: opt.label }))],
    ctx.plugin.settings.importZone || "",
    async (v) => {
      ctx.plugin.settings.importZone = v;
      await ctx.plugin.saveSettings();
    },
    `Leave on "This computer" unless your broker's export uses another zone. Currently ${detected}.`
  );
}
