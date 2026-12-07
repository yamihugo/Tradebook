import type { WhatsNewEntryView, WhatsNewItem, WhatsNewScreenshot, WhatsNewView } from "../lib/whatsNew";

/**
 * The name this surface goes by, in one place: the dialog title, the Settings
 * row and the command all read it from here, so renaming it is one string.
 */
export const RELEASE_NOTES_TITLE = "Release Brief";

const GROUP_CLASS: Record<string, string> = {
  added: "is-added",
  improved: "is-improved",
  fixed: "is-fixed",
};

// Plain words: the labels are read by traders, not by the changelog.
const GROUP_LABEL: Record<string, string> = {
  added: "New",
  improved: "Better",
  fixed: "Fixed",
};

export interface WhatsNewRenderOptions {
  /** Run the entrance. False is a static dialog, for the global Animation toggle. */
  animated: boolean;
  /** Opened by hand (Settings row / command) rather than by the update itself. */
  manual: boolean;
  onClose: () => void;
  /** Resolves an image the build did not embed (a dev checkout with assets/). */
  resolveScreenshot: (file: string) => Promise<string | null>;
}

export interface WhatsNewHandle {
  /** Move `delta` pages, clamped. */
  go: (delta: number) => void;
  goTo: (index: number) => void;
  page: () => number;
  count: number;
  primary: HTMLButtonElement | null;
}

/**
 * Draw the release notes as a short, paged brief: one page for the update, then
 * one page per change, carrying the picture that shows it and a line on how to
 * use it.
 *
 * Kept out of the Modal so the same code renders on its own — a surface nobody
 * looked at is a surface the owner finds broken. All colour comes from the
 * host's tokens through the `--wn-*` ramp in styles.css; this file names no
 * colour, so light and dark are one implementation.
 */
export function renderWhatsNew(
  host: HTMLElement,
  view: WhatsNewView,
  opts: WhatsNewRenderOptions
): WhatsNewHandle {
  const current = view.current;
  if (!current) {
    return { go: () => undefined, goTo: () => undefined, page: () => 0, count: 0, primary: null };
  }

  host.toggleClass("is-animated", opts.animated);
  host.toggleClass("is-manual", opts.manual);

  const entries: WhatsNewItem[] = current.items.length ? current.items : [fallbackItem(current)];
  // A page earns its place by having something to show. Changes without a
  // picture stay on the cover as a short list, so nobody clicks through a
  // slideshow of text.
  // A page earns its place by having something to show: a picture, or a mark
  // that names the thing the change is about.
  const shown = entries.filter((item) => Boolean(item.shot || item.mark));
  const rest = entries.filter((item) => !item.shot && !item.mark);
  const tail = current.release.minor ?? [];
  const count = shown.length + 1 + (tail.length ? 1 : 0);
  let index = 0;

  const stage = host.createDiv({ cls: "tj-wn-stage" });
  // The intro's agenda needs the page list, which is built after it; the ref is
  // filled once the pages exist and the rows read it on click.
  const navRef = { goTo: (_: number): void => undefined };
  const pages: HTMLElement[] = [renderIntro(stage, view, current, shown, opts, navRef)];
  for (const item of shown) pages.push(renderItem(stage, item, opts, current.release.version));
  if (tail.length) pages.push(renderRest(stage, tail, current.release.version));

  const foot = host.createDiv({ cls: "tj-wn-foot" });
  const dots = foot.createDiv({ cls: "tj-wn-dots", attr: { role: "tablist", "aria-label": "Pages" } });
  const dotButtons: HTMLButtonElement[] = [];
  for (let i = 0; i < count; i++) {
    const dot = dots.createEl("button", {
      cls: "tj-wn-dot-btn",
      attr: { type: "button", role: "tab", "aria-label": `Page ${i + 1} of ${count}` },
    });
    dot.addEventListener("click", () => goTo(i));
    dotButtons.push(dot);
  }

  const nav = foot.createDiv({ cls: "tj-wn-nav" });
  const back = nav.createEl("button", { cls: "tj-wn-back", attr: { type: "button" }, text: "Back" });
  back.addEventListener("click", () => goTo(index - 1));
  const primary = nav.createEl("button", { cls: "tj-wn-primary mod-cta", attr: { type: "button" } });
  const primaryLabel = primary.createSpan({ cls: "tj-wn-primary-label" });
  primary.addEventListener("click", () => (index === count - 1 ? opts.onClose() : goTo(index + 1)));

  function goTo(next: number): void {
    const target = Math.max(0, Math.min(count - 1, next));
    const backwards = target < index;
    index = target;
    pages.forEach((page, i) => {
      const active = i === target;
      page.toggleClass("is-active", active);
      page.toggleClass("is-back", active && backwards);
      if (active) page.removeAttribute("hidden");
      else page.setAttribute("hidden", "true");
      page.setAttribute("aria-hidden", active ? "false" : "true");
    });
    dotButtons.forEach((dot, i) => {
      dot.toggleClass("is-current", i === target);
      dot.setAttribute("aria-selected", i === target ? "true" : "false");
    });
    const last = target === count - 1;
    primaryLabel.setText(last ? "Got it" : "Next");
    back.toggleClass("is-hidden", target === 0);
    const heading = pages[target]?.querySelector?.("h2, h3") as HTMLElement | null;
    if (heading && typeof heading.focus === "function") {
      heading.setAttribute("tabindex", "-1");
      heading.focus({ preventScroll: true });
    }
  }

  navRef.goTo = goTo;
  goTo(0);
  return { go: (delta) => goTo(index + delta), goTo, page: () => index, count, primary };
}

/**
 * The closing page: everything else the update touched, one plain line each.
 * It exists so the whole release is named without giving a minor fix a slide.
 */
function renderRest(stage: HTMLElement, lines: string[], version: string): HTMLElement {
  const page = stage.createDiv({ cls: "tj-wn-page tj-wn-rest" });
  const head = page.createDiv({ cls: "tj-wn-rest-head" });
  head.createEl("h3", { cls: "tj-wn-rest-title", text: `The rest of ${version}` });
  head.createDiv({
    cls: "tj-wn-rest-sub",
    text: "Smaller fixes and touches, none of them something you have to do.",
  });
  const list = page.createDiv({ cls: "tj-wn-rest-list" });
  for (const line of lines) {
    const row = list.createDiv({ cls: "tj-wn-rest-row" });
    row.createSpan({ cls: "tj-wn-dot", attr: { "aria-hidden": "true" } });
    row.createSpan({ cls: "tj-wn-rest-text", text: line });
  }
  return page;
}

/** "2026-12-06" reads as "6 December 2026"; anything else is left alone. */
function readableDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? "");
  if (!m) return iso ?? "";
  const months = ["January","February","March","April","May","June","July","August","September","October","November","December"];
  const month = months[Number(m[2]) - 1];
  if (!month) return iso;
  return `${Number(m[3])} ${month} ${m[1]}`;
}

/** A picture on the cover, at a size where the change is actually visible. */
async function renderCoverShot(host: HTMLElement, shot: WhatsNewScreenshot, opts: WhatsNewRenderOptions): Promise<void> {
  const darkTheme =
    typeof document !== "undefined" && Boolean(document.body?.classList?.contains("theme-dark"));
  const wanted = darkTheme && shot.dark ? shot.dark : shot.file;
  let src = "";
  try {
    src = (await opts.resolveScreenshot(wanted)) ?? "";
  } catch {
    src = "";
  }
  if (!src) {
    host.remove();
    return;
  }
  const figure = host.createEl("figure", { cls: shot.logo ? "tj-wn-cover-shot is-logo" : "tj-wn-cover-shot" });
  const image = figure.createEl("img", { attr: { src, alt: shot.alt } });
  image.setAttribute("draggable", "false");
  image.addEventListener("error", () => figure.remove());
  if (shot.caption) figure.createEl("figcaption", { cls: "tj-wn-cover-cap", text: shot.caption });
}

/** A brand mark: tiny, themed, and silent when the file is missing. */
async function renderMark(host: HTMLElement, shot: WhatsNewScreenshot, opts: WhatsNewRenderOptions): Promise<void> {
  const darkTheme =
    typeof document !== "undefined" && Boolean(document.body?.classList?.contains("theme-dark"));
  const wanted = darkTheme && shot.dark ? shot.dark : shot.file;
  let src = "";
  try {
    src = (await opts.resolveScreenshot(wanted)) ?? "";
  } catch {
    src = "";
  }
  if (!src) {
    host.remove();
    return;
  }
  const image = host.createEl("img", { attr: { src, alt: shot.alt } });
  image.setAttribute("draggable", "false");
  image.addEventListener("error", () => host.remove());
}

/** A release with no items still gets an intro page rather than an empty dialog. */
function fallbackItem(entry: WhatsNewEntryView): WhatsNewItem {
  return { group: "improved", text: entry.release.headline };
}

/* ------------------------------------------------------------------ intro */

function renderIntro(
  stage: HTMLElement,
  view: WhatsNewView,
  current: WhatsNewEntryView,
  points: WhatsNewItem[],
  opts: WhatsNewRenderOptions,
  nav: { goTo: (index: number) => void }
): HTMLElement {
  const page = stage.createDiv({ cls: "tj-wn-page tj-wn-intro" });
  // Two columns: the words on the left, the real pictures on the right. The
  // pictures are what make a cover worth looking at, and they prove the claim.
  const grid = page.createDiv({ cls: "tj-wn-intro-grid" });
  const left = grid.createDiv({ cls: "tj-wn-intro-left" });

  const hero = left.createDiv({ cls: "tj-wn-hero" });
  const eyebrow = hero.createDiv({ cls: "tj-wn-eyebrow" });
  eyebrow.createSpan({ cls: "tj-wn-eyebrow-mark", attr: { "aria-hidden": "true" } });
  eyebrow.createSpan({ text: "Tradebook" });
  hero.createEl("h2", { cls: "tj-wn-title", text: `Tradebook ${current.release.version}` });
  const meta = [readableDate(current.release.date ?? ""), opts.manual ? "opened from Settings" : "installed just now"]
    .filter(Boolean)
    .join(" · ");
  if (meta) hero.createDiv({ cls: "tj-wn-meta", text: meta });

  const introBody = left.createDiv({ cls: "tj-wn-intro-body" });
  introBody.createEl("p", {
    cls: "tj-wn-headline",
    text: current.release.intro ?? current.release.headline,
  });

  if (points.length) {
    const inThis = introBody.createDiv({ cls: "tj-wn-points" });
    inThis.createDiv({ cls: "tj-wn-points-label", text: "In this update" });
    const rows = inThis.createDiv({ cls: "tj-wn-points-rows" });
    points.forEach((item, i) => {
      const row = rows.createEl("button", {
        cls: `tj-wn-points-row ${GROUP_CLASS[item.group] ?? ""}`.trim(),
        attr: { type: "button" },
      });
      row.createSpan({ cls: "tj-wn-dot", attr: { "aria-hidden": "true" } });
      const body = row.createSpan({ cls: "tj-wn-points-body" });
      body.createSpan({ cls: "tj-wn-points-text", text: item.text });
      row.createSpan({ cls: "tj-wn-points-go", text: "›" });
      row.addEventListener("click", () => nav.goTo(i + 1));
    });
  }

  const shots = points
    .map((item) => item.shot)
    .filter((shot): shot is WhatsNewScreenshot => Boolean(shot))
    // Screenshots first: a logo is a label, not evidence of a change.
    .sort((a, b) => Number(Boolean(a.logo)) - Number(Boolean(b.logo)));
  if (shots.length) {
    const gallery = grid.createDiv({ cls: `tj-wn-cover-gallery is-${Math.min(shots.length, 2)}` });
    for (const shot of shots.slice(0, 2)) void renderCoverShot(gallery, shot, opts);
  } else {
    page.addClass("is-single");
  }

  if (view.previous.length) {
    const older = introBody.createEl("details", { cls: "tj-wn-previous" });
    older.createEl("summary", {
      text: view.previous.length === 1 ? "Previous version" : `Previous versions (${view.previous.length})`,
    });
    const list = older.createDiv({ cls: "tj-wn-previous-list" });
    for (const entry of view.previous) {
      const block = list.createDiv({ cls: "tj-wn-previous-entry" });
      const label = block.createDiv({ cls: "tj-wn-previous-ver" });
      label.createSpan({ text: entry.release.version });
      if (entry.release.date) label.createSpan({ cls: "tj-wn-previous-date", text: entry.release.date });
      block.createEl("p", { cls: "tj-wn-previous-headline", text: entry.release.headline });
      for (const item of entry.items) {
        const row = block.createDiv({ cls: "tj-wn-previous-item" });
        row.createSpan({ cls: "tj-wn-item-mark", attr: { "aria-hidden": "true" } });
        row.createSpan({ text: item.text });
      }
    }
  }

  if (current.release.preserved === true) {
    const kept = introBody.createEl("p", { cls: "tj-wn-preserved" });
    kept.createSpan({ cls: "tj-wn-preserved-mark", attr: { "aria-hidden": "true" }, text: "✓" });
    kept.createSpan({ text: "Your notes and screenshots were preserved." });
  }

  if (view.truncated) {
    introBody.createEl("p", {
      cls: "tj-wn-truncated",
      text: "Older notes were trimmed to keep this short. The full history is in the changelog.",
    });
  }
  return page;
}

/* ------------------------------------------------------------------- item */

function renderItem(
  stage: HTMLElement,
  item: WhatsNewItem,
  opts: WhatsNewRenderOptions,
  version: string
): HTMLElement {
  const wide = item.shot?.wide === true;
  const page = stage.createDiv({
    cls: `tj-wn-page tj-wn-item-page ${GROUP_CLASS[item.group] ?? ""}${wide ? " is-wide" : ""}`.trim(),
  });
  const left = page.createDiv({ cls: "tj-wn-item-copy" });
  const tag = left.createDiv({ cls: "tj-wn-group-head" });
  tag.createSpan({ cls: "tj-wn-dot", attr: { "aria-hidden": "true" } });
  tag.createEl("h3", { cls: "tj-wn-group-title", text: GROUP_LABEL[item.group] ?? "Changed" });
  if (item.mark) {
    const mark = tag.createSpan({ cls: "tj-wn-mark", attr: { title: item.mark.alt } });
    void renderMark(mark, item.mark, opts);
  }
  tag.createSpan({ cls: "tj-wn-item-ver", text: `v${version}` });

  left.createEl("p", { cls: "tj-wn-item-text", text: item.text });

  if (item.how) {
    const how = left.createDiv({ cls: "tj-wn-how" });
    how.createDiv({ cls: "tj-wn-how-label", text: "How" });
    how.createEl("p", { cls: "tj-wn-how-text", text: item.how });
  }

  if (item.mark && !item.shot) page.addClass("is-marked");
  if (item.shot) {
    const frame = page.createDiv({ cls: "tj-wn-figure" });
    const figure = frame.createEl("figure", { cls: item.shot.logo ? "tj-wn-shot is-logo" : "tj-wn-shot" });
    void renderScreenshot(figure, item.shot, opts);
  } else {
    page.addClass("is-text-only");
  }
  return page;
}

/**
 * An image is shown only when there is one: the build embeds it, a dev checkout
 * may have it on disk, and a file that is not there renders nothing — never a
 * broken icon, never a remote URL. The dark capture is used in the dark theme
 * when the release ships one.
 */
async function renderScreenshot(
  figure: HTMLElement,
  shot: WhatsNewScreenshot,
  opts: WhatsNewRenderOptions
): Promise<void> {
  const darkTheme =
    typeof document !== "undefined" && Boolean(document.body?.classList?.contains("theme-dark"));
  const wanted = darkTheme && shot.dark ? shot.dark : shot.file;
  let src = "";
  try {
    src = (await opts.resolveScreenshot(wanted)) ?? "";
  } catch {
    src = "";
  }
  if (!src) {
    figure.remove();
    return;
  }
  const image = figure.createEl("img", { attr: { src, alt: shot.alt } });
  image.addEventListener("error", () => figure.remove());
  figure.createEl("figcaption", { text: shot.alt });
}
