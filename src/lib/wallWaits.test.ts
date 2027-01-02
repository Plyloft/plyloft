// What counts as waiting with the Wall on, and the Inbox's rows after it.
import assert from "node:assert/strict";
import { wallPlaces, type WaitingPlace } from "./nextWaiting.ts";
import type { WallItem } from "./wallItems.ts";
import { aboutSession, sameSaid, wallCounts, wallGroups, wallSaid, type RowAbout, type WallSaid } from "./wallWaits.ts";

const said = (key: string, state: WallSaid["state"], over: Partial<WallSaid> = {}): WallSaid => ({ key, workspaceId: "w", kind: "chat", name: key, state, say: `${key} says`, tiles: [key], cards: [], by: key, item: { state: { kind: "asks", since: 5, by: null } } as never, ...over });
const event = (id: string, over: object = {}) => ({ id, kind: "skill_needs_ok", group: "needs_you", workspaceId: "w", workspaceName: "W", cardId: null, title: id, detail: null, url: null, at: 1, seenAt: null, seenEligible: true, ...over });
const feed = (...events: object[]) => ({ events }) as never;

// Orange tiles and the rows of For you; nothing else of the feed.
const all = [said("a", "needs-you"), said("b", "quiet"), said("c", "ready", { workspaceId: "v" }), said("d", "needs-you", { workspaceId: "v" })];
assert.deepEqual(wallCounts(all, null, []), { byWorkspace: { w: 1, v: 1 }, total: 2, needs: 2 });
assert.deepEqual(wallCounts(all, feed(event("s"), event("k", { kind: "review_needed", cardId: "k" })), []), { byWorkspace: { w: 1, v: 1 }, total: 3, needs: 3 });
assert.equal(wallCounts([said("b", "quiet")], null, []).total, 0);

// The groups.
type Row = { id: string; about?: RowAbout; text?: string };
const row = (id: string, about?: Partial<RowAbout>): Row => ({ id, ...(about ? { about: { workspaceId: "w", ...about } } : {}) });
const group = (its: Partial<Record<"needs_you" | "running" | "on_hold" | "scheduled" | "news", Row[]>>, tiles: WallSaid[]) => {
  const out = wallGroups<Row>({ needs_you: [], running: [], on_hold: [], scheduled: [], news: [], ...its }, tiles, { says: (r, s) => ({ ...r, text: s.say }), asks: (r) => r, make: (s) => ({ id: `made:${s.key}` }) });
  return Object.fromEntries(Object.entries(out).filter(([, r]) => r.length).map(([k, r]) => [k, r.map((x) => x.id + (x.text ? `=${x.text}` : ""))]));
};
assert.deepEqual(group({ needs_you: [row("1", { tileId: "a" }), row("2", { tileId: "b" })] }, [all[0], all[1]]), { needs_you: ["1=a says"], look: ["2=b says"] });
// Nobody has a row for it: one is made, so the number and the rows agree.
assert.deepEqual(group({}, [all[0]]), { needs_you: ["made:a"] });
// A team asks once, by the chat it speaks for.
const team = said("t", "needs-you", { kind: "team", tiles: ["x", "y"], by: "y" });
assert.deepEqual(group({ needs_you: [row("x", { tileId: "x" }), row("y", { tileId: "y" })] }, [team]), { needs_you: ["y=t says"], look: ["x"] });
// By its state, wherever the feed had it; on hold stays there.
assert.deepEqual(group({ needs_you: [row("k", { cardId: "k" })], on_hold: [row("h", { cardId: "h" })] }, [said("k", "working", { cards: ["k"] }), said("h", "quiet", { cards: ["h"] })]), { running: ["k=k says"], on_hold: ["h=h says"] });
// For you's rows need the person; what no tile says is listed, not counted.
assert.deepEqual(group({ needs_you: [row("s", { forYou: true }), row("branch")], news: [row("n")] }, []), { needs_you: ["s"], look: ["branch"], news: ["n"] });
// The same card number in two projects is two cards.
assert.deepEqual(group({ needs_you: [row("k", { cardId: "k" })] }, [said("k", "needs-you", { workspaceId: "v", cards: ["k"] })]), { look: ["k"], needs_you: ["made:k"] });

// What waits for the person and no tile says so: counted, listed in Needs you
// and gone to, once each.
type S = Parameters<typeof aboutSession>[0];
const session = (id: string, over: object): S => ({ id, workspaceId: "w", agent: "Claude", where: id, since: 1, target: { kind: "card", cardId: id }, ...over }) as S;
const connect = (tileId: string, over: object) => session(`connect:${tileId}`, { target: { kind: "tile", tileId }, connect: { request: "r", label: "x", deadline: 9, ...over } });
const still: [string, S, boolean][] = [
  ["a plan that waits", session("p", { question: "plan" }), true],
  ["a stopped intake", session("i", { question: "intake-stopped" }), true],
  ["an unsent message", session("u", { question: "unsent" }), true],
  ["one whose card isn't there", session("u", { question: "unsent", lost: "m" }), true],
  ["a decision for a chat in no team", connect("b", { decision: true }), true],
  ["a report that is over", connect("b", {}), false],
  ["a usage limit", session("l", { question: "usage-limit", muted: "usage-limit" }), false],
  ["a Builder that asks", session("q", { session: "question" }), true],
  ["a turn that is over", session("b", { target: { kind: "tile", tileId: "b" }, episode: "e" }), false],
];
for (const [what, s, waits] of still) {
  const quiet = [said("b", "quiet")];
  assert.equal(wallCounts(quiet, null, [s]).total, waits ? 1 : 0, what);
  const its = { id: "x", about: aboutSession(s) };
  assert.deepEqual(Object.keys(group({ needs_you: [its] }, quiet)), [waits ? "needs_you" : "look"], what);
  assert.equal(wallPlaces([{ id: s.id, since: 1, kind: "session", session: s }], quiet).length, waits ? 1 : 0, what);
}
// Its tile says it: once.
assert.equal(wallCounts([said("b", "needs-you", { by: "connect" })], null, [still[4][1]]).total, 1);
// Its tile asks something else: the message waits too.
assert.equal(wallCounts([said("b", "needs-you")], null, [still[4][1]]).total, 2);
// A card with no tile (its project can't be read): as the Inbox knows it, but
// not one that is only ready.
const row2 = (over: object) => event("e", { kind: "verify_failed", cardId: "k", ...over });
assert.equal(wallCounts([], feed(row2({})), []).total, 1);
assert.equal(wallCounts([], feed(row2({ kind: "review_needed" })), []).total, 0);
assert.equal(wallCounts([], feed(row2({ kind: "pr_ready_to_merge" })), []).total, 0);
assert.equal(wallCounts([said("k", "quiet", { cards: ["k"] })], feed(row2({})), []).total, 0, "its tile knows better");
// Two rows of one card are one.
assert.equal(wallCounts([], feed(row2({})), [session("k", { question: "plan" })]).total, 1);

// The next one waiting: one place for an orange tile, and no other.
const place = (id: string, tileId: string) => ({ id, since: 1, kind: "session", session: { id, workspaceId: "w", target: { kind: "tile", tileId }, episode: "e" } }) as unknown as WaitingPlace;
assert.deepEqual(wallPlaces([place("b", "b"), place("a", "a")], [all[0], all[1], all[3]]).map((p) => p.id), ["a", "wall:d"]);

// Said again the same: the same list.
const item = { viewKey: "a", workspaceId: "w", kind: "chat", state: { kind: "asks", since: 1, by: "a" }, members: [{ id: "a", tileId: "a", cardId: null }], cards: [] } as unknown as WallItem;
const once = [wallSaid(item, { name: "A", state: "needs-you", say: "Which?" })];
assert.deepEqual([once[0].say, once[0].tiles, once[0].by], ["Which?", ["a"], "a"]);
assert.equal(sameSaid(once, [wallSaid({ ...item }, { name: "A", state: "needs-you", say: "Which?" })]), once);
assert.notEqual(sameSaid(once, [wallSaid(item, { name: "A", state: "needs-you", say: "What?" })]), once);

// The cards of a Create and start that wait: once, and not again when the card
// they wait for asks already.
const line = (card?: string) => connect("", { decision: true, cards: card ? { card } : {} });
const asks = said("k", "needs-you", { cards: ["k"] });
assert.equal(wallCounts([said("b", "quiet")], null, [line()]).total, 1);
assert.equal(wallCounts([asks], null, [line()]).total, 2);
assert.equal(wallCounts([asks], null, [line("k")]).total, 1);
assert.equal(wallCounts([said("k", "quiet", { cards: ["k"] })], null, [line("k")]).total, 1);
assert.deepEqual(group({ needs_you: [{ id: "line", about: aboutSession(line("k")) }, row("k", { cardId: "k" })] }, [{ ...asks, by: "k" }]), { needs_you: ["k=k says"], look: ["line"] });
console.log("wallWaits: all pass");
