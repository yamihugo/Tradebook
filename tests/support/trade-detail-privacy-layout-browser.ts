import { TradeDetailView } from "../../src/views/tradeDetailView";
import { TFile } from "obsidian";
import { parseTradeFromMarkdown } from "../../src/storage";

/**
 * Privacy-mode layout probe for the Trade Detail Execution & Risk card.
 *
 * A hidden figure is shorter than the figure it replaces, so a row that wraps
 * with privacy off can stop wrapping when the mask is narrower. This file
 * renders the real view with the repo's real styles.css and measures the card
 * and every execution row twice: once with the real figures, once with the
 * mask. jsdom cannot measure layout, so the numbers only exist in a browser.
 *
 * The trade carries a recorded stop on purpose: without one R renders
 * "— | —", never wraps, and the regression hides — which is exactly how it was
 * missed the first time.
 *
 * Four R sizes are measured. The default "+2.50R | +4.00R" is the string that
 * wrapped; the wide "+12.50R | +4.00R" (pnl 1250), "+100.00R | +4.00R"
 * (pnl 10000) and "-12.50R | +4.00R" (pnl -1250) prove a fix cannot reserve a
 * single guessed width: a value must never paint outside its own box at any
 * size.
 */
Object.assign(HTMLElement.prototype, {
  createEl(this: HTMLElement, tag: string, options: any = {}) { const e = document.createElement(tag); if (options.cls) e.className=options.cls; if(options.text)e.textContent=options.text;Object.entries(options.attr||{}).forEach(([k,v])=>e.setAttribute(k,String(v)));this.append(e);return e; },
  createDiv(this: HTMLElement, options: any={}) { return this.createEl("div",options); },
  createSpan(this: HTMLElement, options: any={}) { return this.createEl("span",options); },
  setText(this: HTMLElement, text: string) {this.textContent=text;},
  setAttr(this: HTMLElement,k:string,v:string){this.setAttribute(k,v);},
  setAttrs(this:HTMLElement,attrs:Record<string,string>){Object.entries(attrs).forEach(([k,v])=>this.setAttribute(k,v));},
  toggleClass(this:HTMLElement,k:string,on:boolean){this.classList.toggle(k,on);},
  addClass(this:HTMLElement,...names:string[]){this.classList.add(...names);},
  removeClass(this:HTMLElement,...names:string[]){this.classList.remove(...names);},
  empty(this:HTMLElement){this.replaceChildren();},
  setCssStyles(this:HTMLElement,styles:object){Object.assign(this.style,styles);},
  setCssProps(this:HTMLElement,styles:Record<string,string>){Object.entries(styles).forEach(([k,v])=>this.style.setProperty(k,v));},
});

const tick = (ms = 60) => new Promise((r) => setTimeout(r, ms));

/** R values that exercise the wrapping boundary and a value wider than 6ch. */
export const R_VARIANTS = {
  default: 250,
  wide: 1250, // +12.50R: 7 characters, wider than a 6ch reservation
  huge: 10000, // +100.00R: 8 characters
  negative: -1250, // -12.50R: the minus sign is narrower than a digit
} as const;
export type RVariant = keyof typeof R_VARIANTS;

const fixture = (pnl: number) => `---
symbol: MES
side: long
date: 2026-11-06
time: "10:00:00"
entry_price: 100
exit_price: 112.5
quantity: 4
stop_loss: 95
stop_source: "broker"
pnl: ${pnl}
commission: 1.25
fees: 0.5
fills:
  - side: buy
    time: "10:00:00"
    qty: 4
    price: 100
  - side: sell
    time: "10:30:00"
    qty: 3
    price: 110
  - side: sell
    time: "10:45:00"
    qty: 1
    price: 120
---
`;

function makeTrade(variant: RVariant) {
  const file = Object.assign(new TFile(), { path: "stoppered-privacy.md", extension: "md" });
  const parsed: any = parseTradeFromMarkdown(fixture(R_VARIANTS[variant]));
  const trade: any = {
    ...parsed,
    id: file.path,
    symbol: "MES",
    direction: "long",
    side: "long",
    date: "2026-11-06",
    entryTime: "2026-11-06T10:00:00Z",
    exitTime: "2026-11-06T11:00:00Z",
    entryPrice: 100,
    exitPrice: 112.5,
    quantity: 4,
    stopLoss: 95,
    stopSource: "broker",
    pnl: R_VARIANTS[variant],
    commission: 1.25,
    fees: 0.5,
    screenshots: [],
  };
  return { file, trade };
}

// `theme` measures the same fixture under the app's mono/serif font themes;
// the regression test itself runs the default face.
async function runPrivacyLayoutCases(width: number, theme: "" | "mono" | "serif" = "", variant: RVariant = "default") {
  document.body.replaceChildren();
  const { file, trade } = makeTrade(variant);
  const root = document.body.createDiv({ cls: "tj-app" + (theme ? ` tj-font-${theme}` : "") });
  const settings: any = {
    timeZone: "UTC",
    privacyMode: false,
    setups: ["Synthetic"],
    propAccounts: [],
    reviewOptions: { psychology: ["Focused"], mistakes: ["Entered early"] },
  };
  const plugin: any = {
    settings,
    loadTrades: async () => [trade],
    loadTradesExpanded: async () => [trade],
    knownSetups: async () => ["Synthetic"],
    mappedAccount: () => null,
  };
  const app: any = {
    vault: {
      getAbstractFileByPath: (p: string) => (p === file.path ? file : null),
      process: async (_: unknown, change: (s: string) => string) => { void change; },
      adapter: { exists: async () => false },
    },
    metadataCache: { getFirstLinkpathDest: () => null },
  };
  const view: any = new TradeDetailView({ app, contentEl: root } as any, plugin);
  view.app = app;
  view.trade = trade;
  view.allTrades = [trade];
  view.index = 0;
  view.setupOptions = ["Synthetic"];
  view.resolveImage = () => null;
  view.resolveImageFile = () => null;

  const box = (el: Element | null | undefined) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { left: r.left, right: r.right, width: Math.round(r.width * 100) / 100 };
  };

  const measure = () => {
    const card = [...root.querySelectorAll<HTMLElement>(".tj-td-panel")].find((panel) =>
      panel.querySelector(".tj-td-panel-title")?.textContent === "Execution & Risk"
    );
    if (!card) return null;
    const rows = [...card.querySelectorAll<HTMLElement>(".tj-td-flip-row")].map((row) => ({
      label: row.dataset.execLabel || "",
      height: Math.round(row.getBoundingClientRect().height * 100) / 100,
    }));
    const rRow = card.querySelector<HTMLElement>('[data-exec-label="R"]');
    const rKey = rRow?.querySelector<HTMLElement>(".tj-td-flip-key");
    const rValues = rRow?.querySelector<HTMLElement>(".tj-td-r-values");
    const children = rValues ? [...rValues.children] : [];
    const values = children
      .filter((el) => !el.hasAttribute("aria-hidden"))
      .map((el) => {
        const span = el as HTMLElement;
        const rect = box(span);
        return {
          kind: span.dataset.rKind || "",
          text: span.textContent || "",
          left: rect?.left ?? 0,
          right: rect?.right ?? 0,
          width: rect?.width ?? 0,
          // clientWidth only reports a real number on a box, not an inline
          // element: the R value spans are inline-block in every state.
          clientWidth: span.clientWidth,
          scrollWidth: span.scrollWidth,
          overflowsSelf: span.scrollWidth > span.clientWidth + 0.5,
        };
      });
    const separator = children.find((el) => el.hasAttribute("aria-hidden"));
    const moneyRows = ["Gross P&L", "Fees", "Risk"].map((label) => {
      const row = card.querySelector<HTMLElement>(`[data-exec-label="${label}"]`);
      const val = row?.querySelector<HTMLElement>(".tj-td-flip-val");
      return {
        label,
        text: val?.textContent ?? "",
        height: row ? Math.round(row.getBoundingClientRect().height * 100) / 100 : null,
        width: val ? Math.round(val.getBoundingClientRect().width * 100) / 100 : null,
      };
    });
    const hero = root.querySelector<HTMLElement>(".tj-td-hero-metrics");
    const heroNet = [...(hero?.querySelectorAll<HTMLElement>(".tj-td-hero-v") ?? [])][0];
    return {
      card: Math.round(card.getBoundingClientRect().height * 100) / 100,
      grid: Math.round((card.querySelector<HTMLElement>(".tj-td-exec-grid")?.getBoundingClientRect().height ?? 0) * 100) / 100,
      rows,
      moneyRows,
      hero: hero
        ? {
            height: Math.round(hero.getBoundingClientRect().height * 100) / 100,
            netText: heroNet?.textContent ?? "",
            netWidth: heroNet ? Math.round(heroNet.getBoundingClientRect().width * 100) / 100 : null,
          }
        : null,
      rText: rRow?.textContent ?? "",
      rValuesWidth: rValues ? Math.round(rValues.getBoundingClientRect().width * 100) / 100 : null,
      rKey: rKey
        ? {
            width: Math.round(rKey.getBoundingClientRect().width * 100) / 100,
            clientWidth: rKey.clientWidth,
            scrollWidth: rKey.scrollWidth,
            // True once the label is ellipsised; a truncated key is a fallback,
            // not the layout mechanism, so the test records it.
            truncated: rKey.scrollWidth > rKey.clientWidth + 0.5,
          }
        : null,
      values,
      separator: separator ? { left: box(separator)!.left, right: box(separator)!.right } : null,
      rowBox: box(rRow),
    };
  };

  const render = async (privacyMode: boolean) => {
    settings.privacyMode = privacyMode;
    root.toggleClass("tj-privacy", privacyMode);
    view.render();
    await tick();
    return measure();
  };

  const off = await render(false);
  const on = await render(true);
  await view.onClose();
  return { width, variant, off, on };
}

Object.assign(window, { runPrivacyLayoutCases });
