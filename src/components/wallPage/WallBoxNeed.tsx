import { useEffect, useRef } from "react";
import { hasPathOverride } from "../../lib/diagnostics";
import { accountName, MAIN_ACCOUNT_ID } from "../../lib/claudeAccountNames";
import { machineWords } from "../../lib/platform";
import { NO_AI, signedOutWords, type BoxVendor } from "../../lib/wallBoxWords";
import { useClaudeAccounts } from "../../store/claudeAccountsStore";
import { lookAfterCommand, lookForPrograms, useDoctor } from "../../store/doctorStore";
import { useSettings } from "../../store/settingsStore";
import { useSetup } from "../../store/setupStore";
import { useTiles } from "../../store/tileStore";
import { useUi } from "../../store/uiStore";
import { AI, type BoxNeed } from "../../store/wallBox";
import { WallButton } from "../wall";

type Tiles = ReturnType<typeof useTiles.getState>["byWorkspace"];

/** Setup's own AI step does it, with its own questions, and comes back here. */
export function toSetup(tool: BoxVendor, action: "install" | "sign-in"): void {
  // With Program folders set it may be installed and only out of that list:
  // the step says so, and nothing is started.
  const elsewhere = action === "install" && hasPathOverride(useSettings.getState().settings.shell.pathOverride);
  useSetup.getState().openSetup("rerun", "ai", { alone: true, ...(elsewhere ? {} : { aiAction: { tool, action } }) });
}

/** An account Plyloft added is signed in where it is listed; Setup signs in
 *  Claude's own. */
function signIn({ provider, account }: Extract<BoxNeed, { kind: "signIn" }>): void {
  const name = account && account !== MAIN_ACCOUNT_ID ? accountName(useClaudeAccounts.getState().rows, account) : null;
  if (name) useUi.getState().openSettingsSection("claude-codex", { row: name });
  else toSetup(provider, "sign-in");
}

/** A shell is at its prompt again, and wasn't a moment ago. */
function shellCameBack(now: Tiles, before: Tiles): boolean {
  return Object.entries(now).some(([ws, its]) => its !== before[ws] && its?.tiles.some((t) => t.kind === "shell" && t.readiness?.matcherIdle === true &&
    before[ws]?.tiles.find((b) => b.id === t.id)?.readiness?.matcherIdle === false));
}

/** While something is missing: read again once it may have been put right.
 *  Null: nothing is. */
export function useReadBack(kind: BoxNeed["kind"] | null): void {
  // Put right in Setup, in Settings or elsewhere: read again as the person
  // comes back.
  const setup = useSetup((s) => s.open);
  const settings = useUi((s) => s.settingsOverlayOpen);
  const away = setup || settings;
  const was = useRef(false);
  useEffect(() => {
    const read = (command = false) => {
      if (kind === "none") return command ? lookAfterCommand() : lookForPrograms();
      void useDoctor.getState().refresh();
      void useClaudeAccounts.getState().refresh();
    };
    if (kind && was.current && !away) read();
    was.current = away;
    if (away || !kind) return;
    const back = () => read();
    window.addEventListener("focus", back);
    // A command ended in a terminal here: it may be the one that did it.
    const off = useTiles.subscribe((s, before) => s.byWorkspace !== before.byWorkspace && shellCameBack(s.byWorkspace, before.byWorkspace) && read(true));
    return () => {
      window.removeEventListener("focus", back);
      off();
    };
  }, [kind, away]);
}

/** Why no chat can start, in one line, and the press that puts it right. What
 *  is written waits: nothing goes by itself after. */
export function WallBoxNeed({ need, who }: { need: BoxNeed; who: string }) {
  const { kind } = need;
  useReadBack(kind);
  return (
    <div className="wall-box-line">
      <p>{kind === "none" ? machineWords(NO_AI) : signedOutWords(who)}</p>
      {kind === "none"
        ? (
          <div className="wall-box-both">
            {(["claude", "codex"] as const).map((tool) => <WallButton key={tool} onClick={() => toSetup(tool, "install")}>{`Set up ${AI[tool]}`}</WallButton>)}
          </div>
        )
        : <WallButton onClick={() => signIn(need)}>Sign in</WallButton>}
    </div>
  );
}
