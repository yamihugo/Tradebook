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
    assert.ok(masked?.initial && open?.initial, "the dialog must open from the head button");
    assert.ok(masked?.closed && open?.closed, "Escape must close the dialog");
    assert.ok(masked.pageStillThere, "closing the dialog must leave the trade page alone");

    for (const entry of [masked, open]) {
      assert.equal(entry.initial.title, "Export review page");
      assert.equal(entry.initial.role, "dialog");
      assert.equal(entry.initial.modal, "true");
      assert.equal(entry.initial.ariaLabel, "Export review page");

      // Format: PNG, JPG, copy. Nothing else.
      assert.deepEqual(entry.initial.formats, [
        { label: "PNG", aria: "Download PNG" },
        { label: "JPG", aria: "Download JPG" },
        { label: "Copy", aria: "Copy image" },
      ]);
      assert.deepEqual(entry.initial.includes, [
        { label: "Prints", checked: "true" },
        { label: "Written review", checked: "true" },
        { label: "Execution & Risk", checked: "true" },
      ]);
      assert.equal(entry.initial.scale, "2x");
      assert.deepEqual(entry.initial.absent, { orientation: false, theme: false, size: false, tradeCard: false });
      assert.equal(entry.initial.preview.width, 3840, "the 2x preview is not the saved size");
      assert.ok(entry.initial.preview.height > 600);
      assert.equal(entry.initial.preview.label, "Preview of the exported page: the header, Execution & Risk, Review, the prints.");
      assert.match(entry.initial.status, /1920 × \d+ at 2x — 3840 × \d+ pixels/);

      // Each include switch removes its section and re-flows the page.
      assert.deepEqual(entry.toggles.map((toggle) => toggle.label), ["Prints", "Written review", "Execution & Risk"]);
      for (const toggle of entry.toggles) {
        assert.equal(toggle.changed, true, `${toggle.label} off did not change the page`);
        assert.ok(!toggle.sections.includes(toggle.away), `${toggle.label} off still shows ${toggle.away}`);
      }
      assert.equal(entry.toggles[0].sections, "Preview of the exported page: the header, Execution & Risk, Review.");
      assert.equal(entry.toggles[1].sections, "Preview of the exported page: the header, Execution & Risk, the prints.");
      assert.equal(entry.toggles[2].sections, "Preview of the exported page: the header, Review, the prints.");

      // All three off is a short, deliberate page, not a hole.
      assert.equal(entry.allOff.sections, "Preview of the exported page: the header.");
      assert.ok(entry.allOff.height < 320, `all off left a page-shaped hole (${entry.allOff.height})`);

      // Scale: 2x by default, 1x halves the pixels and keeps the composition.
      assert.equal(entry.scale.default.pressed, "true");
      assert.equal(entry.scale.default.width, 3840);
      assert.equal(entry.scale.one.pressed, "true");
      assert.equal(entry.scale.one.width, 1920);
      assert.equal(entry.scale.one.height, entry.scale.default.height / 2);
      assert.equal(entry.scale.back, 3840);
    }

    // Privacy on: masked by default, the switch cannot move, and it says why.
    assert.equal(masked.initial.money.checked, "false");
    assert.equal(masked.initial.money.disabled, "true");
    assert.match(masked.initial.money.help, /privacy mode is on/i);
    assert.match(masked.initial.money.help, /cannot be un-masked later/);
    assert.equal(masked.money.after, "false", "privacy mode must keep the money switch from moving");
    assert.equal(masked.money.disabled, "true");
    assert.equal(masked.money.pictureChanged, false, "a locked switch must not change the picture");

    // Privacy off: still off by default, operable, and turning it on changes
    // the picture; the copy says a saved picture cannot be un-masked.
    assert.equal(open.initial.money.checked, "false", "money must start hidden even when privacy is off");
    assert.equal(open.initial.money.disabled, "false");
    assert.match(open.initial.money.help, /stay hidden/i);
    assert.match(open.initial.money.help, /cannot be un-masked later/);
    assert.equal(open.money.after, "true", "the money switch must be operable when privacy is off");
    assert.match(open.money.help, /readable in the picture/);
    assert.equal(open.money.pictureChanged, true, "including money must change the picture");

    console.log(`Real Chromium: export dialog opened from the head button in both privacy states; only format, includes, money and scale offered; each switch re-flowed the preview; ${masked.initial.preview.width} × ${masked.initial.preview.height} preview at 2x. Artifacts: ${dir}`);
  } finally {
    socket?.close();
    child.kill("SIGTERM");
  }
});
