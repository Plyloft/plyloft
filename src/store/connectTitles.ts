/** What Terminals calls the chats Connect linked last time. Asked for when the
 *  offer is there and kept in the window only: a title can hold a piece of a
 *  prompt, so Connect saves none. */
import { useEffect, useMemo, useState } from "react";
import { connectTeamTitles, type ConnectState } from "../lib/connectIpc";

const NONE: Record<string, string> = {};

export function useTitledTeam(ws: string, state: ConnectState): ConnectState {
  const [titles, setTitles] = useState(NONE);
  const team = state.team;
  const unnamed = (team?.chats ?? []).flatMap((c) => (c.key && !c.name ? [c.key] : [])).join(" ");
  useEffect(() => {
    if (!unnamed) return;
    let live = true;
    connectTeamTitles(ws).then((next) => live && setTitles(next ?? NONE)).catch(() => {});
    return () => { live = false; };
  }, [ws, unnamed]);
  return useMemo(() => {
    if (!team?.chats.some((c) => c.key && !c.name && titles[c.key])) return state;
    return { ...state, team: { ...team, chats: team.chats.map((c) => (c.key && !c.name && titles[c.key] ? { ...c, title: titles[c.key] } : c)) } };
  }, [state, team, titles]);
}
