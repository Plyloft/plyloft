// 1.186.0: which waiting session or card a press goes to.
//   node --experimental-strip-types src/lib/nextWaiting.test.ts
import assert from "node:assert/strict";
import type { InboxEvent } from "../ipc";
import type { WaitingSession } from "./needsYou.ts";
import { pickNext, waitingPlaces } from "./nextWaiting.ts";

const tile = (id: string, since: number, over: Partial<WaitingSession> = {}): WaitingSession =>
  ({ id: `tile:${id}`, workspaceId: "a", agent: "Claude", where: id, since, target: { kind: "tile", tileId: id }, ...over });
const card = (id: string, at: number, over: Partial<InboxEvent> = {}): InboxEvent =>
  ({ id: `ev:${id}`, kind: "review_needed", group: "needs_you", workspaceId: "b", workspaceName: "B", cardId: id, runId: null, title: id, detail: null, url: null, at, seenAt: null, seenEligible: true, ...over }) as InboxEvent;

const places = waitingPlaces(
  [tile("late", 300), tile("limit", 1, { muted: "usage-limit" })],
  [
    card("first", 100, { seenAt: 5 }),
    card("busy", 1, { group: "running" }),
    card("ideas", 1, { kind: "next_improvement_ideas" }),
    card("nocard", 1, { cardId: null }),
    card("second", 200),
  ],
);
// Longest first, across projects; a limit, work, news and rows with no card out.
assert.deepEqual(places.map((p) => p.id), ["ev:first", "ev:second", "tile:late"]);

const none = () => false;
assert.equal(pickNext(places, new Set(), none)?.id, "ev:first");
assert.equal(pickNext(places, new Set(["ev:first"]), none)?.id, "ev:second");
assert.equal(pickNext(places, new Set(["ev:first", "ev:second", "tile:late"]), none)?.id, "ev:first", "round again");
assert.equal(pickNext(places, new Set(), (p) => p.id === "ev:first")?.id, "ev:second", "not where you are");
assert.equal(pickNext(places.slice(0, 1), new Set(), () => true), null);
assert.equal(pickNext([], new Set(), none), null);

console.log("nextWaiting: ok");
