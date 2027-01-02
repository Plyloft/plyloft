import { lastWasEnter } from "./lastInput.ts";
import { headerOf } from "./tileHeader.ts";

/**
 * GH #95 (owner Tier 4, 2026-09-17): the keyboard never reaches a host the
 * user cannot see.
 *
 * Terminals, cards, Code and Knowledge stay mounted and are CSS-hidden when
 * inactive. WKWebView leaves the focus where it was when an element becomes
 * `visibility: hidden`, so after ⌘⌥2 from Code the keys typed over the Board
 * went into the hidden editor (and, the same way, into a hidden terminal
 * after a workspace switch). The shell therefore takes the focus away from a
 * hidden element when the visible host changes, remembers it, one for each
 * page left, and gives it back when its host is shown again and nothing else
 * took the focus — coming
 * back to Code or Terminals still finds the cursor where it was.
 */

/** What an element looks like to the rule (as in `visibleModal`). */
export type FocusProbe = {
  /** `getClientRects().length` — 0 when it or an ancestor is `display:none`. */
  rects: number;
  /** Computed `visibility`, which inherits from the hidden host. */
  visibility: string;
};

export function isOffScreen(probe: FocusProbe): boolean {
  return probe.rects === 0 || probe.visibility === "hidden";
}

function probe(el: Element): FocusProbe {
  return {
    rects: el.getClientRects().length,
    visibility: getComputedStyle(el).visibility,
  };
}

const offScreen = (el: Element): boolean => isOffScreen(probe(el));

/**
 * Apply the rule to the document. `waiting` is the caller's slot (a ref): who
 * had the focus on the pages out of sight, the last one first. Returns what it
 * should hold next. `giveBack` false: they wait on, for somebody else says who
 * has the keyboard now. "closed": Enter closed what was in front (`afterClose`).
 */
export function settleFocus(waiting: readonly HTMLElement[], giveBack: boolean | "closed" = true, doc: Document = document): readonly HTMLElement[] {
  const el = doc.activeElement;
  const active = el instanceof HTMLElement && el !== doc.body ? el : null;
  const hidden = !!active && offScreen(active);
  if (hidden) active.blur();
  // Left with the mouse, or for a button that took the focus by itself, an
  // editor still has the caret: it waits too.
  const caret = dropHiddenCaret(doc);
  const all = [hidden && !isPage(active) ? active : null, caret, ...waiting, hidden ? active : null];
  const next = [...new Set(all)].filter((w): w is HTMLElement => !!w?.isConnected);
  if (active && !hidden) {
    // The page or its title took it for want of a place (`landOnPage`): the
    // others keep their turn. Anything else takes it from those in sight.
    return isPage(active) ? next : next.filter(offScreen);
  }
  const back = giveBack && next.find((w) => !offScreen(w) && inSight(w) && !besideChat(w));
  if (!back) return next;
  (giveBack === "closed" ? afterClose(back) : back).focus({ preventScroll: true });
  return next.filter(offScreen);
}

/** Code beside a chat takes the keyboard only from a press there: what the
 *  person types next is for the chat. */
const besideChat = (el: Element): boolean => !!el.closest("[data-code-beside]");

/**
 * WebKit keeps the caret in an editor (`contenteditable`) that lost the focus:
 * `activeElement` is the page, and what is typed still goes into the file
 * behind it. Out of sight, the caret goes too; CodeMirror puts it back where
 * it was with the focus. Returns the editor it was in.
 */
export function dropHiddenCaret(doc: Document = document): HTMLElement | null {
  const at = doc.getSelection()?.anchorNode;
  const from = at instanceof Element ? at : at?.parentElement;
  const editor = from?.closest<HTMLElement>('[contenteditable]:not([contenteditable="false"])');
  if (!editor || inSight(editor)) return null;
  doc.getSelection()!.removeAllRanges();
  return editor;
}

const TYPED = ["keydown", "beforeinput", "paste", "compositionstart"] as const;

/** For what was hidden by something other than the shell (Code beside a chat,
 *  a preview over the text): the first key finds nothing there, and does nothing
 *  but the shortcuts that listen on the window in capture. */
export function keepKeysInSight(doc: Document = document): () => void {
  const guard = (e: Event) => {
    dropHiddenCaret(doc);
    // Undo from the menu goes to the text typed last, wherever it is.
    const at = e.target;
    if (!(at instanceof HTMLElement) || at === doc.body || inSight(at)) return;
    at.blur();
    doc.getSelection()?.removeAllRanges();
    e.stopPropagation();
    // A key too: `browserKeys` won't see it, and F5 would load the page again.
    e.preventDefault();
  };
  for (const type of TYPED) doc.addEventListener(type, guard, true);
  return () => TYPED.forEach((type) => doc.removeEventListener(type, guard, true));
}

/** Whether the person sees it and can use it: drawn, and under nothing `inert`. */
export function inSight(el: Element): boolean {
  if (getComputedStyle(el).visibility === "hidden") return false;
  for (let at: Element | null = el; at; at = at.parentElement) {
    if (at.hasAttribute("inert") || getComputedStyle(at).display === "none") return false;
  }
  return true;
}

/** Where the keyboard goes instead of `el` after something else was closed. A
 *  second Enter would send what was left half written. Plyloft's own fields hold
 *  it (`useHeldEnter`); the terminal of an AI can't, so it is its tile's header,
 *  where Enter does nothing. A shell in Terminals goes on as it was, unless the
 *  last key was Enter: a second one would run a command half written. */
export function afterClose(el: HTMLElement): HTMLElement {
  const tile = !el.matches(".xterm-helper-textarea") ? null : el.closest<HTMLElement>(lastWasEnter() ? "[data-tile-id]" : "[data-tile-id]:not(.tile-kind-shell), .tile--front[data-tile-id]");
  const head = tile && headerOf(tile);
  head?.setAttribute("tabindex", "-1");
  return head ?? el;
}

const HOSTS = ".center-mode-host, .center-card-host";

/** A page or its title, with the keyboard only because nothing else has it. */
function isPage(el: HTMLElement): boolean {
  return el.tabIndex === -1 && el.matches(`h1, h2, ${HOSTS}, .copies-view, .wall-copies`);
}

/** Nobody has the keyboard: whoever has a better place for it may take it. */
export function focusIsNowhere(doc: Document = document): boolean {
  const at = doc.activeElement;
  return !at || at === doc.body || (at instanceof HTMLElement && isPage(at));
}

/** The keyboard on the title of the page in sight, else on the page, when what
 *  had it is gone. Whoever has it keeps it. */
export function landOnPage(doc: Document = document): void {
  if (doc.activeElement && doc.activeElement !== doc.body) return;
  // All skills and Projects are drawn last, over the others.
  const page = [...doc.querySelectorAll<HTMLElement>(HOSTS)].filter((h) => inSight(h) && !h.querySelector(HOSTS)).pop();
  const to = (page && [...page.querySelectorAll<HTMLElement>("h1, h2")].find(inSight)) ?? page;
  if (!to) return;
  if (!to.hasAttribute("tabindex")) to.setAttribute("tabindex", "-1");
  to.focus({ preventScroll: true });
}

/** A field that was opened in the page is gone: the keyboard goes back to what
 *  opened it, else to the page. A frame later, for who has a better place. */
export function giveBackTo(el: Element | null, doc: Document = document): void {
  requestAnimationFrame(() => {
    if (doc.activeElement && doc.activeElement !== doc.body) return;
    if (el instanceof HTMLElement && el !== doc.body && el.isConnected && inSight(el)) el.focus({ preventScroll: true });
    landOnPage(doc);
  });
}
