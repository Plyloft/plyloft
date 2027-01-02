// Nothing typed reaches an editor the person can't see. WebKit leaves the caret
// in an editor that lost the focus, and types there: jsdom doesn't type, so this
// looks at the caret. Typed for real in a WKWebView when it was fixed.
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keepKeysInSight, settleFocus } from "../lib/hiddenFocus";

let host: HTMLElement;
let view: EditorView;
let stop = () => {};
const caret = () => getSelection()!.anchorNode;
const show = (on: boolean) => (host.style.visibility = on ? "" : "hidden");
const putCaret = () => {
  const { node, offset } = view.domAtPos(3);
  getSelection()!.collapse(node, offset);
};
/** Where a press of the mouse puts it. */
function caretIn() {
  view.focus();
  view.dispatch({ selection: { anchor: 3 } });
  putCaret();
}
const typed = (type: string, on: EventTarget) => {
  const e = new Event(type, { bubbles: true, cancelable: true });
  on.dispatchEvent(e);
  return e;
};

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as never);
  document.body.innerHTML = "<div id=host></div><button>Board</button><textarea></textarea>";
  host = document.getElementById("host")!;
  view = new EditorView({ parent: host, state: EditorState.create({ doc: "one two" }) });
});
afterEach(() => {
  stop();
  stop = () => {};
  view.destroy();
  vi.restoreAllMocks();
});

describe("an editor out of sight", () => {
  it.each(["keys", "mouse", "button"])("left by %s, it loses the caret too, and has it back where it was", (by) => {
    caretIn();
    // WebKit: the caret stays after the blur.
    const blur = HTMLElement.prototype.blur;
    view.contentDOM.blur = function () {
      blur.call(this);
      putCaret();
    };
    // The press on the sidebar takes the focus before the page changes.
    if (by === "mouse") view.contentDOM.blur();
    // Projects gives the focus to a button.
    const button = document.querySelector("button")!;
    if (by === "button") {
      button.focus();
      putCaret();
    }
    show(false);
    const kept = settleFocus([]);
    expect([kept, caret(), document.activeElement]).toEqual([[view.contentDOM], null, by === "button" ? button : document.body]);
    button.style.visibility = "hidden";
    show(true);
    settleFocus(kept);
    expect([document.activeElement, view.state.selection.main.head]).toEqual([view.contentDOM, 3]);
    expect(view.dom.contains(caret())).toBe(true);
  });

  it("Code, Terminals, the Wall, the Board and back: each has its cursor", () => {
    document.body.insertAdjacentHTML("beforeend", "<section><input></section><section><h2 tabindex=-1>Board</h2></section>");
    const terminal = document.querySelector("textarea")!;
    const wall = document.querySelector("input")!;
    const board = document.querySelector("h2")!;
    const places: Record<string, [HTMLElement, HTMLElement]> = {
      code: [host, view.contentDOM],
      terminals: [terminal, terminal],
      wall: [wall, wall],
      board: [board, board],
    };
    let kept: readonly HTMLElement[] = [];
    const go = (name: string) => {
      for (const [n, [page]] of Object.entries(places)) page.style.visibility = n === name ? "" : "hidden";
      kept = settleFocus(kept);
    };
    // Each visited once, and the cursor put there.
    go("code");
    caretIn();
    for (const name of ["terminals", "wall", "board"]) {
      go(name);
      places[name][1].focus();
    }
    for (const name of ["code", "terminals", "code", "wall", "terminals", "board", "wall", "code", "board", "code"]) {
      go(name);
      expect([name, document.activeElement]).toEqual([name, places[name][1]]);
      expect([name, !!caret() && view.dom.contains(caret())]).toEqual([name, name === "code"]);
    }
    // One that is gone is nobody's.
    terminal.remove();
    go("wall");
    expect(kept).not.toContain(terminal);
  });

  it("what takes the focus in sight keeps it, and the other pages still wait", () => {
    const terminal = document.querySelector("textarea")!;
    const button = document.querySelector("button")!;
    caretIn();
    show(false);
    let kept = settleFocus([]);
    terminal.focus();
    terminal.style.visibility = "hidden";
    kept = settleFocus(kept);
    expect(kept).toEqual([terminal, view.contentDOM]);
    button.focus();
    terminal.style.visibility = "";
    kept = settleFocus(kept);
    expect([kept, document.activeElement]).toEqual([[view.contentDOM], button]);
  });

  it("beside a chat it doesn't take the keyboard by itself", () => {
    caretIn();
    show(false);
    const kept = settleFocus([]);
    host.dataset.codeBeside = "beside";
    show(true);
    expect([settleFocus(kept), document.activeElement]).toEqual([[view.contentDOM], document.body]);
  });

  it("hidden by anything else, the first key, paste or accent finds nothing there", () => {
    stop = keepKeysInSight();
    for (const type of ["beforeinput", "paste", "compositionstart", "keydown"]) {
      show(true);
      caretIn();
      show(false);
      const reached = vi.fn();
      view.contentDOM.addEventListener(type, reached);
      const e = typed(type, view.contentDOM);
      expect([type, reached.mock.calls.length, e.defaultPrevented, caret(), document.activeElement]).toEqual([type, 0, true, null, document.body]);
      view.contentDOM.removeEventListener(type, reached);
    }
  });

  it("Undo from the menu doesn't change it either", () => {
    stop = keepKeysInSight();
    show(false);
    expect(typed("beforeinput", view.contentDOM).defaultPrevented).toBe(true);
  });

  it("a button in sight keeps its keys, and the caret behind goes", () => {
    stop = keepKeysInSight();
    const button = document.querySelector("button")!;
    button.focus();
    putCaret();
    show(false);
    const reached = vi.fn();
    button.addEventListener("keydown", reached);
    typed("keydown", button);
    expect([reached.mock.calls.length, caret()]).toEqual([1, null]);
  });

  it("in sight, as beside a chat, every key goes on", () => {
    stop = keepKeysInSight();
    caretIn();
    const reached = vi.fn();
    view.contentDOM.addEventListener("beforeinput", reached);
    expect(typed("beforeinput", view.contentDOM).defaultPrevented).toBe(false);
    expect(settleFocus([])).toEqual([]);
    expect([reached.mock.calls.length, document.activeElement, view.dom.contains(caret())]).toEqual([1, view.contentDOM, true]);
    document.querySelector("textarea")!.focus();
    expect(typed("paste", document.activeElement!).defaultPrevented).toBe(false);
  });
});
