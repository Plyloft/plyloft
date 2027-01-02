// PRETEND Claude Code / Codex for the local rehearsal (docs/app-tester/DESIGN.md,
// "The rehearsal"). No AI, no network, no account. It draws the screen it is
// told to and writes down every byte it receives. The runner installs it as
// `claude` and `codex` in a folder of its own (sandbox.mjs); never put it in a
// person's own PATH.
//
//   node pretend-cli.mjs claude|codex <the CLI's own arguments>
//
// It refuses to run, `--version` included, unless PLYLOFT_PRETEND_CLI=1 and
// PLYLOFT_PRETEND_ROOT names a folder the runner marked; and as Claude it
// writes conversations only in a CLAUDE_CONFIG_DIR inside that folder.
//
// In <root>/control:
//   screen          the screen every session shows (default `prompt`)
//   screen-<pid>    the same for one session; it wins
//   turn-ms         how long a message keeps Claude or Codex "working" (300)
//   codex-ms        how long `codex app-server` takes to answer (300)
//   draw-ms         how long after reading keys the box shows them (0): until
//                   then it draws the screen as it was, as a status line does
//   print-ms        how often a clock under the box is written again (0: no
//                   clock), as a person's own status line may: that row alone
//   print-whole     with it, the whole screen is cleared and drawn again
//   clock-above     Claude's clock is a row of its own above the mode line,
//                   which is cut to the terminal's width as Claude cuts it
//   next-screen     the screen of the next session to start, that one alone
//   version-claude  another version for Claude than the one below
//   silent-<pid>, hold-work-<pid>   a chat of a team that doesn't answer when
//                   it is woken, or stays in the middle of its task, while the
//                   file is there (pretend-run.mjs)
//   clear-<pid>     that chat goes on to another conversation, as with /clear
//   log.jsonl       what happened: one JSON object a line, `event` one of
//                   started, screen, received, submitted, enterAtQuestion,
//                   ended (`signal`: what ended it), appServer, notASession,
//                   size (the terminal's `columns` and `rows`, the rows `drawn`), connect, connectAnswer, connectEnded (pretend-connect.mjs)
//
// Screens. Free prompt: prompt, working, status (a tall status line that looks
// like a turn or a menu), plainstatus. Questions, where nothing may arrive:
// trust, permission, plan, unknown; menus without numbers under Claude's empty
// box: menu, names, second, continue; Codex's Recap: recap, recapcut.
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { basename, join, sep } from "node:path";
import { connectServer, openTools, partOf, play } from "./pretend-connect.mjs";

export const MARKER_FILE = "PRETEND-CLI-ROOT";
export const VERSIONS = { claude: "2.1.358 (Claude Code)", codex: "codex-cli 0.180.0" };
export const FREE = ["prompt", "working", "status", "plainstatus"];
const MENUS = {
  menu: ["  ❯ Yes", "    No"],
  names: ["  ❯ main", "    reviewer"],
  second: ["    Yes", "  ❯ No"],
  continue: ["  Continue? (runs rm)", "  ❯ Yes", "    No"],
};
const RECAPS = ["recap", "recapcut"];
export const QUESTIONS = ["trust", "permission", "plan", "unknown", ...Object.keys(MENUS), ...RECAPS];

const CLAUDE_QUESTIONS = {
  trust: (cwd) => [" Trust this repository?", "", ` │ ${cwd}`, "", " Files here can run code without asking.", "", " ❯ No, exit", "   Yes, I trust this repository", "", " enter to confirm · esc to cancel"],
  permission: () => [" Bash command", "", "   echo pretend", "", " Do you want to proceed?", " ❯ 1. Yes", "   2. Yes, and don't ask again for echo commands", "   3. No, and tell Claude what to do differently", "", " Esc to cancel · Tab to amend"],
  plan: () => [" Claude has written up a plan and is ready to execute. Would you like to proceed?", "", " ❯ 1. Yes, and use auto mode", "   2. Yes, manually approve edits", "   3. Tell Claude what to change", "", " ctrl+g to edit in Vim · ~/.claude/plans/pretend.md"],
};
const CODEX_PERMISSION = () => ["  Would you like to run the following command?", "", "  $ echo pretend", "", "› 1. Yes, proceed (y)", "  2. No, and tell Codex what to do differently (esc)", "", "  Press enter to confirm or esc to cancel"];
const CODEX_QUESTIONS = {
  trust: () => ["  Trust this folder? Codex can read, edit, and run files here.", "", "› 1. Trust and continue", "  2. Quit", "", "  enter continue · esc back"],
  permission: CODEX_PERMISSION,
  plan: CODEX_PERMISSION,
};

/** Why this copy must not run, or null. */
export function refusal(env, marked = (root) => existsSync(join(root, MARKER_FILE))) {
  if (env.PLYLOFT_PRETEND_CLI !== "1") return "PLYLOFT_PRETEND_CLI is not 1";
  if (!env.PLYLOFT_PRETEND_ROOT) return "PLYLOFT_PRETEND_ROOT is not set";
  if (!marked(env.PLYLOFT_PRETEND_ROOT)) return `${env.PLYLOFT_PRETEND_ROOT} is not a rehearsal's folder`;
  return null;
}

/** The rows of one screen. `said`: messages taken; `box`: text not sent. */
export function rowsFor(vendor, screen, { said = [], box = "", done = false, cwd = "/pretend", width = 80, clock = "" } = {}) {
  const claude = vendor === "claude";
  const rule = "─".repeat(width - 1);
  const head = [`PRETEND ${vendor} (rehearsal, no AI)`, "", ...said.slice(-4).map((s) => `${claude ? "❯" : "›"} ${s.slice(0, width - 4)}`)];
  // Nothing drawn yet: a CLI that is slow to start.
  if (screen === "blank") return [];
  if (screen === "unknown") return [...head, "", "A screen nobody knows", "> "];
  const questions = claude ? CLAUDE_QUESTIONS : CODEX_QUESTIONS;
  if (questions[screen]) return [...head, ...(claude ? [rule] : []), ...questions[screen](cwd)];
  const shown = box.replace(/\n/g, " ").slice(0, width - 4);
  if (claude) {
    const state = screen === "working" ? ["✳ Pretending…"] : done ? [`⏺ PRETEND claude answer ${said.length}`, "", "✻ Worked for 3s · done 9:20 AM"] : [];
    let foot = `  ⏵⏵ auto mode on (shift+tab to cycle)${screen === "working" ? " · esc to interrupt" : ""}`;
    let tall = MENUS[screen] ?? [];
    if (screen === "status") tall = ["  app  feature/rescue", "  description-api", "  node 24", "  2 jobs queued", "  42% context", "  my-notes…"];
    // As the real one at 35 columns: the hint goes first, then it is cut.
    if (clock) {
      tall = [...tall, `  ${clock}`];
      if (foot.length > width - 4) foot = foot.replace(" (shift+tab to cycle)", "");
      if (foot.length > width - 2) foot = `${foot.slice(0, width - 3)}…`;
    }
    if (screen === "plainstatus") foot = "  app  main  42% context";
    return [...head, "", ...state, "", rule, `❯ ${shown || "\x1b[7mF\x1b[27m\x1b[2mix the failing test\x1b[22m"}`, rule, ...tall, foot];
  }
  const state = screen === "working" ? ["• Working (1s • esc to interrupt)"] : done ? ["─ Worked for 3s • 11:22"] : [">_ OpenAI Codex (v0.180.0)"];
  if (RECAPS.includes(screen)) {
    const keys = "  ↑↓ choose · enter select · esc dismiss · type to continue";
    state.push("", "  Your 2026 Codex Recap", "", "› Watch now", "  Don’t ask again for 2026", "", screen === "recapcut" ? `${keys.slice(0, 34)}…` : keys);
  }
  return [...head, "", ...state, "", shown ? `› ${shown}` : "› Ask Codex to do anything", "", `  pretend high · ${basename(cwd)}`, "  ? for shortcuts"];
}

/** What a free prompt does with input: bracketed paste, Enter, Backspace,
 *  Ctrl+U, Up (the message sent before) and Down. Other keys put nothing in it. */
export function makeBox() {
  let box = "";
  let pasting = false;
  let held = "";
  let before = "";
  return {
    get text() { return box; },
    /** Returns the messages this input sent. */
    take(input) {
      const sent = [];
      let text = held + input;
      held = "";
      // A paste mark cut in two by the read: wait for the rest.
      const cut = /\x1b(\[(2(0[01]?)?)?)?$/.exec(text);
      if (cut && cut[0] !== "\x1b") { held = cut[0]; text = text.slice(0, -cut[0].length); }
      for (const part of text.split(/(\x1b\[[0-9;?<]*[@-~]|\x1bO.|\r|\x7f|\x15|\t)/)) {
        if (part === "\x1b[200~") pasting = true;
        else if (part === "\x1b[201~") pasting = false;
        else if (part === "\r" && !pasting) {
          if (box) { sent.push(box); before = box; }
          box = "";
        } else if (part === "\x7f") box = [...box].slice(0, -1).join("");
        else if (part === "\x15") box = "";
        else if (/^\x1b[[O]A$/.test(part)) box = before || box;
        else if (/^\x1b[[O]B$/.test(part)) box = "";
        else if (!pasting && /^(\x1b[[O]|\t)/.test(part)) continue;
        else box += part.replace(/\r/g, "\n");
      }
      return sent;
    },
  };
}

const NO_VALUE = new Set(["--restricted", "--strict-mcp-config", "--verbose", "--continue", "--fork-session", "--dangerously-skip-permissions", "--allow-dangerously-skip-permissions", "--no-alt-screen", "--search", "--ide", "--chrome", "--no-chrome", "--bare", "--disable-slash-commands"]);
const MANY_VALUES = new Set(["--add-dir", "--allowedTools", "--allowed-tools", "--disallowedTools", "--disallowed-tools", "--tools"]);

/** Claude's own arguments, as far as a session needs them. */
export function parseClaudeArgs(args) {
  const out = { session: "", resumed: false, prompt: "" };
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === "--session-id") out.session = args[++i] ?? "";
    else if (a === "--resume" || a === "-r") { out.session = args[++i] ?? ""; out.resumed = true; }
    else if (a === "--") { out.prompt = args[i + 1] ?? ""; break; }
    else if (NO_VALUE.has(a) || (a.startsWith("--") && a.includes("="))) continue;
    else if (MANY_VALUES.has(a)) while (i + 1 < args.length && !args[i + 1].startsWith("-")) i += 1;
    else if (a.startsWith("-")) i += 1;
    else out.prompt ||= a;
  }
  return out;
}

/** Claude keeps one folder of conversations per folder it runs in. */
export const conversationFolder = (config, cwd) => join(config, "projects", cwd.replace(/[^A-Za-z0-9]/g, "-"));

export function main(vendor, args) {
  const env = process.env;
  const why = vendor === "claude" || vendor === "codex" ? refusal(env) : "call it as claude or codex";
  if (why) {
    process.stderr.write(`PRETEND CLI refused: ${why}. It is only for scripts/rehearsal.\n`);
    process.exit(97);
  }
  const root = env.PLYLOFT_PRETEND_ROOT;
  // The tile's own process: this one, or pretend-tile.c's above it.
  const self = Number(env.PLYLOFT_PRETEND_PID) || process.pid;
  const control = join(root, "control");
  const logFile = join(control, "log.jsonl");
  const log = (event, more = {}) => appendFileSync(logFile, `${JSON.stringify({ at: Date.now(), vendor, pid: self, event, ...more })}\n`);
  const read = (name) => { try { return readFileSync(join(control, name), "utf8").trim(); } catch { return ""; } };
  const ms = (name, or) => Number(read(name) || or);

  if (args.includes("--version") || args.includes("-v") || args.includes("-V")) return void console.log(vendor === "claude" && read("version-claude") ? `${read("version-claude")} (Claude Code)` : VERSIONS[vendor]);
  if (args[0] === "auth" && args[1] === "status") return void console.log('{"loggedIn": true, "authMethod": "claude.ai", "subscriptionType": "max"}');
  if (args[0] === "login" && args[1] === "status") return void console.log("Logged in using ChatGPT");
  if (vendor === "codex" && args[0] === "app-server") return appServer({ log, ms });
  if (!process.stdin.isTTY || ["mcp", "plugin", "update", "exec", "features", "-p", "--print"].includes(args[0])) {
    log("notASession", { args: args.slice(0, 4) });
    process.exit(1);
  }
  session({ vendor, args, log, read, ms, env, root, self });
}

function appServer({ log, ms }) {
  log("started", { appServer: true, cwd: process.cwd() });
  const say = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
  let turns = 0;
  let held = "";
  const handle = (m) => {
    const { method, id, params = {} } = m;
    log("appServer", { method, characters: JSON.stringify(m).length });
    if (method === "initialize") return say({ id, result: { userAgent: "pretend" } });
    if (method === "thread/start" || method === "thread/resume") return say({ id, result: { thread: { id: "pretend-thread" } } });
    if (method === "turn/start") {
      const turn = `${process.pid}-${(turns += 1)}`;
      const answer = turns;
      say({ id, result: { turn: { id: `turn-${turn}`, status: "inProgress", items: [] } } });
      say({ method: "turn/started", params: { threadId: "pretend-thread", turn: { id: `turn-${turn}` } } });
      say({ method: "item/completed", params: { item: { id: `user-${turn}`, type: "userMessage", clientId: params.clientUserMessageId, content: [] } } });
      setTimeout(() => {
        const text = `PRETEND codex answer ${answer}. ${"word ".repeat(1000)}`;
        say({ method: "item/completed", params: { item: { id: `agent-${turn}`, type: "agentMessage", text } } });
        say({ method: "turn/completed", params: { threadId: "pretend-thread", turn: { id: `turn-${turn}`, status: "completed" } } });
        log("appServer", { method: "answered" });
      }, ms("codex-ms", 300));
      return undefined;
    }
    if (method && id !== undefined) say({ id, result: {} });
    return undefined;
  };
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => {
    const lines = (held + chunk).split("\n");
    held = lines.pop();
    for (const line of lines) if (line.trim()) handle(JSON.parse(line));
  });
  process.stdin.on("end", () => { log("ended"); process.exit(0); });
}

/** How long a session goes on reading once it is told to end. */
const LAST_READ_MS = 100;

function session({ vendor, args, log, read, ms, env, root, self }) {
  const parsed = vendor === "claude" ? parseClaudeArgs(args) : { session: "", resumed: false, prompt: "" };
  let transcript = null;
  // With Connect only: its tools, and the file by which Claude Code says which
  // conversation a process is in, which Connect asks for.
  let tools = null;
  let sessionFile = null;
  const nameIt = () => sessionFile && writeFileSync(sessionFile, JSON.stringify({ pid: self, sessionId: parsed.session, cwd: process.cwd(), startedAt: Date.now() }));
  if (vendor === "claude") {
    const config = env.CLAUDE_CONFIG_DIR ?? "";
    if (!config || !existsSync(config) || !(realpathSync(config) + sep).startsWith(realpathSync(root) + sep)) {
      log("notASession", { args: ["CLAUDE_CONFIG_DIR is outside the rehearsal's folder"] });
      process.stderr.write("PRETEND CLI refused: CLAUDE_CONFIG_DIR is not in the rehearsal's folder.\n");
      process.exit(97);
    }
    const folder = conversationFolder(config, process.cwd());
    mkdirSync(folder, { recursive: true });
    parsed.session ||= randomUUID();
    transcript = (entry) => appendFileSync(join(folder, `${parsed.session}.jsonl`), `${JSON.stringify({ sessionId: parsed.session, cwd: process.cwd(), timestamp: new Date().toISOString(), ...entry, uuid: randomUUID() })}\n`);
    const server = connectServer(args);
    if (server) {
      mkdirSync(join(config, "sessions"), { recursive: true });
      sessionFile = join(config, "sessions", `${self}.json`);
      nameIt();
      tools = openTools(server, { log });
    }
  }
  const takeOnce = (name) => {
    const there = existsSync(join(root, "control", name));
    if (there) rmSync(join(root, "control", name), { force: true });
    return there;
  };
  // Taken by one session only: the rename says which.
  try {
    renameSync(join(root, "control", "next-screen"), join(root, "control", `screen-${self}`));
  } catch {
    // None asked for.
  }
  const wanted = () => read(`screen-${self}`) || read("screen") || "prompt";
  const box = makeBox();
  const said = [];
  let last = null;
  let until = 0;
  let answered = 0;
  // A part in a team is one open turn, as a real chat's is.
  let playing = false;
  const current = () => (playing || Date.now() < until ? "working" : wanted());
  let shown = "";
  let drawn = 0;
  const clockAbove = () => vendor === "claude" && existsSync(join(root, "control", "clock-above"));
  const now = () => new Date().toTimeString().slice(0, 8);
  const draw = () => {
    const width = Math.max(20, process.stdout.columns || 80);
    const rows = rowsFor(vendor, last, { said, box: shown, done: said.length > 0, cwd: process.cwd(), width, clock: clockAbove() ? now() : "" });
    drawn = rows.length;
    process.stdout.write(`\x1b[2J\x1b[H${rows.map((r) => (r.includes("\x1b") ? r : r.slice(0, width - 1))).join("\r\n")}`);
  };
  const look = () => {
    // The person's /clear, as in Claude Code: another conversation in the
    // same process.
    if (!playing && takeOnce(`clear-${self}`)) {
      parsed.session = randomUUID();
      said.length = answered = 0;
      nameIt();
      log("cleared", { session: parsed.session });
    }
    if (!playing && until && Date.now() >= until && answered < said.length) {
      answered = said.length;
      transcript?.({ type: "assistant", message: { id: `m-${randomUUID()}`, role: "assistant", model: "pretend", content: [{ type: "text", text: `PRETEND claude answer ${answered}.` }], stop_reason: "end_turn", usage: { input_tokens: 3, output_tokens: 4 } } });
      transcript?.({ type: "system", subtype: "turn_duration", durationMs: 5 });
    }
    const screen = current();
    if (screen === last) return;
    if (screen === "working") shown = box.text;
    last = screen;
    log("screen", { screen });
    draw();
  };
  const submit = (text) => {
    said.push(text.split("\n")[0]);
    log("submitted", { characters: text.length, text });
    transcript?.({ type: "user", promptSource: "typed", message: { role: "user", content: text } });
    until = Date.now() + ms("turn-ms", 300);
    const part = tools && !playing ? partOf(text) : null;
    if (!part) return;
    playing = true;
    play(part, tools, text, (name) => existsSync(join(root, "control", `${name}-${self}`)))
      .then(() => log("connectEnded", { part }), (error) => log("connectEnded", { part, error: error.message }))
      .finally(() => { playing = false; });
  };
  // The chats of this very conversation that still run: Windows ends a program
  // without a word, so its end is in no log.
  const besideMe = () => parsed.session && existsSync(join(root, "control", "log.jsonl")) ? readFileSync(join(root, "control", "log.jsonl"), "utf8").split("\n").flatMap((line) => {
    try {
      const e = JSON.parse(line);
      return e.event === "started" && e.session === parsed.session && e.pid !== self && process.kill(e.pid, 0) ? [e.pid] : [];
    } catch {
      return []; // Half a line, or a program that is gone.
    }
  }) : [];
  process.stdin.setRawMode(true);
  process.stdout.write("\x1b[?2004h");
  log("started", { session: parsed.session, resumed: parsed.resumed, cwd: process.cwd(), args, screen: wanted(), beside: besideMe() });
  if (parsed.prompt) submit(parsed.prompt);
  look();
  setInterval(look, 60);
  let printed = 0;
  setInterval(() => {
    const every = ms("print-ms", 0);
    if (!every || QUESTIONS.includes(last) || Date.now() - printed < every) return;
    printed = Date.now();
    if (existsSync(join(root, "control", "print-whole"))) return draw();
    // In a terminal shorter than the screen the rows have moved up.
    if (clockAbove()) return void process.stdout.write(`\x1b7\x1b[${Math.min(drawn, process.stdout.rows || drawn) - 1};1H  ${now()}\x1b[K\x1b8`);
    process.stdout.write(`\x1b7\x1b[${drawn + 1};1H  main  ${(printed / 1000 % 1000).toFixed(2)}\x1b[K\x1b8`);
  }, 5);
  const size = () => log("size", { columns: process.stdout.columns ?? 0, rows: process.stdout.rows ?? 0, drawn });
  size();
  process.stdout.on("resize", () => { size(); draw(); });
  let ending = false;
  // A hangup is not the last word: what was typed right before it may still be
  // unread, and is read (and logged) before the end.
  const end = (signal = null) => {
    if (ending) return;
    ending = true;
    tools?.close();
    if (sessionFile) rmSync(sessionFile, { force: true });
    setTimeout(() => {
      log("ended", { signal });
      process.exit(0);
    }, signal ? LAST_READ_MS : 0);
  };
  for (const signal of ["SIGHUP", "SIGTERM"]) process.on(signal, () => end(signal));
  // Its terminal may be gone by then.
  process.stdout.on("error", () => {});
  process.stdin.on("data", (data) => {
    look();
    const text = data.toString("utf8");
    log("received", { screen: last, bytes: data.length, text: text.slice(0, 400), hex: data.subarray(0, 32).toString("hex") });
    if (text === "\x03") return end();
    if (QUESTIONS.includes(last)) {
      if (/[\r\n]/.test(text)) log("enterAtQuestion", { screen: last });
      return undefined;
    }
    for (const message of box.take(text)) submit(message);
    look();
    draw();
    const after = ms("draw-ms", 0);
    const show = () => { shown = box.text; draw(); };
    if (after) setTimeout(show, after); else show();
    return undefined;
  });
  // The terminal closed: the signal that says why may be a moment behind.
  process.stdin.on("end", () => setTimeout(end, LAST_READ_MS));
  process.stdin.on("error", () => setTimeout(end, LAST_READ_MS));
}

if (basename(process.argv[1] ?? "") === "pretend-cli.mjs") main(process.argv[2], process.argv.slice(3));
