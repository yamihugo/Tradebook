import type { SettingsSection } from "./sections";
import { groupLabel, select, settingRow } from "./row";

/** The four ways a time can read: clock, and whether seconds show. */
export type ClockChoice = "24s" | "24" | "12s" | "12";

export function clockChoice(use24HourTime: boolean, showSeconds: boolean): ClockChoice {
  return `${use24HourTime ? "24" : "12"}${showSeconds ? "s" : ""}` as ClockChoice;
}

export function readClockChoice(id: string): { use24HourTime: boolean; showSeconds: boolean } {
  return { use24HourTime: id.startsWith("24"), showSeconds: id.endsWith("s") };
}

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
    settingRow(containerEl, "user-round", "Your name", "Used in the greeting on Home. Leave it empty if you would rather not see your name.")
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
    // One row, one picker, two keys. "24-hour" and "Show seconds" were two
    // switches that read as unrelated choices; they are one decision about how a
    // time looks, and the pair only needs one line on the page.
    const clock = (): ClockChoice => clockChoice(ctx.plugin.settings.use24HourTime === true, ctx.plugin.settings.showSeconds === true);
    select(
      settingRow(containerEl, "clock", "Time", "How times read everywhere: the clock, and whether seconds show."),
      [
        { id: "24s", label: "14:30:07", note: "24-hour · with seconds" },
        { id: "24", label: "14:30", note: "24-hour" },
        { id: "12s", label: "2:30:07 PM", note: "12-hour · with seconds" },
        { id: "12", label: "2:30 PM", note: "12-hour" },
      ],
      clock(),
      async (v) => {
        const next = readClockChoice(v);
        ctx.plugin.settings.use24HourTime = next.use24HourTime;
        ctx.plugin.settings.showSeconds = next.showSeconds;
        await ctx.plugin.saveSettings();
        await ctx.plugin.reloadAllViews();
      }
    );
    select(
      settingRow(containerEl, "calendar-range", "Week starts on", "Sets where 'this week' begins, for the calendar and every weekly figure."),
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
