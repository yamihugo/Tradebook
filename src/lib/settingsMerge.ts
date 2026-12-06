/**
 * Merging settings when two devices write `data.json`.
 *
 * `saveData` replaces the whole file. Obsidian Sync, or a second window, can change
 * a setting between our load and our write; writing our copy then loses their
 * change. The fix is not "reload afterwards" — by then the file is ours — it is to
 * read the file immediately before writing and keep whatever we did not touch.
 *
 * That needs three objects: what we loaded (`base`), what we want now (`mine`), and
 * what is on disk at this instant (`disk`). The fields we actually changed are the
 * difference between `base` and `mine`; everything else comes from `disk`.
 */

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/** The top-level settings this session has actually changed. */
export function settingsDeltaKeys(base: unknown, mine: unknown): string[] {
  const b = isRecord(base) ? base : {};
  const m = isRecord(mine) ? mine : {};
  const keys = new Set([...Object.keys(b), ...Object.keys(m)]);
  const changed: string[] = [];
  for (const key of keys) {
    if (!same(b[key], m[key])) changed.push(key);
  }
  return changed.sort();
}

/**
 * The settings to write: what is on disk, with our own changes applied on top.
 *
 * A field neither side touched keeps the disk value. A field we changed wins — a
 * person pressing a button expects it to take effect. A field the other device
 * changed and we did not is preserved, which is the whole point.
 */
export function mergeSettingsDelta(
  disk: unknown,
  base: unknown,
  mine: unknown
): Record<string, unknown> {
  const d = isRecord(disk) ? disk : {};
  const m = isRecord(mine) ? mine : {};
  const out: Record<string, unknown> = { ...d };
  for (const key of settingsDeltaKeys(base, mine)) {
    if (key in m) out[key] = m[key];
    else delete out[key];
  }
  return out;
}

/** True when the file on disk is not the one this session last read or wrote. */
export function settingsChangedElsewhere(disk: unknown, loadedJson: string): boolean {
  if (!loadedJson) return false;
  return JSON.stringify(disk ?? null) !== loadedJson;
}
