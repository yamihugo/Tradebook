/**
 * The one place a release-notes picture is resolved.
 *
 * A published release carries exactly three files (`main.js`, `manifest.json`,
 * `styles.css`), so an image sitting in `assets/` never reaches anyone who
 * installs through Obsidian or BRAT. The pictures are therefore imported here
 * and esbuild inlines them as data URIs (`loader: { ".png": "dataurl" }`, the
 * same mechanism the firm logos already use). A dev checkout that has the
 * `assets/` folder can still fall back to the file on disk.
 */

import calendarDark from "../../assets/whats-new/calendar-dark.png";
import tradingviewDark from "../../assets/whats-new/tradingview-dark.png";
import tradingviewLight from "../../assets/whats-new/tradingview-light.png";
import settingsDark from "../../assets/whats-new/settings-dark.png";
import settingsLight from "../../assets/whats-new/settings-light.png";

/** File name below `assets/whats-new/` → the picture that ships inside main.js. */
export const WHATS_NEW_IMAGES: Readonly<Record<string, string>> = {
  "calendar-dark.png": calendarDark,
  "settings-dark.png": settingsDark,
  "settings-light.png": settingsLight,
  "tradingview-dark.png": tradingviewDark,
  "tradingview-light.png": tradingviewLight,
};

/** The embedded picture for a file name, or null when nothing ships under it. */
export function embeddedWhatsNewImage(file: string | null | undefined): string | null {
  const name = String(file ?? "").trim();
  if (!name) return null;
  const hit = WHATS_NEW_IMAGES[name];
  return typeof hit === "string" && hit.length > 0 ? hit : null;
}
