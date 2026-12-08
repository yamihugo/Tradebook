import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import path from "node:path";

/**
 * Retention: 7 daily + 4 weekly + 6 monthly, a 48-hour floor, a 100 MB budget,
 * and D7's weekly cadence above ~8 MB.
 *
 * The cases pin the rules that make rotation safe rather than merely tidy: the
 * newest snapshot never goes, nothing younger than 48 hours goes, a budget
 * prune removes the oldest kept snapshot first and says why, and two runs over
 * the same folder produce the same plan. The 200-day population is long enough
 * to fill all three buckets — a 60-day history cannot hold six months of
 * monthlies, which is why the full 7/4/6 count is proven here rather than on a
 * two-month sample.
 *
 * Point RETENTION_SRC at a stub that keeps the newest seven files by count (the
 * behaviour of `lib/backup.ts` today) and every test here fails.
 */

const root = path.resolve(import.meta.dirname, "..");
const entry = process.env.RETENTION_SRC
  ? path.resolve(process.env.RETENTION_SRC)
  : path.join(root, "src/lib/backupRetention.ts");

const bundle = await build({
  entryPoints: { retention: entry },
  bundle: true,
  format: "esm",
  platform: "browser",
  outdir: "bundle",
  write: false,
});
const { planRetention, cadenceFor, formatMegabytes } = await import(
  `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`
);

const MB = 1024 * 1024;
const DAY = 24 * 60 * 60 * 1000;
const NOW = "2026-12-10T12:00:00.000Z";

function snapshot(day, { bytes = 1000, time = "090000", device = "a1b2" } = {}) {
  return {
    name: `tradebook-snapshot-${day}-${time}Z-${device}.json`,
    takenAt: `${day}T${time.slice(0, 2)}:${time.slice(2, 4)}:${time.slice(4, 6)}.000Z`,
    bytes,
  };
}

function daysEndingAt(endDay, count) {
  const end = Date.parse(`${endDay}T00:00:00.000Z`);
  const days = [];
  for (let i = count - 1; i >= 0; i--) days.push(new Date(end - i * DAY).toISOString().slice(0, 10));
  return days;
}

function names(entries) {
  return entries.map((item) => item.name);
}

test("ten consecutive days: the newest seven stay, the oldest three go oldest-first", () => {
  const days = daysEndingAt("2026-12-10", 10); // 1 … 10 Dec
  const entries = days.map((day) => snapshot(day));

  const plan = planRetention(entries, NOW);

  assert.deepEqual(plan.keep, names([10, 9, 8, 7, 6, 5, 4].map((d) => snapshot(`2026-12-${String(d).padStart(2, "0")}`))));
  assert.deepEqual(
    plan.delete,
    names(["2026-12-01", "2026-12-02", "2026-12-03"].map((day) => snapshot(day))),
    "deletions are ordered oldest-first, the order they should be removed in"
  );
  for (const name of plan.delete) assert.match(plan.reasonByDelete[name], /outside the 7-day, 4-week and 6-month/);
});

test("200 days fills all three buckets: 7 daily + 4 weekly + 6 monthly", () => {
  const days = daysEndingAt("2026-12-10", 200);
  const entries = days.map((day) => snapshot(day, { bytes: 1 * MB }));

  const plan = planRetention(entries, NOW);

  assert.equal(plan.keep.length, 17, "7 + 4 + 6, and a snapshot in two buckets counts once");
  assert.equal(plan.delete.length, entries.length - 17);

  // Daily: the seven UTC days in the window.
  for (const day of ["2026-12-04", "2026-12-05", "2026-12-06", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10"]) {
    assert.ok(plan.keep.includes(snapshot(day).name), `${day} must be kept as a daily`);
  }
  // Weekly: the newest snapshot of each of the four ISO weeks older than the
  // daily window. The week that contains the window's first day is excluded
  // whole; the four before it each contribute their newest day.
  for (const day of ["2026-11-29", "2026-11-22", "2026-11-15", "2026-11-08"]) {
    assert.ok(plan.keep.includes(snapshot(day).name), `${day} must be kept as a weekly`);
  }
  assert.ok(!plan.keep.includes(snapshot("2026-12-03").name), "the week overlapping the daily window is not a weekly bucket");
  // Monthly: October back to May, one per month, months already represented
  // by a daily or weekly (December, November) excluded.
  for (const day of ["2026-10-31", "2026-09-30", "2026-08-31", "2026-07-31", "2026-06-30", "2026-05-31"]) {
    assert.ok(plan.keep.includes(snapshot(day).name), `${day} must be kept as a monthly`);
  }
  assert.ok(!plan.keep.includes(snapshot("2026-11-30").name), "November already has a weekly");
  assert.ok(!plan.keep.includes(snapshot("2026-10-30").name), "one snapshot per monthly bucket");
});

test("nothing younger than 48 hours is deleted, even when it is not in a bucket", () => {
  const entries = ["00", "01", "02", "03", "04", "05", "06", "07", "08", "09"].map((hour) =>
    snapshot("2026-12-10", { time: `${hour}0000` })
  );

  const plan = planRetention(entries, "2026-12-10T12:00:00.000Z");

  assert.equal(plan.keep.length, 10, "the daily bucket picks one; the floor protects the other nine");
  assert.deepEqual(plan.delete, []);
});

test("the newest snapshot is never deleted, even when older points must go", () => {
  const months = [];
  for (let i = 0; i < 14; i++) {
    const date = new Date(Date.UTC(2019, 0, 1));
    date.setUTCMonth(date.getUTCMonth() + i);
    months.push(snapshot(date.toISOString().slice(0, 10)));
  }
  const plan = planRetention(months, NOW);

  assert.ok(plan.keep.includes(months[months.length - 1].name), "the newest survives even a full bucket set");
  assert.equal(plan.keep.length, 10, "4 weekly + 6 monthly; a sparse history cannot keep everything");
  assert.equal(plan.delete.length, 4);
});

test("a snapshot dated in the future is never pruned and never reaches the budget", () => {
  const old = [];
  for (let month = 0; month < 10; month++) {
    old.push(snapshot(new Date(Date.UTC(2026, month, 1)).toISOString().slice(0, 10), { bytes: 10 * MB }));
  }
  const recent = snapshot("2026-12-10", { bytes: 10 * MB });
  const future = snapshot("2026-12-13", { bytes: 500 * MB });
  const budget = 200 * MB;

  const plan = planRetention([future, ...old, recent], NOW, { budgetBytes: budget });

  assert.ok(plan.keep.includes(future.name), "clock skew is kept, not rotated");
  assert.equal(plan.reasonByDelete[future.name], undefined);
  assert.deepEqual(plan.delete, [], "the 500 MB future file must not count toward the 200 MB budget");
});

test("the budget drops the oldest kept snapshots first, with a reason", () => {
  const days = daysEndingAt("2026-12-10", 200);
  const entries = days.map((day) => snapshot(day, { bytes: 7 * MB })); // 17 kept = 119 MB
  const budget = 100 * MB;

  const plan = planRetention(entries, NOW, { budgetBytes: budget });

  const budgetDeletes = plan.delete.filter((name) => /budget/.test(plan.reasonByDelete[name]));
  assert.deepEqual(
    budgetDeletes,
    names(["2026-05-31", "2026-06-30", "2026-07-31"].map((day) => snapshot(day))),
    "monthly before weekly before daily, oldest first inside each"
  );
  for (const name of budgetDeletes) assert.match(plan.reasonByDelete[name], /over its 100 MB budget/);

  const byName = new Map(entries.map((item) => [item.name, item]));
  const keptBytes = plan.keep.reduce((sum, name) => sum + byName.get(name).bytes, 0);
  assert.ok(keptBytes <= budget, `kept ${keptBytes} bytes, budget ${budget}`);
  assert.equal(plan.keep.length, 14, "three monthlies make room for the budget");
  assert.ok(plan.keep.includes(snapshot("2026-12-10").name), "the newest survives");
  assert.ok(plan.keep.includes(snapshot("2026-12-09").name), "and so does the second-newest");
});

test("the budget cannot cross the floor: young snapshots survive an impossible budget", () => {
  const entries = ["00", "01", "02", "03", "04", "05", "06", "07", "08"].map((hour) =>
    snapshot("2026-12-10", { time: `${hour}0000`, bytes: 10 * MB })
  );
  const plan = planRetention(entries, NOW, { budgetBytes: 5 * MB });

  assert.equal(plan.keep.length, 9);
  assert.deepEqual(plan.delete, [], "the floor wins, and the plan does not pretend otherwise");
});

test("ties are broken by name, and input order never changes the plan", () => {
  const tied = [
    snapshot("2026-10-01", { device: "bbbb" }),
    snapshot("2026-10-01", { device: "aaaa" }),
    snapshot("2026-12-10"),
    snapshot("2026-12-09"),
  ];

  const forward = planRetention(tied, NOW);
  const backward = planRetention([...tied].reverse(), NOW);

  assert.deepEqual(forward, backward, "same folder, same plan");
  const kept = tied.filter((item) => forward.keep.includes(item.name)).map((item) => item.name);
  assert.ok(kept.includes(snapshot("2026-10-01", { device: "aaaa" }).name), "the smaller name wins the tie");
  assert.ok(!kept.includes(snapshot("2026-10-01", { device: "bbbb" }).name));
});

test("cadence switches at the threshold and the sentence names the cost", () => {
  assert.equal(cadenceFor(8 * MB - 1).cadence, "daily", "below ~8 MB stays daily");
  assert.equal(cadenceFor(8 * MB).cadence, "weekly", "at the threshold, weekly");
  assert.equal(cadenceFor(8 * MB, { thresholdBytes: 16 * MB }).cadence, "daily", "the threshold is configurable");

  const large = cadenceFor(Math.round(9.2 * MB));
  assert.equal(large.cadence, "weekly");
  assert.equal(
    large.sentence,
    "Your journal is large (9.2 MB). A copy costs 9.2 MB, so a week of daily copies would be ~64 MB; " +
      "automatic snapshots now run weekly. [Export a copy] is the cheaper way to keep a portable one.",
    "the wording lives here, once"
  );

  const small = cadenceFor(4 * MB);
  assert.equal(small.cadence, "daily");
  assert.equal(
    small.sentence,
    "Your journal is 4 MB. A copy costs 4 MB, so a week of daily copies stays around 28 MB; automatic snapshots run daily."
  );

  assert.equal(formatMegabytes(1.25 * MB), "1.3", "sizes are one decimal place, like the UI");
  assert.throws(() => cadenceFor(-1));
});
