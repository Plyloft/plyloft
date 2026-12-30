import { useEffect, useMemo, useRef, useState } from "react";
import type { ConnectAction, ConnectState } from "../../lib/connectIpc";
import { clock } from "../../lib/connectListening";
import { connectWakeNext, DRAFT, HELD, LATE, STOPPED, wakeMayFinish, wakingOn, type HeldWhy } from "../../lib/connectWaking";
import { noTurnOpen, stillUnsent, textInBox, UNSENT, wakeChat } from "../../store/connectSend";
import { runWaits } from "../../lib/teamRun";
import { sentenceLeft } from "../../store/teamRunStore";
import { everyBeat } from "../../lib/connectTick";
import { CBtn, Select } from "../ux";

/** `item`: what waits for it. */
export type WakeHeld = { lead: string; to: string; words: string; why: HeldWhy; item?: string };
type Unsent = WakeHeld & { pty: string };
const EVERY = 5000;

/** While a permission is on, and only then: asks what waits, looks at that
 *  chat's screen, and lets the backend write. Any doubt leaves it alone until
 *  the next look, and the next chat gets its turn. One wake a look. A sentence
 *  left without its Enter is said until its box is empty, permission or not. */
export function useWaking(ws: string, state: ConnectState, now: () => ConnectState): WakeHeld[] {
  const on = wakingOn(state);
  const [held, setHeld] = useState<WakeHeld[]>([]);
  const [unsent, setUnsent] = useState<Unsent[]>([]);
  const read = useRef(now);
  read.current = now;
  // The workspace this is for: null once it closed.
  const here = useRef<string | null>(ws);
  useEffect(() => {
    here.current = ws;
    return () => {
      here.current = null;
      setUnsent([]);
    };
  }, [ws]);
  useEffect(() => {
    if (!on) return;
    let gone = false;
    let running = false;
    // Since when a chat with no turn open hasn't been seen free, by chat.
    const since = new Map<string, { item: string; at: number }>();
    // Not `gone`: the last wake turns the permission off before its Enter.
    const stopped = (lead: string) => (here.current !== ws || !wakeMayFinish(read.current(), lead) ? "Off" : null);
    const look = async (): Promise<WakeHeld[]> => {
      const left: WakeHeld[] = [];
      const next = await connectWakeNext(ws);
      // Nothing waits for it any more: its time begins again.
      for (const to of since.keys()) if (!next.some((n) => n.to === to)) since.delete(to);
      for (const { lead, to, item, pty, held } of next) {
        // Its first message comes before any wake.
        if (runWaits(read.current(), to)) continue;
        // Null: it was woken.
        const words = held ? HELD[held] : await wakeChat(ws, item, to, pty, () => stopped(lead));
        if (words === UNSENT) sentenceLeft(ws, to);
        if (words === UNSENT && here.current === ws) {
          setUnsent((u) => [...u.filter((x) => x.to !== to), { lead, to, pty, words, why: "unsent" }]);
          break;
        }
        if (!words) since.delete(to);
        if (!words || gone || !wakingOn(read.current())) break;
        // To the backend a box with text in it is only not free, as one at work.
        const draft = (!held || held === "busy" || held === "unknown") && textInBox(pty);
        const free = !draft && (!held || (held === "unknown" && (await noTurnOpen(pty))));
        if (!free) since.delete(to);
        else if (since.get(to)?.item !== item) since.set(to, { item, at: Date.now() });
        const late = Date.now() - (since.get(to)?.at ?? Infinity) >= LATE;
        left.push({ lead, to, item, words: draft ? DRAFT : words, why: draft ? "draft" : late ? "unclear" : held });
      }
      return left;
    };
    const stop = everyBeat(EVERY, async () => {
      if (running) return;
      running = true;
      try {
        const next = await look().catch(() => []);
        if (!gone) setHeld((h) => (JSON.stringify(h) === JSON.stringify(next) ? h : next));
      } finally {
        running = false;
      }
    });
    return () => {
      gone = true;
      stop();
      setHeld([]);
    };
  }, [ws, on]);
  const left = unsent.length > 0;
  useEffect(() => {
    if (!left) return;
    const timer = setInterval(() => setUnsent((u) => (u.every((x) => stillUnsent(x.pty)) ? u : u.filter((x) => stillUnsent(x.pty)))), EVERY);
    return () => clearInterval(timer);
  }, [left]);
  return useMemo(() => (unsent.length ? [...unsent, ...held.filter((h) => !unsent.some((u) => u.to === h.to))] : held), [unsent, held]);
}

const options = (values: number[], word: string) => values.map((n) => ({ value: String(n), label: `${n} ${word}${n === 1 ? "" : "s"}` }));

/** One orchestrator's permission. Off until the person's press. */
export function WakingRow({ lead, who, waking, held = [], name, act, busy }: {
  lead: string; who: string; waking?: NonNullable<ConnectState["waking"]>[string]; held?: WakeHeld[];
  name: (id: string) => string; act: (action: ConnectAction) => Promise<boolean>; busy?: boolean;
}) {
  const [wakes, setWakes] = useState("3");
  const [hours, setHours] = useState("1");
  const on = !!waking && !waking.stopped;
  const mine = held.filter((h) => h.lead === lead && (on || h.why === "unsent"));
  return (
    <li className="ux-connect-team-row">
      <div>
        <b>{who} and its chats</b>
        {on ? (
          <>
            <small>On until {clock(waking.until)} · {waking.left} of {waking.of} {waking.of === 1 ? "wake" : "wakes"} left</small>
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
        {mine.map((h) => <small key={h.to}>Something waits for {name(h.to)}. {h.words}</small>)}
      </div>
      {on
        ? <CBtn size="sm" aria-label={`Stop waking: ${who}`} onClick={() => void act({ op: "stopWaking", id: lead })}>Stop</CBtn>
        : <CBtn size="sm" aria-label={`Allow waking: ${who}`} disabled={busy}
            onClick={() => void act({ op: "allowWaking", id: lead, wakes: Number(wakes), hours: Number(hours) })}>Allow</CBtn>}
    </li>
  );
}
