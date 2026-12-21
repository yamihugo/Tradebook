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
 * Home's money cards must not change size when privacy replaces a dollar with
 * the mask. The real widgets render with the repo's styles.css at four host
 * widths and in all three faces; every card, value box and money span is
 * measured with privacy off and on, and a span may never overflow its box.
 */

const root = path.resolve(import.meta.dirname, "..");
const chromium = process.env.CHROMIUM_BIN || "chromium";
const available = chromiumAvailable();

const WIDTHS = [280, 360, 520, 800];
const THEMES = ["", "mono", "serif"];

test("Home money cards keep their width and height when privacy is toggled", { timeout: 120000, skip: available ? false : "Chromium required" }, async () => {
  const dir = process.env.PRIVACY_LAYOUT_ARTIFACTS || await mkdtemp(path.join(tmpdir(), "home-privacy-layout-"));
  await mkdir(dir, { recursive: true });
  const profile = await mkdtemp(path.join(tmpdir(), "home-privacy-profile-"));
  const bundle = await build({
    entryPoints: [path.join(root, "tests/support/privacy-money-layout-browser.ts")],
    bundle: true, format: "iife", write: false, platform: "browser",
    loader: { ".png": "dataurl" },
    plugins: [{ name: "synthetic-host-only", setup(b) {
      b.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "host" }));
      b.onLoad({ filter: /.*/, namespace: "host" }, () => ({ contents: `
        export class ItemView { constructor(leaf) { this.leaf=leaf; this.app=leaf?.app ?? {}; this.contentEl=document.createElement("div"); } }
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
      ` })); } }],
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
    const hostCss = `:root { --background-primary:#191919;--background-secondary:#242424;--background-modifier-border:#444;--text-normal:#ddd;--text-muted:#aaa;--input-height:30px;--interactive-accent:#8261d6;--color-green-bright:#34d17a; } * {box-sizing:border-box} body {margin:0;background:#191919;color:#ddd;font-family:sans-serif;} button {height:var(--input-height);font:inherit;color:inherit;} ${css}`;
    await evaluate(`document.head.appendChild(Object.assign(document.createElement('style'),{textContent:${JSON.stringify(hostCss)}}));`);
    await evaluate(bundle.outputFiles[0].text);

    const results = [];
    const failures = [];
    for (const width of WIDTHS) {
      await cdp("Emulation.setDeviceMetricsOverride", { width: Math.max(width, 900), height: 1000, deviceScaleFactor: 1, mobile: false });
      for (const theme of THEMES) {
        const where = `${width}px ${theme || "default"}`;
        const result = await evaluate(`runHomeMoneyLayoutCases(${width}, ${JSON.stringify(theme)})`);
        results.push(result);
        for (const key of ["metric", "costs", "payout", "accounts"]) {
          const off = result.off[key];
          const on = result.on[key];
          if (off.card && on.card && Math.abs(off.card.h - on.card.h) > 0.5) failures.push(`${where}: ${key} card height ${off.card.h} -> ${on.card.h}`);
          if (off.card && on.card && Math.abs(off.card.w - on.card.w) > 0.5) failures.push(`${where}: ${key} card width ${off.card.w} -> ${on.card.w}`);
        }
        if (result.on.metric.text !== "\u2022\u2022\u2022\u2022") failures.push(`${where}: Net P&L is not the mask: ${JSON.stringify(result.on.metric.text)}`);
        if (!result.off.metric.text.includes("$")) failures.push(`${where}: Net P&L is not money with privacy off`);
        if (result.on.costs.text !== "\u2022\u2022\u2022\u2022") failures.push(`${where}: costs total is not the mask`);
        if (result.on.payout.text !== "\u2022\u2022\u2022\u2022") failures.push(`${where}: payout total is not the mask`);
        if (result.on.accounts.text !== "\u2022\u2022\u2022\u2022") failures.push(`${where}: account balance is not the mask`);
        if (result.on.dollars) failures.push(`${where}: a dollar survives on Home with privacy on`);
        for (const state of ["off", "on"]) {
          for (const span of result[state].money.filter((m) => m.reserved)) {
            if (span.overflows) failures.push(`${where} ${state}: "${span.text}" overflows its box (${span.scrollWidth} > ${span.clientWidth})`);
          }
        }
        // Every reserved money figure keeps its own box exactly: that is what
        // stops a card from re-wrapping when the mask is narrower than the
        // figure. A mixed sentence (a count plus a dollar) has no reserved box.
        const offMoney = result.off.money.filter((m) => m.reserved);
        const onMoney = result.on.money.filter((m) => m.reserved);
        if (offMoney.length !== onMoney.length) {
          failures.push(`${where}: ${offMoney.length} reserved money spans off vs ${onMoney.length} on`);
        } else {
          for (let i = 0; i < offMoney.length; i++) {
            const a = offMoney[i].box;
            const b = onMoney[i].box;
            if (a && b && (Math.abs(a.w - b.w) > 0.5 || Math.abs(a.h - b.h) > 0.5)) {
              failures.push(`${where}: money span ${i} (${offMoney[i].tag} "${offMoney[i].text}" / "${onMoney[i].text}") is ${a.w}x${a.h} off vs ${b.w}x${b.h} on`);
            }
          }
        }
      }
    }
    await writeFile(path.join(dir, "home-privacy-layout-results.json"), JSON.stringify(results, null, 2));
    console.log(JSON.stringify({ artifacts: dir, results }, null, 2));
    assert.ok(failures.length === 0, "Home's money cards moved when privacy was toggled:\n" + failures.join("\n"));
  } finally {
    socket?.close(); child.kill("SIGTERM");
    await new Promise(resolve => { if (child.exitCode !== null) resolve(); else child.once("exit", resolve); });
  }
});
