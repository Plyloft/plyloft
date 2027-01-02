import { useId, useState, type ReactNode } from "react";
import { accountWords } from "../../lib/connectAccounts";
import type { ConnectAction, RunAction, TeamRun } from "../../lib/connectIpc";
import { modelWords } from "../../lib/connectModels";
import { mapName, PART, runLine, runState, wakesLeft, lasts, msLeft, n } from "../../lib/connectRunView";
import { teamOf } from "../../lib/connectTeam";
import { handLeads, helps, type TeamRow } from "../../lib/teamPage";
import { useClaudeAccountRows } from "../../store/claudeAccountsStore";
import { useModelCatalog } from "../../store/modelCatalogStore";
import { ListeningRow } from "../connect/Listening";
import { RunCopies } from "../connect/RunCopies";
import { type TeamProps, type Waiting } from "../connect/Team";
import { WallButton, WallRow, WallSurface } from "../wall";
import { Mapped, useTeamPage } from "./useTeamPage";
import { useStopPress } from "./stopPress";
import "./teamPage.css";

export interface TeamPageProps extends Omit<TeamProps, "act" | "ws"> {
  ws: string;
  /** Null: a team made by hand. */
  run: TeamRun | null;
  act: (action: RunAction) => Promise<boolean>;
  connect: (action: ConnectAction) => Promise<boolean>;
  /** What went wrong with the last press, in its own words. */
  error?: string;
  onRefresh?: () => void;
  /** Lines of today's page that aren't about this moment, and how many of
   *  them the person hasn't seen. */
  notices?: ReactNode;
  /** `teamPage`'s: the team that ended here last, and the links made again. */
  ended?: { at: number; lead: string | null } | null;
  relinked?: ReadonlySet<string>;
  toRead?: number;
  onEnd: () => void;
  onOpenCopies: () => void;
  /** What its copies changed, where that can be shown by itself. */
  onChanges?: () => void;
  onMap: () => void;
  onChats: () => void;
  onPauseAll: () => void;
  onTurnOff: () => void;
}

/** A team in the Wall's look: what happens now in one sentence, the one thing
 *  the person can do about it, and its tasks. The rest is behind Details. */
export function TeamPage(props: TeamPageProps) {
  const { ws, run, state, nodes, act, error, onRefresh, toRead = 0, onFocus, onSlot } = props;
  const its = useTeamPage(props);
  const { page, resume, main, sheets, troubles } = its;
  const canStop = run?.state === "on" && !run.ready;
  const stopped = useStopPress(canStop);
  const [open, setOpen] = useState(false);
  const details = useId();
  const openRow = (r: TeamRow) => (r.chat && nodes.some((x) => x.id === r.chat) ? () => onFocus([r.chat!]) : r.slot?.pty && onSlot ? () => onSlot(r.slot!) : undefined);
  return (
    <WallSurface>
      <section className="wall-team" aria-label="Your team" data-run-state={run ? runState(run, { asks: nodes, items: state.items, before: state.before, held: props.wakeHeld }) : "hand"} data-run-why={run?.why ?? undefined} data-wall-run={run ? `${ws}:${run.id}` : undefined}>
        <div className="wall-team-top">
          <p title={run?.goal}>{run ? run.goal.trim().split("\n")[0] : `Team of ${teamOf(state).length}`}</p>
          {canStop && <WallButton look="quiet" data-run="stop" onClick={(e) => stopped(e, act({ op: "pauseRun" }))}>Stop</WallButton>}
        </div>
        <h2 className="wall-team-head" role="status">{page.head}</h2>
        {page.sub && <p className="wall-team-sub">{page.sub}</p>}
        {run?.state === "paused" && resume.extra && <Mapped><div className="wall-team-asks">{resume.extra}</div></Mapped>}
        {main}
        {troubles && <p role="alert" className="wall-team-trouble">{troubles}{error && <> <WallButton look="quiet" onClick={onRefresh}>Refresh</WallButton></>}</p>}
        {page.rows.length > 0 && (
          <ul className="wall-team-rows" aria-label="Tasks">
            {page.rows.map((r) => <WallRow key={r.id} label={r.what} title={r.full} value={r.who} mark={{ state: r.mark }} onPress={openRow(r)} />)}
          </ul>
        )}
        <WallButton look="quiet" aria-expanded={open} aria-controls={details} onClick={() => setOpen(!open)}>
          {open ? "Hide details" : toRead ? `Details · ${toRead} to read` : "Details"}
        </WallButton>
        <div id={details} className="wall-team-details" hidden={!open}>
          <TeamDetails {...props} its={its} />
        </div>
      </section>
      {sheets}
    </WallSurface>
  );
}

/** All that isn't about this moment: behind Details, and the page "Time, turns
 *  and copies" of the Map. */
export function TeamDetails({ its, ...props }: TeamPageProps & { its: ReturnType<typeof useTeamPage> }) {
  const { ws, run, state, nodes, notices, listening, onListen, onEnd, onOpenCopies } = props;
  const { waiting, told, openLead, canOpenLead, start } = its;
  const over = run?.state !== "paused" && !!run?.ready;
  return (
    <>
      {(waiting.length > 0 || told > 0) && (
        <section>
          <h3 className="wall-team-title">Waits for you</h3>
          <ul className="wall-team-list" aria-label="Waits for you">
            {listening && onListen && told > 0 && <Mapped><ListeningRow listening={listening} name={(id) => nodes.find((x) => x.id === id)?.name ?? "Closed chat"} onListen={onListen} again="choose Listen for a while… in its menu on the Map" /></Mapped>}
            {waiting.map((w) => <WaitingRow key={w.key} row={w} help={w.key.startsWith("wake-") ? helps({ held: props.wakeHeld, state, nodes, run }, w.chat) : ""} />)}
          </ul>
        </section>
      )}
      <Mapped><div className="wall-team-notices">{notices}</div></Mapped>
      <Chats {...props} />
      {run && (
        <section>
          <h3 className="wall-team-title">Time and turns</h3>
          <p className="wall-team-text">{wakesLeft(run)} of {n(run.limits.wakes, "turn")} and {lasts(msLeft(run))} left. {run.state === "on" && !run.ready && `${runLine(run).detail} Keep Plyloft open.`}</p>
        </section>
      )}
      {run && (
        <section>
          <h3 className="wall-team-title">Where the work is</h3>
          <Mapped><RunCopies ws={ws} run={run} byChat name={(s) => mapName(run, s)} onOpenCopies={onOpenCopies} /></Mapped>
          {over && <p className="wall-team-text">Plyloft can’t tell whether the work is right, so have a look.</p>}
        </section>
      )}
      <div className="wall-team-acts">
        {canOpenLead && <WallButton data-run="open-lead" onClick={openLead}>Open the chat that plans</WallButton>}
        <WallButton data-run="map" onClick={props.onMap}>Links and messages</WallButton>
        <WallButton onClick={props.onChats}>Show all chats</WallButton>
        {!run && handLeads(state).length > 0 && <WallButton onClick={start}>Start or restart the chats</WallButton>}
        {state.enabled && !state.paused && <WallButton onClick={props.onPauseAll}>Pause all links…</WallButton>}
        {state.enabled && <WallButton onClick={props.onTurnOff}>Turn off Connect…</WallButton>}
        {run && <WallButton data-run="end-team" onClick={onEnd}>End team…</WallButton>}
      </div>
    </>
  );
}

function WaitingRow({ row: w, help }: { row: Waiting; help: string }) {
  const who = w.who.replace(/^#\d+ /, "");
  return (
    <li className="wall-team-line" data-run-need={w.key} data-run-why={w.why}>
      <span className="wall-team-line-text"><span>{who}</span><span className="wall-team-line-more">{w.what}{help && ` ${help}`}</span></span>
      {w.second && <WallButton aria-label={`${w.second.button}: ${who}`} onClick={w.second.open}>{w.second.button}</WallButton>}
      {w.button && <WallButton aria-label={`${w.button}: ${who}`} onClick={w.open}>{w.button}</WallButton>}
    </li>
  );
}

/** Its chats, with the account and the model each one runs on. */
function Chats({ run, state, nodes, onFocus, onSlot }: TeamPageProps) {
  const accounts = useClaudeAccountRows();
  const catalog = useModelCatalog();
  const rows = run ? run.slots.map((s) => ({
    id: s.slot, name: mapName(run, s),
    is: [PART[s.part], s.role, s.provider, accountWords(accounts, s), modelWords(catalog, s), s.byLead && "Joined later"],
    open: s.chat && nodes.some((x) => x.id === s.chat) ? () => onFocus([s.chat!]) : s.pty && s.state !== "gone" && onSlot ? () => onSlot(s) : null,
  })) : teamOf(state).map((p) => {
    const node = nodes.find((x) => x.id === p.id);
    return { id: p.id, name: node?.name ?? "Closed chat", is: [p.orchestrator ? "Gives the tasks" : "Takes tasks", p.role, p.provider, node?.account], open: () => onFocus([p.id]) };
  });
  return (
    <section>
      <h3 className="wall-team-title">Chats</h3>
      <ul className="wall-team-list" aria-label="Chats">
        {rows.map((r) => (
          <li key={r.id} className="wall-team-line">
            <span className="wall-team-line-text"><span>{r.name}</span><span className="wall-team-line-more">{r.is.filter(Boolean).join(" · ")}</span></span>
            {r.open && <WallButton aria-label={`Open chat: ${r.name}`} onClick={r.open}>Open chat</WallButton>}
          </li>
        ))}
      </ul>
    </section>
  );
}
