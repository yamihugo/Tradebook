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
 * The review page, painted by the production renderer in real Chromium.
 *
 * The unit test pins the content and the re-flow rules; this one proves the
 * page can be painted as the app would paint it: the four release states (one
 * and three prints, light and dark), each include switch off on its own and all
 * off, a 400-word review that must grow the page instead of clipping, and one
 * quality — 3840 px across — for every one of them. It also mounts the real
 * Trade Detail
 * view at the export's own 1440 px pane — with the same trade and the same two
 * prints — and compares the picture's box, type and proportions with the live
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
    const { cases, live, layout, frame, floor, chips: chipStyles } = response.result.value ?? {};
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
    const cardOf = (picture, label) => picture.cards.find((card) => card.label === label);
    // The live page's own order, top to bottom: Executions is its own card at
    // the foot of the page, under both columns, not a table inside the rail.
    const LIVE_ORDER = ["the header", "Execution & Risk", "Review", "the prints", "Executions"];

    // ---- The four states the release card asks for ----
    for (const key of ["wide-one-dark", "wide-three-dark", "wide-one-light", "wide-three-light"]) {
      const picture = byKey[key];
      assert.ok(picture, `${key} was not painted`);
      assert.equal(picture.width, 1440, `${key}: the page is not the live frame's 1440 wide`);
      assert.equal(picture.pixels.width, 3840, `${key}: the picture must be 3840 px wide`);
      assert.ok(picture.height > 700, `${key}: the page is shorter than any real page`);
      assert.deepEqual(picture.sections, LIVE_ORDER, `${key}: the sections are not the live page's`);
      assert.ok(textOf(picture).includes("wick."), `${key}: the review's last sentence is missing`);
      assert.ok(textOf(picture).includes("Pullback continuation"), `${key}: the strategy is missing`);
      // The fills are on the page, in their own card at the bottom.
      assert.ok(picture.text.includes("SIDE"), `${key}: the execution table is missing`);
      assert.deepEqual(picture.text.filter((value) => value === "TIME" || value === "PRICE").length, 2, `${key}: the execution columns are not there`);
      assert.equal(picture.warnings.length, 0, `${key}: an unexpected warning: ${picture.warnings.join(" ")}`);
    }
    assert.equal(byKey["wide-one-dark"].images.length, 1, "one print is one picture");
    assert.equal(byKey["wide-three-dark"].images.length, 3, "three prints are three stages, not one and two thumbnails");

    // The save buttons' own path: the same canvas encodes as both formats.
    const formats = byKey["wide-three-dark"].formats;
    assert.ok(formats.png > 1000, `the PNG blob is empty (${formats.png})`);
    assert.ok(formats.jpg > 1000, `the JPG blob is empty (${formats.jpg})`);
    assert.equal(formats.jpgType, "image/jpeg");

    const dark = channels(byKey["wide-three-dark"].background);
    const light = channels(byKey["wide-three-light"].background);
    assert.ok(dark.every((value) => value < 80), `dark page background is not dark: ${byKey["wide-three-dark"].background}`);
    assert.ok(light.every((value) => value > 200), `light page background is not light: ${byKey["wide-three-light"].background}`);

    // The chosen print leads: a portrait chart leading is a portrait stage, not
    // a stretched 16:9 one, and it is the first stage on the page.
    const chosen = [...byKey["wide-chosen-second"].printStages].sort((a, b) => a.y - b.y)[0];
    assert.equal(chosen.index, 1, "the chosen print is not the one that leads");
    assert.equal(chosen.imageWidth, chosen.imageHeight * 0.64, "the portrait chart was not the chosen print");

    // ---- Each include switch off, then all off ----
    const noPrints = byKey["wide-no-prints"];
    assert.ok(!noPrints.sections.includes("the prints"), "prints off still painted a prints section");
    assert.equal(noPrints.images.length, 0, "prints off still drew an image");
    // The review keeps its rail and centres; the executions card stays on the
    // page's own axis, because it belongs to the page, not to the column.
    const noPrintsRail = cardOf(noPrints, "Review workspace");
    assert.equal(noPrints.cards.length, 2, "prints off did not leave the review and the executions cards");
    closeTo(noPrintsRail.width, live.columns[0], 0.6, "prints off stretched the review past its readable rail");
    closeTo(noPrintsRail.x, 32 + (live.bodyWidth - live.columns[0]) / 2, 0.6, "the re-flowed review is not centred under the hero");
    assert.equal(cardOf(noPrints, "Executions").width, live.bodyWidth, "the executions card is not on the page's own width");

    const noReview = byKey["wide-no-review"];
    assert.ok(!noReview.sections.includes("Review"), "review off still painted a review card");
    assert.doesNotMatch(textOf(noReview), /SELF-RATING|WHAT HAPPENED|PSYCHOLOGY|EXECUTION \/ MISTAKES/, "review off still drew review content");
    closeTo(cardOf(noReview, "Review workspace").width, live.columns[0], 0.6, "the review column changed width with the review off");

    const noExec = byKey["wide-no-execution"];
    assert.ok(!noExec.sections.includes("Execution & Risk"), "execution off still painted the card");
    assert.doesNotMatch(textOf(noExec), /ENTRY → EXIT|GROSS P&L|CONTRACTS/, "execution off still drew execution rows");
    closeTo(cardOf(noExec, "Review workspace").width, live.columns[0], 0.6, "the review column changed width with execution off");

    const nothing = byKey["wide-nothing"];
    assert.deepEqual(nothing.sections, ["the header"], "all off should leave the hero alone");
    assert.equal(nothing.cards.length, 0, "all off still painted a card");
    assert.equal(nothing.images.length, 0, "all off still painted a print");
    assert.ok(textOf(nothing).includes("NET P&L"), "all off lost the hero figures");
    assert.ok(nothing.height < 240, `all off left a page-shaped hole (${nothing.height})`);

    const printsOnly = byKey["wide-prints-only"];
    assert.deepEqual(printsOnly.sections, ["the header", "the prints"], "prints alone should not leave an empty review column");
    assert.equal(printsOnly.cards.length, 1, "prints alone still painted a review surface");
    assert.equal(printsOnly.cards[0].width, live.bodyWidth, "prints alone did not take the page width");
    assert.equal(printsOnly.cards[0].x, 32, "prints alone are not on the page's left axis");

    const noFills = byKey["wide-no-executions"];
    assert.ok(!noFills.sections.includes("Executions"), "executions off still painted the list");
    assert.ok(!noFills.text.includes("SIDE"), "executions off still drew the fill columns");
    assert.ok(noFills.sections.includes("Review"), "executions off took the review with it");
    assert.equal(noFills.warnings.length, 0, "a switch off is not a warning");

    // ---- The print list ----
    // One print chosen of three: one picture, no thumbnails, no stray slot.
    const oneOfThree = byKey["wide-print-one-of-three"];
    assert.deepEqual(oneOfThree.sections, LIVE_ORDER, "one print still paints the prints column");
    assert.equal(oneOfThree.images.length, 1, "one chosen print drew more than one picture");
    assert.ok(!oneOfThree.text.some((value) => value === "Print 1" || value === "Print 3"), "a print that was left out is still on the page");
    assert.ok(oneOfThree.text.includes("Print 2"), "the chosen print lost its label");

    // None chosen of three: the right column closes and the review re-flows
    // exactly as the Prints switch being off — it does not stretch to 1376.
    const none = byKey["wide-print-none"];
    assert.deepEqual(none.sections, ["the header", "Execution & Risk", "Review", "Executions"], "no print chosen still painted a prints column");
    assert.equal(none.images.length, 0, "no print chosen still drew an image");
    assert.equal(none.cards.length, 2, "no print chosen left a surface behind");
    assert.equal(cardOf(none, "Review workspace").width, cardOf(noPrints, "Review workspace").width, "no print chosen does not re-flow like prints off");
    closeTo(cardOf(none, "Review workspace").x, cardOf(noPrints, "Review workspace").x, 0.01, "no print chosen is not centred like prints off");
    assert.equal(none.height, noPrints.height, "no print chosen is not the same page as prints off");

    // Two chosen, the second of them the lead: the ultra-wide chart leads the
    // column, and both prints stay above the floor whichever one is main.
    const twoSecondLead = byKey["wide-print-two-second-lead"];
    assert.equal(twoSecondLead.images.length, 2, "two chosen prints are not two pictures");
    const [leadStage, otherStage] = [...twoSecondLead.printStages].sort((a, b) => a.y - b.y);
    assert.equal(leadStage.index, 2, "the chosen lead is not the first stage in the column");
    assert.ok(leadStage.imageWidth > 2 * leadStage.imageHeight, "the lead is not the ultra-wide chart");
    assert.ok(leadStage.y < otherStage.y, "the lead is not above the other print");
    assert.ok(
      otherStage.imageWidth >= floor.width && otherStage.imageHeight >= floor.height,
      `the print under the lead fell under the floor (${otherStage.imageWidth.toFixed(0)}×${otherStage.imageHeight.toFixed(0)})`,
    );
    assert.ok(!textOf(twoSecondLead).includes("Print 2"), "the print that was left out is still on the page");
    assert.ok(twoSecondLead.text.includes("Print 3"), "the chosen lead lost its own number");

    // ---- A print whose file is missing ----
    const missingThumb = byKey["wide-print-missing-thumb"];
    assert.deepEqual(missingThumb.sections, LIVE_ORDER, "a missing print dropped its section");
    assert.equal(missingThumb.images.length, 2, "the readable prints were not drawn");
    const thumbNotice = missingThumb.placedText.find((entry) => entry.text === "Print 2");
    assert.ok(thumbNotice, "the missing print has no stage on the page");
    assert.ok(textOf(missingThumb).includes("missing or unreadable"), "the missing print's stage says nothing");
    assert.equal(missingThumb.warnings.length, 1, "a missing print must be reported");
    assert.match(missingThumb.warnings[0], /Print 2/);

    const missingLead = byKey["wide-print-missing-lead"];
    assert.equal(missingLead.printStages[0].index, 1, "the missing lead is not the first stage in the column");
    const leadNotice = missingLead.placedText.find((entry) => entry.text === "Print 2");
    assert.ok(leadNotice, "the missing lead has no stage on the page");
    const missingLeadStage = missingLead.printStages[0];
    assert.ok(
      leadNotice.y >= missingLeadStage.y && leadNotice.y <= missingLeadStage.y + missingLeadStage.height,
      "the missing lead's badge is not inside its own stage",
    );
    assert.ok(textOf(missingLead).includes("missing or unreadable"), "the missing lead says nothing on the page");

    // ---- The column divides itself between the prints ----
    const stageFloor = (picture) => {
      assert.ok(picture.printStages.length > 0, `${picture.key}: a page with prints has no stages`);
      for (const stage of picture.printStages) {
        assert.ok(stage.imageWidth >= floor.width - 0.5, `${picture.key}: print ${stage.index + 1} is ${stage.imageWidth.toFixed(0)} wide, under the ${floor.width} px floor`);
        assert.ok(stage.imageHeight >= floor.height - 0.5, `${picture.key}: print ${stage.index + 1} is ${stage.imageHeight.toFixed(0)} tall, under the ${floor.height} px floor`);
      }
    };
    const rows = (picture) => new Set(picture.printStages.map((stage) => Math.round(stage.y))).size;
    const printColumn = byKey["wide-three-dark"].cards.find((card) => card.label === "Visual analysis");
    // The prints area inside the panel: its own 1 px border and 16 px padding.
    const printInner = printColumn.width - 2 - 32;

    // One print is the live stage, exactly: a 16:9 frame at this column.
    const oneWide = byKey["wide-print-one-wide"];
    assert.equal(oneWide.printStages.length, 1, "one print is one stage");
    closeTo(oneWide.printStages[0].height, printInner * 9 / 16, 0.01, "one print's stage height");
    closeTo(oneWide.printStages[0].imageHeight, printInner * 9 / 16, 0.01, "one print's chart height");
    closeTo(oneWide.printStages[0].imageWidth, printInner, 0.01, "one print's chart width");
    stageFloor(oneWide);

    // Two of a wide shape: at the page's own width half the column is 398 px,
    // under the 427 floor, so the rule stacks them at the column's full width.
    // Each is 807 × 454 — bigger than the 547 × 308 two abreast used to give.
    const twoWide = byKey["wide-print-two-wide"];
    stageFloor(twoWide);
    assert.equal(twoWide.printStages.length, 2, "two prints are two stages");
    assert.equal(rows(twoWide), 2, "two wide prints did not stack above the floor");
    for (const stage of twoWide.printStages) closeTo(stage.width, printInner, 0.01, "a stacked print takes the column");
    assert.ok(twoWide.printStages[0].imageWidth > 500, "a stacked print is narrower than the old stage");

    // Two portrait prints: the same rule, taller charts, a taller page.
    const twoPortrait = byKey["wide-print-two-portrait"];
    stageFloor(twoPortrait);
    assert.equal(twoPortrait.printStages.length, 2, "two prints are two stages");
    assert.equal(rows(twoPortrait), 2, "two portrait prints did not stack");
    assert.ok(twoPortrait.printStages[0].imageHeight > 2 * twoWide.printStages[0].imageHeight, "a portrait print is not taller than a wide one at the same width");
    assert.ok(twoPortrait.height > twoWide.height, "the portrait pair did not make a taller page");

    // Four and six: one row per print, and the page grows by a row each time
    // instead of any print going under the floor.
    const four = byKey["wide-print-four"];
    stageFloor(four);
    assert.equal(four.printStages.length, 4);
    assert.equal(rows(four), 4, "four prints are four rows at this width");
    const six = byKey["wide-print-six"];
    stageFloor(six);
    assert.equal(six.printStages.length, 6);
    assert.equal(rows(six), 6, "six prints are six rows");
    assert.ok(six.height > four.height, `six prints did not grow the page (${six.height} vs ${four.height})`);

    // Four 8:3 strips: each takes the whole column and the page is four rows
    // tall rather than four strips.
    const fourUltra = byKey["wide-print-four-ultra"];
    stageFloor(fourUltra);
    assert.equal(fourUltra.printStages.length, 4);
    assert.equal(rows(fourUltra), 4, "the ultra-wide prints were not stacked one to a row");
    for (const stage of fourUltra.printStages) closeTo(stage.width, fourUltra.printStages[0].width, 0.01, "a stacked print does not take the column");
    assert.ok(fourUltra.height < four.height, "four strips did not make a shorter page than four wide charts");

    // The left column's frame is the row's height, on the page's axis: the two
    // columns start and end together, and the executions card begins below both.
    const leftBox = (picture) => cardOf(picture, "Review workspace");
    for (const key of ["wide-print-one-wide", "wide-print-two-wide", "wide-print-two-portrait", "wide-print-four", "wide-print-six", "wide-print-four-ultra"]) {
      const left = leftBox(byKey[key]);
      const right = cardOf(byKey[key], "Visual analysis");
      assert.equal(left.x, 32, `${key}: the left column left the page's axis`);
      closeTo(left.width, live.columns[0], 0.6, `${key}: the left column changed width with the prints`);
      assert.equal(left.y, right.y, `${key}: the two columns do not start on the same line`);
      assert.equal(left.height, right.height, `${key}: the two columns do not end on the same line`);
      assert.ok(cardOf(byKey[key], "Executions").y > left.y + left.height, `${key}: the executions card runs into the review`);
    }

    // ---- The fill ledger ----
    const oneFill = byKey["wide-one-fill"];
    const eightFills = byKey["wide-eight-fills"];
    for (const [key, picture] of [["wide-one-fill", oneFill], ["wide-eight-fills", eightFills]]) {
      assert.deepEqual(picture.sections, ["the header", "Execution & Risk", "Review", "Executions"], `${key}: the fill list is not its own card at the foot of the page`);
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

    // ---- One quality: 3840 px across, always ----
    // The picture used to come in 1920 or 3840 depending on a switch. There is
    // one now, and the file is wide enough to be read at 100% without the type
    // going soft: every case is the frame at 8/3, and the MES two-print page —
    // the trade the proportions were asked for — is 3840 × its own height.
    const sample = byKey["wide-sample-two-prints"];
    assert.equal(sample.canvasWidth, 3840, "the MES two-print page is not 3840 px wide");
    assert.ok(sample.canvasWidth >= 2880, "the saved picture is narrower than a print-ready page");
    assert.equal(sample.canvasHeight, Math.ceil(sample.height * 8 / 3), "the picture is not the frame at 8/3");
    assert.ok(sample.formats.png > 100000, `the PNG is suspiciously small (${sample.formats.png} bytes)`);
    // Every case is the same width whatever is on the page.
    for (const picture of cases) {
      assert.equal(picture.canvasWidth, 3840, `${picture.key} is ${picture.canvasWidth} px wide`);
    }

    // ---- Crisp, not merely big ----
    // The rule under the hero is a border like any other, so it is proof by
    // pixel: a 1 px border painted on thirds of a device pixel spreads over
    // four rows in two greys, and one painted on the grid is exactly three rows
    // of the same colour, with the page above and the card's surface below.
    for (const key of ["wide-sample-two-prints", "wide-three-dark", "wide-three-light"]) {
      const picture = byKey[key];
      assert.equal(picture.edge.rows.length, 3, `${key}: the card's top border is ${picture.edge.rows.length} device rows, not 3`);
      assert.equal(new Set(picture.edge.rows).size, 1, `${key}: the card's top border is ${new Set(picture.edge.rows).size} greys, not one colour`);
      assert.notEqual(picture.edge.rows[0], picture.edge.above, `${key}: the border is not above the card's surface`);
      assert.notEqual(picture.edge.rows[0], picture.edge.below, `${key}: the border does not sit on the card's fill`);
    }

    // ---- 400 words in What happened: the page grows, nothing is clipped ----
    const long = byKey["wide-long-review"];
    const short = byKey["wide-one-fill"];
    const longLeft = long.cards.find((card) => card.label === "Review workspace");
    const shortLeft = short.cards.find((card) => card.label === "Review workspace");
    assert.ok(longLeft.height >= shortLeft.height + 300, `the long review did not grow its column (${longLeft.height} vs ${shortLeft.height})`);
    assert.ok(long.height >= longLeft.y + longLeft.height, `the page cut the review column short (${long.height} < ${longLeft.y + longLeft.height})`);
    assert.ok(long.height > short.height + 300, `the long review did not make a longer page (${long.height} vs ${short.height})`);
    assert.ok(textOf(long).includes("FINAL_WORD_OF_THE_LONG_REVIEW."), "the long review's last word is missing");
    assert.ok(!long.text.some((value) => value.endsWith("\u2026")), "the long review was shortened with an ellipsis");

    // ---- The page's proportions against the live view for the same trade ----
    //
    // Both are mounted at the export's own width from the same trade and the
    // same two prints. The live columns row carries the pane's own floor
    // (`calc(100vh - 260px)`), which a picture has no window for, so the page is
    // measured with that floor and without it; the picture must be the live
    // page's own shape, not the 1.84 strip the 1920 frame used to make.
    const page = byKey["wide-sample-two-prints"];
    assert.ok(page, "the sample trade was not painted");
    assert.equal(page.sections.length, 5, "the sample page is not the live page's five sections");
    assert.deepEqual(page.sections, LIVE_ORDER, "the sample page is not in the live page's order");
    const liveRatio = live.natural.width / live.natural.height;
    const pageRatio = page.width / page.height;
    assert.ok(
      Math.abs(pageRatio - liveRatio) / liveRatio < 0.15,
      `the page is not the live page's shape: ${pageRatio.toFixed(3)} against the live ${liveRatio.toFixed(3)}`,
    );
    assert.ok(pageRatio < 1.5, `the page is still a strip (${pageRatio.toFixed(2)} : 1)`);
    assert.ok(page.height > page.width * 0.5, `the page is shorter than a page (${page.width}×${page.height})`);
    // The executions card is the live page's: its own frame, the page's own
    // axis, the full content width, under both columns with the live 16 px of
    // air above it.
    const fillsCard = cardOf(page, "Executions");
    const rowBottom = Math.max(...["Review workspace", "Visual analysis"].map((label) => cardOf(page, label).y + cardOf(page, label).height));
    assert.ok(fillsCard, "the executions are not their own card");
    assert.equal(fillsCard.x, live.executions.x, "the executions card is not on the live page's axis");
    assert.equal(fillsCard.width, live.bodyWidth, "the executions card is not the live page's width");
    assert.equal(fillsCard.y - rowBottom, live.sectionGap, "the air above the executions card is not the live page's");
    assert.equal(fillsCard.y + fillsCard.height, page.height - 32, "the executions card is not the page's last section");
    for (const column of ["Review workspace", "Visual analysis"]) {
      assert.ok(cardOf(page, column).y + cardOf(page, column).height <= fillsCard.y, `the ${column} card runs under the executions card`);
    }

    // ---- The two coloured tag groups ----
    //
    // The live review paints its chosen values as chips: the accent for
    // psychology, the red for execution mistakes. The picture paints the same
    // groups in the same colours, and the text of every chip clears AA on the
    // fill it sits on — a saved picture cannot be re-themed by the reader.
    assert.equal(live.fonts.tagChip, page.type.small, "the live chip's type is not the size the picture paints");
    assert.equal(live.chips.length, 5, "the live review's chips did not mount");
    assert.equal(live.chips.filter((chip) => !chip.mistake).length, 4, "the live psychology group is not four chips");
    assert.equal(live.chips.filter((chip) => chip.mistake).length, 1, "the live mistakes group is not one chip");
    for (const theme of ["dark", "light"]) {
      const group = chipStyles[theme];
      assert.ok(group, `the ${theme} chip colours were not computed`);
      const psychology = group.chips.find((chip) => chip.kind === "psychology");
      const mistake = group.chips.find((chip) => chip.kind === "mistake");
      for (const chip of group.chips) {
        assert.ok(chip.contrast >= 4.5, `${theme} ${chip.kind} chip text is ${chip.contrast}:1, under AA`);
      }
      // The psychology chip is the accent's own hue and the mistake chip the
      // red's: the app's colour language, carried into the picture.
      const accent = channels(group.accent);
      const bad = channels(group.bad);
      const near = (rgb, tone) => {
        const mix = channels(rgb);
        return mix.reduce((gap, value, index) => gap + Math.abs(value - tone[index]), 0) < 220;
      };
      assert.ok(near(psychology.text, accent) || near(psychology.border, accent), `the ${theme} psychology chip is not the accent's colour`);
      assert.ok(near(mistake.text, bad) || near(mistake.border, bad), `the ${theme} mistake chip is not the red's colour`);
      assert.notEqual(psychology.text, mistake.text, `the ${theme} groups share one colour`);
    }
    const tagChips = page.placedText.filter((entry) => entry.text === "Focused" || entry.text === "Entered early");
    assert.equal(tagChips.length, 2, "the review's tag values are not on the page");
    for (const chip of tagChips) assert.equal(chip.size, page.type.small, `${chip.text} is not drawn at the chip type size`);

    // ---- The picture's box and type against the live page at 1440 ----
    closeTo(live.bodyWidth, 1376, 0.6, "live content width");
    assert.deepEqual(frame.padding, { top: 28, right: 32, bottom: 32, left: 32 });
    assert.equal(frame.width, 1440, "the frame is not the live pane's width");
    assert.equal(frame.scale, 8 / 3, "the picture is not painted at 8/3");
    assert.equal(frame.pixels, 3840, "the saved picture is not 3840 export px wide");
    const exec = byKey["wide-three-dark"].cards.find((card) => card.label === "Review workspace");
    const prints = byKey["wide-three-dark"].cards.find((card) => card.label === "Visual analysis");
    assert.ok(exec && prints, "the two columns were not reported");
    closeTo(live.columns[0], exec.width, 0.6, "live left column width");
    closeTo(live.columns[1], prints.width, 0.6, "live right column width");
    closeTo(live.columnGap, layout.columnGap, 0.01, "live column gap");
    closeTo(live.leftGap, layout.leftGap, 0.01, "live left stack gap");
    closeTo(live.rightGap, layout.rightGap, 0.01, "live right stack gap");
    assert.equal(layout.rowMin, 640, "the columns row's floor is not the live pane minus its chrome");
    assert.equal(layout.sectionGap, live.sectionGap, "the executions card's own gap");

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
