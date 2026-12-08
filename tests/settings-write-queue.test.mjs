import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";

/**
 * Two settings writers, one file.
 *
 * `saveData` replaces `data.json` whole. A settings change and a snapshot summary
 * landing together used to race, and the loser's change vanished. And a change
 * made on another device (Obsidian Sync, a second window) was invisible here, so
 * our next save overwrote it — the stale-device clobber users report as "my
 * settings keep resetting".
 */

const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");

test("every settings write goes through one queue", () => {
  assert.ok(/private _settingsWrite: Promise<void>/.test(main), "the chain exists");
  assert.ok(/this\._settingsWrite = this\._settingsWrite/.test(main), "writes are chained, not fired loose");
  assert.ok(/await this\._settingsWrite;/.test(main), "the caller waits for the queued write");
  const loose = main.match(/await this\.saveData\(this\.settings\)/g) ?? [];
  assert.equal(loose.length, 0, "no write bypasses the queue");
});

test("a reload from another device cannot race our own write", () => {
  assert.ok(/async onExternalSettingsChange\(\)/.test(main), "the hook Obsidian calls is implemented");
  assert.ok(/if \(this\._settingsWriteActive\) \{/.test(main), "it stands down while we are writing");
  assert.ok(/_settingsReloadPending = true/.test(main), "and remembers to reload afterwards instead of dropping the change");
  assert.ok(/_settingsWriteActive = true/.test(main) && /_settingsWriteActive = false/.test(main), "the flag is set and cleared around the write");
  assert.ok(/clearTradeCache\(\)/.test(main), "a changed setting drops the cached trades");
  assert.ok(/reloadAllViews\(\)/.test(main), "and the views are redrawn");
});
