import { useEffect } from "react";
import { useNow } from "../../hooks/useNeedsYou";
import { briefFor, newsWords, teamBrief, type TeamBrief } from "../../lib/teamBrief";
import { wallMap } from "../../lib/wallMap";
import { openWallChat } from "../../store/openWallItem";
import { briefsOf, tellBrief, useTeamBriefs } from "../../store/teamBriefs";
import { leftName } from "../../store/teamNames";
import { useTiles } from "../../store/tileStore";
import { openChatBeside } from "../../store/wallBeside";
import { openTeamMap } from "../../store/wallCopies";
import { StateMark, WallButton, WallRow, WallRows } from "../wall";
import { onlyTeam, teamsIn, type TeamMapProps } from "./TeamMap";
import { useTeamPage } from "./useTeamPage";
import { addsBeside } from "./addsBeside";

type Briefed = TeamMapProps & { tileOf: (chat: string | null, slot?: string) => string | null };

/** Says each team of the project in few words, for whoever shows it. */
export function TeamBriefs(props: Briefed) {
  return <>{teamsIn(props.state, props.run, props.nodes).map((t) => (
    <Brief key={t.id} {...props} id={t.id} name={t.name} lead={t.lead?.id} run={t.lead ? null : props.run} state={t.lead ? onlyTeam(props.state, t.lead.id) : props.state} />
  ))}</>;
}
function Brief({ id, name, lead, tileOf, ...props }: Briefed & { id: string; name: string; lead?: string }) {
  const { ws, run, state, nodes } = props;
  const { page } = useTeamPage(props);
  const tiles = useTiles((s) => s.byWorkspace[ws]?.tiles);
  const called = (tile: string) => { const t = tiles?.find((x) => x.id === tile); return t?.teamName ? leftName(t) ?? t.label : null; };
  const brief = teamBrief({ called, key: id, name, head: page.head, run, state, tileOf, map: wallMap({ run, state, page, chats: nodes.map((n) => n.id), lead }) });
  useEffect(() => tellBrief(ws, id, brief));
  useEffect(() => () => tellBrief(ws, id, null), [ws, id]);
  return null;
}

/** The Map, small, beside a chat of its team: who works and who waits for
 *  what, and a press goes to that chat. */
export function TeamAside({ ws, brief, front }: { ws: string; brief: TeamBrief; front: readonly string[] }) {
  return (
    <section className="wall-team-aside" aria-label={`Map of the team: ${brief.name}`}
      onClickCapture={addsBeside((el) => {
        const at = [...(el.closest("ul")?.children ?? [])].findIndex((li) => li.contains(el));
        const tile = brief.rows[at]?.tile;
        return !!tile && !front.includes(tile) && openChatBeside(ws, tile);
      })}>
      <h3 title={brief.name}>{brief.name}</h3>
      <WallRows label="Chats of the team">
        {brief.rows.map((r) => (
          <WallRow key={r.id} place={r.side ? undefined : r.after ? "after" : "lane"} label={r.name} detail={r.say || undefined} title={[r.name, r.say].filter(Boolean).join(". ")}
            mark={{ state: r.mark }} current={!!r.tile && front.includes(r.tile)} onPress={r.tile ? () => openWallChat(ws, r.tile) : undefined} />
        ))}
      </WallRows>
    </section>
  );
}

/** Under an open chat or card: how its team is, and the way to the Map. */
export function TeamLine({ ws, tiles }: { ws: string; tiles: readonly string[] }) {
  const brief = briefFor(useTeamBriefs(briefsOf(ws)), tiles);
  return brief && <Line ws={ws} brief={brief} />;
}
function Line({ ws, brief }: { ws: string; brief: TeamBrief }) {
  const now = useNow();
  const words = brief.head.replace(/[.!?]$/, "");
  return (
    <div className="wall-team-foot" data-ply-team-foot="">
      <StateMark state={brief.mark} />
      <p title={`${brief.name}. ${brief.head}`}><span role="status">{brief.news === null ? brief.head : words}</span>{brief.news !== null && <span> · {newsWords(brief.news, now)}</span>}</p>
      <WallButton look="quiet" onClick={() => openTeamMap(ws)}>Open the Map</WallButton>
    </div>
  );
}
