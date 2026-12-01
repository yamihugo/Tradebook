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
