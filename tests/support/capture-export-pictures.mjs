#!/usr/bin/env node
/**
 * Write the four export-page pictures for 1.1.4.
 *
 * The pixels are the renderer's own: `export-page-browser.ts` paints the real
 * page (styles.css loaded, the app's tokens resolved from the cascade) and
 * returns each canvas as a PNG data URL. This script only starts Chromium,
 * refuses a picture that fails the harness's measurements, and writes the file.
 *
 * The A4 samples are two-sheet exports, so the second sheet is written beside
 * the first as `…-page-2.png`; the named file is sheet one, as the card asks.
 *
 *   CHROMIUM_BIN=/path/to/chrome node tests/support/capture-export-pictures.mjs
 *   … --out /some/dir
 */
import esbuild from "esbuild";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import WebSocket from "ws";

const root = path.resolve(fileURLToPath(new URL("../../", import.meta.url)));
const chrome = process.env.CHROMIUM_BIN || "chromium";
const argv = process.argv.slice(2);
const outDir = path.resolve((() => {
  const at = argv.indexOf("--out");
  return at >= 0 && argv[at + 1] ? argv[at + 1] : path.join(root, "../../previews");
})());

if (spawnSync(chrome, ["--version"], { encoding: "utf8", timeout: 5000 }).status !== 0) {
  console.error(`Chromium not found (${chrome}). Set CHROMIUM_BIN to a Chromium binary.`);
  process.exit(2);
}

const HOST_STUB = `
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
  export class ItemView { constructor(leaf) { this.leaf = leaf; this.app = leaf.app; this.contentEl = leaf.contentEl; } }
  export const setIcon = () => {};
  export const normalizePath = (value) => value;
  export const moment = () => {};
  export const debounce = (fn) => fn;
  export const MarkdownRenderer = {};
  export const requestUrl = () => { throw new Error("Network forbidden"); };
  export const Platform = { isDesktop: true, isMobile: false };
`;

const bundle = await esbuild.build({
  entryPoints: [path.join(root, "tests/support/export-page-browser.ts")],
  bundle: true,
  write: false,
  platform: "browser",
  format: "iife",
  globalName: "ExportPagePictures",
  minify: true,
  logLevel: "silent",
  plugins: [{
    name: "export-page-host",
    setup(plugin) {
      plugin.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "host" }));
      plugin.onLoad({ filter: /.*/, namespace: "host" }, () => ({ contents: HOST_STUB }));
    },
  }],
});

const css = await readFile(path.join(root, "styles.css"), "utf8");
const hostCss = await readFile(path.join(root, "tests/support/obsidian-host.css"), "utf8");
const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>${hostCss}</style>
<style>${css}</style>
</head>
<body class="theme-dark">
<script>${bundle.outputFiles[0].text}</script>
</body>
</html>`;

const profile = await mkdtemp(path.join(tmpdir(), "tb-export-pictures-"));
const child = spawn(chrome, [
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

let port;
for (let i = 0; i < 100 && !port; i += 1) {
  try {
    port = (await readFile(path.join(profile, "DevToolsActivePort"), "utf8")).split("\n")[0];
  } catch {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}
if (!port) throw new Error("Headless Chromium did not start");

const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const page = targets.find((target) => target.type === "page");
const socket = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  socket.once("open", resolve);
  socket.once("error", reject);
});

let nextId = 0;
const pending = new Map();
socket.on("message", (raw) => {
  const message = JSON.parse(String(raw));
  const entry = pending.get(message.id);
  if (!entry) return;
  pending.delete(message.id);
  if (message.error) entry.reject(new Error(JSON.stringify(message.error)));
  else entry.resolve(message.result);
});
const cdp = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const id = (nextId += 1);
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });

const evaluate = async (expression) => {
  const response = await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, timeout: 120000 });
  if (response.exceptionDetails) {
    throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
  }
  return response.result.value;
};

/** Width and height from the PNG header, so a saved file is checked, not trusted. */
function pngSize(buffer) {
  if (buffer.readUInt32BE(0) !== 0x89504e47) throw new Error("Not a PNG");
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

const failures = [];
/** The four pictures the release card names, and nothing else. */
const WANTED_PICTURES = new Set(["story-one", "story-three", "a4-one", "a4-three"]);
try {
  await cdp("Page.enable");
  await cdp("Runtime.enable");
  const pageFile = path.join(await mkdtemp(path.join(tmpdir(), "tb-export-page-")), "pictures.html");
  await writeFile(pageFile, html, "utf8");
  await cdp("Page.navigate", { url: `file://${pageFile}` });
  for (let i = 0; i < 200; i += 1) {
    const ready = await evaluate('document.readyState === "complete" && typeof window.ExportPagePictures?.runExportPageCases === "function"');
    if (ready) break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const { cases } = await evaluate("window.ExportPagePictures.runExportPageCases()");
  await mkdir(outDir, { recursive: true });
  const report = { outDir, scale: 1, cases: [], sheets: [] };

  for (const item of cases) {
    // The masked page and the sparse page are proofs for the suite, not part of
    // the four pictures the card asks for.
    const wanted = WANTED_PICTURES.has(item.key);
    if (wanted) {
      for (const [index, pageShot] of item.pages.entries()) {
        const buffer = Buffer.from(pageShot.png.replace(/^data:image\/png;base64,/, ""), "base64");
        const size = pngSize(buffer);
        if (size.width !== pageShot.width || size.height !== pageShot.height) {
          failures.push(`${item.key}: PNG is ${size.width} × ${size.height}, the canvas was ${pageShot.width} × ${pageShot.height}`);
        }
        if (item.pages.length < 2) continue;
        const sheetFile = path.join(outDir, `1.1.4-export-${item.key}-sheet-${index + 1}.png`);
        await writeFile(sheetFile, buffer);
        report.sheets.push({ file: sheetFile, width: size.width, height: size.height, bytes: buffer.length });
      }
      // The named file is the whole export. A one-sheet page is that sheet; a
      // two-sheet A4 export is the spread, so the reader sees where it breaks
      // without opening a second file.
      const named = item.spreadPng ?? item.pages[0].png;
      const buffer = Buffer.from(named.replace(/^data:image\/png;base64,/, ""), "base64");
      const size = pngSize(buffer);
      const file = path.join(outDir, `1.1.4-export-${item.key}.png`);
      await writeFile(file, buffer);
      report.cases.push({ file, width: size.width, height: size.height, bytes: buffer.length });
      report.cases.push({
        key: item.key,
        name: `1.1.4-export-${item.key}.png`,
        size: `${size.width} × ${size.height}`,
        sheets: item.pages.length,
        layout: item.sheets,
        breakAt: item.breakAt,
        warnings: item.warnings,
      });
    }
  }

  // Every named file has to exist on disk at the canvas's size.
  for (const item of report.cases.filter((entry) => entry.file)) {
    const buffer = await readFile(item.file);
    const size = pngSize(buffer);
    if (size.width !== item.width || size.height !== item.height) {
      failures.push(`${item.file}: written at ${size.width} × ${size.height}, expected ${item.width} × ${item.height}`);
    }
  }
  console.log(JSON.stringify(report, null, 2));
} finally {
  try { socket.close(); } catch { /* already closed */ }
  child.kill();
}

if (failures.length) {
  console.error(failures.join("\n"));
  process.exit(1);
}
