// Cards 2.2 and 2.3 in Plyloft Test: chats opened large from the Wall, 60
// passes over three projects, then up to four side by side. Nothing may restart, lose a line, or be told a size it
// doesn't need. node scripts/wall/survive.mjs   (PLY_TEST_APP, WALL_OUT)
import { writeFileSync } from "node:fs";
import { front as toFront, load, lock, nap, out, programs, shot, start } from "./lib.mjs";

const TWELVE = ["keys", "lines", "lines", "lines", "lines", "lines", "lines", "screen", "screen", "screen", "inline", "inline"];
const OUT = process.env.WALL_OUT ?? ".";
lock();
const app = await start(3);
const result = { load: load(), passes: 0, took: [], noFrame: 0, seen: {}, problems: [] };
const bad = (what) => { result.problems.push(what); out("PROBLEM", what); };
const say = (k, v) => { result.seen[k] = v; out(k, JSON.stringify(v)); };
try {
  const { workspaces: W } = app;
  const tiles = {};
  for (const [i, ws] of W.entries()) tiles[ws] = await app.open(ws, i === 0 ? TWELVE : ["lines", "screen", "inline"], `${"abc"[i]}`);
  const name = (ws, i) => `chat ${"abc"[W.indexOf(ws)]}${i + 1}.`;
  const facts = () => app.wall("facts");
  const fact = async (id) => (await facts()).tiles.find((t) => t.id === id);
  const ptys = (f) => JSON.stringify(f.tiles.map((t) => [t.id, t.pty]).sort());
  const sizes = () => Object.fromEntries(Object.entries(app.told()).map(([k, t]) => [k, t.sizes]));
  const f0 = await facts();
  const pids = JSON.stringify(programs(app.pid));
  const ids = ptys(f0);
  say("opened", { terminals: f0.tiles.length, programs: JSON.parse(pids).length });
  let last = sizes();
  /** One change, then what it did. `may`: the programs that may hear of it, once each. */
  const pass = async (what, run, may = [], gpu = 1) => {
    const took = await run();
    await nap(500);
    result.passes += 1;
    if (took.drawn) result.took.push(took.twoFrames);
    else { result.noFrame += 1; toFront(app.pid); await nap(500); }
    const now = sizes();
    for (const k of Object.keys(now)) if (now[k] - last[k] > (may.includes(k) ? 1 : 0)) bad(`${what}: ${k} was told ${now[k] - last[k]} sizes`);
    last = now;
    const f = await facts();
    if (JSON.stringify(programs(app.pid)) !== pids) bad(`${what}: the programs changed`);
    if (ptys(f) !== ids) bad(`${what}: the terminals changed`);
    if (f.gl.live > gpu) bad(`${what}: ${f.gl.live} terminals on the GPU`);
    return f;
  };
  // Twenty rounds of three: one opened, another from the side, back, the next project.
  await pass("to the Wall", () => app.wall("wall", { ws: W[0] }));
  shot(app.pid, `${OUT}/wall.png`);
  for (let i = 0; i < 20; i += 1) {
    const ws = W[i % 3];
    const own = tiles[ws];
    const [a, b] = [i % own.length, (i + 1) % own.length];
    const key = (n) => `${"abc"[W.indexOf(ws)]}${n + 1}`;
    if (i > 0) await pass(`${i} project`, () => app.wall("wall", { ws }));
    for (const n of [a, b]) {
      const f = await pass(`${i} open ${key(n)}`, () => app.wall("press", { name: name(ws, n) }), [key(n)]);
      if (f.open[0] !== own[n]) bad(`${i}: ${key(n)} isn't open`);
      if (f.focusedTile !== own[n]) bad(`${i}: the keyboard is on ${f.focusedTile}, not ${key(n)}`);
      if (f.tiles.filter((t) => t.onScreen).length !== 1) bad(`${i}: not one terminal on screen`);
    }
    if (i === 0) shot(app.pid, `${OUT}/open.png`);
    if (i % 2 === 0) {
      const f = await pass(`${i} back`, () => app.wall("back"));
      if (f.focusedTag !== "BUTTON") bad(`${i}: the keyboard went to ${f.focusedTag}`);
    }
  }
  // Reading half way up, a selection, another chat, the project next door.
  const [A, B] = W;
  const id = tiles[A][1];
  await app.wall("wall", { ws: A });
  await nap(500);
  if ((await facts()).open.length) await app.wall("back");
  await nap(300);
  await app.wall("press", { name: name(A, 1) });
  await nap(700);
  await app.wall("scroll", { tile: id, line: 40 });
  await app.wall("select", { tile: id, column: 0, row: 45, length: 30 });
  await nap(300);
  const top = async () => (await app.wall("viewport", { tile: id }))[0];
  const was = { ...(await fact(id)), top: await top() };
  await app.wall("press", { name: name(A, 2) }); await nap(500);
  await app.wall("wall", { ws: B }); await nap(500);
  await app.wall("wall", { ws: A }); await nap(500);
  await app.wall("press", { name: name(A, 1) }); await nap(700);
  const is = await fact(id);
  const kept = { place: (await top()) === was.top, selection: is.selection === was.selection && is.selection.length > 0 };
  say("reading place and selection kept", kept);
  if (!kept.place || !kept.selection) bad("the reading place or the selection moved");
  await app.wall("select", { tile: id, length: 0 });
  // A full-screen program is whole after all this.
  await app.wall("press", { name: name(A, 7) }); await nap(1200);
  const rows = await app.wall("viewport", { tile: tiles[A][7] });
  const s = await fact(tiles[A][7]);
  if (!(rows.length === s.rows && rows.every((r) => r.length === s.cols && r.startsWith("#") && r.endsWith("#")))) bad("the full-screen program isn't whole");
  // Side by side: one, two, three, four, and back to one; a line program, a
  // full-screen one and one that draws in place among them.
  await app.call("app.resize", { width: 1600, height: 1000 }); await nap(1200);
  if ((await facts()).open[0] !== tiles[A][7]) bad("the wide window changed what is open");
  last = sizes();
  const four = [7, 1, 8, 10];
  const keys = four.map((n) => `a${n + 1}`);
  for (let k = 1; k < 4; k += 1) {
    const f = await pass(`beside ${keys[k]}`, () => app.wall("beside", { name: name(A, four[k]) }), keys.slice(0, k + 1), k + 1);
    if (f.open.length !== k + 1) bad(`${k + 1} side by side: ${f.open.length} in front`);
    if (f.focusedTile !== tiles[A][four[k]]) bad(`beside ${keys[k]}: the keyboard isn't in it`);
    if (k === 3) say("four", { gpu: f.gl.live, grids: four.map((n) => { const t = f.tiles.find((x) => x.id === tiles[A][n]); return `${t.cols}x${t.rows}`; }) });
  }
  shot(app.pid, `${OUT}/four.png`);
  // Too narrow for two: the one with the keyboard, alone.
  await app.call("app.resize", { width: 1000, height: 820 }); await nap(1500);
  const small = await facts();
  if (small.open.length !== 1 || small.open[0] !== tiles[A][10]) bad(`narrow: ${small.open.length} in front`);
  const under = Object.entries(app.told()).filter(([k, t]) => keys.includes(k) && parseInt(t.last) < 58);
  if (under.length) bad(`under 58 columns: ${JSON.stringify(under)}`);
  shot(app.pid, `${OUT}/narrow.png`);
  // The least a window can be: the list goes, the chat keeps its columns.
  await app.call("app.resize", { width: 900, height: 700 }); await nap(1500);
  if (parseInt(app.told()[keys[3]].last) < 58) bad(`the least window: ${app.told()[keys[3]].last}`);
  shot(app.pid, `${OUT}/least.png`);
  await app.call("app.resize", { width: 1600, height: 1000 }); await nap(1500);
  if ((await facts()).open.length !== 4) bad("wide again: not four");
  last = sizes();
  for (const n of [1, 8, 10]) await pass(`back a${n + 1}`, () => app.wall("back", { tile: tiles[A][n] }), keys, 4);
  if ((await facts()).open.join() !== tiles[A][7]) bad("the first one isn't alone again");
  await app.call("app.resize", { width: 1280, height: 820 }); await nap(1200);
  // Six widths, one after the other: only the chat in front hears.
  last = sizes();
  for (const width of [1240, 1200, 1160, 1120, 1080, 1280]) { await app.call("app.resize", { width, height: 820 }); await nap(60); }
  await nap(900);
  const now = sizes();
  const heard = Object.fromEntries(Object.keys(now).map((k) => [k, now[k] - last[k]]).filter(([, n]) => n));
  say("told by six window widths", heard);
  if (Object.keys(heard).some((k) => k !== "a8")) bad("a chat not in front heard of the window");
  // A chat born on the Wall has the size it is shown at from the start.
  const [born] = await app.wall("spawn", { ws: A, names: ["chat new."], shown: true });
  await nap(2500);
  const n = await fact(born);
  const beside = await fact(tiles[A][7]);
  say("born on the Wall", { grid: `${n.cols}x${n.rows}`, inFront: (await facts()).open[0] === born, changes: n.resizes });
  if (n.cols !== beside.cols || n.rows !== beside.rows) bad(`born ${n.cols}x${n.rows}, the others ${beside.cols}x${beside.rows}`);
  await app.wall("terminals", { ws: A }); await nap(1200);
  shot(app.pid, `${OUT}/terminals.png`);
  const lines = await app.call("ui.perf", { action: "lines", expected: 1 });
  say("line runs", lines.runs.length);
  for (const r of lines.runs) if (r.missing || r.outOfOrder || r.first !== 1) bad(`lines of ${r.run}: ${JSON.stringify(r)}`);
} catch (e) {
  bad(String(e.stack ?? e));
} finally {
  const { left } = await app.quit();
  if (left.length) bad(`left after quit: ${left}`);
  const t = result.took.sort((a, b) => a - b);
  result.took = { median: t[t.length >> 1], max: t.at(-1) };
  writeFileSync(`${OUT}/survive.json`, JSON.stringify(result, null, 1));
  out(JSON.stringify({ passes: result.passes, noFrame: result.noFrame, took: result.took, load: load(), problems: result.problems.length }));
}
process.exit(result.problems.length ? 1 : 0);
