/**
 * The plugin's own dropdown.
 *
 * A native `<select>` arrives with Obsidian's box styling, which fights every
 * other control we have (ghost inputs, flat segments). This one is flat on
 * purpose: the label and a chevron, a hairline when you hover, and the list
 * floats over the page. Items can carry a note and can be shown-but-disabled,
 * so a picker never has to hide the accounts it cannot accept.
 *
 * While open the list is lifted to <body> and pinned to the viewport: inside a
 * scrolling panel (the Management modal, the import review) an absolutely
 * positioned list is clipped by the scroller's padding box, which cut the last
 * options off and grew a scrollbar. Fixed positioning escapes it.
 */

import { focusSlot, returnFocus } from "./a11y";
import { attachTip } from "./tip";

export interface DropdownItem {
  id: string;
  label: string;
  /** Small line under the label — usually the reason an item is not selectable. */
  note?: string;
  /** Rendered, but not clickable. Always give it a `note` explaining why. */
  disabled?: boolean;
  /**
   * A section title drawn above this item. Set it on the first item of each
   * group: the list is then read as answers to different questions, not as one
   * flat run where a leader and a stranger look alike.
   */
  heading?: string;
  /** A short chip at the end of the row, shown on the button too once picked. */
  tag?: string;
  /** Tints that chip. Unset means the quiet default. */
  tagTone?: "leader" | "copier";
}

export interface DropdownOpts {
  /** Shown on the button before anything is picked. */
  placeholder?: string;
  title?: string;
  /** The second line of that tooltip: why the control matters, not what it is. */
  sub?: string;
  /** Which edge the floating list lines up with. */
  align?: "left" | "right";
  /**
   * How much room the control takes. `sm` is the in-form size (a wizard row, a
   * modal); `md` is the inline size used by the trading-group and import
   * pickers. One component, two measures — not two components.
   */
  size?: "sm" | "md";
  /** Fill the host's width instead of shrinking to the label. */
  block?: boolean;
  /** Where the floating list opens. Default: below, flipping up when it would not fit. */
  side?: "below" | "above";
  /** Optional final action for a multi-select list, such as opening registry creation. */
  onCreate?: () => void;
  /** Keep the trigger label quiet when selected values are rendered elsewhere as chips. */
  summary?: boolean;
}

export type MultiDropdown = HTMLElement & {
  setValues: (values: string[]) => void;
};

export interface AutocompleteItem {
  value: string;
  label: string;
}

interface OpenMenu {
  wrap: HTMLElement;
  list: HTMLElement;
  close: () => void;
}

/** The list currently floating above the page, if any. */
let active: OpenMenu | null = null;
let watcher: MutationObserver | null = null;

function stopWatching(): void {
  watcher?.disconnect();
  watcher = null;
}

/** A panel redraws by rebuilding its tree; the orphaned list goes with it. */
function startWatching(doc: Document): void {
  if (watcher || typeof MutationObserver === "undefined" || !doc.body) return;
  watcher = new MutationObserver(() => {
    if (active && !active.wrap.isConnected) active.close();
  });
  watcher.observe(doc.body, { childList: true, subtree: true });
}

/** Close every open list — one dropdown at a time. */
function closeAll(except?: HTMLElement): void {
  if (typeof document === "undefined") return;
  document.querySelectorAll<HTMLElement>(".tj-mg-dd.open").forEach((n) => {
    if (n !== except) n.removeClass("open");
  });
  if (active && active.wrap !== except) active.close();
}

function onDocClick(e: Event): void {
  if (!active) return;
  const t = e.target as Node | null;
  if (t && (active.list.contains(t) || active.wrap.contains(t))) return;
  closeAll();
}

if (typeof document !== "undefined") {
  document.addEventListener("click", onDocClick, true);
}

/** The chip that carries a role, coloured only where a role is worth colour. */
function tagCls(it: DropdownItem): string {
  return "tj-mg-dd-tag" + (it.tagTone ? ` is-${it.tagTone}` : "");
}

/** Unique per option, so aria-activedescendant can point at one. */
let listSeq = 0;

export function mountDropdown(
  host: HTMLElement,
  items: DropdownItem[],
  value: string,
  onChange: (id: string) => HTMLElement | null | void,
  opts: DropdownOpts = {}
): HTMLElement {
  const doc = host.ownerDocument;
  const win = doc.defaultView ?? window;

  const wrap = host.createDiv({
    cls:
      "tj-mg-dd" +
      (opts.align === "right" ? " is-right" : "") +
      (opts.block ? " is-block" : "") +
      (opts.size === "sm" ? " is-sm" : ""),
  });
  const btn = wrap.createEl("button", {
    cls: "tj-mg-dd-btn",
    attr: { type: "button", "aria-haspopup": "listbox", "aria-expanded": "false" },
  });
  let chosen = value;
  const label = btn.createSpan({ cls: "tj-mg-dd-val" });
  const chev = btn.createSpan({ cls: "tj-mg-dd-chev", text: "▾" });
  let tagEl: HTMLElement | null = null;
  // The role travels with the name: once a leader is picked the button still
  // says so, and the reader never has to open the list to remember what it was.
  // Repainted on every pick so the button never lies about the current choice.
  const paint = (): void => {
    const cur = items.find((i) => i.id === chosen);
    label.setText(cur?.label ?? opts.placeholder ?? "—");
    label.toggleClass("is-placeholder", !cur);
    if (tagEl) {
      tagEl.remove();
      tagEl = null;
    }
    if (cur?.tag) tagEl = btn.insertBefore(btn.createSpan({ cls: tagCls(cur), text: cur.tag }), chev);
  };
  paint();
  if (opts.title) attachTip(btn, { title: opts.title, sub: opts.sub });

  const list = wrap.createDiv({ cls: "tj-mg-dd-list", attr: { role: "listbox" } });
  if (!items.length) {
    list.createDiv({ cls: "tj-mg-dd-empty", text: "Nothing to pick yet" });
  }
  // Keyboard navigation runs off the enabled options, so arrows can never land on
  // something the pointer cannot pick. `active` is the option the keyboard is on;
  // the pointer's hover moves it too, so the two never disagree.
  const options: HTMLElement[] = [];
  let activeIndex = -1;
  const moveActive = (delta: number): void => {
    if (!options.length) return;
    const from = activeIndex < 0 ? (delta > 0 ? -1 : 0) : activeIndex;
    let next = from;
    for (let step = 0; step < options.length; step++) {
      next = (next + delta + options.length) % options.length;
      if (options[next]) break;
    }
    paintActive(next, true);
  };
  const paintActive = (index: number, scroll = false): void => {
    activeIndex = index;
    options.forEach((el, i) => el.toggleClass("is-active", i === index));
    const el = options[index];
    if (!el) return;
    btn.setAttribute("aria-activedescendant", el.dataset.ddId ?? "");
    if (scroll && typeof el.scrollIntoView === "function") el.scrollIntoView({ block: "nearest" });
  };
  const choose = (index: number): void => {
    const el = options[index];
    const item = el ? items.find((i) => i.id === el.dataset.ddValue) : undefined;
    if (!item || item.disabled) return;
    chosen = item.id;
    paint();
    list.querySelectorAll<HTMLElement>(".tj-mg-dd-item.on").forEach((n) => {
      n.removeClass("on");
      n.setAttribute("aria-selected", "false");
    });
    el.addClass("on");
    el.setAttribute("aria-selected", "true");
    // Where the keyboard was, read before the caller can throw the button away.
    const slot = focusSlot(btn);
    close();
    const target = onChange(item.id);
    // A picker's value usually lives somewhere else on the page, so a caller
    // that redraws the panel takes its button with it. Returning an element
    // says where the keyboard belongs instead; otherwise it goes back to the
    // button, or to whatever the rebuild left in its place.
    returnFocus(target && target.nodeType === 1 ? target : btn, slot);
  };
  for (const it of items) {
    // A heading is not an option: it is the name of the group of options that
    // follows, so it carries no id and is never clickable.
    if (it.heading) list.createDiv({ cls: "tj-mg-dd-head", text: it.heading });
    const item = list.createDiv({
      cls: "tj-mg-dd-item" + (it.id === chosen ? " on" : "") + (it.disabled ? " is-off" : ""),
      attr: { role: "option", "aria-selected": String(it.id === chosen) },
    });
    item.dataset.ddValue = it.id;
    item.dataset.ddId = `tjdd-${listSeq++}`;
    const txt = item.createDiv({ cls: "tj-mg-dd-txt" });
    txt.createDiv({ cls: "tj-mg-dd-lbl", text: it.label });
    if (it.note) txt.createDiv({ cls: "tj-mg-dd-note", text: it.note });
    if (it.tag) item.createSpan({ cls: tagCls(it), text: it.tag });
    if (it.disabled) continue;
    options.push(item);
    item.addEventListener("mouseenter", () => paintActive(options.indexOf(item)));
    item.addEventListener("click", (e) => {
      e.stopPropagation();
      choose(options.indexOf(item));
    });
  }

  /** Keep the floating list on the button as the page moves under it. */
  const place = (): void => {
    if (!wrap.isConnected) {
      close();
      return;
    }
    const r = btn.getBoundingClientRect();
    const w = list.offsetWidth;
    const h = list.offsetHeight;
    let left = opts.align === "right" ? r.right - w : r.left;
    let top = opts.side === "above" ? r.top - 6 - h : r.bottom + 6;
    if (left + w > win.innerWidth - 8) left = win.innerWidth - 8 - w;
    if (left < 8) left = 8;
    if (top + h > win.innerHeight - 8 && r.top - 6 - h > 8) top = r.top - 6 - h;
    list.style.left = `${Math.round(left)}px`;
    list.style.top = `${Math.round(top)}px`;
  };

  const close = (): void => {
    if (!active || active.list !== list) return;
    win.removeEventListener("resize", place);
    win.removeEventListener("scroll", place, true);
    stopWatching();
    wrap.removeClass("open");
    btn.setAttribute("aria-expanded", "false");
    list.removeClass("is-portal");
    list.setCssStyles({ left: "" });
    list.setCssStyles({ top: "" });
    wrap.appendChild(list);
    active = null;
    paintActive(-1);
  };

  const open = (): void => {
    closeAll(wrap);
    wrap.addClass("open");
    btn.setAttribute("aria-expanded", "true");
    list.addClass("is-portal");
    doc.body.appendChild(list);
    win.addEventListener("resize", place);
    win.addEventListener("scroll", place, true);
    place();
    // Opening lands on the current choice, so a keyboard user starts where the
    // account already is instead of at the top of the list.
    const startAt = options.findIndex((el) => el.hasClass("on"));
    paintActive(startAt >= 0 ? startAt : options.length ? 0 : -1);
    active = { wrap, list, close };
    startWatching(doc);
  };

  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (wrap.hasClass("open")) close();
    else open();
  });

  // Keyboard: the whole control, without a mouse. Enter/Space toggles, arrows walk
  // the options, Home/End jump, Escape closes and returns focus to the button —
  // the list itself never takes focus, so focus can never be lost inside it.
  btn.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && wrap.hasClass("open")) {
      e.preventDefault();
      /* Escape belongs to the open list. Without this it keeps bubbling to the
         document, where a panel listener (the Trade Log filter drawer) closes
         itself as well, one Escape shutting two things. */
      e.stopPropagation();
      close();
      return;
    }
    if (!wrap.hasClass("open")) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        open();
      }
      return;
    }
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        moveActive(1);
        break;
      case "ArrowUp":
        e.preventDefault();
        moveActive(-1);
        break;
      case "Home":
        e.preventDefault();
        paintActive(0, true);
        break;
      case "End":
        e.preventDefault();
        paintActive(options.length - 1, true);
        break;
      case "Enter":
      case " ":
        e.preventDefault();
        if (activeIndex >= 0) choose(activeIndex);
        break;
      case "Tab":
        close();
        break;
      default:
        break;
    }
  });

  return wrap;
}

/**
 * A portal-backed multi-select for small controlled vocabularies such as the
 * strategies assigned to one trade. It deliberately shares the visual language
 * and floating behaviour of mountDropdown while keeping the list open as each
 * selection is toggled.
 */
export function mountMultiDropdown(
  host: HTMLElement,
  items: DropdownItem[],
  values: string[],
  onChange: (ids: string[]) => void,
  opts: DropdownOpts = {}
): MultiDropdown {
  const doc = host.ownerDocument;
  const win = doc.defaultView ?? window;
  const wrap = host.createDiv({
    cls: "tj-mg-dd tj-mg-dd-multi" +
      (opts.align === "right" ? " is-right" : "") +
      (opts.block ? " is-block" : "") +
      (opts.size === "sm" ? " is-sm" : ""),
  });
  const btn = wrap.createEl("button", {
    cls: "tj-mg-dd-btn",
    attr: { type: "button", "aria-haspopup": "listbox", "aria-expanded": "false" },
  });
  const label = btn.createSpan({ cls: "tj-mg-dd-val" });
  btn.createSpan({ cls: "tj-mg-dd-chev", text: "▾" });
  let chosen = [...values];
  const paint = (): void => {
    const labels = chosen.filter((id) => id !== "__new__").map((id) => items.find((it) => it.id === id)?.label ?? id).filter(Boolean);
    label.setText(opts.summary === false ? (opts.placeholder || "—") : labels.join(" · ") || opts.placeholder || "—");
    label.toggleClass("is-placeholder", labels.length === 0);
    btn.setAttribute("aria-label", labels.length ? labels.join(", ") : (opts.placeholder ?? "Choose options"));
  };
  const setValues = (nextValues: string[]): void => {
    chosen = [...nextValues];
    paint();
    if (isOpen) paintList();
  };
  paint();

  if (opts.title) attachTip(btn, { title: opts.title, sub: opts.sub });
  const list = wrap.createDiv({ cls: "tj-mg-dd-list", attr: { role: "listbox", "aria-multiselectable": "true" } });
  let isOpen = false;
  let activeIndex = -1;
  let optionRows: HTMLElement[] = [];
  const paintActive = (index: number, scroll = false): void => {
    activeIndex = index;
    optionRows.forEach((row, i) => row.toggleClass("is-active", i === index));
    const row = optionRows[index];
    if (row && scroll) row.scrollIntoView({ block: "nearest" });
  };
  const toggleItem = (it: DropdownItem): void => {
    if (it.disabled || it.id === "__new__") return;
    const exists = chosen.some((id) => id.toLowerCase() === it.id.toLowerCase());
    chosen = exists ? chosen.filter((id) => id.toLowerCase() !== it.id.toLowerCase()) : [...chosen, it.id];
    paint();
    paintList();
    onChange([...chosen]);
  };
  const paintList = (): void => {
    list.empty();
    optionRows = [];
    activeIndex = -1;
    for (const it of items) {
      if (it.heading) list.createDiv({ cls: "tj-mg-dd-head", text: it.heading });
      const on = chosen.some((id) => id.toLowerCase() === it.id.toLowerCase());
      const row = list.createDiv({
        cls: "tj-mg-dd-item" + (on ? " on" : "") + (it.disabled ? " is-off" : ""),
        attr: { role: "option", "aria-selected": String(on) },
      });
      row.dataset.ddValue = it.id;
      row.createSpan({ cls: "tj-mg-dd-check", text: on ? "✓" : "" });
      const txt = row.createDiv({ cls: "tj-mg-dd-txt" });
      txt.createDiv({ cls: "tj-mg-dd-lbl", text: it.label });
      if (it.note) txt.createDiv({ cls: "tj-mg-dd-note", text: it.note });
      if (it.disabled) continue;
      optionRows.push(row);
      row.addEventListener("mouseenter", () => paintActive(optionRows.indexOf(row)));
      if (it.id === "__new__") {
        row.addEventListener("click", (e) => {
          e.stopPropagation();
          close();
          opts.onCreate?.();
        });
        continue;
      }
      row.addEventListener("click", (e) => {
        e.stopPropagation();
        toggleItem(it);
      });
    }
  };
  const place = (): void => {
    if (!isOpen || !list.isConnected) return;
    const r = btn.getBoundingClientRect();
    const w = list.offsetWidth;
    const h = list.offsetHeight;
    let left = opts.align === "right" ? r.right - w : r.left;
    let top = r.bottom + 6;
    if (left < 8) left = 8;
    if (left + w > win.innerWidth - 8) left = win.innerWidth - 8 - w;
    if (top + h > win.innerHeight - 8 && r.top - h - 6 > 8) top = r.top - h - 6;
    list.style.left = `${Math.round(left)}px`;
    list.style.top = `${Math.round(top)}px`;
  };
  const close = (): void => {
    if (!isOpen) return;
    isOpen = false;
    btn.setAttribute("aria-expanded", "false");
    list.removeClass("is-portal");
    list.style.removeProperty("left");
    list.style.removeProperty("top");
    wrap.appendChild(list);
    if (active?.wrap === wrap) {
      active = null;
      stopWatching();
    }
  };
  const open = (): void => {
    if (isOpen) { close(); return; }
    closeAll(wrap);
    paintList();
    isOpen = true;
    btn.setAttribute("aria-expanded", "true");
    list.addClass("is-portal");
    doc.body.appendChild(list);
    active = { wrap, list, close };
    startWatching(doc);
    place();
    paintActive(optionRows.length ? 0 : -1);
  };
  btn.addEventListener("click", (e) => { e.stopPropagation(); open(); });
  btn.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && isOpen) { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (!isOpen) {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); }
      return;
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!optionRows.length) return;
      const delta = e.key === "ArrowDown" ? 1 : -1;
      const from = activeIndex < 0 ? (delta > 0 ? -1 : 0) : activeIndex;
      paintActive((from + delta + optionRows.length) % optionRows.length, true);
      return;
    }
    if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      paintActive(e.key === "Home" ? 0 : optionRows.length - 1, true);
      return;
    }
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      const row = optionRows[activeIndex];
      const item = row ? items.find((it) => it.id === row.dataset.ddValue) : undefined;
      if (item) toggleItem(item);
    }
  });
  win.addEventListener("resize", place);
  win.addEventListener("scroll", place, true);
  (wrap as unknown as MultiDropdown).setValues = setValues;
  return wrap as unknown as MultiDropdown;
}

/**
 * An editable, portal-backed suggestion field. Suggestions never constrain the
 * value: filtering is advisory, and arbitrary text remains a valid input.
 */
export function mountAutocomplete(
  host: HTMLElement,
  items: AutocompleteItem[],
  value: string,
  opts: { placeholder?: string; ariaLabel: string }
): HTMLInputElement {
  const doc = host.ownerDocument;
  const win = doc.defaultView ?? window;
  const wrap = host.createDiv({ cls: "tj-mg-dd tj-contract-combo" });
  const listId = `tjac-${listSeq++}`;
  const input = wrap.createEl("input", {
    cls: "tj-add-input tj-contract-input",
    type: "text",
    attr: {
      autocomplete: "off",
      spellcheck: "false",
      placeholder: opts.placeholder ?? "",
      role: "combobox",
      "aria-label": opts.ariaLabel,
      "aria-autocomplete": "list",
      "aria-haspopup": "listbox",
      "aria-expanded": "false",
      "aria-controls": listId,
    },
  });
  input.value = value;
  const toggle = wrap.createEl("button", {
    cls: "tj-mg-dd-btn tj-contract-toggle",
    attr: {
      type: "button",
      "aria-label": "Toggle contract suggestions",
      "aria-haspopup": "listbox",
      "aria-expanded": "false",
      "aria-controls": listId,
    },
  });
  toggle.createSpan({ cls: "tj-mg-dd-chev", text: "▾", attr: { "aria-hidden": "true" } });
  const list = wrap.createDiv({
    cls: "tj-mg-dd-list tj-contract-list",
    attr: { id: listId, role: "listbox" },
  });

  let isOpen = false;
  let activeIndex = -1;
  let rows: HTMLElement[] = [];
  let suppressInput = false;

  const paintActive = (index: number, scroll = false): void => {
    activeIndex = index;
    rows.forEach((row, i) => row.toggleClass("is-active", i === index));
    const row = rows[index];
    if (row) {
      input.setAttribute("aria-activedescendant", row.id);
      if (scroll && typeof row.scrollIntoView === "function") row.scrollIntoView({ block: "nearest" });
    } else {
      input.removeAttribute("aria-activedescendant");
    }
  };

  const renderOptions = (): void => {
    list.empty();
    rows = [];
    activeIndex = -1;
    const query = input.value.trim().toLowerCase();
    const matches = items.filter((item) =>
      !query || `${item.value} ${item.label}`.toLowerCase().includes(query)
    );
    if (!matches.length) {
      list.createDiv({
        cls: "tj-mg-dd-empty tj-contract-empty",
        attr: { role: "status" },
        text: "No matches. You can still enter any contract.",
      });
      input.removeAttribute("aria-activedescendant");
      return;
    }
    for (const item of matches) {
      const selected = input.value.trim().toUpperCase() === item.value.toUpperCase();
      const row = list.createDiv({
        cls: "tj-mg-dd-item tj-contract-option" + (selected ? " on" : ""),
        attr: { role: "option", "aria-selected": String(selected) },
      });
      row.id = `${listId}-option-${rows.length}`;
      row.dataset.acValue = item.value;
      row.createSpan({ cls: "tj-contract-code", text: item.value });
      row.createSpan({ cls: "tj-contract-description", text: item.label });
      row.addEventListener("mouseenter", () => paintActive(rows.indexOf(row)));
      row.addEventListener("mousedown", (event) => event.preventDefault());
      row.addEventListener("click", (event) => {
        event.stopPropagation();
        choose(rows.indexOf(row));
      });
      rows.push(row);
    }
  };

  const place = (): void => {
    if (!isOpen || !list.isConnected || !wrap.isConnected) return;
    const rect = input.getBoundingClientRect();
    const width = list.offsetWidth;
    const height = list.offsetHeight;
    let left = rect.left;
    let top = rect.bottom + 6;
    if (left + width > win.innerWidth - 8) left = win.innerWidth - 8 - width;
    if (left < 8) left = 8;
    if (top + height > win.innerHeight - 8 && rect.top - height - 6 > 8) top = rect.top - height - 6;
    list.setCssStyles({ left: `${Math.round(left)}px`, top: `${Math.round(top)}px` });
  };

  const close = (): void => {
    if (!isOpen) return;
    isOpen = false;
    win.removeEventListener("resize", place);
    win.removeEventListener("scroll", place, true);
    stopWatching();
    wrap.removeClass("open");
    input.setAttribute("aria-expanded", "false");
    toggle.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
    list.removeClass("is-portal");
    list.setCssStyles({ left: "", top: "" });
    wrap.appendChild(list);
    if (active?.wrap === wrap) active = null;
  };

  const open = (): void => {
    if (isOpen) return;
    closeAll(wrap);
    renderOptions();
    isOpen = true;
    wrap.addClass("open");
    input.setAttribute("aria-expanded", "true");
    toggle.setAttribute("aria-expanded", "true");
    list.addClass("is-portal");
    doc.body.appendChild(list);
    active = { wrap, list, close };
    startWatching(doc);
    win.addEventListener("resize", place);
    win.addEventListener("scroll", place, true);
    place();
  };

  const choose = (index: number): void => {
    const row = rows[index];
    const item = row ? items.find((candidate) => candidate.value === row.dataset.acValue) : undefined;
    if (!item) return;
    input.value = item.value;
    close();
    suppressInput = true;
    input.dispatchEvent(new win.Event("input", { bubbles: true }));
    input.dispatchEvent(new win.Event("change", { bubbles: true }));
    suppressInput = false;
  };

  const moveActive = (delta: number): void => {
    if (!rows.length) return;
    const from = activeIndex < 0 ? (delta > 0 ? -1 : 0) : activeIndex;
    paintActive((from + delta + rows.length) % rows.length, true);
  };

  input.addEventListener("focus", open);
  input.addEventListener("input", () => {
    if (suppressInput) return;
    if (!isOpen) open();
    else {
      renderOptions();
      place();
    }
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!isOpen) open();
      moveActive(event.key === "ArrowDown" ? 1 : -1);
    } else if (event.key === "Enter" && isOpen && activeIndex >= 0) {
      event.preventDefault();
      choose(activeIndex);
    } else if (event.key === "Escape" && isOpen) {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  });
  toggle.addEventListener("click", (event) => {
    event.stopPropagation();
    if (isOpen) close();
    else {
      open();
      input.focus();
    }
  });
  wrap.addEventListener("focusout", () => {
    win.setTimeout(() => {
      if (isOpen && !wrap.contains(doc.activeElement)) close();
    }, 0);
  });

  return input;
}
