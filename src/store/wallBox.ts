/**
 * The Wall's box: what is written there, which AI its chats start with, and
 * the first messages on their way (`wall_box.rs`, `projects/<ws>/wall_box.json`).
 *
 * A message is bound to the chat that was opened for it, and goes in no other.
 * It goes in through Connect's own way (`sendRunMessage`), with every guard of
 * it: never over a question, a sign-in, a turn or text of the person's. Until
 * the conversation's own file shows the turn, it is kept, on the disk too; when
 * the chat can't have it, it comes back into the box and one sentence says why. Plyloft answers nothing
 * for the person.
 */
import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";
import { pasteClean } from "../lib/builderInject";
import { compareTileAnswer } from "../lib/compareIpc";
import { pageWait } from "../lib/connectTick";
import { newPtyId } from "../lib/earlyPtyEvents";
import { accountName, accountNamesShown, currentAccountId, MAIN_ACCOUNT_ID } from "../lib/claudeAccountNames";
import { ptyWriteOwn } from "../lib/ptyOwnWrite";
import { seenOf } from "../lib/teamRun";
import { tileScreenNow } from "../lib/tileScreen";
import type { NotSent } from "../lib/notSent";
import { codexMessage } from "../lib/wallChatFiles";
import { isWindows } from "../lib/platform";
import { joined, messageOf, type BoxFile, type BoxVendor, type Why } from "../lib/wallBoxWords";
import type { ClaudeAccountRow, ShellEnvInfo } from "../ipc";
import { sendRunMessage, stillUnsent } from "./connectSend";
import { openCodexTile } from "./openCodexTile";
import { tellNotSent } from "./notSent";
import { useTiles, type CliTileOpts, type Tile } from "./tileStore";
import { useWorkspaces } from "./workspaceStore";

/** `provider`, `account` and `model` as a team's `RunPick` has them. No
 *  account: the one new chats start on; no model: as it is set in that AI. */
export type BoxPick = { provider: BoxVendor; account?: string; model?: string };
/** `why`: what holds it. Null: on its way, with nothing to say. `back`: it
 *  won't go in by itself any more, and the box had other text by then. `has`:
 *  its chat has it too. */
export type Unsent = { id: string; tileId: string; who: string; text: string; files: readonly BoxFile[]; why: Why | null; back: boolean; has?: boolean; /** Since when it waits for the person. */ at?: number };
/** Written in a chat and not sent, by its conversation (`wallDrafts.ts`).
 *  `files`: how many went with it. `pressed`: it may have been sent. */
export type Draft = { kind: string; conversation: string; text: string; files: number; pressed: boolean };
export type Box = {
  loaded: boolean;
  text: string;
  files: readonly BoxFile[];
  pick: BoxPick | null;
  unsent: readonly Unsent[];
  /** Of the chats, each with its conversation. */
  drafts?: readonly Draft[];
  /** Why the text in the box is there, until it is changed. */
  said: { why: Why; who: string; has?: boolean; tileId?: string; at?: number } | null;
  /** The paths of files that went. */
  gone: readonly string[];
  /** What is written isn't on the disk. */
  notKept: boolean;
};
const EMPTY: Box = { loaded: false, text: "", files: [], pick: null, unsent: [], drafts: [], said: null, gone: [], notKept: false };

export const useWallBox = create<{ byWorkspace: Readonly<Record<string, Box>> }>(() => ({ byWorkspace: {} }));
export const boxOf = (ws: string): Box => useWallBox.getState().byWorkspace[ws] ?? EMPTY;
export const useBox = (ws: string): Box => useWallBox((s) => s.byWorkspace[ws] ?? EMPTY);

function change(ws: string, over: Partial<Box>): void {
  useWallBox.setState((s) => ({ byWorkspace: { ...s.byWorkspace, [ws]: { ...boxOf(ws), ...over } } }));
}

/** What a chat didn't get that its own tile says too. Not where the person did
 *  it: closed the chat, or took the text out of its box. */
const TOLD: readonly Why[] = ["text", "left", "unsure", "limit", "ended", "endedSent", "fileGone", "part", "begun"];
useWallBox.subscribe(({ byWorkspace }) => {
  const all: Record<string, NotSent> = {};
  const tell = (tileId: string | undefined, why: Why | null, at: number | undefined, has: boolean | undefined, inBox: boolean) => {
    if (tileId && why && at !== undefined && !has && TOLD.includes(why)) all[tileId] = { since: at, unsure: why === "unsure" || why === "endedSent", inBox };
  };
  for (const { said, unsent } of Object.values(byWorkspace)) {
    for (const u of unsent) tell(u.tileId, u.why, u.at, u.has, u.back);
    if (said) tell(said.tileId, said.why, said.at, said.has, true);
  }
  tellNotSent("box", all);
});

// ── On disk ────────────────────────────────────────────────────────────

type Kept = { pick?: BoxPick | null; text?: string; files?: BoxFile[]; unsent?: { text?: string; files?: BoxFile[] }[]; drafts?: Draft[] };
const TYPED_MS = 400;
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const writing = new Map<string, Promise<void>>();

/** One write at a time, each with what is true by then. */
function save(ws: string, wait = 0): void {
  clearTimeout(timers.get(ws));
  const go = () => {
    timers.delete(ws);
    const write = async () => {
      const { pick, text, files, unsent, drafts } = boxOf(ws);
      const kept = { ...(pick ? { pick } : {}), text, files, unsent: unsent.map((u) => ({ text: u.text, files: u.files })), ...(drafts?.length ? { drafts } : {}) };
      const notKept = await invoke("wall_box_save", { workspaceId: ws, kept }).then(() => false, (e) => (console.warn("wall box: not kept:", e), true));
      if (boxOf(ws).notKept !== notKept) change(ws, { notKept });
    };
    writing.set(ws, (writing.get(ws) ?? Promise.resolve()).then(write));
  };
  if (wait) timers.set(ws, setTimeout(go, wait));
  else go();
}

const reading = new Map<string, Promise<void>>();
/** What was there when Plyloft was closed. A message that no chat had taken is
 *  in the box again: its chat is gone. */
export function loadWallBox(ws: string): Promise<void> {
  if (boxOf(ws).loaded) return Promise.resolve();
  const before = reading.get(ws);
  if (before) return before;
  const its = invoke<Kept | null>("wall_box_load", { workspaceId: ws })
    .catch((e) => (console.warn("wall box: not read:", e), null))
    .then((kept) => {
      reading.delete(ws);
      const all = [...(kept?.unsent ?? []), { text: kept?.text, files: kept?.files }];
      const pick = kept?.pick && (kept.pick.provider === "claude" || kept.pick.provider === "codex") ? kept.pick : null;
      change(ws, { loaded: true, pick, text: all.reduce((sum, m) => joined(sum, m.text ?? ""), "") || (kept?.text ?? ""), files: all.flatMap((m) => m.files ?? []), drafts: kept?.drafts ?? [] });
      if (kept?.unsent?.length) save(ws);
      void lookForFiles(ws, boxOf(ws).files);
    });
  reading.set(ws, its);
  return its;
}

/** Whether some of these are gone. */
async function lookForFiles(ws: string, files: readonly BoxFile[]): Promise<boolean> {
  if (!files.length) return false;
  const paths = files.map((f) => f.path);
  const gone = await invoke<string[]>("wall_box_gone", { paths }).catch(() => []);
  change(ws, { gone: [...boxOf(ws).gone.filter((p) => !paths.includes(p)), ...gone] });
  return gone.length > 0;
}

// ── Written ────────────────────────────────────────────────────────────

export function writeInBox(ws: string, text: string): void {
  change(ws, { text, said: null });
  save(ws, TYPED_MS);
}
/** Loaded first: what is there is written whole. */
export function keepDrafts(ws: string, drafts: readonly Draft[]): void {
  if (JSON.stringify(drafts) === JSON.stringify(boxOf(ws).drafts ?? [])) return;
  change(ws, { drafts });
  save(ws, TYPED_MS);
}
export function addToBox(ws: string, files: readonly BoxFile[]): void {
  if (!files.length) return;
  change(ws, { files: [...boxOf(ws).files, ...files], said: null });
  save(ws);
}
export function takeFromBox(ws: string, path: string): void {
  change(ws, { files: boxOf(ws).files.filter((f) => f.path !== path), said: null });
  save(ws);
}
export function pickInBox(ws: string, pick: BoxPick): void {
  change(ws, { pick, said: null });
  save(ws);
}

export const AI: Record<BoxVendor, string> = { claude: "Claude", codex: "Codex" };

/** The choice as it holds now: an AI that isn't here any more gives way to the
 *  one that is, a removed account to the one new chats start on. */
export function pickNow(pick: BoxPick | null, usual: BoxVendor, installed: Record<BoxVendor, boolean>, rows: readonly ClaudeAccountRow[] | null): BoxPick {
  const its = pick && installed[pick.provider] ? pick : { provider: usual };
  if (its.provider !== "claude" || !its.account || !rows) return its;
  const { account, ...rest } = its;
  return accountNamesShown(rows) && accountName(rows, account) !== null ? its : rest;
}

/** "Claude", and with more than one account "Claude · Work". */
export function whoOf(pick: BoxPick, rows: readonly ClaudeAccountRow[] | null): string {
  if (pick.provider === "codex" || !accountNamesShown(rows)) return AI[pick.provider];
  const name = accountName(rows, pick.account ?? currentAccountId(rows));
  return name ? `Claude · ${name}` : "Claude";
}

/** The account it starts on, when there is more than one to say. */
const accountOf = (pick: BoxPick, rows: readonly ClaudeAccountRow[] | null): string | undefined =>
  pick.provider === "claude" && accountNamesShown(rows) ? (pick.account ?? currentAccountId(rows) ?? MAIN_ACCOUNT_ID) : undefined;

/** What the person has to do before a chat can start: `none`, no AI is on this
 *  computer; `signIn`, the chosen one is known to be signed out. Claude's own
 *  first account is never known to be (`ai_accounts::seen`): its chat asks. */
export type BoxNeed = { kind: "none" } | { kind: "signIn"; provider: BoxVendor; account?: string };
export function needOf(pick: BoxPick, installed: Record<BoxVendor, boolean>, rows: readonly ClaudeAccountRow[] | null, codexSignedOut: boolean): BoxNeed | null {
  if (!installed.claude && !installed.codex) return { kind: "none" };
  if (pick.provider === "codex") return installed.codex && codexSignedOut ? { kind: "signIn", provider: "codex" } : null;
  const account = accountOf(pick, rows);
  return account && rows!.find((r) => (r.id ?? MAIN_ACCOUNT_ID) === account)?.signedIn === "no" ? { kind: "signIn", provider: "claude", account } : null;
}

/** The chat the box has just opened, until its tile was shown. */
export const useStarted = create<{ byWorkspace: Readonly<Record<string, string | undefined>> }>(() => ({ byWorkspace: {} }));

// ── Started ────────────────────────────────────────────────────────────

/** A new chat on `picked`, its terminal named before it starts; or why there
 *  is none. */
export function openChat(ws: string, cwd: string, picked: BoxPick, env: ShellEnvInfo, rows: readonly ClaudeAccountRow[] | null, name?: Pick<CliTileOpts, "label" | "labelSource" | "keepsLabel">): { tile: Tile; pty: string } | Why {
  const { provider, model } = picked;
  if (!(provider === "claude" ? env.claudePath : env.codexPath)) return "notInstalled";
  const account = accountOf(picked, rows);
  if (account && rows!.find((r) => (r.id ?? MAIN_ACCOUNT_ID) === account)?.signedIn === "no") return "signedOut";
  const pty = newPtyId();
  const tile = provider === "claude"
    ? useTiles.getState().addClaudeTile(ws, cwd, { pty, account, args: model ? ["--model", model] : [], ...name })
    : openCodexTile(ws, cwd, env, "codex", { pty, args: model ? ["-m", model] : [], ...name });
  return tile ? { tile, pty } : "notStarted";
}

/** Opens a chat for what is written and empties the box, ready for the next
 *  one. The chat's tile is on the Wall at once. False: nothing was opened, the
 *  text is where it was and `said` says why, when there is something to say. */
export function startFromBox(ws: string, picked: BoxPick, env: ShellEnvInfo | null, rows: readonly ClaudeAccountRow[] | null): boolean {
  const { text, files } = boxOf(ws);
  const cwd = useWorkspaces.getState().workspaces.find((w) => w.id === ws)?.cwd;
  if (!messageOf(text, files) || !env || !cwd) return false;
  const who = whoOf(picked, rows);
  const not = (why: Why) => {
    change(ws, { said: { why, who } });
    return false;
  };
  const opened = openChat(ws, cwd, picked, env, rows);
  if (typeof opened === "string") return not(opened);
  const { tile, pty } = opened;
  const its: Unsent = { id: pty, tileId: tile.id, who, text, files, why: null, back: false };
  change(ws, { text: "", files: [], said: null, unsent: [...boxOf(ws).unsent, its] });
  useStarted.setState((s) => ({ byWorkspace: { ...s.byWorkspace, [ws]: tile.id } }));
  save(ws);
  void seeThrough(ws, its, messageOf(text, files), keptInBox(ws, its));
  return true;
}

const LOOK_MS = 500;
const SLOW_MS = 30_000;
/** A limit is said right after the first message, and there the chat ends. */
const LIMIT_MS = 20_000;
/** Within this the conversation's file shows a turn that was sent. */
const SHOWN_MS = 15_000;
const CLEARED_MS = 6_000;

const find = (ws: string, id: string) => boxOf(ws).unsent.find((u) => u.id === id);
const drop = (ws: string, id: string) => {
  change(ws, { unsent: boxOf(ws).unsent.filter((u) => u.id !== id) });
  save(ws);
};
function hold(ws: string, id: string, why: Why | null): void {
  if (find(ws, id)?.why === why) return;
  change(ws, { unsent: boxOf(ws).unsent.map((u) => (u.id === id ? { ...u, why, at: Date.now() } : u)) });
}

/** Into the box again, unless the person is writing something else there: then
 *  it waits beside it for their press. */
function giveBack(ws: string, its: Unsent, why: Why, has = false): void {
  const box = boxOf(ws);
  const others = box.unsent.filter((u) => u.id !== its.id);
  if (messageOf(box.text, box.files)) change(ws, { unsent: [...others, { ...its, why, back: true, has, at: Date.now() }] });
  else change(ws, { text: its.text, files: its.files, unsent: others, said: { why, who: its.who, has, tileId: its.tileId, at: Date.now() } });
  save(ws);
}

/** A message of a chat that is gone: what was written in the box is read first. */
export async function backInBox(ws: string, its: Omit<Unsent, "why" | "back">, why: Why): Promise<void> {
  await loadWallBox(ws);
  if (useWorkspaces.getState().workspaces.some((w) => w.id === ws)) giveBack(ws, { ...its, why: null, back: true }, why);
}

/** The person's press: it goes in no chat by itself any more. */
export function putBackInBox(ws: string, id: string): void {
  const its = find(ws, id);
  if (!its) return;
  const box = boxOf(ws);
  change(ws, { text: joined(its.text, box.text), files: [...its.files, ...box.files], unsent: box.unsent.filter((u) => u.id !== id), said: null });
  save(ws);
}

/** Who keeps a message until its chat has it: the box, which has it on the
 *  disk too, or a request to another AI (`wallAsk.ts`), in memory only. */
export interface Keeper {
  /** It is still to go, or went and isn't there yet. */
  wanted(): boolean;
  /** What holds it, beyond what its chat's screen says. */
  held?(): Why | null;
  hold(why: Why | null): void;
  /** Its last bytes went. */
  sent?(): void;
  /** Its chat has it, or the project is gone. */
  drop(): void;
  back(why: Why, has?: boolean): void;
  /** Its conversation has it. Absent: has any turn, as a new chat's first. */
  shown?(pty: string): Promise<boolean>;
}
const keptInBox = (ws: string, its: Unsent): Keeper => ({
  wanted: () => !!find(ws, its.id),
  hold: (why) => hold(ws, its.id, why),
  drop: () => drop(ws, its.id),
  back: (why, has) => giveBack(ws, its, why, has),
});
/** What of it these ways need. */
type Going = Pick<Unsent, "tileId" | "text" | "files">;
const seenNow = (ws: string, tileId: string) => {
  const tile = useTiles.getState().byWorkspace[ws]?.tiles.find((t) => t.id === tileId);
  return tile && !tile.pendingClose ? seenOf(tile, tileScreenNow(tileId)) : null;
};

/** Until its chat, a new one, has the message or can't have it. */
export async function seeThrough(ws: string, its: Going, message: string, keep: Keeper): Promise<void> {
  const { tileId } = its;
  const still = () => (keep.wanted() && !keep.held?.() ? null : "Put back in the box.");
  const since = Date.now();
  const tileNow = () => useTiles.getState().byWorkspace[ws]?.tiles.find((t) => t.id === tileId);
  const slow = () => (Date.now() - since > SLOW_MS ? "slow" : null);
  for (; ; await pageWait(LOOK_MS)) {
    if (!keep.wanted()) return;
    if (!useWorkspaces.getState().workspaces.some((w) => w.id === ws)) return keep.drop();
    const now = seenNow(ws, tileId);
    if (!now) return keep.back("closed");
    if (now.at === "ended" || now.at === "limit") return keep.back(now.at);
    if (now.at === "asks") {
      keep.hold(now.why === "trust" || now.why === "signIn" ? now.why : "question");
      continue;
    }
    const pty = tileNow()?.ptyId;
    if (!pty || now.at === "starting") {
      keep.hold(slow());
      continue;
    }
    // The first words of this chat are these, or they aren't said there.
    const talk = await compareTileAnswer(pty, true).catch(() => null);
    if (!keep.wanted()) return;
    if (talk && talk.turn !== "none") return keep.back("begun");
    const held = keep.held?.() ?? (now.at === "text" ? "text" : null);
    if (held) {
      keep.hold(held);
      continue;
    }
    if (now.at === "working") {
      keep.hold(slow());
      continue;
    }
    if (await lookForFiles(ws, its.files)) return keep.wanted() ? keep.back("fileGone") : undefined;
    // Answered: its line goes before the text does.
    keep.hold(null);
    const before = tileScreenNow(tileId)?.lastInputAt ?? 0;
    // Codex gets its pictures one by one.
    const apart = its.files.length > 0 && tileNow()?.kind === "codex" ? codexMessage(its.text, its.files, isWindows()) : null;
    const typed = await sendRunMessage(pty, apart?.text ?? message, still, apart?.pictures);
    const enteredAt = Date.now();
    if (typed.sent || (typed.left && its.files.length > 0 && tileNow()?.kind === "claude" && (await enterAgain(its, pty, before, still)))) {
      keep.sent?.();
      return untilShown(ws, its, pty, keep, typed.sent ? typed.at : enteredAt);
    }
    if (!typed.left) {
      if (keep.wanted()) keep.hold(slow());
      continue;
    }
    // A turn begun from there would be without the words.
    if (typed.part) return keep.wanted() ? keep.back("part") : undefined;
    return leftThere(its, pty, message, keep, enteredAt);
  }
}

/** Its conversation's own file has a turn: this message, the first there. */
const begun = async (pty: string) => {
  const talk = await compareTileAnswer(pty, true).catch(() => null);
  return talk?.conversation === "known" && talk.turn !== "none";
};

/** Sent at `sentAt`, as far as its screen says: the chat's turn begins once it
 *  works on it, or its conversation has it. The text goes only once the conversation
 *  has it; a chat that ended first gives it back, and one that says nothing
 *  keeps it, with a sentence. */
export async function untilShown(ws: string, its: Going, pty: string, keep: Keeper, sentAt: number): Promise<void> {
  const shown = keep.shown ?? begun;
  const arrived = () => useTiles.getState().markSubmitted(pty, false, sentAt);
  for (const since = Date.now(); keep.wanted(); await pageWait(LOOK_MS)) {
    if (!useWorkspaces.getState().workspaces.some((w) => w.id === ws)) return keep.drop();
    // Its end first, then the file: what it wrote last is seen.
    const at = seenNow(ws, its.tileId)?.at ?? "ended";
    // A screen with no box yet reads as working too.
    if (at === "working" && tileScreenNow(its.tileId)?.boxDrawn === true) arrived();
    if (await shown(pty)) {
      arrived();
      keep.drop();
      return atItsLimit(ws, its, keep);
    }
    if (!keep.wanted()) return;
    if (at === "ended") return keep.back("endedSent");
    if (at === "limit") return keep.back("limit");
    keep.hold(Date.now() - since > SHOWN_MS ? "unsure" : null);
  }
}

/** Claude attaches a picture first and drops the Enter that came with it
 *  (measured with 2.1.x: the words and "[Image #1]" stay in its box). One more,
 *  only on a box proven to hold these very words, with nothing asked and
 *  nothing running, that nobody else touched. */
export async function enterAgain(its: Pick<Unsent, "tileId" | "text">, pty: string, before: number, still: () => string | null): Promise<boolean> {
  const start = pasteClean(its.text).trim().split("\n")[0].slice(0, 24) || "[Image #";
  const refuse = () => {
    const now = tileScreenNow(its.tileId);
    const tile = useTiles.getState().getTileByPtyId(pty);
    const ours = !!now && !!tile && !tile.question && !tile.menuInView && now.draft === true && now.boxDrawn === true && now.decision === false && now.working === false && now.lastInputAt <= before && now.blockTail.includes(start);
    return still() ?? (ours ? null : "Its box isn’t as it was left.");
  };
  if (refuse()) return false;
  try {
    await ptyWriteOwn(pty, new Uint8Array([13]), refuse, pageWait);
  } catch {
    return false;
  }
  for (const since = Date.now(); Date.now() - since < 3_000; await pageWait(LOOK_MS)) {
    const now = tileScreenNow(its.tileId);
    if (now?.working || now?.draft === false) return true;
  }
  return false;
}

/** In that chat's box, not sent: only the person can send it. */
export async function leftThere(its: Going, pty: string, message: string, keep: Keeper, sentAt: number): Promise<void> {
  const shown = keep.shown ?? begun;
  keep.hold("left");
  while (stillUnsent(pty, message)) {
    if (!keep.wanted()) return;
    await pageWait(LOOK_MS);
  }
  // Sent from there or taken out: the file says which, a moment later.
  for (const since = Date.now(); keep.wanted(); await pageWait(LOOK_MS)) {
    const tile = useTiles.getState().getTileByPtyId(pty);
    const open = tile?.id === its.tileId && tile.status === "running" && !tile.pendingClose;
    if (await shown(pty)) {
      useTiles.getState().markSubmitted(pty, false, sentAt);
      return keep.drop();
    }
    if (!keep.wanted()) return;
    if (!open) return keep.back("endedSent");
    if (Date.now() - since > CLEARED_MS) return keep.back("cleared");
  }
}

/** It has the message and can't answer: the person can start it on another. */
async function atItsLimit(ws: string, its: Going, keep: Keeper): Promise<void> {
  for (const since = Date.now(); Date.now() - since < LIMIT_MS; await pageWait(LOOK_MS)) {
    const at = seenNow(ws, its.tileId)?.at;
    if (!at || at === "ended") return;
    if (at === "limit") return keep.back("limit", true);
  }
}

/** Tests: as after a restart. */
export function resetWallBoxForTest(): void {
  for (const t of timers.values()) clearTimeout(t);
  for (const all of [timers, writing, reading]) all.clear();
  useWallBox.setState({ byWorkspace: {} });
  useStarted.setState({ byWorkspace: {} });
}
