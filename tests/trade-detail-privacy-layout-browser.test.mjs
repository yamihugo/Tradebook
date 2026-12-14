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
 * Privacy mode must not move any money figure on Trade Detail, and the R pair —
 * which privacy does not touch — must stay readable in both states.
 *
 * A masked dollar is narrower than the figure it replaces. When that figure
 * wrapped, the mask does not — the row shrinks, and because rows share a
 * CSS-grid band everything below can jump. jsdom cannot measure layout, so this
 * is a browser probe: render the stoppered fixture, measure the card, the hero,
 * every flip-row and every money row with privacy off and on, and demand 0 px.
 *
 * The R pair is the control: it used to be masked here and is now readable in
 * both states, so its text and box must be identical off and on.
 */

const root = path.resolve(import.meta.dirname, "..");
const chromium = process.env.CHROMIUM_BIN || "chromium";
const available = chromiumAvailable();

const WIDTHS = [1000, 1200, 1400, 1600];
const VARIANTS = {
  default: { pnl: 250, r: "R (AVG) | R (MAX)+2.50R | +4.00R" },
  wide: { pnl: 1250, r: "R (AVG) | R (MAX)+12.50R | +4.00R" },
  huge: { pnl: 10000, r: "R (AVG) | R (MAX)+100.00R | +4.00R" },
  negative: { pnl: -1250, r: "R (AVG) | R (MAX)-12.50R | +4.00R" },
};

test("Trade Detail does not move when privacy masks its dollars", { timeout: 120000, skip: available ? false : "Chromium required" }, async () => {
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
    // where a short R fits on one line, so it must stay unmoved too.
    for (const width of WIDTHS) {
      await cdp("Emulation.setDeviceMetricsOverride", { width, height: 1000, deviceScaleFactor: 1, mobile: false });
      for (const [variant, expected] of Object.entries(VARIANTS)) {
        const where = `${width}px ${variant}`;
        const result = await evaluate(`runPrivacyLayoutCases(${width}, "", ${JSON.stringify(variant)})`);
        results.push(result);
        if (!result.off || !result.on) { failures.push(`${where}: Execution & Risk card not found`); continue; }
        // The R pair is not money: it must read the same in both states.
        if (result.off.rText !== expected.r) {
          failures.push(`${where}: fixture R text is ${JSON.stringify(result.off.rText)}, expected ${JSON.stringify(expected.r)}`);
        }
        if (result.on.rText !== expected.r) {
          failures.push(`${where}: R was masked or changed with privacy on: ${JSON.stringify(result.on.rText)}`);
        }
        // Money rows are masked when privacy is on, with no dollar left behind.
        for (const row of result.on.moneyRows) {
          if (row.text !== "\u2022\u2022\u2022\u2022") failures.push(`${where}: ${row.label} with privacy on is ${JSON.stringify(row.text)}, not the mask`);
        }
        for (const row of result.off.moneyRows) {
          if (!row.text.includes("$")) failures.push(`${where}: ${row.label} with privacy off is ${JSON.stringify(row.text)}, not money`);
        }
        for (const [index, offRow] of result.off.moneyRows.entries()) {
          const onRow = result.on.moneyRows[index];
          if (offRow.width !== null && onRow.width !== null && Math.abs(offRow.width - onRow.width) > 0.5) {
            failures.push(`${where}: ${offRow.label} value box is ${offRow.width} off vs ${onRow.width} on`);
          }
        }
        if (result.on.hero && !result.on.hero.netText.includes("\u2022\u2022\u2022\u2022")) failures.push(`${where}: hero Net with privacy on is ${JSON.stringify(result.on.hero.netText)}`);
        if (result.off.hero && !result.off.hero.netText.includes("$")) failures.push(`${where}: hero Net with privacy off is ${JSON.stringify(result.off.hero.netText)}`);
        if (result.off.hero && result.on.hero && Math.round(result.off.hero.height) !== Math.round(result.on.hero.height)) {
          failures.push(`${where}: hero ${result.off.hero.height} -> ${result.on.hero.height} px`);
        }
        if (result.off.rows.length !== result.on.rows.length) {
          failures.push(`${where}: ${result.off.rows.length} rows off vs ${result.on.rows.length} on`);
          continue;
        }
        if (!result.off.rows.some((row) => row.label === "R") || !result.off.rows.some((row) => row.label === "Stop")) {
          failures.push(`${where}: R or Stop row missing from the Execution & Risk card`);
        }
        const offCard = Math.round(result.off.card);
        const onCard = Math.round(result.on.card);
        if (offCard !== onCard) failures.push(`${where}: card ${result.off.card} -> ${result.on.card} px (${onCard - offCard} px)`);
        if (Math.round(result.off.grid) !== Math.round(result.on.grid)) failures.push(`${where}: grid ${result.off.grid} -> ${result.on.grid} px`);
        for (const [index, offRow] of result.off.rows.entries()) {
          const onRow = result.on.rows[index];
          const offHeight = Math.round(offRow.height);
          const onHeight = Math.round(onRow.height);
          if (offHeight !== onHeight) failures.push(`${where}: "${offRow.label}" ${offRow.height} -> ${onRow.height} px (${onHeight - offHeight} px)`);
        }
        // A reservation that is narrower than the value it stands in for lets
        // the glyphs paint over the " | " separator. Both the box overflow and
        // the painted geometry are checked, in both states.
        if (result.off.values.length !== 2 || result.on.values.length !== 2) {
          failures.push(`${where}: expected two R values, got ${result.off.values.length} off / ${result.on.values.length} on`);
          continue;
        }
        for (const state of ["off", "on"]) {
          const measured = result[state];
          for (const value of measured.values) {
            if (value.overflowsSelf) failures.push(`${where} ${state}: ${JSON.stringify(value.text)} overflows its box (${value.scrollWidth} > ${value.clientWidth} px)`);
          }
          if (!measured.separator) { failures.push(`${where} ${state}: R separator missing`); continue; }
          const [first, second] = measured.values;
          if (first.right > measured.separator.left + 0.5) failures.push(`${where} ${state}: ${JSON.stringify(first.text)} crosses the separator (${first.right} > ${measured.separator.left})`);
          if (second.left < measured.separator.right - 0.5) failures.push(`${where} ${state}: ${JSON.stringify(second.text)} crosses the separator (${second.left} < ${measured.separator.right})`);
          if (measured.rowBox && (measured.values.some(value => value.right > measured.rowBox.right + 0.5) || measured.values.some(value => value.left < measured.rowBox.left - 0.5))) {
            failures.push(`${where} ${state}: an R value paints outside its row`);
          }
        }
        // The box each value reserves must be the same with the mask and with
        // the real figure: that is what keeps the pair's wrap decision fixed.
        for (const index of [0, 1]) {
          const offBox = result.off.values[index];
          const onBox = result.on.values[index];
          if (Math.abs(offBox.width - onBox.width) > 0.5) {
            failures.push(`${where}: R value ${index} box is ${offBox.width} off vs ${onBox.width} on`);
          }
        }
      }
    }
    // Both app fonts, at the reported width: the reservation is in `ch`, so it
    // must follow the face rather than a pixel width.
    for (const theme of ["mono", "serif"]) {
      await cdp("Emulation.setDeviceMetricsOverride", { width: 1200, height: 1000, deviceScaleFactor: 1, mobile: false });
      const result = await evaluate(`runPrivacyLayoutCases(1200, ${JSON.stringify(theme)}, "default")`);
      results.push(result);
      const where = `1200px ${theme}`;
      if (!result.off || !result.on) { failures.push(`${where}: Trade Detail not found`); continue; }
      if (Math.round(result.off.card) !== Math.round(result.on.card)) failures.push(`${where}: card ${result.off.card} -> ${result.on.card} px`);
      for (const [index, offRow] of result.off.rows.entries()) {
        const onRow = result.on.rows[index];
        if (Math.round(offRow.height) !== Math.round(onRow.height)) failures.push(`${where}: "${offRow.label}" ${offRow.height} -> ${onRow.height} px`);
      }
      if (result.off.rText !== result.on.rText) failures.push(`${where}: R changed with privacy on`);
      for (const row of result.on.moneyRows) if (row.text !== "\u2022\u2022\u2022\u2022") failures.push(`${where}: ${row.label} not masked`);
      for (const [index, offRow] of result.off.moneyRows.entries()) {
        const onRow = result.on.moneyRows[index];
        if (offRow.width !== null && onRow.width !== null && Math.abs(offRow.width - onRow.width) > 0.5) failures.push(`${where}: ${offRow.label} box ${offRow.width} off vs ${onRow.width} on`);
      }
    }

    await writeFile(path.join(dir, "privacy-layout-results.json"), JSON.stringify(results, null, 2));
    console.log(JSON.stringify({ artifacts: dir, results }, null, 2));
    assert.ok(failures.length === 0, "Execution & Risk moved or an R value escaped its box when privacy was toggled:\n" + failures.join("\n"));
  } finally {
    socket?.close(); child.kill("SIGTERM");
    await new Promise(resolve => { if (child.exitCode !== null) resolve(); else child.once("exit", resolve); });
  }
});
