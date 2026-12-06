/**
 * S3 — every body-mounted modal gets the Light text ramp.
 *
 * The Light palette is remapped inside `.tj-app`, and the modals mount on
 * `document.body`, outside it. The wizard, account settings and the import modal
 * were each fixed by name; the trade modal and the confirm dialogs were not, so a
 * white panel carried the dark palette's greys — 2.2:1 for secondary text and
 * 3.2:1 for the quietest tier, both under the 4.5:1 floor.
 *
 * These checks read the stylesheet: the defect is pure CSS and the CI image has
 * no browser for computed styles.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, "");

/** The declaration block of every rule whose selector list matches `pattern`. */
function blocks(pattern) {
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
  return rules.filter((m) => pattern.test(m[1])).map((m) => ({ selector: m[1].trim(), body: m[2] }));
}

const lightModalRule = blocks(/body\.theme-light[\s\S]*\.tj-modal-overlay[\s\S]*\.tj-modal/).find((r) =>
  /--tj-fg-2:\s*var\(--text-muted\)/.test(r.body)
);

test("a Light rule remaps the text ramp for every body-mounted modal, not just named ones", () => {
  assert.ok(lightModalRule, "no Light rule remaps --tj-fg-2 for body-mounted modals");
  const selector = lightModalRule.selector.replace(/\s+/g, " ");
  // The generic branch: any .tj-modal inside an overlay, with no class required.
  assert.match(
    selector,
    /body\.theme-light > \.tj-modal-overlay > \.tj-modal:not\(\[style\*="--tj-bg:"\]\)/,
    "the rule must cover any modal, so a new one cannot miss the ramp"
  );
});

test("the trade modal is covered by that rule, since it sets no background of its own", () => {
  // .tj-trade-modal declares no `--tj-bg`, so the :not() guard lets the ramp in.
  const own = blocks(/\.tj-modal\.tj-trade-modal\s*(,|$)/);
  assert.ok(own.length > 0, "the trade modal rule should exist");
  for (const rule of own) {
    assert.doesNotMatch(rule.body, /--tj-bg:/, "the trade modal must inherit the panel background");
  }
});

test("a modal that sets its own --tj-bg keeps it", () => {
  const selector = lightModalRule.selector.replace(/\s+/g, " ");
  assert.match(selector, /:not\(\[style\*="--tj-bg:"\]\)/);
});

test("the remapped grays clear the 4.5:1 floor on a white panel", () => {
  // Obsidian's light theme: --text-muted #666, --text-normal #2e3338. The dark
  // palette values these replace (#a8aeb4/#8a9099) measure 2.2:1 and 3.2:1.
  const luminance = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
    const channel = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
  };
  const contrast = (a, b) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };
  assert.ok(contrast("#666666", "#ffffff") >= 4.5, "text-muted on white must pass");
  assert.ok(contrast("#a8aeb4", "#ffffff") < 4.5, "the dark palette's secondary grey must fail — that is the bug");
});
