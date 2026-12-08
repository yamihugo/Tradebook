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

    // "Open Home on startup" and "Open pages in" live in Look: they are about how
    // the app opens, not about where the journal lives, and a trader looking for
    // "why does it open a new tab" will never think to look here.
    groupLabel(containerEl, "Opening");
    select(
      settingRow(containerEl, "calendar-clock", "Default period", "What Home and the Trade Log open with, before you pick another."),
      // Every period the ledger can read, and no invented one. The old list had
      // four entries and wrote "thismonth", which is not a PeriodId: the ledger
      // calls the current month "1m", so a stored "thismonth" could not be read back.
      [
        { id: "today", label: "Today" },
        { id: "yesterday", label: "Yesterday" },
        { id: "thisweek", label: "This week" },
        { id: "lastweek", label: "Last week" },
        { id: "1m", label: "This month" },
        { id: "lastmonth", label: "Last month" },
        { id: "thisquarter", label: "This quarter" },
        { id: "lastquarter", label: "Last quarter" },
        { id: "thisyear", label: "This year" },
        { id: "lastyear", label: "Last year" },
        { id: "all", label: "All time" },
      ],
      // A journal that stored the old "thismonth" keeps working: it reads as "1m".
      String(ctx.plugin.settings.defaultPeriod ?? "all") === "thismonth"
        ? "1m"
        : String(ctx.plugin.settings.defaultPeriod ?? "all"),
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
      ctx.refreshValues?.();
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
