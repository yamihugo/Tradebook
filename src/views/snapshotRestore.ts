import { Modal, Notice } from "obsidian";
import type TradebookPlugin from "../main";
import { applyRestore, planRestore, undoRestore } from "../lib/backupRestore";
import type {
  ExistingNote,
  ExistingNotes,
  PlanRestoreResult,
  RestoreApplyResult,
  RestorePlan,
  RestoreStorage,
  UndoResult,
} from "../lib/backupRestore";
import { SNAPSHOT_VERSION, verifySnapshotText } from "../lib/snapshots";
import type { SnapshotVerification } from "../lib/snapshots";
import {
  humanBytes,
  listSnapshotFiles,
  restoreHasWork,
  restoreOutlook,
  snapshotWhenSentence,
  snapshotWording,
  vaultCreateOnlyWriter,
  vaultNoteWriter,
} from "../lib/snapshotLibrary";
import type { NoteVault, SnapshotFile } from "../lib/snapshotLibrary";

/**
 * The snapshots screen: what the vault already holds, what one would change,
 * and the one button that changes it.
 *
 * This screen exists to answer three questions in that order, and it answers
 * them *before* it writes anything:
 *
 *  1. Which copy is this? — the time it was taken, its size, and whether the
 *     file itself still checks out.
 *  2. What happens to my notes? — one sentence per kind of note (missing,
 *     already the same, changed since), with the note names under each.
 *  3. Can I take it back? — the restore writes a record first; while this
 *     window is open, one press removes exactly the notes it added.
 *
 * The engine owns every rule (validation, ordering, read-back, undo). This
 * file only renders its answers and passes `writeNote` through the Vault API,
 * which is what Obsidian's guidelines ask for notes.
 */
export function openSnapshots(plugin: TradebookPlugin): void {
  new SnapshotRestoreModal(plugin).open();
}

/** The adapter calls the engine needs, plus the folder listing this screen adds. */
type SnapshotFolderAdapter = RestoreStorage & {
  list(path: string): Promise<{ files: readonly string[] }>;
  stat(path: string): Promise<{ size: number } | null>;
};

interface AppliedState {
  result: RestoreApplyResult;
  settingsRestored: boolean;
  /** The box was ticked when the restore ran, whether or not it was honoured. */
  settingsAsked: boolean;
}

interface UndoneState {
  result: UndoResult;
}

export class SnapshotRestoreModal extends Modal {
  private files: SnapshotFile[] = [];
  private selected?: SnapshotFile;
  private verification?: SnapshotVerification;
  private plan?: RestorePlan;
  private planProblems: string[] = [];
  private plannedAt = "";
  private loading = false;
  private busy = false;
  private unreadable = "";
  private replaceDiffers = false;
  // Off by default: a button that says "Put my notes back" must not revert
  // accounts and payouts as a side effect. The box is one click away.
  private restoreSettings = false;
  private applied?: AppliedState;
  private undone?: UndoneState;
  private body!: HTMLElement;

  constructor(private readonly plugin: TradebookPlugin) {
    super(plugin.app);
  }

  async onOpen(): Promise<void> {
    const { contentEl } = this;
    // The width belongs to the modal box. Setting it on the content alone made the
    // content wider than the box, so every line was clipped at the right edge and
    // the buttons sat outside the visible area.
    // `modalEl` is the box Obsidian sizes; a test host may not provide it.
    this.modalEl?.addClass?.("tj-snap-modal");
    contentEl.addClass("tj-snap-content");
    contentEl.createEl("h2", { text: "Restore from a snapshot" });
    this.body = contentEl.createDiv({ cls: "tj-snap-body" });
    await this.load();
  }

  onClose(): void {
    this.contentEl.empty();
  }

  // ---------------------------------------------------------------- Loading

  private get adapter(): SnapshotFolderAdapter {
    return this.plugin.app.vault.adapter as unknown as SnapshotFolderAdapter;
  }

  private async load(): Promise<void> {
    this.loading = true;
    this.render();
    try {
      this.files = await listSnapshotFiles(this.adapter, this.plugin.getBackupFolder());
    } catch (err) {
      console.error("[tradebook] could not list snapshots:", err);
      this.files = [];
    }
    this.loading = false;

    // Open on the newest copy that still checks out, so one press on Settings
    // lands on a usable preview rather than a menu nobody asked for.
    let first: SnapshotFile | undefined;
    for (const file of this.files) {
      const check = await this.inspect(file);
      if (check?.ok) {
        first = file;
        break;
      }
    }
    if (!first && this.files.length) first = this.files[0];
    if (first) await this.select(first);
    else this.render();
  }

  private async inspect(file: SnapshotFile): Promise<SnapshotVerification | undefined> {
    try {
      return verifySnapshotText(await this.adapter.read(file.path));
    } catch (err) {
      this.unreadable = err instanceof Error ? err.message : String(err);
      return undefined;
    }
  }

  private async select(file: SnapshotFile): Promise<void> {
    this.selected = file;
    this.applied = undefined;
    this.undone = undefined;
    this.plan = undefined;
    this.verification = undefined;
    this.planProblems = [];
    this.unreadable = "";
    this.replaceDiffers = false;
    this.plannedAt = new Date().toISOString();
    this.loading = true;
    this.render();

    const check = await this.inspect(file);
    this.verification = check;
    if (check?.ok && check.snapshot) {
      const parsed: PlanRestoreResult = planRestore(check.snapshot, await this.existingNotes(), {
        root: this.plugin.getTradesFolder(),
        now: this.plannedAt,
      });
      if (parsed.ok) this.plan = parsed.plan;
      else this.planProblems = parsed.problems;
    }
    this.loading = false;
    this.render();
  }

  /**
   * What is in the vault now, in the honest shape: a note's text, so the plan
   * can say "already the same" instead of guessing. Prints and other files are
   * passed as bare paths — the plan only checks whether they are here.
   */
  private async existingNotes(): Promise<ExistingNotes> {
    const root = this.plugin.getTradesFolder();
    const out: Array<ExistingNote | string> = [];
    for (const file of this.plugin.app.vault.getFiles()) {
      if (!file.path.startsWith(`${root}/`)) continue;
      if (file.path.startsWith(`${root}/_tradebook/`)) continue;
      if (file.extension !== "md") {
        out.push(file.path);
        continue;
      }
      try {
        out.push({ path: file.path, content: await this.plugin.app.vault.cachedRead(file) });
      } catch {
        // Present but unreadable: the plan reports it as "present, not compared".
        out.push(file.path);
      }
    }
    return out;
  }

  // ---------------------------------------------------------------- Painting

  private render(): void {
    if (!this.body) return;
    this.body.empty();
    this.body.createEl("p", {
      cls: "tj-set-note",
      text: "Copies Tradebook keeps for you inside this vault. Pick one to see exactly which notes it would put back — nothing is written until you press the button.",
    });
    this.body.createEl("p", {
      cls: "tj-snap-warn",
      text: "A snapshot lives in the same vault as your notes. It cannot survive a lost disk, a deleted vault, or a wiped phone — that is what a backup file kept somewhere else is for.",
    });

    if (this.loading && !this.files.length) {
      this.body.createEl("p", { cls: "tj-backup-note", text: "Reading the snapshot folder…" });
      return;
    }
    if (!this.files.length) {
      this.body.createEl("p", {
        cls: "tj-backup-note",
        text: "No snapshots yet. Tradebook takes one each day you open it, and you can take one now from Settings → Advanced.",
      });
      this.actions(this.body, [{ label: "Close", primary: false, onClick: () => this.close() }]);
      return;
    }

    this.body.createDiv({ cls: "tj-snap-listlabel", text: "Snapshots in this vault" });
    // No role="list": its children are buttons, and a list of non-items is
    // announced as an empty list. The label above names the group.
    const list = this.body.createDiv({ cls: "tj-snap-list" });
    for (const file of this.files) {
      const chosen = file.path === this.selected?.path;
      const row = list.createEl("button", {
        cls: "tj-snap-item" + (chosen ? " is-selected" : ""),
        // No explicit role: a <button> inside the list keeps its own semantics,
        // and aria-pressed is only valid on a button. Overriding role here made a
        // screen reader announce a list item that could not be pressed — the only
        // control for choosing a snapshot.
        attr: { type: "button", "aria-pressed": String(chosen) },
      });
      const when = row.createSpan({ cls: "tj-snap-when", text: snapshotWhenSentence(file.takenAt) });
      if (file.bytes) when.createSpan({ cls: "tj-snap-size", text: humanBytes(file.bytes) });
      row.addEventListener("click", () => {
        if (this.busy) return;
        void this.select(file);
      });
    }

    if (this.applied) {
      this.renderResult(this.body);
      return;
    }
    if (this.undone) {
      this.renderUndone(this.body);
      return;
    }
    if (this.loading) {
      this.body.createEl("p", { cls: "tj-backup-note", text: "Reading this snapshot…" });
      return;
    }
    this.renderPreview(this.body);
  }

  /** A file from a format older than this build — the case where "update" is absurd. */
  private isOlderFormat(): boolean {
    const version = this.verification?.version;
    return typeof version === "number" && version < SNAPSHOT_VERSION;
  }

  private renderPreview(parent: HTMLElement): void {
    if (this.unreadable) {
      parent.createEl("p", { cls: "tj-backup-error", text: `This snapshot could not be read (${this.unreadable}) — it may not be downloaded yet.` });
      this.actions(parent, [{ label: "Close", primary: false, onClick: () => this.close() }]);
      return;
    }
    if (this.verification && !this.verification.ok) {
      parent.createEl("p", {
        cls: "tj-backup-error",
        text:
          this.verification.state === "unsupported"
            ? this.isOlderFormat()
              ? "This snapshot was written by an older Tradebook that kept no way to check it. It is kept as a record and cannot be put back."
              : "This snapshot was made by a newer version of Tradebook. Update the plugin before restoring it."
            : "This file is damaged, so it cannot be used. Pick another snapshot.",
      });
      const details = parent.createDiv({ cls: "tj-snap-details" });
      for (const problem of this.verification.problems.slice(0, 4)) {
        details.createDiv({ text: snapshotWording(problem) });
      }
      this.actions(parent, [{ label: "Close", primary: false, onClick: () => this.close() }]);
      return;
    }
    if (this.planProblems.length) {
      parent.createEl("p", { cls: "tj-backup-error", text: "This snapshot cannot be put back. Nothing was changed." });
      const details = parent.createDiv({ cls: "tj-snap-details" });
      for (const problem of this.planProblems.slice(0, 6)) details.createDiv({ text: snapshotWording(problem) });
      this.actions(parent, [{ label: "Close", primary: false, onClick: () => this.close() }]);
      return;
    }
    const plan = this.plan;
    if (!plan) return;

    const head = parent.createDiv({ cls: "tj-snap-previewhead" });
    head.createDiv({ cls: "tj-snap-previewtitle", text: `Taken ${snapshotWhenSentence(plan.snapshot.takenAt)}` });
    const meta: string[] = [`${plan.notes.length} note${plan.notes.length === 1 ? "" : "s"}`];
    if (this.selected?.bytes) meta.push(humanBytes(this.selected.bytes));
    if (plan.snapshot.vault) meta.push(`from “${plan.snapshot.vault}”`);

    head.createDiv({ cls: "tj-snap-previewmeta", text: meta.join(" · ") });

    if (plan.remapped) {
      parent.createEl("p", {
        cls: "tj-snap-wording",
        text: `It was taken under ${plan.sourceRoot}/; your journal is ${plan.root}/ now, so the notes go to your current folder.`,
      });
    }

    const outlook = restoreOutlook(plan, { replaceDiffers: this.replaceDiffers });
    if (!restoreHasWork(plan, { replaceDiffers: this.replaceDiffers })) {
      parent.createEl("p", { cls: "tj-snap-nothing", text: "Nothing to put back — your journal already matches this snapshot." });
    }
    for (const line of outlook) {
      const box = parent.createDiv({ cls: `tj-snap-line is-${line.kind}` });
      box.createSpan({ cls: "tj-snap-linetext", text: line.text });
      if (line.paths.length) {
        const details = box.createEl("details", { cls: "tj-snap-paths" });
        details.createEl("summary", {
          text: `Show the ${line.paths.length === 1 ? "note" : `${line.paths.length} notes`}`,
        });
        const paths = details.createDiv({ cls: "tj-snap-pathlist" });
        for (const path of line.paths) paths.createDiv({ cls: "tj-snap-path", text: path });
      }
    }

    const options = parent.createDiv({ cls: "tj-snap-options" });
    this.checkbox(
      options,
      "Put my settings back too",
      "Accounts, payouts, layouts and preferences as they were when this snapshot was taken. Your journal folder stays where it is now.",
      this.restoreSettings,
      (value) => {
        this.restoreSettings = value;
      }
    );
    if (plan.differs.length) {
      this.checkbox(
        options,
        "Replace the notes I have changed since",
        "Only the notes listed above as changed. Your current text is kept beside each note, in a copy you can open.",
        this.replaceDiffers,
        (value) => {
          this.replaceDiffers = value;
          this.render();
        }
      );
    }

    const can = restoreHasWork(plan, { replaceDiffers: this.replaceDiffers });
    this.actions(parent, [
      { label: "Cancel", primary: false, onClick: () => this.close() },
      { label: "Put my notes back", primary: true, disabled: !can, onClick: () => void this.apply() },
    ]);
  }

  private renderResult(parent: HTMLElement): void {
    const state = this.applied;
    if (!state) return;
    const { result } = state;
    parent.createDiv({
      cls: "tj-snap-resulthead" + (result.ok ? " is-ok" : " is-part"),
      text: result.ok ? "Done — your notes are back." : "Partly done — some notes were not put back.",
    });

    const facts = parent.createDiv({ cls: "tj-backup-list" });
    const fact = (label: string, value: string): void => {
      const row = facts.createDiv({ cls: "tj-backup-row" });
      row.createSpan({ cls: "tj-backup-k", text: label });
      row.createSpan({ cls: "tj-backup-v", text: value });
    };
    if (result.created.length) fact("Notes put back", String(result.created.length));
    if (result.replaced.length) fact("Notes replaced", String(result.replaced.length));
    if (result.unchanged.length) fact("Already the same", String(result.unchanged.length));
    if (result.kept.length) fact("Left as they are", String(result.kept.length));
    if (result.appeared.length) fact("Appeared while restoring", String(result.appeared.length));
    if (result.failed.length) fact("Could not be written", String(result.failed.length));
    if (state.settingsRestored) fact("Settings", "Put back");
    else if (state.settingsAsked) {
      // The box was ticked and honoured only if every note was written. Saying
      // nothing here is the one thing this screen must not do: the trader asked
      // for the settings back and would read "Partly done" as a note problem.
      fact("Settings", "Left as they are");
      parent.createEl("p", {
        cls: "tj-backup-error",
        text: "Your settings were not put back: they only go back when every note is written, and this restore stopped first.",
      });
    }

    if (result.replaced.length) {
      parent.createEl("p", {
        cls: "tj-snap-wording",
        text: "Your previous text is beside each replaced note, in a copy whose name starts “pre-restore”.",
      });
    }
    for (const failure of result.failed.slice(0, 6)) {
      parent.createEl("p", { cls: "tj-backup-error", text: `${failure.path} — ${snapshotWording(failure.problem)}` });
    }
    for (const problem of result.problems) {
      parent.createEl("p", { cls: "tj-backup-error", text: snapshotWording(problem) });
    }

    const canUndo = !!result.manifest && result.created.length > 0;
    if (canUndo) {
      parent.createEl("p", {
        cls: "tj-backup-note",
        text: "Undo removes the notes this restore added — only those, and only while they still read as it wrote them.",
      });
    }

    const buttons = [
      { label: "Close", primary: false, onClick: () => this.close() },
    ] as Array<{ label: string; primary: boolean; disabled?: boolean; onClick: () => void }>;
    if (canUndo) buttons.unshift({ label: "Undo this restore", primary: false, onClick: () => void this.undo() });
    this.actions(parent, buttons);
  }

  private renderUndone(parent: HTMLElement): void {
    const state = this.undone;
    if (!state) return;
    const { result } = state;
    parent.createDiv({ cls: "tj-snap-resulthead is-ok", text: "Undone." });
    parent.createEl("p", {
      cls: "tj-snap-wording",
      text: result.removed.length
        ? `${result.removed.length} note${result.removed.length === 1 ? "" : "s"} removed — your journal is back as it was before this restore.`
        : "Nothing needed removing.",
    });
    for (const kept of result.kept) {
      parent.createEl("p", { cls: "tj-snap-wording", text: `${kept.path} was kept: ${snapshotWording(kept.reason)}.` });
    }
    for (const problem of result.problems) {
      parent.createEl("p", { cls: "tj-backup-error", text: snapshotWording(problem) });
    }
    this.actions(parent, [{ label: "Close", primary: false, onClick: () => this.close() }]);
  }

  private actions(
    parent: HTMLElement,
    buttons: Array<{ label: string; primary: boolean; disabled?: boolean; onClick: () => void }>
  ): void {
    const bar = parent.createDiv({ cls: "tj-backup-actions" });
    for (const spec of buttons) {
      const button = bar.createEl("button", {
        cls: spec.primary ? "mod-cta" : "",
        text: this.busy && spec.primary ? "Putting notes back…" : spec.label,
        attr: { type: "button" },
      });
      button.disabled = this.busy || spec.disabled === true;
      button.addEventListener("click", spec.onClick);
    }
  }

  private checkbox(
    parent: HTMLElement,
    title: string,
    desc: string,
    checked: boolean,
    onChange: (value: boolean) => void
  ): void {
    const label = parent.createEl("label", { cls: "tj-snap-opt" });
    const input = label.createEl("input", { attr: { type: "checkbox" }, cls: "tj-snap-optbox" });
    input.checked = checked;
    input.disabled = this.busy;
    input.addEventListener("change", () => onChange(input.checked));
    const text = label.createDiv({ cls: "tj-snap-opttext" });
    text.createSpan({ cls: "tj-snap-opttitle", text: title });
    text.createSpan({ cls: "tj-snap-optdesc", text: desc });
  }

  // ---------------------------------------------------------------- Actions

  private async apply(): Promise<void> {
    const plan = this.plan;
    if (!plan || this.busy) return;
    this.busy = true;
    this.render();
    try {
      const result = await applyRestore(this.adapter, plan, {
        settingsBefore: this.plugin.settings,
        useBackupText: this.replaceDiffers ? plan.differs : [],
        // A missing note is created, never overwritten; a note being replaced is
        // written through the Vault API so editors and the index see it.
        createNote: vaultCreateOnlyWriter(this.plugin.app.vault as unknown as NoteVault),
        writeNote: vaultNoteWriter(this.plugin.app.vault as unknown as NoteVault),
      });

      let settingsRestored = false;
      const settingsAsked = this.restoreSettings;
      if (result.applied) {
        if (result.verified && settingsAsked) {
          settingsRestored = await this.putSettingsBack(plan.settings, plan.root);
        }
        this.plugin.clearTradeCache();
        await this.plugin.reloadAllViews();
      }

      this.applied = { result, settingsRestored, settingsAsked };
      new Notice(
        result.ok
          ? `Snapshot put back: ${result.created.length} note${result.created.length === 1 ? "" : "s"}.`
          : "The restore stopped before every note was written — the list says which."
      );
    } catch (err) {
      console.error("[tradebook] snapshot restore failed:", err);
      new Notice("The restore failed — check the console for the reason.");
    } finally {
      this.busy = false;
      this.render();
    }
  }

  private async undo(): Promise<void> {
    const manifest = this.applied?.result.manifest;
    if (!manifest || this.busy) return;
    const settingsWereRestored = this.applied?.settingsRestored === true;
    this.busy = true;
    this.render();
    try {
      const result = await undoRestore(this.adapter, manifest);
      if (result.ok && result.settings && settingsWereRestored) {
        await this.putSettingsBack(result.settings, this.plugin.getTradesFolder());
      }
      this.plugin.clearTradeCache();
      await this.plugin.reloadAllViews();
      this.undone = { result };
      this.applied = undefined;
      new Notice(result.ok ? "Restore undone." : "Undo could not finish — the list says which notes were kept.");
    } catch (err) {
      console.error("[tradebook] undo of a snapshot restore failed:", err);
      new Notice("Undo failed — check the console for the reason.");
    } finally {
      this.busy = false;
      this.render();
    }
  }

  /**
   * The settings half of a restore, written by the caller because the engine
   * deliberately never touches them. The journal folder is the one value the
   * snapshot must not win: the notes were just put under the folder this vault
   * uses now, so `tradesFolder` stays there even when the snapshot was taken
   * under another one.
   */
  private async putSettingsBack(values: unknown, root: string): Promise<boolean> {
    if (!values || typeof values !== "object" || Array.isArray(values)) return false;
    try {
      Object.assign(this.plugin.settings, values as Record<string, unknown>);
      this.plugin.settings.tradesFolder = root;
      this.plugin.applyTypePrefs();
      await this.plugin.saveSettings();
      return true;
    } catch (err) {
      console.error("[tradebook] could not put the snapshot's settings back:", err);
      return false;
    }
  }
}
