// Run: node --experimental-strip-types src/lib/wallReplay.test.ts
import assert from "node:assert/strict";
import type { AwayEvent, AwayKind } from "./whileAway.ts";
import { listOf, momentWords, REPLAY_MS, replayMs, replaySteps, STEPS_MAX, tileOfEvent, toSee, workedHere, WORKED_MS } from "./wallReplay.ts";

const MIN = 60_000;
const HOUR = 60 * MIN;
const T = new Date(2026, 11, 29, 23, 10).getTime(); // a Tuesday
const ev = (id: string, what: AwayKind, at: number, over: Partial<AwayEvent> = {}): AwayEvent => ({ workspaceId: "w", target: { kind: "card", cardId: id }, title: `Card ${id}`, what, at: T + at, ...over });
const keyOf = (e: AwayEvent) => (e.target.kind === "card" && !e.target.cardId.startsWith("gone") ? `card:${e.target.cardId}` : null);
const steps = (...events: AwayEvent[]) => replaySteps(events, keyOf);

// Nothing, one, two: a step for each, in the order they happened.
assert.deepEqual(steps(), []);
const two = steps(ev("b", "checksFailed", 3 * HOUR), ev("a", "asked", 16 * MIN));
assert.deepEqual(two.map((s) => [s.at - T, s.changed]), [[16 * MIN, ["card:a"]], [3 * HOUR, ["card:b"]]]);
assert.deepEqual(two[0].tiles, { "card:a": { at: T + 16 * MIN, words: "Stopped on a question", mark: "needs-you" } });
// What was said stays until the end, and the last thing takes its place.
assert.deepEqual(Object.keys(two[1].tiles), ["card:a", "card:b"]);
const again = steps(ev("a", "checksPassed", MIN), ev("a", "approved", 2 * MIN));
assert.deepEqual(again.map((s) => s.tiles["card:a"].words), ["Checks passed", "The Reviewer approved"]);
assert.deepEqual([again[0].tiles["card:a"].mark, steps(ev("a", "finished", 1))[0].tiles["card:a"].mark], ["ready", "quiet"]);

// Gone from the Wall: said by itself, and no tile changes.
const gone = steps(ev("a", "asked", 1), ev("gone", "merged", 2), ev("b", "finished", 3));
assert.deepEqual(gone[1].elsewhere, { words: "Card gone: Pull request merged", more: 0 });
assert.deepEqual([gone[1].changed, gone[0].elsewhere, gone[2].elsewhere], [[], null, null]);
assert.equal(steps(ev("gone", "merged", 2)).length, 1, "only gone ones");

// Empty hours take no time: each step lasts the same, whatever is between.
const night = steps(ev("a", "asked", 0), ev("b", "asked", 9 * HOUR), ev("c", "asked", 9 * HOUR + 1));
assert.equal(night.length, 3);
assert.equal(replayMs(3), replayMs(2), "few: a calm pace");
assert.ok(replayMs(2) * 3 < REPLAY_MS / 2, "two things don't take ten seconds");

// Two hundred: no more steps, nothing lost, about ten seconds.
const many = Array.from({ length: 200 }, (_, i) => ev(i % 50 === 7 ? `gone${i}` : `c${i % 9}`, i % 2 ? "checksPassed" : "checksFailed", i * MIN));
const film = replaySteps([...many].reverse(), keyOf);
assert.equal(film.length, STEPS_MAX);
assert.ok((film.length + 1) * replayMs(film.length) <= REPLAY_MS);
assert.ok(replayMs(film.length) >= 700, "long enough to be read");
assert.deepEqual(film.map((s) => s.at), [...film.map((s) => s.at)].sort((a, b) => a - b));
assert.equal(film[film.length - 1].at, T + 199 * MIN);
assert.equal(Object.keys(film[film.length - 1].tiles).length, 9);
assert.equal(film.reduce((n, s) => n + (s.elsewhere ? 1 + s.elsewhere.more : 0), 0), 4);
assert.equal(new Set(film[0].changed).size, film[0].changed.length, "a tile once a step");
assert.equal(replaySteps(many.slice(0, STEPS_MAX), keyOf).length, STEPS_MAX);
assert.equal(replaySteps(many.slice(0, STEPS_MAX + 1), keyOf).length, STEPS_MAX);
// Same moment: in the order given.
assert.equal(steps(ev("a", "checksPassed", 5), ev("a", "approved", 5))[1].tiles["card:a"].words, "The Reviewer approved");

// Whose tile it is: a card's own, or the team's that works on it; a chat's by
// its terminal. A run has none.
const items = [
  { viewKey: "team", cards: [{ id: "t1", title: "" }], members: [{ tileId: "x", cardId: null }] },
  { viewKey: "one", cards: [], members: [{ tileId: "y", cardId: "c9" }] },
] as never;
const at = (target: AwayEvent["target"]) => tileOfEvent(items, { target });
assert.deepEqual([at({ kind: "card", cardId: "t1" }), at({ kind: "tile", tileId: "y" }), at({ kind: "card", cardId: "c9" })], ["team", "one", "one"]);
assert.deepEqual([at({ kind: "card", cardId: "no" }), at({ kind: "tile", tileId: "z" }), at({ kind: "run", runId: "r" })], [null, null, null]);

// "since 23:10"; the day too when it was more than a day ago.
const when = (from: number, now: number) => momentWords(from, now, "en-GB");
assert.equal(when(T, T + 9 * HOUR), "23:10");
assert.equal(when(T, T + 24 * HOUR), "23:10");
assert.equal(when(T, T + 24 * HOUR + 1), "Tuesday 23:10");
assert.equal(when(T, T + 6 * 24 * HOUR), "Tuesday 23:10");
assert.equal(when(T, T + 7 * 24 * HOUR), "29 December 23:10", "a week ago is no longer Tuesday");

// Worked here a while: the newest look of this project, against the return.
assert.equal(workedHere({ a: T, b: T + WORKED_MS }, T), true);
assert.equal(workedHere({ a: T + WORKED_MS - 1 }, T), false);
assert.equal(workedHere(undefined, T), false);

// A team's tile says of which card.
assert.equal(replaySteps([ev("a", "checksFailed", 1)], keyOf, new Set(["card:a"]))[0].tiles["card:a"].words, "Card a: Checks failed");

// Something still to look at: not once each was looked at, answered or sent on
// its way from its tile.
{
  const BACK = T + HOUR;
  const its = (kind: string, since: number | null = T) =>
    [{ viewKey: "v", cards: [{ id: "a", title: "" }], members: [{ tileId: "x", cardId: "a", state: { kind, since } }], state: { kind, since } }] as never;
  const asked = ev("a", "asked", 1);
  const checks = ev("a", "checksFailed", 1);
  const see = (e: AwayEvent[], left: AwayEvent[], items: never) => toSee(e, new Set(left), items, BACK);
  assert.equal(see([asked, checks], [asked, checks], its("asks")), true);
  assert.equal(see([asked, checks], [], its("asks")), false, "looked at");
  assert.equal(see([asked], [asked], its("yourTurn")), false, "answered from its tile");
  assert.equal(see([checks], [checks], its("yourTurn")), true);
  assert.equal(see([checks], [checks], its("working", BACK + 1)), false, "sent on after the return");
  assert.equal(see([checks], [checks], its("working", BACK - 1)), true, "at work since before");
  assert.equal(see([checks], [checks], its("working", null)), true, "since when isn't known");
  assert.equal(see([asked], [asked], its("unknown", null)), true, "not known is not answered");
  // What has no tile can't be looked at here: it neither keeps the button nor,
  // alone, takes it away.
  assert.equal(see([ev("gone", "merged", 1), checks], [ev("gone", "merged", 1)], its("idle")), false);
  assert.equal(see([ev("gone", "merged", 1)], [], its("idle")), true);
  assert.equal(see([], [], its("idle")), false);
}

// The plain list: in order, and the hours with nothing said once.
const list = listOf([ev("b", "checksFailed", 5 * HOUR), ev("a", "asked", 10 * MIN)], T, T + 9 * HOUR);
assert.deepEqual(list.map((r) => ("event" in r ? (({ event: _, ...rest }) => rest)(r) : r)), [
  { at: T + 10 * MIN, day: null, title: "Card a", words: "Stopped on a question" },
  { nothingFor: 5 * HOUR - 10 * MIN },
  { at: T + 5 * HOUR, day: null, title: "Card b", words: "Checks failed" },
]);
assert.equal(listOf([ev("a", "asked", 0), ev("b", "asked", 3 * HOUR - 1)], T, T + 9 * HOUR).length, 2, "under three hours isn't said");
// Away for more than a day: the day, where it changes.
assert.deepEqual(
  listOf([ev("a", "asked", 0), ev("b", "asked", MIN), ev("c", "asked", 2 * HOUR), ev("d", "asked", 26 * HOUR)], T, T + 30 * HOUR).flatMap((r) => ("nothingFor" in r ? [] : [r.day])),
  ["Tuesday", null, "Wednesday", "Thursday"],
);
console.log("wallReplay ok");
