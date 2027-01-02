// A message from a Claude or Codex chat of the Wall (card 3.1): one press, one message,
// by terminal and not by what is drawn. It is written through the guards of
// every message of Plyloft's, and its text stays in the chat's box until the
// conversation has it.
import { pageWait } from "../lib/connectTick";
import { isWindows } from "../lib/platform";
import { ptyWriteOwn } from "../lib/ptyOwnWrite";
import { tileScreenNow } from "../lib/tileScreen";
import { filesGone, wallChatMark, wallChatSince, type ChatMark } from "../lib/wallIpc";
import { codexMessage } from "../lib/wallChatFiles";
import { goneWords, isCommand, messageOf, type BoxFile } from "../lib/wallBoxWords";
import {
  beforePath, CHAT_AI, CHAT_CANCELLED, CHAT_COMMAND, CHAT_HELD, CHAT_UNSURE, chatSays, hasMessage, WAIT_MS, waitsBy, withoutSent, type ChatAi, type Said,
} from "../lib/wallChat";
import { sendChatMessage, stillUnsent } from "./connectSend";
import { useTiles } from "./tileStore";
import { backInBox, enterAgain } from "./wallBox";
import { chatInFront, chatViewOf, forgetChatView, setChatView, useWallChatView, type Going } from "./wallChatView";
import { keepClosed } from "./wallDrafts";

const AGAIN_MS = 300;
const LOOK_MS = 150;
/** Claude draws what it got within this. */
const DRAWN_MS = 1500;
/** The Enter Claude dropped is pressed again only this soon after the write. */
const ENTER_MS = 5000;
const UNSURE_MS = 15_000;
/** Nothing is expected soon: the file is read again only this often. */
const LEFT_MS = 750;
const SLOW_MS = 2_000;
/** Gone from Claude's box this long and not in the conversation: the person
 *  took it out. */
const CLEARED_MS = 6000;

const aiOf = (pty: string): ChatAi => (useTiles.getState().getTileByPtyId(pty)?.kind === "codex" ? "codex" : "claude");

/** `stopped`: Stop was pressed since. `again`: the person wants it sent again.
 *  `writing`: some of it may be in the terminal already. */
type Press = { off: "cancelled" | "held" | null; stopped: boolean; again: boolean; writing: boolean };
const presses = new Map<string, Press>();
/** Nothing of it went yet. */
const notYet = (going: Going, press: Press | undefined) => (going === "sending" || going === "waiting") && !press?.writing;
/** It waits no more. `held`: the person took its terminal. Leaving the page
 *  isn't that: it goes on by itself. */
export function cancelSend(tileId: string, off: "cancelled" | "held"): void {
  const press = presses.get(tileId);
  if (press) press.off ??= off;
}

const viewNow = (tileId: string) => chatViewOf(useWallChatView.getState(), tileId);
const say = (tileId: string, going: Going, says: string | null = null) => setChatView(tileId, { going, says });
/** It didn't get there, or that can't be told: also said away from the chat.
 *  `seen`: the AI was only at work, and the person still has the chat in front:
 *  its box says so, and nothing calls them until they leave it. */
function missed(tileId: string, going: Going, says: string, unsure = false, seen = false): void {
  // Of a chat that closed the text is somewhere else by now.
  if (placeOf(tileId)) setChatView(tileId, { going, says, missed: { since: Date.now(), unsure, seen } });
}

type Tiles = ReturnType<typeof useTiles.getState>["byWorkspace"];
const placeOf = (tileId: string, all: Tiles = useTiles.getState().byWorkspace) => {
  for (const [ws, its] of Object.entries(all)) {
    const at = its?.tiles.findIndex((t) => t.id === tileId) ?? -1;
    if (at >= 0) return { ws, at, tile: its!.tiles[at] };
  }
  return null;
};

let watching = false;
/** A chat's text isn't lost with its tile: started again it is another tile in
 *  the same place, one closed with a message that didn't leave gives it back
 *  to "New chat", and any other waits for its conversation. Started with the first chat drawn. */
export function keepChatTexts(): void {
  if (watching) return;
  watching = true;
  useTiles.subscribe(({ byWorkspace: all }, { byWorkspace: before }) => {
    if (all === before) return;
    for (const [id, view] of Object.entries(useWallChatView.getState().byTile)) {
      if (placeOf(id, all)) continue;
      const was = placeOf(id, before);
      const { draft, files, going, talk } = view;
      if (was && (draft || files.length)) {
        const next = all[was.ws]?.tiles[was.at];
        const again = next && next.kind === was.tile.kind && all[was.ws]!.tiles.length === before[was.ws]!.tiles.length && !placeOf(next.id, before);
        if (again) setChatView(next.id, { draft, files, talk, carried: true, ...(view.missed ? { says: view.says, missed: view.missed } : {}) });
        else if (view.missed || going !== "no") {
          const sure = view.missed ? !view.missed.unsure : notYet(going, presses.get(id));
          void backInBox(was.ws, { id, tileId: id, who: CHAT_AI[was.tile.kind === "codex" ? "codex" : "claude"], text: draft, files }, sure ? "closed" : "endedSent");
        } else if (all[was.ws]) keepClosed(was.ws, was.tile, view);
      }
      forgetChatView(id);
    }
  });
}

/** Nobody can tell if it arrived, and the person sends it again: with every
 *  guard, unless it turns out to be there. */
export function sendAgain(tileId: string): void {
  const press = presses.get(tileId);
  if (press && viewNow(tileId).going === "unsure") press.again = true;
}

export async function sendFromChat(tileId: string, pty: string): Promise<void> {
  if (presses.has(tileId)) return;
  try {
    for (let again = true; again; ) {
      const { draft, files, reading } = viewNow(tileId);
      const { text, pictures } = aiOf(pty) === "codex" ? codexMessage(draft, files, isWindows()) : { text: messageOf(draft, files), pictures: [] };
      if ((text === "" && pictures.length === 0) || reading > 0) return;
      if (isCommand(draft)) return say(tileId, "no", CHAT_COMMAND);
      const press: Press = { off: null, stopped: false, again: false, writing: false };
      presses.set(tileId, press);
      say(tileId, "sending");
      const gone = files.length ? await filesGone(files.map((f) => f.path)).catch(() => []) : [];
      if (gone.length) return missed(tileId, "no", goneWords(files.filter((f) => gone.includes(f.path)).map((f) => f.name)));
      const wrote = await write(tileId, pty, text, pictures, press);
      if (typeof wrote === "string") {
        // Cancelled too: what is in its box is to clear first.
        if (wrote === chatSays(CHAT_AI[aiOf(pty)]).part) return missed(tileId, "no", wrote);
        if (press.off === "cancelled") return say(tileId, "no");
        return missed(tileId, "no", press.off === "held" ? CHAT_HELD : wrote, false, wrote === chatSays(CHAT_AI[aiOf(pty)]).working && chatInFront(tileId));
      }
      again = await untilThere(tileId, pty, { text, pictures, draft, files }, press, wrote);
    }
  } finally {
    const { going } = viewNow(tileId);
    const sure = notYet(going, presses.get(tileId));
    presses.delete(tileId);
    if (!placeOf(tileId)) forgetChatView(tileId);
    else if (going !== "no") missed(tileId, "no", sure ? CHAT_CANCELLED : CHAT_UNSURE, !sure);
  }
}

/** `left`: only some of its bytes went. `mark`: what is before it in the
 *  conversation's file. `typedAt`: the person's last key in the terminal.
 *  `at`: right before its last bytes went. */
type Wrote = { left: boolean; mark: ChatMark; typedAt: number; at: number };

/** Of the last message pressed: how long each try took and what held it. No
 *  text; read by the test bridge only. */
export const tries: { ms: number; why: string }[] = [];

/** A sentence: it didn't go, and why. */
async function write(tileId: string, pty: string, text: string, pictures: readonly string[], press: Press): Promise<Wrote | string> {
  const from = Date.now();
  const says = chatSays(CHAT_AI[aiOf(pty)]);
  const still = () => (press.off ? CHAT_CANCELLED : null);
  tries.length = 0;
  for (;;) {
    const triedAt = Date.now();
    // Without knowing where the file ends, nothing could say that it arrived.
    const mark = await wallChatMark(pty).catch(() => null);
    if (mark) {
      const typedAt = tileScreenNow(tileId)?.lastInputAt ?? 0;
      press.writing = true;
      const sent = await sendChatMessage(pty, text, still, pictures);
      press.writing = sent.sent || sent.left;
      tries.push({ ms: Date.now() - triedAt, why: sent.sent ? "sent" : sent.why });
      if (sent.sent) return { left: false, mark, typedAt, at: sent.at };
      if (sent.part) return says.part;
      if (sent.left) return { left: true, mark, typedAt, at: Date.now() };
      if (sent.why === "working" && !press.off) return says.working;
      if (!waitsBy(sent.why) && !press.off) return sent.words;
    }
    if (press.off) return CHAT_CANCELLED;
    if (!placeOf(tileId)) return says.ended;
    // A question came: its answer doesn't send this too.
    if (tileScreenNow(tileId)?.decision === true) return CHAT_HELD;
    if (Date.now() - from >= WAIT_MS) return says.notReady;
    say(tileId, "waiting");
    await pageWait(AGAIN_MS);
  }
}

/** Until the conversation has it. True: the person sends it again. */
async function untilThere(tileId: string, pty: string, { text, pictures, draft, files }: { text: string; pictures: readonly string[]; draft: string; files: readonly BoxFile[] }, press: Press, wrote: Wrote): Promise<boolean> {
  const from = Date.now();
  const ai = aiOf(pty);
  const says = chatSays(CHAT_AI[ai]);
  // Null: it couldn't be read, which is not "nothing was said".
  let said: Said[] | null = null;
  let read = 0;
  let lost = false;
  const shows = { tileId, text: beforePath(text) };
  let left = false;
  let clearedAt: number | null = null;
  // One more Enter at most, and none once Claude worked on it or was stopped.
  // Whether Codex loses an Enter isn't measured: it gets no other.
  let mayEnter = ai === "claude";
  const still = () => (press.stopped ? CHAT_CANCELLED : null);
  let sentAt = wrote.at;
  /** The chat works on it, or its conversation has it: its turn began. */
  const arrived = () => useTiles.getState().markSubmitted(pty, false, sentAt);
  /** From where the person had to send it, back to the chat. */
  const back = () => (left ? { wanted: "chat" as const } : {});
  const leftThere = () => {
    left = true;
    missed(tileId, "left", says.left);
    setChatView(tileId, { wanted: "terminal" });
  };
  if (wrote.left) leftThere();
  else say(tileId, "written");
  for (;; await pageWait(LOOK_MS)) {
    const every = left ? LEFT_MS : viewNow(tileId).going === "unsure" ? SLOW_MS : 0;
    if (press.again || Date.now() - read >= every) {
      lost = false;
      said = await wallChatSince(pty, wrote.mark).catch((e) => ((lost = e === "lost"), null));
      read = Date.now();
    }
    if (said && hasMessage(said, text, pictures)) {
      arrived();
      setChatView(tileId, { draft: withoutSent(viewNow(tileId).draft, draft), files: viewNow(tileId).files.filter((f) => !files.includes(f)), going: "no", says: null, ...back() });
      return false;
    }
    // Sent again only knowing that it isn't there.
    if (press.again && said) return true;
    press.again = false;
    // Another conversation now, as after /clear: nobody will ever tell. The
    // text is the person's again, and only their own Send writes it.
    if (lost && viewNow(tileId).going === "unsure") {
      missed(tileId, "no", CHAT_UNSURE, true);
      return false;
    }
    const tile = useTiles.getState().getTileByPtyId(pty);
    if (tile?.id !== tileId || tile.pendingClose || tile.status !== "running") {
      missed(tileId, "no", says.ended, true);
      return false;
    }
    const now = Date.now();
    const screen = tileScreenNow(tileId);
    // A half drawn screen reads as working too; once unsure, it may work on
    // something else, and only the file tells.
    if (screen?.working === true && screen.boxDrawn === true && viewNow(tileId).going === "written") arrived();
    if (screen?.working === true || press.stopped) mayEnter = false;
    if (left) {
      if (stillUnsent(pty, text)) clearedAt = null;
      else if (now - (clearedAt ??= now) >= CLEARED_MS) {
        // Something was sent from there: it may be this, with other words.
        if (!said || said.length > 0) {
          missed(tileId, "unsure", CHAT_UNSURE, true);
          setChatView(tileId, back());
          left = false;
          continue;
        }
        setChatView(tileId, { going: "no", says: null, ...back() });
        return false;
      }
      continue;
    }
    if (now - from < DRAWN_MS) continue;
    if (viewNow(tileId).going === "written" && screen?.draft === true && screen.boxDrawn === true && screen.working === false && screen.decision === false) {
      const enters = mayEnter && now - from < ENTER_MS;
      mayEnter = false;
      if (enters) sentAt = Date.now();
      if (!enters || !(await enterAgain(shows, pty, wrote.typedAt, still))) leftThere();
      continue;
    }
    if (now - from >= UNSURE_MS && viewNow(tileId).going !== "unsure") missed(tileId, "unsure", CHAT_UNSURE, true);
  }
}

/** One Esc is a stop, a second at rest opens Codex's earlier messages: its
 *  screen may still read as working for this long. */
const STOPS_MS = 2000;
const stops = new Map<string, number>();

/** Esc, only while a turn runs and nothing is asked: never an answer. */
export async function stopChat(tileId: string, pty: string): Promise<void> {
  const ai = aiOf(pty);
  const refuse = () => {
    const s = tileScreenNow(tileId);
    return s?.working === true && s.decision === false && s.boxDrawn === true && s.overlay !== true ? null : chatSays(CHAT_AI[ai]).notWorking;
  };
  if (ai === "codex") {
    if (Date.now() - (stops.get(pty) ?? 0) < STOPS_MS) return;
    if (!refuse()) stops.set(pty, Date.now());
  }
  const press = presses.get(tileId);
  if (press) press.stopped = true;
  try {
    await ptyWriteOwn(pty, new Uint8Array([27]), refuse);
  } catch {
    // What is said of a message that didn't leave stays.
    if (!viewNow(tileId).missed) setChatView(tileId, { says: refuse() ?? "Plyloft couldn’t stop it. Use the terminal." });
  }
}
