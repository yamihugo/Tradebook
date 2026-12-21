import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chromiumAvailable } from "./support/chromium.mjs";
import { mkdtemp, readFile, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { build } from "esbuild";
import WebSocket from "ws";

/**
 * The footer strip, measured.
 *
 * Two content extremes and two viewport heights: one page in the list, and
 * every page plus 24 pinned accounts in a list taller than the rail. The strip
 * must stay pinned to the bottom, the list's own box must stop above it, and
 * the last page must be reachable by scroll with no part of it hidden behind
 * the strip. The same pass reads the privacy button's icon colour against the
 * sidebar background in both themes, and presses Enter and Space on the real
 * button through CDP.
 */

const root = path.resolve(import.meta.dirname, "..");
const chromium = process.env.CHROMIUM_BIN || "chromium";
const available = chromiumAvailable();

const HOST_CSS = `:root {
  --background-primary:#191919; --background-secondary:#242424;
  --background-modifier-border:#444; --background-modifier-hover:#2e2e2e;
  --text-normal:#ddd; --text-muted:#aaa; --text-faint:#777;
  --input-height:30px; --interactive-accent:#8261d6; --color-green-bright:#34d17a;
  --size-4-3:12px; --size-4-8:32px; --safe-area-inset-bottom:0px; --header-height:40px;
}
* { box-sizing: border-box; }
html, body { margin: 0; height: 100%; }
body { background: var(--background-primary); color: var(--text-normal); font-family: sans-serif; }
button { height: var(--input-height); font: inherit; color: inherit; }
#stage { width: 260px; height: 480px; }
body.theme-light {
  --background-primary:#ffffff; --background-secondary:#f1f1ef;
  --background-modifier-border:#d6d6d2; --background-modifier-hover:#e8e8e4;
  --text-normal:#202020; --text-muted:#595959; --text-faint:#777;
}
/* The host shell, quoted from Obsidian 1.9's own app.css. A view's contentEl is
   the '.view-content' inside '.workspace-leaf-content', and the host pads that
   element 12px at the sides and 32px at the foot (the safe-area slot). That
   padding is what put a dead band under the rail's footer, so the probe renders
   inside it rather than in a bare div. */
.workspace-split { display: flex; width: 100%; height: 100%; }
.workspace-leaf-content {
  width: 100%; height: 100%; overflow: hidden; position: relative;
  display: flex; flex-direction: column;
}
.workspace-split.mod-primary-split .view-content { height: 100%; overflow: auto; }
.workspace-leaf-content .view-content {
  padding: var(--size-4-3) var(--size-4-3) var(--size-4-8);
  padding-bottom: max(var(--safe-area-inset-bottom), var(--size-4-8));
  overflow: auto;
}
/* The host's own status bar, with the divider Obsidian draws above it. The rail
   sits above this element in the real app; the probe paints one so the test can
   check the plugin left the host's line alone. Fixed, so it never moves the
   stage the geometry is measured in. */
.status-bar {
  position: fixed; left: 0; right: 0; bottom: 0; height: 22px;
  border-top: 1px solid var(--background-modifier-border);
}
`;

const luminance = (rgb) => {
  const channel = (value) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2]);
};
const parseRgb = (value) => {
  // Chromium serialises `color-mix()` results as `color(srgb r g b)` with
  // 0–1 channels, and plain colours as `rgb(r, g, b)`.
  const srgb = /color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/.exec(value || "");
  if (srgb) return [1, 2, 3].map((i) => Math.round(Number(srgb[i]) * 255));
  const match = /rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)/.exec(value || "");
  assert.ok(match, `expected an rgb colour, got ${JSON.stringify(value)}`);
  return [Number(match[1]), Number(match[2]), Number(match[3])];
};
const alpha = (value) => {
  const mixed = /color\(srgb\s+[\d.]+\s+[\d.]+\s+[\d.]+\s*\/\s*([\d.]+)\)/.exec(value || "");
  if (mixed) return Number(mixed[1]);
  const match = /rgba\([\d.]+,\s*[\d.]+,\s*[\d.]+,\s*([\d.]+)\)/.exec(value || "");
  return match ? Number(match[1]) : value === "transparent" ? 0 : 1;
};
const ratioOf = (foregroundRgb, backgroundRgb) => {
  const [a, b] = [luminance(foregroundRgb), luminance(backgroundRgb)].sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
};

/** What the eye actually meets: the glyph colour at `alpha` over the sidebar. */
const paintedContrast = (colour, background, alphaValue) => {
  const [fg, bg] = [parseRgb(colour), parseRgb(background)];
  return ratioOf(fg.map((channel, i) => alphaValue * channel + (1 - alphaValue) * bg[i]), bg);
};

/** The resting alpha this ticket settles on: faint, but never under 3:1. */
const REST_OPACITY = 0.7;

test(
  "the sidebar footer stays below the list, the list stays reachable, and the toggle reads in both themes",
  { timeout: 180000, skip: available ? false : "Chromium required" },
  async () => {
    const dir = process.env.SIDEBAR_FOOTER_ARTIFACTS || (await mkdtemp(path.join(tmpdir(), "sidebar-footer-")));
    await mkdir(dir, { recursive: true });
    const profile = await mkdtemp(path.join(tmpdir(), "sidebar-footer-profile-"));
    const bundle = await build({
      entryPoints: [path.join(root, "tests/support/sidebar-footer-browser.ts")],
      bundle: true, format: "iife", write: false, platform: "browser",
      loader: { ".png": "dataurl" },
      plugins: [{
        name: "synthetic-host-only",
        setup(b) {
          b.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "host" }));
          b.onLoad({ filter: /.*/, namespace: "host" }, () => ({
            contents: `
              export class ItemView { constructor(leaf) { this.leaf=leaf; this.app=leaf.app; this.contentEl=leaf.contentEl; } }
              export class Modal {} export class Plugin {} export class PluginSettingTab {}
              export class TFile {} export class TFolder {} export class Component {} export class MarkdownRenderChild {}
              export class Setting {} export class Menu {} export class SuggestModal {} export class FuzzySuggestModal {}
              export class Notice { constructor(message) { (window.testNotices ||= []).push(message); } }
              export const setIcon = (el, name) => {
                el.dataset.icon = name;
                el.replaceChildren();
                const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
                svg.setAttribute("viewBox", "0 0 24 24");
                svg.setAttribute("fill", "none");
                svg.setAttribute("stroke", "currentColor");
                svg.setAttribute("stroke-width", "2");
                svg.setAttribute("aria-hidden", "true");
                svg.innerHTML = '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8S1 12 1 12z"/>';
                el.append(svg);
              };
              export const normalizePath = value => value;
              export const moment = () => {};
              export const debounce = fn => fn;
              export const MarkdownRenderer = {};
              export const requestUrl = () => { throw new Error('Network forbidden'); };
              export const Platform = { isDesktop: true, isMobile: false };
            `,
          }));
        },
      }],
    });

    const child = spawn(chromium, [
      "--headless=new", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage",
      "--no-first-run", "--no-default-browser-check", "--disable-background-networking",
      "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank",
    ], { stdio: "ignore" });

    let socket;
    const pending = new Map();
    let id = 0;
    try {
      let port;
      for (let i = 0; i < 100; i++) {
        try {
          port = (await readFile(path.join(profile, "DevToolsActivePort"), "utf8")).split("\n")[0];
          break;
        } catch {
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
      }
      assert.ok(port, "Headless Chromium did not start");
      const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      socket = new WebSocket(targets.find((t) => t.type === "page").webSocketDebuggerUrl);
      await new Promise((resolve, reject) => {
        socket.once("open", resolve);
        socket.once("error", reject);
      });
      socket.on("message", (raw) => {
        const res = JSON.parse(String(raw));
        if (!pending.has(res.id)) return;
        const { resolve, reject } = pending.get(res.id);
        pending.delete(res.id);
        if (res.error) reject(new Error(JSON.stringify(res.error)));
        else resolve(res.result);
      });
      const cdp = (method, params = {}) =>
        new Promise((resolve, reject) => {
          const next = ++id;
          pending.set(next, { resolve, reject });
          socket.send(JSON.stringify({ id: next, method, params }));
        });
      const evaluate = async (expression) => {
        const response = await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
        if (response.exceptionDetails) {
          throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
        }
        return response.result.value;
      };
      const waitFor = async (expression, label) => {
        for (let i = 0; i < 100; i++) {
          if (await evaluate(expression)) return;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        assert.fail(`timed out waiting for ${label}`);
      };
      const press = async (key, code, windowsVirtualKeyCode, text) => {
        await cdp("Input.dispatchKeyEvent", {
          type: "rawKeyDown", key, code, windowsVirtualKeyCode, nativeVirtualKeyCode: windowsVirtualKeyCode,
        });
        await cdp("Input.dispatchKeyEvent", {
          type: "char", key, code, text, unmodifiedText: text,
        });
        await cdp("Input.dispatchKeyEvent", {
          type: "keyUp", key, code, windowsVirtualKeyCode, nativeVirtualKeyCode: windowsVirtualKeyCode,
        });
      };

      const css = await readFile(path.join(root, "styles.css"), "utf8");
      // A window tall enough for the 480px stage: the default headless window
      // is only ~380px of viewport, so the rail's foot would be off-screen and
      // the pointer could never reach the button.
      await cdp("Emulation.setDeviceMetricsOverride", { width: 900, height: 900, deviceScaleFactor: 1, mobile: false });
      await evaluate(`document.head.appendChild(Object.assign(document.createElement('style'),{textContent:${JSON.stringify(HOST_CSS + "\n" + css)}}));`);
      await evaluate(`document.body.innerHTML = '<div class="status-bar"></div><div id="stage"></div>';`);
      await evaluate(bundle.outputFiles[0].text);

      const report = [];
      const failures = [];
      const scenarios = [
        { name: "few", height: 480 },
        { name: "few", height: 260 },
        { name: "all", height: 480 },
        { name: "all", height: 260 },
      ];

      for (const theme of ["dark", "light"]) {
        await evaluate(`document.body.className = ${JSON.stringify(theme === "dark" ? "theme-dark" : "theme-light")};`);
        for (const scenario of scenarios) {
          for (const privacyMode of [false, true]) {
            const where = `${theme} ${scenario.name} ${scenario.height}px privacy ${privacyMode ? "on" : "off"}`;
            await evaluate(`sidebarProbe.mount(${JSON.stringify(scenario.name)}, ${privacyMode}, ${scenario.height})`);
            const m = await evaluate(`sidebarProbe.measure(${JSON.stringify(scenario.name)})`);
            report.push({ theme, ...m, height: scenario.height });

            const expectIcon = privacyMode ? "eye-off" : "eye";
            const expectLabel = `Privacy mode: ${privacyMode ? "on" : "off"}`;
            if (m.icon !== expectIcon) failures.push(`${where}: icon is ${JSON.stringify(m.icon)}, expected ${expectIcon}`);
            if (m.label !== expectLabel) failures.push(`${where}: aria-label is ${JSON.stringify(m.label)}`);
            if (m.pressed !== String(privacyMode)) failures.push(`${where}: aria-pressed is ${JSON.stringify(m.pressed)}`);
            if (m.on !== privacyMode) failures.push(`${where}: is-on is ${m.on}`);
            if (m.button.tag !== "BUTTON") failures.push(`${where}: the control is a ${m.button.tag}`);
            if (m.button.type !== "button") failures.push(`${where}: type is ${JSON.stringify(m.button.type)}`);
            if (m.footerChildren !== 1) failures.push(`${where}: footer holds ${m.footerChildren} children`);

            // Flush to the bottom. The strip's bottom edge is the rail's bottom
            // edge, which is the pane's: no dead band, with one page or with
            // every page, in either theme, at either height.
            const gapToPane = m.pane.bottom - m.footer.bottom;
            if (gapToPane > 1) {
              failures.push(
                `${where}: the strip ends ${gapToPane.toFixed(2)}px above the rail's foot ` +
                `(strip ${m.footer.bottom}, pane ${m.pane.bottom})`
              );
            }
            if (Math.abs(m.root.bottom - m.pane.bottom) > 0.5) {
              failures.push(`${where}: the rail ends at ${m.root.bottom}, the pane at ${m.pane.bottom}`);
            }
            if (m.root.paddingBottom !== "0px") {
              failures.push(`${where}: the rail still carries ${m.root.paddingBottom} of host bottom padding`);
            }
            if (m.root.overflowY !== "hidden") {
              failures.push(`${where}: the rail is scrollable (overflow-y ${m.root.overflowY})`);
            }
            if (Math.abs(m.body.bottom - m.footer.top) > 0.5) {
              failures.push(`${where}: body bottom ${m.body.bottom} vs strip top ${m.footer.top}`);
            }
            if (m.list.bottom > m.footer.top + 0.5) {
              failures.push(`${where}: the list box (${m.list.bottom}) runs under the strip (${m.footer.top})`);
            }
            if (Math.abs(m.list.clientHeight - Math.round(m.list.height)) > 1) {
              failures.push(`${where}: client height ${m.list.clientHeight} vs box ${m.list.height}`);
            }
            // A thin row, the same 28px it was before the rule went: 4px of air,
            // the 20px button, 4px of air. The strip is only a carrier for the
            // control, and the height did not move when the rule did.
            if (Math.abs(m.footer.height - 28) > 1) {
              failures.push(`${where}: strip height ${m.footer.height}, expected 28px (4 + 20 + 4, no rule)`);
            }
            // Invisible as a container: no border, no fill, no shadow, no ring.
            if (m.footer.borderWidth !== "0px 0px 0px 0px" || m.footer.borderStyle !== "none") {
              failures.push(`${where}: the strip draws a ${m.footer.borderWidth} ${m.footer.borderStyle} border`);
            }
            if (alpha(m.footer.backgroundColor) !== 0) {
              failures.push(`${where}: the strip paints ${m.footer.backgroundColor}`);
            }
            if (m.footer.boxShadow !== "none") {
              failures.push(`${where}: the strip paints a box-shadow`);
            }
            if (m.footer.outlineStyle !== "none") {
              failures.push(`${where}: the strip draws a ${m.footer.outlineStyle} outline`);
            }
            // Small: a 20px button, a 14px glyph, a 6px corner.
            if (Math.abs(m.button.width - 20) > 0.5 || Math.abs(m.button.height - 20) > 0.5) {
              failures.push(`${where}: button is ${m.button.width}x${m.button.height}, expected 20x20`);
            }
            if (m.button.radius !== "6px") {
              failures.push(`${where}: corner radius ${m.button.radius}, expected 6px`);
            }
            if (!m.icon_box || Math.abs(m.icon_box.width - 14) > 0.5 || Math.abs(m.icon_box.height - 14) > 0.5) {
              failures.push(`${where}: glyph is ${m.icon_box ? `${m.icon_box.width}x${m.icon_box.height}` : "missing"}, expected 14x14`);
            }
            if (m.button.top < m.footer.top - 0.5 || m.button.bottom > m.footer.bottom + 0.5) {
              failures.push(`${where}: the button sits outside the strip`);
            }
            // Soft: no filled box and no frame in either state. The ring is for
            // :focus-visible only, and it must have room inside the rail.
            if (alpha(m.button.background) !== 0) {
              failures.push(`${where}: the button paints ${m.button.background}`);
            }
            if (m.button.borderWidth !== "0px 0px 0px 0px") {
              failures.push(`${where}: the button draws a ${m.button.borderWidth} border`);
            }
            if (m.button.outlineStyle !== "none") {
              failures.push(`${where}: the button draws a ${m.button.outlineStyle} outline at rest`);
            }
            if (m.button.boxShadow !== "none") {
              failures.push(`${where}: the button paints a box-shadow`);
            }
            // Faint at rest: the control is painted through an alpha, so the
            // contrast below composites the glyph towards the sidebar instead
            // of trusting the colour the rule declares.
            const restOpacity = Number(m.button.opacity);
            if (Math.abs(restOpacity - REST_OPACITY) > 0.001) {
              failures.push(`${where}: the button rests at opacity ${m.button.opacity}, expected ${REST_OPACITY}`);
            }
            if (restOpacity >= 1) {
              failures.push(`${where}: the button is not faded at rest (opacity ${m.button.opacity})`);
            }
            if (m.pane.bottom - m.button.bottom < 3 || m.pane.right - m.button.right < 3) {
              failures.push(`${where}: the focus ring would be clipped at the rail's edge`);
            }
            // 20px is under the 24x24 floor, so it stands only on WCAG 2.5.8's
            // spacing exception (docs/UI-CONVENTIONS §2.2): the 24px circle
            // centred on the target must fit without reaching another target.
            // Here it must stay inside the strip and clear of the page list.
            const cx = m.button.left + m.button.width / 2;
            const cy = m.button.top + m.button.height / 2;
            if (cy - 12 < m.footer.top - 0.5) {
              failures.push(`${where}: a 24px circle on the button (${cy - 12}) reaches into the page list (strip top ${m.footer.top})`);
            }
            if (cy + 12 > m.pane.bottom + 0.5 || cx + 12 > m.pane.right + 0.5 || cx - 12 < m.pane.left - 0.5) {
              failures.push(`${where}: a 24px circle on the button runs outside the rail (${cx}, ${cy})`);
            }

            if (scenario.name === "few" && scenario.height === 480) {
              if (m.list.scrollHeight > m.list.clientHeight + 1) {
                failures.push(`${where}: one page should not scroll (${m.list.scrollHeight} > ${m.list.clientHeight})`);
              }
            } else if (scenario.name === "all") {
              if (m.list.scrollHeight <= m.list.clientHeight) {
                failures.push(`${where}: the full list should scroll (${m.list.scrollHeight} <= ${m.list.clientHeight})`);
              }
              // Before scrolling the last page is below the fold; at the end of
              // the list it is fully inside the list box, above the strip.
              if (m.lastBefore.bottom <= m.list.bottom) {
                failures.push(`${where}: the last page was already visible, so the overflow case is not exercised`);
              }
              if (m.lastAtEnd.bottom > m.list.bottom + 0.5) {
                failures.push(`${where}: the last page (${m.lastAtEnd.bottom}) ends under the strip (${m.list.bottom})`);
              }
              if (m.lastAtEnd.top < m.list.top - 0.5) {
                failures.push(`${where}: the last page starts above the list (${m.lastAtEnd.top} < ${m.list.top})`);
              }
            }
            if (m.items < 1) failures.push(`${where}: no nav rows rendered`);

            const ratio = paintedContrast(m.button.color, m.sidebarBackground, restOpacity);
            if (ratio < 3) {
              failures.push(
                `${where}: icon ${m.button.color} at opacity ${restOpacity} on ${m.sidebarBackground} is ${ratio.toFixed(2)}:1, under the 3:1 UI floor`
              );
            }
            report[report.length - 1].opacity = restOpacity;
            report[report.length - 1].contrast = Number(ratio.toFixed(2));
          }
        }
      }

      // At rest the on state must read a little stronger than off — same alpha,
      // one colour step — or a trader who looks for the eye cannot tell it is on.
      const resting = new Map(report.map((r) => [`${r.theme}-${r.privacyMode ? "on" : "off"}`, r.contrast]));
      for (const theme of ["dark", "light"]) {
        const off = resting.get(`${theme}-off`);
        const on = resting.get(`${theme}-on`);
        if (!(on >= 3 && off >= 3)) failures.push(`${theme}: a resting state is under the UI floor (off ${off}:1, on ${on}:1)`);
        if (!(on > off)) failures.push(`${theme}: the on state (${on}:1) is not stronger than off (${off}:1) at rest`);
      }

      // The line that went is ours. The host status bar's divider is not, so it
      // must still be painted after the rail has restyled its own foot.
      for (const theme of ["dark", "light"]) {
        await evaluate(`document.body.className = ${JSON.stringify(theme === "dark" ? "theme-dark" : "theme-light")};`);
        const bar = await evaluate(`(() => {
          const cs = getComputedStyle(document.querySelector(".status-bar"));
          return { width: cs.borderTopWidth, style: cs.borderTopStyle };
        })()`);
        if (bar.width !== "1px" || bar.style !== "solid") {
          failures.push(`${theme}: the host's status bar lost its divider (${bar.width} ${bar.style})`);
        }
      }

      // Hover: the colour lifts and the glyph returns to full strength, and
      // nothing else appears. Headless Chrome does not track a synthetic
      // pointer's hover, so the pseudo-class is forced on the real button
      // through the protocol; the computed style below is the style the browser
      // would paint. Both themes and both states: a faded resting glyph is only
      // honest if the pointer brings it back.
      await cdp("DOM.enable");
      await cdp("CSS.enable");
      const privacyNodeId = async () => {
        const { root: doc } = await cdp("DOM.getDocument", { depth: 1 });
        const { nodeId } = await cdp("DOM.querySelector", { nodeId: doc.nodeId, selector: ".tj-nav-privacy" });
        assert.ok(nodeId, "the privacy button is in the document tree");
        return nodeId;
      };
      const hovered = [];
      for (const theme of ["dark", "light"]) {
        await evaluate(`document.body.className = ${JSON.stringify(theme === "dark" ? "theme-dark" : "theme-light")};`);
        for (const privacyMode of [false, true]) {
          await evaluate(`sidebarProbe.mount("few", ${privacyMode}, 480)`);
          const resting = await evaluate(`sidebarProbe.measure("few")`);
          const nodeId = await privacyNodeId();
          await cdp("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: ["hover"] });
          await new Promise((resolve) => setTimeout(resolve, 250));
          const under = await evaluate(`sidebarProbe.measure("few")`);
          await cdp("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: [] });
          const where = `${theme} hover, privacy ${privacyMode ? "on" : "off"}`;
          const restRatio = paintedContrast(resting.button.color, resting.sidebarBackground, Number(resting.button.opacity));
          const ratio = paintedContrast(under.button.color, under.sidebarBackground, Number(under.button.opacity));
          hovered.push({ theme, privacyMode, resting: resting.button, under: under.button, ratio: Number(ratio.toFixed(2)) });
          if (alpha(under.button.background) !== 0) failures.push(`${where}: the button paints ${under.button.background}`);
          if (under.button.borderWidth !== "0px 0px 0px 0px") failures.push(`${where}: the button draws a ${under.button.borderWidth} border`);
          if (under.button.outlineStyle !== "none") failures.push(`${where}: the button draws an outline on hover`);
          if (under.button.opacity !== "1") failures.push(`${where}: the glyph stays at opacity ${under.button.opacity}`);
          if (under.button.color === resting.button.color) failures.push(`${where}: the colour did not move at all`);
          // Dark lifts the glyph towards white and Light pulls it towards ink,
          // so the invariant that holds in both is contrast, asserted below.
          // Readable, not merely present: hover clears the 4.5:1 text floor and
          // lifts well clear of the resting number it came from.
          if (ratio < 4.5) failures.push(`${where}: ${under.button.color} is ${ratio.toFixed(2)}:1, not clearly readable`);
          if (!(ratio > restRatio)) failures.push(`${where}: hover (${ratio.toFixed(2)}:1) is no stronger than rest (${restRatio.toFixed(2)}:1)`);
        }
      }

      // Keyboard focus keeps a visible ring and full contrast: the faded state
      // is never the last word for someone driving the rail with keys.
      const focused = [];
      for (const theme of ["dark", "light"]) {
        await evaluate(`document.body.className = ${JSON.stringify(theme === "dark" ? "theme-dark" : "theme-light")};`);
        for (const privacyMode of [false, true]) {
          await evaluate(`sidebarProbe.mount("few", ${privacyMode}, 480)`);
          let reached = false;
          for (let i = 0; i < 40 && !reached; i++) {
            await cdp("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 });
            await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 });
            reached = await evaluate(`document.activeElement?.classList?.contains("tj-nav-privacy") === true`);
          }
          assert.equal(reached, true, `Tab reaches the privacy button (${theme})`);
          await new Promise((resolve) => setTimeout(resolve, 250));
          const ring = await evaluate(`(() => {
            const el = document.querySelector(".tj-nav-privacy");
            const cs = getComputedStyle(el);
            const rail = getComputedStyle(document.querySelector(".tj-nav-sidebar"));
            return {
              style: cs.outlineStyle, width: cs.outlineWidth, colour: cs.outlineColor, offset: cs.outlineOffset,
              opacity: cs.opacity, icon: cs.color, background: rail.backgroundColor,
            };
          })()`);
          const where = `${theme} focus, privacy ${privacyMode ? "on" : "off"}`;
          const ratio = paintedContrast(ring.icon, ring.background, Number(ring.opacity));
          focused.push({ theme, privacyMode, ring, ratio: Number(ratio.toFixed(2)) });
          assert.deepEqual(
            { style: ring.style, width: parseFloat(ring.width) >= 2, accent: ring.colour === "rgb(130, 97, 214)" },
            { style: "solid", width: true, accent: true },
            `the focus ring should be a 2px accent outline, got ${JSON.stringify(ring)}`
          );
          if (ring.opacity !== "1") failures.push(`${where}: the glyph is still faded at opacity ${ring.opacity}`);
          if (ratio < 4.5) failures.push(`${where}: ${ring.icon} is ${ratio.toFixed(2)}:1, not at full contrast`);
        }
      }

      // Keyboard activation: native button activation in a real browser. Enter
      // fires the click on keydown; Space on keyup. The view re-renders on
      // reload, so the focus is re-applied before the second key.
      await evaluate(`document.body.className = "theme-dark"; sidebarProbe.mount("default", false, 480);`);
      assert.equal(await evaluate(`sidebarProbe.focusButton()`), true, "the button takes focus");
      await press("Enter", "Enter", 13, "\r");
      await waitFor(`sidebarProbe.state()?.setting === true`, "Enter to turn privacy on");
      const afterEnter = await evaluate(`sidebarProbe.state()`);
      assert.deepEqual(afterEnter, {
        icon: "eye-off",
        label: "Privacy mode: on",
        pressed: "true",
        on: true,
        setting: true,
      }, "Enter toggles, persists through the plugin and repaints");

      assert.equal(await evaluate(`sidebarProbe.focusButton()`), true, "the re-rendered button takes focus");
      await press(" ", "Space", 32, " ");
      await waitFor(`sidebarProbe.state()?.setting === false`, "Space to turn privacy off");
      assert.deepEqual(await evaluate(`sidebarProbe.state()`), {
        icon: "eye",
        label: "Privacy mode: off",
        pressed: "false",
        on: false,
        setting: false,
      }, "Space toggles back");

      const summary = {
        stripHeight: report[0]?.footer.height,
        button: report[0] && {
          size: `${report[0].button.width}x${report[0].button.height}`,
          glyph: report[0].icon_box && `${report[0].icon_box.width}x${report[0].icon_box.height}`,
          radius: report[0].button.radius,
          background: report[0].button.background,
          border: report[0].button.borderWidth,
        },
        contrast: [...new Map(report.map((r) => [`${r.theme}-${r.privacyMode}`, {
          theme: r.theme,
          state: r.privacyMode ? "on" : "off",
          icon: r.icon,
          colour: r.button.color,
          opacity: r.opacity,
          background: r.sidebarBackground,
          ratio: r.contrast,
        }])).values()],
        hover: hovered.map((h) => ({
          theme: h.theme,
          state: h.privacyMode ? "on" : "off",
          resting: h.resting.color,
          restingOpacity: h.resting.opacity,
          hovered: h.under.color,
          hoveredOpacity: h.under.opacity,
          ratio: h.ratio,
          background: h.under.background,
        })),
        focus: focused.map((f) => ({
          theme: f.theme,
          state: f.privacyMode ? "on" : "off",
          ring: `${f.ring.width} ${f.ring.style} ${f.ring.colour} at ${f.ring.offset}`,
          icon: f.ring.icon,
          opacity: f.ring.opacity,
          ratio: f.ratio,
        })),
        stripPaint: [...new Map(report.map((r) => [r.theme, {
          theme: r.theme,
          border: `${r.footer.borderWidth} ${r.footer.borderStyle}`,
          background: r.footer.backgroundColor,
          boxShadow: r.footer.boxShadow,
          outline: r.footer.outlineStyle,
        }])).values()],
        fit: report.map((r) => ({
          theme: r.theme, scenario: r.scenario, viewport: r.height, privacyMode: r.privacyMode,
          paneBottom: r.pane.bottom, stripBottom: r.footer.bottom,
          gapToPaneFoot: Number((r.pane.bottom - r.footer.bottom).toFixed(2)),
          stripHeight: r.footer.height, stripPadding: `${r.footer.paddingTop} / ${r.footer.paddingBottom}`,
        })),
        listHeights: report.map((r) => ({
          theme: r.theme, scenario: r.scenario, viewport: r.height, privacyMode: r.privacyMode,
          listClient: r.list.clientHeight, listScroll: r.list.scrollHeight, items: r.items,
          footerTop: r.footer.top, footerHeight: r.footer.height,
        })),
      };
      await writeFile(path.join(dir, "sidebar-footer-results.json"), JSON.stringify({ summary, report, failures }, null, 2));
      console.log(JSON.stringify({ artifacts: dir, summary }, null, 2));
      assert.ok(failures.length === 0, "the footer strip or the privacy toggle failed:\n" + failures.join("\n"));
    } finally {
      socket?.close();
      child.kill("SIGTERM");
      await new Promise((resolve) => {
        if (child.exitCode !== null) resolve();
        else child.once("exit", resolve);
      });
    }
  }
);
