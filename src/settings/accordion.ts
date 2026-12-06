import { setIcon } from "obsidian";
import type { SettingsCard, SettingsRenderContext } from "./sections";

/**
 * The accordion shell for the settings page.
 *
 * Shape (spec D1–D3): six cards, all closed on entry, one open at a time. The
 * card body animates a grid row from `minmax(0, 0fr)` to `minmax(0, 1fr)`; the
 * `minmax(0, …)` is load-bearing — a plain `0fr` keeps the content's minimum
 * height and the closed card never collapses.
 *
 * The shell is deliberately stateful and DOM-only: the tab gives it the card
 * descriptors and a render context, and it owns which header is open, the
 * ARIA wiring, keyboard movement and the centring scroll. Rows are built
 * lazily on first open, so the closed page stays a short list of six headers
 * and a page that was never opened never pays for its controls.
 */

/** Geometry the centring rule needs. Pure so the numbers can be tested. */
export interface CardScrollGeometry {
  /** Visible height of the scroller (Obsidian's settings pane). */
  paneHeight: number;
  /** Current scrollable height of the scroller. */
  scrollHeight: number;
  /** The card's top in the scroller's content coordinates. */
  itemTop: number;
  /** Final height: header + inner content (not the animating box). */
  itemHeight: number;
  /** Height the card has right now, before the transition advances. */
  currentHeight: number;
}

/**
 * Where the scroller must land so the open card is centred — or, when the card
 * is taller than the pane, so its header sits 8 px below the top.
 *
 * The clamp adds the not-yet-expanded height to the scroll range: the final
 * height is measured before the animation starts, so `scrollHeight` still
 * describes the closed card. Without that delta the last card silently stops
 * short of the middle. The tail spacer at the end of the page supplies the
 * rest of the room.
 */
export function cardScrollTop({ paneHeight, scrollHeight, itemTop, itemHeight, currentHeight }: CardScrollGeometry): number {
  const fits = itemHeight < paneHeight - 16;
  const target = fits ? itemTop - (paneHeight - itemHeight) / 2 : itemTop - 8;
  const max = scrollHeight - paneHeight + Math.max(0, itemHeight - currentHeight);
  return Math.min(Math.max(0, target), Math.max(0, max));
}

interface Entry {
  item: HTMLElement;
  head: HTMLButtonElement;
  panel: HTMLElement;
  inner: HTMLElement;
  value: HTMLElement;
  rendered: boolean;
}

export interface AccordionOptions {
  /** Card left open after a refresh; null on a fresh open of the settings. */
  openId?: string | null;
  /** Told whenever the open card changes, so the tab can survive a refresh. */
  onOpenChange?: (id: string | null) => void;
}

export class SettingsAccordion {
  readonly el: HTMLElement;

  private readonly entries = new Map<string, Entry>();
  private readonly headers: HTMLButtonElement[] = [];
  private openId: string | null = null;
  private scrollRaf: number | null = null;

  constructor(
    host: HTMLElement,
    private readonly cards: SettingsCard[],
    private readonly ctx: SettingsRenderContext,
    private readonly opts: AccordionOptions = {}
  ) {
    this.el = host.createDiv({ cls: "tj-set-acc" });
    for (const card of cards) this.buildItem(card);
    // Values are one glance and must be there while every card is shut.
    this.refreshValues();
    this.setOpen(opts.openId ?? null, { scroll: false, notify: false });
  }

  /** The card that is open, or null when every card is closed. */
  get open(): string | null {
    return this.openId;
  }

  /** Toggle one header: another open card collapses first. */
  toggle(id: string): void {
    if (this.openId === id) {
      this.setOpen(null);
      return;
    }
    this.setOpen(id);
  }

  private cardIndex(id: string): number {
    return this.cards.findIndex((card) => card.id === id);
  }

  /**
   * The height the currently open card loses when it closes. It is subtracted
   * from the next card's measured top (when that card sits below it) and from
   * the scroller's current scroll range, so the target describes the layout
   * *after* the swap rather than the one on screen at click time.
   */
  private collapsingHeight(previousId: string | null, nextId: string): number {
    if (!previousId || previousId === nextId) return 0;
    const previous = this.entries.get(previousId);
    if (!previous) return 0;
    return Math.max(0, previous.inner.scrollHeight);
  }

  /**
   * Open `id` (or close everything with null).
   *
   * `scroll` is off while re-rendering after a refresh: the card stays open,
   * but the pane should not jump back to the middle of a page the trader is
   * already reading.
   */
  setOpen(id: string | null, { scroll = true, notify = true }: { scroll?: boolean; notify?: boolean } = {}): void {
    const next = id && this.entries.has(id) ? id : null;
    const entry = next ? this.entries.get(next) ?? null : null;

    // The tail spacer (owned by the tab, at the end of the page) only has a
    // height while a card is open. Flip that before measuring, or the scroll
    // range clamp does not know about the room the last card needs.
    this.el.parentElement?.toggleClass("has-open", next !== null);

    // Build and measure before the class flip: `inner.scrollHeight` is the
    // final height either way, while `item.offsetHeight` must be read while
    // the card is still collapsed so the scroll range clamp includes the
    // expansion that is about to happen.
    let geometry: { scroller: HTMLElement; top: number } | null = null;
    if (entry) {
      this.ensureContent(next as string);
      this.refreshValues();
      const previousId = this.openId;
      const collapse = this.collapsingHeight(previousId, next as string);
      const shift = previousId && this.cardIndex(next as string) > this.cardIndex(previousId) ? collapse : 0;
      geometry = this.measure(entry, { itemTopShift: -shift, scrollHeightShift: -collapse });
    }

    this.openId = next;
    for (const [key, item] of this.entries) {
      const open = key === next;
      item.item.toggleClass("is-open", open);
      item.head.setAttribute("aria-expanded", String(open));
      if (open) item.panel.removeAttribute("inert");
      else item.panel.setAttribute("inert", "");
    }

    if (geometry && scroll) this.scrollTo(geometry.scroller, geometry.top);
    if (notify) this.opts.onOpenChange?.(next);
  }

  private buildItem(card: SettingsCard): void {
    const item = this.el.createDiv({
      cls: "tj-set-acc-item",
      attr: { "data-card": card.id },
    });
    const headId = `tj-set-acc-head-${card.id}`;
    const panelId = `tj-set-acc-panel-${card.id}`;

    // A real button: Enter and Space come for free, and the role is honest.
    const head = item.createEl("button", {
      cls: "tj-set-acc-head",
      attr: {
        type: "button",
        id: headId,
        "aria-expanded": "false",
        "aria-controls": panelId,
      },
    }) as HTMLButtonElement;

    const icon = head.createSpan({ cls: "tj-set-acc-ico", attr: { "aria-hidden": "true" } });
    setIcon(icon, card.icon);

    const text = head.createSpan({ cls: "tj-set-acc-text" });
    text.createSpan({ cls: "tj-set-acc-name", text: card.title });
    text.createSpan({ cls: "tj-set-acc-desc", text: card.summary() });

    const value = head.createSpan({ cls: "tj-set-acc-value" });
    const chev = head.createSpan({ cls: "tj-set-acc-chev", attr: { "aria-hidden": "true" } });
    chev.createSpan({ cls: "tj-set-acc-chev-closed", text: "›" });
    chev.createSpan({ cls: "tj-set-acc-chev-open", text: "⌄" });

    const panel = item.createDiv({
      cls: "tj-set-acc-panel",
      attr: { id: panelId, role: "region", "aria-labelledby": headId, inert: true },
    });
    const inner = panel.createDiv({ cls: "tj-set-acc-inner" });

    head.addEventListener("click", () => this.toggle(card.id));
    head.addEventListener("keydown", (event) => this.onKeydown(event, card.id));

    this.entries.set(card.id, { item, head, panel, inner, value, rendered: false });
    this.headers.push(head);
  }

  /** Rows are built the first time a card opens, never for a card still shut. */
  private ensureContent(id: string): void {
    const entry = this.entries.get(id);
    const card = this.cards.find((candidate) => candidate.id === id);
    if (!entry || !card || entry.rendered) return;
    card.rows(this.ctx, entry.inner);
    entry.rendered = true;
  }

  /** Keep the right-hand value current on every interaction. */
  private refreshValues(): void {
    for (const card of this.cards) {
      const entry = this.entries.get(card.id);
      if (!entry) continue;
      let text = "";
      try {
        text = card.value(this.ctx.plugin.settings) ?? "";
      } catch {
        text = "";
      }
      entry.value.textContent = text;
    }
  }

  private measure(
    entry: Entry,
    { itemTopShift = 0, scrollHeightShift = 0 }: { itemTopShift?: number; scrollHeightShift?: number } = {}
  ): { scroller: HTMLElement; top: number } | null {
    const scroller = findScroller(this.el);
    if (!scroller) return null;
    const paneHeight = scroller.clientHeight;
    if (paneHeight <= 0) return null;

    const itemHeight = entry.head.offsetHeight + entry.inner.scrollHeight;
    if (itemHeight <= 0) return null;

    const scrollerRect = scroller.getBoundingClientRect();
    const itemRect = entry.item.getBoundingClientRect();
    const itemTop = itemRect.top - scrollerRect.top + scroller.scrollTop + itemTopShift;
    const top = cardScrollTop({
      paneHeight,
      scrollHeight: scroller.scrollHeight + scrollHeightShift,
      itemTop,
      itemHeight,
      currentHeight: entry.item.offsetHeight,
    });
    return { scroller, top };
  }

  private scrollTo(scroller: HTMLElement, top: number): void {
    const win = scroller.ownerDocument.defaultView;
    if (this.scrollRaf !== null) {
      win?.cancelAnimationFrame?.(this.scrollRaf);
      this.scrollRaf = null;
    }
    if (!win || reduceMotion(win)) {
      scroller.scrollTop = top;
      return;
    }
    const from = scroller.scrollTop;
    const delta = top - from;
    if (Math.abs(delta) < 1) return;
    const raf = win.requestAnimationFrame?.bind(win);
    if (!raf) {
      scroller.scrollTop = top;
      return;
    }
    // 160–200 ms with rAF (spec D3): the height runs 280 ms, the scroll keeps
    // pace with it rather than arriving late.
    const started = win.performance?.now() ?? Date.now();
    const step = (now: number): void => {
      const t = Math.min(1, (now - started) / 180);
      const eased = 1 - Math.pow(1 - t, 3);
      scroller.scrollTop = from + delta * eased;
      this.scrollRaf = t < 1 ? raf(step) : null;
    };
    this.scrollRaf = raf(step);
  }

  private onKeydown(event: KeyboardEvent, id: string): void {
    const index = this.headers.findIndex((head) => head.getAttribute("aria-controls") === `tj-set-acc-panel-${id}`);
    if (index < 0) return;
    let next = -1;
    switch (event.key) {
      case "ArrowDown":
        next = (index + 1) % this.headers.length;
        break;
      case "ArrowUp":
        next = (index - 1 + this.headers.length) % this.headers.length;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = this.headers.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    this.headers[next]?.focus();
  }
}

/** The nearest scrollable ancestor: Obsidian's settings pane, or a test harness. */
export function findScroller(from: HTMLElement, includeSelf = false): HTMLElement | null {
  const win = from.ownerDocument.defaultView;
  let el: HTMLElement | null = includeSelf ? from : from.parentElement;
  while (el) {
    const overflow = win?.getComputedStyle(el).overflowY ?? "";
    if ((overflow === "auto" || overflow === "scroll") && el.clientHeight > 0) return el;
    el = el.parentElement;
  }
  const root = from.ownerDocument.scrollingElement;
  return root instanceof HTMLElement ? root : null;
}

function reduceMotion(win: Window): boolean {
  return win.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}
