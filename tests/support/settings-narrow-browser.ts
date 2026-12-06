import { SettingsAccordion } from "../../src/settings/accordion";
import { settingsCards } from "../../src/settings/sections";

/**
 * The real settings page, mounted in a real engine, at the widths a phone and a
 * desktop pane actually get.
 *
 * jsdom cannot lay anything out, so a row that passed every DOM check could
 * still paint a sentence under its picker: at a 360px pane the text column
 * collapsed to ~28px, narrower than the word "wrote", and the word escaped its
 * column and landed on the control. This harness hands the shipped modules and
 * the shipped stylesheet to Chromium and measures the painted text boxes, so
 * the guard is the layout itself rather than a declaration.
 */

Object.assign(HTMLElement.prototype, {
  createEl(this: HTMLElement, tag: string, options: any = {}) {
    const el = document.createElement(tag);
    if (options.cls) el.className = options.cls;
    if (options.text !== undefined) el.textContent = options.text;
    Object.entries(options.attr || {}).forEach(([key, value]) => el.setAttribute(key, String(value)));
    this.append(el);
    return el;
  },
  createDiv(this: HTMLElement, options: any = {}) { return this.createEl("div", options); },
  createSpan(this: HTMLElement, options: any = {}) { return this.createEl("span", options); },
  setText(this: HTMLElement, text: string) { this.textContent = text; },
  setAttr(this: HTMLElement, key: string, value: string) { this.setAttribute(key, value); },
  toggleClass(this: HTMLElement, name: string, on?: boolean) { this.classList.toggle(name, on); },
  addClass(this: HTMLElement, ...names: string[]) { this.classList.add(...names); },
  removeClass(this: HTMLElement, ...names: string[]) { this.classList.remove(...names); },
  hasClass(this: HTMLElement, name: string) { return this.classList.contains(name); },
  empty(this: HTMLElement) { this.replaceChildren(); },
  setCssStyles(this: HTMLElement, styles: any) { Object.assign(this.style, styles); },
});

interface Check {
  label: string;
  ok: boolean;
  detail: unknown;
}

const plain = (rect: DOMRect) => ({
  left: +rect.left.toFixed(2),
  top: +rect.top.toFixed(2),
  right: +rect.right.toFixed(2),
  bottom: +rect.bottom.toFixed(2),
  width: +rect.width.toFixed(2),
  height: +rect.height.toFixed(2),
});

/** Every painted line box of the element's text, not its (possibly wider) box. */
function textLines(el: Element | null): DOMRect[] {
  if (!el) return [];
  const range = document.createRange();
  range.selectNodeContents(el);
  return [...range.getClientRects()].filter((rect) => rect.width > 0.5 && rect.height > 0.5);
}

/** Two painted boxes that share area: what "the word is under the picker" means. */
function paintedOverlap(a: DOMRect, b: DOMRect): boolean {
  return a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5;
}

function settingsStub() {
  return {
    journalName: "Alex",
    currency: "R$",
    dateFormat: "D MMM YYYY",
    weekStart: "monday",
    tradesFolder: "Tradebook",
    timeZone: "America/New_York",
    importZone: "",
    openHomeOnStartup: false,
    tabBehavior: "replace",
    defaultPeriod: "1m",
    animations: true,
    privacyMode: false,
    showWeekends: false,
    defaultSymbol: "NQ",
    defaultRisk: 200,
    reentryWindowMinutes: 15,
    defaultRiskBySymbol: {},
    accountMappings: {},
    accountRules: [],
    propAccounts: [],
    reviewOptions: {},
    lastSnapshotSummary: "",
    lastSnapshotWarnings: [],
    snapshotCadence: "daily",
  };
}

function pluginStub() {
  return {
    manifest: { id: "tradebook", version: "1.1.3" },
    settings: settingsStub(),
    saveSettings: async () => {},
    reloadAllViews: async () => {},
    getBackupFolder: () => "Tradebook/_tradebook/backups",
    runSnapshotNow: async () => {},
    exportEverything: async () => ({ bytes: 0, path: "", pruned: [], counts: { trades: 0 } }),
    app: {},
  };
}

/**
 * Render the six cards at each width and return every measured failure.
 *
 * The assertions are engine-level: text line boxes must not intersect the
 * control's painted box, the control must stay inside its row, and a picker
 * must remain wide enough to read. Wide panes must keep the value beside the
 * sentence; narrow panes must put it below, so the fix cannot regress into
 * "stack everything and call it done".
 */
export function runNarrowSettings(widths: number[]) {
  const results: any[] = [];
  const cards = settingsCards;

  for (const width of widths) {
    document.body.replaceChildren();
    const pane = document.createElement("div");
    pane.className = "tj-test-pane";
    // A settings pane is a scroller; keep the scrollbar present so the page
    // width is the width the rows actually get on a phone.
    pane.style.cssText = `width:${width}px;height:760px;overflow-y:scroll;overflow-x:hidden;`;
    document.body.appendChild(pane);

    const host = document.createElement("div");
    host.className = "tj-settings";
    pane.appendChild(host);

    const ctx: any = { plugin: pluginStub(), refresh() {}, refreshValues() {}, deps: {} };
    const accordion = new SettingsAccordion(host, settingsCards, ctx);
    const checks: Check[] = [];
    const check = (ok: boolean, label: string, detail: unknown) => checks.push({ label, ok, detail });
    const pageWidth = host.getBoundingClientRect().width;
    const stackedPage = pageWidth <= 480.5;

    for (const card of cards) {
      accordion.setOpen(card.id, { scroll: false, notify: false });
      const inner = host.querySelector<HTMLElement>(`[data-card="${card.id}"] .tj-set-acc-inner`);
      check(!!inner, `${card.id}: card body exists`, null);
      if (!inner) continue;

      const optionRows = [...inner.querySelectorAll<HTMLElement>(".tj-set-opt")];
      check(optionRows.length > 0, `${card.id}: draws its option rows`, optionRows.length);

      const measuredRows = new Set<HTMLElement>();
      /** One value row: text, control, and where they sit relative to each other. */
      const measureRow = (row: HTMLElement) => {
        // A row inside a folded tool panel has no layout until that tool opens;
        // the harness opens every tool below and measures it then.
        if (measuredRows.has(row) || row.getClientRects().length === 0) return;
        measuredRows.add(row);
        const name = row.querySelector<HTMLElement>(".setting-item-name");
        const desc = row.querySelector<HTMLElement>(".setting-item-description");
        const control = row.querySelector<HTMLElement>(".setting-item-control");
        const label = `${card.id}/${name?.textContent ?? "row"}`;
        if (!control) {
          check(false, `${label}: has a control cell`, null);
          return;
        }

        const rowRect = row.getBoundingClientRect();
        const controlRect = control.getBoundingClientRect();
        const contentLeft = rowRect.left + 10;
        const contentRight = rowRect.right - 10;
        const lines = [...textLines(name), ...textLines(desc)];

        check(lines.length > 0, `${label}: paints its label`, lines.length);
        check(
          controlRect.left >= contentLeft - 0.5 && controlRect.right <= contentRight + 0.5,
          `${label}: control stays inside the row`,
          { control: plain(controlRect), content: plain(rowRect) },
        );
        for (const line of lines) {
          check(
            !paintedOverlap(line, controlRect),
            `${label}: no word paints under the control`,
            { text: plain(line), control: plain(controlRect) },
          );
        }
        check(
          row.scrollWidth <= row.clientWidth + 1,
          `${label}: the row does not overflow sideways`,
          { scrollWidth: row.scrollWidth, clientWidth: row.clientWidth },
        );

        const picker = control.querySelector<HTMLElement>(".tj-mg-dd");
        if (picker) {
          check(controlRect.width >= 150, `${label}: the picker keeps a readable measure`, plain(controlRect));
        }

        const lastLine = lines.reduce((bottom, line) => Math.max(bottom, line.bottom), 0);
        const firstLine = lines.reduce((top, line) => Math.min(top, line.top), lines.length ? Infinity : 0);
        if (stackedPage) {
          check(
            controlRect.top >= lastLine - 1.5,
            `${label}: narrow pane puts the control below the sentence`,
            { controlTop: +controlRect.top.toFixed(2), textBottom: +lastLine.toFixed(2) },
          );
        } else {
          check(
            controlRect.top < lastLine && controlRect.bottom > firstLine,
            `${label}: wide pane keeps the control beside the sentence`,
            { control: plain(controlRect), firstLine, lastLine },
          );
        }
      };

      for (const row of optionRows) measureRow(row);

      // The two folded tools on Advanced are the same row pattern with a value
      // and a chevron instead of a control.
      const disclosures = [...inner.querySelectorAll<HTMLElement>(".tj-set-disclosure-btn")];
      const measureDisclosure = (btn: HTMLElement) => {
        const left = btn.querySelector<HTMLElement>(".tj-set-disclosure-left");
        const state = btn.querySelector<HTMLElement>(".tj-set-state");
        const chev = btn.querySelector<HTMLElement>(".tj-set-disclosure-chev");
        const label = `${card.id}/${btn.querySelector<HTMLElement>(".tj-set-disclosure-title")?.textContent ?? "disclosure"}`;
        if (!state || !chev || !left) {
          check(false, `${label}: has text, value and chevron`, null);
          return;
        }
        const btnRect = btn.getBoundingClientRect();
        const stateRect = state.getBoundingClientRect();
        const chevRect = chev.getBoundingClientRect();
        const lines = textLines(left);
        check(lines.length > 0, `${label}: paints its label`, lines.length);
        check(
          stateRect.right <= btnRect.right - 10 + 0.5,
          `${label}: value stays inside the row`,
          { state: plain(stateRect), row: plain(btnRect) },
        );
        for (const line of lines) {
          check(!paintedOverlap(line, stateRect), `${label}: no word paints under the value`, { text: plain(line), state: plain(stateRect) });
          check(!paintedOverlap(line, chevRect), `${label}: no word paints under the chevron`, { text: plain(line), chev: plain(chevRect) });
        }
        const lastLine = lines.reduce((bottom, line) => Math.max(bottom, line.bottom), 0);
        if (stackedPage) {
          check(
            stateRect.top >= lastLine - 1.5,
            `${label}: narrow pane puts the value below the sentence`,
            { stateTop: +stateRect.top.toFixed(2), textBottom: +lastLine.toFixed(2) },
          );
        } else {
          const firstLine = lines.reduce((top, line) => Math.min(top, line.top), Infinity);
          check(
            stateRect.top < lastLine && stateRect.bottom > firstLine,
            `${label}: wide pane keeps the value beside the sentence`,
            { state: plain(stateRect), firstLine, lastLine },
          );
        }
      };

      for (const btn of disclosures) measureDisclosure(btn);
      // Open each folded tool in turn so the rows it holds get a layout too.
      for (const btn of disclosures) {
        btn.click();
        for (const row of inner.querySelectorAll<HTMLElement>(".tj-set-opt")) measureRow(row);
      }
    }

    check(
      host.scrollWidth <= host.clientWidth + 1,
      "the settings page does not scroll sideways",
      { scrollWidth: host.scrollWidth, clientWidth: host.clientWidth },
    );

    results.push({
      width,
      pageWidth: +pageWidth.toFixed(2),
      stacked: stackedPage,
      checks: checks.length,
      failures: checks.filter((entry) => !entry.ok),
      failedChecks: checks.filter((entry) => !entry.ok).length,
    });
  }

  document.body.replaceChildren();
  return results;
}
