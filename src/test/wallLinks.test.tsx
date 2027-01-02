import { describe, expect, it } from "vitest";
import type { ConnectState, Edge, Item, Peer, RunAfter, RunSlot, TeamRun } from "../lib/connectIpc";
import { cantLink, handLinks, linePart, linePause, lineTo, hasRules, linkTargets, reviewsOf } from "../lib/wallLinks";

const edge = (from: string, to: string, extra: Partial<Edge> = {}): Edge => ({ id: `${from}-${to}`, from, to, both: true, topic: "", paused: false, delegate: null, ...extra });
const peer = (id: string, extra: Partial<Peer> = {}) => ({ id, ready: true, capable: true, paused: false, orchestrator: id === "lead", ...extra }) as Peer;
const SLOTS = [["lead", "lead"], ["a", "worker"], ["r", "reviewer"], ["q", "reviewer"]].map(([chat, part]) => ({ slot: `s-${chat}`, chat, part })) as RunSlot[];
const review = (id: string, to: string) => ({ id, to: [to], from: "lead", kind: "task", status: "accepted" }) as Item;
const room = (reviews: [string, string][] = [], extra: Partial<ConnectState> = {}): ConnectState => ({
  enabled: true, paused: false, version: 1, nodes: ["lead", "a", "r", "q", "x"].map((id) => peer(id)),
  edges: [edge("lead", "a", { tasksTo: "a" }), edge("lead", "r", { tasksTo: "r" }), edge("lead", "q", { tasksTo: "q" }), edge("a", "x")],
  items: reviews.map(([id, to]) => review(id, to)),
  run: { slots: SLOTS, after: reviews.map(([id], i) => ({ task: `t${i}`, stage: "reviewing", now: id }) as RunAfter) } as TeamRun, ...extra,
});
const name = (id: string) => ({ a: "Help page", r: "Checks", x: "News" })[id] ?? id;
const pause = (s: ConnectState, id: string, extra: Partial<Edge> = {}) => linePause(s, { ...s.edges.find((e) => e.id === id)!, ...extra }, name);

describe("the lines of the Map", () => {
  it("finds the one that reaches a chat, through who plans", () => {
    const s = room();
    expect([lineTo(s, "r")?.id, lineTo(s, "a")?.id, lineTo(s, "x"), lineTo(s, null)]).toEqual(["lead-r", "lead-a", undefined, undefined]);
    expect(lineTo({ ...s, run: null }, "a")?.id).toBe("lead-a");
    expect(s.edges.map((e) => linePart(s, e))).toEqual(["worker", "reviewer", "reviewer", "hand"]);
  });

  it("says how many reviews a pause stops, and only those of that chat", () => {
    const three = room([["1", "r"], ["2", "r"], ["3", "r"], ["4", "q"]]);
    expect(reviewsOf(three, "r")).toBe(3);
    expect(pause(three, "lead-r")).toMatchObject({ label: "Pause 3 reviews…", ask: { title: "Pause all 3 reviews in “Checks”?", press: "Pause 3 reviews" } });
    expect(pause(room([["1", "r"]]), "lead-r")).toMatchObject({ label: "Pause review…", ask: { press: "Pause review" } });
    expect(pause(room(), "lead-r")).toMatchObject({ label: "Pause reviews…", ask: { body: "It gets no reviews until you resume them." } });
    expect(pause(room(), "lead-r", { paused: true })).toEqual({ label: "Resume reviews", ask: null });
  });

  it("asks before it cancels anything, and never before it resumes", () => {
    expect(pause(room(), "lead-a").ask!.body).toMatch(/gets no tasks until you resume them\. What is on its way is cancelled/);
    expect(pause(room(), "a-x").ask!.title).toBe("Pause the line between “Help page” and “News”?");
    expect(pause(room(), "a-x", { paused: true })).toEqual({ label: "Resume this line", ask: null });
  });

  it("gives a reason where a team's line has no rules", () => {
    expect(room().edges.map((e) => hasRules(e))).toEqual([false, false, false, true]);
  });
});

describe("linking by hand", () => {
  it("offers every other chat, and says why one can't be linked", () => {
    const s = room([], { nodes: [peer("a"), peer("x"), peer("y"), peer("z", { paused: true })] });
    expect(linkTargets(s, "a", ["a", "x", "y", "z", "gone"])).toEqual([
      { id: "x", why: "Already linked" }, { id: "y", why: null }, { id: "z", why: "Its messages are stopped" }, { id: "gone", why: "This chat isn’t ready to be linked" },
    ]);
    expect(handLinks(room().edges, "a").map((l) => [l.edge.id, l.with])).toEqual([["a-x", "x"]]);
    expect(handLinks(room().edges, null)).toEqual([]);
    expect(linkTargets(s, "x", ["a"])[0].why).toBe("Already linked");
    expect([cantLink(s, "a"), cantLink(s, "z")]).toEqual([null, "Its messages are stopped"]);
  });
});

describe("pausing a link made by hand", () => {
  it("says which permissions it takes back", () => {
    const e = room().edges.find((x) => !x.tasksTo)!;
    const body = (extra: object) => linePause(room(), { ...e, ...extra }, (id) => id).ask!.body;
    expect(body({})).not.toContain("After this");
    expect(body({ delegate: "c".repeat(40), wake: 3 })).toContain("After this, you decide on reviews again and Claude isn’t woken any more.");
  });
});
