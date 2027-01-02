import { apart, fileWords, openWords, type FileWord, type TextIs } from "../../lib/chatNames";
import { isWindows } from "../../lib/platform";

/** The view has rested this long: what is passed by isn't looked at. */
const REST_MS = 120;
/** Asked of the disk at the same time. */
const AT_ONCE = 6;
/** What is looked at on its own: a message can be as long as many screens. */
const BLOCKS = "p,li,h1,h2,h3,h4,h5,h6,td,th";
/** Code that is shown, and what can be pressed already. */
const NOT_NAMES = "pre,a,[role=button]";
/** Where one line of text ends and another starts. */
const BREAKS = `${BLOCKS},br,pre`;
/** All that what a chat writes keeps of its own: no role, spoken name, stop of
 *  the keyboard or look that would pass for the app's. */
const KEPT = ["href", "start", "align", "colspan", "rowspan", "lang", "dir"];

/** The files named in a conversation, as words that open them: only those that
 *  `find` says are files, and it is asked only for what is in view. They are
 *  made of the page's own text; nothing in it is read as HTML or as a link. */
export interface ChatNames {
  /** `el` holds text that React doesn't draw. Returns what lets go of it. */
  add: (el: HTMLElement) => () => void;
  /** Starts looking, in the list that scrolls. Returns what ends it. */
  on: (list: HTMLElement) => () => void;
  /** A file may be there now that wasn't. */
  again: () => void;
}

export function chatNames(find: (path: string) => Promise<boolean>, open: (word: FileWord) => Promise<boolean>): ChatNames {
  const held = new Set<HTMLElement>();
  const inside = new Map<HTMLElement, HTMLElement[]>();
  const inView = new Set<HTMLElement>();
  /** Looked at since the last `again`. */
  let fresh = new WeakSet<HTMLElement>();
  const words = new WeakMap<Element, FileWord>();
  let known = new Map<string, Promise<boolean>>();
  let list: HTMLElement | null = null;
  let watch: IntersectionObserver | null = null;
  let timer = 0;
  const line: (() => void)[] = [];
  let asking = 0;

  const next = () => {
    while (asking < AT_ONCE && line.length) {
      asking += 1;
      line.shift()!();
    }
  };
  const isFile = (path: string): Promise<boolean> => {
    let answer = known.get(path);
    if (!answer) {
      answer = new Promise<void>((go) => line.push(go)).then(() => find(path)).catch(() => false).finally(() => { asking -= 1; next(); });
      known.set(path, answer);
      next();
    }
    return answer;
  };

  /** Only the names in view are stops of the keyboard. */
  const stops = (block: HTMLElement, yes: boolean) => {
    for (const el of block.querySelectorAll<HTMLElement>(".wall-chat-file")) if (itsOwn(block, el.parentElement!)) el.tabIndex = yes ? 0 : -1;
  };

  async function name(block: HTMLElement, node: Text, is: TextIs, before: string, after: string): Promise<void> {
    const text = node.data;
    const found = fileWords(text, is, isWindows(), before, after);
    if (!found.length) return;
    const are = await Promise.all(found.map((w) => isFile(w.path)));
    // Drawn again since, or the person is selecting it.
    if (!list || !block.isConnected || !block.contains(node) || node.data !== text) return;
    const chosen = getSelection();
    if (chosen && !chosen.isCollapsed && chosen.containsNode(node, true)) return void fresh.delete(block);
    for (const w of apart(found.filter((_, i) => are[i])).reverse()) {
      node.splitText(w.end);
      const part = node.splitText(w.start);
      const el = document.createElement("span");
      el.className = "wall-chat-file";
      el.setAttribute("role", "button");
      el.setAttribute("aria-label", openWords(w));
      el.tabIndex = inView.has(block) ? 0 : -1;
      words.set(el, w);
      part.replaceWith(el);
      el.append(part);
    }
  }

  /** Between the block and the word: neither shown code nor another block. */
  const itsOwn = (block: HTMLElement, at: Element) => {
    const other = at.closest(`${NOT_NAMES},${BLOCKS}`);
    return !other || other === block || !block.contains(other);
  };

  function look() {
    for (const block of inView) {
      if (fresh.has(block)) continue;
      fresh.add(block);
      const walk = document.createTreeWalker(block, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
      const texts: (Text | null)[] = [];
      while (walk.nextNode()) {
        const node = walk.currentNode;
        if (node instanceof Text) texts.push(node);
        else if ((node as Element).matches(BREAKS)) texts.push(null);
      }
      const all = texts.map((node) => node && { node, own: itsOwn(block, node.parentElement!), text: node.data });
      all.forEach((t, i) => {
        if (!t?.own) return;
        const is = block.dataset.whole === "" ? "path" : t.node.parentElement!.tagName === "CODE" ? "code" : "sentence";
        void name(block, t.node, is, all[i - 1]?.text ?? "", all[i + 1]?.text ?? "");
      });
    }
  }
  const soon = () => {
    clearTimeout(timer);
    timer = window.setTimeout(look, REST_MS);
  };

  const seen = (entries: IntersectionObserverEntry[]) => {
    for (const { target, isIntersecting } of entries) {
      const el = target as HTMLElement;
      if (held.has(el) && !inside.has(el)) inside.set(el, [...el.querySelectorAll<HTMLElement>(BLOCKS)]);
      const blocks = inside.get(el);
      if (blocks?.length) {
        for (const b of blocks) {
          if (isIntersecting) watch?.observe(b);
          else {
            watch?.unobserve(b);
            leave(b);
          }
        }
      } else if (isIntersecting) {
        inView.add(el);
        stops(el, true);
      } else leave(el);
    }
    soon();
  };
  const leave = (el: HTMLElement) => {
    if (inView.delete(el)) stops(el, false);
  };

  async function press(el: HTMLElement) {
    const word = words.get(el);
    if (!word || (await open(word))) return;
    // Not a file any more: its words again.
    const had = document.activeElement === el;
    el.replaceWith(...el.childNodes);
    if (had) list?.focus();
  }
  const pressed = (e: Event) => (e.target as Element | null)?.closest?.<HTMLElement>(".wall-chat-file") ?? null;
  const click = (e: MouseEvent) => {
    const el = pressed(e);
    // The end of a drag that selected text isn't a press.
    if (el && e.button === 0 && (getSelection()?.isCollapsed ?? true)) void press(el);
  };
  const key = (e: KeyboardEvent) => {
    const el = pressed(e);
    if (!el || (e.key !== "Enter" && e.key !== " ") || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    if (!e.repeat) void press(el);
  };

  return {
    add(el) {
      // An address that isn't a web page's leads nowhere: its words stay.
      for (const a of el.querySelectorAll("a")) if (!/^https?:\/\//i.test(a.getAttribute("href") ?? "")) a.replaceWith(...a.childNodes);
      for (const its of el.querySelectorAll("*")) for (const a of [...its.attributes]) if (!KEPT.includes(a.name)) its.removeAttribute(a.name);
      held.add(el);
      watch?.observe(el);
      return () => {
        for (const b of [el, ...(inside.get(el) ?? [])]) {
          watch?.unobserve(b);
          inView.delete(b);
          fresh.delete(b);
        }
        inside.delete(el);
        held.delete(el);
      };
    },
    on(at) {
      list = at;
      watch = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver(seen, { root: at });
      for (const el of held) watch?.observe(el);
      at.addEventListener("click", click);
      at.addEventListener("keydown", key);
      return () => {
        clearTimeout(timer);
        watch?.disconnect();
        watch = list = null;
        inView.clear();
        at.removeEventListener("click", click);
        at.removeEventListener("keydown", key);
      };
    },
    again() {
      known = new Map();
      fresh = new WeakSet();
      if (list) soon();
    },
  };
}
