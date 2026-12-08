import { spawnSync } from "node:child_process";

/**
 * Is a Chromium we can actually run available here?
 *
 * The five browser tests used to probe with `spawnSync("chromium", ["--version"])`
 * and no timeout. On a machine where `chromium` exists but cannot start (a snap
 * shim with no daemon, a container without a display), that call does not fail —
 * it waits, and the whole suite waits with it. GitHub's runner then spent an hour
 * in the test step and exited 1 with nothing in the log to say why.
 *
 * A probe may be wrong; it may not be unbounded.
 */
export function chromiumAvailable() {
  const bin = process.env.CHROMIUM_BIN || "chromium";
  try {
    const probe = spawnSync(bin, ["--version"], { encoding: "utf8", timeout: 5_000 });
    return probe.status === 0;
  } catch {
    return false;
  }
}

/** The binary the browser tests should use, honouring CHROMIUM_BIN. */
export function chromiumBin() {
  return process.env.CHROMIUM_BIN || "chromium";
}
