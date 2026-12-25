// "Plyloft Test" as the rehearsal runs it: one at a time, a clean environment,
// a home of its own, and nothing left running at the end.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, sep } from "node:path";
import { Bridge } from "./bridge.mjs";
import { foreignAgents, launchEnv, parseLog, realCliProblems } from "./lib.mjs";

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
const startOf = (pid) => ps(["-o", "lstart=", "-p", String(pid)]).trim();
export const alive = (pid) => {
  const state = ps(["-o", "stat=", "-p", String(pid)]).trim();
  return state !== "" && !state.startsWith("Z");
};

/** The pids of any Plyloft Test, the Member copy included. */
export function runningTests(listing = ps(["-axo", "pid=,comm="])) {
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
    rmSync(path, { recursive: true, force: true }); // A rehearsal that crashed.
  }
  return null;
}

/** Why the rehearsal can't start with this app, or null. */
export function appProblem(app) {
  if (!app) return "no Plyloft Test named: pass --app, or build one with scripts/app-tester/build-app.sh";
  const plist = join(app, "Contents", "Info.plist");
  if (!existsSync(plist)) return `no app at ${app}`;
  const id = execFileSync("/usr/libexec/PlistBuddy", ["-c", "Print :CFBundleIdentifier", plist], { encoding: "utf8" }).trim();
  return id === "com.mbadv.ply.test" ? null : `${app} is ${id}, not Plyloft Test`;
}

export class App {
  constructor({ app, paths, user }) {
    Object.assign(this, { app, paths, user });
    this.bridge = new Bridge(paths);
    this.pid = null;
    this.seen = new Map(); // Every process this app started: pid → start time.
  }

  call(method, params, timeoutMs) {
    return this.bridge.call(method, params, timeoutMs);
  }

  log() {
    return parseLog(readFileSync(this.paths.log, "utf8"));
  }

  async start() {
    const env = launchEnv(this.paths, { user: this.user });
    const problems = realCliProblems(env.PATH, this.paths.bin);
    if (problems.length) throw new Error(`refused to start: ${problems.join("; ")}`);
    if (runningTests().length) throw new Error("another Plyloft Test is running: quit it first");
    rmSync(this.paths.socket, { force: true });
    rmSync(this.paths.token, { force: true });
    // Through `open`, so that macOS counts the app as itself and not as a part
    // of the terminal this runs in; and with an empty environment of its own.
    const args = ["-n", this.app];
    for (const [name, value] of Object.entries(env)) args.push("--env", `${name}=${value}`);
    execFileSync("/usr/bin/open", args, { env: { PATH: "/usr/bin:/bin", HOME: homedir() } });
    const info = await until("Plyloft Test to start", 60, async () => {
      if (!existsSync(this.paths.token) || !existsSync(this.paths.socket)) return null;
      try {
        const found = await this.call("app.info", {}, 5000);
        await this.call("ui.mark", {}, 5000);
        return found;
      } catch {
        return null;
      }
    }, 200);
    this.pid = info.pid;
    this.seen.set(info.pid, startOf(info.pid));
    const { configDir } = await this.call("app.state", { kind: "profile" });
    if (configDir !== this.paths.profile) {
      await this.quit();
      throw new Error(`refused: Plyloft Test uses ${configDir}, not the rehearsal's own profile`);
    }
    await this.checkClis();
    return info;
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

  /** Remembers what runs under the app, and stops at a real CLI. */
  async noteProcesses() {
    const { processes } = await this.call("app.state", { kind: "processes" });
    for (const p of processes) if (!this.seen.has(p.pid)) this.seen.set(p.pid, startOf(p.pid));
    const foreign = foreignAgents(processes, this.paths.bin);
    if (foreign.length) throw new Error(`a CLI that isn't the pretend one is running: ${foreign.map((p) => p.args ?? p.command).join("; ")}`);
    return processes;
  }

  /** The normal way out, children ended. Returns the seconds it took. */
  async quit() {
    if (!this.pid) return 0;
    const began = Date.now();
    try {
      await this.noteProcesses();
    } catch (error) {
      if (/isn't the pretend one/.test(error.message)) this.foreign = error.message;
    }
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
    return [...pids]
      .filter(([pid, start]) => alive(pid) && (start ? startOf(pid) === start : ps(["-ww", "-o", "args=", "-p", String(pid)]).includes(this.paths.bin)))
      .map(([pid]) => ({ pid, command: ps(["-ww", "-o", "args=", "-p", String(pid)]).trim().slice(0, 160) }));
  }

  /** The last resort after a scenario that broke: only our own processes. */
  async end() {
    this.bridge.close();
    let left = [];
    if (this.pid && alive(this.pid)) {
      try {
        await this.quit();
      } catch {
        // Below.
      }
    }
    await until("the last processes to end", 5, () => (left = this.leftovers()).length === 0).catch(() => {});
    for (const { pid } of left) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // Gone meanwhile.
      }
    }
    return left;
  }
}
