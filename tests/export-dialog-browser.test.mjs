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
 * The export dialog around the page: what it offers, and what it promises.
 *
 * This runs the real Trade Detail view in Chromium, opens the real dialog and
 * reads the live DOM: the controls as a trader reads them, the per-print list
 * with its capture times and its one Main control, each switch and each choice
 * re-flowing the preview, a print whose file is gone saying so, privacy mode
 * owning the money switch, and the choices surviving a close and reopen.
 */

const root = path.resolve(import.meta.dirname, "..");
const available = chromiumAvailable();

test("real Chromium export dialog: pick the prints, read the controls, keep the promise", { timeout: 240000, skip: available ? false : "Chromium is required for the dialog test" }, async () => {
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
    const response = await cdp("Runtime.evaluate", { expression: "window.ExportDialog.runDialogCases()", awaitPromise: true, returnByValue: true, timeout: 180000 });
    if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
    const { cases } = response.result.value;
    await writeFile(path.join(dir, "dialog.json"), JSON.stringify(cases, null, 2));

    // Photograph the dialog itself: the controls as a trader reads them can only
    // be checked by eye, and this is the same DOM the assertions just read.
    if (process.env.EXPORT_DIALOG_ARTIFACTS) {
      await cdp("Runtime.evaluate", { expression: "window.ExportDialog.openDialogForPicture()", awaitPromise: true, returnByValue: true, timeout: 60000 });
      await new Promise((resolve) => setTimeout(resolve, 900));
      const shot = await cdp("Page.captureScreenshot", { format: "png" });
      await writeFile(path.join(dir, "dialog.png"), Buffer.from(String(shot.data), "base64"));
    }

    const masked = cases.find((entry) => entry.privacy);
    const open = cases.find((entry) => !entry.privacy);
    assert.ok(masked?.initial && open?.initial, "the dialog must open from the head button");
    assert.ok(masked?.closed && open?.closed, "Escape must close the dialog");
    assert.ok(masked.pageStillThere, "closing the dialog must leave the trade page alone");

    for (const entry of [masked, open]) {
      const where = entry.privacy ? "privacy on" : "privacy off";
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
      // The switches, as they read on screen.
      assert.deepEqual(entry.initial.includes, [
        { label: "Prints", checked: "true", desc: "The prints you pick below — each sized to the room it has, so two are both readable." },
        { label: "Written review", checked: "true", desc: "Self-rating, psychology, mistakes and your two prompts." },
        { label: "Execution & Risk", checked: "true", desc: "Entry and exit, contracts, P&L, R, stop, risk, fees, session, strategy." },
        { label: "Executions", checked: "true", desc: "Each fill's time, side, size, price, points and P&L, in its own card at the foot of the page." },
      ]);
      // The Prints line sizes by the room available; the old promise of "the
      // main one large, the others beneath it" is gone from the dialog.
      assert.doesNotMatch(entry.initial.includes[0].desc, /main one large|beneath/i);
      // The print list: every print, by name and capture time, all on, one Main.
      assert.deepEqual(entry.initial.prints.map((print) => print.name), ["Print 1", "Print 2", "Print 3"], where);
      assert.deepEqual(
        entry.initial.prints.map((print) => print.captured),
        ["Captured 2026-12-04, 10:12", "Captured 2026-12-04, 10:26", "Captured 2026-12-04, 10:41"],
        where,
      );
      assert.ok(entry.initial.prints.every((print) => print.thumb), "a print row has no thumbnail");
      assert.deepEqual(entry.initial.prints.map((print) => print.checked), ["true", "true", "true"], "every print starts on");
      assert.deepEqual(entry.initial.prints.map((print) => print.main.pressed), ["true", "false", "false"], "the first print leads until one is chosen");
      assert.ok(entry.initial.prints.every((print) => print.main.disabled === false), "a Main control is disabled on an included print");
      assert.equal(entry.initial.printHelp, "Choose which prints go on the page; the starred Main print is the one sized largest.");

      assert.deepEqual(entry.initial.absent, { orientation: false, theme: false, size: false, scale: false, tradeCard: false });
      // One quality: the preview canvas is the box it is shown in — its backing
      // store is that box × the display ratio, so no painted pixel is scaled by
      // CSS — and the status reports the file's own 3840 px.
      assert.equal(entry.initial.preview.width, Math.round(entry.initial.preview.cssWidth * entry.initial.preview.ratio), "the preview is not backed by the box it is shown in");
      assert.ok(entry.initial.preview.cssWidth > 400, `the preview is ${entry.initial.preview.cssWidth}px wide`);
      assert.ok(Math.abs(entry.initial.preview.cssWidth / entry.initial.preview.cssHeight - entry.initial.preview.width / entry.initial.preview.height) < 0.02, "the preview is not the page's shape");
      assert.equal(entry.initial.preview.label, "Preview of the exported page: the header, Execution & Risk, Review, the prints, Executions.");
      assert.equal(entry.initial.preview.prints, 3, "the preview did not draw the three prints");
      assert.match(entry.initial.status, /^3840 × \d+ pixels\.$/, "the dialog does not report the picture's own pixels");

      // Each switch removes its section and re-flows the page.
      assert.deepEqual(entry.toggles.map((toggle) => toggle.label), ["Prints", "Written review", "Execution & Risk", "Executions"]);
      for (const toggle of entry.toggles) {
        assert.equal(toggle.changed, true, `${toggle.label} off did not change the page`);
        assert.ok(!toggle.sections.includes(toggle.away), `${toggle.label} off still shows ${toggle.away}`);
      }
      assert.equal(entry.toggles[0].sections, "Preview of the exported page: the header, Execution & Risk, Review, Executions.");
      assert.equal(entry.toggles[1].sections, "Preview of the exported page: the header, Execution & Risk, the prints, Executions.");
      assert.equal(entry.toggles[2].sections, "Preview of the exported page: the header, Review, the prints, Executions.");
      assert.equal(entry.toggles[3].sections, "Preview of the exported page: the header, Execution & Risk, Review, the prints.");

      // ---- Picking the prints ----
      // One of three: only that print is drawn, and it leads the column.
      assert.deepEqual(entry.oneOfThree.prints.map((print) => print.checked), ["false", "true", "false"], where);
      assert.equal(entry.oneOfThree.drawn, 1, "one chosen print did not draw one print");
      assert.ok(entry.oneOfThree.sections.includes("the prints"), "one chosen print closed the prints column");
      // All three: three prints again.
      assert.equal(entry.allThree.drawn, 3, "three chosen prints did not draw three prints");
      // Two with the second set as the main print.
      assert.deepEqual(entry.twoSecondLead.prints.map((print) => print.main.pressed), ["false", "true", "false"], where);
      assert.equal(entry.twoSecondLead.drawn, 2, "two chosen prints did not draw two prints");
      assert.deepEqual(entry.twoSecondLead.prints.map((print) => print.checked), ["true", "true", "false"], where);
      // None chosen: the right column closes and the page is exactly the page
      // that "Prints off" produces.
      assert.equal(entry.none.drawn, 0, "no print chosen still drew a print");
      assert.ok(!entry.none.sections.includes("the prints"), "no print chosen left the prints column open");
      assert.equal(entry.none.height, entry.printsOffHeight, "no print chosen is not the same page as prints off");
      assert.equal(entry.none.prints.filter((print) => print.checked === "true").length, 0);
      // A print whose file is gone: the render survives and says which one.
      assert.equal(entry.missing.drawn, 1, "a missing print took the readable one with it");
      assert.ok(entry.missing.sections.includes("the prints"), "a missing print dropped the prints column");
      assert.match(entry.missing.status, /Print 2 could not be loaded/, "the dialog does not say which print is missing");
      // Everything off is a short, deliberate page, not a hole.
      assert.equal(entry.allOff.sections, "Preview of the exported page: the header.");
      assert.ok(entry.allOff.height < 400, `all off left a page-shaped hole (${entry.allOff.height})`);

      // ---- One quality, no switch to change it ----
      assert.equal(entry.quality.scaleControls, 0, "the dialog still offers an export scale");
      assert.equal(entry.quality.scaleButtons, 0, "1x/2x is still on the screen");
      assert.match(entry.quality.saved, /^3840×\d+$/, `the saved picture is not 3840 px wide (${entry.quality.saved})`);
      assert.doesNotMatch(entry.quality.hint, /1x/i, "the hint still talks about a 1x size");
      assert.equal(entry.quality.previewRatio, entry.initial.preview.ratio, "the preview backing store is not its box × the display ratio");

      // ---- Remembered for the session, and only for the session ----
      assert.deepEqual(entry.beforeClose.map((print) => print.checked), ["true", "true", "false"]);
      assert.deepEqual(entry.beforeClose.map((print) => print.main.pressed), ["false", "true", "false"]);
      assert.deepEqual(entry.reopened.prints.map((print) => print.name), ["Print 1", "Print 2", "Print 3"]);
      assert.deepEqual(entry.reopened.prints.map((print) => print.checked), ["true", "true", "false"], "the print choice was not remembered");
      assert.deepEqual(entry.reopened.prints.map((print) => print.main.pressed), ["false", "true", "false"], "the main print was not remembered");
      assert.equal(entry.reopened.drawn, 2, "the reopened preview does not match the remembered choice");
      assert.ok(entry.reopened.sections.includes("the prints"));
      // Money is never carried over: the picture is always explicit about it.
      assert.equal(entry.reopened.money, "false", "money must not be remembered on");
      assert.deepEqual(entry.reopened.includes.map((row) => row.checked), ["true", "true", "true", "true"]);
      // The print whose file is gone says so on its own row.
      assert.match(entry.reopened.prints[2].captured, /missing or unreadable/, "the print row does not say its file is gone");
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

    console.log(JSON.stringify({
      controls: masked.initial.includes,
      prints: masked.initial.prints,
      sections: masked.initial.preview.label,
      states: {
        oneOfThree: { drawn: masked.oneOfThree.drawn, sections: masked.oneOfThree.sections },
        allThree: { drawn: masked.allThree.drawn },
        twoSecondLead: { drawn: masked.twoSecondLead.drawn, main: masked.twoSecondLead.prints.map((print) => print.main.pressed) },
        none: { drawn: masked.none.drawn, height: masked.none.height, printsOffHeight: masked.printsOffHeight },
        missing: masked.missing.status,
        allOff: masked.allOff,
      },
      remembered: { beforeClose: masked.beforeClose.map((print) => [print.checked, print.main.pressed]), reopened: masked.reopened.prints.map((print) => [print.checked, print.main.pressed]) },
      preview: `${masked.initial.preview.width} × ${masked.initial.preview.height}`,
    }, null, 2));
    console.log(`Real Chromium: export dialog opened from the head button in both privacy states; ${masked.initial.prints.length} prints listed with their capture times and one Main; each switch and each print choice re-flowed the preview; a missing print said so; the choice survived a reopen. Artifacts: ${dir}`);
  } finally {
    socket?.close();
    child.kill("SIGTERM");
  }
});
