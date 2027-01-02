import { useBox } from "../../store/wallBox";
import { WallTrustLine } from "./WallAsks";
import "./wallChat.css";
import { createContext, memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { pastedFilesToAttach } from "../../lib/chatView";
import { acceptsAttr, acceptsDrag, TERMINAL_DROP_KINDS } from "../../lib/dropGuard";
import { fileTitle, pictureUnread, saidFiles } from "../../lib/wallChatFiles";
import { notSentEnded } from "../../lib/notSent";
import { wallChatRead } from "../../lib/wallIpc";
import { ENTER_HELD, useHeldEnter } from "../../lib/heldEnter";
import { lastInput } from "../../lib/lastInput";
import { tileScreenNow } from "../../lib/tileScreen";
import {
  alreadySaid, beingWritten, chatRows, coverOf, detailWords, didWords, doingWords, merged, namesFiles, nextCover, nextLive, NOTHING_KEPT, ofFile, saidWords, toolName, toolOutcome,
  CHAT_AI, CHAT_COMMAND, CHAT_UNCLEAR, chatSays, startingCovers, STARTING_MS, TAKEN_MS, type ChatAi, type Kept, type Live, type WallChatItem, type WallChatRow,
} from "../../lib/wallChat";
import { chatNamesFile, openFileWord } from "../../store/chatFiles";
import { openCodexTile } from "../../store/openCodexTile";
import { showNewTile } from "../../store/tileActions";
import type { ShellEnvInfo } from "../../ipc";
import "../../store/wallDrafts";
import { dropOnChat, filesToChat, takeFromChat } from "../../store/wallChatDrop";
import { cancelSend, keepChatTexts, sendAgain, sendFromChat, stopChat } from "../../store/wallChatSend";
import { MarkdownText } from "../MarkdownText";
import { CBtn } from "../ui/primitives";
import { WallButton } from "../wall";
import { chatNames, type ChatNames } from "./chatNames";
import { WallAsk } from "./WallAsk";
import { headerOf, tileOf } from "../../lib/tileHeader";
import { WallBoxFiles } from "./WallBox";
import { limitReached } from "../../lib/orchestrator";
import { OrchestratorLimit, OrchestratorNotes } from "./Orchestrator";
import { useOrchestrator, useOrchestratorUsage } from "../../store/orchestrator";
import { WallChatPicture } from "./WallChatPicture";
import { compareTileAnswer } from "../../lib/compareIpc";
import { wentWith } from "../../lib/wallAskWords";
import { forgetAsk, inTeam, isLive, offerAsk, passIn, useWallAsk, type AskPass } from "../../store/wallAsk";
import { useTiles } from "../../store/tileStore";
import { useConnectView } from "../../store/connectView";
import { zoomKeyAction } from "../../lib/textSize";
import { useTextSize, zoomText } from "../../store/textZoomStore";
import { useWallBox } from "../../store/wallBox";
import { targetDraftWords } from "../../lib/compareWords";
import { chatShows, chatViewOf, itCameBack, knowsItComesBack, setChatView, useWallChatView } from "../../store/wallChatView";
import { noCorrection } from "../../lib/noCorrection";

const LOOK_MS = 150;
/** Nothing is happening: often enough for what another hand does. */
const IDLE_MS = 500;
const SHOWN = 300;
/** Reads that fail one after the other: then nothing old stands for it. */
const FAILS = 3;

/** Which conversation it is can be unclear for a moment, as a first one begins. */
const UNCLEAR_MS = 2000;

/** What the Wall's box is sending to this terminal, its first message, or what
 *  another chat asks it. */
function useOnItsWay(tileId: string): { text: string; files: readonly { name: string }[]; held: boolean } | null {
  const box = useWallBox((s) => Object.values(s.byWorkspace).flatMap((b) => b.unsent).find((u) => u.tileId === tileId && !u.back));
  const ask = useWallAsk((s) => Object.values(s.asks).find((a) => a?.going === "opening" && a.tileId === tileId));
  const from = box ?? ask;
  return from ? { text: box ? box.text : ask!.lead, files: box?.files ?? [], held: from.why !== null } : null;
}
const PLAN_MS = 1500;

/** A Claude or Codex terminal open on the Wall, drawn as a chat over it. The
 *  terminal stays mounted under it at its size, and its program hears nothing.
 *  Whatever isn't the AI's box with nothing asked shows the terminal (3.3). */
export function WallChat({ ai = "claude", tileId, ptyId, front, since = 0 }: { ai?: ChatAi; tileId: string; ptyId: string; front: boolean; since?: number }) {
  const view = useWallChatView((s) => chatViewOf(s, tileId));
  const [kept, setKept] = useState(NOTHING_KEPT);
  const [cover, setCover] = useState(() => coverOf(tileScreenNow(tileId)));
  const [asks, setAsks] = useState(false);
  const [working, setWorking] = useState(false);
  const [live, setLive] = useState<Live | null>(null);
  const [last, setLast] = useState(SHOWN);
  const keptNow = useRef(kept);
  const unclearFrom = useRef<number | null>(null);
  const [unclear, setUnclear] = useState(false);

  // Codex, before it has a conversation: the message the Wall's box sends.
  const onItsWay = useOnItsWay(tileId);
  const first = useRef<{ text: string; files: string[]; held: boolean; until: number; drawn: boolean; over: boolean } | null>(null);
  if (ai === "codex" && onItsWay) {
    const { until = since + STARTING_MS, drawn = false, over = false } = first.current ?? {};
    first.current = { text: onItsWay.text, files: onItsWay.files.map((f) => f.name), held: onItsWay.held, until, drawn, over };
  }
  const isStarting = useCallback(() => {
    const its = first.current;
    if (!its || its.over || keptNow.current.conversation !== null) return false;
    const screen = tileScreenNow(tileId);
    // Once the terminal had to show, it stays.
    its.over = its.held || Date.now() >= its.until || !startingCovers(screen, its.drawn);
    its.drawn ||= screen !== null;
    return !its.over;
  }, [tileId]);
  const [starting, setStarting] = useState(isStarting);
  const gone = !onItsWay;
  useEffect(() => {
    if (gone && first.current) first.current.until = Math.min(first.current.until, Date.now() + TAKEN_MS);
  }, [gone]);

  // Before the first paint: a question asked meanwhile is never covered.
  useLayoutEffect(() => {
    if (!front) return;
    setCover(coverOf(tileScreenNow(tileId)));
    setStarting(isStarting());
  }, [front, tileId, isStarting, gone, onItsWay?.held]);

  // The screen, on its own: a file slow to read never keeps a question covered.
  useEffect(() => {
    if (!front) return;
    const look = () => {
      const screen = tileScreenNow(tileId);
      const busy = screen?.working === true;
      const now = Date.now();
      setCover((was) => nextCover(was, screen, now));
      setAsks(screen?.decision === true);
      setWorking(busy);
      setStarting(isStarting());
      unclearFrom.current = keptNow.current.unclear ? (unclearFrom.current ?? now) : null;
      setUnclear(unclearFrom.current !== null && now - unclearFrom.current >= UNCLEAR_MS);
      // Codex's rows aren't measured: its answer comes whole.
      if (ai === "claude") setLive((was) => nextLive(was, screen ? beingWritten(screen.blockTail.split("\n")) : null, busy, keptNow.current.items, now));
    };
    look();
    const timer = window.setInterval(look, LOOK_MS);
    return () => clearInterval(timer);
  }, [front, tileId, ai, isStarting]);

  // The conversation.
  useEffect(() => {
    if (!front) return;
    let over = false;
    let fresh = true;
    let failed = 0;
    let timer = 0;
    const keep = (kept: Kept) => {
      keptNow.current = kept;
      setKept(kept);
    };
    const read = async () => {
      try {
        const got = await wallChatRead(ptyId, fresh, last);
        if (over) return;
        fresh = false;
        failed = 0;
        keep(merged(keptNow.current, got));
      } catch {
        if (over) return;
        fresh = true; // the next one asks for all of it
        failed += 1;
        if (failed === FAILS) keep(NOTHING_KEPT);
      }
      const here = tileOf(document.activeElement)?.dataset.tileId === tileId;
      timer = window.setTimeout(() => void read(), here || tileScreenNow(tileId)?.working === true ? LOOK_MS : IDLE_MS);
    };
    void read();
    return () => {
      over = true;
      clearTimeout(timer);
    };
  }, [front, tileId, ptyId, last]);

  const can = !cover.terminal && kept.conversation !== null;
  const asked = asks && cover.terminal;
  const covers = can || starting;
  const talk = kept.conversation;
  useEffect(() => setChatView(tileId, { can: covers, asks: asked, unclear, ...(talk ? { talk, carried: false } : {}) }), [tileId, covers, asked, unclear, talk]);

  // Ask another AI: under an answer that is over, or for a plan that waits.
  useConnectView((s) => s.byWorkspace);
  const tile = useTiles((s) => s.getTileByPtyId(ptyId));
  const passes = useWallAsk((s) => s.passes);
  const [plan, setPlan] = useState(false);
  const planAsks = ai === "claude" && front && asked;
  useEffect(() => {
    setPlan(false);
    if (!planAsks) return;
    let over = false;
    let timer = 0;
    const read = async () => {
      const a = await compareTileAnswer(ptyId, true).catch(() => null);
      if (over) return;
      setPlan(a?.planPending === true);
      timer = window.setTimeout(() => void read(), PLAN_MS);
    };
    void read();
    return () => {
      over = true;
      clearTimeout(timer);
    };
  }, [planAsks, ptyId]);
  const end = kept.items[kept.items.length - 1];
  const answered = can && !working && !live && end?.kind === "assistant" && end.done && !end.isError;
  const asking = useMemo(() => {
    const item = answered ? [...kept.items].reverse().find((i) => i.kind === "user") : undefined;
    return item?.kind === "user" ? passIn(passes, tileId, item.text) : undefined;
  }, [answered, kept.items, passes, tileId]);
  // What the orchestrator read stays with the AI the person agreed to.
  const mayAsk = front && !!tile && !tile.orchestrator && !inTeam(tile);
  // Sent back once, it is an answer like any other.
  const wentBack = asking && passes.some((p) => p.back && p.from === tileId && p.at > asking.at);
  const backTo = asking && !asking.back && !wentBack && isLive(asking.from) ? asking.from : null;
  useEffect(() => offerAsk(tileId, !mayAsk ? null : planAsks && plan ? { of: "plan", back: null } : answered ? { of: "answer", back: backTo } : null), [tileId, mayAsk, planAsks, plan, answered, backTo]);

  // Gone in the same drawing that has its text: never both.
  const writing = useMemo(() => (live && !alreadySaid(kept.items, live.rows) ? live : null), [live, kept.items]);
  const shown = front && covers && view.wanted === "chat";

  // The person took the terminal, or it asks: what still waits stays here.
  // Another page, or another chat, holds nothing (`wallChatSend.ts`).
  const took = front && (view.wanted === "terminal" || asked);
  useEffect(() => {
    if (took) cancelSend(tileId, "held");
  }, [took, tileId]);
  useEffect(keepChatTexts, []);
  useEffect(() => () => {
    if (!Object.values(useTiles.getState().byWorkspace).some((w) => w?.tiles.some((t) => t.id === tileId))) forgetAsk(tileId);
  }, [tileId]);

  // Behind the chat the terminal takes no key and no press.
  const mark = useRef<HTMLSpanElement | null>(null);
  useLayoutEffect(() => {
    const under = [...(mark.current?.parentElement?.children ?? [])].filter((el): el is HTMLElement => el instanceof HTMLElement && !el.classList.contains("wall-chat"));
    for (const el of under) {
      el.inert = shown;
      // The terminal's own layers stay in it: its scrollbar is on the 11th.
      el.style.isolation = shown ? "isolate" : "";
    }
    return () => {
      for (const el of under) {
        el.inert = false;
        el.style.isolation = "";
      }
    };
  }, [shown]);
  // The keyboard goes with what is shown, unless it is somewhere else.
  const face = !shown ? "terminal" : can ? "chat" : "starting";
  const was = useRef(face);
  const wasAsked = useRef(false);
  useEffect(() => {
    if (asked) wasAsked.current = true;
    if (was.current === face) return;
    was.current = face;
    if (shown && wasAsked.current) itCameBack();
    if (shown) wasAsked.current = false;
    const tile = mark.current?.closest<HTMLElement>("[data-tile-id]");
    const at = document.activeElement;
    // On its header it was put for a reason (`afterClose`), and the arrows stay
    // on the tabs they moved.
    const head = tile && headerOf(tile);
    if (!front || !tile || (at && at !== document.body && (!tile.contains(at) || head?.contains(at)))) return;
    tile.querySelector<HTMLElement>({ chat: ".wall-chat textarea", starting: ".wall-chat > ol", terminal: ".xterm-helper-textarea" }[face])?.focus();
  }, [shown, face, front, asked]);

  return (
    <>
      <span ref={mark} hidden />
      {shown && !can && first.current && <Starting text={first.current.text} files={first.current.files} says={working ? doingWords([], CHAT_AI[ai]) : `Starting ${CHAT_AI[ai]}…`} />}
      {shown && can && <Chat ai={ai} tileId={tileId} ptyId={ptyId} items={kept.items} earlier={kept.earlier} working={working} live={writing} onEarlier={() => setLast((n) => n + SHOWN)} />}
    </>
  );
}

/** The chat's text follows its terminal's size: a proportional letter looks as
 *  large as the terminal's one px up. */
const chatSize = (px: number) => ({ "--wall-chat-text": `${px + 1}px` }) as CSSProperties;
/** ⌘= / ⌘− / ⌘0, as in the terminal under it. */
function zoomed(e: ReactKeyboardEvent): void {
  const zoom = zoomKeyAction(e.nativeEvent);
  if (!zoom) return;
  e.preventDefault();
  zoomText("terminals", zoom);
}

function Starting({ text, files, says }: { text: string; files: string[]; says: string }) {
  return (
    <div className="wall wall-chat wall-chat--starting" style={chatSize(useTextSize("terminals"))} onKeyDown={zoomed}>
      <ol tabIndex={0} aria-label="Conversation">
        <Row row={{ kind: "user", id: "first", text, pastedImages: 0, files, queued: false }} who="" />
        <li className="wall-chat-line" role="status">{says}</li>
      </ol>
    </div>
  );
}

/** Said where only the terminal can go on. */
const inTerminal = (ai: ChatAi): readonly (string | null)[] => [CHAT_COMMAND, chatSays(CHAT_AI[ai]).notReady, targetDraftWords(ai)];

/** Between the header and the terminal: why a Codex terminal isn't a chat now,
 *  where the message is, and the first time it asks, that the chat comes back.
 *  One line at most. */
export function WallChatLine({ workspaceId, tileId, who, env }: { workspaceId: string; tileId: string; who: string; env: ShellEnvInfo | null }) {
  const view = useWallChatView((s) => chatViewOf(s, tileId));
  const chat = chatShows(view);
  // It takes a row from the terminal, which is drawn again: once there it stays
  // until the chat is back.
  const asked = useRef(false);
  if (chat || view.wanted !== "chat") asked.current = false;
  else if (view.asks && !knowsItComesBack()) asked.current = true;
  const unclear = view.unclear && !view.can && !view.asks && view.wanted === "chat";
  const says = chat ? null : unclear ? CHAT_UNCLEAR : view.going === "left" ? view.says : asked.current ? "Back to the chat after you answer" : null;
  const trust = useBox(workspaceId).unsent.some((u) => u.tileId === tileId && u.why === "trust");
  return (
    <>
      {!chat && <WallTrustLine workspaceId={workspaceId} tileId={tileId} who={who} />}
      {says && !trust && <div className="ux-tile-start-failed" role="status" data-ply-wall-chat-line={unclear ? "unclear" : "hint"}><span>{says}</span>{unclear && <CBtn size="sm" disabled={!env?.codexPath} onClick={(e) => { e.stopPropagation(); newChatFrom(tileId, env); }}>New chat</CBtn>}</div>}
    </>
  );
}

/** Another Codex chat where this one is, with its model: this one stays as it
 *  is, and its conversation is not taken up again. What was written in its
 *  chat and sent nowhere goes along. */
function newChatFrom(tileId: string, env: ShellEnvInfo | null): void {
  const from = Object.values(useTiles.getState().byWorkspace).flatMap((w) => w.tiles).find((t) => t.id === tileId);
  if (!from) return;
  const at = from.args?.indexOf("-m") ?? -1;
  const tile = openCodexTile(from.workspaceId, from.cwd, env, "codex", { args: at < 0 ? [] : from.args!.slice(at, at + 2) });
  if (!tile) return;
  const { draft, files, going, says, missed, talk } = chatViewOf(useWallChatView.getState(), tileId);
  if (going === "no" && (draft || files.length > 0)) {
    setChatView(tile.id, { draft, files, talk, carried: true, ...(missed ? { says, missed } : {}) });
    setChatView(tileId, { draft: "", files: [], says: null });
  }
  showNewTile(tile);
}

/** The same line once the program ended, with a message still to send. */
export function WallChatEnded({ tileId }: { tileId: string }) {
  const missed = useWallChatView((s) => chatViewOf(s, tileId).missed);
  return missed && <div className="ux-tile-start-failed" role="status" data-ply-wall-chat-line="ended"><span>{notSentEnded(missed)}</span></div>;
}

function Chat({ ai, tileId, ptyId, items, earlier, working, live, onEarlier }: {
  ai: ChatAi; tileId: string; ptyId: string; items: readonly WallChatItem[]; earlier: number; working: boolean; live: Live | null; onEarlier: () => void;
}) {
  const who = CHAT_AI[ai];
  const orchestrates = useTiles((s) => { const t = s.getTileByPtyId(ptyId); return t?.orchestrator ? t.workspaceId : null; });
  // Then the one black button is the proposal's.
  const proposes = useOrchestrator((s) => !!orchestrates && !!(s.byWorkspace[orchestrates]?.proposal || s.byWorkspace[orchestrates]?.team));
  const stopped = useOrchestratorUsage((s) => !!orchestrates && limitReached(s.byWorkspace[orchestrates]));
  const asked = useMemo(() => items.filter((i) => i.kind === "user").length, [items]);
  const rows = useMemo(() => chatRows(items), [items]);
  const passes = useWallAsk((s) => s.passes);
  const list = useRef<HTMLOListElement | null>(null);
  const atEnd = useRef(true);
  const at = useRef(0);
  const px = useTextSize("terminals");
  useLayoutEffect(() => {
    if (atEnd.current && list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [rows, working, live, px]);
  // Larger or smaller text: whoever reads further up stays about there.
  const drawn = useRef(px);
  useLayoutEffect(() => {
    if (drawn.current === px) return;
    drawn.current = px;
    if (!atEnd.current && list.current) list.current.scrollTop = at.current * list.current.scrollHeight;
  }, [px]);
  const names = useMemo(() => chatNames((path) => chatNamesFile(tileId, path), (word) => openFileWord(tileId, word)), [tileId]);
  useEffect(() => names.on(list.current!), [names]);
  // What Claude did may have made a file it had named before.
  useEffect(() => {
    if (!working) names.again();
  }, [names, working]);
  // A narrower chat, or a taller box under it: still on the last message.
  useEffect(() => {
    const el = list.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const sized = new ResizeObserver(() => {
      if (atEnd.current) el.scrollTop = el.scrollHeight;
    });
    sized.observe(el);
    return () => sized.disconnect();
  }, []);
  const [over, setOver] = useState(false);
  // Words dropped in the field go where they are dropped, by themselves.
  const its = (e: DragEvent) => acceptsDrag(e, TERMINAL_DROP_KINDS)
    && !((e.target as HTMLElement).tagName === "TEXTAREA" && !e.dataTransfer.types.some((t) => t === "Files" || t === "application/x-atelier-path"));
  const drop = {
    "data-over": over || undefined,
    "data-drop-zone": "wall-chat",
    "data-drop-accepts": acceptsAttr(TERMINAL_DROP_KINDS),
    onDragOver: (e: DragEvent<HTMLElement>) => {
      if (!its(e)) return setOver(false);
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      setOver(true);
    },
    onDragLeave: (e: DragEvent<HTMLElement>) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false),
    onDrop: (e: DragEvent<HTMLElement>) => {
      setOver(false);
      if (!its(e)) return;
      e.preventDefault();
      e.stopPropagation();
      dropOnChat(tileId, e.dataTransfer);
      e.currentTarget.querySelector("textarea")?.focus();
    },
  };
  return (
    <Names.Provider value={names}>
      <div className="wall wall-chat" style={chatSize(px)} onKeyDown={zoomed} {...drop}>
        <ol ref={list} tabIndex={0} aria-label="Conversation" onScroll={(e) => {
          const el = e.currentTarget;
          at.current = el.scrollTop / el.scrollHeight;
          atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}>
          {earlier > 0 && <li><WallButton look="quiet" onClick={() => { atEnd.current = false; onEarlier(); }}>Show earlier messages</WallButton></li>}
          {rows.length === 0 && !working && <li className="wall-chat-line">{orchestrates ? "Ask what happened in this project’s chats." : `Write what you want ${who} to do.`}</li>}
          {rows.map((r) => <Row key={r.id} row={r} who={who} pass={r.kind === "user" ? passIn(passes, tileId, r.text) : undefined} />)}
          {live ? (
            <li className="wall-chat-live">
              <p role="status">{who} is writing</p>
              <pre aria-hidden="true">{live.rows.join("\n")}</pre>
            </li>
          ) : working && <li className="wall-chat-line" role="status">{doingWords(items, who)}</li>}
          <WallAsk tileId={tileId} />
        </ol>
        {orchestrates && <OrchestratorNotes workspaceId={orchestrates} />}
        <Box ai={ai} tileId={tileId} ptyId={ptyId} working={working} asks={!!orchestrates} proposes={proposes} stopped={stopped} onSend={() => { atEnd.current = true; }} />
        {orchestrates && <OrchestratorLimit workspaceId={orchestrates} asked={asked} />}
      </div>
    </Names.Provider>
  );
}

/** A conversation nobody is in: as it was drawn, with no box and no terminal. */
export function PastChat({ items, earlier, onEarlier }: { items: readonly WallChatItem[]; earlier: number; onEarlier: () => void }) {
  const rows = useMemo(() => chatRows(items), [items]);
  return (
    <div className="wall-chat wall-chat--past" style={chatSize(useTextSize("terminals"))} onKeyDown={zoomed}>
      <ol tabIndex={0} aria-label="Conversation">
        {earlier > 0 && <li><WallButton look="quiet" onClick={onEarlier}>Show earlier messages</WallButton></li>}
        {rows.map((r) => <Row key={r.id} row={r} who={CHAT_AI.claude} />)}
      </ol>
    </div>
  );
}

const WHAT_HAPPENED = "What happened?";

const Names = createContext<ChatNames | null>(null);

/** Text that isn't React's, so that the files it names can be pressed.
 *  `whole`: all of it is one file's path. */
function NamedText({ text, whole }: { text: string; whole: boolean }) {
  const names = useContext(Names);
  const el = useRef<HTMLSpanElement | null>(null);
  useLayoutEffect(() => {
    el.current!.textContent = text;
    return names?.add(el.current!);
  }, [names, text]);
  return <span ref={el} data-whole={whole ? "" : undefined} />;
}

function Said({ text }: { text: string }) {
  return <MarkdownText text={text} onDrawn={useContext(Names)?.add} />;
}

/** `stopped`: the day's questions are used. `asks`: the orchestrator's, whose usual question is one press. */
function Box({ ai, tileId, ptyId, working, asks, proposes, stopped, onSend }: { asks: boolean; stopped: boolean; proposes: boolean; ai: ChatAi; tileId: string; ptyId: string; working: boolean; onSend: () => void }) {
  const { draft, files, reading, going, says } = useWallChatView((s) => chatViewOf(s, tileId));
  const who = CHAT_AI[ai];
  const busy = going === "sending" || going === "waiting" || going === "written";
  const send = () => {
    if (stopped) return;
    onSend();
    void sendFromChat(tileId, ptyId);
  };
  const enter = useHeldEnter(!busy && (draft.trim() !== "" || files.length > 0));
  const line = enter.held ? ENTER_HELD : going === "waiting" ? `Waiting for ${who} to be ready…` : says;
  return (
    <form onSubmit={(e) => {
      e.preventDefault();
      send();
      // Send pressed with the mouse: the next words are for here too. At once,
      // so that it never comes back from where the person goes after.
      if (lastInput() === "mouse") e.currentTarget.querySelector("textarea")?.focus({ preventScroll: true });
    }}>
      {line && (
        <div className="wall-chat-says">
          <p role="status">{line}</p>
          {going === "unsure" && <WallButton look="quiet" onClick={() => sendAgain(tileId)}>Send again</WallButton>}
          {(going === "unsure" || inTerminal(ai).includes(line)) && <WallButton look="quiet" onClick={() => setChatView(tileId, { wanted: "terminal" })}>Open the terminal</WallButton>}
        </div>
      )}
      <WallBoxFiles files={files} onRemove={going === "no" ? (path) => takeFromChat(tileId, path) : null} />
      <div className="wall-chat-box">
        <textarea {...noCorrection} {...enter.field} value={draft} rows={Math.min(8, draft.split("\n").length)} readOnly={busy} aria-label={`Message to ${who}`} placeholder={asks ? "Ask about this project’s chats" : `Message ${who}`}
          onChange={(e) => setChatView(tileId, { draft: e.target.value, ...(going === "no" ? { says: null } : {}) })}
          onPaste={(e) => {
            const pasted = pastedFilesToAttach(Array.from(e.clipboardData?.types ?? []), Array.from(e.clipboardData?.files ?? []));
            if (pasted.length === 0) return;
            e.preventDefault();
            void filesToChat(tileId, pasted, true);
          }}
          onKeyDown={(e) => {
            if (enter.holds(e)) return;
            // An input method's Enter only ends its word (229: WebKit's code for it).
            if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return;
            e.preventDefault();
            if (!e.repeat) send();
          }} />
        {going === "waiting" ? <WallButton onClick={() => cancelSend(tileId, "cancelled")}>Cancel</WallButton>
          : working ? <WallButton onClick={() => void stopChat(tileId, ptyId)}>Stop</WallButton>
          : asks && draft.trim() === "" && files.length === 0 ? <WallButton disabled={stopped || going !== "no"} onClick={() => { setChatView(tileId, { draft: WHAT_HAPPENED, says: null }); send(); }}>{WHAT_HAPPENED}</WallButton>
          : <WallButton look={proposes ? undefined : "main"} type="submit" disabled={stopped || going !== "no" || reading > 0 || (draft.trim() === "" && files.length === 0)}>Send</WallButton>}
      </div>
    </form>
  );
}

/** What another chat sent here: the person's words, and the rest behind Show. */
function Passed({ pass, text }: { pass: AskPass; text: string }) {
  const [all, setAll] = useState(false);
  return (
    <p>
      {all ? text.trim() : pass.lead}
      <span className="wall-chat-with">
        {wentWith(pass.fromVendor, pass.withQuestion)}
        <WallButton look="quiet" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Hide" : "Show"}</WallButton>
      </span>
    </p>
  );
}

const Row = memo(function Row({ row, who, pass }: { row: WallChatRow; who: string; pass?: AskPass }) {
  switch (row.kind) {
    case "user": {
      if (pass) return <li className="wall-chat-you"><Passed pass={pass} text={row.text} /></li>;
      const { words, files } = saidFiles(saidWords(row.text), row.pictures ?? [], row.pastedImages);
      return (
        <li className="wall-chat-you">
          {words && <p>{words}</p>}
          {files.map((f, n) => (f.picture && f.path ? <WallChatPicture key={f.path} path={f.path} name={f.name} /> : <small key={f.path ?? n} title={f.path ? fileTitle(f.path) : undefined}>{f.path ? f.name : pictureUnread("")}</small>))}
          {row.files.map((f) => <small key={f}>{f}</small>)}
        </li>
      );
    }
    case "assistant":
      return row.isError ? <li className="wall-chat-line">{row.text}</li> : <li className="wall-chat-said"><Said text={row.text} /></li>;
    case "did":
      return (
        <li className="wall-chat-line">
          <details>
            <summary>{didWords(row.tools)}</summary>
            <ul>{row.tools.map((t) => <li key={t.id}>{toolName(t)}{t.detail && <>: {namesFiles(t) ? <NamedText text={t.detail} whole={ofFile(t)} /> : detailWords(t)}</>}{toolOutcome(t)}</li>)}</ul>
          </details>
        </li>
      );
    case "shell":
      return (
        <li className="wall-chat-line">
          <details>
            <summary>You ran {row.command}</summary>
            <pre>{row.output}</pre>
          </details>
        </li>
      );
    default:
      return <li className="wall-chat-line">You stopped {who}</li>;
  }
});
