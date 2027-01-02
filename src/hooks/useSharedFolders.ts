import { homeDir } from "@tauri-apps/api/path";
import { useEffect, useMemo, useState } from "react";
import { isWindows } from "../lib/platform";
import { sharedNameIds, switcherFolder } from "../lib/workspacePath";
import { useWorkspaces } from "../store/workspaceStore";

/** The folder of each project whose name another one has, as the switcher
 *  says it; a project with a name of its own isn't here. */
export function useSharedFolders(): ReadonlyMap<string, string> {
  const workspaces = useWorkspaces((s) => s.workspaces);
  const shared = useMemo(() => sharedNameIds(workspaces), [workspaces]);
  const [home, setHome] = useState<string | null>(null);
  const needed = shared.size > 0 && home === null;
  useEffect(() => {
    if (!needed) return;
    let live = true;
    homeDir()
      .then((h) => live && setHome(h))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [needed]);
  return useMemo(() => new Map(workspaces.filter((w) => shared.has(w.id)).map((w) => [w.id, switcherFolder(w.cwd, home, isWindows())])), [workspaces, shared, home]);
}
