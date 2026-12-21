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

import type { WhatsNewScreenshot } from "./whatsNew";
import calendarDark from "../../assets/whats-new/calendar-dark.png";
import tradingviewDark from "../../assets/whats-new/tradingview-dark.png";
import tradingviewLight from "../../assets/whats-new/tradingview-light.png";
import settingsDark from "../../assets/whats-new/settings-dark.png";
import settingsLight from "../../assets/whats-new/settings-light.png";
import tradeDetailPrivacyDark from "../../assets/whats-new/1.1.4-notes-trade-detail-privacy-dark.png";
import tradeDetailPrivacyLight from "../../assets/whats-new/1.1.4-notes-trade-detail-privacy-light.png";
import homePrivacyDark from "../../assets/whats-new/1.1.4-notes-home-privacy-dark.png";
import homePrivacyLight from "../../assets/whats-new/1.1.4-notes-home-privacy-light.png";
import tradeDetailNoCostDark from "../../assets/whats-new/1.1.4-notes-trade-detail-nocost-dark.png";
import tradeDetailNoCostLight from "../../assets/whats-new/1.1.4-notes-trade-detail-nocost-light.png";
import exportDialogDark from "../../assets/whats-new/1.1.4-notes-export-dialog-dark.png";
import exportDialogLight from "../../assets/whats-new/1.1.4-notes-export-dialog-light.png";
import privacyPairDark from "../../assets/whats-new/1.1.4-notes-privacy-pair-dark.png";
import privacyPairLight from "../../assets/whats-new/1.1.4-notes-privacy-pair-light.png";

/** File name below `assets/whats-new/` → the picture that ships inside main.js. */
export const WHATS_NEW_IMAGES: Readonly<Record<string, string>> = {
  "calendar-dark.png": calendarDark,
  "settings-dark.png": settingsDark,
  "settings-light.png": settingsLight,
  "tradingview-dark.png": tradingviewDark,
  "tradingview-light.png": tradingviewLight,
  "1.1.4-notes-trade-detail-privacy-dark.png": tradeDetailPrivacyDark,
  "1.1.4-notes-trade-detail-privacy-light.png": tradeDetailPrivacyLight,
  "1.1.4-notes-home-privacy-dark.png": homePrivacyDark,
  "1.1.4-notes-home-privacy-light.png": homePrivacyLight,
  "1.1.4-notes-trade-detail-nocost-dark.png": tradeDetailNoCostDark,
  "1.1.4-notes-trade-detail-nocost-light.png": tradeDetailNoCostLight,
  "1.1.4-notes-export-dialog-light.png": exportDialogLight,
  "1.1.4-notes-export-dialog-dark.png": exportDialogDark,
  "1.1.4-notes-privacy-pair-light.png": privacyPairLight,
  "1.1.4-notes-privacy-pair-dark.png": privacyPairDark,
};

/**
 * A release subject, ready to be an item's `shot`.
 *
 * `file` is the light-theme picture and `dark` its pair, which are the two
 * names `WhatsNewScreenshot` already reads. `alt` describes the change the
 * picture shows, never its pixels: a reader who cannot see it should learn what
 * 1.1.4 does, not that there is a screenshot. The alias is deliberately the
 * dialog's own shape, so a new required field there fails the build here rather
 * than shipping a shot the dialog cannot render.
 *
 * All six were rendered from the shipped views and `styles.css` (see
 * `tests/support/notes-pictures-browser.ts`). `assets/whats-new/` holds them at
 * 2x; `tests/support/optimise-png.py` keeps each under 120 KB.
 */
export type WhatsNewSubject = WhatsNewScreenshot;

/** Privacy mode hides dollars on a real trade, without hiding the analysis. */
export const TRADE_DETAIL_PRIVACY_SHOT = {
  file: "1.1.4-notes-trade-detail-privacy-light.png",
  dark: "1.1.4-notes-trade-detail-privacy-dark.png",
  alt: "Trade Detail with privacy mode on: the dollar figures are masked while entry and exit prices, contracts, points and R stay readable, and the privacy eye sits at the foot of the sidebar.",
} satisfies WhatsNewSubject;

/** Home counts one bill, so its Costs card has one ring and one line. */
export const HOME_PRIVACY_SHOT = {
  file: "1.1.4-notes-home-privacy-light.png",
  dark: "1.1.4-notes-home-privacy-dark.png",
  alt: "Home with privacy mode on: the Costs card shows one ring and one Costs line, and the KPI band masks dollars while the trade count, win rate and expectancy R stay readable.",
} satisfies WhatsNewSubject;

/** No cost recorded is a dash, not a qualifier on the result. */
export const TRADE_DETAIL_NO_COST_SHOT = {
  file: "1.1.4-notes-trade-detail-nocost-light.png",
  dark: "1.1.4-notes-trade-detail-nocost-dark.png",
  alt: "A trade with no recorded costs: the Fees row shows a dash and the Net P&L carries no best-case qualifier, while points and R stay readable.",
} satisfies WhatsNewSubject;

/** The export dialog: what goes on the page, and the page already composed beside it. */
export const EXPORT_DIALOG_SHOT = {
  file: "1.1.4-notes-export-dialog-light.png",
  dark: "1.1.4-notes-export-dialog-dark.png",
  alt: "The export dialog with prints, written review, Execution and Risk and executions ticked, and the review page it will save on the right, with money masked.",
} satisfies WhatsNewSubject;

/** The same trade twice: dollars on the left, four dots on the right, and the eye that switches it. */
export const PRIVACY_PAIR_SHOT = {
  file: "1.1.4-notes-privacy-pair-light.png",
  dark: "1.1.4-notes-privacy-pair-dark.png",
  alt: "The same trade twice. With privacy off the dollar figures are visible; with privacy on every dollar amount is four dots, while points, R, prices and counts stay readable. The eye at the foot of the sidebar turns it on.",
  wide: true,
} satisfies WhatsNewSubject;

/** The two subjects of 1.1.4, in the order the release tells them. */
export const WHATS_NEW_SUBJECTS: readonly WhatsNewSubject[] = [
  PRIVACY_PAIR_SHOT,
  EXPORT_DIALOG_SHOT,
];

/** The embedded picture for a file name, or null when nothing ships under it. */
export function embeddedWhatsNewImage(file: string | null | undefined): string | null {
  const name = String(file ?? "").trim();
  if (!name) return null;
  const hit = WHATS_NEW_IMAGES[name];
  return typeof hit === "string" && hit.length > 0 ? hit : null;
}
