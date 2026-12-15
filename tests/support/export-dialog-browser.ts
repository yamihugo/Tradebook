import { mountTradeDetail } from "./notes-pictures-browser";

/**
 * The export dialog, opened on the real Trade Detail view.
 *
 * The page itself is proved in `export-page-browser.ts`; this harness only proves
 * the dialog around it: that it opens, that it starts from the app's theme, and
 * that the money switch starts off whenever privacy mode is on and says what a
 * picture cannot undo. That is the one promise in this feature a picture cannot
 * show, so it is checked against the live DOM.
 */

function field(root: ParentNode, selector: string): HTMLElement | null {
  return root.querySelector<HTMLElement>(selector);
}

function textOf(node: Element | null): string {
  return (node?.textContent ?? "").replace(/\s+/g, " ").trim();
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function settled(selector: string): Promise<HTMLElement | null> {
  for (let attempt = 0; attempt < 200; attempt++) {
    const node = document.querySelector<HTMLElement>(selector);
    const status = textOf(document.querySelector(".tj-export-page-panel .tj-export-status"));
    if (node && status !== "Rendering…") return node;
    await sleep(50);
  }
  return null;
}

export async function runDialogCases(): Promise<{ cases: unknown[] }> {
  const cases: unknown[] = [];
  for (const privacy of [true, false]) {
    const mounted = mountTradeDetail({ fixture: "privacy", privacy, rail: false, width: 700, height: 1000 });
    const view = mounted.view;
    view.showReviewExportPanel();

    const panel = document.querySelector<HTMLElement>(".tj-export-page-panel");
    const shot = await settled(".tj-export-page-shot");
    const money = field(document, '.tj-export-page-panel .tj-export-option[role="checkbox"]');
    const help = textOf(money?.querySelector(".tj-export-option-desc") ?? null);
    const status = textOf(document.querySelector(".tj-export-page-panel .tj-export-status"));
    const pressed = {
      story: field(document, '.tj-export-page-panel [aria-label="Size"] button[aria-pressed="true"]')?.textContent ?? "",
      theme: field(document, '.tj-export-page-panel [aria-label="Theme"] button[aria-pressed="true"]')?.textContent ?? "",
    };
    const before = money?.getAttribute("aria-checked") ?? null;

    // Flip the switch and let the page repaint.
    money?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await sleep(400);
    const after = money?.getAttribute("aria-checked") ?? null;
    const helpAfter = textOf(money?.querySelector(".tj-export-option-desc") ?? null);

    cases.push({
      privacy,
      title: textOf(document.querySelector(".tj-export-page-panel .tj-export-title")),
      opened: Boolean(panel),
      money: { before, after, help, helpAfter },
      size: pressed.story,
      theme: pressed.theme,
      appTheme: document.body.classList.contains("theme-light") ? "Light" : "Dark",
      preview: shot ? { width: Number(shot.getAttribute("width")), height: Number(shot.getAttribute("height")) } : null,
      pages: document.querySelectorAll(".tj-export-page-shot").length,
      status,
    });

    // Escape closes the dialog and leaves the trade page alone.
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await sleep(60);
    (cases[cases.length - 1] as { closed: boolean }).closed = !document.querySelector(".tj-export-page-panel");
    document.body.replaceChildren();
  }
  return { cases };
}
