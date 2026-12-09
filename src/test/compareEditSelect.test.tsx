// 1.181.0 Compare, items 10 and 11: Edit before sending, and passing only the
// text selected in the source tile. Whatever the member edits or selects goes
// through `compare_prepare_paste` like the answer as read, only on a press,
// and what goes is what the composer showed. Nothing of it is logged or kept.
import { afterEach, describe, expect, it, vi } from "vitest";
import { CompareBar } from "../components/CompareBar";
import { useCompare } from "../store/compareStore";
import { useTiles, type Tile } from "../store/tileStore";
import { useWorkspaces, type Workspace } from "../store/workspaceStore";
import { useUi } from "../store/uiStore";
import { registerTileScreen, registerTileSelection, type TileScreenNow } from "../lib/tileScreen";
import type { CompareAnswer, ComparePreparedPaste } from "../lib/compareIpc";
import { editAnswer } from "../store/compareActions";
import { act, renderUi, screen, waitFor } from "./render";

vi.mock("../components/Terminal", () => ({ Terminal: () => <div data-testid="terminal" /> }));
vi.mock("../components/CodexSession", () => ({ CodexSession: () => <div data-testid="codex" /> }));

afterEach(() => {
  window.dispatchEvent(new Event("blur"));
});

const WS = "w-cmp-edit";
const ws: Workspace = { id: WS, name: "Lyra", cwd: "/tmp/lyra", createdAt: 1, lastOpenedAt: 1, openFiles: [], activeFile: null };

function mkTile(kind: "claude" | "codex"): Tile {
  const t = kind === "claude" ? useTiles.getState().addClaudeTile(WS, ws.cwd) : useTiles.getState().addCodexTile(WS, ws.cwd);
  useTiles.getState().setPtyId(t.id, `pty-${kind}`);
  act(() => {
    useTiles.getState().markPromptBox(`pty-${kind}`, true, true, false);
    useTiles.setState((s) => {
      const w = s.byWorkspace[WS];
      return {
        byWorkspace: {
          ...s.byWorkspace,
          [WS]: { ...w, tiles: w.tiles.map((x) => (x.id === t.id ? { ...x, readiness: { lastOutputAt: 0, matcherIdle: true, leftReadyAt: 0 } } : x)) },
        },
      };
    });
  });
  return useTiles.getState().byWorkspace[WS].tiles.find((x) => x.id === t.id)!;
}

const idleScreen = (): TileScreenNow => ({
  tail: "",
  blockTail: "",
  promptIdle: true,
  draft: false,
  working: false,
  decision: false,
  overlay: false,
  readyBox: true,
  boxDrawn: true,
  lastOutputAt: 0,
  lastInputAt: 0,
  holds: () => null,
});

const ANSWER = "Plan for the export page\n1. Add an Export button.\n2. Write the board as CSV.";
const answer: CompareAnswer = {
  vendor: "claude",
  conversation: "known",
  turn: "done",
  answer: ANSWER,
  answerKind: "text",
  finishedAtMs: Date.now() - 60_000,
  chars: ANSWER.length,
  cut: false,
};
const none: CompareAnswer = { vendor: "codex", conversation: "unstarted", turn: "none", cut: false };
const prep = (text: string, over: Partial<ComparePreparedPaste> = {}): ComparePreparedPaste => ({
  text,
  questionCut: false,
  questionLeftOut: false,
  answerCut: false,
  ...over,
});

type Parts = { answer: string; question?: string };

/** Two paired tiles; the backend prepares "PREPARED: <answer>" so the test
 *  sees which answer a press handed it. `selected`: what each tile's xterm
 *  selection gives (changeable). */
function setup(read: () => CompareAnswer = () => answer) {
  act(() => {
    useWorkspaces.setState({ workspaces: [ws], activeId: WS });
    useUi.getState().setCenterMode(WS, "terminals");
    useTiles.setState({ byWorkspace: {} });
  });
  const claude = mkTile("claude");
  const codex = mkTile("codex");
  act(() => useCompare.getState().setOn(WS, true));
  const selected: Record<string, string> = { [claude.id]: "", [codex.id]: "" };
  for (const t of [claude, codex]) {
    registerTileScreen(t.id, () => idleScreen());
    registerTileSelection(t.id, () => selected[t.id]);
  }
  const fixtures = {
    compare_tile_answer: ({ ptyId }: { ptyId: string }) => (ptyId === "pty-claude" ? read() : none),
    // The backend cuts an answer longer than 15,950 characters (its frame
    // takes the rest of the 16,000).
    compare_prepare_paste: ({ parts }: { parts: Parts }) =>
      prep(`PREPARED: ${parts.answer}${parts.question ? " +Q" : ""}`, { answerCut: [...parts.answer].length > 15_950 }),
    tile_screen_block: () => null,
    pty_write: () => undefined,
  };
  const r = renderUi(<CompareBar workspaceId={WS} />, { fixtures });
  r.tauri.allowUnhandled();
  const written = () => r.tauri.callsOf("pty_write").map((c) => new TextDecoder().decode(new Uint8Array(c.args.data as number[])));
  const parts = () => r.tauri.callsOf("compare_prepare_paste").map((c) => c.args.parts as Parts);
  return { ...r, claude, codex, selected, written, parts };
}

async function open(t: ReturnType<typeof setup>) {
  await t.user.click(await screen.findByRole("button", { name: /Pass to Codex/ }));
  await screen.findByText("Claude's answer to Codex");
}

describe("Edit before sending (item 10)", () => {
  it("offers Edit beside Show, a quiet button; Send stays the one filled button", async () => {
    const t = setup();
    await open(t);
    const edit = screen.getByRole("button", { name: "Edit" });
    expect(edit.className).toContain("cbtn--quiet");
    expect(screen.getByRole("button", { name: "Show" })).toBeTruthy();
    expect(document.querySelectorAll(".ux-relay--open .cbtn--accent")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Undo my changes" })).toBeNull();
  });

  it("the edit is what goes, through compare_prepare_paste; the count says edited; the history marks it and Pass it again passes it", async () => {
    const t = setup();
    await open(t);
    await t.user.click(screen.getByRole("button", { name: "Edit" }));
    const field = screen.getByRole("textbox", { name: "Edit" }) as HTMLTextAreaElement;
    expect(field.value).toBe(ANSWER);
    await waitFor(() => expect(document.activeElement).toBe(field));
    await t.user.clear(field);
    await t.user.type(field, "Only step 1, please");
    expect(screen.getByText("19 characters · edited")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Hide" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Undo my changes" })).toBeTruthy();
    // Editing writes nothing.
    expect(t.written()).toHaveLength(0);
    await t.user.click(screen.getByRole("button", { name: /Send to Codex/ }));
    await waitFor(() => expect(t.written()).toHaveLength(1));
    expect(t.parts().slice(-1)[0].answer).toBe("Only step 1, please");
    // Exactly the backend's text, nothing around it.
    expect(t.written()[0]).toBe("\x1b[200~PREPARED: Only step 1, please\x1b[201~\r");
    const p = useCompare.getState().byWorkspace[WS].history[0];
    expect(p).toMatchObject({ answer: "Only step 1, please", edited: true, sent: "PREPARED: Only step 1, please" });
    expect(p.selected).toBeUndefined();
    await t.user.click(await screen.findByRole("button", { name: "1 pass" }));
    const row = await screen.findByText(/Claude → Codex/);
    expect(row.parentElement?.textContent).toContain("· edited");
    await t.user.click(row);
    await t.user.click(await screen.findByRole("button", { name: "Pass it again" }));
    expect(await screen.findByText("19 characters · edited")).toBeTruthy();
    await t.user.click(screen.getByRole("button", { name: /Put it in its box/ }));
    await waitFor(() => expect(t.written()).toHaveLength(2));
    expect(t.parts().slice(-1)[0].answer).toBe("Only step 1, please");
    expect(useCompare.getState().byWorkspace[WS].history[0]).toMatchObject({ edited: true });
  });

  it("Undo my changes goes back to the answer as read; typing it back is no edit", async () => {
    const t = setup();
    await open(t);
    await t.user.click(screen.getByRole("button", { name: "Edit" }));
    const field = screen.getByRole("textbox", { name: "Edit" }) as HTMLTextAreaElement;
    await t.user.type(field, " more");
    expect(screen.getByText(/· edited/)).toBeTruthy();
    await t.user.click(screen.getByRole("button", { name: "Undo my changes" }));
    expect(screen.queryByText(/· edited/)).toBeNull();
    expect((screen.getByRole("textbox", { name: "Edit" }) as HTMLTextAreaElement).value).toBe(ANSWER);
    // Typed back to what was read: nothing is marked.
    await t.user.type(screen.getByRole("textbox", { name: "Edit" }), "x{Backspace}");
    expect(screen.queryByText(/· edited/)).toBeNull();
    await t.user.click(screen.getByRole("button", { name: /Put it in its box/ }));
    await waitFor(() => expect(t.written()).toHaveLength(1));
    expect(t.parts().slice(-1)[0].answer).toBe(ANSWER);
    expect(useCompare.getState().byWorkspace[WS].history[0].edited).toBeUndefined();
  });

  it("answered again while edited: nothing is written, the composer asks; Keep my changes passes the edit", async () => {
    let now = answer;
    const t = setup(() => now);
    await open(t);
    await t.user.click(screen.getByRole("button", { name: "Edit" }));
    await t.user.type(screen.getByRole("textbox", { name: "Edit" }), " (mine)");
    now = { ...answer, answer: "A newer answer", chars: 14, finishedAtMs: Date.now() };
    await t.user.click(screen.getByRole("button", { name: /Put it in its box/ }));
    expect(await screen.findByText("You changed this answer, and Claude answered again. Keep your changes, or show the new answer.")).toBeTruthy();
    expect(t.written()).toHaveLength(0);
    // The edit isn't lost in silence, and neither button writes until a choice.
    expect(screen.queryByText("Claude answered again. Read it, then send.")).toBeNull();
    expect((screen.getByRole("button", { name: /Send to Codex/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: /Put it in its box/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole("button", { name: "Keep my changes" }).className).toContain("cbtn--strong");
    expect(screen.getByRole("button", { name: "Show the new answer" })).toBeTruthy();
    await t.user.click(screen.getByRole("button", { name: "Keep my changes" }));
    expect(screen.queryByText(/You changed this answer/)).toBeNull();
    await t.user.click(screen.getByRole("button", { name: /Put it in its box/ }));
    await waitFor(() => expect(t.written()).toHaveLength(1));
    expect(t.parts().slice(-1)[0].answer).toBe(`${ANSWER} (mine)`);
  });

  it("answered again while edited: Show the new answer replaces the edit and shows it", async () => {
    let now = answer;
    const t = setup(() => now);
    await open(t);
    await t.user.click(screen.getByRole("button", { name: "Edit" }));
    await t.user.type(screen.getByRole("textbox", { name: "Edit" }), " (mine)");
    now = { ...answer, answer: "A newer answer", chars: 14, finishedAtMs: Date.now() };
    await t.user.click(screen.getByRole("button", { name: /Send to Codex/ }));
    await t.user.click(await screen.findByRole("button", { name: "Show the new answer" }));
    expect(await screen.findByText("A newer answer")).toBeTruthy();
    expect(screen.getByText("14 characters")).toBeTruthy();
    expect(screen.queryByText(/· edited/)).toBeNull();
    expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy();
    await t.user.click(screen.getByRole("button", { name: /Put it in its box/ }));
    await waitFor(() => expect(t.written()).toHaveLength(1));
    expect(t.parts().slice(-1)[0].answer).toBe("A newer answer");
  });

  it("without an edit, a newer answer is shown as before", async () => {
    let now = answer;
    const t = setup(() => now);
    await open(t);
    now = { ...answer, answer: "A newer answer", chars: 14, finishedAtMs: Date.now() };
    await t.user.click(screen.getByRole("button", { name: /Put it in its box/ }));
    expect(await screen.findByText("Claude answered again. Read it, then send.")).toBeTruthy();
    expect(screen.queryByText(/You changed this answer/)).toBeNull();
    expect(t.written()).toHaveLength(0);
  });
});

describe("Only the selected text (item 11)", () => {
  const SELECTED = "⏺ 1. Titles with a comma break the row.\r\n  2. An empty board writes nothing.  ";
  const TIDIED = "1. Titles with a comma break the row.\n2. An empty board writes nothing.";

  it("no selection in the source tile: no switch; a selection in the other tile doesn't count", async () => {
    const t = setup();
    t.selected[t.codex.id] = "text in Codex's tile";
    await open(t);
    expect(screen.queryByRole("switch", { name: "Only the text selected in Claude's tile" })).toBeNull();
  });

  it("is offered off by default; on, the selection goes through compare_prepare_paste, counted as selected, and the history says so", async () => {
    const t = setup();
    t.selected[t.claude.id] = SELECTED;
    await open(t);
    const sw = screen.getByRole("switch", { name: "Only the text selected in Claude's tile" });
    expect(sw.getAttribute("aria-checked")).toBe("false");
    expect(screen.getByText(`${ANSWER.length} characters`)).toBeTruthy();
    await t.user.click(sw);
    expect(sw.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText(`${[...TIDIED].length} characters selected`)).toBeTruthy();
    await t.user.click(screen.getByRole("button", { name: "Show" }));
    expect(screen.getByText(/Titles with a comma break the row/)).toBeTruthy();
    await t.user.click(screen.getByRole("button", { name: /Send to Codex/ }));
    await waitFor(() => expect(t.written()).toHaveLength(1));
    expect(t.parts().slice(-1)[0].answer).toBe(TIDIED);
    expect(t.written()[0]).toBe(`\x1b[200~PREPARED: ${TIDIED}\x1b[201~\r`);
    expect(useCompare.getState().byWorkspace[WS].history[0]).toMatchObject({ answer: TIDIED, selected: true });
    await t.user.click(await screen.findByRole("button", { name: "1 pass" }));
    const row = await screen.findByText(/Claude → Codex/);
    expect(row.parentElement?.textContent).toContain("· selected text");
    expect(row.parentElement?.textContent).not.toContain("· edited");
  });

  it("left off, the whole answer goes as before", async () => {
    const t = setup();
    t.selected[t.claude.id] = SELECTED;
    await open(t);
    await t.user.click(screen.getByRole("button", { name: /Put it in its box/ }));
    await waitFor(() => expect(t.written()).toHaveLength(1));
    expect(t.parts().slice(-1)[0].answer).toBe(ANSWER);
    expect(useCompare.getState().byWorkspace[WS].history[0].selected).toBeUndefined();
  });

  it("what goes is what the composer showed: a selection changed after the open is not read again", async () => {
    const t = setup();
    t.selected[t.claude.id] = SELECTED;
    await open(t);
    await t.user.click(screen.getByRole("switch", { name: "Only the text selected in Claude's tile" }));
    t.selected[t.claude.id] = "something the member never saw in the composer";
    await t.user.click(screen.getByRole("button", { name: /Put it in its box/ }));
    await waitFor(() => expect(t.written()).toHaveLength(1));
    expect(t.parts().slice(-1)[0].answer).toBe(TIDIED);
  });

  it("the question isn't added to a selection: its switch goes off and disabled, with the reason", async () => {
    const t = setup(() => ({ ...answer, turnAsks: { status: "known", messages: [{ text: "Review the export code", kind: "prompt" }], cut: false } }));
    t.selected[t.claude.id] = SELECTED;
    await open(t);
    const q = screen.getByRole("switch", { name: "Include my question" });
    expect(q.getAttribute("aria-checked")).toBe("true");
    await t.user.click(screen.getByRole("switch", { name: "Only the text selected in Claude's tile" }));
    expect(q.getAttribute("aria-checked")).toBe("false");
    expect((q as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Your question isn't added to a selection.")).toBeTruthy();
    await t.user.click(screen.getByRole("button", { name: /Put it in its box/ }));
    await waitFor(() => expect(t.written()).toHaveLength(1));
    expect(t.parts().slice(-1)[0].question).toBeUndefined();
    expect(useCompare.getState().byWorkspace[WS].history[0].withQuestion).toBe(false);
  });

  it("an edit of the selection carries both marks; the switch waits while the edit is there", async () => {
    const t = setup();
    t.selected[t.claude.id] = SELECTED;
    await open(t);
    const sw = screen.getByRole("switch", { name: "Only the text selected in Claude's tile" });
    await t.user.click(sw);
    await t.user.click(screen.getByRole("button", { name: "Edit" }));
    const field = screen.getByRole("textbox", { name: "Edit" }) as HTMLTextAreaElement;
    expect(field.value).toBe(TIDIED);
    await t.user.type(field, " Fix both.");
    expect(screen.getByText(`${[...TIDIED].length + 10} characters selected · edited`)).toBeTruthy();
    expect((sw as HTMLButtonElement).disabled).toBe(true);
    await t.user.click(screen.getByRole("button", { name: /Put it in its box/ }));
    await waitFor(() => expect(t.written()).toHaveLength(1));
    expect(t.parts().slice(-1)[0].answer).toBe(`${TIDIED} Fix both.`);
    expect(useCompare.getState().byWorkspace[WS].history[0]).toMatchObject({ selected: true, edited: true });
  });
});

describe("memory only", () => {
  it("logs nothing of the edit or the selection, no other command carries them, and nothing is stored", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m));
    try {
      const t = setup();
      t.selected[t.claude.id] = "SECRET SELECTION";
      await open(t);
      await t.user.click(screen.getByRole("switch", { name: "Only the text selected in Claude's tile" }));
      await t.user.click(screen.getByRole("button", { name: "Edit" }));
      await t.user.type(screen.getByRole("textbox", { name: "Edit" }), " SECRET EDIT");
      await t.user.click(screen.getByRole("button", { name: /Send to Codex/ }));
      await waitFor(() => expect(t.written()).toHaveLength(1));
      for (const s of spies) {
        for (const call of s.mock.calls) {
          const line = call.map((a) => String(a)).join(" ");
          expect(line).not.toContain("SECRET");
        }
      }
      const others = t.tauri.calls.filter((c) => c.cmd !== "compare_prepare_paste" && c.cmd !== "pty_write" && c.cmd !== "compare_tile_answer");
      for (const c of others) expect(JSON.stringify(c.args ?? {})).not.toContain("SECRET");
      expect(localStorage.length).toBe(0);
    } finally {
      for (const s of spies) s.mockRestore();
    }
  });
});

// ── Review 2: S2-1 (a cut is said), S3-1 (a blank edit), S3-4 (Esc in the field) ──

describe("what goes is never cut in silence (review 2, S2-1)", () => {
  const CUT = "Cut at 16,000 characters.";

  it("a selection at or over the cap shows the cut words at once; the pass goes cut and the history says so", async () => {
    const t = setup();
    t.selected[t.claude.id] = "x".repeat(20_000);
    await open(t);
    expect(screen.queryByText(CUT)).toBeNull();
    await t.user.click(screen.getByRole("switch", { name: "Only the text selected in Claude's tile" }));
    expect(screen.getByText(CUT)).toBeTruthy();
    expect(screen.getByText("20,000 characters selected")).toBeTruthy();
    await t.user.click(screen.getByRole("button", { name: /Put it in its box/ }));
    await waitFor(() => expect(t.written()).toHaveLength(1));
    expect(useCompare.getState().byWorkspace[WS].history[0]).toMatchObject({ selected: true, cut: true });
  });

  it("a selection the frame makes the backend cut: the first press stops and says so, the next passes it cut", async () => {
    const t = setup();
    t.selected[t.claude.id] = "y".repeat(15_990);
    await open(t);
    await t.user.click(screen.getByRole("switch", { name: "Only the text selected in Claude's tile" }));
    await t.user.click(screen.getByRole("button", { name: /Send to Codex/ }));
    expect((await screen.findByRole("alert")).textContent).toBe(CUT);
    expect(t.written()).toHaveLength(0);
    // The words stay by the count, and the next press passes it.
    expect(screen.getAllByText(CUT).length).toBeGreaterThanOrEqual(1);
    await t.user.click(screen.getByRole("button", { name: /Send to Codex/ }));
    await waitFor(() => expect(t.written()).toHaveLength(1));
    expect(useCompare.getState().byWorkspace[WS].history[0]).toMatchObject({ selected: true, cut: true });
  });

  it("an edit over the cap shows the cut words and is recorded cut; a short one is not", async () => {
    const t = setup();
    await open(t);
    await t.user.click(screen.getByRole("button", { name: "Edit" }));
    act(() => editAnswer(WS, "z".repeat(17_000)));
    expect(screen.getByText("17,000 characters · edited")).toBeTruthy();
    expect(screen.getByText(CUT)).toBeTruthy();
    act(() => editAnswer(WS, "short"));
    expect(screen.queryByText(CUT)).toBeNull();
    act(() => editAnswer(WS, "z".repeat(17_000)));
    await t.user.click(screen.getByRole("button", { name: /Put it in its box/ }));
    await waitFor(() => expect(t.written()).toHaveLength(1));
    expect(useCompare.getState().byWorkspace[WS].history[0]).toMatchObject({ edited: true, cut: true });
  });

  it("a pass that isn't cut is recorded not cut", async () => {
    const t = setup();
    t.selected[t.claude.id] = "A short piece";
    await open(t);
    await t.user.click(screen.getByRole("switch", { name: "Only the text selected in Claude's tile" }));
    await t.user.click(screen.getByRole("button", { name: /Put it in its box/ }));
    await waitFor(() => expect(t.written()).toHaveLength(1));
    expect(useCompare.getState().byWorkspace[WS].history[0].cut).toBe(false);
  });
});

describe("a blank edit and Esc in the field (review 2, S3-1, S3-4)", () => {
  it("an edit left blank, or blanks and control characters only, keeps Send and Put off, with no wrong sentence", async () => {
    const t = setup();
    await open(t);
    await t.user.click(screen.getByRole("button", { name: "Edit" }));
    await t.user.clear(screen.getByRole("textbox", { name: "Edit" }));
    expect((screen.getByRole("button", { name: /Send to Codex/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: /Put it in its box/ }) as HTMLButtonElement).disabled).toBe(true);
    act(() => editAnswer(WS, " \n\u001b\u200b\t "));
    expect((screen.getByRole("button", { name: /Send to Codex/ }) as HTMLButtonElement).disabled).toBe(true);
    // ⌘/Ctrl+Enter is no press either.
    await t.user.keyboard("{Meta>}{Enter}{/Meta}{Control>}{Enter}{/Control}");
    expect(t.written()).toHaveLength(0);
    expect(screen.queryByText(/didn't reach/)).toBeNull();
    await t.user.click(screen.getByRole("button", { name: "Undo my changes" }));
    expect((screen.getByRole("button", { name: /Put it in its box/ }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("Esc in the field with changes closes the field and keeps the edit; Esc again closes the composer", async () => {
    const t = setup();
    await open(t);
    await t.user.click(screen.getByRole("button", { name: "Edit" }));
    await t.user.type(screen.getByRole("textbox", { name: "Edit" }), " (mine)");
    await t.user.keyboard("{Escape}");
    expect(screen.queryByRole("textbox", { name: "Edit" })).toBeNull();
    expect(screen.getByText(/· edited/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Undo my changes" })).toBeTruthy();
    const note = screen.getByPlaceholderText("Add a note of your own (optional)");
    expect(document.activeElement).toBe(note);
    // Shown again, the field holds the edit.
    await t.user.click(screen.getByRole("button", { name: "Show" }));
    expect((screen.getByRole("textbox", { name: "Edit" }) as HTMLTextAreaElement).value).toBe(`${ANSWER} (mine)`);
    note.focus();
    await t.user.keyboard("{Escape}");
    expect(screen.queryByPlaceholderText("Add a note of your own (optional)")).toBeNull();
    expect(t.written()).toHaveLength(0);
  });

  it("Esc in the field with no change closes the composer, as before", async () => {
    const t = setup();
    await open(t);
    await t.user.click(screen.getByRole("button", { name: "Edit" }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Edit" })));
    await t.user.keyboard("{Escape}");
    expect(screen.queryByPlaceholderText("Add a note of your own (optional)")).toBeNull();
  });
});
