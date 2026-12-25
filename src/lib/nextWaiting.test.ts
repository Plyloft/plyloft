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
// The session that waits now before cards older than it, across projects; a
// limit, work, news and rows with no card out.
assert.deepEqual(places.map((p) => p.id), ["tile:late", "ev:first", "ev:second"]);

const inCard = (id: string, since: number, over: Partial<WaitingSession>): WaitingSession => tile(id, since, { id: `builder:${id}`, workspaceId: "b", target: { kind: "card", cardId: id }, ...over });
const asks = inCard("asks", 250, { session: "question" });
const idle = inCard("idle", 50, { session: "stopped" });
assert.deepEqual(
  waitingPlaces(
    [
      tile("new", 400),
      tile("old", 300),
      inCard("unsent", 10, { id: "unsent:1", question: "unsent" }),
      inCard("intake", 20, { id: "intake-stopped:1", question: "intake-stopped" }),
      inCard("plan", 30, { id: "plan:1", question: "plan" }),
      tile("read", 40, { id: "connect:read", connect: { request: "r", label: "l", deadline: 1, review: true } }),
    ],
    [card("asks", 1), card("idle", 2)],
    [asks, idle],
  ).map((p) => p.id),
  // A card whose Builder asks, its row speaking for it, is a live wait since
  // it asked; one whose Builder only finished is a card.
  ["ev:asks", "tile:old", "tile:new", "ev:idle", "unsent:1", "intake-stopped:1", "plan:1", "connect:read"],
);

const none = () => false;
assert.equal(pickNext(places, new Set(), none)?.id, "tile:late");
assert.equal(pickNext(places, new Set(["tile:late"]), none)?.id, "ev:first");
assert.equal(pickNext(places, new Set(["ev:first", "ev:second", "tile:late"]), none)?.id, "tile:late", "round again");
assert.equal(pickNext(places, new Set(), (p) => p.id === "tile:late")?.id, "ev:first", "not where you are");
assert.equal(pickNext(places.slice(0, 1), new Set(), () => true), null);
assert.equal(pickNext([], new Set(), none), null);

console.log("nextWaiting: ok");
