import "./wallChatBar.css";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CLOSE_FILES, FILES, notSavedWords } from "../../lib/chatFiles";
import { changedWords } from "../../lib/chatChanges";
import type { ConnectTileBadge } from "../../lib/connectActivity";
import type { TileStatusLine } from "../../lib/tileStatusLine";
import { machineWords, windowDragRegion } from "../../lib/platform";
import { useReadChatChanges } from "../../store/chatChanges";
import { useFilesWhere, useUnsavedIn } from "../../store/chatFiles";
import { openWallChat } from "../../store/openWallItem";
import { useTeamNames } from "../../store/teamNames";
import { focusTile, focusTileAfter, toggleExpandTile } from "../../store/tileActions";
import { useTiles, type Tile } from "../../store/tileStore";
import { useUi } from "../../store/uiStore";
import { useWallBar } from "../../store/wallBar";
import { besideOff, openChatBeside } from "../../store/wallBeside";
import { chatShows, chatViewOf, setChatView, useWallChatView } from "../../store/wallChatView";
import { useWallOpen, wallChatIn } from "../../store/wallOpen";
import { useChangedWhere } from "../chatChanges/ChatChanges";
import { useCopyMark } from "../CopyTileMark";
import { useSameFolder } from "../SameFolderChip";
import { skillDriftWords, useSkillDrift } from "../SkillDriftNotice";
import { TileAccountMenu } from "../TileAccountMenu";
import { Icon, type MenuItem } from "../ux";
import { StateMark, WallButton, WallTabs, type WallStateInput } from "../wall";
import { orchestratorItems } from "./Orchestrator";
import { useAskPlan } from "./WallAsk";

const NONE: readonly string[] = [];
const TABS = [{ id: "chat", label: "Chat" }, { id: "terminal", label: "Terminal" }] as const;
/** The element the two tabs switch: the tile's own body. */
export const chatPanelId = (tileId: string) => `chat-panel-${tileId}`;
type WallState = WallStateInput["state"];
type Page = "beside" | "team" | "account" | null;

interface ChatBarProps {
  tile: Tile;
  called: string;
  /** The name while it is being changed. */
  renaming: ReactNode;
  /** The AI, and its account where there is more than one. */
  who: string;
  line: TileStatusLine & { shape?: WallState };
  /** In the place of the state while the person speaks to it. */
  dictation: ReactNode;
  /** What starts it again, once its program ended. */
  ended: ReactNode;
  /** The other accounts it can go on with, asked for as their list opens. */
  accounts: { items: MenuItem[]; onOpen: () => void; words: string } | null;
  /** Whether another chat works in its folder (`useSameFolder`). */
  folder: Parameters<typeof useSameFolder>[0];
  connect: { number?: number; badge?: ConnectTileBadge; open?: () => void };
  /** Other things this chat is part of, in words. */
  partOf: readonly { label: string; hint?: string }[];
  onRename: (() => void) | null;
  onOwnName: (() => void) | null;
  onClose: () => void;
}

/** Over a chat open on the Wall: its name, its state, Chat and Terminal, and
 *  everything else in the ⋯. Alone it is the end of the page's own row
 *  ("Project › Wall › name"); beside others each has one. */
export function ChatBar(props: ChatBarProps) {
  const { tile, called, renaming, who, line, dictation, ended } = props;
  const slot = useWallBar((s) => s.slot[tile.workspaceId] ?? null);
  // The name that was being changed had the keyboard.
  const was = useRef(false);
  const editing = renaming !== null;
  useEffect(() => {
    if (was.current && !editing && document.activeElement === document.body) focusTileAfter(tile.id);
    was.current = editing;
  }, [editing, tile.id]);
  const aside = useWallOpen((s) => (s.byWorkspace[tile.workspaceId]?.length ?? 0) > 1 && wallChatIn(s, tile.workspaceId) !== tile.id);
  // Any other state is said by its words.
  const shape = line.shape ?? ({ running: "working", asks: "needs-you" } as const)[line.tone as "running" | "asks"] ?? "quiet";
  const bar = (
    <div className={slot ? "wall wall-chat-bar wall-chat-bar--page" : "wall wall-chat-bar"} data-header-of={tile.id} data-aside={aside || undefined} data-tauri-drag-region={slot ? windowDragRegion() : undefined}>
      <div className="wall-chat-bar-name">
        {slot && <Icon name="opens" size="sm" />}
        {renaming ?? <span className="wall-chat-name" title={`${called}\n${machineWords(tile.cwd)}`} aria-current={slot ? "page" : undefined}>{called}</span>}
      </div>
      {dictation ?? (
        <span className="wall-chat-state" role="status" data-turn={line.tone === "asks" || undefined} title={line.title ?? `${who} · ${line.text}`}>
          <StateMark state={shape} />
          <span>{who} · {line.text}</span>
        </span>
      )}
      {ended ?? <ChatTabs tileId={tile.id} kind={tile.kind} />}
      <ChatMenu {...props} />
    </div>
  );
  return slot ? createPortal(bar, slot) : bar;
}

/** None while only the terminal can be shown: a question is answered there. */
function ChatTabs({ tileId, kind }: { tileId: string; kind: Tile["kind"] }) {
  const view = useWallChatView((s) => chatViewOf(s, tileId));
  const chat = chatShows(view);
  if ((kind !== "claude" && kind !== "codex") || !view.can || (!chat && view.going === "left")) return null;
  return (
    <WallTabs label="What is shown" size="bar" panelId={chatPanelId(tileId)} tabs={TABS} value={chat ? "chat" : "terminal"}
      onChange={(wanted, by) => {
        setChatView(tileId, { wanted });
        // Pressed, the next words are for it; the arrows stay on the tabs.
        if (by === "press") focusTile(tileId);
      }} />
  );
}

function ChatMenu({ tile, called, accounts, folder, connect, partOf, onRename, onOwnName, onClose }: ChatBarProps) {
  const ws = tile.workspaceId;
  const button = useRef<HTMLButtonElement | null>(null);
  const [at, setAt] = useState<DOMRect | null>(null);
  const [page, setPage] = useState<Page>(null);
  const close = useCallback((refocus: boolean) => {
    setAt(null);
    setPage(null);
    if (refocus) button.current?.focus();
  }, []);

  const where = useFilesWhere(tile);
  const unsaved = useUnsavedIn(ws, tile.cwd).length;
  const filesOpen = useUi((s) => s.readingPanel[ws]?.filesOf === tile.id);
  const changes = useReadChatChanges(tile);
  const changedIn = useChangedWhere(tile);
  const changesOpen = useUi((s) => s.readingPanel[ws]?.changesOf === tile.id);
  const plan = useAskPlan(tile.id);
  // Beside one of a team, a chat of none has no team.
  const mates = useWallBar((s) => (s.mates[ws]?.chats.some((c) => c.tileId === tile.id) ? s.mates[ws]! : null));
  const front = useWallOpen((s) => s.byWorkspace[ws] ?? NONE);
  const off = useWallOpen((s) => besideOff(s, ws));
  const tiles = useTiles((s) => s.byWorkspace[ws]?.tiles);
  const teamName = useTeamNames();
  const sameFolder = useSameFolder(folder);
  const copy = useCopyMark(tile);
  const drift = useSkillDrift(tile.kind === "claude" || tile.kind === "codex" ? tile.ptyId : null);

  const chat = tile.kind !== "shell";
  const others = (tiles ?? []).filter((t) => !t.pendingClose && !front.includes(t.id));
  const back: MenuItem = { label: "Back", stays: true, onSelect: () => setPage(null) };
  const goTo = (to: Page) => ({ stays: true, onSelect: () => setPage(to) });
  const panel = (open: boolean, show: () => void) => () => (open ? useUi.getState().closeReadingPanel(ws) : show());

  const first: MenuItem[] = [];
  if (chat && !tile.orchestrator) {
    if (where) first.push({ label: filesOpen ? CLOSE_FILES : unsaved > 0 ? notSavedWords(unsaved) : FILES, title: where, onSelect: panel(filesOpen, () => useUi.getState().openChatFiles(ws, tile.id)) });
    if (changes && (changes.count > 0 || changesOpen)) first.push({ label: changesOpen ? "Close what changed" : changedWords(changes.count, changedIn), onSelect: panel(changesOpen, () => useUi.getState().openChatChanges(ws, tile.id)) });
  }
  if (plan) first.push(plan);

  const around: MenuItem[] = [];
  const { badge, number } = connect;
  if (connect.open && (badge || number !== undefined)) {
    around.push({
      label: "Linked chats",
      value: badge ? badge.label + (badge.age ? ` · ${badge.age}` : "") : "None",
      title: badge?.detail,
      ...(number === undefined ? {} : { hint: `Connect calls this chat #${number}.` }),
      onSelect: connect.open,
    });
  }
  if (mates) around.push({ label: "Chats of the team", value: String(mates.chats.length), ...goTo("team") });
  if (others.length > 0) around.push({ label: "Open beside", disabled: off !== null, ...(off ? { hint: off } : {}), ...goTo("beside") });
  if (front.length > 1) around.push({ label: "Back to the Wall", onSelect: () => toggleExpandTile(ws, tile.id) });

  const own: MenuItem[] = [];
  if (onRename) own.push({ label: "Rename", onSelect: onRename });
  if (onOwnName) own.push({ label: "Use the automatic name", onSelect: onOwnName });
  if (accounts) own.push({ label: "Continue on another account", title: accounts.words, stays: true, onSelect: () => { accounts.onOpen(); setPage("account"); } });
  if (tile.orchestrator) own.push(...orchestratorItems(ws));

  const about: MenuItem[] = partOf.map((p) => ({ ...p, disabled: true, onSelect: () => {} }));
  if (copy) {
    about.push({ label: "In its own copy", hint: copy.copy.name, title: machineWords(copy.copy.path), disabled: true, onSelect: () => {} });
    if (copy.hold === "running") about.push({ label: "Setting up…", disabled: true, onSelect: () => {} });
    else if (copy.hold) about.push({ label: copy.hold === "approval" ? "Allow its setup and run it" : "Try its setup again", hint: copy.reason, disabled: copy.retrying, onSelect: copy.retry });
  }
  if (sameFolder) about.push({ label: sameFolder.words, onSelect: sameFolder.toggle });
  if (drift.length > 0) about.push({ label: "Skill updated", hint: `${skillDriftWords(drift)}. Open a new chat to use the new version.`, disabled: true, onSelect: () => {} });

  const all = [first, around, own, about, [{ label: chat ? "Close chat" : "Close terminal", onSelect: onClose }] as MenuItem[]].filter((g) => g.length > 0);
  const items: MenuItem[] = page === "beside" ? [back, { heading: "Open beside" }, ...others.map((t): MenuItem => ({
      label: teamName(t) ?? t.label, profile: { id: t.id, detail: "" }, onSelect: () => void openChatBeside(ws, t.id),
    }))]
    : page === "team" && mates ? [back, { heading: mates.name }, ...mates.chats.map((c): MenuItem => ({
      label: c.label, profile: { id: c.id, detail: "" }, checked: !!c.tileId && front.includes(c.tileId), onSelect: () => openWallChat(ws, c.tileId),
    }))]
    : page === "account" && accounts ? [back, ...accounts.items]
    : all.flatMap((g, i) => (i ? ["divider" as const, ...g] : g));

  // What only the menu says now, and somebody should look at.
  const look = copy?.hold === "failed" || copy?.hold === "approval" || sameFolder !== null || drift.length > 0 || badge?.long === true || (unsaved > 0 && !filesOpen);
  return (
    <>
      <WallButton look="quiet" ref={(el) => { button.current = el; if (sameFolder) sameFolder.button.current = el; }} data-chat-more="" data-chat-files-open={tile.id}
        aria-label={look ? `More for ${called}, something to look at` : `More for ${called}`} aria-haspopup="menu" aria-expanded={at !== null}
        onClick={(e) => {
          e.stopPropagation();
          if (at) return close(false);
          setAt(e.currentTarget.getBoundingClientRect());
        }}>
        <Icon name="more" />
        {look && <span className="wall-chat-bar-dot" aria-hidden="true" />}
      </WallButton>
      {at && <TileAccountMenu anchor={at} items={items} label={`More for ${called}`} trigger={button} onClose={close} page={page ?? "first"} />}
      {sameFolder?.popover}
    </>
  );
}
