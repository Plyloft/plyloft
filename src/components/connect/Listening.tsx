import { useState } from "react";
import { clock, listeningWords, stoppedKey, type TeamListening } from "../../lib/connectListening";
import { useConnectReports } from "../../store/connectReports";
import { CBtn } from "../ux";

/** What the press did not reach, by chat. */
export type NotStarted = { id: string; words: string }[];

/** One line for the whole team, before its waits end and after. */
export function ListeningRow({ listening, name, onListen, busy, again: how = "prepare it again in Links" }: {
  listening: TeamListening; name: (id: string) => string; onListen: () => Promise<NotStarted>; busy?: boolean; /** How Timed listening goes on, here. */ again?: string;
}) {
  const see = useConnectReports((s) => s.see);
  const [running, setRunning] = useState(false);
  const [left, setLeft] = useState<NotStarted>([]);
  const { soon, stopped } = listening;
  // Only while it is still so: a chat that listens or works again did start.
  const still = left.filter((l) => stopped.some((s) => s.id === l.id));
  if (still.length !== left.length && !running) setLeft(still);
  if (!soon.length && !stopped.length) return null;
  const again = soon.filter((s) => !s.timed);
  const label = stopped.length ? "Start listening" : "Keep listening";
  return (
    <li className="ux-connect-team-row">
      <span>
        <b>{listeningWords(listening)}</b>
        {stopped.length > 0 && <small>{stopped.map((s) => name(s.id)).join(", ")}</small>}
        {again.length > 0 && <small>{again.map((s) => `${name(s.id)} until ${clock(s.at)}`).join(", ")}</small>}
        {stopped.length > 0 && <small>Types each chat’s own message again and sends it, only where the prompt is empty. It uses your plan.</small>}
        {soon.filter((s) => s.timed).map((s) => (
          <small key={s.id}>{name(s.id)} is in Timed listening until {clock(s.at)}. To go on, {how}.</small>
        ))}
        {still.map((l) => <small key={l.id}>Not started: {name(l.id)}. {l.words}</small>)}
      </span>
      <span className="ux-connect-earlier-actions">
        {(stopped.length > 0 || again.length > 0) && <CBtn size="sm" disabled={busy || running} onClick={async () => {
          setRunning(true);
          try {
            setLeft(await onListen());
          } finally {
            setRunning(false);
          }
        }}>{label}</CBtn>}
        {stopped.length > 0 && (
          <CBtn size="sm" tone="quiet" disabled={running} onClick={() => { setLeft([]); see(stopped.map(stoppedKey)); }}>Not now</CBtn>
        )}
      </span>
    </li>
  );
}
