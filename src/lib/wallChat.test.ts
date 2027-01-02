import assert from "node:assert/strict";
import { beforePath, hasMessage, withoutSent } from "./wallChat.ts";
import { REASONS } from "./heldReason.ts";
import {
  alreadySaid, beingWritten, chatCanCover, chatRows, didWords, toolName, doingWords, LIVE_FILE_MS, LIVE_GAP_MS, LIVE_ROWS, merged, nextCover, nextLive,
  NOTHING_KEPT, REST_MS, saidWords, detailWords, namesFiles, waitsBy, type WallChatItem, type WallChatTool,
} from "./wallChat.ts";

const user = (id: string, text = "hi"): WallChatItem => ({ kind: "user", id, text, pastedImages: 0, files: [], queued: false });
const said = (id: string, text: string): WallChatItem => ({ kind: "assistant", id, text, done: true, isError: false });
const tool = (id: string, name: string, detail = "", outcome: WallChatTool["outcome"] = "done"): WallChatTool => ({ kind: "tool", id, name, detail, outcome });

// ── What it keeps ─────────────────────────────────────────────────────────
{
  const first = merged(NOTHING_KEPT, { conversation: "c", whole: true, items: [user("u"), tool("t", "Read", "/a", "running")], earlier: 3 });
  assert.equal(merged(first, { conversation: "c", whole: false, items: [], earlier: 3 }), first, "nothing changed: the same, so nothing is drawn");
  const next = merged(first, { conversation: "c", whole: false, items: [tool("t", "Read", "/a"), said("a", "ok")], earlier: 3 });
  assert.deepEqual(next.items, [user("u"), tool("t", "Read", "/a"), said("a", "ok")], "changed where it stands, new at the end");
  assert.deepEqual(merged(next, { conversation: "d", whole: true, items: [], earlier: 0 }).items, [], "another conversation (/clear) starts empty");
  assert.deepEqual(merged(next, { conversation: null, whole: true, items: [], earlier: 0 }), NOTHING_KEPT);
}
assert.equal(saidWords("<command-message>x</command-message>\n<command-name>/card-brief</command-name>\n<command-args>the login</command-args>"), "/card-brief the login");
assert.equal(saidWords("a < b"), "a < b");
assert.equal(saidWords("what is <command-name>/x</command-name>?"), "what is <command-name>/x</command-name>?", "a message that quotes it");

// ── What Claude did ───────────────────────────────────────────────────────
{
  const tools = [tool("1", "Read", "/x/a.ts"), tool("2", "Read", "/x/b.ts"), tool("3", "Read", "/x/a.ts"), tool("4", "Edit", "/x/a.ts"), tool("5", "Bash", "npm test")];
  const rows = chatRows([user("u"), ...tools, said("a", "Done"), tool("6", "Grep", "x")]);
  assert.deepEqual(rows.map((r) => r.kind), ["user", "did", "assistant", "did"]);
  assert.equal(didWords(tools), "Read 2 files · Changed a.ts · Ran npm test");
  assert.equal(didWords([tool("1", "Bash", "a\nb", "failed"), tool("2", "Write", "C:\\p\\n.md", "denied")]), "Ran a… · Changed n.md · 1 failed · 1 not allowed");
  // Plyloft's own copy of a dropped file: its name, never where it is.
  for (const kept of ["/c/dropped/open-b54b78ce-75c4-4a5b-9b99-bc2b82693569/note.md", "…ches/dropped/b54b78ce-75c4-4a5b-9b99-bc2b82693569-note.md"]) {
    assert.equal(didWords([tool("1", "Read", kept)]), "Read note.md");
    assert.deepEqual([detailWords(tool("1", "Read", kept)), namesFiles(tool("1", "Read", kept))], ["note.md", false]);
  }
  assert.deepEqual([detailWords(tool("1", "Read", "/p/a.ts")), namesFiles(tool("1", "Read", "/p/a.ts"))], ["/p/a.ts", true]);
  // The end of a long path, of any tool: "src/a.ts" may be another file here.
  for (const name of ["Read", "Edit", "Grep"]) assert.deepEqual([detailWords(tool("1", name, "…/src/a.ts")), namesFiles(tool("1", name, "…/src/a.ts"))], ["…/src/a.ts", false]);
  for (const ran of ["rm '/c/dropped/b54b78ce-75c4-4a5b-9b99-bc2b82693569-note.md'", "cat /c/dropped/b54b78ce-75c4-4a5b-9b99-bc2b82693569-note.md | wc -l", "rm /c/dropped/b54b78ce-75c4-4a5b-9b99-bc2b82693569-note.md"]) {
    assert.deepEqual([detailWords(tool("1", "Bash", ran)), namesFiles(tool("1", "Bash", ran))], [ran, true]);
  }
  assert.equal(didWords([tool("1", "mcp__x__y")]), "Used mcp__x__y");
  // The orchestrator's own are said in words, closed and opened.
  for (const [name, words] of [["news", "Read what is new in your chats"], ["propose_message", "Wrote a message for you to send"], ["propose_team", "Prepared a team"]]) {
    const its = tool("1", `mcp__plyloft__${name}`);
    assert.deepEqual([didWords([its]), toolName(its)], [words, words]);
  }
  assert.equal(doingWords([tool("1", "Read", "/x/a.ts", "running")], "Claude"), "Claude is reading a.ts…");
  assert.equal(doingWords([tool("1", "Read", "/x/a.ts")], "Codex"), "Codex is working…");
}

// ── Chat or terminal ──────────────────────────────────────────────────────
const free = { decision: false, boxDrawn: true };
for (const s of [null, { decision: true, boxDrawn: true }, { decision: false, boxDrawn: false }, { decision: false, boxDrawn: null }, { decision: false }, { decision: null, boxDrawn: false }]) {
  assert.equal(chatCanCover(s), false, `the terminal shows ${JSON.stringify(s)}`);
}
assert.equal(chatCanCover(free), true);
{
  const over = { terminal: false, since: null };
  assert.deepEqual(nextCover(over, { decision: true, boxDrawn: true }, 0), { terminal: true, since: null }, "a question at once");
  const maybe = nextCover(over, { decision: false, boxDrawn: false }, 0);
  assert.equal(maybe.terminal, false, "a frame half drawn isn't a screen");
  assert.equal(nextCover(maybe, { decision: false, boxDrawn: false }, REST_MS).terminal, true);
  assert.deepEqual(nextCover(maybe, free, 100), over);
  const back = nextCover({ terminal: true, since: null }, free, 0);
  assert.equal(back.terminal, true, "back only once it rests");
  assert.equal(nextCover(back, free, REST_MS).terminal, false);
}

// ── The answer being written: rows as Claude 2.1.358 draws them ───────────
const rule = "─".repeat(40);
const box = [rule, "❯ ", rule, "  ⏵⏵ auto mode on (shift+tab to cycle) · esc to interrupt"];
assert.deepEqual(beingWritten(["❯ Write about plums", "", "⏺ YANKEE plums are a small fruit with", "  a large history.", "", ...box]), ["YANKEE plums are a small fruit with", "a large history."]);
assert.deepEqual(beingWritten(["⏺ Half", "✽ Topsy-turvying… (1s · ↓ 90 tokens · thinking)", ...box]), ["Half"], "Claude's own working line isn't the answer");
assert.deepEqual(beingWritten(["  so soft patches spread", "  2. Ripen them", ...box]), ["so soft patches spread", "2. Ripen them"], "its start has scrolled away");
for (const [why, rows] of [
  ["a tool", ["⏺ Bash(npm test)", ...box]],
  ["a tool in few words", ["⏺ Reading 1 file… (ctrl+o to expand)", ...box]],
  ["what a tool printed", ["⏺ Ran it", "  ⎿  README.md", ...box]],
  ["the person's message", ["❯ Write about plums", ...box]],
  ["a turn that is over", ["⏺ XRAY", "✻ Worked for 8s · done 7:17 PM", ...box]],
  ["no box", ["⏺ Half an answer"]],
] as const) assert.equal(beingWritten(rows), null, why);
assert.equal(beingWritten(["⏺ a", ...Array.from({ length: 30 }, (_, i) => `  row ${i}`), ...box])?.length, LIVE_ROWS);

{
  const items = [user("u"), said("a", "First **bold** words.")];
  assert.equal(alreadySaid(items, ["First bold words."]), true, "the marks of the text don't count");
  assert.equal(alreadySaid([...items, user("u2")], ["First bold words."]), false, "of another turn");
  const rows = ["Pears are old"];
  const one = nextLive(null, rows, true, [user("u")], 0);
  assert.deepEqual(one, { rows, seen: 0 });
  assert.equal(nextLive(one, [...rows], true, [user("u")], 10)?.rows, rows, "the same rows aren't drawn again");
  assert.equal(nextLive(one, null, true, [user("u")], LIVE_GAP_MS - 1), one, "gone for a frame");
  assert.equal(nextLive(one, null, true, [user("u")], LIVE_GAP_MS), null);
  assert.equal(nextLive(one, null, false, [user("u")], 2000), one, "the turn is over and the file doesn't have it yet");
  assert.equal(nextLive(one, null, false, [user("u"), said("a", "Pears are old.")], 2000), null, "never both");
  assert.equal(nextLive(one, null, false, [user("u")], LIVE_FILE_MS), null);
  assert.equal(nextLive(one, null, false, [user("u"), { kind: "interrupted", id: "i" }], 100), null);
  assert.equal(nextLive(null, ["▐▛███▛█ Claude Code"], false, [], 0), null, "nothing is written while no turn runs");
}

// ── What a message waits for: every reason has its answer here ────────────
const holds = ["ended", "asks", "plan", "working", "search", "typed", "backend"];
for (const why of REASONS) assert.equal(waitsBy(why), !holds.includes(why), why);

// ── Whether the conversation has it ───────────────────────────────────────
const heard = (text: string, pastedImages = 0, pictures?: string[]) => [{ text, pastedImages, pictures }];
for (const [got, text, yes, why] of [
  [[], "again", false, "nothing said since"],
  [heard("again"), "again", true, "its words"],
  [heard("something else"), "again", false, "other words, from the terminal or of Claude's own"],
  [heard("look [Image #1]", 1, ["/p/a.png"]), "look /p/a.png", true, "the picture's place"],
  [heard("[Image #1]", 1, ["/p/a.png"]), "/p/a.png", true, "a picture alone"],
  [heard("[Image #1]", 1), "/p/a.png", false, "Claude hasn't said which picture yet"],
  [heard("[Image #1]", 1, ["/p/other.png"]), "/p/a.png", false, "another picture"],
  [heard("something else"), "/p/a.png", false, "no picture there"],
  [heard("[Image #1]", 1), "hello", false, "a picture nobody sent from here"],
  [heard("/tmp/a is empty"), "/tmp/a is empty", true, "a path that is no picture"],
  [heard("???"), "???", true, "no letter in it"],
  [heard("look at the other file"), "ok", false, "inside other words"],
  [heard("what a day"), "a /p/x.png", false, "no picture with it"],
] as const) assert.equal(hasMessage(got, text), yes, why);
assert.equal(withoutSent("hello '/p/b.md' ", "hello"), "'/p/b.md' ");
assert.equal(withoutSent("changed", "hello"), "changed");
for (const [text, words] of [["look '/a b.png' now", "look"], ["/p/a.png look", ""], ["'/a b.png'", ""], ["see C:\\p\\a.png", "see"], ["this and/or that", "this and/or that"]] as const) assert.equal(beforePath(text), words, text);
