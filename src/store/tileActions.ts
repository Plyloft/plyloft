import { ptyShellAlone, type ShellEnvInfo } from "../ipc";
import { closeAllAsks, closeAllQuestion, closeAsks, closeAsksOnlyForDraft, type CloseFacts } from "../lib/tileClose";
import { useAgents } from "./agentStore";
import { noteChosen } from "../lib/heldEnter";
import { afterClose } from "../lib/hiddenFocus";
import { HEADER, tileOf } from "../lib/tileHeader";
import { lastInput, lastWasEnter } from "../lib/lastInput";
import { newTileKindFor, type NewTileKind } from "../lib/newTileKind";
import { adjacentTile } from "../lib/tileNav";
import { wallOn } from "../lib/settingsShape";
import { visibleModalOpen } from "../lib/visibleModal";
import { confirmSheet } from "./confirmStore";
import { openCodexTile } from "./openCodexTile";
import { isWallChatCovered } from "./onScreen";
import { openProjectWall } from "./projectsPage";
import { useSettings } from "./settingsStore";
import { tilesInGridOrder, useTiles, type Tile } from "./tileStore";
import { effectiveCenterMode, openCenterMode, useUi } from "./uiStore";
import { besideWallChat, noteWallChat, setWallOpen, takeWallBack, useWallOpen, wallChatOf, wallOpenOf } from "./wallOpen";
import { chatViewOf, useWallChatView } from "./wallChatView";
import { useWorkspaces } from "./workspaceStore";

/**
 * QoL 1.168 block 3 (D1, A1, D4, D8): what the member does to tiles from
 * anywhere — open one, show one, move between them, close them — lands on
 * Terminals with the keyboard in the tile. One module, so ⌘T, ⌘K, the
 * sidebar, the Inbox, Resume… and the tile's own buttons all do the same.
 *
 * Focus follows a member's action only, never a background event: every
 * caller here is a click or a key.
 */

// ── Focus ────────────────────────────────────────────────────────────────

/** How long a focus request keeps trying: a new tile's terminal mounts a
 *  frame or two after its tile, a workspace not yet warmed takes longer, and
 *  a hidden host (`visibility: hidden`) refuses focus until it is shown. */
const FOCUS_TRY_FRAMES = 150;
/** Held this many frames in a row: a closing palette or menu, which gives
 *  focus back to where it was, has had its turn. */
const FOCUS_HOLD_FRAMES = 3;

let focusSeq = 0;
/** The tile each workspace last had the keyboard in. */
const lastFocused = new Map<string, string>();
let tracking = false;

function trackFocus(): void {
  if (tracking || typeof document === "undefined") return;
  tracking = true;
  document.addEventListener(
    "focusin",
    (e) => {
      const el = tileOf(e.target instanceof Element ? e.target : null);
      const id = el?.dataset.tileId;
      const ws = el?.dataset.tileWorkspace;
      if (!id || !ws) return;
      lastFocused.set(ws, id);
      noteWallChat(ws, id);
    },
    true,
  );
  // A press anywhere on a chat in front on the Wall makes it the current one.
  // On what takes no focus (its header) the keyboard goes in with it.
  document.addEventListener(
    "pointerdown",
    (e) => {
      const at = e.target instanceof Element ? e.target : null;
      const its = tileOf(at);
      const { tileId, tileWorkspace } = its?.dataset ?? {};
      if (!at || !its?.matches(".tile--front") || !tileId || !tileWorkspace || e.button !== 0) return;
      noteWallChat(tileWorkspace, tileId);
      if (at.closest(HEADER) && !at.closest("button, a, input, [role], [tabindex]:not(.tile-header, .wall-chat-bar)")) focusTile(tileId);
    },
    true,
  );
}
trackFocus();

const tileSelector = (tileId: string) => `[data-tile-id="${CSS.escape(tileId)}"]`;
function tileElement(tileId: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(tileSelector(tileId));
}

/** Where the keyboard goes inside a tile: the box of a chat drawn over its
 *  terminal (the Wall), xterm's input, a Codex chat's
 *  composer, else the tile itself. */
function tileFocusTarget(tileEl: HTMLElement): HTMLElement {
  return (
    tileEl.querySelector<HTMLElement>(".wall-chat textarea") ??
    tileEl.querySelector<HTMLElement>(".xterm-helper-textarea") ??
    tileEl.querySelector<HTMLElement>("textarea:not([disabled])") ??
    tileEl
  );
}

/** Something on screen holds the keyboard, and a focus request waits
 *  behind it: a sheet, the ⌘K palette, an open menu. */
export function keyboardHeld(): boolean {
  if (visibleModalOpen()) return true;
  if (document.querySelector(".palette-backdrop")) return true;
  return [...document.querySelectorAll<HTMLElement>('[role="menu"]')].some(
    (m) => m.getClientRects().length > 0 && getComputedStyle(m).visibility !== "hidden",
  );
}

function isEditable(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName.toLowerCase();
  return tag === "textarea" || (tag === "input" && (el as HTMLInputElement).type !== "button");
}

const MODIFIER_KEYS = new Set(["Meta", "Control", "Shift", "Alt", "AltGraph", "CapsLock", "Fn"]);

/** QoL 1.168 (H2): a focus request gives way to what the member does next. */
export function focusRequestYields(
  e: { key: string; metaKey: boolean; ctrlKey: boolean; target: EventTarget | null },
  target: HTMLElement | null,
): boolean {
  if (MODIFIER_KEYS.has(e.key)) return false;
  // A shortcut (⌘P, ⌘K…) is the member going somewhere else.
  if (e.metaKey || e.ctrlKey) return true;
  // Typing into a field of their own; keys that reach nothing (the body)
  // were meant for the tile, so the request goes on.
  return isEditable(e.target) && e.target !== target;
}

/** Keep trying `find()`'s element until it holds focus for a few frames, or
 *  give up. It waits behind a sheet, the palette or a menu; a newer
 *  request, a click, a shortcut or typing into another field, and focus
 *  moving into another field once nothing held the keyboard, cancel it. */
function focusSoon(find: () => HTMLElement | null): void {
  if (typeof window === "undefined") return;
  const seq = ++focusSeq;
  let tries = 0;
  let held = 0;
  let cancelled = false;
  let target: HTMLElement | null = null;
  /** The last frame saw nothing holding the keyboard: a focus move from
   *  now on is the member's (a closing palette giving focus back is not). */
  let free = false;
  const cancel = () => {
    cancelled = true;
  };
  const onKey = (e: KeyboardEvent) => {
    if (focusRequestYields(e, target)) cancelled = true;
  };
  const onFocusIn = (e: FocusEvent) => {
    if (free && e.target !== target && isEditable(e.target)) cancelled = true;
  };
  const stop = () => {
    window.removeEventListener("pointerdown", cancel, { capture: true });
    window.removeEventListener("keydown", onKey, { capture: true });
    document.removeEventListener("focusin", onFocusIn, { capture: true });
  };
  window.addEventListener("pointerdown", cancel, { capture: true });
  document.addEventListener("focusin", onFocusIn, { capture: true });
  let first = true;
  const step = () => {
    // The key that asked is over by now; the next one is the member's.
    if (first) {
      first = false;
      window.addEventListener("keydown", onKey, { capture: true });
    }
    if (cancelled || seq !== focusSeq || tries++ > FOCUS_TRY_FRAMES) {
      stop();
      return;
    }
    const blocked = keyboardHeld();
    const el = blocked ? null : find();
    target = el;
    if (el && document.activeElement !== el) {
      held = 0;
      try {
        el.focus({ preventScroll: true });
      } catch {
        // ignore
      }
    }
    free = !blocked;
    if (el && document.activeElement === el) held += 1;
    if (held >= FOCUS_HOLD_FRAMES) {
      stop();
      return;
    }
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/** 1.173.0 A3 (walk fix): a tile was asked for — Terminals shows its grid
 *  (Copies, drawn over it, closes). Detail: the tile's id. */
export const TILE_SHOWN_EVENT = "ply:tile-shown";

/** The keyboard into a tile's terminal (or chat composer). */
export const focusTile = (tileId: string): void => focusIn(tileId, tileFocusTarget);

/** The same, for the chat the person chose: an Enter there sends at once. */
export function focusChosen(tileId: string): void {
  noteChosen(tileSelector(tileId));
  focusTile(tileId);
}

/** The keyboard in the tile that stays, another one closed (`afterClose`). */
const focusTileLeft = (tileId: string): void => focusIn(tileId, (el) => {
  const field = tileFocusTarget(el);
  const to = afterClose(field);
  return to === field ? field : quietFocus(to) ?? field;
});

/** The same, for what isn't always closed with Enter: where it was, if it wasn't. */
export const focusTileAfter = (tileId: string): void => (lastWasEnter() ? focusTileLeft : focusTile)(tileId);

function focusIn(tileId: string, place: (tile: HTMLElement) => HTMLElement): void {
  window.dispatchEvent(new CustomEvent<string>(TILE_SHOWN_EVENT, { detail: tileId }));
  focusSoon(() => {
    const el = tileElement(tileId);
    if (!el) return null;
    const ws = el.dataset.tileWorkspace;
    // Back on a Wall whose file lies over the chat: what is typed would go
    // where nobody sees it.
    if (ws && onItsWall(ws) && isWallChatCovered(ws, tileId)) return el.closest(".ux-reading-split")?.querySelector<HTMLElement>(":scope > aside") ?? null;
    const target = place(el);
    if (target === el && !el.hasAttribute("tabindex")) el.setAttribute("tabindex", "-1");
    return target;
  });
}

/** The tile the keyboard is in now, if it is one of `workspaceId`'s. */
function tileWithFocus(workspaceId: string): string | null {
  const el = tileOf(document.activeElement);
  return el && el.dataset.tileWorkspace === workspaceId ? (el.dataset.tileId ?? null) : null;
}

function liveTiles(workspaceId: string): Tile[] {
  const ws = useTiles.getState().byWorkspace[workspaceId];
  return tilesInGridOrder(ws?.tiles ?? [], ws?.gridOrder).filter((t) => !t.pendingClose);
}

const onItsWall = (workspaceId: string) => effectiveCenterMode(useUi.getState().centerMode, workspaceId) === "wall";

/** The tile the keyboard commands act on: on the Wall the open chat it is in;
 *  in Terminals the one with focus, else the
 *  expanded one, else the last one focused, else the first. */
export function currentTileId(workspaceId: string): string | null {
  if (onItsWall(workspaceId)) return wallChatOf(workspaceId);
  const tiles = liveTiles(workspaceId);
  if (tiles.length === 0) return null;
  const has = (id: string | null | undefined) => (id && tiles.some((t) => t.id === id) ? id : null);
  return (
    has(tileWithFocus(workspaceId)) ??
    has(useTiles.getState().byWorkspace[workspaceId]?.expandedTileId) ??
    has(lastFocused.get(workspaceId)) ??
    tiles[0].id
  );
}

/**
 * After a workspace switch (⌘1–9, ⌘K): the keyboard goes into that
 * workspace's page, not the sidebar — the current tile on Terminals, the
 * editor on Code, the page itself anywhere else.
 */
export function focusActivePane(workspaceId: string): void {
  const mode = effectiveCenterMode(useUi.getState().centerMode, workspaceId);
  if (mode === "terminals" || mode === "wall") {
    const id = currentTileId(workspaceId);
    if (id) {
      focusTile(id);
      return;
    }
    if (mode === "wall") return focusWallItem(workspaceId, null);
  }
  focusSoon(() => {
    if (useWorkspaces.getState().activeId !== workspaceId) return null;
    if (mode === "code") {
      const editor = document.querySelector<HTMLElement>(".center-mode-sticky:not(.hidden) .cm-content");
      if (editor) return editor;
    }
    const host = [...document.querySelectorAll<HTMLElement>(".center-mode-host:not(.hidden), .center-card-host:not(.hidden)")].find(
      (h) => !h.querySelector(".center-mode-host"),
    );
    const page = host?.querySelector<HTMLElement>("main") ?? host ?? null;
    if (page && !page.hasAttribute("tabindex")) page.setAttribute("tabindex", "-1");
    return page;
  });
}

/** The keyboard as a project's Wall opens from Projects: its Map's tab where it
 *  opens on that, else its first tile, else the box, once what was written in it is read, else the page. */
export function focusWallStart(workspaceId: string): void {
  let waits = 120;
  focusSoon(() => {
    const page = document.querySelector<HTMLElement>(".center-mode-wall");
    if (!page || useWorkspaces.getState().activeId !== workspaceId) return null;
    const now = document.activeElement;
    if (now instanceof HTMLElement && now !== document.body && now !== page && !now.matches(".wall-act")) return now;
    if (onMap(page)) return mapPlace(page);
    // The bar's buttons come before the tiles in the page.
    const tile = page.querySelector<HTMLElement>(".wall-tile-open");
    if (tile) return tile;
    const box = page.querySelector<HTMLTextAreaElement>(".wall-box-text");
    if (box && !box.disabled) return box;
    if (!wallOpenOf(workspaceId).length && waits-- > 0) return null;
    page.setAttribute("tabindex", "-1");
    return page.querySelector<HTMLElement>(".wall-act:not(:disabled)") ?? page;
  });
}

/** The keyboard in the box of a project just made or opened (`openFolder`), once the box is read:
 *  the next thing to do there is write. Not where chats are, nor from a field the person is in. */
export function focusWallBox(workspaceId: string): void {
  focusSoon(() => {
    const page = document.querySelector<HTMLElement>(".center-mode-wall");
    if (!page || useWorkspaces.getState().activeId !== workspaceId || wallOpenOf(workspaceId).length || onMap(page)) return null;
    if (page.querySelector(".wall-tile-open")) return null;
    const box = page.querySelector<HTMLTextAreaElement>(".wall-box-text");
    const now = document.activeElement;
    return !box || box.disabled || (isEditable(now) && now !== box) ? null : box;
  });
}

/** The keyboard on a tile of the Wall: the one of `item` (its `viewKey`), else
 *  the first, else the box, else the page. On its Map, the Map's tab. */
export function focusWallItem(workspaceId: string, item: string | null): void {
  focusSoon(() => {
    const page = document.querySelector<HTMLElement>(".center-mode-wall");
    if (!page || useWorkspaces.getState().activeId !== workspaceId || wallOpenOf(workspaceId).length) return null;
    if (onMap(page)) return mapPlace(page);
    const its = item ? page.querySelector<HTMLElement>(`[data-wall-item="${CSS.escape(item)}"] .wall-tile-open`) : null;
    const target = its ?? page.querySelector<HTMLElement>(".wall-tile-open") ?? page.querySelector<HTMLElement>(".wall-page:not([hidden]) .wall-box-text:not(:disabled)") ?? page;
    if (target === page) page.setAttribute("tabindex", "-1");
    else target.scrollIntoView?.({ block: "nearest" });
    return target;
  });
}

/** Put there after a press of the mouse, the keyboard draws no ring: that is
 *  for who got there with the keys (WebKit shows it whoever moves it). */
function quietFocus(el: HTMLElement | null): HTMLElement | null {
  if (!el || lastInput() !== "mouse" || document.activeElement === el) return el;
  const loud = () => {
    delete el.dataset.byMouse;
    el.removeEventListener("blur", loud);
    window.removeEventListener("keydown", loud, true);
  };
  el.dataset.byMouse = "";
  el.addEventListener("blur", loud);
  // Also where the keyboard never got to it.
  window.addEventListener("keydown", loud, true);
  return el;
}

/** The Map is in the place of the tiles: they are there, out of sight, and
 *  take no keyboard. */
const onMap = (page: HTMLElement) => page.querySelector(".wall-map-place:not([hidden])") !== null;
/** Its tab, else the page opened from it, else the new team being written. */
const mapPlace = (page: HTMLElement) => quietFocus(mapTab() ?? page.querySelector<HTMLElement>(".wall-map-page:not([hidden]), [data-new-team-goal]"));
const mapTab = () => document.querySelector<HTMLElement>('.center-mode-wall .wall-page-bar [role="tab"][aria-selected="true"]');
/** The keyboard on the Map's tab, or on the page in its place, once its team's
 *  tile has opened it: no button of the team's takes the same press. */
export function focusWallMap(workspaceId: string): void {
  focusSoon(() => {
    if (useWorkspaces.getState().activeId !== workspaceId) return null;
    const page = document.querySelector<HTMLElement>(".center-mode-wall .wall-map-page:not([hidden])");
    // On what the page was opened for, it stays there.
    const at = document.activeElement;
    if (at instanceof HTMLElement && at !== page && page?.contains(at)) return at;
    return quietFocus(mapTab() ?? page);
  });
}

// ── Open and show ────────────────────────────────────────────────────────

function showTerminals(workspaceId: string): void {
  const workspaces = useWorkspaces.getState();
  if (workspaces.activeId !== workspaceId) void workspaces.setActive(workspaceId);
  openCenterMode(workspaceId, "terminals");
}

/** With the Wall on, a chat opens there from every page (Inbox, History, a
 *  card) but Terminals itself. Left on for a project, it is its place still. */
function goesToWall(workspaceId: string): boolean {
  const { activeId } = useWorkspaces.getState();
  if (onItsWall(workspaceId) || (activeId && onItsWall(activeId))) return true;
  const { centerMode } = useUi.getState();
  return wallOn(useSettings.getState().settings) && !(activeId && effectiveCenterMode(centerMode, activeId) === "terminals");
}

function openOnWall(workspaceId: string, tileId: string): boolean {
  const { activeId, setActive } = useWorkspaces.getState();
  if (!goesToWall(workspaceId)) return false;
  if (activeId !== workspaceId) void setActive(workspaceId);
  openCenterMode(workspaceId, "wall");
  setWallOpen(workspaceId, tileId);
  focusChosen(tileId);
  return true;
}

/** The tile that has this question of Claude's, with the keyboard in it: the
 *  person answers there, and its chat isn't opened. False away from the Wall. */
export function showWallQuestion(workspaceId: string, question: string): boolean {
  const { activeId, setActive } = useWorkspaces.getState();
  if (!goesToWall(workspaceId)) return false;
  if (activeId !== workspaceId) void setActive(workspaceId);
  openCenterMode(workspaceId, "wall");
  setWallOpen(workspaceId, null);
  // After the page's own: a chat that closes gives the keyboard to its tile.
  requestAnimationFrame(() =>
    focusSoon(() => {
      if (useWorkspaces.getState().activeId !== workspaceId || wallOpenOf(workspaceId).length) return null;
      const its = document.querySelector<HTMLElement>(`.center-mode-wall [data-wall-question="${CSS.escape(question)}"]`);
      its?.scrollIntoView?.({ block: "center" });
      return its;
    }),
  );
  return true;
}

/** The Wall again, its chats where they were; the page puts the keyboard on
 *  the chat's tile. `only`: that one goes back, and the others stay. */
export function backToWall(workspaceId: string, only?: string): void {
  if (!only) return setWallOpen(workspaceId, null);
  takeWallBack(workspaceId, only);
  const next = wallChatOf(workspaceId);
  if (next) focusTileLeft(next);
}

/**
 * Show a tile on Terminals with the keyboard in it: a sidebar row, an Inbox
 * row, Resume… on a conversation a tile already runs, a notification.
 * `expand` (the default) gives it the whole grid, as those always did.
 * A chat that holds a message it didn't get opens on its Wall, from anywhere:
 * its text and its Send are only there.
 */
export function showTile(workspaceId: string, tileId: string, how: { expand?: boolean } = {}): void {
  if (chatViewOf(useWallChatView.getState(), tileId).missed && wallOn(useSettings.getState().settings)) openProjectWall(workspaceId);
  if (openOnWall(workspaceId, tileId)) return;
  showTerminals(workspaceId);
  if (how.expand ?? true) useTiles.getState().setExpanded(workspaceId, tileId);
  focusChosen(tileId);
}

/** One opened from a card's simple page, which is the Wall's: large on it. */
export function openTileHere({ workspaceId, id }: Pick<Tile, "workspaceId" | "id">): void {
  openCenterMode(workspaceId, "wall");
  setWallOpen(workspaceId, id);
  focusChosen(id);
}

/** A tile a member's action just opened: Terminals, with the keyboard in it. */
export function showNewTile(tile: Tile | null | undefined): void {
  if (!tile || openOnWall(tile.workspaceId, tile.id)) return;
  showTerminals(tile.workspaceId);
  focusTile(tile.id);
}

/**
 * A new tile of a kind, from a key or a command — ⌘T (the kind Settings ›
 * What a new tile opens chooses), ⌘⇧T, ⌘⇧X, ⌘K's New … rows, the Terminals
 * page's New ▾. Shown on Terminals with the keyboard in it.
 */
export function openNewTile(
  workspaceId: string,
  cwd: string,
  kind: NewTileKind,
  env: ShellEnvInfo | null | undefined,
): Tile | null {
  const tiles = useTiles.getState();
  const tile =
    kind === "claude"
      ? tiles.addClaudeTile(workspaceId, cwd)
      : kind === "codex"
        ? openCodexTile(workspaceId, cwd, env)
        : tiles.addShellTile(workspaceId, cwd);
  showNewTile(tile);
  return tile;
}

/** ⌘T: the kind Settings chooses, when it is installed here; else a shell. */
export function openDefaultTile(workspaceId: string, cwd: string, env: ShellEnvInfo | null | undefined): Tile | null {
  const kind = newTileKindFor(useSettings.getState().settings.terminals, {
    claude: Boolean(env?.claudePath),
    codex: Boolean(env?.codexPath),
  });
  return openNewTile(workspaceId, cwd, kind, env);
}

// ── Move, expand, close ──────────────────────────────────────────────────

/** ⌘⇧] / ⌘⇧[: the next or previous tile. With one expanded, the next one
 *  takes the grid instead. */
export function focusAdjacentTile(workspaceId: string, dir: 1 | -1): boolean {
  if (onItsWall(workspaceId)) {
    const beside = besideWallChat(workspaceId, dir);
    return beside !== null && openOnWall(workspaceId, beside);
  }
  const tiles = liveTiles(workspaceId);
  const next = adjacentTile(
    tiles.map((t) => t.id),
    currentTileId(workspaceId),
    dir,
  );
  if (!next) return false;
  if (useTiles.getState().byWorkspace[workspaceId]?.expandedTileId) {
    useTiles.getState().setExpanded(workspaceId, next);
  }
  focusTile(next);
  return true;
}

/** ⌘⇧Enter and the tile's own button: expand the tile, or give the grid
 *  back; the keyboard stays in it. */
export function toggleExpandTile(workspaceId: string, tileId: string): void {
  if (onItsWall(workspaceId)) {
    if (wallOpenOf(workspaceId).includes(tileId)) backToWall(workspaceId, tileId);
    else openOnWall(workspaceId, tileId);
    return;
  }
  const expanded = useTiles.getState().byWorkspace[workspaceId]?.expandedTileId === tileId;
  useTiles.getState().setExpanded(workspaceId, expanded ? null : tileId);
  focusTile(tileId);
}

/** Whether closing this tile asks first (`closeAsks`), reading a shell's
 *  PTY for a running command. */
export async function tileCloseAsks(tile: Tile, status: Tile["status"] = tile.status): Promise<boolean> {
  const facts = closeFactsOf(tile, status);
  if (tile.kind === "shell" && tile.status === "running" && tile.ptyId) {
    facts.shellAlone = await ptyShellAlone(tile.ptyId).catch(() => null);
  }
  return closeAsks(facts, Date.now());
}

/** 1.180.0 (W2): closing this Claude or Codex tile would ask only because
 *  of the member's unsent text (`closeAsksOnlyForDraft`). */
export function tileAsksOnlyForDraft(tile: Tile, status: Tile["status"] = tile.status): boolean {
  return closeAsksOnlyForDraft(closeFactsOf(tile, status), Date.now());
}

function closeFactsOf(tile: Tile, status: Tile["status"]): CloseFacts {
  return {
    kind: tile.kind,
    status,
    sessionBusy: tile.sessionBusy,
    readiness: tile.readiness,
    question: tile.question ?? null,
    menuInView: tile.menuInView,
    inputEmpty: tile.inputEmpty,
    inputDraft: tile.inputDraft,
    startedAt: tile.startedAt,
  };
}

type CloseListener = (tileId: string) => void;
const closeListeners = new Set<CloseListener>();

/** A tile's own close path (its × button: the question it asks, a swarm's
 *  words) listens here, so ⌘⇧W closes the same way the button does. */
export function onTileCloseRequest(listener: CloseListener): () => void {
  closeListeners.add(listener);
  return () => closeListeners.delete(listener);
}

/** The question before a close is drawn in the tile: one put aside on the Wall
 *  comes to the front first. The question takes the keyboard. */
export function showToAsk(workspaceId: string, tileId: string): void {
  if (!onItsWall(workspaceId) || (wallOpenOf(workspaceId).includes(tileId) && !isWallChatCovered(workspaceId, tileId))) return;
  if (useWorkspaces.getState().activeId !== workspaceId) void useWorkspaces.getState().setActive(workspaceId);
  setWallOpen(workspaceId, tileId);
}

/** 1.174.0 E1: close one tile through its own close path (it asks only
 *  when something would be lost) — the toast after a Same folder copy. */
export function requestCloseTile(tileId: string): void {
  for (const l of closeListeners) l(tileId);
}

/** Whether a chat is on screen for the tile keys: Terminals, or a chat open on
 *  the Wall. There ⌘⇧Enter also opens the tile the keyboard is on. */
export function chatsOnScreen(workspaceId: string): boolean {
  const mode = effectiveCenterMode(useUi.getState().centerMode, workspaceId);
  return mode === "terminals" || (mode === "wall" && (wallOpenOf(workspaceId).length > 0 || focusedWallItem() !== null));
}
const focusedWallItem = () => document.activeElement?.closest<HTMLElement>("[data-wall-item]")?.querySelector<HTMLElement>(".wall-tile-open") ?? null;
export function toggleExpandCurrentTile(workspaceId: string): void {
  const current = currentTileId(workspaceId);
  if (current) toggleExpandTile(workspaceId, current);
  else if (onItsWall(workspaceId)) focusedWallItem()?.click();
}

/** ⌘⇧W: close the current tile, through its own close path. The tile
 *  hands the keyboard to a neighbour once it is closed. */
export function requestCloseCurrentTile(workspaceId: string): boolean {
  const id = currentTileId(workspaceId);
  if (!id) return false;
  for (const l of closeListeners) l(id);
  return true;
}

/** A tile is closing (L2): the tile that takes its place — the next one,
 *  else the previous one — is the current one from now on, at once, so a
 *  ⌘⇧] or ⌘⇧W right after acts on it; from the keyboard it also gets the
 *  keyboard. */
export function handOverFrom(workspaceId: string, tileId: string, how: { focus: boolean }): void {
  // On the Wall: another open chat, or the Wall comes back (`wallOpen.ts`).
  if (onItsWall(workspaceId)) {
    if (how.focus || wallChatOf(workspaceId) === tileId) backToWall(workspaceId, tileId);
    return;
  }
  // A click on another tile's × leaves the current one where it is.
  if (!how.focus && lastFocused.get(workspaceId) !== tileId) return;
  const ids = liveTiles(workspaceId).map((t) => t.id);
  const next = adjacentTile(ids, tileId, 1);
  if (!next || next === tileId) {
    if (lastFocused.get(workspaceId) === tileId) lastFocused.delete(workspaceId);
    return;
  }
  lastFocused.set(workspaceId, next);
  if (how.focus) focusTileLeft(next);
}

/** For tests: the tile the keyboard commands would act on next. */
export function lastFocusedTileForTests(workspaceId: string): string | undefined {
  return lastFocused.get(workspaceId);
}

/** The sessions ⋯ › Close all closes: every tile not already closing. */
export function closableTiles(workspaceId: string): Tile[] {
  return liveTiles(workspaceId);
}

/** ⋯ › Close all (M4): every tile of the page, after one question — always
 *  for more than one, and for one that is working — that names a swarm it
 *  would abort. Each then closes as its own × does once answered. */
export async function closeAllTiles(workspaceId: string): Promise<void> {
  const tiles = closableTiles(workspaceId);
  if (tiles.length === 0) return;
  const runs = useAgents.getState().byWorkspace[workspaceId]?.runs ?? [];
  const runOf = (t: Tile) => (t.kind === "agent-run" && t.runId ? runs.find((r) => r.id === t.runId) ?? null : null);
  const asks = await Promise.all(
    tiles.map((t) => {
      const run = runOf(t);
      return tileCloseAsks(t, run ? (run.status as Tile["status"]) : t.status);
    }),
  );
  const working = asks.filter(Boolean).length;
  const swarm = tiles.some((t) => runOf(t)?.swarmId);
  if (closeAllAsks(working, tiles.length)) {
    const q = closeAllQuestion(working, tiles.length, swarm);
    const ok = await confirmSheet({ title: q.title, body: q.body, confirmLabel: q.confirmLabel, destructive: working > 0 || swarm });
    if (!ok) return;
  }
  useTiles.getState().setExpanded(workspaceId, null);
  for (const t of tiles) {
    await useTiles
      .getState()
      .closeTile(t.id)
      .catch((e) => console.error("closeTile failed", e));
  }
}

// ── Resume… ──────────────────────────────────────────────────────────────

/** ⌘⇧R: the Terminals page's Resume… sheet (TileGrid listens). */
export const OPEN_RESUME_EVENT = "ply:open-resume";

export function openResume(workspaceId: string): void {
  showTerminals(workspaceId);
  window.dispatchEvent(new CustomEvent(OPEN_RESUME_EVENT, { detail: { workspaceId } }));
}

/** What ⌘T opens here now — for the hints that name ⌘T beside a kind. */
export function useDefaultNewTileKind(env: ShellEnvInfo | null | undefined): NewTileKind {
  const pane = useSettings((s) => s.settings.terminals.defaultNewPaneKind);
  const chosen = useSettings((s) => s.settings.terminals.newTileKind ?? null);
  return newTileKindFor(
    { defaultNewPaneKind: pane, newTileKind: chosen },
    { claude: Boolean(env?.claudePath), codex: Boolean(env?.codexPath) },
  );
}

/** A chat that was closed isn't open on the Wall. Here, not in `wallOpen`, which
 *  `uiStore` reads: `tileStore` comes after both. */
useTiles.subscribe(({ byWorkspace }, prev) => {
  if (byWorkspace === prev.byWorkspace) return;
  for (const [ws, open] of Object.entries(useWallOpen.getState().open)) {
    if (byWorkspace[ws] === prev.byWorkspace[ws]) continue;
    for (const id of open) if (!byWorkspace[ws]?.tiles.some((t) => t.id === id)) takeWallBack(ws, id);
  }
});
