// "Plyloft Test" as the rehearsal runs it: one at a time, a clean environment,
// a home of its own, and nothing left running at the end.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, sep } from "node:path";
import { Bridge } from "./bridge.mjs";
import { foreignAgents, isPaused, launchEnv, parseLog, realCliProblems } from "./lib.mjs";
import * as windows from "./windows.mjs";
import { WINDOWS } from "./windows.mjs";

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function until(what, seconds, probe, every = 100) {
  const end = Date.now() + seconds * 1000;
  for (;;) {
    const found = await probe();
    if (found) return found;
    if (Date.now() >= end) throw new Error(`waited ${seconds} s for ${what}`);
    await sleep(every);
  }
}

const ps = (args) => {
  try {
    return execFileSync("/bin/ps", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch (error) {
    if (error.status === 1) return ""; // No such process.
    throw error;
  }
};
const startOf = (pid) => WINDOWS ? windows.startOf(pid) : ps(["-o", "lstart=", "-p", String(pid)]).trim();
/** Whether macOS has put a program on hold for want of memory ("paused" in
 *  Force Quit): `ps` shows it as if nothing were wrong. Asks proc_info(2) for
 *  the flags of its proc_bsdinfo (sys/proc_info.h: PROC_FLAG_PA_SUSP), through the perl macOS has. Null when it can't be told. */
export function pausedByMacOS(pid) {
  if (process.platform !== "darwin") return null;
  const ask = 'my $b = "\\0" x 136; print syscall(336, 2, $ARGV[0] + 0, 3, 0, $b, 136) == 136 ? unpack("L", $b) : "";';
  try {
    const flags = execFileSync("/usr/bin/perl", ["-e", ask, String(pid)], { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"] });
    return flags === "" ? null : isPaused(Number(flags));
  } catch {
    return null;
  }
}
const signal = (pid, name) => {
  try {
    process.kill(pid, name);
  } catch {
    // Gone meanwhile.
  }
};
/** The program and its arguments. */
const commandOf = (pid) => WINDOWS ? windows.argsOf(pid) : ps(["-ww", "-o", "args=", "-p", String(pid)]).trim();
export const alive = (pid) => {
  if (WINDOWS) return windows.alive(pid);
  const state = ps(["-o", "stat=", "-p", String(pid)]).trim();
  return state !== "" && !state.startsWith("Z");
};

/** The pids of any Plyloft Test, the Member copy included. */
export function runningTests(listing = null) {
  if (WINDOWS && listing === null) return windows.runningTests();
  listing ??= ps(["-axo", "pid=,comm="]);
  return listing
    .split("\n")
    .filter((l) => /Plyloft Test( Member)?\.app\/Contents\/MacOS\/(atelier|Plyloft)/.test(l))
    .map((l) => Number(l.trim().split(/\s+/)[0]));
}

/** One walk or rehearsal at a time on this computer: a folder, so that a
 *  person or another tool can hold it with a plain mkdir. */
export const defaultLock = () => process.env.PLY_WALK_LOCK || (existsSync(join(homedir(), "ply-build")) ? join(homedir(), "ply-build", "locks", "walk") : join(homedir(), "Library", "Application Support", "com.mbadv.ply.test-walk.lock"));

export function takeLock(path = defaultLock(), { pid = process.pid, start = startOf } = {}) {
  mkdirSync(dirname(path), { recursive: true });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      mkdirSync(path);
      writeFileSync(join(path, "rehearsal.json"), JSON.stringify({ pid, start: start(pid) }));
      return () => rmSync(path, { recursive: true, force: true });
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
    let owner = null;
    try {
      owner = JSON.parse(readFileSync(join(path, "rehearsal.json"), "utf8"));
    } catch {
      return null; // Somebody else's: never taken over.
    }
    if (start(owner.pid) === owner.start) return null;
    removeAbandoned(path, owner); // A rehearsal that crashed.
  }
  return null;
}

/** Two that find the same abandoned lock: one removes it, looking again first,
 *  so the other can't remove the lock the first has taken meanwhile. */
export function removeAbandoned(path, owner) {
  const turn = `${path}.taking`;
  try {
    if (existsSync(turn) && Date.now() - statSync(turn).mtimeMs > 60_000) rmSync(turn, { recursive: true, force: true });
    mkdirSync(turn);
  } catch {
    return false; // Somebody else's turn.
  }
  try {
    const now = JSON.parse(readFileSync(join(path, "rehearsal.json"), "utf8"));
    if (now.pid !== owner.pid || now.start !== owner.start) return false;
    rmSync(path, { recursive: true, force: true });
    return true;
  } catch {
    return false;
  } finally {
    rmSync(turn, { recursive: true, force: true });
  }
}

/** This very app's process, started since `asked` (ms): how an app that never
 *  answered is found. `listing`: `ps` lines of pid, start time and program. */
export function bornSince(app, asked, listing = ps(["-axo", "pid=,lstart=,comm="])) {
  const programs = new Set([app, existsSync(app) ? realpathSync(app) : app].map((a) => join(a, "Contents", "MacOS", "atelier")));
  for (const row of listing.split("\n")) {
    const [, pid, start, program] = /^\s*(\d+)\s+(\S+\s+\S+\s+\d+\s+[\d:]+\s+\d+)\s+(.+?)\s*$/.exec(row) ?? [];
    // The start time has whole seconds.
    if (pid && programs.has(program) && Date.parse(start) >= Math.floor(asked / 1000) * 1000) return Number(pid);
  }
  return null;
}

/** `pid` and everything under it, from `ps` lines of pid and parent. */
export function familyOf(pid, listing = ps(["-axo", "pid=,ppid="])) {
  const rows = listing.split("\n").map((l) => l.trim().split(/\s+/).map(Number));
  const family = [pid];
  for (let i = 0; i < family.length; i += 1) for (const [child, parent] of rows) if (parent === family[i] && !family.includes(child)) family.push(child);
  return family;
}

/** Why the rehearsal can't start with this app, or null. */
export function appProblem(app) {
  if (WINDOWS) return app && windows.isTestApp(app) && existsSync(app) ? null : `no Plyloft Test at ${app}: pass --app …\\debug\\atelier.exe`;
  if (!app) return "no Plyloft Test named: pass --app, or build one with scripts/app-tester/build-app.sh";
  const plist = join(app, "Contents", "Info.plist");
  if (!existsSync(plist)) return `no app at ${app}`;
  const id = execFileSync("/usr/libexec/PlistBuddy", ["-c", "Print :CFBundleIdentifier", plist], { encoding: "utf8" }).trim();
  return id === "com.mbadv.ply.test" ? null : `${app} is ${id}, not Plyloft Test`;
}

export class App {
  constructor({ app, paths, user, plan = null }) {
    Object.assign(this, { app, paths, user, plan });
    this.bridge = new Bridge(paths);
    this.pid = null;
    this.began = null; // When it was last started.
    this.asked = null; // When `open` was asked for an app not known by pid yet.
    this.stopping = false;
    this.foreign = null;
    this.paused = null; // Said once macOS paused the app: the run proves nothing.
    this.names = new Map();
    this.seen = new Map(); // Every process this app started: pid → start time.
    this.doubtful = new Map(); // Windows: pid → one that may be, and may not.
  }

  call(method, params, timeoutMs) {
    if (this.foreign && method !== "app.quit") return Promise.reject(new Error(this.foreign));
    if (method !== "app.quit" && this.notePause()) return Promise.reject(new Error(this.paused));
    return this.bridge.call(method, params, timeoutMs);
  }

  /** Kept: what a paused app did, or was late to do, says nothing of Plyloft. */
  notePause() {
    if (!this.paused && this.pid && pausedByMacOS(this.pid)) this.paused = "macOS paused Plyloft Test for want of memory: free some and run this again";
    return this.paused;
  }

  log() {
    return parseLog(readFileSync(this.paths.log, "utf8"));
  }

  /** What Plyloft wrote into its terminals (src-tauri/src/pty_trace.rs). */
  writes() {
    return parseLog(readFileSync(this.paths.writes, "utf8"));
  }

  async start() {
    if (this.stopping) throw new Error("stopped");
    const env = { ...launchEnv(this.paths, { user: this.user }), ...this.plan?.env };
    const problems = realCliProblems(env.PATH, this.paths.bin, { github: this.plan !== null });
    if (problems.length) throw new Error(`refused to start: ${problems.join("; ")}`);
    if (runningTests().length) throw new Error("another Plyloft Test is running: quit it first");
    rmSync(this.paths.socket, { force: true });
    rmSync(this.paths.token, { force: true });
    // Written again by the app that starts now, or it says nothing of it.
    rmSync(join(this.paths.profile, "cli-seen.json"), { force: true });
    rmSync(this.paths.writes, { force: true });
    // Through `open`, so that macOS counts the app as itself and not as a part
    // of the terminal this runs in.
    const args = ["-n", this.app];
    for (const [name, value] of Object.entries(env)) args.push("--env", `${name}=${value}`);
    this.began = this.asked = Date.now();
    if (WINDOWS) {
      const started = spawn(this.app, [], { env, cwd: dirname(this.app), detached: true, stdio: "ignore" });
      started.on("error", () => {}); // Said by the wait below.
      started.unref();
      this.born = started.pid ?? null;
    } else execFileSync("/usr/bin/open", args, { env: { PATH: "/usr/bin:/bin", HOME: homedir() } });
    const info = await until("Plyloft Test to start", 90, async () => {
      if (this.stopping) throw new Error("stopped");
      if (!existsSync(this.paths.token) || !existsSync(this.paths.socket)) return null;
      try {
        const found = await this.call("app.info", {}, 5000);
        await this.call("ui.mark", {}, 5000);
        return found;
      } catch {
        return null;
      }
    }, 200);
    if (this.stopping) throw new Error("stopped");
    this.pid = info.pid;
    this.asked = null;
    this.seen.set(info.pid, startOf(info.pid));
    const { configDir } = await this.call("app.state", { kind: "profile" });
    if (configDir !== this.paths.profile) {
      await this.quit();
      throw new Error(`refused: Plyloft Test uses ${configDir}, not the rehearsal's own profile`);
    }
    if (!existsSync(this.paths.writes)) {
      await this.quit();
      throw new Error("this Plyloft Test doesn't trace what it writes into terminals: build it again from this source");
    }
    await this.checkClis();
    if (this.plan) await this.loadPlan();
    this.watch();
    return info;
  }

  /** A GitHub board opens with the plan. Nothing goes on until the pretend gh
   *  was called: the one the app uses is ours. The issues are read later, once
   *  a scenario opens the Board. */
  async loadPlan() {
    try {
      await until("Plyloft Test to use the pretend GitHub", 30, () => this.log().some((e) => e.event === "gh" && e.at >= this.began));
      await this.plan.load(this);
    } catch (error) {
      await this.quit();
      throw error;
    }
  }

  /** Looks at what runs under the app all along: a session of a few seconds is
   *  seen too, and a CLI that isn't ours stops the scenario at its next step. */
  watch() {
    clearInterval(this.watching);
    let looking = false;
    this.watching = setInterval(async () => {
      this.notePause(); // Also while a call waits for its answer.
      if (looking || !this.pid) return;
      looking = true;
      try {
        await this.noteProcesses();
      } catch {
        // `foreign` says it; or the app is quitting.
      }
      looking = false;
    }, 1500);
  }

  /** Before anything is pressed: the app itself says which CLIs it found. */
  async checkClis() {
    const file = join(this.paths.profile, "cli-seen.json");
    try {
      const seen = await until("Plyloft Test to name the Claude and Codex it found", 30, () => {
        try {
          const read = JSON.parse(readFileSync(file, "utf8"));
          return read.claude?.path && read.codex?.path ? read : null;
        } catch {
          return null;
        }
      });
      for (const name of ["claude", "codex"]) {
        if (!seen[name].path.startsWith(this.paths.bin + sep)) throw new Error(`refused: Plyloft Test would use ${seen[name].path}`);
      }
    } catch (error) {
      await this.quit();
      throw error;
    }
  }

  /** Windows: by the list of processes itself, and only what is proven. */
  noteFamily(rows = windows.processes()) {
    const { ours, doubtful } = windows.familyFrom(this.seen, rows);
    this.seen = ours;
    for (const row of rows) if (ours.get(row.pid) === row.start) this.names.set(row.pid, row.args.slice(0, 160));
    for (const row of doubtful) this.doubtful.set(row.pid, row);
  }

  /** Windows: still there, and not proven to come from the app. */
  unproven() {
    return [...this.doubtful.values()].filter((d) => this.seen.get(d.pid) !== d.start && alive(d.pid) && startOf(d.pid) === d.start);
  }

  /** Remembers what runs under the app, and stops at a real CLI. */
  async noteProcesses() {
    let { processes } = await this.call("app.state", { kind: "processes" });
    // Windows names the program only. One that ended meanwhile says nothing.
    if (WINDOWS) processes = processes.map((p) => (p.agent ? { ...p, args: windows.argsOf(p.pid) } : p)).filter((p) => !p.agent || p.args || alive(p.pid));
    if (WINDOWS) {
      await windows.readAgain(3000);
      this.noteFamily(windows.lastList());
    } else for (const p of processes) if (!this.seen.has(p.pid)) this.seen.set(p.pid, startOf(p.pid));
    for (const p of processes) this.names.set(p.pid, String(p.args ?? p.command ?? p.name ?? "").slice(0, 160));
    const foreign = foreignAgents(processes, this.paths.bin);
    if (foreign.length) {
      this.foreign = `a CLI that isn't the pretend one is running: ${foreign.map((p) => p.args ?? p.command).join("; ")}`;
      throw new Error(this.foreign);
    }
    return processes;
  }

  /** The normal way out, children ended. Returns the seconds it took. */
  async quit() {
    if (!this.pid) return 0;
    clearInterval(this.watching);
    await this.noteProcesses().catch(() => {}); // `foreign` says what matters.
    if (WINDOWS) this.noteFamily(windows.processes({ fresh: true }));
    const began = Date.now();
    try {
      await this.call("app.quit", {}, 5000);
    } catch {
      // It may be gone before the answer.
    }
    this.bridge.close();
    const { pid } = this;
    await until("Plyloft Test to quit", 20, () => !alive(pid));
    this.pid = null;
    return (Date.now() - began) / 1000;
  }

  /** Whatever this app started that still runs: the pretend sessions by their
   *  own log, the rest by what was seen. A pid used again is another process. */
  leftovers() {
    const pids = new Map(this.seen);
    for (const e of existsSync(this.paths.log) ? this.log() : []) if (e.event === "started" && !pids.has(e.pid)) pids.set(e.pid, null);
    const near = [this.paths.base, dirname(this.app)].map((d) => `${d}${sep}`.toLowerCase());
    const unproven = this.unproven().filter((d) => near.some((d2) => d.program.toLowerCase().startsWith(d2)));
    return [...pids]
      .filter(([pid, start]) => alive(pid) && (start ? startOf(pid) === start : commandOf(pid).includes(this.paths.bin)))
      .map(([pid]) => ({ pid, command: commandOf(pid).slice(0, 160) || `${this.names.get(pid) ?? ""} (ending)`, start: pids.get(pid) || (WINDOWS ? startOf(pid) : null) }))
      .concat(unproven.map((d) => ({ pid: d.pid, command: `${d.args.slice(0, 160)} (not proven to be the app's: left alone)`, start: null })));
  }

  /** The app `open` was asked for and that never answered: found by its own
   *  program and start time, and ended with what it had started. */
  async endUnanswered(seconds = 10) {
    const { asked } = this;
    const pid = await until("the app that was starting", seconds, () => WINDOWS ? this.born : bornSince(this.app, asked)).catch(() => null);
    this.asked = null;
    if (!pid) return;
    if (WINDOWS) {
      const it = windows.processes({ fresh: true }).find((p) => p.pid === pid);
      if (!it?.start || !windows.isTestApp(it.program)) return;
      this.seen.set(pid, it.start);
      this.noteFamily();
    } else for (const p of familyOf(pid)) this.seen.set(p, startOf(p));
    // Its normal way out, if it gets as far as answering.
    this.pid = pid;
    await until("it to answer", 10, () => !alive(pid) || (existsSync(this.paths.token) && existsSync(this.paths.socket) && this.call("app.info", {}, 2000).then(() => true, () => false)), 200).catch(() => {});
    if (alive(pid)) await this.quit().catch(() => {});
    this.endThose([...this.seen].map(([p, start]) => ({ pid: p, start })), "SIGTERM");
    await until("it to end", 5, () => !alive(pid)).catch(() => {});
    this.pid = alive(pid) ? pid : null;
  }

  /** The last resort after a scenario that broke, or a stop: only our own
   *  processes. Asked twice, it ends once. */
  end() {
    this.stopping = true;
    this.ended ??= this.endNow();
    return this.ended;
  }

  /** Only what is still the process it was, and none of the system's. */
  endThose(those, name) {
    const may = WINDOWS ? windows.mayEnd(those, windows.processes({ fresh: true })) : those.filter(({ pid, start }) => alive(pid) && (!start || startOf(pid) === start)).map(({ pid }) => pid);
    for (const pid of may) signal(pid, name);
  }

  async endNow() {
    clearInterval(this.watching);
    this.bridge.close();
    let left = [];
    if (!this.pid && this.asked) await this.endUnanswered();
    if (this.pid && alive(this.pid)) {
      try {
        await this.quit();
      } catch {
        // Below.
      }
    }
    // Windows' own web view ends a few seconds after the app it was for.
    await until("the last processes to end", WINDOWS ? 20 : 5, () => (left = this.leftovers()).length === 0).catch(() => {});
    this.endThose(left, "SIGKILL");
    return left;
  }
}
