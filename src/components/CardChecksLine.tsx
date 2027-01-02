import { useEffect, useState } from "react";
import { cardChecksLine, type CheckQueueStatus } from "../lib/checkQueue";
import { checkQueueStatus, onCheckQueueChanged } from "../lib/checkQueueIpc";
import { useWorkspaces } from "../store/workspaceStore";
import { useSettings } from "../store/settingsStore";
import { wallOn } from "../lib/settingsShape";
import "./ux/machineCpu.css";

/** Under Computer CPU: whose checks run and how many wait. Nothing when
 *  there is none. */
export function CardChecksLine() {
  const [status, setStatus] = useState<CheckQueueStatus | null>(null);
  const workspaces = useWorkspaces((s) => s.workspaces);
  const wall = useSettings((s) => wallOn(s.settings));
  useEffect(() => {
    let over = false;
    let changed = false;
    let stop: (() => void) | undefined;
    // Listen first, then read: a change told in between is newer than the read.
    void onCheckQueueChanged((next) => {
      changed = true;
      if (!over) setStatus(next);
    })
      .then((unlisten) => {
        if (over) return unlisten();
        stop = unlisten;
        return checkQueueStatus().then((now) => {
          if (!over && !changed) setStatus(now);
        });
      })
      .catch(() => {});
    return () => {
      over = true;
      stop?.();
    };
  }, []);

  const line = cardChecksLine(status, (id) => workspaces.find((w) => w.id === id)?.name, wall ? "projects" : "workspaces");
  if (!line) return null;
  return (
    <div className="ux-card-checks" title={line.title}>
      <span className="ux-card-checks-running">{line.running}</span>
      {line.waiting && <span className="ux-card-checks-waiting">{line.waiting}</span>}
    </div>
  );
}
