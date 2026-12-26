import { useEffect, useMemo, useState } from "react";
import type { TerminalSession } from "../ipc";
import { connectControl } from "../lib/connectIpc";
import { INBOX_GROUP_CAP } from "../lib/inboxView";
import { conversationTitle, reopenButtonWords, reopenList, reopenNames } from "../lib/terminalConversations";
import { useDoctor } from "../store/doctorStore";
import { reopenProjects, stillOffered, stopReopening, useReopenAll } from "../store/reopenAll";
import { dismissReopen, useReopen } from "../store/reopenStore";
import { useTiles } from "../store/tileStore";
import { openCenterMode } from "../store/uiStore";
import { useWorkspaces } from "../store/workspaceStore";
import { CBtn, Group, PChip, Row, Section } from "./ux";

/**
 * 1.186.0: the Inbox's one offer to reopen the sessions of the last quit, a
 * row a project (`store/reopenAll.ts` opens them, one at a time). Never by
 * itself. Not now puts it away for every project; each project's Terminals
 * has its own line as before. A project whose only sessions left are Codex
 * ones Plyloft can't tell the conversation of is answered there.
 */
export function ReopenAllOffer() {
  const env = useDoctor((s) => s.env);
  const offers = useReopen((s) => s.byWorkspace);
  const run = useReopenAll((s) => s.run);
  const workspaces = useWorkspaces((s) => s.workspaces);
  // The tiles only matter by which conversations they run.
  const running = useTiles((s) => (Object.keys(offers).length === 0 ? "" : openConversations(s.byWorkspace)));
  const [all, setAll] = useState(false);
  const projects = useMemo(() => {
    const tiles = useTiles.getState().byWorkspace;
    return workspaces
      .map((w) => ({
        id: w.id,
        name: w.name,
        // While they open, its row stays as it was pressed.
        rows: run?.queue.includes(w.id) ? (offers[w.id] ?? []) : stillOffered(offers[w.id] ?? [], env, tiles[w.id]?.tiles ?? []),
      }))
      .filter((p) => p.rows.length > 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `running` is what the tiles say
  }, [workspaces, offers, env, running, run?.queue]);
  // Connect is off after a restart, and a chat reopened before it is on has
  // no tools: said here too, where the press is.
  const [linked, setLinked] = useState<ReadonlySet<string>>(new Set());
  const ids = projects.map((p) => p.id).join("|");
  useEffect(() => {
    let live = true;
    const read = async (id: string) => {
      const state = await connectControl(id, { op: "view" }, null).catch(() => null);
      return state && !state.enabled && state.team ? id : null;
    };
    void Promise.all(ids ? ids.split("|").map(read) : []).then((found) => {
      if (live) setLinked(new Set(found.filter((id): id is string => !!id)));
    });
    return () => { live = false; };
  }, [ids]);
  if (projects.length === 0) return null;

  const known = (rows: readonly TerminalSession[]) => rows.filter((r) => r.cliSessionId).length;
  const total = projects.reduce((n, p) => n + known(p.rows), 0);
  const several = projects.filter((p) => known(p.rows) > 0).length > 1;
  const shown = all ? projects : projects.slice(0, INBOX_GROUP_CAP);
  return (
    <Section
      title="Open when Plyloft quit"
      action={
        run ? (
          <CBtn size="sm" disabled={run.stopping} onClick={stopReopening} title="The one that is starting finishes; the others stay here">
            {run.stopping ? "Stopping…" : "Stop"}
          </CBtn>
        ) : (
          <>
            {several && (
              <CBtn
                size="sm"
                title="One at a time, each in its project's Terminals. You stay here."
                onClick={() => void reopenProjects(projects.map((p) => p.id), env)}
              >
                {`Reopen all ${total}`}
              </CBtn>
            )}
            <CBtn
              tone="quiet"
              size="sm"
              title="Don't offer these again. History › Sessions and Resume… still have them."
              onClick={() => projects.forEach((p) => dismissReopen(p.id))}
            >
              Not now
            </CBtn>
          </>
        )
      }
    >
      <p className="ux-inbox-lede" role="status">
        {run ? (run.now ? `Reopening ${Math.min(run.done + 1, run.total)} of ${run.total}: ${run.now.title}` : "Reopening…") : ""}
      </p>
      <Group label="Open when Plyloft quit">
        {shown.map((p) => {
          const inLine = run?.queue.includes(p.id) === true;
          const n = known(p.rows);
          return (
            <Row
              key={p.id}
              kind="item"
              label={
                <span className="ux-inbox-label">
                  <PChip>{p.name}</PChip>
                  <span className="ux-inbox-title">{p.rows.length === 1 ? conversationTitle(p.rows[0]) : `${p.rows.length} sessions`}</span>
                </span>
              }
              hint={
                (p.rows.length > 1 || n !== 1 || linked.has(p.id)) && (
                  <span className="ux-inbox-detail" title={reopenList(p.rows)}>
                    {[
                      n === 0 ? "Plyloft can't tell which Codex conversation this was" : p.rows.length > 1 ? reopenNames(p.rows) : "",
                      linked.has(p.id) ? "Linked with Connect last time: turn it on in Terminals before you reopen" : "",
                    ].filter(Boolean).join(" · ")}
                  </span>
                )
              }
              action={
                <CBtn
                  size="sm"
                  disabled={inLine || run?.stopping === true}
                  aria-label={`${n === 0 ? "Choose in Terminals" : reopenButtonWords(n)}: ${p.name}`}
                  onClick={() => {
                    if (n > 0) return void reopenProjects([p.id], env);
                    void useWorkspaces.getState().setActive(p.id);
                    openCenterMode(p.id, "terminals");
                  }}
                >
                  {inLine ? (run?.now?.workspaceId === p.id ? "Reopening…" : "In line") : n === 0 ? "Choose in Terminals" : reopenButtonWords(n)}
                </CBtn>
              }
            />
          );
        })}
      </Group>
      {projects.length > INBOX_GROUP_CAP && (
        <CBtn tone="quiet" size="sm" className="ux-inbox-more" onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${projects.length}`}
        </CBtn>
      )}
    </Section>
  );
}

function openConversations(by: ReturnType<typeof useTiles.getState>["byWorkspace"]): string {
  return Object.values(by)
    .flatMap((w) => w?.tiles ?? [])
    .filter((t) => t.status === "running" && t.cliSessionId)
    .map((t) => `${t.kind}:${t.cliSessionId}`)
    .join("\n");
}
