// 1.186.0: at launch, through `startHeldMessages`, the Inbox names the cards of
// projects nobody opened yet that hold a message a Builder never got.
import { expect, it, vi } from "vitest";
import type { KanbanCard } from "../ipc";
import { tauri } from "./tauri";
import { startHeldMessages, unsentRows, useUnsent } from "../store/heldMessages";
import { useKanban } from "../store/kanbanStore";
import { useWorkspaces } from "../store/workspaceStore";

it("reads only the boards that hold something unsent, once the projects are known", async () => {
  tauri().allowUnhandled();
  const card = { id: "c1", workspaceId: "ws", title: "T", columnId: "in_progress", builder: { vendor: "claude", ptyId: null, snapshots: [] } } as unknown as KanbanCard;
  tauri().fixture("held_messages_load", [{ id: "m1", workspaceId: "ws", sessionKey: "c1", ptyId: "old", text: "[Plyloft] one", origin: "notice", at: 5 }]);
  tauri().fixture("held_messages_save", []);
  tauri().fixture("held_messages_projects", ["ws"]);
  tauri().fixture("kanban_load", [card]);
  const rows = () => unsentRows(useUnsent.getState().list, useKanban.getState().byWorkspace);
  useWorkspaces.setState({ workspaces: [], loaded: false });
  await startHeldMessages();
  expect(rows()).toEqual([]);
  expect(tauri().callsOf("held_messages_projects")).toEqual([]);
  useWorkspaces.setState({ workspaces: [{ id: "ws" }, { id: "quiet" }] as never, loaded: true });
  await vi.waitFor(() => expect(rows()).toHaveLength(1));
  expect(tauri().callsOf("kanban_load").map((c) => c.args.workspaceId)).toEqual(["ws"]);
});
