// Run with Node 22+: node --experimental-strip-types src/lib/wallNoChat.test.ts
import assert from "node:assert/strict";
import { wallSentence } from "../components/wall/wallState.ts";
import type { InboxEvent, ReleaseScope } from "../ipc.ts";
import { forYouRows, forYouTile, ideasOf, noticeLine, noticeWaits, releaseTile, wallNotices } from "./wallNoChat.ts";

const row = (kind: InboxEvent["kind"], title: string, over: Partial<InboxEvent> = {}): InboxEvent => ({ id: title, kind, group: "needs_you", workspaceId: "w", workspaceName: "Notes", cardId: null, runId: null, title, detail: null, url: null, at: 1, seenAt: null, seenEligible: true, ...over });
const feed = (...events: InboxEvent[]) => ({ events });

// Only what the Inbox counts, and no chat's or card's: those have a tile.
const rows = forYouRows(feed(
  row("verify_failed", "a card", { cardId: "c" }),
  row("skill_needs_ok", "Release checklist needs your OK"),
  row("run_failed", "a failure already seen", { seenAt: 5 }),
  row("next_improvement_ideas", "ideas"),
  row("pr_merged", "news", { group: "news" }),
  row("run_failed", "Nightly failed"),
));
assert.deepEqual(rows.map((r) => r.title), ["Nightly failed", "Release checklist needs your OK"], "what failed first");
assert.deepEqual(forYouRows(null), []);
// What needs a decision stays until it is decided, read or not; the feed
// drops it then. A failure only tells.
for (const kind of ["skill_needs_ok", "library_access_lost", "shared_setting_conflict", "skill_decision", "skill_change_waiting", "release_stopped", "pr_review"] as const)
  assert.equal(forYouRows(feed(row(kind, kind, { seenAt: 5 }))).length, 1, kind);
// Only the team's owner can change a refused plugin.
for (const kind of ["team_plugin_refused", "run_failed", "run_done", "next_improvement_ideas"] as const)
  assert.equal(forYouRows(feed(row(kind, kind, { seenAt: 5 }))).length, 0, kind);
assert.equal(forYouTile([], true), null);

// A project's row says whose where there are several; the team's never does.
assert.deepEqual(forYouTile(rows, true), { name: "For you", state: "needs-you", ai: "2 need you", say: "Notes: Nightly failed" });
assert.equal(forYouTile(rows, false)?.say, "Nightly failed");
assert.deepEqual([forYouTile([rows[1]], true)?.say, forYouTile([rows[1]], true)?.ai], ["Release checklist needs your OK", "1 needs you"]);

const scope = (over: Partial<ReleaseScope> = {}) => ({ area: null, name: null, targetBranch: "main", sinceTag: "v1.4.0", cardsTotal: 4, otherTotal: 2, readyCardIds: [], refusal: null, inFlight: null, ...over }) as ReleaseScope;
const one = releaseTile([scope()], null)!;
assert.equal(one.tile.name, "Release");
assert.equal(one.tile.state, "quiet", "it asks nothing");
assert.equal(wallSentence(one.tile), "4 cards and 2 other changes on main since v1.4.0. Not released yet.");
assert.equal(one.areaId, null);
for (const [why, scopes] of [
  ["not read", null],
  ["no card shipped", [scope({ cardsTotal: 0 })]],
  ["it never makes versions", [scope({ sinceTag: null })]],
  ["on its way", [scope({ inFlight: {} as never })]],
  ["it can't", [scope({ refusal: "No branch" })]],
] as const) assert.equal(releaseTile(scopes, null), null, why);
const areas = [scope({ area: "site", name: "Site" }), scope({ area: "app", name: "App", cardsTotal: 1 }), scope({ area: "docs", name: "Docs", cardsTotal: 0 })];
assert.equal(releaseTile(areas, "site")!.tile.name, "Release Site");
assert.equal(releaseTile(areas, "docs"), null);
const both = releaseTile(areas, null)!;
assert.equal(both.areaId, undefined, "the sheet asks which");
assert.equal(wallSentence(both.tile), "5 cards in 2 areas. Not released yet.");
assert.equal(releaseTile(areas.slice(1), null)!.areaId, "app", "one alone needs no question");

assert.deepEqual(ideasOf(feed(row("next_improvement_ideas", "3 ideas", { seenAt: 9 }), row("next_improvement_ideas", "other", { workspaceId: "z" }), row("run_failed", "x")), "w").map((r) => r.title), ["3 ideas"]);

// One over the tiles, the next when it goes; the others are a count.
type Kind = "folder-gone" | "areas" | "connect" | "folder" | "sharing";
const note = (kind: Kind, title: string, ...labels: string[]) => ({ kind, title, choices: labels.map((label) => ({ label, onClick: () => {} })) });
const all = { gone: note("folder-gone", "The folder is gone"), areas: note("areas", "Bad areas.", "Fix them"), connect: note("connect", "Connect was on."), folder: note("folder", "Your folder is from 16 Sep", "Update", "No"), sharing: note("sharing", "Share it?", "Share", "No") };
const kinds = (its: typeof all | object) => wallNotices({ ...all, ...its }).map((n) => n.kind);
assert.deepEqual(kinds({}), ["folder-gone", "areas", "connect", "folder", "sharing"]);
// The folder and the setup only with something to decide; a folder that is gone always.
assert.deepEqual(kinds({ folder: note("folder", "In use elsewhere"), sharing: note("sharing", "Ask Ann to move it") }), ["folder-gone", "areas", "connect"]);
assert.deepEqual(kinds({ gone: null, areas: null, connect: null, folder: null, sharing: null }), []);
const line = (...notices: (typeof all)[keyof typeof all][]) => noticeLine(notices);
assert.equal(line(), null);
assert.deepEqual(line(all.sharing), { words: "Share it?", press: "Choose…", opens: "sheet", more: null });
assert.deepEqual(line(all.folder, all.sharing), { words: "Your folder is from 16 Sep.", press: "Choose…", opens: "sheet", more: "1 more" });
assert.deepEqual(line(all.gone), { words: "The folder is gone.", press: "Details", opens: "sheet", more: null });
// Areas are put right in Settings; with others behind, the sheet has them all.
assert.deepEqual(line(all.areas), { words: "Bad areas.", press: "Fix them", opens: "answer", more: null });
assert.deepEqual(line(all.areas, all.folder)?.opens, "sheet");
// It only tells: never a button of its own, and the others are still reached.
assert.equal(line(all.connect)?.press, null);
assert.deepEqual(line(all.connect, all.folder, all.sharing), { words: "Connect was on.", press: "2 more…", opens: "sheet", more: null });
// Stop is there at once; paused, there is something to choose.
const stop = { ...note("connect", "Cards: 1 working", "Stop"), kind: "cards" as const };
assert.deepEqual(wallNotices<{ kind: Kind | "cards"; choices: typeof stop.choices }>({ ...all, cards: stop }).map((n) => n.kind).slice(0, 4), ["folder-gone", "areas", "cards", "connect"]);
assert.deepEqual(noticeLine([stop]), { words: "Cards: 1 working.", press: "Stop", opens: "answer", more: null });
assert.equal(noticeLine([{ ...stop, choices: [...stop.choices, ...stop.choices] }])?.press, "Choose…");
// Marked as waiting: what the person has to put right.
assert.deepEqual((["folder-gone", "areas", "connect", "folder", "sharing"] as const).map((kind) => noticeWaits({ kind })), [true, true, false, false, false]);
assert.equal(noticeWaits(undefined), false);
console.log("wallNoChat ok");
