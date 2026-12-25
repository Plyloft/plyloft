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

/** Codex's box with a paste not sent yet in it (its Enter is a write of its
 *  own on Windows), as Codex draws it. */
export function codexHolding(text: string): string[] {
  const shown = text.length > 1000 ? [`[Pasted Content ${text.length} chars]`] : text.split("\n");
  return [...FREE_BOX.codex.slice(0, 2), ...shown.map((line, i) => (i === 0 ? `› ${line}` : `  ${line}`)), ...FREE_BOX.codex.slice(3)];
}

export function freeBoxes(stub: TauriStub): void {
  const inBox = new Map<unknown, string>();
  stub.fixture("builder_box_read", ({ ptyId }: Record<string, unknown>) => {
    const rt = Object.values(useBuilder.getState().byCard).find((r) => r.ptyId === ptyId);
    const text = inBox.get(ptyId);
    return rt?.vendor === "codex" && text ? boxOf("codex", codexHolding(text)) : boxOf(rt?.vendor ?? "claude");
  });
  // As the backend: the screen is read once more, and one that isn't the
  // screen judged gets nothing.
  stub.fixture("builder_box_write", async ({ ptyId, rows, data }: Record<string, unknown>) => {
    const now = await invoke<BuilderBoxRead | null>("builder_box_read", { ptyId });
    if (!now || JSON.stringify(now.rows) !== JSON.stringify(rows)) return false;
    await invoke("pty_write", { id: ptyId, data });
    const bytes = new TextDecoder().decode(new Uint8Array(data as number[]));
    // eslint-disable-next-line no-control-regex
    inBox.set(ptyId, bytes.endsWith("\r") ? "" : bytes.replace(/\x1b\[20[01]~/g, ""));
    return true;
  });
  stub.fixture("typed_prompt_waiting", null);
  stub.fixture("builder_session_screens", []);
}
