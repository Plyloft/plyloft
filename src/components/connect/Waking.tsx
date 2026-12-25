import { useEffect, useRef, useState } from "react";
import type { ConnectAction, ConnectState } from "../../lib/connectIpc";
import { clock } from "../../lib/connectListening";
import { connectWake, connectWakeNext, HELD, STOPPED, wakingOn } from "../../lib/connectWaking";
import { isWindows } from "../../lib/platform";
import { promptFree } from "../../store/connectSend";
import { CBtn, Select } from "../ux";

export type WakeHeld = { to: string; words: string };
const EVERY = 5000;

/** While a permission is on, and only then: asks what waits, looks at that
 *  chat's screen, and lets the backend write. Any doubt leaves it alone until
 *  the next look. */
export function useWaking(ws: string, state: ConnectState, now: () => ConnectState): WakeHeld | null {
  const on = !isWindows() && wakingOn(state);
  const [held, setHeld] = useState<WakeHeld | null>(null);
  const read = useRef(now);
  read.current = now;
  useEffect(() => {
    if (!on) return;
    let gone = false;
    let running = false;
    const stopped = () => (gone || !wakingOn(read.current()) ? "Off" : null);
    const look = async (): Promise<WakeHeld | null> => {
      const next = await connectWakeNext(ws);
      if (!next) return null;
      if (next.held) return { to: next.to, words: HELD[next.held] };
      const free = await promptFree(next.pty, stopped);
      if (!free.ok) return { to: next.to, words: free.words };
      await connectWake(ws, next.item, next.to);
      return null;
    };
    const timer = setInterval(async () => {
      if (running) return;
      running = true;
      try {
        const next = await look().catch(() => null);
        if (!gone) setHeld((h) => (h?.to === next?.to && h?.words === next?.words ? h : next));
      } finally {
        running = false;
      }
    }, EVERY);
    return () => {
      gone = true;
      clearInterval(timer);
      setHeld(null);
    };
  }, [ws, on]);
  return held;
}

const options = (values: number[], word: string) => values.map((n) => ({ value: String(n), label: `${n} ${word}${n === 1 ? "" : "s"}` }));

/** One orchestrator's permission. Off until the person's press. */
export function WakingRow({ lead, who, waking, held, name, act, busy }: {
  lead: string; who: string; waking?: NonNullable<ConnectState["waking"]>[string]; held?: WakeHeld | null;
  name: (id: string) => string; act: (action: ConnectAction) => Promise<boolean>; busy?: boolean;
}) {
  const [wakes, setWakes] = useState("3");
  const [hours, setHours] = useState("1");
  const on = !!waking && !waking.stopped;
  return (
    <li className="ux-connect-team-row">
      <div>
        <b>{who} and its chats</b>
        {on ? (
          <>
            <small>On until {clock(waking.until)} · {waking.left} of {waking.of} {waking.of === 1 ? "wake" : "wakes"} left</small>
            {held && <small>Something waits for {name(held.to)}. {held.words}</small>}
          </>
        ) : (
          <>
            <small>{waking?.stopped ? STOPPED[waking.stopped] : "Off"}</small>
            <span className="ux-connect-waking">
              <Select aria-label={`Wakes: ${who}`} value={wakes} onChange={setWakes} options={options([3, 6, 12], "wake")} />
              <Select aria-label={`For: ${who}`} value={hours} onChange={setHours} options={options([1, 4, 8], "hour")} />
            </span>
          </>
        )}
      </div>
      {on
        ? <CBtn size="sm" aria-label={`Stop waking: ${who}`} disabled={busy} onClick={() => void act({ op: "stopWaking", id: lead })}>Stop</CBtn>
        : <CBtn size="sm" aria-label={`Allow waking: ${who}`} disabled={busy}
            onClick={() => void act({ op: "allowWaking", id: lead, wakes: Number(wakes), hours: Number(hours) })}>Allow</CBtn>}
    </li>
  );
}
