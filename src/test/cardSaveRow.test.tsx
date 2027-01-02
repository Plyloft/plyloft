// A press below What you want went to nothing: the field's blur saves, the Save
// row left, and the page moved up before the release. jsdom has no layout, so
// this looks at what moves it: the row, Now's sentence, the plan, the title.
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { BriefPlan } from "../components/CardBrief";
import { CardDetailPanel } from "../components/CardDetailPanel";
import type { KanbanCard } from "../ipc";
import { useBuilder } from "../store/builderStore";
import { useUi } from "../store/uiStore";
import { BOARD_WS, boardCard, seedBoard } from "./boardFixtures";
import { act, fireEvent, renderUi, screen, waitFor } from "./render";

vi.mock("../components/BuilderSession", () => ({ BuilderSession: () => null }));
vi.mock("../components/OutcomeScreen", () => ({ OutcomeScreen: () => null }));

function open(card: KanbanCard, fails = false) {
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
      kanban_load: [card],
      kanban_card_patch: (args: Record<string, unknown>) => {
        if (fails) throw new Error("disk full");
        return { ...card, ...(args.patch as Partial<KanbanCard>), updatedAt: Date.now() };
      },
    },
  });
  view.tauri.allowUnhandled();
  return view;
}
const field = (name: string) => screen.getByRole("textbox", { name }) as HTMLTextAreaElement;
const save = () => screen.queryByRole("button", { name: "Save" });
const only = () => screen.queryByText(/gets only the title/);
const body = () => document.body;
const send = (type: string, init: PointerEventInit = {}, on: EventTarget = body()) => fireEvent(on as Element, new MouseEvent(type, { bubbles: true, ...init }));
const later = () => act(() => new Promise<void>((r) => setTimeout(r, 5)));
const releases: [string, () => void][] = [
  ["released, and its click", () => { send("pointerup"); send("click"); }],
  ["taken by a drag", () => { send("pointercancel"); }],
  ["released outside the window", () => { send("pointermove", { buttons: 0 }); }],
  ["the window left", () => { fireEvent(window, new Event("blur")); }],
];

describe("the card's page doesn't move under a press", () => {
  it.each(releases)("a first brief, saved at once: Save and Now's sentence wait until it is over (%s)", async (_, release) => {
    const view = open(boardCard("c1", { title: "Add nod" }));
    expect(save()).toBeNull();
    expect(only()).toBeTruthy();
    fireEvent.change(field("What you want"), { target: { value: "nod()" } });
    expect(save()).toBeTruthy();
    send("pointerdown");
    fireEvent.blur(field("What you want"));
    await waitFor(() => expect(view.tauri.callsOf("kanban_card_patch")).toHaveLength(1));
    await later();
    send("pointermove", { buttons: 1 });
    await later();
    expect([!!save(), !!only()]).toEqual([true, true]);
    release();
    expect([!!save(), !!only()]).toEqual([true, true]);
    await later();
    expect([save(), only()]).toEqual([null, null]);
  });

  it("More detail too; left with the keyboard, at once", async () => {
    open(boardCard("c1", { title: "Add nod", notes: "a" }));
    fireEvent.change(field("More detail (optional)"), { target: { value: "more" } });
    send("pointerdown");
    fireEvent.blur(field("More detail (optional)"));
    await later();
    expect(save()).toBeTruthy();
    send("pointerup");
    await later();
    expect(save()).toBeNull();
    fireEvent.change(field("More detail (optional)"), { target: { value: "more still" } });
    expect(save()).toBeTruthy();
    fireEvent.blur(field("More detail (optional)"));
    expect(save()).toBeNull();
  });

  it("not saved: the card shows what is, and Save is there again with the next words, for the keyboard too", async () => {
    const view = open(boardCard("c1", { title: "Add nod", notes: "a" }), true);
    const more = () => field("More detail (optional)");
    fireEvent.change(more(), { target: { value: "more" } });
    fireEvent.blur(more());
    await waitFor(() => expect(view.tauri.callsOf("kanban_load").length).toBeGreaterThan(0));
    await waitFor(() => expect(more().value).toBe(""));
    fireEvent.change(more(), { target: { value: "more" } });
    expect(save()!.tabIndex).toBe(0);
  });

  it("the title's field stays until the press is over, and opens with its click", async () => {
    const { user } = open(boardCard("c1", { title: "Add nod", notes: "a" }));
    const title = () => screen.queryByRole("textbox", { name: "Title" });
    await user.click(screen.getByRole("button", { name: "Add nod" }));
    expect(document.activeElement).toBe(title());
    send("pointerdown");
    act(() => title()!.blur());
    await later();
    expect(title()).toBeTruthy();
    send("pointerup");
    send("click");
    await later();
    expect(title()).toBeNull();
  });

  function Plan() {
    const [plan, setPlan] = useState("one");
    return <BriefPlan plan={plan} onPlan={setPlan} onCommit={saved} edited={false} locked={false} readOnly={false} />;
  }
  const saved = vi.fn();
  const plan = () => screen.queryByRole("textbox");

  it("the plan saves at once and closes after; gone back into it before the release, it stays", async () => {
    saved.mockClear();
    const { user } = renderUi(<Plan />);
    await user.click(screen.getByRole("button", { name: "Edit" }));
    expect(document.activeElement).toBe(plan());
    send("pointerdown");
    act(() => plan()!.blur());
    expect(saved).toHaveBeenCalledTimes(1);
    act(() => plan()!.focus());
    send("pointerup");
    await later();
    expect(plan()).toBeTruthy();
    send("pointerdown");
    act(() => plan()!.blur());
    await later();
    expect(plan()).toBeTruthy();
    send("pointerup");
    await later();
    expect(plan()).toBeNull();
    await user.click(screen.getByRole("button", { name: "Edit" }));
    await user.tab();
    expect(plan()).toBeNull();
  });
});
