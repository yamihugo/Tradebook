#!/usr/bin/env node
/**
 * Build the contact sheet for the 1.1.4 update-note pictures.
 *
 * Run after `capture-notes-pictures.mjs` and `optimise-png.py`: this reads the
 * six PNGs that will actually ship, so the sizes and hashes on the sheet are the
 * files Hugo is looking at, not the pre-optimisation capture.
 *
 *   node tests/support/notes-pictures-contact.mjs [--dir <previews dir>]
 *
 * All six sit in one grid — three changes across, dark over light — so the set
 * can be approved in a single look. The script also checks that each picture is
 * byte-identical to the copy imported into the bundle under `assets/whats-new/`
 * and that every file stays under the bundle budget. Any mismatch exits
 * non-zero instead of being printed politely.
 */
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(fileURLToPath(new URL("../../", import.meta.url)));
const argv = process.argv.slice(2);
const at = argv.indexOf("--dir");
const previews = path.resolve(at >= 0 && argv[at + 1] ? argv[at + 1] : path.join(root, "../../previews"));
const assets = path.join(root, "assets/whats-new");
const BUDGET = 120 * 1024;
const REPORT = path.join(previews, "1.1.4-notes-report.json");
const SHEET = path.join(previews, "1.1.4-notes-contact.html");

/** The three subjects, in the order the release tells them. */
const SUBJECTS = [
  {
    n: 1,
    title: "Trade Detail, privacy on",
    surface: "trade-detail-privacy",
    lede: "Net P&L, Gross, Risk and Fees are masked, while entry and exit prices, contracts, points and R stay readable. The rail beside it is the real sidebar, with the privacy eye at its foot.",
    fixture: "PRIVACY_TRADE",
    fixtureNote: "MES long, 4 contracts, scaled out at two prices, broker stop, $1.75 of recorded costs",
    renders: "<code>src/views/tradeDetailView.ts</code> (hero and Execution &amp; Risk) with <code>src/views/sidebarView.ts</code> in its own 260&nbsp;px pane, as a split window shows it",
    alt: "Trade Detail for a real trade with privacy mode on: the money figures are masked while entry and exit prices, contracts, points and R stay readable, and the privacy eye sits at the foot of the sidebar.",
  },
  {
    n: 2,
    title: "Home, privacy on",
    surface: "home-privacy",
    lede: "One ring, one Costs line, and the KPI band with dollars masked while the trade count, win rate and expectancy R stay readable.",
    fixture: "HOME_TRADES",
    fixtureNote: "eight synthetic trades in one week around a weekend",
    renders: "<code>src/views/dashboard.ts</code> as Home: the real metric band and the real Costs widget, in a layout that has the Costs and Score cards on the page",
    alt: "Home with privacy mode on: the Costs card shows one ring and one Costs line, and the KPI band masks dollars while the trade count, win rate and expectancy R stay readable.",
  },
  {
    n: 3,
    title: "A trade with no recorded costs",
    surface: "trade-detail-nocost",
    lede: "The Fees row is a dash, the Net P&amp;L carries no qualifier, and points and R stay readable.",
    fixture: "NO_COST_TRADE",
    fixtureNote: "MES long, 3 contracts, no cost lines on the note",
    renders: "<code>src/views/tradeDetailView.ts</code>, the same page as picture 1 without the rail",
    alt: "Trade Detail for a trade with no recorded costs: the Fees row shows a dash and the Net P&L carries no best-case qualifier, while points and R stay readable.",
  },
];

/** Width and height from the PNG's IHDR chunk; no image library needed here. */
function pngSize(buffer) {
  const signature = buffer.subarray(0, 8).toString("hex");
  if (signature !== "89504e470d0a1a0a") throw new Error("not a PNG");
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

const sha = (buffer) => createHash("sha256").update(buffer).digest("hex");
const kb = (bytes) => Math.round(bytes / 1024);
const escapeAttr = (value) => String(value).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

const report = await readFile(REPORT, "utf8").then(JSON.parse).catch(() => null);
const shots = [];
const problems = [];

for (const subject of SUBJECTS) {
  for (const theme of ["dark", "light"]) {
    const file = `1.1.4-notes-${subject.surface}-${theme}.png`;
    const shownPath = path.join(previews, file);
    const shippedPath = path.join(assets, file);
    let shown;
    try {
      shown = await readFile(shownPath);
    } catch {
      problems.push(`${file} is missing from ${previews}`);
      continue;
    }
    const shipped = await readFile(shippedPath).catch(() => null);
    if (!shipped) {
      problems.push(`${file} has no copy under assets/whats-new/, so the bundle cannot carry it`);
    } else if (sha(shipped) !== sha(shown)) {
      problems.push(`${file}: the sheet's copy and the bundled copy differ`);
    }
    if (shown.length > BUDGET) problems.push(`${file} is ${shown.length}B, over the ${BUDGET}B budget`);
    const { width, height } = pngSize(shown);
    const recorded = report?.shots?.find((shot) => shot.file === file);
    shots.push({
      ...subject,
      theme,
      file,
      bytes: shown.length,
      sha: sha(shown),
      width,
      height,
      clip: recorded?.clip ?? null,
    });
  }
}

if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}

/* The capture writes its report before the palette reduction, so its `bytes`
   are the raw 2x frames. Record what actually ships next to them. */
if (report && Array.isArray(report.shots)) {
  for (const shot of report.shots) {
    const shipped = shots.find((entry) => entry.file === shot.file);
    if (!shipped) continue;
    shot.capturedBytes ??= shot.bytes;
    shot.bytes = shipped.bytes;
    shot.sha256 = shipped.sha;
  }
  report.bytesNote = "`bytes` and `sha256` describe the optimised file that ships in main.js; `capturedBytes` is the raw 2x frame before the palette reduction.";
  await writeFile(REPORT, `${JSON.stringify(report, null, 2)}\n`, "utf8");
}

const figure = (shot) => `
      <figure class="shot">
        <a href="${shot.file}"><img src="${shot.file}" alt="${escapeAttr(shot.alt)}"></a>
        <figcaption>
          <span class="who"><b>${shot.n}.</b> ${shot.title} <span class="theme">${shot.theme}</span></span>
          <span class="meta">${kb(shot.bytes)} KB &middot; ${shot.width}&times;${shot.height} px &middot; <code>${shot.file}</code></span>
          <span class="meta">sha256 <code>${shot.sha.slice(0, 16)}&hellip;</code></span>
        </figcaption>
      </figure>`;

/* Three changes across, dark over light, so all six are in one look. */
const sheet = ["dark", "light"]
  .flatMap((theme) => SUBJECTS.map((subject) => shots.find((shot) => shot.surface === subject.surface && shot.theme === theme)))
  .map(figure)
  .join("");

const subjectNotes = SUBJECTS.map(
  (subject) =>
    `<p><b>${subject.n}. ${subject.title}.</b> ${subject.lede} Rendered by ${subject.renders}. Fixture: <code>${subject.fixture}</code>, ${subject.fixtureNote}.</p>`,
).join("\n    ");

const clipping = shots
  .filter((shot) => shot.clip)
  .map((shot) => `<li><code>${shot.file}</code>: ${shot.width}&times;${shot.height} px, a ${shot.clip.w}&times;${shot.clip.h} CSS-px frame at 2&times;.</li>`)
  .join("\n      ");

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>1.1.4 update notes: the six pictures</title>
<style>
  :root {
    color-scheme: dark;
    --fg: #e8e8e8; --fg-2: #b9b9b9; --fg-3: #8d8d8d;
    --bg: #141414; --panel: #1d1d1d; --line: #333;
    --accent: #a882ff;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: 36px clamp(18px, 3vw, 44px) 56px;
    background: var(--bg); color: var(--fg);
    font: 15px/1.55 ui-sans-serif, -apple-system, "Segoe UI", Roboto, sans-serif;
  }
  h1 { font-size: 25px; margin: 0 0 6px; letter-spacing: -0.01em; }
  .lede { margin: 0 0 28px; max-width: 96ch; color: var(--fg-2); }
  .lede strong { color: var(--fg); font-weight: 600; }
  .sheet { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; align-items: start; }
  figure.shot {
    margin: 0; background: var(--panel); border: 1px solid var(--line);
    border-radius: 14px; overflow: hidden;
  }
  figure.shot a { display: block; }
  figure.shot img { display: block; width: 100%; height: auto; }
  figure.shot figcaption {
    display: flex; flex-direction: column; gap: 3px;
    padding: 8px 11px; border-top: 1px solid var(--line);
    font-size: 12px; color: var(--fg-3);
  }
  figure.shot .who { color: var(--fg-2); font-size: 12.5px; }
  figure.shot .who b { color: var(--fg); }
  figure.shot .theme {
    display: inline-block; margin-left: 4px; padding: 0 5px; border: 1px solid var(--line);
    border-radius: 6px; color: var(--fg); font-weight: 600; text-transform: uppercase;
    letter-spacing: 0.08em; font-size: 9.5px; vertical-align: 1px;
  }
  figure.shot code { font-size: 11px; color: var(--fg-2); }
  .notes {
    margin-top: 22px; padding: 18px 20px; background: var(--panel);
    border: 1px solid var(--line); border-radius: 14px; max-width: 120ch;
  }
  .notes h3 { margin: 0 0 8px; font-size: 13px; text-transform: uppercase; letter-spacing: 0.09em; color: var(--fg-3); }
  .notes p { margin: 0 0 8px; color: var(--fg-2); }
  .notes p:last-child { margin-bottom: 0; }
  .notes strong { color: var(--fg); }
  .notes code, .notes b { color: var(--fg); }
  .notes code { color: var(--accent); }
  .notes ul { margin: 0 0 8px; padding-left: 20px; color: var(--fg-2); }
  @media (max-width: 1100px) { .sheet { grid-template-columns: 1fr 1fr; } }
  @media (max-width: 720px) { .sheet { grid-template-columns: 1fr; } }
</style>
</head>
<body>
  <h1>1.1.4 update notes: the six pictures</h1>
  <p class="lede">
    Six renders of the shipped views with the repository's own <code>styles.css</code>, captured at 2&times; and
    framed the way the update-note page shows them. <strong>Nothing is hand-drawn or mocked:</strong> the markup is the
    real view code and the page is Obsidian's own pane shell, and every figure comes from the fixture named below.
    Three changes across, dark over light.
  </p>
  <div class="sheet">${sheet}
  </div>
  <div class="notes">
    <h3>What these pictures are</h3>
    ${subjectNotes}
    <p><strong>The page.</strong> Each pane is a <code>.workspace-leaf-content</code> with the host padding
      Obsidian gives a view, under the theme variables and shell rules quoted from Obsidian 1.15.1's own
      <code>app.css</code> in <code>tests/support/obsidian-host.css</code>. The pictures carry the product's
      <code>styles.css</code> unmodified.</p>
    <p><strong>The fixtures, all synthetic.</strong> <code>PRIVACY_TRADE</code> (MES long, 4 contracts, scaled out),
      <code>NO_COST_TRADE</code> (MES long, 3 contracts, no cost lines) and the eight-trade <code>HOME_TRADES</code>
      week live in <code>tests/support/notes-pictures-browser.ts</code>, are built in memory and written nowhere.
      Percentages, R values, win rate and expectancy are computed from those trades by the real views; no figure on a
      picture is typed in.</p>
    <p><strong>No real journal data appears anywhere.</strong> No vault, note, account or export was opened to make
      these.</p>
    <p><strong>The frames</strong>, measured from the painted boxes rather than guessed:</p>
    <ul>
      ${clipping}
    </ul>
    <p><strong>To regenerate:</strong> <code>node tests/support/capture-notes-pictures.mjs</code>, then
      <code>python3 tests/support/optimise-png.py</code> over this folder and <code>assets/whats-new</code>, then
      <code>node tests/support/notes-pictures-contact.mjs</code>. The capture refuses to write a picture that cuts a
      card, hides a value the picture claims to show, or paints a dollar figure in the privacy shot; this script
      refuses to publish a sheet whose files are missing, over budget or different from the bundled copies.</p>
  </div>
</body>
</html>
`;

await writeFile(SHEET, html, "utf8");

const lines = shots.map((shot) => `${shot.file}\t${shot.bytes}B\t${kb(shot.bytes)} KB\t${shot.width}x${shot.height}\t${shot.sha}`);
console.log(`contact sheet: ${SHEET}`);
console.log(["file\tbytes\tkb\tdimensions\tsha256", ...lines].join("\n"));

const total = shots.reduce((sum, shot) => sum + shot.bytes, 0);
console.log(`total ${total}B (${kb(total)} KB) across ${shots.length} pictures, budget ${BUDGET}B each`);
