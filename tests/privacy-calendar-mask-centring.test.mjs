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
 * On the calendar, a masked dollar must sit where the real dollar sat.
 *
 * The calendar centres its figures with flexbox, so a day's Net shares the day
 * number's centre line. The mask is shorter than the figure it replaces while
 * its box keeps the figure's width, and the box's text used to start at the
 * box's left edge: the dots landed half the difference to the left of the day
 * number, further left the wider the hidden figure — which is why the widest
 * cell in the month (Monday 30, "-$96.00") was the one Hugo saw.
 *
 * The first case here is the contract in the stylesheet, so it runs everywhere;
 * the second measures the real widget in Chromium.
 */

const root = path.resolve(import.meta.dirname, "..");
const MASK = "\u2022\u2022\u2022\u2022";

test("the calendar's figures centre their text and cap the reservation at the cell", async () => {
  const css = await readFile(path.join(root, "styles.css"), "utf8");
  const rule = css.match(
    /\.tj-pcal-val\.tj-money\s*,\s*\.tj-pcal-wkpnl\.tj-money\s*\{([^}]*)\}/
  )?.[1];
  assert.ok(rule, "the day figure and the week figure share one rule");
  assert.match(
    rule,
    /text-align:\s*center\s*;/,
    "the mask is centred inside the box that keeps the figure's width, not left-aligned in it"
  );
  assert.match(
    rule,
    /min-width:\s*min\(/,
    "the reserved width is capped rather than added to the cell"
  );
  assert.match(rule, /,\s*100%\s*\)\s*;/, "the cap is the cell's own width");
});

const chromium = process.env.CHROMIUM_BIN || "chromium";
const available = chromiumAvailable();

/** Home's calendar is drawn into a card body; the card is what it adapts to. */
const CASES = [
  { width: 460, theme: "", weekends: false, where: "narrow card, five columns" },
  { width: 460, theme: "light", weekends: false, where: "narrow card, five columns, light" },
  { width: 460, theme: "", weekends: true, where: "narrow card, seven columns" },
  { width: 460, theme: "light", weekends: true, where: "narrow card, seven columns, light" },
  { width: 900, theme: "", weekends: false, where: "normal width" },
  { width: 900, theme: "light", weekends: false, where: "normal width, light" },
  { width: 900, theme: "mono", weekends: true, where: "normal width, mono, seven columns" },
];

test("a masked calendar figure is centred exactly where the real figure was", { timeout: 180000, skip: available ? false : "Chromium required" }, async () => {
  const dir = process.env.PRIVACY_LAYOUT_ARTIFACTS || await mkdtemp(path.join(tmpdir(), "calendar-centring-"));
  await mkdir(dir, { recursive: true });
  const profile = await mkdtemp(path.join(tmpdir(), "calendar-centring-profile-"));
  const bundle = await build({
    entryPoints: [path.join(root, "tests/support/privacy-calendar-centring-browser.ts")],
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
        export const setTooltip = () => {};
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
    for (const kase of CASES) {
      await cdp("Emulation.setDeviceMetricsOverride", { width: Math.max(kase.width, 980), height: 1000, deviceScaleFactor: 1, mobile: false });
      const where = `${kase.where} (${kase.width}px ${kase.theme || "default"})`;
      const result = await evaluate(`runCalendarCentring(${kase.width}, ${JSON.stringify(kase.theme)}, ${kase.weekends})`);
      results.push(result);

      const rows = [
        ...result.off.days.map((c, i) => ({ kind: "day", i, off: c, on: result.on.days[i] })),
        ...result.off.weeks.map((c, i) => ({ kind: "week", i, off: c, on: result.on.weeks[i] })),
      ];
      if (!rows.length) failures.push(`${where}: the calendar drew no figures to measure`);
      const realTexts = result.off.days.map((c) => c.value);
      for (const real of ["-$96.00", "+$220", "+$1,234", "-$45.50", "+$9,875"]) {
        if (!realTexts.includes(real)) failures.push(`${where}: the fixture no longer prints ${real} (got ${realTexts.join(", ")})`);
      }
      if (result.off.weeks[0]?.value !== "+$11K") failures.push(`${where}: the week figure is ${result.off.weeks[0]?.value}, not +$11K`);

      for (const row of rows) {
        const label = `${where} ${row.kind} ${row.kind === "week" ? `week ${row.off.week} ` : ""}"${row.off.value}"`;
        if (!row.on) { failures.push(`${label}: the masked render is missing`); continue; }
        if (row.on.value !== MASK) failures.push(`${label}: the figure is not the mask: ${JSON.stringify(row.on.value)}`);
        if (row.on.display === "none") continue;
        // The mask sits on the cell's centre line, and — for a day — on the day
        // number's.
        if (Math.abs(row.on.text.cx - row.on.cell.cx) > 1) {
          failures.push(`${label}: the mask's centre is ${row.on.text.cx} against the cell's ${row.on.cell.cx}`);
        }
        if (row.on.num && Math.abs(row.on.text.cx - row.on.num.cx) > 1) {
          failures.push(`${label}: the mask's centre is ${row.on.text.cx} against the day number's ${row.on.num.cx}`);
        }
        if (Math.abs(row.off.text.cx - row.off.cell.cx) > 1) {
          failures.push(`${label}: the real figure is ${row.off.text.cx} against the cell's ${row.off.cell.cx}`);
        }
        // Same vertical position: the mask replaces the figure, it does not move.
        if (Math.abs(row.on.text.cy - row.off.text.cy) > 0.5) {
          failures.push(`${label}: the mask's line is at ${row.on.text.cy}, the figure's at ${row.off.text.cy}`);
        }
        // The cell keeps the size it had with the figure showing.
        if (Math.abs(row.on.cell.w - row.off.cell.w) > 0.5 || Math.abs(row.on.cell.h - row.off.cell.h) > 0.5) {
          failures.push(`${label}: the cell is ${row.on.cell.w}x${row.on.cell.h}, was ${row.off.cell.w}x${row.off.cell.h}`);
        }
        // The reservation never leaves the cell: it is capped at the cell's
        // inner width and clipped there instead of hanging out of the card.
        if (row.on.box.w > row.on.inner + 0.5) {
          failures.push(`${label}: the mask's box is ${row.on.box.w} wide in a ${row.on.inner} cell`);
        }
        if (row.on.box.x < row.on.cell.x - 0.01 || row.on.box.x + row.on.box.w > row.on.cell.x + row.on.cell.w + 0.01) {
          failures.push(`${label}: the mask's box (${row.on.box.x}..${row.on.box.x + row.on.box.w}) leaves the cell (${row.on.cell.x}..${row.on.cell.x + row.on.cell.w})`);
        }
      }
    }
    await writeFile(path.join(dir, "calendar-centring-results.json"), JSON.stringify(results, null, 2));
    console.log(JSON.stringify({ artifacts: dir }, null, 2));
    assert.ok(failures.length === 0, "a masked calendar figure is not where its dollar was:\n" + failures.join("\n"));
  } finally {
    socket?.close(); child.kill("SIGTERM");
    await new Promise(resolve => { if (child.exitCode !== null) resolve(); else child.once("exit", resolve); });
  }
});
