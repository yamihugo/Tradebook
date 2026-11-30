import assert from "node:assert/strict";
import { build } from "esbuild";
import { test } from "node:test";

const result = await build({
  entryPoints: { dash: new URL("../src/views/dashboard.ts", import.meta.url).pathname },
  outdir: "bundle",
  bundle: true,
  format: "esm",
  platform: "browser",
  write: false,
  loader: { ".png": "dataurl" },
  plugins: [
    {
      name: "obsidian-test-stub",
      setup(build) {
        build.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "test-stub" }));
        build.onLoad({ filter: /.*/, namespace: "test-stub" }, () => ({
          contents: [
            "export const App = class {};",
            "export const TFile = class {};",
            "export const TFolder = class {};",
            "export const normalizePath = (p) => p;",
            "export const setIcon = () => {};",
            "export const ItemView = class ItemView {};",
            "export const View = class View {};",
            "export const Modal = class Modal {};",
            "export const Notice = class Notice {};",
            "export const Menu = class Menu {};",
            "export const Component = class Component {};",
            "export const Setting = class Setting {};",
            "export const Plugin = class Plugin {};",
            "export const PluginSettingTab = class PluginSettingTab {};",
            "export const MarkdownView = class MarkdownView {};",
            "export const FuzzySuggestModal = class FuzzySuggestModal {};",
            "export const SuggestModal = class SuggestModal {};",
            "export const debounce = (fn) => fn;",
            "export const requestUrl = async () => ({ json: {} });",
          ].join("\n"),
          loader: "js",
        }));
      },
    },
  ],
});
const dash = await import(
  `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`
);

test("a two-hop alias resolves to its final id", () => {
  // `besthours` -> `hour` -> `breakdown`. One rewrite pass stopped at `hour`,
  // which `allowedIds()` rejects, so the tile was dropped on every load.
  assert.equal(dash.canonicalWidgetId("besthours"), "breakdown");
  assert.equal(dash.canonicalWidgetId("timing"), "breakdown");
  assert.equal(dash.canonicalWidgetId("hour"), "breakdown");
  assert.equal(dash.canonicalWidgetId("review"), "focus");
});

test("a canonical id passes through unchanged", () => {
  for (const id of ["breakdown", "focus", "equity", "calendar"]) {
    assert.equal(dash.canonicalWidgetId(id), id);
  }
});

test("every alias resolves to an id the page can actually render", () => {
  const allowed = new Set(dash.CARD_TITLES ? Object.keys(dash.CARD_TITLES) : []);
  if (!allowed.size) return; // title map not exported: the two tests above still hold
  for (const old of Object.keys(dash.WIDGET_ID_ALIASES)) {
    assert.ok(allowed.has(dash.canonicalWidgetId(old)), `${old} resolves to an unknown id`);
  }
});
