// Card 6.4: ⌘T on the Wall opens the AI last chosen in the project's box.
import { describe, expect, it } from "vitest";
import type { ShellEnvInfo } from "../ipc";
import { lastAiKind } from "../store/lastAi";
import { DEFAULT_SETTINGS, useSettings } from "../store/settingsStore";
import { useWallBox } from "../store/wallBox";

const BOTH = { claudePath: "/c", codexPath: "/x" } as ShellEnvInfo;
function given(wall: boolean, provider: "claude" | "codex" | null, terminals = {}) {
  useSettings.setState({
    settings: {
      ...DEFAULT_SETTINGS,
      behavior: { ...DEFAULT_SETTINGS.behavior, wall },
      terminals: { ...DEFAULT_SETTINGS.terminals, ...terminals },
    },
  });
  useWallBox.setState({ byWorkspace: { w: { pick: provider && { provider }, unsent: [] } as never } });
}

describe("⌘T on the Wall", () => {
  it("opens the AI last chosen, and what it opened before in every other case", () => {
    given(true, "codex");
    expect(lastAiKind("w", BOTH)).toBe("codex");
    expect(lastAiKind("w", { claudePath: "/c", codexPath: null } as ShellEnvInfo)).toBeNull();
    given(true, null);
    expect(lastAiKind("w", BOTH)).toBeNull();
    given(false, "codex");
    expect(lastAiKind("w", BOTH)).toBeNull();
    given(true, "codex", { defaultNewPaneKind: "claude" });
    expect(lastAiKind("w", BOTH)).toBeNull();
  });
});
