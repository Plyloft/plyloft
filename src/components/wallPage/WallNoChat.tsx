import { useEffect, useRef, useState, type ReactNode } from "react";
import { useLinkedLastTime } from "../../hooks/useLinkedLastTime";
import { useCardLineNotice } from "../../hooks/useCardLineNotice";
import type { InboxEvent } from "../../ipc";
import { areaProblemLine } from "../../lib/areaPicker";
import { NOTES_REGION } from "../../lib/boardNotices";
import { machineWords } from "../../lib/platform";
import { syncedBy, syncedHere } from "../../lib/firstProject";
import { projectWords } from "../../lib/projectWords";
import type { WallItem } from "../../lib/wallItems";
import { forYouTile, noticeLine, noticeWaits, wallNotices, type ReleaseTile, type WallNotice } from "../../lib/wallNoChat";
import { openAreasSettings, useAreasView } from "../../store/areaStore";
import { useCardRun } from "../../store/cardRunStore";
import { useConnectView } from "../../store/connectView";
import { useInbox } from "../../store/inboxStore";
import { usePaused } from "../../store/pausedStore";
import { openRelease } from "../../store/projectRelease";
import { goToCenterMode, useUi } from "../../store/uiStore";
import { useProjectFolder } from "../../store/projectFolderStore";
import { focusWallItem } from "../../store/tileActions";
import { useSolo } from "../../store/workModeStore";
import { pausedOf } from "../../store/wallResume";
import { askConnectOn } from "../../store/wallLink";
import { useWorkspaces } from "../../store/workspaceStore";
import { useAdoptionNotice } from "../AdoptionBanner";
import { useProjectFolderGoneNotice } from "../BoardNotices";
import { useLocalBranchNotice } from "../errors/LocalBranchState";
import { Details } from "../ux";
import { StateMark, WallAside, WallButton, WallPart, WallRow, WallSheet, WallTile } from "../wall";
import { CONNECT_WAS_ON } from "./WallBarActions";

/** One thing opens where it is answered today; more, the Inbox that lists them. */
function openForYou(rows: readonly InboxEvent[]): void {
  const { activeId } = useWorkspaces.getState();
  if (rows.length === 1) useInbox.getState().open(rows[0]);
  else if (activeId) goToCenterMode(activeId, "inbox");
}

/** What waits for the person and is no chat and no card. */
export function forYou(rows: readonly InboxEvent[], many: boolean): ReactNode {
  const tile = forYouTile(rows, many);
  return tile && <WallAside key="for-you"><WallTile {...tile} onOpen={() => openForYou(rows)} /></WallAside>;
}

/** The Release sheet, as the Board's Release… opens it. */
export function release(workspaceId: string, { tile, areaId }: ReleaseTile): ReactNode {
  return <WallAside key="release"><WallTile {...tile} onOpen={() => openRelease(areaId === undefined ? { workspaceId } : { workspaceId, areaId })} /></WallAside>;
}

/** Next improvement's ideas, under everything: they ask nothing. */
export function WallIdeas({ rows }: { rows: readonly InboxEvent[] }) {
  if (!rows.length) return null;
  return (
    <WallPart name="Ideas">
      {rows.map((e) => <WallRow key={e.id} label={e.title} action={<WallButton aria-label={`Open: ${e.title}`} onClick={() => useInbox.getState().open(e)}>Open</WallButton>} />)}
    </WallPart>
  );
}

const NONE: readonly string[] = [];

/** What the project has to say over its tiles, in order, with the Board's own
 *  words and answers. */
export function useWallNotices(workspaceId: string, items: readonly WallItem[]): WallNotice[] {
  const solo = useSolo();
  const gone = useProjectFolderGoneNotice(workspaceId, solo);
  const areas = areaProblemLine(useAreasView(workspaceId));
  // The Board says it beside its Sync, so only where there is one.
  const syncs = useWorkspaces((s) => s.workspaces.find((w) => w.id === workspaceId)?.kanbanSyncMode === "githubIssues");
  const folder = useLocalBranchNotice(workspaceId);
  const paused = usePaused((s) => items.some((i) => pausedOf(i, s.byWorkspace[workspaceId]).length > 0));
  const on = useConnectView((s) => s.byWorkspace[workspaceId]?.enabled === true);
  const linked = useLinkedLastTime(paused ? [workspaceId] : NONE, on).has(workspaceId) && !on;
  const sharing = useAdoptionNotice(workspaceId, solo, true);
  const cards = useCardLineNotice(workspaceId);
  return wallNotices<WallNotice>({
    gone: gone && { ...gone, kind: "folder-gone" },
    areas: areas && { kind: "areas", title: machineWords(areas.text), text: "", choices: [{ label: "Fix them", onClick: () => openAreasSettings(workspaceId) }] },
    cards,
    connect: paused && linked ? { kind: "connect", title: CONNECT_WAS_ON, text: "", choices: [{ label: "Turn on Connect", onClick: () => askConnectOn(workspaceId) }] } : null,
    folder: folder && syncs ? { ...folder, kind: "folder" } : null,
    // Why a board stays here only tells. The question alone says workspace:
    // a branch's name in another title is a name.
    sharing: sharing && sharing.asks !== "held" ? { ...sharing, kind: "sharing", title: projectWords(sharing.title, sharing.asks === "question") } : null,
  });
}

/** The folder is one iCloud or OneDrive syncs. Said while nothing has begun
 *  here: later it would only be in the way. */
export function useSyncedLine(workspaceId: string, items: readonly WallItem[]): string | null {
  const cwd = useWorkspaces((s) => s.workspaces.find((w) => w.id === workspaceId)?.cwd);
  const by = items.length === 0 && cwd ? syncedBy(cwd) : null;
  return by && syncedHere(by);
}

/** One at a time over the tiles: a sentence and a button. The button opens a
 *  sheet with every one of them, where each is answered as on the Board. */
export function WallNoticeLine({ workspaceId, notices }: { workspaceId: string; notices: readonly WallNotice[] }) {
  const [open, setOpen] = useState(false);
  const line = noticeLine(notices);
  const none = line === null;
  // Pressed in the Inbox, or as the next one that waits.
  const asked = useCardRun((s) => s.asked === workspaceId);
  useEffect(() => {
    if (!asked) return;
    useCardRun.setState({ asked: null });
    if (!none) setOpen(true);
  }, [asked, none]);
  // An answer that opens another place leaves the sheet.
  const elsewhere = useUi((s) => s.settingsOverlayOpen);
  const files = useProjectFolder((s) => s.sheetFor !== null);
  useEffect(() => {
    if (!open || !(none || elsewhere || files)) return;
    setOpen(false);
    // The button the keyboard would go back to went with the last one.
    if (none) focusWallItem(workspaceId, null);
  }, [open, none, elsewhere, files, workspaceId]);
  if (!line) return null;
  return (
    <>
      <div className="wall-notice" role="status">
        {noticeWaits(notices[0]) && <StateMark state="needs-you" />}
        <p>{line.words}</p>
        {line.more && <span className="wall-notice-more">{line.more}</span>}
        {line.press && <WallButton onClick={() => (line.opens === "sheet" ? setOpen(true) : notices[0].choices[0].onClick())}>{line.press}</WallButton>}
      </div>
      {open && <WallNoticeSheet notices={notices} onClose={() => setOpen(false)} />}
    </>
  );
}

/** The notices with their answers, none of them filled: no answer is the one
 *  Plyloft would rather have. */
function WallNoticeSheet({ notices, onClose }: { notices: readonly WallNotice[]; onClose: () => void }) {
  const body = useRef<HTMLDivElement>(null);
  const keys = notices.map((n) => `${n.kind}${n.choices.some((c) => c.disabled) ? " busy" : ""}`).join();
  // One answered takes its buttons with it, and one at work can't keep the
  // keyboard: it goes to what is left.
  useEffect(() => {
    if (document.activeElement === document.body) body.current?.closest<HTMLElement>('[role="dialog"]')?.focus();
  }, [keys]);
  const many = notices.length > 1;
  return (
    <WallSheet asIs title={many ? NOTES_REGION : notices[0].title} size="confirm" onClose={onClose} actions={<WallButton look="quiet" onClick={onClose}>Close</WallButton>}>
      <div ref={body} className="wall-notices">
        {notices.map((n) => (
          <section key={n.kind} aria-label={n.title}>
            {n.seen}
            {many && <h3>{n.title}</h3>}
            {n.text && <p>{n.text}</p>}
            {n.choices.length > 0 && (
              <div className="wall-notices-answers">
                {n.choices.map((c, i) => <WallButton key={i} disabled={c.disabled} onClick={c.onClick}>{c.label}</WallButton>)}
              </div>
            )}
            {n.details && <Details><pre className="ux-output">{n.details}</pre></Details>}
          </section>
        ))}
      </div>
    </WallSheet>
  );
}
