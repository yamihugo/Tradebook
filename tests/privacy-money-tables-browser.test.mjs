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
 * A masked dollar must not move a column in either auto-layout money table.
 *
 * The Trade Log is laid out from a <colgroup>; these two are not. Their columns
 * are sized from their cells, so a four-bullet mask where a wider figure used to
 * be redistributes the table's whole width — the mask moves headers that have
 * nothing to do with money. A `min-width` on the `<td>` does nothing here: the
 * cell's own content has to reserve the figure's width.
 *
 * The fixtures carry a value wider than the header it sits under on purpose
 * (`+$10,000.00` under "P&L", `+$1,234,567.89` under "Net"). With a small value
 * the header dominates and the defect is invisible.
 *
 * Measured in headless Chromium with the repo's styles.css, because jsdom has no
 * layout: every `th` and every body cell must keep its x and width when privacy
 * is toggled, the mask must be the only thing on screen, and the points, size
 * and prices in the same rows must stay readable.
 */

const root = path.resolve(import.meta.dirname, "..");
const chromium = process.env.CHROMIUM_BIN || "chromium";
const available = chromiumAvailable();

const EXEC_WIDTHS = [800, 1000, 1200, 1400, 1600];
const LEDGER_WIDTHS = [1100, 1500];
const THEMES = ["", "light", "mono", "serif"];
// +$250.00 is the value the first report measured; +$10,000.00 is wider than
// the "P&L" header itself, so a mask that drops the reservation cannot hide
// behind the header.
const EXEC_PNLS = [250, 10000];
const TOLERANCE = 0.5;
const MASK = "\u2022\u2022\u2022\u2022";

const sameCells = (where, label, off, on, failures) => {
  if (!off || !on) {
    failures.push(`${where}: ${label} missing on one side`);
    return;
  }
  if (off.length !== on.length) {
    failures.push(`${where}: ${label} has ${off.length} rows off vs ${on.length} on`);
    return;
  }
  off.forEach((row, r) => {
    if (row.length !== on[r].length) {
      failures.push(`${where}: ${label} row ${r} has ${row.length} cells off vs ${on[r].length} on`);
      return;
    }
    row.forEach((cell, c) => {
      const other = on[r][c];
      if (Math.abs(cell.left - other.left) > TOLERANCE || Math.abs(cell.width - other.width) > TOLERANCE) {
        failures.push(
          `${where}: ${label} cell ${r}.${c} ${cell.left}/${cell.width} off vs ${other.left}/${other.width} on`
        );
      }
    });
  });
};

test("the auto-layout money tables keep every column when privacy is toggled", { timeout: 180000, skip: available ? false : "Chromium required" }, async () => {
  const dir = process.env.PRIVACY_LAYOUT_ARTIFACTS || await mkdtemp(path.join(tmpdir(), "money-tables-"));
  await mkdir(dir, { recursive: true });
  const profile = await mkdtemp(path.join(tmpdir(), "money-tables-profile-"));
  const bundle = await build({
    entryPoints: [path.join(root, "tests/support/privacy-money-tables-browser.ts")],
    bundle: true, format: "iife", write: false, platform: "browser",
    loader: { ".png": "dataurl" },
    plugins: [{ name: "synthetic-host-only", setup(b) {
      b.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "host" }));
      b.onLoad({ filter: /.*/, namespace: "host" }, () => ({ contents: `
        export class ItemView { constructor(leaf) { this.leaf=leaf; this.app=leaf?.app ?? {}; this.contentEl=leaf?.contentEl ?? document.createElement("div"); } }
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

    const check = (where, off, on) => {
      if (!off.geometry || !on.geometry) { failures.push(`${where}: table not found`); return; }
      const a = off.geometry;
      const b = on.geometry;
      if (!a.dollars) failures.push(`${where}: privacy off shows no dollar at all`);
      if (b.dollars) failures.push(`${where}: a dollar survives with privacy on`);
      if (Math.abs(a.width - b.width) > TOLERANCE) failures.push(`${where}: table ${a.width} off vs ${b.width} on`);
      if (Math.abs(a.height - b.height) > TOLERANCE) failures.push(`${where}: table height ${a.height} off vs ${b.height} on`);
      if (a.rows.length !== b.rows.length) {
        failures.push(`${where}: ${a.rows.length} rows off vs ${b.rows.length} on`);
      } else {
        a.rows.forEach((h, i) => {
          if (Math.abs(h - b.rows[i]) > TOLERANCE) failures.push(`${where}: row ${i} height ${h} off vs ${b.rows[i]} on`);
        });
      }
      sameCells(where, "header", a.head, b.head, failures);
      sameCells(where, "body", a.body, b.body, failures);
      if (a.money.length !== b.money.length) {
        failures.push(`${where}: ${a.money.length} money cells off vs ${b.money.length} on`);
      }
      a.money.forEach((cell, i) => {
        const other = b.money[i];
        if (!other) return;
        if (other.text.includes("$")) failures.push(`${where}: cell ${i} still reads ${JSON.stringify(other.text)} with privacy on`);
        // The reservation is the real figure's own painted width, not a guess
        // several characters wide: a too-narrow box would paint over the next
        // column, and the old character-count rule was tens of px too wide.
        if (cell.px && !cell.text.includes(MASK)) {
          const reserved = Number.parseFloat(cell.px);
          if (Math.abs(reserved - cell.painted) > 1.5) {
            failures.push(`${where}: cell ${i} reserved ${reserved} px for a ${cell.painted} px figure`);
          }
        }
      });
      // Every money cell on screen is the mask, and the mask has a box of its
      // own — the reservation the table's layout uses.
      const masked = b.money.filter((cell) => cell.text === MASK);
      if (masked.length === 0) failures.push(`${where}: no masked money cell on screen`);
      for (const cell of masked) {
        if (!cell.boxed) failures.push(`${where}: the mask is not inside a money box (${JSON.stringify(cell.text)})`);
      }
      if (b.leaks.length) failures.push(`${where}: ${b.leaks.join(", ")} still carries a dollar`);
    };

    for (const theme of THEMES) {
      for (const pnl of EXEC_PNLS) {
        for (const width of EXEC_WIDTHS) {
          const where = `Trade Detail executions ${width}px ${theme || "default"} pnl ${pnl}`;
          await cdp("Emulation.setDeviceMetricsOverride", { width, height: 1200, deviceScaleFactor: 1, mobile: false });
          const off = await evaluate(`runExecTable(false, ${pnl}, ${JSON.stringify(theme)})`);
          const on = await evaluate(`runExecTable(true, ${pnl}, ${JSON.stringify(theme)})`);
          results.push(off, on);
          check(where, off, on);
          // The same rows keep their analysis detail: points and prices readable.
          const plain = (on.geometry?.money || []).filter((c) => !c.boxed).map((c) => c.text);
          if (!plain.some((t) => /2026-11-06/.test(t))) failures.push(`${where}: the date is not readable with privacy on`);
          if (!plain.some((t) => /\+\d+\.\d\d/.test(t))) failures.push(`${where}: the points/contract figure is not readable with privacy on`);
        }
      }
      for (const width of LEDGER_WIDTHS) {
        const where = `account ledger ${width}px ${theme || "default"}`;
        await cdp("Emulation.setDeviceMetricsOverride", { width, height: 1200, deviceScaleFactor: 1, mobile: false });
        const off = await evaluate(`runAccountLedger(false, 1234567.89, ${JSON.stringify(theme)})`);
        const on = await evaluate(`runAccountLedger(true, 1234567.89, ${JSON.stringify(theme)})`);
        results.push(off, on);
        check(where, off, on);
        const plain = (on.geometry?.money || []).filter((c) => !c.boxed).map((c) => c.text);
        if (!plain.some((t) => t.includes("→"))) failures.push(`${where}: the entry and exit prices are not readable with privacy on`);
        if (!plain.some((t) => /\d{1,3}(,\d{3})*\.\d\d/.test(t))) failures.push(`${where}: a price is not readable with privacy on`);
        if (!plain.some((t) => /^4$/.test(t))) failures.push(`${where}: the size is not readable with privacy on`);
      }
    }

    await writeFile(path.join(dir, "privacy-money-tables.json"), JSON.stringify(results, null, 2));
    console.log(JSON.stringify({ artifacts: dir, cases: results.length }, null, 2));
    assert.ok(failures.length === 0, "an auto-layout money table moved a column when privacy was toggled:\n" + failures.slice(0, 40).join("\n"));
  } finally {
    socket?.close(); child.kill("SIGTERM");
    await new Promise((r) => { if (child.exitCode !== null) r(); else child.once("exit", r); });
  }
});
