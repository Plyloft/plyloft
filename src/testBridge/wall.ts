// `ui.wall` (scripts/wall: survive.mjs, speed.mjs): presses the Wall's own tiles and
// buttons, and reads the terminals. Test-bridge builds only, like this folder.
import { useTiles } from "../store/tileStore";
import { openNewTile, toggleExpandTile } from "../store/tileActions";
import { headerOf } from "../lib/tileHeader";
import { goToCenterMode, switchToWorkspace } from "../store/uiStore";
import { wallOpenOf } from "../store/wallOpen";
import { useWorkspaces } from "../store/workspaceStore";
import { sendRoleMessage } from "../store/connectSend";
import { tries } from "../store/wallChatSend";
import { tileScreenNow } from "../lib/tileScreen";
import { linesOf, registry, type RegisteredTerm } from "./terminals";
import { resetBackForTests } from "../store/wallChatView";

interface Term extends RegisteredTerm {
  cols: number;
  rows: number;
  buffer: { active: RegisteredTerm["buffer"]["active"] & { viewportY: number; baseY: number; cursorX: number; cursorY: number; type: string } };
  onResize(run: (size: { cols: number; rows: number }) => void): void;
  onRender(run: () => void): { dispose(): void };
  onWriteParsed(run: () => void): { dispose(): void };
  scrollToLine(line: number): void;
  select(column: number, row: number, length: number): void;
  getSelection(): string;
  clearSelection(): void;
}
type Renderer = { _gl?: WebGL2RenderingContext; constructor: { name: string } };
const renderOf = (term: Term) =>
  (term as unknown as { _core?: { _renderService?: { _isPaused: boolean; _renderer: { value?: Renderer } } } })._core?._renderService;

const tileIdOf = (term: Term) => term.element?.closest<HTMLElement>("[data-tile-id]")?.dataset.tileId ?? null;
const terms = () => [...registry()] as Term[];
const termOf = (id: string) => terms().find((t) => tileIdOf(t) === id);
const need = (id: unknown) => {
  const term = termOf(String(id));
  if (!term) throw new Error(`no terminal in tile ${String(id)}`);
  return term;
};

/** Contexts ever made and lost in this page; the live ones are read off the
 *  renderers. */
const gl = { made: 0, lost: 0 };
const getContext = HTMLCanvasElement.prototype.getContext;
HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...rest: unknown[]) {
  const known = (this as { __wall?: true }).__wall;
  const context = (getContext as (...a: unknown[]) => unknown).call(this, kind, ...rest);
  if (context && kind.startsWith("webgl") && !known) {
    (this as { __wall?: true }).__wall = true;
    gl.made += 1;
    this.addEventListener("webglcontextlost", () => (gl.lost += 1));
  }
  return context;
} as typeof getContext;

/** Times each xterm changed its grid. */
const resizes = new WeakMap<Term, { n: number }>();
const renders = new WeakMap<Term, { n: number }>();
function watch() {
  for (const term of terms()) {
    if (resizes.has(term)) continue;
    const count = { n: 0 };
    const drawn = { n: 0 };
    resizes.set(term, count);
    renders.set(term, drawn);
    term.onResize(() => (count.n += 1));
    term.onRender(() => (drawn.n += 1));
  }
}

function facts() {
  watch();
  const all = useTiles.getState().byWorkspace;
  const active = document.activeElement?.closest<HTMLElement>("[data-tile-id]")?.dataset.tileId ?? null;
  const tiles = Object.entries(all).flatMap(([ws, w]) =>
    (w?.tiles ?? []).map((t) => {
      const term = termOf(t.id);
      const b = term?.buffer.active;
      const service = term && renderOf(term);
      return {
        id: t.id, ws, pty: t.ptyId, status: t.status, label: t.label,
        cols: term?.cols, rows: term?.rows, viewportY: b?.viewportY, baseY: b?.baseY, length: b?.length, buffer: b?.type,
        selection: term?.getSelection().slice(0, 200) ?? "", paused: service?._isPaused, webgl: Boolean(service?._renderer.value?._gl),
        resizes: term ? resizes.get(term)?.n : null, renders: term ? renders.get(term)?.n : null,
        onScreen: Boolean(term?.element && getComputedStyle(term.element).visibility === "visible" && term.element.getBoundingClientRect().left >= 0),
      };
    }),
  );
  return { open: wallOpenOf(useWorkspaces.getState().activeId ?? ""), active: useWorkspaces.getState().activeId, focusedTile: active, focusedTag: document.activeElement?.tagName, gl: { ...gl, live: tiles.filter((t) => t.webgl).length }, hosts: document.querySelectorAll(".tile-grid-host").length, dom: document.getElementsByTagName("*").length, visible: document.visibilityState, focus: document.hasFocus(), window: [innerWidth, innerHeight, devicePixelRatio], tiles };
}

const nap = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** `count` keys into one tile whose program echoes them: ms from the key to
 *  the echo being read (`parsed`) and to the frame that draws it (`drawn`). */
async function keys(term: Term, count: number) {
  const parsed: number[] = [];
  const drawn: number[] = [];
  let lost = 0;
  for (let i = 0; i < count; i += 1) {
    if (i && i % 50 === 0) {
      term.input("\r", true);
      await nap(150);
    }
    const before = [term.buffer.active.cursorX, term.buffer.active.baseY + term.buffer.active.cursorY].join();
    const moved = () => [term.buffer.active.cursorX, term.buffer.active.baseY + term.buffer.active.cursorY].join() !== before;
    const from = performance.now();
    await new Promise<void>((done) => {
      let read = false;
      const giveUp = setTimeout(() => { lost += 1; end(); }, 3000);
      const a = term.onWriteParsed(() => { if (!read && moved()) { read = true; parsed.push(performance.now() - from); } });
      const b = term.onRender(() => { if (read) { drawn.push(performance.now() - from); end(); } });
      function end() { clearTimeout(giveUp); a.dispose(); b.dispose(); done(); }
      term.input("abcdefghij"[i % 10], true);
    });
    await nap(30 + Math.random() * 25);
  }
  const round = (xs: number[]) => xs.map((x) => Math.round(x * 10) / 10);
  return { parsed: round(parsed), drawn: round(drawn), lost };
}

/** Milliseconds a change holds the page: until two frames were drawn. */
async function timed(run: () => void) {
  const from = performance.now();
  run();
  const script = performance.now() - from;
  // A window behind others gets no frames: said, not waited for.
  const drawn = await Promise.race([
    new Promise<boolean>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true)))),
    nap(3000).then(() => false),
  ]);
  return { script: Math.round(script * 10) / 10, drawn, twoFrames: Math.round((performance.now() - from) * 10) / 10 };
}

const chatTile = (id: unknown) => document.querySelector<HTMLElement>(`[data-tile-id="${String(id)}"]`)!;

export async function wall(params: Record<string, unknown>): Promise<unknown> {
  const ws = String(params.ws ?? useWorkspaces.getState().activeId);
  switch (params.action) {
    case "wall":
    case "terminals":
      return timed(() => { switchToWorkspace(ws); goToCenterMode(ws, params.action === "wall" ? "wall" : "terminals"); });
    // The tile on the Wall, or its row beside an open chat.
    case "press":
      return timed(() => {
        const inside = wallOpenOf(ws).length ? ".wall-side" : ".wall-page-tiles";
        const button = [...document.querySelectorAll<HTMLElement>(`${inside} button`)].find((b) => b.textContent?.includes(String(params.name)));
        if (!button) throw new Error(`no ${String(params.name)} on the Wall`);
        button.click();
      });
    case "beside":
      return timed(() => {
        const button = document.querySelector<HTMLElement>(`.wall-side [aria-label="Open ${String(params.name)} beside"]`);
        if (!button) throw new Error(`no way to put ${String(params.name)} beside`);
        button.click();
      });
    case "back":
      return timed(() => {
        const tile = params.tile ? String(params.tile) : document.querySelector<HTMLElement>(".tile--front")?.dataset.tileId;
        if (!tile || !document.querySelector(`.tile--front[data-tile-id="${tile}"]`)) throw new Error("no chat is open");
        toggleExpandTile(ws, tile);
      });
    case "spawn": {
      const cwd = useWorkspaces.getState().workspaces.find((w) => w.id === ws)?.cwd;
      if (!cwd) throw new Error(`no workspace ${ws}`);
      return (params.names as string[]).map((name) => {
        const { id } = params.shown ? openNewTile(ws, cwd, "shell", null)! : useTiles.getState().addShellTile(ws, cwd);
        useTiles.getState().renameTile(ws, id, name);
        return id;
      });
    }
    case "input":
      need(params.tile).input(String(params.text), true);
      return true;
    case "typeFocused": {
      // Where a key pressed now would land: the focused element's own term.
      const el = document.activeElement;
      const term = terms().find((t) => el && t.element?.contains(el));
      if (term) term.input(String(params.text), true);
      return { tile: term ? tileIdOf(term) : null };
    }
    case "focus":
      need(params.tile).focus();
      return true;
    case "scroll":
      need(params.tile).scrollToLine(Number(params.line));
      return true;
    case "select":
      if (params.length === 0) need(params.tile).clearSelection();
      else need(params.tile).select(Number(params.column), Number(params.row), Number(params.length));
      return true;
    case "lines":
      return linesOf(need(params.tile)).slice(-Number(params.count ?? 40));
    case "viewport": {
      const term = need(params.tile);
      const b = term.buffer.active;
      return Array.from({ length: term.rows }, (_, y) => b.getLine(b.viewportY + y)?.translateToString(true) ?? "");
    }
    case "keys":
      return keys(need(params.tile), Number(params.count ?? 200));
    case "expand":
      return timed(() => useTiles.getState().setExpanded(ws, params.tile ? String(params.tile) : null));
    case "facts":
      return facts();
    case "codex":
    case "claude": {
      const cwd = useWorkspaces.getState().workspaces.find((w) => w.id === ws)!.cwd;
      const { id } = params.action === "codex" ? useTiles.getState().addCodexTile(ws, cwd) : useTiles.getState().addClaudeTile(ws, cwd);
      useTiles.getState().renameTile(ws, id, String(params.name));
      // As the person's own rename: Claude's title never takes its place.
      useTiles.getState().markUserLabel(id, String(params.name));
      return id;
    }
    // A press on a chat's name, and a key where the keyboard is: the page's
    // own events, not the system's.
    case "title": {
      const el = headerOf(chatTile(params.tile))!.querySelector<HTMLElement>(".wall-chat-name")!;
      for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) el.dispatchEvent(new (type.startsWith("pointer") ? PointerEvent : MouseEvent)(type, { bubbles: true, cancelable: true, button: 0 }));
      return true;
    }
    case "key":
      (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: String(params.key), code: String(params.code), metaKey: params.meta === true, bubbles: true, cancelable: true }));
      return true;
    // Card 3.1: what the chat over a terminal shows.
    case "chat": {
      const tile = chatTile(params.tile);
      const all = (sel: string) => [...tile.querySelectorAll<HTMLElement>(`.wall-chat ${sel}`)].map((e) => e.innerText);
      const s = tileScreenNow(String(params.tile));
      return {
        shows: tile.querySelector(".wall-chat") ? "chat" : "terminal",
        you: all("ol > .wall-chat-you > p"), said: all("ol > .wall-chat-said"), did: all("ol > .wall-chat-line"), live: all(".wall-chat-live > pre")[0] ?? null,
        box: tile.querySelector<HTMLTextAreaElement>(".wall-chat textarea")?.value ?? null, says: all("form p")[0] ?? null,
        buttons: [...tile.querySelectorAll<HTMLElement>(".wall-chat form button"), ...(headerOf(tile)?.querySelectorAll<HTMLElement>('[role="tab"][aria-selected="false"]') ?? [])].map((b) => b.innerText),
        hint: tile.querySelector<HTMLElement>('[data-ply-wall-chat-line="hint"]')?.innerText ?? null,
        unclear: !!tile.querySelector('[data-ply-wall-chat-line="unclear"]'),
        keyboard: document.activeElement?.closest<HTMLElement>("[data-tile-id]")?.dataset.tileId === params.tile ? document.activeElement!.className || document.activeElement!.tagName : null,
        screen: s && { decision: s.decision, boxDrawn: s.boxDrawn, working: s.working, draft: s.draft },
      };
    }
    case "crumbs": {
      const path = document.querySelector<HTMLElement>(".wall-page-bar .ux-crumbs")!;
      return { text: path.textContent, signs: path.querySelectorAll("svg").length };
    }
    // The open chat's header, and its row beside it.
    case "header": {
      const said = headerOf(chatTile(params.tile))!.querySelector<HTMLElement>('[role="status"]')!;
      const row = document.querySelector<HTMLElement>('.wall-side [aria-current]')?.closest<HTMLElement>(".wall-row") ?? null;
      const shape = (el: Element | null | undefined) => /wall-mark--([a-z-]+)/.exec(el?.querySelector(".wall-mark")?.getAttribute("class") ?? "")?.[1] ?? null;
      const words = said.querySelector<HTMLElement>(":scope > span:last-child");
      const name = headerOf(chatTile(params.tile))!.querySelector<HTMLElement>(".wall-chat-name")!;
      const list = chatTile(params.tile).querySelector<HTMLElement>(".wall-chat > ol");
      const acts = headerOf(chatTile(params.tile))!.querySelector<HTMLElement>('[role="tablist"], [data-chat-more]');
      return { clear: !words || !acts || words.getBoundingClientRect().right <= acts.getBoundingClientRect().left, atEnd: list && list.scrollHeight - list.scrollTop - list.clientHeight < 4, width: chatTile(params.tile).clientWidth, nameWidth: name.clientWidth, line: chatTile(params.tile).querySelector("[data-ply-wall-chat-line]")?.textContent ?? null, name: name.scrollWidth <= name.clientWidth && name.clientWidth > 0, whole: words && words.scrollWidth <= words.clientWidth, acts: acts?.innerText, text: said.textContent, tooltip: said.title, seen: words && words.clientWidth > 1, read: words && getComputedStyle(words).display !== "none" && getComputedStyle(words).visibility === "visible", shape: shape(said), row: row?.textContent ?? null, rowShape: shape(row) };
    }
    // As on a new computer: the chat hasn't come back by itself yet.
    case "forgetBack":
      localStorage.removeItem("plyloft.wall.chat-comes-back");
      resetBackForTests();
      return true;
    case "chatType": {
      const box = chatTile(params.tile).querySelector<HTMLTextAreaElement>(".wall-chat textarea")!;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, String(params.text));
      box.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    }
    case "chatEnter":
      chatTile(params.tile).querySelector(".wall-chat textarea")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      return true;
    // A file as the Finder drops it, on the open chat ("chat"), its terminal
    // ("terminal") or a tile of the Wall by its name; `paste`: in the box.
    case "drop": {
      const file = new File([Uint8Array.from(atob(String(params.base64)), (c) => c.charCodeAt(0))], String(params.name), { type: String(params.type) });
      const data = new DataTransfer();
      data.items.add(file);
      const at = params.on === "chat" || params.on === "terminal"
        ? chatTile(params.tile).querySelector<HTMLElement>(params.paste ? ".wall-chat textarea" : params.on === "chat" ? ".wall-chat > ol" : ".xterm-screen")
        : [...document.querySelectorAll<HTMLElement>("[data-wall-item]")].find((t) => t.textContent?.includes(String(params.on)));
      if (!at) throw new Error(`nowhere to drop: ${String(params.on)}`);
      if (params.paste) return void at.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
      const over = !at.dispatchEvent(new DragEvent("dragover", { dataTransfer: data, bubbles: true, cancelable: true }));
      at.dispatchEvent(new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true }));
      return { over };
    }
    case "files": {
      const tile = chatTile(params.tile);
      return {
        box: [...tile.querySelectorAll(".wall-box-files li > span")].map((x) => x.textContent),
        last: [...tile.querySelectorAll(".wall-chat-you")].pop()?.textContent ?? null,
        pictures: [...tile.querySelectorAll<HTMLImageElement>(".wall-chat-picture img")].map((i) => ({ name: i.closest("button")?.title, w: i.naturalWidth, h: i.naturalHeight, shown: [i.clientWidth, i.clientHeight] })),
        whole: [...document.querySelectorAll<HTMLImageElement>(".wall-chat-whole img")].map((i) => { const close = [...i.closest(".wall-sheet")!.querySelectorAll("button")].pop()!; const r = close.getBoundingClientRect(); return [i.naturalWidth, i.naturalHeight, i.clientWidth, i.getBoundingClientRect().bottom <= r.top && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === close]; }),
        path: /\/(?:Users|private|Library)\//.test(tile.querySelector(".wall-chat")?.textContent ?? ""),
      };
    }
    // Why the last message waited, try by try, and when the person last typed.
    case "tries":
      return { tries: [...tries], typedAgo: Date.now() - (tileScreenNow(String(params.tile))?.lastInputAt ?? 0) };
    // Connect's own send, with its guards: null, or why it wasn't sent.
    case "connectSend": {
      const tile = Object.values(useTiles.getState().byWorkspace).flatMap((w) => w.tiles).find((t) => t.id === params.tile);
      return sendRoleMessage(tile!.ptyId!, String(params.text), () => null);
    }
    case "chatPress": {
      const button = [...chatTile(params.tile).querySelectorAll<HTMLButtonElement>(".wall-chat form button, .wall-chat-picture > button, [data-ply-wall-chat-line] button"), ...(headerOf(chatTile(params.tile))?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? [])].find((b) => (b.getAttribute("aria-label") ?? b.innerText) === params.name);
      if (!button || button.disabled) return false;
      for (let i = 0; i < Number(params.times ?? 1); i += 1) button.click();
      return true;
    }
    default:
      throw new Error("unknown wall action");
  }
}
