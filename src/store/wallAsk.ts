// "Ask another AI" on the Wall (card 6.2): Compare inside the chat. A request
// stands under the answer it was opened on; the person's press sends it to an
// open chat, or opens a new one and sends it there once that chat is ready.
//
// It is written by the same guarded way as every message of the Wall
// (`connectSend`, on Compare's `deliveryGate`), only as `compare_prepare_paste`
// gave it. Nothing else waits by itself, and Plyloft answers no screen. All of
// this is in memory: no answer is logged, saved or put in a notice.
import { create } from "zustand";
import type { ClaudeAccountRow, ShellEnvInfo } from "../ipc";
import { comparePreparePaste, compareTileAnswer, type CompareAnswer, type ComparePreparedPaste } from "../lib/compareIpc";
import { blankPass, questionFor, type Pass } from "../lib/compareView";
import { compareOtherVendor, conversationUnknownWords, notReachedWords, newerAnswerWords, PLAN_UNREAD_WORDS, sourceWorkingWords, earlierTurnWords, targetDraftWords, targetEndedWords, targetUnknownWords, tileClosedWords, type CompareVendor } from "../lib/compareWords";
import { wallOn } from "../lib/settingsShape";
import { tileScreenNow } from "../lib/tileScreen";
import { hasMessage } from "../lib/wallChat";
import { ASK_ANOTHER, askParts, BUSY, checkOf, cutWords, FIRST_CLOSED, FIRST_MOVED, LEADS, NOTHING_TO_SEND, onWall } from "../lib/wallAskWords";
import { whyWords, type Why } from "../lib/wallBoxWords";
import { wallChatMark, wallChatSince } from "../lib/wallIpc";
import { factsOfTile, pasteStillDrawn, readAnswer, whenKeysUp } from "./compareActions";
import { MAIN_ACCOUNT_ID } from "../lib/claudeAccountNames";
import { useClaudeAccounts } from "./claudeAccountsStore";
import { useConnectView } from "./connectView";
import { useDoctor } from "./doctorStore";
import { sendRunMessage } from "./connectSend";
import { useSettings } from "./settingsStore";
import { focusTile } from "./tileActions";
import { useTiles, type Tile } from "./tileStore";
import { pushToast } from "./toastStore";
import { leftThere, openChat, seeThrough, untilShown, whoOf, type BoxPick, type Keeper } from "./wallBox";
import { chatViewOf, useWallChatView } from "./wallChatView";
import { addWallOpen, noteWallChat, wallOpenOf } from "./wallOpen";

export type AskTo = { kind: "new"; pick: BoxPick } | { kind: "open"; tileId: string };
/** A request under an answer. */
export interface Ask {
  ws: string;
  from: CompareVendor;
  /** Of a review, back to the chat it was asked from. */
  back: boolean;
  /** Its plan still waits for the person's yes, in the terminal. */
  plan: boolean;
  lead: string;
  question: { text: string; cut: boolean } | null;
  /** As read, and as the person changed it. */
  answer: string;
  edited?: string;
  finishedAtMs?: number;
  cut: boolean;
  to: AskTo;
  /** All of it is shown. */
  open: boolean;
  /** `opening`: a new chat is on its way, `tileId`. `left`: the text is in the
   *  other chat's box, not sent. */
  going: "no" | "sending" | "opening" | "left";
  tileId?: string;
  who?: string;
  why: Why | null;
  says: string | null;
  /** What `compare_prepare_paste` makes of it. */
  preview: ComparePreparedPaste | null;
  /** A newer answer came, and the person had changed this one. */
  newer?: CompareAnswer & { answer: string };
  /** The press it is back from. */
  was?: object;
}
/** One that was written, for what its chat shows of it and the way back. */
export interface AskPass {
  from: string;
  fromVendor: CompareVendor;
  to: string;
  back: boolean;
  lead: string;
  withQuestion: boolean;
  sent: string;
  at: number;
}
export type Offer = "answer" | "plan";

const NONE = { asks: {}, passes: [], said: {}, offers: {} };
export const useWallAsk = create<{
  asks: Readonly<Record<string, Ask | undefined>>;
  passes: readonly AskPass[];
  /** Under the button, of a request that is gone. */
  said: Readonly<Record<string, string | undefined>>;
  /** Where a chat can be asked about now, told by the chat itself. `back`: the
   *  chat its review goes back to. */
  offers: Readonly<Record<string, { of: Offer; back: string | null } | undefined>>;
}>(() => NONE);

/** The request that `text`, a message in that chat, is. */
export const passIn = (passes: readonly AskPass[], tileId: string, text: string): AskPass | undefined => {
  const into = passes.filter((p) => p.to === tileId);
  return into.length === 0 ? undefined : into.reverse().find((p) => hasMessage([{ text, pastedImages: 0 }], p.sent));
};

const PASSES_MAX = 50;
const askOf = (tileId: string) => useWallAsk.getState().asks[tileId];
function put(tileId: string, ask: Ask | undefined): void {
  useWallAsk.setState((s) => ({ asks: { ...s.asks, [tileId]: ask } }));
}
function change(tileId: string, over: Partial<Ask>): void {
  const ask = askOf(tileId);
  if (ask) put(tileId, { ...ask, ...over });
}
function say(tileId: string, words: string | null): void {
  if ((useWallAsk.getState().said[tileId] ?? null) !== words) useWallAsk.setState((s) => ({ said: { ...s.said, [tileId]: words ?? undefined } }));
}
export function offerAsk(tileId: string, offer: { of: Offer; back: string | null } | null): void {
  const was = useWallAsk.getState().offers[tileId];
  if (was?.of === offer?.of && (was?.back ?? null) === (offer?.back ?? null)) return;
  useWallAsk.setState((s) => ({ offers: { ...s.offers, [tileId]: offer ?? undefined } }));
}

const tileOf = (tileId: string): Tile | null => {
  for (const w of Object.values(useTiles.getState().byWorkspace)) {
    const t = w.tiles.find((x) => x.id === tileId);
    if (t) return t.pendingClose ? null : t;
  }
  return null;
};
const live = (t: Tile | null): t is Tile & { ptyId: string } => !!t && t.status === "running" && t.ptyId !== null;
const vendorOf = (t: Tile): CompareVendor => (t.kind === "codex" ? "codex" : "claude");
export const isLive = (tileId: string): boolean => live(tileOf(tileId));

/** A chat of its project's team: the team has its own Reviewer. */
export function inTeam(tile: Pick<Tile, "workspaceId" | "ptyId">): boolean {
  const run = useConnectView.getState().byWorkspace[tile.workspaceId]?.run;
  return !!tile.ptyId && !!run?.slots.some((s) => s.pty === tile.ptyId);
}

/** The person's words in the box Plyloft draws over that chat. */
function textInChat(tileId: string): boolean {
  const view = chatViewOf(useWallChatView.getState(), tileId);
  return view.draft.trim() !== "" || view.files.length > 0 || view.reading > 0;
}

/** The chats that can be asked from this one: open, and in its folder. */
export function openChats(from: Tile): Tile[] {
  return (useTiles.getState().byWorkspace[from.workspaceId]?.tiles ?? []).filter(
    (t) => t.id !== from.id && (t.kind === "claude" || t.kind === "codex") && !t.pendingClose && live(t) && t.cwd === from.cwd && !t.orchestrator && !inTeam(t),
  );
}
/** What keeps one from getting a message, when it is known. */
export function busyWords(tile: Tile): string | null {
  const facts = factsOfTile(tile, tileScreenNow(tile.id));
  if (facts.question === true) return BUSY.asks;
  if (facts.working === true) return BUSY.working;
  return facts.draft === true || textInChat(tile.id) ? BUSY.text : null;
}

/** Who answers unless the person chooses: the chat asked from here before,
 *  while it is open, else a new one on the other AI. */
function usual(from: Tile, env: ShellEnvInfo | null): AskTo {
  const there = openChats(from);
  const before = [...useWallAsk.getState().passes].reverse().find((p) => p.from === from.id && !p.back && there.some((t) => t.id === p.to));
  if (before) return { kind: "open", tileId: before.to };
  const own = vendorOf(from);
  const other = compareOtherVendor(own);
  // Never one that is signed out, as far as it is known.
  if (other === "codex") {
    const out = useDoctor.getState().report?.tools.find((t) => t.id === "codex")?.auth?.signedIn === false;
    return { kind: "new", pick: { provider: env?.codexPath && !out ? other : own } };
  }
  const rows = useClaudeAccounts.getState().rows;
  const current = rows?.find((r) => r.isCurrent) ?? rows?.[0];
  const account = current?.signedIn === "no" ? rows?.find((r) => r.signedIn !== "no") : current;
  if (!env?.claudePath || (current && !account)) return { kind: "new", pick: { provider: own } };
  return { kind: "new", pick: { provider: other, ...(account && account !== current ? { account: account.id ?? MAIN_ACCOUNT_ID } : {}) } };
}

const opening = new Set<string>();
/** The press under the answer: what was finished last is read again, and the
 *  request opens on it. `back`: the chat its review goes back to. */
export async function openAsk(tileId: string, back: string | null, env: ShellEnvInfo | null): Promise<void> {
  const tile = tileOf(tileId);
  if (!live(tile) || askOf(tileId) || opening.has(tileId) || inTeam(tile)) return;
  opening.add(tileId);
  say(tileId, null);
  try {
    const from = vendorOf(tile);
    const a = await readAnswer(tile);
    if (!isLive(tileId) || askOf(tileId) || !wallOn(useSettings.getState().settings)) return;
    if (!a?.answer?.trim()) {
      return say(tileId, a?.planUnread ? onWall(PLAN_UNREAD_WORDS) : a && a.conversation !== "ambiguous" ? NOTHING_TO_SEND : onWall(conversationUnknownWords(from)));
    }
    const into = useWallAsk.getState().passes.filter((p) => p.to === tileId).reverse().map(passOf);
    const asked = back ? null : questionFor(a.turnAsks, into, a.finishedAtMs);
    put(tileId, {
      ws: tile.workspaceId, from, back: back !== null, plan: a.planPending === true,
      lead: back ? LEADS.back : a.answerKind === "plan" ? LEADS.plan : LEADS.work,
      question: asked?.state === "ok" ? { text: asked.text, cut: asked.cut } : null,
      answer: a.answer, finishedAtMs: a.finishedAtMs, cut: a.cut,
      to: back ? { kind: "open", tileId: back } : usual(tile, env),
      open: false, going: "no", why: null,
      says: a.fromEarlierTurn ? onWall(earlierTurnWords(from)) : a.turn === "open" && !a.planPending && factsOfTile(tile, tileScreenNow(tileId)).working === true ? onWall(sourceWorkingWords(from)) : null,
      preview: null,
    });
    look(tileId);
  } finally {
    opening.delete(tileId);
  }
}

/** ⌘⇧Y on the Wall: the chat the keyboard is in, or the only one open, when
 *  there is something to ask about. */
export function askTarget(ws: string): string | null {
  const own = document.activeElement?.closest<HTMLElement>("[data-tile-id]")?.dataset.tileId;
  const open = wallOpenOf(ws);
  const tileId = own ?? (open.length === 1 ? open[0] : undefined);
  return tileId && open.includes(tileId) && useWallAsk.getState().offers[tileId] ? tileId : null;
}
export function askByKey(tileId: string, env: ShellEnvInfo | null): void {
  void openAsk(tileId, useWallAsk.getState().offers[tileId]?.back ?? null, env);
}

/** As `questionFor` takes a text Plyloft wrote there. */
const passOf = (p: AskPass): Pass => ({ n: 0, from: p.fromVendor, to: p.fromVendor, ask: "just-pass", withNote: false, at: p.at, mode: "send", sent: p.sent, answer: "", cut: false });

const textOf = (tileId: string, ask: Ask) => ({ from: ask.from, name: tileOf(tileId)?.label ?? "", lead: ask.lead, answer: ask.edited ?? ask.answer, question: ask.question });
export const askBlank = (ask: Ask): boolean => blankPass(ask.edited ?? ask.answer);

const LOOK_MS = 250;
const looks = new Map<string, ReturnType<typeof setTimeout>>();
/** Whether all of it goes, said before the press. */
function look(tileId: string, wait = 0): void {
  clearTimeout(looks.get(tileId));
  looks.set(tileId, setTimeout(() => {
    looks.delete(tileId);
    const ask = askOf(tileId);
    if (!ask || ask.going !== "no" || askBlank(ask)) return;
    const same = () => {
      const now = askOf(tileId);
      return now && now.lead === ask.lead && now.question === ask.question && now.answer === ask.answer && now.edited === ask.edited;
    };
    comparePreparePaste(askParts(textOf(tileId, ask))).then((preview) => void (same() && change(tileId, { preview })), () => undefined);
  }, wait));
}

/** The person's own changes, while nothing is on its way. */
export function editAsk(tileId: string, over: Partial<Pick<Ask, "lead" | "question" | "edited" | "to" | "open">>): void {
  const ask = askOf(tileId);
  if (!ask || ask.going !== "no") return;
  change(tileId, { ...over, ...("open" in over ? {} : { says: null }) });
  if (!("open" in over) && !("to" in over)) look(tileId, LOOK_MS);
}
/** A newer answer came over the person's changes: theirs, or the new one. */
export function settleNewer(tileId: string, keep: boolean): void {
  const ask = askOf(tileId);
  if (!ask?.newer) return;
  const { newer } = ask;
  change(tileId, { answer: newer.answer, finishedAtMs: newer.finishedAtMs, cut: newer.cut, newer: undefined, says: null, edited: keep ? ask.edited : undefined, open: true });
  look(tileId);
}

/** `written`: since when some of it is in the other chat, and nothing here
 *  takes it back. `left`: in its box, not sent. `closed`: the person is done
 *  with it. */
type Press = { off: boolean; written: number | null; left: boolean; closed?: boolean };
/** How long a sent one is looked for in its chat. */
const FOLLOW_MS = 120_000;
const presses = new Map<string, Press>();

/** Cancel: with a new chat on its way the request stays, and that chat too. */
export function cancelAsk(tileId: string): void {
  const ask = askOf(tileId);
  if (!ask) return;
  // Being written: a moment, and it may be there already.
  if (ask.going === "sending") return;
  const press = presses.get(tileId);
  presses.delete(tileId);
  if (ask.going !== "opening") {
    if (press) press.closed = true;
    clearTimeout(looks.get(tileId));
    return put(tileId, undefined);
  }
  if (press) press.off = true;
  put(tileId, { ...again(ask, null), was: press });
}
/** Its chat is closed: nothing read from it stays. */
export function forgetAsk(tileId: string): void {
  const ask = askOf(tileId);
  if (ask && (ask.going === "no" || ask.going === "left")) cancelAsk(tileId);
  offerAsk(tileId, null);
  say(tileId, null);
}
/** Kept, and never as one the person gave: that is written in the chat again
 *  after a `/clear`, and nobody pressed for it. */
const nameOf = (from: Tile) => ({ label: checkOf(from.label), labelSource: "auto" as const, keepsLabel: true });
/** As it was before the press. A new chat that is there can be asked now. */
const again = (ask: Ask, says: string | null): Ask => ({
  ...ask, going: "no", why: null, says, tileId: undefined,
  to: ask.tileId && isLive(ask.tileId) ? { kind: "open", tileId: ask.tileId } : ask.to,
});

/** What was written last in a chat: on Windows it may still be drawn there. */
const lastInto = (tileId: string) => [...useWallAsk.getState().passes].reverse().find((p) => p.to === tileId);

/** The press of "Ask Codex" or "Send back". */
export async function sendAsk(tileId: string, env: ShellEnvInfo | null, rows: readonly ClaudeAccountRow[] | null): Promise<void> {
  const ask = askOf(tileId);
  if (!ask || ask.going !== "no" || ask.newer || askBlank(ask)) return;
  const { ws, from, to } = ask;
  const source = tileOf(tileId);
  const sourcePty = source?.ptyId;
  const press: Press = { off: false, written: null, left: false };
  presses.set(tileId, press);
  change(tileId, { going: "sending", says: null, why: null, was: undefined });
  const mine = askOf(tileId)!;
  /** Once some of it is written, it is followed whatever happens here. */
  const wanted = () => wallOn(useSettings.getState().settings) && (press.written !== null
    ? press.left || Date.now() - press.written < FOLLOW_MS
    : !press.off && presses.get(tileId) === press && !!sourcePty && tileOf(tileId)?.ptyId === sourcePty);
  /** What stands under the answer is of this press, cancelled too late or not. */
  const here = () => presses.get(tileId) === press || (askOf(tileId)?.was === press && askOf(tileId)?.going === "no");
  const away = () => {
    if (!here()) return;
    over();
    put(tileId, undefined);
  };
  const over = () => {
    if (presses.get(tileId) === press) presses.delete(tileId);
  };
  const fail = (words: string, more: Partial<Ask> = {}) => {
    if (presses.get(tileId) !== press) return;
    over();
    change(tileId, { going: "no", why: null, says: onWall(words), ...more });
  };
  /** Its first chat closed, or runs another terminal now. */
  const gone = () => {
    if (presses.get(tileId) !== press) return;
    over();
    const ask = askOf(tileId);
    if (ask && tileOf(tileId)) return put(tileId, again(ask, FIRST_MOVED));
    put(tileId, undefined);
    if (ask) pushToast({ kind: "info", title: FIRST_CLOSED });
  };

  if (!live(source)) return fail(tileClosedWords(from));
  const target = to.kind === "open" ? tileOf(to.tileId) : null;
  const vendor = target ? vendorOf(target) : to.kind === "new" ? to.pick.provider : from;
  if (to.kind === "open" && !live(target)) return fail(target ? targetEndedWords(vendor) : tileClosedWords(vendor));
  if (target && (target.orchestrator || inTeam(target))) return fail(targetUnknownWords(vendor));

  // What goes is what was on the page, or the press stops and shows the newer.
  const a = await readAnswer(source);
  if (!wanted()) return gone();
  if (!a?.answer?.trim()) return fail(a && a.conversation !== "ambiguous" ? NOTHING_TO_SEND : conversationUnknownWords(from));
  if (a.answer !== ask.answer || a.finishedAtMs !== ask.finishedAtMs) {
    const newer = { ...a, answer: a.answer };
    if (ask.edited !== undefined) return fail("", { says: null, newer });
    const asked = ask.back ? null : questionFor(a.turnAsks, useWallAsk.getState().passes.filter((p) => p.to === tileId).reverse().map(passOf), a.finishedAtMs);
    fail(newerAnswerWords(from), { answer: a.answer, finishedAtMs: a.finishedAtMs, cut: a.cut, open: true, question: asked?.state === "ok" ? { text: asked.text, cut: asked.cut } : null });
    return look(tileId);
  }
  let prepared: ComparePreparedPaste;
  try {
    prepared = await comparePreparePaste(askParts(textOf(tileId, ask)));
  } catch {
    return fail(notReachedWords(vendor));
  }
  if (!wanted()) return gone();
  if (prepared.text === "") return fail(notReachedWords(vendor));
  // Never cut in silence: it is said, and another press sends it so.
  const cut = cutWords(prepared, ask.cut);
  if (cut && cut !== cutWords(ask.preview, ask.cut)) return fail("", { says: null, preview: prepared });
  const text = prepared.text;

  const note = (toTile: string) => {
    const pass: AskPass = { from: tileId, fromVendor: from, to: toTile, back: ask.back, lead: ask.lead.trim(), withQuestion: prepared.question !== undefined, sent: text, at: Date.now() };
    useWallAsk.setState((s) => ({ passes: [...s.passes, pass].slice(-PASSES_MAX) }));
  };
  const keeper = (toTile: string, who: string, shown?: Keeper["shown"]): Keeper => ({
    wanted,
    held: () => (press.written === null && textInChat(toTile) ? "text" : null),
    shown,
    hold: (why) => {
      if (why === "left") {
        press.left = true;
        press.written ??= Date.now();
        if (here()) change(tileId, { going: "left", why, tileId: toTile, who, says: null });
      } else if (press.written !== null) say(tileId, why && whyWords(why, who));
      else if (presses.get(tileId) === press) change(tileId, { why });
    },
    sent: () => {
      press.written = Date.now();
      // When it went, and not when its chat was opened.
      useWallAsk.setState((s) => ({ passes: s.passes.map((p) => (p.to === toTile && p.sent === text ? { ...p, at: Date.now() } : p)) }));
      away();
    },
    drop: () => {
      say(tileId, null);
      away();
    },
    back: (why, has) => {
      say(tileId, null);
      if (press.closed || (press.off && press.written === null) || !wallOn(useSettings.getState().settings)) return;
      over();
      const words = whyWords(why, who, has);
      const now = askOf(tileId);
      // The person went on meanwhile: what they have there stays.
      if (!isLive(tileId) || (now && now.going === "no" && now.was !== press) || presses.has(tileId)) return void pushToast({ kind: "info", title: words.replace(/ (?:It’s|Your message is) back here\.$/, "") });
      put(tileId, again({ ...mine, tileId: toTile }, words));
    },
  });

  if (to.kind === "new") {
    const who = whoOf(to.pick, rows);
    const opened = env ? openChat(ws, source.cwd, to.pick, env, rows, nameOf(source)) : "notStarted";
    if (typeof opened === "string") return fail("", { says: whyWords(opened, who) });
    const toTile = opened.tile.id;
    change(tileId, { going: "opening", tileId: toTile, who });
    note(toTile);
    showBeside(ws, tileId, toTile);
    await seeThrough(ws, { tileId: toTile, text, files: [] }, text, keeper(toTile, who));
    if (press.written === null) gone();
    return;
  }
  if (!target) return;

  // One that was open: now or not at all.
  const pty = target.ptyId!;
  const who = askName(vendor);
  const before = lastInto(target.id);
  const refused = () => {
    if (!wanted()) return ASK_ANOTHER;
    if (factsOfTile(tileOf(tileId)!).newConversation) return conversationUnknownWords(from);
    if (textInChat(target.id)) return targetDraftWords(vendor);
    const view = chatViewOf(useWallChatView.getState(), target.id);
    if (view.going !== "no" || (before && pasteStillDrawn({ at: before.at, chars: before.sent.length }, target.id))) return targetUnknownWords(vendor);
    return null;
  };
  const mark = await wallChatMark(pty).catch(() => null);
  // With no place to look from, only a first message can be told when it is there.
  const talk = mark ? null : await compareTileAnswer(pty, true).catch(() => null);
  if (!wanted()) return gone();
  if (!mark && talk?.turn !== "none") return fail(targetUnknownWords(vendor));
  const typed = await sendRunMessage(pty, text, refused);
  if (!typed.sent && !typed.left) return wanted() ? fail(typed.words) : gone();
  note(target.id);
  const shown = mark ? async () => hasMessage(await wallChatSince(pty, mark).catch(() => []), text) : undefined;
  const keep = keeper(target.id, who, shown);
  const its = { tileId: target.id, text, files: [] };
  if (!typed.sent) return leftThere(its, pty, text, keep, Date.now());
  keep.sent!();
  showBeside(ws, tileId, target.id);
  return untilShown(ws, its, pty, keep, typed.at);
}
const askName = (v: CompareVendor) => (v === "codex" ? "Codex" : "Claude");

/** The other chat beside this one, with the keyboard once no key is down: held,
 *  it would be an answer to what that chat asks as it opens. */
function showBeside(ws: string, from: string, to: string): void {
  noteWallChat(ws, from);
  addWallOpen(ws, to);
  whenKeysUp(() => {
    const at = typeof document === "undefined" ? null : document.activeElement;
    const own = at?.closest<HTMLElement>("[data-tile-id]")?.dataset.tileId;
    if (wallOpenOf(ws).includes(to) && (!at || at === document.body || own === from || own === to)) focusTile(to);
  }, false);
}

/** Nor of a chat that is closed, drawn or not. One on its way ends by itself. */
useTiles.subscribe(() => {
  for (const [id, ask] of Object.entries(useWallAsk.getState().asks)) {
    if (ask && (ask.going === "no" || ask.going === "left") && !tileOf(id)) forgetAsk(id);
  }
});
/** With the Wall off nothing of it stays. */
useSettings.subscribe(({ settings }) => {
  if (wallOn(settings)) return;
  const { asks, passes } = useWallAsk.getState();
  if (Object.keys(asks).length || passes.length) resetWallAsk();
});
export function resetWallAsk(): void {
  for (const t of looks.values()) clearTimeout(t);
  for (const p of presses.values()) p.off = true;
  looks.clear();
  presses.clear();
  opening.clear();
  useWallAsk.setState(NONE);
}
