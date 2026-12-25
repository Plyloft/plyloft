// The rehearsal's own logic, in the normal gate (scripts/ppvp.sh). No app, no
// screen: the rehearsal itself is run by hand (docs/PPVP.md).
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { runningTests, takeLock } from "./app.mjs";
import { CheckFailed } from "./bridge.mjs";
import * as lib from "./lib.mjs";
import { conversationFolder, makeBox, MARKER_FILE, parseClaudeArgs, QUESTIONS, refusal, rowsFor } from "./pretend-cli.mjs";
import { board, installPretendClis, verifyScript, wipe } from "./sandbox.mjs";
import { SCENARIOS } from "./scenarios.mjs";

const temp = (t) => {
  const dir = mkdtempSync(join(tmpdir(), "rehearsal-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test("arguments: names, options, and a mistake is an error", () => {
  const got = lib.parseArgs(["queue", "--wait", "60", "--app", "/x/Plyloft Test.app", "--keep"]);
  assert.deepEqual({ ...got }, { names: ["queue"], list: false, app: "/x/Plyloft Test.app", wait: 60, report: null, keep: true, help: false });
  assert.throws(() => lib.parseArgs(["--fast"]), /unknown option/);
  assert.throws(() => lib.parseArgs(["--app"]), /needs a value/);
  assert.throws(() => lib.parseArgs(["--wait", "soon"]), /number/);
});

test("a scenario can be run alone, and an unknown name never passes", () => {
  const all = [{ name: "a" }, { name: "b" }, { name: "c" }];
  assert.deepEqual(lib.select(all, []), all);
  assert.deepEqual(lib.select(all, ["c", "a"]).map((s) => s.name), ["a", "c"]);
  assert.throws(() => lib.select(all, ["d"]), /no scenario named d/);
});

test("the scenarios: names apart, words for the report", () => {
  assert.equal(new Set(SCENARIOS.map((s) => s.name)).size, SCENARIOS.length);
  for (const s of SCENARIOS) {
    assert.match(s.name, /^[a-z][a-z-]+$/);
    assert.ok(s.about.length > 20 && typeof s.run === "function", s.name);
  }
});

test("a real claude or codex on the list of folders stops the run", (t) => {
  const dir = temp(t);
  const paths = { base: dir, bin: join(dir, "bin"), control: join(dir, "control") };
  installPretendClis(paths);
  assert.deepEqual(lib.realCliProblems(paths.bin, paths.bin), []);
  const other = join(dir, "other");
  mkdirSync(other);
  writeFileSync(join(other, "claude"), "#!/bin/sh\n", { mode: 0o755 });
  const problems = lib.realCliProblems(`${paths.bin}:${other}`, paths.bin);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /a real claude would be found/);
  assert.match(lib.realCliProblems(other, paths.bin).join(" "), /the pretend claude is missing.*the pretend codex is missing/);
});

test("the app starts with nothing of the person's own", () => {
  const paths = lib.layout("/Users/p/Library/Application Support");
  const env = lib.launchEnv(paths, { user: "p" });
  for (const name of ["HOME", "CLAUDE_CONFIG_DIR", "CODEX_HOME", "GH_CONFIG_DIR", "PLYLOFT_PRETEND_ROOT"]) assert.ok(env[name].startsWith(paths.base), name);
  assert.equal(env.PATH, `${paths.bin}:/usr/bin:/bin:/usr/sbin:/sbin`);
  assert.ok(paths.profile.startsWith(paths.home));
  assert.throws(() => lib.layout(`/Users/${"p".repeat(60)}/Library/Application Support`), /too long/);
});

test("only the rehearsal's own folder is ever removed", () => {
  assert.throws(() => wipe({ base: "/Users/p/Library/Application Support/com.mbadv.ply" }), /refusing/);
  assert.throws(() => wipe({ base: "/" }), /refusing/);
});

test("a foreign agent is told from the pretend one", () => {
  const ours = { agent: true, args: "/n/node /r/bin/pretend-cli.mjs claude --session-id x" };
  const theirs = { agent: true, args: "/Users/p/.local/bin/claude" };
  assert.deepEqual(lib.foreignAgents([ours, theirs, { agent: false, command: "/bin/zsh" }], "/r/bin"), [theirs]);
});

test("one walk at a time: a lock held by hand is never taken over, a crashed one is", (t) => {
  const path = join(temp(t), "locks", "walk");
  const release = takeLock(path, { pid: 7, start: () => "then" });
  assert.equal(typeof release, "function");
  assert.equal(takeLock(path, { pid: 8, start: () => "then" }), null);
  const again = takeLock(path, { pid: 8, start: (pid) => (pid === 7 ? "" : "now") });
  assert.equal(typeof again, "function");
  again();
  assert.equal(existsSync(path), false);
  mkdirSync(path);
  assert.equal(takeLock(path), null);
});

test("a running Plyloft Test is seen, the installed app isn't one", () => {
  const listing = ["  10 /Applications/Plyloft.app/Contents/MacOS/atelier", "  11 /x/Plyloft Test.app/Contents/MacOS/atelier", "  12 /x/Plyloft Test Member.app/Contents/MacOS/atelier", "  13 /x/Plyloft Test.app/Contents/MacOS/ply-mcp"].join("\n");
  assert.deepEqual(runningTests(listing), [11, 12]);
});

test("the log: half a line waits, bytes at a question are found", () => {
  const log = lib.parseLog('{"event":"received","pid":1,"at":5,"screen":"trust","text":"\\r"}\n{"event":"received","pid":1,"at":6,"screen":"prompt","text":"a"}\n{"event":"rec');
  assert.equal(log.length, 2);
  assert.deepEqual(lib.bytesAtQuestions(log, QUESTIONS).map((e) => e.at), [5]);
  assert.equal(lib.receivedBy(log, 1, 6).length, 1);
  assert.equal(lib.receivedBy(log, 2).length, 0);
});

test("once and in order", () => {
  lib.onceInOrder([{ text: "first and second" }], ["first", "second"]);
  lib.onceInOrder([{ text: "first" }, { text: "second" }], ["first", "second"]);
  assert.throws(() => lib.onceInOrder([{ text: "second" }, { text: "first" }], ["first", "second"]), /before/);
  assert.throws(() => lib.onceInOrder([{ text: "first" }, { text: "first" }], ["first"]), /2 times/);
  assert.throws(() => lib.onceInOrder([], ["first"]), /0 times/);
});

test("the exit code: a known defect passes, a broken rehearsal never does", () => {
  const known = { expectedToFail: "why" };
  assert.equal(lib.outcome({}, null), "passed");
  assert.equal(lib.outcome({}, new CheckFailed("x")), "failed");
  assert.equal(lib.outcome(known, new CheckFailed("x", { knownDefect: true })), "known");
  assert.equal(lib.outcome(known, new CheckFailed("another thing")), "failed");
  assert.equal(lib.outcome({}, new CheckFailed("x", { knownDefect: true })), "failed");
  assert.equal(lib.outcome(known, new Error("no such button")), "broken");
  assert.equal(lib.outcome(known, null), "fixed");
  assert.equal(lib.exitCode([{ outcome: "passed" }, { outcome: "known" }, { outcome: "fixed" }]), 0);
  assert.equal(lib.exitCode([{ outcome: "passed" }, { outcome: "failed" }]), 1);
  assert.equal(lib.exitCode([{ outcome: "broken" }]), 1);
  assert.equal(lib.exitCode([]), 1);
  assert.equal(lib.exitCode([{ outcome: "passed" }], ["pid 4"]), 1);
});

test("the report says what failed and what was left", () => {
  const text = lib.renderReport({ app: "/x", started: "now", seconds: 61, leftovers: ["pid 4 claude"], results: [{ name: "a", about: "About a.", outcome: "failed", seconds: 3, error: "one | two\nthree", evidence: ["seen"] }] });
  assert.match(text, /\*\*failed\*\*/);
  assert.match(text, /- pid 4 claude/);
  assert.match(text, /- seen/);
});

test("the pretend CLI refuses without its marker, --version included", (t) => {
  const dir = temp(t);
  assert.match(refusal({}), /PLYLOFT_PRETEND_CLI/);
  assert.match(refusal({ PLYLOFT_PRETEND_CLI: "1", PLYLOFT_PRETEND_ROOT: dir }), /not a rehearsal/);
  const paths = { base: dir, bin: join(dir, "bin"), control: join(dir, "control") };
  installPretendClis(paths);
  assert.ok(existsSync(join(dir, MARKER_FILE)));
  const bare = spawnSync(join(paths.bin, "claude"), ["--version"], { env: { PATH: "/usr/bin:/bin" }, encoding: "utf8" });
  assert.equal(bare.status, 97);
  assert.match(bare.stderr, /PRETEND CLI refused/);
  const env = { PATH: "/usr/bin:/bin", PLYLOFT_PRETEND_CLI: "1", PLYLOFT_PRETEND_ROOT: dir };
  assert.match(execFileSync(join(paths.bin, "claude"), ["--version"], { env, encoding: "utf8" }), /Claude Code/);
  assert.match(execFileSync(join(paths.bin, "codex"), ["--version"], { env, encoding: "utf8" }), /codex-cli/);
});

test("pretend codex app-server takes a turn", (t) => {
  const dir = temp(t);
  const paths = { base: dir, bin: join(dir, "bin"), control: join(dir, "control") };
  installPretendClis(paths);
  writeFileSync(join(paths.control, "codex-ms"), "1");
  const input = [{ id: 1, method: "initialize" }, { id: 2, method: "thread/start" }, { id: 3, method: "turn/start", params: { clientUserMessageId: "c" } }].map((m) => JSON.stringify(m)).join("\n");
  const child = spawnSync(join(paths.bin, "codex"), ["app-server"], { input: `${input}\n`, env: { PATH: "/usr/bin:/bin", PLYLOFT_PRETEND_CLI: "1", PLYLOFT_PRETEND_ROOT: dir }, encoding: "utf8" });
  const said = child.stdout.trim().split("\n").map((l) => JSON.parse(l));
  assert.deepEqual(said.filter((m) => m.id).map((m) => m.id), [1, 2, 3]);
  assert.match(readFileSync(join(paths.control, "log.jsonl"), "utf8"), /"appServer":true/);
});

test("every screen says PRETEND, for both CLIs", () => {
  for (const vendor of ["claude", "codex"]) for (const screen of ["prompt", "working", "status", "plainstatus", "trust", "permission", "plan", "unknown", "menu", "names", "second", "continue", "recap", "recapcut"]) assert.match(rowsFor(vendor, screen)[0], /^PRETEND /);
});

test("the box: a paste, its own Enter, a split mark, Backspace and Ctrl+U", () => {
  const box = makeBox();
  assert.deepEqual(box.take("abc"), []);
  assert.deepEqual(box.take("\x1b[200~one\rtwo\x1b[201~\r"), ["abcone\ntwo"]);
  assert.deepEqual(box.take("\x1b[20"), []);
  assert.deepEqual(box.take("0~x\x1b[201~"), []);
  assert.equal(box.text, "x");
  assert.deepEqual(box.take("\x7f\r"), []);
  box.take("abc\x15");
  assert.equal(box.text, "");
  // Up brings back the message sent before, Down lets it go.
  box.take("\x1b[A");
  assert.equal(box.text, "abcone\ntwo");
  box.take("\x1b[B\t\x1b[I\x1b[D");
  assert.equal(box.text, "");
});

test("Claude's arguments: the session, resumed or not, and the first message", () => {
  assert.deepEqual(parseClaudeArgs(["--session-id", "s", "--add-dir", "/a", "/b", "--model", "opus", "do this now"]), { session: "s", resumed: false, prompt: "do this now" });
  assert.deepEqual(parseClaudeArgs(["--resume", "s", "--strict-mcp-config", "--mcp-config", "/x.json"]), { session: "s", resumed: true, prompt: "" });
  assert.equal(conversationFolder("/c", "/a b/c.d"), "/c/projects/-a-b-c-d");
});

test("the throwaway project: checks wait for the gate, one card or all", (t) => {
  const dir = temp(t);
  const script = join(dir, "verify.sh");
  writeFileSync(script, verifyScript(dir));
  writeFileSync(join(dir, "checks-pass-copy"), "");
  const copy = join(dir, "copy");
  mkdirSync(copy);
  assert.match(execFileSync("/bin/sh", [script], { cwd: copy, encoding: "utf8" }), /passed/);
  assert.equal(existsSync(join(dir, "checks-pass-copy")), false);
  assert.deepEqual(board(["A", "B"], 1).cards.map((c) => c.title), ["A", "B"]);
});
