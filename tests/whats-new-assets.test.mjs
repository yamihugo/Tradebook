import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { build } from "esbuild";
import { test } from "node:test";

// The six pictures the 1.1.4 notes show have to reach a reader who installed
// through Obsidian or BRAT, where the only files that exist are `main.js`,
// `manifest.json` and `styles.css`. They therefore ship inside the bundle as
// data URIs, exactly as the firm logos already do, and this case holds the three
// subjects to what the release promises: a real PNG, the bytes the previews
// folder shows, under the size main.js can carry, with alt text that says what
// changed rather than describing a screenshot.

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root));

const result = await build({
  entryPoints: { assets: new URL("../src/lib/whatsNewAssets.ts", import.meta.url).pathname },
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
  outdir: "bundle",
  logLevel: "silent",
  // The plugin build's own `.png` handling, and the what's-new test's.
  loader: { ".png": "dataurl" },
});
const source = result.outputFiles.find((file) => file.path.endsWith("assets.js")).text;
const assets = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);

const BUDGET = 120 * 1024;
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PREFIX = "data:image/png;base64,";

/** Every name a subject needs, light then dark, in the release's order. */
const NAMES = [
  "1.1.4-notes-trade-detail-privacy-light.png",
  "1.1.4-notes-trade-detail-privacy-dark.png",
  "1.1.4-notes-home-privacy-light.png",
  "1.1.4-notes-home-privacy-dark.png",
  "1.1.4-notes-trade-detail-nocost-light.png",
  "1.1.4-notes-trade-detail-nocost-dark.png",
];

function pngFrom(name) {
  const data = assets.WHATS_NEW_IMAGES[name];
  assert.equal(typeof data, "string", `${name} is embedded`);
  assert.ok(data.startsWith(PREFIX), `${name} is a PNG data URI`);
  return Buffer.from(data.slice(PREFIX.length), "base64");
}

test("the three 1.1.4 subjects are one picture per change, light paired with dark", () => {
  const subjects = assets.WHATS_NEW_SUBJECTS;
  assert.equal(subjects.length, 3, "one subject per change the release makes");
  assert.deepEqual(
    subjects.map((shot) => shot.file),
    NAMES.filter((name) => name.endsWith("-light.png")),
    "the subjects are the three light pictures, in release order",
  );
  assert.deepEqual(
    subjects.map((shot) => shot.dark),
    NAMES.filter((name) => name.endsWith("-dark.png")),
    "each subject carries its dark pair",
  );
  for (const shot of subjects) {
    assert.notEqual(shot.dark, shot.file, "a pair is two pictures");
  }
});

test("every subject ships a real 2x PNG under the bundle budget", () => {
  for (const name of NAMES) {
    const png = pngFrom(name);
    assert.ok(png.subarray(0, 8).equals(PNG_MAGIC), `${name} is a PNG`);
    assert.ok(png.length <= BUDGET, `${name} is ${png.length}B, over the ${BUDGET}B budget`);
    const width = png.readUInt32BE(16);
    const height = png.readUInt32BE(20);
    assert.ok(width >= 1200 && height >= 800, `${name} is ${width}x${height}, a 2x capture of a pane`);
    assert.ok(width % 2 === 0 && height % 2 === 0, `${name} is an exact 2x capture`);
  }
});

test("the embedded bytes are the committed pictures, byte for byte", () => {
  for (const name of NAMES) {
    const onDisk = read(`assets/whats-new/${name}`);
    const embedded = pngFrom(name);
    assert.ok(embedded.equals(onDisk), `${name}: main.js carries the committed file, byte for byte`);
  }
});

test("the alt text describes the change, not the pixels", () => {
  const wanted = [/privacy mode on/i, /Costs card/i, /no recorded costs/i];
  assets.WHATS_NEW_SUBJECTS.forEach((shot, index) => {
    const alt = String(shot.alt ?? "").trim();
    assert.ok(alt.length >= 60, `subject ${index + 1} says enough to be useful`);
    assert.match(alt, wanted[index], `subject ${index + 1} describes its own change`);
    assert.doesNotMatch(alt, /^\s*(a\s+)?(screenshot|image|picture)\b/i, "the alt is not a caption for an image");
    assert.doesNotMatch(alt, /\b\d+\s?(px|pixels)\b/i, "the alt does not describe the pixels");
  });
});

test("the dialog resolves an embedded subject, and nothing else", () => {
  for (const shot of assets.WHATS_NEW_SUBJECTS) {
    assert.equal(assets.embeddedWhatsNewImage(shot.file), assets.WHATS_NEW_IMAGES[shot.file]);
    assert.equal(assets.embeddedWhatsNewImage(` ${shot.dark} `), assets.WHATS_NEW_IMAGES[shot.dark], "a padded name still resolves");
  }
  assert.equal(assets.embeddedWhatsNewImage("1.1.4-notes-not-a-picture.png"), null);
  assert.equal(assets.embeddedWhatsNewImage(""), null);
  assert.equal(assets.embeddedWhatsNewImage(null), null);
});
