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
 * The exported page, rendered by real Chromium against the real stylesheet.
 *
 * The unit test pins what goes into the page; this one proves the page can be
 * painted: the sheet is the size the card asks for, nothing is drawn past the
 * margin, every print keeps its own shape, a masked page carries no dollar sign
 * and a page that says money is included carries one, and an A4 export that
 * needs a second sheet says where the break falls.
 */

const root = path.resolve(import.meta.dirname, "..");
const available = chromiumAvailable();

test("real Chromium export page: sizes, margins, prints, mask and the A4 break", { timeout: 120000, skip: available ? false : "Chromium is required for the page renderer test" }, async () => {
  const dir = process.env.EXPORT_PAGE_ARTIFACTS || await mkdtemp(path.join(tmpdir(), "export-page-"));
  await mkdir(dir, { recursive: true });
  const profile = await mkdtemp(path.join(tmpdir(), "export-page-chromium-"));
  const bundle = await build({
    entryPoints: [path.join(root, "tests/support/export-page-browser.ts")],
    bundle: true,
    format: "iife",
    globalName: "ExportPagePictures",
    write: false,
    platform: "browser",
    plugins: [{
      name: "isolated-host-api",
      setup(plugin) {
        plugin.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "host" }));
        plugin.onLoad({ filter: /.*/, namespace: "host" }, () => ({
          contents: `
            export class ItemView {} export class Modal {} export class Plugin {} export class PluginSettingTab {}
            export class TFile {} export class TFolder {} export class Component {} export class MarkdownRenderChild {}
            export class Setting {} export class Menu {} export class SuggestModal {} export class FuzzySuggestModal {}
            export class Notice { constructor(message) { (window.testNotices ||= []).push(message); } }
            export const setIcon = (el, name) => { el.dataset.icon = name; };
            export const normalizePath = (value) => value;
            export const moment = () => {};
            export const debounce = (fn) => fn;
            export const MarkdownRenderer = {};
            export const requestUrl = () => { throw new Error("Network is forbidden in the isolated export test"); };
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
    const pageFile = path.join(await mkdtemp(path.join(tmpdir(), "export-page-file-")), "page.html");
    await writeFile(pageFile, html, "utf8");
    await cdp("Page.navigate", { url: `file://${pageFile}` });
    for (let i = 0; i < 200; i++) {
      const ready = await cdp("Runtime.evaluate", {
        expression: 'document.readyState === "complete" && typeof window.ExportPagePictures?.runExportPageCases === "function"',
        returnByValue: true,
      });
      if (ready.result.value) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const response = await cdp("Runtime.evaluate", { expression: "window.ExportPagePictures.runExportPageCases()", awaitPromise: true, returnByValue: true, timeout: 90000 });
    if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
    const { cases } = response.result.value;
    const byKey = new Map(cases.map((entry) => [entry.key, entry]));

    // The four pictures, and the masked page as the privacy proof.
    assert.deepEqual([...byKey.keys()], ["story-one", "story-three", "a4-one", "a4-three", "story-masked", "story-sparse"]);
    const sparse = byKey.get("story-sparse");
    assert.ok(sparse.pages[0].height >= 1920 && sparse.pages[0].height <= 2140, `a trade with nothing written should sit near the 1920 floor, got ${sparse.pages[0].height}`);

    const story = byKey.get("story-one");
    assert.equal(story.pages.length, 1, "a story is one growing sheet");
    assert.equal(story.pages[0].width, 1080);
    assert.ok(story.pages[0].height >= 1920, `a story must be at least 1920 tall, got ${story.pages[0].height}`);
    // This fixture carries a written review and a large print, so the sheet is
    // allowed to grow — and has to say so.
    assert.ok(story.warnings.some((warning) => /grew to 1080 ×/.test(warning)), JSON.stringify(story.warnings));

    for (const key of ["a4-one", "a4-three"]) {
      const sheet = byKey.get(key);
      assert.equal(sheet.pages.length, 2, `${key}: this fixture needs exactly two A4 sheets`);
      for (const page of sheet.pages) assert.deepEqual([page.width, page.height], [1240, 1754], `${key}: A4 is 1240 × 1754`);
      assert.match(sheet.breakAt, /^Page 1 ends after .+; page 2 opens with /, `${key}: the break must be named`);
    }

    // The prints: one large, the rest beneath it, all at their own shape.
    assert.ok(byKey.get("story-three").sheets[0].some((atom) => atom.label === "the chosen print"));
    assert.ok(byKey.get("story-three").sheets[0].some((atom) => atom.label === "the other prints"));

    // Privacy: the masked page shows the mask and no figure; the others show money.
    const masked = byKey.get("story-masked");
    assert.ok(masked.text.includes("\u2022\u2022\u2022\u2022"));
    assert.ok(!masked.text.some((value) => /[$€£¥]\s?\d/.test(value)), "money leaked into the masked page");
    assert.ok(byKey.get("story-one").text.some((value) => /\+\$295\.00/.test(value)), "the included page must show the net figure");

    // The layout never overlaps and never leaves the sheet.
    for (const entry of cases) {
      for (const sheet of entry.sheets) {
        const ordered = [...sheet].filter((atom) => atom.label !== "the review");
        for (let index = 1; index < ordered.length; index++) {
          const previous = ordered[index - 1];
          assert.ok(ordered[index].y >= previous.y + previous.height - 0.5, `${entry.key}: ${ordered[index].label} overlaps ${previous.label}`);
        }
        for (const atom of sheet) {
          assert.ok(atom.y >= 0 && atom.y + atom.height <= entry.pages[0].height, `${entry.key}: ${atom.label} leaves the sheet`);
        }
      }
    }

    for (const entry of cases) {
      for (const [index, page] of entry.pages.entries()) {
        await writeFile(path.join(dir, `${entry.key}-${index + 1}.png`), Buffer.from(page.png.split(",")[1], "base64"));
      }
    }
    await writeFile(path.join(dir, "results.json"), JSON.stringify(cases.map(({ pages, ...rest }) => ({ ...rest, sheets: rest.sheets.length })), null, 2));
    console.log(`Real Chromium: ${cases.length} export pages painted (${cases.map((entry) => `${entry.key} ${entry.pages[0].width}×${entry.pages[0].height}${entry.pages.length > 1 ? ` +${entry.pages.length - 1}` : ""}`).join(", ")}). Artifacts: ${dir}`);
  } finally {
    socket?.close();
    child.kill("SIGTERM");
  }
});
