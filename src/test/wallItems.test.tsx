// The Wall's list: one tile for each thing alive, whoever else has it too.
import { describe, expect, it } from "vitest";
import type { TerminalSession } from "../ipc";
import type { Peer, RunSlot, TeamRun } from "../lib/connectIpc";
import { setPlatformForTests } from "../lib/platform";
import type { Tile } from "../store/tileStore";
import { wallTileProps } from "../lib/wallSentence";
import { keepSame, wallItems, type WallCard, type WallCopy, type WallInput, type WallItem, type WallTeam } from "../lib/wallItems";

const P = "/code/shop";
const COPY = `${P}/.plyloft-worktrees`;
const tile = (id: string, over: Partial<Tile> = {}): Tile => ({
  id, workspaceId: "w", kind: "claude", ptyId: `pty-${id}`, label: id, cwd: P, startedAt: 100, status: "running",
  pendingClose: false, expanded: false, account: null, ...over,
});
const card = (id: string, over: Partial<WallCard> = {}): WallCard => ({
  id, title: `Card ${id}`, columnId: "in_progress", worktreePath: `${COPY}/${id}`,
  builder: { vendor: "claude", startedAt: 50, sessionLost: false, ptyId: `pty-${id}` }, ...over,
});
const copy = (id: string, over: Partial<WallCopy> = {}): WallCopy => ({
  id, name: `Copy ${id}`, path: `${COPY}/${id}`, state: "active", createdAt: 60, changed: { count: 0 }, saved: 0, ...over,
});
const saved = (id: string, over: Partial<TerminalSession> = {}): TerminalSession => ({
  id, kind: "claude", cwd: P, cliSessionId: `talk-${id}`, startedAt: 10, endedAt: 90, live: false, title: id, ...over,
});
const slot = (id: string, over: Partial<RunSlot> & { account?: string | null; conversation?: string | null } = {}): RunSlot => ({
  slot: id, provider: "Claude", part: "worker", role: null, byLead: false, copyId: null, place: "copies", state: "on", why: null,
  pty: `pty-${id}`, chat: `peer-${id}`, ...over,
});
const run = (slots: RunSlot[], over: Partial<TeamRun> = {}): TeamRun => ({
  id: "r1", state: "on", why: null, goal: "Faster checkout\nand the rest", startedAt: 40, until: null, limits: { extra: 0, wakes: 1, hours: 1, rounds: 1 },
  used: { extra: 0, wakes: 0, ms: 0 }, place: "copies", checks: false, trials: {}, slots, todo: [], after: [], ready: false, look: [], finishing: [], spent: false, ...over,
});
const team = (slots: RunSlot[], over: Partial<TeamRun> = {}, more: Partial<WallTeam> = {}): WallTeam => ({ paused: false, run: run(slots, over), nodes: [], ...more });
const cardRun = (...cards: [string, "waiting" | "working" | "needsYou" | "merged"][]): WallTeam["cardRun"] => ({
  proposal: "p", cards: cards.map(([id, step]) => ({ id, step })), atOnce: 1, afterMerge: false, hours: 1, ms: 0, until: null, why: null,
});

type Simple = { tiles?: Tile[]; saved?: TerminalSession[]; cards?: WallCard[]; copies?: WallCopy[]; team?: WallTeam } & Pick<Partial<WallInput>, "states" | "said">;
const input = (x: Simple): WallInput => ({
  projects: [{ id: "w", cwd: P }], tiles: { w: { tiles: x.tiles ?? [] } }, saved: { w: x.saved }, cards: { w: x.cards ?? [] },
  copies: { w: x.copies }, teams: { w: x.team }, states: x.states ?? {}, said: x.said,
});
const wall = (x: Simple) => wallItems(input(x));
const ids = (all: readonly WallItem[]) => all.map((i) => i.id).sort();
const who = (i: WallItem) => i.members.map((m) => `${m.role} ${m.ai} ${m.account ? (m.account.known ? m.account.id : "?") : "-"}`);
const ptys = (all: readonly WallItem[]) => all.flatMap((i) => i.members.map((m) => m.ptyId)).filter(Boolean);

describe("nothing is there twice", () => {
  it("a team, then a card, then a copy, then a chat", () => {
    // One terminal every one of them could claim.
    const t = tile("x", { cwd: `${COPY}/c`, cliSessionId: "k" });
    const its = card("a", { worktreePath: `${COPY}/c`, builder: { vendor: "claude", startedAt: 1, sessionLost: false, ptyId: "pty-x" } });
    const c = copy("c", { changed: { count: 2 } });
    const lead = team([slot("x", { copyId: "c" })]);
    const has = (x: Simple) => {
      const all = wall({ tiles: [t], saved: [saved("s", { cliSessionId: "k" })], ...x });
      expect(ptys(all)).toEqual(["pty-x"]);
      return ids(all);
    };
    expect(has({})).toEqual(["chat:w:claude:k"]);
    expect(has({ copies: [c] })).toEqual(["copy:w:c"]);
    expect(has({ copies: [{ ...c, cardId: "a" }], cards: [its] })).toEqual(["card:w:a"]);
    expect(has({ copies: [c], team: lead })).toEqual(["run:w:r1"]);
    expect(has({ cards: [its], team: lead })).toEqual(["run:w:r1"]);
    expect(has({ copies: [{ ...c, cardId: "a" }], cards: [its], team: lead })).toEqual(["run:w:r1"]);
  });

  it("a terminal two of them lead to goes to the one that comes first", () => {
    const all = wall({
      cards: [card("a")], copies: [copy("c")], team: team([slot("l", { copyId: "c" })]),
      tiles: [tile("sh", { kind: "shell", tryOf: { cardId: "a" }, cwd: `${COPY}/c` })],
    });
    expect(all.map((i) => [i.id, i.members.length])).toEqual([["run:w:r1", 2], ["card:w:a", 1]]);
  });

  it("a card has its Builder on or off screen, its Try it, its run and what is open in its folder", () => {
    const [one] = wall({
      cards: [card("a", { linkedRunId: "run-9" })],
      tiles: [
        tile("a"),
        tile("try", { kind: "shell", tryOf: { cardId: "a" }, cwd: "/elsewhere" }),
        tile("run", { kind: "agent-run", runId: "run-9" }),
        tile("sub", { kind: "codex", cwd: `${COPY}/a/src` }),
      ],
    });
    expect(one.members.map((m) => [m.role, m.tileId])).toEqual([["builder", "a"], ["run", "run"], ["chat", "sub"], ["try", "try"]]);
    expect(wall({ cards: [card("a")] })[0].members.map((m) => [m.role, m.tileId, m.ptyId])).toEqual([["builder", null, "pty-a"]]);
  });

  it("a folder whose name only begins the same is another one", () => {
    expect(ids(wall({ copies: [copy("a", { saved: 1 })], tiles: [tile("t", { cwd: `${COPY}/a2` })] }))).toEqual(["copy:w:a", "tile:w:t"]);
  });

  it("Windows paths, with either separator and any case", () => {
    setPlatformForTests("windows");
    const [one, ...more] = wall({ copies: [copy("a", { path: "C:\\Code\\shop\\.plyloft-worktrees\\a" })], tiles: [tile("t", { cwd: "c:/code/shop/.plyloft-worktrees/A/src" })] });
    expect(more).toEqual([]);
    expect([one.id, one.members[0].place]).toEqual(["copy:w:a", "copy"]);
  });

  it("a saved conversation gives way to the terminal it is open in, also in another project on the folder", () => {
    const all = wallItems({
      ...input({}), projects: [{ id: "w", cwd: P }, { id: "v", cwd: P }],
      tiles: { v: { tiles: [tile("t", { cliSessionId: "k" })] } },
      saved: { w: [saved("old", { cliSessionId: "k" }), saved("both")], v: [saved("both2", { cliSessionId: "talk-both", startedAt: 20 })] },
    });
    expect(all.map((i) => [i.id, i.workspaceId])).toEqual([["chat:v:claude:talk-both", "v"], ["chat:v:claude:k", "v"]]);
  });

  it("two projects on one folder: each keeps its own, and a chat in the other's copy is said to be in a copy", () => {
    const all = wallItems({
      ...input({}), projects: [{ id: "w", cwd: P }, { id: "v", cwd: P }],
      cards: { w: [card("a")], v: [card("b", { columnId: "todo", builder: null, worktreePath: null })] },
      tiles: { w: { tiles: [tile("a"), tile("t")] }, v: { tiles: [tile("u"), tile("z", { cwd: `${COPY}/a` })] } },
    });
    expect(all.map((i) => [i.workspaceId, i.id, i.place])).toEqual([
      ["w", "card:w:a", "copy"], ["v", "tile:v:u", "project"], ["v", "tile:v:z", "copy"], ["w", "tile:w:t", "project"],
    ]);
  });

  it("a plain terminal in the Builder's conversation doesn't take the Builder's place", () => {
    const its = card("a", { builder: { vendor: "claude", startedAt: 1, sessionLost: false, ptyId: "pty-b", claudeSessionId: "k" } });
    const [one, ...more] = wall({ cards: [its], tiles: [tile("t", { cliSessionId: "k" })], states: { "builder:a": { kind: "asks", since: 1 } } });
    expect([more, one.members.map((m) => [m.role, m.ptyId, m.tileId]), one.state.kind]).toEqual([[], [["builder", "pty-b", null], ["chat", "pty-t", "t"]], "asks"]);
  });

  it("two terminals in one conversation both stay; an ended one gives way", () => {
    const [a, b] = [tile("a", { cliSessionId: "k" }), tile("b", { cliSessionId: "k", startedAt: 200 })];
    expect(ids(wall({ tiles: [a, b] }))).toEqual(["chat:w:claude:k", "tile:w:b"]);
    expect(wall({ tiles: [{ ...a, status: "done" }, b] }).map((i) => [i.id, i.viewKey])).toEqual([["chat:w:claude:k", "tile:w:b"]]);
  });
});

describe("a team", () => {
  it("has its chats, the ones without a tile too, each with its AI, its account and its place", () => {
    const peer = (id: string, account: string | null): Peer => ({ id: `peer-${id}`, pty: `pty-${id}`, account, cwd: P, provider: "Claude", ready: true, capable: true, paused: false });
    const [one, ...more] = wall({
      team: team([slot("l", { part: "lead" }), slot("b", { provider: "Codex", copyId: "c" }), slot("c", { copyId: "d", hidden: true })], {}, { nodes: [peer("l", "work"), peer("c", null)] }),
      copies: [copy("c", { saved: 3 }), copy("d")],
      tiles: [tile("l", { account: undefined }), tile("b", { kind: "codex", account: undefined, cwd: `${COPY}/c` }), tile("sh", { kind: "shell", cwd: `${COPY}/c` })],
    });
    expect(more).toEqual([]);
    expect([one.name, one.kind, one.place]).toEqual(["Faster checkout", "team", "mixed"]);
    expect(who(one)).toEqual(["lead claude work", "worker codex main", "worker claude main", "chat shell -"]);
    expect(one.members.map((m) => [m.place, m.tileId])).toEqual([["project", "l"], ["copy", "b"], ["copy", null], ["copy", "sh"]]);
  });

  it("whose chats were closed is one tile, and says so", () => {
    const gone = { pty: null, chat: null, state: "gone" as const, closed: true };
    const all = wall({ team: team([slot("a", gone), slot("b", { ...gone, copyId: "c" })]), copies: [copy("c", { saved: 1 })] });
    expect(ids(all)).toEqual(["run:w:r1"]);
    expect([all[0].state.kind, all[0].members.length]).toEqual(["ended", 2]);
    // The person ended the team: what it left speaks for itself.
    expect(ids(wall({ team: { paused: false, run: null }, copies: [copy("c", { saved: 1 })] }))).toEqual(["copy:w:c"]);
  });

  it("a Builder at work stays so, whatever a terminal once open on its conversation says", () => {
    const builder = { vendor: "claude", startedAt: 1, sessionLost: false, ptyId: "pty-a", claudeSessionId: "k" } as const;
    const all = wall({ cards: [card("a", { builder })], states: { "builder:a": { kind: "working", since: 1 } }, saved: [saved("s", { cliSessionId: "k", cwd: `${COPY}/a` })] });
    expect(all.map((i) => i.members.map((m) => [m.id, m.state.kind, m.ptyId]))).toEqual([[["builder:a", "working", "pty-a"]]]);
  });

  it("paused by the last quit takes its saved chats, by conversation and by copy", () => {
    const off = { pty: null, chat: null, state: "gone" as const };
    const rows = [saved("l", { account: "work" }), saved("b", { cwd: `${COPY}/c` })];
    const slots = [slot("l", { ...off, part: "lead", conversation: "talk-l" }), slot("b", { ...off, copyId: "c" })];
    const all = wall({ team: team(slots, { state: "paused", why: "quit" }), copies: [copy("c")], saved: rows });
    expect(ids(all)).toEqual(["run:w:r1"]);
    expect([all[0].state.kind, who(all[0])]).toEqual(["paused", ["lead claude work", "worker claude main"]]);
  });

  it("keeps the cards it works on inside, until it is over", () => {
    const cards = [card("a"), card("b"), card("c", { columnId: "todo", builder: null, worktreePath: null })];
    const line = { cardRun: cardRun(["a", "working"], ["c", "waiting"]) };
    const on = wall({ cards, team: team([slot("l", { part: "lead" })], {}, line) });
    expect(ids(on)).toEqual(["card:w:b", "run:w:r1"]);
    const its = on.find((i) => i.kind === "team")!;
    expect([its.cards, its.members.map((m) => m.cardId)]).toEqual([[{ id: "a", title: "Card a" }], [null, "a"]]);
    expect(ids(wall({ cards, team: team([slot("l", { part: "lead" })], { ready: true }, line) }))).toEqual(["card:w:a", "card:w:b", "run:w:r1"]);
    // Over, it lets go of a copy made a card, never of a chat it has itself.
    const over = (x: Simple, ready: boolean) => ids(wall({ ...x, team: team([slot("a", { copyId: "c" })], { ready }) }));
    const made = { cards: [card("m")], copies: [copy("c", { cardId: "m" })] };
    expect([over(made, false), over(made, true)]).toEqual([["run:w:r1"], ["card:w:m", "run:w:r1"]]);
    expect(over({ cards: [card("a")] }, true)).toEqual(["run:w:r1"]);
  });

  it("asks for the person only when something does", () => {
    const at = (kind: "asks" | "yourTurn" | "working", since: number) => ({ kind, since });
    const two = [slot("a"), slot("b")];
    const tiles = [tile("a"), tile("b")];
    const say = (x: Simple) => { const { kind, since, by } = wall({ tiles, team: team(two), ...x })[0].state; return [kind, since, by]; };
    expect(say({ states: { "tile:a": at("yourTurn", 5), "tile:b": at("working", 7) } })).toEqual(["working", 7, "b"]);
    expect(say({ states: { "tile:a": at("yourTurn", 5), "tile:b": at("yourTurn", 7) } })).toEqual(["idle", 7, "b"]);
    expect(say({ states: { "tile:a": at("asks", 5), "tile:b": at("working", 7) } })).toEqual(["asks", 5, "a"]);
    expect(say({ team: team([slot("a", { state: "held", why: "trust" }), slot("b")]), states: { "tile:a": at("working", 1) } })).toEqual(["asks", null, "a"]);
    expect(say({ team: team(two, { ready: true }) })[0]).toBe("yourTurn");
    expect(say({ team: team(two, {}, { cardRun: cardRun(["a", "needsYou"]) }), cards: [card("a", { builder: null })] })[0]).toBe("yourTurn");
    expect(say({ team: team(two, {}, { paused: true }), states: { "tile:a": at("working", 1) } })[0]).toBe("paused");
  });
});

describe("a card", () => {
  it("built by both is one tile with two chats, and their accounts are not known", () => {
    const lane = (l: "a" | "b", vendor: "claude" | "codex") => ({ lane: l, vendor, ptyId: `pty-${l}`, worktreePath: `${COPY}/k${l}`, model: "m" });
    const both = card("k", { builder: null, buildBoth: { startedAt: 9, lanes: [lane("a", "claude"), lane("b", "codex")] } });
    const states = { "builder:k#both-a": { kind: "yourTurn", since: 3 }, "builder:k#both-b": { kind: "working", since: 4 } } as const;
    const [one, ...more] = wall({ cards: [both], states, tiles: [tile("sh", { kind: "shell", cwd: `${COPY}/kb` })] });
    expect(more).toEqual([]);
    expect(who(one)).toEqual(["builder claude ?", "builder codex main", "chat shell -"]);
    expect(one.members.slice(0, 2).map((m) => m.state.kind)).toEqual(["yourTurn", "working"]);
    // One picked: only its Builder goes on.
    const picked = card("k", { buildBoth: { ...both.buildBoth!, outcome: { kind: "picked" } } });
    expect(who(wall({ cards: [picked] })[0])).toEqual(["builder claude main"]);
  });

  it("not started stays in the Board; one that arrived or was archived is off", () => {
    const off = [
      card("todo", { columnId: "todo", builder: { vendor: "claude", startedAt: 1, sessionLost: false } }),
      card("mate", { builder: null, worktreePath: null }),
      card("done", { shipStatus: "shipped", builder: null }),
      card("old", { archived: true }),
    ];
    expect(wall({ cards: off })).toEqual([]);
    // To deliver, or with a chat open on it, it is there.
    const pr = card("pr", { reviewStatus: "merged", prUrl: "u", pr: { number: 7, state: "open" }, builder: null });
    expect(wall({ cards: [pr] })[0].pr).toBe(7);
    expect(ids(wall({ cards: off, tiles: [tile("t", { cwd: `${COPY}/done` })] }))).toEqual(["card:w:done"]);
    expect(ids(wall({ cards: [card("plan", { columnId: "todo", builder: null, intakeStatus: "active" })] }))).toEqual(["card:w:plan"]);
  });

  it("says what its page says when its chat can't tell", () => {
    const say = (x: Simple) => wall(x)[0].state.kind;
    const rested = { "builder:a": { kind: "idle", since: 1 } } as const;
    expect(say({ cards: [card("a")], states: rested })).toBe("idle");
    expect(say({ cards: [card("a")], states: rested, said: { "w:a": { group: "needs_you", checked: false } } })).toBe("yourTurn");
    const running = (states: WallInput["states"], buildersWork: boolean) => say({ cards: [card("a")], states, said: { "w:a": { group: "running", checked: false, buildersWork } } });
    // Its checks run, or its review: the Builder has nothing to do with it.
    expect(running(rested, false)).toBe("working");
    // A build is at work only while its Builder is.
    expect([running(rested, true), running({}, true), running({ "builder:a": { kind: "working", since: 1 } }, true)]).toEqual(["idle", "unknown", "working"]);
    const lost = { vendor: "claude", startedAt: 1, sessionLost: true, lostOnRestart: true } as const;
    expect(say({ cards: [card("a", { builder: lost })] })).toBe("paused");
    expect(say({ cards: [card("a")] })).toBe("unknown");
  });
});

describe("two projects", () => {
  it("with a card of the same id mix nothing", () => {
    const its = (ws: string, over: Partial<WallCard> = {}) => card("gh-issue-7", { title: ws, worktreePath: `/code/${ws}/w/7`, builder: { vendor: "claude", startedAt: 1, sessionLost: false, ptyId: `pty-${ws}` }, ...over });
    const x = {
      ...input({ states: { "builder:gh-issue-7": { kind: "working", since: 3 } } }), statePty: { "builder:gh-issue-7": "pty-v" },
      projects: [{ id: "w", cwd: "/code/w" }, { id: "v", cwd: "/code/v" }], cards: { w: [its("w")], v: [its("v")] },
      tiles: { v: { tiles: [tile("try", { kind: "shell", cwd: "/elsewhere", tryOf: { cardId: "gh-issue-7" } as Tile["tryOf"] })] } },
      said: { "w:gh-issue-7": { group: "needs_you" as const, checked: true } },
    };
    const all = wallItems(x);
    expect(all.map((i) => [i.id, i.viewKey, i.state.kind, i.checked, i.members.length]).sort()).toEqual([
      ["card:v:gh-issue-7", "card:v:gh-issue-7", "working", null, 2], ["card:w:gh-issue-7", "card:w:gh-issue-7", "yourTurn", null, 1],
    ]);
    expect(all.find((i) => i.workspaceId === "w")!.members[0].state.kind).toBe("unknown");
    expect(keepSame([], all)).toEqual(all);
  });
});

describe("why it waits", () => {
  const why = (x: Simple) => { const { state, reason } = wall(x)[0]; return [state.kind, reason && [reason.why, reason.words, reason.member, reason.cardId, reason.more]]; };
  const at = (kind: "asks" | "yourTurn" | "working") => ({ "tile:a": { kind, since: 1 } });
  const on = (over: Partial<TeamRun> = {}, more: Partial<WallTeam> = {}, a: Partial<RunSlot> = {}) => ({ tiles: [tile("a")], states: at("working"), team: team([slot("a", a)], over, more) });
  const after = (over: object) => [{ task: "t1", slot: "a", round: 0, stage: "done", now: null, base: null, commit: null, checks: null, notRun: [], checksOk: null, review: null, resumed: false, told: false, ...over }] as TeamRun["after"];

  it("a team at work waits for nothing", () => expect(why(on())).toEqual(["working", null]));

  it("a team that goes on only with the person says for what", () => {
    expect(why(on({ after: after({ stage: "asksChecks" }) }))).toEqual(["yourTurn", ["checks", expect.stringContaining("changed the project’s checks"), "a", null, 0]]);
    expect(why(on({ checks: true, after: after({ checks: "notAllowed" }) }))).toEqual(["yourTurn", ["checks", expect.stringContaining("need your OK"), null, null, 0]]);
    expect(why(on({ look: [{ what: "blocked", task: "t1", slot: "a" }, { what: "noChange", task: "t1", slot: "a" }] }))).toEqual(["yourTurn", ["look", "A task was blocked", "a", null, 1]]);
    const gone = { state: "gone" as const, chat: null, pty: null };
    expect(why({ ...on({}, {}, { ...gone, why: "ended" }), tiles: [] })).toEqual(["yourTurn", ["place", "This chat ended", "a", null, 0]]);
    expect(why({ ...on({}, {}, { ...gone, why: "closed", closed: true }), tiles: [] })).toEqual(["ended", null]);
    const held = { state: "held" as const, chat: null, pty: null };
    expect(why({ ...on({}, {}, { ...held, why: "setupFailed" }), tiles: [] })).toEqual(["asks", ["place", "The copy’s setup failed", "a", null, 0]]);
    expect(why({ ...on({}, {}, { ...held, why: "settingUp" }), tiles: [] })).toEqual(["starting", null]);
  });

  it("a message to decide on, cards it proposes, and all of it at rest", () => {
    const ask = (status: string, from = "peer-a") => ({ id: "i", from, to: ["peer-z"], kind: "ask", status, reviews: [], received: [], created: 1 }) as unknown as NonNullable<WallTeam["items"]>[number];
    expect(why(on({}, { items: [ask("manual")] }))).toEqual(["yourTurn", ["message", null, null, null, 0]]);
    // Another chat has to answer, or it is of chats outside the team.
    expect([why(on({}, { items: [ask("waiting")] })), why(on({}, { items: [ask("manual", "peer-y")] }))]).toEqual([["working", null], ["working", null]]);
    const proposal = { id: "p", from: "peer-a", at: 1, stage: "open", cleaned: false, cards: [{ created: false }, { created: false }] } as unknown as NonNullable<WallTeam["proposals"]>[number];
    expect(why(on({}, { proposals: [proposal] }))).toEqual(["yourTurn", ["proposal", "Proposes 2 cards", null, null, 0]]);
    expect(why(on({}, { proposals: [{ ...proposal, stage: "decided" }] }))).toEqual(["working", null]);
  });

  it("paused by itself needs the person; paused by the person, or by the quit, doesn't", () => {
    const off = (w: TeamRun["why"]) => why(on({ state: "paused", why: w }));
    expect(["usageLimit", "failures", "time", "used", "lead"].map((w) => off(w as TeamRun["why"])[0])).toEqual(Array(5).fill("yourTurn"));
    expect(off("usageLimit")[1]).toEqual(["paused", "Team paused: a chat reached its usage limit", null, null, 0]);
    expect(off("person")).toEqual(["paused", ["paused", "Paused by you", null, null, 0]]);
    expect(off("quit")[0]).toBe("paused");
    expect(why(on({}, { paused: true }))).toEqual(["paused", ["paused", null, null, null, 0]]);
  });

  it("a team that was over when Plyloft was closed says what it said", () => {
    const shut = { chat: null, pty: null, state: "toOpen" as const };
    const at = (extra: Partial<TeamRun>, its = {}) => wall({ team: team([slot("l", { part: "lead", ...its }), slot("a", its)], { ready: true, ...extra }) })[0];
    const look = [{ what: "findings", task: null, slot: null }] as unknown as TeamRun["look"];
    for (const extra of [{}, { look }]) {
      const was = at(extra), now = at({ state: "finished", ...extra }, shut);
      expect([now.state.kind, now.reason, now.checked]).toEqual([was.state.kind, was.reason, was.checked]);
      expect(now.members.map((m) => m.state.kind)).toEqual(["ended", "ended"]);
    }
  });

  it("a team that is over, one of its cards, and a card", () => {
    expect(why(on({ ready: true }))).toEqual(["yourTurn", ["finished", "Team ready for you", null, null, 0]]);
    const said = { "w:k": { group: "needs_you", checked: false, headline: "Checks failed" } } as const;
    expect(why({ ...on({}, { cardRun: cardRun(["k", "working"]) }), cards: [card("k", { builder: null })], said })).toEqual(["yourTurn", ["card", "Checks failed", null, "k", 0]]);
    expect(why({ cards: [card("k")], said })).toEqual(["yourTurn", ["card", "Checks failed", null, "k", 0]]);
    expect(why({ cards: [card("k")], states: { "builder:k": { kind: "asks", since: 1 } }, said })).toEqual(["asks", null]);
  });
});

describe("a team that is over, on its tile", () => {
  const slots = [slot("l", { part: "lead", chat: "l" }), slot("a", { chat: "a" }), slot("r", { part: "reviewer", chat: "r" })];
  const done = (over: object = {}) => ({ task: "t1", slot: "a", round: 0, stage: "done", now: null, base: "b", commit: "c", checks: "noneSet", notRun: [], checksOk: null, review: "approve", resumed: false, told: true, ...over }) as unknown as TeamRun["after"][number];
  const given = (id: string, status: string) => ({ id, from: "l", to: ["a"], kind: "task", text: id, status, reviews: [], received: [], created: 1 }) as unknown as NonNullable<WallTeam["items"]>[number];
  const says = (over: Partial<TeamRun> = {}, items = [given("t1", "completed")]) => {
    const [one] = wall({ team: team(slots, { ready: true, after: [done()], ...over }, { items }) });
    const { state, stateWords, say, alone } = wallTileProps(one, { now: 1, accounts: null, of: () => ({}) }) as { state: string; stateWords?: string; say?: string; alone?: boolean };
    return { checked: one.checked, kind: one.state.kind, state, all: [say, !alone && stateWords].filter(Boolean).join(" ") };
  };
  const REVIEWED = "The team has finished. Its review found no problems.";

  it("says that its review found nothing, in a project with no checks, and is still not called checked", () => {
    expect(says()).toEqual({ checked: false, kind: "yourTurn", state: "quiet", all: REVIEWED });
    expect(says({ after: [done(), done({ task: "t2" })] }, [given("t1", "completed"), given("t2", "completed")]).all).toBe(REVIEWED);
    expect(says({ checks: true, after: [done({ checks: "passed" })] })).toEqual({ checked: null, kind: "yourTurn", state: "quiet", all: REVIEWED });
  });

  it.each<[string, Partial<TeamRun>, ReturnType<typeof given>[]?]>([
    ["a task called off", {}, [given("t1", "completed"), given("t2", "cancelled")]],
    ["a task taken as it is", { after: [done({ taken: true })] }],
    ["a task nobody reviewed", { after: [done(), done({ task: "t2", review: "notDone" })] }],
    ["checks left out", { after: [done({ checks: "notRun" })] }],
    ["a check a team can't run", { after: [done({ checks: "notRun", notRun: ["lint"] })] }],
    ["checks asked for, and not run", { checks: true }],
    ["checks that failed", { checks: true, after: [done({ checks: "failed" })] }],
    ["no task at all", { after: [] }, []],
  ])("keeps its words with %s", (_, over, items) => {
    expect(says(over, items).all).toBe("The team says it’s done. Not checked yet");
  });

  it("with something to look at, says that", () => {
    expect(says({ look: [{ what: "noChange", task: "t1", slot: "a" }] }).state).toBe("needs-you");
  });
});

describe("a chat at its plan's limit", () => {
  const limit = { kind: "asks", question: "usageLimit", since: 5 } as const;
  const paused = { kind: "paused", question: "usageLimit", since: 5 };
  it("has nothing to answer: its tile is paused, and says why", () => {
    expect(wall({ tiles: [tile("t")], states: { "tile:t": limit } })[0].state).toEqual({ ...paused, by: "t" });
    expect(wall({ tiles: [tile("t")], states: { "tile:t": { ...limit, question: "trust" } } })[0].state.kind).toBe("asks");
    expect(wall({ copies: [copy("c", { saved: 1 })], tiles: [tile("t", { cwd: `${COPY}/c` })], states: { "tile:t": limit } })[0].state).toEqual({ ...paused, by: "t" });
  });
  it("comes after who asks and who works, before who rests", () => {
    const with2 = (kind: "asks" | "working" | "idle") =>
      wall({ team: team([slot("a"), slot("b")]), tiles: [tile("a"), tile("b")], states: { "tile:a": limit, "tile:b": { kind, since: 9 } } })[0].state;
    expect(["asks", "working", "idle"].map((k) => [with2(k as "asks").kind, with2(k as "asks").by])).toEqual([["asks", "b"], ["working", "b"], ["paused", "a"]]);
  });
  it("a card whose Builder is there is paused, not one that waits for more than its Builder", () => {
    const say = (buildersWork: boolean) => wall({ cards: [card("a")], states: { "builder:a": limit }, said: { "w:a": { group: "needs_you", checked: false, headline: "At its limit", buildersWork } } })[0];
    expect(say(true).state).toEqual({ ...paused, by: "builder:a" });
    expect(say(true).reason?.words).toBe("At its limit");
    expect(say(false).state.kind).toBe("yourTurn");
  });
});

describe("checked and fine", () => {
  it("is never an AI at the end of its turn", () => {
    const over = { "tile:t": { kind: "yourTurn", since: 1 }, "builder:a": { kind: "yourTurn", since: 1 } } as const;
    const all = wall({ tiles: [tile("t")], cards: [card("a")], copies: [copy("c", { saved: 1 }), copy("d", { changed: { count: 0, unreadable: true } })], states: over });
    // A copy with work is work nobody checked; one git can't read isn't known.
    expect(all.map((i) => [i.id, i.checked])).toEqual([["card:w:a", null], ["copy:w:c", false], ["copy:w:d", null], ["tile:w:t", null]]);
    expect(wall({ cards: [card("a")], states: over, said: { "w:a": { group: "needs_you", checked: true } } })[0].checked).toBe(true);
  });

  it("a team: never, since a worker can go on after the end; not checked, where a task wasn't", () => {
    const task = (over: object = {}) => ({ stage: "done", checks: "passed", notRun: [], review: "approve", ...over }) as unknown as TeamRun["after"][number];
    const says = (over: Partial<TeamRun>) => wall({ team: team([slot("l")], { ready: true, after: [task()], ...over }), tiles: [tile("l")], states: { "tile:l": { kind: "idle", since: 1 } } })[0].checked;
    const reviewed = [slot("l", { part: "reviewer" })];
    // As it ends without a reviewer (`run.rs`): nobody was asked to review.
    expect([says({ after: [task({ review: "notDone" })] }), says({}), says({ slots: reviewed })]).toEqual([null, null, null]);
    expect(says({ slots: reviewed, after: [task({ review: "notDone" })] })).toBe(false);
    expect(says({ ready: false })).toBe(null);
    const not: Partial<TeamRun>[] = [
      { after: [] }, { after: [task(), task({ checks: null })] }, { after: [task({ checks: "noneSet" })] }, { after: [task({ notRun: ["lint"] })] },
      { after: [task({ review: "changes" })] }, { look: [{ what: "findings", task: null, slot: null }] },
    ];
    expect(not.map(says)).toEqual(not.map(() => false));
  });
});

describe("checked no more while it changes", () => {
  const at = (kind: "working" | "asks" | "idle") => ({ "tile:t": { kind, since: 1 } });
  it("a card with a chat at work in its copy", () => {
    const now = (states: WallInput["states"], cwd = `${COPY}/a`) => wall({
      cards: [card("a", { builder: { vendor: "claude", startedAt: 1, sessionLost: false } })], tiles: [tile("t", { cwd })], states, said: { "w:a": { group: "needs_you", checked: true } },
    }).find((i) => i.kind === "card")!.checked;
    expect([now(at("working")), now(at("asks")), now(at("idle")), now({}), now(at("working"), P)]).toEqual([false, false, true, null, true]);
  });
});

describe("a copy and a chat", () => {
  it("a copy without a chat is there for undelivered work or an open pull request", () => {
    const there = (over: Partial<WallCopy>) => wall({ copies: [copy("c", over)] }).length === 1;
    expect([there({}), there({ changed: { count: 1 } }), there({ saved: 1 }), there({ changed: { count: 0, unreadable: true } })]).toEqual([false, true, true, true]);
    expect([there({ pr: { number: 1 } }), there({ saved: 1, pr: { number: 1, state: "merged" } }), there({ saved: 1, pr: { number: 1, state: "closed" } })]).toEqual([true, false, true]);
    expect([there({ undelivered: false }), there({ undelivered: true }), there({ undelivered: null }), there({ undelivered: null, present: false })]).toEqual([false, true, true, false]);
    expect(there({ saved: 1, state: "trashed" })).toBe(false);
    expect(wall({ copies: [copy("c")], tiles: [tile("t", { cwd: `${COPY}/c` })] })).toHaveLength(1);
  });

  it("a copy given to a card is the card's, and is a copy again only when that card is known to be gone", () => {
    const c = copy("c", { cardId: "gone", saved: 1 });
    expect(ids(wall({ copies: [c] }))).toEqual(["copy:w:c"]);
    expect(wall({ copies: [c], cards: [card("gone", { archived: true })] })).toEqual([]);
    expect(wallItems({ ...input({ copies: [c] }), cards: { w: null } })).toEqual([]);
  });

  it("chats of different AIs and accounts in one copy", () => {
    const at = { cwd: `${COPY}/c` };
    const [one] = wall({ copies: [copy("c")], tiles: [tile("a", { ...at, account: "work" }), tile("b", at), tile("d", { ...at, kind: "codex", account: "team" }), tile("e", { ...at, kind: "codex-chat", account: undefined })] });
    expect(who(one)).toEqual(["chat claude work", "chat claude main", "chat codex team", "chat codex main"]);
  });

  it("an account nobody said is not known, never Main", () => {
    expect(who(wall({ tiles: [tile("a", { account: undefined })] })[0])).toEqual(["chat claude ?"]);
    const quiet = slot("a", { pty: null, chat: null, state: "gone" });
    expect(who(wall({ team: team([quiet]) })[0])).toEqual(["worker claude ?"]);
    expect(who(wall({ team: team([{ ...quiet, account: "work" } as RunSlot]) })[0])).toEqual(["worker claude work"]);
  });

  it("the paused chats are there, since they stopped if that is known", () => {
    const all = wall({ saved: [saved("a", { resumeAccount: "work", account: "old" }), saved("b", { endedAt: undefined }), saved("c", { live: true }), saved("d", { kind: "codex", cliSessionId: undefined })] });
    expect(all.map((i) => [i.id, i.state.kind, i.state.since, ...who(i)])).toEqual([
      ["chat:w:claude:talk-a", "paused", 90, "chat claude work"], ["chat:w:claude:talk-b", "paused", null, "chat claude main"], ["chat:w:row:d", "paused", 90, "chat codex main"],
    ]);
  });

  it("a chat being resumed is there once, from its first moment", () => {
    const now = (over: Partial<Tile>) => ids(wall({ saved: [saved("a")], tiles: [tile("t", { status: "pending", ptyId: undefined, ...over })] }));
    expect(now({ cliSessionId: "talk-a" })).toEqual(["chat:w:claude:talk-a"]);
    // Picked by hand in the CLI's own list: nobody knows yet which one it is.
    expect(now({})).toEqual(["chat:w:claude:talk-a", "tile:w:t"]);
  });

  it("a shell has its own tile, and one being closed has none", () => {
    const [sh, ...more] = wall({ tiles: [tile("s", { kind: "shell" }), tile("x", { pendingClose: true })] });
    expect(more).toEqual([]);
    expect([sh.id, sh.state.kind, sh.members[0].ai, sh.members[0].account]).toEqual(["tile:w:s", "open", "shell", null]);
  });

  it("keeps its place and its key when its conversation becomes known, or changes", () => {
    const others = [tile("0"), tile("z")];
    const seen = [undefined, "k", "k2"].map((cliSessionId) => wall({ tiles: [...others, tile("m", { cliSessionId })] }));
    expect(seen.map((all) => all[1].id)).toEqual(["tile:w:m", "chat:w:claude:k", "chat:w:claude:k2"]);
    expect(seen.map((all) => all.map((i) => i.viewKey))).toEqual(Array(3).fill(["tile:w:0", "tile:w:m", "tile:w:z"]));
  });
});

/** `n` of each kind of thing. */
function many(n: number): Simple {
  const all = [...Array(n).keys()];
  return {
    tiles: all.flatMap((i) => [tile(`t${i}`, { cliSessionId: `k${i}` }), tile(`c${i}`, { cwd: `${COPY}/copy${i}/src`, kind: "codex" }), tile(`b${i}`)]),
    cards: all.map((i) => card(`b${i}`)),
    copies: all.map((i) => copy(`copy${i}`, { createdAt: i })),
    saved: all.map((i) => saved(`s${i}`)),
    team: team(all.slice(0, 5).map((i) => slot(`t${i}`)), {}, { cardRun: cardRun(["b1", "working"]) }),
    states: Object.fromEntries(all.map((i) => [`tile:t${i}`, { kind: "working" as const, since: i }])),
  };
}

describe("the list as a whole", () => {
  it("is the same whatever the order things come in", () => {
    const x = many(12);
    const back = <T,>(a?: T[]) => [...(a ?? [])].reverse();
    expect(wall({ ...x, tiles: back(x.tiles), cards: back(x.cards), copies: back(x.copies), saved: back(x.saved) })).toEqual(wall(x));
  });

  it("every terminal once, every id once", () => {
    const all = wall(many(30));
    expect(new Set(ptys(all)).size).toBe(ptys(all).length);
    expect(ptys(all)).toHaveLength(90);
    expect(new Set(all.map((i) => i.id)).size).toBe(all.length);
    expect(new Set(all.map((i) => i.viewKey)).size).toBe(all.length);
  });

  it("changes nothing it is given", () => {
    const x = input(many(3));
    const before = structuredClone(x);
    wallItems(x);
    expect(x).toEqual(before);
  });

  it("keeps each tile the same object, and the list, until one says something else", () => {
    const x = many(100);
    const first = keepSame([], wall(x));
    expect(first.length).toBeGreaterThan(300);
    // A new copy of every input, and output on a terminal: nothing to draw.
    const again = keepSame(first, wall({ ...structuredClone(x), tiles: x.tiles!.map((t) => ({ ...t, lastOutputAt: 999 })) }));
    expect(again).toBe(first);
    const next = keepSame(first, wall({ ...x, states: { ...x.states, "tile:t50": { kind: "asks", since: 1 } } }));
    expect(next.filter((i, n) => i !== first[n]).map((i) => i.viewKey)).toEqual(["tile:w:t50"]);
  });

  it("an unknown state doesn't move with every line a terminal prints", () => {
    const at = (since: number) => wall({ tiles: [tile("a")], states: { "tile:a": { kind: "unknown", since } } });
    const first = keepSame([], at(1));
    expect(keepSame(first, at(2))).toBe(first);
  });

  it("stays fast with a thousand things", () => {
    const x = input(many(300));
    let last = keepSame([], wallItems(x));
    const from = performance.now();
    for (let i = 0; i < 10; i += 1) last = keepSame(last, wallItems(x));
    // Under 10 ms each here; the bound is for a loaded computer.
    expect((performance.now() - from) / 10).toBeLessThan(100);
    expect(last.length).toBeGreaterThan(1000);
  });
});

it("a chat resumed stays among the others by when it began, and one that opens says so", () => {
  const all = wall({
    saved: [saved("a", { startedAt: 10 }), saved("c", { startedAt: 30 })],
    tiles: [tile("b", { startedAt: 500, beganAt: 20, cliSessionId: "talk-b" })],
    states: { "tile:b": { kind: "unknown", since: null, opening: true } },
  });
  expect(all.map((i) => i.name)).toEqual(["a", "b", "c"]);
  expect(all[1].state.kind).toBe("starting");
});

it("a chat whose terminal isn't there yet is opening, never unknown", () => {
  const of = (over: Partial<Tile>, states: WallInput["states"] = {}) => wall({ tiles: [tile("b", over)], states })[0].state.kind;
  expect(of({ ptyId: null })).toBe("starting");
  expect(of({ ptyId: null }, { "tile:b": { kind: "unknown", since: 5 } })).toBe("starting");
  expect(of({}, { "tile:b": { kind: "unknown", since: 5 } })).toBe("unknown");
});
