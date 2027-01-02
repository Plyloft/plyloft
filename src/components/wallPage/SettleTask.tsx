import { useState } from "react";
import type { RunBlock } from "../../lib/connectIpc";
import { connectRunUnblock, type Unblock } from "../../lib/connectRunIpc";
import { n } from "../../lib/connectRunView";
import { taskName } from "../../lib/teamPage";
import { WallButton, WallSheet } from "../wall";

/** A task that stopped with something still wrong: what was found, and the
 *  person's two answers. Both are about what is shown here: once that moved,
 *  Plyloft turns them down, says so, and this shows how it is now (`latest`;
 *  none: nothing is left to answer). */
export function SettleTask({ ws, block: opened, latest, task, turns, onClose, onDone }: { ws: string; block: RunBlock; latest: RunBlock | undefined; task: string; turns: number; onClose: () => void; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState("");
  // What is read stays still until an answer is turned down, then is read again.
  const [block, setBlock] = useState(opened);
  const [stale, setStale] = useState(false);
  if (stale && latest && latest.mark !== block.mark) {
    setBlock(latest);
    setStale(false);
  }
  const over = !!refused && !latest;
  const again = block.can.includes("again");
  const answer = async (way: Unblock) => {
    setBusy(true);
    try {
      await connectRunUnblock(ws, block.task, block.mark, way);
      onDone();
      onClose();
    } catch (e) {
      setRefused(typeof e === "string" ? e : "Plyloft couldn’t do that. Try again.");
      setStale(true);
      onDone();
    } finally {
      setBusy(false);
    }
  };
  const checks = block.what === "checksFailed";
  const after = block.round ? ` after ${n(block.round, "fix", "fixes")}` : "";
  return (
    <WallSheet title={`What now with ${taskName(task)}?`} cross onClose={onClose}
      // Turned down, that is said first: before what to choose from.
      lede={<>{refused && <span className="wall-settle-refused" role="alert">{refused}</span>}{checks ? `The project’s checks still fail${after}.` : `The reviewer still found something${after}.`}</>}
      actions={over ? <WallButton look="main" onClick={onClose}>Close</WallButton> : <>
        <WallButton disabled={busy} onClick={() => void answer("take")}>Take it as it is</WallButton>
        {again && <WallButton look="main" disabled={busy} onClick={() => void answer("again")}>One more try</WallButton>}
      </>}>
      {block.found ? <p className="wall-map-text wall-settle-found" dir="auto" tabIndex={0} aria-label={checks ? "What the check printed" : "What the reviewer wrote"}>{block.found}</p>
        : <p className="wall-settle-line">{checks ? "What the check printed" : "What the reviewer wrote"}{block.tooLong ? " is too long to show here. Open the reviewer’s chat to read it." : " isn’t kept after a restart."}{again && !block.tooLong && " One more try looks at the work again first."}</p>}
      {block.moved && <p className="wall-settle-line">Its copy has a newer commit since then. What is written here is about the one before.</p>}
      {!over && <ul className="wall-settle">
        <li>{again ? <><b>One more try:</b> the same chat fixes it, then it is looked at again. {n(turns, "turn")} of the team left.</> : "Another try isn’t possible now: its chat is closed or has other work, or the team has no turns left."}</li>
        <li><b>Take it as it is:</b> the team goes on. The task stays marked as not approved.</li>
      </ul>}
    </WallSheet>
  );
}
