import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chromiumAvailable } from "./support/chromium.mjs";
import { mkdtemp, readFile, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { build } from "esbuild";
import WebSocket from "ws";

/**
 * The narrow-pane layout, measured in Chromium against the shipped stylesheet.
 *
 * The jsdom suite can prove the row structure but not where a word is painted.
 * This is the engine check the phone layout was missing: at a 360px pane the
 * option row's three columns squeezed the text to ~28px, so a word wider than
 * the column ("wrote", "quarter") escaped and painted over the picker. The
 * harness renders the real settings modules, opens every card, and measures the
 * actual text line boxes against the control's box.
 */

const root = path.resolve(import.meta.dirname, "..");
const chromium = process.env.CHROMIUM_BIN || "chromium";
const available = chromiumAvailable();

test(
  "settings rows stay readable and never paint text under the control on a phone-width pane",
  { timeout: 120000, skip: available ? false : "Chromium is required for a real layout measurement" },
  async () => {
    const dir = process.env.SETTINGS_LAYOUT_ARTIFACTS || (await mkdtemp(path.join(tmpdir(), "settings-layout-")));
    await mkdir(dir, { recursive: true });
    const profile = await mkdtemp(path.join(tmpdir(), "settings-layout-profile-"));

    const bundle = await build({
      entryPoints: [path.join(root, "tests/support/settings-narrow-browser.ts")],
      bundle: true,
      format: "iife",
      globalName: "settingsNarrowHarness",
      write: false,
      platform: "browser",
      plugins: [
        {
          name: "settings-narrow-host",
          setup(plugin) {
            plugin.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "host" }));
            plugin.onLoad({ filter: /.*/, namespace: "host" }, () => ({
              contents: `
                export class App {}
                export class Modal {}
                export class Notice { constructor() {} }
                export const setIcon = () => {};
                /**
                 * Obsidian's real Setting shape: the name and description live
                 * inside .setting-item-info, and the control is its sibling —
                 * the grid the stylesheet sizes assumes those three cells.
                 */
                export class Setting {
                  constructor(container) {
                    this.settingEl = document.createElement("div");
                    this.settingEl.className = "setting-item";
                    this.infoEl = document.createElement("div");
                    this.infoEl.className = "setting-item-info";
                    this.nameEl = document.createElement("div");
                    this.nameEl.className = "setting-item-name";
                    this.descEl = document.createElement("div");
                    this.descEl.className = "setting-item-description";
                    this.infoEl.append(this.nameEl, this.descEl);
                    this.controlEl = document.createElement("div");
                    this.controlEl.className = "setting-item-control";
                    this.settingEl.append(this.infoEl, this.controlEl);
                    container.appendChild(this.settingEl);
                  }
                  setName(text) { this.nameEl.textContent = text; return this; }
                  setDesc(text) { this.descEl.textContent = text; return this; }
                  setHeading() { return this; }
                  addText(cb) {
                    const input = document.createElement("input");
                    this.controlEl.appendChild(input);
                    const api = {
                      inputEl: input,
                      setPlaceholder() { return api; },
                      setValue(value) { input.value = value; return api; },
                      onChange() { return api; },
                    };
                    cb(api);
                    return this;
                  }
                  addToggle(cb) {
                    const input = document.createElement("input");
                    input.type = "checkbox";
                    this.controlEl.appendChild(input);
                    const api = {
                      setValue(value) { input.checked = !!value; return api; },
                      onChange() { return api; },
                    };
                    cb(api);
                    return this;
                  }
                  addButton(cb) {
                    const button = document.createElement("button");
                    const api = {
                      setButtonText(text) { button.textContent = text; return api; },
                      setDisabled(value) { button.disabled = value; return api; },
                      setWarning() { return api; },
                      setCta() { return api; },
                      onClick(fn) { button.addEventListener("click", () => void fn()); return api; },
                    };
                    cb(api);
                    this.controlEl.appendChild(button);
                    return this;
                  }
                }
              `,
            }));
          },
        },
      ],
    });

    const child = spawn(
      chromium,
      [
        "--headless=new", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage",
        "--no-first-run", "--no-default-browser-check", "--disable-background-networking",
        "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank",
      ],
      { stdio: "ignore" },
    );
    let socket;
    const pending = new Map();
    let id = 0;
    try {
      let port;
      for (let i = 0; i < 100; i++) {
        try {
          port = (await readFile(path.join(profile, "DevToolsActivePort"), "utf8")).split("\n")[0];
          break;
        } catch {
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
      }
      assert.ok(port, "Headless Chromium did not start");
      const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      socket = new WebSocket(targets.find((target) => target.type === "page").webSocketDebuggerUrl);
      await new Promise((resolve, reject) => {
        socket.once("open", resolve);
        socket.once("error", reject);
      });
      socket.on("message", (raw) => {
        const response = JSON.parse(String(raw));
        if (pending.has(response.id)) {
          const { resolve, reject } = pending.get(response.id);
          pending.delete(response.id);
          if (response.error) reject(new Error(JSON.stringify(response.error)));
          else resolve(response.result);
        }
      });
      const cdp = (method, params = {}) =>
        new Promise((resolve, reject) => {
          const next = ++id;
          pending.set(next, { resolve, reject });
          socket.send(JSON.stringify({ id: next, method, params }));
        });
      const evaluate = async (expression) => {
        const response = await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
        if (response.exceptionDetails) {
          throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
        }
        return response.result.value;
      };

      // Transitions off, so the open card is at its final height when measured.
      await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
      const css = await readFile(path.join(root, "styles.css"), "utf8");
      const hostCss = `:root { --background-primary:#191919;--background-secondary:#242424;--background-modifier-border:#444;--background-modifier-hover:#2b2b2b;--text-normal:#ddd;--text-muted:#aaa;--text-faint:#888;--input-height:30px;--interactive-accent:#8261d6;--color-green-bright:#34d17a;--tj-fs-small:12px;--tj-fs-body:13px;--tj-fs-strong:14px;--tj-fs-label:11px;--tj-fs-big:18px;--tj-w-medium:500;--tj-w-bold:600;--font-semibold:600;--h2-weight:600; } * {box-sizing:border-box} body {margin:0;background:#191919;color:#ddd;font-family:sans-serif;} button {height:var(--input-height);font:inherit;color:inherit;} input[type=checkbox] {width:40px;height:20px;} ${css}`;
      await evaluate(`document.head.appendChild(Object.assign(document.createElement('style'),{textContent:${JSON.stringify(hostCss)}}));`);
      await evaluate(bundle.outputFiles[0].text);

      // Every width from a small phone to a wide pane. The band between 431 and
      // 559 is the one the three-column layout turns on in, so it is sampled
      // densely: a rule that only fits at its endpoints still has to survive the
      // transition in between. SETTINGS_LAYOUT_WIDTHS overrides this for local
      // probing.
      const widths = (
        process.env.SETTINGS_LAYOUT_WIDTHS ||
        "320,360,375,390,414,430,440,460,480,490,498,500,506,510,514,520,530,540,550,560,566,575,590,600,640,720,900,1200,1440"
      )
        .split(",")
        .map(Number)
        .filter(Number.isFinite);
      const results = [];
      for (const width of widths) {
        await cdp("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: false });
        results.push(...(await evaluate(`settingsNarrowHarness.runNarrowSettings([${width}])`)));
      }
      await writeFile(path.join(dir, "results.json"), JSON.stringify(results, null, 2));

      const failures = results.flatMap((result) => result.failures);
      assert.deepEqual(failures, [], "Settings rows must not overlap or overflow at any width");
      for (const width of widths) {
        const result = results.find((entry) => entry.width === width);
        assert.ok(result, `${width}: measured`);
        assert.ok(result.checks > 0, `${width}: measured rows and controls`);
        assert.ok(
          result.pageWidth <= width && result.pageWidth >= width - 20,
          `${width}: the pane is the width being tested (a scrollbar may take a few pixels)`,
        );
        // Gauges: a phone-width pane must report the stacked regime, a wide one
        // the side-by-side regime. The per-row assertions above fail if the CSS
        // does not actually follow it. Widths inside the transition band are not
        // pinned to one regime — only that whichever regime runs is safe.
        if (width <= 430) {
          assert.ok(result.stacked > 0, `${width}: phone pane stacks the control`);
          assert.equal(result.beside, 0, `${width}: no phone-width row keeps its control beside the sentence`);
          assert.ok(result.stackedDisclosure > 0, `${width}: phone pane stacks the disclosure value`);
          assert.equal(result.besideDisclosure, 0, `${width}: no phone-width disclosure keeps its value beside the sentence`);
        }
        if (width >= 900) {
          assert.equal(result.stacked, 0, `${width}: wide pane keeps the control beside the sentence`);
          assert.ok(result.beside > 0, `${width}: wide pane has rows beside their controls`);
          assert.equal(result.stackedDisclosure, 0, `${width}: wide pane keeps the disclosure value beside the sentence`);
        }
      }
      console.log(
        JSON.stringify(
          {
            artifacts: dir,
            widths: results.map((r) => ({
              width: r.width,
              pageWidth: r.pageWidth,
              stacked: r.stacked,
              beside: r.beside,
              stackedDisclosure: r.stackedDisclosure,
              besideDisclosure: r.besideDisclosure,
              checks: r.checks,
              failed: r.failedChecks,
            })),
          },
          null,
          2,
        ),
      );
    } finally {
      socket?.close();
      child.kill("SIGTERM");
      await new Promise((resolve) => {
        if (child.exitCode !== null) resolve();
        else child.once("exit", resolve);
      });
    }
  },
);
