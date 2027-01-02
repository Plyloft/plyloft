// Run: node --experimental-strip-types src/lib/wallRest.test.ts
import assert from "node:assert/strict";
import type { KanbanCard } from "../ipc.ts";
import type { AttentionColumn } from "./boardSemantics.ts";
import type { SessionHistoryRow } from "./terminalConversations.ts";
import { afterWords, closedChats, notStartedCount, notStartedWords } from "./wallRest.ts";

const HOUR = 3_600_000;
const NOW = 1_800_000_000_000;
const card = (id: string, over: Partial<KanbanCard> = {}) => ({ id, title: `Card ${id}`, columnId: "todo", createdAt: 1, updatedAt: NOW - HOUR, shipStatus: "unshipped", ...over }) as KanbanCard;
const area = (id: string) => ({ id, name: id }) as never;
const columns = (by: Record<string, AttentionColumn | null>) => (c: KanbanCard) => (c.id in by ? by[c.id] : ("not-started" as const));
const toDo = (cards: KanbanCard[], over: Partial<Parameters<typeof notStartedCount>[1]> = {}) =>
  notStartedCount(cards, { login: null, area: null, areas: [], hasTile: () => false, column: columns({}), ...over });

// ── Cards on the Board ──
assert.equal(toDo([]), 0);
assert.deepEqual([1, 3].map(notStartedWords), ["1 card not started", "3 cards not started"]);
// One with a tile (a chat is open on it), archived, over or in no column isn't counted.
assert.equal(toDo([card("tile"), card("old", { archived: true }), card("done", { shipStatus: "shipped" }), card("none"), card("over"), card("a")], { hasTile: (id) => id === "tile", column: columns({ none: null, over: "done" }) }), 1);
assert.deepEqual(["merged", "closed", "open"].map((state) => toDo([card("m", { prReview: { state } as never })])), [0, 0, 1]);
// One that waits for another is On hold on the Board, and nobody started it
// either; nor one moved by hand, with no tile here.
assert.equal(toDo([card("a"), card("b", { blockedBy: ["a"] }), card("c", { columnId: "complete" })], { column: columns({ b: "waiting", c: "needs-you" }) }), 3);
// A colleague's is theirs; not while who is who isn't known.
const theirs = card("t", { ghIssueNumber: 7, ghAssignees: ["giulia"] });
assert.deepEqual([toDo([theirs], { login: "me" }), toDo([theirs])], [0, 1]);
// The area chosen; one with no area is never put out of sight.
const [site, app] = [area("site"), area("app")];
assert.equal(toDo([card("s", { area: "site" }), card("p", { area: "app" }), card("n")], { area: site, areas: [site, app] }), 2);

assert.equal(afterWords([]), null);
assert.equal(afterWords([card("1"), card("2"), card("3")]), "After “Card 1” and 2 more");

// ── Closed chats ──
const chat = (id: string, hoursAgo: number, over: Partial<SessionHistoryRow> = {}) =>
  ({ id: `w:${id}`, kind: "claude", title: `Chat ${id}`, lastUsedAt: NOW - hoursAgo * HOUR, running: false, cliSessionId: id, action: { kind: "resume" }, ...over }) as SessionHistoryRow;
const closed = (sessions: SessionHistoryRow[], over: Partial<Parameters<typeof closedChats>[0]> = {}) =>
  closedChats({ cards: [], sessions, isOpen: () => false, aiWords: (s) => (s.kind === "claude" ? "Claude" : "Codex"), now: NOW, ...over });
const said = (rows: ReturnType<typeof closed>) => rows.map((r) => `${r.title}: ${r.says}`);

assert.deepEqual(closed([]), []);
assert.deepEqual(said(closed([chat("y", 26, { kind: "codex" }), chat("x", 4)])), ["Chat x: Claude · 4 h ago", "Chat y: Codex · yesterday"]);
// Five, the newest; past 28 days none.
assert.deepEqual(closed(Array.from({ length: 7 }, (_, i) => chat(`${i}`, i + 1))).map((r) => r.title), ["Chat 0", "Chat 1", "Chat 2", "Chat 3", "Chat 4"]);
assert.deepEqual(closed([chat("x", 28 * 24 + 1)]), []);
// Once each: a chat with a tile, one that runs under another row, a card's own
// building chat, and a conversation gone on with three times.
assert.deepEqual(closed([chat("x", 1)], { isOpen: (kind, id) => kind === "claude" && id === "x" }), []);
assert.deepEqual(closed([chat("x", 3), chat("x", 0, { running: true })]), []);
assert.deepEqual(closed([chat("x", 1)], { cards: [card("a", { builder: { claudeSessionId: "x" } as never })] }), []);
assert.deepEqual(said(closed([chat("x", 9), chat("x", 2), chat("x", 5)])), ["Chat x: Claude · 2 h ago"]);
// The same id at the other AI is another chat.
assert.equal(closed([chat("x", 1), chat("x", 2, { kind: "codex" })]).length, 2);
// Can't be resumed: it stays and says why. Never saved: nothing to go back to.
const some = closed([chat("x", 1, { action: { kind: "none", reason: "The folder it ran in is no longer there." } }), chat("y", 1, { cliSessionId: null })]);
assert.deepEqual(some.map((r) => r.why), ["The folder it ran in is no longer there."]);
console.log("wallRest: ok");
