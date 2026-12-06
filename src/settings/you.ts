import type { SettingsSection } from "./sections";
import { groupLabel, select, settingRow } from "./row";

/** General: who you are, and how money, dates and times read. */
export const generalSection: SettingsSection = {
  id: "general",
  card: "you",
  icon: "settings",
  title: "General",
  summary: () => "Currency, your name and how dates and times are shown.",
  value: () => "",
  rows(ctx, containerEl) {
    groupLabel(containerEl, "You");
    settingRow(containerEl, "user-round", "Your name", "Used in the Home greeting, e.g. 'Good morning, Alex'.")
      .addText((text) =>
        text
          .setPlaceholder("Your name")
          .setValue(ctx.plugin.settings.journalName)
          .onChange(async (v) => {
            ctx.plugin.settings.journalName = v.trim();
            await ctx.plugin.saveSettings();
            await ctx.plugin.reloadAllViews();
          })
      );
    groupLabel(containerEl, "Money, dates and times");
    select(
      settingRow(containerEl, "coins", "Currency", "The symbol shown next to every amount. It changes how figures read; it never converts them."),
      ([["$", "US Dollar  $"], ["€", "Euro  €"], ["£", "Pound Sterling  £"], ["¥", "Japanese Yen  ¥"], ["R$", "Brazilian Real  R$"]] as [string, string][])
        .map(([id, label]) => ({ id, label })),
      ctx.plugin.settings.currency || "$",
      async (v) => {
        ctx.plugin.settings.currency = v;
        await ctx.plugin.saveSettings();
        await ctx.plugin.reloadAllViews();
      }
    );

    // The label is the date itself, so the choice is read at a glance; the exact
    // pattern it stands for is the small line under it, not the headline.
    select(
      settingRow(containerEl, "calendar-days", "Date format", "How dates read everywhere in Tradebook."),
      [
        { id: "YYYY-MM-DD", label: "2026-09-13", note: "ISO · year, month, day" },
        { id: "DD/MM/YYYY", label: "13/09/2026", note: "day first" },
        { id: "MM/DD/YYYY", label: "09/13/2026", note: "month first" },
        { id: "D MMM YYYY", label: "13 Sep 2026", note: "13 Sept 2026 · words" },
      ],
      ctx.plugin.settings.dateFormat || "YYYY-MM-DD",
      async (v) => {
        ctx.plugin.settings.dateFormat = v;
        await ctx.plugin.saveSettings();
        await ctx.plugin.reloadAllViews();
      },
      "This changes how dates are written and read everywhere in Tradebook. The dates themselves are never altered."
    );
    settingRow(containerEl, "clock", "24-hour time", "Write times as 14:30 instead of 2:30 PM, everywhere they appear.")
      .addToggle((tg) => {
        tg.setValue(ctx.plugin.settings.use24HourTime === true).onChange(async (v) => {
          ctx.plugin.settings.use24HourTime = v;
          await ctx.plugin.saveSettings();
          await ctx.plugin.reloadAllViews();
        });
      });
    settingRow(containerEl, "timer", "Show seconds", "Add seconds to entry and exit times.")
      .addToggle((tg) => {
        tg.setValue(ctx.plugin.settings.showSeconds === true).onChange(async (v) => {
          ctx.plugin.settings.showSeconds = v;
          await ctx.plugin.saveSettings();
          await ctx.plugin.reloadAllViews();
        });
      });
    select(
      settingRow(containerEl, "calendar-range", "Week starts on", "Where 'This week' and 'Last week' begin, and how the calendar draws a week."),
      [{ id: "monday", label: "Monday" }, { id: "sunday", label: "Sunday" }],
      ctx.plugin.settings.weekStart ?? "monday",
      async (v) => {
        ctx.plugin.settings.weekStart = v as "monday" | "sunday";
        await ctx.plugin.saveSettings();
        await ctx.plugin.reloadAllViews();
      }
    );
  },
};
