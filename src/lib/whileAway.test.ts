// Run: node --experimental-strip-types src/lib/whileAway.test.ts
import assert from "node:assert/strict";
import type { ActivityRow, KanbanCard } from "../ipc";
import { absenceAt, AWAY_MS, awayRows, eventsOfCards, eventsOfHistory, eventsOfSessions, HISTORY_MS, historyCut, savedPresence, SLEPT_MS } from "./whileAway.ts";

const NOW = 1_800_000_000_000;
const MIN = 60_000;

// Away: not used for a while, or the computer slept.
assert.equal(absenceAt({ lastUse: null, tick: null }, NOW), null, "a first launch was no absence");
assert.equal(absenceAt({ lastUse: NOW - AWAY_MS + 1, tick: NOW - 1000 }, NOW), null);
assert.deepEqual(absenceAt({ lastUse: NOW - AWAY_MS, tick: NOW - 1000 }, NOW), { since: NOW - AWAY_MS, back: NOW });
assert.deepEqual(absenceAt({ lastUse: NOW - 4 * MIN, tick: NOW - SLEPT_MS }, NOW), { since: NOW - 4 * MIN, back: NOW }, "asleep");
assert.equal(absenceAt({ lastUse: NOW + 5, tick: NOW + 5 }, NOW), null, "a clock set back is no absence");
assert.equal(absenceAt({ lastUse: 5, tick: null }, NOW)!.since, NOW - HISTORY_MS);

// What an older version left (nothing), or anything odd, reads as not known.
for (const raw of [null, "", "abc", "{}", "-5", "0", "1e9", "12.5", String(NOW + 1), "9".repeat(40)]) {
  assert.equal(savedPresence(raw, NOW), null, String(raw));
}
assert.equal(savedPresence(String(NOW - 1), NOW), NOW - 1);

const a = { since: NOW - 60 * MIN, back: NOW };
const row = (over: Partial<ActivityRow>): ActivityRow =>
  ({ id: "x", kind: "verify", state: "passed", title: "Dark mode", detail: "secret detail", workspaceId: "w", workspaceName: "W", cardId: "c", runId: null, at: NOW - MIN, count: 9, ...over }) as ActivityRow;
assert.deepEqual(
  eventsOfHistory(
    [
      row({}),
      row({ state: "failed", cardId: "d" }),
      row({ state: "no_checks" }),
      row({ at: a.since }),
      row({ at: NOW + 1 }),
      row({ cardDeleted: true, cardId: null }),
      row({ kind: "run", state: "done", cardId: null, runId: "r" }),
      row({ kind: "run", state: "killed", cardId: null, runId: "r2" }),
      row({ kind: "swarm", state: "done", title: "what the person wrote" }),
      row({ kind: "discussion", state: "completed", title: "what the person wrote" }),
    ],
    a,
  ).map((e) => e.what),
  ["checksPassed", "checksFailed", "runDone"],
);

const card = (over: object) => ({ id: "c", workspaceId: "w", title: "Dark mode", ...over }) as unknown as KanbanCard;
const review = (over: object) => card({ builder: { review: { status: "done", verdict: "approve", at: NOW - 5, excerpt: "the answer", ...over } } });
const whatOf = (c: KanbanCard) => eventsOfCards([c], a).map((e) => e.what);
assert.deepEqual(whatOf(review({})), ["approved"]);
assert.deepEqual(whatOf(review({ verdict: "changes_requested" })), ["changes"]);
assert.deepEqual(whatOf(review({ verdict: "incomplete" })), ["reviewIncomplete"]);
assert.deepEqual(whatOf(review({ status: "failed", verdict: null })), ["reviewFailed"]);
assert.deepEqual(whatOf(review({ verdict: null })), [], "no verdict recorded: nothing is said");
assert.deepEqual(whatOf(review({ status: "skipped" })), []);
assert.deepEqual(whatOf(review({ status: "running" })), []);
assert.deepEqual(whatOf(card({ pr: { state: "merged", mergedAt: NOW - 5 } })), ["merged"]);
assert.deepEqual(whatOf(card({ pr: { state: "merged" } })), [], "no time: not said");
assert.deepEqual(whatOf(card({ archived: true, pr: { mergedAt: NOW - 5 } })), []);

const session = (kind: string, since: number | null, question?: string) =>
  eventsOfSessions([{ workspaceId: "w", target: { kind: "tile", tileId: "t" }, title: "T", state: { kind, since, question } as never }], a).map((e) => e.what);
assert.deepEqual(session("asks", NOW - 5, "choice"), ["asked"]);
assert.deepEqual(session("asks", NOW - 5, "usageLimit"), ["limit"]);
assert.deepEqual(session("yourTurn", NOW - 5), ["finished"]);
assert.deepEqual(session("yourTurn", a.since - 5), [], "it had finished before");
for (const [k, since] of [["yourTurn", null], ["unknown", NOW - 5], ["idle", NOW - 5], ["working", NOW - 5]] as const) assert.deepEqual(session(k, since), []);

// One row a card, all that happened there; what to look at comes first.
const rows = awayRows([
  { workspaceId: "w", target: { kind: "card", cardId: "c" }, title: "Dark mode", what: "merged", at: 9 },
  { workspaceId: "w", target: { kind: "card", cardId: "c" }, title: "Dark mode", what: "checksPassed", at: 5 },
  { workspaceId: "w", target: { kind: "tile", tileId: "t" }, title: "T", what: "asked", at: 2 },
]);
assert.deepEqual(rows.map((r) => [r.title, r.words, r.at]), [
  ["T", "Stopped on a question", 2],
  ["Dark mode", "Checks passed · Pull request merged", 9],
]);

assert.equal(historyCut([row({})], { checks: 1 }, a), false);
assert.equal(historyCut([row({})], { checks: 300 }, a), true);
assert.equal(historyCut([row({}), row({ at: 1 })], { checks: 300 }, a), false, "it goes back past the absence");
console.log("whileAway: ok");
