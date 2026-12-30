import { tileScreenBlock } from "../ipc";
import { PERSON_READ_MAX_MS, submitsSeparately, TEAM_READ_MAX_MS } from "../lib/builderInject";
import { compareTileAnswer } from "../lib/compareIpc";
import { deliveryGate } from "../lib/compareView";
import { gateReason, type Reason } from "../lib/heldReason";
import { notReachedWords, targetAsksWords, targetEndedWords, targetUnknownWords, type CompareVendor } from "../lib/compareWords";
import { connectRefused, connectWake, connectWakeEnter, WAKE_SENTENCE } from "../lib/connectWaking";
import { pageWait } from "../lib/connectTick";
import { draftKnown } from "../lib/continueOn";
import { pasteIntoTile } from "../lib/pasteIntoTile";
import { isWindows } from "../lib/platform";
import { drawnAll, HeldBack, PTY_BUSY, PTY_MOVED, writeWhenDrawn } from "../lib/ptyDrawn";
import { ptyWriteOwn } from "../lib/ptyOwnWrite";
import { settleTile, tileScreenNow } from "../lib/tileScreen";
import { factsOfTile } from "./compareActions";
import { tileSwitching } from "./continueOnActions";
import { useTiles } from "./tileStore";

// Connect's two ways into a chat's box: the message of its role, on the
// person's press, and the wake they allowed. Both pass every guard of
// Compare's Send. Anything not known refuses.

type Free = { ok: true; vendor: CompareVendor; /** Right before the write, in the same tick. */ guard: () => string | null; /** Of its last refusal. */ why: () => Reason } | { ok: false; words: string };

const lastRefusals = new Map<string, Reason>();
/** Kept for the log of a team that stands still. Told when it changes. */
function refusedAs(pty: string, why: Reason): void {
  const ws = useTiles.getState().getTileByPtyId(pty)?.workspaceId;
  if (!ws || lastRefusals.get(pty) === why) return;
  lastRefusals.set(pty, why);
  void connectRefused(ws, pty, why).catch(() => {});
}

/** Whether the chat in this terminal waits at an empty prompt with nothing
 *  asked, nothing typed and nothing running. */
export async function promptFree(pty: string, still: () => string | null, quiet = false): Promise<Free> {
  let why: Reason = "unknown";
  const free = await seeFree(pty, still, quiet, (r) => (why = r));
  if (free.ok) return { ...free, why: () => why };
  if (!still()) refusedAs(pty, why);
  return free;
}

async function seeFree(pty: string, still: () => string | null, quiet: boolean, because: (why: Reason) => void): Promise<Exclude<Free, { ok: true }> | Omit<Extract<Free, { ok: true }>, "why">> {
  const tile = useTiles.getState().getTileByPtyId(pty);
  if (!tile || (tile.kind !== "claude" && tile.kind !== "codex")) return { ok: false, words: "This chat is no longer open." };
  const vendor = tile.kind;
  because("ended");
  if (tile.status !== "running" || tile.pendingClose) return { ok: false, words: targetEndedWords(vendor) };
  const readAt = Date.now();
  try {
    // Which conversation it is in and whether a turn is open, by the CLI's
    // own file. The answer's text isn't looked at.
    const answer = await compareTileAnswer(pty, quiet);
    because("notDrawn");
    if (!(await drawnAll(pty, pageWait))) return { ok: false, words: targetUnknownWords(vendor) };
    // What the tile keeps may be of a screen from before (`settleTile`).
    await settleTile(tile.id);
    const screen = tileScreenNow(tile.id);
    if (!screen) return { ok: false, words: targetUnknownWords(vendor) };
    because("asks");
    if ((await tileScreenBlock(screen.blockTail)) !== null) return { ok: false, words: targetAsksWords(vendor) };
    const guard = () => {
      const stopped = still();
      if (stopped) return stopped;
      const now = useTiles.getState().getTileByPtyId(pty);
      const live = tileScreenNow(tile.id);
      because(live && live.lastInputAt > readAt ? "justTyped" : "notOpen");
      if (!now || now.id !== tile.id || now.pendingClose || tileSwitching(now.id) || !live || live.lastInputAt > readAt ||
        now.newConversation || now.connectResumePty === pty) return targetUnknownWords(vendor);
      const facts = factsOfTile(now, live);
      const refused = deliveryGate(vendor, facts, answer, "send");
      if (refused) because(gateReason(vendor, refused, facts, answer, live));
      return refused;
    };
    const words = guard();
    return words ? { ok: false, words } : { ok: true, vendor, guard };
  } catch {
    return { ok: false, words: targetUnknownWords(vendor) };
  }
}

async function typeOwn(pty: string, text: string, still: () => string | null, quiet: boolean): Promise<Typed> {
  const free = await promptFree(pty, still, quiet);
  if (!free.ok) return { sent: false, left: false, words: free.words };
  const id = useTiles.getState().getTileByPtyId(pty)?.id;
  if (!id) return { sent: false, left: false, words: notReachedWords(free.vendor) };
  const sent = await pasteIntoTile(text, { vendor: free.vendor, windows: isWindows(), submit: true, guard: free.guard, stillWanted: () => still() === null, ended: () => still() !== null, readMaxMs: quiet ? TEAM_READ_MAX_MS : PERSON_READ_MAX_MS, patient: quiet }, {
    write: (bytes, refuse) => ptyWriteOwn(pty, bytes, refuse, pageWait),
    screen: () => tileScreenNow(id),
    now: () => Date.now(),
    sleep: pageWait,
  });
  if (!sent.ok && sent.written) notShown(pty, id, text);
  return sent.ok ? { sent: true } : { sent: false, left: sent.written, words: sent.words };
}

/** One of Plyloft's own messages, typed and sent. Null, or why it wasn't. */
export async function sendRoleMessage(pty: string, text: string, still: () => string | null): Promise<string | null> {
  const typed = await typeOwn(pty, text, still, false);
  return typed.sent ? null : typed.words;
}

/** `left`: all or part of it is in the box, not sent. */
export type Typed = { sent: true } | { sent: false; left: boolean; words: string };
/** The box draws what it got within this, and an Enter not taken shows. */
const DRAWN_MS = 1500;
const LEFT_MS = 6000;

/** The same for a team's run, which goes on by itself: afterwards it looks
 *  whether the message really left the box. */
export async function sendRunMessage(pty: string, text: string, still: () => string | null): Promise<Typed> {
  const typed = await typeOwn(pty, text, still, true);
  if (!typed.sent) return typed;
  const at = Date.now();
  for (;;) {
    const tile = useTiles.getState().getTileByPtyId(pty);
    const screen = tile && tileScreenNow(tile.id);
    const gone = Date.now() - at;
    // The person's own typing says nothing of ours.
    if (!screen || tile.status !== "running" || screen.working === true || screen.decision === true || screen.lastInputAt > at) return typed;
    if (gone >= DRAWN_MS && screen.draft === false) return typed;
    if (gone >= LEFT_MS) return screen.draft === true ? { sent: false, left: true, words: UNSENT } : typed;
    await pageWait(250);
  }
}

/** The backend takes a wake's Enter for 60 s after its sentence
 *  (`waking.rs`, `HALF`), and the other chats wait for this one. */
const WAKE_READ_MAX_MS = 50_000;

/** The wake the person allowed. The backend writes its own sentence. Null, or
 *  why the chat wasn't woken. */
export async function wakeChat(ws: string, item: string, to: string, pty: string, still: () => string | null): Promise<string | null> {
  const free = await promptFree(pty, still, true);
  if (!free.ok) return free.words;
  let refused: string | null = null;
  // Never on a screen that isn't up to date: `refuse` looks once it is.
  const go = async (send: typeof connectWake, refuse: () => string | null) => {
    try {
      await writeWhenDrawn(pty, refuse, (drawn) => send(ws, item, to, drawn), pageWait);
    } catch (e) {
      refused = typeof e === "string" ? e : e instanceof HeldBack ? e.message : "Plyloft couldn’t reach it.";
      if (!still()) refusedAs(pty, refused === PTY_MOVED ? "moved" : refused === PTY_BUSY ? "typedUnseen" : e instanceof HeldBack ? free.why() : "backend");
      throw e;
    }
  };
  if (!submitsSeparately(free.vendor, isWindows())) {
    return go(connectWake, free.guard).then(() => null, () => refused);
  }
  // Codex on Windows reads a paste as keys, and an Enter with it as part of
  // them: the sentence first, then its Enter once the box shows it. Only then.
  const id = useTiles.getState().getTileByPtyId(pty)?.id;
  if (!id) return notReachedWords(free.vendor);
  let typed = false;
  const sent = await pasteIntoTile(WAKE_SENTENCE, {
    vendor: free.vendor, windows: true, submit: true, guard: free.guard,
    stillWanted: () => still() === null && tileScreenNow(id)?.holds(WAKE_SENTENCE) === true,
    ended: () => still() !== null, readMaxMs: WAKE_READ_MAX_MS, patient: true,
  }, {
    write: async (_, refuse) => {
      await go(typed ? connectWakeEnter : connectWake, refuse);
      typed = true;
    },
    screen: () => tileScreenNow(id),
    now: () => Date.now(),
    sleep: pageWait,
  });
  if (sent.ok) return null;
  if (typed) notShown(pty, id, WAKE_SENTENCE);
  return typed ? UNSENT : (refused ?? sent.words);
}

export const UNSENT = "Plyloft’s sentence is in its box, not sent.";
/** Written, and never seen in the box: by terminal, since when. */
const unseen = new Map<string, number>();
const inBox = (screen: { draft: boolean | null; holds: (text: string) => boolean | null }, text: string) => screen.draft === true || screen.holds(text) === true;
function notShown(pty: string, id: string, text: string): void {
  const screen = tileScreenNow(id);
  if (screen && inBox(screen, text)) unseen.delete(pty);
  else unseen.set(pty, Date.now());
}
/** Whether it may still be there: until that box is seen empty, or the chat
 *  ends. An empty box says that it was taken away only once it was seen there:
 *  a Codex that is slow to read it may still draw it. */
export function stillUnsent(pty: string, text = WAKE_SENTENCE): boolean {
  const tile = useTiles.getState().getTileByPtyId(pty);
  if (!tile || tile.status !== "running") {
    unseen.delete(pty);
    return false;
  }
  const screen = tileScreenNow(tile.id);
  if (!screen) return true;
  const since = unseen.get(pty);
  if (since !== undefined && (inBox(screen, text) || screen.working === true || (tile.submittedAt ?? 0) > since)) unseen.delete(pty);
  return unseen.has(pty) || screen.draft !== false || screen.holds(text) === true;
}

/** Its conversation's own file says that no turn is open there, and its screen
 *  shows no work. A chat silent for long in the middle of a turn isn't that. */
export async function noTurnOpen(pty: string): Promise<boolean> {
  const answer = await compareTileAnswer(pty, true).catch(() => null);
  const tile = useTiles.getState().getTileByPtyId(pty);
  const over = answer?.conversation === "unstarted" || (answer?.conversation === "known" && answer.turn === "done");
  return !!tile && over && tileScreenNow(tile.id)?.working !== true;
}

/** The person's text waits in that box and nothing runs: only they can go on.
 *  Claude's own grey suggestion is no text of theirs. */
export function textInBox(pty: string): boolean {
  const tile = useTiles.getState().getTileByPtyId(pty);
  const screen = tile && tileScreenNow(tile.id);
  if (!tile || !screen || tile.status !== "running" || screen.working === true || screen.draft === false) return false;
  return draftKnown(tile.inputDraft, screen, !!tile.question || !!tile.menuInView);
}
