import assert from "node:assert/strict";
import { readWeeklyUsage, usagePromptClear, validUntil, weeklyHint, weeklyUsageWatcher } from "./claudeWeeklyUsage.ts";

const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const now = new Date(2026, 11, 30, 11, 55).getTime();
const panel = [
  "Settings: Status Config Usage (←/→ or tab to cycle)",
  "Current session", "██ 8% used", "Resets 1pm",
  "Current week (all models)", " ██▍ 24% used", `Resets Jan 2, 1:30pm (${zone})`,
  "Current week (Sonnet only)", "█ 95% used", "Resets 2pm",
  "Extra usage", "█ 6% used", "Esc to cancel", "",
];
const reading = readWeeklyUsage(panel, now);
assert.deepEqual(reading, { remaining: 76, observedAt: now, resetsAt: new Date(2027, 0, 2, 13, 30).getTime() });
assert.match(weeklyHint(reading, now)!, /^76% left this week/);
assert.equal(weeklyHint(reading, now - 1), undefined);
assert.equal(weeklyHint(reading, now + 15 * 60_000), undefined);
const replace = (i: number, value: string) => readWeeklyUsage(panel.map((row, j) => i === j ? value : row), now);
assert.equal(replace(5, "100% used")?.remaining, 0);
assert.equal(replace(5, "0% used")?.remaining, 100);
assert.equal(replace(5, "█ 23.7% used")?.remaining, 76);
assert.equal(replace(5, "101% used"), null);
assert.equal(replace(5, "2% left"), null);
assert.equal(replace(4, "Current week (Sonnet only)"), null);
assert.equal(replace(6, `Resets Dec 20, 1pm (${zone})`), null);
assert.equal(replace(6, `Resets Feb 30, 5pm (${zone})`), null);
assert.equal(replace(6, "Resets Jan 2, 3pm (Unclear)"), null);
const near = replace(6, `Resets 12pm (${zone})`)!;
assert.equal(validUntil(near), now + 5 * 60_000);
assert.equal(weeklyHint(near, near.resetsAt), undefined);
assert.equal(readWeeklyUsage(panel.slice(1), now), null);
assert.equal(readWeeklyUsage(panel.slice(0, 10), now), null);
assert.equal(readWeeklyUsage([...panel, "❯"], now), null);

// Claude Code 2.1.353 scrolls the panel and may omit the Escape hint.
// The vertical bar is a pace marker, not a percent. Values here are synthetic.
const scrolled = [
  "  Settings  Status   Config   Usage   Stats",
  "Current week (all models)",
  "  ███▌┃                17% used",
  `Resets Jan 2 at 6am (${zone}) · day 5 of 7`,
  "Current week (Fable)", "█▌   ┃ 8% used",
  `Resets Jan 2 at 6am (${zone})`,
  "Usage credits", "█████████▎ 93% used", "Session            ↓",
];
const updated = readWeeklyUsage(scrolled, now);
assert.deepEqual(updated, { remaining: 83, observedAt: now, resetsAt: new Date(2027, 0, 2, 6).getTime() });
// The pace badge belongs to the title. It does not scale the percentage.
const withBadge = (rows: string[]) => rows.map(row =>
  row.replace("Current week (all models)", "Current week (all models) · Up to 2x"));
assert.deepEqual(readWeeklyUsage(withBadge(scrolled), now), updated);
assert.equal(readWeeklyUsage(scrolled.map(line => line + (line.includes("all models") ? " · other" : "")), now), null);
assert.equal(readWeeklyUsage(withBadge(scrolled).slice(0, 3), now), null);
assert.equal(readWeeklyUsage(scrolled.slice(0, 3), now), null);
assert.equal(readWeeklyUsage([...scrolled, "❯"], now), null);
assert.equal(readWeeklyUsage(scrolled.slice(1), now), null);
assert.equal(readWeeklyUsage([...scrolled, ...scrolled], now), null);
assert.equal(readWeeklyUsage(scrolled.map(line => line.replace("all models", "Fable")), now), null);
assert.equal(readWeeklyUsage(scrolled.map(line => line.replace("17% used", "17% left")), now), null);

// Two side-by-side panels. Keep the zone and the whole bar: both wrap.
// A profile with zero use still has a pace marker on a line of its own.
const compact = [
  scrolled[0], "Current week (all models) · Resets Jan 2 at 12pm",
  `  (${zone})`, "    ┃", "0% used · day 5 of 7", "",
  "Current week (Fable) · Resets Jan 2 at 6am", `(${zone})`, "███  ┃", "52% used", "↓",
];
const full = readWeeklyUsage(compact, now);
assert.deepEqual(full, { remaining: 100, observedAt: now, resetsAt: new Date(2027, 0, 2, 12).getTime() });
assert.deepEqual(readWeeklyUsage(withBadge(compact), now), full);
const changeCompact = (i: number, value: string) =>
  readWeeklyUsage(compact.map((line, j) => i === j ? value : line), now);
assert.equal(changeCompact(4, "100% used · day 5 of 7")?.remaining, 0);
assert.equal(changeCompact(4, "8% used · day 5 of 7")?.remaining, 92);
assert.equal(changeCompact(1, "Current week (all models) · Resets Dec 28 at 12pm"), null);
assert.equal(changeCompact(2, "(Unclear)"), null);
assert.equal(changeCompact(2, ""), null);
assert.equal(changeCompact(3, "██▋ ┃")?.remaining, 100);
assert.equal(changeCompact(3, "Current session"), null);
assert.equal(changeCompact(4, "8% used · day 8 of 7"), null);
assert.equal(changeCompact(4, "8% used"), null);
assert.equal(changeCompact(6, "Current week (all models)"), null);
assert.equal(changeCompact(10, "❯"), null);
assert.deepEqual(readWeeklyUsage([compact[0], compact[1] + " " + compact[2], compact[3] + " " + compact[4], "↓"], now), full);

// On a Mac the startup suggestion can have plain cells even when the
// prompt is empty. The exception only applies to this exact cell layout.
const row = (text: string) => Array.from(text, ch => ({ ch }));
const hint = row('❯\u00a0Try "fix lint errors"');
assert.equal(usagePromptClear(true, hint), true);
assert.equal(usagePromptClear(false, null), true);
assert.equal(usagePromptClear(null, hint), false);
assert.equal(usagePromptClear(true, null), false);
for (const text of ['❯ my draft', '❯ Try "a" more', '❯ Try "[Image #1]"', '❯ /usage', '❯ Try "a" "b"']) {
  assert.equal(usagePromptClear(true, row(text)), false);
}

const watcher = weeklyUsageWatcher();
const observe = (id = "main", at = now) => watcher.observe(panel, id, at);
assert.equal(observe(), null);
for (const c of "/usage\r") watcher.input(c, "main", now);
assert.equal(watcher.observe(panel.slice(0, 5), "main", now), null);
assert.equal(watcher.watching(), true);
assert.deepEqual(observe(), reading);
assert.equal(watcher.watching(), false);
assert.equal(observe(), null);
watcher.input("/usage\r", "main", now);
assert.equal(observe("secondary"), null);
assert.equal(observe(), null);
watcher.input("/usage\r", "main", now);
assert.equal(observe("main", now + 20_000), null);
watcher.input("/usage\r", undefined, now);
assert.equal(observe(), null);
watcher.input("/usage\r", "main", now);
watcher.input("\x1b", "main", now);
assert.equal(observe(), null);
watcher.input("tell me about /usage\r", "main", now);
assert.equal(observe(), null);
watcher.input("\x1b[200~/usage\x1b[201~", "main", now);
watcher.input("\r", "main", now);
assert.deepEqual(observe(), reading);

// A reading is not itself proof that nothing was interrupted.
const view = weeklyUsageWatcher();
view.input("/usage\r", "main", now);
assert.deepEqual(view.observe(compact, "main", now), full);
assert.equal(view.viewing(compact, "main", now), false);
for (const c of "/usage\r") view.input(c, "main", now, () => c === "/");
assert.equal(view.viewing(compact, "main", now), false);
assert.deepEqual(view.observe(compact, "main", now), full);
assert.equal(view.viewing(compact, "main", now), true);
assert.equal(view.viewing(scrolled, "main", now), true);
assert.equal(view.viewing(compact, "other", now), false);
assert.equal(view.viewing(["❯"], "main", now), false);
view.input("\x1b", "main", now);
assert.equal(view.viewing(compact, "main", now), false);
view.input("/usage", "main", now, () => true);
view.input("\r", "main", now);
view.observe(compact, "main", now);
view.observe(["❯"], "main", now);
assert.equal(view.viewing(compact, "main", now), false);
view.input("/usage\r", "main", now, () => true);
view.observe(compact, "main", now, true);
assert.equal(view.open(), false);
view.input("/usage\r", "main", now, () => true);
view.observe(compact, "main", now);
view.observe(compact, "other", now);
assert.equal(view.open(), false);
console.log("claudeWeeklyUsage: ok");
