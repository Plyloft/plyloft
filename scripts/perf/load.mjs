#!/usr/bin/env node
// Pretends to be a session that works the computer hard, for the walk of
// "which session keeps the computer busy" (1.187.0). Run it in a shell tile
// of Plyloft Test. No AI, nothing written to disk, and everything it starts
// ends by itself after --seconds, the detached one too.
//
//   node scripts/perf/load.mjs steady   [--cores 3] [--seconds 120]
//   node scripts/perf/load.mjs short    [--cores 2] [--seconds 120]
//   node scripts/perf/load.mjs detached [--seconds 120]
//   node scripts/perf/load.mjs server   [--seconds 120]
//   node scripts/perf/load.mjs servers  [--seconds 120]
//   node scripts/perf/load.mjs left     [--seconds 120]
//   node scripts/perf/load.mjs nohup    [--seconds 120]
//   node scripts/perf/load.mjs beside-ps [--seconds 120]
//   node scripts/perf/load.mjs memory   [--mb 1500] [--seconds 120]
//
// steady: that many processes, each one core. short: processes that live
// about a tenth of a second, that many at a time: a look every few seconds
// sees almost none of them. detached: one busy process in a session of its
// own, whose parent ends after 20 seconds. server: as `pg_ctl` starts one, so
// its parent is gone in 0.3 seconds and no look sees it. servers: one of those
// every 4 seconds, each busy for 4. left and
// nohup: `(cmd &)` and `nohup cmd &` in a shell that ends at once, as the
// AIs run a command. beside-ps: short work with `ps` and `top`,
// which run as another user, always beside it. memory: one that holds it, idle.
//
// The walk (Plyloft Test, three shell tiles; figures from `app_perf` with
// action `load`, and on screen):
//   1. Tile A: `steady --cores 3`. Within 20 s A says about 3 cores and node;
//      the other two hardly any CPU. The arrow beside Computer CPU lists all
//      three, A first; a press on A opens it. A's row in the sidebar says the
//      same in its tooltip.
//   2. Tile B: `short --cores 2`. B says about 2 cores (1 to 3), though
//      app_state processes shows few of its children at any moment.
//   3. Tile C: `detached`. About 1 core before its parent ends and 30 s after
//      (the prompt is back, the load is still C's). Close C: it leaves the
//      list at once, and on a Mac the detached process ends by itself.
//   4. Tile B again: `memory --mb 1500`. About 1.5 GB, hardly any CPU.
//   5. Start the app with PLYLOFT_TEST_CPU naming a file that holds 100, and
//      run step 1: after a minute the line "The computer is busy" is under
//      Computer CPU with A's name; a press opens A. Write 80: it stays. Write
//      20: it goes in about half a minute. Write 100 with nothing running:
//      the line says "What Plyloft sees your sessions use", and can't be
//      pressed. Run step 1 again and close A: the line goes at once, and for a
//      minute nothing takes its place.
//      Then `server` in B: B says about 1 core and node, by the mark its
//      environment carries (`session_mark.rs`). Close B: the line and the list
//      say "Started in Plyloft, session not known". Start the app with `open`
//      for that: from a terminal macOS holds the terminal answerable, and the
//      row isn't there.
//   6. Quit with a load running: nothing of steady or short is left.
//   7. app_perf load, `cost`: averagePercentOfACore under 0.5.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const me = fileURLToPath(import.meta.url);
const [kind, ...args] = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at < 0 ? fallback : Number(args[at + 1]);
};
const cores = option("cores", kind === "short" ? 2 : 3);
const seconds = option("seconds", 120);
const mb = option("mb", 1500);
const known = ["steady", "short", "detached", "memory", "burn", "leave", "detached-kept", "server", "servers", "starter", "left", "nohup", "beside-ps"].includes(kind);
if (!known || !(cores >= 1 && cores <= 32) || !(seconds > 0 && seconds <= 900) || !(mb >= 1 && mb <= 8000)) {
  console.error("usage: load.mjs steady|short|detached|server|servers|left|nohup|beside-ps|memory [--cores 1-32] [--seconds 1-900] [--mb 1-8000]");
  process.exit(2);
}
const until = Date.now() + seconds * 1000;
const again = (what, forSeconds, options = {}) =>
  spawn(process.execPath, [me, what, "--seconds", String(forSeconds)], { stdio: "ignore", ...options });

if (kind === "burn") {
  while (Date.now() < until);
} else if (kind === "steady") {
  for (let i = 0; i < cores; i++) again("burn", seconds);
} else if (kind === "short") {
  const next = () => {
    if (Date.now() < until) again("burn", 0.1).on("exit", next);
  };
  for (let i = 0; i < cores; i++) next();
} else if (kind === "detached") {
  again("leave", seconds);
} else if (kind === "detached-kept") {
  // For the Rust test: as `detached` in a tile, whose shell stays.
  again("leave", seconds);
  setTimeout(() => {}, seconds * 1000);
} else if (kind === "starter") {
  again("burn", seconds, { detached: true }).unref();
  setTimeout(() => process.exit(0), 300);
} else if (kind === "server") {
  again("starter", seconds);
  setTimeout(() => {}, seconds * 1000);
} else if (kind === "servers") {
  const next = () => {
    if (Date.now() >= until) return;
    again("starter", 4);
    setTimeout(next, 4000);
  };
  next();
} else if (kind === "left" || kind === "nohup") {
  const quoted = [process.execPath, me, "burn", "--seconds", String(seconds)].map((word) => `'${word}'`).join(" ");
  const line = kind === "left" ? `(${quoted} >/dev/null 2>&1 &)` : `nohup ${quoted} >/dev/null 2>&1 &`;
  spawn("/bin/sh", ["-c", line], { stdio: "ignore", detached: true });
  setTimeout(() => {}, seconds * 1000);
} else if (kind === "beside-ps") {
  const loop = (start) => {
    const next = () => Date.now() < until && start().on("exit", next);
    next();
  };
  loop(() => again("burn", 0.3));
  loop(() => spawn("/bin/ps", ["-axo", "pid,args"], { stdio: "ignore" }));
  loop(() => spawn("/usr/bin/top", ["-l", "2", "-s", "2", "-n", "0"], { stdio: "ignore" }));
} else if (kind === "leave") {
  again("burn", seconds, { detached: true }).unref();
  setTimeout(() => process.exit(0), 20_000);
} else {
  // Random, so that the system can't press it into nothing.
  const held = [];
  const once = 64 * 1024;
  for (let i = 0; i < mb; i++) {
    const megabyte = new Uint8Array(1024 * 1024);
    for (let at = 0; at < megabyte.length; at += once) crypto.getRandomValues(megabyte.subarray(at, at + once));
    held.push(megabyte);
  }
  setTimeout(() => held.length, seconds * 1000);
}
