// Run with Node 22+: node --experimental-strip-types src/lib/wallProjects.test.ts
import assert from "node:assert/strict";
import type { WallTileProps } from "../components/wall/WallTile.tsx";
import { projectTiles, type ProjectChat } from "./wallProjects.ts";

const chat = (ws: string, name: string, tile: Partial<WallTileProps> & { state: WallTileProps["state"] }, since: number | null = null, working = 0): ProjectChat => ({
  item: { workspaceId: ws, name, kind: "chat", state: { kind: "idle", since: 0 } as never, members: Array.from({ length: working }, () => ({ state: { kind: "working", since: 1 } })) as never },
  spoken: { id: name, viewKey: `${ws}:${name}`, startedAt: 1, state: { kind: "idle", since, by: null } },
  tile: { name, ...tile } as WallTileProps,
});
const projects = ["notes", "shop", "site", "blog"].map((id) => ({ id, name: `The ${id}` }));
const all = [
  chat("notes", "Search", { state: "working" }, null, 1),
  chat("notes", "Team", { state: "working" }, null, 2),
  chat("shop", "Late", { state: "needs-you", say: "Which day?" }, 90),
  chat("shop", "Early", { state: "needs-you", say: "Which blue?" }, 60),
  chat("shop", "Busy", { state: "working" }, null, 1),
  chat("site", "Menu", { state: "needs-you" }, 30),
  chat("site", "Done", { state: "ready", say: "Ready to ship." }),
];
const of = (id: string, chats = all) => projectTiles(projects, chats).find((t) => t.id === id)!.tile;

// Who waits for the person: how many, and the one that waits longest.
assert.deepEqual(of("shop"), { name: "The shop", state: "needs-you", ai: "2 need you", say: "Early: Which blue?" });
assert.deepEqual(of("site"), { name: "The site", state: "needs-you", ai: "1 needs you", say: "Menu: Needs you" });
// Nobody waits: how many chats work, those of a team one by one.
assert.deepEqual(of("notes"), { name: "The notes", state: "working", stateWords: "Working · 3 chats" });
assert.equal(of("notes", [chat("notes", "One", { state: "working" }, null, 1)]).stateWords, "Working · 1 chat");
assert.equal(of("notes", [chat("notes", "Checks", { state: "working" })]).stateWords, "Working", "a card's checks, with no chat at work");
assert.deepEqual(of("notes", [chat("notes", "PDF", { state: "ready", say: "Ready to ship." })]), { name: "The notes", state: "ready", say: "PDF: Ready to ship." });
assert.equal(of("notes", [chat("notes", "Old", { state: "quiet", stateWords: "Paused" })]).stateWords, "Nothing running");
// Chats that can go on: how many, a card's own too; not its Builder, nothing
// of a team: those go on from the card and the team.
const paused = (name: string, n: number, kind = "chat", role = "chat") => {
  const its = chat("notes", name, { state: "quiet", stateWords: "Paused" });
  its.item = { ...its.item, kind: kind as "chat", state: { kind: "paused", since: null, by: null }, members: Array.from({ length: n }, () => ({ role, state: { kind: "paused", since: null }, tileId: null })) as never };
  return its;
};
assert.equal(of("notes", [paused("One", 1), paused("Copy", 2, "copy"), paused("Card", 1, "card"), paused("Built", 1, "card", "builder"), paused("Team", 4, "team")]).stateWords, "4 paused");
assert.equal(of("notes", [paused("Built", 1, "card", "builder")]).stateWords, "Nothing running");
// One chat of the group works, one is paused: Working comes first.
const mixed = paused("Copy", 1, "copy");
mixed.item = { ...mixed.item, state: { kind: "working", since: 1 } as never };
assert.equal(of("notes", [mixed, chat("notes", "One", { state: "working" }, null, 1)]).stateWords, "Working · 1 chat");
assert.equal(of("notes", [mixed]).stateWords, "1 paused");
// Not known where an open chat is: neither running nor not.
const lost = chat("notes", "Lost", { state: "quiet", say: "Open it to see where it is." });
lost.item = { ...lost.item, members: [{ state: { kind: "unknown", since: null } }] as never };
assert.equal(of("notes", [chat("notes", "Old", { state: "quiet", stateWords: "Paused" }), lost]).stateWords, "1 chat open");
assert.equal(of("notes", [lost, lost]).stateWords, "2 chats open");
assert.equal(of("blog").stateWords, "Nothing running");
const opens = chat("notes", "Opens", { state: "quiet", stateWords: "Opening…" });
opens.item = { ...opens.item, members: [{ state: { kind: "starting", since: null } }] as never };
assert.equal(of("notes", [opens, paused("Old", 1)]).stateWords, "1 chat open");
// Never "nothing" of a project whose cards aren't known; who waits is said at once.
const unread = (reading: "waiting" | "failed", chats: ProjectChat[] = []) => projectTiles(projects, chats, null, () => reading)[0].tile;
assert.deepEqual(unread("waiting"), { name: "The notes", state: "quiet", stateWords: "Not read yet" });
assert.equal(unread("failed").stateWords, "Couldn’t be read");
assert.equal(unread("waiting", [chat("notes", "Old", { state: "quiet", stateWords: "Paused" })]).stateWords, "Not read yet");
assert.equal(unread("waiting", [chat("notes", "Asks", { state: "needs-you", say: "Now?" })]).say, "Asks: Now?");
// A long name leaves room for what it says.
assert.equal(of("notes", [chat("notes", "x".repeat(90), { state: "needs-you", say: "Now?" })]).say, `${"x".repeat(59)}…: Now?`);

// The longest wait first, then the person's own order; held, nothing moves.
const ids = (held?: string[]) => projectTiles(projects, all, held).map((t) => t.id).join(" ");
assert.equal(ids(), "site shop notes blog");
assert.equal(ids(["blog", "notes", "shop"]), "blog notes shop site");
// One the person moved is there, whoever waits; the others flow around it.
const moved = projects.map((p) => (p.id === "blog" ? { ...p, projectsPlace: { place: 1, at: 5 } } : p));
const placed = (held: string[] | null = null) => projectTiles(moved, all, held).map((t) => t.id).join(" ");
assert.equal(placed(), "site blog shop notes");
assert.equal(placed(["notes", "shop", "site", "blog"]), "notes blog shop site");

// The cards of a Create and start that wait make their project orange, and are
// one thing with the card they wait for.
const LINE = "Cards: 2 to start · Paused: the time is over";
const lined = (id: string, chats: ProjectChat[], card?: string) => projectTiles(projects, chats, null, undefined, new Map([[id, { say: LINE, card }]]));
assert.deepEqual(lined("site", [])[0], { id: "site", tile: { name: "The site", state: "needs-you", ai: "1 needs you", say: LINE } });
const held = chat("site", "Menu", { state: "needs-you", say: "Checks failed" }, 30);
held.item = { ...held.item, cards: [{ id: "k" }] as never };
assert.equal(lined("site", [held])[0].tile.ai, "2 need you");
assert.deepEqual(lined("site", [held], "k")[0].tile, { name: "The site", state: "needs-you", ai: "1 needs you", say: "Menu: Checks failed" });
console.log("wallProjects ok");
