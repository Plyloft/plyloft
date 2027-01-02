import { useEffect, useState, type ReactNode } from "react";
import type { RunBlock, TeamRun } from "../../lib/connectIpc";
import { moreWords, wakesLeft } from "../../lib/connectRunView";
import { handLeads, teamPage, type TeamPageWords, type TeamPress } from "../../lib/teamPage";
import { orchestrators } from "../../lib/connectTeam";
import { useCopies, useWorkspaceCopies } from "../../store/copiesStore";
import { useKanban } from "../../store/kanbanStore";
import { ChecksSheet } from "../connect/ChecksToAllow";
import { useResume } from "../connect/RunStatus";
import { StartTeam } from "../connect/StartTeam";
import { useTeamWaiting } from "../connect/Team";
import { WallButton, WallSheet } from "../wall";
import { SettleTask } from "./SettleTask";
import type { TeamPageProps } from "./TeamPage";

/** Only here: `useResume` asks for a team also where there is none. */
const NO_RUN = { state: "on", slots: [], trials: {}, limits: { extra: 0, wakes: 0, hours: 0, rounds: 0 }, used: { extra: 0, wakes: 0, ms: 0 }, spent: false } as unknown as TeamRun;

/** What a team says and what its buttons do: one place for its page and for
 *  its map. */
export function useTeamPage(props: TeamPageProps) {
  const { ws, run, state, nodes, now, act, connect, error, toRead = 0, listening, onListen, onFocus, onSlot, onEnd, onOpenCopies } = props;
  const { waiting, calls, told, refused, allowing, setAllowing } = useTeamWaiting({ ...props, act: undefined });
  // A team that is over goes on only from its menu, after this page is asked.
  const [again, setAgain] = useState(false);
  const resume = useResume(run ?? NO_RUN, act, again);
  useEffect(() => { if (run?.state !== "finished") setAgain(false); }, [run?.state]);
  const canResume = run?.state === "finished" && !!resume.go;
  const copies = useWorkspaceCopies(ws);
  const board = useKanban((s) => s.byWorkspace[ws]?.cards);
  // Finished, or paused for good.
  const over = !!run && (run.state === "paused" ? !resume.go : run.ready);
  const [read, setRead] = useState(false);
  useEffect(() => {
    let here = true;
    setRead(false);
    if (over) void useCopies.getState().refresh(ws).finally(() => { if (here) setRead(true); });
    return () => { here = false; };
  }, [ws, over]);
  const [answering, setAnswering] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  // As it was when it was opened: the answer is about that.
  const [settling, setSettling] = useState<RunBlock | null>(null);
  const [listens, setListens] = useState(false);
  const [notHeard, setNotHeard] = useState("");

  const changed = run?.slots.filter((s) => copies.some((c) => c.id === s.copyId && c.state === "active" && (c.changed.count > 0 || c.saved > 0))).length ?? 0;
  const page: TeamPageWords = teamPage({ run, board, state, nodes, waiting, calls, held: props.wakeHeld, listening: listening ?? { soon: [], stopped: [] }, now, changed, reading: !read, toRead, ended: props.ended, relinked: props.relinked, resume: resume.go?.label ?? null });
  const lead = run?.slots.find((s) => s.part === "lead");
  const handLead = run ? undefined : orchestrators(state)[0];
  const answers = waiting.find((w) => w.key === answering);
  const openLead = () => (lead ? onSlot?.(lead) : handLead && onFocus([handLead.id]));

  const listen = async () => {
    setListens(true);
    try {
      const left = (await onListen?.()) ?? [];
      setNotHeard(left.map((l) => `${nodes.find((x) => x.id === l.id)?.name ?? "A chat"} didn’t start: ${l.words}`).join(" "));
    } finally {
      setListens(false);
    }
  };
  const go = (press: TeamPress) => {
    switch (press.do) {
      case "row": return waiting.find((w) => w.key === press.key)?.open();
      case "settle": return setSettling(run?.blocks?.find((b) => b.task === press.task) ?? null);
      case "answers": return setAnswering(press.key);
      case "unpause": return void connect({ op: "pause", id: press.id, paused: false });
      case "open": return onFocus([press.chat]);
      case "resume": return void resume.go?.run();
      case "end": return onEnd();
      case "stop": return void act({ op: "pauseRun" });
      case "changes": return (props.onChanges ?? onOpenCopies)();
      case "lead": return openLead();
      case "listen": return void listen();
      case "start": return setStarting(true);
      case "links": return void connect({ op: "pause", id: "*", paused: false });
    }
  };
  /** The one filled button, with what it does. No team asks to be ended:
   *  that one isn’t filled. */
  const main = page.press && (
    <WallButton ref={page.press.do === "resume" ? resume.box : undefined} look={page.press.do === "end" ? "plain" : "main"} data-run={page.press.do === "resume" ? "resume" : page.press.do === "end" ? "end" : undefined}
      disabled={page.press.do === "resume" ? resume.go?.disabled : listens} title={page.press.do === "resume" ? resume.go?.title : undefined} onClick={() => go(page.press!)}>
      {page.press.label}
    </WallButton>
  );
  const sheets = (
    <>
      {allowing && <Mapped><ChecksSheet ws={ws} onClose={() => setAllowing(false)} /></Mapped>}
      {answers && (
        <WallSheet size="confirm" title="Run the changed checks?" lede={`${answers.what}.`} onClose={() => setAnswering(null)}
          actions={[answers.second, { button: answers.button, open: answers.open }].map((a) => a && (
            <WallButton key={a.button} onClick={() => { setAnswering(null); a.open(); }}>{a.button}</WallButton>
          ))} />
      )}
      {settling && run && <SettleTask ws={ws} block={settling} latest={run.blocks?.find((b) => b.task === settling.task)} task={state.items.find((i) => i.id === settling.task)?.text ?? "this task"} turns={wakesLeft(run)} onClose={() => setSettling(null)} onDone={() => props.onRefresh?.()} />}
      {again && canResume && (
        <WallSheet size="confirm" title="Resume this team?" lede={`Its chats open again and go on from where they were. It uses your plan.${resume.more ? ` Nothing is left to use, so this adds ${moreWords(resume.more)}.` : ""}`} onClose={() => setAgain(false)}
          actions={<>
            <WallButton onClick={() => setAgain(false)}>Cancel</WallButton>
            <WallButton ref={resume.box} look="main" data-run="resume" disabled={resume.go!.disabled} title={resume.go!.title} onClick={() => void resume.go!.run()}>{resume.go!.label}</WallButton>
          </>}>
          {resume.extra}
          {error && <p role="alert">{error}</p>}
        </WallSheet>
      )}
      {starting && (
        <WallSheet title="Start the chats" onClose={() => setStarting(false)} actions={<WallButton onClick={() => setStarting(false)}>Close</WallButton>}>
          {handLeads(state).map((p) => <StartTeam key={p.id} peer={p} state={state} nodes={nodes} onFocus={(ids) => { setStarting(false); onFocus(ids); }} />)}
        </WallSheet>
      )}
    </>
  );
  // A press the team refused is said by both: once here.
  const troubles = [...new Set([error, refused, notHeard].filter(Boolean))].join(" ");
  return { page, waiting, told, resume, go, main, openLead, canOpenLead: !!(lead?.chat || lead?.pty || handLead), start: () => setStarting(true), again: canResume ? () => setAgain(true) : null, sheets, troubles };
}

/** Today's pieces in the Wall's colours (`.wall-sheet`, wall.css). */
export function Mapped({ children }: { children: ReactNode }) {
  return <div className="wall-sheet">{children}</div>;
}
