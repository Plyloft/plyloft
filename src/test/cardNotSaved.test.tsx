// A card's save refused (a full disk, a board file that can't be written): the
// card shows what is saved, and what was written is in the notice. It used to
// be gone, with what was being written in the fields beside it.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CardDetailPanel } from "../components/CardDetailPanel";
import type { KanbanCard } from "../ipc";
import { useBuilder } from "../store/builderStore";
import { resetToastsForTests, useToasts } from "../store/toastStore";
import { useUi } from "../store/uiStore";
import { BOARD_WS, boardCard, seedBoard } from "./boardFixtures";
import { act, fireEvent, renderUi, screen, waitFor } from "./render";

vi.mock("../components/BuilderSession", () => ({ BuilderSession: () => null }));
vi.mock("../components/OutcomeScreen", () => ({ OutcomeScreen: () => null }));
const copy = vi.fn();
beforeEach(() => resetToastsForTests());

function open(card: KanbanCard) {
  seedBoard([card]);
  useUi.setState({ selectedCardId: { [BOARD_WS]: card.id }, centerMode: { [BOARD_WS]: "board" } });
  useBuilder.setState({ byCard: {}, vendorPref: {}, trustAsking: {} });
  const view = renderUi(<CardDetailPanel workspaceId={BOARD_WS} />, {
    fixtures: {
      card_overlap_check: [],
      reviewer_list: [],
      verify_status: null,
      verify_list_inflight: [],
      improvement_proposal_state: null,
      improvement_proposal_trust_stopped: null,
      ship_pending_release: { release: null, unreadable: null },
      card_review_tip: null,
      worktree_env_proposal: [],
      kanban_load: () => [card],
      kanban_card_patch: () => {
        throw new Error("No space left on device");
      },
    },
  });
  view.tauri.allowUnhandled();
  // After `renderUi`, which brings its own.
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: copy } });
  return view;
}
const field = (name: string) => screen.getByRole("textbox", { name }) as HTMLTextAreaElement;
const write = (name: string, value: string) => fireEvent.change(field(name), { target: { value } });
const refused = async (view: ReturnType<typeof open>, n: number) => {
  await waitFor(() => expect(view.tauri.callsOf("kanban_load")).toHaveLength(n));
  await act(() => new Promise<void>((r) => setTimeout(r, 20)));
};
const notices = () => [...useToasts.getState().toasts, ...useToasts.getState().queue].filter((t) => t.kind === "error");

describe("what was written and couldn't be saved", () => {
  beforeEach(() => void copy.mockReset().mockResolvedValue(undefined));

  it("the card shows what's saved; the notice names the card and the field, and has the newest text", async () => {
    const view = open(boardCard("n1", { title: "Add nod", notes: "a", knowledge: "k" }));
    for (const [n, text] of ["first", "second"].entries()) {
      write("What you want", text);
      fireEvent.blur(field("What you want"));
      await refused(view, n + 1);
      expect(field("What you want").value).toBe("a");
    }
    write("More detail (optional)", "more");
    fireEvent.blur(field("More detail (optional)"));
    await refused(view, 3);
    expect(notices().map((t) => t.title).sort()).toEqual(["More detail of “Add nod” wasn't saved", "What you want of “Add nod” wasn't saved"]);
    const mine = notices().find((t) => t.title.startsWith("What"))!;
    expect(mine.body).toContain("The card shows what's saved.");
    expect(mine.ttlMs).toBeUndefined();
    act(() => mine.action!.onClick());
    expect(copy.mock.calls).toEqual([["second"]]);
  });

  it("left at once, the text is in the notice; not copied, the notice comes back", async () => {
    const view = open(boardCard("n2", { title: "Add nod", notes: "a" }));
    write("What you want", "mine");
    view.unmount();
    await refused(view, 1);
    copy.mockRejectedValue(new Error("no"));
    const [first] = notices();
    await act(async () => first.action!.onClick());
    const [again] = notices();
    expect([notices().length, again.id === first.id, again.title]).toEqual([1, false, first.title]);
  });

  it("a title refused leaves what is being written in the other fields", async () => {
    const view = open(boardCard("n3", { title: "Add nod", notes: "a", knowledge: "k" }));
    fireEvent.click(screen.getByRole("button", { name: "Add nod" }));
    write("Title", "Add nods");
    fireEvent.blur(field("Title"));
    write("More detail (optional)", "being written");
    await refused(view, 1);
    expect(screen.getByRole("button", { name: "Add nod" })).toBeTruthy();
    expect(field("More detail (optional)").value).toBe("being written");
  });

  it.each([true, false])("a title with a space after it is saved without, and nothing is left to save (refused: %s)", async (refuses) => {
    const card = boardCard("n4", { title: "Add nod", notes: "a" });
    const view = open(card);
    if (!refuses) view.tauri.fixture("kanban_card_patch", (a: Record<string, unknown>) => ({ ...card, ...(a.patch as Partial<KanbanCard>) }));
    fireEvent.click(screen.getByRole("button", { name: "Add nod" }));
    write("Title", "Add nods ");
    fireEvent.blur(field("Title"));
    await refused(view, refuses ? 1 : 0);
    const shown = refuses ? "Add nod" : "Add nods";
    expect(screen.getByRole("button", { name: shown }).textContent).toBe(shown);
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });
});
