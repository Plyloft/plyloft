// 1.177.0 Compare: the tile-keyed paste. Run with:
//
//     node --experimental-strip-types src/lib/pasteIntoTile.test.ts
import assert from "node:assert/strict";
import { pasteIntoTile, type PasteTileDeps } from "./pasteIntoTile.ts";
import type { TileScreenNow } from "./tileScreen.ts";

const dec = (b: Uint8Array) => new TextDecoder().decode(b);
const ESC = "\x1b";
/** Codex's screen with that in its box. */
const box = (...input: string[]) => ["─ Worked for 3s • 11:22", "", ...input, "", "  gpt-6 high · ~/repo", "  ? for shortcuts"].join("\n");
/** The same once a paste was written: its text in the box. */
const boxAfter = (writes: string[]) => box(writes.length === 0 ? "›" : `› ${writes[0].slice(6, -6)}`);

function rig(opts: { failAt?: number; screen?: Partial<TileScreenNow> | null } = {}) {
  let t = 0;
  const writes: string[] = [];
  let calls = 0;
  const deps: PasteTileDeps = {
    write: async (b) => {
      calls += 1;
      if (opts.failAt === calls) throw new Error("pty gone");
      writes.push(dec(b));
    },
    screen: () =>
      opts.screen === null
        ? null
        : { tail: "", blockTail: boxAfter(writes), lastInputAt: 0, promptIdle: true, draft: false, working: false, decision: false, overlay: false, lastOutputAt: 0, holds: () => null, ...opts.screen },
    now: () => t,
    sleep: async (ms) => {
      t += ms;
    },
  };
  return { writes, deps };
}
const base = { guard: () => null as string | null };

// Mac, Claude, Send: the bracketed paste and its Enter in one write.
{
  const r = rig();
  const res = await pasteIntoTile("plan", { ...base, vendor: "claude", windows: false, submit: true }, r.deps);
  assert.deepEqual(res, { ok: true });
  assert.deepEqual(r.writes, [`${ESC}[200~plan${ESC}[201~\r`]);
}
// Mac, Codex, Send: the same.
{
  const r = rig();
  await pasteIntoTile("plan", { ...base, vendor: "codex", windows: false, submit: true }, r.deps);
  assert.deepEqual(r.writes, [`${ESC}[200~plan${ESC}[201~\r`]);
}
// A leading ! or / gets the composer guard's space.
{
  const r = rig();
  await pasteIntoTile("/clear", { ...base, vendor: "claude", windows: false, submit: true }, r.deps);
  assert.deepEqual(r.writes, [`${ESC}[200~ /clear${ESC}[201~\r`]);
}
// Put it in its box never submits (Mac and Windows, both vendors).
for (const [vendor, windows] of [["claude", false], ["codex", false], ["claude", true], ["codex", true]] as const) {
  const r = rig();
  const res = await pasteIntoTile("a\nb", { ...base, vendor, windows, submit: false }, r.deps);
  assert.equal(res.ok, true);
  assert.equal(r.writes.length, 1);
  assert.ok(!r.writes[0].includes("\r"), `${vendor} windows=${windows}`);
  assert.ok(r.writes[0].startsWith(`${ESC}[200~`) && r.writes[0].endsWith(`${ESC}[201~`));
}
// Windows Codex Put: plain keys (arrows and curly quotes spelled in ASCII).
{
  const r = rig();
  await pasteIntoTile("a → “b”", { ...base, vendor: "codex", windows: true, submit: false }, r.deps);
  assert.deepEqual(r.writes, [`${ESC}[200~a -> "b"${ESC}[201~`]);
}
// Windows Codex Send: the paste first, the Enter as its own write after it settled.
{
  const r = rig();
  const res = await pasteIntoTile("plan →", { ...base, vendor: "codex", windows: true, submit: true }, r.deps);
  assert.deepEqual(res, { ok: true });
  assert.deepEqual(r.writes, [`${ESC}[200~plan ->${ESC}[201~`, "\r"]);
}
// Windows Claude Send: one write with the Enter, as on the Mac.
{
  const r = rig();
  await pasteIntoTile("plan", { ...base, vendor: "claude", windows: true, submit: true }, r.deps);
  assert.deepEqual(r.writes, [`${ESC}[200~plan${ESC}[201~\r`]);
}
// A guard that refuses writes nothing and says why.
{
  const r = rig();
  const res = await pasteIntoTile("plan", { vendor: "claude", windows: false, submit: true, guard: () => "Claude is working." }, r.deps);
  assert.deepEqual(res, { ok: false, written: false, words: "Claude is working." });
  assert.deepEqual(r.writes, []);
}
// The guard is read synchronously, right before the write: a state that
// flips between the press and the write stops it.
{
  let ready = true;
  const r = rig();
  const promise = pasteIntoTile("plan", { vendor: "claude", windows: false, submit: true, guard: () => (ready ? null : "flipped") }, r.deps);
  ready = false; // flips after the call began; the guard already ran for this call
  const res = await promise;
  assert.equal(res.ok, true);
  const r2 = rig();
  const res2 = await pasteIntoTile("plan", { vendor: "claude", windows: false, submit: true, guard: () => (ready ? null : "flipped") }, r2.deps);
  assert.equal(res2.ok, false);
  assert.deepEqual(r2.writes, []);
}
// A failed first write: nothing reached the tile, and it says so.
{
  const r = rig({ failAt: 1 });
  const res = await pasteIntoTile("plan", { ...base, vendor: "codex", windows: false, submit: true }, r.deps);
  assert.deepEqual(res, { ok: false, written: false, failed: true, words: "That didn't reach Codex. Nothing was sent." });
}
// A failed Enter after a Windows Codex paste: it is in the box; it says what is true.
{
  const r = rig({ failAt: 2 });
  const res = await pasteIntoTile("plan", { ...base, vendor: "codex", windows: true, submit: true }, r.deps);
  assert.equal(res.ok, false);
  assert.equal(res.ok === false && res.written, true);
  assert.equal(res.ok === false && res.words, "It reached Codex's box, but Plyloft couldn't send it. Press Enter in its tile.");
}
// Codex's transcript search open: nothing typed, and the existing words.
{
  const r = rig({ screen: { overlay: true } });
  const res = await pasteIntoTile("plan", { ...base, vendor: "codex", windows: true, submit: true }, r.deps);
  assert.equal(res.ok, false);
  assert.deepEqual(r.writes, []);
  assert.match(res.ok === false ? res.words : "", /transcript search/);
}
// The error never carries the text.
{
  const r = rig({ failAt: 1 });
  const res = await pasteIntoTile("SECRET-ANSWER", { ...base, vendor: "claude", windows: false, submit: false }, r.deps);
  assert.ok(!JSON.stringify(res).includes("SECRET"));
}
// 1.177.0 review M3: Windows Codex Send — no Enter if the member typed into
// the tile since the paste began, or the pass is no longer wanted.
{
  let t = 0;
  let typedAt = 0;
  const writes: string[] = [];
  const deps: PasteTileDeps = {
    write: async (b) => {
      writes.push(dec(b));
    },
    screen: () => ({ tail: "", blockTail: boxAfter(writes), promptIdle: true, draft: false, working: false, decision: false, overlay: false, lastOutputAt: t, lastInputAt: typedAt, holds: () => null }),
    now: () => t,
    sleep: async (ms) => {
      t += ms;
      if (t > 300) typedAt = t; // the member types during the settle
    },
  };
  const res = await pasteIntoTile("plan", { ...base, vendor: "codex", windows: true, submit: true }, deps);
  assert.equal(res.ok, false);
  assert.equal(res.ok === false && res.written, true);
  assert.equal(res.ok === false && res.words, "It reached Codex's box, but Plyloft couldn't send it. Press Enter in its tile.");
  assert.deepEqual(writes, [`${ESC}[200~plan${ESC}[201~`], "only the paste; no Enter");
}
{
  let wanted = true;
  const r = rig();
  const wrapped = { ...r.deps, sleep: async (ms: number) => { await r.deps.sleep(ms); wanted = false; } };
  const res = await pasteIntoTile("plan", { ...base, vendor: "codex", windows: true, submit: true, stillWanted: () => wanted }, wrapped);
  assert.equal(res.ok, false);
  assert.deepEqual(r.writes, [`${ESC}[200~plan${ESC}[201~`]);
}
// Not typed since: the Enter goes (the earlier Send test covers it) — and an
// input stamp from before the paste is not "typed since".
{
  const r = rig({ screen: { lastInputAt: -5 } });
  const res = await pasteIntoTile("plan", { ...base, vendor: "codex", windows: true, submit: true }, r.deps);
  assert.equal(res.ok, true);
}
// 1.184.2: a question that came after the paste gets no Enter (Windows' Codex).
{
  const r = rig();
  const asking = { ...r.deps, screen: () => { const s = r.deps.screen()!; return r.writes.length > 0 ? { ...s, decision: true } : s; } };
  const res = await pasteIntoTile("plan", { ...base, vendor: "codex", windows: true, submit: true }, asking);
  assert.equal(res.ok === false && res.written, true);
  assert.deepEqual(r.writes, [`${ESC}[200~plan${ESC}[201~`]);
}
// Codex drew the text a little before the write was answered: its Enter goes
// after the quiet, not after the 30 s limit. A drawing of something else, or of
// the text's first words alone, isn't that; a question or the member's typing
// still keeps the Enter back.
{
  const TEXT = "Look at the plan above and say what is missing in it.";
  const all = box(`› ${TEXT}`);
  const run = async (screenAt: (t: number) => Partial<TileScreenNow>) => {
    let t = 0;
    let enterAt: number | null = null;
    const res = await pasteIntoTile(TEXT, { ...base, vendor: "codex", windows: true, submit: true }, {
      write: async (b) => {
        if (dec(b) === "\r") enterAt ??= t;
        else t = 100;
      },
      screen: () => {
        const s = { blockTail: box("›"), lastOutputAt: 95, ...screenAt(t) };
        return { tail: s.blockTail, lastInputAt: -5, promptIdle: true, draft: false, working: false, decision: false, overlay: false, holds: () => enterAt === null && s.blockTail === all, ...s };
      },
      now: () => t,
      sleep: async (ms) => {
        t += ms;
      },
    });
    return { ok: res.ok, enterAt: enterAt as number | null };
  };
  assert.deepEqual(await run(() => ({ blockTail: all })), { ok: true, enterAt: 600 });
  for (const first of [box("›"), box("› Look at the plan above and say")]) {
    const late = await run((t) => (t >= 1_500 ? { blockTail: all, lastOutputAt: 1_500 } : { blockTail: first }));
    assert.deepEqual(late, { ok: true, enterAt: 2_000 }, first);
  }
  // A block with one character more is our own early Enter, or theirs; and a
  // box that never shows the text gets no Enter: it says so, and types once.
  const MUCH = "word ".repeat(300).trim();
  for (const [drawn, words] of [[`› [Pasted Content ${MUCH.length} chars]`, null], [`› [Pasted Content ${MUCH.length + 1} chars]`, "unsent"], ["› Ask Codex to do anything", "unsent"], ["a screen nobody knows", "unsent"]] as const) {
    const r = rig({ screen: { blockTail: box(drawn), lastInputAt: -5 } });
    const res = await pasteIntoTile(MUCH, { ...base, vendor: "codex", windows: true, submit: true }, r.deps);
    assert.equal(res.ok, words === null, drawn);
    assert.equal(r.writes.length, words === null ? 2 : 1, drawn);
    if (!res.ok) assert.equal(res.words, "It is in Codex's message box, unsent. Press Enter in the session to send it.");
  }
  // The space Plyloft puts before a / or ! is counted too.
  for (const sign of ["/", "!"]) {
    const r = rig({ screen: { blockTail: box(`› [Pasted Content ${MUCH.length + 2} chars]`), lastInputAt: -5 } });
    assert.equal((await pasteIntoTile(sign + MUCH, { ...base, vendor: "codex", windows: true, submit: true }, r.deps)).ok, true, sign);
  }
  // One look at a frame half drawn doesn't end the wait; a question does.
  assert.deepEqual(await run((t) => ({ blockTail: t >= 900 ? all : box("›"), decision: t === 700 })), { ok: true, enterAt: 900 });
  // At 35 columns the text is on many rows.
  {
    const rows = TEXT.match(/.{1,20}(?: |$)/g)!.map((r, i) => (i === 0 ? `› ${r}` : `  ${r}`));
    const r = rig({ screen: { blockTail: box(...rows), lastInputAt: -5 } });
    assert.equal((await pasteIntoTile(TEXT, { ...base, vendor: "codex", windows: true, submit: true }, r.deps)).ok, true);
  }
  assert.deepEqual(await run(() => ({ blockTail: all, decision: true })), { ok: false, enterAt: null });
  assert.deepEqual(await run((t) => ({ blockTail: all, lastInputAt: t >= 300 ? 300 : -5 })), { ok: false, enterAt: null });
  assert.deepEqual(await run((t) => ({ blockTail: all, overlay: t >= 300 })), { ok: false, enterAt: null });
}
console.log("pasteIntoTile ok");
