import { App, Notice, PluginSettingTab, Setting, setIcon } from "obsidian";
import type TradebookPlugin from "./main";
import { appendBrandMark, BRAND_MARKS } from "./lib/brandIcons";
import { openRenamePreview } from "./views/renamePreview";
import { buildDiagnostics } from "./lib/diagnostics";
import { openBackupSummary } from "./views/backupRestore";
import { openSettingsRestore } from "./views/settingsRestore";
import { openSnapshots } from "./views/snapshotRestore";
import { summariseBackup } from "./lib/backup";
import { groupLabel } from "./settings/row";
import { settingsSections, type SettingsDeps, type SettingsRenderContext } from "./settings/sections";
import wordmarkUrl from "../assets/brand/TradebookWordmark.png";

/** External links shown on the settings home. */
const LINKS = {
  coffee: "https://www.buymeacoffee.com/yamihugo",
  kofi: "https://ko-fi.com/yamihugo",
  github: "https://github.com/yamihugo/Tradebook",
  discord: "https://discord.com/app",
};
const DISCORD_HANDLE = "@yamihugo29";

/**
 * The settings shell.
 *
 * This file used to be the whole page: eight sections, every row and every
 * repair tool in one 1,200-line class. A section is now a descriptor in its own
 * module under `./settings/`, and this container renders whatever list it is
 * given (`settingsSections`). The only page-specific code left here is the
 * home list, the section header, the back button and the support card.
 */
export class SettingsTab extends PluginSettingTab {
  plugin: TradebookPlugin;
  active = "root";

  constructor(app: App, plugin: TradebookPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  getSettingDefinitions(): never[] {
    return [];
  }

  /** Refresh the settings tab. Bypasses the deprecated display() lint rule. */
  private refresh(): void {
    (this as unknown as { display(): void }).display();
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.addClass("tj-settings");
    containerEl.toggleClass("is-root", this.active === "root");
    if (this.active === "root") {
      this.renderRoot(containerEl);
    } else {
      this.renderSection(containerEl);
    }
  }

  // ---------------------------------------------------------------- Root

  private renderRoot(containerEl: HTMLElement): void {
    const logo = containerEl.createEl("img", { cls: "tj-set-logo", attr: { src: wordmarkUrl, alt: "Tradebook" } });
    logo.draggable = false;
    containerEl.createEl("p", { cls: "tj-set-intro", text: "Made for my own trading. Hope it helps yours too." });
    containerEl.createEl("p", {
      cls: "tj-set-intro-sub",
      text: "Tradebook keeps your trades in your vault. Local, private, yours.",
    });

    const list = containerEl.createDiv({ cls: "tj-set-list" });
    for (const sec of settingsSections) {
      const row = list.createDiv({
        cls: "tj-set-item",
        attr: {
          role: "button",
          tabindex: "0",
          "aria-label": sec.title,
          "aria-description": sec.summary(),
        },
      });
      const icon = row.createDiv({ cls: "tj-set-item-icon" });
      setIcon(icon, sec.icon);
      const left = row.createDiv({ cls: "tj-set-item-left" });
      left.createDiv({ cls: "tj-set-title", text: sec.title });
      left.createDiv({ cls: "tj-set-desc", text: sec.summary() });
      const chev = row.createDiv({ cls: "tj-set-chev" });
      setIcon(chev, "chevron-right");
      row.addEventListener("click", () => {
        this.active = sec.id;
        this.refresh();
        this.containerEl.querySelector<HTMLButtonElement>(".tj-set-back")?.focus();
      });
      row.addEventListener("keydown", (event) => {
        const key = (event as KeyboardEvent).key;
        if (key !== "Enter" && key !== " " && key !== "Spacebar") return;
        event.preventDefault();
        row.click();
      });
    }
    this.renderAbout(containerEl);
  }

  /**
   * The house signature: who builds this and how to reach me. Kept on the
   * settings home so it is always one glance away, never a drill-down.
   */
  private renderAbout(containerEl: HTMLElement): void {
    const wrap = containerEl.createDiv({ cls: "tj-set-support" });
    groupLabel(wrap, "Support");
    const about = wrap.createDiv({ cls: "tj-set-about" });
    const title = about.createDiv({ cls: "tj-set-about-title" });
    title.createSpan({ cls: "tj-set-about-name", text: "Tradebook" });
    title.createSpan({ cls: "tj-set-about-ver", text: `v${this.plugin.manifest.version}` });
    about.createEl("p", { cls: "tj-set-about-msg", text: "Found a bug, or need a hand? Just send me a message." });
    about.createEl("p", { cls: "tj-set-about-sub", text: "And if it's useful to you, a coffee goes a long way." });

    const sup = about.createDiv({ cls: "tj-set-sup" });
    this.supBtn(sup, "github", "GitHub", () => this.openLink(LINKS.github));
    this.supBtn(sup, "discord", "Discord", () => {
      this.openLink(LINKS.discord);
      new Notice(`DM me on Discord: ${DISCORD_HANDLE}`);
    });
    this.supBtn(sup, "coffee", "Buy me a coffee", () => this.openLink(LINKS.coffee));
    this.supBtn(sup, "kofi", "Ko-fi", () => this.openLink(LINKS.kofi));
  }

  private supBtn(parent: HTMLElement, brand: keyof typeof BRAND_MARKS, label: string, onClick: () => void): void {
    const b = parent.createEl("button", { cls: "tj-set-sup-btn", attr: { type: "button" } });
    const ic = b.createSpan({ cls: "tj-set-sup-btn-icon" });
    appendBrandMark(ic, brand, 18);
    b.createSpan({ text: label });
    b.addEventListener("click", onClick);
  }

  private openLink(url: string): void {
    try {
      window.open(url, "_blank") || new Notice("Your browser blocked the popup — open the link manually.");
    } catch {
      new Notice("Your browser blocked the popup — open the link manually.");
    }
  }

  private renderSection(containerEl: HTMLElement): void {
    const sec = settingsSections.find((s) => s.id === this.active);
    const back = containerEl.createEl("button", {
      cls: "tj-set-back",
      attr: { type: "button", "aria-label": "Back to settings" },
    });
    setIcon(back, "chevron-left");
    back.createSpan({ text: "Settings" });
    back.addEventListener("click", () => {
      this.active = "root";
      this.refresh();
    });

    const head = containerEl.createDiv({ cls: "tj-set-head" });
    const icon = head.createDiv({ cls: "tj-set-head-icon" });
    setIcon(icon, sec?.icon ?? "settings");
    const body = head.createDiv({ cls: "tj-set-head-body" });
    const heading = new Setting(body).setName(sec?.title ?? "").setHeading();
    heading.settingEl.addClass("tj-set-head-setting");
    heading.nameEl.addClass("tj-set-head-title");
    if (sec) body.createDiv({ cls: "tj-set-head-desc", text: sec.summary() });

    const content = containerEl.createDiv({ cls: "tj-set-section" });
    void sec?.rows(this.renderContext(), content);
  }

  private renderContext(): SettingsRenderContext {
    const deps: SettingsDeps = {
      openRenamePreview,
      openBackupSummary,
      openSettingsRestore,
      openSnapshots,
      buildDiagnostics,
      summariseBackup,
    };
    return { plugin: this.plugin, refresh: () => this.refresh(), deps };
  }
}

export { settingsCards } from "./settings/sections";
