import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { terminalConversations, type ShellEnvInfo, type TerminalConversation } from "../ipc";
import {
  KIND_WORD,
  RESUME_EMPTY,
  RESUME_IN_PROJECT,
  copyGoneMessage,
  RESUME_TITLE,
  SESSIONS_WINDOW_DAYS,
  lastUsed,
  conversationTitle,
  duplicateTitles,
  resumableKinds,
  resumeDetail,
} from "../lib/terminalConversations";
import { timelineWhen } from "../lib/cardPage";
import { resumeConversation } from "../store/resumeConversation";
import { useTiles } from "../store/tileStore";
import { setupIsOpen } from "../store/setupStore";
import { openCenterMode, useUi } from "../store/uiStore";
import { machineWords } from "../lib/platform";
import { CBtn, Sheet } from "./ux";
import { useClaudeAccountRows } from "../store/claudeAccountsStore";
import { resumeAccountOf, resumeNoteFor, shownAccountName, tileAccountWords } from "../lib/claudeAccountNames";

function earlierCopy(c: TerminalConversation): boolean {
  return c.kind === "claude" && c.earlierAccountCopy === true && !c.live;
}

// Display order only. A matching title does not establish a shared history.
// Do not recommend one conversation over another when the latest times tie.
function titlePositions(rows: TerminalConversation[]) {
  const repeated = duplicateTitles(rows);
  const groups = new Map<string, number[]>();
  const labels = new Map<number, string>();
  rows.forEach((row, i) => {
    const title = conversationTitle(row);
    if (!repeated.has(title)) return;
    const group = groups.get(title);
    if (group) group.push(i);
    else groups.set(title, [i]);
  });
  for (const group of groups.values()) {
    const latest = rows[group[0]].updatedAt > rows[group[1]].updatedAt;
    group.forEach((index, i) => labels.set(index,
      latest && i === 0 ? `Most recent of ${group.length}` : `${i + 1} of ${group.length}`,
    ));
  }
  return labels;
}

/**
 * Terminals block P4: New › Resume… — the project's Claude and Codex
 * conversations of the last four weeks, newest first, one row each: its
 * name, which AI, when. ↑/↓ move, Enter opens. One a tile runs now is
 * shown, not opened twice; one whose file is gone says so here.
 */
export function ResumeConversationSheet({
  workspaceId,
  workspaceName,
  cwd,
  env,
  onClose,
  recovery,
}: {
  workspaceId: string;
  workspaceName: string;
  cwd: string;
  env: ShellEnvInfo | null | undefined;
  onClose: () => void;
  /** `onChosen`: opened here, in that tile. `onPicked`: the caller opens it. */
  recovery?: { title?: string } & ({ onChosen: (tileId: string) => void; onPicked?: undefined } | { onPicked: (c: TerminalConversation) => void; onChosen?: undefined });
}) {
  const [rows, setRows] = useState<TerminalConversation[] | null>(null);
  const [showEarlier, setShowEarlier] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const recovering = !!recovery;
  const [selected, setSelected] = useState(recovering ? -1 : 0);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Challenger round 2: "open somewhere else" is a hint; this opens it still.
  const [anywayFor, setAnywayFor] = useState<TerminalConversation | null>(null);
  // 1.174.0 walk G3b: a Codex conversation whose copy is gone, offered in
  // the project folder.
  const [inProjectFor, setInProjectFor] = useState<TerminalConversation | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  // 1.179.0 (C2): with more than one Claude account, a row names its own.
  const accountRows = useClaudeAccountRows();
  const kindWords = (c: TerminalConversation): string => {
    // 1.180.0 (E3): a conversation shared between accounts is listed once,
    // under the account it last ran on.
    const name = c.kind === "claude" ? shownAccountName(accountRows, resumeAccountOf(c)) : null;
    return name ? tileAccountWords(name) : KIND_WORD[c.kind];
  };
  const kinds = useMemo(() => resumableKinds(env), [env]);
  const now = useMemo(() => Date.now(), [rows]);

  useEffect(() => {
    let live = true;
    terminalConversations(workspaceId)
      .then((all) => {
        if (!live) return;
        // The freshly reopened tiles already have ids before their PTYs start.
        if (!recovering) {
          setRows(all.filter(c => kinds.includes(c.kind)));
          return;
        }
        const open = new Set(Object.values(useTiles.getState().byWorkspace)
          .flatMap(w => w.tiles)
          .filter(t => t.kind === "codex" && t.status === "running")
          .map(t => t.cliSessionId));
        setRows(all.filter(c => c.kind === "codex" && kinds.includes(c.kind) &&
          !c.live && !open.has(c.cliSessionId)));
      })
      .catch(() => {
        if (live) {
          setRows([]);
          setLoadFailed(true);
        }
      });
    return () => {
      live = false;
    };
  }, [workspaceId, kinds, recovering]);

  // Walk of blocks A+B: "open now" from the tiles as they are now, not the
  // list's moment — a tile just stopped and closed is not open.
  const runningPtys = useTiles(
    useCallback(
      (s) =>
        Object.values(s.byWorkspace)
          .flatMap((w) => w.tiles)
          .filter((t) => t.ptyId != null && t.status === "running" && !t.pendingClose)
          .map((t) => t.ptyId)
          .join("\n"),
      [],
    ),
  );
  const latest = useMemo(() => rows?.filter(c => !earlierCopy(c)) ?? null, [rows]);
  const earlierCount = (rows?.length ?? 0) - (latest?.length ?? 0);
  const visible = showEarlier ? rows : latest;
  const shown = useMemo(() => {
    const open = new Set(runningPtys.split("\n"));
    return visible?.map((c) => (c.live && !(c.livePtyId && open.has(c.livePtyId)) ? { ...c, live: false, livePtyId: undefined } : c)) ?? null;
  }, [visible, runningPtys]);
  const current = shown?.[selected] ?? null;
  // QoL 1.168 (block 4): two of the same name say how each began, or when.
  const positions = useMemo(() => titlePositions(visible ?? []), [visible]);
  function selectRow(index: number) {
    setSelected(index);
    setMessage(null);
    setAnywayFor(null);
    setInProjectFor(null);
  }
  function toggleEarlier() {
    // Keep the selection on the exact same row, never its old list index.
    const picked = visible?.[selected];
    const next = showEarlier ? latest : rows;
    selectRow(picked && next ? next.indexOf(picked) : -1);
    setShowEarlier(!showEarlier);
  }
  // The list takes focus once it is there.
  const hasRows = (rows?.length ?? 0) > 0;
  useEffect(() => {
    if (hasRows && !recovering) listRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
  }, [hasRows, recovering]);

  async function open(c: TerminalConversation | null, anyway = false, inProject = false) {
    if (!c || busy) return;
    if (recovery?.onPicked) return recovery.onPicked(c);
    setBusy(true);
    setMessage(null);
    setAnywayFor(null);
    setInProjectFor(null);
    // 1.174.0 walk G3b: a copy's conversation resumes in that copy's folder.
    const where = inProject ? cwd : (c.cwd ?? cwd);
    const out = await resumeConversation(
      {
        workspaceId,
        cwd: where,
        kind: c.kind,
        cliSessionId: c.cliSessionId,
        title: c.title,
        titleSource: c.titleSource,
        livePtyId: c.livePtyId,
        // 1.180.0 (E3, D1): the account it last ran on.
        account: resumeAccountOf(c),
      },
      env,
      { anyway },
    );
    setBusy(false);
    if (out.kind === "failed") {
      if (out.folderGone && c.cwd && !inProject) {
        setMessage(copyGoneMessage(c.kind));
        if (c.kind === "codex") setInProjectFor(c);
      } else setMessage(out.message);
      if (out.canOpenAnyway) setAnywayFor(c);
    } else if (recovery?.onChosen && out.kind === "opened") recovery.onChosen(out.tileId);
    else onClose();
  }

  // ↑/↓ move and Enter opens anywhere in the sheet (its surface takes focus
  // on open); Esc and Tab are the Sheet's. A key in the foot's buttons is
  // theirs.
  const keys = useRef({ rows: shown, selected, open });
  keys.current = { rows: shown, selected, open };
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (setupIsOpen()) return;
      const target = e.target as HTMLElement | null;
      const dialog = target?.closest?.('[role="dialog"]');
      // Another sheet over this one owns its keys.
      if (dialog && !dialog.querySelector(".resume-list")) return;
      if (target?.closest?.(".ux-sheet-foot")) return;
      // E9 round 1: Enter on any button outside the list (the History ›
      // Sessions link, Open it anyway) is that button's.
      if (target?.closest?.("button") && !target.closest(".resume-list")) return;
      const { rows: list, selected: at, open: go } = keys.current;
      if (!list || list.length === 0) return;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const next = Math.min(list.length - 1, Math.max(0, at + (e.key === "ArrowDown" ? 1 : -1)));
        selectRow(next);
        listRef.current?.querySelectorAll<HTMLButtonElement>("button")[next]?.focus();
      } else if (e.key === "Enter") {
        e.preventDefault();
        void go(list[at] ?? null);
      }
    }
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, []);

  return (
    <Sheet
      title={recovery ? "Choose a Codex conversation" : RESUME_TITLE}
      lede={recovery ? `Plyloft couldn't identify ${recovery.title ? `“${recovery.title}”` : "this terminal"} at quit. Select the conversation to reopen in ${workspaceName}.` : `Claude and Codex conversations in ${workspaceName} from the last ${SESSIONS_WINDOW_DAYS} days, most recently used first. Each opens in a new session where it ran.`}
      onClose={onClose}
      canDismiss={!recovering || !busy}
      actions={
        <>
          <CBtn disabled={recovering && busy} onClick={onClose}>Cancel</CBtn>
          <CBtn tone="accent" disabled={!current || busy} onClick={() => void open(current)}>
            {/* QoL 1.168 block 8 (A3): one verb for a live AI session. */}
            {current?.live ? "Open session" : "Resume"}
          </CBtn>
        </>
      }
    >
      {earlierCount > 0 && (
        <div className="resume-copies">
          <button type="button" disabled={busy} aria-expanded={showEarlier} onClick={toggleEarlier}>
            {showEarlier ? "Hide" : "Show"} {earlierCount} earlier {earlierCount === 1 ? "copy" : "copies"} from account switches
          </button>
        </div>
      )}
      {rows == null ? (
        <p className="resume-list-note">Looking for conversations…</p>
      ) : rows.length === 0 ? (
        <p className="resume-list-note">{loadFailed ? "Plyloft couldn't list this project's conversations. Close this and try Resume… again." : recovery ? "No other Codex conversations found in this project." : RESUME_EMPTY}</p>
      ) : (
        <ul ref={listRef} className="resume-list" role="listbox" aria-label="Conversations">
          {(shown ?? []).map((c, i) => (
            <li key={`${c.kind}:${c.cliSessionId}`} role="presentation">
              <button
                type="button"
                role="option"
                aria-selected={i === selected}
                className={`resume-row${i === selected ? " selected" : ""}`}
                onFocus={() => { if (selected !== i) selectRow(i); }}
                onClick={() => selectRow(i)}
                onDoubleClick={() => void open(c)}
              >
                <span className="resume-row-line">
                  <span className="resume-row-title">{conversationTitle(c)}</span>
                  {positions.has(i) && (
                    <span className="resume-row-position">{positions.get(i)}</span>
                  )}
                </span>
                <span className="resume-row-meta">
                  {kindWords(c)} · {c.live ? "open now" : lastUsed(c.updatedAt, now)}
                </span>
                {(() => {
                  if (visible && earlierCopy(visible[i])) {
                    return <span className="resume-row-detail">Earlier copy · {timelineWhen(c.updatedAt, now)}</span>;
                  }
                  const detail = resumeDetail(c, positions.has(i), (at) => timelineWhen(at, now));
                  return detail ? <span className="resume-row-detail">{detail}</span> : null;
                })()}
              </button>
            </li>
          ))}
        </ul>
      )}
      {(() => {
        // 1.179.0 (C2): a Resume that won't run on the account for new sessions.
        const note = current && current.kind === "claude" && !current.live ? resumeNoteFor(accountRows, resumeAccountOf(current), current.resumeLastRanOn ?? true) : null;
        return note ? (
          <p className="resume-list-note" data-ply-resume-account="">
            {note}
          </p>
        ) : null;
      })()}
      {/* 1.174.0 E9 (T9): one door to every project's sessions, in the same
          order. */}
      <p className="resume-list-foot">
        Every project:{" "}
        <CBtn
          size="sm"
          tone="quiet"
          disabled={recovering && busy}
          aria-label="History › Sessions for every project"
          onClick={() => {
            useUi.getState().setHistoryView({ tab: "sessions", workspaceId: null, text: "" });
            openCenterMode(workspaceId, "activity");
            onClose();
          }}
        >
          History › Sessions
        </CBtn>
      </p>
      {message && (
        <p className="resume-list-message" role="alert">
          {machineWords(message)}
          {anywayFor && (
            <>
              {" "}
              <CBtn size="sm" disabled={busy} onClick={() => void open(anywayFor, true)}>
                Open it anyway
              </CBtn>
            </>
          )}
          {inProjectFor && (
            <>
              {" "}
              <CBtn size="sm" disabled={busy} onClick={() => void open(inProjectFor, false, true)}>
                {RESUME_IN_PROJECT}
              </CBtn>
            </>
          )}
        </p>
      )}
    </Sheet>
  );
}
