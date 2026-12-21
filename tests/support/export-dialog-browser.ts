import { mountTradeDetail } from "./notes-pictures-browser";
import { CHART_URLS, PORTRAIT, ULTRA_WIDE, WIDE } from "./export-page-fixtures";

/**
 * The export dialog, opened on the real Trade Detail view.
 *
 * The page itself is proved in `export-review-page-browser.ts`; this harness
 * proves the dialog that surrounds it: the head button opens it, it offers only
 * the approved options (format, the include switches, the per-print list with
 * one main, money and scale), privacy mode owns the money switch, each switch
 * and each print choice re-flows the preview instead of leaving a hole, the
 * preview is painted by the same renderer that saves, and the choices survive
 * closing and reopening the dialog within the session.
 */

function field(root: ParentNode | null | undefined, selector: string): HTMLElement | null {
  return root ? root.querySelector<HTMLElement>(selector) : null;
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

/*
 * Which prints each painted page actually drew.
 *
 * Every print is drawn once into the page canvas; the preview then copies that
 * whole page canvas into itself. Counting per page canvas (rather than per
 * copy) is what makes a second preview of the same page — nothing re-rendered
 * between two clicks — still read as the prints it has.
 */
const printsPerPage = new WeakMap<HTMLCanvasElement, number>();
const frames: Array<{ prints: number; source: string }> = [];
const originalDrawImage = CanvasRenderingContext2D.prototype.drawImage;
CanvasRenderingContext2D.prototype.drawImage = function (...args: unknown[]) {
  const source = args[0];
  if (source instanceof HTMLImageElement && (args.length === 5 || args.length === 9)) {
    const count = (printsPerPage.get(this.canvas) ?? 0) + 1;
    printsPerPage.set(this.canvas, count);
  } else if (source instanceof HTMLCanvasElement) {
    // The preview copies the painted page into its own box: one draw, at the
    // box's size, with the page's own canvas as the source.
    frames.push({ prints: printsPerPage.get(source) ?? 0, source: `${source.width}×${source.height}` });
  }
  return (originalDrawImage as (...values: unknown[]) => void).apply(this, args);
};

/** The prints in the last preview that was painted. */
const lastFrame = (): number => frames[frames.length - 1]?.prints ?? 0;

export interface OpenedDialog {
  view: any;
  button: HTMLElement;
  panel: HTMLElement;
  setUnreadable: (link: string | null) => void;
}

/**
 * Mount the real Trade Detail view and open the real export dialog on three
 * synthetic prints, each with a capture time as the vault would report it.
 */
async function openExportDialog(privacy: boolean, tradeId: string): Promise<OpenedDialog> {
  const mounted = mountTradeDetail({ fixture: "privacy", privacy, rail: false, width: 700, height: 1000 });
  const view = mounted.view;
  view.trade.id = tradeId;
  // The fixture has no prints of its own; give it three so the Prints list has
  // something to choose and the preview has a real lead.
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
  const captured = [Date.UTC(2026, 11, 4, 10, 12), Date.UTC(2026, 11, 4, 10, 26), Date.UTC(2026, 11, 4, 10, 41)];
  let unreadable: string | null = null;
  view.resolveImage = (link: string) => {
    if (link === unreadable) return null;
    const index = printOrder.indexOf(link);
    return index < 0 ? null : CHART_URLS[[WIDE, PORTRAIT, ULTRA_WIDE][index]] ?? null;
  };
  // The print list shows each print's thumbnail and capture time; both come
  // from the vault file, so the harness answers as the vault would.
  view.resolveImageFile = (link: string) => {
    const index = printOrder.indexOf(link);
    if (index < 0 || link === unreadable) return null;
    return { path: link, extension: "svg", stat: { ctime: captured[index], mtime: captured[index], size: 1024 } };
  };

  const button = field(view.contentEl, '.tj-iconbtn[aria-label="Export review page"]') as HTMLElement | null;
  if (!button) throw new Error("the Export review page button is missing");
  button.click();

  const panel = field(document, ".tj-export-wide-panel");
  if (!panel) throw new Error("the export dialog did not open from the head button");
  await waitFor(() => frames.length > 0 && previewSections(panel).includes("the prints"), "the first preview");
  await sleep(150);
  return { view, button, panel, setUnreadable: (link) => { unreadable = link; } };
}

/** Open the dialog and leave it open, so the test can photograph the controls. */
export async function openDialogForPicture(): Promise<void> {
  frames.length = 0;
  await openExportDialog(false, "synthetic-export-picture.md");
}

export async function runDialogCases(): Promise<{ cases: unknown[] }> {
  const cases: unknown[] = [];
  for (const privacy of [true, false]) {
    // Each privacy state is its own synthetic trade: the dialog remembers a
    // trade's choice for the session, and this test wants both states to open
    // from a clean slate before it checks that the memory works.
    frames.length = 0;
    const opened = await openExportDialog(privacy, privacy ? "synthetic-export-masked.md" : "synthetic-export-open.md");
    const { view, button, panel } = opened;
    const setUnreadable = opened.setUnreadable;

    const canvas = (): HTMLCanvasElement => panel.querySelector<HTMLCanvasElement>(".tj-export-wide-preview canvas")!;
    // One tick for the whole dialog: the include rows, the print rows and the
    // money row are all the app's native checkbox. The tests read the control
    // itself, not a drawn stand-in.
    const includeRows = (root: HTMLElement = panel): HTMLElement[] => [...root.querySelectorAll<HTMLElement>(".tj-export-option")];
    const tickOf = (root: HTMLElement | null | undefined): HTMLInputElement | null =>
      root ? root.querySelector<HTMLInputElement>("input.tj-export-check") : null;
    const rowIn = (root: HTMLElement, label: string): HTMLElement | undefined =>
      includeRows(root).find((row) => tickOf(row)?.getAttribute("aria-label") === label);
    const rowByLabel = (label: string): HTMLElement | undefined => rowIn(panel, label);
    const height = (): number => canvas().height;
    const printRows = (root: HTMLElement = panel): HTMLElement[] => [...root.querySelectorAll<HTMLElement>(".tj-export-print-row")];
    const printState = (root: HTMLElement = panel): Array<{
      name: string;
      captured: string;
      thumb: boolean;
      checked: string | null;
      main: { pressed: string | null; disabled: boolean } | null;
    }> => printRows(root).map((row) => {
      const pick = tickOf(row);
      const main = field(row, "button.tj-export-main") as HTMLButtonElement | null;
      return {
        name: textOf(field(row, ".tj-export-option-label")),
        captured: textOf(field(row, ".tj-export-option-desc")),
        thumb: Boolean(field(row, ".tj-export-print-thumb")),
        checked: pick ? String(pick.checked) : null,
        main: main ? { pressed: main.getAttribute("aria-pressed"), disabled: main.disabled } : null,
      };
    });
    const printRow = (name: string): HTMLElement | undefined =>
      printRows().find((candidate) => textOf(field(candidate, ".tj-export-option-label")) === name);
    const pickPrint = (name: string): void => {
      tickOf(printRow(name))?.click();
    };
    const mainPrint = (name: string): void => {
      (field(printRow(name), "button.tj-export-main") as HTMLButtonElement | null)?.click();
    };
    /** Wait for a fresh preview frame that drew exactly `count` prints. */
    const waitForPrints = async (count: number): Promise<void> => {
      const mark = frames.length;
      await waitFor(
        () => frames.length > mark && frames[frames.length - 1].prints === count,
        `a preview with ${count} prints (frames so far: ${frames.map((each) => each.prints).join(",")}; checked: ${printState().map((row) => `${row.name}=${row.checked}`).join(" ")})`,
      );
      await sleep(150);
    };

    const initial = {
      title: textOf(field(panel, ".tj-export-title")),
      role: panel.getAttribute("role"),
      modal: panel.getAttribute("aria-modal"),
      ariaLabel: panel.getAttribute("aria-label"),
      formats: [...panel.querySelectorAll<HTMLElement>(".tj-export-btn-row .tj-export-btn")].map((entry) => ({
        label: textOf(entry),
        aria: entry.getAttribute("aria-label"),
      })),
      includes: includeRows().slice(0, 4).map((row) => ({
        label: tickOf(row)?.getAttribute("aria-label"),
        checked: String(tickOf(row)?.checked),
        desc: textOf(row.querySelector(".tj-export-option-desc") ?? null),
      })),
      printHelp: textOf(field(panel, ".tj-export-print-help")),
      prints: printState(),
      money: {
        checked: String(tickOf(rowByLabel("Include money in the picture"))?.checked),
        disabled: String(tickOf(rowByLabel("Include money in the picture"))?.disabled),
        help: textOf(rowByLabel("Include money in the picture")?.querySelector(".tj-export-option-desc") ?? null),
      },
      // Nothing else is offered: no orientation, theme, size or scale control,
      // and no old card wording.
      absent: {
        orientation: Boolean(field(panel, '[aria-label="Orientation"]')),
        theme: Boolean(field(panel, '[aria-label="Theme"]')),
        size: [...panel.querySelectorAll("button")].some((entry) => ["A4", "Story", "Vertical", "Horizontal"].includes(textOf(entry))),
        scale: Boolean(field(panel, '[aria-label="Export scale"]')) || [...panel.querySelectorAll("button")].some((entry) => ["1x", "2x"].includes(textOf(entry))),
        tradeCard: /trade card/i.test(textOf(panel)),
      },
      preview: {
        width: canvas().width,
        height: height(),
        cssWidth: parseFloat(canvas().style.width) || 0,
        cssHeight: parseFloat(canvas().style.height) || 0,
        ratio: window.devicePixelRatio || 1,
        label: previewSections(panel),
        prints: lastFrame(),
      },
      status: textOf(field(panel, ".tj-export-status")),
      sections: previewSections(panel),
      height: height(),
    };

    // Each switch removes its section and re-flows the page (the preview's
    // sections and content change), then puts it back.
    const toggles: Array<{ label: string; away: string; changed: boolean; height: number; sections: string }> = [];
    for (const entry of [
      { label: "Prints", away: "the prints" },
      { label: "Written review", away: "Review" },
      { label: "Execution & Risk", away: "Execution & Risk" },
      { label: "Executions", away: "Executions" },
    ]) {
      const row = rowByLabel(entry.label);
      const beforeSections = previewSections(panel);
      const mark = frames.length;
      row?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await waitFor(() => previewSections(panel) !== beforeSections && frames.length > mark, `${entry.label} to re-flow the preview`);
      await sleep(200);
      toggles.push({ label: entry.label, away: entry.away, changed: !previewSections(panel).includes(entry.away), height: height(), sections: previewSections(panel) });
      row?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await waitFor(() => previewSections(panel) === beforeSections, `${entry.label} to come back`);
      await sleep(200);
    }
    const printsOffHeight = toggles[0].height;

    // ---- The print list ----
    // One print of three.
    pickPrint("Print 1");
    pickPrint("Print 3");
    await waitForPrints(1);
    const oneOfThree = { prints: printState(), drawn: lastFrame(), sections: previewSections(panel), height: height() };

    // All three back on: the same choice restored, and Print 1 is still the main.
    pickPrint("Print 1");
    pickPrint("Print 3");
    await waitForPrints(3);
    const allThree = { drawn: lastFrame(), sections: previewSections(panel), prints: printState() };

    // Two chosen with the second one set as the main print: prints 1 and 2 stay
    // on, print 3 is left out, and print 2 is made the lead.
    pickPrint("Print 3");
    await waitForPrints(2);
    mainPrint("Print 2");
    await sleep(400);
    const twoSecondLead = {
      drawn: lastFrame(),
      prints: printState(),
      height: height(),
      sections: previewSections(panel),
      status: textOf(field(panel, ".tj-export-status")),
    };

    // None chosen: the right column closes and the page uses its full width,
    // exactly as the Prints switch being off — the heights are compared, so
    // "re-flowed" is a measurement rather than a claim.
    for (const name of ["Print 1", "Print 2", "Print 3"]) {
      if (printState().find((row) => row.name === name)?.checked === "true") pickPrint(name);
    }
    await waitForPrints(0);
    const none = { drawn: lastFrame(), sections: previewSections(panel), prints: printState(), height: height() };

    // A print whose file cannot be read: the page keeps every readable print,
    // says which one is gone, and does not fail the render.
    setUnreadable("synthetic-3.svg");
    pickPrint("Print 1");
    pickPrint("Print 2");
    await waitForPrints(1);
    await waitFor(() => textOf(field(panel, ".tj-export-status")).includes("Print 2"), "the missing print to be reported");
    const missing = {
      drawn: lastFrame(),
      status: textOf(field(panel, ".tj-export-status")),
      sections: previewSections(panel),
      height: height(),
    };
    setUnreadable(null);
    pickPrint("Print 3");
    await waitForPrints(3);

    // Everything off: the page must still be a page, not a hole.
    for (const label of ["Prints", "Written review", "Execution & Risk", "Executions"]) {
      const row = rowByLabel(label);
      if (tickOf(row)?.checked) row?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    }
    await waitFor(() => previewSections(panel).endsWith("the header."), "the hero-only preview");
    await sleep(250);
    const allOff = { sections: previewSections(panel), height: height() };

    // Restore the four switches.
    for (const label of ["Prints", "Written review", "Execution & Risk", "Executions"]) {
      const row = rowByLabel(label);
      if (tickOf(row)?.checked === false) row?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    }
    await waitFor(() => previewSections(panel).includes("the prints"), "the restored preview");
    await sleep(200);

    // One quality: the picture the renderer paints is one size, whatever the
    // dialog does, and no control offers another. A section switch re-flows the
    // height of the page, never its width or its scale.
    const savedSize = (): string => {
      const match = /(\d+) × (\d+) pixels\.$/.exec(textOf(field(panel, ".tj-export-status")));
      return match ? `${match[1]}×${match[2]}` : textOf(field(panel, ".tj-export-status"));
    };
    const quality = {
      saved: savedSize(),
      scaleControls: panel.querySelectorAll('[aria-label="Export scale"]').length,
      scaleButtons: [...panel.querySelectorAll("button")].filter((entry) => ["1x", "2x"].includes(textOf(entry))).length,
      hint: textOf(field(panel, ".tj-export-hint")),
      // The preview is the box it is shown in, not the file's 3840 px squeezed
      // by CSS: its backing store is its own CSS box times the display ratio.
      previewRatio: canvas().width / (parseFloat(canvas().style.width) || 1),
      previewBox: { width: parseFloat(canvas().style.width) || 0, height: parseFloat(canvas().style.height) || 0 },
    };

    // Money: off by default in both privacy states; operable only when privacy
    // mode is off, and turning it on changes the picture. The wait is a new
    // preview frame, not a fixed sleep: the page is taller now, so a copied
    // canvas can land later than a stopwatch assumes.
    const moneyRow = rowByLabel("Include money in the picture");
    const beforeMoney = canvas().toDataURL();
    const moneyMark = frames.length;
    // A locked switch paints nothing, so only an operable one owes a new page.
    const moneyLocked = tickOf(moneyRow)?.disabled === true;
    moneyRow?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    if (moneyLocked) await sleep(200);
    else await waitFor(() => frames.length > moneyMark, "the money preview");
    await sleep(150);
    const money = {
      before: initial.money.checked,
      after: String(tickOf(moneyRow)?.checked),
      disabled: String(tickOf(moneyRow)?.disabled),
      help: textOf(moneyRow?.querySelector(".tj-export-option-desc") ?? null),
      pictureChanged: canvas().toDataURL() !== beforeMoney,
    };

    // ---- Remembered for the session: close, reopen, same choices ----
    // Print 3 is left out and Print 2 is the main print when the dialog closes.
    pickPrint("Print 3");
    mainPrint("Print 2");
    await waitForPrints(2);
    const beforeClose = printState();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await sleep(80);
    const closed = !field(document, ".tj-export-wide-panel");
    // Reopened with one print's file gone, so the list has to say which one.
    setUnreadable("synthetic-4.svg");
    button.click();
    const reopenedPanel = field(document, ".tj-export-wide-panel");
    if (!reopenedPanel) throw new Error("the export dialog did not reopen");
    const reopenedMark = frames.length;
    await waitFor(() => frames.length > reopenedMark, "the reopened preview");
    await sleep(200);
    const reopened = {
      prints: printState(reopenedPanel),
      sections: previewSections(reopenedPanel),
      drawn: lastFrame(),
      height: reopenedPanel.querySelector<HTMLCanvasElement>(".tj-export-wide-preview canvas")!.height,
      money: String(tickOf(rowIn(reopenedPanel, "Include money in the picture"))?.checked),
      includes: includeRows(reopenedPanel).slice(0, 4).map((row) => ({
        label: tickOf(row)?.getAttribute("aria-label"),
        checked: String(tickOf(row)?.checked),
      })),
    };
    setUnreadable(null);

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await sleep(80);
    const pageStillThere = Boolean(field(view.contentEl, ".tj-td-hero"));
    document.body.replaceChildren();

    cases.push({
      privacy,
      appTheme: document.body.classList.contains("theme-light") ? "Light" : "Dark",
      frameTrace: frames.map((each) => each.prints),
      initial,
      toggles,
      printsOffHeight,
      oneOfThree,
      allThree,
      twoSecondLead,
      none,
      missing,
      allOff,
      quality,
      money,
      closed,
      beforeClose,
      reopened,
      pageStillThere,
    });
  }
  return { cases };
}
