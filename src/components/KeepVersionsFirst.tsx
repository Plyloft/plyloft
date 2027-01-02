import { useEffect, useRef, useState, type ReactNode } from "react";
import { wallOn } from "../lib/settingsShape";
import { keepVersions } from "../store/keepVersions";
import { useSettings } from "../store/settingsStore";

/** What needs a saved version, once the folder has one: a copy of it. */
export function KeepVersionsFirst({ workspaceId, onLeft, children }: { workspaceId: string; onLeft: () => void; children: ReactNode }) {
  const [ready, setReady] = useState(() => !wallOn(useSettings.getState().settings));
  const left = useRef(onLeft);
  left.current = onLeft;
  useEffect(() => {
    if (ready) return;
    let live = true;
    void keepVersions(workspaceId, "copy").then((how) => {
      if (live) how === "left" ? left.current() : setReady(true);
    });
    return () => {
      live = false;
    };
  }, [workspaceId, ready]);
  return ready ? children : null;
}
