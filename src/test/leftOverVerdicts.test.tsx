// 1.187.0: the Reviewer's findings that were still to send when Plyloft closed
// wait for the person, as every other message that never went in. They used to
// go in by themselves once the session was resumed with the card open.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { KanbanCard } from "../ipc";
import { boxOf, FREE_BOX } from "./freeBox";
import { act, renderUi, screen } from "./render";
import { tauri } from "./tauri";
import { BuilderRunStep } from "../components/BuilderRunStep";
import { CardUnsent } from "../components/UnsentMessages";
import { changesRequestedPresentation, changesRequestedResultLine, verdictOwed } from "../lib/challengerReview";
import { refreshBuilderScreens, setBuilderObserved, useBuilder } from "../store/builderStore";
import { resetChecksDeliveryForTests } from "../store/checksDelivery";
import { dueMessagesOf } from "../store/dueMessages";
import { unsentRows } from "../store/heldMessages";
import { useKanban } from "../store/kanbanStore";
import { lookForLeftOverVerdicts } from "../store/leftOverVerdicts";
import { useToasts } from "../store/toastStore";
import { useUnsent } from "../store/unsentStore";

const RUNNING = ["✻ Working… (esc to interrupt)", ...FREE_BOX.claude.slice(1)];
const review = { snapshotN: 1, at: 9, status: "done", verdict: "changes_requested", provider: "codex", builderHandoff: "- fix it", findings: [], ledger: [] };
const owing = { vendor: "claude", ptyId: "pty1", startedAt: 5, snapshots: [{ n: 1, sha: "a", at: 1 }], review, undeliveredVerdict: { snapshotN: 1, at: 9 } };
const cardWith = (builder: unknown) =>
  ({ id: "c1", workspaceId: "ws", title: "T", columnId: "in_progress", verifyHistory: [], builder }) as unknown as KanbanCard;

let onDisk: KanbanCard;
const now = () => useKanban.getState().byWorkspace.ws!.cards[0];
const owed = () => verdictOwed(now().builder, useBuilder.getState().verdictDelivery.c1)!;
const writes = () =>
  tauri().callsOf("pty_write").map((c) => new TextDecoder().decode(new Uint8Array(c.args.data as number[]))).filter((w) => w.includes("fix it"));
const auto = () => useBuilder.getState().sendVerdict("ws", "c1", owed(), "auto");
const button = (name: string) => screen.getByRole("button", { name });

function board(builder: unknown) {
  onDisk = cardWith(builder);
  useKanban.setState({ byWorkspace: { ws: { cards: [onDisk], loaded: true } } } as never);
}
async function session(rows = FREE_BOX.claude) {
  useBuilder.getState().attach("c1", "ws", now().builder!.ptyId!, "claude");
  setBuilderObserved("c1", true);
  tauri().fixture("builder_session_screens", [{ key: "c1", vendor: "claude", exited: false, lastOutputAt: 1, contentChangedAt: 1, rows }]);
  tauri().fixture("builder_box_read", boxOf("claude", rows));
  await refreshBuilderScreens();
  useBuilder.getState().markPromptBox("c1", rows === FREE_BOX.claude, rows === FREE_BOX.claude, false, true);
}
/** Plyloft starts with this on the card. */
async function restarted(builder: unknown = owing, rows = FREE_BOX.claude) {
  board(builder);
  lookForLeftOverVerdicts();
  await session(rows);
}

beforeEach(() => {
  resetChecksDeliveryForTests();
  useBuilder.setState({ byCard: {}, verdictDelivery: {} });
  useUnsent.setState({ list: [], cantKeep: new Set() });
  tauri().allowUnhandled();
  tauri().fixture("pty_write", null);
  tauri().fixture("builder_last_output_at", null);
  tauri().fixture("kanban_load", () => [onDisk]);
  tauri().fixture("builder_verdict_discarded", ({ at }: Record<string, unknown>) => {
    onDisk = { ...onDisk, builder: { ...onDisk.builder!, discardedVerdict: at as number } };
    return null;
  });
  tauri().fixture("builder_verdict_copied", ({ at }: Record<string, unknown>) => {
    onDisk = { ...onDisk, builder: { ...onDisk.builder!, copiedVerdict: at as number } };
    return null;
  });
  tauri().fixture("builder_verdict_typing", ({ at, on }: Record<string, unknown>) => {
    const owes = onDisk.builder!.undeliveredVerdict;
    if (owes && owes.at === at) onDisk = { ...onDisk, builder: { ...onDisk.builder!, undeliveredVerdict: { ...owes, tried: on as boolean } } };
    return null;
  });
  tauri().fixture("builder_verdict_delivered", () => {
    onDisk = { ...onDisk, builder: { ...onDisk.builder!, undeliveredVerdict: null } };
    return null;
  });
});

describe("findings still to send when Plyloft closed", () => {
  it("don't go in by themselves, with the card open and the session at its prompt", async () => {
    await restarted();
    renderUi(<BuilderRunStep card={now()} />);
    await act(async () => void (await new Promise((r) => setTimeout(r, 50))));
    expect(await auto()).toBe("not-owed");
    expect(writes()).toEqual([]);
    expect(dueMessagesOf(now())).toEqual([]);
  });

  it("are on the card with their text, and go once, on Send", async () => {
    await restarted();
    const { user } = renderUi(<CardUnsent card={now()} />);
    expect(screen.getByText("Plyloft closed before the Reviewer's findings reached the Builder.")).toBeTruthy();
    expect(screen.getByText(/- fix it/)).toBeTruthy();
    await user.click(button("Send"));
    await vi.waitFor(() => expect(writes()).toHaveLength(1));
    await vi.waitFor(() => expect(screen.queryByRole("button", { name: "Send" })).toBeNull());
    expect(await auto()).toBe("not-owed");
    expect(writes()).toHaveLength(1);
  });

  it("wait for no prompt after a Send while the Builder works: it says so, and they stay", async () => {
    await restarted(owing, RUNNING);
    const { user } = renderUi(<CardUnsent card={now()} />);
    await user.click(button("Send"));
    await vi.waitFor(() => expect(useToasts.getState().toasts.map((t) => t.title)).toContain("The review wasn't sent"));
    await session();
    expect(await auto()).toBe("not-owed");
    expect(writes()).toEqual([]);
    expect(button("Send")).toBeTruthy();
  });

  it("can't be sent with no session open, and another session doesn't get them either", async () => {
    board({ ...owing, ptyId: null });
    lookForLeftOverVerdicts();
    const { unmount } = renderUi(<CardUnsent card={now()} />);
    expect((button("Send") as HTMLButtonElement).getAttribute("aria-disabled") ?? String((button("Send") as HTMLButtonElement).disabled)).toBe("true");
    unmount();
    board({ ...owing, ptyId: "pty2" });
    await session();
    expect(owed().delivery).toBe("left");
    expect(await auto()).toBe("not-owed");
    expect(writes()).toEqual([]);
  });

  it("a Send that broke doesn't make them go by themselves into the next session", async () => {
    await restarted();
    useBuilder.setState({ verdictDelivery: { c1: { at: 9, ptyId: "pty1", state: "failed", error: "gone", leftOver: true } } });
    renderUi(<CardUnsent card={now()} />);
    expect(screen.getByText(/couldn't finish typing the Reviewer's findings into the session/)).toBeTruthy();
    board({ ...owing, ptyId: "pty2" });
    expect(owed().delivery).toBe("left");
  });

  it("Discard is remembered on the card, and nothing says the Builder has them", async () => {
    await restarted();
    const { user } = renderUi(<CardUnsent card={now()} />);
    await user.click(button("Discard"));
    await vi.waitFor(() => expect(owed().delivery).toBe("discarded"));
    expect(await auto()).toBe("not-owed");
    expect(changesRequestedResultLine("Codex", owed())).toBe("The Reviewer (Codex) asks for changes; you discarded them, so the Builder hasn't got them.");
    // The next start doesn't ask again.
    resetChecksDeliveryForTests();
    useBuilder.setState({ verdictDelivery: {} });
    lookForLeftOverVerdicts();
    expect(owed().delivery).toBe("discarded");
    expect(writes()).toEqual([]);
  });

  it("a Discard the card couldn't record leaves them there", async () => {
    await restarted();
    tauri().fixture("builder_verdict_discarded", () => {
      throw new Error("disk full");
    });
    const { user } = renderUi(<CardUnsent card={now()} />);
    await user.click(button("Discard"));
    await vi.waitFor(() => expect(useToasts.getState().toasts.map((t) => t.title)).toContain("The review wasn't discarded"));
    expect(button("Discard")).toBeTruthy();
    expect(owed().delivery).toBe("left");
  });

  it("Copy makes them the person's to send", async () => {
    await restarted();
    const { user } = renderUi(<CardUnsent card={now()} />);
    await user.click(button("Copy"));
    await vi.waitFor(() => expect(owed().delivery).toBe("copied"));
    await vi.waitFor(() => expect(now().builder?.copiedVerdict).toBe(9));
    expect(await auto()).toBe("not-owed");
    expect(writes()).toEqual([]);
  });

  it("have their row in the Inbox until they are settled", async () => {
    await restarted();
    const rows = () => unsentRows([], useKanban.getState().byWorkspace);
    expect(rows()).toMatchObject([{ id: "unsent:ws:c1", unsent: 1, unsentMaybe: false, target: { kind: "card", cardId: "c1" } }]);
    useKanban.setState({ byWorkspace: { ws: { cards: [{ ...now(), archived: true }], loaded: true } } } as never);
    expect(rows()).toEqual([]);
  });

  it("the card's header doesn't promise that they go with the session", () => {
    board({ ...owing, ptyId: null });
    lookForLeftOverVerdicts();
    const p = changesRequestedPresentation("changes-requested", {} as never, owed())!;
    expect(p.helper).toContain("then send them");
    expect(p.helper).not.toContain("the findings go to it");
  });

  it.each([
    ["discarded", { ...owing, discardedVerdict: 9 }, "You discarded them", false],
    ["copied", { ...owing, copiedVerdict: 9 }, "You copied them to send them yourself", true],
    ["perhaps arrived", { ...owing, undeliveredVerdict: { snapshotN: 1, at: 9, tried: true } }, "they may have arrived already", false],
  ] as const)("the header of findings %s says what comes first, with the session open and closed", (_, builder, status, toSend) => {
    const header = (ptyId: string | null) => {
      board({ ...builder, ptyId });
      lookForLeftOverVerdicts();
      return changesRequestedPresentation("changes-requested", {} as never, owed())!;
    };
    const open = header("pty1");
    expect(open.helper).toContain(status);
    expect(open.helper).toContain("Finish and check in the session saves the fixes");
    expect(open.helper).not.toContain("closed. Resume");
    expect(open.actionId).toBe("send-handed-over");

    const closed = header(null);
    expect(closed.helper).toContain(status);
    expect(closed.helper).toContain("The Builder's session is closed. Resume the session or Start fresh first");
    expect(closed.helper).toMatch(/Finish and check there starts the next review\.$/);
    expect(closed.helper).not.toContain("in the session saves");
    expect(closed.helper).not.toContain("..");
    expect(closed.helper.includes("then send them")).toBe(toSend);
    expect([closed.actionId, closed.actionLabel]).toEqual(["resume-session", "Resume"]);
  });
});

/** The look at the session's box, which a Send waits for: held until let go. */
function slowLook() {
  let letGo = () => {};
  const looked = new Promise<void>((resolve) => (letGo = resolve));
  tauri().fixture("builder_box_read", () => looked.then(() => boxOf("claude")));
  return () => act(async () => {
    letGo();
    await new Promise((r) => setTimeout(r, 50));
  });
}
const toasts = () => useToasts.getState().toasts.map((t) => t.title);

describe("the person's last word, while a Send still looks at the session", () => {
  it("Discard wins, also while the card is still being written", async () => {
    await restarted();
    let written = () => {};
    const writing = new Promise<void>((resolve) => (written = resolve));
    tauri().fixture("builder_verdict_discarded", ({ at }: Record<string, unknown>) =>
      writing.then(() => {
        onDisk = { ...onDisk, builder: { ...onDisk.builder!, discardedVerdict: at as number } };
        return null;
      }));
    const { user } = renderUi(<CardUnsent card={now()} />);
    const letGo = slowLook();
    await user.click(button("Send"));
    await user.click(button("Discard"));
    await letGo();
    expect(writes()).toEqual([]);
    written();
    await vi.waitFor(() => expect(owed().delivery).toBe("discarded"));
    expect(writes()).toEqual([]);
  });

  it("Copy wins", async () => {
    await restarted();
    const { user } = renderUi(<CardUnsent card={now()} />);
    // The clipboard takes its time too.
    let copied = () => {};
    vi.spyOn(navigator.clipboard, "writeText").mockReturnValueOnce(new Promise<void>((resolve) => (copied = resolve)));
    const letGo = slowLook();
    await user.click(button("Send"));
    await user.click(button("Copy"));
    await letGo();
    copied();
    await vi.waitFor(() => expect(owed().delivery).toBe("copied"));
    expect(writes()).toEqual([]);
  });

  it("a Discard that failed leaves Send as it was", async () => {
    await restarted();
    tauri().fixture("builder_verdict_discarded", () => {
      throw new Error("disk full");
    });
    const { user } = renderUi(<CardUnsent card={now()} />);
    await user.click(button("Discard"));
    await vi.waitFor(() => expect(toasts()).toContain("The review wasn't discarded"));
    await user.click(button("Send"));
    await vi.waitFor(() => expect(writes()).toHaveLength(1));
  });
});

describe("findings that were going in when Plyloft closed", () => {
  const tried = { ...owing, undeliveredVerdict: { snapshotN: 1, at: 9, tried: true } };

  it("may have arrived: the card and the Inbox say so", async () => {
    await restarted(tried);
    renderUi(<CardUnsent card={now()} />);
    expect(
      screen.getByText("Plyloft closed while the Reviewer's findings were going in. They may have arrived already: look at the session before you send them again."),
    ).toBeTruthy();
    expect(unsentRows([], useKanban.getState().byWorkspace)).toMatchObject([{ id: "unsent:ws:c1", unsentMaybe: true }]);
    expect(owed().status).toContain("may have arrived");
    expect(await auto()).toBe("not-owed");
  });

  it("are marked on the card before the first key, whoever sends them", async () => {
    board({ ...owing, undeliveredVerdict: null });
    lookForLeftOverVerdicts();
    board(owing);
    await session();
    let atFirstKey: boolean | undefined;
    tauri().fixture("pty_write", () => {
      atFirstKey ??= onDisk.builder?.undeliveredVerdict?.tried;
      return null;
    });
    expect(await auto()).toBe("sent");
    expect(atFirstKey).toBe(true);
  });

  it("aren't when the screen refused them: nothing was typed", async () => {
    await restarted();
    tauri().fixture("builder_box_write", false);
    await useBuilder.getState().sendVerdict("ws", "c1", owed(), "press");
    expect(tauri().callsOf("builder_verdict_typing").map((c) => c.args.on)).toEqual([true, false]);
    expect(onDisk.builder?.undeliveredVerdict?.tried).toBe(false);
  });

  it("stay in doubt whatever a later Send does", async () => {
    await restarted(tried);
    tauri().fixture("builder_box_write", false);
    await useBuilder.getState().sendVerdict("ws", "c1", owed(), "press");
    // Marked again, never unmarked.
    expect(tauri().callsOf("builder_verdict_typing").map((c) => c.args.on)).toEqual([true]);
    expect(onDisk.builder?.undeliveredVerdict?.tried).toBe(true);
  });

  it("are marked at the next Send when the broken one couldn't be", async () => {
    await restarted();
    // The earlier try broke, and its mark never reached the disk.
    useBuilder.setState({ verdictDelivery: { c1: { at: 9, ptyId: "pty1", state: "failed", error: "gone", leftOver: true } } });
    let atFirstKey: boolean | undefined;
    tauri().fixture("pty_write", () => {
      atFirstKey ??= onDisk.builder?.undeliveredVerdict?.tried;
      return null;
    });
    expect(await useBuilder.getState().sendVerdict("ws", "c1", owed(), "press")).toBe("sent");
    expect(atFirstKey).toBe(true);
  });
});

describe("a Send that arrived", () => {
  it("is over: Start fresh gives them to the new session by itself, as ever", async () => {
    await restarted();
    expect(await useBuilder.getState().sendVerdict("ws", "c1", owed(), "press")).toBe("sent");
    // Start fresh: the request for changes is owed to the new session.
    board({ ...owing, ptyId: "pty2" });
    lookForLeftOverVerdicts();
    renderUi(<CardUnsent card={now()} />);
    expect(screen.queryByText(/Plyloft closed/)).toBeNull();
    await session();
    expect(owed()).toMatchObject({ delivery: "unsent", leftOver: false });
    expect(await auto()).toBe("sent");
    expect(writes()).toHaveLength(2);
  });
});

describe("a review that settles while Plyloft runs", () => {
  it("still goes in by itself", async () => {
    board({ ...owing, review: null, undeliveredVerdict: null });
    lookForLeftOverVerdicts();
    board(owing);
    lookForLeftOverVerdicts();
    await session();
    expect(owed().delivery).toBe("unsent");
    expect(await auto()).toBe("sent");
    expect(writes()).toHaveLength(1);
  });

  it("so does one kept for a Builder that had never started: its start was the press", async () => {
    board({ ...owing, ptyId: null, startedAt: 0 });
    lookForLeftOverVerdicts();
    expect(useBuilder.getState().verdictDelivery).toEqual({});
  });
});
