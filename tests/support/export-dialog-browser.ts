import { mountTradeDetail } from "./notes-pictures-browser";
import { CHART_URLS, PORTRAIT, ULTRA_WIDE, WIDE } from "./export-page-fixtures";

/**
 * The export dialog, opened on the real Trade Detail view.
 *
 * The page itself is proved in `export-review-page-browser.ts`; this harness
 * proves the dialog that surrounds it: the head button opens it, it offers only
 * the approved options (format, three include switches, money, scale), privacy
 * mode owns the money switch, each switch re-flows the preview instead of
 * leaving a hole, and the preview is painted by the same renderer that saves.
 */

function field(root: ParentNode, selector: string): HTMLElement | null {
  return root.querySelector<HTMLElement>(selector);
}

function textOf(node: Element | null): string {
  return (node?.textContent ?? "").replace(/\s+/g, " ").trim();
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(predicate: () => boolean, label: string): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (predicate()) return;
    await sleep(50);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

function previewSections(panel: HTMLElement): string {
  const canvas = panel.querySelector<HTMLCanvasElement>(".tj-export-wide-preview canvas");
  return canvas?.getAttribute("aria-label") ?? "";
}

async function settled(panel: HTMLElement, mustInclude: string): Promise<void> {
  await waitFor(() => {
    const status = textOf(field(panel, ".tj-export-status"));
    return status !== "" && status !== "Rendering…" && previewSections(panel).includes(mustInclude);
  }, `the preview to show ${mustInclude}`);
}

export async function runDialogCases(): Promise<{ cases: unknown[] }> {
  const cases: unknown[] = [];
  for (const privacy of [true, false]) {
    const mounted = mountTradeDetail({ fixture: "privacy", privacy, rail: false, width: 700, height: 1000 });
    const view = mounted.view;
    // The fixture has no prints of its own; give it three so the Prints switch
    // has something to remove and the preview has a real chosen print.
    view.trade.screenshots = [{ file: "synthetic-0.svg" }, { file: "synthetic-3.svg" }, { file: "synthetic-4.svg" }];
    // The privacy fixture carries no written review; give it one so the Written
    // review switch has a section to remove and put back.
    Object.assign(view.trade, {
      rating: 4,
      psychology_tags: ["Focused", "Patient"],
      mistake_tags: ["Entered early"],
      review_what_happened: "Held the range and reclaimed the high.",
      review_repeat_change: "Keep the risk defined.",
    });
    const printOrder = ["synthetic-0.svg", "synthetic-3.svg", "synthetic-4.svg"];
    view.resolveImage = (link: string) => {
      const index = printOrder.indexOf(link);
      return index < 0 ? null : CHART_URLS[[WIDE, PORTRAIT, ULTRA_WIDE][index]] ?? null;
    };

    const button = field(view.contentEl, '.tj-iconbtn[aria-label="Export review page"]');
    if (!button) throw new Error("the Export review page button is missing");
    button.click();

    const panel = field(document, ".tj-export-wide-panel");
    if (!panel) throw new Error("the export dialog did not open from the head button");
    await settled(panel, "the prints");

    const canvas = (): HTMLCanvasElement => panel.querySelector<HTMLCanvasElement>(".tj-export-wide-preview canvas")!;
    const includeRows = (): HTMLElement[] => [...panel.querySelectorAll<HTMLElement>(".tj-export-option[role=checkbox]")];
    const rowByLabel = (label: string): HTMLElement | undefined => includeRows().find((row) => row.getAttribute("aria-label") === label);
    const scaleButton = (text: string): HTMLElement | undefined =>
      [...panel.querySelectorAll<HTMLElement>('[aria-label="Export scale"] button')].find((entry) => textOf(entry) === text);
    const height = (): number => canvas().height;

    const initial = {
      title: textOf(field(panel, ".tj-export-title")),
      role: panel.getAttribute("role"),
      modal: panel.getAttribute("aria-modal"),
      ariaLabel: panel.getAttribute("aria-label"),
      formats: [...panel.querySelectorAll<HTMLElement>(".tj-export-btn-row .tj-export-btn")].map((entry) => ({
        label: textOf(entry),
        aria: entry.getAttribute("aria-label"),
      })),
      includes: includeRows().slice(0, 3).map((row) => ({ label: row.getAttribute("aria-label"), checked: row.getAttribute("aria-checked") })),
      money: {
        checked: rowByLabel("Include money in the picture")?.getAttribute("aria-checked"),
        disabled: rowByLabel("Include money in the picture")?.getAttribute("aria-disabled"),
        help: textOf(rowByLabel("Include money in the picture")?.querySelector(".tj-export-option-desc") ?? null),
      },
      scale: [...panel.querySelectorAll<HTMLElement>('[aria-label="Export scale"] button')].find((entry) => entry.getAttribute("aria-pressed") === "true")?.textContent,
      // Nothing else is offered: no orientation, theme or size control, and no
      // old card wording.
      absent: {
        orientation: Boolean(field(panel, '[aria-label="Orientation"]')),
        theme: Boolean(field(panel, '[aria-label="Theme"]')),
        size: [...panel.querySelectorAll("button")].some((entry) => ["A4", "Story", "Vertical", "Horizontal"].includes(textOf(entry))),
        tradeCard: /trade card/i.test(textOf(panel)),
      },
      preview: { width: canvas().width, height: height(), label: previewSections(panel) },
      status: textOf(field(panel, ".tj-export-status")),
      sections: previewSections(panel),
      height: height(),
    };

    // Each switch removes its section and re-flows the page (the preview
    // height changes), then puts it back.
    const toggles: Array<{ label: string; away: string; changed: boolean; height: number; sections: string }> = [];
    for (const entry of [
      { label: "Prints", away: "the prints" },
      { label: "Written review", away: "Review" },
      { label: "Execution & Risk", away: "Execution & Risk" },
    ]) {
      const row = rowByLabel(entry.label);
      const beforeSections = previewSections(panel);
      row?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await waitFor(() => !previewSections(panel).includes(entry.away), `${entry.label} to leave the preview`);
      await sleep(250);
      toggles.push({ label: entry.label, away: entry.away, changed: previewSections(panel) !== beforeSections, height: height(), sections: previewSections(panel) });
      row?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await settled(panel, entry.away);
    }

    // All three off: the page must still be a page, not a hole.
    for (const label of ["Prints", "Written review", "Execution & Risk"]) {
      const row = rowByLabel(label);
      if (row?.getAttribute("aria-checked") === "true") row.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    }
    await waitFor(() => previewSections(panel).endsWith("the header."), "the hero-only preview");
    await sleep(250);
    const allOff = { sections: previewSections(panel), height: height() };

    // Restore the three switches.
    for (const label of ["Prints", "Written review", "Execution & Risk"]) {
      const row = rowByLabel(label);
      if (row?.getAttribute("aria-checked") === "false") row.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    }
    await settled(panel, "the prints");

    // Scale: 2x is the default; 1x halves the pixels, not the composition.
    const scaleOne = { pressed: scaleButton("2x")?.getAttribute("aria-pressed"), width: canvas().width, height: height() };
    scaleButton("1x")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await waitFor(() => canvas().width === 1920, "1x output");
    const atOne = { pressed: scaleButton("1x")?.getAttribute("aria-pressed"), width: canvas().width, height: height() };
    scaleButton("2x")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await waitFor(() => canvas().width === 3840, "2x output");

    // Money: off by default in both privacy states; operable only when privacy
    // mode is off, and turning it on changes the picture.
    const moneyRow = rowByLabel("Include money in the picture");
    const beforeMoney = canvas().toDataURL();
    moneyRow?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await sleep(400);
    const money = {
      before: initial.money.checked,
      after: moneyRow?.getAttribute("aria-checked"),
      disabled: moneyRow?.getAttribute("aria-disabled"),
      help: textOf(moneyRow?.querySelector(".tj-export-option-desc") ?? null),
      pictureChanged: canvas().toDataURL() !== beforeMoney,
    };

    // Escape closes the dialog and leaves the trade page alone.
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await sleep(80);
    const closed = !field(document, ".tj-export-wide-panel");
    const pageStillThere = Boolean(field(view.contentEl, ".tj-td-hero"));
    document.body.replaceChildren();

    cases.push({
      privacy,
      appTheme: document.body.classList.contains("theme-light") ? "Light" : "Dark",
      initial,
      toggles,
      allOff,
      scale: { default: scaleOne, one: atOne, back: canvas().width },
      money,
      closed,
      pageStillThere,
    });
  }
  return { cases };
}
