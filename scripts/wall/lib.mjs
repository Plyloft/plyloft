// For survive.mjs and speed.mjs: starts Plyloft Test in a home of its own
// (as scripts/rehearsal does) and speaks to its test bridge.
import { execFileSync, spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createConnection } from "node:net";
import { homedir, userInfo } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { settings } from "../rehearsal/sandbox.mjs";

const withWall = (s) => ({ ...s, behavior: { ...s.behavior, wall: true } });
export const nap = (ms) => new Promise((r) => setTimeout(r, ms));
// The internal disk: macOS asks before a new app opens an external one.
const BASE = process.env.WALL_BASE ?? "/private/tmp/plyloft-wall";
const APP = process.env.PLY_TEST_APP ?? join(homedir(), "ply-build/live-wall-target/debug/bundle/macos/Plyloft Test.app");
const LOCK = join(homedir(), "ply-build/locks/plyloft-test");
export const out = (...parts) => console.log(...parts);

export function lock() {
  try {
    mkdirSync(LOCK);
  } catch {
    throw new Error(`Plyloft Test is taken: ${readFileSync(join(LOCK, "owner"), "utf8")}`);
  }
  writeFileSync(join(LOCK, "owner"), `${process.pid} cards 2.2 and 2.3 wall-beside ${new Date().toISOString()}\n`);
  process.on("exit", () => rmSync(LOCK, { recursive: true, force: true }));
}

export const load = () => Number(execFileSync("/usr/sbin/sysctl", ["-n", "vm.loadavg"], { encoding: "utf8" }).split(" ")[1]);

/** Every process under `root`: pid, start time, terminal, command. */
export function tree(root) {
  const rows = execFileSync("/bin/ps", ["-axo", "pid=,ppid=,lstart=,command="], { encoding: "utf8", maxBuffer: 1e8 }).split("\n")
    .map((l) => /^\s*(\d+)\s+(\d+)\s+(\w+ +\w+ +\d+ [\d:]+ \d+)\s+(.*)$/.exec(l)).filter(Boolean)
    .map((m) => ({ pid: +m[1], ppid: +m[2], started: m[3], command: m[4] }));
  const under = [];
  const walk = (pid) => rows.filter((r) => r.ppid === pid).forEach((r) => { under.push(r); walk(r.pid); });
  walk(root);
  return under;
}
/** The wall's programs and their shells: `pid@start`, sorted. */
export const programs = (root) => tree(root).filter((p) => /prog\.pl|vim|less|top|-zsh|zsh/.test(p.command)).map((p) => `${p.pid}@${p.started} ${p.command}`).sort();

export async function start(projects = 3) {
  rmSync(BASE, { recursive: true, force: true });
  const home = join(BASE, "h");
  const profile = join(home, "Library/Application Support/com.mbadv.ply.test");
  const root = join(BASE, "t");
  const logs = join(BASE, "log");
  for (const d of [profile, root, logs, join(BASE, "bin")]) mkdirSync(d, { recursive: true });
  copyFileSync(fileURLToPath(new URL("prog.pl", import.meta.url)), join(BASE, "prog.pl"));
  writeFileSync(join(home, ".zshrc"), `PS1='wall%# '\nexport WALL_LOG=${logs}\nalias w='perl ${BASE}/prog.pl'\n`);
  const now = Date.now();
  const workspaces = Array.from({ length: projects }, (_, i) => {
    const cwd = join(BASE, `p${i + 1}`);
    mkdirSync(cwd);
    execFileSync("git", ["init", "-q", "-b", "main", cwd]);
    writeFileSync(join(cwd, "README.md"), "trial\n");
    execFileSync("git", ["-C", cwd, "add", "."]);
    execFileSync("git", ["-C", cwd, "-c", "user.name=Trial", "-c", "user.email=trial@example.invalid", "commit", "-qm", "start"]);
    return { id: `0000000${i}-0000-4000-8000-000000000000`, name: `project ${i + 1}`, cwd, createdAt: now, lastOpenedAt: now, openFiles: [], activeFile: null };
  });
  writeFileSync(join(profile, "workspaces.json"), JSON.stringify({ workspaces, activeWorkspaceId: workspaces[0].id }));
  // Past Setup and the tutorial, as the rehearsal does.
  writeFileSync(join(profile, "settings.json"), JSON.stringify(withWall(settings({ bin: join(BASE, "bin") }))));
  // `env -i`: nothing of the caller's session reaches the app.
  const env = { HOME: home, USER: userInfo().username, LOGNAME: userInfo().username, SHELL: "/bin/zsh", LANG: "en_US.UTF-8", PATH: "/usr/bin:/bin:/usr/sbin:/sbin", TMPDIR: process.env.TMPDIR ?? "/tmp", PLYLOFT_DEV_SKIP_SIGNIN: "1", PLYLOFT_API_URL: "http://127.0.0.1:9/v1", PLY_TEST_ROOT: root };
  const child = spawn("/usr/bin/env", ["-i", ...Object.entries(env).map(([k, v]) => `${k}=${v}`), join(APP, "Contents/MacOS/atelier")], { stdio: "ignore" });
  const socketPath = join(root, "run/bridge.sock");
  for (let i = 0; !existsSync(socketPath); i += 1) {
    if (i > 240 || child.exitCode !== null) throw new Error("the app didn't open its bridge");
    await nap(250);
  }
  const token = readFileSync(join(root, "run/bridge.token"), "utf8").trim();
  const socket = createConnection(socketPath);
  await new Promise((r, no) => socket.once("connect", r).once("error", no));
  const waiting = new Map();
  let text = "";
  socket.on("error", () => {});
  socket.on("data", (d) => {
    text += d;
    for (let at; (at = text.indexOf("\n")) >= 0; text = text.slice(at + 1)) {
      const reply = JSON.parse(text.slice(0, at));
      const w = waiting.get(reply.id);
      waiting.delete(reply.id);
      if (reply.ok) w?.[0](reply.result);
      else w?.[1](new Error(typeof reply.error === "string" ? reply.error : JSON.stringify(reply.error)));
    }
  });
  let id = 0;
  const call = (method, params = {}) => new Promise((yes, no) => {
    waiting.set(++id, [yes, no]);
    socket.write(`${JSON.stringify({ id, token, method, params })}\n`);
  });
  const wall = (action, params = {}) => call("ui.wall", { action, ...params });
  for (let i = 0; ; i += 1) {
    try { await wall("facts"); break; } catch (e) { if (i > 120) throw e; await nap(500); }
  }
  const info = await call("app.info");
  front(info.pid);
  await nap(4000);
  const app = {
    pid: info.pid, call, wall, info, workspaces: workspaces.map((w) => w.id), logs,
    /** The app and WebKit's processes made for it (they aren't its children). */
    async quit() {
      const under = tree(info.pid).map((p) => p.pid);
      await call("app.quit").catch(() => {});
      for (let i = 0; i < 40 && alive(info.pid); i += 1) await nap(250);
      socket.destroy();
      await nap(1000);
      return { left: under.filter(alive) };
    },
    /** Opens `kinds` in a project, one program per terminal. */
    async open(ws, kinds, prefix) {
      await wall("terminals", { ws });
      await nap(1500);
      const ids = await wall("spawn", { ws, names: kinds.map((_, i) => `chat ${prefix}${i + 1}.`) });
      for (let i = 0; ; i += 1) {
        const f = await wall("facts");
        if (ids.every((t) => f.tiles.find((x) => x.id === t)?.pty)) break;
        if (i > 120) throw new Error("terminals didn't start");
        await nap(250);
      }
      await nap(2500);
      for (const [i, kind] of kinds.entries()) await wall("input", { tile: ids[i], text: kind.includes(" ") ? `${kind.slice(4)}\r` : `w ${kind} ${prefix}${i + 1}\r` });
      await nap(1500);
      return ids;
    },
    /** What each program was told: starts and sizes. */
    told: () => Object.fromEntries(readdirSync(logs).map((f) => {
      const lines = readFileSync(join(logs, f), "utf8").trim().split("\n");
      return [f.replace(".log", ""), { starts: lines.filter((l) => l.startsWith("start")).length, sizes: lines.filter((l) => l.startsWith("winch")).length, last: lines.at(-1).split(" ").at(-1) }];
    })),
  };
  return app;
}

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** Brings the app in front: behind others WebKit slows its page. */
export function front(pid) {
  execFileSync("/usr/bin/osascript", ["-l", "JavaScript", "-e", `ObjC.import("AppKit"); $.NSRunningApplication.runningApplicationWithProcessIdentifier(${pid}).activateWithOptions(3)`]);
}

/** A picture of the app's window alone. */
export function shot(pid, file) {
  const script = `ObjC.import("CoreGraphics"); ObjC.import("Foundation"); const l = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(1, 0))); String(l.filter((w) => w.kCGWindowOwnerPID === ${pid} && w.kCGWindowLayer === 0).map((w) => w.kCGWindowNumber)[0])`;
  const id = execFileSync("/usr/bin/osascript", ["-l", "JavaScript", "-e", script], { encoding: "utf8" }).trim();
  execFileSync("/usr/sbin/screencapture", ["-x", "-o", "-l", id, file]);
}

/** 12 terminals: what speed.mjs opens. */
export const TWELVE = ["keys", "lines", "lines", "lines", "lines", "lines", "lines", "screen", "screen", "screen", "inline", "inline"];
export const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
export const at = (xs, q) => [...xs].sort((a, b) => a - b)[Math.max(0, Math.ceil(q * xs.length) - 1)];

/** WebKit's own processes: macOS starts them, so they are nobody's children. */
export const webkits = () => execFileSync("/bin/ps", ["-axo", "pid=,comm="], { encoding: "utf8", maxBuffer: 1e8 }).split("\n")
  .map((l) => /^\s*(\d+)\s+(\/System\/.*\/com\.apple\.WebKit\.(\w+))$/.exec(l)).filter(Boolean).map((m) => ({ pid: +m[1], kind: m[3] }));

const MB = { B: 1 / 1048576, K: 1 / 1024, M: 1, G: 1024 };
/** Memory as Activity Monitor counts it (what is compressed included), in MB. */
export function memory(pids) {
  const text = execFileSync("/usr/bin/top", ["-l", "1", "-stats", "pid,mem", ...pids.flatMap((p) => ["-pid", String(p)])], { encoding: "utf8" });
  return Object.fromEntries([...text.matchAll(/^(\d+)\*?\s+([\d.]+)([BKMG])[+-]?\s*$/gm)].map((m) => [m[1], Math.round(+m[2] * MB[m[3]] * 10) / 10]));
}
