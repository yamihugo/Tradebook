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
 * The wide review page, painted by the production renderer in real Chromium.
 *
 * The unit test pins the content and the re-flow rules; this one proves the
 * page can be painted as the app would paint it: the four release states (one
 * and three prints, light and dark), each include switch off on its own and all
 * off, a 400-word review that must grow the page instead of clipping, and 1x
 * and 2x output of the same composition. It also mounts the real Trade Detail
 * view at a 1920 px pane and compares the picture's box and type with the live
 * page's computed values.
 */

const root = path.resolve(import.meta.dirname, "..");
const available = chromiumAvailable();

function closeTo(actual, expected, tolerance, label) {
  assert.ok(
    typeof actual === "number" && Math.abs(actual - expected) <= tolerance,
    `${label}: ${actual} is not ${expected} (±${tolerance})`,
  );
}

function channels(rgb) {
  const match = /rgb\((\d+), (\d+), (\d+)\)/.exec(rgb || "");
  assert.ok(match, `not an rgb colour: ${rgb}`);
  return match.slice(1).map(Number);
}

test("real Chromium wide review page: states, switches, growth and the live box", { timeout: 180000, skip: available ? false : "Chromium is required for the review-page renderer test" }, async () => {
  const dir = process.env.WIDE_REVIEW_ARTIFACTS || await mkdtemp(path.join(tmpdir(), "wide-review-"));
  await mkdir(dir, { recursive: true });
  const profile = await mkdtemp(path.join(tmpdir(), "wide-review-chromium-"));
  const bundle = await build({
    entryPoints: [path.join(root, "tests/support/export-review-page-browser.ts")],
    bundle: true,
    format: "iife",
    globalName: "ReviewPagePictures",
    write: false,
    platform: "browser",
    loader: { ".png": "dataurl", ".svg": "dataurl" },
    plugins: [{
      name: "review-page-host",
      setup(plugin) {
        plugin.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "host" }));
        plugin.onLoad({ filter: /.*/, namespace: "host" }, () => ({
          contents: `
            export class ItemView { constructor(leaf) { this.leaf = leaf; this.app = leaf?.app ?? {}; this.contentEl = leaf?.contentEl; } }
            export class Modal {} export class Plugin {} export class PluginSettingTab {}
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
    await cdp("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1400, deviceScaleFactor: 1, mobile: false });
    const css = await readFile(path.join(root, "styles.css"), "utf8");
    const hostCss = await readFile(path.join(root, "tests/support/obsidian-host.css"), "utf8");
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>${hostCss}</style><style>${css}</style></head><body class="theme-dark"><script>${bundle.outputFiles[0].text}</script></body></html>`;
    const pageFile = path.join(await mkdtemp(path.join(tmpdir(), "wide-review-file-")), "page.html");
    await writeFile(pageFile, html, "utf8");
    await cdp("Page.navigate", { url: `file://${pageFile}` });
    for (let i = 0; i < 200; i++) {
      const ready = await cdp("Runtime.evaluate", {
        expression: 'document.readyState === "complete" && typeof window.ReviewPagePictures?.runReviewPageCases === "function"',
        returnByValue: true,
      });
      if (ready.result.value) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const response = await cdp("Runtime.evaluate", { expression: "window.ReviewPagePictures.runReviewPageCases()", awaitPromise: true, returnByValue: true, timeout: 150000 });
    if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
    const { cases, live, layout, frame } = response.result.value ?? {};
    assert.ok(Array.isArray(cases) && cases.length >= 20, `the review page cases did not run: ${JSON.stringify({ keys: Object.keys(response.result.value ?? {}), count: cases?.length })}`);
    await writeFile(path.join(dir, "cases.json"), JSON.stringify(cases, null, 2));
    await writeFile(path.join(dir, "live.json"), JSON.stringify({ live, layout, frame }, null, 2));
    if (process.env.WIDE_REVIEW_ARTIFACTS) {
      for (const picture of cases) {
        await writeFile(path.join(dir, `${picture.key}.png`), Buffer.from(String(picture.png).split(",")[1], "base64"));
      }
    }

    const byKey = Object.fromEntries(cases.map((picture) => [picture.key, picture]));
    const textOf = (picture) => picture.text.join(" ");

    // ---- The four states the release card asks for ----
    for (const key of ["wide-one-dark", "wide-three-dark", "wide-one-light", "wide-three-light"]) {
      const picture = byKey[key];
      assert.ok(picture, `${key} was not painted`);
      assert.equal(picture.width, 1920, `${key}: the page is not 1920 wide`);
      assert.equal(picture.canvasWidth, 3840, `${key}: 2x output must be 3840 px wide`);
      assert.ok(picture.height > 700, `${key}: the landscape page is shorter than any real page`);
      assert.deepEqual(picture.sections, ["the header", "Execution & Risk", "Executions", "Review", "the prints"], `${key}: the sections are not the live page's`);
      assert.ok(textOf(picture).includes("wick."), `${key}: the review's last sentence is missing`);
      assert.ok(textOf(picture).includes("Pullback continuation"), `${key}: the strategy is missing`);
      // The fills are on the page, under Execution & Risk and above the review.
      assert.ok(picture.text.includes("SIDE"), `${key}: the execution table is missing`);
      assert.deepEqual(picture.text.filter((value) => value === "TIME" || value === "PRICE").length, 2, `${key}: the execution columns are not there`);
      assert.equal(picture.warnings.length, 0, `${key}: an unexpected warning: ${picture.warnings.join(" ")}`);
    }
    assert.equal(byKey["wide-one-dark"].images.length, 1, "one print is one picture");
    assert.equal(byKey["wide-three-dark"].images.length, 3, "three prints are the large one plus two thumbs");

    // The save buttons' own path: the same canvas encodes as both formats.
    const formats = byKey["wide-three-dark"].formats;
    assert.ok(formats.png > 1000, `the PNG blob is empty (${formats.png})`);
    assert.ok(formats.jpg > 1000, `the JPG blob is empty (${formats.jpg})`);
    assert.equal(formats.jpgType, "image/jpeg");

    const dark = channels(byKey["wide-three-dark"].background);
    const light = channels(byKey["wide-three-light"].background);
    assert.ok(dark.every((value) => value < 80), `dark page background is not dark: ${byKey["wide-three-dark"].background}`);
    assert.ok(light.every((value) => value > 200), `light page background is not light: ${byKey["wide-three-light"].background}`);

    // The chosen print is the large one: a portrait chart leading is a portrait
    // frame, not a stretched 16:9 stage.
    const chosen = [...byKey["wide-chosen-second"].images].sort((a, b) => b.w * b.h - a.w * a.h)[0];
    assert.ok(chosen.sourceRatio < 1, `the portrait chart was not the chosen print (${chosen.sourceRatio})`);

    // ---- Each include switch off, then all off ----
    const noPrints = byKey["wide-no-prints"];
    assert.ok(!noPrints.sections.includes("the prints"), "prints off still painted a prints section");
    assert.equal(noPrints.images.length, 0, "prints off still drew an image");
    assert.equal(noPrints.cards.length, 1, "prints off left a second surface behind");
    assert.equal(noPrints.cards[0].width, 705.28, "prints off stretched the review past its readable rail");
    closeTo(noPrints.cards[0].x, 32 + (1856 - 705.28) / 2, 0.6, "the re-flowed review is not centred under the hero");

    const noReview = byKey["wide-no-review"];
    assert.ok(!noReview.sections.includes("Review"), "review off still painted a review card");
    assert.doesNotMatch(textOf(noReview), /SELF-RATING|WHAT HAPPENED|PSYCHOLOGY|EXECUTION \/ MISTAKES/, "review off still drew review content");
    assert.equal(noReview.cards.find((card) => card.label === "Review workspace").width, 705.28, "the review column changed width with the review off");

    const noExec = byKey["wide-no-execution"];
    assert.ok(!noExec.sections.includes("Execution & Risk"), "execution off still painted the card");
    assert.doesNotMatch(textOf(noExec), /ENTRY → EXIT|GROSS P&L|CONTRACTS/, "execution off still drew execution rows");
    assert.equal(noExec.cards.find((card) => card.label === "Review workspace").width, 705.28, "the review column changed width with execution off");

    const nothing = byKey["wide-nothing"];
    assert.deepEqual(nothing.sections, ["the header"], "all off should leave the hero alone");
    assert.equal(nothing.cards.length, 0, "all off still painted a card");
    assert.equal(nothing.images.length, 0, "all off still painted a print");
    assert.ok(textOf(nothing).includes("NET P&L"), "all off lost the hero figures");
    assert.ok(nothing.height < 240, `all off left a page-shaped hole (${nothing.height})`);

    const printsOnly = byKey["wide-prints-only"];
    assert.deepEqual(printsOnly.sections, ["the header", "the prints"], "prints alone should not leave an empty review column");
    assert.equal(printsOnly.cards.length, 1, "prints alone still painted a review surface");
    assert.equal(printsOnly.cards[0].width, 1856, "prints alone did not take the page width");
    assert.equal(printsOnly.cards[0].x, 32, "prints alone are not on the page's left axis");

    const noFills = byKey["wide-no-executions"];
    assert.ok(!noFills.sections.includes("Executions"), "executions off still painted the list");
    assert.ok(!noFills.text.includes("SIDE"), "executions off still drew the fill columns");
    assert.ok(noFills.sections.includes("Review"), "executions off took the review with it");
    assert.equal(noFills.warnings.length, 0, "a switch off is not a warning");

    // ---- The print list ----
    // One print chosen of three: one picture, no thumbnails, no stray slot.
    const oneOfThree = byKey["wide-print-one-of-three"];
    assert.deepEqual(oneOfThree.sections, ["the header", "Execution & Risk", "Executions", "Review", "the prints"], "one print still paints the prints column");
    assert.equal(oneOfThree.images.length, 1, "one chosen print drew more than one picture");
    assert.ok(!oneOfThree.text.some((value) => value === "Print 1" || value === "Print 3"), "a print that was left out is still on the page");
    assert.ok(oneOfThree.text.includes("Print 2"), "the chosen print lost its label");

    // None chosen of three: the right column closes and the review re-flows
    // exactly as the Prints switch being off — it does not stretch to 1856.
    const none = byKey["wide-print-none"];
    assert.deepEqual(none.sections, ["the header", "Execution & Risk", "Executions", "Review"], "no print chosen still painted a prints column");
    assert.equal(none.images.length, 0, "no print chosen still drew an image");
    assert.equal(none.cards.length, 1, "no print chosen left a surface behind");
    assert.equal(none.cards[0].width, byKey["wide-no-prints"].cards[0].width, "no print chosen does not re-flow like prints off");
    closeTo(none.cards[0].x, byKey["wide-no-prints"].cards[0].x, 0.01, "no print chosen is not centred like prints off");
    assert.equal(none.height, byKey["wide-no-prints"].height, "no print chosen is not the same page as prints off");

    // Two chosen, the second of them the lead: the ultra-wide chart is the large
    // one and it sits at the top of the right column, above the remaining thumb.
    const twoSecondLead = byKey["wide-print-two-second-lead"];
    assert.equal(twoSecondLead.images.length, 2, "two chosen prints are not two pictures");
    const large = [...twoSecondLead.images].sort((a, b) => b.w * b.h - a.w * a.h)[0];
    const small = [...twoSecondLead.images].sort((a, b) => b.w * b.h - a.w * a.h)[1];
    assert.ok(large.sourceRatio > 2, `the lead is not the ultra-wide chart (${large.sourceRatio})`);
    assert.ok(large.y <= small.y, "the lead is not the top picture in the column");
    assert.ok(!textOf(twoSecondLead).includes("Print 2"), "the print that was left out is still on the page");
    assert.ok(twoSecondLead.text.includes("Print 3"), "the chosen lead lost its own number");

    // ---- A print whose file is missing ----
    const missingThumb = byKey["wide-print-missing-thumb"];
    assert.deepEqual(missingThumb.sections, ["the header", "Execution & Risk", "Executions", "Review", "the prints"], "a missing print dropped its section");
    assert.equal(missingThumb.images.length, 2, "the readable prints were not drawn");
    const thumbNotice = missingThumb.placedText.find((entry) => entry.text === "Print 2".toUpperCase());
    assert.ok(thumbNotice, "the missing print has no slot on the page");
    assert.ok(textOf(missingThumb).includes("missing or unreadable"), "the missing print's slot says nothing");
    assert.equal(missingThumb.warnings.length, 1, "a missing print must be reported");
    assert.match(missingThumb.warnings[0], /Print 2/);

    const missingLead = byKey["wide-print-missing-lead"];
    const leadNotice = missingLead.placedText.find((entry) => entry.text === "Print 2".toUpperCase());
    assert.ok(leadNotice, "the missing lead has no slot on the page");
    const thumbImage = [...missingLead.images].sort((a, b) => a.y - b.y)[0];
    assert.ok(leadNotice.y < thumbImage.y, "the missing lead was not kept at the top of the column");
    assert.ok(textOf(missingLead).includes("missing or unreadable"), "the missing lead says nothing on the page");

    // ---- The fill ledger ----
    const oneFill = byKey["wide-one-fill"];
    const eightFills = byKey["wide-eight-fills"];
    for (const [key, picture] of [["wide-one-fill", oneFill], ["wide-eight-fills", eightFills]]) {
      assert.deepEqual(picture.sections, ["the header", "Execution & Risk", "Executions", "Review"], `${key}: the fill list is not between the card and the review`);
      assert.ok(picture.text.includes("SIDE"), `${key}: the fill list has no columns`);
    }
    // One fill is one row, and it is the trade's own fill, not a header alone.
    assert.ok(oneFill.text.includes("09:35:00"), "the single fill's time is missing");
    assert.equal(oneFill.text.filter((value) => value === "6,000").length, 1, "one fill is not one row");
    // Eight fills are eight rows, in execution order, and the page grew.
    const times = ["09:35:00", "09:38:00", "09:41:00", "09:44:00", "09:50:00", "09:55:00", "10:00:00", "10:05:00"];
    const positions = times.map((time) => eightFills.text.indexOf(time));
    assert.ok(positions.every((position) => position >= 0), "a fill's time is missing from the page");
    assert.deepEqual([...positions].sort((a, b) => a - b), positions, "the fills are not in execution order");
    assert.ok(
      eightFills.height >= oneFill.height + 7 * 20,
      `eight fills did not grow the page (${eightFills.height} vs ${oneFill.height})`,
    );

    // ---- Money ----
    const masked = byKey["wide-masked"];
    assert.ok(textOf(masked).includes("\u2022\u2022\u2022\u2022"), "the masked page shows no mask");
    assert.doesNotMatch(textOf(masked), /[$€£¥]\s?\d/, "the masked page shows a dollar figure");

    // ---- Output scale ----
    const oneX = byKey["wide-scale-one"];
    assert.equal(oneX.canvasWidth, 1920, "1x output is not 1920 wide");
    assert.equal(oneX.canvasHeight, oneX.height, "1x output is not 1 pixel per CSS pixel");
    assert.equal(byKey["wide-three-dark"].canvasHeight, byKey["wide-three-dark"].height * 2, "2x output is not twice the CSS height");

    // ---- 400 words in What happened: the page grows, nothing is clipped ----
    const long = byKey["wide-long-review"];
    assert.ok(long.height >= byKey["wide-three-dark"].height + 300, `the long review did not grow the page (${long.height} vs ${byKey["wide-three-dark"].height})`);
    assert.ok(textOf(long).includes("FINAL_WORD_OF_THE_LONG_REVIEW."), "the long review's last word is missing");
    assert.ok(!long.text.some((value) => value.endsWith("\u2026")), "the long review was shortened with an ellipsis");

    // ---- The picture's box and type against the live page at 1920 ----
    closeTo(live.bodyWidth, 1856, 0.6, "live content width");
    assert.deepEqual(frame.padding, { top: 28, right: 32, bottom: 32, left: 32 });
    const exec = byKey["wide-three-dark"].cards.find((card) => card.label === "Review workspace");
    const prints = byKey["wide-three-dark"].cards.find((card) => card.label === "Visual analysis");
    assert.ok(exec && prints, "the two columns were not reported");
    closeTo(live.columns[0], exec.width, 0.6, "live left column width");
    closeTo(live.columns[1], prints.width, 0.6, "live right column width");
    closeTo(live.columnGap, layout.columnGap, 0.01, "live column gap");
    closeTo(live.leftGap, layout.leftGap, 0.01, "live left stack gap");
    closeTo(live.rightGap, layout.rightGap, 0.01, "live right stack gap");

    assert.deepEqual(live.hero.padding, [10, 14, 10, 14], "live hero padding");
    assert.equal(layout.hero.paddingX, 14);
    assert.equal(layout.hero.paddingY, 10);
    assert.equal(layout.hero.radius, live.hero.radius, "hero radius");
    assert.equal(layout.hero.gap, live.hero.gap, "hero gap");
    assert.deepEqual(live.card.padding, [14, 16, 14, 16], "live card padding");
    assert.deepEqual(live.prints.padding, [14, 16, 14, 16], "live prints card padding");
    assert.equal(layout.card.paddingX, 16);
    assert.equal(layout.card.paddingY, 14);
    assert.equal(layout.workspace.radius, live.workspace.radius, "review workspace radius");
    assert.equal(live.card.radius, 0, "a panel inside the review workspace must carry no frame of its own");
    assert.equal(layout.card.radius, live.prints.radius, "prints card radius");

    const type = byKey["wide-three-dark"].type;
    const fontPairs = [
      ["hero title", live.fonts.heroTitle, type.big],
      ["hero metric label", live.fonts.heroKey, type.label],
      ["hero metric value", live.fonts.heroValue, type.big],
      ["Max points label", live.fonts.pointsKey, type.small],
      ["Max points value", live.fonts.pointsValue, type.body],
      ["panel title", live.fonts.panelTitle, type.small],
      ["execution label", live.fonts.flipKey, type.label],
      ["execution value", live.fonts.flipValue, type.body],
      ["review prompt label", live.fonts.reviewLabel, type.body],
      ["review text", live.fonts.reviewText, type.body],
    ];
    for (const [label, computed, painted] of fontPairs) {
      closeTo(computed, painted, 0.01, label);
    }

    console.log(JSON.stringify({
      live: {
        body: live.bodyWidth,
        columns: live.columns,
        gap: live.columnGap,
        leftGap: live.leftGap,
        rightGap: live.rightGap,
        hero: live.hero,
        card: live.card,
        fonts: live.fonts,
      },
      painted: {
        columns: [exec.width, prints.width],
        hero: { paddingX: layout.hero.paddingX, paddingY: layout.hero.paddingY, radius: layout.hero.radius, gap: layout.hero.gap },
        card: { paddingX: layout.card.paddingX, paddingY: layout.card.paddingY, radius: layout.card.radius },
        type,
      },
      pages: cases.map((picture) => ({ key: picture.key, size: `${picture.width}×${picture.height}`, canvas: `${picture.canvasWidth}×${picture.canvasHeight}` })),
    }, null, 2));
    console.log(`Real Chromium: ${cases.length} wide review pages painted, one/three prints in both themes, switches re-flowed, a 400-word review grew the page to ${long.height}px. Artifacts: ${dir}`);
  } finally {
    socket?.close();
    child.kill("SIGTERM");
  }
});
