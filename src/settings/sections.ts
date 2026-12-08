import type TradebookPlugin from "../main";
import type { openRenamePreview } from "../views/renamePreview";
import type { openBackupSummary } from "../views/backupRestore";
import type { openSettingsRestore } from "../views/settingsRestore";
import type { openSnapshots } from "../views/snapshotRestore";
import type { openWhatsNewModal } from "../views/whatsNewModal";
import type { buildDiagnostics } from "../lib/diagnostics";
import type { summariseBackup } from "../lib/backup";
import { generalSection } from "./you";
import { journalSection } from "./journal";
import { newTradesSection } from "./newTrades";
import { lookSection } from "./look";
import { copiesSection } from "./copies";
import { reviewSection, importsSection, advancedSection } from "./advanced";

/**
 * One module per settings section, and one list the container renders.
 *
 * A section is a descriptor, not a method on the tab: its identity and header
 * copy, plus a `rows()` function that draws its controls into whatever
 * container it is handed. That is the seam the five follow-up cards use — a
 * change to Copies edits `copies.ts` and cannot touch New trades.
 *
 * Two lists live here on purpose:
 *
 *  · `settingsSections` is what the tab navigates to today: the eight pages the
 *    trader already knows, in the order they have always appeared. This card is
 *    a prefactor, so the container keeps rendering exactly this list.
 *  · `settingsCards` is the six-card grouping the redesign is building toward
 *    (You, Your journal, New trades, Look, Copies, Advanced). Review and
 *    Imports are already Advanced's pages, so they group under it. The accordion
 *    shell (T2) renders this list; nothing visible uses it yet.
 */

export type SettingsCardId = "you" | "journal" | "newTrades" | "look" | "copies" | "advanced";

/** The host actions a section may invoke. Passed in, never imported by a section. */
export interface SettingsDeps {
  openRenamePreview: typeof openRenamePreview;
  openBackupSummary: typeof openBackupSummary;
  openSettingsRestore: typeof openSettingsRestore;
  openSnapshots: typeof openSnapshots;
  openWhatsNewModal: typeof openWhatsNewModal;
  buildDiagnostics: typeof buildDiagnostics;
  summariseBackup: typeof summariseBackup;
}

export interface SettingsRenderContext {
  plugin: TradebookPlugin;
  /** Redraw the whole tab, for a section whose write changes its own rows. */
  refresh: () => void;
  /**
   * Repaint the accordion's right-hand values from live settings, without
   * rebuilding the rows. A control that writes one of those values (currency,
   * time zone, default contract) calls this after its save so the closed card
   * headers never keep showing the previous state.
   */
  refreshValues?: () => void;
  deps: SettingsDeps;
}

export interface SettingsSection {
  /** Stable page id, also the value `SettingsTab.active` holds. */
  id: string;
  /** The card this page belongs to in the six-card design. */
  card: SettingsCardId;
  icon: string;
  title: string;
  /** The one line under the title. */
  summary: () => string;
  /** The at-a-glance value for a card header; the shell fills this in T2. */
  value: () => string;
  rows: (ctx: SettingsRenderContext, containerEl: HTMLElement) => void | Promise<void>;
}

export interface SettingsCard {
  id: SettingsCardId;
  icon: string;
  title: string;
  summary: () => string;
  /**
   * The at-a-glance value on the right of the header. It reads the live
   * settings at render time (the shell refreshes it on every interaction), so
   * a changed currency or date format is never shown as a stale example.
   */
  value: (settings: TradebookPlugin["settings"] | undefined) => string;
  /** The pages that make up this card, in the order they render. */
  sections: SettingsSection[];
  /** Draw every page of the card into one container, in order. */
  rows: (ctx: SettingsRenderContext, containerEl: HTMLElement) => void;
}

/** Draw every page of a card, in order. */
export function renderCard(card: SettingsCard, ctx: SettingsRenderContext, containerEl: HTMLElement): void {
  for (const section of card.sections) void section.rows(ctx, containerEl);
}

function card(
  id: SettingsCardId,
  icon: string,
  title: string,
  summary: string,
  sections: SettingsSection[],
  value: (settings: TradebookPlugin["settings"] | undefined) => string
): SettingsCard {
  const out: SettingsCard = {
    id,
    icon,
    title,
    summary: () => summary,
    value,
    sections,
    rows: (ctx, containerEl) => renderCard(out, ctx, containerEl),
  };
  return out;
}

/** The sample date the "You" header uses, written the trader's way. */
const SAMPLE_DATE = "2026-12-03";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function writtenDate(iso: string, format: string | undefined): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!match) return iso;
  const [, year, month, day] = match;
  switch (format) {
    case "DD/MM/YYYY":
      return `${day}/${month}/${year}`;
    case "MM/DD/YYYY":
      return `${month}/${day}/${year}`;
    case "D MMM YYYY":
      return `${Number(day)} ${MONTHS[Number(month) - 1]} ${year}`;
    default:
      return `${year}-${month}-${day}`;
  }
}

const currencyOf = (settings: TradebookPlugin["settings"] | undefined): string => settings?.currency || "$";

// The header value is one glance, not a report: currency and today's shape for
// You, the zone's city for the journal, the defaults a trade starts with, and
// the privacy switch people look for by name.
const cardValues: Record<SettingsCardId, (settings: TradebookPlugin["settings"] | undefined) => string> = {
  you: (settings) => `${currencyOf(settings)} · ${writtenDate(SAMPLE_DATE, settings?.dateFormat)}`,
  journal: (settings) => (settings?.timeZone || "").split("/").pop()?.replace(/_/g, " ") || "",
  newTrades: (settings) =>
    `${settings?.defaultSymbol || "No contract"} · ${currencyOf(settings)}${settings?.defaultRisk ?? 0}`,
  look: (settings) => (settings?.privacyMode ? "Privacy on" : "Privacy off"),
  copies: (settings) =>
    settings?.lastSnapshotAt
      ? `Last ${writtenDate(settings.lastSnapshotAt, settings.dateFormat)}`
      : "No snapshot yet.",
  advanced: () => "",
};

/** The eight pages the tab renders today, in their long-standing order. */
export const settingsSections: SettingsSection[] = [
  generalSection,
  journalSection,
  lookSection,
  newTradesSection,
  reviewSection,
  importsSection,
  copiesSection,
  advancedSection,
];

/**
 * The six cards the redesign is building toward. Review and Imports already
 * belong to Advanced there, so they are its pages rather than cards of their
 * own. None of this copy is on screen until T2 renders the accordion.
 */
export const settingsCards: SettingsCard[] = [
  card("you", "settings", "You", "Name, currency, dates and times", [generalSection], cardValues.you),
  card("journal", "notebook-text", "Your journal", "Where it lives and how it reads time", [journalSection], cardValues.journal),
  card("newTrades", "plus-circle", "New trades", "What a new trade starts with", [newTradesSection], cardValues.newTrades),
  card("look", "palette", "Look", "Animations, privacy, the calendar", [lookSection], cardValues.look),
  card("copies", "archive", "Copies", "Snapshots and backup files", [copiesSection], cardValues.copies),
  card("advanced", "wrench", "Advanced", "Vocabulary, imports, repair", [
    reviewSection,
    importsSection,
    advancedSection,
  ], cardValues.advanced),
];
