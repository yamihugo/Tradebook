import { Setting, setIcon } from "obsidian";
import { mountDropdown, type DropdownItem } from "../lib/dropdown";

/**
 * The shared row vocabulary every settings section builds from.
 *
 * These three were private methods on `SettingsTab` while the whole page lived
 * in one file. They are extracted here unchanged so a section module can draw a
 * row without reaching into the tab: one icon column, one label, one control,
 * and the same quiet group heading above a run of rows.
 */

/** One option row: icon + name + description, with its native control. */
export function settingRow(containerEl: HTMLElement, icon: string, name: string, desc?: string): Setting {
  const s = new Setting(containerEl).setName(name);
  if (desc) s.setDesc(desc);
  s.settingEl.addClass("tj-set-opt");
  const ic = s.settingEl.createDiv({ cls: "tj-set-opt-icon" });
  setIcon(ic, icon);
  s.settingEl.insertBefore(ic, s.settingEl.firstChild);
  return s;
}

/**
 * The one selection control, mounted on a setting row.
 *
 * Obsidian's `addDropdown` renders a native `<select>`, and a system popup in
 * the middle of the app breaks the visual language: it is the only control on
 * the page that does not belong to Tradebook. This is the plugin's own
 * dropdown instead — same component as the trading groups and the import
 * mapper, so a picker looks and behaves the same everywhere, and it is
 * keyboard-complete (arrows, Home/End, Enter, Escape) with the focus staying
 * on the button.
 */
export function select(
  s: Setting,
  items: DropdownItem[],
  value: string,
  onChange: (id: string) => void | Promise<void>,
  title?: string
): void {
  s.controlEl.empty();
  mountDropdown(s.controlEl, items, value, (id) => void onChange(id), {
    block: true,
    align: "right",
    side: "above",
    title,
  });
}

export function groupLabel(containerEl: HTMLElement, text: string): void {
  containerEl.createDiv({ cls: "tj-set-group", text });
}
