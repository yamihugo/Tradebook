import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { build } from "esbuild";
import WebSocket from "ws";
import { chromiumAvailable } from "./support/chromium.mjs";

/**
 * A masked figure sits exactly where the real figure sat.
 *
 * The mask is four bullets; the box around them keeps the figure's width, so
 * the box is the figure's footprint. Where the bullets sit *inside* that
 * footprint is decided by the surface: a figure anchored to the end of its
 * column must leave the dots at the end, a figure anchored to the start must
 * leave them at the start, a centred figure in the middle. The Trade Detail
 * hero was the visible one: with a wide figure its dots landed a whole
 * number's width left of the "NET P&L" label above them.
 *
 * Each surface is rendered twice — with a wide figure ($1,234.56) and with a
 * short one ($8.00) — once with privacy off and once with it on, in both
 * themes. For every figure this file checks the edge the surface anchors to:
 *
 *   - with privacy off, the two figures must agree on that edge, which is what
 *     "right-aligned" or "left-aligned" means on that surface — so the
 *     declaration below cannot drift away from the surface it describes;
 *   - with privacy on, the mask's glyphs must land on the same edge within 1px;
 *   - the box must not move between the two states, and a figure that is not
 *     money at all (a count, a percentage, a dash) must not change.
 *
 * On 85f76ae the Trade Detail hero, the costs rows, Home's balance, the
 * account page's performance rows, the risk-axis floor, the paid-out badge and
 * the accounts list's progress figures all fail the edge check: the dots start
 * at the box's left edge while the figure they replace filled it to the right.
 */

const root = path.resolve(import.meta.dirname, "..");
const chromium = process.env.CHROMIUM_BIN || "chromium";
const available = chromiumAvailable();
const MASK = "\u2022\u2022\u2022\u2022";
const HAS_MONEY = /\p{Sc}\s?\d/u;

/** The wide and the short figure every case is measured with. */
const WIDE = 1234.56;
const SHORT = 8;

/**
 * `edge` is the edge the surface anchors its figures to, read off the layout
 * rule that does the anchoring (`align-items: flex-end`, `margin-left: auto`,
 * `space-between`, `text-align`). `width` sizes the rendered view; `view` sizes
 * the window, which is what the responsive rules key on.
 */
const CASES = [
  {
    name: "Trade Detail hero",
    surface: "detail", width: 1200, view: 1200,
    figures: [
      { sel: ".tj-td-hero-metric .tj-td-hero-v", edge: "end", label: "Net P&L" },
    ],
  },
  {
    name: "Trade Detail hero, stacked",
    surface: "detail", width: 680, view: 680,
    figures: [
      { sel: ".tj-td-hero-metric .tj-td-hero-v", edge: "start", label: "Net P&L (stacked)" },
    ],
  },
  {
    name: "Trade Detail Execution & Risk",
    surface: "detail", width: 1200, view: 1200,
    figures: [
      { sel: '[data-exec-label="Gross P&L"] .tj-td-flip-val', edge: "end" },
      { sel: '[data-exec-label="Risk"] .tj-td-flip-val', edge: "end" },
      { sel: '[data-exec-label="Fees"] .tj-td-flip-val', edge: "end" },
    ],
  },
  {
    name: "Home's KPI band",
    surface: "home-band", width: 320, view: 1200,
    figures: [{ sel: ".tj-metric-value", edge: "start", label: "Portfolio Net P&L" }],
  },
  {
    name: "Home's costs card, rows on one line",
    surface: "home-costs", width: 320, view: 1200,
    figures: [
      { sel: ".tj-costs-row-value", edge: "end", label: "costs row" },
      { sel: ".tj-costs-value", edge: "start", label: "costs total" },
      { sel: ".tj-costs-sub .tj-money", edge: "start", label: "costs per trade" },
    ],
  },
  {
    name: "Home's costs card, rows stacked",
    surface: "home-costs", width: 240, view: 1200,
    figures: [{ sel: ".tj-costs-row-value", edge: "start", label: "costs row" }],
  },
  {
    name: "Home's accounts strip",
    surface: "home-accounts", width: 520, view: 1200,
    figures: [
      { sel: ".tj-ha-hero-bal", edge: "end", label: "account balance" },
      { sel: ".tj-ha-fact-v", edge: "start", label: "account fact" },
    ],
  },
  {
    name: "Home's accounts rows",
    surface: "home-accounts", width: 520, view: 1200, extras: "rows",
    figures: [{ sel: ".tj-ha-row-bal", edge: "end", label: "account row balance" }],
  },
  {
    name: "Accounts strip and tiles",
    surface: "accounts", width: 1100, view: 1200,
    figures: [
      { sel: ".tj-acct-strip-v", edge: "start", label: "strip figure" },
      { sel: ".tj-acct-bal-v", edge: "end", label: "tile balance" },
      { sel: ".tj-acct-bal-g", edge: "end", label: "tile net" },
      { sel: ".tj-acct-prog-lbl b", edge: "end", label: "tile progress figure" },
      { sel: ".tj-acct-mini-v", edge: "start", label: "tile fact" },
      { sel: ".tj-acct-chart-val", edge: "start", label: "chart movement" },
    ],
  },
  {
    name: "Account page figures",
    surface: "account", width: 1100, view: 1200,
    figures: [
      { sel: ".tj-acc-mvalue", edge: "end", label: "performance row" },
      { sel: ".tj-acc-riskaxis > span:last-child", edge: "end", label: "risk axis floor" },
      { sel: ".tj-acc-riskaxis > span:first-child", edge: "start", label: "risk axis room" },
      { sel: ".tj-acc-big", edge: "start", label: "account balance" },
      { sel: ".tj-acc-risk-stat-v", edge: "start", label: "risk figure" },
    ],
  },
  {
    name: "Account page paid-out badge",
    surface: "account", width: 1100, view: 1200, extras: "payout",
    figures: [{ sel: ".tj-acc-cashbadge-v", edge: "end", label: "paid-out badge" }],
  },
  {
    name: "Sidebar money",
    surface: "sidebar", width: 280, view: 1200,
    figures: [{ sel: ".tj-nav-count", edge: "end", label: "pinned account size" }],
  },
];

const THEMES = ["", "light"];

/** The edge of a painted rectangle the surface anchors to. */
function edgeOf(rect, edge) {
  if (edge === "end") return rect.right;
  if (edge === "start") return rect.x;
  return rect.cx;
}

/** Which edge the two real figures agree on, or null when neither does. */
function anchoredEdge(big, small) {
  const dw = Math.abs(big.w - small.w);
  if (dw <= 2) return null; // same width: this pair cannot tell start from end
  if (Math.abs(big.right - small.right) <= 1 && Math.abs(big.x - small.x) > 1) return "end";
  if (Math.abs(big.x - small.x) <= 1 && Math.abs(big.right - small.right) > 1) return "start";
  if (Math.abs(big.cx - small.cx) <= 1) return "center";
  return "none";
}

test("a masked figure sits where the real figure sat, on every money surface", { timeout: 240000, skip: available ? false : "Chromium required" }, async () => {
  const dir = process.env.PRIVACY_LAYOUT_ARTIFACTS || await mkdtemp(path.join(tmpdir(), "mask-alignment-"));
  await mkdir(dir, { recursive: true });
  const profile = await mkdtemp(path.join(tmpdir(), "mask-alignment-profile-"));
  const bundle = await build({
    entryPoints: [path.join(root, "tests/support/privacy-mask-alignment-browser.ts")],
    bundle: true, format: "iife", write: false, platform: "browser",
    loader: { ".png": "dataurl" },
    plugins: [{ name: "synthetic-host-only", setup(b) {
      b.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "host" }));
      b.onLoad({ filter: /.*/, namespace: "host" }, () => ({ contents: `
        export class ItemView { constructor(leaf) { this.leaf=leaf; this.app=leaf?.app ?? {}; this.contentEl=leaf?.contentEl ?? document.createElement("div"); } }
        export class Modal {} export class Plugin {} export class PluginSettingTab {}
        export class TFile {} export class TFolder {} export class Component {} export class MarkdownRenderChild {}
        export class Setting {} export class Menu {} export class SuggestModal {} export class FuzzySuggestModal {}
        export class Notice { constructor(message) { (window.testNotices ||= []).push(message); } }
        export const setIcon = (el, name) => { el.dataset.icon = name; };
        export const normalizePath = value => value;
        export const moment = () => {};
        export const debounce = fn => fn;
        export const MarkdownRenderer = {};
        export const requestUrl = () => { throw new Error('Network forbidden'); };
        export const Platform = { isDesktop: true, isMobile: false };
        export const setTooltip = () => {};
      ` })); } }],
  });
  const child = spawn(chromium, ["--headless=new", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--no-first-run", "--no-default-browser-check", "--disable-background-networking", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], { stdio: "ignore" });
  let socket; const pending = new Map(); let id = 0;
  try {
    let port;
    for (let i = 0; i < 100; i++) {
      try { port = (await readFile(path.join(profile, "DevToolsActivePort"), "utf8")).split("\n")[0]; break; } catch { await new Promise((r) => setTimeout(r, 100)); }
    }
    assert.ok(port, "Headless Chromium did not start");
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    socket = new WebSocket(targets.find((t) => t.type === "page").webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.once("open", resolve); socket.once("error", reject); });
    socket.on("message", (raw) => { const res = JSON.parse(String(raw)); if (pending.has(res.id)) { const { resolve, reject } = pending.get(res.id); pending.delete(res.id); res.error ? reject(new Error(JSON.stringify(res.error))) : resolve(res.result); } });
    const cdp = (method, params = {}) => new Promise((resolve, reject) => { const next = ++id; pending.set(next, { resolve, reject }); socket.send(JSON.stringify({ id: next, method, params })); });
    const evaluate = async (expression) => {
      const response = await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
      if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
      return response.result.value;
    };
    const css = await readFile(path.join(root, "styles.css"), "utf8");
    const hostCss = `:root { --background-primary:#191919;--background-secondary:#242424;--background-modifier-border:#444;--text-normal:#ddd;--text-muted:#aaa;--text-faint:#777;--input-height:30px;--interactive-accent:#8261d6;--color-green-bright:#34d17a;--background-modifier-hover:#2e2e2e;--background-modifier-form-field:#1e1e1e;--text-on-accent:#fff;--interactive-hover:#9578e0;--color-red:#e05252;--color-green:#34d17a;--color-yellow:#e0b252;--color-blue:#5b9dd9;--background-secondary-alt:#202020;--divider-color:#333; } * {box-sizing:border-box} body {margin:0;background:#191919;color:#ddd;font-family:sans-serif;} button {height:var(--input-height);font:inherit;color:inherit;} ${css}`;
    await evaluate(`document.head.appendChild(Object.assign(document.createElement('style'),{textContent:${JSON.stringify(hostCss)}}));`);
    await evaluate(bundle.outputFiles[0].text);

    const failures = [];
    const evidence = [];

    for (const kase of CASES) {
      const selectors = kase.figures.map((f) => f.sel);
      for (const theme of THEMES) {
        await cdp("Emulation.setDeviceMetricsOverride", { width: kase.view, height: 1400, deviceScaleFactor: 1, mobile: false });
        const render = async (privacy, money) => evaluate(
          `runMaskAlignment(${JSON.stringify(kase.surface)}, ${privacy}, ${kase.width}, ${JSON.stringify(theme)}, ${money}, ${JSON.stringify(selectors)}, ${JSON.stringify(kase.extras || "")})`
        );
        const offWide = await render(false, WIDE);
        const onWide = await render(true, WIDE);
        const offShort = await render(false, SHORT);
        const onShort = await render(true, SHORT);

        for (const [state, a, b] of [["wide", offWide, onWide], ["short", offShort, onShort]]) {
          if (Math.abs(b.page.h - a.page.h) > 0.5) {
            failures.push(`${kase.name} · ${theme || "dark"} · ${state}: page height ${a.page.h} -> ${b.page.h}`);
          }
        }

        for (const figure of kase.figures) {
          const wideReal = offWide.figures[figure.sel] || [];
          const wideMask = onWide.figures[figure.sel] || [];
          const shortReal = offShort.figures[figure.sel] || [];
          const shortMask = onShort.figures[figure.sel] || [];
          const where = `${kase.name} · ${figure.label || figure.sel} · ${theme || "dark"}`;

          if (!wideReal.length) { failures.push(`${where}: no figure matched ${figure.sel}`); continue; }
          if (wideReal.length !== wideMask.length || wideReal.length !== shortMask.length || wideReal.length !== shortReal.length) {
            failures.push(`${where}: ${wideReal.length} figures off vs ${wideMask.length}/${shortReal.length}/${shortMask.length} on`);
            continue;
          }

          const rows = [];
          wideReal.forEach((real, i) => {
            const mask = wideMask[i];
            const isMoney = HAS_MONEY.test(real.text);
            if (!isMoney) {
              // A count, a percentage, a dash: privacy does not touch it, and
              // neither does this change.
              if (mask.text !== real.text) failures.push(`${where} #${i}: "${real.text}" became "${mask.text}"`);
              if (Math.abs(mask.glyphs.x - real.glyphs.x) > 0.5) failures.push(`${where} #${i}: a non-money figure moved`);
              return;
            }
            if (mask.text !== MASK) { failures.push(`${where} #${i}: "${real.text}" is not the mask (${JSON.stringify(mask.text)})`); return; }
            // The box is the figure's footprint in both states. The sidebar's
            // pinned size is a plain count with no reserved box (the row pins
            // it to the right), so its box is allowed to follow the text.
            if (mask.money && (Math.abs(mask.box.right - real.box.right) > 0.5 || Math.abs(mask.box.x - real.box.x) > 0.5)) {
              failures.push(`${where} #${i}: the box moved ${real.box.x}..${real.box.right} -> ${mask.box.x}..${mask.box.right}`);
            }
            // The mask lands on the surface's edge.
            const want = edgeOf(real.glyphs, figure.edge);
            const got = edgeOf(mask.glyphs, figure.edge);
            if (Math.abs(got - want) > 1) {
              failures.push(`${where} #${i}: the mask's ${figure.edge} is ${got}, the figure's ${want}`);
            }
            // The short figure, same contract.
            const maskShort = shortMask[i];
            const realShort = shortReal[i];
            if (maskShort) {
              if (maskShort.text !== MASK) failures.push(`${where} short #${i}: not the mask`);
              else if (Math.abs(edgeOf(maskShort.glyphs, figure.edge) - edgeOf(realShort.glyphs, figure.edge)) > 1) {
                failures.push(`${where} short #${i}: the mask's ${figure.edge} is ${edgeOf(maskShort.glyphs, figure.edge)}, the short figure's ${edgeOf(realShort.glyphs, figure.edge)}`);
              }
            }
            // The surface really does anchor these figures on that edge: the
            // wide and the short figure agree on it with privacy off.
            const anchored = anchoredEdge(real.glyphs, realShort.glyphs);
            if (anchored && anchored !== figure.edge) {
              failures.push(`${where} #${i}: the surface anchors its figures to the ${anchored}, not the ${figure.edge}`);
            }
            rows.push({
              figure: real.text, edge: figure.edge,
              real: real.glyphs, mask: mask.glyphs, shortReal: realShort?.glyphs ?? null, shortMask: maskShort?.glyphs ?? null,
              box: real.box, reserved: real.reserved, anchored,
            });
          });
          evidence.push({ case: kase.name, surface: kase.surface, width: kase.width, theme: theme || "dark", label: figure.label, edge: figure.edge, rows });
        }
      }
    }

    await writeFile(path.join(dir, "mask-alignment.json"), JSON.stringify(evidence, null, 2));
    console.log(JSON.stringify({ artifacts: dir, measurements: evidence.reduce((n, e) => n + e.rows.length, 0) }, null, 2));
    assert.ok(failures.length === 0, "a masked figure is not where its figure was:\n" + failures.slice(0, 40).join("\n"));
  } finally {
    socket?.close(); child.kill("SIGTERM");
    await new Promise((resolve) => { if (child.exitCode !== null) resolve(); else child.once("exit", resolve); });
  }
});
