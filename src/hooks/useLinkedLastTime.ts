import { useEffect, useState } from "react";
import { connectControl } from "../lib/connectIpc";

/** Said wherever a session of the last quit is opened again. */
export const LINKED_LAST_TIME = "Linked with Connect last time: turn it on in the project before you reopen";

/** Which of these projects had Connect on with chats linked. It is off after a
 *  restart, and a chat reopened before it is on has no tools. */
export function useLinkedLastTime(workspaceIds: readonly string[], /** Read again when this changes: turning Connect off forgets them. */ on = false): ReadonlySet<string> {
  const [linked, setLinked] = useState<ReadonlySet<string>>(new Set());
  const ids = workspaceIds.join("|");
  useEffect(() => {
    let live = true;
    const read = async (id: string) => {
      const state = await connectControl(id, { op: "view" }, null).catch(() => null);
      return state && !state.enabled && state.team ? id : null;
    };
    void Promise.all(ids ? ids.split("|").map(read) : []).then((found) => {
      if (live) setLinked(new Set(found.filter((id): id is string => !!id)));
    });
    return () => { live = false; };
  }, [ids, on]);
  return linked;
}
