// The rehearsal's own logic, in the normal gate (scripts/ppvp.sh). No app, no
// screen: the rehearsal itself is run by hand (docs/PPVP.md).
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import * as windows from "./windows.mjs";
import { App, bornSince, familyOf, pausedByMacOS, removeAbandoned, runningTests, takeLock, until } from "./app.mjs";
import { CheckFailed } from "./bridge.mjs";
import * as lib from "./lib.mjs";
import { conversationFolder, makeBox, MARKER_FILE, parseClaudeArgs, QUESTIONS, refusal, rowsFor } from "./pretend-cli.mjs";
import { board, installPretendClis, verifyScript, wipe } from "./sandbox.mjs";
import { SCENARIOS } from "./scenarios.mjs";
import { Ui } from "./ui.mjs";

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

test("two runs that find the same abandoned lock: the second never removes the first one's", (t) => {
  const path = join(temp(t), "walk");
  takeLock(path, { pid: 7, start: () => "then" });
  const dead = { pid: 7, start: "then" };
  // The first run takes it over; the second read `dead` before that.
  assert.equal(typeof takeLock(path, { pid: 8, start: (pid) => (pid === 7 ? "" : "now") }), "function");
  assert.equal(removeAbandoned(path, dead), false);
  assert.equal(JSON.parse(readFileSync(join(path, "rehearsal.json"), "utf8")).pid, 8);
  // And nobody removes anything while somebody else is at it.
  mkdirSync(`${path}.taking`);
  assert.equal(removeAbandoned(path, { pid: 8, start: "now" }), false);
  assert.ok(existsSync(path));
});

test("an app that never answered is found by its own program and its start", () => {
  const listing = [
    "   10 Fri Dec 25 11:00:00 2026     /x/Plyloft Test.app/Contents/MacOS/atelier",
    "   11 Fri Dec 25 11:00:05 2026     /y/Plyloft Test.app/Contents/MacOS/atelier",
    "   12 Fri Dec 25 11:00:05 2026     /Applications/Plyloft.app/Contents/MacOS/atelier",
    "   13 Fri Dec 25 11:00:05 2026     /x/Plyloft Test.app/Contents/MacOS/atelier",
  ].join("\n");
  const asked = Date.parse("Fri Dec 25 11:00:05 2026") + 400;
  assert.equal(bornSince("/x/Plyloft Test.app", asked, listing), 13);
  assert.equal(bornSince("/x/Plyloft Test.app", asked + 2000, listing), null);
  assert.deepEqual(familyOf(13, " 13 1\n 20 13\n 21 20\n 22 1"), [13, 20, 21]);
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

test("bytes in a question and processes left win over a known defect", () => {
  const known = { expectedToFail: "why" };
  const defect = new CheckFailed("never came", { knownDefect: true });
  assert.equal(lib.verdict(null, {}), null);
  assert.equal(lib.outcome(known, lib.verdict(defect, {})), "known");
  const typed = lib.verdict(defect, { atQuestions: [{ text: "\r" }] });
  assert.equal(lib.outcome(known, typed), "failed");
  assert.match(typed.message, /typed into a question.*never came/);
  assert.equal(lib.outcome(known, lib.verdict(defect, { left: [{ pid: 4, command: "x" }] })), "failed");
  assert.equal(lib.outcome(known, lib.verdict(null, { left: [{ pid: 4, command: "x" }] })), "failed");
  assert.equal(lib.outcome({}, lib.verdict(new Error("no button"), { atQuestions: [{ text: "a" }] })), "failed");
  assert.equal(lib.outcome(known, lib.verdict(defect, { foreign: "a real CLI" })), "broken");
});

test("an app macOS paused breaks the run, and only bytes in a question count more", async () => {
  assert.deepEqual([0x400, 0x1400, 0x1000, 0x600, 0].map(lib.isPaused), [false, true, true, false, false]);
  if (process.platform === "darwin") assert.equal(pausedByMacOS(process.pid), false);
  const paused = "macOS paused it", left = [{ pid: 4, command: "x" }], defect = new CheckFailed("never came", { knownDefect: true });
  assert.equal(lib.outcome({ expectedToFail: "why" }, lib.verdict(defect, { paused, left })), "broken");
  assert.equal(lib.outcome({}, lib.verdict(null, { paused })), "broken");
  assert.match(lib.verdict(null, { paused, atQuestions: [{ text: "a" }] }).message, /typed into a question/);

  const app = new App({ app: "", paths: {}, user: "" });
  app.bridge = { call: async (method) => method };
  app.pid = process.pid;
  assert.equal(await app.call("app.info"), "app.info");
  app.paused = paused;
  await assert.rejects(app.call("app.info"), /macOS paused it/);
  assert.equal(await app.call("app.quit"), "app.quit");
});

test("only a message that never came is the known defect, not one that came twice", async () => {
  const ui = (sent) => new Ui({ log: () => sent.map((text) => ({ event: "submitted", pid: 1, at: 1, text })) }, { say: () => {} });
  const ask = (sent) => ui(sent).arrivesOnce(1, 0, ["RESULT"], { seconds: 0, settle: 0, knownDefect: true }).then(() => null, (error) => error.knownDefect);
  assert.equal(await ask([]), true);
  assert.equal(await ask(["RESULT", "RESULT"]), false);
  assert.equal(await ask(["RESULT"]), null);
});

test("what Plyloft wrote counts though the session never read it", () => {
  const writes = [{ event: "armed", at: 1 }, { event: "wrote", pid: 5, at: 9, bytes: 1, hex: "0d" }, { event: "wrote", pid: 6, at: 9, bytes: 1, hex: "61" }];
  assert.deepEqual(lib.writtenTo(writes, 5, 9).map((e) => e.hex), ["0d"]);
  assert.equal(lib.writtenTo(writes, 5, 10).length, 0);
  const ui = new Ui({ log: () => [], writes: () => writes }, { say: () => {} });
  assert.throws(() => ui.nothingSince(5, 9, "Close"), /Plyloft wrote 1 bytes into the session's terminal: 0d/);
  ui.nothingSince(7, 0, "Close");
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

for (const signal of ["SIGHUP", "SIGTERM"]) {
  test(`what is typed right before ${signal} is read and logged, and the end says so`, async (t) => {
    const dir = temp(t);
    const paths = { base: dir, bin: join(dir, "bin"), control: join(dir, "control") };
    installPretendClis(paths);
    const env = { PATH: "/usr/bin:/bin", PLYLOFT_PRETEND_CLI: "1", PLYLOFT_PRETEND_ROOT: dir, CLAUDE_CONFIG_DIR: join(dir, "config") };
    mkdirSync(env.CLAUDE_CONFIG_DIR);
    // `script` gives it a terminal; `cat`, because script wants a plain pipe.
    const child = spawn("/bin/sh", ["-c", 'cat | script -q /dev/null "$0" --session-id s', join(paths.bin, "claude")], { cwd: dir, env, stdio: ["pipe", "ignore", "ignore"] });
    t.after(() => child.kill());
    const log = () => (existsSync(join(paths.control, "log.jsonl")) ? lib.parseLog(readFileSync(join(paths.control, "log.jsonl"), "utf8")) : []);
    const { pid } = await until("the session", 20, () => log().find((e) => e.event === "screen") && log().find((e) => e.event === "started"));
    child.stdin.write("/exit\r");
    process.kill(pid, signal);
    await until("its end", 10, () => log().some((e) => e.event === "ended"));
    assert.equal(lib.endOf(log(), pid)?.signal, signal);
    assert.equal(lib.receivedBy(log(), pid).map((e) => e.text).join(""), "/exit\r");
  });
}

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
  // The orchestrator's: what it is told to be is no message of the person's.
  assert.equal(parseClaudeArgs(["--allowedTools", "a,b", "--disable-slash-commands", "--append-system-prompt", "You are"]).prompt, "");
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

// 2026-12-30: Windows keeps a dead parent's number on a process and gives the
// number to a new one. The desktop read as a pretend chat's child was ended.
test("on Windows only a process proven to come from the app is its own", () => {
  const row = (pid, ppid, start, program, args = program) => ({ pid, ppid, start: String(start), program, args });
  const app = row(3524, 6444, 500, "C:\\build\\debug\\atelier.exe");
  const chat = row(804, 3524, 600, "C:\\run\\bin\\claude.exe");
  const rows = [
    app, chat,
    row(805, 804, 610, "C:\\Git\\bash.exe"),
    // Their parent, long gone, had the number the chat has now.
    row(912, 804, "", "C:\\Windows\\System32\\winlogon.exe"),
    row(1836, 804, 100, "C:\\Windows\\System32\\svchost.exe"),
    row(9756, 1836, 110, "C:\\Windows\\System32\\sihost.exe"),
    row(9208, 9756, 111, "C:\\Windows\\explorer.exe"),
    row(913, 912, 700, "C:\\Windows\\System32\\dwm.exe"),
    row(806, 804, 600, "C:\\Git\\git.exe"),
  ];
  const { ours, doubtful } = windows.familyFrom(new Map([[3524, "500"]]), rows);
  assert.deepEqual([...ours], [[3524, "500"], [804, "600"], [805, "610"]]);
  assert.deepEqual(doubtful.map((r) => r.pid), [912, 806], "no start time, or the same tick: named, never ended");
  // The app's number given to another program: nothing of that one is ours.
  assert.deepEqual([...windows.familyFrom(new Map([[3524, "400"]]), rows).ours], [[3524, "400"]]);
});

test("nothing of the Windows desktop is ever ended, whatever it seems to come from", () => {
  const row = (pid, start, program) => ({ pid, ppid: 1, start: String(start), program, args: program });
  const rows = [
    row(1, 10, "C:\\Windows\\explorer.exe"), row(2, 10, "C:\\WINDOWS\\system32\\sihost.exe"), row(3, 10, "C:\\Windows\\System32\\svchost.exe"),
    row(4, 10, "C:\\Windows\\SystemApps\\x\\SearchHost.exe"), row(5, 10, "C:\\Program Files\\WindowsApps\\x\\WidgetBoard.exe"), row(6, 10, ""),
    row(7, 10, "C:\\run\\bin\\claude.exe"), row(8, 10, "C:\\Windows\\System32\\conhost.exe"), row(9, 11, "C:\\run\\bin\\claude.exe"),
    row(10, 10, "C:\\Program Files\\Parallels\\Parallels Tools\\prl_tools.exe"),
  ];
  const seen = rows.map(({ pid }) => ({ pid, start: "10" }));
  assert.deepEqual(windows.mayEnd(seen, rows), [7, 8], "9 is another process with the old number");
});
