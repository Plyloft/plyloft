// 1.184.2: every Builder's session a test attaches waits at its empty prompt,
// unless the test draws another screen (`builder_box_read`). A message that
// goes in is recorded as the PTY write it becomes.
import { invoke } from "@tauri-apps/api/core";
import type { TauriStub } from "./tauri";
import type { BuilderBoxRead } from "../lib/builderBoxIpc";
import { useBuilder } from "../store/builderStore";

const RULE = "─".repeat(40);
export const FREE_BOX: Record<"claude" | "codex", string[]> = {
  claude: ["✻ Worked for 3s · done 9:20 AM", "", RULE, "❯", RULE, "  ⏵⏵ auto mode on (shift+tab to cycle)"],
  codex: ["─ Worked for 3s • 11:22", "", "›", "", "  gpt-6 high · ~/repo", "  ? for shortcuts"],
};

export function boxOf(vendor: string, rows = FREE_BOX[vendor === "codex" ? "codex" : "claude"]): BuilderBoxRead {
  return { vendor, rows, lastOutputAt: null };
}

export function freeBoxes(stub: TauriStub): void {
  stub.fixture("builder_box_read", ({ ptyId }: Record<string, unknown>) => {
    const rt = Object.values(useBuilder.getState().byCard).find((r) => r.ptyId === ptyId);
    return boxOf(rt?.vendor ?? "claude");
  });
  stub.fixture("builder_box_write", ({ ptyId, data }: Record<string, unknown>) =>
    invoke("pty_write", { id: ptyId, data }).then(() => true),
  );
}
