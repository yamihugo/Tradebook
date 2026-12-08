import { Notice, setIcon } from "obsidian";
import { freeNumeric } from "../lib/numeric";
import { MISTAKE_GROUPS, PSYCHOLOGY_TAGS, libraryFor, reviewOptions } from "../lib/tags";
import { CORE_INSTRUMENTS, CORE_SYMBOLS, contractLabel, futuresSpec } from "../futures";
import type { RiskRule } from "../lib/risk";
import type { SettingsRenderContext, SettingsSection } from "./sections";
import { RELEASE_NOTES_TITLE } from "../views/whatsNewRender";
import { groupLabel, settingRow } from "./row";
import { confirmAction } from "../lib/confirm";

const round2 = (v: number): number => Math.round(v * 100) / 100;

/**
 * The three pages that become Advanced in the six-card design: Review,
 * Imports and Advanced itself. They live together because one worker owns that
 * card (T6); the rest of the settings are their own modules.
 */

/** Review: the re-entry window and the tags the review suggests. */
export const reviewSection: SettingsSection = {
  id: "review",
  card: "advanced",
  icon: "check-circle-2",
  title: "Review",
  summary: () => "The re-entry window and which tags the review suggests.",
  value: () => "",
  rows(ctx, containerEl) {
    // The chips used to be the first thing on this page: three groups of mistakes
    // and twelve states, all visible, above everything else. They are a library
    // you set once, so they now live behind one line that says how many there are.
    const total = libraryFor("mistakes").length + PSYCHOLOGY_TAGS.length;
    const vocab = toolRow(containerEl, {
      icon: "tags",
      title: "Review vocabulary",
      sub: "The mistakes and states the review offers. Your own tags on trades are never removed.",
    });
    vocab.state.setText(`${total} tags`);
    vocab.panel.createEl("p", {
      cls: "tj-set-note",
      text: "Untick what you never use. A tag already on a trade stays on that trade.",
    });
    renderTags(ctx, vocab.panel);
    vocab.btn.addEventListener("click", () => {
      const open = vocab.panel.hasClass("is-hidden");
      vocab.panel.toggleClass("is-hidden", !open);
      vocab.btn.setAttr("aria-expanded", String(open));
      vocab.btn.toggleClass("is-open", open);
    });
  },
};

function renderTags(ctx: SettingsRenderContext, containerEl: HTMLElement): void {
  const s = ctx.plugin.settings;
  const shown = (key: "mistakes" | "psychology") => new Set(reviewOptions(s, key));
  const persist = async (key: "mistakes" | "psychology", tag: string, on: boolean): Promise<void> => {
    const set = shown(key);
    if (on) set.add(tag);
    else set.delete(tag);
    const rr = (s.reviewOptions = s.reviewOptions || {});
    rr[key] = libraryFor(key).filter((t) => set.has(t));
    await ctx.plugin.saveSettings();
    await ctx.plugin.reloadAllViews();
  };
  const chip = (parent: HTMLElement, key: "mistakes" | "psychology", tag: string, on: boolean): void => {
    const el = parent.createEl("button", {
      cls: "tj-set-chip" + (on ? " is-on" : ""),
      attr: { type: "button", "aria-pressed": String(on) },
    });
    const ic = el.createSpan({ cls: "tj-set-chip-check" });
    setIcon(ic, "check");
    el.createSpan({ text: tag });
    el.addEventListener("click", () => {
      void (async () => {
        const next = !el.hasClass("is-on");
        el.toggleClass("is-on", next);
        el.setAttribute("aria-pressed", String(next));
        await persist(key, tag, next);
      })();
    });
  };

  containerEl.createDiv({ cls: "tj-set-chiptitle", text: "Execution mistakes" });
  const mistakes = shown("mistakes");
  for (const group of MISTAKE_GROUPS) {
    const wrap = containerEl.createDiv({ cls: "tj-set-chips" });
    wrap.createSpan({ cls: "tj-set-chips-label", text: group.label });
    for (const tag of group.tags) chip(wrap, "mistakes", tag, mistakes.has(tag));
  }

  containerEl.createDiv({ cls: "tj-set-chiptitle", text: "Psychology state" });
  const psychology = shown("psychology");
  const wrap = containerEl.createDiv({ cls: "tj-set-chips" });
  for (const tag of PSYCHOLOGY_TAGS) chip(wrap, "psychology", tag, psychology.has(tag));

  settingRow(containerEl, "rotate-ccw", "Restore the suggested tags", "Puts back every suggestion you unticked. Your own tags on trades are never touched.")
    .addButton((b) =>
      b.setButtonText("Restore all").onClick(async () => {
        // Says how many come back, before anything changes.
        const count = libraryFor("mistakes").length + PSYCHOLOGY_TAGS.length;
        const ok = await confirmAction(ctx.plugin.app, {
          title: "Put the suggested tags back?",
          body: `All ${count} come back, including the ones you unticked. Tags you put on trades yourself are not touched.`,
          confirmLabel: "Put them back",
          cancelLabel: "Leave them",
        });
        if (!ok) return;
        delete s.reviewOptions;
        await ctx.plugin.saveSettings();
        await ctx.plugin.reloadAllViews();
        ctx.refresh();
      })
    );
}

// ------------------------------------------------------------- Imports

/**
 * The import-only tools. Everything here shapes how a broker's CSV is read —
 * assumptions for a missing stop, and the account matching/repair path — and
 * nothing here is normal account configuration. A trader who never imports by
 * hand never needs to open this page.
 *
 * Closed, the page is two rows and a state: each tool says what it is for and
 * what is currently in it, so "do I need this?" is answered without opening
 * anything. Open, there is exactly ONE editor on screen — the two tools are
 * separate jobs, and showing both at once is what made this page the densest
 * and most technical in Settings.
 */
export function renderImports(ctx: SettingsRenderContext, containerEl: HTMLElement): void {
  containerEl.createEl("p", {
    cls: "tj-set-note tj-set-lead",
    text: "Neither tool changes a trade you already have.",
  });

  const tools: { btn: HTMLElement; panel: HTMLElement }[] = [];
  /** One tool at a time: opening one closes the other, -1 closes both. */
  const show = (index: number): void => {
    tools.forEach((tool, i) => {
      const open = i === index;
      tool.panel.toggleClass("is-hidden", !open);
      tool.btn.setAttr("aria-expanded", String(open));
      tool.btn.toggleClass("is-open", open);
    });
  };
  /** The row is the whole control: pressing an open tool closes it again. */
  const toggle = (index: number): void => {
    show(tools[index].panel.hasClass("is-hidden") ? index : -1);
  };

  groupLabel(containerEl, "Imports");
  const risk = toolRow(containerEl, {
    icon: "sliders-horizontal",
    title: "Risk by symbol",
    sub: "The stop an import uses when the file has none of its own.",
  });
  tools.push(risk);
  const paintRiskState = (): void => {
    const rules = ctx.plugin.settings.defaultRiskBySymbol || {};
    const n = CORE_SYMBOLS.filter((sym) => rules[sym]).length;
    risk.state.setText(n ? `${n} of ${CORE_SYMBOLS.length} set` : "Not set");
    risk.state.toggleClass("is-set", n > 0);
  };
  risk.panel.createEl("p", {
    cls: "tj-set-note",
    text: "Used as an assumption only, and the trade is marked as assumed so you can always see it was not in the file. One rule per contract: points or money, never both.",
  });
  renderDefaultRisk(ctx, risk.panel, paintRiskState);
  paintRiskState();
  risk.btn.addEventListener("click", () => toggle(tools.indexOf(risk)));

}

/**
 * One import tool, folded by default: icon, name, one line of what it is for,
 * and the current state in the value slot on the right.
 *
 * The row is a normal settings row inside a card — same padding, icon column,
 * hierarchy and right-hand measure — so this page reads as part of the same
 * system as General. No badge: the row already says it is interactive, and a
 * filled capsule on each row would make this the loudest page in Settings for
 * its least-used tools.
 */
function toolRow(
  containerEl: HTMLElement,
  o: { icon: string; title: string; sub: string }
): { btn: HTMLElement; panel: HTMLElement; state: HTMLElement } {
  const box = containerEl.createDiv({ cls: "tj-set-disclosure" });
  const btn = box.createEl("button", {
    cls: "tj-set-disclosure-btn",
    attr: { type: "button", "aria-expanded": "false" },
  });
  const icon = btn.createDiv({ cls: "tj-set-opt-icon" });
  setIcon(icon, o.icon);
  const left = btn.createDiv({ cls: "tj-set-disclosure-left" });
  left.createSpan({ cls: "tj-set-disclosure-title", text: o.title });
  left.createSpan({ cls: "tj-set-disclosure-sub", text: o.sub });
  const state = btn.createSpan({ cls: "tj-set-state" });
  const chev = btn.createSpan({ cls: "tj-set-disclosure-chev", attr: { "aria-hidden": "true" } });
  setIcon(chev, "chevron-down");
  const panel = box.createDiv({ cls: "tj-set-disclosure-panel is-hidden" });
  return { btn, panel, state };
}

/**
 * The repair editor: which account a name belongs to, then how the words in a
 * name are read. Binding comes first because it is the common repair —
 * classification is the fallback for when the name itself is misleading.
 */
function renderDefaultRisk(ctx: SettingsRenderContext, containerEl: HTMLElement, onChanged: () => void): void {
  const money = ctx.plugin.settings.currency || "$";
  // Read through the live settings, never through a captured copy: after a
  // write the row repaints itself, and a closed-over object would keep showing
  // the rule it had when the pane opened.
  const ruleNow = (sym: string): RiskRule | undefined => ctx.plugin.settings.defaultRiskBySymbol?.[sym];
  // Every control this editor writes, so "clear" can empty them in place
  // instead of repainting the page (a repaint would fold the tool shut).
  const fields = new Map<string, { points: HTMLInputElement; dollars: HTMLInputElement }>();

  let summary: HTMLElement;
  let foot: HTMLElement;
  const setCountNow = (): number => CORE_SYMBOLS.filter((s) => ruleNow(s)).length;
  const paintSummary = (): void => {
    const n = setCountNow();
    // The count already sits on the closed row, and every rule states itself
    // under its own contract — so this line only has anything to add while
    // nothing is set: it says what then happens to the trade.
    summary.setText("Nothing set — a trade that arrives with no stop is recorded with no risk.");
    summary.toggleClass("is-hidden", n > 0);
    // The way back is a repair row, not a feature: it exists only once there
    // is something to undo, and it is never given a box of its own.
    foot.empty();
    foot.toggleClass("is-hidden", n === 0);
    if (!n) return;
    const clear = foot.createEl("button", { cls: "tj-set-linkbtn", text: "Clear every assumption", attr: { type: "button" } });
    const wipe = async (): Promise<void> => {
      ctx.plugin.settings.defaultRiskBySymbol = {};
      await ctx.plugin.saveSettings();
      for (const f of fields.values()) {
        f.points.value = "";
        f.dollars.value = "";
      }
      paintSummary();
      onChanged();
    };
    clear.addEventListener("click", () => {
      void (async () => {
        const ok = await confirmAction(ctx.plugin.app, {
          title: `Remove all ${n} assumptions?`,
          body: "Imports without a stop go back to being recorded with no risk.",
          confirmLabel: "Remove",
          cancelLabel: "Keep them",
          destructive: true,
        });
        if (ok) await wipe();
      })();
    });
  };
  // The verdict line opens the editor; the clear action is drawn under the
  // twelve rows it undoes, once both exist.
  summary = containerEl.createEl("p", { cls: "tj-set-note tj-set-summary" });

  // One legend for the whole grid: the column titles never repeat per family,
  // so a family can be a single quiet line.
  const legend = containerEl.createDiv({ cls: "tj-set-riskgrid is-legend" });
  legend.createSpan({ text: "Contract" });
  legend.createSpan({ text: "Points from entry" });
  legend.createSpan({ text: "Money per trade" });

  for (const instrument of CORE_INSTRUMENTS) {
    const family = containerEl.createDiv({ cls: "tj-set-riskfam" });
    family.createSpan({ cls: "tj-set-riskfam-name", text: instrument.label });
    family.createSpan({ cls: "tj-set-riskfam-pair", text: `${instrument.mini} / ${instrument.micro}` });
    for (const symbol of [instrument.mini, instrument.micro]) {
      const spec = futuresSpec(symbol);
      const row = containerEl.createDiv({ cls: "tj-set-riskrow" });
      const name = row.createDiv({ cls: "tj-set-riskname" });
      name.createSpan({ cls: "tj-set-risksym", text: contractLabel(symbol) });
      // The result line exists only once there is a result to state.
      const hint = name.createSpan({ cls: "tj-set-riskhint is-hidden" });
      const paint = (): void => {
        const rule = ruleNow(symbol);
        if (rule?.points) hint.setText(`${rule.points} pt from entry · ${money}${round2(rule.points * spec.pointValue)} a contract`);
        else if (rule?.dollars) hint.setText(`${money}${round2(rule.dollars)} a trade`);
        else hint.setText("");
        hint.toggleClass("is-hidden", !rule?.points && !rule?.dollars);
      };
      const write = async (field: "points" | "dollars", raw: string): Promise<void> => {
        const n = Number(raw);
        const next = { ...(ctx.plugin.settings.defaultRiskBySymbol || {}) };
        if (!Number.isFinite(n) || n <= 0) delete next[symbol];
        else next[symbol] = { [field]: n };
        ctx.plugin.settings.defaultRiskBySymbol = next;
        await ctx.plugin.saveSettings();
        // One rule per contract, so the field that was not used is cleared to
        // match what is stored: the row never shows two values while holding one.
        const now = ruleNow(symbol);
        points.value = now?.points ? String(now.points) : "";
        dollars.value = now?.dollars ? String(now.dollars) : "";
        paint();
        paintSummary();
        onChanged();
      };
      const points = row.createEl("input", {
        cls: "tj-set-riskinput",
        type: "number",
        attr: { placeholder: "Points", "aria-label": `Default risk in points for ${symbol}` },
      });
      freeNumeric(points);
      points.value = ruleNow(symbol)?.points ? String(ruleNow(symbol)?.points) : "";
      points.addEventListener("change", () => void write("points", points.value));
      const dollars = row.createEl("input", {
        cls: "tj-set-riskinput",
        type: "number",
        attr: { placeholder: `${money} per trade`, "aria-label": `Default risk in ${money} per trade for ${symbol}` },
      });
      freeNumeric(dollars);
      dollars.value = ruleNow(symbol)?.dollars ? String(ruleNow(symbol)?.dollars) : "";
      dollars.addEventListener("change", () => void write("dollars", dollars.value));
      fields.set(symbol, { points, dollars });
      paint();
    }
  }

  foot = containerEl.createDiv({ cls: "tj-set-toolfoot is-hidden" });
  paintSummary();
}

/** Imports: how imported trades are interpreted and matched. */
export const importsSection: SettingsSection = {
  id: "imports",
  card: "advanced",
  icon: "import",
  title: "Imports",
  summary: () => "How imported trades are interpreted and matched.",
  value: () => "",
  rows(ctx, containerEl) {
    renderImports(ctx, containerEl);
  },
};

// ------------------------------------------------------------- Advanced

/** Advanced: when something looks wrong — repair the notes, re-read, report. */
export const advancedSection: SettingsSection = {
  id: "advanced",
  card: "advanced",
  icon: "wrench",
  title: "Advanced",
  summary: () => "When something looks wrong, and what changed in this version.",
  value: () => "",
  rows(ctx, containerEl) {
    groupLabel(containerEl, "Repair");
    settingRow(
      containerEl,
      "file-pen",
      "Rename trade notes",
      "Renames notes to date, symbol, direction and entry time, and moves their chart images with them. Nothing moves until you confirm."
    ).addButton((b) => {
      b.setButtonText("Review…").onClick(async () => {
        b.setDisabled(true);
        b.setButtonText("Reading…");
        try {
          await ctx.deps.openRenamePreview(ctx.plugin);
        } catch (err) {
          console.error("[tradebook] rename preview failed:", err);
          new Notice("Could not read the trades folder — check the console.");
        }
        b.setButtonText("Review…");
        b.setDisabled(false);
      });
    });
    settingRow(
      containerEl,
      "refresh-cw",
      "Re-read the journal",
      "Reads every trade note again from the file. Slower on a big journal. Use it when a note changed outside Tradebook and the numbers still look old."
    ).addButton((b) =>
      b.setButtonText("Re-read").onClick(async () => {
        b.setDisabled(true);
        b.setButtonText("Reading…");
        try {
          ctx.plugin.clearTradeCache();
          await ctx.plugin.reloadAllViews();
          new Notice("Journal re-read.");
        } catch (err) {
          console.error("[tradebook] re-read failed:", err);
          new Notice("Could not re-read the journal — check the console.");
        } finally {
          b.setButtonText("Re-read");
          b.setDisabled(false);
        }
      })
    );

    groupLabel(containerEl, "About");
    // The page the update opens by itself. It stays reachable here — the command
    // palette carries the same name — so "read what changed" is never a one-shot.
    settingRow(
      containerEl,
      "book-open",
      RELEASE_NOTES_TITLE,
      "What changed in the version you are running. Every update opens it once; after that it waits here."
    ).addButton((b) =>
      b.setButtonText("Open").onClick(() => {
        ctx.deps.openWhatsNewModal(ctx.plugin, { manual: true });
      })
    );

    groupLabel(containerEl, "Diagnostics");
    settingRow(
      containerEl,
      "clipboard",
      "Report",
      "Versions, counts, the settings that shape the numbers and the last error. No note contents — safe to paste into a message."
    ).addButton((b) =>
      b.setButtonText("Copy").onClick(async () => {
        try {
          const text = await ctx.deps.buildDiagnostics(ctx.plugin);
          if (!navigator.clipboard?.writeText) throw new Error("clipboard unavailable");
          await navigator.clipboard.writeText(text);
          new Notice("Diagnostics copied to the clipboard.");
        } catch (err) {
          console.error("[tradebook] diagnostics copy failed", err);
          new Notice("Could not copy — try save to vault instead.");
        }
      })
    ).addButton((b) =>
      b.setButtonText("Save report…").onClick(async () => {
        try {
          const res = await ctx.plugin.writeDiagnostics();
          new Notice(`Diagnostics written: ${res.path}`);
        } catch (err) {
          console.error("[tradebook] diagnostics file failed", err);
          new Notice("Could not write the file — check the console.");
        }
      })
    );
  },
};

