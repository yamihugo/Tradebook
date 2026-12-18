#!/usr/bin/env node
/**
 * Capture the three pictures the 1.1.4 update notes ship, light and dark.
 *
 * The pictures are the product's own pixels: `notes-pictures-browser.ts` mounts
 * the shipped Trade Detail, Sidebar and Home views, and this script only frames
 * them. The stylesheet is the repo's `styles.css`; the page around it is
 * Obsidian 1.15.1's own theme variables and pane shell, quoted in
 * `obsidian-host.css`.
 *
 * Every shot is 2x. The frame is derived from the painted boxes the harness
 * returns — never guessed — and the script refuses to write a picture that cuts
 * a card, hides a value the picture claims to show, or paints a dollar figure
 * the privacy shot says is hidden.
 *
 *   CHROMIUM_BIN=/path/to/chrome node tests/support/capture-notes-pictures.mjs --probe
 *   CHROMIUM_BIN=/path/to/chrome node tests/support/capture-notes-pictures.mjs
 *
 * Chromium is required. The script exits non-zero rather than pretending.
 */
import esbuild from "esbuild";
import { spawn, spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";

const root = path.resolve(fileURLToPath(new URL("../../", import.meta.url)));
const chrome = process.env.CHROMIUM_BIN || "chromium";
const argv = process.argv.slice(2);
const probe = argv.includes("--probe");
const outDir = path.resolve(
  (() => {
    const at = argv.indexOf("--out");
    return at >= 0 && argv[at + 1] ? argv[at + 1] : path.join(root, "../../previews");
  })(),
);
const assetDir = path.resolve(process.env.NOTES_PICTURES_ASSET_DIR || path.join(root, "assets/whats-new"));

if (spawnSync(chrome, ["--version"], { encoding: "utf8", timeout: 5000 }).status !== 0) {
  console.error(`Chromium not found (${chrome}). Set CHROMIUM_BIN to a Chromium binary.`);
  process.exit(2);
}

/* ---------------------------------------------------------------- the host */

/* The glyphs Obsidian's setIcon draws: Lucide 0.577, the set Obsidian ships.
   Read from the icon data so the picture shows the icon the product asks for,
   not a placeholder that happens to be an eye. */
const ICONS = JSON.parse(await readFile(path.join(root, "tests/support/lucide-icons.json"), "utf8"));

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
  export class ItemView {
    constructor(leaf) { this.leaf = leaf; this.app = leaf.app; this.contentEl = leaf.contentEl; }
  }
  const ICONS = ${JSON.stringify(ICONS)};
  export const setIcon = (el, name) => {
    const nodes = ICONS[name];
    if (!nodes) return;
    el.dataset.icon = name;
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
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
`;

const bundle = await esbuild.build({
  entryPoints: [path.join(root, "tests/support/notes-pictures-browser.ts")],
  bundle: true,
  write: false,
  platform: "browser",
  format: "iife",
  globalName: "Pictures",
  minify: true,
  logLevel: "silent",
  loader: { ".png": "dataurl" },
  plugins: [
    {
      name: "notes-pictures-host",
      setup(plugin) {
        plugin.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "host" }));
        plugin.onLoad({ filter: /.*/, namespace: "host" }, () => ({ contents: HOST_STUB }));
      },
    },
  ],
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

/* ---------------------------------------------------------------- chromium */

const profile = await mkdtemp(path.join(tmpdir(), "tb-notes-pictures-"));
const child = spawn(
  chrome,
  [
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
  ],
  { stdio: "ignore" },
);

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
  const response = await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (response.exceptionDetails) {
    throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
  }
  return response.result.value;
};

const waitFor = async (expression, { timeout = 15000, interval = 50, label = expression } = {}) => {
  const deadline = Date.now() + timeout;
  for (;;) {
    let ready = false;
    try {
      ready = await evaluate(expression);
    } catch {
      /* navigation in flight */
    }
    if (ready) return;
    if (Date.now() >= deadline) throw new Error(`Timed out after ${timeout} ms waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, interval));
  }
};

const px = (n) => Math.round(n * 100) / 100;
const shot = (clip) => cdp("Page.captureScreenshot", {
  format: "png",
  captureBeyondViewport: true,
  clip: { x: clip.x, y: clip.y, width: clip.w, height: clip.h, scale: 1 },
}).then((png) => Buffer.from(png.data, "base64"));

/**
 * The frame the page has stopped moving on.
 *
 * A fixed delay is a guess: the Trade Score card measures itself, draws its
 * radar, and redraws one frame later if the card body settled at a different
 * size, so the same mount could photograph a radar at two widths from one run to
 * the next. Two identical captures in a row are the only evidence that the
 * picture is the page's resting state, so a shot is taken until it repeats. A
 * surface that never settles fails the capture instead of shipping a random
 * frame.
 */
const settledShot = async (clip, where) => {
  let last = await shot(clip);
  for (let attempt = 0; attempt < 12; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 120));
    const next = await shot(clip);
    if (next.equals(last)) return next;
    last = next;
  }
  throw new Error(`${where}: the page was still changing after 12 frames; refusing to photograph a moving surface`);
};

const MASK = "\u2022\u2022\u2022\u2022";
const VIEWPORT_HEIGHT = 1180;

const failures = [];
const fail = (message) => failures.push(message);
const equal = (where, actual, expected) => {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    fail(`${where}: ${JSON.stringify(actual)} is not ${JSON.stringify(expected)}`);
  }
};
const inside = (clip, box, label) => {
  if (!box || box.x < clip.x - 0.5 || box.right > clip.x + clip.w + 0.5 || box.y < clip.y - 0.5 || box.bottom > clip.y + clip.h + 0.5) {
    fail(`${label} is outside the frame (${JSON.stringify(box)} in ${JSON.stringify(clip)})`);
  }
};

/** The three subjects. A display width of 640-900 is a real Obsidian pane:
 *  the rail takes 260 and the note pane the rest, as a split window does. */
const SHOTS = [
  { surface: "trade-detail-privacy", kind: "detail", fixture: "privacy", privacy: true, rail: true, window: 900, page: 640 },
  { surface: "trade-detail-nocost", kind: "detail", fixture: "nocost", privacy: false, rail: false, window: 640, page: 640 },
  { surface: "home-privacy", kind: "home", privacy: true, window: 900, page: 900 },
];

/* The same trade with privacy off, for the before/after pair. Opt-in, so the
   three shipped subjects are unchanged by default. */
if (process.env.NOTES_PICTURES_EXTRA === "privacy-off") {
  SHOTS.push({ surface: "trade-detail-plain", kind: "detail", fixture: "privacy", privacy: false, rail: true, window: 900, page: 640, plain: true });
}

try {
  await cdp("Page.enable");
  await cdp("Runtime.enable");

  const pageFile = path.join(await mkdtemp(path.join(tmpdir(), "tb-notes-pictures-page-")), "pictures.html");
  await writeFile(pageFile, html, "utf8");
  await cdp("Page.navigate", { url: `file://${pageFile}` });
  await waitFor('document.readyState === "complete" && typeof window.Pictures?.mountTradeDetail === "function"', {
    label: "the pictures harness",
  });

  const theme = async (name) => {
    await evaluate(`document.body.className = ${JSON.stringify(`theme-${name}`)}`);
    await new Promise((resolve) => setTimeout(resolve, 60));
  };
  const viewport = async (width) => {
    await cdp("Emulation.setDeviceMetricsOverride", {
      width,
      height: VIEWPORT_HEIGHT,
      deviceScaleFactor: 2,
      mobile: false,
    });
  };
  const mount = async (definition, height) => {
    const options = definition.kind === "home"
      ? { privacy: definition.privacy, width: definition.page, height }
      : {
          fixture: definition.fixture,
          privacy: definition.privacy,
          rail: definition.rail,
          width: definition.page,
          height,
        };
    const call = definition.kind === "home" ? "mountHome" : "mountTradeDetail";
    const geo = await evaluate(`window.Pictures.${call}(${JSON.stringify(options)})`);
    await new Promise((resolve) => setTimeout(resolve, definition.kind === "home" ? 400 : 160));
    return geo;
  };

  const report = { scale: 2, shots: [] };

  for (const name of ["dark", "light"]) {
    await theme(name);
    for (const definition of SHOTS) {
      await viewport(definition.window);

      /* First pass: measure the surface at a tall pane, so the frame is the
         painted geometry rather than a guessed height. */
      const measured = await mount(definition, 700);
      const wanted = definition.kind === "home"
        ? Math.max(measured.costs.card.bottom, measured.score?.card.bottom ?? 0) + 18
        : measured.exec.card.bottom + 10;
      const stageHeight = Math.ceil(wanted);
      const geo = await mount(definition, stageHeight);

      const clip = { x: 0, y: definition.kind === "home" ? 0 : 20, w: definition.window, h: stageHeight };
      clip.h = stageHeight - clip.y;
      const where = `${definition.surface} ${name}`;

      if (definition.kind === "detail") {
        inside(clip, geo.head, `${where}: the nav bar`);
        inside(clip, geo.hero, `${where}: the hero`);
        inside(clip, geo.exec.card, `${where}: the Execution & Risk card`);
        inside(clip, geo.feesRow.box, `${where}: the Fees row`);
        inside(clip, geo.rRow.box, `${where}: the R row`);
        const foot = clip.y + clip.h;
        if (geo.exec.card.bottom > foot - 8) {
          fail(`${where}: the card ends ${foot - geo.exec.card.bottom}px above the frame's foot, with no room below it`);
        }
        if (definition.rail) {
          inside(clip, geo.rail.button.box, `${where}: the privacy eye`);
          if (definition.privacy) {
            equal(`${where}: the eye's glyph`, geo.rail.button.icon, "eye-off");
            equal(`${where}: the eye's label`, geo.rail.button.label, "Privacy mode: on");
            equal(`${where}: the eye is pressed`, geo.rail.button.pressed, "true");
          }
          if (Math.abs(geo.rail.button.opacity - 0.7) > 0.001) fail(`${where}: the eye rests at ${geo.rail.button.opacity}`);
          inside(clip, geo.rail.footer, `${where}: the rail's footer strip`);
          for (const item of geo.rail.items) {
            const straddles = item.box.y < geo.rail.body.box.bottom - 0.5 && item.box.bottom > geo.rail.body.box.bottom + 0.5;
            if (straddles) fail(`${where}: the rail row "${item.label}" is cut by the list's foot`);
          }
        }
        if (geo.overflow.length) fail(`${where}: a value paints outside its box: ${JSON.stringify(geo.overflow)}`);

        if (definition.privacy) {
          equal(`${where}: Net P&L`, geo.colophon.net, MASK);
          equal(`${where}: Fees`, geo.colophon.fees, MASK);
          equal(`${where}: Gross P&L`, geo.colophon.gross, MASK);
          equal(`${where}: Risk`, geo.colophon.risk, MASK);
          equal(`${where}: the money figures`, geo.money.map((m) => m.value).every((value) => value === MASK), true);
          equal(`${where}: Max points`, geo.colophon.points, "+17.25 pts");
          equal(`${where}: R`, geo.rRow.value, "+2.08R | +2.65R");
          equal(`${where}: prices`, geo.prices, ["5,432.25", "5,445.75"]);
          equal(`${where}: contracts`, geo.colophon.contracts, "4");
          const visible = `${geo.colophon.heroText} ${geo.colophon.execText}`;
          if (/\p{Sc}\s?\d/u.test(visible)) fail(`${where}: a dollar figure is still visible: ${visible}`);
          if (/best case|missing fees|incomplete/i.test(visible)) fail(`${where}: the net carries a qualifier`);
        } else if (definition.plain) {
          /* The same trade with the mask off. The pair only works if both
             pictures are one trade, so every value the masked shot pins has to
             match here, with money visible and the eye at rest. */
          equal(`${where}: the eye's label`, geo.rail.button.label, "Privacy mode: off");
          equal(`${where}: the eye is pressed`, geo.rail.button.pressed, "false");
          equal(`${where}: Max points`, geo.colophon.points, "+17.25 pts");
          equal(`${where}: R`, geo.rRow.value, "+2.08R | +2.65R");
          equal(`${where}: prices`, geo.prices, ["5,432.25", "5,445.75"]);
          equal(`${where}: contracts`, geo.colophon.contracts, "4");
          for (const [label, value] of [["Net P&L", geo.colophon.net], ["Gross P&L", geo.colophon.gross], ["Risk", geo.colophon.risk]]) {
            if (value === MASK) fail(`${where}: ${label} is masked, so the before frame shows nothing`);
          }
          if (!/\p{Sc}\s?\d/u.test(`${geo.colophon.heroText} ${geo.colophon.execText}`)) {
            fail(`${where}: no dollar figure is visible, so the before frame proves nothing`);
          }
        } else {
          equal(`${where}: Fees`, geo.colophon.fees, "—");
          equal(`${where}: Net P&L`, geo.colophon.net, "+$120.00");
          equal(`${where}: Gross P&L`, geo.colophon.gross, "+$120.00");
          equal(`${where}: Risk`, geo.colophon.risk, "$120.00");
          equal(`${where}: Max points`, geo.colophon.points, "+8.00 pts");
          equal(`${where}: R`, geo.rRow.value, "+1.00R | +1.00R");
          equal(`${where}: prices`, geo.prices, ["5,210.25", "5,218.25"]);
          equal(`${where}: contracts`, geo.colophon.contracts, "3");
          if (/best case|missing fees|incomplete|no cost recorded on/i.test(geo.colophon.load)) {
            fail(`${where}: a cost qualifier appears in the page`);
          }
          const visible = `${geo.colophon.heroText} ${geo.colophon.execText}`;
          if (/\p{Sc}\s?\d/u.test(visible)) {
            const shown = [...visible.matchAll(/[−+-]?\p{Sc}\s?[\d,]+(?:\.\d+)?/gu)].map((m) => m[0]);
            const allowed = ["+$120.00", "$120.00"];
            for (const value of shown) {
              if (!allowed.includes(value)) fail(`${where}: ${value} is not in the fixture`);
            }
          }
          if (!geo.colophon.heroText.includes("Net P&L")) fail(`${where}: the hero does not name Net P&L`);
        }
      } else {
        const costs = geo.costs;
        inside(clip, geo.band, `${where}: the KPI band`);
        inside(clip, costs.card, `${where}: the Costs card`);
        if (geo.score) inside(clip, geo.score.card, `${where}: the Score card`);
        if (geo.score?.radar) {
          const [vw, vh] = String(geo.score.radar.viewBox ?? "").split(/\s+/).slice(2).map(Number);
          const { w, h } = geo.score.radar.client;
          if (!(Math.abs(vw - w) <= 1 && Math.abs(vh - h) <= 1)) {
            fail(`${where}: the radar draws a "${geo.score.radar.viewBox}" viewBox into a ${w}x${h} box, so the drawing is scaled against a size it does not fill`);
          }
        }
        if (costs.card.bottom > clip.y + clip.h - 8) fail(`${where}: the Costs card is cut at the foot`);
        equal(`${where}: the Costs headline`, costs.headline, MASK);
        equal(`${where}: the Costs legend`, costs.rows, [{ label: "Costs", value: MASK }]);
        equal(`${where}: the ring`, costs.rings, 1);
        equal(`${where}: the ring's tone`, costs.ringStroke, "var(--tj-tone-bad)");
        if (/commission|fees/i.test(costs.rows.map((row) => row.label).join(" "))) {
          fail(`${where}: the Costs card still splits the bill`);
        }
        const slots = Object.fromEntries(geo.slots.map((slot) => [slot.id, slot.value]));
        equal(`${where}: Portfolio Net P&L`, slots["m.netpnl"], MASK);
        equal(`${where}: Total trades`, slots["m.trades"], "8");
        equal(`${where}: Win Rate`, slots["m.winrate"], "75.0%");
        equal(`${where}: Expectancy R`, slots["m.expr"], "+2.84R");
        if (/\p{Sc}\s?\d/u.test(geo.colophon.bandText)) fail(`${where}: a dollar figure is visible in the band`);
        if (/\p{Sc}\s?\d/u.test(geo.colophon.page)) fail(`${where}: a dollar figure is visible on the page`);
      }

      const name0 = `1.1.4-notes-${definition.surface}-${name}.png`;
      if (probe) {
        console.log(`${where}: clip ${clip.w}x${clip.h} at (${clip.x},${clip.y}); stage h=${stageHeight}`);
        console.log(`  boxes: ${JSON.stringify({
          page: geo.page,
          head: geo.head,
          hero: geo.hero,
          exec: geo.exec && geo.exec.card,
          fees: geo.feesRow && geo.feesRow.box,
          r: geo.rRow && geo.rRow.box,
          railEye: geo.rail && geo.rail.button.box,
          railBody: geo.rail && geo.rail.body,
          railItems: geo.rail && geo.rail.items.map((item) => `${item.label}@${Math.round(item.box.y)}-${Math.round(item.box.bottom)}`),
          band: geo.band,
          costs: geo.costs && geo.costs.card,
          next: geo.nextPanel,
        })}`);
        console.log(`  cards: ${JSON.stringify(geo.cards ?? [])}`);
        if (geo.score?.radar) console.log(`  radar: ${JSON.stringify(geo.score.radar)}`);
        console.log(`  values: ${JSON.stringify(definition.kind === "home" ? {
          slots: geo.slots.map((slot) => `${slot.id}=${slot.value}`),
          costs: geo.costs && `${geo.costs.headline} / ${geo.costs.rows.map((row) => `${row.label}=${row.value}`).join(", ")} / ${geo.costs.rings} ring`,
        } : {
          net: geo.colophon.net,
          points: geo.colophon.points,
          r: geo.rRow && geo.rRow.value,
          fees: geo.colophon.fees,
          gross: geo.colophon.gross,
          risk: geo.colophon.risk,
          prices: geo.prices,
          contracts: geo.colophon.contracts,
          rows: geo.exec.rows.map((row) => `${row.key}=${row.full ?? row.value}`),
          hero: geo.colophon.heroText,
        })}`);
        continue;
      }

      const data = await settledShot(clip, where);
      await mkdir(outDir, { recursive: true });
      await mkdir(assetDir, { recursive: true });
      await writeFile(path.join(outDir, name0), data);
      await writeFile(path.join(assetDir, name0), data);
      report.shots.push({
        surface: definition.surface,
        theme: name,
        file: name0,
        bytes: data.length,
        clip,
        scale: 2,
        fixture: definition.kind === "home" ? "eight synthetic trades (HOME_TRADES)" : definition.fixture === "privacy" ? "PRIVACY_TRADE" : "NO_COST_TRADE",
        boxes: definition.kind === "home"
          ? { header: geo.header, band: geo.band, slots: geo.slots.map((slot) => ({ id: slot.id, box: slot.box })), costs: geo.costs.card, score: geo.score ? geo.score.card : null, radar: geo.score?.radar ?? null }
          : { head: geo.head, hero: geo.hero, exec: geo.exec.card, fees: geo.feesRow.box, r: geo.rRow.box, eye: geo.rail ? geo.rail.button.box : null, footer: geo.rail ? geo.rail.footer : null },
      });
      console.log(`${where}: ${name0} ${data.length}B ${clip.w}x${clip.h}@2x`);
    }
  }

  if (!probe) {
    if (failures.length) throw new Error(`the pictures failed their own check:\n${failures.join("\n")}`);
    await writeFile(path.join(outDir, "1.1.4-notes-report.json"), `${JSON.stringify(report, null, 2)}\n`, "utf8");
    console.log(JSON.stringify({ outDir, shots: report.shots.length }, null, 2));
  } else if (failures.length) {
    console.log(`probe failures:\n${failures.join("\n")}`);
  }
} finally {
  socket.close();
  child.kill("SIGTERM");
  await new Promise((resolve) => {
    if (child.exitCode !== null) resolve();
    else child.once("exit", resolve);
  });
  await rm(profile, { recursive: true, force: true }).catch(() => {});
}
