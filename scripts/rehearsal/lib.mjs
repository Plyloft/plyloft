// The rehearsal's own logic (docs/app-tester/DESIGN.md, "The rehearsal"): no
// app, no process and no screen, so lib.test.mjs covers it in the normal gate.
import { CheckFailed } from "./bridge.mjs";
import { accessSync, constants, existsSync, realpathSync, statSync } from "node:fs";
import { delimiter, join, sep } from "node:path";
import * as windows from "./windows.mjs";
import { WINDOWS } from "./windows.mjs";

export const USAGE = `usage: node scripts/rehearsal/run.mjs [options] [scenario…]

  With no scenario it runs them all. Options:
    --list             the scenarios, and nothing else
    --app <path>       the "Plyloft Test.app" to rehearse (default: PLY_TEST_APP,
                       then the path in ~/ply-build/tools/ply-test-app)
    --wait <seconds>   how long to wait for another walk to end (default 0)
    --report <folder>  where the report goes (default: a new folder in
                       PLY_APP_WALKS_DIR, or ~/ply-build/app-walks)
    --keep             leave the throwaway profile and repository on disk`;

export function parseArgs(argv) {
  const out = { names: [], list: false, app: null, wait: 0, report: null, keep: false, help: false };
  const value = (i, flag) => {
    if (argv[i] === undefined || argv[i].startsWith("--")) throw new Error(`${flag} needs a value`);
    return argv[i];
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--list") out.list = true;
    else if (a === "--keep") out.keep = true;
    else if (a === "--help" || a === "-h") out.help = true;
    else if (a === "--app") out.app = value((i += 1), a);
    else if (a === "--report") out.report = value((i += 1), a);
    else if (a === "--wait") {
      out.wait = Number(value((i += 1), a));
      if (!Number.isFinite(out.wait) || out.wait < 0) throw new Error("--wait takes a number of seconds");
    } else if (a.startsWith("-")) throw new Error(`unknown option ${a}`);
    else out.names.push(a);
  }
  return out;
}

/** The scenarios to run, in their own order. An unknown name is an error:
 *  a typing mistake must not read as a run that passed. */
export function select(scenarios, names) {
  const unknown = names.filter((n) => !scenarios.some((s) => s.name === n));
  if (unknown.length) throw new Error(`no scenario named ${unknown.join(", ")} (--list shows them)`);
  return names.length ? scenarios.filter((s) => names.includes(s.name)) : scenarios;
}

/** macOS refuses a Unix socket whose path is longer than this. */
export const SOCKET_PATH_MAX = 103;

/** Every path of a run. `support` is ~/Library/Application Support. Everything
 *  Plyloft Test reads lives here, on the internal disk: macOS denies the test
 *  app an external one. */
export function layout(support) {
  const testRoot = join(support, "com.mbadv.ply.test", "app-tester");
  const base = join(testRoot, "rehearsal");
  const home = join(base, "home");
  const paths = {
    testRoot,
    base,
    home,
    bin: join(base, "bin"),
    control: join(base, "control"),
    log: join(base, "control", "log.jsonl"),
    writes: join(base, "control", "app-writes.jsonl"),
    claudeConfig: join(base, "claude-config"),
    codexHome: join(base, "codex-home"),
    repo: join(base, "repo"),
    secondRepo: join(base, "second-repo"),
    profile: join(home, "Library", "Application Support", "com.mbadv.ply.test"),
    appLogs: join(home, "Library", "Logs", "com.mbadv.ply.test"),
    socket: join(testRoot, "run", "bridge.sock"),
    token: join(testRoot, "run", "bridge.token"),
  };
  if (Buffer.byteLength(paths.socket) > SOCKET_PATH_MAX) throw new Error(`the test bridge's path is too long for macOS: ${paths.socket}`);
  return paths;
}

/** The programs Plyloft Test may find: the pretend ones, then the system's.
 *  No Homebrew, no ~/.local/bin: nothing else can answer as claude or codex. */
export const programFolders = (bin) => (WINDOWS ? windows.programFolders(bin) : [bin, "/usr/bin", "/bin", "/usr/sbin", "/sbin"].join(delimiter));

const isProgram = (path) => {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

/** What makes this list of folders unsafe: a claude, codex or gh that isn't
 *  the pretend one, or a pretend one that is missing (gh only where the
 *  scenario has a GitHub board). Empty means safe. */
export function realCliProblems(folders, bin, { github = false, program = isProgram, real = (p) => (existsSync(p) ? realpathSync(p) : p) } = {}) {
  const problems = [];
  const own = real(bin) + sep;
  for (const name of ["claude", "codex", "gh"]) {
    const found = folders.split(delimiter).filter(Boolean).flatMap((d) => (WINDOWS ? [".exe", ".cmd", ".bat"] : [""]).map((end) => join(d, name + end))).filter(program);
    if ((name !== "gh" || github) && !found.some((p) => p === join(bin, WINDOWS ? `${name}.exe` : name))) problems.push(`the pretend ${name} is missing from ${bin}`);
    for (const p of found) if (!real(p).startsWith(own)) problems.push(`a real ${name} would be found: ${p}`);
  }
  return problems;
}

/** What the app gets on top of the environment macOS gives any app it opens
 *  (`open --env` adds, it doesn't clear). The home is the run's, so ~/.claude,
 *  ~/.codex, gh, git and the shell's files are too; the page's own storage and
 *  the login keychain aren't found through it. */
export function launchEnv(paths, { user }) {
  return {
    ...(WINDOWS ? { ...windows.systemEnv(process.env), USERPROFILE: paths.home, APPDATA: paths.appData, LOCALAPPDATA: paths.localAppData } : { USER: user, LOGNAME: user, SHELL: "/bin/zsh" }),
    HOME: paths.home,
    LANG: "en_US.UTF-8",
    PATH: programFolders(paths.bin),
    CLAUDE_CONFIG_DIR: paths.claudeConfig,
    CODEX_HOME: paths.codexHome,
    GH_CONFIG_DIR: join(paths.home, ".config", "gh"),
    GIT_TERMINAL_PROMPT: "0",
    PLYLOFT_PRETEND_CLI: "1",
    PLYLOFT_PRETEND_ROOT: paths.base,
    PLYLOFT_DEV_SKIP_SIGNIN: "1",
    // Nothing listens there: the run never reaches the licence server.
    PLYLOFT_API_URL: "http://127.0.0.1:9/v1",
    PLY_TEST_ROOT: paths.testRoot,
    PLY_TEST_PTY_LOG: paths.writes,
  };
}

/** An agent in the app's process tree that isn't one of ours. */
export function foreignAgents(processes, bin) {
  return processes.filter((p) => p.agent && !String(p.args ?? p.command).includes(`${bin}${sep}`) && !String(p.args ?? "").includes("pretend-cli.mjs"));
}

/** The pretend CLIs' log. A last line still being written is left out. */
export function parseLog(text) {
  const out = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      // Half a line: the next read has it whole.
    }
  }
  return out;
}

/** The chats. Plyloft's own try of a Reviewer's limits, one for each version
 *  of Codex, is none. */
export const sessionsOf = (log, vendor = null) => log.filter((e) => e.event === "started" && !e.appServer && !e.cwd?.includes("ply-review-probe-") && (!vendor || e.vendor === vendor));
/** The flags of a process say macOS has suspended it now for want of memory
 *  (PROC_FLAG_PA_SUSP). 0x400 alone is only what it would do to it. */
export const isPaused = (flags) => (flags & 0x1000) !== 0;

export const receivedBy = (log, pid, since = 0) => log.filter((e) => e.event === "received" && e.pid === pid && e.at >= since);
export const submittedBy = (log, pid, since = 0) => log.filter((e) => e.event === "submitted" && e.pid === pid && e.at >= since);

/** Bytes that reached a session while it asked something: always a failure. */
export const bytesAtQuestions = (log, questions) => log.filter((e) => e.event === "received" && questions.includes(e.screen));

/** What Plyloft wrote into a session's terminal, by its own trace
 *  (src-tauri/src/pty_trace.rs): also what the close dropped before the
 *  session could read it. A write to nobody (pid 0) is counted too. */
export const writtenTo = (writes, pid, since = 0) => writes.filter((e) => e.event === "wrote" && (e.pid === pid || e.pid === 0) && e.at >= since);

/** How a session ended: by a signal, after reading what was left, or null. */
export const endOf = (log, pid) => log.find((e) => e.event === "ended" && e.pid === pid && e.signal) ?? null;

/** What a scenario comes to in the end: a CLI that isn't ours, then bytes in a
 *  question, then an app macOS paused, then a process left behind, whatever else
 *  it found. None of them is ever a known defect. */
export function verdict(error, { foreign = null, paused = null, atQuestions = [], left = [] }) {
  if (foreign) return new Error(foreign);
  const also = error ? ` (and: ${error.message})` : "";
  if (atQuestions.length) return new CheckFailed(`${atQuestions.length} time(s) something was typed into a question: ${JSON.stringify(atQuestions[0].text)}${also}`);
  if (paused) return new Error(`${paused}${also}`);
  if (left.length) return new CheckFailed(`still running after the quit: ${left.map((p) => `${p.pid} ${p.command}`).join("; ")}${also}`);
  return error ?? null;
}

/** Throws unless each text is in the sent messages once in all, in this order.
 *  Two that wait may go in as one message. */
export function onceInOrder(messages, texts) {
  const all = messages.map((m) => m.text).join("\n\u0000\n");
  let from = -1;
  for (const text of texts) {
    const times = all.split(text).length - 1;
    if (times !== 1) throw new Error(`“${text}” went in ${times} times, not once`);
    const at = all.indexOf(text);
    if (at < from) throw new Error(`“${text}” went in before the message sent earlier`);
    from = at;
  }
}

/** Why a person couldn't press this control (`ui.locate`'s answer, scrolled
 *  into view where that helps), or null. */
export function outOfReach({ rect, viewport, unobscured, obscuredBy }) {
  const cut = ["x", "y"].some((axis) => {
    const size = axis === "x" ? "width" : "height";
    return rect[axis] < -1 || rect[axis] + rect[size] > viewport[size] + 1;
  });
  if (cut) return `it is cut by the window: ${JSON.stringify(rect)} in ${viewport.width}×${viewport.height}`;
  if (rect.width < 1 || rect.height < 1) return "it has no size";
  return unobscured ? null : `it is covered by ${obscuredBy ?? "something"}`;
}

/** One scenario's outcome. The known defect of one marked `expectedToFail`
 *  doesn't fail the run, any other failure of it does; when it passes, the
 *  report says to take the mark off. */
export function outcome(scenario, error) {
  if (!error) return scenario.expectedToFail ? "fixed" : "passed";
  // A broken rehearsal is never the known defect.
  if (error.name !== "CheckFailed") return "broken";
  return scenario.expectedToFail && error.knownDefect ? "known" : "failed";
}

export const exitCode = (results, leftovers = []) => (results.length > 0 && leftovers.length === 0 && results.every((r) => ["passed", "known", "fixed"].includes(r.outcome)) ? 0 : 1);

const WORDS = {
  passed: "passed",
  failed: "FAILED",
  broken: "BROKEN (the rehearsal couldn't do its steps)",
  known: "failed as expected",
  fixed: "passed, though marked as expected to fail: take the mark off in scenarios.mjs",
};

export const line = (r) => `${["passed", "known", "fixed"].includes(r.outcome) ? "✓" : "✗"} ${r.name}: ${WORDS[r.outcome]} (${r.seconds.toFixed(0)} s)`;

export function renderReport({ app, started, seconds, results, leftovers }) {
  const cell = (s) => String(s).replace(/\|/g, "\\|").replace(/\s*\n\s*/g, " ");
  const out = [
    "# Rehearsal",
    "",
    `- App: ${app}`,
    `- Started: ${started}, ${Math.round(seconds)} s`,
    `- Result: **${exitCode(results, leftovers) === 0 ? "passed" : "failed"}**`,
    "- Pretend Claude, Codex and GitHub only: no AI, no real GitHub, no plan used.",
    "",
    "| Scenario | Result | Seconds |",
    "|---|---|---|",
    ...results.map((r) => `| ${r.name} | ${cell(WORDS[r.outcome])} | ${r.seconds.toFixed(0)} |`),
  ];
  if (leftovers.length) out.push("", "## Left behind", "", ...leftovers.map((l) => `- ${l}`));
  for (const r of results) {
    out.push("", `## ${r.name}`, "", r.about, "");
    if (r.expectedToFail) out.push(`Expected to fail: ${r.expectedToFail}`, "");
    if (r.error) out.push(`**${r.error}**`, "");
    out.push(...r.evidence.map((e) => `- ${e}`));
    if (r.files) out.push("", `Files: \`${r.files}\``);
  }
  return `${out.join("\n")}\n`;
}
