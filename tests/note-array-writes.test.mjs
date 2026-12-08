import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import path from "node:path";

/**
 * Array frontmatter writes, as bytes.
 *
 * Three ways the writer could damage a note, each one reachable from a single
 * tag-chip click in Trade Detail:
 *  - it rewrote the first `key:` line anywhere in the file, so a body line that
 *    looked like a field was replaced and the field itself never written;
 *  - it replaced only the key line of a block list, leaving the `  - item` lines
 *    behind as invalid YAML for Obsidian's Properties, its tag index, Dataview;
 *  - it wrote a raw newline inside a value, which turns the array into a
 *    multi-line scalar the reader then reads as an empty list.
 */

const root = path.resolve(import.meta.dirname, "..");

const stub = `
  export class App {}
  export class TFile {}
  export class Modal { constructor() {} open() {} close() {} }
  export class Notice { constructor() {} }
  export const apiVersion = "1.7.2";
  export const setIcon = () => {};
  export const normalizePath = (p) => String(p).replace(/\\\\/g, "/").replace(/^\\/+|\\/+$/g, "").replace(/\\/{2,}/g, "/");
`;

const built = await build({
  entryPoints: [path.join(root, "src/storage.ts")],
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
  loader: { ".png": "dataurl" },
  plugins: [{
    name: "obsidian-host",
    setup(b) {
      b.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "host" }));
      b.onLoad({ filter: /^obsidian$/, namespace: "host" }, () => ({ contents: stub, loader: "js" }));
    },
  }],
});
const storage = await import(
  `data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString("base64")}`
);

function harness(text) {
  const file = { path: "Tradebook/2026/12/trades/note.md", text };
  const app = {
    vault: {
      process: async (f, fn) => {
        f.text = fn(f.text);
        return f.text;
      },
    },
  };
  return { file, app };
}

test("a block list Obsidian wrote is replaced whole, leaving no orphan items", async () => {
  const { file, app } = harness("---\ntags:\n  - old-one\n  - old-two\nsymbol: NQ\n---\n\n# note\n");
  await storage.updateTradeArrayFields(app, file, { tags: ["Breakout"] });

  assert.match(file.text, /^tags: \["Breakout"\]$/m);
  assert.doesNotMatch(file.text, /^\s+- old-one$/m, "the old items are gone with the key line");
  assert.doesNotMatch(file.text, /^\s+- old-two$/m);
  assert.match(file.text, /^symbol: NQ$/m, "the next field is untouched");
  assert.match(file.text, /\n# note\n$/, "the body is untouched");
  // The header must still be exactly one block: a leftover indented line would
  // make the whole frontmatter invalid YAML for every other tool.
  const fm = /^---\n([\s\S]*?)\n---/.exec(file.text);
  assert.ok(fm, "the note still has a header");
  assert.equal(fm[1].split("\n").filter((l) => l.trim().startsWith("- ")).length, 0);
});

test("a body line that looks like a field is not the field", async () => {
  const body = "setups: mine, from the body\n";
  const { file, app } = harness(`---\nsymbol: NQ\n---\n\n${body}`);
  await storage.updateTradeArrayFields(app, file, { setups: ["Breakout"] });

  assert.ok(file.text.endsWith(body), "the trader's sentence is byte-identical");
  assert.match(file.text, /^setups: \["Breakout"\]$/m, "and the field is written in the header");
});

test("a note with no header is not edited at all", async () => {
  const original = "setups: just a line in a note with no header\n";
  const { file, app } = harness(original);
  await storage.updateTradeArrayFields(app, file, { setups: ["Breakout"] });
  assert.equal(file.text, original);
});

test("CRLF notes stay CRLF, with no lone line feed added", async () => {
  const { file, app } = harness("---\r\nsymbol: NQ\r\n---\r\n\r\n# note\r\n");
  await storage.updateTradeArrayFields(app, file, { setups: ["Breakout"] });
  assert.match(file.text, /^setups: \["Breakout"\]\r$/m);
  assert.equal(file.text.includes("\n") && /[^\r]\n/.test(file.text), false, "no bare \\n");
});

test("a tag with a newline stays one value and never empties the list", async () => {
  const { file, app } = harness("---\nsymbol: NQ\n---\n\n# note\n");
  await storage.updateTradeArrayFields(app, file, { setups: ["two\nlines"] });
  const line = file.text.split(/\r?\n/).find((l) => l.startsWith("setups:"));
  assert.ok(line, "the field is on one line");
  assert.match(line, /"two\\nlines"/, "the newline is escaped, not written raw");
  assert.equal(line.split("\n").length, 1);
});

test("a single-quoted list from another tool keeps its comma", () => {
  // Obsidian, Dataview and hand edits all write single-quoted YAML. The release
  // promises such a list reads as its items; before this, the comma inside the
  // first item split it into two tags and left a stray quote in each.
  const note = "---\ndate: 2026-12-01\nsymbol: NQ\ndirection: long\nsetups: ['failed breakout, chased', 'reversal']\n---\n";
  const trade = storage.parseTradeFromMarkdown(note);
  assert.deepEqual(trade.setups, ["failed breakout, chased", "reversal"]);
});

test("a tag holding a line break reads back as that one tag", () => {
  const trade = storage.parseTradeFromMarkdown('---\nsetups: ["two\\nlines"]\n---\n');
  assert.deepEqual(trade.setups, ["two\nlines"]);
});

test("a quoted tag that is only an apostrophe survives", () => {
  const trade = storage.parseTradeFromMarkdown("---\nsetups: [\"don't chase\", 'reversal']\n---\n");
  assert.deepEqual(trade.setups, ["don't chase", "reversal"]);
});
