// Cards 2.2 and 2.3, the measures that need a quiet Mac. The same app and the
// same 12 terminals: "main" is the Terminals page, as it is without the Wall;
// "wall" is a chat open on the Wall.
//   node speed.mjs typing [rounds]   one launch, the ways taken in turn, 200 keys each
//   node speed.mjs memory [minutes] [order]   a launch for each letter: m main, w wall
//   node speed.mjs plan              how long it takes
// Every measure has the load average beside it. WALL_OUT: where the numbers go.
import { appendFileSync } from "node:fs";
import { at, load, lock, median, memory, nap, out, programs, start, TWELVE, webkits } from "./lib.mjs";

const [what, a, b] = process.argv.slice(2);
const rounds = Number(what === "typing" ? a ?? 8 : 0);
const minutes = Number(what === "memory" ? a ?? 10 : 0);
const order = what === "memory" ? b ?? "mwwm" : "";
if (what === "plan" || !what) {
  out("typing 8: about 12 minutes (4 ways x 8 rounds x 200 keys). memory 10 mwwm: about 46 minutes. Both: about an hour.");
  process.exit(0);
}
const file = `${process.env.WALL_OUT ?? "."}/${what}.jsonl`;
const keep = (row) => { appendFileSync(file, `${JSON.stringify(row)}\n`); return row; };
lock();

async function open() {
  const others = new Set(webkits().map((p) => p.pid));
  const app = await start(3);
  const own = webkits().filter((p) => !others.has(p.pid));
  const T = await app.open(app.workspaces[0], TWELVE, "a");
  return { app, own, T, ws: app.workspaces[0] };
}

if (what === "typing") {
  const { app, T, ws } = await open();
  const name = (n) => `chat a${n + 1}.`;
  const grid = async (tile) => { await app.wall("terminals", { ws }); await app.wall("expand", { ws, tile }); };
  // From the Wall with nothing open, whatever was there.
  const wall = async () => { await grid(null); await app.wall("wall", { ws }); while ((await app.wall("facts")).open.length) { await app.wall("back"); await nap(300); } await app.wall("press", { name: name(0) }); await nap(300); };
  const ways = {
    "main grid": () => grid(null),
    "wall large": wall,
    "main enlarged": () => grid(T[0]),
    "wall beside": async () => { await wall(); await app.wall("beside", { name: name(7) }); await nap(300); },
  };
  await app.call("app.resize", { width: 1600, height: 1000 });
  const pids = JSON.stringify(programs(app.pid));
  try {
    for (let r = 0; r < rounds; r += 1) {
      const names = Object.keys(ways); // turned round each time
      if (r % 2) names.reverse();
      for (const name of names) {
        await ways[name]();
        await nap(2500);
        await app.wall("focus", { tile: T[0] });
        const before = load();
        await app.call("app.perf", { action: "start" });
        const k = await app.wall("keys", { tile: T[0], count: 200, timeout_ms: 120000 });
        const p = await app.call("app.perf", { action: "stop" });
        const row = keep({ way: name, round: r, load: [before, load()], drawn: { median: median(k.drawn), p95: at(k.drawn, 0.95), max: Math.max(...k.drawn) }, parsed: { median: median(k.parsed), p95: at(k.parsed, 0.95), max: Math.max(...k.parsed) }, lost: k.lost, page: p.js, frames: p.frames, main: p.main, visible: p.visible, raw: k });
        out(name.padEnd(14), "drawn", JSON.stringify(row.drawn), "read", JSON.stringify(row.parsed), "lost", k.lost, "load", row.load.join("/"));
      }
    }
    out("same processes:", JSON.stringify(programs(app.pid)) === pids);
  } finally {
    out("left after quit:", JSON.stringify((await app.quit()).left));
  }
} else {
  for (const [i, letter] of [...order].entries()) {
    const { app, own, T, ws } = await open();
    try {
      const pids = [app.pid, ...own.map((p) => p.pid)];
      const wall = letter === "w";
      if (wall) await app.wall("wall", { ws });
      for (let m = 0; m <= minutes; m += 1) {
        // Once a minute a terminal is made large and put back, as a person would.
        const n = m % 12;
        if (wall) { await app.wall("press", { name: `chat a${n + 1}.` }); await nap(3000); await app.wall("back"); }
        else { await app.wall("expand", { ws, tile: T[n] }); await nap(3000); await app.wall("expand", { ws, tile: null }); }
        await nap(2000);
        const mem = memory(pids);
        const f = await app.wall("facts");
        const row = keep({ way: wall ? "wall" : "main", launch: i, minute: m, load: load(), total: Math.round(Object.values(mem).reduce((x, y) => x + y, 0)), app: mem[app.pid], web: Object.fromEntries(own.map((p) => [p.kind, mem[p.pid]])), gl: f.gl, lines: f.tiles.reduce((n, t) => n + t.length, 0), dom: f.dom });
        out(row.way, "min", m, "MB", row.total, JSON.stringify(row.web), "app", row.app, "gl", JSON.stringify(f.gl), "load", row.load);
        if (m < minutes) await nap(60000 - 5500);
      }
    } finally {
      out("left after quit:", JSON.stringify((await app.quit()).left));
    }
    await nap(3000);
  }
}
process.exit(0);
