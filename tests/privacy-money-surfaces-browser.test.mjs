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
 * A masked dollar keeps the box of the real dollar — on every surface where the
 * review found it did not.
 *
 * The account page's risk card is the hard case: four figures share a 49 px grid
 * column at 1100 px and each one is ellipsised with privacy off. Reserving the
 * figure's width there painted the mask over the next column and re-wrapped the
 * rows. Home's four-up facts and the accounts strip have the same shape. This
 * test renders the real views with the repo's styles.css at the widths the
 * review measured, in the default and mono faces, and asserts:
 *
 *   - every money box is the same width and height with privacy off and on;
 *   - no money box is wider than the element it sits in;
 *   - a readable (unclipped) figure reserves its own measured width, not a
 *     character-count guess far wider than the number;
 *   - the cards and the page keep their height.
 *
 * With privacy off the figures are the real values; with it on no dollar text
 * survives. On 7d69e3b the account page keeps its dollars on screen, so this
 * file fails there before any layout is compared.
 */

const root = path.resolve(import.meta.dirname, "..");
const chromium = process.env.CHROMIUM_BIN || "chromium";
const available = chromiumAvailable();

const CASES = [
  { surface: "account", width: 1100, theme: "" },
  { surface: "account", width: 1100, theme: "mono" },
  { surface: "account", width: 1300, theme: "" },
  { surface: "accounts", width: 280, theme: "" },
  { surface: "accounts", width: 1100, theme: "" },
  { surface: "home", width: 280, theme: "" },
  { surface: "home", width: 800, theme: "" },
];

/* The probe returns plain objects; this file only compares numbers. */

test("every money surface keeps its boxes when privacy is toggled", { timeout: 180000, skip: available ? false : "Chromium required" }, async () => {
  const dir = process.env.PRIVACY_LAYOUT_ARTIFACTS || await mkdtemp(path.join(tmpdir(), "money-surfaces-"));
  await mkdir(dir, { recursive: true });
  const profile = await mkdtemp(path.join(tmpdir(), "money-surfaces-profile-"));
  const bundle = await build({
    entryPoints: [path.join(root, "tests/support/privacy-money-surfaces-browser.ts")],
    bundle: true, format: "iife", write: false, platform: "browser",
    loader: { ".png": "dataurl" },
    plugins: [{ name: "synthetic-host-only", setup(b) {
      b.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "host" }));
      b.onLoad({ filter: /.*/, namespace: "host" }, () => ({ contents: `
        export class ItemView { constructor(leaf) { this.leaf=leaf; this.app=leaf?.app ?? {}; this.contentEl=document.createElement("div"); } }
        export class Modal {} export class Plugin {} export class PluginSettingTab { }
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

    const results = [];
    const failures = [];
    for (const c of CASES) {
      const where = `${c.surface} ${c.width}px ${c.theme || "default"}`;
      await cdp("Emulation.setDeviceMetricsOverride", { width: Math.max(c.width, 900), height: 1400, deviceScaleFactor: 1, mobile: false });
      const off = await evaluate(`runMoneySurface(${JSON.stringify(c.surface)}, false, ${c.width}, ${JSON.stringify(c.theme)})`);
      const on = await evaluate(`runMoneySurface(${JSON.stringify(c.surface)}, true, ${c.width}, ${JSON.stringify(c.theme)})`);
      results.push(off, on);

      if (!off.hasDollar) failures.push(`${where}: privacy off shows no dollar at all`);
      if (on.hasDollar) failures.push(`${where}: a dollar survives with privacy on`);
      if (Math.abs(off.pageHeight - on.pageHeight) > 0.5) failures.push(`${where}: page height ${off.pageHeight} -> ${on.pageHeight}`);
      for (const [sel, heights] of Object.entries(off.cards)) {
        const other = on.cards[sel] || [];
        if (heights.length !== other.length) { failures.push(`${where}: ${sel} count ${heights.length} -> ${other.length}`); continue; }
        heights.forEach((h, i) => {
          if (Math.abs(h - other[i]) > 0.5) failures.push(`${where}: ${sel}[${i}] height ${h} -> ${other[i]}`);
        });
      }
      if (off.money.length !== on.money.length) {
        failures.push(`${where}: ${off.money.length} money boxes off vs ${on.money.length} on`);
        continue;
      }
      off.money.forEach((a, i) => {
        const b = on.money[i];
        const label = `${where} ${a.tag}.${String(a.cls).split(" ")[0]} #${i} ${JSON.stringify(a.text.slice(0, 18))}`;
        if (Math.abs(a.width - b.width) > 0.5 || Math.abs(a.height - b.height) > 0.5) {
          failures.push(`${label}: box ${a.width}x${a.height} -> ${b.width}x${b.height}`);
        }
        // Never wider than the cell it lands in. The parent is the grid/flex
        // cell; a box wider than that paints over the next column.
        if (a.parentWidth > 0 && a.width > a.parentWidth + 0.5) {
          failures.push(`${label}: box ${a.width} is wider than its parent ${a.parentWidth}`);
        }
        if (!a.clipped && a.textBefore && !a.textBefore.startsWith("\u2022")) {
          const reserved = Number.parseFloat(a.px);
          if (!Number.isFinite(reserved)) failures.push(`${label}: no measured reservation (--tj-money-px="${a.px}")`);
          // The reservation is the real figure's own painted width, within the
          // tenth-of-a-pixel rounding and slack. A character-count guess (the
          // old 1.5ch rule) is tens of px wider and fails here.
          else if (Math.abs(reserved - a.contentWidth) > 1.5) failures.push(`${label}: reserved ${reserved} for a ${a.contentWidth} figure`);
        }
      });
    }
    await writeFile(path.join(dir, "privacy-money-surfaces.json"), JSON.stringify(results, null, 2));
    console.log(JSON.stringify({ artifacts: dir, cases: results.length }, null, 2));
    assert.ok(failures.length === 0, "money surfaces moved when privacy was toggled:\n" + failures.slice(0, 40).join("\n"));
  } finally {
    socket?.close(); child.kill("SIGTERM");
    await new Promise((r) => { if (child.exitCode !== null) r(); else child.once("exit", r); });
  }
});
