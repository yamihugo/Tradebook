import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chromiumAvailable, chromiumBin } from "./support/chromium.mjs";
import { mkdtemp, readFile, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { build } from "esbuild";
import WebSocket from "ws";

/**
 * The export dialog around the page: the one promise a picture cannot show.
 *
 * When privacy mode is on, the export starts masked, the switch is off, and the
 * dialog says a saved picture cannot be un-masked later. This runs the real
 * Trade Detail view in Chromium, opens the real dialog and reads the live DOM.
 */

const root = path.resolve(import.meta.dirname, "..");
const available = chromiumAvailable();

test("real Chromium export dialog: privacy starts off and says what a picture cannot undo", { timeout: 120000, skip: available ? false : "Chromium is required for the dialog test" }, async () => {
  const dir = process.env.EXPORT_DIALOG_ARTIFACTS || await mkdtemp(path.join(tmpdir(), "export-dialog-"));
  await mkdir(dir, { recursive: true });
  const profile = await mkdtemp(path.join(tmpdir(), "export-dialog-chromium-"));
  const icons = JSON.parse(await readFile(path.join(root, "tests/support/lucide-icons.json"), "utf8"));
  const bundle = await build({
    entryPoints: [path.join(root, "tests/support/export-dialog-browser.ts")],
    bundle: true,
    format: "iife",
    globalName: "ExportDialog",
    write: false,
    platform: "browser",
    loader: { ".png": "dataurl" },
    plugins: [{
      name: "export-dialog-host",
      setup(plugin) {
        plugin.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "host" }));
        plugin.onLoad({ filter: /.*/, namespace: "host" }, () => ({
          contents: `
            export class App {}
            export class Modal {}
            export class Plugin {}
            export class PluginSettingTab {}
            export class Setting {}
            export class Menu {}
            export class SuggestModal {}
            export class FuzzySuggestModal {}
            export class Component {}
            export class MarkdownRenderChild {}
            export class TFile {}
            export class TFolder {}
            export class Notice { constructor(message) { (window.testNotices ||= []).push(message); } }
            export class ItemView {
              constructor(leaf) { this.leaf = leaf; this.app = leaf.app; this.contentEl = leaf.contentEl; }
            }
            const ICONS = ${JSON.stringify(icons)};
            export const setIcon = (el, name) => {
              const nodes = ICONS[name];
              if (!nodes) return;
              el.dataset.icon = name;
              const NS = "http://www.w3.org/2000/svg";
              const svg = document.createElementNS(NS, "svg");
              svg.setAttribute("viewBox", "0 0 24 24");
              svg.setAttribute("fill", "none");
              svg.setAttribute("stroke", "currentColor");
              svg.setAttribute("aria-hidden", "true");
              for (const [tag, attrs] of nodes) {
                const child = document.createElementNS(NS, tag);
                for (const [key, value] of Object.entries(attrs)) child.setAttribute(key, String(value));
                svg.append(child);
              }
              el.replaceChildren(svg);
            };
            export const normalizePath = (value) => value;
            export const moment = () => {};
            export const debounce = (fn) => fn;
            export const MarkdownRenderer = {};
            export const requestUrl = () => { throw new Error("Network forbidden"); };
            export const Platform = { isDesktop: true, isMobile: false };
          `,
        }));
      },
    }],
  });
  const child = spawn(chromiumBin(), [
    "--headless=new",
    "--no-sandbox",
    "--disable-gpu",
    "--disable-dev-shm-usage",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-networking",
    "--hide-scrollbars",
    "--font-render-hinting=none",
    "--force-color-profile=srgb",
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    "about:blank",
  ], { stdio: "ignore" });
  let socket;
  const pending = new Map();
  let id = 0;
  try {
    let port;
    for (let i = 0; i < 100; i++) {
      try { port = (await readFile(path.join(profile, "DevToolsActivePort"), "utf8")).split("\n")[0]; break; } catch { await new Promise((resolve) => setTimeout(resolve, 100)); }
    }
    assert.ok(port, "Isolated Chromium did not start");
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const target = targets.find((entry) => entry.type === "page");
    socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.once("open", resolve); socket.once("error", reject); });
    socket.on("message", (raw) => {
      const response = JSON.parse(String(raw));
      const entry = pending.get(response.id);
      if (!entry) return;
      pending.delete(response.id);
      if (response.error) entry.reject(new Error(JSON.stringify(response.error)));
      else entry.resolve(response.result);
    });
    const cdp = (method, params = {}) => new Promise((resolve, reject) => {
      const next = ++id;
      pending.set(next, { resolve, reject });
      socket.send(JSON.stringify({ id: next, method, params }));
    });
    await cdp("Page.enable");
    await cdp("Runtime.enable");
    await cdp("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
    const css = await readFile(path.join(root, "styles.css"), "utf8");
    const hostCss = await readFile(path.join(root, "tests/support/obsidian-host.css"), "utf8");
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>${hostCss}</style><style>${css}</style></head><body class="theme-dark"><script>${bundle.outputFiles[0].text}</script></body></html>`;
    const pageFile = path.join(await mkdtemp(path.join(tmpdir(), "export-dialog-file-")), "dialog.html");
    await writeFile(pageFile, html, "utf8");
    await cdp("Page.navigate", { url: `file://${pageFile}` });
    for (let i = 0; i < 200; i++) {
      const ready = await cdp("Runtime.evaluate", {
        expression: 'document.readyState === "complete" && typeof window.ExportDialog?.runDialogCases === "function"',
        returnByValue: true,
      });
      if (ready.result.value) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const response = await cdp("Runtime.evaluate", { expression: "window.ExportDialog.runDialogCases()", awaitPromise: true, returnByValue: true, timeout: 90000 });
    if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
    const { cases } = response.result.value;
    await writeFile(path.join(dir, "dialog.json"), JSON.stringify(cases, null, 2));

    const masked = cases.find((entry) => entry.privacy);
    const open = cases.find((entry) => !entry.privacy);
    assert.ok(masked?.opened && open?.opened, "the dialog must open from the trade page");
    assert.equal(masked.title, "Export review page");

    // Privacy on: masked by default, and the copy says a picture cannot be undone.
    assert.equal(masked.money.before, "false", "privacy mode must start the export masked");
    assert.match(masked.money.help, /hidden/i);
    assert.match(masked.money.help, /cannot be un-masked later/);
    // The switch is a real decision: it can be turned on, and then it says so.
    assert.equal(masked.money.after, "true", "the money switch must be operable");
    assert.match(masked.money.helpAfter, /readable in the picture/);
    assert.match(masked.money.helpAfter, /cannot be un-masked later/);

    // Privacy off: the page starts as the app shows it.
    assert.equal(open.money.before, "true");
    assert.match(open.money.help, /cannot be un-masked later/);

    // One flag each, and the theme starts as the app's own.
    assert.equal(masked.size, "Story");
    assert.equal(masked.theme, masked.appTheme);
    assert.equal(masked.theme, "Dark");

    // A real page is painted into the dialog, at the frame's own width.
    assert.ok(masked.preview, "the dialog must show the page it is about to save");
    assert.equal(masked.preview.width, 1080);
    assert.ok(masked.preview.height >= 1920);
    assert.equal(masked.pages, 1);

    assert.equal(masked.closed, true, "Escape must close the dialog");
    console.log(`Real Chromium: export dialog opened in both privacy states; masked by default, ${masked.preview.width} × ${masked.preview.height} preview painted. Artifacts: ${dir}`);
  } finally {
    socket?.close();
    child.kill("SIGTERM");
  }
});
