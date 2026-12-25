import { useState } from "react";
import { clock, listeningWords, stoppedKey, type TeamListening } from "../../lib/connectListening";
import { useConnectReports } from "../../store/connectReports";
import { CBtn } from "../ux";

/** What the press did not reach, by chat. */
export type NotStarted = { id: string; words: string }[];

/** One line for the whole team, before its waits end and after. */
export function ListeningRow({ listening, name, onListen, busy }: {
  listening: TeamListening; name: (id: string) => string; onListen: () => Promise<NotStarted>; busy?: boolean;
}) {
  const see = useConnectReports((s) => s.see);
  const [running, setRunning] = useState(false);
  const [left, setLeft] = useState<NotStarted>([]);
  const { soon, stopped } = listening;
  if (!soon.length && !stopped.length && !left.length) return null;
  const words = listeningWords(listening);
  const label = stopped.length || !soon.length ? "Start listening" : "Keep listening";
  return (
    <li className="ux-connect-team-row">
      <span>
        <b>{words || "Not every chat started"}</b>
        {stopped.length > 0 && <small>{stopped.map((s) => name(s.id)).join(", ")}</small>}
        {soon.length > 0 && <small>{soon.map((s) => `${name(s.id)} until ${clock(s.at)}`).join(", ")}</small>}
        {stopped.length > 0 && <small>Types each chat’s own message again and sends it, only where the prompt is empty. It uses your plan.</small>}
        {left.map((l) => <small key={l.id}>Not started: {name(l.id)}. {l.words}</small>)}
      </span>
      <span className="ux-connect-earlier-actions">
        <CBtn size="sm" disabled={busy || running} onClick={async () => {
          setRunning(true);
          try {
            setLeft(await onListen());
          } finally {
            setRunning(false);
          }
        }}>{label}</CBtn>
        {(stopped.length > 0 || (!soon.length && left.length > 0)) && (
          <CBtn size="sm" tone="quiet" disabled={running} onClick={() => { setLeft([]); see(stopped.map(stoppedKey)); }}>Not now</CBtn>
        )}
      </span>
    </li>
  );
}
