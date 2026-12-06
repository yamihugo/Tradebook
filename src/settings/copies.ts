import { Notice, type Setting } from "obsidian";
import { humanBytes, listSnapshotFiles, snapshotWhenSentence, storedRunSentence } from "../lib/snapshotLibrary";
import type { SnapshotListStorage } from "../lib/snapshotLibrary";
import type { SettingsRenderContext, SettingsSection } from "./sections";
import { groupLabel, settingRow } from "./row";

/**
 * The copies page: the one thing a trader comes here for, in two forms.
 *
 * An in-vault snapshot is not a backup — "backup" is reserved for the file a
 * person keeps somewhere else — so the section states the difference once and
 * never lets the two words drift.
 */
export const copiesSection: SettingsSection = {
  id: "backup",
  card: "copies",
  icon: "archive",
  title: "Backup",
  summary: () => "Two kinds of copy: snapshots kept inside this vault, and a file you keep somewhere else.",
  value: () => "",
  rows(ctx, containerEl) {
    groupLabel(containerEl, "Snapshots");
    // Two sentences, because there are two things to know: what a snapshot is,
    // and the one thing it cannot do.
    containerEl.createEl("p", {
      cls: "tj-set-note",
      text: "A snapshot is a copy kept inside this vault, taken once a day and whenever you press Snapshot now. It brings back a note you deleted or changed by mistake — and it dies with the vault.",
    });
    // The scheduled copy: one sentence about the last run, in the words
    // `describeLastRun` wrote, and the button a person presses when they do not
    // want to wait for tomorrow.
    const cadence = ctx.plugin.settings.snapshotCadence === "weekly" ? "Weekly" : "Daily";
    const snapshotRow = settingRow(containerEl, "archive", `${cadence} snapshot`, snapshotRowText(ctx));
    snapshotRow.addButton((b) =>
      b.setButtonText("Snapshot now").onClick(async () => {
        b.setDisabled(true);
        b.setButtonText("Saving…");
        try {
          await ctx.plugin.runSnapshotNow("manual");
        } catch (err) {
          console.error("[tradebook] manual snapshot failed:", err);
        } finally {
          snapshotRow.setDesc(snapshotRowText(ctx));
          void paintSnapshotLibrary(ctx, restoreRow);
          b.setButtonText("Snapshot now");
          b.setDisabled(false);
        }
      })
    );
    const restoreRow = settingRow(
      containerEl,
      "history",
      "Restore from a snapshot",
      "You see every note that changes before anything is written, and one press undoes the restore while the window is open."
    );
    restoreRow.addButton((b) => b.setButtonText("Restore…").onClick(() => ctx.deps.openSnapshots(ctx.plugin)));
    void paintSnapshotLibrary(ctx, restoreRow);

    groupLabel(containerEl, "Backup");
    containerEl.createEl("p", {
      cls: "tj-set-note",
      // What is inside, where it lands, and the one limit that matters: no images.
      text: `Notes and settings in one file, written to ${ctx.plugin.getBackupFolder()}. Chart images stay in the vault — copy the file somewhere else (a drive, a cloud folder, a USB stick) and it survives the vault.`,
    });
    settingRow(
      containerEl,
      "download",
      "Save a backup file",
      "Notes and settings in one file, so you can copy it anywhere else. The 7 newest are kept; older ones are removed and named when that happens."
    ).addButton((b) =>
      b.setButtonText("Save…").onClick(async () => {
        b.setDisabled(true);
        b.setButtonText("Writing…");
        try {
          const res = await ctx.plugin.exportEverything();
          const kb = Math.max(1, Math.round(res.bytes / 1024));
          const removed = Array.isArray(res.pruned) ? res.pruned.length : 0;
          // A file the trader asked for is never removed without being named.
          new Notice(
            `Backup saved: ${res.path} (${kb} KB · ${res.counts.trades} notes)` +
              (removed ? ` · ${removed} older backup${removed === 1 ? "" : "s"} removed` : "")
          );
        } catch (err) {
          console.error("[tradebook] backup failed", err);
          new Notice("Could not write the backup — check the console.");
        }
        b.setButtonText("Save…");
        b.setDisabled(false);
      })
    );
    // The gap the owner named: the file is written inside the vault, and copying
    // it out was a manual chore. Desktop only — a phone has no folder outside the
    // vault to write to, so the row is absent there rather than failing on press.
    if (canWriteOutsideVault(ctx)) renderSaveElsewhere(ctx, containerEl);

    // One row, two buttons: the file you restore and the undo of that restore. As
    // two peer rows they read as two more restores a trader has to tell apart.
    settingRow(
      containerEl,
      "upload",
      "Restore from a backup file",
      "Puts settings back and fills in notes your journal is missing — it never overwrites a note you have. Shows what is inside first, and saves your current settings as a safety copy; if that copy cannot be written, nothing is restored. Undo puts the settings from before the restore back."
    )
      .addButton((b) => b.setButtonText("Choose file…").onClick(() => pickBackupFile(ctx)))
      .addButton((b) => b.setButtonText("Undo last restore").onClick(() => void ctx.deps.openSettingsRestore(ctx.plugin)));
  },
};

/**
 * The Backup row's one line: the last run as `describeLastRun` wrote it, or
 * that no snapshot has been taken yet — plus the folder it lands in. Built on
 * demand so a manual run can refresh the row without re-rendering the tab.
 *
 * `storedRunSentence` puts the sentence in the product's words: an in-vault
 * copy is a snapshot, never a backup, because "backup" is reserved for the
 * file a person keeps somewhere else.
 */
function snapshotRowText(ctx: SettingsRenderContext): string {
  const base = `${storedRunSentence(ctx.plugin.settings.lastSnapshotSummary)} Written to ${ctx.plugin.getBackupFolder()}.`;
  const raw = ctx.plugin.settings.lastSnapshotWarnings;
  // data.json is editable and synced between builds: a string here used to
  // throw inside the Advanced tab's render and blank the whole page.
  const warnings = Array.isArray(raw) ? raw.filter((line): line is string => typeof line === "string") : [];
  if (!warnings.length) return base;
  // An incomplete copy is said out loud, on the row that reports the run — a
  // note left out of every snapshot is the loss this whole feature exists to stop.
  return `${base} ${warnings.join(" ")}`;
}

/**
 * The "Put notes back" row starts with the newest copy's time, then explains
 * itself. A folder that cannot be listed is not an error on this page: the
 * row keeps the sentence it was built with, and the screen behind the button
 * says what it found.
 */
async function paintSnapshotLibrary(ctx: SettingsRenderContext, row: Setting): Promise<void> {
  const app = ctx.plugin.app;
  const adapter = app?.vault?.adapter;
  if (!adapter || typeof adapter.list !== "function") return;
  try {
    const files = await listSnapshotFiles(adapter as unknown as SnapshotListStorage, ctx.plugin.getBackupFolder());
    if (!files.length) {
      row.setDesc("None yet — Tradebook takes the first one the next time it opens, or press Snapshot now above.");
      return;
    }
    const latest = files[0];
    const size = latest.bytes ? ` · ${humanBytes(latest.bytes)}` : "";
    row.setDesc(
      `Latest: ${snapshotWhenSentence(latest.takenAt)}${size}. You see every note that changes before anything is written, and one press undoes the restore while the window is open.`
    );
  } catch {
    /* the default sentence stands; the button still opens the screen */
  }
}

/**
 * Read the file the user picked, say what is inside it, and only then offer to
 * put it back. Everything the plugin owns travels in that one file.
 */
function pickBackupFile(ctx: SettingsRenderContext): void {
  const input = document.body.createEl("input", { attr: { type: "file", accept: ".json,application/json" } });
  input.setCssStyles({ display: "none" });
  input.addEventListener("change", () => {
    void (async () => {
      const file = input.files && input.files[0];
      input.remove();
      if (!file) return;
      let summary;
      try {
        summary = ctx.deps.summariseBackup(JSON.parse(await file.text()));
      } catch (err) {
        console.error("[tradebook] could not read the backup file", err);
        new Notice("That file is not readable JSON.");
        return;
      }
      if (!summary.ok) {
        new Notice(summary.error ?? "That file is not a backup from this plugin.");
        return;
      }
      ctx.deps.openBackupSummary(ctx.plugin, summary, (message) => {
        new Notice(message);
        ctx.refresh();
      });
    })();
  });
  input.click();
}

/**
 * Desktop vaults sit on a real filesystem, so the adapter can name the folder the
 * vault lives in. A phone has no such path, so the row is absent there instead of
 * offering a button that can only fail.
 */
function canWriteOutsideVault(ctx: SettingsRenderContext): boolean {
  const adapter = (ctx.plugin.app?.vault?.adapter ?? {}) as { getBasePath?: () => string };
  return typeof adapter.getBasePath === "function";
}

/**
 * "Save a copy somewhere else": the same backup file, written to a folder the
 * trader names. Remembered, so it is one press after the first time.
 */
function renderSaveElsewhere(ctx: SettingsRenderContext, containerEl: HTMLElement): void {
  const row = settingRow(
    containerEl,
    "folder-down",
    "Save a copy somewhere else",
    "Writes the same file into a folder you choose — a drive, a synced folder or a USB stick. Desktop only."
  );
  row.addText((text) =>
    text
      .setPlaceholder("/home/you/Documents/tradebook")
      .setValue(ctx.plugin.settings.backupElsewhereFolder ?? "")
      .onChange(async (v) => {
        ctx.plugin.settings.backupElsewhereFolder = v.trim();
        await ctx.plugin.saveSettings();
      })
  );
  row.addButton((b) =>
    b.setButtonText("Save a copy").onClick(async () => {
      const folder = (ctx.plugin.settings.backupElsewhereFolder ?? "").trim();
      b.setDisabled(true);
      b.setButtonText("Writing…");
      try {
        const res = await ctx.plugin.copyBackupElsewhere(folder);
        new Notice(`Copy saved: ${res.to}`);
      } catch (err) {
        const problem = err instanceof Error ? err.message : "Could not write the copy.";
        new Notice(problem);
      } finally {
        b.setButtonText("Save a copy");
        b.setDisabled(false);
      }
    })
  );
}
