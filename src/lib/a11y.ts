/**
 * One way to make a plain element work from the keyboard.
 *
 * The journal paints most of its clickable surfaces as `div`/`tr`: a trade row,
 * an account tile, the import drop zone. Each of them answered a mouse only, so
 * a keyboard user could reach a page and then not open anything on it.
 *
 * `activatable` adds the three things a click surface needs — a role, a place in
 * the tab order, and Enter/Space — and refuses to fire when the click landed on
 * a real control inside the element, so a button in a row cannot open the row as
 * well as doing its own job.
 */

/** Elements that already handle their own activation. */
const INNER_CONTROL = [
  "button",
  "a[href]",
  "input",
  "select",
  "textarea",
  "[contenteditable='true']",
  "[data-a11y-interactive]",
].join(",");

function fromInnerControl(el: HTMLElement, event: Event): boolean {
  const target = event.target as HTMLElement | null;
  if (!target || target === el) return false;
  const control = typeof target.closest === "function" ? target.closest(INNER_CONTROL) : null;
  return !!control && control !== el;
}

/**
 * Is this key event going into a text field?
 *
 * A view-level key handler must stand down when the trader is typing: ArrowLeft
 * inside a review note means "move the caret", not "open the previous trade".
 * Covers inputs, textareas, selects, and contenteditable surfaces (the review
 * editor and the annotation box are contenteditable, not textareas).
 */
export function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as (HTMLElement & { isContentEditable?: boolean }) | null;
  if (!el) return false;
  if (el.isContentEditable === true) return true;
  if (typeof el.closest !== "function") return false;
  return !!el.closest("input, textarea, select, [contenteditable='true'], [role='textbox'], [role='combobox']");
}

/**
 * The neighbour of `current` inside a group, or null at either end.
 *
 * A chip row is a group: ← and → walk it. They must not fall through to the view
 * and mean "another trade", which is what a ledger or a trade page does with the
 * same keys — the two are only distinguishable by where the focus is.
 */
export function stepWithin<T>(items: readonly T[], current: T, delta: number): T | null {
  const index = items.indexOf(current);
  if (index < 0) return null;
  return items[index + delta] ?? null;
}

/** Everything inside a panel that the keyboard can land on. */
const FOCUSABLE = [
  "button",
  "a[href]",
  "input",
  "select",
  "textarea",
  "[tabindex]:not([tabindex='-1'])",
  "[contenteditable='true']",
].join(",");

/** The first control in `root` a reader can actually reach. */
function firstFocusable(root: HTMLElement): HTMLElement | null {
  for (const el of Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE))) {
    if (el.hasAttribute("disabled")) continue;
    if (el.getAttribute("aria-hidden") === "true") continue;
    if (typeof el.closest === "function" && el.closest(".is-hidden")) continue;
    return el;
  }
  return null;
}

/**
 * Where a control sits, as child indexes from the document element.
 *
 * Closing a popover usually rebuilds the surface it lives on, so the trigger we
 * want to focus is already gone by the time the panel is removed. The rebuild
 * comes from the same state, so the same path lands on its replacement.
 */
export function focusSlot(el: Element): number[] {
  const path: number[] = [];
  let node: Element | null = el;
  while (node && node.parentElement) {
    path.unshift(Array.prototype.indexOf.call(node.parentElement.children, node) as number);
    node = node.parentElement;
  }
  return path;
}

function elementAtSlot(doc: Document, slot: number[]): HTMLElement | null {
  let node: Element | null = doc.documentElement;
  for (const index of slot) {
    node = node?.children[index] ?? null;
    if (!node) return null;
  }
  return node && typeof (node as HTMLElement).focus === "function" ? (node as HTMLElement) : null;
}

/**
 * Put the keyboard back where it was, after the surface under it was rebuilt.
 *
 * A connected `el` is focused directly. If the caller's redraw takes it away —
 * at once, or a moment later after an await — it is found again through its
 * slot, so the keyboard lands on the replacement rather than on <body>. The
 * wait ends after two seconds, or the moment the reader moves focus somewhere
 * themselves: this restores a position, it never steals.
 */
export function returnFocus(el: HTMLElement | null, slot: number[]): void {
  const doc = el?.ownerDocument ?? (typeof document === "undefined" ? null : document);
  if (!doc?.body || typeof MutationObserver === "undefined") {
    el?.focus();
    return;
  }
  const win = doc.defaultView ?? window;

  const land = (): boolean => {
    const target = elementAtSlot(doc, slot);
    if (!target || !target.isConnected) return false;
    if (target === doc.activeElement) return true;
    target.focus();
    return doc.activeElement === target;
  };

  /** Wait for the caller's rebuild, but only for the moment `el` is taken away. */
  const arm = (): void => {
    let settled = false;
    const stop = (): void => {
      if (settled) return;
      settled = true;
      observer.disconnect();
      win.clearTimeout(timer);
      doc.removeEventListener("focusin", stop, true);
    };
    const observer = new MutationObserver(() => {
      // A redraw elsewhere on the page is not this control going away.
      if (el && el.isConnected) return;
      if (land()) stop();
    });
    const timer = win.setTimeout(stop, 2000);
    doc.addEventListener("focusin", stop, true);
    observer.observe(doc.body, { childList: true, subtree: true });
  };

  if (el && el.isConnected) {
    el.focus();
    // It has the keyboard, but the caller may redraw it away a moment later
    // (the pickers that save first and repaint after an await).
    if (doc.activeElement === el) {
      arm();
      return;
    }
  }
  if (land()) return;
  arm();
}

/**
 * The key handler a panel is currently bound to.
 *
 * Some panels survive their own open/close cycle (the Accounts group menu is
 * re-bound on every open), so binding again must replace the old handler
 * rather than stack a second one on the same panel.
 */
const bindings = new WeakMap<HTMLElement, () => void>();

/**
 * Make a click-opened popover work from the keyboard, the way the dropdown does.
 *
 * These panels opened on a click and then answered the mouse only: Escape did
 * nothing, the keyboard never entered the panel, and closing left focus on
 * nothing. `bindPopover` adds the three moves `mountDropdown` already had —
 * Escape closes, the first control inside takes the keyboard, and the trigger
 * has it back when the panel goes — and keeps `aria-expanded` honest while it
 * is open.
 *
 * Call it when the popover has just been built; it moves focus on the next
 * tick, once the caller has put the panel in the page.
 */
export function bindPopover(trigger: HTMLElement, pop: HTMLElement, onClose: () => void): void {
  const doc = pop.ownerDocument;
  const win = doc.defaultView ?? window;
  if (!pop.hasAttribute("tabindex")) pop.tabIndex = -1;
  trigger.setAttribute("aria-expanded", "true");

  bindings.get(pop)?.();

  const off = (): void => {
    pop.removeEventListener("keydown", onKeyDown as EventListener);
    trigger.removeEventListener("keydown", onKeyDown as EventListener);
  };

  const close = (): void => {
    const slot = focusSlot(trigger);
    onClose();
    trigger.setAttribute("aria-expanded", "false");
    off();
    returnFocus(trigger, slot);
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    // A control inside that handled Escape itself (a rename field, a date
    // picker) has already answered; closing the panel as well would undo it.
    if (!pop.isConnected) return;
    event.preventDefault();
    close();
  };

  bindings.set(pop, off);
  pop.addEventListener("keydown", onKeyDown as EventListener);
  trigger.addEventListener("keydown", onKeyDown as EventListener);

  win.setTimeout(() => {
    if (!pop.isConnected) return;
    // A field inside may have claimed focus deliberately (the layout rename
    // box does) — that is the better place to be, so leave it alone.
    if (pop.contains(doc.activeElement)) return;
    (firstFocusable(pop) ?? pop).focus();
  }, 0);
}

export interface ActivatableOptions {
  /** Defaults to "button". A row that opens a page reads better as "link". */
  role?: string;
  /** When true the element stays focusable but does nothing, and says so. */
  disabled?: () => boolean;
}

/**
 * Make `el` activate on Enter and Space, exactly as it does on click.
 *
 * Returns a disposer, for the surfaces that rebuild their rows.
 */
export function activatable(
  el: HTMLElement,
  activate: () => void,
  options: ActivatableOptions = {}
): () => void {
  const disabled = options.disabled ?? (() => false);
  if (!el.hasAttribute("tabindex")) el.tabIndex = 0;
  if (!el.getAttribute("role")) el.setAttribute("role", options.role ?? "button");

  const blocked = (event: Event): boolean => disabled() || fromInnerControl(el, event);

  const onClick = (event: Event) => {
    if (blocked(event)) return;
    activate();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Enter" && event.key !== " " && event.key !== "Spacebar") return;
    if (blocked(event)) return;
    // Space would scroll the page; Enter would submit a surrounding form.
    event.preventDefault();
    activate();
  };

  el.addEventListener("click", onClick);
  el.addEventListener("keydown", onKeyDown as EventListener);

  return () => {
    el.removeEventListener("click", onClick);
    el.removeEventListener("keydown", onKeyDown as EventListener);
  };
}
