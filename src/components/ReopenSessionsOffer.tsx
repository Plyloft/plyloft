import { useCallback, useMemo, useRef, useState } from "react";
import { terminalReopenDismiss, type ShellEnvInfo, type TerminalSession } from "../ipc";
import {
  KIND_WORD,
  conversationTitle,
  reopenButtonWords,
  reopenLine,
  reopenList,
  reopenOutcome,
} from "../lib/terminalConversations";
import { machineWords } from "../lib/platform";
import { stillOffered, useReopenAll } from "../store/reopenAll";
import { resumeConversation } from "../store/resumeConversation";
import { clearOnceStarted, dismissReopen, restoreReopenPosition, takeReopen, useReopen } from "../store/reopenStore";
import { pushToast } from "../store/toastStore";
import { useTiles } from "../store/tileStore";
import { CBtn } from "./ux";
import { useClaudeAccountRows } from "../store/claudeAccountsStore";
import { resumeAccountOf, shownAccountName, tileAccountWords } from "../lib/claudeAccountNames";

const NONE: TerminalSession[] = [];

/**
 * QoL 1.168 (block 4, D5, owner D11): after a relaunch, Terminals offers to
 * reopen the Claude and Codex sessions that were open when Plyloft quit
 * (`reopenStore`, read once at launch). An offer, never automatic: one press
 * resumes each in its own tile through Resume…'s own path and checks
 * (`resumeConversation`); "Not now" puts it away for good. Each is a new
 * process picking the conversation up — no process is brought back.
 * F3 (1.172.1): it also puts itself away once you open or start a session
 * in the workspace (`reopenStore`'s `putAwayOnceWorking`).
 */
export function useReopenOffer(workspaceId: string, env: ShellEnvInfo | null | undefined) {
  const rows = useReopen((s) => s.byWorkspace[workspaceId] ?? NONE);
  const [busy, setBusy] = useState(false);
  // One already back in a tile (Resume… by hand) is not offered again.
  const running = useTiles(
    useCallback(
      (s) =>
        (s.byWorkspace[workspaceId]?.tiles ?? [])
          .filter((t) => t.status === "running" && t.cliSessionId)
          .map((t) => `${t.kind}:${t.cliSessionId}`)
          .join("\n"),
      [workspaceId],
    ),
  );
  // 1.186.0: nothing to press here while the Inbox reopens them.
  const inLine = useReopenAll((s) => s.run?.queue.includes(workspaceId) === true);
  const waiting = useMemo(
    () => (inLine ? NONE : stillOffered(rows, env, useTiles.getState().byWorkspace[workspaceId]?.tiles ?? [])),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `running` is what the tiles say
    [rows, running, env, inLine, workspaceId],
  );
  // 1.174.0 E7 round 1: while Reopen runs, the offer keeps what it is
  // reopening, so its row stays ("Reopening…") until the tiles are there —
  // the record is put away first, and the page had nothing to show between.
  const [pending, setPending] = useState<TerminalSession[] | null>(null);
  const offered = pending ?? waiting;
  // Retain quit order and the actual tile ids returned by Resume, including
  // across a cancelled picker. Pending only contains the remaining hints.
  const layout = useRef<{ rows: TerminalSession[]; tileIds: Map<string, string> } | null>(null);

  // An unmatched terminal is a prompt for the member, never a resume target.
  // Keep the remaining choices across the empty page → grid transition.
  const [choosing, setChoosing] = useState(false);
  const dismiss = useCallback(() => {
    setPending(null);
    setChoosing(false);
    if (!layout.current) dismissReopen(workspaceId);
    // The ones still to choose; the others are open, or opening.
    else if (pending?.length) void terminalReopenDismiss(workspaceId, pending.map((r) => r.id)).catch(() => {});
    layout.current = null;
  }, [workspaceId, pending]);

  const busyRef = useRef(false);
  const reopen = useCallback(async () => {
    if (busyRef.current) return;
    if (layout.current) {
      setChoosing(true);
      return;
    }
    busyRef.current = true;
    setBusy(true);
    const todo = offered.filter((r): r is TerminalSession & { cliSessionId: string } => !!r.cliSessionId);
    const missing = offered.filter(r => !r.cliSessionId);
    // 1.186.0: the Inbox may have brought some of them back already.
    const before = useReopen.getState().layoutIn?.[workspaceId];
    const plan = { rows: before?.rows ?? offered, tileIds: new Map(before?.tileIds) };
    layout.current = plan;
    setPending(offered);
    // Off the page first: one drawn again meanwhile offers nothing twice. The
    // record lets go of each once its terminal runs: a quit before that has
    // to offer it again.
    takeReopen(workspaceId);
    const gone: string[] = [];
    const failed: { title: string; message: string }[] = [];
    let opened = 0;
    for (const r of todo) {
      const out = await resumeConversation(
        {
          workspaceId,
          cwd: r.cwd,
          kind: r.kind,
          cliSessionId: r.cliSessionId,
          title: r.title ?? null,
          titleSource: r.titleSource ?? null,
          // 1.180.0 (E3, D1): it resumes on the account its conversation
          // last ran on (`resumeAccount`).
          account: resumeAccountOf(r),
        },
        env,
      ).catch(() => ({ kind: "failed" as const, gone: false, message: "Plyloft couldn't open it. Try Resume… for it." }));
      if (out.kind === "failed") {
        failed.push({ title: conversationTitle(r), message: machineWords(out.message) });
        if (out.gone) gone.push(r.id);
      } else {
        clearOnceStarted(workspaceId, r.id, out.tileId);
        opened += 1;
        plan.tileIds.set(r.id, out.tileId);
        if (before) restoreReopenPosition(workspaceId, plan.rows.map((row) => plan.tileIds.get(row.id)), out.tileId);
      }
    }
    if (gone.length > 0) void terminalReopenDismiss(workspaceId, gone).catch(() => {});
    busyRef.current = false;
    setBusy(false);
    if (!missing.length) layout.current = null;
    setPending(missing.length ? missing : null);
    setChoosing(missing.length > 0);
    const said = reopenOutcome(opened, failed);
    if (said) pushToast({ kind: opened === 0 ? "error" : "warn", ...said });
  }, [offered, workspaceId, env]);

  const choice = choosing ? pending?.[0] : undefined;
  const plan = layout.current;
  const chosen = (tileId: string) => {
    if (!choice || !plan || plan !== layout.current || plan.tileIds.has(choice.id)) return;
    plan.tileIds.set(choice.id, tileId);
    clearOnceStarted(workspaceId, choice.id, tileId);
    restoreReopenPosition(workspaceId, plan.rows.map(row => plan.tileIds.get(row.id)), tileId);
    const more = (pending?.length ?? 0) > 1;
    if (!more) layout.current = null;
    setChoosing(more);
    setPending(rows => rows && rows.length > 1 ? rows.slice(1) : null);
  };
  return { offered, busy, reopen, dismiss, choice, chosen, cancelChoice: () => setChoosing(false) };
}

export type ReopenOffer = ReturnType<typeof useReopenOffer>;

/** F3 (1.172.1, owner 2026-10-28): the offer as one calm line — muted words,
 *  the sessions' names in normal ink, a bordered "Reopen it" and a quiet
 *  "Not now". No accent fill, no tinted box. 1.174.0 E7 (T6): on the empty
 *  page it is the first row, and "Reopen it" is the page's one strong
 *  border; the page passes the offer it already reads (`offer`). */
export function ReopenSessionsOffer({
  workspaceId,
  variant,
  offer,
}: {
  workspaceId: string;
  /** `bar` above the grid; `inline` on the empty page. */
  variant: "bar" | "inline";
  offer: ReopenOffer;
}) {
  const { offered, busy, reopen, dismiss } = offer;
  // 1.179.0 (C2): with more than one Claude account, each names its own.
  const accountRows = useClaudeAccountRows();
  if (offered.length === 0) return null;
  const titles = offered.map(conversationTitle);
  const ready = offered.filter(r => r.cliSessionId).length;
  const missing = offered.length - ready;
  const action = !missing ? reopenButtonWords(ready)
    : ready ? `Reopen ${ready} and choose…` : "Choose conversation…";
  const list = reopenList(offered, (r) => {
    const name = r.kind === "claude" ? shownAccountName(accountRows, resumeAccountOf(r)) : null;
    return name ? tileAccountWords(name) : KIND_WORD[r.kind];
  });
  const lineId = `tile-reopen-line-${variant}-${workspaceId}`;
  return (
    <div className={`tile-reopen tile-reopen--${variant}`} role="region" aria-label="Sessions open when Plyloft quit">
      <p className="tile-reopen-line" id={lineId} title={list}>
        {reopenLine(titles).map((p, i) =>
          p.name ? (
            <span key={i} className="tile-reopen-name">
              {p.text}
            </span>
          ) : (
            <span key={i}>{p.text}</span>
          ),
        )}
        {missing > 0 && <span> {missing === 1 ? "Choose one Codex conversation." : `Choose ${missing} Codex conversations.`}</span>}
        {offered.length > 2 && <span className="sr-only"> {list.replace(/\n/g, ", ")}</span>}
      </p>
      <span className="tile-reopen-actions">
        <CBtn
          size="sm"
          tone={variant === "inline" ? "strong" : "ghost"}
          disabled={busy}
          onClick={() => void reopen()}
          title={list}
          aria-describedby={lineId}
        >
          {busy ? "Reopening…" : action}
        </CBtn>
        <CBtn
          size="sm"
          tone="quiet"
          disabled={busy}
          onClick={dismiss}
          title="Don't offer these again. History › Sessions and Resume… still have them."
        >
          Not now
        </CBtn>
      </span>
    </div>
  );
}
