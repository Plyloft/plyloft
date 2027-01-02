import { wallOn } from "../lib/settingsShape";
import { chosenNewTileKind, newTileKindFor, type NewTileKind } from "../lib/newTileKind";
import type { ShellEnvInfo } from "../ipc";
import { useSettings } from "./settingsStore";
import { boxOf, useWallBox } from "./wallBox";

/** Card 6.4: ⌘T on the Wall opens the AI last chosen in the project's box.
 *  Null where that says nothing: the Wall is off, none was chosen, it isn't on
 *  this computer, or the person chose what ⌘T opens before the Wall. */
export function lastAiKind(ws: string, env: ShellEnvInfo | null | undefined): NewTileKind | null {
  const settings = useSettings.getState().settings;
  const last = boxOf(ws).pick?.provider;
  if (!wallOn(settings) || !last || chosenNewTileKind(settings.terminals) !== "shell") return null;
  const kind = newTileKindFor(
    { defaultNewPaneKind: "shell", newTileKind: last },
    { claude: Boolean(env?.claudePath), codex: Boolean(env?.codexPath) },
  );
  return kind === "shell" ? null : kind;
}

export function useLastAiKind(ws: string | null, env: ShellEnvInfo | null | undefined): NewTileKind | null {
  useSettings((s) => s.settings);
  useWallBox((s) => (ws ? s.byWorkspace[ws]?.pick : null));
  return ws ? lastAiKind(ws, env) : null;
}
