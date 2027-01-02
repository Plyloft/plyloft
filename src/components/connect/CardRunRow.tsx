import { useState } from "react";
import { lineOn, lineOpen, lineWords, moreHours, outOfTime, pausedWords } from "../../lib/cardRun";
import type { ConnectAction, ConnectState } from "../../lib/connectIpc";
import { endLine, resumeLine, stopLine, useCardRun, useNoteLine } from "../../store/cardRunStore";
import { useKanban } from "../../store/kanbanStore";
import { goToCenterMode, useUi } from "../../store/uiStore";
import { CBtn } from "../ux";
import "../ux/connectRestore.css";

/** The cards of a Create and start: how they are going, Stop and Resume. Its
 *  presses don't wait for another action of Connect's. */
export function CardRunRow({ ws, state }: { ws: string; state: ConnectState; act: (action: ConnectAction) => Promise<boolean>; busy?: boolean }) {
  useNoteLine(ws, state);
  const line = useCardRun((s) => s.lines[ws]);
  const at = useCardRun((s) => s.stoppedAt[ws]);
  const board = useKanban((s) => s.byWorkspace[ws]?.cards);
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);
  const run = line?.run;
  if (!run) return null;
  const now = Date.now();
  const press = async (what: () => Promise<void>) => {
    setFailure("");
    setBusy(true);
    try {
      await what();
    } catch (e) {
      setFailure(typeof e === "string" ? e : "Plyloft couldn’t confirm it. Look again in a moment.");
    } finally {
      setBusy(false);
    }
  };
  const on = lineOn(run, now);
  const open = lineOpen(run);
  // Nothing left to start or to follow: paused says nothing any more.
  const stopped = board?.find((c) => c.id === at);
  const paused = open ? pausedWords(run, now, stopped?.title, stopped?.builder?.ptyId ? at : undefined) : null;
  const more = outOfTime(run) || (run.until != null && now >= run.until);
  const add = moreHours(run);
  const look = (run.why ? at : undefined) ?? run.cards.find((c) => c.step === "needsYou")?.id;
  return (
    <section className="ux-connect-restore" aria-label="Cards being started">
      <div className="ux-connect-restore-head">
      <span role="status">{lineWords(run, board)}{paused && ` · ${paused}`}</span>
      <div className="ux-connect-restore-actions">
      {look && board?.some((c) => c.id === look) && <CBtn onClick={() => useUi.getState().selectCard(ws, look, true)}>Open the card</CBtn>}
      {!look && <CBtn onClick={() => goToCenterMode(ws, "board")}>Open the Board</CBtn>}
      {open && on && <CBtn title="No other card starts. The Builders already at work go on." onClick={() => void press(() => stopLine(ws))}>Stop</CBtn>}
      {open && !on && (!more || add > 0) && (
        <CBtn disabled={busy} onClick={() => void press(() => resumeLine(ws, more ? add : undefined))}>
          {more ? `Add ${add} ${add === 1 ? "hour" : "hours"} and resume` : "Resume"}
        </CBtn>
      )}
      {!(open && on) && <CBtn tone="quiet" disabled={busy} title="The cards stay on the Board." onClick={() => void press(() => endLine(ws))}>{open ? "Start no more" : "Close"}</CBtn>}
      </div>
      </div>
      {failure && <span role="alert">{failure}</span>}
    </section>
  );
}
