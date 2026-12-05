import { Notice, setIcon } from "obsidian";
import { mountDropdown, type DropdownItem } from "../lib/dropdown";
import { freeNumeric } from "../lib/numeric";
import { MISTAKE_GROUPS, PSYCHOLOGY_TAGS, libraryFor, reviewOptions } from "../lib/tags";
import { CORE_INSTRUMENTS, CORE_SYMBOLS, contractLabel, futuresSpec, DEFAULT_ACCOUNT_RULES } from "../futures";
import { typeColor, typeLabel } from "../lib/accountTypes";
import type { RiskRule } from "../lib/risk";
import type { SettingsRenderContext, SettingsSection } from "./sections";
import { groupLabel, select, settingRow } from "./row";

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
    groupLabel(containerEl, "Psychology");
    select(
      settingRow(containerEl, "timer-reset", "Re-entry window", "A trade opened within this many minutes of a losing exit on the same symbol reads as a re-entry after a loss. A heuristic, not a rule."),
      [5, 10, 15, 30, 60].map((minutes) => ({ id: String(minutes), label: `${minutes} minutes` })),
      String(ctx.plugin.settings.reentryWindowMinutes ?? 15),
      async (v) => {
        ctx.plugin.settings.reentryWindowMinutes = Number(v);
        await ctx.plugin.saveSettings();
        await ctx.plugin.reloadAllViews();
      }
    );
    groupLabel(containerEl, "Tags");
    containerEl.createEl("p", {
      text: "Your own words for what happened. This list only changes which tags are suggested when you review — a tag already on a trade always stays.",
      cls: "tj-set-note",
    });
    renderTags(ctx, containerEl);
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

  settingRow(containerEl, "rotate-ccw", "Show the full library", "Restores every suggestion above; your own tags on trades are never touched.")
    .addButton((b) =>
      b.setButtonText("Restore all").onClick(async () => {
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

  groupLabel(containerEl, "Import assumptions");
  const risk = toolRow(containerEl, {
    icon: "sliders-horizontal",
    title: "Risk by symbol",
    sub: "Used only when an imported trade has no stop of its own.",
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

  groupLabel(containerEl, "Account matching & repair");
  const match = toolRow(containerEl, {
    icon: "link",
    title: "Which account a name belongs to",
    sub: "Only needed when an import lands on the wrong account, or its name is unreadable.",
  });
  tools.push(match);
  const paintMatchState = (): void => {
    const n = Object.keys(ctx.plugin.settings.accountMappings || {}).length;
    match.state.setText(n ? `${n} ${n === 1 ? "name" : "names"} bound` : "Automatic");
    match.state.toggleClass("is-set", n > 0);
  };
  void renderMatchTools(ctx, match.panel, paintMatchState);
  paintMatchState();
  match.btn.addEventListener("click", () => toggle(tools.indexOf(match)));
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
async function renderMatchTools(ctx: SettingsRenderContext, host: HTMLElement, onChanged: () => void): Promise<void> {
  await renderAccountMapping(ctx, host, onChanged);
  renderImportClassification(ctx, host);
}

/**
 * Broker account names seen in trades, each bindable to a real account.
 *
 * Two lists, because they are two different things: the names the trader bound
 * on purpose (still editable), and the names the rules already decided (facts,
 * and shown as facts). A picker on every row made a dozen resolved names look
 * like a dozen unanswered questions.
 */
async function renderAccountMapping(ctx: SettingsRenderContext, host: HTMLElement, onChanged: () => void): Promise<void> {
  const s = ctx.plugin.settings;
  host.createDiv({ cls: "tj-set-subhead", text: "The names your imports arrive under" });
  host.createEl("p", {
    cls: "tj-set-note",
    text: "Your broker may send trades under a name that is not one of your accounts — after a rename, or when several accounts are merged into one name. Bind the name once, and its trades count under the right account.",
  });

  const trades = await ctx.plugin.loadTrades();
  const names = [...new Set(trades.map((t) => t.account).filter((a) => !!a))].sort();
  if (!names.length) {
    host.createDiv({ cls: "tj-hint", text: "No account names in your trades yet — import a file or add a trade first." });
    return;
  }
  const accounts = s.propAccounts;
  if (!accounts.length) {
    host.createDiv({ cls: "tj-hint", text: "No Tradebook accounts yet, so there is nothing to bind a name to. Set one up first." });
    return;
  }

  const items: DropdownItem[] = [
    { id: "", label: "Decide by the rules", note: "the name's own keywords pick" },
    ...accounts.map((acc) => ({ id: acc.id, label: acc.name, note: typeLabel(acc.type) })),
  ];
  const write = async (name: string, id: string): Promise<void> => {
    if (id) s.accountMappings[name] = id;
    else delete s.accountMappings[name];
    await ctx.plugin.saveSettings();
    await ctx.plugin.reloadAllViews();
  };
  const applyBind = async (name: string, id: string): Promise<void> => {
    if (!id) return;
    await write(name, id);
    paint();
    onChanged();
  };
  const bind = (row: HTMLElement, name: string): void => {
    mountDropdown(
      row,
      items,
      "",
      (id) => void applyBind(name, id),
      { title: "Which account this name means", align: "right", side: "above", size: "sm", block: true }
    );
  };

  // Only this list repaints, so the keyword editor below it survives a binding.
  const list = host.createDiv({ cls: "tj-set-maplist" });
  const paint = (): void => {
    list.empty();
    const mapped = (n: string): ReturnType<typeof ctx.plugin.mappedAccount> => ctx.plugin.mappedAccount(n);
    const bound = names.filter((n) => !!mapped(n));
    const auto = names.filter((n) => !mapped(n));

    const row = (name: string, isBound: boolean): void => {
      const target = mapped(name);
      const r = list.createDiv({ cls: "tj-set-maprow" });
      const nameBox = r.createDiv({ cls: "tj-set-mapname" });
      nameBox.createDiv({ cls: "tj-set-maplabel", text: name });
      const meta = nameBox.createDiv({ cls: "tj-set-mapmeta" });
      if (target) {
        meta.createSpan({ text: `Bound to ${target.name}` });
        const kind = meta.createSpan({ cls: "tj-set-maptype", text: typeLabel(target.type) });
        kind.style.color = typeColor(target.type);
      } else {
        const verdict = ctx.plugin.resolveAccountType(name);
        const kind = meta.createSpan({
          cls: "tj-set-maptype" + (verdict === "unknown" ? " is-unread" : ""),
          text: verdict === "unknown" ? "No keyword matched" : `Read as ${typeLabel(verdict)}`,
        });
        if (verdict !== "unknown") kind.style.color = typeColor(verdict);
      }
      if (isBound) {
        mountDropdown(r, items, target?.id ?? "", (id) => void applyBind(name, id), {
          title: "Which account this name means",
          align: "right",
          side: "above",
          size: "sm",
          block: true,
        });
        return;
      }
      // A plain action, not another filled control on a row of facts.
      const action = r.createEl("button", { cls: "tj-set-linkbtn", text: "Bind…", attr: { type: "button" } });
      action.addEventListener("click", () => {
        action.remove();
        bind(r, name);
      });
    };

    if (bound.length) {
      list.createDiv({ cls: "tj-set-microhead", text: "Bound by you" });
      for (const name of bound) row(name, true);
    }
    if (auto.length) {
      list.createDiv({ cls: "tj-set-microhead", text: "Decided by the rules" });
      for (const name of auto) row(name, false);
    }
  };
  paint();
}

/** Keywords that sort a broker's account name into a type. First match wins. */
function renderImportClassification(ctx: SettingsRenderContext, host: HTMLElement): void {
  const s = ctx.plugin.settings;
  host.createDiv({ cls: "tj-set-subhead", text: "How a name's type is read" });
  host.createEl("p", {
    cls: "tj-set-note",
    text: "The words that sort a name into a type. The first match wins, so only the words your broker really uses need to be here.",
  });
  const box = host.createDiv({ cls: "tj-set-kwgroup" });
  const inputs = new Map<string, HTMLInputElement>();
  for (const rule of ctx.plugin.getAccountRules()) {
    const rrow = box.createDiv({ cls: "tj-set-kwrow" });
    rrow.createSpan({ cls: "tj-set-kwtype", text: typeLabel(rule.type) });
    const input = rrow.createEl("input", {
      cls: "tj-set-kwinput",
      attr: { type: "text", value: rule.keywords.join(", ") },
    });
    inputs.set(rule.type, input);
    input.addEventListener("change", () => {
      void (async () => {
        const keywords = input.value.split(",").map((x) => x.trim()).filter(Boolean);
        if (!s.accountRules.length) {
          s.accountRules = DEFAULT_ACCOUNT_RULES.map((x) => ({ type: x.type, keywords: [...x.keywords] }));
        }
        const target = s.accountRules.find((x) => x.type === rule.type);
        if (target) target.keywords = keywords;
        await ctx.plugin.saveSettings();
        await ctx.plugin.reloadAllViews();
      })();
    });
  }
  // The way back — and an empty list already means "the defaults", so this
  // only has to hand the editor its original words.
  const foot = host.createDiv({ cls: "tj-set-toolfoot" });
  const restore = foot.createEl("button", { cls: "tj-set-linkbtn", text: "Restore the default keywords", attr: { type: "button" } });
  const resetKeywords = async (): Promise<void> => {
    s.accountRules = [];
    await ctx.plugin.saveSettings();
    await ctx.plugin.reloadAllViews();
    for (const rule of DEFAULT_ACCOUNT_RULES) {
      const input = inputs.get(rule.type);
      if (input) input.value = rule.keywords.join(", ");
    }
  };
  restore.addEventListener("click", () => void resetKeywords());
}

/**
 * A risk per contract, for the trades an import cannot show a stop for.
 *
 * One grid for the page, not a stack of blocks: a family is a quiet subhead,
 * the mini and the micro are two rows under it, and the numbers sit in two
 * columns that never move. A row with no rule is one line — there is no
 * permanent "no rule" line under every empty contract, so the weight of the
 * editor is what the trader actually wrote and nothing else.
 *
 * The mini and the micro stay two rows on purpose: ten points is not the same
 * money on an NQ and on an MNQ, so a rule that means "10 points" has to say
 * which contract it is about. Dollars are the size-blind way to write it —
 * $200 is $200 on one NQ or on ten MNQ — and the row shows what that came out
 * as in points, so nothing about the trade stays hidden.
 *
 * Nothing is applied here: these rules run on import, and only where the file
 * holds no stop of its own.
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
      if (window.confirm(`Remove all ${n} assumptions? Imports without a stop go back to being recorded with no risk.`)) void wipe();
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
  summary: () => "When something looks wrong: rename notes, re-read the journal, send a report.",
  value: () => "",
  rows(ctx, containerEl) {
    groupLabel(containerEl, "Maintenance");
    settingRow(
      containerEl,
      "file-pen",
      "Rename trade notes",
      "Renames trade notes (and moves their chart images with them) to the current scheme: date, symbol, direction, entry time. The preview shows the first 80 — the rest are counted — and nothing moves until you confirm."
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

    groupLabel(containerEl, "Diagnostics");
    containerEl.createEl("p", {
      cls: "tj-set-note",
      text: "Versions, counts, the settings that shape the numbers, and the last error of this session. No note contents — copy it into a bug report, or attach the file.",
    });
    settingRow(
      containerEl,
      "clipboard",
      "Copy or save a report",
      "The same report, two destinations: the clipboard to paste, or a .txt beside your backups to attach."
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

