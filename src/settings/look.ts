import { Notice } from "obsidian";
import type { SettingsSection } from "./sections";
import { groupLabel, settingRow } from "./row";

/** Appearance: animations, privacy mode, the calendar, and the view reset. */
export const lookSection: SettingsSection = {
  id: "appearance",
  card: "look",
  icon: "palette",
  title: "Appearance",
  summary: () => "Animations, privacy mode and the calendar.",
  value: () => "",
  rows(ctx, containerEl) {
    groupLabel(containerEl, "Visuals");
    settingRow(containerEl, "sparkles", "Animations", "Count-ups, transitions and chart fades. Turn off on slower machines.")
      .addToggle((tg) => {
        tg.setValue(ctx.plugin.settings.animations !== false).onChange(async (v) => {
          ctx.plugin.settings.animations = v;
          await ctx.plugin.saveSettings();
          await ctx.plugin.reloadAllViews();
        });
      });
    settingRow(containerEl, "eye-off", "Privacy mode", "Blur monetary values for screenshots and streams. Hover to reveal.")
      .addToggle((tg) => {
        tg.setValue(ctx.plugin.settings.privacyMode === true).onChange(async (v) => {
          ctx.plugin.settings.privacyMode = v;
          await ctx.plugin.saveSettings();
          await ctx.plugin.reloadAllViews();
        });
      });
    groupLabel(containerEl, "Calendar");
    settingRow(containerEl, "calendar", "Show weekends", "Off keeps Monday–Friday. On adds Saturday and Sunday to the calendar.")
      .addToggle((tg) => {
        tg.setValue(ctx.plugin.settings.showWeekends === true).onChange(async (v) => {
          ctx.plugin.settings.showWeekends = v;
          await ctx.plugin.saveSettings();
          await ctx.plugin.reloadAllViews();
        });
      });

    groupLabel(containerEl, "Reset");
    settingRow(
      containerEl,
      "rotate-ccw",
      "Reset view & appearance",
      "Restores only your view and appearance preferences — Home layout, columns, formatting, sidebar, animations, privacy and new-trade defaults. Your trades, accounts, time zone, import zone and journal folder are left untouched."
    ).addButton((b) =>
      b.setButtonText("Reset")
        .setWarning()
        .onClick(async () => {
        ctx.plugin.restoreHomeFoundation();
        ctx.plugin.settings.homeGridCols = 24;
        ctx.plugin.settings.tradeLog = {};
        ctx.plugin.settings.tradeLogColOrder = undefined;
        ctx.plugin.settings.sidebar = {};
        ctx.plugin.settings.animations = true;
        ctx.plugin.settings.privacyMode = false;
        ctx.plugin.settings.showWeekends = false;
        ctx.plugin.settings.openHomeOnStartup = false;
        ctx.plugin.settings.tabBehavior = "replace";
        ctx.plugin.settings.dateFormat = "YYYY-MM-DD";
        ctx.plugin.settings.weekStart = "monday";
        ctx.plugin.settings.use24HourTime = true;
        ctx.plugin.settings.showSeconds = true;
        ctx.plugin.settings.defaultSymbol = "";
        ctx.plugin.settings.defaultRisk = 200;
        await ctx.plugin.saveSettings();
        await ctx.plugin.reloadAllViews();
        new Notice("View and appearance preferences reset.");
        ctx.refresh();
      })
    );
  },
};
