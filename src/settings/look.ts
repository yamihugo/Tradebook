import { Notice } from "obsidian";
import { confirmAction } from "../lib/confirm";
import type { SettingsSection } from "./sections";
import { groupLabel, select, settingRow } from "./row";

/** Appearance: animations, privacy mode, the calendar, and the view reset. */
export const lookSection: SettingsSection = {
  id: "appearance",
  card: "look",
  icon: "palette",
  title: "Appearance",
  summary: () => "How it looks, and how it opens.",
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
    groupLabel(containerEl, "Opening");
    settingRow(containerEl, "play", "Open Home on startup", "Open Home when the plugin loads.")
      .addToggle((tg) => {
        tg.setValue(ctx.plugin.settings.openHomeOnStartup === true).onChange(async (v) => {
          ctx.plugin.settings.openHomeOnStartup = v;
          await ctx.plugin.saveSettings();
        });
      });
    select(
      settingRow(containerEl, "panels-top-left", "Open pages in", "Replace the tab you are in, or open a new one."),
      [{ id: "replace", label: "This tab" }, { id: "new", label: "A new tab" }],
      ctx.plugin.settings.tabBehavior || "replace",
      async (v) => {
        ctx.plugin.settings.tabBehavior = v as "replace" | "new";
        await ctx.plugin.saveSettings();
      }
    );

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
      "Reset view settings",
      "Puts back the defaults for how the app looks and opens: Home layout, columns, sidebar, animations, privacy, weekends, dates, times, week start, start page, tab behaviour and the new-trade defaults. Your trades, accounts, both time zones and your journal folder are not touched."
    ).addButton((b) =>
      b.setButtonText("Reset")
        .setWarning()
        .onClick(async () => {
        // Names the blast radius first, in the plugin's own dialog: this writes 13
        // settings across four cards plus the Home layout, and "reset" on its own
        // is a gamble.
        const ok = await confirmAction(ctx.plugin.app, {
          title: "Reset how it looks and opens?",
          body:
            "This puts back the Home layout, columns, sidebar, animations, privacy, weekends, dates, times, week start, start page, tab behaviour and the new trade defaults.\n\nYour trades, accounts, time zones and journal folder stay as they are.",
          confirmLabel: "Reset",
          cancelLabel: "Keep them",
          destructive: true,
        });
        if (!ok) return;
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
