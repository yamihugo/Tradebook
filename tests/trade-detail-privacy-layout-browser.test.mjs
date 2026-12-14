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
 * Privacy mode must not move the Trade Detail Execution & Risk card.
 *
 * A masked figure is narrower than the figure it replaces. When that figure
 * wrapped, the mask does not — the row shrinks, and because R and Stop share a
 * CSS-grid band everything below the R row jumps. That is a layout change a
 * screenshot cannot show and jsdom cannot measure, so this is a browser probe:
 * render the stoppered fixture, measure the card and every flip-row with
 * privacy off and on, and demand 0 px.
 */

const root = path.resolve(import.meta.dirname, "..");
const chromium = process.env.CHROMIUM_BIN || "chromium";
const available = chromiumAvailable();

test("Trade Detail Execution & Risk does not move when privacy masks a stoppered trade", { timeout: 120000, skip: available ? false : "Chromium required" }, async () => {
  const dir = process.env.PRIVACY_LAYOUT_ARTIFACTS || await mkdtemp(path.join(tmpdir(), "td-privacy-layout-"));
  await mkdir(dir, { recursive: true });
  const profile = await mkdtemp(path.join(tmpdir(), "td-privacy-profile-"));
  const bundle = await build({
    entryPoints: [path.join(root, "tests/support/trade-detail-privacy-layout-browser.ts")],
    bundle: true, format: "iife", write: false, platform: "browser",
    plugins: [{ name: "synthetic-host-only", setup(b) {
      b.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "host" }));
      b.onLoad({ filter: /.*/, namespace: "host" }, () => ({ contents: `
        export class ItemView { constructor(leaf) { this.leaf=leaf; this.app=leaf.app; this.contentEl=leaf.contentEl; } }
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
      ` }));
    } }],
  });
  const child = spawn(chromium, ["--headless=new", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--no-first-run", "--no-default-browser-check", "--disable-background-networking", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], { stdio: "ignore" });
  let socket; const pending = new Map(); let id = 0;
  try {
    let port;
    for (let i = 0; i < 100; i++) {
      try { port = (await readFile(path.join(profile, "DevToolsActivePort"), "utf8")).split("\n")[0]; break; } catch { await new Promise(r => setTimeout(r, 100)); }
    }
    assert.ok(port, "Headless Chromium did not start");
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    socket = new WebSocket(targets.find(t => t.type === "page").webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.once("open", resolve); socket.once("error", reject); });
    socket.on("message", raw => { const res = JSON.parse(String(raw)); if (pending.has(res.id)) { const { resolve, reject } = pending.get(res.id); pending.delete(res.id); res.error ? reject(new Error(JSON.stringify(res.error))) : resolve(res.result); } });
    const cdp = (method, params = {}) => new Promise((resolve, reject) => { const next = ++id; pending.set(next, { resolve, reject }); socket.send(JSON.stringify({ id: next, method, params })); });
    const evaluate = async expression => {
      const response = await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
      if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
      return response.result.value;
    };
    const css = await readFile(path.join(root, "styles.css"), "utf8");
    // Same host model as the other layout probes: the native host's variables,
    // its fixed button height and a sans-serif face.
    const hostCss = `:root { --background-primary:#191919;--background-secondary:#242424;--background-modifier-border:#444;--text-normal:#ddd;--text-muted:#aaa;--input-height:30px;--interactive-accent:#8261d6;--color-green-bright:#34d17a; } * {box-sizing:border-box} body {margin:0;background:#191919;color:#ddd;font-family:sans-serif;} button {height:var(--input-height);font:inherit;color:inherit;} .view-content {height:100vh;overflow:auto;} ${css}`;
    await evaluate(`document.head.appendChild(Object.assign(document.createElement('style'),{textContent:${JSON.stringify(hostCss)}}));`);
    await evaluate(bundle.outputFiles[0].text);

    const results = [];
    const failures = [];
    // 1200 is the reported width; the others bracket the wrap boundary. 1600 is
    // where the real R string fits on one line, so it must stay unmoved too.
    for (const width of [1000, 1200, 1400, 1600]) {
      await cdp("Emulation.setDeviceMetricsOverride", { width, height: 1000, deviceScaleFactor: 1, mobile: false });
      const result = await evaluate(`runPrivacyLayoutCases(${width})`);
      results.push(result);
      if (!result.off || !result.on) { failures.push(`${width}: Execution & Risk card not found`); continue; }
      // The fixture must actually exercise the wrap and the mask, or this probe
      // proves nothing: R has to hold the real +2.50R | +4.00R when off, and the
      // bullets when on.
      if (result.off.rText !== "R (AVG) | R (MAX)+2.50R | +4.00R") {
        failures.push(`${width}: fixture R text is ${JSON.stringify(result.off.rText)}, expected the real +2.50R | +4.00R`);
      }
      if (result.on.rText !== "R (AVG) | R (MAX)\u2022\u2022\u2022\u2022 | \u2022\u2022\u2022\u2022") {
        failures.push(`${width}: masked R text is ${JSON.stringify(result.on.rText)}, expected the bullets`);
      }
      if (result.off.rows.length !== result.on.rows.length) {
        failures.push(`${width}: ${result.off.rows.length} rows off vs ${result.on.rows.length} on`);
        continue;
      }
      if (!result.off.rows.some((row) => row.label === "R") || !result.off.rows.some((row) => row.label === "Stop")) {
        failures.push(`${width}: R or Stop row missing from the Execution & Risk card`);
      }
      const offCard = Math.round(result.off.card);
      const onCard = Math.round(result.on.card);
      if (offCard !== onCard) failures.push(`${width}: card ${result.off.card} -> ${result.on.card} px (${onCard - offCard} px)`);
      for (const [index, offRow] of result.off.rows.entries()) {
        const onRow = result.on.rows[index];
        const offHeight = Math.round(offRow.height);
        const onHeight = Math.round(onRow.height);
        if (offHeight !== onHeight) failures.push(`${width}: "${offRow.label}" ${offRow.height} -> ${onRow.height} px (${onHeight - offHeight} px)`);
      }
    }
    await writeFile(path.join(dir, "privacy-layout-results.json"), JSON.stringify(results, null, 2));
    console.log(JSON.stringify({ artifacts: dir, results }, null, 2));
    assert.ok(failures.length === 0, "Execution & Risk moved when privacy was toggled:\n" + failures.join("\n"));
  } finally {
    socket?.close(); child.kill("SIGTERM");
    await new Promise(resolve => { if (child.exitCode !== null) resolve(); else child.once("exit", resolve); });
  }
});
