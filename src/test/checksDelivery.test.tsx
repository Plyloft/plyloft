// 1.186.0: the checks' result reaches the Builder once, the card's page open
// or not (it was the page's own effect), and never by itself after a restart.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import type { KanbanCard } from "../ipc";
import { boxOf, FREE_BOX } from "./freeBox";
import { renderUi } from "./render";
import { tauri } from "./tauri";
import { UnsentChecks } from "../components/UnsentMessages";
import { checksOwed, checksResultMessage } from "../lib/checksDelivery";
import { verdictOwed } from "../lib/challengerReview";
import { refreshBuilderScreens, setBuilderObserved, useBuilder } from "../store/builderStore";
import { insteadOfChecksResult, resetChecksDeliveryForTests, sendChecksResult, stepChecksDelivery, useChecksDelivery } from "../store/checksDelivery";
import { useKanban } from "../store/kanbanStore";
import { lookForLeftOverChecks, resetLeftOverForTests, useUnsent } from "../store/unsentStore";

const RUNNING = ["✻ Working… (esc to interrupt)", ...FREE_BOX.claude.slice(1)];

function card(at: number, over: Record<string, unknown> = {}): KanbanCard {
  return {
    id: "c1",
    workspaceId: "ws",
    title: "T",
    columnId: "in_progress",
    verifyStatus: "failed",
    verifyHistory: [
      { verifyRunId: "r1", status: "failed", endedAt: at, summary: "verify failed: exit 1", steps: [{ kind: "lint", passed: false, elapsedMs: 1, reason: "two errors" }] },
    ],
    builder: { vendor: "claude", ptyId: "pty1", startedAt: 5, snapshots: [], undeliveredChecks: { verifyRunId: "r1", at } },
    ...over,
  } as unknown as KanbanCard;
}

let onDisk: KanbanCard;
const now = () => useKanban.getState().byWorkspace.ws!.cards[0];
const writes = () => tauri().callsOf("pty_write").map((c) => new TextDecoder().decode(new Uint8Array(c.args.data as number[])));

async function given(c: KanbanCard, rows = FREE_BOX.claude) {
  onDisk = c;
  useKanban.setState({ byWorkspace: { ws: { cards: [c], loaded: true } } } as never);
  tauri().fixture("builder_session_screens", [{ key: "c1", vendor: "claude", exited: false, lastOutputAt: 1, contentChangedAt: 1, rows }]);
  tauri().fixture("builder_box_read", boxOf("claude", rows));
  await refreshBuilderScreens();
}

beforeEach(() => {
  resetChecksDeliveryForTests();
  // The board was read before the checks ended.
  useKanban.setState({ byWorkspace: { ws: { cards: [], loaded: true } } } as never);
  lookForLeftOverChecks();
  useBuilder.setState({ byCard: {}, verdictDelivery: {} });
  tauri().allowUnhandled();
  tauri().fixture("pty_write", null);
  tauri().fixture("builder_last_output_at", null);
  tauri().fixture("kanban_load", () => [onDisk]);
  tauri().fixture("builder_checks_delivered", ({ verifyRunId }: Record<string, unknown>) => {
    if (onDisk.builder?.undeliveredChecks?.verifyRunId === verifyRunId) onDisk = { ...onDisk, builder: { ...onDisk.builder!, undeliveredChecks: null } };
    return null;
  });
});

describe("the checks' result", () => {
  it("goes in once with the card closed, never opened here", async () => {
    await given(card(10));
    await Promise.all([stepChecksDelivery(now()), stepChecksDelivery(now())]);
    await stepChecksDelivery(now());
    expect(writes()).toHaveLength(1);
    expect(writes()[0]).toContain("[Plyloft] Verification FAILED — exit 1.\n- lint: two errors");
    expect(tauri().callsOf("builder_checks_delivered")).toHaveLength(1);
  });

  it("waits for the turn to end", async () => {
    await given(card(10), RUNNING);
    await stepChecksDelivery(now());
    expect(writes()).toEqual([]);
    await given(card(10));
    await stepChecksDelivery(now());
    expect(writes()).toHaveLength(1);
  });

  it("is recorded again, not typed again, when the card couldn't be told", async () => {
    await given(card(10));
    let refuse = true;
    tauri().fixture("builder_checks_delivered", () => {
      if (refuse) throw new Error("disk full");
      onDisk = { ...onDisk, builder: { ...onDisk.builder!, undeliveredChecks: null } };
      return null;
    });
    await stepChecksDelivery(now());
    refuse = false;
    await stepChecksDelivery(now(), Date.now() + 10_000);
    expect(writes()).toHaveLength(1);
    expect(now().builder?.undeliveredChecks ?? null).toBeNull();
  });

  it("isn't sent when newer checks were asked for while Plyloft looked", async () => {
    await given(card(10));
    tauri().fixture("builder_box_read", () => {
      useKanban.setState({ byWorkspace: { ws: { cards: [{ ...onDisk, builder: { ...onDisk.builder!, undeliveredChecks: null } }], loaded: true } } } as never);
      return boxOf("claude");
    });
    await stepChecksDelivery(now());
    expect(writes()).toEqual([]);
    expect(useChecksDelivery.getState().byCard.c1).toBeUndefined();
  });

  it("gives way to the person's own Send of the failing checks", async () => {
    await given(card(10));
    await insteadOfChecksResult(now(), async () => {
      await stepChecksDelivery(now());
      return "sent";
    });
    expect(writes()).toEqual([]);
    expect(now().builder?.undeliveredChecks ?? null).toBeNull();
  });

  it("after a restart is shown, and goes only on Send", async () => {
    resetLeftOverForTests();
    // Whatever the clocks say.
    await given(card(Date.now() + 60_000));
    await stepChecksDelivery(now());
    expect(writes()).toEqual([]);
    useBuilder.getState().attach("c1", "ws", "pty1", "claude");
    setBuilderObserved("c1", true);
    useBuilder.getState().markPromptBox("c1", true, true, false, true);
    const { user } = renderUi(<UnsentChecks card={now()} />);
    expect(screen.getByText("The checks failed, but the Builder hasn't heard it.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Send" }));
    await vi.waitFor(() => expect(writes()).toHaveLength(1));
    setBuilderObserved("c1", false);
  });
});

it("a session that ended leaves the result on the card; the next one never gets it by itself", async () => {
  const c = card(10);
  await given({ ...c, builder: { ...c.builder!, ptyId: null } } as KanbanCard);
  await stepChecksDelivery(now());
  renderUi(<UnsentChecks card={now()} />);
  expect(screen.getByText("The checks failed, but the Builder hasn't heard it.")).toBeTruthy();
  await given(c);
  await stepChecksDelivery(now());
  expect(writes()).toEqual([]);
});

it("a run that ends while the person's own is on its way is still told", async () => {
  await given(card(10));
  await insteadOfChecksResult(now(), async () => {
    const newer = card(20);
    newer.verifyHistory![0].verifyRunId = "r2";
    newer.builder!.undeliveredChecks = { verifyRunId: "r2", at: 20 };
    await given(newer);
    return "sent";
  });
  expect(now().builder?.undeliveredChecks?.verifyRunId).toBe("r2");
});

it("a run with no record of its own owes nothing", () => {
  expect(checksOwed(card(5, { verifyHistory: [] }), () => false)).toBeNull();
  expect(checksResultMessage({ status: "passed", steps: [] })).toContain("No checks are set up");
});

it("findings the person copied stay theirs to send after a restart", () => {
  const review = { snapshotN: 1, at: 9, status: "done", verdict: "changes_requested", provider: "codex", builderHandoff: "- fix it", findings: [], ledger: [] };
  const builder = { vendor: "claude", ptyId: "p", startedAt: 1, snapshots: [{ n: 1, sha: "a", at: 1 }], review, undeliveredVerdict: { snapshotN: 1, at: 9 } };
  expect(verdictOwed(builder as never)?.delivery).toBe("unsent");
  expect(verdictOwed({ ...builder, copiedVerdict: 9 } as never)?.delivery).toBe("copied");
  expect(verdictOwed({ ...builder, copiedVerdict: 8 } as never)?.delivery).toBe("unsent");
});

describe("the failing checks the person sent, left unsent by a session that ended", () => {
  const kept = (at: number) =>
    useUnsent.setState({ list: [{ id: "m", workspaceId: "ws", sessionKey: "c1", ptyId: "old", text: "[Plyloft] fix", origin: "checks-fix", at, why: "ended" }] });
  it("speak for that run: the result doesn't go in beside them", async () => {
    const at = 5;
    await given(card(at));
    kept(at + 1);
    await stepChecksDelivery(now());
    expect(writes()).toEqual([]);
    useUnsent.setState({ list: [] });
  });
  it("not for a later run: its result goes in, and they go", async () => {
    const at = 5;
    await given(card(at));
    kept(at - 1);
    await stepChecksDelivery(now());
    expect(writes()).toHaveLength(1);
    expect(useUnsent.getState().list).toEqual([]);
  });
});

describe("whether the Builder heard it", () => {
  const MAYBE = "The checks failed. The Builder may have been told already: look at the session before you send it again.";
  const typing = () => tauri().callsOf("builder_checks_typing").map((c) => c.args.on);
  beforeEach(() => {
    tauri().fixture("builder_checks_typing", ({ on }: Record<string, unknown>) => {
      const b = onDisk.builder!;
      onDisk = { ...onDisk, builder: { ...b, undeliveredChecks: { ...b.undeliveredChecks!, tried: on as boolean } } };
      return null;
    });
  });
  const relaunched = async () => {
    resetChecksDeliveryForTests();
    await given(onDisk);
    lookForLeftOverChecks();
    renderUi(<UnsentChecks card={now()} />);
  };

  it("is in doubt on disk before the first key, so after a delivery nobody recorded too", async () => {
    let marked: unknown = null;
    tauri().fixture("pty_write", () => {
      marked = onDisk.builder!.undeliveredChecks!.tried;
      return null;
    });
    await given(card(10));
    tauri().fixture("builder_checks_delivered", () => {
      throw new Error("disk full");
    });
    await stepChecksDelivery(now());
    expect(writes()).toHaveLength(1);
    expect(marked).toBe(true);
    await relaunched();
    expect(screen.getByText(MAYBE)).toBeTruthy();
  });

  it("stays in doubt when the write broke, here and after a restart", async () => {
    await given(card(10));
    tauri().fixture("pty_write", () => {
      throw new Error("broken pipe");
    });
    await stepChecksDelivery(now());
    const { unmount } = renderUi(<UnsentChecks card={now()} />);
    expect(screen.getByText(MAYBE)).toBeTruthy();
    unmount();
    await relaunched();
    expect(screen.getByText(MAYBE)).toBeTruthy();
  });

  const broken = async (c: KanbanCard) => {
    await given(c);
    tauri().fixture("pty_write", () => {
      throw new Error("broken pipe");
    });
    await stepChecksDelivery(now());
    tauri().fixture("pty_write", null);
  };

  it("a Send the prompt refused never lets it go in by itself later", async () => {
    await broken(card(10));
    const before = writes().length;
    // Refused before the look at the screen, and by that look.
    await given(onDisk, RUNNING);
    await sendChecksResult(now());
    await given(onDisk);
    tauri().fixture("builder_box_read", boxOf("claude", RUNNING));
    await sendChecksResult(now());
    useBuilder.setState({ byCard: {} });
    await given(onDisk);
    await stepChecksDelivery(now());
    expect(writes()).toHaveLength(before);
    expect(useChecksDelivery.getState().byCard.c1?.state).toBe("failed");
  });

  it("is marked at the next Send when the broken one couldn't be, and a refusal doesn't unmark it", async () => {
    await broken(card(10));
    // The broken try's mark never reached the disk.
    onDisk = { ...onDisk, builder: { ...onDisk.builder!, undeliveredChecks: { ...onDisk.builder!.undeliveredChecks!, tried: false } } };
    await given(onDisk);
    const before = typing().length;
    tauri().fixture("builder_box_write", false);
    await sendChecksResult(now());
    expect(typing().slice(before)).toEqual([true]);
    expect(onDisk.builder!.undeliveredChecks!.tried).toBe(true);
  });

  it("an earlier run's broken write never hides the mark of a newer one", async () => {
    await broken(card(10));
    const newer = card(20);
    newer.verifyHistory![0].verifyRunId = "r2";
    newer.builder!.undeliveredChecks = { verifyRunId: "r2", at: 20 };
    await given(newer);
    let marked: unknown = null;
    tauri().fixture("pty_write", () => {
      marked = onDisk.builder!.undeliveredChecks!.tried;
      return null;
    });
    await stepChecksDelivery(now());
    expect(marked).toBe(true);
  });

  it("a session that never took it leaves no doubt", async () => {
    await given(card(10), RUNNING);
    await stepChecksDelivery(now());
    expect(typing()).toEqual([]);
  });
});
